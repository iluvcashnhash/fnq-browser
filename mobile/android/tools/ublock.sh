#!/bin/bash
# ublock.sh <folder>: puts uBlock Origin there, as its makers published it, with one default changed.
set -euo pipefail
version=1.78.2
sum=8e2ab7a53250b3543318fe5bf98c5017333296b5d24d6070add67142818d10fe
here=$(cd "$(dirname "$0")" && pwd)
to=$1
cache=${FNQ_CACHE:-$here/cache}
file="$cache/ublock-$version.xpi"
"$here/fetch.sh" "https://github.com/gorhill/uBlock/releases/download/$version/uBlock0_$version.firefox.signed.xpi" sha256 $sum "$file"
rm -rf "$to"; mkdir -p "$to"
unzip -q "$file" -d "$to"
# The app speaks only to sites that the person opens. New lists come with new versions of the app.
line='    autoUpdate: true,'
[ "$(grep -cFx "$line" "$to/js/background.js")" = 1 ] || { echo "uBlock Origin has changed how it sets autoUpdate" >&2; exit 1; }
sed -i "s/^$line\$/    autoUpdate: false,/" "$to/js/background.js"
# Its signature does not fit any more, and a part of the app needs none.
rm -rf "$to/META-INF"
