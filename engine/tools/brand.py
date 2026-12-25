#!/usr/bin/env python3
"""Makes Helium's own tools say FnQ instead of Helium, and lays our layer on its build.

Helium turns "Chrome" in every text of the browser into its own name and computes the names of the translations anew.
This only gives it another name, so that both keep fitting together. Every change must be found, or the script stops:
then Helium has changed, and a person has to look.

Usage: brand.py <checkout of helium-macos>
"""
import json
import re
import shutil
import sys
from pathlib import Path

ENGINE = Path(__file__).resolve().parent.parent
NAME = "FnQ"
# Helium's services, servers, partners and authors stay Helium's: what is paid to a partner supports Helium, not us.
OURS = r"(?<!development of )\bHelium(?!\w| [Ss]ervices| servers?\b| push\b| Authors| [Pp]artner)"


# Texts that our patches change, by what Helium says there: the new English text and its translations. Other languages show English.
OWN = {
    "Helium will automatically check for updates and install them. This includes browser and component updates. We recommend keeping this setting enabled to ensure you get the latest features and security updates.": (
        "FnQ asks its own repository on GitHub at every start and once a day, and downloads a new version in the background. Most of them close security holes, so it is better to leave this on. Turning it off also stops updates of the browser's parts, such as lists of unsafe certificates.",
        {"ru": "FnQ при каждом запуске и раз в сутки проверяет свой репозиторий на GitHub и скачивает новую версию в фоне. Большинство обновлений закрывают дыры в безопасности, поэтому лучше не выключать. Без этого не обновятся и части браузера, например списки опасных сертификатов."}),
}


def change(path, *pairs):
    text = path.read_text(encoding="utf-8")
    for old, new in pairs:
        if old not in text:
            sys.exit(f"{path}: {old!r} is not there any more")
        text = text.replace(old, new)
    path.write_text(text, encoding="utf-8")


def ours(text):
    return re.sub(OURS, NAME, text.replace("helium://", "fnq://"))


def translations(folder):
    """The names in Helium's own texts and in their translations."""
    source = folder / "source.gen.json"
    entries = json.loads(source.read_text(encoding="utf-8"))
    if missing := OWN.keys() - {e["message"] for e in entries}:
        sys.exit(f"{source}: {missing} is not there any more")
    for entry in entries:
        if entry["message"] in OWN:
            entry["message"] = OWN[entry["message"]][0]
        entry["message"] = ours(entry["message"])
    source.write_text(json.dumps(entries, ensure_ascii=False, indent=2), encoding="utf-8")
    for path in sorted((folder / "translations").glob("*.json")):
        entries = []
        for entry in filter(None, json.loads(path.read_text(encoding="utf-8"))):
            if entry["source"] in OWN:
                text, said = OWN[entry["source"]]
                if path.stem not in said:
                    continue
                entry["source"], entry["message"] = text, said[path.stem]
            entries.append(entry)
            entry["source"] = ours(entry["source"])
            entry["message"] = entry["message"].replace("helium://", "fnq://")
            # Another language may put the words in another order. If a service of Helium is in the text, the name stays.
            if "Helium" not in entry["source"]:
                entry["message"] = entry["message"].replace("Helium", NAME)
        path.write_text(json.dumps(entries, ensure_ascii=False, indent=2), encoding="utf-8")


def main():
    root = Path(sys.argv[1]).resolve()
    helium = root / "helium-chromium"
    change(helium / "utils/name_substitution_utils.py",
           (r"r'\1helium://'),", rf"r'\1fnq://'),{chr(10)}    (r'helium://', r'fnq://'),{chr(10)}    (r'{OURS}', r'{NAME}'),"),
           (r"(r'(?:Google )?Chrom(e|ium)(?!\w)', r'Helium')", rf"(r'(?:Google )?Chrom(e|ium)(?!\w)', r'{NAME}')"),
           # Helium's setup page cannot read a file of texts with a header that was not there before.
           ("xml_declaration=True), fp_map", "xml_declaration=text.lstrip().startswith('<?xml')), fp_map"))
    names = helium / "utils/name_substitution.py"
    text = names.read_text(encoding="utf-8")
    check = re.search(r"def replacement_sanity\(\):.*?\n\n\n", text, re.S)
    if not check:
        sys.exit(f"{names}: the check of the names is not there any more")
    names.write_text(text.replace(check[0], check[0].replace("Helium", NAME).replace("helium://", "fnq://")), encoding="utf-8")
    translations(helium / "i18n")
    change(root / "devutils/shared.sh", ('"$_main_repo/patches" "$_root_dir/patches"', '"$_main_repo/patches" "$_root_dir/patches" "$_root_dir/fnq/patches"'))
    shutil.copytree(ENGINE / "branding/helium", helium / "resources/branding", dirs_exist_ok=True)
    shutil.copytree(ENGINE / "branding/mac", root / "resources/assets", dirs_exist_ok=True)


if __name__ == "__main__":
    main()
