#!/bin/bash
# Builds the program for VPN and adds the licenses of others in it:  tools/package/tunnel.sh <folder of programs.sh>
# It needs the version of Go that tunnel/go.mod names. Only what is in go.sum gets in.
set -euo pipefail
folder=$(cd "${1:?usage: tunnel.sh <folder of programs.sh>}" && pwd)
cd "$(dirname "$0")/../../tunnel"
export CGO_ENABLED=0 GOTOOLCHAIN=local GOFLAGS="-mod=readonly -trimpath" GOOS=darwin GOARCH=arm64
tags=with_quic,with_utls,badlinkname

go mod verify
# A driver that malware likes to use. It belongs to sing-box for Windows and must never get into fnq.
if go list -deps -tags "$tags" . | grep -i windivert; then exit 1; fi
go build -tags "$tags" -ldflags "-s -w -buildid= -checklinkname=0" -o "$folder/fnq-tunnel" .
codesign --verify --strict "$folder/fnq-tunnel" || codesign --sign - "$folder/fnq-tunnel"
[ "$(lipo -archs "$folder/fnq-tunnel")" = arm64 ]

go list -deps -tags "$tags" -f '{{with .Module}}{{if .Version}}{{.Path}} {{.Version}} {{.Dir}}{{end}}{{end}}' . | sort -u | while read -r name version dir; do
  printf '\n\n==== %s %s\n\n' "$name" "$version"
  found=$(find "$dir" -maxdepth 1 -type f \( -iname 'licen[sc]e*' -o -iname 'copying*' -o -iname 'notice*' -o -iname 'unlicense*' \) | sort)
  [ -n "$found" ] || { echo "$name has no license" >&2; exit 1; }
  while read -r file; do cat "$file"; done <<< "$found"
done >> "$folder/THIRD-PARTY.txt"
