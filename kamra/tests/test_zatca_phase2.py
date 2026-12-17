"""ZATCA Phase 2 stamp, offline: the signature verifies with the certificate's
key, the hash is the chain's hash, the QR carries 9 tags on a simplified
invoice and 8 on a standard one, and the CSR states the EGS unit.
(The same signer passed ZATCA's sandbox compliance API for all six document
types; that check needs the network and an OTP, so it is not run here.)"""

import base64
import unittest
from datetime import datetime

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID
from lxml import etree

from kamra.zatca import sign, ubl

SELLER = {"name": "Test Hotel", "vat": "399999999900003", "crn": "1010010000",
          "street": "King Fahd Road", "building": "1234", "district": "Olaya",
          "city": "Riyadh", "postal": "12345", "country": "SA"}


def _cert(key_pem):
	key = serialization.load_pem_private_key(key_pem.encode(), None)
	name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "test")])
	cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name)
	        .public_key(key.public_key()).serial_number(4242)
	        .not_valid_before(datetime(2026, 1, 1)).not_valid_after(datetime(2028, 1, 1))
	        .sign(key, hashes.SHA256()))
	return base64.b64encode(cert.public_bytes(serialization.Encoding.DER)).decode(), key


def _invoice(kind):
	return {"number": "INV-1", "uuid": "8e6000cf-1a98-4174-b3e7-b5d5954bc10d", "icv": 3,
	        "pih": ubl.FIRST_PIH, "issue_dt": datetime(2026, 12, 17, 10, 0, 0),
	        "kind": kind, "type": "Invoice", "currency": "SAR", "seller": SELLER,
	        "buyer": {"name": "Buyer Co", "vat": "399999999800003"} if kind == "Standard" else None,
	        "payment_means": "10", "qr": "cGhhc2UxCg==",
	        "lines": [{"name": "Room night", "qty": 1, "net": 100, "rate": 15}]}


def _tags(qr):
	raw, out, i = base64.b64decode(qr), {}, 0
	while i < len(raw):
		out[raw[i]] = raw[i + 2:i + 2 + raw[i + 1]]
		i += 2 + raw[i + 1]
	return out


class TestZatcaPhase2(unittest.TestCase):
	def setUp(self):
		self.key_pem = sign.new_private_key()
		self.cert_b64, self.key = _cert(self.key_pem)

	def test_signature_verifies_and_hash_is_the_chain_hash(self):
		xml, _t = ubl.build(_invoice("Simplified"))
		signed, digest, qr = sign.sign(xml, self.cert_b64, self.key_pem)
		root = etree.fromstring(signed.encode())
		value = root.xpath("//ds:SignatureValue/text()", namespaces={"ds": sign.DS})[0]
		self.key.public_key().verify(base64.b64decode(value), base64.b64decode(digest),
		                             ec.ECDSA(hashes.SHA256()))
		self.assertEqual(ubl.invoice_hash(signed), digest)
		# the signature block is first, and the old Phase 1 QR is gone
		self.assertTrue(root[0].tag.endswith("UBLExtensions"))
		qrs = root.xpath("cac:AdditionalDocumentReference[cbc:ID='QR']",
		                 namespaces={k: v for k, v in ubl.NS.items() if k})
		self.assertEqual(len(qrs), 1)

	def test_qr_tags(self):
		for kind, count in (("Simplified", 9), ("Standard", 8)):
			xml, t = ubl.build(_invoice(kind))
			_s, digest, qr = sign.sign(xml, self.cert_b64, self.key_pem)
			tags = _tags(qr)
			self.assertEqual(sorted(tags), list(range(1, count + 1)), kind)
			self.assertEqual(tags[1].decode(), "Test Hotel")
			self.assertEqual(tags[4].decode(), f"{t['tax_inclusive']:.2f}")
			self.assertEqual(tags[6].decode(), digest)

	def test_csr_states_the_unit(self):
		csr_pem = base64.b64decode(sign.csr(
			self.key_pem, environment="Sandbox", common_name="Wifada-1",
			serial="1-Wifada|2-PMS|3-abc", vat="399999999900003",
			org_name="Test Hotel", branch="Main", address="1234 King Fahd, Riyadh",
			industry="Hospitality"))
		req = x509.load_pem_x509_csr(csr_pem)
		self.assertTrue(req.is_signature_valid)
		san = req.extensions.get_extension_for_class(x509.SubjectAlternativeName).value
		dn = san.get_values_for_type(x509.DirectoryName)[0]
		self.assertEqual(dn.get_attributes_for_oid(NameOID.USER_ID)[0].value, "399999999900003")
		self.assertEqual(dn.get_attributes_for_oid(NameOID.TITLE)[0].value, "1100")
