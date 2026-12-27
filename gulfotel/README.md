# Wifada PMS (وِفادة) by Gulfotel

Wifada is Gulfotel's hotel property-management system. **It is based on Kamra PMS**
(https://github.com/Kamra-PMS/kamra-pms), used under the Apache License 2.0. Kamra's
`license.txt` and notices are kept unchanged in this repository. "Kamra" and the Kamra
mark are trademarks of the Kamra project; this product is not the Kamra project and is
not endorsed by it.

**Repository name:** `dubaiincairo/gulfotel-wifada` (before: `wifada-pms`, first `nuzul-pms`). GitHub forwards the
old addresses, so never create a new repository with an old name. The image keeps the name
`ghcr.io/dubaiincairo/wifada-pms` on purpose: the live server and the test copy download their updates by it.

## How this fork stays current
Branch `test` (then `live`) = upstream Kamra release (`main`) + `gulfotel/rebrand.py`.

```
git fetch upstream main            # upstream = https://github.com/Kamra-PMS/kamra-pms
git checkout test && git merge upstream/main
git rm -q --ignore-unmatch $(git ls-files .github/workflows | grep -v gulfotel-image)   # keep upstream CI out
python3 gulfotel/rebrand.py        # idempotent; re-applies names, logos, colours, /pms
(cd frontend && npm ci && npm run build)   # rebuild the bundled screens (kamra/public/frontend)
git commit -am "Sync Kamra vX.Y.Z + rebrand" && git push
```

## How a change goes live (auto-deploy)
- Two stages, the same names as every Gulfotel tool: `test` feeds https://test.wifada.gulfotel.online (see
  `gulfotel/test-site/README.md`), `live` feeds https://wifada.gulfotel.online.
- Finished work goes to `test` first. Nothing there touches the live server.
- To release, after the owner says so: `git push origin test:live`.
- The older `wifada` branch is not used any more.
- GitHub builds the image (`.github/workflows/gulfotel-image.yml`, ~20 min) and publishes
  `ghcr.io/dubaiincairo/wifada-pms:live`. A failed build publishes nothing.
- The Gulfotel server checks that tag every 5 minutes (`gulfotel-autodeploy.timer`) and, when it
  changes, runs `/opt/kamra/install.sh update`: backup first, then swap and migrate. If the backup
  fails, nothing changes. Log: `/var/log/gulfotel-autodeploy.log`.
- Roll back: push the previous commit to `live` (`git push -f origin <old-sha>:live`).

## What the rebrand changes
- Every visible "Kamra" → "Wifada" (Arabic: "وِفادة") in screens, translations, titles, manifest.
- Kamra's paid cloud services shown with neutral names (Verify, Connect, Enterprise).
- Browser address `/pms` (the server keeps `/kamra`; the Gulfotel proxy maps it and redirects old links).
- Gulfotel logo/icons and Gulfotel cobalt brand colours.
- Usage reporting is always off: `WIFADA_OFF` in `kamra/telemetry.py` stops the daily
  heartbeat to kamrapms.com. Keep it when merging upstream.
- Marketplace shows only what a Gulf hotel can use: `_gulf_only()` in `kamra/marketplace.py`
  keeps the Saudi and UAE country packs and hides the other countries, India-only accounting and
  the upstream country-pack link. Keep it when merging upstream.
- System Health shows no upgrade commands and no Kamra links: Gulfotel updates every hotel, and Kamra's commands
  would replace Wifada with plain Kamra (`kamra/health.py`, `frontend/src/screens/SystemHealth.tsx`). The "new
  version" banner shows only on a site named `test.*`, so Gulfotel sees when Kamra has a release to merge.
  `kamra/tests/test_health.py` fails if a merge brings the commands back.
- Arabic text is set in IBM Plex Sans Arabic, as on the Gulfotel website: `frontend/src/index.css` (screens) and
  `frontend/src/lib/arabicFont.ts` (receipts and other pages Wifada prints). Kamra has no Arabic font of its own.
- Left unchanged on purpose (they are data, not text): DocType and Role names, `X-Kamra-*`
  webhook headers, Python module paths.

## One program, separate data for each client
Every client is a Frappe *site*: its own database, files, users and settings, served by the same containers and
chosen by the address in the browser. `gulfotel/test-site/README.md` has the scripts. Site settings that matter:

| Setting | What it does |
|---|---|
| `gulfotel_company_id` | The portal company the site belongs to. A portal ticket for any other company is refused. |
| `gulfotel_portal_sso_keys` | The portal's ticket key (secret, written on the server only). |
| `gulfotel_portal_only` | No Wifada sign-in page; people come in through the portal. |

**Jaras (جَرَس)** is the tickets screen on its own (`kamra/gulfotel_access.py`, `frontend/src/JarasShell.tsx`). A person
with Jaras and not Wifada in the portal is added with the role `Tickets Only`; the server answers only the calls on its
allow list for them. **A new client site** has no users: the company's owner in the portal becomes its first `Hotel Admin`,
only while there is no admin, and adds the others in Wifada. **Leaving:** the portal's `kamra.gulfotel_sso.leave` ends every sign-in, key and phone alert of a
person at once. Tests: `kamra/tests/test_gulfotel_access.py`.
