#!/bin/bash
# Runs the test programs of a folder in the emulator that is on.
set -uo pipefail
there=/data/local/tmp/fnq
adb shell "rm -rf $there; mkdir -p $there/tmp"
adb push "$1/." "$there/" > /dev/null || exit 1
failed=0
for program in "$1"/*; do
  name=$(basename "$program")
  echo "== $name"
  adb shell "cd $there && chmod 755 $name && TMPDIR=$there/tmp ./$name" < /dev/null || { echo "FAILED: $name"; failed=1; }
done
exit $failed
