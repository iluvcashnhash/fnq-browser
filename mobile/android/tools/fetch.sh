#!/bin/bash
# fetch.sh <address> <algorithm: sha256 or sha1> <checksum> <file>: gets a file once and refuses any other content.
set -euo pipefail
url=$1 how=$2 sum=$3 file=$4
check() { echo "$sum  $1" | "${how}sum" -c --quiet - ; }
if [ -f "$file" ] && check "$file"; then exit 0; fi
mkdir -p "$(dirname "$file")"
curl -fsSL --retry 3 -o "$file.part" "$url"
if ! check "$file.part"; then rm -f "$file.part"; echo "$url is not the file that was pinned" >&2; exit 1; fi
mv "$file.part" "$file"
