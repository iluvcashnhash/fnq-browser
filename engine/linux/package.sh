#!/bin/bash
# Puts fnq's programs into the finished browser and packs it for Linux as a .deb and as an AppImage:
#   engine/linux/package.sh <folder from "build.sh collect"> <folder with fnq's programs> <new folder for the result> <version> [<number of the build>]
# Needs dpkg-deb, squashfs-tools, binutils, curl, node and python3.
set -euo pipefail
app=$(cd "$1" && pwd); programs=$(cd "$2" && pwd); version=$4
mkdir "$3"; out=$(cd "$3" && pwd)
cd "$(dirname "$0")/../.."
[ -z "${5:-}" ] || [[ $version == *."$5" ]] || { echo "the version $version does not end with the number of the build" >&2; exit 1; }
work=$(mktemp -d)

"$programs/fnq-host" bundle "$app"
# As on the Mac: before the browser runs one of fnq's scripts on a site, it looks for the file on the disk.
python3 engine/tools/layer.py --linux "$work/layer" "${5:-}"
mkdir -p "$app/resources"
cp -r "$work/layer/chromium/third_party/fnq/extension" "$app/resources/fnq"
cp LICENSE "$app/fnq/LICENSE.txt"
cp "$programs/THIRD-PARTY.txt" "$app/fnq/"
cp engine/linux/apparmor.cfg engine/linux/fnq-browser.desktop "$app/"
chmod -R u+w,go-w,a+rX "$app"
node engine/tools/try-programs.mjs "$app"

# What is needed of the C library: the newest part that any of the programs asks for.
glibc=$(find "$app" -type f -exec file {} + | sed -n 's/: *ELF .*//p' | xargs objdump -T | grep -oE 'GLIBC_2\.[0-9]+' | sort -uV | tail -1)
glibc=${glibc#GLIBC_}
echo "Needs glibc $glibc"
[ "$(printf '%s\n' "$glibc" 2.35 | sort -V | tail -1)" = 2.35 ] || { echo "it would not start on Ubuntu 22.04" >&2; exit 1; }

icon="$app/product_logo_256.png"
deb="$work/deb"
mkdir -p "$deb/DEBIAN" "$deb/opt" "$deb/usr/bin" "$deb/usr/share/applications" "$deb/usr/share/icons/hicolor/256x256/apps" "$deb/usr/share/doc/fnq-browser"
cp -r "$app" "$deb/opt/fnq-browser"
ln -s /opt/fnq-browser/fnq-browser "$deb/usr/bin/fnq-browser"
cp engine/linux/fnq-browser.desktop "$deb/usr/share/applications/"
cp "$icon" "$deb/usr/share/icons/hicolor/256x256/apps/fnq-browser.png"
cp LICENSE "$deb/usr/share/doc/fnq-browser/copyright"
install -m 755 engine/linux/postinst engine/linux/postrm "$deb/DEBIAN/"
# The libraries are those that Chromium's own package asks for. fnq keeps its key in the Secret Service of the desktop.
cat > "$deb/DEBIAN/control" <<CONTROL
Package: fnq-browser
Version: $version
Architecture: amd64
Section: web
Priority: optional
Maintainer: The fnq Authors <iluvcashnhash@users.noreply.github.com>
Homepage: https://github.com/iluvcashnhash/fnq-browser
Installed-Size: $(du -sk "$deb/opt" | cut -f1)
Provides: www-browser
Depends: ca-certificates, libasound2 (>= 1.0.17), libatk-bridge2.0-0 (>= 2.5.3), libatk1.0-0 (>= 2.11.90), libatspi2.0-0 (>= 2.9.90), libc6 (>= $glibc), libcairo2 (>= 1.6.0), libcups2 (>= 1.6.0), libdbus-1-3 (>= 1.9.14), libexpat1 (>= 2.1~beta3), libgbm1 (>= 17.1.0~rc2), libglib2.0-0 (>= 2.39.4), libnspr4 (>= 2:4.9-2~), libnss3 (>= 2:3.35), libpango-1.0-0 (>= 1.14.0), libudev1 (>= 183), libx11-6 (>= 2:1.4.99.1), libxcb1 (>= 1.9.2), libxcomposite1 (>= 1:0.4.4-1), libxdamage1 (>= 1:1.1), libxext6, libxfixes3, libxkbcommon0 (>= 0.5.0), libxrandr2, xdg-utils (>= 1.0.2)
Recommends: fonts-liberation, gnome-keyring | kwalletmanager | keepassxc, libgtk-3-0
Description: FnQ, a browser with folders, boards, books and a vault
 Fast and Cute FnQ is Helium, and so Chromium, with fnq built in. This is a preview for Linux.
CONTROL
dpkg-deb --root-owner-group -Zxz --build "$deb" "$out/fnq-browser_${version}_amd64.deb"

# An AppImage is a small program that opens the file system behind it.
image="$work/image"
mkdir -p "$image/opt"
cp -r "$app" "$image/opt/fnq-browser"
install -m 755 engine/linux/AppRun "$image/AppRun"
cp engine/linux/fnq-browser.desktop "$image/"
cp "$icon" "$image/fnq-browser.png"
ln -s fnq-browser.png "$image/.DirIcon"
curl -fsSL --retry 3 -o "$work/runtime" https://github.com/AppImage/type2-runtime/releases/download/20251108/runtime-x86_64
echo "2fca8b443c92510f1483a883f60061ad09b46b978b2631c807cd873a47ec260d  $work/runtime" | sha256sum -c --strict
mksquashfs "$image" "$work/files" -root-owned -noappend -no-progress -comp zstd -Xcompression-level 19 -b 1M
cat "$work/runtime" "$work/files" > "$out/FnQ-x86_64.AppImage"
chmod 755 "$out/FnQ-x86_64.AppImage"

(cd "$out" && sha256sum ./*.deb ./*.AppImage | tee sha256.txt)
echo "$version" > "$out/version.txt"
rm -rf "$work"
