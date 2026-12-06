#!/usr/bin/env python3
"""
Build the street-safety grid (apps/web/static/safety/caba-grid.json) from the City of Buenos Aires
open data. Standard library only.

    python3 -I infra/safety/build_grid.py \
        --delitos delitos_2024.csv delitos_2025.csv \
        [--siniestros siniestros_hechos.csv] \
        --years "2024–2025" --out apps/web/static/safety/caba-grid.json

Inputs (CC BY 2.5 AR, https://data.buenosaires.gob.ar):
  --delitos     "Delitos" (Mapa del Delito, Ministerio de Seguridad), one CSV per year. Both column
                layouts are accepted: tipo/subtipo/franja (current) and tipo_delito/hora (2016–2018).
  --siniestros  Road crashes (Observatorio de Movilidad y Seguridad Vial): the HECHOS sheet saved as
                CSV. Needs latitude/longitude columns; a column mentioning PEATON (pedestrian) doubles
                the weight of that crash. Without it, road injuries recorded in "Delitos" are used.

  --barrios     Optional coarse, per-neighbourhood scores (e.g. a barrio ranking): a CSV with a barrio
                name column and one or more score columns. Each --score is COLUMN:risk (higher =
                more dangerous, e.g. crimes per inhabitant) or COLUMN:safer (higher = safer, e.g. a
                safety score). Columns are each divided by their median across barrios and averaged.
                A cell's barrio is the one most of its incidents were recorded in (nearest labelled
                cell for cells without incidents). Cells then blend BARRIO_WEIGHT of the barrio level
                with the cell's own level, and cells with no incidents get the barrio level instead
                of "no data". Coarse data is better than none, but say where it comes from: --barrios-source.

Output, per ~150 m cell: [crime by day (07–19 h), crime by night, road injuries], each divided by
the median non-empty cell (1 = the city's typical cell). See packages/core/src/paint/safety.ts.
"""
import argparse
import csv
import json
import statistics
import sys
import unicodedata

LAT0, LON0 = -34.75, -58.55
DLAT, DLON = 0.0015, 0.0018  # ≈ 165 m × 165 m at Buenos Aires' latitude
BARRIO_WEIGHT = 0.3  # share of the barrio level in cells that have their own incidents
FILL_RADIUS = 3  # cells: how far a barrio label spreads into cells without incidents


def norm(s):
    s = unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode().lower()
    return s.strip()


def num(v):
    try:
        return float(str(v).replace(",", "."))
    except ValueError:
        return None


def pick(row, *names):
    for n in names:
        if n in row and row[n] not in (None, ""):
            return row[n]
    return ""


def hour_of(row):
    h = pick(row, "hora", "franja", "franja_horaria")
    try:
        return int(str(h).split(":")[0])
    except ValueError:
        return None


def crime_kind(row):
    """→ ("crime", weight) | ("crash", weight) | None. Vehicle theft is not a risk to people on foot."""
    t = norm(pick(row, "tipo", "tipo_delito"))
    sub = norm(pick(row, "subtipo"))
    both = f"{t} {sub}"
    if "automotor" in both or "vehiculo" in both:
        return None
    if "vial" in both:
        return ("crash", 3.0 if "homicidio" in both else 1.0)
    if "homicidio" in t:
        return ("crime", 3.0)
    if "robo" in t:
        return ("crime", 1.5)
    if "hurto" in t:
        return ("crime", 1.0)
    if "lesiones" in t:
        return ("crime", 1.0)
    return None


# Spellings that differ between the police data and other sources → one canonical name.
BARRIO_ALIAS = {
    "coghland": "coghlan",
    "villa gral mitre": "villa general mitre",
    "villa gral. mitre": "villa general mitre",
    "paternal": "la paternal",
    "monserrat": "montserrat",
    "boca": "la boca",
    "nunez": "nunez",
}


def canon(name):
    n = " ".join(norm(name).replace(".", " ").split())
    return BARRIO_ALIAS.get(n, n)


def barrio_levels(path, name_col, scores):
    """barrio → relative level (1 = the median barrio), averaged over the given score columns."""
    with open(path, newline="", encoding="utf-8-sig") as f:
        rows = [{norm(k): v for k, v in r.items() if k} for r in csv.DictReader(f)]
    if not scores:
        sys.exit("--barrios needs at least one --score COLUMN:risk|safer")
    per = {}
    for spec in scores:
        col, _, sense = spec.rpartition(":")
        col = norm(col)
        if sense not in ("risk", "safer") or not col:
            sys.exit(f"bad --score {spec!r}: use COLUMN:risk or COLUMN:safer")
        vals = {canon(r.get(norm(name_col), "")): num(r.get(col, "")) for r in rows}
        vals = {b: v for b, v in vals.items() if b and v is not None and v > 0}
        if not vals:
            sys.exit(f"no numeric values in column {col!r}")
        m = statistics.median(vals.values())
        for b, v in vals.items():
            per.setdefault(b, []).append(v / m if sense == "risk" else m / v)
    return {b: sum(xs) / len(xs) for b, xs in per.items()}


def cell(lat, lon):
    return int((lat - LAT0) // DLAT), int((lon - LON0) // DLON)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--delitos", nargs="+", required=True)
    ap.add_argument("--siniestros")
    ap.add_argument("--years", required=True, help='Shown in the app, e.g. "2024–2025"')
    ap.add_argument("--out", required=True)
    ap.add_argument("--source", help="Overrides the source text shown in the app")
    ap.add_argument("--barrios", help="Coarse per-barrio scores (CSV)")
    ap.add_argument("--barrio-col", default="barrio")
    ap.add_argument("--score", action="append", default=[], help="COLUMN:risk or COLUMN:safer (repeatable)")
    ap.add_argument("--barrios-source", default="per-barrio ranking (unsourced, year unknown)")
    a = ap.parse_args()

    acc = {}  # (r, c) → [day, night, crash]
    barrio_votes = {}  # (r, c) → {barrio: count}
    used = skipped = 0
    crash_from_delitos = not a.siniestros

    def add(lat, lon, i, w):
        k = cell(lat, lon)
        acc.setdefault(k, [0.0, 0.0, 0.0])[i] += w

    for path in a.delitos:
        with open(path, newline="", encoding="utf-8-sig") as f:
            for row in csv.DictReader(f):
                row = {norm(k): v for k, v in row.items() if k}
                lat, lon = num(pick(row, "latitud", "lat")), num(pick(row, "longitud", "lon", "long"))
                kind = crime_kind(row)
                if lat is None or lon is None or not kind or not (-35 < lat < -34 and -59 < lon < -58):
                    skipped += 1
                    continue
                what, w = kind
                b = canon(pick(row, "barrio"))
                if b:
                    votes = barrio_votes.setdefault(cell(lat, lon), {})
                    votes[b] = votes.get(b, 0) + 1
                w *= num(pick(row, "cantidad")) or 1.0
                if what == "crash":
                    if crash_from_delitos:
                        add(lat, lon, 2, w)
                else:
                    h = hour_of(row)
                    add(lat, lon, 1 if h is not None and (h < 7 or h >= 19) else 0, w)
                used += 1

    if a.siniestros:
        with open(a.siniestros, newline="", encoding="utf-8-sig") as f:
            for row in csv.DictReader(f):
                row = {norm(k): v for k, v in row.items() if k}
                lat = num(pick(row, "latitud", "lat", "pos y", "y"))
                lon = num(pick(row, "longitud", "lon", "long", "pos x", "x"))
                if lat is None or lon is None or not (-35 < lat < -34 and -59 < lon < -58):
                    skipped += 1
                    continue
                w = 2.0 if any("peaton" in norm(str(v)) for v in row.values()) else 1.0
                if any("mortal" in norm(str(v)) for v in row.values()):
                    w *= 3
                add(lat, lon, 2, w)
                used += 1

    def median_nonzero(i):
        xs = [v[i] for v in acc.values() if v[i] > 0]
        return statistics.median(xs) if xs else 1.0

    med = [median_nonzero(i) for i in range(3)]
    rel = {k: [v[i] / med[i] for i in range(3)] for k, v in acc.items()}

    barrio_note = None
    if a.barrios:
        level = barrio_levels(a.barrios, a.barrio_col, a.score)
        label = {k: max(v, key=v.get) for k, v in barrio_votes.items()}
        # Spread labels into nearby cells without incidents (parks, rail yards and quiet blocks).
        frontier = dict(label)
        for _ in range(FILL_RADIUS):
            grown = {}
            for (r, c), b in frontier.items():
                for dr, dc in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                    k = (r + dr, c + dc)
                    if k not in label and k not in grown:
                        grown[k] = b
            label.update(grown)
            frontier = grown
        matched = {b for b in label.values() if b in level}
        missing = sorted({b for b in label.values()} - set(level))
        if missing:
            print(f"barrios without a score (left as is): {', '.join(missing)}", file=sys.stderr)
        for k, b in label.items():
            if b not in level:
                continue
            lv = level[b]
            if k in rel:
                v = rel[k]
                rel[k] = [(1 - BARRIO_WEIGHT) * v[0] + BARRIO_WEIGHT * lv,
                          (1 - BARRIO_WEIGHT) * v[1] + BARRIO_WEIGHT * lv, v[2]]
            else:
                rel[k] = [lv, lv, 0.0]
        barrio_note = f"{a.barrios_source}: {len(matched)} barrios, weight {BARRIO_WEIGHT:.0%} in cells with incidents"

    cells = {f"{r},{c}": [round(x, 2) for x in v] for (r, c), v in rel.items()}
    crime = sorted(max(v[0], v[1]) for v in cells.values() if max(v[0], v[1]) > 0)
    hotspot = crime[int(len(crime) * 0.9)] if crime else 1e9
    rows = [int(k.split(",")[0]) for k in cells]
    cols = [int(k.split(",")[1]) for k in cells]
    out = {
        "meta": {
            "source": a.source
            or "GCBA · Buenos Aires Data: Delitos (Mapa del Delito)" + (" + Siniestros viales" if a.siniestros else ""),
            "years": a.years,
            "license": "CC BY 2.5 AR",
            "dLat": DLAT,
            "dLon": DLON,
            "lat0": LAT0,
            "lon0": LON0,
            **({"coarse": barrio_note} if barrio_note else {}),
        },
        "cells": cells,
        "bounds": [min(rows), max(rows), min(cols), max(cols)],
        "hotspot": round(hotspot, 2),
    }
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"), ensure_ascii=False)
    print(f"{used} incidents → {len(cells)} cells ({skipped} skipped); hotspot ≥ {out['hotspot']}×", file=sys.stderr)


if __name__ == "__main__":
    main()
