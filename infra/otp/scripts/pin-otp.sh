#!/usr/bin/env bash
# Pin OTP to <version>: pulls the tag and writes repo:tag@digest to OTP_IMAGE, so tag and digest can't drift apart.
# Also replace packages/core/test/otp-<ver>.schema.graphqls and run the core tests.
set -euo pipefail
version="${1:?usage: pin-otp.sh <version>, e.g. 2.10.0}"
repo=opentripplanner/opentripplanner
docker pull -q "$repo:$version" >/dev/null
digest="$(docker inspect "$repo:$version" --format '{{index .RepoDigests 0}}')"
echo "$repo:$version@${digest#*@}" | tee "$(dirname "$0")/../OTP_IMAGE"
# compose.yaml serves the same image.
sed -i.bak -E "s#image: $repo:[^ ]+#image: $repo:$version@${digest#*@}#" "$(dirname "$0")/../../../compose.yaml"
rm -f "$(dirname "$0")/../../../compose.yaml.bak"
