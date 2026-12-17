"""Claude through Anthropic's own Messages API, with prompt caching.

Zajil speaks OpenAI Chat Completions to every provider. Anthropic's
OpenAI-compatible endpoint works but caches nothing, so each tool round re-sent
the ~16k tokens of tools and instructions at full price. When the provider is
api.anthropic.com, assistant.py sends the same Chat Completions body here
instead; it goes out as a Messages request with two cache breakpoints:

  1. end of the system prompt - tools + instructions (render order is
     tools -> system -> messages), the same for a property all day;
  2. the last block of the conversation (top-level automatic caching) - so the
     next tool round of the same question reads everything before it.

Caching changes the price, never the answer: the model sees the same bytes.
Replies come back in Chat Completions shape (a response-like object), so the
callers, the usage meter and the SSE stream code are unchanged.
"""

import json
from urllib.parse import urlparse

HOST = "api.anthropic.com"
MAX_TOKENS = 4096
CACHE = {"type": "ephemeral"}


def is_anthropic(base_url: str | None) -> bool:
	"""Claude's own API, and the SDK is installed (else the compatible
	endpoint is used, as before)."""
	if urlparse(base_url or "").hostname != HOST:
		return False
	try:
		import anthropic  # noqa: F401
	except ImportError:
		return False
	return True


def _client(headers: dict, timeout: float):
	import anthropic

	key = (headers.get("Authorization") or "").removeprefix("Bearer ").strip()
	return anthropic.Anthropic(api_key=key, timeout=timeout, max_retries=1)


def _text(content) -> str:
	if isinstance(content, list):
		return "".join(p.get("text", "") for p in content if isinstance(p, dict))
	return content or ""


def to_messages_request(body: dict) -> dict:
	"""Chat Completions body -> Messages API arguments."""
	system, messages = [], []

	def add(role, blocks):
		if messages and messages[-1]["role"] == role:
			messages[-1]["content"].extend(blocks)
		else:
			messages.append({"role": role, "content": blocks})

	for m in body.get("messages") or []:
		role = m.get("role")
		if role == "system":
			system.append(_text(m.get("content")))
		elif role == "tool":
			add("user", [{"type": "tool_result", "tool_use_id": m["tool_call_id"],
			              "content": _text(m.get("content")) or "{}"}])
		elif role == "assistant":
			blocks = []
			if _text(m.get("content")).strip():
				blocks.append({"type": "text", "text": _text(m.get("content"))})
			for c in m.get("tool_calls") or []:
				try:
					args = json.loads(c["function"].get("arguments") or "{}")
				except ValueError:
					args = {}
				blocks.append({"type": "tool_use", "id": c["id"],
				               "name": c["function"]["name"], "input": args})
			if blocks:
				add("assistant", blocks)
		else:
			text = _text(m.get("content"))
			if text.strip():
				add("user", [{"type": "text", "text": text}])

	req = {
		"model": body.get("model"),
		"max_tokens": body.get("max_tokens") or MAX_TOKENS,
		"messages": messages,
		# Zajil answers from tool data; it runs without extended thinking, as it
		# did through the compatible endpoint
		"thinking": {"type": "between_tools"},
		"cache_control": CACHE,  # breakpoint 2: the end of the conversation
	}
	if system:
		# breakpoint 1: tools + system
		req["system"] = [{"type": "text", "text": "\n\n".join(system), "cache_control": CACHE}]
	tools = body.get("tools") or []
	if tools:
		req["tools"] = [{
			"name": t["function"]["name"],
			"description": t["function"].get("description") or "",
			"input_schema": t["function"].get("parameters") or {"type": "object", "properties": {}},
		} for t in tools]
		if body.get("tool_choice") == "none":
			req["tool_choice"] = {"type": "none"}
	return req


def usage_of(u) -> dict:
	"""Anthropic usage -> Chat Completions usage, as the meter reads it.
	A cache write costs 1.25x an input token, so it is counted that way."""
	read = int(getattr(u, "cache_read_input_tokens", 0) or 0)
	written = int(getattr(u, "cache_creation_input_tokens", 0) or 0)
	fresh = int(getattr(u, "input_tokens", 0) or 0)
	return {
		"prompt_tokens": fresh + read + round(written * 1.25),
		"completion_tokens": int(getattr(u, "output_tokens", 0) or 0),
		"prompt_tokens_details": {"cached_tokens": read},
		"cache_creation_input_tokens": written,
	}


def to_chat_completion(msg) -> dict:
	text, calls = [], []
	for b in msg.content:
		if b.type == "text":
			text.append(b.text)
		elif b.type == "tool_use":
			calls.append({"id": b.id, "type": "function", "function": {
				"name": b.name, "arguments": json.dumps(b.input, ensure_ascii=False)}})
	message = {"role": "assistant", "content": "".join(text)}
	if calls:
		message["tool_calls"] = calls
	return {"choices": [{"message": message, "finish_reason": msg.stop_reason}],
	        "usage": usage_of(msg.usage), "model": msg.model}


class Response:
	"""Just enough of requests.Response for assistant.py."""

	def __init__(self, status_code: int, data: dict | None = None, text: str = "",
	             lines=None):
		self.status_code = status_code
		self._data = data or {}
		self.text = text or (json.dumps(data) if data else "")
		self._lines = lines

	def json(self):
		return self._data

	def iter_lines(self):
		return self._lines or iter(())


def _error(e) -> Response:
	import anthropic

	if isinstance(e, anthropic.APIStatusError):
		return Response(e.status_code, text=getattr(e.response, "text", "") or str(e))
	return Response(502, text=str(e)[:300])


def post(headers: dict, body: dict, *, timeout: float = 60, stream: bool = False) -> Response:
	import anthropic

	req = to_messages_request(body)
	client = _client(headers, timeout)
	if not stream:
		try:
			return Response(200, to_chat_completion(client.messages.create(**req)))
		except anthropic.AnthropicError as e:
			return _error(e)

	# streamed answer: Chat Completions SSE lines, as the callers parse them
	try:
		ctx = client.messages.stream(**req)
		s = ctx.__enter__()
	except anthropic.AnthropicError as e:
		return _error(e)

	def lines():
		try:
			for text in s.text_stream:
				yield ("data: " + json.dumps({"choices": [{"delta": {"content": text}}]})).encode()
			yield b"data: [DONE]"
		finally:
			ctx.__exit__(None, None, None)

	return Response(200, lines=lines())
