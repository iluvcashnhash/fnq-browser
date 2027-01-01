#!/bin/bash
# Puts the pinned Android platform, against which the app is compiled, into $ANDROID_HOME if it is not there.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
cache=${FNQ_CACHE:-$here/cache}
to="$ANDROID_HOME/platforms/android-37.2"
[ ! -f "$to/android.jar" ] || exit 0
"$here/fetch.sh" https://dl.google.com/android/repository/platform-37.2_r02.zip sha1 d52b3062af96f7c4dfdca5a479cd1db33ae83762 "$cache/platform-37.2_r02.zip"
part=$(mktemp -d); trap 'rm -rf "$part"' EXIT
unzip -q "$cache/platform-37.2_r02.zip" -d "$part"
mkdir -p "$ANDROID_HOME/platforms"
mv "$part"/*/ "$to"
