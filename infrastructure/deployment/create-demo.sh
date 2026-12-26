#!/usr/bin/env bash
# Fills the database of a TRIAL server with demo businesses, orders and accounts. Refused on a production server.
#   sudo infrastructure/deployment/create-demo.sh
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run this with sudo." >&2; exit 1; }
grep -qx 'APP_ENV=preview' /etc/aquaflow/api.env || { echo "Demo accounts are only for a trial server with APP_ENV=preview in /etc/aquaflow/api.env." >&2; exit 1; }
read -rsp "Password for all demo accounts (at least 12 characters): " SEED_DEMO_PASSWORD; echo
[ ${#SEED_DEMO_PASSWORD} -ge 12 ] || { echo "The password is too short. Nothing was created." >&2; exit 1; }
echo "This takes a few minutes."
export SEED_DEMO_PASSWORD # only the name appears in the list of processes
podman run --rm --network aquaflow --env-file /etc/aquaflow/api.env --env SEED_DEMO=true --env SEED_DEMO_PASSWORD localhost/aquaflow-api:current node dist/seed.js
