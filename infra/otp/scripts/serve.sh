#!/usr/bin/env bash
# Serve a prebuilt graph.obj (no building on the server). GraphQL at http://localhost:8080/otp/gtfs/v1
# (`docker compose up otp` at the repo root does the same, with the config download-graph.sh writes.)
source "$(dirname "$0")/_common.sh"
# router-config.json (and the Ecobici credentials it interpolates) is only mounted for serving.
[ -n "${APITRANSPORTE_CLIENT_ID:-}" ] && [ -n "${APITRANSPORTE_CLIENT_SECRET:-}" ] ||
  echo "no API Transporte credentials: serving without Ecobici bike share"
config="$(serve_config)"
otp -p 8080:8080 -e APITRANSPORTE_CLIENT_ID -e APITRANSPORTE_CLIENT_SECRET \
  -v "$config:/var/opentripplanner/router-config.json:ro" \
  "$IMAGE" --load --serve
