"""Gulfotel: sign-in from the client portal (my.gulfotel.online).

The portal's /go/wifada sends the person to
GET /api/method/kamra.gulfotel_sso.enter?t=<ticket>[&to=assistant|tickets]. The ticket is an HS256 JWT,
valid at most 120 seconds and only once:
  iss https://my.gulfotel.online, aud <this site's host>, sub portal user id, co/cs portal company
  id/slug, nm name, em email, rl owner|admin|member, stf true for Gulfotel staff, act "enter",
  jti, iat/nbf/exp, kid in the header.
The key is HKDF-SHA256(portal SESSION_SECRET, salt "gulfotel-wifada-sso", info kid), stored in
site config `gulfotel_portal_sso_keys` ({"k1": "<base64>"}), written on the server, never printed.

The ticket only says who the person is. What they may do stays in Wifada: they are signed in as the
enabled Wifada user with the same email, with that user's own roles. The site's Administrator only
through a Gulfotel staff ticket. No match, or anything wrong: back to the portal with a notice.
Nothing about the ticket is logged.

Optional claim `tl`, the Gulfotel tools the person has (["jaras"], ["wifada"], or both), only ever
narrows this sign-in (kamra.gulfotel_access): without "wifada" it opens the tickets and nothing
else, without "jaras" no tickets. Without the claim nothing changes. Only a person with "jaras"
alone who is unknown here is created, with the role `Tickets Only`; and on a new client site, one
without any admin yet, the company's owner (`rl` owner), as `Hotel Admin` (also one who had the
tickets only until then).

Site config `gulfotel_company_id` is the portal company this site belongs to. When set, a ticket for
another company is refused, whatever its address and signature say. Every client site must have it.

When the portal removes a person it calls POST /api/method/kamra.gulfotel_sso.leave (form field `t`,
a ticket with act "leave"): every sign-in and key they have here ends, and only a newer portal
ticket opens Wifada for them again. The user itself stays, with its history.

Site config `gulfotel_portal_only` (off by default) removes Wifada's own sign-in: the /login page,
the app's sign-in screen and the password sign-in call all send people to the portal, and signing out
lands there. Turn it on only once everyone who uses the site has a portal account with the same
email. Recovery: `bench --site <site> set-config gulfotel_portal_only 0`.

Signed-out visitors go to the portal's /go/wifada?site=<this site>, which finds the hotel by this
site's address and opens Wifada again by itself (through the portal's sign-in first when needed);
signing out goes to the portal's home, so there is no loop. Where the person was going is kept
across the trip to the portal: /login?redirect-to=<this site's
page> (for example the MCP connect screen, /mcp/oauth/authorize?...) stores that page in a
10-minute cookie that only the enter call receives, and a good sign-in returns there instead of the
app's home. Only pages of this site are kept.
"""

import base64
import time
from urllib.parse import quote, urlparse

import frappe
import jwt
from frappe.rate_limiter import rate_limit
from werkzeug.utils import redirect

from kamra import gulfotel_access as access

MAX_LIFETIME = 120
LEEWAY = 5
TARGETS = {"assistant": "/kamra/assistant", "tickets": "/kamra/tickets"}
NEXT_COOKIE = "wifada_sso_next"
NEXT_PATH = "/api/method/kamra.gulfotel_sso.enter"
NEXT_TTL = 600
NEXT_MAX = 2048


def portal_url() -> str:
	return (frappe.conf.get("gulfotel_portal_url") or "https://my.gulfotel.online").rstrip("/")


def portal_open_url() -> str:
	"""The portal link that opens this site again, signed in: /go/wifada?site=<this site's origin>."""
	mine = urlparse(frappe.utils.get_url())
	site = f"{mine.scheme or 'https'}://{mine.netloc}"
	return f"{portal_url()}/go/wifada?site={quote(site, safe='')}"


def portal_only() -> bool:
	return bool(frappe.conf.get("gulfotel_portal_only"))


def _audience() -> str:
	"""This site's public host: site config `gulfotel_sso_audience`, else host_name."""
	aud = frappe.conf.get("gulfotel_sso_audience")
	if aud:
		return str(aud).lower()
	return (urlparse(frappe.utils.get_url()).hostname or "").lower()


def _keys() -> dict[str, bytes]:
	raw = frappe.conf.get("gulfotel_portal_sso_keys") or {}
	keys = {}
	for kid, b64 in raw.items() if isinstance(raw, dict) else []:
		try:
			secret = base64.b64decode(b64)
		except Exception:
			continue
		if len(secret) >= 32:
			keys[str(kid)] = secret
	return keys


def verify(token: str) -> dict | None:
	"""The ticket's claims, or None. Checks signature, key id, issuer, audience, times and action."""
	claims = _decode(token, "enter")
	if not claims or not claims.get("em"):
		return None
	return claims


def _decode(token: str, act: str) -> dict | None:
	"""A portal ticket for `act` (enter, leave, meter), or None: signature, key id, issuer, audience,
	times, and this site's company."""
	if not token or len(token) > 4096:
		return None
	try:
		kid = jwt.get_unverified_header(token).get("kid")
		secret = _keys().get(str(kid))
		if not secret:
			return None
		claims = jwt.decode(
			token,
			secret,
			algorithms=["HS256"],
			audience=_audience(),
			issuer=portal_url(),
			leeway=LEEWAY,
			options={"require": ["exp", "iat", "nbf", "jti", "sub", "aud", "iss"]},
		)
	except jwt.PyJWTError:
		return None
	if claims.get("act") != act:
		return None
	if claims["exp"] - claims["iat"] > MAX_LIFETIME or claims["iat"] > time.time() + LEEWAY:
		return None
	company = frappe.conf.get("gulfotel_company_id")
	if company and str(claims.get("co") or "") != str(company):
		return None
	return claims


def first_use(jti: str) -> bool:
	"""True only the first time a ticket id is seen (kept 10 minutes, longer than any ticket lives)."""
	cache = frappe.cache
	key = cache.make_key(f"gulfotel_sso_jti:{jti}")
	return bool(cache.set(key, 1, ex=600, nx=True))


def user_for(claims: dict) -> str | None:
	"""The enabled Wifada desk user with the ticket's email, or None."""
	email = str(claims.get("em") or "").strip().lower()
	if not email or email == "guest":
		return None
	rows = frappe.get_all(
		"User",
		filters={"email": email, "enabled": 1, "user_type": "System User"},
		pluck="name",
		limit=2,
	)
	if len(rows) != 1 or rows[0] == "Guest":
		return None
	user = rows[0]
	# The site's Administrator only through a Gulfotel staff ticket.
	if user == "Administrator" and claims.get("stf") is not True:
		return None
	return user


def _back(notice: str, claims: dict | None = None):
	params = f"notice={notice}&tool=wifada"
	slug = (claims or {}).get("cs")
	if isinstance(slug, str) and slug:
		params = f"c={quote(slug, safe='')}&{params}"
	return redirect(f"{portal_url()}/?{params}", code=303)


def _no_store(response):
	response.headers["Cache-Control"] = "no-store"
	response.headers["Referrer-Policy"] = "no-referrer"
	return response


def safe_next(raw: str | None) -> str | None:
	"""A page of this site to return to after signing in, as a path, or None.

	Accepts a path ("/mcp/oauth/authorize?...") or a full address on this site's own origin.
	Anything else - another site, "//host", backslashes, control characters, the sign-in pages
	themselves - is refused, so this can never send someone off the site.
	"""
	if not raw or not isinstance(raw, str) or len(raw) > NEXT_MAX:
		return None
	if any(ord(ch) < 32 or ord(ch) == 127 for ch in raw) or "\\" in raw:
		return None
	try:
		parts = urlparse(raw)
	except ValueError:
		return None
	if parts.scheme or parts.netloc:
		mine = urlparse(frappe.utils.get_url())
		if parts.scheme.lower() not in ("http", "https") or (parts.netloc or "").lower() != (mine.netloc or "").lower():
			return None
	path = parts.path or ""
	if not path.startswith("/") or path.startswith("//"):
		return None
	if path.rstrip("/") in ("/login", NEXT_PATH) or path.startswith("/api/method/login"):
		return None
	return path + (f"?{parts.query}" if parts.query else "")


def _clear_next(response):
	response.delete_cookie(NEXT_COOKIE, path=NEXT_PATH, secure=True, httponly=True, samesite="Lax")
	return response


@frappe.whitelist(allow_guest=True, methods=["GET"])
@rate_limit(limit=30, seconds=300)
def enter(t: str | None = None, to: str | None = None):
	"""The way in from the portal: a good ticket signs the person in and opens the app."""
	claims = verify(str(t or ""))
	if not claims or not first_use(str(claims["jti"])):
		return _no_store(_back("sso-failed", claims))
	# a ticket made before the portal closed this person's access opens nothing
	if claims["iat"] <= access.left_at(claims["em"]):
		return _no_store(_back("no-access", claims))
	tools = access.claimed_tools(claims)
	try:
		user = access.add_first_owner(claims) or user_for(claims) or access.add_tickets_person(claims)
	except Exception:
		frappe.db.rollback()
		frappe.log_error(title="Wifada: adding a person from the portal failed")
		return _no_store(_back("sso-failed", claims))
	only_tickets = tools is not None and "wifada" not in tools
	if not user or tools == [] or (
		only_tickets and not frappe.has_permission(access.TICKET, "work_requests", user=user)
	):
		return _no_store(_back("no-access", claims))
	try:
		frappe.flags.gulfotel_portal_sign_in = True
		access.welcome_back(claims["em"])
		frappe.local.login_manager.login_as(user)
		access.limit_session(tools)
		frappe.db.commit()  # nosemgrep: frappe-manual-commit -- a GET; and see the check below
	except Exception:
		frappe.log_error(title="Wifada: sign-in from the portal failed")
		return _no_store(_back("sso-failed", claims))
	finally:
		frappe.flags.gulfotel_portal_sign_in = False
	# closed while this sign-in was being made: the portal's call may have looked before it was there
	if claims["iat"] <= access.left_at(claims["em"]):
		access.end_access(claims["em"], claims["iat"])
		return _no_store(_back("no-access", claims))
	request = getattr(frappe.local, "request", None)
	stored = request.cookies.get(NEXT_COOKIE) if request else None
	if access.tickets_only():
		target = access.HOME
	else:
		target = safe_next(stored) or TARGETS.get(str(to or ""), "/kamra")
		if access.tickets_closed() and target == access.HOME:
			target = "/kamra"
	response = _no_store(redirect(target, code=303))
	return _clear_next(response) if stored else response


# -- portal only: no sign-in page of Wifada's own ------------------------------------------------


class PortalLoginRenderer:
	"""With `gulfotel_portal_only` on, Frappe's /login page sends people to the portal's link that
	opens this site again, signed in."""

	def __init__(self, path, http_status_code=None):
		self.path = (path or "").strip("/")
		self.http_status_code = http_status_code

	def can_render(self):
		return portal_only() and self.path == "login"

	def render(self):
		response = _no_store(redirect(portal_open_url(), code=302))
		request = getattr(frappe.local, "request", None)
		nxt = safe_next(request.args.get("redirect-to")) if request else None
		if nxt:
			# Only the enter call receives it (path), never scripts (httponly), over https only.
			response.set_cookie(NEXT_COOKIE, nxt, max_age=NEXT_TTL, path=NEXT_PATH,
			                    secure=True, httponly=True, samesite="Lax")
		return response


def block_password_sign_in():
	"""before_request: with `gulfotel_portal_only` on, the password sign-in call is refused."""
	if not portal_only():
		return
	request = getattr(frappe.local, "request", None)
	if not request:
		return
	cmd = frappe.form_dict.get("cmd")
	if request.path.rstrip("/") in ("/api/method/login", "/api/v1/method/login", "/api/v2/method/login") or cmd == "login":
		frappe.throw(frappe._("Sign in from the Gulfotel client portal."), frappe.AuthenticationError)


@frappe.whitelist(allow_guest=True, methods=["POST"])
@rate_limit(limit=120, seconds=60)
def leave(t: str | None = None):
	"""The portal removed this person: end every sign-in and key they have here (see
	kamra.gulfotel_access.end_access). The same answer whether they were known here or not."""
	claims = _decode(str(t or ""), "leave")
	if not claims or not claims.get("em") or not first_use(str(claims["jti"])):
		frappe.local.response["http_status_code"] = 403
		return {"ok": False}
	access.end_access(claims["em"], claims["iat"])
	return {"ok": True}


@frappe.whitelist(allow_guest=True, methods=["POST"])
@rate_limit(limit=120, seconds=60)
def ai_meter(t: str | None = None):
	"""The portal's AI-allowance call (see kamra.gulfotel_meter): a portal ticket with act "meter" and
	an optional `bud` claim (this month's budget). Stores the budget, answers this month's Zajil usage."""
	from kamra import gulfotel_meter

	claims = _decode(t or "", "meter")
	if not claims or not first_use(str(claims["jti"])):
		frappe.local.response["http_status_code"] = 403
		return {"ok": False}
	if isinstance(claims.get("bud"), dict):
		gulfotel_meter.set_budget(claims["bud"])
		frappe.db.commit()
	return {"ok": True, **gulfotel_meter.summary()}
