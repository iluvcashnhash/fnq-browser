#!/bin/bash
# Turns a checkout of helium-macos, helium-linux or helium-windows into the sources of FnQ:
#   engine/prepare.sh <checkout> [<number of the build>]
# Afterwards Helium's own steps build it. The checkout must be fresh, at the commit in engine/helium.txt,
# engine/helium-linux.txt or engine/helium-windows.txt.
set -euo pipefail
engine=$(cd "$(dirname "$0")" && pwd)
helium=$(cd "${1:?usage: prepare.sh <checkout of helium-macos, helium-linux or helium-windows> [<number of the build>]}" && pwd)
system=; commit=helium.txt
for other in linux windows; do
  if [ -e "$helium/flags.$other.gn" ]; then system=--$other; commit=helium-$other.txt; fi
done
[ "$(git -C "$helium" rev-parse HEAD)" = "$(cat "$engine/$commit")" ] || { echo "the checkout is at another commit than engine/$commit" >&2; exit 1; }
[ ! -e "$helium/fnq" ] || { echo "$helium is prepared already" >&2; exit 1; }
python3 "$engine/tools/layer.py" $system "$helium/fnq" "${2:-}"
python3 "$engine/tools/brand.py" "$helium"
# Helium's own last number starts anew with each of its versions. Ours is the number of the build, so that every build
# is newer than the one before it, also on the same Helium.
if [ -n "${2:-}" ]; then echo "$2" > "$helium/revision.txt"; fi
[ -z "$system" ] || exit 0

# macOS 26 takes the icon from Assets.car and older versions from app.icns. The first needs the whole Xcode.
assets="$helium/resources/assets"
rm "$assets/Assets.car"
if [ -z "${FNQ_WITHOUT_ICON:-}" ]; then
  xcrun actool --compile "$assets" --platform macosx --minimum-deployment-target 12.0 --app-icon AppIcon \
    --output-partial-info-plist "$(mktemp)" --errors --warnings "$assets/Assets.xcassets"
  # actool writes its own small AppIcon.icns next to it. Ours has every size.
  rm -f "$assets/AppIcon.icns"
  [ -s "$assets/Assets.car" ]
fi
