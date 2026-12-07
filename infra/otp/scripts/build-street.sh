#!/usr/bin/env bash
# Stage 1: OSM → streetGraph.obj. CABA: ~15 s, ~1.5 GB RAM, ~21 MB output; AMBA: ~30 s, ~2.4 GB, ~86 MB
# (measured 2026-12, OTP 2.10).
source "$(dirname "$0")/_common.sh"
[ -f "$DATA/area.osm.pbf" ] || "$(dirname "$0")/fetch-osm.sh"
time otp "$IMAGE" --buildStreet
ls -lh "$DATA/streetGraph.obj"
