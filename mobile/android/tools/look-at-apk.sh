#!/bin/bash
# look-at-apk.sh <apk>: says how large it is and refuses one that a phone with memory pages of 16 KB cannot start.
set -euo pipefail
tools="$ANDROID_HOME/build-tools/37.0.0"
"$tools/zipalign" -c -P 16 4 "$1" || { echo "not aligned to 16 KB" >&2; exit 1; }
part=$(mktemp -d); trap 'rm -rf "$part"' EXIT
unzip -q "$1" 'lib/*' -d "$part"
for lib in "$part"/lib/*/*.so; do
  readelf -lW "$lib" | awk -v lib="$(basename "$lib")" '$1 == "LOAD" && strtonum($NF) < 16384 { print lib " has a part aligned to " $NF; bad = 1 } END { exit bad }' >&2 || exit 1
done
echo "### $(basename "$1")"
echo "- $(( $(stat -c %s "$1") / 1048576 )) MB, of them $(( $(du -cb "$part"/lib/*/*.so | tail -1 | cut -f1) / 1048576 )) MB libraries of the engine; aligned to 16 KB"
"$tools/aapt2" dump badging "$1" | grep -E "^(package|minSdkVersion|targetSdkVersion|native-code)" | sed 's/^/- /'
echo "- asks for: $("$tools/aapt2" dump permissions "$1" | grep -oE "uses-permission: name='[^']+'" | cut -d"'" -f2 | sed 's/.*\.//' | sort | paste -sd' ' -)"
