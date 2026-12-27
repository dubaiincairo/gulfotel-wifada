"""Gulfotel: what a person who came from the portal may open, and closing it when they leave.

Two limits, both only ever narrower than the person's own Wifada roles:

- **Tickets only.** A person whose only Wifada role is `Tickets Only`, or whose portal ticket named
  Jaras and not Wifada (`tl`), reaches the tickets screen and nothing else. It is an allow list of
  calls and pages, checked on every request before anything runs, so a new endpoint is closed to
  them until it is added here.
- **No tickets.** A portal ticket that named Wifada and not Jaras closes the tickets for that
  sign-in: the menu, the calls and the record itself.

`leave` (kamra.gulfotel_sso) calls `end_access`: every sign-in and key of the person ends, and no
sign-in works again until the portal sends them back with a newer ticket.
"""

import hashlib
import re

import frappe
from frappe import _

TICKETS_ROLE = "Tickets Only"
TICKET = "Service Ticket"
SESSION_KEY = "gulfotel_tools"
KNOWN_TOOLS = ("wifada", "jaras")
HOME = "/kamra/tickets"

# roles everyone has; they open nothing of the hotel's
_NO_ACCESS_ROLES = frozenset({"All", "Guest", "Desk User"})

TICKET_CALLS = frozenset({
	"kamra.api.create_ticket", "kamra.api.tickets_list", "kamra.api.advance_ticket",
	"kamra.reports.sla_report",
})
# what the tickets screen itself calls
_TICKETS_ONLY_CALLS = frozenset({
	"kamra.api.create_ticket",
	"kamra.api.whoami", "kamra.api.csrf_token", "kamra.api.my_properties",
	"kamra.api.property_locale", "kamra.public_api.site_info",
	"kamra.i18n.languages", "kamra.sso.options",
	"kamra.gulfotel_sso.enter", "kamra.gulfotel_sso.leave", "kamra.gulfotel_sso.ai_meter",
	"frappe.auth.get_logged_user", "logout",
	# the live-update socket asks who is connecting
	"frappe.realtime.get_user_info",
})
_PAGES = re.compile(r"^/(?:|index|login|favicon\.ico|robots\.txt|kamra(?:/.*)?|pms(?:/.*)?|assets/.*|files/.*)$")
# a whole record sent to Frappe's own save or insert
_TICKET_DOC = re.compile(r"""['"]doctype['"]\s*:\s*['"]Service Ticket['"]""")
_METHOD = re.compile(r"^/api/(?:v\d+/)?method/([\w.]+)/?$")


# -- who is limited ---------------------------------------------------------------------------


def claimed_tools(claims: dict) -> list[str] | None:
	"""The tools a portal ticket names (`tl`), or None when it names none: no limit, as before.
	Anything unreadable is an empty list, which opens nothing."""
	if "tl" not in claims:
		return None
	raw = claims["tl"]
	return [t for t in KNOWN_TOOLS if t in raw] if isinstance(raw, list) else []


def session_tools() -> list[str] | None:
	data = (frappe.session or {}).get("data") or {}
	return data.get(SESSION_KEY)


def limit_session(tools: list[str] | None) -> None:
	"""Keep the ticket's tools with this sign-in, in the cache and the database."""
	if tools is None:
		return
	frappe.local.session_obj.data.data[SESSION_KEY] = tools
	frappe.local.session_obj.update(force=True)


def has_only_tickets_role(user: str) -> bool:
	return set(frappe.get_roles(user)) - _NO_ACCESS_ROLES == {TICKETS_ROLE}


def tickets_only() -> bool:
	user = frappe.session.user
	if not user or user == "Guest":
		return False
	tools = session_tools()
	if tools is not None and "wifada" not in tools:
		return True
	return user != "Administrator" and has_only_tickets_role(user)


def tickets_closed() -> bool:
	tools = session_tools()
	return tools is not None and "jaras" not in tools


# -- the gate -----------------------------------------------------------------------------------


def _calls(path: str) -> set[str]:
	"""Every method this request could run: Frappe runs form field `cmd` on any address."""
	out = set()
	m = _METHOD.match(path)
	if m:
		out.add(m.group(1))
	cmd = frappe.form_dict.get("cmd")
	if cmd:
		out.add(str(cmd))
	return out


def _tickets_only_allows(path: str) -> bool:
	calls = _calls(path)
	if path.startswith("/api/") or calls:
		if path.startswith("/api/") and not _METHOD.match(path):
			return False
		return all(c in _TICKETS_ONLY_CALLS or c.startswith("kamra.tickets.") for c in calls)
	return bool(_PAGES.match(path))


def _asks_for_tickets(path: str) -> bool:
	if any(c in TICKET_CALLS or c.startswith("kamra.tickets.") for c in _calls(path)):
		return True
	if not path.startswith("/api/") and not frappe.form_dict.get("cmd"):
		return False
	return TICKET in path or any(v == TICKET or _TICKET_DOC.search(str(v)) for v in frappe.form_dict.values())


def enforce() -> None:
	"""auth_hooks: refuse what this person's tools don't open, before anything runs."""
	request = getattr(frappe.local, "request", None)
	if not request or request.method == "OPTIONS":
		return
	path = request.path
	if tickets_only():
		if not _tickets_only_allows(path):
			frappe.throw(_("Your account opens the tickets only."), frappe.PermissionError)
	if tickets_closed() and _asks_for_tickets(path):
		frappe.throw(_("Tickets are not part of your account."), frappe.PermissionError)


# -- a new person -------------------------------------------------------------------------------


def add_tickets_person(claims: dict) -> str | None:
	"""A person the portal gave Jaras and not Wifada, unknown here: a user with the tickets role
	only. Never for an e-mail that is already here in any form (switched off stays switched off),
	and only on a site that knows which company it belongs to."""
	if claimed_tools(claims) != ["jaras"] or not frappe.conf.get("gulfotel_company_id"):
		return None
	return _add_person(claims, TICKETS_ROLE)


OWNER_ROLE = "Hotel Admin"


def add_first_owner(claims: dict) -> str | None:
	"""The client's owner on a new site, where nobody could get in otherwise: the portal's owner of the
	site's own company becomes the hotel's admin. Only while the site has no admin of its own; after
	that people are added inside Wifada, by the hotel. Never Gulfotel staff, never without Wifada."""
	tools = claimed_tools(claims)
	if claims.get("rl") != "owner" or claims.get("stf") or not frappe.conf.get("gulfotel_company_id"):
		return None
	if (tools is not None and "wifada" not in tools) or _has_admin():
		return None
	email = str(claims.get("em") or "").strip().lower()
	known = frappe.db.get_value("User", {"email": email, "enabled": 1, "user_type": "System User"})
	if known and has_only_tickets_role(known):
		# the client had Jaras first and has Wifada now
		doc = frappe.get_doc("User", known)
		doc.append_roles(OWNER_ROLE)
		doc.save(ignore_permissions=True)  # nobody is signed in yet; the ticket is the authority
		return known
	return _add_person(claims, OWNER_ROLE)


def _has_admin() -> bool:
	"""Any admin but the site's Administrator, also one who is switched off: such a site is not new."""
	return bool(frappe.get_all("Has Role", filters={
		"parenttype": "User", "role": ["in", [OWNER_ROLE, "System Manager"]],
		"parent": ["not in", ["Administrator", "Guest"]]}, limit=1))


def _add_person(claims: dict, role: str) -> str | None:
	email = str(claims.get("em") or "").strip().lower()
	if not email or frappe.db.exists("User", {"email": email}) or frappe.db.exists("User", email):
		return None
	name = str(claims.get("nm") or "").strip()[:140] or email.split("@")[0]
	doc = frappe.get_doc({
		"doctype": "User", "email": email, "first_name": name, "enabled": 1,
		"send_welcome_email": 0, "user_type": "System User", "roles": [{"role": role}],
	})
	doc.flags.no_welcome_mail = True
	doc.insert(ignore_permissions=True)
	return doc.name


# -- leaving ------------------------------------------------------------------------------------

_LEFT = "__gulfotel_left"


def _left_key(email: str) -> str:
	return hashlib.sha256(str(email or "").strip().lower().encode()).hexdigest()


def _cache_key(email: str) -> str:
	return f"gulfotel_left:{_left_key(email)}"


def left_at(email: str) -> int:
	"""When the portal last closed this person's access (seconds), or 0."""
	stored = frappe.db.get_value("DefaultValue", {"parent": _LEFT, "defkey": _left_key(email)}, "defvalue")
	# the cache is ahead of a database snapshot opened before the person left
	return max(int(stored or 0), int(frappe.cache.get_value(_cache_key(email), expires=True) or 0))


def is_shut(email: str) -> bool:
	"""Left, and not back through the portal since."""
	return bool(frappe.db.exists("DefaultValue", {"parent": _LEFT, "defkey": f"shut:{_left_key(email)}"}))


def _store(key: str, value) -> None:
	name = frappe.db.get_value("DefaultValue", {"parent": _LEFT, "defkey": key})
	if name:
		frappe.db.set_value("DefaultValue", name, "defvalue", str(value))
		return
	frappe.get_doc({"doctype": "DefaultValue", "parent": _LEFT, "parenttype": "__default",
	                "parentfield": "system_defaults", "defkey": key, "defvalue": str(value)}
	               ).insert(ignore_permissions=True)


def welcome_back(email: str) -> None:
	frappe.db.delete("DefaultValue", {"parent": _LEFT, "defkey": f"shut:{_left_key(email)}"})


def end_access(email: str, at: int) -> None:
	"""Close everything this person has open here. The user stays enabled: what they did keeps
	their name, and the portal can send them back."""
	email = str(email or "").strip().lower()
	if not email:
		return
	when = max(int(at), left_at(email))
	frappe.cache.set_value(_cache_key(email), when, expires_in_sec=900)
	_store(_left_key(email), when)
	users = [u for u in frappe.get_all("User", filters={"email": email}, pluck="name")
	         if u not in ("Administrator", "Guest")]
	if users:
		_store(f"shut:{_left_key(email)}", 1)
	# committed first: a sign-in finishing at this moment then sees it and ends itself (see enter)
	frappe.db.commit()  # nosemgrep: frappe-manual-commit -- must be visible before the sessions are read
	for user in users:
		_end_user(user)
	frappe.db.commit()  # nosemgrep: frappe-manual-commit -- the ended access must stay ended


def _end_user(user: str) -> None:
	from frappe.utils.password import remove_encrypted_password

	from kamra.push import _drop
	from kamra.session_guard import end_sessions

	end_sessions(user)
	remove_encrypted_password("User", user, "api_secret")
	frappe.db.set_value("MCP OAuth Grant", {"user": user, "revoked": 0}, "revoked", 1)
	frappe.db.set_value("OAuth Bearer Token", {"user": user, "status": "Active"}, "status", "Revoked")
	# a code not yet exchanged would become a fresh token
	frappe.db.set_value("OAuth Authorization Code", {"user": user, "validity": "Valid"}, "validity", "Invalid")
	_drop({"user": user})


def refuse_after_leaving(login_manager=None) -> None:
	"""on_login: a password still works for a user who left; this closes it. The portal's own
	sign-in checks the ticket's time instead and sets the flag."""
	user = getattr(login_manager, "user", None)
	if not user or user in ("Administrator", "Guest") or frappe.flags.gulfotel_portal_sign_in:
		return
	email = frappe.db.get_value("User", user, "email")
	if email and is_shut(email):
		frappe.throw(_("Your access was closed in the Gulfotel client portal."), frappe.AuthenticationError)
