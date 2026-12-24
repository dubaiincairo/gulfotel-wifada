#!/bin/bash
# Put the test copy on its address and turn on auto-update. Root, from /opt/wifada-test, after setup.sh.
# DNS: A record test.wifada -> this server. Caddyfile is backed up, checked, and put back if it is not valid.
set -euo pipefail
cd "$(dirname "$0")"
CF=/etc/caddy/Caddyfile
if ! grep -qF '# Wifada test copy' $CF; then
  bak=$CF.bak-before-wifada-test-$(date -u +%Y%m%dT%H%M%SZ); cp -p $CF "$bak"
  { echo; cat caddy.conf; } >> $CF
  if caddy validate --config $CF --adapter caddyfile >/dev/null 2>&1; then systemctl reload caddy; echo "address added"
  else cp -p "$bak" $CF; echo "not valid, old file put back"; exit 1; fi
fi
cat > /etc/systemd/system/wifada-test.service <<U
[Unit]
Description=Wifada test copy: move to the newest test build
[Service]
Type=oneshot
ExecStart=/opt/wifada-test/update.sh
U
cat > /etc/systemd/system/wifada-test.timer <<U
[Unit]
Description=Check for a new Wifada test build every 5 minutes
[Timer]
OnBootSec=7min
OnUnitActiveSec=5min
[Install]
WantedBy=timers.target
U
systemctl daemon-reload; systemctl enable --now wifada-test.timer >/dev/null 2>&1; systemctl start wifada-test.service; echo "auto-update on"
