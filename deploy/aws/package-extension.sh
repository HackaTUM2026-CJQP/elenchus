#!/usr/bin/env bash
# Builds the Chrome extension against the hosted backend and zips it together
# with INSTALL.txt into extension/.output/elenchus-<version>-chrome.zip, the
# file to hand to students. It builds a copy of extension/ in a temporary
# folder, so your extension/.env and the development build in
# extension/.output/chrome-mv3 stay as they are.
#
#   deploy/aws/package-extension.sh
#
# Needs Node 22.18+, `npm ci` in extension/ and a lib/api-client generated
# from the deployed backend's API. ELENCHUS_BACKEND_URL overrides the URL.
set -euo pipefail

backend_url="${ELENCHUS_BACKEND_URL:-https://35-157-177-131.sslip.io}"

here="$(cd "$(dirname "$0")" && pwd)"
ext="$(git -C "$here" rev-parse --show-toplevel)/extension"
stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT

if [ -n "$(git -C "$ext" status --porcelain -- .)" ]; then
  echo "Warning: extension/ has uncommitted changes; they go into the zip." >&2
fi

# A production build (other WXT modes bundle React's development build).
rsync -a --exclude /node_modules --exclude /.output --exclude /.wxt \
  --exclude '/.env*' "$ext/" "$stage/extension/"
ln -s "$ext/node_modules" "$stage/extension/node_modules"
printf 'WXT_BACKEND_URL=%s\n' "$backend_url" > "$stage/extension/.env"
(cd "$stage/extension" && npx wxt build)

version="$(cd "$ext" && node -p 'require("./package.json").version')"
name="elenchus-$version-chrome"
mkdir -p "$stage/zip" "$ext/.output"
cp -R "$stage/extension/.output/chrome-mv3" "$stage/zip/$name"
sed -e "s|@VERSION@|$version|g" -e "s|@BACKEND_URL@|$backend_url|g" \
  "$here/INSTALL.txt" > "$stage/zip/$name/INSTALL.txt"

rm -f "$ext/.output/$name.zip"
(cd "$stage/zip" && zip -rqX "$ext/.output/$name.zip" "$name")
echo "Packaged $ext/.output/$name.zip"
