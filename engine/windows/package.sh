#!/bin/bash
# Puts fnq's programs into the finished browser and packs it for Windows, as an installer and as a zip:
#   engine/windows/package.sh <folder from "steps.py collect"> <folder with fnq's programs> <new folder for the result> [<number of the build>]
# Needs Windows with 7-Zip, curl and node. The folder is changed.
set -euo pipefail
from=$(cd "$1" && pwd); programs=$(cd "$2" && pwd)
mkdir "$3"; out=$(cd "$3" && pwd)
cd "$(dirname "$0")/../.."
version=$(tr -d '\r\n' < "$from/version.txt")
[ -z "${4:-}" ] || [[ $version == *."$4" ]] || { echo "the version $version does not end with the number of the build" >&2; exit 1; }
work=$(mktemp -d)
# Git's shell would take arguments such as -DNAME=/c/... for paths of its own.
export MSYS2_ARG_CONV_EXCL='*'
win() { cygpath -w "$1"; }

# Everything except the small program that starts it lies in a folder with the number of the version. What is in there
# comes and goes with the version, and the program that installs the browser takes care of it.
app="$from/browser"
inner="$app/$version"
[ -e "$inner/chrome.dll" ]
# What Helium really installs (stand-in.sh) tells better than any list whether something is missing. Its updater and its
# signatures for films are not ours. Chromium may also have given up a file, so a person decides.
if [ -e helium-files.txt ]; then
  (cd "$app" && find . -type f) | sed "s#^\./##; s#^$version/#<version>/#" | LC_ALL=C sort > "$work/files.txt"
  missing=$(sed 's#^chrome\.exe$#FnQ.exe#' helium-files.txt | grep -vE '/(WinSparkle\.dll|helium_update_helper\.exe)$|\.sig$' | sed -E "s#^<version>/[0-9.]+\.manifest\$#<version>/$version.manifest#" | LC_ALL=C sort | LC_ALL=C comm -23 - <(sed 's#^chrome\.exe$#FnQ.exe#' "$work/files.txt" | LC_ALL=C sort))
  if [ -n "$missing" ]; then echo "::warning::Helium installs these, and they are missing here: ${missing//$'\n'/, }"; else echo "Everything that Helium installs is there."; fi
fi
"$programs/fnq-host.exe" bundle "$(win "$inner")"
# As on the Mac: before the browser runs one of fnq's scripts on a site, it looks for the file on the disk.
mkdir -p "$inner/resources"
cp -r "$from/extension" "$inner/resources/fnq"
cp LICENSE "$inner/fnq/LICENSE.txt"
cp "$programs/THIRD-PARTY.txt" "$inner/fnq/"
node "$(win engine/tools/try-programs.mjs)" "$(win "$app")"

# The same two archives, one in the other, and the same way to compress them as Chromium's create_installer_archive.py.
mkdir "$work/archive"
cp -r "$app" "$work/archive/Helium-bin"
(cd "$work/archive" && 7z a -bso0 -bsp0 -t7z -mx0 ../helium.7z Helium-bin)
(cd "$work" && 7z a -bso0 -bsp0 -t7z -m0=BCJ2 -m1=LZMA:d27:fb128 -m2=LZMA:d22:fb128:mf=bt2 -m3=LZMA:d22:fb128:mf=bt2 -mb0:1 -mb0s1:2 -mb0s2:3 helium.packed.7z helium.7z)
# The same file as in Helium's downloads.ini.
(cd "$work" && curl -fsSL --retry 5 -o nsis.zip "https://sourceforge.net/projects/nsis/files/NSIS%203/3.11/nsis-3.11.zip/download" \
  && echo "c7d27f780ddb6cffb4730138cd1591e841f4b7edb155856901cdf5f214394fa1  nsis.zip" | sha256sum -c --strict && 7z x -bso0 nsis.zip)
"$work/nsis-3.11/makensis.exe" -V3 -WX -INPUTCHARSET UTF8 "-DVERSION=$version" "-DSETUP=$(win "$from/setup.exe")" "-DARCHIVE=$(win "$work/helium.packed.7z")" \
  "-DICON=$(win "$from/fnq.ico")" "-DLICENSE=$(win "$PWD/LICENSE")" "-DOUTPUT=$(win "$out/FnQ-windows-x64-setup.exe")" "$(win "$PWD/engine/windows/installer.nsi")"

mkdir "$work/zip"
cp -r "$app" "$work/zip/FnQ"
(cd "$work/zip" && 7z a -bso0 -bsp0 -tzip -mx9 "$(win "$out/FnQ-windows-x64.zip")" FnQ)
(cd "$out" && sha256sum ./*.exe ./*.zip | sed 's# \*#  #' | tee sha256.txt)
ls -l "$out"
echo "$version" > "$out/version.txt"
rm -rf "$work"
