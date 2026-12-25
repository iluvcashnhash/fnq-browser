#!/bin/bash
# Builds fnq's programs with the voices, and lists the licenses of others in them:  tools/package/programs.sh <new folder>
# Meant for GitHub's computers. A build on your own Mac would put the paths of your home folder into the programs.
set -euo pipefail
mkdir -p "$(dirname "${1:?usage: programs.sh <new folder>}")"
mkdir "$1"; folder=$(cd "$1" && pwd)
cd "$(dirname "$0")/../.."
target=aarch64-apple-darwin
export MACOSX_DEPLOYMENT_TARGET=13.0

cargo build --release --locked --target "$target" -p fnq-host -p fnq-scan -p fnq-clean -p fnq-book -p fnq-media
cargo build --release --locked --target "$target" -p fnq-voice --features qwen
for program in fnq-host fnq-scan fnq-clean fnq-book fnq-media fnq-voice fnq-russian; do cp "target/$target/release/$program" "$folder/"; done
node tools/package/notices.mjs "$target" > "$folder/THIRD-PARTY.txt"

for program in "$folder"/fnq-*; do
  codesign --verify --strict "$program"
  [ "$(lipo -archs "$program")" = arm64 ]
done
