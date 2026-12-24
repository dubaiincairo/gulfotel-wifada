#!/usr/bin/env bash
# Builds the Wifada preview into gulfotel/preview/dist. Needs frontend/node_modules.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"
app="$here/.build"
rm -rf "$app" "$here/dist"
mkdir -p "$app"
cp -R "$root/frontend/src" "$root/frontend/package.json" "$root/frontend/tsconfig.json" "$app/"
ln -s "$root/frontend/node_modules" "$app/node_modules"
mkdir "$app/public" && cp "$root"/frontend/public/wifada-*.svg "$app/public/"
cp -R "$here"/src/. "$app/src/"
cp "$here/index.html" "$here/vite.config.ts" "$app/"
python3 "$here/prepare.py" "$root" "$app"
(cd "$app" && node node_modules/vite/bin/vite.js build)
mv "$app/dist" "$here/dist"
rm -rf "$app"
