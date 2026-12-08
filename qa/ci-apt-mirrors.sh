#!/usr/bin/env bash
set -euo pipefail
mirror_file=/etc/apt/apt-mirrors.txt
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
