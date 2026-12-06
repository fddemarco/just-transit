#!/usr/bin/env python3
"""
Download the City's "Delitos" CSVs (Mapa del Delito) for the most recent years. Standard library only.

    python3 -I infra/safety/fetch_delitos.py --out-dir infra/safety/data --years 2

Resources are found through BA Data's CKAN API (package "delitos"), so new yearly files are picked
up without code changes. Downloads resume after a cut-off (HTTP Range) and are skipped when the
copy in --out-dir has the same Last-Modified / size the server reports. Prints the files, one per
line, newest year first. License: CC BY 2.5 AR (GCBA).
"""
import argparse
import json
import os
import re
import sys
import time
import urllib.request

API = "https://data.buenosaires.gob.ar/api/3/action/package_show?id={}"
UA = {"User-Agent": "just-transit-safety-grid (+https://github.com/fddemarco/just-transit)"}


def get_json(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
        return json.load(r)


def head(url):
    req = urllib.request.Request(url, method="HEAD", headers=UA)
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.headers.get("Last-Modified", ""), int(r.headers.get("Content-Length") or 0)
    except Exception:
        return "", 0


def download(url, path, tries=6):
    validator = "%s|%s" % head(url)
    vfile = path + ".validator"
    if validator != "|0" and os.path.exists(path) and os.path.exists(vfile) and open(vfile).read() == validator:
        print(f"unchanged: {os.path.basename(path)}", file=sys.stderr)
        return
    part = path + ".part"
    for attempt in range(1, tries + 1):
        have = os.path.getsize(part) if os.path.exists(part) else 0
        headers = dict(UA, **({"Range": f"bytes={have}-"} if have else {}))
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=120) as r:
                mode = "ab" if have and r.status == 206 else "wb"
                with open(part, mode) as f:
                    while chunk := r.read(1 << 20):
                        f.write(chunk)
            os.replace(part, path)
            with open(path + ".validator", "w") as f:
                f.write(validator)
            print(f"downloaded: {os.path.basename(path)} ({os.path.getsize(path) >> 20} MB)", file=sys.stderr)
            return
        except Exception as e:  # noqa: BLE001 — network errors of every kind: retry, resuming
            print(f"::warning::{url} failed (attempt {attempt}/{tries}): {e}", file=sys.stderr)
            time.sleep(attempt * 15)
    if os.path.exists(path):
        print(f"::warning::using the older copy of {os.path.basename(path)}", file=sys.stderr)
        return
    sys.exit(f"::error::could not download {url}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out-dir", required=True)
    ap.add_argument("--years", type=int, default=2, help="How many of the most recent years")
    ap.add_argument("--package", default="delitos")
    a = ap.parse_args()
    os.makedirs(a.out_dir, exist_ok=True)

    res = get_json(API.format(a.package))["result"]["resources"]
    by_year = {}
    for r in res:
        if (r.get("format") or "").upper() != "CSV":
            continue
        m = re.search(r"(20\d\d)", f"{r.get('name', '')} {r.get('url', '')}")
        if m:
            by_year.setdefault(int(m.group(1)), r["url"])
    if not by_year:
        sys.exit("::error::no yearly CSV resources found in the delitos package")
    years = sorted(by_year, reverse=True)[: a.years]
    for y in years:
        path = os.path.join(a.out_dir, f"delitos_{y}.csv")
        download(by_year[y], path)
        print(path)
    print(f"years: {min(years)}–{max(years)}" if len(years) > 1 else f"years: {years[0]}", file=sys.stderr)


if __name__ == "__main__":
    main()
