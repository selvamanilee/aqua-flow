#!/usr/bin/env bash
# Brings the released image into service on one server. A timer runs it every minute; "setup-server.sh" installs it.
#   aquaflow-update          does something only when there is a new release
#   aquaflow-update --now    also checks and restarts the present release (after a change of settings), and tries a refused one again
# A new release first runs beside the present one, without visitors. Only when it is healthy there, it takes over.
# "podman auto-update" would stop the running release first, and would repeat a bad release at every look.
set -euo pipefail
settings=/etc/aquaflow/api.env; auth=/etc/aquaflow/registry.json; state=/var/lib/aquaflow; wait_seconds="${AQUAFLOW_WAIT_SECONDS:-90}"
image="$(cat /etc/aquaflow/image)"; current=localhost/aquaflow-api:current; services=(aquaflow-api aquaflow-worker)
now=""; [ "${1:-}" != --now ] || now=1
mkdir -p "$state"; exec 9> "$state/lock"
if [ -n "$now" ]; then flock -w 300 9 || { echo "Another update is still running" >&2; exit 1; }; else flock -n 9 || exit 0; fi

id_of() { podman image inspect --format '{{.Id}}' "$1" 2>/dev/null || true; }
release_of() { podman image inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$1" 2>/dev/null | sed -n 's/^RELEASE=//p'; }
drop() { if [ -n "$1" ] && [ "$1" != "$(id_of "$current")" ] && [ "$1" != "$(id_of "$image:production")" ]; then podman rmi "$1" >/dev/null 2>&1 || true; fi; }
old="$(id_of "$current")"; refused="$(cat "$state/refused" 2>/dev/null || true)"

if ! answer="$(podman pull -q --authfile "$auth" "$image:production" 2>&1)"; then
  echo "Cannot fetch $image:production: ${answer##*: }" >&2
  if [ -z "$old" ]; then echo "Nothing has been released yet, or the image is private." >&2; exit 3; fi
  [ -n "$now" ] || exit 1 # with --now, go on with the release that is here
  new="$old"
else new="$(id_of "$image:production")"; fi
if [ -z "$now" ] && { [ "$new" = "$old" ] || [ "$new" = "$refused" ]; }; then exit 0; fi

release="$(release_of "$new")"; echo "Checking release ${release:-without a name}"
refuse() {
  echo "Release ${release:-without a name} is refused: $1" >&2
  if [ "$new" != "$old" ]; then echo "$new" > "$state/refused"; [ "$refused" = "$new" ] || drop "$refused"; fi
  if [ -n "$old" ]; then echo "Still in service: $(release_of "$old")" >&2; fi
  exit 1
}

# 1. The settings: the rules are part of the image. This also signs in to the database.
check='
  const { Client } = require("pg"); const e = require("./dist/core/env").loadEnv();
  (async () => { for (const u of new Set([e.DATABASE_URL, e.DIRECT_DATABASE_URL || e.DATABASE_URL])) { const c = new Client({ connectionString: u, connectionTimeoutMillis: 8000 }); await c.connect(); await c.end(); } })()
    .catch((x) => { console.error("The database does not answer: " + x.message); process.exit(1); });'
systemctl start aquaflow-network
if ! result="$(timeout 60 podman run --rm --network aquaflow --env-file "$settings" "$new" node -e "$check" 2>&1)"; then
  printf '%s\n' "$result" | grep -E '^(Error: |The database|  [A-Z_]+)' >&2 || printf '%s\n' "$result" | tail -5 >&2
  refuse "correct $settings, then run: sudo aquaflow-update --now"
fi

# 2. The API of this release, beside the running one.
trial=aquaflow-trial; podman rm -f -t 5 "$trial" >/dev/null 2>&1 || true; trap 'podman rm -f -t 10 aquaflow-trial >/dev/null 2>&1 || true' EXIT
podman run -d --name "$trial" --network aquaflow --env-file "$settings" --read-only --tmpfs /tmp --cap-drop all --security-opt no-new-privileges "$new" >/dev/null
end=$((SECONDS + wait_seconds)); healthy=""
while [ $SECONDS -lt $end ] && [ "$(podman inspect --format '{{.State.Running}}' "$trial" 2>/dev/null)" = true ]; do
  if timeout 10 podman exec "$trial" node -e "fetch('http://127.0.0.1:4000/health/ready').then(async (r) => { if (!r.ok) console.error((await r.json()).message); process.exit(r.ok ? 0 : 1) }, () => process.exit(1))" 2> "$state/reason"; then healthy=1; break; fi
  sleep 2
done
if [ -z "$healthy" ]; then
  podman logs --tail 200 "$trial" 2>&1 | grep -E '"level":"(error|fatal)"|^Error' | sed -E 's/.*"message":"([^"\\]*).*/\1/' | sort -u | tail -5 | cut -c1-400 >&2 || true
  if [ "$(podman inspect --format '{{.State.Running}}' "$trial")" != true ]; then refuse "it ended right after the start"; fi
  refuse "it did not become healthy in $wait_seconds seconds. $(tail -1 "$state/reason")"
fi

# 3. It takes over. Should a service not come up all the same, both go back.
podman rm -f -t 10 "$trial" >/dev/null; podman tag "$new" "$current"
for service in "${services[@]}"; do
  if ! systemctl restart "$service"; then
    journalctl -u "$service" -n 5 --no-pager -o cat | cut -c1-400 >&2
    if [ -n "$old" ] && [ "$old" != "$new" ]; then podman tag "$old" "$current"; systemctl restart "${services[@]}" || true; fi
    refuse "$service did not start"
  fi
done
rm -f "$state/refused"; drop "$refused"; drop "$old"
echo "In service: ${release:-a release without a name}"
