#!/bin/bash
# Does every site of live Wifada answer by its own address? Run by the updater after each update.
# Exit code 0: all answer. Otherwise the names of those that do not.
cd "$(dirname "$0")" || exit 1
. ./sites.sh
B=$(docker compose -f compose.yml --env-file .env ps -q backend); [ -n "$B" ] || { echo "Wifada is not running"; exit 1; }
bad=""; n=0
for s in $(list_sites "$B"); do n=$((n + 1)); site_answers "$s" || bad="$bad $s"; done
[ "$n" -gt 0 ] || { echo "no sites found"; exit 1; }
[ -z "$bad" ] && echo "all $n answer" || { echo "no answer:$bad"; exit 1; }
