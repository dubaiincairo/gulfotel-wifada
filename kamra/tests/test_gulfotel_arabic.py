"""Gulfotel: Arabic answers for an Arabic screen, and the Saudi Riyal sign.

- the screen's language (X-Kamra-Lang) becomes the request's language
- text for guests keeps the hotel's language (kamra.ui_lang.outbound)
- Arabic text shows the riyal sign (U+20C1) for SAR, English keeps "SAR "
- the activity log is English, so it says SAR
"""

from __future__ import annotations

from types import SimpleNamespace

import frappe
from frappe.tests import UnitTestCase

from kamra import ui_lang
from kamra.localization import (
	RIYAL_PREFIX,
	RIYAL_SIGN,
	display_symbol,
	english_symbols,
	riyal_font_css,
)


class RiyalSignTest(UnitTestCase):
	def setUp(self):
		super().setUp()
		self._lang = getattr(frappe.local, "lang", None)

	def tearDown(self):
		frappe.local.lang = self._lang
		super().tearDown()

	def test_arabic_gets_the_sign_english_keeps_sar(self):
		self.assertEqual(display_symbol("SAR ", "SAR", "ar"), RIYAL_PREFIX)
		self.assertEqual(display_symbol("SAR ", "SAR", "en"), "SAR ")
		self.assertEqual(display_symbol("ر.س", None, "ar"), RIYAL_PREFIX)
		# other currencies and an empty symbol are left alone
		self.assertEqual(display_symbol("AED ", "AED", "ar"), "AED ")
		self.assertEqual(display_symbol("", "SAR", "ar"), "")

	def test_money_text_puts_the_sign_left_of_the_minus(self):
		from unittest.mock import patch

		from kamra import localization
		pack = SimpleNamespace(locale=lambda prop: {"currency_symbol": "SAR ", "currency": "SAR"})
		with patch.object(localization, "pack_for", return_value=pack), \
				patch.object(frappe, "get_cached_doc", return_value={}):
			self.assertEqual(localization.money_text("P", -250, lang="ar"), RIYAL_PREFIX + "-250")
			self.assertEqual(localization.money_text("P", -250, lang="en"), "-SAR 250")

	def test_defaults_to_the_request_language(self):
		frappe.local.lang = "ar"
		self.assertEqual(display_symbol("SAR "), RIYAL_PREFIX)
		frappe.local.lang = "en"
		self.assertEqual(display_symbol("SAR "), "SAR ")

	def test_sign_sits_left_of_the_number(self):
		# left-to-right mark, the sign, a no-break space (SAMA's placement)
		self.assertEqual(RIYAL_PREFIX, "\u200e\u20c1\u00a0")
		self.assertEqual(display_symbol(RIYAL_PREFIX, "SAR", "ar"), RIYAL_PREFIX)

	def test_chat_messages_use_the_abbreviation(self):
		from kamra.localization import RIYAL_CHAT, chat_symbols
		self.assertEqual(chat_symbols(f"Total {RIYAL_PREFIX}1,500.00 due"), f"Total 1,500.00 {RIYAL_CHAT} due")
		self.assertEqual(chat_symbols(f"{RIYAL_PREFIX}-250"), f"-250 {RIYAL_CHAT}")
		self.assertEqual(chat_symbols("SAR 100"), "SAR 100")
		self.assertNotIn(RIYAL_SIGN, chat_symbols(f"{RIYAL_PREFIX}x"))

	def test_activity_log_says_sar(self):
		self.assertEqual(english_symbols(f"Refunded {RIYAL_PREFIX}100"), "Refunded SAR 100")

	def test_font_for_server_pages(self):
		css = riyal_font_css()
		self.assertIn("U+20C1", css)
		self.assertEqual(css.count("@font-face"), 2)
		self.assertNotIn(RIYAL_SIGN, css)


class ArabicDocumentTest(UnitTestCase):
	"""Emails, reports and PDFs carry IBM Plex Sans Arabic (kamra/document_fonts.py)."""

	def test_only_documents_with_arabic_change(self):
		from kamra.document_fonts import with_fonts
		english = '<p style="font-family:sans-serif">Bill</p>'
		self.assertEqual(with_fonts(english), english)
		arabic = with_fonts('<p style="font-family:sans-serif">فاتورة</p>')
		self.assertEqual(arabic.count("@font-face"), 2)
		self.assertIn("font-family:IBM Plex Sans Arabic,sans-serif", arabic)
		self.assertEqual(with_fonts(arabic), arabic)  # once is enough

	def test_pdf_font_survives_frappe(self):
		from frappe.utils import scrub_urls

		from kamra.document_fonts import with_fonts
		html = with_fonts(f"<p>فاتورة {RIYAL_SIGN}</p>", pdf=True)
		self.assertIn('format("truetype")', html)
		self.assertNotIn("!important format", scrub_urls(html))

	def test_every_email_goes_through_the_hook(self):
		from email.mime.multipart import MIMEMultipart
		from email.mime.text import MIMEText

		from kamra.document_fonts import email_fonts
		self.assertIn("kamra.document_fonts.email_fonts", frappe.get_hooks("make_email_body_message"))
		mail = SimpleNamespace(msg_root=MIMEMultipart())
		mail.msg_root.attach(MIMEText("<html><head></head><body>أهلًا</body></html>", "html", "utf-8"))
		mail.msg_root.attach(MIMEText("<html><head></head><body>Hello</body></html>", "html", "utf-8"))
		email_fonts(mail)
		arabic, english = (p.get_payload(decode=True).decode() for p in mail.msg_root.get_payload())
		self.assertIn("أهلًا", arabic)
		self.assertIn("IBM Plex Sans Arabic", arabic)
		self.assertNotIn("@font-face", english)

	def test_report_words_and_dates(self):
		from kamra import custom_reports as cr
		rows = [{"metric": "Rooms sold", "this_period": 4, "previous_period": 9,
		         "variance": -5, "variance_pct": -55.6}]
		html = cr._comparison_html({"rows": rows}, "ar")
		self.assertNotIn("Rooms sold", html)
		self.assertIn('<bdi dir="ltr">-5</bdi>', html)
		self.assertIn("Rooms sold", cr._comparison_html({"rows": rows}, "en"))
		self.assertEqual(rows[0]["metric"], "Rooms sold")  # the data itself stays English
		page = cr._page_html("تقرير", "الفترة 2026-12-12 → 2026-12-18", "", "ar")
		self.assertIn('<bdi dir="ltr">2026-12-12 → 2026-12-18</bdi>', page)

	def test_report_labels_have_arabic(self):
		from kamra import custom_reports as cr
		texts = {t for ds in cr.DATASETS.values()
		         for t in (ds["label"], ds.get("description"), *(c["label"] for c in ds["columns"])) if t}
		self.assertEqual(sorted(t for t in texts if cr._tr(t, "ar") == t and t.isascii()
		                        and any(c.isalpha() for c in t)), [])


class RequestLanguageTest(UnitTestCase):
	def setUp(self):
		super().setUp()
		self._lang = getattr(frappe.local, "lang", None)
		self._request = getattr(frappe.local, "request", None)
		self._base = getattr(frappe.local, "kamra_base_lang", None)

	def tearDown(self):
		frappe.local.lang = self._lang
		frappe.local.request = self._request
		frappe.local.kamra_base_lang = self._base
		super().tearDown()

	def _request_with(self, code):
		frappe.local.request = SimpleNamespace(headers={ui_lang.HEADER: code} if code else {})

	def test_known_codes_only(self):
		self.assertEqual(ui_lang.server_code("ar"), "ar")
		self.assertEqual(ui_lang.server_code("AR"), "ar")
		self.assertEqual(ui_lang.server_code("zh-CN"), "zh")
		self.assertIsNone(ui_lang.server_code("xx"))
		self.assertIsNone(ui_lang.server_code(""))

	def test_header_sets_the_language_and_guest_text_keeps_the_hotels(self):
		frappe.local.lang = "en"
		self._request_with("ar")
		ui_lang.adopt_request_language()
		self.assertEqual(frappe.local.lang, "ar")

		@ui_lang.outbound
		def guest_text():
			return frappe.local.lang

		self.assertEqual(guest_text(), "en")
		self.assertEqual(frappe.local.lang, "ar")

	def test_no_header_changes_nothing(self):
		frappe.local.lang = "en"
		frappe.local.kamra_base_lang = None
		self._request_with(None)
		ui_lang.adopt_request_language()
		self.assertEqual(frappe.local.lang, "en")
		self._request_with("not-a-language")
		ui_lang.adopt_request_language()
		self.assertEqual(frappe.local.lang, "en")


class ArabicNamesInListsTest(UnitTestCase):
	"""Arabic typed into a day list or a package name must not read as empty: empty means "all"."""

	def test_day_names(self):
		from kamra.api import _normalize_days_of_week
		from kamra.pricing import canonical_days_of_week, days_cover
		self.assertEqual(canonical_days_of_week("الجمعة، السبت"), "fri, sat")
		self.assertEqual(canonical_days_of_week("يوم الأحد, الإثنين, الثلاثاء, الأربعاء, خميس"), "mon, tue, wed, thu, sun")
		self.assertEqual(canonical_days_of_week("كل الأيام"), "")
		self.assertEqual(_normalize_days_of_week("الجمعة، السبت"), "Fri,Sat")
		self.assertTrue(days_cover("الجمعة", "fri"))
		self.assertFalse(days_cover("الجمعة", "mon"))

	def test_an_unknown_day_is_refused_not_read_as_every_day(self):
		from kamra.pricing import canonical_days_of_week
		with self.assertRaises(frappe.ValidationError):
			canonical_days_of_week("كلمة غريبة")

	def test_two_arabic_package_names_stay_different(self):
		from kamra.api import _norm_package_text
		self.assertTrue(_norm_package_text("باقة العائلة"))
		self.assertNotEqual(_norm_package_text("باقة العائلة"), _norm_package_text("باقة الصيف"))
