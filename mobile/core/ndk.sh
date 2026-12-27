# Tells cargo where the compilers of the NDK are. To be read by other scripts with `source`.
NDK_BIN=("${ANDROID_NDK_HOME:?the folder of the NDK}"/toolchains/llvm/prebuilt/*/bin)
[ -x "$NDK_BIN/llvm-ar" ] || { echo "no compilers in $ANDROID_NDK_HOME" >&2; exit 1; }
for cpu in aarch64 x86_64; do
  clang=$NDK_BIN/$cpu-linux-android26-clang # Android 8
  upper=$(echo "$cpu" | tr a-z A-Z)
  export "CC_${cpu}_linux_android=$clang" "AR_${cpu}_linux_android=$NDK_BIN/llvm-ar" "CARGO_TARGET_${upper}_LINUX_ANDROID_LINKER=$clang"
  # NDK 28 and later do this by themselves.
  export "CARGO_TARGET_${upper}_LINUX_ANDROID_RUSTFLAGS=-Clink-arg=-Wl,-z,max-page-size=16384 -Clink-arg=-Wl,-z,common-page-size=16384"
done
