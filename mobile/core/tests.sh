#!/bin/bash
# Builds the Rust tests of the core for a system, and puts them into a folder: tests.sh <target> <folder>
set -euo pipefail
cd "$(dirname "$0")/../.."
mkdir -p "$2"
export CARGO_PROFILE_DEV_DEBUG=false CARGO_PROFILE_TEST_DEBUG=false # they are copied around
cargo test --locked --no-run -p fnq-core -p fnq-phone --features fnq-phone/bindings --target "$1" --message-format=json \
  | jq -r 'select(.executable != null and .profile.test) | "\(.package_id | capture("(?<n>fnq-[a-z]+)[#@][^/]*$").n)-\(.target.name) \(.executable)"' \
  | while read -r name program; do cp "$program" "$2/$name"; done
ls "$2"
