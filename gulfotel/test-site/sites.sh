# Shared by the scripts here. A site is a folder in sites/ with its own site_config.json; `assets` and
# Frappe's own `flow-server` are not sites.
# The test copy's settings; another stage changes them in a stage.env beside this file.
if [ -f stage.env ]; then . ./stage.env; fi
PORT=${PORT:-20990}; LOCK=${LOCK:-/run/wifada-test.lock}; MUTE=${MUTE:-1}; KEEP=${KEEP:-}
list_sites() { # <backend container>
  docker exec "$1" bash -c 'cd /home/frappe/frappe-bench/sites && for f in */site_config.json; do d=${f%/*}; [ -f "$f" ] && [ "$d" != flow-server ] && [ "$d" != assets ] && echo "$d"; done'
}
site_answers() { # <site>: its own sign-in options come back through the web server, asked by its address
  local n
  for n in $(seq 20); do
    [ "$(curl -s -o /dev/null -w '%{http_code}' -H "Host: $1" -H 'X-Forwarded-Proto: https' "http://127.0.0.1:$PORT/api/method/kamra.public_api.site_info")" = 200 ] && return 0
    sleep 3
  done
  return 1
}
