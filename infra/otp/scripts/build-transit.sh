#!/usr/bin/env bash
# Stage 2 (fast, daily): streetGraph.obj + GTFS → graph.obj
source "$(dirname "$0")/_common.sh"
[ -f "$DATA/streetGraph.obj" ] || { echo "missing streetGraph.obj: run build-street.sh (or download it from graph storage)"; exit 1; }
"$(dirname "$0")/fetch-gtfs.sh"
time otp "$IMAGE" --loadStreet --save /var/opentripplanner
ls -lh "$DATA/graph.obj"
