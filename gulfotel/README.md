# Wifada PMS (وِفادة) by Gulfotel

Wifada is Gulfotel's hotel property-management system. **It is based on Kamra PMS**
(https://github.com/Kamra-PMS/kamra-pms), used under the Apache License 2.0. Kamra's
`license.txt` and notices are kept unchanged in this repository. "Kamra" and the Kamra
mark are trademarks of the Kamra project; this product is not the Kamra project and is
not endorsed by it.

## How this fork stays current
Branch `wifada` = upstream Kamra release (`main`) + `gulfotel/rebrand.py`.

```
git fetch upstream main            # upstream = https://github.com/Kamra-PMS/kamra-pms
git checkout wifada && git merge upstream/main
git rm -q --ignore-unmatch $(git ls-files .github/workflows | grep -v gulfotel-image.yml)   # keep upstream CI out
python3 gulfotel/rebrand.py        # idempotent; re-applies names, logos, colours, /pms
(cd frontend && npm ci && npm run build)   # rebuild the bundled screens (kamra/public/frontend)
git commit -am "Sync Kamra vX.Y.Z + rebrand" && git push
```

## How a change goes live (auto-deploy)
- Work on `wifada`. Nothing there touches the live server.
- To release: `git push origin wifada:live` (or merge `wifada` into `live` on GitHub).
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
- Left unchanged on purpose (they are data, not text): DocType and Role names, `X-Kamra-*`
  webhook headers, Python module paths.
- Gulfotel portal sign-in: `kamra/gulfotel_sso.py` (endpoints and the portal-only guard),
  `kamra/gulfotel_sso_ticket.py` (the ticket checks, no Frappe import), their tests
  `kamra/tests/test_gulfotel_sso.py`, `kamra/tests/test_gulfotel_sso_ticket.py` and
  `kamra/tests/test_gulfotel_sso_flow.py`, the `on_login` line and the last `auth_hooks` entry
  in `kamra/hooks.py`, and one Arabic line in `kamra/translations/ar.csv`.
  Keep all of them when merging upstream.

## Sign-in from the Gulfotel portal (single sign-on)
A client signs in once at `https://my.gulfotel.online` and opens Wifada already signed in.
The portal signs a ticket (HS256, 60 seconds, one use, one key per Wifada site) and sends the
browser to `GET /api/method/kamra.gulfotel_sso.enter?t=…`; Wifada checks it and calls Frappe's
`login_as`, then redirects to `/pms` (or `/pms/assistant`, `/pms/reservations`, `/pms/calendar`).
Design: `gulfotel-website/docs/research/portal-research-and-sso.md` §3.4–§3.5.

| Endpoint | Caller | What it does |
| --- | --- | --- |
| `GET kamra.gulfotel_sso.enter?t=` | the browser | checks the ticket, ends any old session, signs in, 302 to the app |
| `POST kamra.gulfotel_sso.revoke` (`t=`) | portal server | "sign out everywhere": ends all sessions of that user |
| `POST kamra.gulfotel_sso.link` (`t=`) | portal server | staff linked the user: random password nobody is told + role `Gulfotel Portal Only` |

`enter` is an allowlist: it signs in only users who hold the role `Gulfotel Portal Only`,
which `link` grants. A ticket for any other user, even an enabled System User, is refused.
Also refused as a target, always (defence in depth): Administrator, Guest, disabled users,
non-System users, and users with System Manager (unless `gulfotel_sso_allow_system_manager` = 1)
or a role listed in `gulfotel_sso_refused_roles`. Every endpoint looks the user up first and
checks the stored name, so `administrator` cannot stand in for Administrator (`revoke` uses the
same checks, but may end the sessions of a disabled user). A refused or reused ticket sends the
person back to the portal with `?notice=sso-failed`; the reason goes only to the server log (and
the Error Log when the signature was valid). Nothing is logged with the ticket in it.

`link` also clears the user's API key and secret and revokes their OAuth bearer tokens and Kamra
MCP grants (each step is skipped when that field or doctype does not exist), ends their sessions,
and writes a warning to the server log plus an Activity Log entry, so a site admin sees every link.

Unlink: the portal has no Wifada `unlink` call (the ticket actions are `enter`, `revoke` and
`link`). «فك الربط» in the portal revokes the user's sessions and stops the portal from opening
Wifada for them; the role and the random password stay on Wifada. To give the user direct
sign-in back, a site admin removes the role and sets a password.

Site config, per site (the deploy step sets these; never commit a key):
```
bench --site <site> set-config -p gulfotel_sso_keys '{"k1": "<key from a root-only file>"}'
bench --site <site> set-config gulfotel_sso_issuer "https://my.gulfotel.online"
bench --site <site> set-config gulfotel_sso_return_url "https://my.gulfotel.online/"
# optional: gulfotel_sso_audience (default https://<site name>), gulfotel_sso_app_path (default /pms)
```
Each client site has its own key, and the portal holds the same key under that site's host in
`WIFADA_SSO_KEYS`. A ticket made for another site's origin is refused (`aud`).

### Clients sign in only through the portal (on by default once SSO is set up)
The guard is on as soon as the site has `gulfotel_sso_keys` and `gulfotel_sso_issuer`; set
`gulfotel_portal_only_login` = 0 to turn it off (1 forces it on). A user with the role
`Gulfotel Portal Only` (rename with `gulfotel_portal_only_role`) can then:
- sign in only through `enter`: password, email-link and social logins are refused
  (`guard_password_login`, hooks.py `on_login`; Frappe offers no other way to veto a login);
- not use an API key/secret, an OAuth bearer token or a Kamra MCP token
  (`refuse_token_auth`, the last hooks.py `auth_hooks` entry, after `mcp_http.authenticate` and
  `service_accounts.enforce_scope`). Requests without an `Authorization` header return at once,
  and Kamra service accounts are never refused.

Gulfotel staff (no such role) and Administrator keep direct sign-in, and Administrator can still
impersonate for support. The portal adds the role (and a random password) when staff link the
user (`link` above), so only linked users are affected. To switch it off on one site:
`bench --site <site> set-config gulfotel_portal_only_login 0`.

The token refusal was written and tested without a bench (against a stand-in for Frappe, see
Tests): check on a bench that an API key of a linked user gets 401 and that a service account and
an unlinked user's key still work before relying on it.

### Tests
- Without a bench: `python -I -m pytest kamra/tests/test_gulfotel_sso_ticket.py kamra/tests/test_gulfotel_sso_flow.py`
  (the second runs `kamra.gulfotel_sso` against a small stand-in for Frappe; it skips itself
  when a real Frappe is importable)
- With a bench: `bench --site <site> run-tests --module kamra.tests.test_gulfotel_sso`
