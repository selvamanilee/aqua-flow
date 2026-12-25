#!/usr/bin/env bash
# Waits until an address runs the expected release and is ready to serve.
#   scripts/wait-for-release.sh https://api.example.com <commit> [seconds]
set -euo pipefail
url="${1:?address}"; release="${2:?release}"; end=$(( SECONDS + ${3:-600} ))
while [ $SECONDS -lt $end ]; do
  running=$(curl -fsS --max-time 5 "$url/health/live" 2>/dev/null | sed -n 's/.*"release":"\([^"]*\)".*/\1/p' || true)
  if [ "$running" = "$release" ] && curl -fsS --max-time 5 -o /dev/null "$url/health/ready"; then echo "$url runs $release and is ready"; exit 0; fi
  echo "waiting: ${running:-no answer}"; sleep 5
done
echo "$url does not run $release" >&2; exit 1
