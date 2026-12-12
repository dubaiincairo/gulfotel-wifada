# Copyright (c) 2026, Gulfotel and contributors
# For license information, please see license.txt

"""Gulfotel portal tickets: the pure checks, with no Frappe import.

The Gulfotel client portal (my.gulfotel.online) signs a short ticket for one
person and one Wifada site. `kamra.gulfotel_sso` hands the ticket to
`verify_ticket` and only then touches Frappe. Keeping the checks here lets
them run under plain `python -I -m pytest`, without a bench.

Ticket = JWS compact, HS256, header {"alg": "HS256", "typ": "JWT", "kid": "k1"}.
Claims: iss, aud (the site origin, "#revoke" / "#link" suffix for those
calls), sub (Wifada User.name), jti (one-time id), iat, nbf, exp (<= iat + 60),
act ("enter" | "revoke" | "link"), to (a key of TARGETS, never a URL),
co / pu / ps (portal company, user and session ids, for the log only).

Every failure raises TicketError with a short code. The code goes to the
server log only; the person sees one generic notice.
"""

import json
import re

import jwt

ALGORITHM = "HS256"
MAX_LIFE_SECONDS = 60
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
