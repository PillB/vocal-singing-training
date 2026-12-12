#!/usr/bin/env bash
set -euo pipefail
# Third-party sources are set aside with or without a runner mirror list. A file is renamed, not
# deleted, and only on this runner, which is discarded after the job. A failing node call stops the
# script (set -e) instead of reading as "nothing to set aside".
# The two paths can be overridden so tests/node/ci-apt-mirrors.test.mjs can run this script on temp files.
sources_dir=${APT_SOURCES_DIR:-/etc/apt/sources.list.d}
if [[ -d "$sources_dir" ]]; then
  third_party=$(node qa/ci-apt-mirrors.mjs --third-party "$sources_dir")
  while IFS= read -r source; do
    [[ -n "$source" ]] || continue
    echo "APT source policy: set aside third-party source $source (Playwright installs Ubuntu packages only)"
    sudo mv "$source" "$source.disabled-by-ci"
  done <<< "$third_party"
fi
mirror_file=${APT_MIRROR_FILE:-/etc/apt/apt-mirrors.txt}
if [[ ! -r "$mirror_file" ]]; then
  echo "APT mirror policy: no readable runner mirror list; using image defaults"
  exit 0
fi
tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT
node qa/ci-apt-mirrors.mjs "$mirror_file" > "$tmp"
if ! cmp -s "$tmp" "$mirror_file"; then
  echo "APT mirror policy: prefer existing official archive to degraded EC2 archive"
  sudo install -m 0644 "$tmp" "$mirror_file"
fi
echo "APT mirrors selected:"
cat "$mirror_file"
