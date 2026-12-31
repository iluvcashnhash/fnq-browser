#!/bin/bash
# tests.sh <folder with the APKs> <folder for pictures and logs> <run>...
# A run is a class of tests, or one of them (Class#name), with what it is to know: "PicturesTest words=ru big=yes".
# Every test starts with an app that has just been installed, so none leans on what another left behind.
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
adb=$ANDROID_HOME/platform-tools/adb
apks=$1 out=$2; shift 2
app=browser.fnq.FnQ
mkdir -p "$out"
for apk in "$apks"/*.apk; do "$adb" install -r -t "$apk" || exit 1; done
failed=0 passed=0
run() { # <class#name> <fresh: yes|no> <key=value>...
  local test=$1 fresh=$2 given=(); shift 2
  for one in "$@"; do given+=(-e "${one%%=*}" "${one#*=}"); done
  [ "$fresh" = no ] || "$adb" shell pm clear $app > /dev/null
  "$adb" shell input keyevent KEYCODE_WAKEUP; "$adb" shell wm dismiss-keyguard
  "$adb" logcat -c 2> /dev/null
  local name="${test//#/-}$(printf -- '-%s' "$@" | tr '=' '-' | sed 's/^-$//')" said
  said=$(timeout 420 "$adb" shell am instrument -w -r -e class "browser.fnq.$test" ${given[@]+"${given[@]}"} $app.test/browser.fnq.TestRunner 2>&1)
  if grep -q '^OK (1 test)' <<< "$said" && ! grep -q 'INSTRUMENTATION_STATUS_CODE: -[1-4]' <<< "$said"; then
    passed=$((passed + 1)); echo "passed  $test $*"
  else
    failed=$((failed + 1)); echo "FAILED  $test $*"
    grep -vE '^INSTRUMENTATION_STATUS: (class|current|id|numtests|test)=' <<< "$said" | head -40
    echo "$said" > "$out/$name.txt"
    "$adb" logcat -d -v brief > "$out/$name.log" 2> /dev/null
  fi
  "$adb" pull "/sdcard/Android/data/$app/files/pictures/." "$out" > /dev/null 2>&1
  # The same thing can be missing in several tests.
  local one
  for one in "$out"/failed-* "$out"/missing-*; do [ ! -e "$one" ] || mv "$one" "$out/$name--${one##*/}"; done
}
for one in "$@"; do
  read -ra parts <<< "$one"
  class=${parts[0]%%#*}
  if [ "$class" = RestartTest ]; then
    run RestartTest#before yes part=before
    "$adb" shell am force-stop $app
    run RestartTest#after no part=after
  elif [[ ${parts[0]} == *#* ]]; then run "${parts[0]}" yes "${parts[@]:1}"
  else
    for name in $(grep -oE '@Test fun [a-z_]+' "$here/../app/src/androidTest/kotlin/browser/fnq/$class.kt" | cut -d' ' -f3); do run "$class#$name" yes "${parts[@]:1}"; done
  fi
done
echo "$passed passed, $failed failed"
[ $failed = 0 ] && [ $passed -gt 0 ]
