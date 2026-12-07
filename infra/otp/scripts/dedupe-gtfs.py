#!/usr/bin/env python3
"""Merge trips that only differ in their service days, in place. Lossless: every departure still runs on the same dates.

The City's bus feed lists the same run once per day type (e.g. the 06:10 of a line on Saturdays and again, identical,
on Sundays): 113k of the 321k trips in CABA. Each copy costs OTP memory. Trips with the same route, direction, headsign,
shape and identical stop_times (all columns but trip_id) become one trip, served by a merged service whose dates are
the union of theirs (written to calendar_dates.txt as "<a>+<b>"). Exact duplicates on the same service are dropped.

Left alone: trips used by frequencies.txt or transfers.txt, and trips whose block_id is shared with another trip (a real
vehicle block, where OTP lets riders stay seated). trip_short_name is not compared: the bus feed gives every copy its own
and the app never shows it. Measured on the CABA graph: live heap 789 -> 701 MB, same results.

Usage: dedupe-gtfs.py <feed.zip>   (stdlib only; run with python3 -I)
"""

import collections
import csv
import datetime as dt
import hashlib
import io
import os
import sys
import tempfile
import zipfile

SAME = ("route_id", "direction_id", "trip_headsign", "shape_id", "wheelchair_accessible", "bikes_allowed")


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


def service_dates(z, names):
    """service_id -> set of YYYYMMDD strings it runs on (calendar.txt expanded, then calendar_dates.txt applied)."""
    out = collections.defaultdict(set)
    if "calendar.txt" in names:
        days = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")
        for r in read(z, "calendar.txt"):
            d = dt.datetime.strptime(r["start_date"].strip(), "%Y%m%d").date()
            end = dt.datetime.strptime(r["end_date"].strip(), "%Y%m%d").date()
            while d <= end:
                if r[days[d.weekday()]].strip() == "1":
                    out[r["service_id"]].add(d.strftime("%Y%m%d"))
                d += dt.timedelta(days=1)
    if "calendar_dates.txt" in names:
        for r in read(z, "calendar_dates.txt"):
            (out[r["service_id"]].add if r["exception_type"].strip() == "1" else out[r["service_id"]].discard)(
                r["date"].strip())
    return out


def dedupe(path):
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

        # Pass 1: a digest of each trip's stop_times, all columns but trip_id, in stop_sequence order.
        digest, rows, trip = {}, [], None
        st = read(z, "stop_times.txt")
        cols = [c for c in st.fieldnames if c != "trip_id"]

        def done():
            if trip is not None:
                rows.sort(key=lambda r: int(r[0]))
                digest[trip] = hashlib.blake2b(repr(rows).encode(), digest_size=16).digest()

        for r in st:
            if r["trip_id"] != trip:
                done()
                trip, rows = r["trip_id"], []
                if trip in digest:
                    raise ValueError(f"{os.path.basename(path)}: stop_times.txt rows of trip {trip} are not together")
            rows.append([r["stop_sequence"]] + [r[c] for c in cols])
        done()

        groups = collections.defaultdict(list)
        for t in trips:
            if t["trip_id"] in digest and t["trip_id"] not in pinned:
                groups[(tuple(t.get(c, "") for c in SAME), digest[t["trip_id"]])].append(t)
        drop, merged = set(), {}
        for ts in groups.values():
            if len(ts) < 2:
                continue
            services = sorted({t["service_id"] for t in ts})
            sid = services[0] if len(services) == 1 else "+".join(services)
            if len(services) > 1:
                merged[sid] = services
            ts[0]["service_id"] = sid
            drop.update(t["trip_id"] for t in ts[1:])
        if not drop:
            return f"deduped {os.path.basename(path)}: nothing to merge"

        dates = service_dates(z, names) if merged else {}
        fd, tmp = tempfile.mkstemp(suffix=".zip", dir=os.path.dirname(os.path.abspath(path)))
        os.close(fd)
        try:
            with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as zout:
                st = read(z, "stop_times.txt")
                write(zout, "stop_times.txt", st.fieldnames, (r for r in st if r["trip_id"] not in drop))
                write(zout, "trips.txt", trips_reader.fieldnames, (t for t in trips if t["trip_id"] not in drop))
                cd_fields = ["service_id", "date", "exception_type"]
                existing = []
                if "calendar_dates.txt" in names:
                    cd = read(z, "calendar_dates.txt")
                    cd_fields, existing = cd.fieldnames, list(cd)
                added = ({"service_id": sid, "date": d, "exception_type": "1"}
                         for sid, svcs in sorted(merged.items()) for d in sorted(set().union(*(dates[s] for s in svcs))))
                write(zout, "calendar_dates.txt", cd_fields, [*existing, *added])
                for name in sorted(names - {"stop_times.txt", "trips.txt", "calendar_dates.txt"}):
                    rr = read(z, name)
                    write(zout, name, rr.fieldnames, rr)
            os.replace(tmp, path)
        except BaseException:
            os.remove(tmp)
            raise
    return (f"deduped {os.path.basename(path)}: {len(trips) - len(drop)}/{len(trips)} trips kept, "
            f"{len(merged)} merged services")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    print(dedupe(sys.argv[1]))
