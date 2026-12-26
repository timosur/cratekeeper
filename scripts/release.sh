#!/bin/sh
# Releases a version: npm run release 0.7.0
# Sets the version, makes the README's tour and the web page's pictures again, pushes main (which runs all checks) and then the tag,
# which has GitHub build and publish the app.
set -eu
version=${1:-}
cd "$(dirname "$0")/.."

echo "$version" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' || { echo "Give the new version, e.g. npm run release 0.7.0" >&2; exit 1; }
[ "$(git branch --show-current)" = main ] || { echo "Releases are made from main." >&2; exit 1; }
[ -z "$(git status --porcelain)" ] || { echo "Commit or stash your changes first." >&2; exit 1; }
git fetch --quiet --tags origin main
[ "$(git rev-parse HEAD)" = "$(git rev-parse FETCH_HEAD)" ] || { echo "main differs from GitHub. Pull or push first." >&2; exit 1; }
! git rev-parse --quiet --verify "refs/tags/v$version" >/dev/null || { echo "v$version exists already." >&2; exit 1; }

# A step that fails leaves nothing half changed behind.
trap 'git checkout --quiet -- . ; echo "Not released." >&2' EXIT
sed -i '' "s/^  \"version\": \".*\"/  \"version\": \"$version\"/" src-tauri/tauri.conf.json
sed -i '' "1,/^version = /s/^version = \".*\"/version = \"$version\"/" src-tauri/Cargo.toml
(cd src-tauri && cargo update --quiet --offline --package app)
npm run tour
git commit --quiet --all --message "chore: release v$version"
trap - EXIT

# If the checks fail here: fix, commit, push main, then push the tag by hand.
git push origin main
git tag "v$version"
git push origin "v$version"
echo "GitHub is building v$version: https://github.com/timosur/cratekeeper/actions"
