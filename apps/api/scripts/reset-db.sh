#!/usr/bin/env bash
# Recreates a LOCAL database schema from the migrations. Refuses to touch anything that is not on localhost.
set -euo pipefail
url="${DATABASE_URL:-postgresql://aquaflow:aquaflow@localhost:5432/aquaflow}"
case "$url" in *@localhost:*|*@127.0.0.1:*) ;; *) echo "Refusing to reset a non-local database" >&2; exit 1 ;; esac
psql "$url" -qc 'SET client_min_messages = warning; DROP SCHEMA public CASCADE; CREATE SCHEMA public;'
DATABASE_URL="$url" npx prisma migrate deploy
