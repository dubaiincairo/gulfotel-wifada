# Copyright (c) 2026, Gulfotel and contributors
# For license information, please see license.txt

"""Gulfotel portal single sign-on for Wifada (research doc §3.4, phase 1).

The Gulfotel client portal (my.gulfotel.online) signs a ticket that lives 60
seconds and works once; this module turns it into a Wifada session. The
ticket checks themselves are in `kamra.gulfotel_sso_ticket` (no Frappe).

Endpoints (no hooks.py entry needed: any whitelisted function is reachable):

- GET  /api/method/kamra.gulfotel_sso.enter?t=<ticket>   (browser, act "enter")
  A GET on purpose: a cross-site POST from the portal would fail Frappe's
  CSRF check whenever the browser already holds a Wifada session.
- POST /api/method/kamra.gulfotel_sso.revoke  t=<ticket>  (portal server, act "revoke")
  "Sign out everywhere": ends every Wifada session of that user.
- POST /api/method/kamra.gulfotel_sso.link    t=<ticket>  (portal server, act "link")
  When Gulfotel staff link a client's Wifada user in the portal: the user
  gets a random password nobody is told and the portal-only role.

Site config (bench --site <site> set-config ...):

- gulfotel_sso_keys          {"k1": "<key>"}: one key per site, never shared with
                             another site or with the dashboard. Missing = closed.
- gulfotel_sso_issuer        "https://my.gulfotel.online". Missing = closed.
- gulfotel_sso_audience      this site's origin, default "https://<site name>".
                             Tickets for any other audience are refused.
- gulfotel_sso_return_url    the portal launcher, e.g. "https://my.gulfotel.online/";
                             a refused ticket goes there with ?notice=sso-failed.
- gulfotel_sso_app_path      default "/pms" (the browser path of the app).
- gulfotel_sso_allow_system_manager  1 lets System Managers sign in this way (default 0).
- gulfotel_sso_refused_roles extra roles that may never sign in this way, e.g.
                             ["Gulfotel Staff"]. Administrator and System Manager
                             are always refused (unless the switch above).
- gulfotel_portal_only_login the portal-only guard below. Default ON as soon as SSO is
                             configured (gulfotel_sso_keys and gulfotel_sso_issuer set);
                             an explicit 0 turns it off.
- gulfotel_portal_only_role  the role that marks a client user, default
                             "Gulfotel Portal Only". `link` grants it, and `enter`
                             signs in only users who hold it (an allowlist).

Portal-only guard (default on when SSO is configured):
- `guard_password_login` (hooks.py `on_login`): a user who holds the
  portal-only role can sign in only through `enter`; password, email link and
  social logins are refused. Gulfotel staff (no such role) and Administrator
  keep direct sign-in, and Administrator can still impersonate a client user
  for support.
- `refuse_token_auth` (hooks.py `auth_hooks`, last entry): the same users may
  not use an API key/secret, an OAuth bearer token or a Kamra MCP token, which
  do not pass the login hook. Kamra service accounts are never affected.
- `link` also clears the user's API key and secret and revokes their OAuth
  bearer tokens and Kamra MCP grants.

Unlink: the portal has no Wifada `unlink` call (the ticket actions are enter,
revoke and link). Unlinking in the portal revokes the user's sessions and stops
the portal from minting tickets; the role and the random password stay on
Wifada until a site admin changes them.
"""

import secrets
import time
from urllib.parse import urlencode, urlparse

import frappe
from frappe.utils import cint

from kamra.gulfotel_sso_ticket import TicketError, load_keys, target_path, verify_ticket

DEFAULT_APP_PATH = "/pms"
PORTAL_ONLY_ROLE = "Gulfotel Portal Only"
ALWAYS_REFUSED = ("Administrator", "Guest")
_ALWAYS_REFUSED_LOWER = frozenset(u.lower() for u in ALWAYS_REFUSED)
REPLAY_TTL_SECONDS = 120


# ---------------------------------------------------------------- config


def _conf(key, default=None):
	value = frappe.conf.get(key)
	return default if value in (None, "") else value


def _https_origin(value) -> str | None:
	if not isinstance(value, str):
		return None
	parsed = urlparse(value.strip())
	if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
		return None
	return f"https://{parsed.netloc}"


def _audience() -> str:
	configured = _https_origin(_conf("gulfotel_sso_audience"))
	return configured or f"https://{frappe.local.site}"


def _app_path() -> str:
	path = str(_conf("gulfotel_sso_app_path", DEFAULT_APP_PATH))
	# a path on this site only: "/pms", never "//host" or a URL
	if not path.startswith("/") or path.startswith("//") or "\\" in path or ":" in path:
		return DEFAULT_APP_PATH
	return path.rstrip("/") or DEFAULT_APP_PATH


def _return_url() -> str | None:
	value = _conf("gulfotel_sso_return_url")
	return value if _https_origin(value) else None


def _verify(token, act: str, audience_suffix: str = "") -> dict:
	return verify_ticket(
		token,
		keys=load_keys(_conf("gulfotel_sso_keys")),
		issuer=str(_conf("gulfotel_sso_issuer", "")),
		audience=_audience() + audience_suffix,
		act=act,
		now=time.time(),
	)


def _consume(jti: str):
	"""One use per ticket id: SET NX in Redis. A second use is a replay."""
	cache = frappe.cache()
	if not cache.set(cache.make_key(f"gulfotel_sso:{jti}"), 1, nx=True, ex=REPLAY_TTL_SECONDS):
		raise TicketError("replay")


def _refused_roles() -> set:
	roles = {"Administrator"}
	if not cint(_conf("gulfotel_sso_allow_system_manager", 0)):
		roles.add("System Manager")
	extra = _conf("gulfotel_sso_refused_roles", [])
	if isinstance(extra, list):
		roles.update(r for r in extra if isinstance(r, str))
	return roles


def _portal_only_role() -> str:
	role = _conf("gulfotel_portal_only_role", PORTAL_ONLY_ROLE)
	return role if isinstance(role, str) and role.strip() else PORTAL_ONLY_ROLE


def _target_user(name: str, *, need_portal_role: bool, allow_disabled: bool = False) -> str:
	"""The canonical Wifada user name a ticket may act on, or TicketError.

	The name is looked up first (User names compare case-insensitively in the
	database), and every check runs on the stored name, so "administrator"
	cannot stand in for Administrator. Always refused: Administrator, Guest,
	unknown users, non-System users and holders of a refused role (System
	Manager unless switched on, plus gulfotel_sso_refused_roles). Disabled users
	are refused unless `allow_disabled` (revoke). With `need_portal_role` the
	user must hold the portal-only role, which only `link` grants: `enter` is an
	allowlist, not a denylist."""
	if not isinstance(name, str) or not name or name.strip().lower() in _ALWAYS_REFUSED_LOWER:
		raise TicketError("user")
	row = frappe.db.get_value("User", name, ["name", "enabled", "user_type"], as_dict=True)
	if not row or str(row.name).lower() in _ALWAYS_REFUSED_LOWER or row.user_type != "System User":
		raise TicketError("user")
	if not allow_disabled and not cint(row.enabled):
		raise TicketError("user")
	roles = set(frappe.get_roles(row.name))
	if _refused_roles() & roles:
		raise TicketError("role")
	if need_portal_role and _portal_only_role() not in roles:
		raise TicketError("not-linked")
	return row.name


def _log(code: str, claims: dict | None = None):
	"""Reason to the server log only, never the ticket. Rejections that passed
	the signature check also go to the Error Log (only a key holder can make
	those, so outsiders cannot flood it)."""
	who = ""
	if claims:
		who = f" pu={str(claims.get('pu', ''))[:64]} co={str(claims.get('co', ''))[:64]}"
	frappe.logger("kamra.gulfotel_sso").warning(f"Gulfotel SSO rejected: {code}{who}")
	if claims:
		frappe.log_error(title="Gulfotel SSO rejected", message=f"reason={code}{who}")


def _set_private_headers():
	headers = getattr(frappe.local, "response_headers", None)
	if headers is not None:
		headers["Cache-Control"] = "no-store"
		headers["Referrer-Policy"] = "no-referrer"


def _redirect(location: str):
	frappe.local.response["type"] = "redirect"
	frappe.local.response["location"] = location


def _fail(code: str, claims: dict | None = None):
	_log(code, claims)
	frappe.db.commit()  # nosemgrep: frappe-manual-commit -- GET request: keep the Error Log row of a rejected ticket
	back = _return_url()
	if not back:
		# no portal to send the person back to: a plain, generic refusal
		frappe.throw("Not permitted", frappe.PermissionError)
	sep = "&" if "?" in back else "?"
	_redirect(f"{back}{sep}{urlencode({'notice': 'sso-failed', 'tool': 'wifada'})}")


# ---------------------------------------------------------------- endpoints


@frappe.whitelist(allow_guest=True, methods=["GET"])
def enter(t: str | None = None):
	"""Sign the browser in as the ticket's user, then go to the app (302)."""
	_set_private_headers()
	claims = None
	try:
		claims = _verify(t, "enter")
		_consume(claims["jti"])
		user = _target_user(claims["sub"], need_portal_role=True)
	except TicketError as e:
		return _fail(e.code, claims)

	# Whoever was signed in on this browser before (another user, or the same
	# one) leaves first; login_as then makes a fresh sid (no session fixation).
	session = getattr(frappe.local, "session", None)
	if session and session.get("user") not in (None, "Guest") and session.get("sid"):
		frappe.sessions.delete_session(session.sid, reason="Gulfotel SSO switch")

	frappe.flags.gulfotel_sso_login = True
	try:
		frappe.local.login_manager.login_as(user)
	except frappe.AuthenticationError:
		return _fail("login", claims)
	finally:
		frappe.flags.gulfotel_sso_login = False

	from frappe.core.doctype.activity_log.activity_log import add_authentication_log

	add_authentication_log(
		f"Signed in from the Gulfotel portal (portal user {str(claims.get('pu', ''))[:64]},"
		f" company {str(claims.get('co', ''))[:64]})",
		user,
	)
	frappe.db.commit()  # nosemgrep: frappe-manual-commit -- GET request: persist the new session and its log, as Frappe's own social login does
	_redirect(_app_path() + target_path(claims.get("to")))


@frappe.whitelist(allow_guest=True, methods=["POST"])
def revoke(t: str | None = None):
	"""End every Wifada session of the ticket's user (portal "sign out everywhere")."""
	claims = None
	try:
		claims = _verify(t, "revoke", "#revoke")
		_consume(claims["jti"])
		# canonical name and the same checks as enter/link (a disabled user may
		# still have sessions to end); "administrator" never reaches clear_sessions
		user = _target_user(claims["sub"], need_portal_role=False, allow_disabled=True)
	except TicketError as e:
		_log(e.code, claims)
		frappe.throw("Not permitted", frappe.AuthenticationError)

	from frappe.core.doctype.activity_log.activity_log import add_authentication_log
	from frappe.sessions import clear_sessions

	clear_sessions(user, force=True)
	add_authentication_log("Signed out everywhere from the Gulfotel portal", user, operation="Logout")
	return {"ok": True}


@frappe.whitelist(allow_guest=True, methods=["POST"])
def link(t: str | None = None):
	"""Gulfotel staff linked this Wifada user to a client in the portal: give it
	a random password nobody is told, the portal-only role, clear its API key
	and tokens, and end its sessions. From then on the client enters only
	through the portal."""
	claims = None
	try:
		claims = _verify(t, "link", "#link")
		_consume(claims["jti"])
		user = _target_user(claims["sub"], need_portal_role=False)
	except TicketError as e:
		_log(e.code, claims)
		frappe.throw("Not permitted", frappe.AuthenticationError)

	from frappe.core.doctype.activity_log.activity_log import add_authentication_log
	from frappe.sessions import clear_sessions
	from frappe.utils.password import update_password

	update_password(user, secrets.token_urlsafe(32))
	role = _portal_only_role()
	if not frappe.db.exists("Role", role):
		frappe.get_doc({"doctype": "Role", "role_name": role, "desk_access": 0}).insert(
			ignore_permissions=True
		)
	if role not in frappe.get_roles(user):
		doc = frappe.get_doc("User", user)
		doc.flags.ignore_permissions = True
		doc.add_roles(role)
	cleared = _clear_api_access(user)
	clear_sessions(user, force=True)
	who = f"pu={str(claims.get('pu', ''))[:64]} co={str(claims.get('co', ''))[:64]}"
	# visible to a site admin: the server log at warning level and the Activity Log
	frappe.logger("kamra.gulfotel_sso").warning(
		f"Gulfotel SSO link: {user} linked to the portal, password replaced, "
		f"api_key cleared={cleared['api_key']} oauth tokens revoked={cleared['oauth_tokens']} {who}"
	)
	add_authentication_log(
		"Linked to the Gulfotel portal (password replaced, API key and tokens revoked)",
		user,
		operation="Login",
	)
	return {"ok": True, "user": user}


def _clear_api_access(user: str) -> dict:
	"""Ways in that skip the login hook end when a user is linked: the API key
	and secret, OAuth bearer tokens and Kamra MCP grants. Each step is skipped
	when that field or doctype does not exist on this site."""
	done = {"api_key": False, "oauth_tokens": 0, "mcp_grants": 0}
	try:
		meta = frappe.get_meta("User")
		has_key, has_secret = meta.has_field("api_key"), meta.has_field("api_secret")
	except Exception:
		has_key = has_secret = False
	if has_key and frappe.db.get_value("User", user, "api_key"):
		frappe.db.set_value("User", user, "api_key", None, update_modified=False)
		done["api_key"] = True
	if has_secret:
		try:
			from frappe.utils.password import remove_encrypted_password
		except ImportError:
			remove_encrypted_password = None
		if remove_encrypted_password:
			remove_encrypted_password("User", user, fieldname="api_secret")
	if frappe.db.table_exists("OAuth Bearer Token"):
		tokens = frappe.get_all(
			"OAuth Bearer Token", filters={"user": user, "status": "Active"}, pluck="name"
		)
		for name in tokens:
			frappe.db.set_value("OAuth Bearer Token", name, "status", "Revoked", update_modified=False)
		done["oauth_tokens"] = len(tokens)
	if frappe.db.table_exists("MCP OAuth Grant"):
		try:
			from kamra.mcp_oauth import revoke_grants
		except ImportError:
			revoke_grants = None
		if revoke_grants:
			done["mcp_grants"] = revoke_grants(user) or 0
	return done


# ---------------------------------------------------------------- portal-only guard


def _sso_configured() -> bool:
	return bool(load_keys(_conf("gulfotel_sso_keys"))) and bool(_conf("gulfotel_sso_issuer"))


def portal_only_enabled() -> bool:
	"""Default ON once SSO is configured on this site; an explicit 0 turns it off."""
	raw = frappe.conf.get("gulfotel_portal_only_login")
	if raw in (None, ""):
		return _sso_configured()
	return bool(cint(raw))


def guard_password_login(login_manager=None):
	"""hooks.py `on_login`. On by default once SSO is configured (see above).

	Runs for every sign-in path (password, email link, social, login_as).
	Lets through: the portal's own `enter` (flag set above), Administrator,
	Administrator impersonating someone, and every user without the
	portal-only role (Gulfotel staff, hotel users not yet on the portal)."""
	if not portal_only_enabled():
		return
	if frappe.flags.get("gulfotel_sso_login"):
		return
	user = getattr(login_manager, "user", None)
	if not user or user in ALWAYS_REFUSED:
		return
	session = getattr(frappe.local, "session", None)
	if session and session.get("user") == "Administrator":
		return  # Administrator impersonating a client user (Frappe logs it)
	if _portal_only_role() not in frappe.get_roles(user):
		return

	from frappe.core.doctype.activity_log.activity_log import add_authentication_log

	add_authentication_log("Refused: this user signs in from the Gulfotel portal only", user, status="Failed")
	frappe.db.commit()  # nosemgrep: frappe-manual-commit -- keep the refusal in the log; the login is rolled back next
	frappe.throw(frappe._("Sign in from the Gulfotel portal."), frappe.AuthenticationError)


def refuse_token_auth():
	"""hooks.py `auth_hooks`, the last entry: runs after Frappe (and the Kamra
	hooks before it) resolved an Authorization header to a user.

	A portal-only user may not use an API key/secret, an OAuth bearer token or
	a Kamra MCP token: those skip the login hook above. Requests without an
	Authorization header (browser sessions) return at once; Kamra service
	accounts (kamra.service_accounts) are never refused here; nothing happens
	while the portal-only guard is off."""
	if not frappe.get_request_header("Authorization"):
		return
	user = getattr(getattr(frappe, "session", None), "user", None)
	if not user or user in ALWAYS_REFUSED:
		return
	from kamra.service_accounts import account_for

	if account_for(user):
		return
	if not portal_only_enabled() or _portal_only_role() not in frappe.get_roles(user):
		return
	frappe.set_user("Guest")  # nosemgrep: frappe-setuser -- drop the token user before refusing the request
	frappe.throw(frappe._("Sign in from the Gulfotel portal."), frappe.AuthenticationError)
