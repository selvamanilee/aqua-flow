#!/usr/bin/env bash
# Creates the first administrator of the platform on the server, after the first release. Asks for email address and password.
#   sudo infrastructure/deployment/create-admin.sh
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run this with sudo." >&2; exit 1; }
read -rp "Email address: " SEED_ADMIN_EMAIL
read -rsp "Password (at least 12 characters): " SEED_ADMIN_PASSWORD; echo
read -rsp "Again: " again; echo
[ "$SEED_ADMIN_PASSWORD" = "$again" ] || { echo "The passwords are different. Nothing was created." >&2; exit 1; }
[ ${#SEED_ADMIN_PASSWORD} -ge 12 ] || { echo "The password is too short. Nothing was created." >&2; exit 1; }
export SEED_ADMIN_EMAIL SEED_ADMIN_PASSWORD # only the names appear in the list of processes
podman run --rm --network aquaflow --env-file /etc/aquaflow/api.env --env SEED_ADMIN_EMAIL --env SEED_ADMIN_PASSWORD localhost/aquaflow-api:current node dist/seed.js
echo "$SEED_ADMIN_EMAIL is an administrator of the platform. If this account existed before, it keeps its old password."
