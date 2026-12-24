"""Sample Saudi hotel for the Wifada test copy. Invented names and numbers only; nothing from a real hotel.

Runs inside the test backend (setup.sh). Bookings, check-ins and payments go through the PMS's own functions,
so prices and VAT are the ones the PMS works out. Safe to re-run: skips what is there. Refuses any other site.
"""
import frappe
from frappe.utils import add_days, nowdate

SITE = "test.wifada.gulfotel.online"
HOTEL, HOTEL_AR = "Wifada Test Hotel", "فندق وفادة التجريبي"
OWNER = "owner@" + SITE


def new(doctype, **f):
    return frappe.get_doc({"doctype": doctype, **f}).insert(ignore_permissions=True)


def run():
    if frappe.local.site != SITE:
        frappe.throw("The sample hotel is for the test copy only.")
    frappe.set_user("Administrator")
    from kamra.scripts.provision import setup
    if not frappe.db.exists("User", OWNER):  # no password: setup.sh gives a link to choose one
        new("User", email=OWNER, first_name="Test", last_name="Owner", language="ar", user_type="System User",
            send_welcome_email=0, enabled=1)
    if not frappe.db.exists("Property", HOTEL):
        setup(HOTEL, city="Jeddah", country="Saudi Arabia", currency="SAR", timezone="Asia/Riyadh")
    p = frappe.get_doc("Property", HOTEL)
    p.update({"property_name_ar": HOTEL_AR, "booking_engine_enabled": 1, "checkin_time": "15:00:00", "checkout_time": "12:00:00"})
    p.save(ignore_permissions=True)
    from kamra.scripts.seed_users import ensure_roles
    ensure_roles()
    u = frappe.get_doc("User", OWNER)
    have = {r.role for r in u.roles}
    want = ["Hotel Admin", "Front Desk", "Housekeeping", "Finance", "Revenue Manager"]
    for r in want:
        if r not in have and frappe.db.exists("Role", r):
            u.append("roles", {"role": r})
    u.save(ignore_permissions=True)
    print("hotel and owner ready")

    if not frappe.db.count("Room Type", {"property": HOTEL}):
        types = [("STD", "Standard", "غرفة قياسية", 350, "Queen", 2, range(101, 111)),
                 ("DLX", "Deluxe", "غرفة ديلوكس", 480, "King", 2, range(201, 209)),
                 ("FAM", "Family", "غرفة عائلية", 620, "Twin", 4, range(301, 305)),
                 ("STE", "Suite", "جناح", 950, "King", 3, range(401, 404))]
        for code, en, ar, price, bed, cap, rooms in types:
            rt = new("Room Type", property=HOTEL, room_type_code=code, room_type_name=en, room_type_name_ar=ar,
                     base_price=price, base_occupancy=2, extra_adult_price=100, adults_capacity=cap, children_capacity=2,
                     max_total_occupants=cap + 2, bed_type=bed, tax_percent=15, amenities="WiFi, AC, TV, Tea/Coffee")
            for n in rooms:
                new("Room", property=HOTEL, room_number=str(n), room_type=rt.name, floor=str(n)[0])
        new("Rate Plan", property=HOTEL, rate_plan_name="Best Available Rate", rate_plan_name_ar="أفضل سعر متاح",
            code="BAR", modifier_type="Percent", modifier_value=0, is_default=1)
        for code, label, price in (("EP", "بدون وجبات", 0), ("CP", "مع الإفطار", 45)):
            new("Meal Plan", property=HOTEL, code=code, label=label, price_per_adult=price, is_default=code == "EP")
        print("rooms ready")

    if not frappe.db.count("Venue", {"property": HOTEL}):
        for name, kind, cap, price in (("قاعة اللؤلؤ", "Banquet Hall", 250, 9000), ("قاعة الاجتماعات", "Board Room", 20, 1200)):
            new("Venue", property=HOTEL, venue_name=name, venue_type=kind, capacity=cap, base_price=price, gst_rate=15)
        menu = {("Restaurant", "المطعم", "Restaurant"): [("كبسة دجاج", "أطباق رئيسية", 48), ("مشويات مشكلة", "أطباق رئيسية", 85),
                                                        ("سلطة فتوش", "مقبلات", 22), ("عصير برتقال", "مشروبات", 16)],
                ("Lobby Cafe", "مقهى البهو", "Other"): [("قهوة سعودية", "مشروبات", 18), ("كابتشينو", "مشروبات", 17), ("كيكة التمر", "حلويات", 24)]}
        for (en, ar, kind), items in menu.items():
            o = new("POS Outlet", property=HOTEL, outlet_name=en, outlet_name_ar=ar, outlet_type=kind, gst_rate=15,
                    prices_include_tax=1, tables="1\n2\n3\n4\n5\n6")
            for item, cat, price in items:
                new("Menu Item", property=HOTEL, outlet=o.name, item_name=item, category=cat, price=price, available=1)
        print("halls and outlets ready")
    frappe.db.commit()

    if not frappe.db.count("Reservation", {"property": HOTEL}):
        from kamra.api import check_in, create_booking
        frappe.set_user(OWNER)
        rt = {r.room_type_code: r.name for r in frappe.get_all("Room Type", {"property": HOTEL}, ["name", "room_type_code"])}
        d = nowdate()
        stays = [("سارة العتيبي", "STD", 0, 2, 1), ("محمد الحربي", "DLX", 0, 3, 1), ("نورة القحطاني", "STE", 0, 1, 1),
                 ("خالد الزهراني", "FAM", 0, 4, 1), ("أحمد حسن", "STD", 0, 1, 1), ("ريم الشهري", "DLX", 0, 2, 0),
                 ("عبدالله الغامدي", "STD", 0, 1, 0), ("ليلى منصور", "STE", 0, 3, 0), ("فيصل الدوسري", "FAM", 1, 3, 0),
                 ("هند السبيعي", "STD", 2, 5, 0), ("يوسف إبراهيم", "DLX", 3, 4, 0), ("مها العنزي", "STD", 7, 9, 0)]
        ok, fails = 0, []
        for i, (name, code, a, b, arrive) in enumerate(stays):
            try:
                r = create_booking(HOTEL, rt[code], str(add_days(d, a)), str(add_days(d, b)), name,
                                   phone=f"+9665000000{i + 10}", source=("Manual", "Phone", "Website")[i % 3])
                res = r.get("reservation") or r.get("name") if isinstance(r, dict) else r
                if arrive:
                    check_in(res)
                frappe.db.commit(); ok += 1
            except Exception as e:
                frappe.db.rollback(); fails.append(f"{name}: {type(e).__name__} {str(e)[:160]}")
        print("bookings:", ok, "failed:", fails)
    frappe.set_user("Administrator")
    frappe.db.set_single_value("System Settings", "setup_complete", 1)
    frappe.db.commit()
    print({k: frappe.db.count(k) for k in ("Property", "Room", "Guest", "Reservation", "POS Outlet", "Venue")})


run()
