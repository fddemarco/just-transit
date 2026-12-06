#!/usr/bin/env bash
# Prints the age in whole days of a release asset, or "missing" when the release or the asset doesn't exist or the
# timestamp can't be read. Callers treat anything that isn't a number as "rebuild".
# Usage: asset-age.sh <tag> <asset name>   (needs gh with GH_TOKEN and GITHUB_REPOSITORY)
set -uo pipefail
tag="$1" name="$2"
# On an HTTP error gh prints the error JSON to stdout and exits non-zero: only trust the output on success.
if ! updated="$(gh api "repos/${GITHUB_REPOSITORY:?}/releases/tags/$tag" \
  --jq ".assets[] | select(.name == \"$name\") | .updated_at" 2>/dev/null)"; then
  echo missing; exit 0
fi
# Expect exactly one ISO 8601 UTC timestamp, e.g. 2026-12-06T22:46:27Z.
if ! [[ "$updated" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$ ]]; then
  echo missing; exit 0
fi
if ! then_s="$(date -u -d "$updated" +%s 2>/dev/null)"; then
  echo missing; exit 0
fi
echo $(( ( $(date -u +%s) - then_s ) / 86400 ))
