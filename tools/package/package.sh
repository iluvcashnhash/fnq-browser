#!/bin/bash
# Builds the package that people download:  tools/package/package.sh <folder for the result>
# Meant for GitHub's computers. A build on your own Mac would put the paths of your home folder into the programs.
set -euo pipefail
cd "$(dirname "$0")/../.."
out=${1:?usage: package.sh <folder for the result>}
version=$(sed -nE 's/^version = "(.+)"/\1/p' Cargo.toml)
grep -q "\"version\": \"$version\"" extension/manifest.json || { echo "the extension has another version than $version" >&2; exit 1; }
target=aarch64-apple-darwin
export MACOSX_DEPLOYMENT_TARGET=13.0

cargo build --release --locked --target "$target" -p fnq-host -p fnq-scan -p fnq-clean -p fnq-book
cargo build --release --locked --target "$target" -p fnq-voice --features qwen

name="fnq-$version-macos-arm64"
mkdir -p "$out"
folder="$out/$name"
mkdir "$folder"
for program in fnq-host fnq-scan fnq-clean fnq-book fnq-voice; do cp "target/$target/release/$program" "$folder/"; done
cp -R extension theme LICENSE tools/package/INSTALL.md "$folder/"
node tools/package/notices.mjs "$target" > "$folder/THIRD-PARTY.txt"

for program in "$folder"/fnq-*; do
  codesign --verify --strict "$program"
  [ "$(lipo -archs "$program")" = arm64 ]
done
(cd "$out" && zip -qryX "$name.zip" "$name" && shasum -a 256 "$name.zip" > "$name.zip.sha256")
rm -r "$folder"
