# Copyright (c) 2026, HeyKoala and contributors
# For license information, please see license.txt

import frappe
from frappe import _
from frappe.model.document import Document


class RatePlan(Document):
	def validate(self):
		if self.included_meal_plan and frappe.db.get_value(
				"Meal Plan", self.included_meal_plan, "property") != self.property:
			frappe.throw(_("The included meal plan must belong to the same property."))
