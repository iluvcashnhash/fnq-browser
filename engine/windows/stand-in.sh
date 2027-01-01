#!/bin/bash
# Makes what "steps.py collect" makes, without compiling anything: a released Helium stands in for the browser, so that
# collecting, packing, installing and removing can be tried in minutes:
#   engine/windows/stand-in.sh <checkout after prepare.sh> <new folder> [<our setup.exe>]
# With our setup.exe it gets the names of FnQ, and otherwise it is installed as Helium. It also writes helium-files.txt:
# what Helium really installs, to compare it with what we do.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
helium=$(cd "$1" && pwd); out=$2; list=$PWD/helium-files.txt
released=0.23.4.1
work=$(mktemp -d)
pushd "$work" > /dev/null
curl -fsSL --retry 5 -o helium.exe "https://github.com/imputnet/helium-windows/releases/download/$released/helium_${released}_x64-installer.exe"
echo "488cd502f97e5b919bdf92143ca0b5f953e21011974c26cd215d035462c9fedb  helium.exe" | sha256sum -c --strict
7z x -bso0 -ohelium helium.exe
7z x -bso0 -opacked "$(find helium -name helium.7z)"
7z l -ba -slt packed/helium.7z | tr -d '\r' | tr '\\' / | awk '/^Path = /{p=substr($0,8)} /^Attributes = /&&!/= D/{print p}' | sed "s#^Helium-bin/##; s#^$released/#<version>/#" | LC_ALL=C sort > "$list"
wc -l "$list"

# Lay it where the build leaves its work, and let the real step collect it from there.
made="$helium/build/src/out/Default"; icons="$helium/build/src/chrome/app/theme/chromium/win"
mkdir -p "$made" "$icons"
cp packed/helium.7z "$made/"
version=$(cd "$helium" && python helium-chromium/utils/helium_version.py --print --tree helium-chromium --platform-tree . | tr -d '\r\n')
7z rn -bso0 "$made/helium.7z" 'Helium-bin\chrome.exe' 'Helium-bin\FnQ.exe' "Helium-bin\\$released" "Helium-bin\\$version"
popd > /dev/null
if [ -n "${3:-}" ]; then cp "$3" "$made/setup.exe"; else find "$work/helium" -name setup.exe -exec cp {} "$made/" \;; fi
(cd "$helium" && python helium-chromium/utils/generate_resources.py resources/generate_resources.txt resources)
cp "$helium/resources/generated/app.ico" "$icons/chromium.ico"
steps=$(cygpath -w "$here/steps.py")
(cd "$helium" && python "$steps" collect)
mv "$helium/build/fnq" "$out"
if [ -n "${3:-}" ]; then
  mv "$out/browser/$version/$released.manifest" "$out/browser/$version/$version.manifest"
  # A folder whose number is not that of the program next to it is taken for an old version and removed. The small program
  # that is built together with setup.exe has the right number in it, and nobody starts the browser here.
  cp "$(dirname "$3")/chrome_proxy.exe" "$out/browser/chrome_proxy.exe"
  cp "$(dirname "$3")/chrome_proxy.exe" "$out/browser/FnQ.exe"
else
  # Helium's own setup.exe looks for the name and the version that it knows.
  mv "$out/browser/FnQ.exe" "$out/browser/chrome.exe"
  mv "$out/browser/$version" "$out/browser/$released"
  echo "$released" > "$out/version.txt"
fi
ls -l "$out" "$out/browser"
rm -rf "$work" "$helium/build"
