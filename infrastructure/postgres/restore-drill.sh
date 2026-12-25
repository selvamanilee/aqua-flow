#!/usr/bin/env bash
# Proves that a backup can be restored: loads it into a new database, compares the money, and removes the database again.
#   DRILL_SERVER_URL=postgresql://user:password@host:5432/postgres infrastructure/postgres/restore-drill.sh backup.dump
# It only ever creates and drops a database whose name starts with "aquaflow_drill_".
set -euo pipefail
server="${DRILL_SERVER_URL:?Set DRILL_SERVER_URL to a server where a temporary database may be created}"
file="${1:?Usage: restore-drill.sh <backup.dump>}"
[ -f "$file.sha256" ] && (cd "$(dirname "$file")" && sha256sum --check --quiet "$(basename "$file").sha256")
name="aquaflow_drill_$(date -u +%Y%m%d%H%M%S)"
base="${server%%\?*}"; query="${server#"$base"}"; target="${base%/*}/$name$query"
psql "$server" -qv ON_ERROR_STOP=1 -c "CREATE DATABASE $name"
trap 'psql "$server" -qc "DROP DATABASE IF EXISTS $name WITH (FORCE)"' EXIT
started=$(date +%s)
pg_restore --dbname="$target" --no-owner --no-privileges --exit-on-error --jobs=4 "$file"
echo "Restored in $(( $(date +%s) - started )) seconds"
psql "$target" -v ON_ERROR_STOP=1 -f "$(dirname "$0")/verify.sql"
echo "The backup is usable"
