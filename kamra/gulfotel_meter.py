"""Gulfotel: the hotel's monthly AI allowance for Zajil (زَاجِل).

Every answer Zajil gets from the AI provider adds its token use to this month's total (site defaults
`gulfotel_ai_usage`, by month and model). The client portal (my.gulfotel.online) owns the allowance:
through kamra.gulfotel_sso.ai_meter it sends this site the month's budget in US dollars (plan
allowance + add-on packages), what the hotel already spent outside Wifada (هُدْهُد Hudhud in the
portal) and the price per million tokens of each model, and reads the usage back for its meter.

When the month's cost reaches the budget, Zajil answers with a short notice instead of calling the
provider, until the portal raises the budget (an add-on) or the month changes. A site the portal has
never metered (no budget stored) is not limited. Costs are estimates for the meter; the hard cap is
the spend limit on the hotel's own AI key.
"""

import json

import frappe

USAGE_KEY = "gulfotel_ai_usage"
BUDGET_KEY = "gulfotel_ai_budget"
KEEP_MONTHS = 13
# US dollars per million tokens: input, output, cached input. "*" is used for unknown models.
DEFAULT_PRICES = {
	"claude-sonnet-5-5": [2.0, 10.0, 0.1],
	"claude-opus-5-5": [4.0, 20.0, 0.2],
	"claude-haiku-5-5": [0.1, 0.5, 0.01],
	"*": [4.0, 20.0, 0.2],
}
# The streamed final answer reports no usage to the request: its output is counted at this estimate.
STREAM_OUTPUT_ESTIMATE = 400

NOTICE = {
	"ar": "انتهى رصيد زَاجِل لهذا الشهر. يمكن لمسؤول الفندق إضافة باقة من بوابة غلفوتيل my.gulfotel.online.",
	"en": "Zajil's AI allowance for this month is used up. A hotel admin can add a package in the Gulfotel portal, my.gulfotel.online.",
}


def month() -> str:
	return frappe.utils.nowdate()[:7]


def _load(key: str) -> dict:
	raw = frappe.db.get_default(key)
	if not raw:
		return {}
	try:
		val = json.loads(raw)
	except (TypeError, ValueError):
		return {}
	return val if isinstance(val, dict) else {}


def _save(key: str, val: dict) -> None:
	frappe.db.set_default(key, json.dumps(val, separators=(",", ":")))


def _prices(budget: dict | None = None) -> dict:
	out = dict(DEFAULT_PRICES)
	for model, p in ((budget or {}).get("prices") or {}).items():
		if isinstance(p, list) and len(p) == 3 and all(isinstance(x, (int, float)) for x in p):
			out[str(model)] = [float(x) for x in p]
	return out


def _price_for(model: str, prices: dict) -> list:
	if model in prices:
		return prices[model]
	hits = [k for k in prices if k != "*" and k in (model or "")]
	return prices[max(hits, key=len)] if hits else prices["*"]


def cost(by_model: dict, prices: dict) -> float:
	total = 0.0
	for model, u in (by_model or {}).items():
		p_in, p_out, p_cached = _price_for(model, prices)
		cached = int(u.get("cached", 0))
		fresh = max(int(u.get("in", 0)) - cached, 0)
		total += (fresh * p_in + cached * p_cached + int(u.get("out", 0)) * p_out) / 1_000_000
	return round(total, 6)


def record(model: str, usage: dict | None, *, estimated_out: int = 0) -> None:
	"""Add one provider answer's tokens (OpenAI-style `usage`) to this month. Never raises."""
	try:
		usage = usage or {}
		tokens_in = int(usage.get("prompt_tokens") or usage.get("input_tokens") or 0)
		tokens_out = int(usage.get("completion_tokens") or usage.get("output_tokens") or 0) + estimated_out
		cached = int(((usage.get("prompt_tokens_details") or {}).get("cached_tokens")) or 0)
		if not (tokens_in or tokens_out):
			return
		data = _load(USAGE_KEY)
		m = month()
		row = data.setdefault(m, {}).setdefault(model or "?", {"in": 0, "out": 0, "cached": 0, "calls": 0})
		row["in"] += tokens_in
		row["out"] += tokens_out
		row["cached"] += cached
		row["calls"] += 1
		for old in sorted(data)[:-KEEP_MONTHS]:
			data.pop(old, None)
		_save(USAGE_KEY, data)
	except Exception:
		frappe.log_error(title="Gulfotel AI meter: could not record usage")


def _budget_now(b: dict) -> tuple[float | None, float]:
	"""(budget USD or None for no limit, spend outside Wifada) for this month."""
	if not b:
		return None, 0.0
	if b.get("month") == month():
		return b.get("usd"), float(b.get("outside_usd") or 0)
	# a new month the portal has not sent yet: the plan's base allowance, nothing spent outside
	return b.get("base_usd"), 0.0


def summary() -> dict:
	b = _load(BUDGET_KEY)
	prices = _prices(b)
	m = month()
	by_model = _load(USAGE_KEY).get(m, {})
	budget, outside = _budget_now(b)
	used = cost(by_model, prices)
	return {
		"month": m,
		"zajil_usd": used,
		"outside_usd": outside,
		"budget_usd": budget,
		"over": budget is not None and used + outside >= float(budget),
		"models": by_model,
	}


def over_budget() -> bool:
	try:
		return bool(summary()["over"])
	except Exception:
		return False


def notice(lang: str | None = None) -> str:
	lang = (lang or getattr(frappe.local, "lang", None) or "en")[:2]
	return NOTICE["ar" if lang == "ar" else "en"]


def set_budget(b: dict) -> None:
	"""Store the portal's budget: {month, usd, base_usd, outside_usd, prices}. Bad values are ignored."""
	def num(v):
		return float(v) if isinstance(v, (int, float)) and v >= 0 else None

	m = b.get("month")
	if not (isinstance(m, str) and len(m) == 7 and m[4] == "-"):
		return
	clean = {
		"month": m,
		"usd": num(b.get("usd")),
		"base_usd": num(b.get("base_usd")),
		"outside_usd": num(b.get("outside_usd")) or 0.0,
		"prices": {k: v for k, v in _prices(b).items() if k in (b.get("prices") or {})},
	}
	_save(BUDGET_KEY, clean)
