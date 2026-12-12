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
- gulfotel_portal_only_login 1 turns on the password-login guard below (default 0).
- gulfotel_portal_only_role  the role that marks a client user, default
                             "Gulfotel Portal Only".

Password-login guard (`guard_password_login`, hooks.py `on_login`): when
`gulfotel_portal_only_login` is 1, a user who holds the portal-only role can
sign in only through `enter`: password, email link and social logins are
refused. Gulfotel staff (no such role) and Administrator keep direct sign-in,
and Administrator can still impersonate a client user for support. Frappe has
no way to veto a password login except a login hook, so this is the one line
this module adds to hooks.py; with the switch off the hook returns at once.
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


def _target_user(name: str) -> str:
	"""The Wifada user a ticket may sign in as: exists, enabled, a System User,
	not Administrator / Guest, no refused role. Anything else is refused."""
	if not name or name in ALWAYS_REFUSED:
		raise TicketError("user")
	row = frappe.db.get_value("User", name, ["name", "enabled", "user_type"], as_dict=True)
	if not row or row.name in ALWAYS_REFUSED or not cint(row.enabled) or row.user_type != "System User":
		raise TicketError("user")
	if _refused_roles() & set(frappe.get_roles(row.name)):
		raise TicketError("role")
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
		user = _target_user(claims["sub"])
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
		user = claims["sub"]
		if user in ALWAYS_REFUSED or not frappe.db.exists("User", user):
			raise TicketError("user")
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
	a random password nobody is told, the portal-only role, and end its
	sessions. From then on the client enters only through the portal."""
	claims = None
	try:
		claims = _verify(t, "link", "#link")
		_consume(claims["jti"])
		user = _target_user(claims["sub"])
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
	clear_sessions(user, force=True)
	add_authentication_log("Linked to the Gulfotel portal (password replaced)", user, operation="Login")
	return {"ok": True, "user": user}


# ---------------------------------------------------------------- password-login guard


def _portal_only_role() -> str:
	role = _conf("gulfotel_portal_only_role", PORTAL_ONLY_ROLE)
	return role if isinstance(role, str) and role.strip() else PORTAL_ONLY_ROLE


def guard_password_login(login_manager=None):
	"""hooks.py `on_login`. Off unless site config gulfotel_portal_only_login = 1.

	Runs for every sign-in path (password, email link, social, login_as).
	Lets through: the portal's own `enter` (flag set above), Administrator,
	Administrator impersonating someone, and every user without the
	portal-only role (Gulfotel staff, hotel users not yet on the portal)."""
	if not cint(_conf("gulfotel_portal_only_login", 0)):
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
