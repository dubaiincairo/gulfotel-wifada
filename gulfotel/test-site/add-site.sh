#!/bin/bash
# Add a client's own Wifada: a new site with its own database, files and settings.
#   ./add-site.sh <address> <portal company id>      e.g. ./add-site.sh palm-test.wifada.gulfotel.online co_123
# Root. The same script for both stages: /opt/wifada-test, and /opt/wifada-live with its stage.env (gulfotel/live-site).
# Safe to re-run: an existing site is never created again or emptied. Exit code 0 and a last line "ready: ..." when done.
# The address itself (DNS and Caddy) is added separately; caddy.conf shows the block.
set -euo pipefail
cd "$(dirname "$0")"; umask 077
SITE=${1:?address}; CO=${2:?portal company id}
[[ "$SITE" =~ ^[a-z0-9-]+(\.[a-z0-9-]+)+$ ]] || { echo "not a valid address: $SITE" >&2; exit 1; }
[[ "$CO" =~ ^[A-Za-z0-9_-]+$ ]] || { echo "not a valid company id: $CO" >&2; exit 1; }
. ./sites.sh
for s in $KEEP; do [ "$SITE" != "$s" ] || { echo "$SITE is not a client's site: it stays as it is" >&2; exit 1; }; done
exec 9>"$LOCK"; flock -w 240 9 || { echo "an update is running, try again in a few minutes" >&2; exit 1; }
B=$(docker compose -f compose.yml --env-file .env ps -q backend); [ -n "$B" ] || { echo "Wifada is not running here" >&2; exit 1; }
bench_() { docker exec "$B" bench --site "$SITE" "$@"; }
for s in $(list_sites "$B"); do
  other=$(docker exec "$B" python3 -c "import json;print(json.load(open('/home/frappe/frappe-bench/sites/$s/site_config.json')).get('gulfotel_company_id') or '')")
  if [ "$s" != "$SITE" ] && [ "$other" = "$CO" ]; then echo "company $CO already has the site $s" >&2; exit 1; fi
  if [ "$s" = "$SITE" ] && [ -n "$other" ] && [ "$other" != "$CO" ]; then echo "$SITE belongs to company $other" >&2; exit 1; fi
done
if ! docker exec "$B" test -f "sites/$SITE/site_config.json"; then
  root=$(docker inspect "$(docker compose -f compose.yml --env-file .env ps -q db)" -f '{{range .Config.Env}}{{println .}}{{end}}' | sed -n 's/^MYSQL_ROOT_PASSWORD=//p')
  # the site's Administrator password is random and kept nowhere: people come in through the portal
  R=$root A=$(python3 -c 'import secrets;print(secrets.token_urlsafe(24))') docker exec -e R -e A "$B" bash -c 'bench new-site "$0" --mariadb-user-host-login-scope="%" \
    --db-root-password "$R" --admin-password "$A" --install-app payments --install-app kamra --no-mariadb-socket' "$SITE" 2>&1 | tail -1
  docker exec -e KAMRA_SITE_URL="https://$SITE" "$B" bench --site "$SITE" execute kamra.scripts.first_boot.execute >/dev/null
  # what the app opens in until a person picks a language on their device (the owner's choice: English)
  bench_ execute frappe.db.set_single_value --args '["System Settings", "language", "en"]' >/dev/null
fi
bench_ set-config host_name "https://$SITE" >/dev/null
bench_ set-config gulfotel_company_id "$CO" >/dev/null
[ "$MUTE" = 0 ] || bench_ set-config -p mute_emails 1 >/dev/null   # a test copy never writes to anyone
bench_ enable-scheduler >/dev/null
bench_ clear-cache
site_answers "$SITE" || { echo "$SITE does not answer yet" >&2; exit 1; }
echo "ready: $SITE for company $CO, $(list_sites "$B" | wc -l) site(s) in all"
