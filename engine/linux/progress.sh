#!/bin/bash
# Carries the prepared checkout in helium/ from one job at GitHub to the next:  engine/linux/progress.sh pack | unpack
set -euo pipefail
case "${1:-}" in
  pack)
    rm -rf progress; mkdir progress
    # Siso knows a finished file by its exact time. Without this format tar keeps whole seconds, and then the next part
    # builds everything anew.
    tar --format=posix --pax-option=delete=atime,delete=ctime --exclude=helium/.git --exclude=helium/helium-chromium/.git -cf - helium | zstd -3 -T0 -o progress/helium.tar.zst
    (cd progress && sha256sum helium.tar.zst > sums.txt && ls -lh)
    df -h /
    ;;
  unpack)
    (cd progress && sha256sum -c sums.txt)
    zstd -dc progress/helium.tar.zst | tar -xf -
    rm -r progress
    df -h /
    ;;
  *) echo "usage: progress.sh pack | unpack" >&2; exit 2 ;;
esac
