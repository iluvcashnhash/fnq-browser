#!/bin/bash
# emulator.sh 36|26: gets the pinned emulator and Android, checks them, starts a phone and waits until it can be used.
# With FNQ_CAMERA=yes its camera looks at tools/camera/code.png.
# 36 has memory pages of 16 KB, as new phones do; 26 is the oldest Android that FnQ runs on.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
cache=$(mktemp -d); trap 'rm -rf "$cache"' EXIT
from=https://dl.google.com/android/repository
case $1 in
  36) kind=google_apis_ps16k image=x86_64-ps16k-36_r07.zip sum=dd783282e84bf475a02eba6777c79fc5695e1583 ;;
  26) kind=google_apis image=x86_64-26_r16.zip sum=0eb13cc91cf164b617eaf85e4030289cb18189de ;;
  *) echo "36 or 26" >&2; exit 2 ;;
esac
system="system-images/android-$1/$kind"
# The kernel of Android 8 stops in goldfish_dma_mmap with this emulator, which looks like a lost connection.
more=(); [ "$1" != 26 ] || more=(-feature -GLDMA)
"$here/fetch.sh" $from/emulator-linux_x64-16970787.zip sha1 5f7314368fc6c05c937f6991bb4106214dc389e7 "$cache/emulator.zip" &
engine=$!
"$here/fetch.sh" "$from/sys-img/google_apis/$image" sha1 $sum "$cache/image.zip"
wait $engine
rm -rf "$ANDROID_HOME/emulator" "${ANDROID_HOME:?}/$system"
unzip -q "$cache/emulator.zip" -d "$ANDROID_HOME"
mkdir -p "$ANDROID_HOME/$system"
unzip -q "$cache/image.zip" -d "$ANDROID_HOME/$system"
rm -f "$cache"/*.zip

camera=none
if [ "${FNQ_CAMERA:-}" = yes ]; then
  camera=virtualscene
  # A room that comes with the emulator. The code hangs in front of the place where the phone is at the start.
  room="$ANDROID_HOME/emulator/resources"
  echo "--- posters of the room"; cat "$room"/*.posters
  cp "$here/camera/code.png" "$room/fnq-code.png"
  for list in "$room"/*.posters; do printf 'poster code\nsize 1 1\nposition 0 0 -2\nrotation 0 0 0\ndefault fnq-code.png\n' > "$list"; done
fi

avd=$HOME/.android/avd
mkdir -p "$avd/fnq.avd"
printf 'avd.ini.encoding=UTF-8\npath=%s\ntarget=android-%s\n' "$avd/fnq.avd" "$1" > "$avd/fnq.ini"
cat > "$avd/fnq.avd/config.ini" <<END
avd.ini.encoding=UTF-8
abi.type=x86_64
hw.cpu.arch=x86_64
hw.cpu.ncore=4
hw.ramSize=6144
vm.heapSize=576
hw.lcd.width=1080
hw.lcd.height=2340
hw.lcd.density=440
hw.keyboard=yes
hw.gpu.enabled=yes
hw.gpu.mode=swiftshader_indirect
hw.camera.back=$camera
hw.camera.front=none
disk.dataPartition.size=6G
image.sysdir.1=$system/x86_64/
tag.id=$kind
END
[ -w /dev/kvm ] || sudo chmod 666 /dev/kvm
nohup "$ANDROID_HOME/emulator/emulator" -avd fnq -no-window -no-audio -no-boot-anim -no-snapshot -no-metrics -gpu swiftshader_indirect ${more[@]+"${more[@]}"} > "${FNQ_LOG:-/dev/null}" 2>&1 &
adb=$ANDROID_HOME/platform-tools/adb
timeout 240 "$adb" wait-for-device
timeout 240 "$adb" shell 'while [ "$(getprop sys.boot_completed)" != 1 ]; do sleep 1; done; while ! pm path android >/dev/null 2>&1; do sleep 1; done'
echo "Android $("$adb" shell getprop ro.build.version.release), pages of $("$adb" shell getconf PAGE_SIZE) bytes"
