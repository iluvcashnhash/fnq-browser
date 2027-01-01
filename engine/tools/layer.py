#!/usr/bin/env python3
"""Puts the layer that lies on Helium together: fnq's patches, its own source files, and its extension as a part of the browser.

Usage: layer.py <new folder> [<number of the build>]
"""
import base64
import json
import os
import shutil
import sys
from pathlib import Path

ENGINE = Path(__file__).resolve().parent.parent


def manifest(text, build):
    """An extension asks the user for some rights later. A part of the browser has them from the start."""
    m = json.loads(text)
    m["permissions"] += m.pop("optional_permissions")
    m["host_permissions"] = m.pop("optional_host_permissions")
    # Google is the engine's own default here, and the user can choose another search.
    del m["chrome_settings_overrides"]
    # Lets the address bar ask fnq. The engine registers no keyword for it, see patches/address-bar.patch.
    m["omnibox"] = {"keyword": "fnq"}
    if build:
        m["version"] += f".{build}"
    return json.dumps(m, ensure_ascii=False, indent=2) + "\n"


def update_key():
    """The public half of the key that signs our updates. A build with a wrong one could never be updated again."""
    path = Path(os.environ.get("FNQ_UPDATES_PUB") or ENGINE / "updates.pub")
    if not path.exists():
        sys.exit(f"{path} is not there: engine/tools/feed.mjs new-key makes it")
    key = path.read_text().strip()
    if len(base64.b64decode(key, validate=True)) != 32:
        sys.exit(f"{path} is not a key of 32 bytes")
    return key


def main():
    out, build = Path(sys.argv[1]), sys.argv[2] if len(sys.argv) > 2 else ""
    out.mkdir(parents=True)
    shutil.copytree(ENGINE / "patches", out / "patches")
    updates = out / "patches/updates.patch"
    text = updates.read_text(encoding="utf-8")
    if text.count("@FNQ_UPDATE_KEY@") != 1:
        sys.exit(f"{updates} has no place for the key")
    updates.write_text(text.replace("@FNQ_UPDATE_KEY@", update_key()), encoding="utf-8")
    shutil.copytree(ENGINE / "chromium", out / "chromium")
    extension = out / "chromium/third_party/fnq/extension"
    shutil.copytree(ENGINE.parent / "extension", extension, ignore=shutil.ignore_patterns(".*"))
    path = extension / "manifest.json"
    path.write_text(manifest(path.read_text(encoding="utf-8"), build), encoding="utf-8")


if __name__ == "__main__":
    main()
