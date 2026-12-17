"""Zajil on Claude: the Chat Completions body becomes a Messages request with
the cache breakpoints in place, and usage comes back in the shape the meter
reads (cache writes counted at 1.25x, reads as cached)."""

import unittest
from types import SimpleNamespace

from kamra import llm_anthropic as L

BODY = {
	"model": "claude-sonnet-5-5", "temperature": 0.2,
	"tools": [{"type": "function", "function": {
		"name": "find", "description": "d",
		"parameters": {"type": "object", "properties": {"q": {"type": "string"}}}}}],
	"messages": [
		{"role": "system", "content": "SYS"},
		{"role": "user", "content": "hi"},
		{"role": "assistant", "content": None, "tool_calls": [
			{"id": "t1", "type": "function", "function": {"name": "find", "arguments": '{"q": "x"}'}},
			{"id": "t2", "type": "function", "function": {"name": "find", "arguments": "{}"}}]},
		{"role": "tool", "tool_call_id": "t1", "content": '{"a": 1}'},
		{"role": "tool", "tool_call_id": "t2", "content": '{"b": 2}'},
	],
}


class TestLlmAnthropic(unittest.TestCase):
	def test_request_shape(self):
		req = L.to_messages_request(BODY)
		self.assertNotIn("temperature", req)
		self.assertEqual(req["system"][0]["cache_control"], {"type": "ephemeral"})
		self.assertEqual(req["cache_control"], {"type": "ephemeral"})
		self.assertEqual(req["tools"][0]["input_schema"]["properties"], {"q": {"type": "string"}})
		self.assertEqual([m["role"] for m in req["messages"]], ["user", "assistant", "user"])
		self.assertEqual([b["tool_use_id"] for b in req["messages"][2]["content"]], ["t1", "t2"])
		self.assertEqual(req["messages"][1]["content"][0]["input"], {"q": "x"})

	def test_final_answer_keeps_the_cached_prefix(self):
		req = L.to_messages_request({**BODY, "tool_choice": "none"})
		self.assertEqual(req["tool_choice"], {"type": "none"})
		self.assertEqual(len(req["tools"]), 1)

	def test_usage_for_the_meter(self):
		u = L.usage_of(SimpleNamespace(input_tokens=100, cache_read_input_tokens=1000,
		                               cache_creation_input_tokens=400, output_tokens=50))
		self.assertEqual(u["prompt_tokens"], 100 + 1000 + 500)
		self.assertEqual(u["prompt_tokens_details"]["cached_tokens"], 1000)
		self.assertEqual(u["completion_tokens"], 50)

	def test_only_anthropic_host(self):
		self.assertFalse(L.is_anthropic("https://api.openai.com/v1"))
