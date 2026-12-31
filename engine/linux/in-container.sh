#!/bin/bash
# Runs a step of build.sh in Helium's container:  engine/linux/in-container.sh <checkout of helium-linux> <step> [<seconds>]
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
helium=$(cd "$1" && pwd); shift
exec docker run --rm -u "$(id -u):$(id -g)" -e HOME=/tmp/home -e PYTHONUNBUFFERED=1 \
  -v "$helium:/repo" -v "$here/build.sh:/build.sh:ro" chromium-builder:fnq bash /build.sh "$@"
