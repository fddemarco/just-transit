#!/usr/bin/env bash
# Stage 1: OSM → streetGraph.obj. AMBA bbox: ~1 min, ~2 GB RAM, ~80 MB output (measured 2026-11, OTP 2.10).
source "$(dirname "$0")/_common.sh"
[ -f "$DATA/amba.osm.pbf" ] || "$(dirname "$0")/fetch-osm.sh"
time otp "$IMAGE" --buildStreet
ls -lh "$DATA/streetGraph.obj"
