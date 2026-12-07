#!/usr/bin/env bash
# Transit schedules. Run before every transit build.
#
# Buses and subte come from API Transporte (current feeds, needs free-but-gated credentials). Without credentials, or
# when the API fails, each falls back to the City's open-data copy on BA Data (no sign-up, CC BY 2.5 AR): the same
# publisher's GTFS, but older (buses: Sep–Dec 2019). Fallback feeds are rolled onto current dates, and the app shows
# their legs as approximate (it reads the "+rolled-" marker roll-gtfs-calendar.py writes into feed_info).
# TRANSIT_SOURCE=open skips the API even when credentials are set.
source "$(dirname "$0")/_common.sh"
API=https://apitransporte.buenosaires.gob.ar
OPEN=https://cdn.buenosaires.gob.ar/datosabiertos/datasets
ROLL="$(dirname "$0")/roll-gtfs-calendar.py"
use_api=0
if [ "${TRANSIT_SOURCE:-auto}" = open ]; then
  echo "TRANSIT_SOURCE=open: using the City's open-data feeds"
elif [ -n "${APITRANSPORTE_CLIENT_ID:-}" ] && [ -n "${APITRANSPORTE_CLIENT_SECRET:-}" ]; then
  use_api=1
else
  echo "no API Transporte credentials: using the City's open-data feeds (older timetables, flagged approximate)"
fi

# fetch <out.zip> <API path> <open-data URL> [<mirror URL> ...]
fetch() {
  local out="$DATA/$1"
  if [ "$use_api" = 1 ]; then
    # Credentials go in a curl config on stdin, so they never show up in the process list or in an error message.
    if printf 'url = "%s?client_id=%s&client_secret=%s"\n' "$API/$2" \
      "$APITRANSPORTE_CLIENT_ID" "$APITRANSPORTE_CLIENT_SECRET" |
      curl -fsSL --retry 3 -o "$out" -K - && unzip -tq "$out" >/dev/null 2>&1; then
      echo "api $1"
      return
    fi
    echo "::warning::API Transporte $2 failed: falling back to open data for $1"
  fi
  shift 2
  download "$out" "$1" "$MIRROR/$(basename "$out")" "${@:2}"
  unzip -tq "$out" >/dev/null || { echo "::error::$(basename "$out") is not a valid zip"; exit 1; }
  mkdir -p "$DATA/mirror" && cp "$out" "$DATA/mirror/" # as downloaded, before rolling: CI re-publishes it
  python3 -I "$ROLL" "$out" # no-op if the open-data copy happens to be current
}

# Mirrors, tried in order if the City CDN keeps failing: this repo's data-mirror release ($MIRROR, see _common.sh),
# then Mobility Database's archived copies of the same City feeds (mdb-1220, mdb-6).
MDB=https://files.mobilitydatabase.org
fetch colectivos-gtfs.zip colectivos/feed-gtfs \
  "${COLECTIVOS_GTFS_URL:-$OPEN/transporte-y-obras-publicas/colectivos-gtfs/colectivos-gtfs.zip}" \
  "$MDB/mdb-1220/mdb-1220-202506170103/mdb-1220-202506170103.zip"
fetch subtes-gtfs.zip subtes/feed-gtfs \
  "${SUBTES_GTFS_URL:-$OPEN/sbase/subte-gtfs/subte-gtfs-zip.zip}" \
  "$MDB/mdb-6/mdb-6-202406071510/mdb-6-202406071510.zip"
# Trains: no current public feed exists (checked 2026-11). The default is the City's open-data copy of the
# Trenes Argentinos feed: a Feb–Apr 2020 timetable without Urquiza / Belgrano Norte. Override with TRENES_GTFS_URL.
download "$DATA/trenes-gtfs.zip" "${TRENES_GTFS_URL:-$OPEN/trenes-gtfs/trenes-gtfs.zip}" "$MIRROR/trenes-gtfs.zip"
unzip -tq "$DATA/trenes-gtfs.zip" >/dev/null && mkdir -p "$DATA/mirror" && cp "$DATA/trenes-gtfs.zip" "$DATA/mirror/"
# Replays an expired timetable on current dates (no-op for a current feed). Legs from it are flagged approximate.
python3 -I "$ROLL" "$DATA/trenes-gtfs.zip"
# Lines parsed from current operator PDFs (committed GTFS, see timetables/). Also removes the 2020 TRE routes they replace.
python3 -I "$OTP_DIR/timetables/pack.py" "$DATA/timetables-gtfs.zip" TRE="$DATA/trenes-gtfs.zip"
# Crop every feed to the graph area (GRAPH_BBOX, as the streets): the bus timetables are most of the graph's size.
for f in "$DATA"/*-gtfs.zip; do python3 -I "$(dirname "$0")/clip-gtfs.py" "$f" "$GRAPH_BBOX"; done
# One trip instead of a copy per day type (lossless; ~1/3 of the bus trips).
for f in "$DATA"/*-gtfs.zip; do python3 -I "$(dirname "$0")/dedupe-gtfs.py" "$f"; done
# Evenly spaced bus runs → frequencies.txt (exact times kept; ~40% less heap). Buses only: the app shows "every N min"
# for them, while subte and trains keep their own timetables.
python3 -I "$(dirname "$0")/freq-gtfs.py" "$DATA/colectivos-gtfs.zip"
for f in "$DATA"/*-gtfs.zip; do unzip -tq "$f" >/dev/null && echo "ok  $(basename "$f") $(du -h "$f" | cut -f1)"; done
