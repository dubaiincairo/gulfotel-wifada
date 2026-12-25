"""Gulfotel: IBM Plex Sans Arabic for the documents the server writes: emails,
reports, statements, bills and PDFs (the screens have it from the front end).

A document with no Arabic letters and no riyal sign is left exactly as it was.
Fonts are SIL Open Font License, see localization/fonts/OFL-*.txt."""

from __future__ import annotations

import base64
import re
from functools import lru_cache
from pathlib import Path

from kamra.localization import RIYAL_SIGN, riyal_font_css

FAMILY = "IBM Plex Sans Arabic"
_ARABIC = re.compile(r"[\u0600-\u06ff\ufb50-\ufdff\ufe70-\ufefc]")
_FONT_FAMILY = re.compile(r"(font-family\s*:\s*)", re.I)


@lru_cache(maxsize=2)
def arabic_font_css(pdf: bool = False) -> str:
	"""The @font-face rules, fonts inline (about 33 KB; 96 KB for a PDF, whose
	writer reads only the older font format). Arabic letters only: Latin text
	and figures keep the document's own font. The two spaces before url( matter:
	Frappe adds "!important" after "src:url(...)" and that breaks the rule."""
	ext, kind = ("ttf", "truetype") if pdf else ("woff2", "woff2")
	rules = []
	for weight, name in ((400, "regular"), (700, "bold")):
		data = base64.b64encode((Path(__file__).parent / "localization" / "fonts"
		                         / f"plex-arabic-{name}.{ext}").read_bytes()).decode()
		rules.append(f'@font-face{{font-family:"{FAMILY}";font-style:normal;font-weight:{weight};'
		             f'src:  url(data:font/{ext};base64,{data}) format("{kind}")}}')
	return "\n".join(rules) + "\n"


def font_css(text: str, pdf: bool = False) -> tuple[str, str]:
	"""(@font-face rules, start of the font-family list) for a document with
	this text; two empty strings when it needs neither font."""
	css = families = ""
	if RIYAL_SIGN in text:
		css, families = riyal_font_css(), "Saudi Riyal,"
	if _ARABIC.search(text):
		css, families = css + arabic_font_css(pdf), families + FAMILY + ","
	return css, families


def with_fonts(html: str, pdf: bool = False) -> str:
	"""Finished HTML with the fonts first in every font list it already sets."""
	css, families = font_css(html, pdf)
	if not css or FAMILY in html:
		return html
	html = _FONT_FAMILY.sub(lambda m: m.group(1) + families, html)
	# Outlook on Windows shows Times New Roman when the first font is one it lacks
	style = (f"<style>{css}</style>"
	         "<!--[if mso]><style>*{font-family:Arial,sans-serif !important}</style><![endif]-->")
	if "</head>" in html:
		return html.replace("</head>", style + "</head>", 1)
	return f'{style}<div style="font-family:{families}sans-serif">{html}</div>'


def email_fonts(mail) -> None:
	"""Hook make_email_body_message: every email Wifada sends. Mail apps that take
	fonts from the email (Apple Mail, Thunderbird) show them; the others (Gmail,
	Outlook) use the reader's own Arabic font."""
	from email.policy import SMTP

	from frappe.email.email_body import get_utf8_charset

	for part in mail.msg_root.walk():
		if part.get_content_type() != "text/html" or part.get_content_disposition() == "attachment":
			continue
		html = part.get_payload(decode=True).decode("utf-8", "replace")
		new = with_fonts(html)
		if new != html:
			del part["Content-Transfer-Encoding"]
			part.set_payload(new, get_utf8_charset())
			part.policy = SMTP
