"""The guest booking page sells the rate plans a hotel shows there, each with
its included meals, and says how much a discount takes off."""

import frappe
from frappe.tests import IntegrationTestCase
from frappe.utils import add_days, flt, nowdate

from kamra.public_api import _non_refundable_rates, book, nearby_prices, search_stay


class BookingRatePlansTestCase(IntegrationTestCase):
	def setUp(self):
		frappe.set_user("Administrator")  # nosemgrep: frappe-setuser -- test fixture
		frappe.local.lang = "en"
		self.property = self.add("Property",
			property_name="TEST PLANS " + frappe.generate_hash(length=8), booking_engine_enabled=1)
		self.room_type = self.add("Room Type", property=self.property, room_type_code="STD",
			room_type_name="Standard", base_price=1000, adults_capacity=2)
		for number in ("101", "102"):
			self.add("Room", property=self.property, room_type=self.room_type, room_number=number)
		self.meal = self.add("Meal Plan", property=self.property, code="CP", label="Breakfast",
			price_per_adult=300)
		self.plain = self.add("Rate Plan", property=self.property, rate_plan_name="Standard",
			code="STANDARD", modifier_type="Percent", modifier_value=0, is_default=1,
			show_on_booking_page=1)
		self.saver = self.add("Rate Plan", property=self.property, rate_plan_name="Non-Refundable",
			code="NONREF", modifier_type="Percent", modifier_value=-10, show_on_booking_page=1,
			included_meal_plan=self.meal)
		self.hidden = self.add("Rate Plan", property=self.property, rate_plan_name="Staff",
			code="STAFF", modifier_type="Percent", modifier_value=-50)
		self.ci, self.co = add_days(nowdate(), 5), add_days(nowdate(), 7)
		ip = getattr(frappe.local, "request_ip", None) or "127.0.0.1"
		frappe.cache().delete_value(f"kamra:rate_limit:book_rooms:{ip}")

	def add(self, doctype, **fields):
		return frappe.get_doc({"doctype": doctype, **fields}).insert(ignore_permissions=True).name

	def plans(self, **kw):
		row = search_stay(self.property, self.ci, self.co, 2, 0, **kw)[0]
		return {p["rate_plan"]: p for p in row.get("plans") or []}

	def reserve(self, **kw):
		return book(property=self.property, check_in_date=self.ci, check_out_date=self.co,
			guest_name="Plan Guest", phone="+966500000001", **{"room_type": self.room_type, **kw})

	def test_only_the_shown_plans_are_offered_with_their_meals(self):
		plans = self.plans()
		self.assertEqual(list(plans), [self.plain, self.saver])
		self.assertEqual(plans[self.plain]["meal_plan"], "")
		self.assertEqual(plans[self.saver]["meal_plan"], self.meal)
		self.assertAlmostEqual(plans[self.saver]["amount_after_tax"],
			plans[self.plain]["amount_after_tax"] * 0.9, places=0)

	def test_a_hotel_that_shows_no_plan_keeps_its_meal_plans(self):
		frappe.db.set_value("Rate Plan", {"property": self.property}, "show_on_booking_page", 0)
		row = search_stay(self.property, self.ci, self.co, 2, 0)[0]
		self.assertEqual([p["meal_plan"] for p in row["plans"]], ["", self.meal])

	def test_guests_never_get_the_names_of_plans_that_are_not_shown(self):
		from kamra.public_api import showcase
		frappe.db.set_value("Rate Plan", self.saver, "rate_plan_name_ar", "غير قابل للاسترداد")
		frappe.db.set_value("Rate Plan", self.hidden, "rate_plan_name_ar", "الموظفون")
		names = showcase(self.property)["arabic_names"]
		self.assertEqual(names.get("Non-Refundable"), "غير قابل للاسترداد")
		self.assertNotIn("Staff", names)

	def test_booking_a_plan_charges_what_was_shown(self):
		shown = self.plans()[self.saver]["amount_after_tax"]
		# the meal plan sent with the request does not matter
		res = self.reserve(rate_plan=self.saver, meal_plan="")
		doc = frappe.get_doc("Reservation", res["reservation"])
		self.assertAlmostEqual(res["amount_after_tax"], shown, places=2)
		self.assertEqual((doc.rate_plan, doc.meal_plan), (self.saver, self.meal))
		self.assertEqual({flt(n.meal_amount) for n in doc.night_rates}, {0.0})

	def test_the_included_breakfast_is_free_on_the_bill_too(self):
		from kamra.folio import open_folio, post_room_night
		doc = frappe.get_doc("Reservation", self.reserve(rate_plan=self.saver)["reservation"])
		frappe.db.delete("Reservation Night Rate", {"parent": doc.name})
		doc.reload()
		open_folio(doc)
		post_room_night(doc, self.ci)
		charges = frappe.get_all("Folio Charge", {"reservation": doc.name}, pluck="charge_type")
		self.assertTrue(charges)
		self.assertNotIn("Meal Plan", charges)

	def test_another_meal_plan_on_the_same_rate_is_still_charged(self):
		from kamra.pricing import quote
		dinner = self.add("Meal Plan", property=self.property, code="MAP",
			label="Breakfast and dinner", price_per_adult=500)
		args = (self.property, self.room_type, self.ci, self.co, 2, 0)
		free = quote(*args, self.meal, rate_plan=self.saver)["amount_after_tax"]
		self.assertGreater(quote(*args, dinner, rate_plan=self.saver)["amount_after_tax"], free)
		self.assertGreater(quote(*args, self.meal)["amount_after_tax"], free)

	def test_several_rooms_each_keep_their_plan(self):
		plans = self.plans()
		res = self.reserve(room_type="", rooms=[
			{"room_type": self.room_type, "adults": 2, "rate_plan": self.saver},
			{"room_type": self.room_type, "adults": 2, "rate_plan": self.plain}])
		self.assertEqual([frappe.db.get_value("Reservation", r, "rate_plan")
			for r in res["reservations"]], [self.saver, self.plain])
		self.assertAlmostEqual(res["amount_after_tax"],
			sum(p["amount_after_tax"] for p in plans.values()), places=1)

	def test_a_plan_that_is_not_shown_cannot_be_booked_or_priced(self):
		for plan in (self.hidden, "NO SUCH PLAN"):
			with self.assertRaises(frappe.ValidationError):
				self.reserve(rate_plan=plan)
			with self.assertRaises(frappe.ValidationError):
				nearby_prices(self.property, self.room_type, self.ci, self.co, rate_plan=plan)

	def test_nearby_prices_use_the_plan(self):
		days = nearby_prices(self.property, self.room_type, self.ci, self.co, rate_plan=self.saver)
		same = next(d for d in days if d["check_in_date"] == str(self.ci))
		self.assertEqual(same["amount_after_tax"], self.plans()[self.saver]["amount_after_tax"])

	def test_an_early_bird_discount_shows_the_old_price_and_the_percent(self):
		before = self.plans()
		self.assertNotIn("percent_off", before[self.plain])
		self.add("Booking Window Discount", property=self.property, rule="Early bird", days=1,
			discount_type="Percent", value=10)
		for name, plan in self.plans().items():
			self.assertEqual(plan["percent_off"], 10)
			self.assertAlmostEqual(plan["list_amount"], before[name]["amount_after_tax"], places=2)
			self.assertAlmostEqual(plan["amount_after_tax"], plan["list_amount"] * 0.9, places=0)

	def test_a_restriction_on_one_plan_leaves_the_other_on_sale(self):
		self.add("Rate Restriction", property=self.property, restriction_name="No saver",
			rate_plan=self.saver, start_date=self.ci, end_date=self.co, stop_sell=1)
		self.assertEqual(list(self.plans()), [self.plain])

	def test_the_included_meal_plan_must_be_this_hotels(self):
		other = self.add("Property", property_name="TEST PLANS " + frappe.generate_hash(length=8))
		meal = self.add("Meal Plan", property=other, code="CP", label="Breakfast")
		plan = frappe.get_doc("Rate Plan", self.saver)
		plan.included_meal_plan = meal
		self.assertRaises(frappe.ValidationError, plan.save)

	def test_a_non_refundable_plan_charges_the_full_stay_and_the_other_does_not(self):
		from kamra import api
		frappe.db.set_value("Property", self.property, {
			"free_cancel_days": 2, "cancellation_fee": "First Night"})
		frappe.db.set_value("Rate Plan", self.saver, "non_refundable", 1)
		plans = self.plans()
		self.assertTrue(plans[self.saver]["non_refundable"])
		self.assertFalse(plans[self.plain]["non_refundable"])
		self.assertEqual(_non_refundable_rates(self.property), "some")
		saver = frappe.get_doc("Reservation", self.reserve(rate_plan=self.saver)["reservation"])
		plain = frappe.get_doc("Reservation", self.reserve(rate_plan=self.plain)["reservation"])
		terms = api.cancellation_preview(saver.name)
		self.assertTrue(terms["non_refundable_rate"])
		self.assertAlmostEqual(terms["estimated_fee"], flt(saver.amount_before_tax), places=2)
		self.assertEqual(api.cancellation_preview(plain.name)["estimated_fee"], 0)
		out = api.cancel_reservation(saver.name)
		self.assertAlmostEqual(out["fee"], flt(saver.amount_before_tax), places=2)
		self.assertEqual(api.cancel_reservation(plain.name)["fee"], 0)
		quoted = api.cancellation_outlook(self.property, self.room_type, self.ci, self.co, self.saver)
		self.assertFalse(quoted["free_now"])
		self.assertTrue(api.cancellation_outlook(
			self.property, self.room_type, self.ci, self.co, self.plain)["free_now"])

	def test_a_booking_keeps_the_terms_it_was_made_with(self):
		from kamra import api
		before = self.reserve(rate_plan=self.saver)["reservation"]
		frappe.db.set_value("Rate Plan", self.saver, "non_refundable", 1)
		doc = frappe.get_doc("Reservation", before)
		doc.special_requests = "Quiet room"
		doc.non_refundable = 1  # an edit cannot switch it on
		doc.save(ignore_permissions=True)
		self.assertEqual(doc.non_refundable, 0)
		after = self.reserve(rate_plan=self.saver)["reservation"]
		frappe.db.set_value("Rate Plan", self.saver, "non_refundable", 0)
		doc = frappe.get_doc("Reservation", after)
		doc.save(ignore_permissions=True)
		self.assertEqual(doc.non_refundable, 1)
		self.assertTrue(api.cancellation_preview(after)["non_refundable_rate"])

	def test_not_arriving_on_a_non_refundable_plan_charges_the_full_stay(self):
		from kamra import no_show
		from kamra.folio import policy_fee
		frappe.db.set_value("Rate Plan", self.saver, "non_refundable", 1)
		saver = frappe.get_doc("Reservation", self.reserve(rate_plan=self.saver)["reservation"])
		plain = frappe.get_doc("Reservation", self.reserve(rate_plan=self.plain)["reservation"])
		for charge in ("None", "First Night"):
			frappe.db.set_value("Property", self.property, "no_show_charge", charge)
			pol = no_show.policy(self.property)
			kept = no_show.fee_decision(saver, pol)
			self.assertEqual((kept.fee, kept.basis), ("charge", "Full Stay"))
			self.assertAlmostEqual(policy_fee(saver, kept.basis), flt(saver.amount_before_tax), places=2)
			self.assertEqual(no_show.fee_decision(plain, pol).basis, charge)

	def test_the_evening_release_leaves_a_non_refundable_booking(self):
		from datetime import datetime
		from kamra import no_show
		frappe.db.set_value("Rate Plan", self.saver, "non_refundable", 1)
		frappe.db.set_value("Property", self.property, "non_guaranteed_release_time", "18:00:00")
		saver = self.reserve(rate_plan=self.saver)["reservation"]
		plain = self.reserve(rate_plan=self.plain)["reservation"]
		for name in (saver, plain):
			frappe.db.set_value("Reservation", name, "creation", "2020-01-01 10:00:00")
		evening = datetime.fromisoformat(f"{self.ci} 19:00:00")
		self.assertEqual(no_show.release_for_property(self.property, evening), [plain])

	def test_the_update_ticks_plans_already_sold_as_non_refundable(self):
		from kamra.patches.v48.mark_non_refundable_rate_plans import execute
		execute()
		self.assertEqual([frappe.db.get_value("Rate Plan", p, "non_refundable")
			for p in (self.saver, self.plain, self.hidden)], [1, 0, 0])
