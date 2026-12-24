#!/bin/bash
# Run the Python on stdin inside the test site.
B=$(docker compose -f /opt/wifada-test/compose.yml --env-file /opt/wifada-test/.env ps -q backend)
{ printf 'import frappe\nfrappe.init(site="test.wifada.gulfotel.online", sites_path="/home/frappe/frappe-bench/sites"); frappe.connect()\n'; cat; } |
  docker exec -i -w /home/frappe/frappe-bench/sites "$B" /home/frappe/frappe-bench/env/bin/python -
