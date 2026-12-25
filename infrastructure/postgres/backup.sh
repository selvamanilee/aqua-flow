#!/usr/bin/env bash
# Writes a compressed logical backup next to the provider's own snapshots, so that one mistake or one provider cannot take both.
#   DIRECT_DATABASE_URL=postgresql://… infrastructure/postgres/backup.sh /secure/backups
# The file contains personal data. Store it encrypted and limit who can read it.
set -euo pipefail
url="${DIRECT_DATABASE_URL:?Set DIRECT_DATABASE_URL to a direct (not pooled) connection}"
out="${1:?Usage: backup.sh <folder>}"
umask 077; mkdir -p "$out"
file="$out/aquaflow-$(date -u +%Y%m%dT%H%M%SZ).dump"
pg_dump --dbname="$url" --format=custom --compress=9 --no-owner --no-privileges --file="$file.part"
pg_restore --list "$file.part" >/dev/null   # an unreadable file is not a backup
mv "$file.part" "$file"
(cd "$out" && sha256sum "$(basename "$file")") > "$file.sha256"
echo "$file"
