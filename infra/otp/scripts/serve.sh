#!/usr/bin/env bash
# Serve a prebuilt graph.obj (no building on the server). GraphQL at http://localhost:8080/otp/gtfs/v1
source "$(dirname "$0")/_common.sh"
# router-config.json (and the Ecobici credentials it interpolates) is only mounted for serving.
config="$OTP_DIR/router-config.json"
if [ -z "${APITRANSPORTE_CLIENT_ID:-}" ] || [ -z "${APITRANSPORTE_CLIENT_SECRET:-}" ]; then
  # Ecobici's live GBFS is only served by API Transporte and has no open-data copy: serve without bike share.
  echo "no API Transporte credentials: serving without Ecobici bike share"
  config="$DATA/router-config.no-ecobici.json"
  python3 -I -c 'import json, sys
c = json.load(open(sys.argv[1]))
c["updaters"] = [u for u in c.get("updaters", []) if "apitransporte" not in u.get("url", "")]
json.dump(c, open(sys.argv[2], "w"), indent=2)' "$OTP_DIR/router-config.json" "$config"
fi
otp -p 8080:8080 -e APITRANSPORTE_CLIENT_ID -e APITRANSPORTE_CLIENT_SECRET \
  -v "$config:/var/opentripplanner/router-config.json:ro" \
  "$IMAGE" --load --serve
