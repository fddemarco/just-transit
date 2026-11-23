# Shared by the build/serve scripts. Same pinned OTP image for building AND serving:
# graph.obj / streetGraph.obj are only readable by the exact version that wrote them.
set -euo pipefail
OTP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA="$OTP_DIR/data"
# OTP_IMAGE pins repo:tag@digest. Docker resolves by digest (ignoring the tag), so the version is read from the tag
# and must match the digest. scripts/pin-otp.sh <version> rewrites both together.
IMAGE="$(cat "$OTP_DIR/OTP_IMAGE")"
OTP_VERSION="${IMAGE#*:}"; OTP_VERSION="${OTP_VERSION%@*}"
[ -f "$OTP_DIR/.env" ] && set -a && . "$OTP_DIR/.env" && set +a
OTP_HEAP="${OTP_HEAP:-6g}"
command -v docker >/dev/null || { echo "docker is required (on WSL: enable Docker Desktop WSL integration)"; exit 1; }
otp() { # the image entrypoint appends /var/opentripplanner/ itself
  docker run --rm -e JAVA_TOOL_OPTIONS="-Xmx${OTP_HEAP}" \
    -v "$DATA:/var/opentripplanner" \
    -v "$OTP_DIR/build-config.json:/var/opentripplanner/build-config.json:ro" \
    "$@"
}
