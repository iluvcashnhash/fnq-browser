#!/bin/bash
# The tests that need no phone. `tools/check.sh rules` runs those with "rules" in their name, `--pictures <dir>` draws the screens.
set -euo pipefail
cd "$(dirname "$0")/.."
# Apple's command line tools for macOS 27 come without a part that SwiftUI needs. With the SDK before it they do without it.
tools=$(xcode-select -p) old=/Library/Developer/CommandLineTools/SDKs/MacOSX26.sdk
if [ -z "${SDKROOT:-}" ] && [[ $tools == *CommandLineTools ]] && [ ! -e "$tools/usr/lib/swift/host/plugins/libSwiftUIMacros.dylib" ] && [ -d "$old" ]; then export SDKROOT=$old; fi
[ -d Sources/FnqKit/Resources/shared ] || tools/shared.sh
out=$(swift build --product fnq-checks 2>&1) || { grep -E "error:" <<<"$out" | grep -v PlatformPath | sort -u; exit 1; }
grep -E "warning: " <<<"$out" | grep -vE "XCTest|cannot be used to satisfy nonisolated" | sort -u || true
exec "$(swift build --show-bin-path 2>/dev/null)/fnq-checks" "$@"
