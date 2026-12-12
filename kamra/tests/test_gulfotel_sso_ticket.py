# Copyright (c) 2026, Gulfotel and contributors
# For license information, please see license.txt

"""Pure tests of the Gulfotel portal ticket checks (no Frappe, no bench):

    python -I -m pytest kamra/tests/test_gulfotel_sso_ticket.py

The keys below are obviously fake and exist only in this file."""

import base64
import json
import time

import jwt
import pytest

from kamra.gulfotel_sso_ticket import (
	CONFIRM_HEADERS,
	MAX_LIFE_SECONDS,
	TARGETS,
	TicketError,
	confirm_page,
	load_keys,
	nonce_matches,
	normalize_origin,
	target_path,
	verify_ticket,
)

FAKE_KEY = "fake-test-key-not-a-secret-0123456789abcdef"
OTHER_FAKE_KEY = "another-fake-test-key-not-a-secret-987654321"
KEYS = {"k1": FAKE_KEY}
ISS = "https://my.gulfotel.test"
AUD = "https://pms.gulfotel.test"
NOW = 1_800_000_000


def claims(**over):
	base = {
		"iss": ISS,
		"aud": AUD,
		"sub": "frontdesk@hotel.test",
		"jti": "0b6f1c9e-5d0a-4f43-9d55-1f2c3a4b5c6d",
		"iat": NOW,
		"nbf": NOW,
		"exp": NOW + 20,
		"act": "enter",
		"to": "assistant",
		"co": "company-uuid",
		"pu": "portal-user-uuid",
		"ps": "portal-session-uuid",
	}
	base.update(over)
	return {k: v for k, v in base.items() if v is not None}


def mint(payload=None, key=FAKE_KEY, kid="k1", alg="HS256"):
	return jwt.encode(payload or claims(), key, algorithm=alg, headers={"kid": kid})


def verify(token, act="enter", aud=AUD, now=NOW, keys=None):
	return verify_ticket(
		token, keys=KEYS if keys is None else keys, issuer=ISS, audience=aud, act=act, now=now
	)


def code_of(token, **kw):
	with pytest.raises(TicketError) as exc:
		verify(token, **kw)
	return exc.value.code


def b64(obj) -> str:
	return base64.urlsafe_b64encode(json.dumps(obj).encode()).rstrip(b"=").decode()


def test_valid_ticket_returns_claims():
	got = verify(mint())
	assert got["sub"] == "frontdesk@hotel.test"
	assert got["to"] == "assistant"


def test_wall_clock_ticket_is_valid_now():
	now = int(time.time())
	token = mint(claims(iat=now, nbf=now, exp=now + 20))
	assert verify(token, now=time.time())["act"] == "enter"


def test_expired_ticket_rejected():
	# minted with exp = iat + 20, used 30 s later (test plan T-7)
	assert code_of(mint(), now=NOW + 30) == "expired"


def test_leeway_is_small():
	assert verify(mint(), now=NOW + 24)["sub"]
	assert code_of(mint(), now=NOW + 26) == "expired"


def test_ticket_from_the_future_rejected():
	assert code_of(mint(), now=NOW - 30) == "early"


def test_life_over_20_seconds_rejected():
	assert MAX_LIFE_SECONDS == 20
	assert verify(mint(claims(exp=NOW + 20)))["sub"]
	assert code_of(mint(claims(exp=NOW + 600))) == "life"
	assert code_of(mint(claims(exp=NOW + 60))) == "life"
	assert code_of(mint(claims(exp=NOW + 21))) == "life"
	assert code_of(mint(claims(exp=NOW))) == "life"


def test_wrong_audience_rejected():
	assert code_of(mint(claims(aud="https://other-client.pms.gulfotel.test"))) == "aud"
	assert code_of(mint(claims(aud="pms.gulfotel.test"))) == "aud"


def test_list_audience_containing_ours_rejected():
	assert code_of(mint(claims(aud=[AUD, "https://evil.test"]))) == "aud"


def test_wrong_issuer_rejected():
	assert code_of(mint(claims(iss="https://evil.test"))) == "iss"


def test_tampered_subject_rejected():
	token = mint()
	head, _payload, sig = token.split(".")
	forged = f"{head}.{b64(claims(sub='admin@hotel.test'))}.{sig}"
	assert code_of(forged) == "signature"


def test_wrong_key_rejected():
	assert code_of(mint(key=OTHER_FAKE_KEY)) == "signature"


def test_alg_none_rejected():
	token = f"{b64({'alg': 'none', 'typ': 'JWT', 'kid': 'k1'})}.{b64(claims())}."
	assert code_of(token) == "alg"


def test_other_algorithms_rejected():
	assert code_of(mint(alg="HS512")) == "alg"
	assert code_of(mint(alg="HS384")) == "alg"


def test_unknown_or_missing_kid_rejected():
	assert code_of(mint(kid="k9")) == "kid"
	token = jwt.encode(claims(), FAKE_KEY, algorithm="HS256")
	assert code_of(token) == "kid"


def test_crit_header_rejected():
	token = jwt.encode(claims(), FAKE_KEY, algorithm="HS256", headers={"kid": "k1", "crit": ["exp"]})
	assert code_of(token) in {"header", "malformed"}


def test_missing_claims_rejected():
	for name in ("jti", "sub", "exp", "iat", "act", "iss", "aud"):
		assert code_of(mint(claims(**{name: None}))) in {"claims", "aud", "iss"}, name


def test_wrong_action_rejected():
	assert code_of(mint(claims(act="revoke"))) == "act"
	assert code_of(mint(claims(act="enter")), act="revoke", aud=AUD + "#revoke") == "aud"


def test_revoke_ticket_needs_revoke_audience_and_action():
	token = mint(claims(act="revoke", aud=AUD + "#revoke"))
	assert verify(token, act="revoke", aud=AUD + "#revoke")["act"] == "revoke"
	assert code_of(token) == "aud"  # cannot be used as an enter ticket


def test_bad_jti_or_subject_rejected():
	assert code_of(mint(claims(jti="short"))) == "jti"
	assert code_of(mint(claims(jti="has spaces in it, oh no!"))) == "jti"
	assert code_of(mint(claims(sub="  "))) == "sub"
	assert code_of(mint(claims(sub="x" * 141))) == "sub"


def test_non_integer_times_rejected():
	assert code_of(mint(claims(iat=float(NOW)))) == "claims"
	assert code_of(mint(claims(exp=True))) == "claims"


def test_malformed_tokens_rejected():
	for token in (None, "", "abc", "a.b", "a.b.c.d", 123, "x" * 5000 + ".a.b"):
		assert code_of(token) in {"malformed", "alg"}


def test_missing_config_fails_closed():
	assert code_of(mint(), keys={}) == "config"
	with pytest.raises(TicketError):
		verify_ticket(mint(), keys=KEYS, issuer="", audience=AUD, act="enter", now=NOW)
	with pytest.raises(TicketError):
		verify_ticket(mint(), keys=KEYS, issuer=ISS, audience=AUD, act="provision", now=NOW)


def test_load_keys():
	assert load_keys({"k1": FAKE_KEY}) == {"k1": FAKE_KEY}
	assert load_keys(json.dumps({"k1": FAKE_KEY, "k2": OTHER_FAKE_KEY})) == {
		"k1": FAKE_KEY,
		"k2": OTHER_FAKE_KEY,
	}
	assert load_keys({"k1": "too-short"}) == {}
	assert load_keys("not json") == {}
	assert load_keys(None) == {}
	assert load_keys(["k1", FAKE_KEY]) == {}
	assert load_keys({"bad kid!": FAKE_KEY}) == {}


def test_key_rotation_accepts_both_kids():
	keys = {"k1": FAKE_KEY, "k2": OTHER_FAKE_KEY}
	assert verify(mint(key=OTHER_FAKE_KEY, kid="k2"), keys=keys)["sub"]
	assert verify(mint(key=FAKE_KEY, kid="k1"), keys=keys)["sub"]
	assert code_of(mint(key=FAKE_KEY, kid="k2"), keys=keys) == "signature"


def test_targets_are_a_fixed_map():
	assert target_path("assistant") == "/assistant"
	assert target_path("reservations") == "/reservations"
	assert target_path("calendar") == "/calendar"
	assert target_path("home") == ""
	for bad in ("https://evil.example", "//evil", "/assistant", "../x", None, 7, ["assistant"]):
		assert target_path(bad) == "", bad
	assert all(v == "" or (v.startswith("/") and not v.startswith("//")) for v in TARGETS.values())


def test_normalize_origin():
	assert normalize_origin("https://PMS.Example.com:443/x?y") == "https://pms.example.com"
	assert normalize_origin(" https://pms.example.com ") == "https://pms.example.com"
	assert normalize_origin("https://pms.example.com:8443") == "https://pms.example.com:8443"
	for bad in ("http://pms.example.com", "https://user:pw@pms.example.com", "pms.example.com", "", None, 7):
		assert normalize_origin(bad) is None, bad
	assert normalize_origin("https://pms.example.com:99999") is None


def test_nonce_matches():
	assert nonce_matches("abc123", "abc123")
	assert not nonce_matches("abc123", "abc124")
	assert not nonce_matches("", "")
	assert not nonce_matches(None, "abc")
	assert not nonce_matches("abc", None)


def test_confirm_page_escapes_and_posts_back():
	page = confirm_page(
		name='<script>alert("x")</script>',
		ticket='a"b<c',
		nonce="n0nce",
		action="/api/method/kamra.gulfotel_sso.enter",
		csrf_token="csrf-1",
		cancel_url="https://my.gulfotel.test/",
	)
	assert "<script>" not in page and "&lt;script&gt;" in page
	assert 'value="a&quot;b&lt;c"' in page
	assert '<form method="post" action="/api/method/kamra.gulfotel_sso.enter">' in page
	assert 'name="n" value="n0nce"' in page and 'name="csrf_token" value="csrf-1"' in page
	assert 'lang="ar" dir="rtl"' in page and "المتابعة باسم" in page
	english = confirm_page(name="Sara", ticket="t", nonce="n", action="/x", english=True)
	assert 'lang="en"' in english and "Continue as Sara" in english and "csrf_token" not in english


def test_confirm_headers():
	assert CONFIRM_HEADERS["Cache-Control"] == "no-store"
	assert CONFIRM_HEADERS["Referrer-Policy"] == "no-referrer"
	assert "frame-ancestors 'none'" in CONFIRM_HEADERS["Content-Security-Policy"]
	assert "form-action 'self'" in CONFIRM_HEADERS["Content-Security-Policy"]
