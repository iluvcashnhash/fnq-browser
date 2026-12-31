#!/bin/bash
# Lays the patches of FnQ on a small tree with only the files that they touch, in their order and without any give:
#   engine/tools/try-patches.sh <checkout after prepare.sh> <new folder>
# It takes a minute instead of hours. A patch that no longer fits stops it.
set -euo pipefail
helium=$(cd "$1" && pwd); mkdir "$2"; out=$(cd "$2" && pwd)
engine=$(cd "$(dirname "$0")/.." && pwd)
layer="$helium/fnq"
files=$(sed 's#^#'"$layer"'/patches/#' "$layer/patches/series" | xargs sed -n 's#^+++ b/##p' | sort -u)
# The setup page is not a part of Chromium. It comes in an archive of its own.
downloads() { python3 "$helium/helium-chromium/utils/downloads.py" "$@" -i "$helium/helium-chromium/deps.ini" -c "$out/cache" --components onboarding; }
mkdir -p "$out/cache" "$out/tree/components"
downloads retrieve --hide-progress-bar 2> "$out/download.txt" || { cat "$out/download.txt" >&2; exit 1; }
downloads unpack "$out/tree"
# shellcheck disable=SC2086
python3 "$engine/tools/tree.py" "$helium" "$out/tree" $(grep -v '^components/helium_onboarding/' <<< "$files") | tee "$out/helium.txt"
! grep -E '^BAD|: [0-9]{3}$' "$out/helium.txt" || { echo "a file is not there, or a patch of Helium does not fit" >&2; exit 1; }
while read -r patch; do
  echo "$patch"
  patch -p1 --forward --fuzz=0 --no-backup-if-mismatch -s -d "$out/tree" -i "$layer/patches/$patch"
done < "$layer/patches/series"
echo "All patches fit."
