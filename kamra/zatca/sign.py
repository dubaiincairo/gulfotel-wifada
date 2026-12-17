"""ZATCA Phase 2 cryptographic stamp: EGS keys, the CSR, and XAdES signing.

Pure functions (no Frappe), so they are tested on their own and against the
ZATCA sandbox. The layout of the signature block and the way its hashes are
taken follow ZATCA's "Electronic Invoice Security Features Implementation
Standards" and the public reference implementation zatca-xml-js
(MIT, (c) 2022 Wesam Alzahir), checked against the ZATCA compliance API.

    key_pem = new_private_key()
    csr_b64 = csr(key_pem, ...)                      # sent with the OTP
    signed_xml, qr = sign(unsigned_xml, cert_b64, key_pem)
"""

import base64
import hashlib
from datetime import datetime, timezone

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID, ObjectIdentifier
from lxml import etree

from kamra.zatca import ubl

# certificate template per environment (CSR extension 1.3.6.1.4.1.311.20.2)
TEMPLATE = {"Sandbox": "TSTZATCA-Code-Signing",
            "Simulation": "PREZATCA-Code-Signing",
            "Production": "ZATCA-Code-Signing"}

DS = "http://www.w3.org/2000/09/xmldsig#"
XADES = "http://uri.etsi.org/01903/v1.3.2#"
SIG_NS = {
	"sig": "urn:oasis:names:specification:ubl:schema:xsd:CommonSignatureComponents-2",
	"sac": "urn:oasis:names:specification:ubl:schema:xsd:SignatureAggregateComponents-2",
	"sbc": "urn:oasis:names:specification:ubl:schema:xsd:SignatureBasicComponents-2",
}


# ── keys and CSR ─────────────────────────────────────────────────────────

def new_private_key() -> str:
	"""A fresh secp256k1 key (ZATCA's curve), PEM."""
	key = ec.generate_private_key(ec.SECP256K1())
	return key.private_bytes(serialization.Encoding.PEM,
	                         serialization.PrivateFormat.TraditionalOpenSSL,
	                         serialization.NoEncryption()).decode("ascii")


def _key(key_pem: str):
	return serialization.load_pem_private_key(key_pem.encode("ascii"), None)


def _der_string(tag: int, value: str) -> bytes:
	raw = value.encode("utf-8")
	assert len(raw) < 128
	return bytes([tag, len(raw)]) + raw


def csr(key_pem: str, *, environment: str, common_name: str, serial: str,
        vat: str, org_name: str, branch: str, address: str, industry: str,
        invoice_types: str = "1100") -> str:
	"""The EGS unit's certificate signing request, base64 of its PEM (what
	the compliance API takes). serial is "1-<solution>|2-<model>|3-<id>";
	invoice_types is TSCZ: standard, simplified, then two reserved digits."""
	dir_name = x509.Name([
		x509.NameAttribute(NameOID.SURNAME, serial),
		x509.NameAttribute(NameOID.USER_ID, vat),
		x509.NameAttribute(NameOID.TITLE, invoice_types),
		x509.NameAttribute(ObjectIdentifier("2.5.4.26"), address),
		x509.NameAttribute(NameOID.BUSINESS_CATEGORY, industry),
	])
	req = (x509.CertificateSigningRequestBuilder()
	       .subject_name(x509.Name([
	           x509.NameAttribute(NameOID.COUNTRY_NAME, "SA"),
	           x509.NameAttribute(NameOID.ORGANIZATIONAL_UNIT_NAME, branch),
	           x509.NameAttribute(NameOID.ORGANIZATION_NAME, org_name),
	           x509.NameAttribute(NameOID.COMMON_NAME, common_name),
	       ]))
	       .add_extension(x509.UnrecognizedExtension(
	           ObjectIdentifier("1.3.6.1.4.1.311.20.2"),
	           _der_string(0x13, TEMPLATE[environment])), critical=False)
	       .add_extension(x509.SubjectAlternativeName(
	           [x509.DirectoryName(dir_name)]), critical=False)
	       .sign(_key(key_pem), hashes.SHA256()))
	pem = req.public_bytes(serialization.Encoding.PEM)
	return base64.b64encode(pem).decode("ascii")


# ── certificate details the signature states ────────────────────────────

def certificate(cert_b64: str) -> x509.Certificate:
	"""cert_b64 is the certificate body (base64 of its DER), as ZATCA's
	binarySecurityToken decodes to."""
	return x509.load_der_x509_certificate(base64.b64decode(cert_b64))


def _cert_info(cert_b64: str) -> dict:
	cert = certificate(cert_b64)
	issuer = ", ".join(attr.rfc4514_string()
	                   for rdn in reversed(cert.issuer.rdns) for attr in rdn)
	return {
		# base64 of the hex SHA-256 of the base64 text, as ZATCA states it
		"hash": base64.b64encode(hashlib.sha256(cert_b64.encode("ascii"))
		                         .hexdigest().encode("ascii")).decode("ascii"),
		"issuer": issuer,
		"serial": str(cert.serial_number),
		"public_key": cert.public_key().public_bytes(
			serialization.Encoding.DER,
			serialization.PublicFormat.SubjectPublicKeyInfo),
		"signature": cert.signature,
	}


# ── signing ──────────────────────────────────────────────────────────────

def _tlv(tag: int, raw: bytes) -> bytes:
	if len(raw) > 255:
		raw = raw[:255]
	return bytes([tag, len(raw)]) + raw


def phase2_qr(root, invoice_hash: str, signature: str, info: dict) -> str:
	"""QR tags 1-9 read from the invoice itself (BR-KSA-27). Tag 9, the
	certificate's own signature, is only for simplified invoices."""
	n = {k: v for k, v in ubl.NS.items() if k}

	def text(path):
		return (root.xpath(path, namespaces=n) or [""])[0]
	sup = "cac:AccountingSupplierParty/cac:Party/"
	stamp = f"{text('cbc:IssueDate/text()')}T{text('cbc:IssueTime/text()')}"
	kind = text("cbc:InvoiceTypeCode/@name")
	tags = [
		text(sup + "cac:PartyLegalEntity/cbc:RegistrationName/text()").encode("utf-8"),
		text(sup + "cac:PartyTaxScheme/cbc:CompanyID/text()").encode("utf-8"),
		stamp.encode("ascii"),
		text("cac:LegalMonetaryTotal/cbc:TaxInclusiveAmount/text()").encode("ascii"),
		text("cac:TaxTotal[1]/cbc:TaxAmount/text()").encode("ascii"),
		invoice_hash.encode("ascii"),
		signature.encode("ascii"),
		info["public_key"],
	]
	if kind.startswith("02"):
		tags.append(info["signature"])
	return base64.b64encode(b"".join(
		_tlv(i, v) for i, v in enumerate(tags, 1))).decode("ascii")


def _signed_properties(info: dict, signing_time: str, *, for_digest: bool) -> str:
	# The digest is taken over this exact text; inside the document the same
	# element inherits the ds namespace instead of declaring it each time.
	ds = f' xmlns:ds="{DS}"' if for_digest else ""
	end = "/>" if for_digest else "></ds:DigestMethod>"
	return (
		f'<xades:SignedProperties xmlns:xades="{XADES}" Id="xadesSignedProperties">'
		'<xades:SignedSignatureProperties>'
		f'<xades:SigningTime>{signing_time}</xades:SigningTime>'
		'<xades:SigningCertificate><xades:Cert><xades:CertDigest>'
		f'<ds:DigestMethod{ds} Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"{end}'
		f'<ds:DigestValue{ds}>{info["hash"]}</ds:DigestValue>'
		'</xades:CertDigest><xades:IssuerSerial>'
		f'<ds:X509IssuerName{ds}>{_esc(info["issuer"])}</ds:X509IssuerName>'
		f'<ds:X509SerialNumber{ds}>{info["serial"]}</ds:X509SerialNumber>'
		'</xades:IssuerSerial></xades:Cert></xades:SigningCertificate>'
		'</xades:SignedSignatureProperties></xades:SignedProperties>')


def _esc(s: str) -> str:
	return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def _extension(invoice_hash, props_hash, signature, cert_b64, props) -> str:
	xp = "http://www.w3.org/TR/1999/REC-xpath-19991116"
	c14n11 = "http://www.w3.org/2006/12/xml-c14n11"
	sha = "http://www.w3.org/2001/04/xmlenc#sha256"
	transforms = "".join(
		f'<ds:Transform Algorithm="{xp}"><ds:XPath>{x}</ds:XPath></ds:Transform>'
		for x in ("not(//ancestor-or-self::ext:UBLExtensions)",
		          "not(//ancestor-or-self::cac:Signature)",
		          "not(//ancestor-or-self::cac:AdditionalDocumentReference[cbc:ID='QR'])"))
	return (
		f'<ext:UBLExtensions xmlns:ext="{ubl.NS["ext"]}"><ext:UBLExtension>'
		'<ext:ExtensionURI>urn:oasis:names:specification:ubl:dsig:enveloped:xades</ext:ExtensionURI>'
		'<ext:ExtensionContent>'
		f'<sig:UBLDocumentSignatures xmlns:sig="{SIG_NS["sig"]}" xmlns:sac="{SIG_NS["sac"]}" xmlns:sbc="{SIG_NS["sbc"]}">'
		'<sac:SignatureInformation>'
		'<cbc:ID>urn:oasis:names:specification:ubl:signature:1</cbc:ID>'
		'<sbc:ReferencedSignatureID>urn:oasis:names:specification:ubl:signature:Invoice</sbc:ReferencedSignatureID>'
		f'<ds:Signature xmlns:ds="{DS}" Id="signature">'
		'<ds:SignedInfo>'
		f'<ds:CanonicalizationMethod Algorithm="{c14n11}"/>'
		'<ds:SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha256"/>'
		'<ds:Reference Id="invoiceSignedData" URI="">'
		f'<ds:Transforms>{transforms}<ds:Transform Algorithm="{c14n11}"/></ds:Transforms>'
		f'<ds:DigestMethod Algorithm="{sha}"/>'
		f'<ds:DigestValue>{invoice_hash}</ds:DigestValue>'
		'</ds:Reference>'
		'<ds:Reference Type="http://www.w3.org/2000/09/xmldsig#SignatureProperties" URI="#xadesSignedProperties">'
		f'<ds:DigestMethod Algorithm="{sha}"/>'
		f'<ds:DigestValue>{props_hash}</ds:DigestValue>'
		'</ds:Reference>'
		'</ds:SignedInfo>'
		f'<ds:SignatureValue>{signature}</ds:SignatureValue>'
		f'<ds:KeyInfo><ds:X509Data><ds:X509Certificate>{cert_b64}</ds:X509Certificate></ds:X509Data></ds:KeyInfo>'
		f'<ds:Object><xades:QualifyingProperties xmlns:xades="{XADES}" Target="signature">{props}</xades:QualifyingProperties></ds:Object>'
		'</ds:Signature></sac:SignatureInformation></sig:UBLDocumentSignatures>'
		'</ext:ExtensionContent></ext:UBLExtension></ext:UBLExtensions>')


def sign(xml: str, cert_b64: str, key_pem: str,
         signing_time: datetime | None = None) -> tuple[str, str, str]:
	"""(signed_xml, invoice_hash, qr). The invoice keeps everything it
	states; the signature block goes first, the cac:Signature reference
	after the document references, and the QR is replaced by the Phase 2
	one. The hash is the same one the chain uses (it ignores all three)."""
	# compact: no whitespace nodes, so every party removing the three blocks
	# before hashing gets the same bytes
	root = etree.fromstring(xml.encode("utf-8"),
	                        etree.XMLParser(remove_blank_text=True))
	n = {k: v for k, v in ubl.NS.items() if k}
	for path in ("ext:UBLExtensions", "cac:Signature",
	             "cac:AdditionalDocumentReference[cbc:ID='QR']"):
		for node in root.xpath(path, namespaces=n):
			node.getparent().remove(node)
	invoice_hash = ubl.invoice_hash(etree.tostring(root, encoding="unicode"))
	info = _cert_info(cert_b64)
	signature = base64.b64encode(_key(key_pem).sign(
		base64.b64decode(invoice_hash), ec.ECDSA(hashes.SHA256()))).decode("ascii")
	qr = phase2_qr(root, invoice_hash, signature, info)
	when = (signing_time or datetime.now(timezone.utc)).strftime("%Y-%m-%dT%H:%M:%S")
	props_hash = base64.b64encode(hashlib.sha256(
		_signed_properties(info, when, for_digest=True).encode("utf-8"))
		.hexdigest().encode("ascii")).decode("ascii")
	ext = etree.fromstring(_extension(
		invoice_hash, props_hash, signature, cert_b64,
		_signed_properties(info, when, for_digest=False)).replace(
		"<ext:UBLExtensions ", f'<ext:UBLExtensions xmlns:cbc="{ubl.NS["cbc"]}" ', 1))
	root.insert(0, ext)
	# QR, then the signature reference, right after the last document reference
	refs = root.findall(ubl.CAC + "AdditionalDocumentReference")
	after = refs[-1] if refs else root.find(ubl.CBC + "DocumentCurrencyCode")
	qr_ref = etree.Element(ubl.CAC + "AdditionalDocumentReference")
	etree.SubElement(qr_ref, ubl.CBC + "ID").text = "QR"
	etree.SubElement(etree.SubElement(qr_ref, ubl.CAC + "Attachment"),
	                 ubl.CBC + "EmbeddedDocumentBinaryObject",
	                 mimeCode="text/plain").text = qr
	sig_ref = etree.Element(ubl.CAC + "Signature")
	etree.SubElement(sig_ref, ubl.CBC + "ID").text = "urn:oasis:names:specification:ubl:signature:Invoice"
	etree.SubElement(sig_ref, ubl.CBC + "SignatureMethod").text = \
		"urn:oasis:names:specification:ubl:dsig:enveloped:xades"
	after.addnext(qr_ref)
	qr_ref.addnext(sig_ref)
	signed = etree.tostring(root, xml_declaration=True, encoding="UTF-8").decode("utf-8")
	return signed, invoice_hash, qr
