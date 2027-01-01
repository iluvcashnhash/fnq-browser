#!/bin/bash
# The steps of a build for Linux. They run in the container of Helium (docker/build.Dockerfile), where /repo is a
# checkout of helium-linux after prepare.sh:
#   build.sh prepare           gets the source, patches and configures it
#   build.sh try <seconds>     compiles only the files that fnq changes, so that a mistake shows early
#   build.sh build <seconds>   goes on until it is finished or the time is over, and writes which of both to build/status
#   build.sh collect           puts what people get into build/fnq-browser
set -euo pipefail
cd /repo
mkdir -p "$HOME"
. scripts/shared.sh
setup_environment

ninja() {
  local seconds=$1; shift
  SISO_PATH="$_src_dir/third_party/siso/cipd/siso" timeout -k 5m -s INT "$seconds" \
    python3 "$_src_dir/third_party/depot_tools/autoninja.py" -C "$_out_dir" "$@"
}

case "${1:-}" in
  prepare)
    # The same steps as in Helium's .github/scripts/build.sh.
    fetch_sources false true
    rm -rf "$_dl_cache"
    apply_patches
    apply_domsub
    helium_substitution
    helium_apply_translations
    helium_version
    helium_resources
    fetch_pgo_profile true
    write_gn_args
    gn_gen
    rm -f "$_namesubs_cache"
    ;;
  try)
    changed=$(grep -hE '^\+\+\+ b/.*\.cc$' fnq/patches/*.patch | sed 's#^+++ b/##')
    own=$(cd fnq/chromium && find . -name '*.cc' | sed 's#^\./##')
    files=$(printf '%s\n' $changed $own | sort -u | sed 's#^\(.*\)$#../../\1^#')
    echo "$files"
    code=0
    # -k 0: all mistakes at once, and not one at each try.
    ninja "$2" -k 0 third_party/fnq components/helium_onboarding:generated_resources $files || code=$?
    if [ "$code" = 124 ]; then echo "The time was over before all of them were compiled."; else exit "$code"; fi
    ;;
  build)
    code=0
    ninja "$2" chrome || code=$?
    if [ "$code" = 124 ]; then echo running > build/status; exit 0; fi
    [ "$code" = 0 ] || exit "$code"
    [ -x "$_out_dir/fnq-browser" ]
    echo finished > build/status
    ;;
  collect)
    folder=build/fnq-browser
    rm -rf "$folder"; mkdir -p "$folder/locales"
    # Helium's own list, without the program that lets others drive the browser, and without two files that Chromium no
    # longer makes: Helium's package lacks them as well, and the browser takes them from the system.
    while read -r file; do
      case "$file" in helium) file=fnq-browser ;; chromedriver | xdg-mime | xdg-settings | "") continue ;; esac
      cp -r "$_out_dir/$file" "$folder/"
    done < package/runtime-files.txt
    cp "$_out_dir"/locales/*.pak "$folder/locales/"
    find "$folder" -type f -exec file {} + | sed -n 's/: *ELF .*//p' | xargs strip --strip-unneeded
    python3 helium-chromium/utils/helium_version.py --tree helium-chromium --platform-tree . --print > build/version.txt
    cat build/version.txt
    ;;
  *) echo "usage: build.sh prepare | try <seconds> | build <seconds> | collect" >&2; exit 2 ;;
esac
