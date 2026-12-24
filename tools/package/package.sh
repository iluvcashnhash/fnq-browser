#!/bin/bash
# Builds the package that people download:  tools/package/package.sh <folder for the result>
set -euo pipefail
cd "$(dirname "$0")/../.."
out=${1:?usage: package.sh <folder for the result>}
version=$(sed -nE 's/^version = "(.+)"/\1/p' Cargo.toml)
grep -q "\"version\": \"$version\"" extension/manifest.json || { echo "the extension has another version than $version" >&2; exit 1; }
name="fnq-$version-macos-arm64"
folder="$out/$name"
tools/package/programs.sh "$folder"
cp -R extension theme LICENSE tools/package/INSTALL.md "$folder/"
(cd "$out" && zip -qryX "$name.zip" "$name" && shasum -a 256 "$name.zip" > "$name.zip.sha256")
rm -r "$folder"
