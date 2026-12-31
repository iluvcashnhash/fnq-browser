#!/bin/bash
# Makes room on one of GitHub's computers for a build of Chromium. Nothing of this is needed for it.
set -euo pipefail
df -h
sudo rm -rf /usr/local/lib/android /usr/local/.ghcup /opt/ghc /usr/lib/jvm /usr/lib/google-cloud-sdk /usr/share/dotnet /usr/lib/dotnet /usr/share/swift /opt/hostedtoolcache/CodeQL
# The last step puts a very large program together and may need more memory than there is.
if mountpoint -q /mnt && [ "$(df --output=avail -BG /mnt | tail -1 | tr -dc 0-9)" -gt 30 ]; then
  sudo fallocate -l 16G /mnt/fnq-swap && sudo chmod 600 /mnt/fnq-swap && sudo mkswap /mnt/fnq-swap > /dev/null && sudo swapon /mnt/fnq-swap
fi
df -h /; free -h
