#!/usr/bin/env python3
"""Turn operators' timetable PDFs into GTFS text files under gtfs/<LINE>/ (committed; packed by pack.py).

Run it by hand when an operator publishes a new timetable. Every source PDF of the line is needed, because trips are
merged across PDFs by train number:
    python3 -I infra/otp/timetables/pdf2gtfs.py BN ~/Downloads/horarios-tren-belgrano-norte.pdf
    python3 -I infra/otp/timetables/pdf2gtfs.py ROCA la-plata=lp.pdf bosques=bq.pdf ...
then update the sources' pdf/title/valid_from in lines.json and review the diff of gtfs/<LINE>/.

Needs `pdftotext` (poppler-utils). Cells are placed by their word bounding boxes, not by text flow, because text flow
drops empty cells. A page holds one or more tables, left to right, each with its own pattern: the stations of its
columns (or rows) in travel order. Two layouts:
  trip-rows   one row per train, one column per station. Each table starts with a train-number column (Ferrovías, Roca).
  stop-rows   one row per station, one column per train. Tables are stacked and split by a heading word (Urquiza).
Trips with the same service and train number are merged across tables and PDFs, and their shared stops must agree.
The parser is strict: column/row counts must match the patterns and every trip must run forward in time, so a layout
change or a typo fails the run instead of producing a wrong feed.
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
from dataclasses import dataclass, field

HERE = os.path.dirname(os.path.abspath(__file__))
WORD = re.compile(r'<word xMin="([-\d.]+)" yMin="([-\d.]+)" xMax="([-\d.]+)" yMax="([-\d.]+)">([^<]*)</word>')
TIME = re.compile(r"^([0-2]?\d)[:.]([0-5]\d)$")  # some PDFs print 06.50
TRAIN_NO = re.compile(r"^\d{3,5}$")
SERVICE_DAYS = {
    "weekday": (1, 1, 1, 1, 1, 0, 0),  # Lunes a viernes
    "saturday": (0, 0, 0, 0, 0, 1, 0),  # Sábados
    "sunday": (0, 0, 0, 0, 0, 0, 1),  # Domingos y feriados
    "monday_saturday": (1, 1, 1, 1, 1, 1, 0),  # Lunes a sábados
    "weekend": (0, 0, 0, 0, 0, 1, 1),  # Sábados, domingos y feriados
    "daily": (1, 1, 1, 1, 1, 1, 1),  # Todos los días
}
IGNORED = "-"  # pattern entries starting with this are columns that are not stops (e.g. "connection to Retiro")
MAX_HOP_MIN = 90  # longer than any station-to-station run; catches misassigned cells
DAY = 24 * 60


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


@dataclass(frozen=True)
class Table:
    stops: list[str]  # station keys, in travel order
    direction: int
    skip: bool = False  # parsed and checked, but its trips are not emitted (covered by a newer source)


@dataclass
class Trip:
    service: str
    direction: int
    stop_times: list[tuple[str, int]]  # (station key, minutes after service-day midnight)
    number: str | None = None
    where: list[str] = field(default_factory=list)
    departures: dict[str, int] = field(default_factory=dict)  # where departure differs from arrival


class Corrections:
    """Typos in a source PDF, fixed explicitly. Keyed by (page, table, trip's first time, stop position in travel
    order). A correction only applies if the cell still holds `was`, and every correction must be used, so a stale
    one fails loudly after the operator publishes a new PDF."""

    def __init__(self, items: list[dict]):
        self.items = items
        self.used: set[int] = set()

    def apply(self, page: str, table: int, cells: list[int], where: str) -> list[int]:
        out = list(cells)
        for i, c in enumerate(self.items):
            if str(c["page"]) != page or c.get("table", 0) != table or out[0] != minutes(c["trip_starts"]):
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


def fmt(m: int) -> str:
    return f"{m // 60:02d}:{m % 60:02d}"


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
                t += DAY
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
    words: list[Word], tables: list[Table], service: str, where: str, fix: Corrections, page: str,
    continuation: str | None = None,
) -> list[Trip]:
    """Tables side by side; each starts with a train-number column and owns the time columns up to the next one.
    `continuation` (e.g. ">>>>") marks a row that continues a train from another table on the same row
    (Constitución–Ezeiza | Ezeiza–Cañuelas): that row takes the train number printed on the same row elsewhere."""
    times = [w for w in words if TIME.match(w.text)]
    if not times:
        return []
    xgap, ygap = _gaps(times)
    # Train numbers sit on a row of times; this skips years and page numbers in headings.
    numbers = [w for w in words if TRAIN_NO.match(w.text) and any(abs(t.cy - w.cy) <= ygap for t in times)]
    starts = cluster([w.cx for w in numbers], xgap)
    if len(tables) == 1 and not starts:
        starts = [min(w.x0 for w in times) - 1]
    if len(starts) != len(tables):
        raise LayoutError(f"{where}: {len(starts)} train-number columns, expected {len(tables)} tables")
    bounds = [*starts, float("inf")]
    row_numbers = numbers  # every train number on the page, for shared rows
    trips = []
    for ti, table in enumerate(tables):
        tw = f"{where} table {ti}"
        lo, hi = bounds[ti], bounds[ti + 1]
        ttimes = [w for w in times if lo < w.cx < hi]
        tnums = [w for w in numbers if abs(w.cx - lo) <= xgap]
        cols = cluster([w.cx for w in ttimes], xgap)
        if len(cols) != len(table.stops):
            raise LayoutError(f"{tw}: {len(cols)} time columns, expected {len(table.stops)} stations")
        rows = cluster([w.cy for w in ttimes], ygap)
        for r, ry in enumerate(rows):
            cells = sorted((nearest(cols, w.cx), minutes(w.text)) for w in ttimes if nearest(rows, w.cy) == r)
            idx = [c for c, _ in cells]
            if len(set(idx)) != len(idx):
                raise LayoutError(f"{tw} row {r}: two times in one column")
            no = [w.text for w in tnums if abs(w.cy - ry) <= ygap]
            if not no and continuation and any(
                w.text == continuation and abs(w.cx - lo) <= xgap and abs(w.cy - ry) <= ygap for w in words
            ):
                no = sorted({w.text for w in row_numbers if abs(w.cy - ry) <= ygap})
                if len(no) != 1:
                    raise LayoutError(f"{tw} row {r}: '{continuation}' but {len(no)} train numbers on the row")
            label = f"{tw} train {no[0] if no else '?'}"
            if len(cells) < 2:
                # A lone time is a train that only touches this table at one station (e.g. arrives at the
                # terminus); it must be completed from another table or PDF by train number.
                if len(no) != 1:
                    raise LayoutError(f"{label}: a single time without a train number")
            mins = unwrap(fix.apply(page, ti, [m for _, m in cells], tw), label)
            if table.skip:
                continue
            kept = [(table.stops[c], m) for c, m in zip(idx, mins) if not table.stops[c].startswith(IGNORED)]
            if len(kept) < 2 and len(no) != 1:
                raise LayoutError(f"{label}: fewer than two stops")
            trips.append(Trip(service, table.direction, kept, no[0] if len(no) == 1 else None, [label]))
    return trips


def parse_stop_rows(
    words: list[Word], tables: list[Table], marker: str, service: str, where: str, fix: Corrections, page: str
) -> list[Trip]:
    """Tables stacked vertically, split by the heading word `marker`; rows are stations, columns are trains."""
    times = [w for w in words if TIME.match(w.text)]
    if not times:
        return []
    xgap, ygap = _gaps(times)
    if len(tables) == 1:
        split = [times]
    else:
        heads = sorted(w.cy for w in words if w.text == marker)
        if len(heads) != len(tables) - 1:
            raise LayoutError(f"{where}: expected {len(tables) - 1} '{marker}' headings, found {len(heads)}")
        bounds = [float("-inf"), *heads, float("inf")]
        split = [[w for w in times if bounds[i] < w.cy < bounds[i + 1]] for i in range(len(tables))]
    trips = []
    for ti, (block, table) in enumerate(zip(split, tables)):
        tw = f"{where} table {ti}"
        rows = cluster([w.cy for w in block], ygap)
        if len(rows) != len(table.stops):
            raise LayoutError(f"{tw}: {len(rows)} station rows, expected {len(table.stops)}")
        cols = cluster([w.cx for w in block], xgap)
        grid: dict[int, dict[int, int]] = {}
        for w in block:
            r, c = nearest(rows, w.cy), nearest(cols, w.cx)
            if r in grid.setdefault(c, {}):
                raise LayoutError(f"{tw}: two times in one cell (row {r}, column {c})")
            grid[c][r] = minutes(w.text)
        for c in sorted(grid):
            cells = sorted(grid[c].items())
            if len(cells) < 2:
                raise LayoutError(f"{tw} column {c}: a trip needs at least two stops")
            mins = unwrap(fix.apply(page, ti, [m for _, m in cells], tw), f"{tw} column {c}")
            trips.append(Trip(service, table.direction, [(table.stops[r], m) for (r, _), m in zip(cells, mins)],
                              None, [f"{tw} column {c}"]))
    return trips


def merge(trips: list[Trip]) -> list[Trip]:
    """Merge partial trips with the same service and train number (one train spread over tables or PDFs)."""
    out: list[Trip] = []
    by_key: dict[tuple[str, str], Trip] = {}
    for t in trips:
        if t.number is None:
            out.append(t)
            continue
        key = (t.service, t.number)
        if key not in by_key:
            by_key[key] = t
            out.append(t)
            continue
        base = by_key[key]
        have = dict(base.stop_times)
        # A part printed on another page may sit a day apart after unwrapping (00:10 vs 24:10).
        shared = [s for s, _ in t.stop_times if s in have]
        shift = 0
        if shared:
            shift = have[shared[0]] - dict(t.stop_times)[shared[0]]
            if shift % DAY:
                shift = 0
        ends = {base.stop_times[0][0], base.stop_times[-1][0]}
        page_of = lambda label: label.split(" table")[0]  # noqa: E731
        # Arrival/departure split only for two tables of one page meeting at a single junction stop.
        junction = len(shared) == 1 and page_of(base.where[0]) == page_of(t.where[0])
        for s, m in t.stop_times:
            m += shift
            if s in have and have[s] != m:
                # Where two parts meet (end of one, start of the other) the times are arrival and departure.
                if junction and s in ends and s in (t.stop_times[0][0], t.stop_times[-1][0]) and abs(m - have[s]) <= 30:
                    base.departures[s] = max(m, have[s])
                    have[s] = min(m, have[s])
                    base.stop_times = [(x, have[s] if x == s else y) for x, y in base.stop_times]
                    continue
                raise LayoutError(
                    f"train {t.number} ({t.service}) at {s}: {fmt(have[s])} in {base.where[0]} "
                    f"but {fmt(m)} in {t.where[0]}"
                )
        positions = {s: i for i, (s, _) in enumerate(base.stop_times)}
        extra = [(m + shift, 1, i, s) for i, (s, m) in enumerate(t.stop_times) if s not in have]
        base.departures.update({s: m + shift for s, m in t.departures.items()})
        merged = sorted([(m, 0, positions[s], s) for s, m in base.stop_times] + extra)
        base.stop_times = [(s, m) for m, _, _, s in merged]
        base.where += t.where
    for t in out:
        if len(t.stop_times) < 2:
            raise LayoutError(f"{t.where[0]}: train {t.number} has a single stop after merging")
        unwrap([m for _, m in t.stop_times], f"{t.where} merged")
    return out


def find_phrase(words: list[Word], phrase: str) -> list[float]:
    """y of every occurrence of `phrase` as consecutive words on one line."""
    tokens = phrase.split()
    hits = []
    for w in words:
        if w.text != tokens[0]:
            continue
        line = sorted((x for x in words if abs(x.cy - w.cy) < 2 and x.x0 >= w.x0), key=lambda x: x.x0)
        if [x.text for x in line[: len(tokens)]] == tokens:
            hits.append(w.cy)
    return hits


def bands(spec: dict, words: list[Word], where: str):
    """A page is one band, or several stacked vertically (one per service), each starting at its heading word."""
    if "bands" not in spec:
        yield spec, words, where
        return
    tops = []
    for band in spec["bands"]:
        hits = find_phrase(words, band["heading"])
        if len(hits) != 1:
            raise LayoutError(f"{where}: band heading '{band['heading']}' found {len(hits)} times, expected once")
        tops.append(hits[0])
    if tops != sorted(tops):
        raise LayoutError(f"{where}: band headings out of order")
    for i, band in enumerate(spec["bands"]):
        lo, hi = tops[i], tops[i + 1] if i + 1 < len(tops) else float("inf")
        yield band, [w for w in words if lo < w.cy < hi], f"{where} {band['service']}"


def tables_for(line: dict, spec: dict) -> list[Table]:
    return [Table(line["patterns"][t["pattern"]], t["dir"], t.get("skip", False)) for t in spec["tables"]]


def parse_source(line: dict, key: str, src: dict, pdf: str) -> list[Trip]:
    trips: list[Trip] = []
    fix = Corrections(src.get("corrections", []))
    for page, spec in sorted(src["pages"].items(), key=lambda kv: int(kv[0])):
        words = page_words(pdf, int(page))
        where = f"{line['id']}/{key} page {page}"
        if "expect" in spec:
            text = " ".join(w.text for w in words).casefold()
            for e in [spec["expect"]] if isinstance(spec["expect"], str) else spec["expect"]:
                if e.casefold() not in text:
                    raise LayoutError(f"{where}: heading '{e}' not found; did the page order change?")
        for band, bwords, bwhere in bands(spec, words, where):
            tables = tables_for(line, band)
            if src["layout"] == "trip-rows":
                got = parse_trip_rows(bwords, tables, band["service"], bwhere, fix, page, band.get("continuation"))
            elif src["layout"] == "stop-rows":
                got = parse_stop_rows(bwords, tables, src["block_marker"], band["service"], bwhere, fix, page)
            else:
                raise SystemExit(f"unknown layout {src['layout']}")
            if not got:
                raise LayoutError(f"{bwhere}: no times found")
            trips += got
    fix.check_all_used()
    return trips


def parse(line: dict, pdfs: dict[str, str]) -> list[Trip]:
    for name, stops in line["patterns"].items():
        missing = [s for s in stops if s not in line["stations"] and not s.startswith(IGNORED)]
        if missing:
            raise LayoutError(f"pattern {name}: unknown stations {missing}")
    trips: list[Trip] = []
    for key, src in line["sources"].items():
        trips += parse_source(line, key, src, pdfs[key])
    return merge(trips)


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
    for old in os.listdir(out):
        os.remove(f"{out}/{old}")
    stop_id = lambda key: f"{lid}-{key}"  # noqa: E731
    write_csv(f"{out}/agency.txt", list(line["agency"]), [line["agency"]])
    route = {"route_id": lid, "agency_id": line["agency"]["agency_id"], **line["route"]}
    write_csv(f"{out}/routes.txt", list(route), [route])
    used = {s for t in trips for s, _ in t.stop_times}
    write_csv(
        f"{out}/stops.txt",
        ["stop_id", "stop_name", "stop_lat", "stop_lon"],
        [{"stop_id": stop_id(k), "stop_name": s["name"], "stop_lat": s["lat"], "stop_lon": s["lon"]}
         for k, s in line["stations"].items() if k in used],
    )
    # A service starts with the newest source timetable it appears in (all of a line's PDFs are current).
    start = max(dt.date.fromisoformat(s["valid_from"]) for s in line["sources"].values())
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
    order = list(SERVICE_DAYS)
    trips = sorted(trips, key=lambda t: (order.index(t.service), t.direction, t.stop_times[0][1], t.number or ""))
    trip_rows, st_rows, seen = [], [], set()
    for seq, t in enumerate(trips):
        tid = f"{lid}-{t.service}-{t.number or f'{t.direction}-{seq:04d}'}"
        if tid in seen:
            raise LayoutError(f"duplicate trip id {tid}")
        seen.add(tid)
        trip_rows.append({"route_id": lid, "service_id": f"{lid}-{t.service}", "trip_id": tid,
                          "trip_headsign": line["stations"][t.stop_times[-1][0]]["name"],
                          "direction_id": t.direction, "trip_short_name": t.number or ""})
        for k, (s, m) in enumerate(t.stop_times):
            st_rows.append({"trip_id": tid, "arrival_time": hhmmss(m), "departure_time": hhmmss(t.departures.get(s, m)),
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
    ap.add_argument("pdfs", nargs="+", help="file.pdf for a single-source line, else source=file.pdf for every source")
    args = ap.parse_args()
    with open(f"{HERE}/lines.json", encoding="utf-8") as f:
        lines = {l["id"]: l for l in json.load(f)["lines"]}
    if args.line not in lines:
        sys.exit(f"unknown line {args.line}; known: {', '.join(lines)}")
    line = lines[args.line]
    keys = list(line["sources"])
    if len(args.pdfs) == 1 and "=" not in args.pdfs[0] and len(keys) == 1:
        pdfs = {keys[0]: args.pdfs[0]}
    else:
        pdfs = dict(p.split("=", 1) for p in args.pdfs)
    if set(pdfs) != set(keys):
        sys.exit(f"{args.line} needs every source: {' '.join(k + '=<pdf>' for k in keys)}")
    try:
        trips = parse(line, pdfs)
    except LayoutError as e:
        sys.exit(f"layout check failed: {e}")
    write_gtfs(line, trips, f"{HERE}/gtfs/{line['id']}")
    print(f"{line['id']}: {len(trips)} trips ({summary(trips)}) → gtfs/{line['id']}/")


if __name__ == "__main__":
    main()
