#!/usr/bin/env bash
# Serve a prebuilt graph.obj (no building on the server). GraphQL at http://localhost:8080/otp/gtfs/v1
source "$(dirname "$0")/_common.sh"
# router-config.json (and the Ecobici credentials it interpolates) is only mounted for serving.
otp -p 8080:8080 -e APITRANSPORTE_CLIENT_ID -e APITRANSPORTE_CLIENT_SECRET \
  -v "$OTP_DIR/router-config.json:/var/opentripplanner/router-config.json:ro" \
  "$IMAGE" --load --serve
