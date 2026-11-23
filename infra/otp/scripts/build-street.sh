#!/usr/bin/env bash
# Stage 1 (slow, RAM-heavy, occasional — run on the laptop): OSM → streetGraph.obj
source "$(dirname "$0")/_common.sh"
[ -f "$DATA/amba.osm.pbf" ] || "$(dirname "$0")/fetch-osm.sh"
time otp "$IMAGE" --buildStreet /var/opentripplanner
ls -lh "$DATA/streetGraph.obj"
echo "Upload streetGraph.obj to graph storage so the daily transit build can use it."
