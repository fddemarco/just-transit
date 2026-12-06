#!/usr/bin/env bash
# Fetch the CI-built graph for the pinned OTP version (see .github/workflows/otp-graph.yml), then run serve.sh
# or `docker compose up otp` at the repo root.
# Usage: download-graph.sh
#   GRAPH_REPO=owner/repo overrides the repo (default: this checkout's GitHub origin).
source "$(dirname "$0")/_common.sh"
repo="${GRAPH_REPO:-$(git -C "$OTP_DIR" remote get-url origin | sed -E 's#(git@github.com:|https://github.com/)##; s#\.git$##')}"
url="https://github.com/$repo/releases/download/otp-graph-$OTP_VERSION/graph.obj.zst"
echo "↓ $url"
curl -fL --retry 3 "$url" | zstd -d -q -f -o "$DATA/graph.obj.tmp"
mv "$DATA/graph.obj.tmp" "$DATA/graph.obj"
ls -lh "$DATA/graph.obj"
serve_config >/dev/null # router-config.serve.json, mounted by compose.yaml
