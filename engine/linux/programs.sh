#!/bin/bash
# Builds fnq's programs for Linux, and lists the licenses of others in them:  engine/linux/programs.sh <new folder>
# Meant for GitHub's computers: a build elsewhere would put the paths of the home folder into the programs. They run on
# systems that are as new as the one that builds them, or newer, so an old Ubuntu does it.
set -euo pipefail
mkdir "${1:?usage: programs.sh <new folder>}"; folder=$(cd "$1" && pwd)
cd "$(dirname "$0")/../.."
target=x86_64-unknown-linux-gnu
cargo build --release --locked --target "$target" -p fnq-host -p fnq-book
for program in fnq-host fnq-book; do
  cp "target/$target/release/$program" "$folder/"
  strip "$folder/$program"
done
node tools/package/notices.mjs "$target" > "$folder/THIRD-PARTY.txt"
