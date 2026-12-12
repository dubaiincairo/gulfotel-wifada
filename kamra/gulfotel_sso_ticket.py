# Copyright (c) 2026, Gulfotel and contributors
# For license information, please see license.txt

"""Gulfotel portal tickets: the pure checks, with no Frappe import.

The Gulfotel client portal (my.gulfotel.online) signs a short ticket for one
person and one Wifada site. `kamra.gulfotel_sso` hands the ticket to
`verify_ticket` and only then touches Frappe. Keeping the checks here lets
them run under plain `python -I -m pytest`, without a bench.

Ticket = JWS compact, HS256, header {"alg": "HS256", "typ": "JWT", "kid": "k1"}.
Claims: iss, aud (the site origin, "#revoke" / "#link" suffix for those
calls), sub (Wifada User.name), jti (one-time id), iat, nbf, exp (<= iat + 20),
act ("enter" | "revoke" | "link"), to (a key of TARGETS, never a URL),
co / pu / ps (portal company, user and session ids, for the log only).

Every failure raises TicketError with a short code. The code goes to the
server log only; the person sees one generic notice.

Also here, because they are pure: the audience normalisation and the
same-origin confirm page `enter` shows before it uses a ticket.
"""

import hmac
import json
import re
from html import escape
from urllib.parse import urlparse

import jwt

ALGORITHM = "HS256"
# Short on purpose (login CSRF review); the portal mints tickets with the same life.
MAX_LIFE_SECONDS = 20
LEEWAY_SECONDS = 5
MIN_KEY_LENGTH = 32
REQUIRED_CLAIMS = ("iss", "aud", "sub", "jti", "iat", "exp", "act")
ACTIONS = frozenset(("enter", "revoke", "link"))

# Where a ticket may land inside the app (path under the app root, e.g. /pms).
# A fixed map: an unknown key goes home, a URL is never accepted.
TARGETS = {
	"home": "",
	"assistant": "/assistant",
	"reservations": "/reservations",
	"calendar": "/calendar",
}

_JTI = re.compile(r"^[A-Za-z0-9_-]{16,128}$")
_KID = re.compile(r"^[A-Za-z0-9_.-]{1,32}$")


class TicketError(Exception):
	"""A rejected ticket. `code` is for the server log, never for the browser."""

	def __init__(self, code: str):
		super().__init__(code)
		self.code = code


def target_path(to) -> str:
	"""The path for a target key; anything unknown (or not a string) goes home."""
	if isinstance(to, str) and to in TARGETS:
		return TARGETS[to]
	return TARGETS["home"]


def load_keys(raw) -> dict:
	"""Site config `gulfotel_sso_keys` ({"k1": "<key>"} or that as a JSON
	string) -> {kid: key}. Keys shorter than MIN_KEY_LENGTH are dropped, so a
	placeholder can never sign anything."""
	if isinstance(raw, str):
		try:
			raw = json.loads(raw)
		except ValueError:
			return {}
	if not isinstance(raw, dict):
		return {}
	keys = {}
	for kid, key in raw.items():
		if isinstance(kid, str) and _KID.match(kid) and isinstance(key, str) and len(key) >= MIN_KEY_LENGTH:
			keys[kid] = key
	return keys


def verify_ticket(
	token,
	*,
	keys: dict,
	issuer: str,
	audience: str,
	act: str,
	now: float,
	max_life: int = MAX_LIFE_SECONDS,
	leeway: int = LEEWAY_SECONDS,
) -> dict:
	"""Return the claims of a valid ticket, or raise TicketError.

	Checks, in order: shape, header (alg exactly HS256, known kid), signature
	(PyJWT, HMAC compared in constant time), iss and aud (exact string match),
	required claims, act, life (exp - iat <= max_life), time (iat, nbf, exp
	against `now` with a small leeway), jti and sub shape. The one-time use of
	`jti` is the caller's job (it needs Redis).
	"""
	if not (issuer and audience and keys):
		raise TicketError("config")
	if act not in ACTIONS:
		raise TicketError("config")
	if not isinstance(token, str) or not token or len(token) > 4096 or token.count(".") != 2:
		raise TicketError("malformed")

	try:
		header = jwt.get_unverified_header(token)
	except jwt.PyJWTError:
		raise TicketError("malformed") from None
	if header.get("alg") != ALGORITHM:
		raise TicketError("alg")
	if "crit" in header:
		raise TicketError("header")
	kid = header.get("kid")
	if not isinstance(kid, str) or kid not in keys:
		raise TicketError("kid")

	try:
		claims = jwt.decode(
			token,
			keys[kid],
			algorithms=[ALGORITHM],
			issuer=issuer,
			audience=audience,
			options={
				"require": list(REQUIRED_CLAIMS),
				# times are checked below against `now`, so tests and the
				# server use one clock and one leeway
				"verify_exp": False,
				"verify_nbf": False,
				"verify_iat": False,
			},
		)
	except jwt.InvalidSignatureError:
		raise TicketError("signature") from None
	except jwt.InvalidIssuerError:
		raise TicketError("iss") from None
	except jwt.InvalidAudienceError:
		raise TicketError("aud") from None
	except jwt.MissingRequiredClaimError:
		raise TicketError("claims") from None
	except jwt.PyJWTError:
		raise TicketError("invalid") from None

	# PyJWT accepts a list audience that merely contains ours; we do not.
	if claims.get("aud") != audience or claims.get("iss") != issuer:
		raise TicketError("aud")
	if claims.get("act") != act:
		raise TicketError("act")

	iat, exp, nbf = claims.get("iat"), claims.get("exp"), claims.get("nbf", claims.get("iat"))
	for value in (iat, exp, nbf):
		if not isinstance(value, int) or isinstance(value, bool):
			raise TicketError("claims")
	if exp <= iat or exp - iat > max_life:
		raise TicketError("life")
	if iat > now + leeway or nbf > now + leeway:
		raise TicketError("early")
	if exp <= now - leeway:
		raise TicketError("expired")

	jti, sub = claims.get("jti"), claims.get("sub")
	if not isinstance(jti, str) or not _JTI.match(jti):
		raise TicketError("jti")
	if not isinstance(sub, str) or not sub.strip() or len(sub) > 140:
		raise TicketError("sub")
	return claims


def normalize_origin(value) -> str | None:
	"""An https origin in one spelling: lower-case host, no default port, no
	path. "https://PMS.Example.com:443/x" -> "https://pms.example.com". None for
	anything that is not https with a host (and no user info)."""
	if not isinstance(value, str):
		return None
	try:
		parsed = urlparse(value.strip())
		port = parsed.port
	except ValueError:
		return None
	if parsed.scheme.lower() != "https" or not parsed.hostname or parsed.username or parsed.password:
		return None
	host = parsed.hostname.lower()
	if ":" in host:  # IPv6 literal
		host = f"[{host}]"
	return f"https://{host}" if port in (None, 443) else f"https://{host}:{port}"


def nonce_matches(expected, given) -> bool:
	"""The confirm-page nonce from the cookie against the one in the form, in
	constant time. Missing or empty on either side never matches."""
	if not isinstance(expected, str) or not isinstance(given, str) or not expected or not given:
		return False
	return hmac.compare_digest(expected.encode(), given.encode())


CONFIRM_TEXT = {
	"ar": {
		"title": "المتابعة إلى وِفادة",
		"heading": "المتابعة باسم {name}",
		"lead": "طلبت فتح وِفادة من بوابة غلفوتيل. إن لم تطلب ذلك أنت، فأغلق هذه الصفحة.",
		"button": "متابعة",
		"cancel": "إلغاء",
	},
	"en": {
		"title": "Continue to Wifada",
		"heading": "Continue as {name}",
		"lead": "You asked to open Wifada from the Gulfotel portal. If this was not you, close this page.",
		"button": "Continue",
		"cancel": "Cancel",
	},
}

# Headers of the confirm page: never cached, never sent on in a Referer, never framed.
CONFIRM_HEADERS = {
	"Cache-Control": "no-store",
	"Pragma": "no-cache",
	"Referrer-Policy": "no-referrer",
	"X-Frame-Options": "DENY",
	"X-Content-Type-Options": "nosniff",
	"Content-Security-Policy": (
		"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; "
		"frame-ancestors 'none'; base-uri 'none'"
	),
}


def confirm_page(
	*,
	name: str,
	ticket: str,
	nonce: str,
	action: str,
	csrf_token: str | None = None,
	english: bool = False,
	cancel_url: str | None = None,
) -> str:
	"""The minimal page `enter` shows on GET: «المتابعة باسم <name>» and one
	button that POSTs the ticket and the nonce back to `action` (same origin).
	Arabic unless the site language is English. No script; every value is
	HTML-escaped."""
	text = CONFIRM_TEXT["en" if english else "ar"]
	e = lambda v: escape(str(v), quote=True)  # noqa: E731
	csrf = f'<input type="hidden" name="csrf_token" value="{e(csrf_token)}">' if csrf_token else ""
	cancel = f'<a href="{e(cancel_url)}" rel="noreferrer">{e(text["cancel"])}</a>' if cancel_url else ""
	lang, direction = ("en", "ltr") if english else ("ar", "rtl")
	return (
		f'<!doctype html><html lang="{lang}" dir="{direction}"><head><meta charset="utf-8">'
		'<meta name="viewport" content="width=device-width, initial-scale=1">'
		'<meta name="referrer" content="no-referrer">'
		f"<title>{e(text['title'])}</title>"
		"<style>body{font-family:system-ui,sans-serif;background:#f5f6f8;margin:0;display:flex;"
		"min-height:100vh;align-items:center;justify-content:center}main{background:#fff;border-radius:12px;"
		"padding:28px;max-width:380px;box-shadow:0 1px 4px rgba(0,0,0,.08)}h1{font-size:20px;margin:0 0 8px}"
		"p{color:#444;font-size:14px;line-height:1.6}button{width:100%;padding:12px;border:0;border-radius:8px;"
		"background:#1f6feb;color:#fff;font-size:16px;cursor:pointer}a{display:block;text-align:center;"
		"margin-top:12px;color:#555;font-size:14px}</style></head><body><main>"
		f"<h1>{e(text['heading'].format(name=name))}</h1><p>{e(text['lead'])}</p>"
		f'<form method="post" action="{e(action)}">'
		f'<input type="hidden" name="t" value="{e(ticket)}">'
		f'<input type="hidden" name="n" value="{e(nonce)}">{csrf}'
		f'<button type="submit">{e(text["button"])}</button></form>{cancel}</main></body></html>'
	)
