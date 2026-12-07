#!/usr/bin/env python3
"""Store runs of evenly spaced, identical trips as frequencies.txt entries, in place. Lossless for departure times.

The bus timetables are the same run shifted in time: in CABA 207k trips (after dedupe-gtfs.py) have only ~2.3k distinct
travel-time profiles, at very regular headways. A run of >= MIN_RUN trips with the same route, direction, headsign,
shape, service and stop_times relative to their first departure, each leaving the same number of seconds after the
previous one, becomes one template trip plus one frequencies.txt row with exact_times=1, so every departure is still
scheduled at its exact time. OTP 2.10 keeps frequency trips compact in memory (it does not expand them back), which took
the CABA graph's live heap from 517 to ~300 MB.

Each template trip carries its run's headway in trip_short_name as "headway:<seconds>" (HEADWAY_PREFIX in
packages/core/src/plan/normalize.ts reads it). OTP's nextLegs skips frequency departures, so this is how the app knows a
bus leg runs "every N min". Run it after dedupe-gtfs.py, on feeds whose trip_short_name nobody shows (the bus feed).

Left alone: trips already in frequencies.txt, in transfers.txt, or sharing a block_id with another trip.
Usage: freq-gtfs.py <feed.zip>   (stdlib only; run with python3 -I)
"""

import collections
import csv
import hashlib
import io
import os
import sys
import tempfile
import zipfile

MIN_RUN = 3
SAME = ("route_id", "service_id", "direction_id", "trip_headsign", "shape_id", "wheelchair_accessible", "bikes_allowed")
TIME_COLS = ("arrival_time", "departure_time")


def read(z, name):
    return csv.DictReader(io.TextIOWrapper(z.open(name), "utf-8-sig", newline=""))


def write(zout, name, fields, rows):
    with zout.open(name, "w", force_zip64=True) as raw:
        f = io.TextIOWrapper(raw, "utf-8", newline="")
        w = csv.DictWriter(f, fieldnames=fields, extrasaction="ignore")
        w.writeheader()
        for r in rows:
            w.writerow(r)
        f.flush()
        f.detach()


def sec(s):
    h, m, x = s.strip().split(":")
    return int(h) * 3600 + int(m) * 60 + int(x)


def hms(s):
    return f"{s // 3600:02d}:{s % 3600 // 60:02d}:{s % 60:02d}"


def runs(starts):
    """starts: sorted [(start_s, trip_id)]. Yields (first, last, headway, trip_ids) for each maximal run of >= MIN_RUN
    trips at a constant, positive headway. Greedy from the earliest trip."""
    i = 0
    while i < len(starts):
        j = i + 1
        if j < len(starts) and (h := starts[j][0] - starts[i][0]) > 0:
            while j + 1 < len(starts) and starts[j + 1][0] - starts[j][0] == h:
                j += 1
            if j - i + 1 >= MIN_RUN:
                yield starts[i][0], starts[j][0], h, [t for _, t in starts[i:j + 1]]
                i = j + 1
                continue
        i += 1


def to_frequencies(path):
    with zipfile.ZipFile(path) as z:
        names = {n for n in z.namelist() if n.endswith(".txt") and "/" not in n}
        trips_reader = read(z, "trips.txt")
        trips = list(trips_reader)
        pinned = set()
        for name, col in (("frequencies.txt", "trip_id"), ("transfers.txt", "from_trip_id"), ("transfers.txt", "to_trip_id")):
            if name in names:
                pinned |= {r.get(col, "") for r in read(z, name)} - {""}
        blocks = collections.Counter(t.get("block_id", "") for t in trips)
        pinned |= {t["trip_id"] for t in trips if t.get("block_id") and blocks[t["block_id"]] > 1}

        # Pass 1: each trip's first departure and a digest of its stop_times relative to it.
        profile, start, rows, trip = {}, {}, [], None
        st = read(z, "stop_times.txt")
        cols = [c for c in st.fieldnames if c != "trip_id"]

        def done():
            if trip is None:
                return
            rows.sort(key=lambda r: int(r["stop_sequence"]))
            try:
                t0 = sec(rows[0]["departure_time"] or rows[0]["arrival_time"])
                rel = [[sec(r[c]) - t0 if c in TIME_COLS and r[c] else r[c] for c in cols] for r in rows]
            except ValueError:
                return  # a trip with untimed first stop: leave it as it is
            profile[trip] = hashlib.blake2b(repr(rel).encode(), digest_size=16).digest()
            start[trip] = t0

        seen = set()
        for r in st:
            if r["trip_id"] != trip:
                done()
                trip, rows = r["trip_id"], []
                if trip in seen:
                    raise ValueError(f"{os.path.basename(path)}: stop_times.txt rows of trip {trip} are not together")
                seen.add(trip)
            rows.append(r)
        done()
        del seen, rows

        groups = collections.defaultdict(list)
        for t in trips:
            if t["trip_id"] in profile and t["trip_id"] not in pinned:
                groups[(tuple(t.get(c, "") for c in SAME), profile[t["trip_id"]])].append((start[t["trip_id"]], t["trip_id"]))
        drop, freq, headway = set(), [], {}
        for g in groups.values():
            for first, last, h, ids in runs(sorted(g)):
                # exact_times=1: departures at first, first+h, … while < end_time. last+1 ends the run at `last` whether a
                # reader treats end_time as exclusive or inclusive.
                freq.append({"trip_id": ids[0], "start_time": hms(first), "end_time": hms(last + 1),
                             "headway_secs": h, "exact_times": 1})
                headway[ids[0]] = h
                drop.update(ids[1:])
        if not freq:
            return f"frequencies {os.path.basename(path)}: no runs of {MIN_RUN}+ evenly spaced trips"

        fields = trips_reader.fieldnames if "trip_short_name" in trips_reader.fieldnames else [
            *trips_reader.fieldnames, "trip_short_name"]
        for t in trips:
            if t["trip_id"] in headway:
                t["trip_short_name"] = f"headway:{headway[t['trip_id']]}"
        fd, tmp = tempfile.mkstemp(suffix=".zip", dir=os.path.dirname(os.path.abspath(path)))
        os.close(fd)
        try:
            with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as zout:
                st = read(z, "stop_times.txt")
                write(zout, "stop_times.txt", st.fieldnames, (r for r in st if r["trip_id"] not in drop))
                write(zout, "trips.txt", fields, (t for t in trips if t["trip_id"] not in drop))
                existing, ff = [], ["trip_id", "start_time", "end_time", "headway_secs", "exact_times"]
                if "frequencies.txt" in names:
                    fr = read(z, "frequencies.txt")
                    existing = list(fr)
                    ff = list(dict.fromkeys([*fr.fieldnames, *ff]))
                write(zout, "frequencies.txt", ff, [*existing, *freq])
                for name in sorted(names - {"stop_times.txt", "trips.txt", "frequencies.txt"}):
                    rr = read(z, name)
                    write(zout, name, rr.fieldnames, rr)
            os.replace(tmp, path)
        except BaseException:
            os.remove(tmp)
            raise
    return (f"frequencies {os.path.basename(path)}: {len(trips) - len(drop)}/{len(trips)} trips kept, "
            f"{len(freq)} runs cover {len(freq) + len(drop)} departures")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    print(to_frequencies(sys.argv[1]))
