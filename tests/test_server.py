"""Server tests. The Claude API is replaced by a scripted mock transport so the real SDK and tool loop run end to end."""
import io
import json
import os
import sys
import tempfile
from pathlib import Path

os.environ["BYTESTEIN_DATA_DIR"] = tempfile.mkdtemp(prefix="bytestein-test-")
os.environ["BYTESTEIN_ACCESS_KEY"] = "test-pairing-key"
os.environ["ANTHROPIC_API_KEY"] = "sk-test"
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import anthropic  # noqa: E402
import httpx  # noqa: E402
import httpx2  # noqa: E402  (the anthropic SDK's HTTP layer)
import jsonschema  # noqa: E402
import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from server import agent as agent_mod  # noqa: E402
from server import config, main, tools  # noqa: E402

H = {"X-Bytestein-Key": "test-pairing-key"}
DEVICE = {"timeZone": "Asia/Beirut", "tzOffsetMinutes": 120, "battery": {"percent": 80, "charging": False},
          "location": {"lat": 33.89, "lon": 35.5, "label": "Beirut, Lebanon"}}
REQUESTS: list[dict] = []


def msg(content, stop="end_turn"):
    return {"id": "msg_test", "type": "message", "role": "assistant", "model": config.CLAUDE_MODEL, "content": content,
            "stop_reason": stop, "stop_sequence": None, "usage": {"input_tokens": 10, "output_tokens": 10}}


def last_user_text(body):
    for m in reversed(body["messages"]):
        if m["role"] == "user":
            for b in m["content"] if isinstance(m["content"], list) else [{"type": "text", "text": m["content"]}]:
                if b.get("type") == "text":
                    return b["text"]
                if b.get("type") == "tool_result":
                    return "__tool_result__:" + (b["content"] if isinstance(b["content"], str) else json.dumps(b["content"]))
    return ""


def script(body):
    """Very small 'model': decides on tool calls from the latest user turn."""
    t = last_user_text(body)
    if t.startswith("__tool_result__:"):
        res = t.split(":", 1)[1]
        if "awaiting_user_confirmation" in res:
            return msg([{"type": "text", "text": "Shall I go ahead, Mahdi Sir? Say confirm."}])
        if "pptx" in res:
            return msg([{"type": "text", "text": "Your presentation is ready, Mahdi Sir. It's in Files."}])
        return msg([{"type": "text", "text": "Done, Mahdi Sir."}])
    if "presentation" in t:
        return msg([{"type": "tool_use", "id": "toolu_1", "name": "create_presentation", "input": {
            "title": "Mock Deck", "theme": "ivory", "slides": [{"layout": "bullets", "title": "Point", "bullets": ["a", "b"]},
                                                             {"layout": "chart", "title": "Chart", "chart": {"type": "pie", "categories": ["x", "y"], "series": [{"name": "s", "values": [1, 2]}]}}]}}], "tool_use")
    if "delete the file" in t:
        return msg([{"type": "tool_use", "id": "toolu_2", "name": "delete_file", "input": {"path": "Notes/delete_me.txt"}}], "tool_use")
    if "emails" in t:
        return msg([{"type": "tool_use", "id": "toolu_3", "name": "search_email", "input": {"unread_only": True}}], "tool_use")
    if "dark mode" in t:
        return msg([{"type": "tool_use", "id": "toolu_4", "name": "ui_action", "input": {"action": "theme_dark"}}], "tool_use")
    if "CONFIRMED" in t or "DECLINED" in t:
        return msg([{"type": "text", "text": "It's done, Mahdi Sir." if "CONFIRMED" in t else "Understood, I've cancelled it."}])
    if "Good morning" in t:
        assert "<briefing_data>" in t
        return msg([{"type": "text", "text": "You have a clear schedule today."}])
    return msg([{"type": "text", "text": "Certainly, Mahdi Sir."}])


def handler(request):
    body = json.loads(request.content)
    REQUESTS.append({"url": str(request.url), "headers": dict(request.headers), "body": body})
    return httpx2.Response(200, json=script(body))


@pytest.fixture(autouse=True)
def mock_claude():
    REQUESTS.clear()
    agent_mod.AGENT.client = anthropic.AsyncAnthropic(api_key="sk-test", base_url="https://api.anthropic.test",
                                                      http_client=httpx2.AsyncClient(transport=httpx2.MockTransport(handler)))
    agent_mod.AGENT.reset()
    yield


client = TestClient(main.app)


# ---------------------------------------------------------------- security

def test_auth_required():
    assert client.get("/api/capabilities").status_code == 401
    assert client.get("/api/capabilities", headers={"X-Bytestein-Key": "wrong"}).status_code == 401
    assert client.get("/api/capabilities", headers=H).status_code == 200
    assert client.get("/api/ping").status_code == 200
    # key in the URL is not accepted (it would leak into history/logs)
    assert client.get("/api/capabilities?k=test-pairing-key").status_code == 401


def test_no_key_mode_rejects_proxied_requests(monkeypatch):
    monkeypatch.setattr(config, "ACCESS_KEY", "")
    assert client.get("/api/capabilities").status_code == 200  # direct local call
    for h in ({"X-Forwarded-For": "127.0.0.1"}, {"CF-Connecting-IP": "1.2.3.4"}, {"Forwarded": "for=127.0.0.1"}):
        assert client.get("/api/capabilities", headers=h).status_code == 401


def test_capabilities_leak_no_secrets():
    raw = client.get("/api/capabilities", headers=H).text
    assert "sk-test" not in raw and "test-pairing-key" not in raw


def test_path_traversal_blocked():
    r = client.get("/api/files/download?path=../../etc/passwd", headers=H)
    assert r.status_code == 400
    r = client.get("/api/files?path=../", headers=H)
    assert r.status_code == 400


def test_ssrf_blocked():
    r = client.get("/api/web/read?url=http://127.0.0.1:8443/api/ping", headers=H)
    assert r.status_code == 400
    r = client.get("/api/web/read?url=http://169.254.169.254/latest/meta-data", headers=H)
    assert r.status_code == 400


# ---------------------------------------------------------------- tool schemas

def test_tool_schemas_valid():
    names = set()
    for t in tools.TOOLS:
        jsonschema.Draft202012Validator.check_schema(t["input_schema"])
        assert t["name"] not in names
        names.add(t["name"])
        assert len(t["description"]) > 10
    assert {"send_email", "delete_calendar_event", "delete_file"} <= tools.NEEDS_CONFIRMATION


# ---------------------------------------------------------------- AI loop

def test_chat_creates_real_pptx():
    r = client.post("/api/chat", headers=H, json={"text": "Byte, make me a presentation: x was 1 and y was 2", "device": DEVICE})
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["reply"].startswith("Your presentation is ready, Mahdi Sir")
    assert d["files"] and d["files"][0]["type"] == "pptx"
    p = config.FILES_DIR / d["files"][0]["path"]
    from pptx import Presentation
    assert len(Presentation(p).slides) == 3
    # request shape sent to Claude
    first = REQUESTS[0]
    assert first["body"]["model"] == config.CLAUDE_MODEL
    assert first["body"]["output_config"]["effort"] == config.CLAUDE_EFFORT
    assert "Mahdi Sir" in first["body"]["system"][0]["text"]
    assert any(t.get("type") == "web_search_20260318" for t in first["body"]["tools"])
    assert "server-side-fallback-2026-07-01" in first["headers"].get("anthropic-beta", "")
    assert "<device_context>" in first["body"]["messages"][0]["content"][-1]["text"]
    # tool loop: second request carries the tool result, appended (history not edited)
    second = REQUESTS[1]["body"]["messages"]
    assert second[1]["role"] == "assistant" and second[2]["content"][0]["type"] == "tool_result"
    assert REQUESTS[1]["body"]["messages"][:2] == REQUESTS[0]["body"]["messages"] + [second[1]]


def test_sensitive_action_requires_confirmation():
    target = config.FILES_DIR / "Notes" / "delete_me.txt"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text("hello")
    d = client.post("/api/chat", headers=H, json={"text": "please delete the file", "device": DEVICE}).json()
    assert d["pending"] and target.exists(), "file must NOT be deleted before confirmation"
    cid = d["pending"][0]["id"]
    # decline keeps the file
    d2 = client.post("/api/confirm", headers=H, json={"id": cid, "approve": False, "device": DEVICE}).json()
    assert target.exists() and "cancel" in d2["reply"].lower()
    # ask again and approve
    d = client.post("/api/chat", headers=H, json={"text": "please delete the file", "device": DEVICE}).json()
    cid = d["pending"][0]["id"]
    d3 = client.post("/api/confirm", headers=H, json={"id": cid, "approve": True, "device": DEVICE}).json()
    assert not target.exists() and "done" in d3["reply"].lower()
    # a used confirmation id cannot be replayed
    d4 = client.post("/api/confirm", headers=H, json={"id": cid, "approve": True, "device": DEVICE}).json()
    assert "already been handled" in d4["reply"]


def test_unconnected_service_reports_honestly():
    client.post("/api/chat", headers=H, json={"text": "summarize my emails", "device": DEVICE})
    tool_result = REQUESTS[1]["body"]["messages"][-1]["content"][0]["content"]
    assert "not connected" in tool_result.lower() and "needs_setup" in tool_result


def test_ui_action_returned():
    d = client.post("/api/chat", headers=H, json={"text": "switch to dark mode", "device": DEVICE}).json()
    assert {"action": "theme_dark"} in d["actions"]


def test_briefing_uses_only_real_sources(monkeypatch):
    from server.integrations import web

    async def fake_weather(lat, lon):  # Open-Meteo is unreachable from the test sandbox
        return {"source": "test", "current": {"temperature": 20, "feelsLike": 19, "condition": "Clear sky"}, "daily": []}

    monkeypatch.setattr(web, "weather", fake_weather)
    d = client.post("/api/briefing", headers=H, json={"device": DEVICE}).json()
    data = d["data"]
    assert "calendar" not in data and "importantEmails" not in data  # not connected => left out, never presented as empty
    assert {"calendar", "email", "tasks"} <= set(data["notConnected"])
    assert data["weather"]["current"]["condition"] == "Clear sky"


def test_no_api_key_message(monkeypatch):
    monkeypatch.setattr(config, "ANTHROPIC_API_KEY", "")
    d = client.post("/api/chat", headers=H, json={"text": "hi", "device": DEVICE}).json()
    assert d["error"] == "no_api_key" and "ANTHROPIC_API_KEY" in d["reply"]


# ---------------------------------------------------------------- files, memory, reminders, settings, voice

def test_files_crud():
    up = client.post("/api/files/upload", headers=H, files={"file": ("notes.txt", b"Quarterly notes: revenue up.")}, data={"folder": "Uploads"}).json()
    assert up["path"] == "Uploads/notes.txt"
    assert "revenue up" in client.get("/api/files/preview?path=Uploads/notes.txt", headers=H).json()["preview"]
    assert client.get("/api/files/download?path=Uploads/notes.txt", headers=H).content == b"Quarterly notes: revenue up."
    client.post("/api/files/mkdir", headers=H, json={"path": "Archive"})
    mv = client.post("/api/files/move", headers=H, json={"source": "Uploads/notes.txt", "destination": "Archive"}).json()
    assert mv["path"] == "Archive/notes.txt"
    assert any(i["name"] == "notes.txt" for i in client.get("/api/files/search?q=notes", headers=H).json()["items"])
    client.post("/api/files/delete", headers=H, json={"path": "Archive/notes.txt"})
    assert client.get("/api/files/preview?path=Archive/notes.txt", headers=H).status_code == 404


def test_memory_and_reminders():
    from server import memory
    m = memory.remember("Prefers concise briefings", "preference")
    assert any(i["id"] == m["id"] for i in client.get("/api/memory", headers=H).json()["items"])
    client.delete(f"/api/memory/{m['id']}", headers=H)
    assert all(i["id"] != m["id"] for i in client.get("/api/memory", headers=H).json()["items"])
    memory.add_reminder("Call the bank", "2000-01-01T09:00:00+02:00")
    due = client.get("/api/reminders/due", headers=H).json()["due"]
    assert due and due[0]["text"] == "Call the bank"
    assert not client.get("/api/reminders/due", headers=H).json()["due"], "delivered once"
    with pytest.raises(ValueError):
        memory.add_reminder("x", "2030-01-01T09:00:00")  # naive time rejected


def test_settings_voice_id():
    s = client.post("/api/settings", headers=H, json={"tts_voice_id": "abc123", "tts_provider": "fish"}).json()
    assert s["tts"] == {"provider": "fish", "voice": "abc123"}
    assert client.post("/api/settings", headers=H, json={"tts_provider": "bogus"}).status_code == 400


def test_tts_provider_states(monkeypatch):
    client.post("/api/settings", headers=H, json={"tts_provider": "browser"})
    assert client.post("/api/tts", headers=H, json={"text": "Hello"}).status_code == 204
    client.post("/api/settings", headers=H, json={"tts_provider": "fish"})
    monkeypatch.setattr(config, "FISH_API_KEY", "")
    r = client.post("/api/tts", headers=H, json={"text": "Hello"})
    assert r.status_code == 503 and "FISH_API_KEY" in r.json()["detail"]


def test_fish_tts_request_shape(monkeypatch):
    """Verifies the exact request sent to Fish Audio (no network)."""
    from server import voice
    seen = {}

    class FakeClient:
        def __init__(self, *a, **k): pass
        async def __aenter__(self): return self
        async def __aexit__(self, *a): pass
        async def post(self, url, json=None, headers=None, **k):
            seen.update(url=url, json=json, headers=headers)
            return httpx.Response(200, content=b"ID3fake-mp3", request=httpx.Request("POST", url))

    monkeypatch.setattr(config, "FISH_API_KEY", "fish-key")
    monkeypatch.setattr(voice.httpx, "AsyncClient", FakeClient)
    client.post("/api/settings", headers=H, json={"tts_provider": "fish", "tts_voice_id": "voice-ref-1"})
    r = client.post("/api/tts", headers=H, json={"text": "**Good morning**, Mahdi Sir. See https://x.y"})
    assert r.status_code == 200 and r.content == b"ID3fake-mp3"
    assert seen["url"] == "https://api.fish.audio/v1/tts"
    assert seen["headers"]["Authorization"] == "Bearer fish-key" and seen["headers"]["model"] == config.FISH_TTS_MODEL
    assert seen["json"]["reference_id"] == "voice-ref-1" and seen["json"]["format"] == "mp3"
    assert seen["json"]["text"] == "Good morning, Mahdi Sir. See the link"


def test_oauth_url_and_state():
    r = client.get("/api/oauth/google/url", headers=H)
    assert r.status_code == 400 and "GOOGLE_CLIENT_ID" in r.json()["detail"]  # not configured in tests
    r = client.get("/oauth/google/callback?state=forged&code=x")
    assert r.status_code == 400 and "state" in r.text.lower()


def test_static_client_served():
    r = client.get("/")
    assert r.status_code == 200 and "BYTESTEIN" in r.text
    assert client.get("/js/main.js").status_code == 200
    assert client.get("/vendor/three/three.module.js").status_code == 200


def test_hero_persona_and_voice_only_context():
    client.post("/api/chat", headers=H, json={"text": "hello", "device": {**DEVICE, "voiceOnly": True}})
    body = REQUESTS[0]["body"]
    system = body["system"][0]["text"]
    assert "All Might" in system and "Mahdi Sir" in system and "Never invent data" in system
    assert '"voiceOnly": true' in body["messages"][0]["content"][-1]["text"]


def test_plain_briefing_states_only_facts():
    from server import briefing
    wx = {"current": {"condition": "Light drizzle", "temperature": 15.3}, "daily": [{"max": 18.2, "precipProbability": 70}]}
    data = {"reminders": [{"text": "Call the dentist"}], "weather": wx, "battery": {"level": 0.12, "charging": False},
            "notConnected": ["calendar", "email", "tasks", "messages"], "unavailable": []}
    t = briefing.plain(data, "Mahdi Sir")
    assert "light drizzle and 15 degrees" in t and "70 percent" in t and "Call the dentist" in t and "12 percent" in t
    assert "calendar, email and tasks aren't connected" in t
    low = t.lower()
    assert "no appointments" not in low and "no emails" not in low and "no tasks" not in low  # never invents "nothing"
    assert briefing.plain({**data, "calendar": []}, "Mahdi Sir") is None  # a connected source: the AI writes the briefing
    no_wx = {k: v for k, v in data.items() if k != "weather"}
    assert "couldn't reach the weather" in briefing.plain(no_wx, "Mahdi Sir")


def test_charts_need_real_figures():
    """A deck with chart or stats slides is refused unless the user gave figures or a web search ran this turn."""
    import asyncio
    from server import tools
    deck = {"title": "Moon", "slides": [{"layout": "stats", "title": "Moon facts", "stats": [{"value": "99%", "label": "made up"}]}]}
    out = asyncio.run(tools.run("create_presentation", dict(deck), tools.Ctx(user_text="make me a deck about the moon")))
    assert isinstance(out, str) and "Never invent numbers" in out
    ok = asyncio.run(tools.run("create_presentation", dict(deck), tools.Ctx(user_text="about the moon", searched=True)))
    assert not isinstance(ok, str) and ok["path"].endswith(".pptx")


def test_ai_usage_reads_provider_headers():
    from server import usage
    usage.record("Groq", "m", {"x-ratelimit-limit-requests": "100", "x-ratelimit-remaining-requests": "57",
                               "x-ratelimit-limit-tokens": "8000", "x-ratelimit-remaining-tokens": "7908",
                               "x-ratelimit-reset-requests": "10h19m12s", "x-ratelimit-reset-tokens": "690ms"})
    s = client.get("/api/usage", headers=H).json()
    assert s["known"] and s["requestsLeft"] == 57 and s["requestsLimit"] == 100 and 37100 < s["requestsResetIn"] <= 37152


def test_chart_numbers_must_come_from_the_user():
    from server.tools import figures_from_user
    chart = [{"layout": "chart", "chart": {"series": [{"values": [30, 25, 20, 25]}]}}]
    assert not figures_from_user(chart, "Make me a PowerPoint about My Hero Academia with 5 slides.")  # "5 slides" isn't data
    assert figures_from_user(chart, "Quirk types: emitter 30, transformation 25, mutant 20, other 25")
    assert figures_from_user([{"layout": "stats", "stats": [{"value": "1,295"}]}], "my total is 1,295")


def test_headset_brain_matches_the_server():
    """public/js/brain-data.js (used when BYTESTEIN runs on the headset alone) must be regenerated after brain changes."""
    import json
    import pathlib
    import subprocess
    import sys
    path = pathlib.Path(__file__).resolve().parent.parent / "public" / "js" / "brain-data.js"
    before = path.read_text()
    subprocess.run([sys.executable, "-m", "scripts.export_brain"], cwd=path.parents[2], check=True, capture_output=True)
    assert path.read_text() == before, "run: python -m scripts.export_brain"
    data = json.loads(before.split("export default ", 1)[1].rstrip().rstrip(";"))
    assert "Mahdi Sir" in data["systemPrompt"] and {t["function"]["name"] for t in data["tools"]} >= {"create_presentation", "remember", "set_reminder"}
