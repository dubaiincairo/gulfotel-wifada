#!/bin/bash
# Create (or repair) the Wifada test copy on the Gulfotel server. Root, from /opt/wifada-test. Safe to re-run.
# Never touches the live PMS: own image tag, database, volumes, network and secrets (.env, root only).
set -euo pipefail
cd "$(dirname "$0")"; umask 077
# Since 25 December 2026 Coolify holds the containers. Starting this folder's own compose file next to them
# would put two databases on the same storage.
if [ -e coolify-uuid ]; then
  echo "The test copy is managed in Coolify (see README.md). setup.sh is only for a fresh server." >&2; exit 1
fi
SITE=test.wifada.gulfotel.online
log() { echo "[$(date -u +%T)] $*"; }
dc() { docker compose -f compose.yml --env-file .env "$@"; }
touch .env
for k in MARIADB_ROOT_PASSWORD ADMIN_PASSWORD; do
  grep -q "^$k=" .env || echo "$k=$(python3 -c 'import secrets;print(secrets.token_urlsafe(24))')" >> .env
done
# Take turns with the live auto-deploy: its image clean-up can delete a download that is still unpacking.
# (It skips one 5-minute run at most.)
flock -w 300 /run/gulfotel-autodeploy.lock docker pull -q ghcr.io/dubaiincairo/wifada-pms:test
dc up -d 2>&1 | tail -2
B=$(dc ps -q backend)
for _ in $(seq 60); do docker exec "$B" test -f sites/common_site_config.json && docker exec "$B" bench --version >/dev/null 2>&1 && break; sleep 3; done
if ! docker exec "$B" test -f "sites/$SITE/site_config.json"; then
  log "creating the site"
  set -a; . ./.env; set +a
  docker exec "$B" bench new-site "$SITE" --mariadb-user-host-login-scope='%' --db-root-password "$MARIADB_ROOT_PASSWORD" \
    --admin-password "$ADMIN_PASSWORD" --install-app payments --install-app kamra --no-mariadb-socket 2>&1 | tail -2
  docker exec -e KAMRA_SITE_URL="https://$SITE" "$B" bench --site "$SITE" execute kamra.scripts.first_boot.execute
fi
docker exec "$B" bench --site "$SITE" set-config host_name "https://$SITE" >/dev/null
docker exec "$B" bench --site "$SITE" set-config -p mute_emails 1 >/dev/null   # a test copy never writes to anyone
log "sample hotel"
./site-python.sh < seed.py
docker exec "$B" bench --site "$SITE" clear-cache
log "ready"
