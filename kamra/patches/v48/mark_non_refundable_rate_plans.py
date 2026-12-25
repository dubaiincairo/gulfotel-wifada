import re

import frappe


def execute():
	"""Rate plans sold as "Non-Refundable" had nothing behind the name: they
	followed the hotel's free cancellation. Tick the new setting on them.
	Bookings already made keep the terms they were booked with."""
	frappe.reload_doc("kamra", "doctype", "rate_plan")
	for plan in frappe.get_all("Rate Plan", filters={"non_refundable": 0},
	                           fields=["name", "code", "rate_plan_name"]):
		if re.search(r"\bnon[\s-]?ref(undable)?\b", f"{plan.code or ''} {plan.rate_plan_name or ''}", re.I):
			frappe.db.set_value("Rate Plan", plan.name, "non_refundable", 1,
			                    update_modified=False)
