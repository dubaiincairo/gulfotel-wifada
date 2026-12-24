"""The notification bell: one short line per thing a department should know.

Every notification belongs to a module (front desk, housekeeping, F&B...).
A person sees the modules their roles open - the same gates as the app
launcher (frontend/src/lib/apps.ts) - and only for modules the property
runs. Their own actions are left out: whoever made the booking doesn't need
telling. "Read" is one timestamp per person per property; anything newer
is unread. Rows older than KEEP_DAYS are deleted every night.

Writing a notification is best effort - it never breaks the booking, order
or ticket that caused it."""

from __future__ import annotations

import json
import re

import frappe
from frappe.utils import add_days, cint, get_datetime, now_datetime

from kamra.authz import ADMIN, assert_property_access, require_roles

KEEP_DAYS = 30

# who works in each module; admins see every module (mirrors apps.ts)
MODULE_ROLES = {
	"front-desk": {"Front Desk", "Night Auditor"},
	"housekeeping": {"Housekeeping", "Housekeeping Supervisor", "Front Desk"},
	"operations": {"Front Desk"},
	"fnb": {"Front Desk", "Finance", "F&B Manager"},
	"events": {"Front Desk", "Revenue Manager"},
	"finance": {"Finance", "Front Desk", "Night Auditor"},
	"revenue": {"Revenue Manager"},
	# hotel phones: missed wake-up calls, emergency calls, call charges waiting (kamra.pbx)
	"phones": {"Front Desk", "Night Auditor"},
}

STAFF = ("Front Desk", "Night Auditor", "Housekeeping", "Housekeeping Supervisor",
         "Finance", "F&B Manager", "Revenue Manager")


def T(template: str, *args) -> dict:
	"""A piece of a notification that is read in each reader's language:
	`template` is the English message (its translation key in
	translations/<lang>.csv) and `args` fill its {0}, {1}... An arg may itself
	be a T() - a payment mode, a task type - or plain data (a name, an amount),
	which is never translated."""
	return {"t": template, "a": list(args)}


def _fill(part, translate: bool) -> str:
	if not isinstance(part, dict):
		return "" if part is None else str(part)
	args = [_fill(a, translate) for a in part.get("a") or []]
	template = part.get("t") or ""
	if translate:
		template = frappe._(template)  # nosemgrep -- the key is one of the T() literals in this module
	try:
		return template.format(*args)
	except (IndexError, KeyError, ValueError):  # a broken translation: English
		try:
			return (part.get("t") or "").format(*args)
		except (IndexError, KeyError, ValueError):
			return part.get("t") or ""


def render(parts: list, translate: bool = True) -> str:
	"""The line in the request's language (translate) or in English."""
	return " - ".join(s for s in (_fill(p, translate) for p in parts) if s)


def record(property: str | None, module: str, *parts, doctype: str | None = None,
           name: str | None = None, route: str | None = None) -> None:
	"""Add one line to the bell of everyone working in `module`.

	The line is a few parts joined with " - ": a T() for words staff read in
	their own language, a plain string for data (a guest, an amount). It is
	stored in parts and put together when the bell is opened, so the same
	notification reads in Arabic on an Arabic screen and in English on an
	English one. `subject` keeps the English line for the desk and search."""
	if not property or module not in MODULE_ROLES:
		return
	# an import (bookings, go-live balances, seeded history) is the old
	# system's past, not news for the desk: the same flag keeps it from
	# webhook subscribers
	if frappe.flags.get("kamra_mute_webhooks"):
		return
	parts = [p for p in parts if p not in (None, "")]
	subject = render(parts, translate=False)
	try:
		# the reference is plain text, not a link: a notification must never
		# stop its booking or task from being deleted
		frappe.get_doc({
			"doctype": "Kamra Notification", "property": property,
			"module": module, "subject": subject[:240],
			"subject_parts": frappe.as_json(parts, indent=None),
			"reference_doctype": doctype, "reference_name": name,
			"route": route,
		}).insert(ignore_permissions=True)
	except Exception:
		frappe.log_error(title=f"Notification not recorded: {subject[:80]}")


def room_no(room: str | None) -> str:
	"""The number staff know (204), not the record id (Naadi Stays-204)."""
	if not room:
		return ""
	return frappe.db.get_value("Room", room, "room_number") or room


def room_part(room: str | None) -> dict | None:
	return T("Room {0}", room_no(room)) if room else None


def _room(doc) -> dict | None:
	return room_part(doc.get("room"))


# --- what makes a notification ---------------------------------------------

# reservations that are only a question, not a booking yet
_NOT_BOOKED = {"Waitlist", "Inquiry", "Quoted"}


def on_reservation_insert(doc, method=None):
	if doc.status in _NOT_BOOKED:
		return
	record(doc.property, "front-desk", T("New booking"),
	       T("{0}, {1} to {2}", doc.guest_name, doc.check_in_date, doc.check_out_date),
	       doctype=doc.doctype, name=doc.name, route=f"/reservations?open={doc.name}")


def on_reservation_update(doc, method=None):
	before = doc.get_doc_before_save()
	if not before or before.status == doc.status:
		return
	route = f"/reservations?open={doc.name}"
	if doc.status == "Cancelled":
		record(doc.property, "front-desk", T("Booking cancelled"), doc.guest_name,
		       doctype=doc.doctype, name=doc.name, route=route)
	elif doc.status == "Checked In":
		record(doc.property, "front-desk", T("Checked in"), doc.guest_name, _room(doc),
		       doctype=doc.doctype, name=doc.name, route=route)
	elif doc.status == "Checked Out":
		record(doc.property, "front-desk", T("Checked out"), doc.guest_name, _room(doc),
		       doctype=doc.doctype, name=doc.name, route=route)
		if doc.get("room"):
			record(doc.property, "housekeeping",
			       T("Room {0} is empty", room_no(doc.room)), T("needs cleaning"),
			       doctype="Room", name=doc.room, route="/room-board")


def on_housekeeping_task_insert(doc, method=None):
	record(doc.property, "housekeeping", T("New task: {0}", T(doc.task_type)), _room(doc),
	       doctype=doc.doctype, name=doc.name, route="/housekeeping")


def on_laundry_order_insert(doc, method=None):
	who = doc.get("guest_name") or doc.get("house_label") or ""
	record(doc.property, "housekeeping", T("Laundry to collect"), _room(doc), who,
	       doctype=doc.doctype, name=doc.name, route="/laundry")


# "New room service order": one phrase per order type, so each language can
# put the words in its own order
_NEW_ORDER = {
	"Dine In": "New dine in order", "Room Service": "New room service order",
	"Takeaway": "New takeaway order", "Delivery": "New delivery order",
}


def _where(doc, fallback=None):
	if doc.get("room"):
		return room_part(doc.room)
	if doc.get("table_no"):
		return T("Table {0}", doc.table_no)
	return fallback


def on_pos_order_insert(doc, method=None):
	# the till's own orders already chime on the kitchen screen; tell the
	# team about the ones that arrive from elsewhere (guest QR, agent, phone)
	# and every room service / delivery order
	if doc.get("source") in (None, "", "Manual") and \
			doc.get("order_type") not in ("Room Service", "Delivery"):
		return
	what = _NEW_ORDER.get(doc.get("order_type") or "", "New food order")
	record(doc.property, "fnb", T(what),
	       _where(doc, T(doc.order_type) if doc.get("order_type") else None),
	       doctype=doc.doctype, name=doc.name, route="/kitchen")


def _event(doc):
	what = (doc.get("event_name") or (T(doc.event_type) if doc.get("event_type") else None)
	        or T("Event"))
	return T("{0}, {1}", what, doc.event_date)


_NEW_BANQUET = {
	"Enquiry": "New banquet enquiry", "Tentative": "New banquet tentative",
	"Confirmed": "New banquet confirmed", "Completed": "New banquet completed",
	"Cancelled": "New banquet cancelled", "Lost": "New banquet lost",
}


def on_venue_booking_insert(doc, method=None):
	head = _NEW_BANQUET.get(doc.status) or f"New banquet {(doc.status or '').lower()}"
	record(doc.property, "events", T(head), _event(doc),
	       doctype=doc.doctype, name=doc.name, route=f"/banquet/{doc.name}")


def on_venue_booking_update(doc, method=None):
	before = doc.get_doc_before_save()
	if not before or before.status == doc.status or doc.status not in ("Confirmed", "Cancelled"):
		return
	head = "Banquet confirmed" if doc.status == "Confirmed" else "Banquet cancelled"
	record(doc.property, "events", T(head), _event(doc),
	       doctype=doc.doctype, name=doc.name, route=f"/banquet/{doc.name}")


def on_service_ticket_insert(doc, method=None):
	record(doc.property, "operations", T("New request: {0}", doc.subject), _room(doc),
	       doctype=doc.doctype, name=doc.name, route="/tickets")


def on_service_ticket_update(doc, method=None):
	before = doc.get_doc_before_save()
	if not before or before.status == doc.status or doc.status != "Resolved":
		return
	record(doc.property, "operations", T("Request resolved: {0}", doc.subject), _room(doc),
	       doctype=doc.doctype, name=doc.name, route="/tickets")


def on_housekeeping_task_update(doc, method=None):
	before = doc.get_doc_before_save()
	if not before or before.status == doc.status or doc.status not in ("Done", "Verified"):
		return
	done = "{0} checked" if doc.status == "Verified" else "{0} done"
	record(doc.property, "housekeeping", T(done, T(doc.task_type)), _room(doc),
	       doctype=doc.doctype, name=doc.name, route="/housekeeping")


def _money(amount) -> str:
	from frappe.utils import fmt_money
	return fmt_money(abs(amount or 0), precision=0)


def _amount_by(amount, mode) -> dict | str:
	return T("{0} {1}", _money(amount), T(mode)) if mode else _money(amount)


_RECEIVED = {"Payment": "Payment received", "Advance": "Advance received",
             "Security Deposit": "Security Deposit received"}


def on_folio_update(doc, method=None):
	"""New payment, refund or hand-posted charge on a bill. The night audit's
	nightly room charges are left out (auto_posted), or the bell would list
	every room every night."""
	before = doc.get_doc_before_save()
	if not before:
		return
	route = f"/billing/{doc.name}"
	who = doc.get("guest_name") or doc.get("bill_to_name") or doc.name
	old_pay = {r.name for r in before.get("payments") or []}
	for p in doc.get("payments") or []:
		if p.name in old_pay:
			continue
		kind = p.get("payment_kind") or "Payment"
		head = "Refund" if kind == "Refund" else _RECEIVED.get(kind, f"{kind} received")
		record(doc.property, "finance", T(head), _amount_by(p.amount, p.get("mode")), who,
		       doctype=doc.doctype, name=doc.name, route=route)
	old_charge = {r.name for r in before.get("charges") or []}
	for c in doc.get("charges") or []:
		if c.name in old_charge or c.get("auto_posted") or c.get("charge_type") == "Opening Balance":
			continue
		what = (c.get("description") or (T(c.charge_type) if c.get("charge_type") else None)
		        or T("Charge"))
		record(doc.property, "finance", T("Charge posted"),
		       T("{0} {1}", what, _money(c.get("total") or c.get("amount"))), who,
		       doctype=doc.doctype, name=doc.name, route=route)


def all_prepared(items, closed: bool) -> bool:
	"""Every dish the kitchen has to make is made. On a closed bill a dish
	never sent will not be made, so it does not count."""
	live = [i for i in items or [] if not i.get("voided")
	        and not (closed and (i.get("kot_status") or "New") == "New")]
	return bool(live) and all(i.get("kot_status") == "Prepared" for i in live)


def on_pos_order_update(doc, method=None):
	"""The kitchen has finished every dish on the order: tell the floor."""
	before = doc.get_doc_before_save()
	if not before:
		return
	# both sides by the bill as it is now, so closing it tells nobody by itself
	closed = doc.get("status") == "Delivered"
	if all_prepared(before.get("items"), closed) or \
			not all_prepared(doc.get("items"), closed):
		return
	where = _where(doc, doc.get("customer_name")
	               or (T(doc.order_type) if doc.get("order_type") else None))
	head = T("Order ready (KOT {0})", doc.kot_no) if doc.get("kot_no") else T("Order ready")
	record(doc.property, "fnb", head, where,
	       doctype=doc.doctype, name=doc.name, route="/pos")


def on_ingredient_ledger_insert(doc, method=None):
	"""A new ledger line: tell the kitchen if it took today's stock to its
	minimum. A back-dated line says how much it changed today's figure, which
	a later stock take may have made nothing."""
	flags = getattr(doc, "flags", None) or {}
	low_stock_crossed(
		doc.property, doc.get("outlet"), doc.get("ingredient"),
		flags.get("stock_effect", doc.get("qty_change")) or 0,
		flags.get("on_hand", doc.get("balance_after")) or 0)


def low_stock_crossed(property: str, outlet: str, ingredient: str,
                      change: float, on_hand: float) -> None:
	"""Stock just fell to or below its minimum (par level). Only the move that
	crosses the line tells; the sales after it stay quiet."""
	if change >= 0 or not outlet:
		return
	par = frappe.db.get_value("Ingredient Stock", f"{outlet}::{ingredient}", "par_level")
	if not par or on_hand > par or on_hand - change <= par:
		return
	name, uom = frappe.db.get_value("Ingredient", ingredient,
	                                ["ingredient_name", "uom"]) or (ingredient, "")
	left = f"{on_hand:g} {uom or ''}".strip()
	record(property, "fnb", T("Low stock"),
	       T("{0}: {1} left (minimum {2})", name or ingredient, left, f"{par:g}"),
	       doctype="Ingredient", name=ingredient, route="/inventory")


# rates: a revenue manager should hear when a price moves
_ROOM_TYPE_PRICES = ("base_price", "single_occupancy_price", "extra_adult_price",
                     "extra_bed_price", "child_price")


def on_room_type_update(doc, method=None):
	before = doc.get_doc_before_save()
	if not before:
		return
	label = doc.get("room_type_name") or doc.name
	for f in _ROOM_TYPE_PRICES:
		old, new = before.get(f) or 0, doc.get(f) or 0
		if old != new:
			field = doc.meta.get_label(f) or f
			record(doc.property, "revenue", T("Price changed"),
			       T("{0} {1}: {2} to {3}", label, T(field), _money(old), _money(new)),
			       doctype=doc.doctype, name=doc.name, route="/room-types")


def on_season_change(doc, method=None):
	"""A date-range rate added or edited (also the agent's set_room_rate)."""
	if method == "on_update" and doc.get_doc_before_save() is None:
		return  # the insert already told
	if method == "on_update":
		before = doc.get_doc_before_save()
		keys = ("adjustment_type", "adjustment_value", "start_date", "end_date",
		        "room_type", "disabled")
		if all(before.get(k) == doc.get(k) for k in keys):
			return
	verb = "Rate added" if method == "after_insert" else "Rate changed"
	rt = ((frappe.db.get_value("Room Type", doc.room_type, "room_type_name") or doc.room_type)
	      if doc.get("room_type") else None)
	record(doc.property, "revenue", T(verb), rt,
	       T("{0} to {1}", doc.start_date, doc.end_date),
	       doctype=doc.doctype, name=doc.name, route="/rate-calendar")


def on_rate_plan_update(doc, method=None):
	before = doc.get_doc_before_save()
	if not before or (before.get("modifier_type") == doc.get("modifier_type")
	                  and before.get("modifier_value") == doc.get("modifier_value")):
		return
	record(doc.property, "revenue", T("Rate plan changed"),
	       doc.get("rate_plan_name") or doc.name,
	       doctype=doc.doctype, name=doc.name, route="/rate-plans")


# called from code that writes with set_value, where no hook runs

def room_out_of_order(property: str, room: str) -> None:
	record(property, "housekeeping", T("Room {0} marked out of order", room_no(room)),
	       doctype="Room", name=room, route="/room-board")


def no_show(res) -> None:
	record(res.property, "front-desk", T("No-show"), res.guest_name,
	       doctype="Reservation", name=res.name, route=f"/reservations?open={res.name}")


# --- lines written before they were stored in parts ---------------------------

# the fixed phrases those lines started with; anything else in them is data
_PHRASES = {
	"New booking", "Booking cancelled", "Checked in", "Checked out", "needs cleaning",
	"Laundry to collect", "Refund", "Charge posted", "Order ready", "Low stock",
	"Price changed", "Rate added", "Rate changed", "Rate plan changed", "No-show",
	"New food order", "Banquet confirmed", "Banquet cancelled",
	"Night audit held", "Night audit failed", "Night audit behind",
	*_NEW_ORDER.values(), *_NEW_BANQUET.values(), *_RECEIVED.values(),
}
_MODES = ("Foreign Cash", "Cash", "Card", "UPI", "QRIS", "Bank Transfer", "OTA Prepaid",
          "Company Credit", "Payment Link")
_TASKS = ("Checkout Clean", "Stayover Clean", "Deep Clean", "Inspection", "Maintenance")
_DAY = r"\d{4}-\d\d-\d\d"
_SEGMENTS = [
	(re.compile(r"Room (\S+)"), lambda m: room_part_text(m[1])),
	(re.compile(r"Table (\S+)"), lambda m: T("Table {0}", m[1])),
	(re.compile(r"Room (\S+) is empty"), lambda m: T("Room {0} is empty", m[1])),
	(re.compile(r"Room (\S+) marked out of order"), lambda m: T("Room {0} marked out of order", m[1])),
	(re.compile(rf"(.+), ({_DAY}) to ({_DAY})"), lambda m: T("{0}, {1} to {2}", m[1], m[2], m[3])),
	(re.compile(rf"({_DAY}) to ({_DAY})"), lambda m: T("{0} to {1}", m[1], m[2])),
	(re.compile(r"([\d,.]+) (" + "|".join(_MODES) + ")"), lambda m: T("{0} {1}", m[1], T(m[2]))),
	(re.compile(r"New task: (" + "|".join(_TASKS) + ")"), lambda m: T("New task: {0}", T(m[1]))),
	(re.compile(r"(" + "|".join(_TASKS) + ") (done|checked)"),
	 lambda m: T("{0} " + m[2], T(m[1]))),
	(re.compile(r"Company emails at (.+)"), lambda m: T("Company emails at {0}", m[1])),
	(re.compile(r"Payment reminders at (.+)"), lambda m: T("Payment reminders at {0}", m[1])),
	(re.compile(r"Day-use past checkout \((.*)\)"), lambda m: T("Day-use past checkout ({0})", m[1])),
	(re.compile(r"New request: (.+)"), lambda m: T("New request: {0}", m[1])),
	(re.compile(r"Request resolved: (.+)"), lambda m: T("Request resolved: {0}", m[1])),
	(re.compile(r"Order ready \(KOT (\S+)\)"), lambda m: T("Order ready (KOT {0})", m[1])),
	(re.compile(r"(.+): (.+) left \(minimum (.+)\)"),
	 lambda m: T("{0}: {1} left (minimum {2})", m[1], m[2], m[3])),
]


def room_part_text(number: str) -> dict:
	return T("Room {0}", number)


def legacy_parts(subject: str) -> list:
	"""An English line from before parts were stored, split back into them
	so it too reads in the screen's language. What it can't place stays as
	written."""
	parts = []
	for seg in (subject or "").split(" - "):
		if seg in _PHRASES:
			parts.append(T(seg))
			continue
		for rx, build in _SEGMENTS:
			m = rx.fullmatch(seg)
			if m:
				parts.append(build(m))
				break
		else:
			parts.append(seg)
	return parts


# --- the bell ----------------------------------------------------------------

def _seen_key(property: str) -> str:
	return f"kamra_bell_seen:{property}"


def visible_modules(property: str, user: str | None = None) -> list[str]:
	"""The modules whose notifications this person sees on this property."""
	from kamra.api import ALL_MODULES

	roles = set(frappe.get_roles(user))
	raw = frappe.db.get_value("Property", property, "enabled_modules")
	running = [m.strip() for m in (raw or "").split(",") if m.strip()] or list(ALL_MODULES)
	admin = bool(roles & set(ADMIN))
	return [m for m in MODULE_ROLES
	        if m in running and (admin or roles & MODULE_ROLES[m])]


def _read(stored: str | None, subject: str) -> str:
	"""The line in the language of the screen asking."""
	try:
		parts = json.loads(stored) if stored else legacy_parts(subject)
		return render(parts) or subject
	except Exception:
		return subject


@frappe.whitelist()
@require_roles(*STAFF)
def bell(property: str, limit: int = 40) -> dict:
	"""What this person hasn't opened yet, newest first, and how many. An
	opened notification leaves the list (open_one); "Mark all read" clears
	everything up to now (mark_read)."""
	assert_property_access(property)
	user = frappe.session.user
	modules = visible_modules(property, user)
	if not modules:
		return {"modules": [], "unread": 0, "items": []}
	filters = [["property", "=", property], ["module", "in", modules]]
	if user != "Administrator":
		filters.append(["owner", "!=", user])  # not your own actions
	seen = frappe.defaults.get_user_default(_seen_key(property))
	if seen:
		filters.append(["creation", ">", get_datetime(seen)])
	opened = frappe.get_all("Kamra Notification Read",
	                        filters={"user": user, "property": property},
	                        pluck="notification")
	if opened:
		filters.append(["name", "not in", opened])
	rows = frappe.get_all(
		"Kamra Notification", filters=filters,
		fields=["name", "module", "subject", "subject_parts", "route", "creation"],
		order_by="creation desc", limit_page_length=min(cint(limit) or 40, 100))
	unread = frappe.db.count("Kamra Notification", filters)
	now = now_datetime()
	for r in rows:
		r["subject"] = _read(r.pop("subject_parts"), r["subject"])
		# seconds ago, so the browser's clock and time zone don't matter
		r["age"] = max(int((now - get_datetime(r.pop("creation"))).total_seconds()), 0)
	return {"modules": modules, "unread": unread, "items": rows}


@frappe.whitelist(methods=["POST"])
@require_roles(*STAFF)
def open_one(property: str, notification: str) -> dict:
	"""This person opened one notification: it leaves their list only."""
	assert_property_access(property)
	user = frappe.session.user
	if frappe.db.exists("Kamra Notification", {"name": notification, "property": property}) \
			and not frappe.db.exists("Kamra Notification Read",
			                         {"notification": notification, "user": user}):
		frappe.get_doc({"doctype": "Kamra Notification Read", "notification": notification,
		                "user": user, "property": property}).insert(ignore_permissions=True)
	return {"ok": True}


@frappe.whitelist(methods=["POST"])
@require_roles(*STAFF)
def mark_read(property: str) -> dict:
	"""Everything up to now counts as read for this person."""
	assert_property_access(property)
	frappe.defaults.set_user_default(_seen_key(property), str(now_datetime()))
	# the per-notification marks before now are no longer needed
	frappe.db.delete("Kamra Notification Read",
	                 {"user": frappe.session.user, "property": property})
	return {"ok": True}


def purge_old() -> None:
	"""Nightly: drop notifications older than KEEP_DAYS, and who opened them."""
	cutoff = add_days(now_datetime(), -KEEP_DAYS)
	frappe.db.delete("Kamra Notification", {"creation": ("<", cutoff)})
	frappe.db.delete("Kamra Notification Read", {"creation": ("<", cutoff)})
