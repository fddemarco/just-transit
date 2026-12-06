#!/usr/bin/env python3
"""Shift an expired GTFS feed's service calendar forward by whole weeks, in place.

The only public AMBA train feed (City open data) is a Feb–Apr 2020 timetable. OTP only imports service inside
build-config.json's transitServiceStart/End window (-3 d … +30 d), so as published it contributes no trips at all.
Shifting by whole weeks keeps every weekday pattern (Mon–Fri vs weekend service) intact: the result is the 2020
timetable replayed on current dates. Times are therefore approximate. feed_info.txt's feed_version gets a "+rolled-<N>w"
suffix (feed_info.txt is created if the feed has none); OTP serves it as Feed.version, and the app flags legs from such
feeds as approximate (see approximateFeeds in packages/core/src/plan/normalize.ts).

A feed that already covers today + MIN_AHEAD_DAYS is left untouched, so swapping in a current feed needs no change here.
Usage: roll-gtfs-calendar.py <feed.zip>   (stdlib only; run with python3 -I)
"""

import csv
import datetime as dt
import io
import math
import os
import sys
import tempfile
import zipfile

# The graph is rebuilt only when it is > 180 days old (.github/workflows/otp-graph.yml MAX_AGE_DAYS), so a rolled
# feed must run that long, and build-config.json's transitServiceEnd must reach as far (P200D).
COVER_DAYS = 200
MIN_AHEAD_DAYS = COVER_DAYS  # a feed already running this far ahead is left untouched
LEAD_DAYS = 7  # shifted service starts at least this long before today
FMT = "%Y%m%d"


def parse(s: str) -> dt.date:
    return dt.datetime.strptime(s.strip(), FMT).date()


def read_csv(z: zipfile.ZipFile, name: str):
    if name not in z.namelist():
        return None, None
    reader = csv.DictReader(io.TextIOWrapper(z.open(name), "utf-8-sig"))
    fields = [f.strip() for f in reader.fieldnames or []]
    rows = [{k.strip(): (v or "").strip() for k, v in r.items() if k} for r in reader]
    rows = [r for r in rows if any(r.values())]  # trailing blank lines
    return fields, rows


def flatten(path: str) -> None:
    """OTP only reads GTFS files at the zip root. Some open-data zips wrap them in one folder, or are a zip holding one
    inner zip (the City's subte-gtfs-zip.zip holds `subte_gtfs`): unwrap until the .txt files are at the root."""
    with zipfile.ZipFile(path) as z:
        names = [n for n in z.namelist() if not n.endswith("/")]
        if len(names) == 1 and zipfile.is_zipfile(io.BytesIO(inner := z.read(names[0]))):
            with open(path, "wb") as f:
                f.write(inner)
            print(f"unwrapped: {os.path.basename(path)} held the zip {names[0]}")
            return flatten(path)
        if any("/" not in n for n in names if n.endswith(".txt")):
            return
        dirs = {n.rsplit("/", 1)[0] for n in names if n.endswith(".txt")}
        if len(dirs) != 1:
            return
        prefix = dirs.pop() + "/"
        fd, tmp = tempfile.mkstemp(dir=os.path.dirname(os.path.abspath(path)), suffix=".zip")
        os.close(fd)
        with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as out:
            for n in names:
                if n.startswith(prefix) and "/" not in n[len(prefix):]:
                    out.writestr(n[len(prefix):], z.read(n))
    os.replace(tmp, path)
    print(f"flattened: {os.path.basename(path)} had its files under {prefix}")


def write_csv(fields, rows) -> bytes:
    buf = io.StringIO()
    w = csv.DictWriter(buf, fieldnames=fields, lineterminator="\n")
    w.writeheader()
    w.writerows(rows)
    return buf.getvalue().encode("utf-8")


def main(path: str, today: dt.date | None = None) -> None:
    today = today or dt.date.today()
    flatten(path)
    with zipfile.ZipFile(path) as z:
        cal_fields, cal = read_csv(z, "calendar.txt")
        cd_fields, cd = read_csv(z, "calendar_dates.txt")
        fi_fields, fi = read_csv(z, "feed_info.txt")
        dates = [parse(r[k]) for r in cal or [] for k in ("start_date", "end_date")]
        dates += [parse(r["date"]) for r in cd or []]
        if not dates:
            sys.exit(
                f"{path}: no calendar.txt / calendar_dates.txt dates. Files: {z.namelist()}; "
                f"calendar.txt fields: {cal_fields}, rows: {len(cal or [])}; calendar_dates.txt rows: {len(cd or [])}"
            )
        first, last = min(dates), max(dates)
        if last >= today + dt.timedelta(days=MIN_AHEAD_DAYS):
            print(f"calendar ok: {os.path.basename(path)} runs {first} … {last}")
            return
        # Anchor on the day every calendar.txt service has started, not the earliest date: the City's subte feed has
        # weekend service from 2014-01-03 but weekday service only from 2014-03-01, so anchoring on the earliest date
        # put the first weekday ~8 weeks after today and OTP's window held weekend trips only.
        starts = [parse(r["start_date"]) for r in cal or []]
        if starts and (last - max(starts)).days >= LEAD_DAYS + MIN_AHEAD_DAYS:
            first = max(starts)
        span = (last - first).days
        if span < 7:
            sys.exit(f"{path}: calendar spans only {span} days, too short to roll forward")
        if last >= today:  # still running, just not far enough ahead: keep its dates and only repeat it
            weeks = 0
        else:
            weeks = math.ceil(((today - dt.timedelta(days=LEAD_DAYS)) - first).days / 7)
            # Largest whole-week shift that still starts on/before today - LEAD_DAYS.
            if first + dt.timedelta(weeks=weeks) > today - dt.timedelta(days=LEAD_DAYS):
                weeks -= 1
        delta = dt.timedelta(weeks=weeks)
        shift = lambda s: (parse(s) + delta).strftime(FMT) if s.strip() else s  # noqa: E731

        # The old timetable usually spans only weeks or months: repeat it until it covers today + COVER_DAYS.
        # calendar.txt services that ran until the feed's end are extended (a weekly pattern repeats as is);
        # calendar_dates.txt entries are tiled in blocks of whole weeks.
        target = today + dt.timedelta(days=COVER_DAYS)
        period = dt.timedelta(weeks=math.ceil((span + 1) / 7))
        replaced = {}
        if cal:
            for r in cal:
                ended_with_feed = parse(r["end_date"]) == last
                r["start_date"], r["end_date"] = shift(r["start_date"]), shift(r["end_date"])
                if ended_with_feed and parse(r["end_date"]) < target:
                    r["end_date"] = target.strftime(FMT)
            replaced["calendar.txt"] = write_csv(cal_fields, cal)
        if cd:
            for r in cd:
                r["date"] = shift(r["date"])
            base, seen = list(cd), {(r["service_id"], r["date"]) for r in cd}
            k = 1
            while first + delta + period * k <= target:
                for r in base:
                    d = parse(r["date"]) + period * k
                    if d <= target and (r["service_id"], d.strftime(FMT)) not in seen:
                        seen.add((r["service_id"], d.strftime(FMT)))
                        cd.append({**r, "date": d.strftime(FMT)})
                k += 1
            replaced["calendar_dates.txt"] = write_csv(cd_fields, cd)
        if not fi:  # OTP reads the version only from feed_info.txt
            fi_fields = ["feed_publisher_name", "feed_publisher_url", "feed_lang", "feed_version"]
            fi = [{"feed_publisher_name": "Buenos Aires Data", "feed_publisher_url": "https://data.buenosaires.gob.ar",
                   "feed_lang": "es", "feed_version": ""}]
        for r in fi:
            for k in ("feed_start_date", "feed_end_date"):
                if r.get(k):
                    r[k] = shift(r[k])
            r["feed_version"] = f"{r.get('feed_version') or ''}+rolled-{weeks}w"
        if "feed_version" not in fi_fields:
            fi_fields = [*fi_fields, "feed_version"]
        replaced["feed_info.txt"] = write_csv(fi_fields, fi)

        fd, tmp = tempfile.mkstemp(dir=os.path.dirname(os.path.abspath(path)), suffix=".zip")
        os.close(fd)
        with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as out:
            for info in z.infolist():
                out.writestr(info.filename, replaced.pop(info.filename, None) or z.read(info.filename))
            for name, data in replaced.items():  # files the feed didn't have (feed_info.txt)
                out.writestr(name, data)
    os.replace(tmp, path)
    print(
        f"calendar rolled: {os.path.basename(path)} {first} … {last} → "
        f"{first + delta} … {last + delta} (+{weeks} weeks), repeated to {target}; times are approximate"
    )


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
