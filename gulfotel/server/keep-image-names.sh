#!/bin/bash
# Put back the local image names the Coolify services start from, when they are missing.
# Coolify's nightly clean-up (00:00 UTC) runs `docker rmi` on image names. An image in use under two names
# (…:live and …:current) can lose one, and the service can then not be recreated ("No such image").
# Only adds a missing name, pointing at the image that is running now. Never pulls, restarts or deletes.
#   keep.sh          put back what is missing      keep.sh check    only say what it would do
#   keep.sh install  add the 5-minute timer        (remove: systemctl disable --now gulfotel-image-names.timer)
set -u
NAMES="wifada/pms:current gulfotel/dashboard:current"
running_id() {  # the image most running containers started from this name use
  docker ps -q | xargs -r docker inspect -f '{{.Config.Image}} {{.Image}}' \
    | awk -v n="$1" '$1==n{print $2}' | sort | uniq -c | sort -rn | awk 'NR==1{print $2}'
}
case "${1:-}" in
check)
  for name in $NAMES; do
    now=$(docker image inspect -f '{{.Id}}' "$name" 2>/dev/null || echo missing)
    echo "$name now=$now running=$(running_id "$name")"
  done; exit 0 ;;
install)
  printf '[Unit]\nDescription=Gulfotel: put back missing image names\n[Service]\nType=oneshot\nExecStart=/opt/gulfotel-image-names/keep.sh\n' > /etc/systemd/system/gulfotel-image-names.service
  printf '[Unit]\nDescription=Gulfotel: check the image names every 5 minutes\n[Timer]\nOnBootSec=2min\nOnUnitActiveSec=5min\n[Install]\nWantedBy=timers.target\n' > /etc/systemd/system/gulfotel-image-names.timer
  systemctl daemon-reload && systemctl enable --now gulfotel-image-names.timer && systemctl start gulfotel-image-names.service
  exit ;;
esac
exec 9>/run/gulfotel-autodeploy.lock; flock -w 30 9 || exit 0   # never while a live update is moving the names
for name in $NAMES; do
  docker image inspect "$name" >/dev/null 2>&1 && continue
  id=$(running_id "$name")
  [ -n "$id" ] && docker tag "$id" "$name" && echo "[$(date -u +%FT%TZ)] put back $name -> $id" >> /var/log/gulfotel-image-names.log
done
exit 0
