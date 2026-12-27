# The full Wifada test copy

https://test.wifada.gulfotel.online is a complete, working Wifada with an invented Saudi hotel. New versions are
tried here before they go to https://wifada.gulfotel.online.

| | Test | Live |
|---|---|---|
| Branch | `test` | `live` |
| Image | `ghcr.io/dubaiincairo/wifada-pms:test` | `ghcr.io/dubaiincairo/wifada-pms:live` |
| On the Gulfotel server | Coolify service, port 20990; its scripts are in `/opt/wifada-test` | Coolify service |
| Data | Invented (`seed.py`). Never copy real guests here. | Real |

- It shares no database, files, network or password with the live PMS, and has a low CPU share and memory limits.
- Email is muted, and no WhatsApp, payment or channel account is connected.
- New builds arrive within 5 minutes (`update.sh`, log `/var/log/wifada-test.log`). Coolify does not download or
  deploy new builds by itself.
- In Coolify since 25 December 2026. On the server, `/opt/wifada-test/compose.yml` is now a short file that includes
  Coolify's compose file; the `compose.yml` here is the first layout, for a fresh server only. **Never start
  `compose.yml.before-coolify` or copy this folder's `compose.yml` over the one on the server:** two databases would
  share the same storage. The guide and the way back are in `infra/coolify/README.md` of the gulfotel repository.
- **One program, separate data for each client.** Each client is a *site*: its own database, files and settings
  (a folder in `sites/`), served by the same containers and chosen by the address in the browser
  (`FRAPPE_SITE_NAME_HEADER: $host`). `./add-site.sh <address> <portal company id>` adds one. The portal's tickets
  for another company are refused there (`gulfotel_company_id`). `update.sh` backs up every site before it
  changes anything, stops for all of them if one backup fails, then updates and checks each.
- A direct check on the port must say which site: `curl -H 'Host: test.wifada.gulfotel.online' http://127.0.0.1:20990/`.
- Fresh server only: `setup.sh`, then `expose.sh`. `setup.sh` refuses to run where Coolify manages the copy.
- Sign-in: `owner@test.wifada.gulfotel.online`. The built-in demo users are not created, because their passwords are
  published in this repository.
- Remove it all: the service in Coolify, the three `wifada-test_*` volumes, the timer, and its block in the Caddyfile.
