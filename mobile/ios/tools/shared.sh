#!/bin/bash
# Brings what the phone shares with the computer from extension/. It is not kept a second time in git.
set -euo pipefail
cd "$(dirname "$0")/.."
from=../../extension
to=Sources/FnqKit/Resources/shared
rm -rf "$to" && mkdir -p "$to"
cp "$from/icons/ui.svg" "$from/icons/signs.svg" "$from/lib/sky/stars.json" "$from/lib/sky/LICENSE-stars.txt" "$to/"
for language in ru en; do cp "$from/_locales/$language/messages.json" "$to/$language.json"; done
