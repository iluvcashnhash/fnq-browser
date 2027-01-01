#!/bin/bash
# Fetches the sources of EasyList and EasyPrivacy at one commit and puts the two lists together, for GitHub's machines.
# The commit is the checksum: git takes no other content under this name. For newer lists change `commit`.
# (c) The EasyList authors (https://easylist.to/), GPL 3 or CC BY-SA 3.0; fnq takes them under CC BY-SA 3.0.
set -euo pipefail
cd "$(dirname "$0")/.."
commit=267fd4c007161c7066a089b6fbbf2244cd7a14f5
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
git init -q "$work"
git -C "$work" fetch -q --depth 1 https://github.com/easylist/easylist.git "$commit"
git -C "$work" checkout -q FETCH_HEAD
[ "$(git -C "$work" rev-parse HEAD)" = "$commit" ]
rm -rf lists && mkdir lists
for name in easylist easyprivacy; do
  while IFS= read -r line; do
    if [[ $line =~ ^%include\ [a-z]+:([A-Za-z0-9_./-]+)%$ ]]; then cat "$work/${BASH_REMATCH[1]}"; echo; else printf '%s\n' "$line"; fi
  done < "$work/$name.template" > "lists/$name.txt"
  # A template that has changed its form must not become a short list that blocks nothing.
  [ "$(grep -c '^' "lists/$name.txt")" -gt 20000 ] && ! grep -q '^%include' "lists/$name.txt"
done
cp "$work/LICENSE" lists/LICENSE.txt 2>/dev/null || true
cat > lists/ABOUT.txt <<END
EasyList and EasyPrivacy, (c) The EasyList authors (https://easylist.to/), under CC BY-SA 3.0 (https://creativecommons.org/licenses/by-sa/3.0/).
Put together from https://github.com/easylist/easylist at $commit. fnq turns them into rules of WebKit and leaves out what WebKit cannot do.
END
echo "${commit:0:12}" > lists/version.txt
wc -l lists/*.txt
