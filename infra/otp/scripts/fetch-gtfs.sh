#!/usr/bin/env bash
# Transit schedules. Run before every daily transit build.
source "$(dirname "$0")/_common.sh"
: "${APITRANSPORTE_CLIENT_ID:?set it in infra/otp/.env}" "${APITRANSPORTE_CLIENT_SECRET:?set it in infra/otp/.env}"
auth="client_id=${APITRANSPORTE_CLIENT_ID}&client_secret=${APITRANSPORTE_CLIENT_SECRET}"
base=https://apitransporte.buenosaires.gob.ar
curl -fL --retry 3 -o "$DATA/colectivos-gtfs.zip" "$base/colectivos/feed-gtfs?$auth"
curl -fL --retry 3 -o "$DATA/subtes-gtfs.zip" "$base/subtes/feed-gtfs?$auth"
if [ -n "${TRENES_GTFS_URL:-}" ]; then
  curl -fL --retry 3 -o "$DATA/trenes-gtfs.zip" "$TRENES_GTFS_URL"
else
  echo "WARN: TRENES_GTFS_URL not set; building without trains" >&2
  rm -f "$DATA/trenes-gtfs.zip"
fi
for f in "$DATA"/*-gtfs.zip; do unzip -tq "$f" >/dev/null && echo "ok  $(basename "$f") $(du -h "$f" | cut -f1)"; done
