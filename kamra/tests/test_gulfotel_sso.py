# Copyright (c) 2026, Gulfotel and contributors
# For license information, please see license.txt

"""Gulfotel portal sign-in (kamra.gulfotel_sso) inside a Frappe site.

Needs a bench: `bench --site <site> run-tests --module kamra.tests.test_gulfotel_sso`.
The pure ticket checks also run without Frappe: kamra/tests/test_gulfotel_sso_ticket.py.
Every key here is an obviously fake test value."""

import re
import time
import uuid
from unittest.mock import MagicMock, patch

import frappe
import jwt
from frappe.tests import IntegrationTestCase
from werkzeug.wrappers import Response

from kamra import gulfotel_sso

FAKE_KEY = "fake-test-key-not-a-secret-0123456789abcdef"
ISS = "https://my.gulfotel.test"
RETURN = "https://my.gulfotel.test/"
CLIENT = "gulfotel-sso-client@hotel.test"
UNLINKED = "gulfotel-sso-unlinked@hotel.test"
DISABLED = "gulfotel-sso-disabled@hotel.test"
MANAGER = "gulfotel-sso-sysmanager@hotel.test"


def _ensure_user(email, enabled=1, roles=()):
	if not frappe.db.exists("User", email):
		frappe.get_doc(
			{
				"doctype": "User",
				"email": email,
				"first_name": "SSO Test",
				"user_type": "System User",
				"send_welcome_email": 0,
				"enabled": enabled,
			}
		).insert(ignore_permissions=True)
	doc = frappe.get_doc("User", email)
	doc.enabled = enabled
	doc.flags.ignore_permissions = True
	if roles:
		doc.add_roles(*roles)
	doc.save(ignore_permissions=True)
	frappe.db.set_value("User", email, "user_type", "System User")


class GulfotelSsoTestCase(IntegrationTestCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		if not frappe.db.exists("Role", gulfotel_sso.PORTAL_ONLY_ROLE):
			frappe.get_doc(
				{"doctype": "Role", "role_name": gulfotel_sso.PORTAL_ONLY_ROLE, "desk_access": 0}
			).insert(ignore_permissions=True)
		# enter is an allowlist: only users `link` gave the portal-only role
		_ensure_user(CLIENT, roles=(gulfotel_sso.PORTAL_ONLY_ROLE,))
		_ensure_user(UNLINKED)
		_ensure_user(DISABLED, enabled=0)
		_ensure_user(MANAGER, roles=("System Manager",))

	def setUp(self):
		self.aud = f"https://{frappe.local.site}"
		self.conf = patch.dict(
			frappe.conf,
			{
				"gulfotel_sso_keys": {"k1": FAKE_KEY},
				"gulfotel_sso_issuer": ISS,
				"gulfotel_sso_return_url": RETURN,
				"gulfotel_portal_only_login": 0,
			},
		)
		self.conf.start()
		self.login_manager = MagicMock()
		self._saved_lm = getattr(frappe.local, "login_manager", None)
		frappe.local.login_manager = self.login_manager
		frappe.local.response = frappe._dict()
		frappe.local.session = frappe._dict(user="Guest", sid="Guest")
		# a fresh rate-limit identity per test (frappe.rate_limiter counts per IP)
		frappe.local.request_ip = f"198.51.100.{uuid.uuid4().int % 250 + 1}"
		self._saved_request = getattr(frappe.local, "request", None)

	def tearDown(self):
		self.conf.stop()
		frappe.local.login_manager = self._saved_lm
		frappe.local.request = self._saved_request
		frappe.set_user("Administrator")  # nosemgrep: frappe-setuser -- test fixture teardown

	# -- helpers

	def ticket(self, **over):
		now = int(time.time())
		claims = {
			"iss": ISS,
			"aud": self.aud,
			"sub": CLIENT,
			"jti": str(uuid.uuid4()),
			"iat": now,
			"nbf": now,
			"exp": now + 20,
			"act": "enter",
			"to": "assistant",
			"co": "company-uuid",
			"pu": "portal-user-uuid",
			"ps": "portal-session-uuid",
		}
		claims.update(over)
		claims = {k: v for k, v in claims.items() if v is not None}
		kid = claims.pop("_kid", "k1")
		key = claims.pop("_key", FAKE_KEY)
		return jwt.encode(claims, key, algorithm="HS256", headers={"kid": kid})

	def _request(self, method, cookies=None):
		frappe.local.request = MagicMock(method=method, cookies=cookies or {})
		frappe.local.response = frappe._dict()

	def show(self, token):
		"""GET: the confirm page (a werkzeug Response) or a refusal (None)."""
		self._request("GET")
		return gulfotel_sso.enter(token)

	def enter(self, token):
		"""What a browser does: GET the confirm page, then POST it back with its nonce."""
		page = self.show(token)
		if not isinstance(page, Response):
			return None
		nonce = re.search(r'name="n" value="([^"]+)"', page.get_data(as_text=True)).group(1)
		self._request("POST", {gulfotel_sso.NONCE_COOKIE: nonce})
		return gulfotel_sso.enter(token, nonce)

	def assertRefused(self, token):
		self.login_manager.login_as.reset_mock()
		self.assertIsNone(self.enter(token))
		self.login_manager.login_as.assert_not_called()
		self.assertEqual(frappe.local.response.get("type"), "redirect")
		self.assertTrue(frappe.local.response["location"].startswith(RETURN + "?notice=sso-failed"))

	# -- enter

	def test_get_shows_confirm_page_and_signs_nobody_in(self):
		token = self.ticket()
		page = self.show(token)
		self.assertIsInstance(page, Response)
		self.login_manager.login_as.assert_not_called()
		body = page.get_data(as_text=True)
		self.assertIn('method="post"', body)
		self.assertEqual(page.headers["Cache-Control"], "no-store")
		self.assertEqual(page.headers["Referrer-Policy"], "no-referrer")
		self.assertIn("frame-ancestors 'none'", page.headers["Content-Security-Policy"])
		cookie = page.headers.get("Set-Cookie", "")
		self.assertIn(gulfotel_sso.NONCE_COOKIE, cookie)
		self.assertIn("HttpOnly", cookie)
		self.assertIn("SameSite=Strict", cookie)
		self.assertIn(f"Path={gulfotel_sso.ENTER_PATH}", cookie)
		# not used up: the page can be shown again
		self.assertIsInstance(self.show(token), Response)

	def test_valid_ticket_signs_in_and_lands_on_target(self):
		res = self.enter(self.ticket())
		self.login_manager.login_as.assert_called_once_with(CLIENT)
		self.assertEqual(res.status_code, 302)
		self.assertEqual(res.headers["Location"], "/pms/assistant")

	def test_post_without_matching_nonce_refused(self):
		token = self.ticket()
		page = self.show(token)
		nonce = re.search(r'name="n" value="([^"]+)"', page.get_data(as_text=True)).group(1)
		for cookie in ({}, {gulfotel_sso.NONCE_COOKIE: "other"}):
			self._request("POST", cookie)
			gulfotel_sso.enter(token, nonce)
			self.assertTrue(frappe.local.response["location"].startswith(RETURN + "?notice=sso-failed"))
		self.login_manager.login_as.assert_not_called()

	def test_replay_is_rejected(self):
		token = self.ticket()
		self.enter(token)
		self.login_manager.login_as.assert_called_once()
		self.assertRefused(token)

	def test_expired_and_long_lived_tickets_rejected(self):
		old = int(time.time()) - 60
		self.assertRefused(self.ticket(iat=old, nbf=old, exp=old + 20))
		now = int(time.time())
		self.assertRefused(self.ticket(exp=now + 21))
		self.assertRefused(self.ticket(exp=now + 600))

	def test_wrong_audience_issuer_kid_and_alg_rejected(self):
		self.assertRefused(self.ticket(aud="https://other.pms.gulfotel.test"))
		self.assertRefused(self.ticket(iss="https://evil.test"))
		self.assertRefused(self.ticket(_kid="k9"))
		self.assertRefused(self.ticket(_key="another-fake-test-key-not-a-secret-987654321"))
		none = jwt.encode({"sub": CLIENT}, None, algorithm="none")
		self.assertRefused(none)

	def test_user_without_portal_only_role_refused(self):
		self.assertRefused(self.ticket(sub=UNLINKED))

	def test_administrator_disabled_and_system_manager_refused(self):
		self.assertRefused(self.ticket(sub="Administrator"))
		self.assertRefused(self.ticket(sub="administrator"))
		self.assertRefused(self.ticket(sub="Guest"))
		self.assertRefused(self.ticket(sub=DISABLED))
		self.assertRefused(self.ticket(sub=MANAGER))
		self.assertRefused(self.ticket(sub="nobody@hotel.test"))

	def test_system_manager_allowed_only_by_switch(self):
		_ensure_user(MANAGER, roles=(gulfotel_sso.PORTAL_ONLY_ROLE,))
		with patch.dict(frappe.conf, {"gulfotel_sso_allow_system_manager": 1}):
			self.enter(self.ticket(sub=MANAGER))
		self.login_manager.login_as.assert_called_once_with(MANAGER)

	def test_unknown_target_goes_home(self):
		self.assertEqual(self.enter(self.ticket(to="https://evil.example")).headers["Location"], "/pms")
		self.assertEqual(self.enter(self.ticket(to="//evil")).headers["Location"], "/pms")

	def test_previous_session_is_ended_first(self):
		frappe.local.session = frappe._dict(
			user="someone-else@hotel.test", sid="old-sid-value", data=frappe._dict()
		)
		with (
			patch("frappe.sessions.delete_session") as delete,
			patch("frappe.sessions.get_csrf_token", return_value="fake-csrf-token"),
		):
			self.enter(self.ticket())
		delete.assert_called_once()
		self.assertEqual(delete.call_args.args[0], "old-sid-value")
		self.login_manager.login_as.assert_called_once_with(CLIENT)

	def test_missing_config_fails_closed(self):
		with patch.dict(frappe.conf, {"gulfotel_sso_keys": {}}):
			self.assertRefused(self.ticket())

	# -- revoke and link

	def test_revoke_clears_sessions(self):
		token = self.ticket(act="revoke", aud=self.aud + "#revoke", to=None)
		with patch("frappe.sessions.clear_sessions") as clear:
			self.assertEqual(gulfotel_sso.revoke(token), {"ok": True})
		clear.assert_called_once_with(CLIENT, force=True)

	def test_revoke_canonicalises_the_user(self):
		with patch("frappe.sessions.clear_sessions") as clear:
			for sub in ("administrator", "ADMINISTRATOR", "Guest"):
				with self.assertRaises(frappe.AuthenticationError):
					gulfotel_sso.revoke(self.ticket(act="revoke", aud=self.aud + "#revoke", sub=sub))
			clear.assert_not_called()
			gulfotel_sso.revoke(self.ticket(act="revoke", aud=self.aud + "#revoke", sub=CLIENT.upper()))
		clear.assert_called_once_with(CLIENT, force=True)

	def test_revoke_rejects_enter_ticket_and_replay(self):
		with self.assertRaises(frappe.AuthenticationError):
			gulfotel_sso.revoke(self.ticket())
		token = self.ticket(act="revoke", aud=self.aud + "#revoke")
		with patch("frappe.sessions.clear_sessions"):
			gulfotel_sso.revoke(token)
			with self.assertRaises(frappe.AuthenticationError):
				gulfotel_sso.revoke(token)

	def test_link_replaces_password_and_adds_role(self):
		token = self.ticket(act="link", aud=self.aud + "#link", to=None)
		with (
			patch("frappe.utils.password.update_password") as update,
			patch("frappe.sessions.clear_sessions"),
		):
			self.assertEqual(gulfotel_sso.link(token)["user"], CLIENT)
		update.assert_called_once()
		self.assertEqual(update.call_args.args[0], CLIENT)
		self.assertIn(gulfotel_sso.PORTAL_ONLY_ROLE, frappe.get_roles(CLIENT))

	def test_link_clears_api_key(self):
		frappe.db.set_value("User", UNLINKED, "api_key", "fake-api-key-for-test")
		token = self.ticket(act="link", aud=self.aud + "#link", sub=UNLINKED, to=None)
		with patch("frappe.utils.password.update_password"), patch("frappe.sessions.clear_sessions"):
			gulfotel_sso.link(token)
		self.assertFalse(frappe.db.get_value("User", UNLINKED, "api_key"))

	def test_link_refuses_administrator(self):
		with self.assertRaises(frappe.AuthenticationError):
			gulfotel_sso.link(self.ticket(act="link", aud=self.aud + "#link", sub="Administrator"))

	# -- password-login guard

	def test_guard_explicitly_off(self):
		# switch set to 0: even a portal-only user passes (the hook returns at once)
		gulfotel_sso.guard_password_login(frappe._dict(user=CLIENT))

	def test_guard_on_by_default_when_sso_configured(self):
		conf = dict(frappe.conf)
		conf.pop("gulfotel_portal_only_login", None)
		with patch.dict(frappe.conf, conf, clear=True):
			self.assertTrue(gulfotel_sso.portal_only_enabled())
			with self.assertRaises(frappe.AuthenticationError):
				gulfotel_sso.guard_password_login(frappe._dict(user=CLIENT))

	def test_guard_blocks_portal_only_user_when_on(self):
		with patch.dict(frappe.conf, {"gulfotel_portal_only_login": 1}):
			with self.assertRaises(frappe.AuthenticationError):
				gulfotel_sso.guard_password_login(frappe._dict(user=CLIENT))
			# staff without the role, and Administrator, keep direct sign-in
			gulfotel_sso.guard_password_login(frappe._dict(user=MANAGER))
			gulfotel_sso.guard_password_login(frappe._dict(user="Administrator"))
			# the portal's own sign-in passes
			frappe.flags.gulfotel_sso_login = True
			try:
				gulfotel_sso.guard_password_login(frappe._dict(user=CLIENT))
			finally:
				frappe.flags.gulfotel_sso_login = False
			# Administrator impersonating the client passes
			frappe.local.session = frappe._dict(user="Administrator", sid="admin-sid")
			gulfotel_sso.guard_password_login(frappe._dict(user=CLIENT))
