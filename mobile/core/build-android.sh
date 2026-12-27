#!/bin/bash
# Makes the core for the Android app: mobile/core/out/android/{jniLibs,kotlin}.
# Needs the NDK in ANDROID_NDK_HOME and Rust with the targets aarch64-linux-android and x86_64-linux-android.
set -euo pipefail
cd "$(dirname "$0")/../.."
source mobile/core/ndk.sh
out=mobile/core/out/android
rm -rf "$out" && mkdir -p "$out/kotlin"

# The Kotlin file is read out of a library for this computer. The finished ones have no names left that it could be read from.
cargo build --locked -p fnq-phone --features bindgen
library=target/debug/libfnq_phone.$([ "$(uname)" = Darwin ] && echo dylib || echo so)
target/debug/uniffi-bindgen generate "$library" --language kotlin --no-format --out-dir "$out/kotlin"

while read -r target abi; do
  cargo rustc --locked --release -p fnq-phone --features bindings --lib --crate-type cdylib --target "$target"
  mkdir -p "$out/jniLibs/$abi"
  cp "target/$target/release/libfnq_phone.so" "$out/jniLibs/$abi/"
  # Phones with pages of 16 KB load nothing that is packed closer.
  "$NDK_BIN/llvm-readelf" -lW "$out/jniLibs/$abi/libfnq_phone.so" | awk -v abi="$abi" '$1 == "LOAD" { n++; if ($NF !~ /^0x[0-9a-f]*[048c]000$/) bad = 1 } END { if (!n || bad) { print abi ": not aligned to 16 KB"; exit 1 } print abi ": " n " parts, aligned to 16 KB" }'
done <<< $'aarch64-linux-android arm64-v8a\nx86_64-linux-android x86_64'
