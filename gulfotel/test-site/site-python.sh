#!/bin/bash
# Run the Python on stdin inside a site of the test copy: ./site-python.sh [address] < file.py
SITE=${1:-test.wifada.gulfotel.online}
B=$(docker compose -f /opt/wifada-test/compose.yml --env-file /opt/wifada-test/.env ps -q backend)
{ printf 'import frappe\nfrappe.init(site="%s", sites_path="/home/frappe/frappe-bench/sites"); frappe.connect()\n' "$SITE"; cat; } |
  docker exec -i -w /home/frappe/frappe-bench/sites "$B" /home/frappe/frappe-bench/env/bin/python -
