#!/bin/bash
# Makes App/FnQ.xcodeproj. Needs `xcodegen` in the PATH.
set -euo pipefail
cd "$(dirname "$0")/.."
tools/shared.sh
# Without them the app is built all the same: it says that nothing is blocked, and shows a board as a list.
mkdir -p lists pages
cd App && xcodegen generate --quiet && echo "App/FnQ.xcodeproj is ready"
