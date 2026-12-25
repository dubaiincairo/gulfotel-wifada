"""Gulfotel: a hotel's own names in Arabic.

A room type, rate plan or hotel is named twice: the English name the record
has always had, and an Arabic one staff type in next to it
(room_type_name_ar, rate_plan_name_ar, property_name_ar). Arabic screens
show the Arabic name; English screens, and anything without an Arabic name
yet, show the English one.

The screens look these names up the way they look up any other text: this
call gives them English name -> Arabic name for every hotel the person can
open, and the app adds it to its Arabic dictionary (frontend/src/lib/i18n.ts).
"""

from __future__ import annotations

import frappe

# doctype -> (English name field, Arabic name field)
NAMED = {
	"Property": ("property_name", "property_name_ar"),
	"Room Type": ("room_type_name", "room_type_name_ar"),
	"Rate Plan": ("rate_plan_name", "rate_plan_name_ar"),
	"POS Outlet": ("outlet_name", "outlet_name_ar"),
}


@frappe.whitelist()
def arabic_names() -> dict:
	"""English name -> Arabic name, for the hotels this person can open."""
	if frappe.session.user == "Guest":
		frappe.throw(frappe._("Sign in first."), frappe.PermissionError)
	from kamra.authz import restricted_properties

	allowed = restricted_properties()
	return names_for_properties(None if allowed is None else list(allowed))


def names_for_properties(properties: list[str] | None, public: bool = False) -> dict:
	"""English name -> Arabic name for these hotels (None: every hotel).
	`public` is for guest pages: of the rate plans, only those the booking
	page shows. Names of company and agency plans stay inside the hotel."""
	names: dict[str, str] = {}
	for doctype, (en, ar) in NAMED.items():
		filters = [[ar, "is", "set"]]
		if properties is not None:
			key = "name" if doctype == "Property" else "property"
			filters.append([key, "in", properties or [""]])
		if public and doctype == "Rate Plan":
			filters.append(["show_on_booking_page", "=", 1])
		for row in frappe.get_all(doctype, filters=filters, fields=[en, ar]):
			english, arabic = (row.get(en) or "").strip(), (row.get(ar) or "").strip()
			if english and arabic:
				names[english] = arabic
	return names
