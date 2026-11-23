# Shared by the build/serve scripts. Same pinned OTP image for building AND serving:
# graph.obj / streetGraph.obj are only readable by the exact version that wrote them.
set -euo pipefail
OTP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA="$OTP_DIR/data"
OTP_VERSION="$(cat "$OTP_DIR/OTP_VERSION")"
IMAGE="opentripplanner/opentripplanner:${OTP_VERSION}"
[ -f "$OTP_DIR/.env" ] && set -a && . "$OTP_DIR/.env" && set +a
OTP_HEAP="${OTP_HEAP:-6g}"
command -v docker >/dev/null || { echo "docker is required (on WSL: enable Docker Desktop WSL integration)"; exit 1; }
otp() {
  docker run --rm -e JAVA_TOOL_OPTIONS="-Xmx${OTP_HEAP}" \
    -e APITRANSPORTE_CLIENT_ID -e APITRANSPORTE_CLIENT_SECRET \
    -v "$DATA:/var/opentripplanner" \
    -v "$OTP_DIR/build-config.json:/var/opentripplanner/build-config.json:ro" \
    -v "$OTP_DIR/router-config.json:/var/opentripplanner/router-config.json:ro" \
    "$@"
}
