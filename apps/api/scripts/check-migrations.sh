#!/usr/bin/env bash
# Fails when the Prisma schema has changes that no migration contains, or when a published migration was edited.
set -euo pipefail
cd "$(dirname "$0")/.."
url="${DATABASE_URL:-postgresql://aquaflow:aquaflow@localhost:5432/aquaflow_test}"
case "$url" in *@localhost:*|*@127.0.0.1:*|*@postgres:*) ;; *) echo "This check recreates its database, so it only runs against a local one" >&2; exit 1 ;; esac
DATABASE_URL="$url" DIRECT_DATABASE_URL="$url" bash scripts/reset-db.sh >/dev/null
DATABASE_URL="$url" DIRECT_DATABASE_URL="$url" npx prisma migrate diff --from-config-datasource --to-schema prisma/schema --exit-code && echo "Schema and migrations match"
base="${MIGRATIONS_BASE_REF:-}"
if [ -n "$base" ] && git rev-parse --verify --quiet "$base" >/dev/null; then
  edited=$(git diff --name-only --diff-filter=MDR "$base"...HEAD -- prisma/migrations)
  [ -z "$edited" ] || { echo "Published migrations must not change. Add a new one instead: $edited" >&2; exit 1; }
fi
