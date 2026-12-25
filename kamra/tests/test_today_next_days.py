"""Today's "Next 7 days" card: guests due in and due out, day by day."""

import json

import frappe
from frappe.tests import IntegrationTestCase
from frappe.utils import add_days, nowdate

from kamra.api import _coming_days
from kamra.today_layout import DEFAULT_LAYOUT, normalize


class TodayNextDaysTestCase(IntegrationTestCase):
	def setUp(self):
		self.property = "TEST NEXT DAYS " + frappe.generate_hash(length=8)

	def stay(self, start: int, end: int, status: str):
		# rows only: this counts bookings, it does not make them
		doc = frappe.get_doc({"doctype": "Reservation", "property": self.property, "status": status,
			"check_in_date": add_days(nowdate(), start), "check_out_date": add_days(nowdate(), end)})
		doc.name = "TEST-NEXT-" + frappe.generate_hash(length=10)
		doc.db_insert()

	def test_counts_each_coming_day(self):
		self.stay(0, 1, "Checked In")     # leaves tomorrow
		self.stay(1, 2, "Confirmed")      # comes tomorrow, leaves the day after
		self.stay(1, 9, "Confirmed")      # leaves after the week
		self.stay(1, 2, "Cancelled")
		self.stay(0, 7, "Confirmed")      # due today: not a coming arrival
		self.stay(8, 9, "Confirmed")
		days = _coming_days(self.property, nowdate())
		self.assertEqual([d["date"] for d in days], [str(add_days(nowdate(), i)) for i in range(1, 8)])
		self.assertEqual([d["arrivals"] for d in days], [2, 0, 0, 0, 0, 0, 0])
		self.assertEqual([d["departures"] for d in days], [1, 1, 0, 0, 0, 0, 1])

	def test_card_joins_layouts_saved_before_it_existed(self):
		self.assertIn("next_days", DEFAULT_LAYOUT["left"])
		saved = {"top": ["kpis"], "left": ["departures", "arrivals"], "right": ["in_house"], "hidden": []}
		out = normalize(json.dumps(saved))
		self.assertEqual(out["left"][:2], ["departures", "arrivals"])
		self.assertIn("next_days", out["left"])
		self.assertNotIn("next_days", out["hidden"])
