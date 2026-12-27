"""Gulfotel: the portal's sign-in, Jaras alone, Wifada without Jaras, and leaving.

Every check goes through the real web application (a test client), because the
limits are enforced per request: calling the functions would prove nothing."""

import base64
import contextvars
import json
import threading
import time
import uuid
from unittest.mock import patch

import frappe
import jwt
from frappe.tests import IntegrationTestCase
from werkzeug.test import Client

from kamra import gulfotel_access as access

SECRET = b"k" * 32
COMPANY = "co-test-1"
HOTEL = "TEST Jaras Inn"
DESK = "jaras.desk@test.local"
FINANCE = "jaras.finance@test.local"
NEW = "jaras.new@test.local"
OFF = "jaras.off@test.local"
ADMIN = "jaras.admin@test.local"
CONF = {
	"gulfotel_portal_sso_keys": {"k1": base64.b64encode(SECRET).decode()},
	"gulfotel_sso_audience": "wifada.test",
	"gulfotel_company_id": COMPANY,
}
ENTER = "/api/method/kamra.gulfotel_sso.enter"
LEAVE = "/api/method/kamra.gulfotel_sso.leave"


def _ticket(email, act="enter", secret=SECRET, ago=0, **claims) -> str:
	now = int(time.time()) - ago
	body = {"iss": "https://my.gulfotel.online", "aud": "wifada.test", "sub": "u1", "co": COMPANY,
	        "cs": "test-co", "nm": "Test Person", "em": email, "rl": "member", "act": act,
	        "jti": uuid.uuid4().hex, "iat": now, "nbf": now, "exp": now + 60, **claims}
	return jwt.encode({k: v for k, v in body.items() if v is not None}, secret,
	                  algorithm="HS256", headers={"kid": "k1"})


class GulfotelAccessTestCase(IntegrationTestCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		from frappe.installer import update_site_config

		cls.before = {k: frappe.conf.get(k) for k in CONF}
		for k, v in CONF.items():
			update_site_config(k, v, validate=False)
		frappe.set_user("Administrator")  # nosemgrep: frappe-setuser -- test fixture setup
		if not frappe.db.exists("Property", HOTEL):
			frappe.get_doc({"doctype": "Property", "property_name": HOTEL}).insert(ignore_permissions=True)
		for email, role, on in ((DESK, "Front Desk", 1), (FINANCE, "Finance", 1), (OFF, "Front Desk", 0)):
			if not frappe.db.exists("User", email):
				frappe.get_doc({"doctype": "User", "email": email, "first_name": "Jaras", "enabled": on,
				                "user_type": "System User", "send_welcome_email": 0,
				                "roles": [{"role": role}]}).insert(ignore_permissions=True)
		frappe.db.commit()  # nosemgrep: frappe-manual-commit -- the web requests read it on their own connection

	@classmethod
	def tearDownClass(cls):
		from frappe.installer import update_site_config

		for k, v in cls.before.items():
			update_site_config(k, "None" if v is None else v, validate=False)
		cls._forget()
		super().tearDownClass()

	@classmethod
	def _forget(cls):
		frappe.db.rollback()
		frappe.db.delete("DefaultValue", {"parent": access._LEFT})
		for t in frappe.get_all("Service Ticket", filters={"property": HOTEL}, pluck="name"):
			frappe.db.delete("Ticket Event", {"ticket": t})
			frappe.db.delete("Service Ticket", {"name": t})
		for email in (NEW, ADMIN):
			if frappe.db.exists("User", email):
				frappe.delete_doc("User", email, force=True, ignore_permissions=True)
		for email in (DESK, FINANCE, NEW, OFF):
			frappe.cache.delete_value(access._cache_key(email))
		frappe.db.commit()  # nosemgrep: frappe-manual-commit -- see setUpClass

	def setUp(self):
		self._forget()
		for key in frappe.cache.get_keys("rl:"):
			frappe.cache.delete(key)

	# -- helpers

	def browser(self) -> Client:
		from frappe.app import application

		return Client(application, use_cookies=True)

	def ask(self, client, method, path, **kw):
		headers = {"X-Frappe-Site-Name": frappe.local.site, **kw.pop("headers", {})}
		out = {}

		def go():
			# a thread of its own, as on the server: the request then never touches this test's frappe.local
			res = client.open(path, method=method, headers=headers, base_url="https://wifada.test", **kw)
			res.get_data()
			res.close()
			out["res"] = res

		thread = threading.Thread(target=go, context=contextvars.Context())
		thread.start()
		thread.join()
		frappe.db.rollback()  # read what the request committed
		return out["res"]

	def enter(self, email, to=None, client=None, **claims):
		client = client or self.browser()
		q = f"?t={_ticket(email, **claims)}" + (f"&to={to}" if to else "")
		return client, self.ask(client, "GET", ENTER + q)

	def leave(self, email, **claims):
		return self.ask(self.browser(), "POST", LEAVE, data={"t": _ticket(email, act="leave", **claims)})

	def call(self, client, method, **args):
		return self.ask(client, "GET", f"/api/method/{method}", query_string=args)

	def assertHome(self, res, page):
		self.assertEqual((res.status_code, res.headers.get("Location")), (303, page), res.get_data(True)[:300])

	def assertBack(self, res, notice="no-access"):
		self.assertEqual(res.status_code, 303)
		self.assertIn(f"notice={notice}", res.headers["Location"])

	# -- the way in

	def test_a_ticket_without_tools_works_as_before(self):
		c, res = self.enter(DESK)
		self.assertHome(res, "/kamra")
		who = self.call(c, "kamra.api.whoami").json["message"]
		self.assertEqual(who["user"], DESK)
		self.assertFalse(who["tickets_only"])
		self.assertIn("Service Ticket", who["can"])
		self.assertHome(self.enter(DESK, to="tickets")[1], "/kamra/tickets")

	def test_a_ticket_opens_once_and_only_for_its_own_company(self):
		t = _ticket(DESK)
		self.assertHome(self.ask(self.browser(), "GET", f"{ENTER}?t={t}"), "/kamra")
		self.assertBack(self.ask(self.browser(), "GET", f"{ENTER}?t={t}"), "sso-failed")
		self.assertBack(self.enter(DESK, co="another-company")[1], "sso-failed")
		self.assertBack(self.enter(DESK, co=None)[1], "sso-failed")
		self.assertBack(self.enter(DESK, secret=b"x" * 32)[1], "sso-failed")
		self.assertBack(self.enter(DESK, act="leave")[1], "sso-failed")

	# -- Jaras alone

	def test_a_person_with_jaras_alone_is_added_with_the_tickets_only(self):
		c, res = self.enter(NEW, tl=["jaras"])
		self.assertHome(res, "/kamra/tickets")
		self.assertEqual(set(frappe.get_all("Has Role", filters={"parent": NEW}, pluck="role")), {"Tickets Only"})
		self.assertTrue(self.call(c, "kamra.api.whoami").json["message"]["tickets_only"])
		self.assertIn(HOTEL, [p["name"] for p in self.call(c, "kamra.api.my_properties").json["message"]])
		token = self.call(c, "kamra.api.csrf_token").json["message"]
		made = self.ask(c, "POST", "/api/method/kamra.api.create_ticket", headers={"X-Frappe-CSRF-Token": token},
		                data={"property": HOTEL, "subject": "Towels", "category": "Housekeeping"})
		name = made.json["message"]["ticket"]
		found = self.call(c, "kamra.tickets.tickets_search", property=HOTEL).json["message"]["tickets"]
		self.assertEqual([t["name"] for t in found], [name])
		self.assertEqual(self.call(c, "kamra.tickets.ticket_detail", ticket=name).status_code, 200)
		self.assertEqual(self.call(c, "kamra.tickets.ticket_rooms", property=HOTEL).status_code, 200)
		self.assertIn(NEW, [s["user"] for s in
		              self.call(c, "kamra.tickets.ticket_assignees", property=HOTEL).json["message"]])

	def _assert_tickets_only(self, client):
		import kamra.mcp_tools

		tried = {f"kamra.{s.dotted}" for s in kamra.mcp_tools.BY_NAME.values()} | {
			"kamra.api.front_desk_snapshot", "kamra.api.generate_api_key", "kamra.api.enabled_modules",
			"kamra.assistant.chat", "frappe.client.get_list", "frappe.client.get_value",
			"frappe.desk.search.search_link", "frappe.handler.upload_file", "run_doc_method"}
		# the rate limiter and the gate are both 4xx: only a refusal by the gate counts
		for method in sorted(tried):
			if method in access._TICKETS_ONLY_CALLS or method.startswith("kamra.tickets."):
				continue
			res = self.call(client, method, property=HOTEL)
			self.assertEqual(res.status_code, 403, method)
			self.assertIn("opens the tickets only", res.get_data(True), method)
		for path in ("/api/resource/Guest", "/api/resource/Service Ticket", "/api/v2/document/User", "/app",
		             "/desk", "/mcp", "/private/files/x.pdf", "/printview", "/api/method/kamra.api.whoami/x",
		             "/?cmd=kamra.api.front_desk_snapshot", "/kamra?cmd=frappe.client.get_list",
		             "/api/method/kamra.api.whoami?cmd=frappe.client.get_list"):
			self.assertEqual(self.ask(client, "GET", path).status_code, 403, path)

	def test_a_person_with_jaras_alone_opens_nothing_else(self):
		self._assert_tickets_only(self.enter(NEW, tl=["jaras"])[0])

	def test_jaras_alone_narrows_a_front_desk_person_for_that_sign_in(self):
		c, res = self.enter(DESK, tl=["jaras"])
		self.assertHome(res, "/kamra/tickets")
		self._assert_tickets_only(c)
		# the next ticket with both tools opens everything the person's own roles do
		c, res = self.enter(DESK, tl=["wifada", "jaras"])
		self.assertHome(res, "/kamra")
		self.assertEqual(self.call(c, "kamra.api.front_desk_snapshot", property=HOTEL).status_code, 200)

	def test_tools_never_add_what_the_person_does_not_have(self):
		self.assertBack(self.enter(FINANCE, tl=["jaras"])[1])
		self.enter(NEW, tl=["jaras"])
		c, res = self.enter(NEW, tl=["wifada", "jaras"])
		self.assertHome(res, "/kamra/tickets")
		self._assert_tickets_only(c)

	def test_who_is_never_added(self):
		for tl in (["wifada"], ["wifada", "jaras"], [], "jaras", ["other"], None):
			self.assertBack(self.enter(NEW, tl=tl)[1] if tl is not None else self.enter(NEW)[1])
		self.assertBack(self.enter(OFF, tl=["jaras"])[1])
		self.assertFalse(frappe.db.exists("User", NEW))
		self.assertFalse(frappe.db.get_value("User", OFF, "enabled"))

	def test_a_site_without_its_company_adds_nobody(self):
		from frappe.installer import update_site_config

		update_site_config("gulfotel_company_id", "None", validate=False)
		try:
			self.assertBack(self.enter(NEW, tl=["jaras"])[1])
			self.assertHome(self.enter(DESK, co="any")[1], "/kamra")
		finally:
			update_site_config("gulfotel_company_id", COMPANY, validate=False)

	# -- Wifada without Jaras

	def test_the_owner_of_a_new_client_becomes_its_first_admin(self):
		with patch.object(access, "_has_admin", return_value=False):
			for claims in ({"rl": "member"}, {"rl": "admin"}, {"rl": "owner", "stf": True},
			               {"rl": "owner", "tl": []}, {"rl": "owner", "co": "co-other"}):
				self.assertEqual(self.enter(NEW, **claims)[1].headers["Location"][:27],
				                 "https://my.gulfotel.online/", claims)
				self.assertFalse(frappe.db.exists("User", NEW), claims)
			self.assertHome(self.enter(NEW, rl="owner", tl=["wifada"])[1], "/kamra")
		self.assertIn(access.OWNER_ROLE, frappe.get_roles(NEW))
		self.assertNotIn("System Manager", frappe.get_roles(NEW))

	def test_the_owner_who_had_jaras_first_becomes_the_admin_with_wifada(self):
		with patch.object(access, "_has_admin", return_value=False):
			self.assertHome(self.enter(NEW, rl="owner", tl=["jaras"])[1], access.HOME)
			self.assertNotIn(access.OWNER_ROLE, frappe.get_roles(NEW))
			# someone else of the client with both tools stays with the tickets
			self.enter(NEW, rl="member", tl=["jaras", "wifada"])
			frappe.clear_cache(user=NEW)
			self.assertNotIn(access.OWNER_ROLE, frappe.get_roles(NEW))
			self.assertHome(self.enter(NEW, rl="owner", tl=["jaras", "wifada"])[1], "/kamra")
		frappe.clear_cache(user=NEW)
		self.assertIn(access.OWNER_ROLE, frappe.get_roles(NEW))

	def test_a_known_person_never_gains_a_role_by_being_the_owner(self):
		with patch.object(access, "_has_admin", return_value=False):
			self.enter(DESK, rl="owner")
			self.assertBack(self.enter(OFF, rl="owner")[1])
		for email in (DESK, OFF):
			frappe.clear_cache(user=email)
			self.assertNotIn(access.OWNER_ROLE, frappe.get_roles(email))

	def test_a_site_with_an_admin_adds_no_second_one(self):
		frappe.get_doc({"doctype": "User", "email": ADMIN, "first_name": "Jaras", "enabled": 0,
		                "user_type": "System User", "send_welcome_email": 0,
		                "roles": [{"role": access.OWNER_ROLE}]}).insert(ignore_permissions=True)
		frappe.db.commit()  # nosemgrep: frappe-manual-commit -- see setUpClass
		self.assertBack(self.enter(NEW, rl="owner")[1])
		self.assertFalse(frappe.db.exists("User", NEW))

	def test_wifada_without_jaras_has_no_tickets(self):
		c, res = self.enter(DESK, to="tickets", tl=["wifada"])
		self.assertHome(res, "/kamra")
		self.assertNotIn("Service Ticket", self.call(c, "kamra.api.whoami").json["message"]["can"])
		self.assertEqual(self.call(c, "kamra.api.front_desk_snapshot", property=HOTEL).status_code, 200)
		for path in ("/api/method/kamra.tickets.tickets_search?property=x", "/api/method/kamra.api.tickets_list?property=x",
		             "/api/resource/Service Ticket", "/api/method/frappe.client.get_list?doctype=Service+Ticket",
		             "/?cmd=kamra.tickets.tickets_search&property=x"):
			self.assertEqual(self.ask(c, "GET", path).status_code, 403, path)
		body = json.dumps({"doc": {"doctype": "Service Ticket", "subject": "x"}})
		self.assertEqual(self.ask(c, "POST", "/api/method/frappe.client.insert", data=body,
		                          content_type="application/json").status_code, 403)

	# -- leaving

	def test_leaving_ends_everything_and_a_newer_ticket_opens_again(self):
		old = _ticket(DESK)
		one, two = self.enter(DESK)[0], self.enter(DESK)[0]
		user = frappe.get_doc("User", DESK)
		user.api_key, user.api_secret = "jaraskey", "jarassecret"
		user.save(ignore_permissions=True)
		frappe.db.commit()  # nosemgrep: frappe-manual-commit -- see setUpClass
		key = {"Authorization": "token jaraskey:jarassecret"}
		who = "/api/method/frappe.auth.get_logged_user"
		self.assertEqual(self.ask(self.browser(), "GET", who, headers=key).status_code, 200)

		res = self.leave(DESK)
		self.assertEqual((res.status_code, res.json), (200, {"message": {"ok": True}}))
		for c in (one, two):
			self.assertNotEqual(self.call(c, "kamra.api.whoami").json["message"]["user"], DESK)
		self.assertIn(self.ask(self.browser(), "GET", who, headers=key).status_code, (401, 403))
		self.assertTrue(frappe.db.get_value("User", DESK, "enabled"))
		# made before they left: refused, and an older leave never re-opens it
		self.assertBack(self.ask(self.browser(), "GET", f"{ENTER}?t={old}"))
		at = access.left_at(DESK)
		self.leave(DESK, ago=30)
		self.assertEqual(access.left_at(DESK), at)
		time.sleep(1.1)
		self.assertHome(self.enter(DESK)[1], "/kamra")

	def test_a_password_does_not_open_after_leaving(self):
		from frappe.utils.password import update_password

		update_password(DESK, "Jaras-Test-9931!")
		frappe.db.commit()  # nosemgrep: frappe-manual-commit -- see setUpClass
		login = {"usr": DESK, "pwd": "Jaras-Test-9931!"}
		self.assertEqual(self.ask(self.browser(), "POST", "/api/method/login", data=login).status_code, 200)
		self.leave(DESK)
		self.assertEqual(self.ask(self.browser(), "POST", "/api/method/login", data=login).status_code, 401)
		time.sleep(1.1)
		self.enter(DESK)
		self.assertEqual(self.ask(self.browser(), "POST", "/api/method/login", data=login).status_code, 200)

	def test_leaving_says_nothing_and_a_bad_ticket_does_nothing(self):
		self.assertEqual(self.leave("nobody@test.local").json, {"message": {"ok": True}})
		c, _res = self.enter(DESK)
		for bad in ({"co": "another-company"}, {"act": "enter"}, {"secret": b"x" * 32}, {"em": None}):
			res = self.ask(self.browser(), "POST", LEAVE,
			               data={"t": _ticket(DESK, **{"act": "leave", **bad})})
			self.assertEqual((res.status_code, res.json), (403, {"message": {"ok": False}}), bad)
		self.assertEqual(self.call(c, "kamra.api.whoami").json["message"]["user"], DESK)

	def test_the_administrator_never_leaves(self):
		email = frappe.db.get_value("User", "Administrator", "email")
		self.assertEqual(self.leave(email).json, {"message": {"ok": True}})
		self.assertFalse(access.is_shut(email))
