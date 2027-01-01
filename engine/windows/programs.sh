#!/bin/bash
# Builds fnq's programs for Windows, and lists the licenses of others in them:  engine/windows/programs.sh <new folder>
# Meant for GitHub's computers: a build elsewhere would put the paths of the home folder into the programs.
set -euo pipefail
mkdir "${1:?usage: programs.sh <new folder>}"; folder=$(cd "$1" && pwd)
cd "$(dirname "$0")/../.."
target=x86_64-pc-windows-msvc
cargo build --release --locked --target "$target" -p fnq-host -p fnq-book
for program in fnq-host.exe fnq-book.exe; do
  cp "target/$target/release/$program" "$folder/"
  # Microsoft's runtime must be inside (.cargo/config.toml): not every Windows has it.
  ! grep -qaiE 'vcruntime140|msvcp140' "$folder/$program" || { echo "$program needs Microsoft's runtime" >&2; exit 1; }
done
node tools/package/notices.mjs "$target" > "$folder/THIRD-PARTY.txt"
