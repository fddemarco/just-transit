#!/usr/bin/env python3
"""Merge gtfs/<LINE>/ (written by pdf2gtfs.py) into one GTFS zip for the OTP build (feedId TT in build-config.json),
and drop the routes these lines replace from older feeds, so a branch is never served twice.

Published timetables run until the operator replaces them, so each calendar's end_date is set to a year after the
build date. The start date stays at the timetable's valid_from.
Usage: pack.py <out.zip> [FEED=<feed.zip> ...]   e.g. pack.py tt.zip TRE=trenes-gtfs.zip   (stdlib only)
Each FEED zip is rewritten in place without the route_ids listed under `replaces` for that feed in lines.json.
"""

import csv
import datetime as dt
import io
import json
import os
import sys
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
FILES = ["agency.txt", "routes.txt", "stops.txt", "calendar.txt", "trips.txt", "stop_times.txt"]
STALE_AFTER_DAYS = 400  # warn: most operators publish at least yearly


def read(z: zipfile.ZipFile, name: str) -> tuple[list[str], list[dict]]:
    r = csv.DictReader(io.TextIOWrapper(z.open(name), "utf-8-sig"))
    rows = list(r)
    return list(r.fieldnames or []), rows


def write(z: zipfile.ZipFile, name: str, fields: list[str], rows: list[dict]) -> None:
    buf = io.StringIO()
    w = csv.DictWriter(buf, fieldnames=fields, lineterminator="\n", restval="")
    w.writeheader()
    w.writerows(rows)
    z.writestr(name, buf.getvalue())


def strip_routes(path: str, route_ids: set[str]) -> str:
    """Rewrite a GTFS zip without these routes, their trips and stop_times, and the stops/shapes left unused."""
    with zipfile.ZipFile(path) as z:
        names = z.namelist()
        routes = read(z, "routes.txt")
        missing = route_ids - {r["route_id"] for r in routes[1]}
        if missing:
            sys.exit(f"{path}: routes to replace not found: {sorted(missing)} (feed changed? update lines.json)")
        trips = read(z, "trips.txt")
        drop = {t["trip_id"] for t in trips[1] if t["route_id"] in route_ids}
        stop_times = read(z, "stop_times.txt")
        kept_st = [r for r in stop_times[1] if r["trip_id"] not in drop]
        kept_trips = [t for t in trips[1] if t["trip_id"] not in drop]
        used_stops = {r["stop_id"] for r in kept_st}
        stops = read(z, "stops.txt")
        # keep parent stations of used stops
        used_stops |= {s.get("parent_station", "") for s in stops[1] if s["stop_id"] in used_stops} - {""}
        out = {
            "routes.txt": (routes[0], [r for r in routes[1] if r["route_id"] not in route_ids]),
            "trips.txt": (trips[0], kept_trips),
            "stop_times.txt": (stop_times[0], kept_st),
            "stops.txt": (stops[0], [s for s in stops[1] if s["stop_id"] in used_stops]),
        }
        if "shapes.txt" in names:
            used_shapes = {t.get("shape_id", "") for t in kept_trips}
            shapes = read(z, "shapes.txt")
            out["shapes.txt"] = (shapes[0], [s for s in shapes[1] if s["shape_id"] in used_shapes])
        tmp = path + ".tmp"
        with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as o:
            for name in names:
                if name in out:
                    write(o, name, *out[name])
                else:
                    o.writestr(name, z.read(name))
    os.replace(tmp, path)
    return f"{len(route_ids)} routes / {len(drop)} trips removed"


def main(out: str, feeds: dict[str, str]) -> None:
    today = dt.date.today()
    end = (today + dt.timedelta(days=365)).strftime("%Y%m%d")
    with open(f"{HERE}/lines.json", encoding="utf-8") as f:
        lines = json.load(f)["lines"]
    merged: dict[str, tuple[list[str], list[dict]]] = {}
    agencies: set[str] = set()
    for line in lines:
        d = f"{HERE}/gtfs/{line['id']}"
        if not os.path.isdir(d):
            sys.exit(f"missing {d}: run pdf2gtfs.py {line['id']} ...")
        for key, src in line["sources"].items():
            age = (today - dt.date.fromisoformat(src["valid_from"])).days
            if age > STALE_AFTER_DAYS:
                print(f"WARN: {line['id']}/{key} timetable is {age} days old; check {src['page']}", file=sys.stderr)
        for name in FILES:
            with open(f"{d}/{name}", encoding="utf-8", newline="") as f:
                r = csv.DictReader(f)
                rows = list(r)
                fields = list(r.fieldnames or [])
            if name == "agency.txt":  # several lines can share an operator
                rows = [a for a in rows if a["agency_id"] not in agencies]
                agencies |= {a["agency_id"] for a in rows}
            if name == "calendar.txt":
                for c in rows:
                    c["end_date"] = max(c["end_date"], end)
            have_fields, have_rows = merged.get(name, ([], []))
            merged[name] = (have_fields + [x for x in fields if x not in have_fields], have_rows + rows)
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for name, (fields, rows) in merged.items():
            write(z, name, fields, rows)
    trips = len(merged["trips.txt"][1])
    print(f"packed {os.path.basename(out)}: {', '.join(l['id'] for l in lines)}; {trips} trips; calendars to {end}")

    replaces: dict[str, set[str]] = {}
    for line in lines:
        if "replaces" in line:
            replaces.setdefault(line["replaces"]["feed"], set()).update(line["replaces"]["route_ids"])
    for feed, ids in replaces.items():
        if feed not in feeds:
            sys.exit(f"lines.json replaces routes of {feed}: pass {feed}=<its zip>")
        print(f"{feed}: {strip_routes(feeds[feed], ids)}")


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    main(sys.argv[1], dict(a.split("=", 1) for a in sys.argv[2:]))
