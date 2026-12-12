# Copyright (c) 2026, Gulfotel and contributors
# For license information, please see license.txt

"""kamra.gulfotel_sso against a small in-memory stand-in for Frappe (no bench):

    python -I -m pytest kamra/tests/test_gulfotel_sso_flow.py

The stand-in covers only what gulfotel_sso calls. It checks this module's own
decisions (allowlist, canonical names, default-on guard, API-key clearing,
token refusal, confirm page); Frappe's real behaviour is covered by
test_gulfotel_sso.py on a bench. Skipped when a real Frappe is importable, so
it never shadows Frappe in a bench run. Every key is an obviously fake value."""

import importlib
import sys
import time
import types
import uuid

import jwt
import pytest

try:  # pragma: no cover - only on a bench
	import frappe as _real_frappe

	pytest.skip("a real Frappe is installed: run test_gulfotel_sso.py on the bench", allow_module_level=True)
except ImportError:
	pass

FAKE_KEY = "fake-test-key-not-a-secret-0123456789abcdef"
ISS = "https://my.gulfotel.test"
RETURN = "https://my.gulfotel.test/"
SITE = "pms.hotel.test"
AUD = f"https://{SITE}"
CLIENT = "client@hotel.test"  # linked: holds the portal-only role
PLAIN = "plain@hotel.test"  # enabled System User, never linked
MANAGER = "manager@hotel.test"
DISABLED = "disabled@hotel.test"
SERVICE = "agent@service.kamra.local"
ROLE = "Gulfotel Portal Only"


# ---------------------------------------------------------------- the stand-in


class _Dict(dict):
	def __getattr__(self, key):
		return self.get(key)

	def __setattr__(self, key, value):
		self[key] = value


class AuthenticationError(Exception):
	pass


class PermissionError_(Exception):
	pass


class FakeCache:
	def __init__(self):
		self.store = {}

	def make_key(self, key):
		return f"{SITE}|{key}"

	def set(self, key, value, nx=False, ex=None):
		if nx and key in self.store:
			return None
		self.store[key] = value
		return True

	def incr(self, key):
		self.store[key] = int(self.store.get(key, 0)) + 1
		return self.store[key]

	def expire(self, key, seconds):
		return True


class FakeDB:
	def __init__(self):
		self.users = {}
		self.roles = {}
		self.tables = set()
		self.tokens = []
		self.commits = 0
		self.secrets_removed = []
		self.lang = "ar"

	def _user(self, name):
		for key, row in self.users.items():
			if isinstance(name, str) and key.lower() == name.lower():
				return row
		return None

	def get_value(self, doctype, name, fields=None, as_dict=False, **kw):
		if doctype != "User":
			return None
		row = self._user(name)
		if not row:
			return None
		if isinstance(fields, list):
			return _Dict({f: row.get(f) for f in fields}) if as_dict else [row.get(f) for f in fields]
		return row.get(fields or "name")

	def exists(self, doctype, name=None):
		if doctype == "Role":
			return name in {r for rs in self.roles.values() for r in rs} | self.tables
		return bool(self._user(name))

	def set_value(self, doctype, name, field, value, update_modified=True):
		if doctype == "User":
			self._user(name)[field] = value
		elif doctype == "OAuth Bearer Token":
			for token in self.tokens:
				if token["name"] == name:
					token[field] = value

	def table_exists(self, doctype):
		return doctype in self.tables

	def get_single_value(self, doctype, field):
		return self.lang

	def commit(self):
		self.commits += 1


class FakeLoginManager:
	def __init__(self):
		self.logged_in = []

	def login_as(self, user):
		self.logged_in.append(user)


class FakeRequest:
	def __init__(self, method="GET", headers=None, cookies=None, path="/api/method/kamra.gulfotel_sso.enter"):
		self.method = method
		self.headers = headers or {}
		self.cookies = cookies or {}
		self.path = path


class FakeResponse:
	def __init__(self, response="", status=200, content_type=None, headers=None):
		self.data = response
		self.status_code = status
		self.content_type = content_type
		self.headers = dict(headers or {})
		self.cookies = {}
		self.deleted = []

	def set_cookie(self, key, value="", **kw):
		self.cookies[key] = (value, kw)

	def delete_cookie(self, key, **kw):
		self.deleted.append((key, kw))


def _install():
	"""Registers the stand-in modules; returns (frappe, state)."""
	state = types.SimpleNamespace(
		db=FakeDB(),
		cache=FakeCache(),
		cleared=[],
		deleted=[],
		passwords=[],
		auth_log=[],
		warnings=[],
		errors=[],
		service_accounts=set(),
	)
	frappe = types.ModuleType("frappe")
	frappe._dict = _Dict
	frappe._ = lambda s: s
	frappe.AuthenticationError = AuthenticationError
	frappe.PermissionError = PermissionError_
	frappe.conf = _Dict()
	frappe.flags = _Dict()
	frappe.local = types.SimpleNamespace()
	frappe.db = state.db

	def whitelist(**kw):
		return lambda fn: fn

	def throw(message, exc=Exception):
		raise exc(message)

	def get_roles(user):
		row = state.db._user(user)
		return ["All", *sorted(state.db.roles.get(row["name"], set()))] if row else ["Guest"]

	class _UserDoc:
		def __init__(self, name):
			self.name = name
			self.flags = _Dict()

		def add_roles(self, *roles):
			state.db.roles.setdefault(self.name, set()).update(roles)

	class _RoleDoc:
		def __init__(self, data):
			self.data = data

		def insert(self, **kw):
			state.db.tables.add(self.data["role_name"])

	def get_doc(doctype, name=None):
		if isinstance(doctype, dict):
			return _RoleDoc(doctype)
		return _UserDoc(state.db._user(name)["name"])

	def get_all(doctype, filters=None, pluck=None):
		rows = [t for t in state.db.tokens if all(t.get(k) == v for k, v in (filters or {}).items())]
		return [r[pluck] for r in rows] if pluck else rows

	class _Meta:
		def has_field(self, field):
			return field in ("api_key", "api_secret")

	class _Logger:
		def warning(self, message):
			state.warnings.append(message)

	def set_user(user):
		frappe.local.session.user = user
		frappe.session = frappe.local.session

	frappe.whitelist = whitelist
	frappe.throw = throw
	frappe.get_roles = get_roles
	frappe.get_doc = get_doc
	frappe.get_all = get_all
	frappe.get_meta = lambda doctype: _Meta()
	frappe.logger = lambda name=None: _Logger()
	frappe.log_error = lambda title=None, message=None: state.errors.append((title, message))
	frappe.cache = lambda: state.cache
	frappe.set_user = set_user
	frappe.get_request_header = lambda name, default=None: frappe.local.request.headers.get(name, default)

	utils = types.ModuleType("frappe.utils")
	utils.cint = lambda v: int(v) if str(v).lstrip("-").isdigit() else 0
	password = types.ModuleType("frappe.utils.password")
	password.update_password = lambda user, pwd: state.passwords.append(user)
	password.remove_encrypted_password = lambda doctype, name, fieldname="password": (
		state.db.secrets_removed.append((name, fieldname))
	)
	sessions = types.ModuleType("frappe.sessions")
	sessions.clear_sessions = lambda user, force=False: state.cleared.append(user)
	sessions.delete_session = lambda sid, reason=None: state.deleted.append(sid)
	sessions.get_csrf_token = lambda: "fake-csrf-token"
	activity = types.ModuleType("frappe.core.doctype.activity_log.activity_log")
	activity.add_authentication_log = lambda subject, user, operation="Login", status="Success": (
		state.auth_log.append((subject, user, status))
	)
	service = types.ModuleType("kamra.service_accounts")
	service.account_for = lambda user=None: _Dict(name="svc") if user in state.service_accounts else None

	modules = {
		"frappe": frappe,
		"frappe.utils": utils,
		"frappe.utils.password": password,
		"frappe.sessions": sessions,
		"frappe.core": types.ModuleType("frappe.core"),
		"frappe.core.doctype": types.ModuleType("frappe.core.doctype"),
		"frappe.core.doctype.activity_log": types.ModuleType("frappe.core.doctype.activity_log"),
		"frappe.core.doctype.activity_log.activity_log": activity,
		"kamra.service_accounts": service,
	}
	frappe.utils = utils
	frappe.sessions = sessions
	try:
		import werkzeug.wrappers
	except ImportError:
		wz = types.ModuleType("werkzeug")
		wrappers = types.ModuleType("werkzeug.wrappers")
		wrappers.Response = FakeResponse
		modules["werkzeug"] = wz
		modules["werkzeug.wrappers"] = wrappers
	return frappe, state, modules


@pytest.fixture
def env(monkeypatch):
	frappe, state, modules = _install()
	for name, module in modules.items():
		monkeypatch.setitem(sys.modules, name, module)
	sys.modules.pop("kamra.gulfotel_sso", None)
	sso = importlib.import_module("kamra.gulfotel_sso")
	db = state.db
	for name, roles, enabled in (
		(CLIENT, {ROLE}, 1),
		(PLAIN, set(), 1),
		(MANAGER, {"System Manager"}, 1),
		(DISABLED, {ROLE}, 0),
		("Administrator", {"Administrator", "System Manager"}, 1),
		("Guest", set(), 1),
		(SERVICE, {ROLE}, 1),
	):
		db.users[name] = {
			"name": name,
			"enabled": enabled,
			"user_type": "System User",
			"full_name": f"Test {name.split('@')[0]}",
			"api_key": "fake-api-key",
		}
		db.roles[name] = set(roles)
	db.tables.add(ROLE)
	frappe.conf.update(
		{"gulfotel_sso_keys": {"k1": FAKE_KEY}, "gulfotel_sso_issuer": ISS, "gulfotel_sso_return_url": RETURN}
	)
	frappe.local.site = SITE
	frappe.local.response = _Dict()
	frappe.local.response_headers = {}
	frappe.local.session = _Dict(user="Guest", sid="Guest", data=_Dict())
	frappe.local.login_manager = FakeLoginManager()
	frappe.local.request = FakeRequest()
	frappe.session = frappe.local.session
	yield types.SimpleNamespace(sso=sso, frappe=frappe, state=state, db=db)
	# never leave a module bound to the stand-in behind
	sys.modules.pop("kamra.gulfotel_sso", None)


def ticket(act="enter", sub=CLIENT, life=20, **over):
	now = int(time.time())
	aud = AUD if act == "enter" else f"{AUD}#{act}"
	claims = {
		"iss": ISS,
		"aud": aud,
		"sub": sub,
		"jti": str(uuid.uuid4()),
		"iat": now,
		"nbf": now,
		"exp": now + life,
		"act": act,
		"to": "assistant",
		"pu": "portal-user",
		"co": "company",
	}
	claims.update(over)
	return jwt.encode(claims, FAKE_KEY, algorithm="HS256", headers={"kid": "k1"})


# ---------------------------------------------------------------- fix 2: default-on guard, API keys, token auth


def test_guard_defaults_on_when_sso_is_configured(env):
	assert env.sso.portal_only_enabled() is True
	with pytest.raises(AuthenticationError):
		env.sso.guard_password_login(_Dict(user=CLIENT))
	# staff without the role, Administrator and the portal's own sign-in pass
	env.sso.guard_password_login(_Dict(user=PLAIN))
	env.sso.guard_password_login(_Dict(user="Administrator"))
	env.frappe.flags.gulfotel_sso_login = True
	env.sso.guard_password_login(_Dict(user=CLIENT))


def test_guard_explicit_zero_turns_it_off_and_no_sso_means_off(env):
	env.frappe.conf["gulfotel_portal_only_login"] = 0
	assert env.sso.portal_only_enabled() is False
	env.sso.guard_password_login(_Dict(user=CLIENT))
	env.frappe.conf["gulfotel_portal_only_login"] = "1"
	assert env.sso.portal_only_enabled() is True
	del env.frappe.conf["gulfotel_portal_only_login"]
	env.frappe.conf["gulfotel_sso_keys"] = {}
	assert env.sso.portal_only_enabled() is False


def test_link_clears_api_key_secret_and_tokens(env):
	env.db.tables.update({"OAuth Bearer Token"})
	env.db.tokens = [
		{"name": "tok1", "user": PLAIN, "status": "Active"},
		{"name": "tok2", "user": PLAIN, "status": "Revoked"},
		{"name": "tok3", "user": CLIENT, "status": "Active"},
	]
	assert env.sso.link(ticket("link", sub=PLAIN)) == {"ok": True, "user": PLAIN}
	assert env.db.users[PLAIN]["api_key"] is None
	assert (PLAIN, "api_secret") in env.db.secrets_removed
	assert [t["status"] for t in env.db.tokens] == ["Revoked", "Revoked", "Active"]
	assert ROLE in env.db.roles[PLAIN]
	assert env.state.cleared == [PLAIN] and env.state.passwords == [PLAIN]


def test_link_works_without_token_doctypes(env):
	# no OAuth Bearer Token / MCP OAuth Grant tables on this site
	assert env.sso.link(ticket("link", sub=PLAIN))["user"] == PLAIN
	assert env.db.users[PLAIN]["api_key"] is None


def test_link_is_logged_at_warning_level(env):
	env.sso.link(ticket("link", sub=PLAIN))
	assert any("Gulfotel SSO link" in w and PLAIN in w for w in env.state.warnings)
	assert any("Linked to the Gulfotel portal" in subject for subject, _, _ in env.state.auth_log)


def test_token_auth_refused_for_portal_only_user(env):
	env.frappe.local.request = FakeRequest(headers={"Authorization": "token fake:fake"})
	env.frappe.set_user(CLIENT)
	with pytest.raises(AuthenticationError):
		env.sso.refuse_token_auth()
	assert env.frappe.local.session.user == "Guest"


def test_token_auth_untouched_for_others(env):
	env.frappe.local.request = FakeRequest(headers={"Authorization": "Bearer fake"})
	for user in (PLAIN, "Administrator"):
		env.frappe.set_user(user)
		env.sso.refuse_token_auth()
	# a Kamra service account keeps its key even if it held the role
	env.state.service_accounts.add(SERVICE)
	env.frappe.set_user(SERVICE)
	env.sso.refuse_token_auth()
	# a browser session (no Authorization header) is the login hook's job
	env.frappe.local.request = FakeRequest()
	env.frappe.set_user(CLIENT)
	env.sso.refuse_token_auth()
	# guard switched off
	env.frappe.local.request = FakeRequest(headers={"Authorization": "token fake:fake"})
	env.frappe.conf["gulfotel_portal_only_login"] = 0
	env.sso.refuse_token_auth()


# ---------------------------------------------------------------- fix 3: allowlist, canonical names


def test_revoke_canonicalises_and_refuses_administrator(env):
	for sub in ("administrator", "ADMINISTRATOR", " Administrator", "guest"):
		with pytest.raises(AuthenticationError):
			env.sso.revoke(ticket("revoke", sub=sub))
	assert env.state.cleared == []
	assert env.sso.revoke(ticket("revoke", sub=CLIENT.upper())) == {"ok": True}
	assert env.state.cleared == [CLIENT]


def test_revoke_refuses_system_manager_but_allows_disabled(env):
	with pytest.raises(AuthenticationError):
		env.sso.revoke(ticket("revoke", sub=MANAGER))
	env.sso.revoke(ticket("revoke", sub=DISABLED))
	assert env.state.cleared == [DISABLED]


def test_link_refuses_administrator_any_case(env):
	for sub in ("Administrator", "administrator", MANAGER, DISABLED):
		with pytest.raises(AuthenticationError):
			env.sso.link(ticket("link", sub=sub))
	assert env.state.passwords == []


def test_enter_requires_the_portal_only_role(env):
	# an enabled System User the portal never linked is refused (allowlist)
	env.sso.enter(ticket(sub=PLAIN))
	assert env.frappe.local.login_manager.logged_in == []
	assert env.frappe.local.response["location"].startswith(RETURN + "?notice=sso-failed")
	for sub in ("Administrator", "administrator", "Guest", MANAGER, DISABLED):
		env.frappe.local.response = _Dict()
		env.sso.enter(ticket(sub=sub))
	assert env.frappe.local.login_manager.logged_in == []
