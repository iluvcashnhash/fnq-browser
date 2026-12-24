#!/bin/bash
# Puts fnq's programs into the finished app, signs it and packs it:
#   engine/package.sh <Chromium's src folder> <folder with fnq's programs> <new folder for the result>
# Without an Apple certificate the signature is a local one, and macOS asks before the first start.
set -euo pipefail
src=$(cd "$1" && pwd); programs=$(cd "$2" && pwd)
mkdir "$3"; out=$(cd "$3" && pwd)
cd "$(dirname "$0")/.."
app="$src/out/Default/FnQ.app"

"$programs/fnq-host" bundle "$app"
cp LICENSE "$app/Contents/Resources/fnq/LICENSE.txt"
cp "$programs/THIRD-PARTY.txt" "$app/Contents/Resources/fnq/"

xattr -cs "$app"
for program in "$app"/Contents/Helpers/fnq-*; do codesign --force --sign - "$program"; done
codesign --force --deep --sign - "$app"
codesign --verify --deep --strict "$app"
node engine/tools/try-programs.mjs "$app"

name=$(/usr/libexec/PlistBuddy -c "Print :CFBundleIdentifier" "$app/Contents/Info.plist")
[ "$name" = browser.fnq.FnQ ] || { echo "the app is called $name" >&2; exit 1; }
[ ! -e "$app/Contents/Frameworks/FnQ Framework.framework/Versions/Current/Frameworks/Sparkle.framework" ] || { echo "Helium's updater is inside" >&2; exit 1; }

"$src/chrome/installer/mac/pkg-dmg" --sourcefile --source "$app" --target "$out/FnQ-arm64.dmg" --volname FnQ --format ULMO \
  --icon "$app/Contents/Resources/app.icns" --symlink /Applications:/Applications --verbosity 1
(cd "$out" && shasum -a 256 FnQ-arm64.dmg | tee sha256.txt)
