#!/usr/bin/env python3
"""Merge gtfs/<LINE>/ (written by pdf2gtfs.py) into one GTFS zip for the OTP build (feedId TT in build-config.json).

Published timetables run until the operator replaces them, so each calendar's end_date is set to a year after the
build date. The start date stays at the timetable's valid_from. Usage: pack.py <out.zip>   (stdlib only)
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


def main(out: str) -> None:
    today = dt.date.today()
    end = (today + dt.timedelta(days=365)).strftime("%Y%m%d")
    with open(f"{HERE}/lines.json", encoding="utf-8") as f:
        lines = json.load(f)["lines"]
    merged: dict[str, tuple[list[str], list[dict]]] = {}
    agencies: set[str] = set()
    for line in lines:
        d = f"{HERE}/gtfs/{line['id']}"
        if not os.path.isdir(d):
            sys.exit(f"missing {d}: run pdf2gtfs.py {line['id']} <pdf>")
        age = (today - dt.date.fromisoformat(line["source"]["valid_from"])).days
        if age > STALE_AFTER_DAYS:
            print(f"WARN: {line['id']} timetable is {age} days old; check {line['source']['page']}", file=sys.stderr)
        for name in FILES:
            with open(f"{d}/{name}", encoding="utf-8", newline="") as f:
                r = csv.DictReader(f)
                rows = list(r)
                fields = list(r.fieldnames or [])
            if name == "agency.txt":
                rows = [a for a in rows if a["agency_id"] not in agencies]
                agencies |= {a["agency_id"] for a in rows}
            if name == "calendar.txt":
                for c in rows:
                    c["end_date"] = max(c["end_date"], end)
            have_fields, have_rows = merged.get(name, ([], []))
            merged[name] = (have_fields + [x for x in fields if x not in have_fields], have_rows + rows)
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for name, (fields, rows) in merged.items():
            buf = io.StringIO()
            w = csv.DictWriter(buf, fieldnames=fields, lineterminator="\n", restval="")
            w.writeheader()
            w.writerows(rows)
            z.writestr(name, buf.getvalue())
    trips = len(merged["trips.txt"][1])
    print(f"packed {os.path.basename(out)}: {', '.join(l['id'] for l in lines)}; {trips} trips; calendars to {end}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
