#!/usr/bin/env bash
# Prints a fingerprint of the committed files that decide what the OTP graph contains: the pinned OTP version, the build
# config, the fetch / crop / build scripts and the committed timetables. The graph workflow publishes it next to the
# graph (graph.inputs) and rebuilds when it differs, so a change to any of these reaches users on the next release
# without deleting the published graph by hand. Tests, docs and serve-only scripts are left out on purpose.
# Uses git's blob ids (content only), so it is the same on any checkout of the same commit.
# Usage: inputs-fingerprint.sh   (from anywhere inside the repo)
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
paths=(
  infra/otp/OTP_IMAGE
  infra/otp/build-config.json
  infra/otp/scripts/_common.sh
  infra/otp/scripts/fetch-osm.sh
  infra/otp/scripts/fetch-gtfs.sh
  infra/otp/scripts/build-street.sh
  infra/otp/scripts/build-transit.sh
  infra/otp/scripts/clip-gtfs.py
  infra/otp/scripts/dedupe-gtfs.py
  infra/otp/scripts/freq-gtfs.py
  infra/otp/scripts/roll-gtfs-calendar.py
  infra/otp/timetables/pack.py
  infra/otp/timetables/lines.json
  infra/otp/timetables/gtfs
)
listed="$(git ls-files -s -- "${paths[@]}")"
[ -n "$listed" ] || { echo "inputs-fingerprint: none of the input files are tracked" >&2; exit 1; }
printf '%s\n' "$listed" | sha256sum | cut -d' ' -f1
