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
# The area the graph covers (left,bottom,right,top): CABA plus ~1.5 km, so trips to stations and stops just past the
# General Paz and the Riachuelo still work. fetch-osm.sh crops the streets and fetch-gtfs.sh the timetables to it.
# Set it to the AMBA bbox (-59.3,-35.2,-57.8,-34.1) for the whole metro area: ~2x the RAM (see README.md).
GRAPH_BBOX="${GRAPH_BBOX:--58.55,-34.72,-58.32,-34.51}"
command -v docker >/dev/null || { echo "docker is required (on WSL: enable Docker Desktop WSL integration)"; exit 1; }
# serve_config: writes $DATA/router-config.serve.json, the router-config.json to serve with, and prints its path.
# Without API Transporte credentials the Ecobici updater is dropped: Ecobici's live GBFS has no open-data copy, and
# OTP refuses to start when the ${APITRANSPORTE_CLIENT_ID} it interpolates is unset (and starts ~1 min late if empty).
serve_config() {
  local out="$DATA/router-config.serve.json"
  python3 -I -c 'import json, sys
c = json.load(open(sys.argv[1]))
if not sys.argv[3]:
    c["updaters"] = [u for u in c.get("updaters", []) if "apitransporte" not in u.get("url", "")]
json.dump(c, open(sys.argv[2], "w"), indent=2)' "$OTP_DIR/router-config.json" "$out" \
    "$([ -n "${APITRANSPORTE_CLIENT_ID:-}" ] && [ -n "${APITRANSPORTE_CLIENT_SECRET:-}" ] && echo yes)"
  echo "$out"
}
otp() { # the image entrypoint appends /var/opentripplanner/ itself
  docker run --rm -e JAVA_TOOL_OPTIONS="-Xmx${OTP_HEAP}" \
    -v "$DATA:/var/opentripplanner" \
    -v "$OTP_DIR/build-config.json:/var/opentripplanner/build-config.json:ro" \
    "$@"
}

# download <out> <url> [<mirror url> ...]
# Big public downloads (the City CDN cut a 200 MB feed at ~95%) are made resumable and cached:
# - A HEAD request reads ETag / Last-Modified. If they match the copy in $CACHE (kept between CI runs by actions/cache),
#   nothing is downloaded.
# - If the server accepts byte ranges and aria2c is installed, the file is fetched in 8 parallel chunks; otherwise curl
#   fetches it in one stream. Either way a cut-off transfer resumes from where it stopped instead of restarting.
# - Mirrors are tried in order when a URL keeps failing; with every source down, an older cached copy is used.
CACHE="${DOWNLOAD_CACHE:-$DATA/cache}"
# This repo's `data-mirror` release: open-data inputs as last downloaded by CI (.github/workflows/otp-graph.yml uploads
# $DATA/mirror/*). Durable, unlike actions/cache, which evicts entries unused for 7 days.
REPO="${GITHUB_REPOSITORY:-$(git -C "$OTP_DIR" remote get-url origin 2>/dev/null | sed -E 's#(git@github.com:|https://github.com/)##; s#\.git$##')}"
MIRROR="https://github.com/$REPO/releases/download/data-mirror"
NET=(--connect-timeout 30 --speed-limit 10000 --speed-time 60)
download() {
  local out="$1" url key cached headers validator ranges attempt tries ok stale=""; shift
  mkdir -p "$CACHE"
  for url in "$@"; do
    key="$(printf '%s' "$url" | sha256sum | cut -c1-12)-$(basename "${url%%\?*}")"
    cached="$CACHE/$key"
    [ -z "$stale" ] && [ -s "$cached" ] && stale="$cached"
    headers="$(curl -fsSIL "${NET[@]}" "$url" 2>/dev/null | tr -d '\r' || true)"
    validator="$(printf '%s\n' "$headers" | grep -iE '^(etag|last-modified|content-length):' | tr 'A-Z' 'a-z' | sort | tr '\n' ' ' || true)"
    ranges=no; [ -z "$headers" ] && ranges=unknown # HEAD failed: server down or refusing, so back off longer
    printf '%s\n' "$headers" | grep -qi '^accept-ranges: *bytes' && ranges=yes
    echo "↓ $(basename "$out") ← $url (byte ranges: $ranges)"
    if [ -s "$cached" ] && [ -n "$validator" ] && [ "$validator" = "$(cat "$cached.validator" 2>/dev/null)" ]; then
      echo "  unchanged since the cached copy: not downloading"
      cp "$cached" "$out"; return 0
    fi
    # Without byte ranges every retry starts over, so move on to a mirror sooner.
    case "$ranges" in yes) tries=6 ;; unknown) tries=4 ;; *) tries=2 ;; esac
    for attempt in $(seq "$tries"); do
      ok=0
      if [ "$ranges" = yes ] && [[ "$url" == http* ]] && command -v aria2c >/dev/null; then
        # -c resumes each chunk from aria2c's .aria2 control file after a cut-off.
        aria2c -q -c -x 8 -s 8 -k 8M --max-tries=3 --retry-wait=5 --connect-timeout=30 --timeout=60 \
          --lowest-speed-limit=10K --file-allocation=none -d "$CACHE" -o "$key.part" "$url" && ok=1
      elif [ "$ranges" = yes ]; then
        curl -fL --no-progress-meter "${NET[@]}" -C - -o "$cached.part" "$url" && ok=1
      else
        rm -f "$cached.part" # no resume possible: start over
        curl -fL --no-progress-meter "${NET[@]}" -o "$cached.part" "$url" && ok=1
      fi
      if [ "$ok" = 1 ]; then
        mv "$cached.part" "$cached"; rm -f "$cached.part.aria2"
        printf '%s' "$validator" >"$cached.validator"
        cp "$cached" "$out"; echo "  done ($(du -h "$out" | cut -f1), attempt $attempt)"
        return 0
      fi
      echo "::warning::download of $url failed (attempt $attempt/$tries), $([ "$ranges" = yes ] && echo resuming || echo restarting)"
      sleep $((attempt * 15))
    done
  done
  if [ -n "$stale" ]; then
    echo "::warning::all sources failed: using the cached copy of $(basename "$out")"
    cp "$stale" "$out"; return 0
  fi
  echo "::error::could not download $(basename "$out")"
  return 1
}
