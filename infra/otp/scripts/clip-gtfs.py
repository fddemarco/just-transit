#!/usr/bin/env python3
"""Cut a GTFS feed down to the stops inside a bounding box, in place.

The bus feed is what makes the graph big (stop_times.txt is ~1.4 GB raw), so cropping only the OSM extract barely
shrinks it: the timetables must be cropped to the same area. Each trip keeps its longest run of consecutive stops
inside the box, so a trip that leaves and comes back never jumps across the gap. Trips left with fewer than two stops
are dropped, and so are the routes, shapes, services, transfers and pathways nobody uses any more. Stations of kept
stops stay, with their other children (entrances, platforms).

Measured on the 2026-12 feeds, CABA + ~1.5 km: the graph goes from 540 MB to 259 MB, and OTP serves it with a 1 GB heap
instead of 2 GB (see infra/otp/README.md).

Usage: clip-gtfs.py <feed.zip> <left,bottom,right,top>   (stdlib only; run with python3 -I)
stop_times.txt is streamed twice and must list each trip's rows together, as every feed we use does.
"""

import csv
import io
import os
import sys
import tempfile
import zipfile


def bbox_of(s: str):
    left, bottom, right, top = (float(x) for x in s.split(","))
    if not (left < right and bottom < top):
        raise ValueError(f"bad bbox {s!r}: expected left,bottom,right,top")
    return left, bottom, right, top


def read(z: zipfile.ZipFile, name: str):
    return csv.DictReader(io.TextIOWrapper(z.open(name), "utf-8-sig", newline=""))


def write(zout: zipfile.ZipFile, name: str, fields, rows) -> int:
    n = 0
    with zout.open(name, "w", force_zip64=True) as raw:
        f = io.TextIOWrapper(raw, "utf-8", newline="")
        w = csv.DictWriter(f, fieldnames=fields, extrasaction="ignore")
        w.writeheader()
        for r in rows:
            w.writerow(r)
            n += 1
        f.flush()
        f.detach()
    return n


def longest_inside_run(stops, inside):
    """stops: [(stop_sequence, stop_id)] of one trip. Returns (first, last) stop_sequence of the longest run of
    consecutive stops inside the box, or None if it has fewer than two stops."""
    stops.sort(key=lambda x: x[0])
    best, start = (0, 0), None
    for i, (_, sid) in enumerate(stops):
        if sid in inside:
            start = i if start is None else start
            if i + 1 - start > best[1] - best[0]:
                best = (start, i + 1)
        else:
            start = None
    return (stops[best[0]][0], stops[best[1] - 1][0]) if best[1] - best[0] >= 2 else None


def clip(path: str, bbox) -> str:
    left, bottom, right, top = bbox
    with zipfile.ZipFile(path) as z:
        names = {n for n in z.namelist() if n.endswith(".txt") and "/" not in n}
        stops = list(read(z, "stops.txt"))
        inside = set()
        for s in stops:
            try:
                lat, lon = float(s["stop_lat"]), float(s["stop_lon"])
            except (KeyError, ValueError):
                continue  # stations without coordinates, generic nodes: kept below if a kept stop needs them
            if left <= lon <= right and bottom <= lat <= top:
                inside.add(s["stop_id"])

        # Pass 1: which stop_sequence range of each trip to keep.
        keep, seen, trip, buf = {}, set(), None, []
        for r in read(z, "stop_times.txt"):
            if r["trip_id"] != trip:
                if trip is not None and (run := longest_inside_run(buf, inside)):
                    keep[trip] = run
                trip, buf = r["trip_id"], []
                if trip in seen:
                    raise ValueError(f"{os.path.basename(path)}: stop_times.txt rows of trip {trip} are not together")
                seen.add(trip)
            buf.append((int(r["stop_sequence"]), r["stop_id"]))
        if trip is not None and (run := longest_inside_run(buf, inside)):
            keep[trip] = run
        n_trips = len(seen)
        del seen, buf

        trips_reader = read(z, "trips.txt")
        trips = [t for t in trips_reader if t["trip_id"] in keep]
        routes = {t["route_id"] for t in trips}
        shapes = {t.get("shape_id", "") for t in trips} - {""}
        services = {t["service_id"] for t in trips}
        used = set()

        fd, tmp = tempfile.mkstemp(suffix=".zip", dir=os.path.dirname(os.path.abspath(path)))
        os.close(fd)
        try:
            with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as zout:
                st = read(z, "stop_times.txt")

                def kept_stop_times():
                    for r in st:
                        run = keep.get(r["trip_id"])
                        if run and run[0] <= int(r["stop_sequence"]) <= run[1]:
                            used.add(r["stop_id"])
                            yield r

                n_st = write(zout, "stop_times.txt", st.fieldnames, kept_stop_times())
                write(zout, "trips.txt", trips_reader.fieldnames, trips)
                by_id = {s["stop_id"]: s for s in stops}
                for sid in list(used):  # the stations of kept stops…
                    if parent := by_id.get(sid, {}).get("parent_station"):
                        used.add(parent)
                for s in stops:  # …and their entrances, platforms and nodes (subte pathways)
                    if s.get("parent_station") in used:
                        used.add(s["stop_id"])
                write(zout, "stops.txt", read(z, "stops.txt").fieldnames, (s for s in stops if s["stop_id"] in used))
                keeps = {
                    "routes.txt": lambda r: r["route_id"] in routes,
                    "shapes.txt": lambda r: r["shape_id"] in shapes,
                    "calendar.txt": lambda r: r["service_id"] in services,
                    "calendar_dates.txt": lambda r: r["service_id"] in services,
                    "frequencies.txt": lambda r: r["trip_id"] in keep,
                    "transfers.txt": lambda r: r.get("from_stop_id", "") in used and r.get("to_stop_id", "") in used,
                    "pathways.txt": lambda r: r["from_stop_id"] in used and r["to_stop_id"] in used,
                    "fare_rules.txt": lambda r: not r.get("route_id") or r["route_id"] in routes,
                }
                for name in sorted(names - {"stop_times.txt", "trips.txt", "stops.txt"}):
                    rows = read(z, name)
                    f = keeps.get(name)
                    write(zout, name, rows.fieldnames, (r for r in rows if f is None or f(r)))
            os.replace(tmp, path)
        except BaseException:
            os.remove(tmp)
            raise
    return (f"clipped {os.path.basename(path)}: {len(keep)}/{n_trips} trips, {n_st} stop_times, "
            f"{len(used)}/{len(stops)} stops, {len(routes)} routes")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    print(clip(sys.argv[1], bbox_of(sys.argv[2])))
