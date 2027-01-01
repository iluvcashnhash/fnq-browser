#!/bin/bash
# Runs the pinned Gradle in this project: tools/gradle.sh :app:assembleArm64Debug
set -euo pipefail
version=9.9.4
sum=b2e9488498a2495d12f499d55c9a16fc48b1961ef051d384e13276e333de9f9b
here=$(cd "$(dirname "$0")" && pwd)
cache=${FNQ_CACHE:-$here/cache}
"$here/fetch.sh" "https://services.gradle.org/distributions/gradle-$version-bin.zip" sha256 $sum "$cache/gradle-$version.zip"
[ -x "$cache/gradle-$version/bin/gradle" ] || unzip -q -o "$cache/gradle-$version.zip" -d "$cache"
exec "$cache/gradle-$version/bin/gradle" -p "$here/.." "$@"
