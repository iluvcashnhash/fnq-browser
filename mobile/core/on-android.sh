#!/bin/bash
# Runs the test programs of a folder in the emulator that is on.
set -uo pipefail
there=/data/local/tmp/fnq
# Android allows no program to make a hard link, and `Vault::create` in fnq-core needs one. The apps have no requests
# for the vault, so its tests wait here until it comes to phones.
without() {
  case $1 in
    fnq-core-vault | fnq-core-hold) echo all ;;
    fnq-core-backup) echo "--skip the_vault_goes_along_only_when_it_is_wanted_and_a_sign_in_never" ;;
  esac
}
# An old Android drops the connection now and then while it is still busy with its start.
copied=0
for _ in 1 2 3 4; do
  adb wait-for-device
  adb shell "rm -rf $there; mkdir -p $there/tmp" && adb push "$1/." "$there/" > /dev/null && copied=1 && break
  echo "the connection was lost, once more"
  sleep 10
done
[ $copied = 1 ] || exit 1
failed=0
for program in "$1"/*; do
  name=$(basename "$program")
  skip=$(without "$name")
  if [ "$skip" = all ]; then echo "== $name: NOT RUN, it needs the vault"; continue; fi
  echo "== $name $skip"
  adb shell "cd $there && chmod 755 $name && TMPDIR=$there/tmp ./$name $skip" < /dev/null || { echo "FAILED: $name"; failed=1; }
done
exit $failed
