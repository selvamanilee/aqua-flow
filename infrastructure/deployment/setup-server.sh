#!/usr/bin/env bash
# Prepares one Ubuntu 24.04 (or Debian 13) server for the API and the worker: Podman, Caddy with TLS, systemd units, automatic updates.
#   sudo infrastructure/deployment/setup-server.sh --domain api.example.com [--image ghcr.io/owner/aquaflow-api]
# Run it as often as you like. It never changes values in /etc/aquaflow/api.env and never touches the database.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
domain=""; image=""
while [ $# -gt 0 ]; do case "$1" in
  --domain) domain="${2:?--domain needs a name}"; shift 2 ;;
  --image) image="${2:?--image needs a name}"; shift 2 ;;
  *) echo "Unknown option $1" >&2; exit 2 ;;
esac; done
say() { printf '\n%s\n' "$*"; }
stop() { printf '\n%s\n' "$*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || stop "Run this with sudo."
[[ "$domain" =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$ ]] || stop "Give the address of the API in lower case, for example: --domain api.example.com"
if [ -z "$image" ]; then # the owner of the repository that this script was cloned from
  owner="$(git -C "$here" -c safe.directory='*' remote get-url origin 2>/dev/null | sed -nE 's#^.*github\.com[:/]([^/]+)/.*$#\1#p' | tr '[:upper:]' '[:lower:]')"
  [ -n "$owner" ] || stop "Give the image, for example: --image ghcr.io/owner/aquaflow-api"
  image="ghcr.io/$owner/aquaflow-api"
fi
[[ "$image" =~ ^[a-z0-9][a-z0-9.:/_-]*$ ]] || stop "This is not an image name: $image (without a tag, in lower case)"

say "1. Programs"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq && apt-get install -y -qq podman caddy openssl curl ca-certificates >/dev/null
version="$(podman version --format '{{.Client.Version}}')"
[ "$(printf '4.9.0\n%s\n' "$version" | sort -V | head -1)" = 4.9.0 ] || stop "Podman $version is too old. Use Ubuntu 24.04, Debian 13 or newer."
echo "Podman $version, Caddy $(caddy version | cut -d' ' -f1)"

say "2. Settings in /etc/aquaflow/api.env"
install -d -m 0700 /etc/aquaflow
[ -f /etc/aquaflow/registry.json ] || (umask 077; echo '{}' > /etc/aquaflow/registry.json)
if [ ! -f /etc/aquaflow/api.env ]; then
  # Replaced inside the shell, so that no secret shows up in the list of processes.
  settings="$(<"$here/api.env.template")"; settings="${settings//API_DOMAIN/$domain}"
  for n in 1 2 3 4 5; do settings="${settings//GENERATED_$n/$(openssl rand -hex 32)}"; done
  (umask 077; printf '%s\n' "$settings" > /etc/aquaflow/api.env)
  echo "Created with new random secrets. Keep a copy of FIELD_ENCRYPTION_KEY in a password manager: without it, stored account numbers are lost."
else echo "Kept as it is."; fi

say "3. Services"
install -d /etc/containers/systemd
install -m 0644 "$here"/quadlet/* /etc/containers/systemd/
install -m 0644 "$here"/systemd/aquaflow-update.* /etc/systemd/system/
install -m 0755 "$here/aquaflow-update.sh" /usr/local/sbin/aquaflow-update
echo "$image" > /etc/aquaflow/image
sed "s#API_DOMAIN#$domain#" "$here/Caddyfile" > /etc/caddy/aquaflow.caddy
grep -qxF 'import /etc/caddy/aquaflow.caddy' /etc/caddy/Caddyfile || printf '\nimport /etc/caddy/aquaflow.caddy\n' >> /etc/caddy/Caddyfile
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1 || stop "Caddy does not accept /etc/caddy/Caddyfile. See: caddy validate --config /etc/caddy/Caddyfile"
systemctl daemon-reload
systemctl enable --quiet caddy && { systemctl reload caddy 2>/dev/null || systemctl restart caddy; }
echo "Image $image:production, address https://$domain"

missing="$(grep -E '^[A-Z_]+=CHANGE_ME' /etc/aquaflow/api.env | cut -d= -f1 | tr '\n' ' ' || true)"
if [ -n "$missing" ]; then
  say "Next: sudo nano /etc/aquaflow/api.env"
  echo "These values are still missing: $missing"
  echo "Then run this command again. Nothing was started."; exit 0
fi

say "4. Start"
code=0; aquaflow-update --now || code=$?
systemctl enable --quiet aquaflow-update.timer; systemctl restart aquaflow-update.timer
if [ $code = 3 ]; then
  echo "The services start by themselves within a minute after the first release."
  echo "For a private image: sudo podman login ${image%%/*} --authfile /etc/aquaflow/registry.json"; exit 0
fi
[ $code = 0 ] || exit 1
if curl -fsS --max-time 60 --retry 5 --retry-delay 5 --retry-all-errors -o /dev/null "https://$domain/health/ready" 2>/dev/null; then echo "https://$domain answers."; else
  echo "https://$domain does not answer yet. Check that its DNS record points to this server and that ports 80 and 443 are open."; fi
