#!/usr/bin/env python3
"""Turn an operator's timetable PDF into GTFS text files under gtfs/<LINE>/ (committed; packed by pack.py).

Run it by hand when an operator publishes a new timetable:
    python3 -I infra/otp/timetables/pdf2gtfs.py BN ~/Downloads/horarios-tren-belgrano-norte.pdf
then update source.valid_from/pdf/title in lines.json and review the diff of gtfs/BN/.

Needs `pdftotext` (poppler-utils). Two layouts are supported, both read from word bounding boxes (not text flow,
which drops empty cells):
  trip-rows   one row per train, one column per station (Belgrano Norte). A leading train number is the trip id.
  stop-rows   one row per station, one column per train, two direction blocks per page (Urquiza).
The parser is strict: the number of time columns/rows must equal the number of stops in lines.json and every trip
must run forward in time. A layout change therefore fails the run instead of producing a wrong feed.
"""

from __future__ import annotations

import argparse
import csv
import datetime as dt
import html
import json
import os
import re
import statistics
import subprocess
import sys
from dataclasses import dataclass

HERE = os.path.dirname(os.path.abspath(__file__))
WORD = re.compile(r'<word xMin="([-\d.]+)" yMin="([-\d.]+)" xMax="([-\d.]+)" yMax="([-\d.]+)">([^<]*)</word>')
TIME = re.compile(r"^([0-2]?\d):([0-5]\d)$")
TRAIN_NO = re.compile(r"^\d{3,5}$")
SERVICE_DAYS = {
    "weekday": (1, 1, 1, 1, 1, 0, 0),
    "saturday": (0, 0, 0, 0, 0, 1, 0),
    "sunday": (0, 0, 0, 0, 0, 0, 1),
}
MAX_HOP_MIN = 90  # longer than any station-to-station run; catches misassigned cells


class LayoutError(Exception):
    pass


@dataclass(frozen=True)
class Word:
    x0: float
    y0: float
    x1: float
    y1: float
    text: str

    @property
    def cx(self) -> float:
        return (self.x0 + self.x1) / 2

    @property
    def cy(self) -> float:
        return (self.y0 + self.y1) / 2


class Corrections:
    """Typos in the source PDF, fixed explicitly. Keyed by (page, block, trip's first time, stop position in travel
    order). A correction only applies if the cell still holds `was`, and every correction must be used, so a stale
    one fails loudly after the operator publishes a new PDF."""

    def __init__(self, items: list[dict]):
        self.items = items
        self.used: set[int] = set()

    def apply(self, page: str, block: int, cells: list[int], where: str) -> list[int]:
        out = list(cells)
        for i, c in enumerate(self.items):
            if str(c["page"]) != page or c.get("block", 0) != block or out[0] != minutes(c["trip_starts"]):
                continue
            k = c["stop"] - 1
            if k >= len(out) or out[k] != minutes(c["was"]):
                raise LayoutError(f"{where}: correction {c} does not match the PDF any more")
            out[k] = minutes(c["is"])
            self.used.add(i)
        return out

    def check_all_used(self) -> None:
        unused = [c for i, c in enumerate(self.items) if i not in self.used]
        if unused:
            raise LayoutError(f"corrections not found in the PDF (stale?): {unused}")


@dataclass
class Trip:
    service: str
    direction: int
    stop_times: list[tuple[int, int]]  # (stop index in lines.json order, minutes after service-day midnight)
    number: str | None = None


def page_words(pdf: str, page: int) -> list[Word]:
    out = subprocess.run(
        ["pdftotext", "-bbox", "-f", str(page), "-l", str(page), pdf, "-"],
        check=True, capture_output=True, text=True,
    ).stdout
    return [Word(float(a), float(b), float(c), float(d), html.unescape(t)) for a, b, c, d, t in WORD.findall(out)]


def minutes(text: str) -> int:
    m = TIME.match(text)
    assert m, text
    return int(m.group(1)) * 60 + int(m.group(2))


def cluster(values: list[float], gap: float) -> list[float]:
    """1-D clustering: sorted values split wherever consecutive values are more than `gap` apart. Returns centers."""
    if not values:
        return []
    vs = sorted(values)
    groups = [[vs[0]]]
    for v in vs[1:]:
        if v - groups[-1][-1] > gap:
            groups.append([])
        groups[-1].append(v)
    return [statistics.fmean(g) for g in groups]


def nearest(centers: list[float], v: float) -> int:
    return min(range(len(centers)), key=lambda i: abs(centers[i] - v))


def unwrap(times: list[int], where: str) -> list[int]:
    """Make a trip's times monotonic across midnight (23:58 → 00:03 becomes 24:03) and sanity-check each hop."""
    out: list[int] = []
    for t in times:
        if out:
            while t < out[-1]:
                t += 24 * 60
            if t - out[-1] > MAX_HOP_MIN:
                raise LayoutError(f"{where}: {t - out[-1]} min between consecutive stops; cell misassigned?")
        out.append(t)
    return out


def _gaps(words: list[Word]) -> tuple[float, float]:
    """Column / row clustering thresholds: half a time cell's width / height."""
    return (
        statistics.median(w.x1 - w.x0 for w in words) / 2,
        statistics.median(w.y1 - w.y0 for w in words) / 2,
    )


def parse_trip_rows(
    words: list[Word], n_stops: int, direction: int, service: str, where: str, fix: Corrections, page: str
) -> list[Trip]:
    times = [w for w in words if TIME.match(w.text)]
    if not times:
        return []
    xgap, ygap = _gaps(times)
    cols = cluster([w.cx for w in times], xgap)
    if len(cols) != n_stops:
        raise LayoutError(f"{where}: {len(cols)} time columns, expected {n_stops} stations")
    rows = cluster([w.cy for w in times], ygap)
    numbers = [w for w in words if TRAIN_NO.match(w.text) and w.cx < cols[0]]
    trips = []
    for r, ry in enumerate(rows):
        cells = sorted((nearest(cols, w.cx), minutes(w.text)) for w in times if nearest(rows, w.cy) == r)
        idx = [c for c, _ in cells]
        if len(set(idx)) != len(idx):
            raise LayoutError(f"{where} row {r}: two times in one column")
        if len(cells) < 2:
            raise LayoutError(f"{where} row {r}: a trip needs at least two stops")
        mins = unwrap(fix.apply(page, 0, [m for _, m in cells], where), f"{where} row {r}")
        no = [w.text for w in numbers if abs(w.cy - ry) <= ygap]
        stops = [c if direction == 0 else n_stops - 1 - c for c in idx]
        trips.append(Trip(service, direction, list(zip(stops, mins)), no[0] if len(no) == 1 else None))
    return trips


def parse_stop_rows(
    words: list[Word], n_stops: int, blocks: list[int], marker: str, service: str, where: str, fix: Corrections,
    page: str,
) -> list[Trip]:
    times = [w for w in words if TIME.match(w.text)]
    if not times:
        return []
    xgap, ygap = _gaps(times)
    if len(blocks) == 1:
        split = [times]
    else:
        heads = [w for w in words if w.text == marker]
        if len(heads) != 1:
            raise LayoutError(f"{where}: expected one '{marker}' heading between blocks, found {len(heads)}")
        split = [[w for w in times if w.cy < heads[0].cy], [w for w in times if w.cy > heads[0].cy]]
    trips = []
    for b, (block, direction) in enumerate(zip(split, blocks)):
        bw = f"{where} block {b}"
        rows = cluster([w.cy for w in block], ygap)
        if len(rows) != n_stops:
            raise LayoutError(f"{bw}: {len(rows)} station rows, expected {n_stops}")
        cols = cluster([w.cx for w in block], xgap)
        grid: dict[int, dict[int, int]] = {}
        for w in block:
            r, c = nearest(rows, w.cy), nearest(cols, w.cx)
            if r in grid.setdefault(c, {}):
                raise LayoutError(f"{bw}: two times in one cell (row {r}, column {c})")
            grid[c][r] = minutes(w.text)
        for c in sorted(grid):
            cells = sorted(grid[c].items())
            if len(cells) < 2:
                raise LayoutError(f"{bw} column {c}: a trip needs at least two stops")
            mins = unwrap(fix.apply(page, b, [m for _, m in cells], bw), f"{bw} column {c}")
            stops = [r if direction == 0 else n_stops - 1 - r for r, _ in cells]
            trips.append(Trip(service, direction, list(zip(stops, mins))))
    return trips


def parse(line: dict, pdf: str) -> list[Trip]:
    n = len(line["stops"])
    trips: list[Trip] = []
    fix = Corrections(line.get("corrections", []))
    for page, spec in sorted(line["pages"].items(), key=lambda kv: int(kv[0])):
        words = page_words(pdf, int(page))
        where = f"{line['id']} page {page}"
        if "expect" in spec:
            text = " ".join(w.text for w in words)
            if spec["expect"] not in text:
                raise LayoutError(f"{where}: heading '{spec['expect']}' not found; did the page order change?")
        if line["layout"] == "trip-rows":
            (direction,) = spec["blocks"]
            got = parse_trip_rows(words, n, direction, spec["service"], where, fix, page)
        elif line["layout"] == "stop-rows":
            got = parse_stop_rows(words, n, spec["blocks"], line["block_marker"], spec["service"], where, fix, page)
        else:
            raise SystemExit(f"unknown layout {line['layout']}")
        if not got:
            raise LayoutError(f"{where}: no times found")
        trips += got
    fix.check_all_used()
    return trips


def hhmmss(m: int) -> str:
    return f"{m // 60:02d}:{m % 60:02d}:00"


def write_csv(path: str, fields: list[str], rows: list[dict]) -> None:
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=fields, lineterminator="\n")
        w.writeheader()
        w.writerows(rows)


def write_gtfs(line: dict, trips: list[Trip], out: str) -> None:
    lid = line["id"]
    os.makedirs(out, exist_ok=True)
    stop_id = lambda i: f"{lid}-{line['stops'][i]['osm_node']}"  # noqa: E731
    write_csv(f"{out}/agency.txt", list(line["agency"]), [line["agency"]])
    route = {"route_id": lid, "agency_id": line["agency"]["agency_id"], **line["route"]}
    write_csv(f"{out}/routes.txt", list(route), [route])
    write_csv(
        f"{out}/stops.txt",
        ["stop_id", "stop_name", "stop_lat", "stop_lon"],
        [{"stop_id": stop_id(i), "stop_name": s["name"], "stop_lat": s["lat"], "stop_lon": s["lon"]}
         for i, s in enumerate(line["stops"])],
    )
    start = dt.date.fromisoformat(line["source"]["valid_from"])
    services = sorted({t.service for t in trips}, key=list(SERVICE_DAYS).index)
    days = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
    write_csv(
        f"{out}/calendar.txt",
        ["service_id", *days, "start_date", "end_date"],
        [{"service_id": f"{lid}-{s}", **dict(zip(days, SERVICE_DAYS[s])),
          # end_date is a placeholder: pack.py extends it at build time (timetables run until replaced).
          "start_date": start.strftime("%Y%m%d"), "end_date": (start + dt.timedelta(days=365)).strftime("%Y%m%d")}
         for s in services],
    )
    trips = sorted(trips, key=lambda t: (list(SERVICE_DAYS).index(t.service), t.direction, t.stop_times[0][1]))
    trip_rows, st_rows, seen = [], [], set()
    for seq, t in enumerate(trips):
        tid = f"{lid}-{t.service}-{t.number or f'{t.direction}-{seq:04d}'}"
        if tid in seen:
            raise LayoutError(f"duplicate trip id {tid}")
        seen.add(tid)
        trip_rows.append({"route_id": lid, "service_id": f"{lid}-{t.service}", "trip_id": tid,
                          "trip_headsign": line["headsigns"][t.direction], "direction_id": t.direction,
                          "trip_short_name": t.number or ""})
        for k, (s, m) in enumerate(t.stop_times):
            st_rows.append({"trip_id": tid, "arrival_time": hhmmss(m), "departure_time": hhmmss(m),
                            "stop_id": stop_id(s), "stop_sequence": k + 1})
    write_csv(f"{out}/trips.txt", list(trip_rows[0]), trip_rows)
    write_csv(f"{out}/stop_times.txt", list(st_rows[0]), st_rows)


def summary(trips: list[Trip]) -> str:
    counts: dict[tuple[str, int], int] = {}
    for t in trips:
        counts[(t.service, t.direction)] = counts.get((t.service, t.direction), 0) + 1
    return ", ".join(f"{s}/dir{d}: {n}" for (s, d), n in sorted(counts.items()))


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("line", help="line id in lines.json, e.g. BN")
    ap.add_argument("pdf", help="the operator's timetable PDF")
    args = ap.parse_args()
    with open(f"{HERE}/lines.json", encoding="utf-8") as f:
        lines = {l["id"]: l for l in json.load(f)["lines"]}
    if args.line not in lines:
        sys.exit(f"unknown line {args.line}; known: {', '.join(lines)}")
    line = lines[args.line]
    try:
        trips = parse(line, args.pdf)
    except LayoutError as e:
        sys.exit(f"layout check failed: {e}")
    write_gtfs(line, trips, f"{HERE}/gtfs/{line['id']}")
    print(f"{line['id']}: {len(trips)} trips ({summary(trips)}) → gtfs/{line['id']}/")


if __name__ == "__main__":
    main()
