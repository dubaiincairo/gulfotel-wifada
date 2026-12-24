# The full Wifada test copy

https://test.wifada.gulfotel.online is a complete, working Wifada with an invented Saudi hotel. New versions are
tried here before they go to https://wifada.gulfotel.online.

| | Test | Live |
|---|---|---|
| Branch | `wifada` (and a branch listed in `gulfotel-image-test.yml` while it is reviewed) | `live` |
| Image | `ghcr.io/dubaiincairo/wifada-pms:test` | `ghcr.io/dubaiincairo/wifada-pms:live` |
| On the Gulfotel server | `/opt/wifada-test`, compose project `wifada-test`, port 20990 | Coolify service |
| Data | Invented (`seed.py`). Never copy real guests here. | Real |

- It shares no database, files, network or password with the live PMS, and has a low CPU share and memory limits.
- Email is muted, and no WhatsApp, payment or channel account is connected.
- Set up: `setup.sh`, then `expose.sh` (both safe to re-run). New builds arrive within 5 minutes (`update.sh`, log
  `/var/log/wifada-test.log`).
- Sign-in: `owner@test.wifada.gulfotel.online`. The built-in demo users are not created, because their passwords are
  published in this repository.
- Remove it all: `docker compose down -v` in `/opt/wifada-test`, the timer, and its block in the Caddyfile.
