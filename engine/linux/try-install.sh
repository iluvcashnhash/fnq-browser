#!/bin/bash
# Installs the .deb in a clean system and sees that every library is there:  engine/linux/try-install.sh <.deb> <image>...
# With START=1 the browser also shows a page. A container shuts nothing in, so that is tried elsewhere.
set -euo pipefail
deb=$(realpath "$1"); shift
for image; do
  echo "== $image"
  docker run --rm -e START="${START:-}" -v "$deb:/fnq.deb:ro" "$image" bash -euo pipefail -c '
    export DEBIAN_FRONTEND=noninteractive
    apt-get update -qq
    apt-get install -y -qq --no-install-recommends /fnq.deb > /dev/null 2> /tmp/apt || { cat /tmp/apt; exit 1; }
    cd /opt/fnq-browser
    # The two for Qt are only opened where Qt is.
    for file in fnq-browser fnq/fnq-* $(ls helium_crashpad_handler *.so* 2> /dev/null | grep -v "^libqt" || true); do
      if ldd "$file" | grep "not found"; then echo "$file needs these"; exit 1; fi
    done
    test "$(readlink -f /usr/bin/fnq-browser)" = /opt/fnq-browser/fnq-browser
    if [ -n "$START" ]; then
      fnq-browser --version
      timeout 120 fnq-browser --headless --no-sandbox --user-data-dir=/tmp/profile --dump-dom "data:text/html,<p>it shows pages" 2> /tmp/said | grep "it shows pages" || { tail -n 30 /tmp/said; exit 1; }
    fi
    apt-get remove -y -qq fnq-browser > /dev/null
    test ! -e /opt/fnq-browser/fnq-browser'
done
