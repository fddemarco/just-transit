#!/usr/bin/env bash
# Replace release assets without a window where a half-uploaded file is served.
# Usage: publish-asset.sh <tag> <file>...   (needs gh with GH_TOKEN; the release must exist)
# Each file is uploaded as <name>.partial; only once that upload is complete is the old <name> deleted and the
# new one renamed to <name>. A cancelled or failed upload leaves the old asset in place.
set -euo pipefail
tag="$1"; shift
repo="${GITHUB_REPOSITORY:?}"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
release_id="$(gh api "repos/$repo/releases/tags/$tag" --jq .id)"
asset_id() { gh api "repos/$repo/releases/$release_id/assets?per_page=100" --jq ".[] | select(.name == \"$1\") | .id"; }
for f in "$@"; do
  name="$(basename "$f")"
  ln -f "$f" "$tmp/$name.partial" 2>/dev/null || cp "$f" "$tmp/$name.partial"
  gh release upload "$tag" "$tmp/$name.partial" --clobber
  new="$(asset_id "$name.partial")"
  old="$(asset_id "$name")"
  [ -n "$old" ] && gh api -X DELETE "repos/$repo/releases/assets/$old"
  gh api -X PATCH "repos/$repo/releases/assets/$new" -f name="$name" --jq '"published \(.name) (\(.size) bytes)"'
done
