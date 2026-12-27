#!/bin/bash
# Makes the core for the iPhone app: mobile/core/out/ios/{FnqCore.xcframework,FnqCore.swift}.
# Needs Xcode and Rust with the targets aarch64-apple-ios and aarch64-apple-ios-sim.
set -euo pipefail
cd "$(dirname "$0")/../.."
export IPHONEOS_DEPLOYMENT_TARGET=17.0
out=mobile/core/out/ios
rm -rf "$out" && mkdir -p "$out/headers"

# The Swift file is read out of a library for this Mac. The finished ones have no names left that it could be read from.
cargo build --locked -p fnq-phone --features bindgen
target/debug/uniffi-bindgen generate target/debug/libfnq_phone.dylib --language swift --no-format --out-dir "$out/made"
mv "$out/made/FnqCore.swift" "$out/"
mv "$out/made/FnqCoreFFI.h" "$out/headers/"
mv "$out/made/FnqCoreFFI.modulemap" "$out/headers/module.modulemap"
rmdir "$out/made"

libraries=()
for target in aarch64-apple-ios aarch64-apple-ios-sim; do
  cargo rustc --locked --release -p fnq-phone --features bindings --lib --crate-type staticlib --target "$target"
  libraries+=(-library "target/$target/release/libfnq_phone.a" -headers "$out/headers")
done
xcodebuild -create-xcframework "${libraries[@]}" -output "$out/FnqCore.xcframework"
rm -r "$out/headers"
