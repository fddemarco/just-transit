#!/usr/bin/env bash
# Prints a small text release asset (e.g. graph.inputs), or nothing when the release or the asset doesn't exist.
# Usage: asset-text.sh <tag> <asset name>   (needs gh with GH_TOKEN and GITHUB_REPOSITORY)
set -uo pipefail
tag="$1" name="$2"
id="$(gh api "repos/${GITHUB_REPOSITORY:?}/releases/tags/$tag" --jq ".assets[] | select(.name == \"$name\") | .id" 2>/dev/null)" ||
  exit 0
[[ "$id" =~ ^[0-9]+$ ]] || exit 0
gh api -H 'Accept: application/octet-stream' "repos/$GITHUB_REPOSITORY/releases/assets/$id" 2>/dev/null | head -c 4096 || true
