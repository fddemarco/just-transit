#!/usr/bin/env bash
# Transit schedules. Run before every daily transit build.
source "$(dirname "$0")/_common.sh"
: "${APITRANSPORTE_CLIENT_ID:?set it in infra/otp/.env}" "${APITRANSPORTE_CLIENT_SECRET:?set it in infra/otp/.env}"
auth="client_id=${APITRANSPORTE_CLIENT_ID}&client_secret=${APITRANSPORTE_CLIENT_SECRET}"
base=https://apitransporte.buenosaires.gob.ar
curl -fL --retry 3 -o "$DATA/colectivos-gtfs.zip" "$base/colectivos/feed-gtfs?$auth"
curl -fL --retry 3 -o "$DATA/subtes-gtfs.zip" "$base/subtes/feed-gtfs?$auth"
# Trains: no current public feed exists (checked 2026-11). The default is the City's open-data copy of the
# Trenes Argentinos feed: a Feb–Apr 2020 timetable without Urquiza / Belgrano Norte. Override with TRENES_GTFS_URL.
curl -fL --retry 3 -o "$DATA/trenes-gtfs.zip" \
  "${TRENES_GTFS_URL:-https://cdn.buenosaires.gob.ar/datosabiertos/datasets/trenes-gtfs/trenes-gtfs.zip}"
# Replays an expired timetable on current dates (no-op for a current feed). Legs from it are flagged approximate.
python3 -I "$(dirname "$0")/roll-gtfs-calendar.py" "$DATA/trenes-gtfs.zip"
# Lines parsed from current operator PDFs (committed GTFS, see timetables/). Also removes the 2020 TRE routes they replace.
python3 -I "$OTP_DIR/timetables/pack.py" "$DATA/timetables-gtfs.zip" TRE="$DATA/trenes-gtfs.zip"
for f in "$DATA"/*-gtfs.zip; do unzip -tq "$f" >/dev/null && echo "ok  $(basename "$f") $(du -h "$f" | cut -f1)"; done
