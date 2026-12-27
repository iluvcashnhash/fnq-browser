#!/bin/bash
# Gives a finished build to everybody who has FnQ:  engine/publish.sh <folder with the result of package.sh> [<commit that was built>]
# Runs at GitHub only, on `stable` or `engine/*`. Needs gh with GH_TOKEN, FNQ_UPDATE_SECRET and a checkout with all of `stable`.
# The order matters. The feed changes last but one, when the image can be downloaded and is proven to be the signed one.
# Every step can be done again after a failure in the middle.
set -euo pipefail
result=$(cd "$1" && pwd); cd "$(dirname "$0")/.."
branch=${GITHUB_REF_NAME:?}; repo=${GITHUB_REPOSITORY:?}; commit=$(git rev-parse HEAD); built=${2:-$commit}
case "$branch" in stable|engine/*) ;; *) echo "nothing is published from $branch" >&2; exit 1;; esac

# What people have must be a part of what they get. An engine built on yesterday's `stable` would take away today's fixes.
git fetch -q origin stable
git merge-base --is-ancestor FETCH_HEAD "$commit" || { echo "stable has moved on since this build began" >&2; exit 1; }
git merge-base --is-ancestor "$built" "$commit" || { echo "$built is not a part of $branch" >&2; exit 1; }

(cd "$result" && sha256sum -c sha256.txt)
version=$(cat "$result/version.txt"); system=$(cat "$result/system.txt")
[[ $version =~ ^[0-9]+(\.[0-9]+){3}$ ]] || { echo "$version is not a version" >&2; exit 1; }
name="FnQ-$version-arm64.dmg"; tag="mac-$version"; feed=appcast-mac-arm64.xml
url="https://github.com/$repo/releases/download/$tag/$name"
work=$(mktemp -d); cp "$result/FnQ-arm64.dmg" "$work/$name"

# "Not there" and "GitHub does not answer" must not look the same: after the second one an older version could get out.
there() { local said; if said=$(gh api "repos/$repo/releases/tags/$1" 2>&1 >"$work/$1.json"); then return 0; fi
  [[ $said == *"HTTP 404"* ]] && return 1; echo "$said" >&2; exit 1; }

before=-
if there updates; then
  if [ "$(jq --arg n "$feed" '[.assets[] | select(.name == $n)] | length' "$work/updates.json")" = 1 ]; then
    gh release download updates -R "$repo" -p "$feed" -O "$work/before.xml"
    before="$work/before.xml"
  else
    # Only the very first time, or if a run broke off while it replaced the feed. Then the releases say what is newest.
    gh api --paginate "repos/$repo/releases" -q '.[] | select(.draft | not) | .tag_name' > "$work/tags"
    newest=$(sed -n 's/^mac-//p' "$work/tags" | awk -v own="$version" '$0 != own' | sort -V | tail -n 1)
    [ -z "$newest" ] || { echo "<sparkle:version>$newest</sparkle:version>" > "$work/before.xml"; before="$work/before.xml"; }
  fi
fi

if [ "$before" != - ] && grep -qF "<sparkle:version>$version</sparkle:version>" "$before"; then
  echo "$version is in the feed already"
else
  engine_version=${version%.*}
  if [ -f "docs/releases/browser/$version.md" ]; then cp "docs/releases/browser/$version.md" "$work/notes.txt"
  else echo "FnQ on Helium $engine_version, with the fixes that came with it." > "$work/notes.txt"; fi
  # Refuses an older version, a wrong secret and a damaged feed, all before anything is public.
  node engine/tools/feed.mjs add "$work/$name" "$version" "$url" "$system" "$work/notes.txt" "$before" "$work/$feed"

  if ! there "$tag"; then
    gh release create "$tag" "$work/$name" -R "$repo" --target "$built" --title "FnQ $version for Mac" --notes-file "$work/notes.txt"
  fi
  # As people will get it: over the public address, without any rights.
  curl -fsSL --retry 5 --retry-all-errors -o "$work/public.dmg" "$url"
  node engine/tools/feed.mjs check "$work/public.dmg" "$work/$feed"

  there updates || gh release create updates -R "$repo" --prerelease --target "$commit" --title "List of the newest versions" \
    --notes "FnQ looks here for updates. To get the browser, take the newest release."
  gh release upload updates "$work/$feed" -R "$repo" --clobber
fi

# Refused by itself if somebody has moved `stable` in the meantime.
[ "$branch" = stable ] || git push origin "$commit:refs/heads/stable"
echo "$version is out"
