"""The small lines on the home page's number cards: seven real days."""

import frappe
from frappe.tests import IntegrationTestCase
from frappe.utils import add_days, nowdate

from kamra.dashboards import last_days
from kamra.reports import _day_stats


class TodayLastDaysTestCase(IntegrationTestCase):
	def setUp(self):
		self.property = "TEST LAST DAYS " + frappe.generate_hash(length=8)
		self.today = nowdate()

	def row(self, doctype: str, **values):
		# rows only: this counts what is there, it does not run a stay
		doc = frappe.get_doc({"doctype": doctype, **values})
		doc.name = "TEST-LAST-" + frappe.generate_hash(length=10)
		doc.db_insert()
		return doc.name

	def stay(self, start: int, end: int, status: str, left: int | None = None):
		self.row("Reservation", property=self.property, status=status,
			check_in_date=add_days(self.today, start), check_out_date=add_days(self.today, end),
			check_out_business_date=None if left is None else add_days(self.today, left))

	def charge(self, folio: str, day: int, kind: str, amount: float):
		self.row("Folio Charge", parent=folio, parenttype="Folio", parentfield="charges",
			posting_date=add_days(self.today, day), charge_type=kind, amount=amount)

	def test_counts_real_days(self):
		self.stay(-3, -1, "Checked Out")
		self.stay(-3, 2, "Checked Out", left=-2)  # left early: counted on the day it left
		self.stay(-9, 0, "Checked In")            # in house all week, due out today
		self.stay(-1, -1, "No Show")
		self.stay(-2, 1, "Confirmed")             # never came
		self.stay(0, 1, "Confirmed")              # still due today
		self.stay(-1, 3, "Cancelled")
		out = last_days(self.property, self.today)
		self.assertEqual(out["dates"], [str(add_days(self.today, i)) for i in range(-6, 1)])
		self.assertEqual(out["arrivals"], [0, 0, 0, 2, 0, 0, 1])
		self.assertEqual(out["departures"], [0, 0, 0, 0, 1, 1, 1])
		self.assertEqual(out["in_house"], [1, 1, 1, 3, 2, 1, 1])
		self.assertNotIn("revenue", out)  # money only for those who may see it

	def test_revenue_is_the_dashboards_revenue(self):
		folio = self.row("Folio", property=self.property)
		for day, kind, amount in ((-1, "Room", 500), (-1, "Food & Beverage", 80), (-1, "Allowance", -30),
				(-1, "Discount", -50), (-1, "Opening Balance", 900), (0, "Room", 200), (-8, "Room", 999)):
			self.charge(folio, day, kind, amount)
		out = last_days(self.property, self.today, money=True)
		self.assertEqual(out["revenue"], [0, 0, 0, 0, 0, 550, 200])
		for day, amount in zip(out["dates"], out["revenue"]):
			self.assertEqual(amount, _day_stats(self.property, day, 1)["total_revenue"])
