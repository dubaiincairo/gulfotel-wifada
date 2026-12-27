#!/bin/bash
# Move the test copy onto the newest test build. Run every 5 minutes by wifada-test.timer.
# One program, one site (own database, files and settings) per client: every site is backed up before
# anything changes, and one failed backup stops the update for all of them.
# Waits while a live update is running. Log: /var/log/wifada-test.log
set -u
cd /opt/wifada-test || exit 1
IMG=ghcr.io/dubaiincairo/wifada-pms:test
exec 9>/run/wifada-test.lock; flock -n 9 || exit 0
log() { echo "[$(date -u +%FT%TZ)] $*" >> /var/log/wifada-test.log; }
dc() { docker compose -f compose.yml --env-file .env "$@"; }
. ./sites.sh
want=$(docker buildx imagetools inspect "$IMG" --format '{{.Manifest.Digest}}' 2>/dev/null) || exit 0
if ! docker image inspect -f '{{.RepoDigests}}' "$IMG" 2>/dev/null | grep -q "$want"; then
  # Take turns with the live auto-deploy (its image clean-up can delete a download that is still unpacking).
  # Wait for the turn: both timers can fire in the same second, and giving up at once then means never updating.
  flock -w 240 /run/gulfotel-autodeploy.lock docker pull -q "$IMG" >/dev/null 2>&1 || { log "download of the new test build did not work, trying again in 5 minutes"; exit 0; }
fi
new=$(docker image inspect -f '{{.Id}}' "$IMG"); b=$(dc ps -q backend)
[ -n "$b" ] && [ "$(docker inspect -f '{{.Image}}' "$b")" = "$new" ] && exit 0
[ "$new" = "$(cat failed 2>/dev/null)" ] && exit 0
log "new test build, updating"
if [ -n "$b" ]; then
  sites=$(list_sites "$b"); [ -n "$sites" ] || { log "no sites found, not updated"; exit 1; }
  for s in $sites; do
    docker exec "$b" bench --site "$s" backup --with-files >/dev/null 2>&1 || { log "backup of $s FAILED, nothing updated"; echo "$new" > failed; exit 1; }
  done
fi
paused=$(dc ps --status paused --services 2>/dev/null)   # background parts someone paused to save the processor stay paused
dc up -d >/dev/null 2>&1 || { log "start FAILED"; echo "$new" > failed; exit 1; }
b=$(dc ps -q backend)
for _ in $(seq 60); do docker exec "$b" bench --version >/dev/null 2>&1 && break; sleep 3; done
bad=""; : > last-migrate.log
for s in $(list_sites "$b"); do
  echo "== $s" >> last-migrate.log
  docker exec "$b" bench --site "$s" migrate >> last-migrate.log 2>&1 && docker exec "$b" bench --site "$s" clear-cache >/dev/null 2>&1 && site_answers "$s" || bad="$bad $s"
done
if [ -z "$bad" ]; then
  rm -f failed; log "up to date: $(docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$IMG" | cut -c1-8), $(list_sites "$b" | wc -l) site(s)"
else log "update FAILED for:$bad (see last-migrate.log)"; echo "$new" > failed; fi
for s in $paused; do docker pause "$(dc ps -q "$s")" >/dev/null 2>&1; done
