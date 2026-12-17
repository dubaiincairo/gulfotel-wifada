"""ZATCA Phase 2: onboarding the property's EGS unit, and sending invoices.

Onboarding (once per property, again when the certificate runs out):
  1. the hotel takes a one-time code (OTP) from the FATOORA portal
  2. a new key and CSR -> compliance CSID (POST /compliance)
  3. the six compliance documents its invoice types need, signed with it
     and checked by ZATCA (POST /compliance/invoices)
  4. the production CSID (POST /production/csids) - from then on every
     invoice is signed when it is issued and sent to ZATCA:
     simplified (B2C) invoices are reported within 24 hours,
     standard (B2B) ones are cleared, and ZATCA's stamped copy replaces ours.

Sending never blocks the desk: issue() signs and queues; submit() runs after
the commit, and submit_pending() retries every 15 minutes.
"""

import base64
import json
import uuid as uuidlib
from datetime import date, timedelta

import frappe
import requests
from frappe import _
from frappe.utils import now_datetime
from lxml import etree

from kamra.zatca import sign, ubl

BASE = {
	"Sandbox": "https://gw-fatoora.zatca.gov.sa/e-invoicing/developer-portal",
	"Simulation": "https://gw-fatoora.zatca.gov.sa/e-invoicing/simulation",
	"Production": "https://gw-fatoora.zatca.gov.sa/e-invoicing/core",
}
SOLUTION, MODEL = "Wifada", "PMS"
INDUSTRY = "Hospitality"
TIMEOUT = 40
MAX_ATTEMPTS = 96          # 15-minute retries: a day, then it waits for a person
SETTINGS, RECORD = "ZATCA Settings", "ZATCA Invoice"


# ── HTTP ─────────────────────────────────────────────────────────────────

def _call(environment: str, path: str, body: dict, *, auth: tuple | None = None,
          headers: dict | None = None) -> tuple[int, dict]:
	h = {"Accept-Version": "V2", "Accept-Language": "en",
	     "Content-Type": "application/json", "User-Agent": f"{SOLUTION}-EGS/1.0",
	     **(headers or {})}
	try:
		r = requests.post(BASE[environment] + path, json=body, headers=h,
		                  auth=auth, timeout=TIMEOUT)
	except requests.RequestException as e:
		return 0, {"error": str(e)[:300]}
	try:
		data = r.json() if r.content else {}
	except ValueError:
		data = {"error": r.text[:300]}
	return r.status_code, data if isinstance(data, dict) else {"data": data}


def _messages(data: dict) -> list[str]:
	vr = data.get("validationResults") or {}
	out = [f"{m.get('code')}: {m.get('message')}"
	       for m in (vr.get("errorMessages") or []) + (vr.get("warningMessages") or [])]
	for e in data.get("errors") or []:
		out.append(e if isinstance(e, str) else f"{e.get('code')}: {e.get('message')}")
	if data.get("error"):
		out.append(str(data["error"]))
	return out


def _cert_body(token: str) -> str:
	"""binarySecurityToken is base64 of the certificate's base64 body."""
	return base64.b64decode(token).decode("ascii")


def _auth(cert_body: str, secret: str) -> tuple[str, str]:
	return base64.b64encode(cert_body.encode("ascii")).decode("ascii"), secret


# ── onboarding ───────────────────────────────────────────────────────────

def _sample_documents(s, cert_body: str, key_pem: str) -> list[tuple[str, dict]]:
	"""The six documents ZATCA wants to see before it issues the production
	CSID for standard + simplified invoicing, built by the same builder and
	signer as the property's real invoices."""
	seller = {
		"name": s.seller_name, "vat": s.vat_number, "crn": s.cr_number,
		"street": s.street_name, "building": s.building_number,
		"district": s.district, "city": s.city_name, "postal": s.postal_code,
		"additional": s.additional_number, "country": "SA"}
	buyer = {"name": "Compliance Check Buyer", "vat": "399999999800003",
	         "street": "Prince Sultan", "building": "2322", "district": "Al-Murabba",
	         "city": "Riyadh", "postal": "23333", "country": "SA"}
	pih, docs = ubl.FIRST_PIH, []
	for icv, (kind, typ) in enumerate((
			("Standard", "Invoice"), ("Standard", "Credit Note"),
			("Standard", "Debit Note"), ("Simplified", "Invoice"),
			("Simplified", "Credit Note"), ("Simplified", "Debit Note")), 1):
		inv = {
			"number": f"CMP-{icv}", "uuid": str(uuidlib.uuid4()), "icv": icv,
			"pih": pih, "issue_dt": now_datetime().replace(microsecond=0),
			"kind": kind, "type": typ, "currency": "SAR", "seller": seller,
			"buyer": buyer if kind == "Standard" else None,
			"delivery_date": date.today().isoformat() if kind == "Standard" else None,
			"payment_means": "10",
			"billing_reference": None if typ == "Invoice" else "CMP-1",
			"reason": None if typ == "Invoice" else "Compliance check",
			"lines": [{"name": "Room night", "qty": 1, "net": 100, "rate": 15}],
		}
		xml, _t = ubl.build(inv)
		signed, digest, _qr = sign.sign(xml, cert_body, key_pem)
		docs.append((f"{kind} {typ}", {
			"invoiceHash": digest, "uuid": inv["uuid"],
			"invoice": base64.b64encode(signed.encode("utf-8")).decode("ascii")}))
		pih = digest
	return docs


def _note(s, text: str):
	frappe.db.set_value(SETTINGS, s.name, "onboarding_message", text[:1000],
	                    update_modified=False)


@frappe.whitelist(methods=["POST"])
def onboard(property: str, otp: str):
	"""Connect the property to ZATCA with an OTP from the FATOORA portal."""
	frappe.only_for(("System Manager", "Hotel Admin"))
	from kamra.zatca import readiness, settings_for
	s = settings_for(property)
	missing = readiness(s)
	if missing:
		frappe.throw(_("Complete these first: {0}").format(", ".join(missing)))
	otp = (otp or "").strip()
	if not (otp.isdigit() and 4 <= len(otp) <= 10):
		frappe.throw(_("Enter the one-time code from the FATOORA portal."))
	env = s.environment or "Sandbox"

	# 1. key + CSR -> compliance CSID
	key_pem = sign.new_private_key()
	unit = str(uuidlib.uuid4())
	serial = f"1-{SOLUTION}|2-{MODEL}|3-{unit}"
	csr = sign.csr(
		key_pem, environment=env, common_name=f"{SOLUTION}-{unit[:8]}",
		serial=serial, vat=s.vat_number, org_name=s.seller_name,
		branch=(frappe.db.get_value("Property", property, "property_name") or property)[:60],
		address=f"{s.building_number} {s.street_name}, {s.city_name}"[:60],
		industry=INDUSTRY)
	status, data = _call(env, "/compliance", {"csr": csr}, headers={"OTP": otp})
	if status != 200 or not data.get("binarySecurityToken"):
		msg = "; ".join(_messages(data)) or f"HTTP {status}"
		_note(s, f"Compliance CSID refused: {msg}")
		frappe.db.commit()
		frappe.throw(_("ZATCA refused the request: {0}").format(msg))
	ccert = _cert_body(data["binarySecurityToken"])
	s.reload()
	s.private_key = key_pem
	s.egs_serial = serial
	s.compliance_request_id = str(data.get("requestID"))
	s.compliance_certificate = ccert
	s.compliance_secret = data.get("secret")
	s.onboarding_status = "Compliance CSID"
	s.onboarding_message = "Compliance CSID issued; running the compliance checks."
	s.save(ignore_permissions=True)
	frappe.db.commit()

	# 2. compliance documents
	auth = _auth(ccert, data.get("secret"))
	failed = []
	for label, body in _sample_documents(s, ccert, key_pem):
		st, res = _call(env, "/compliance/invoices", body, auth=auth)
		ok = st in (200, 202) and (res.get("validationResults") or {}).get("status") in ("PASS", "WARNING")
		if not ok:
			failed.append(f"{label}: " + ("; ".join(_messages(res)) or f"HTTP {st}"))
	if failed:
		_note(s, "Compliance checks failed - " + " | ".join(failed))
		frappe.db.commit()
		frappe.throw(_("ZATCA's compliance checks failed: {0}").format(" | ".join(failed)))

	# 3. production CSID
	st, prod = _call(env, "/production/csids",
	                 {"compliance_request_id": s.compliance_request_id}, auth=auth)
	if st != 200 or not prod.get("binarySecurityToken"):
		msg = "; ".join(_messages(prod)) or f"HTTP {st}"
		_note(s, f"Production CSID refused: {msg}")
		frappe.db.commit()
		frappe.throw(_("ZATCA refused the production certificate: {0}").format(msg))
	pcert = _cert_body(prod["binarySecurityToken"])
	s.reload()
	s.csid_certificate = pcert
	s.csid_secret = prod.get("secret")
	s.csid_valid_until = sign.certificate(pcert).not_valid_after_utc.date()
	s.onboarding_status = "Production CSID"
	s.onboarded_on = now_datetime()
	s.onboarding_message = (f"Connected to ZATCA ({env}). Invoices are signed and "
	                        "sent from now on.")
	s.save(ignore_permissions=True)
	frappe.db.commit()
	return {"status": s.onboarding_status, "environment": env,
	        "valid_until": str(s.csid_valid_until)}


def signer_for(s):
	"""(certificate body, private key) when the property signs (Phase 2)."""
	if s.onboarding_status != "Production CSID" or not s.csid_certificate:
		return None
	key = s.get_password("private_key", raise_exception=False)
	return (s.csid_certificate, key) if key else None


# ── sending ──────────────────────────────────────────────────────────────

def _qr_of(xml: str) -> str | None:
	root = etree.fromstring(xml.encode("utf-8"))
	n = {k: v for k, v in ubl.NS.items() if k}
	found = root.xpath("cac:AdditionalDocumentReference[cbc:ID='QR']/cac:Attachment/"
	                   "cbc:EmbeddedDocumentBinaryObject/text()", namespaces=n)
	return found[0] if found else None


def submit(record: str):
	"""Send one signed invoice: report a simplified one, clear a standard one."""
	rec = frappe.get_doc(RECORD, record, for_update=True)
	if rec.status != "Signed":
		return rec.status
	from kamra.zatca import settings_for
	s = settings_for(rec.property)
	env = s.environment or "Sandbox"
	auth = _auth(s.csid_certificate, s.get_password("csid_secret"))
	body = {"invoiceHash": rec.invoice_hash, "uuid": rec.uuid,
	        "invoice": base64.b64encode(rec.xml.encode("utf-8")).decode("ascii")}
	if rec.invoice_kind == "Standard":
		status, data = _call(env, "/invoices/clearance/single", body, auth=auth,
		                     headers={"Clearance-Status": "1"})
		if status == 303:  # ZATCA has clearance switched off: report it instead
			status, data = _call(env, "/invoices/reporting/single", body, auth=auth,
			                     headers={"Clearance-Status": "0"})
	else:
		status, data = _call(env, "/invoices/reporting/single", body, auth=auth,
		                     headers={"Clearance-Status": "0"})

	values = {"submit_attempts": int(rec.submit_attempts or 0) + 1,
	          "submitted_on": now_datetime(),
	          "zatca_response": json.dumps({"http": status, **data},
	                                       ensure_ascii=False, indent=1)[:60000]}
	if status in (200, 202) and data.get("clearanceStatus") == "CLEARED":
		values["status"] = "Cleared"
		if data.get("clearedInvoice"):
			cleared = base64.b64decode(data["clearedInvoice"]).decode("utf-8")
			values["xml"] = cleared
			values["qr"] = _qr_of(cleared) or rec.qr
	elif status in (200, 202) and data.get("reportingStatus") == "REPORTED":
		values["status"] = "Reported"
	elif status == 400:
		values["status"] = "Rejected"
		frappe.log_error(f"ZATCA rejected {rec.document_type} {rec.invoice_number}",
		                 "; ".join(_messages(data))[:2000])
	# anything else (network, 401, 429, 5xx) stays Signed and is retried
	frappe.db.set_value(RECORD, rec.name, values, update_modified=False)
	return values.get("status", "Signed")


def submit_pending():
	"""Scheduler (every 15 minutes): send what is still waiting, oldest first
	per property, so ZATCA sees each chain in order."""
	pending = frappe.get_all(RECORD, filters={
		"status": "Signed", "submit_attempts": ["<", MAX_ATTEMPTS]},
		fields=["name"], order_by="property asc, icv asc", limit=500)
	for row in pending:
		try:
			submit(row.name)
			frappe.db.commit()
		except Exception:
			frappe.db.rollback()
			frappe.log_error(f"ZATCA send failed for {row.name}")


def certificate_reminders():
	"""Daily: a certificate that runs out in 30 days is a note in the
	settings, so the hotel takes a new OTP in time."""
	soon = date.today() + timedelta(days=30)
	for s in frappe.get_all(SETTINGS, filters={
			"onboarding_status": "Production CSID", "csid_valid_until": ["<=", soon]},
			fields=["name", "csid_valid_until"]):
		frappe.db.set_value(SETTINGS, s.name, "onboarding_message",
		                    f"The ZATCA certificate runs out on {s.csid_valid_until}: "
		                    "take a new OTP from the FATOORA portal and connect again.",
		                    update_modified=False)
