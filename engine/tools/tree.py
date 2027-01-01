#!/usr/bin/env python3
"""Makes a small Chromium tree with only the files that fnq's patches touch, each with Helium's patches in it.

A whole Chromium needs more than a hundred gigabytes. This is enough to write a patch and to see that it applies.
Usage: tree.py <checkout of helium-macos, helium-linux or helium-windows> <new folder> <file>...
"""
import re
import subprocess
import sys
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path


def series(folder):
    lines = (folder / "series").read_text().splitlines()
    return [folder / line.split(" #")[0].strip() for line in lines if line.strip() and not line.startswith("#")]


def sections(patch):
    """The parts of a patch by the file that they change."""
    for part in re.split(r"(?m)^(?=--- )", patch.read_text(encoding="utf-8", errors="surrogateescape")):
        names = re.match(r"--- (\S+).*\n\+\+\+ (\S+)", part)
        if names:
            old, new = names.groups()
            yield (new if new != "/dev/null" else old).split("/", 1)[1], part


def main():
    helium, tree, wanted = Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3:]
    version = (helium / "helium-chromium/chromium_version.txt").read_text().strip()

    def fetch(name):
        path = tree / name
        path.parent.mkdir(parents=True, exist_ok=True)
        own = helium / "helium-chromium/chromium" / name
        if own.exists():
            path.write_bytes(own.read_bytes())
            return
        url = f"https://raw.githubusercontent.com/chromium/chromium/{version}/{name}"
        try:
            path.write_bytes(urllib.request.urlopen(url, timeout=40).read())
        except urllib.error.HTTPError as e:
            print(f"{name}: {e.code}")

    with ThreadPoolExecutor(8) as pool:
        list(pool.map(fetch, wanted))
    # helium-linux has no patches of its own.
    for folder in filter(Path.exists, (helium / "helium-chromium/patches", helium / "patches")):
        for patch in series(folder):
            for name, part in sections(patch):
                if name in wanted:
                    done = subprocess.run(["patch", "-p1", "--forward", "--no-backup-if-mismatch", "-s"], cwd=tree,
                                          input=part.encode("utf-8", "surrogateescape"), capture_output=True)
                    print(f"{'ok ' if done.returncode == 0 else 'BAD'} {patch.name}: {name}")
                    if done.returncode:
                        print(done.stdout.decode())


main()
