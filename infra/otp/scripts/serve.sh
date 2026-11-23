#!/usr/bin/env bash
# Serve a prebuilt graph.obj (no building on the server). GraphQL at http://localhost:8080/otp/gtfs/v1
source "$(dirname "$0")/_common.sh"
otp -p 8080:8080 "$IMAGE" --load --serve /var/opentripplanner
