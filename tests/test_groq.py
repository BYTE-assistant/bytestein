"""Groq brain: tool routing, confirmations, schema self-correction and rate-limit handling (Groq is simulated)."""
import asyncio
import json

import httpx
import pytest

from server import config
from server.groq_brain import GroqAgent, select_groups, _sources

DEVICE = {"timeZone": "Asia/Beirut", "isoTime": "2026-12-28T16:10:00", "voiceOnly": True}


def reply(content="", calls=None, executed=None):
    msg = {"role": "assistant", "content": content}
    if calls:
        msg["tool_calls"] = [{"id": f"call_{i}", "type": "function", "function": {"name": n, "arguments": json.dumps(a)}} for i, (n, a) in enumerate(calls)]
    if executed:
        msg["executed_tools"] = executed
    return {"choices": [{"index": 0, "message": msg, "finish_reason": "tool_calls" if calls else "stop"}]}


def make_agent(script):
    seen = []

    def handler(req):
        body = json.loads(req.content)
        seen.append(body)
        status, payload, headers = script(body, len(seen))
        return httpx.Response(status, json=payload, headers=headers or {})

    a = GroqAgent()
    a.http = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    return a, seen


def tool_names(body):
    return {t["function"]["name"] for t in body["tools"] if t["type"] == "function"}


def test_routing_sends_only_relevant_tools():
    assert "office" in select_groups("make me a presentation", True)
    assert "email" in select_groups("summarize my emails", True)
    assert select_groups("hello there", True) == {"core"}
    assert "cards" in select_groups("hello", False)


def test_presentation_flow_and_request_shape():
    def script(body, n):
        if n == 1:
            return 200, reply(calls=[("create_presentation", {"title": "Moon", "slides": [{"layout": "bullets", "title": "Facts", "bullets": ["a"]}]})]), None
        return 200, reply("Ha ha ha! Your presentation is ready, Mahdi Sir."), None

    a, seen = make_agent(script)
    out = asyncio.run(a.chat("make me a presentation about the moon", DEVICE))
    assert out["files"] and out["files"][0]["type"] == "pptx"
    assert (config.FILES_DIR / out["files"][0]["path"]).exists()
    b = seen[0]
    assert b["model"] == config.GROQ_CHAT_MODEL and {"type": "browser_search"} in b["tools"]
    assert "create_presentation" in tool_names(b) and "send_email" not in tool_names(b) and "show_card" not in tool_names(b)
    assert "All Might" in b["messages"][0]["content"] and "Mahdi Sir" in b["messages"][0]["content"]
    assert seen[1]["messages"][-1]["role"] == "tool"


def test_delete_needs_confirmation():
    target = config.FILES_DIR / "Notes" / "groq_delete.txt"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text("x")

    def script(body, n):
        last = body["messages"][-1]
        if last["role"] == "user" and "delete" in last["content"] and "CONFIRMED" not in last["content"]:
            return 200, reply(calls=[("delete_file", {"path": "Notes/groq_delete.txt"})]), None
        return 200, reply("Done, Mahdi Sir."), None

    a, _ = make_agent(script)
    out = asyncio.run(a.chat("delete the file Notes/groq_delete.txt", DEVICE))
    assert out["pending"] and target.exists()
    asyncio.run(a.resolve_confirmation(out["pending"][0]["id"], True, DEVICE))
    assert not target.exists()


def test_schema_rejection_is_fed_back_and_fixed():
    def script(body, n):
        if n == 1:
            return 400, {"error": {"message": "parameters for tool create_presentation did not match schema", "code": "tool_use_failed"}}, None
        if n == 2:
            assert "rejected" in body["messages"][-1]["content"]
            return 200, reply("Fixed it, Mahdi Sir."), None
        raise AssertionError("too many calls")

    a, seen = make_agent(script)
    assert asyncio.run(a.chat("make a presentation", DEVICE))["reply"] == "Fixed it, Mahdi Sir."


def test_short_rate_limit_waits_then_succeeds(monkeypatch):
    async def no_sleep(s):
        return None
    monkeypatch.setattr(asyncio, "sleep", no_sleep)

    def script(body, n):
        if n == 1:
            return 429, {"error": {"message": "rate limit"}}, {"retry-after": "3"}
        return 200, reply("Here I am, Mahdi Sir."), None

    a, _ = make_agent(script)
    assert asyncio.run(a.chat("hello", DEVICE))["reply"] == "Here I am, Mahdi Sir."


def test_long_rate_limit_is_reported_and_history_rolled_back():
    a, _ = make_agent(lambda body, n: (429, {"error": {"message": "rate limit"}}, {"retry-after": "55"}))
    out = asyncio.run(a.chat("hello", DEVICE))
    assert "usage limit" in out["reply"] and a.messages == []


def test_sources_come_from_opened_pages_and_markers_are_removed():
    executed = [{"type": "browser_search", "output": "L0:\nL1: URL: https://exa.ai/search?q=x\nL2: # Search Results"},
                {"type": "browser_search", "output": "L0: \nL1: URL:\nL2: https://www.example.com/story\nL3: Big Story Title\nL4: text"}]
    assert _sources(executed) == [{"title": "Big Story Title", "url": "https://www.example.com/story"}]
    a, _ = make_agent(lambda body, n: (200, reply("Top story is X【2†L9-L16】.", executed=executed), None))
    out = asyncio.run(a.chat("search the web for news", DEVICE))
    assert out["reply"] == "Top story is X." and out["sources"][0]["url"] == "https://www.example.com/story"


def test_camera_photo_goes_to_the_vision_model_once():
    a, seen = make_agent(lambda body, n: (200, reply("<think>a desk</think>A laptop on a wooden desk, Mahdi Sir."), None))
    out = asyncio.run(a.chat("what is in front of me", DEVICE, images=["AAAA"]))
    assert len(seen) == 1 and seen[0]["model"] == config.GROQ_VISION_MODEL
    parts = seen[0]["messages"][-1]["content"]
    assert parts[1]["image_url"]["url"] == "data:image/jpeg;base64,AAAA" and parts[0]["text"] == "what is in front of me"
    assert out["reply"] == "A laptop on a wooden desk, Mahdi Sir."  # reasoning tags are never spoken
    # the photo itself is not kept in the conversation, only the words
    assert "AAAA" not in json.dumps(a.messages) and a.messages[-1]["content"] == out["reply"]
