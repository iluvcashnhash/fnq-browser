#!/bin/bash
# Puts fnq's programs into the finished app, signs it and packs it:
#   engine/package.sh <Chromium's src folder> <folder with fnq's programs> <new folder for the result> [<number of the build>]
# Without an Apple certificate the signature is a local one, and macOS asks before the first start.
set -euo pipefail
src=$(cd "$1" && pwd); programs=$(cd "$2" && pwd)
mkdir "$3"; out=$(cd "$3" && pwd)
cd "$(dirname "$0")/.."
app="$src/out/Default/FnQ.app"

"$programs/fnq-host" bundle "$app"
# The pages of fnq come out of the browser's own packed resources. But before the browser runs one of its scripts on a
# site, it looks for the file on the disk, in the folder that belongs to this part.
layer=$(mktemp -d)
python3 engine/tools/layer.py "$layer/layer" "${4:-}"
inside="$app/Contents/Frameworks/FnQ Framework.framework/Versions/Current/Resources/fnq"
mkdir "$inside"
ditto "$layer/layer/chromium/third_party/fnq/extension" "$inside"
cp LICENSE "$app/Contents/Resources/fnq/LICENSE.txt"
cp "$programs/THIRD-PARTY.txt" "$app/Contents/Resources/fnq/"

xattr -cs "$app"
for program in "$app"/Contents/Helpers/fnq-*; do codesign --force --sign - "$program"; done
codesign --force --deep --sign - "$app"
codesign --verify --deep --strict "$app"
node engine/tools/try-programs.mjs "$app"

name=$(/usr/libexec/PlistBuddy -c "Print :CFBundleIdentifier" "$app/Contents/Info.plist")
[ "$name" = browser.fnq.FnQ ] || { echo "the app is called $name" >&2; exit 1; }
[ -d "$app/Contents/Frameworks/FnQ Framework.framework/Versions/Current/Frameworks/Sparkle.framework" ] || { echo "the updater is missing" >&2; exit 1; }
[ "$(/usr/libexec/PlistBuddy -c "Print :SUPublicEDKey" "$app/Contents/Info.plist")" = "$(cat engine/updates.pub)" ] || { echo "the app would trust the updates of another key" >&2; exit 1; }

# On an image with Apple's older file system every file gets a mark of the Finder, and then a strict check of the signature fails.
stage=$(mktemp -d)
ditto "$app" "$stage/FnQ.app"
ln -s /Applications "$stage/Applications"
hdiutil create -fs APFS -format ULMO -volname FnQ -srcfolder "$stage" "$out/FnQ-arm64.dmg"
mkdir "$stage/image"
hdiutil attach -readonly -nobrowse -noautoopen -mountpoint "$stage/image" "$out/FnQ-arm64.dmg"
codesign --verify --deep --strict "$stage/image/FnQ.app"
hdiutil detach "$stage/image"
(cd "$out" && shasum -a 256 FnQ-arm64.dmg | tee sha256.txt)
# For publish.sh, which runs where no app can be opened.
/usr/libexec/PlistBuddy -c "Print :CFBundleVersion" "$app/Contents/Info.plist" > "$out/version.txt"
/usr/libexec/PlistBuddy -c "Print :LSMinimumSystemVersion" "$app/Contents/Info.plist" > "$out/system.txt"
[ -z "${4:-}" ] || [[ $(cat "$out/version.txt") == *."$4" ]] || { echo "the version does not end with the number of the build" >&2; exit 1; }
