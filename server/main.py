"""BYTESTEIN server: serves the WebXR client and the authenticated API."""
from __future__ import annotations

import datetime as dt

import hmac
import secrets
import time
import logging
import mimetypes

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import agent as agent_mod
from . import briefing, config, files, memory, office, services, storage, usage, voice
from .integrations import canva, google, microsoft, oauth, web

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("bytestein")
if config.BRAIN == "groq":
    from .groq_brain import GroqAgent
    AGENT = GroqAgent()
else:
    AGENT = agent_mod.AGENT

app = FastAPI(title="BYTESTEIN", docs_url=None, redoc_url=None)
mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("text/javascript", ".js")

OPEN_PATHS = ("/api/ping",)


def _key_ok(given: str) -> bool:
    return bool(config.ACCESS_KEY) and hmac.compare_digest(given or "", config.ACCESS_KEY)


_PROXY_HEADERS = ("x-forwarded-for", "forwarded", "cf-connecting-ip", "x-real-ip")


def _is_direct_local(request: Request) -> bool:
    """Without a pairing key only this machine may call the API. A request relayed by a local tunnel or
    reverse proxy (cloudflared, nginx) arrives from 127.0.0.1 too, so any forwarding header counts as remote."""
    if any(h in request.headers for h in _PROXY_HEADERS):
        return False
    return bool(request.client) and request.client.host in ("127.0.0.1", "::1", "testclient")


@app.middleware("http")
async def auth(request: Request, call_next):
    path = request.url.path
    if path.startswith("/api/") and path not in OPEN_PATHS:
        given = request.headers.get("x-bytestein-key", "")
        if config.ACCESS_KEY:
            if not _key_ok(given):
                return JSONResponse({"error": "unauthorized", "detail": "Pairing key required."}, status_code=401)
        elif not _is_direct_local(request):
            return JSONResponse({"error": "unauthorized", "detail": "Set BYTESTEIN_ACCESS_KEY in .env to allow remote devices."}, status_code=401)
    resp = await call_next(request)
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["Referrer-Policy"] = "no-referrer"
    resp.headers["Permissions-Policy"] = "microphone=(self), camera=(self), geolocation=(self), xr-spatial-tracking=(self)"
    return resp


@app.exception_handler(oauth.NotConnected)
async def not_connected(_: Request, e: oauth.NotConnected):
    return JSONResponse({"error": "not_connected", "provider": e.provider, "detail": str(e)}, status_code=409)


@app.exception_handler(files.FileError)
async def file_error(_: Request, e: files.FileError):
    return JSONResponse({"error": "file", "detail": str(e)}, status_code=400)


# ------------------------------------------------------------------ models

class ChatIn(BaseModel):
    text: str
    device: dict = {}
    image: str | None = None  # base64 JPEG from the passthrough camera


class ConfirmIn(BaseModel):
    id: str
    approve: bool
    device: dict = {}


class DeviceIn(BaseModel):
    device: dict = {}


class TTSIn(BaseModel):
    text: str


class MoveIn(BaseModel):
    source: str
    destination: str


class PathIn(BaseModel):
    path: str


class SettingsIn(BaseModel):
    tts_voice_id: str | None = None
    tts_provider: str | None = None


# ------------------------------------------------------------------ core

@app.get("/api/ping")
async def ping():
    return {"ok": True, "name": "BYTESTEIN", "pairing": bool(config.ACCESS_KEY)}


@app.get("/api/capabilities")
async def capabilities():
    caps = config.capabilities()
    caps["tts"] = {**caps["tts"], **voice.tts_settings()}
    caps["tts"]["ready"] = caps["tts"]["provider"] == "browser" or bool(
        {"openai": config.OPENAI_API_KEY, "fish": config.FISH_API_KEY}.get(caps["tts"]["provider"]))
    caps["integrations"] = integrations_state()
    return caps


@app.post("/api/chat")
async def chat(body: ChatIn):
    images = [body.image.split(",", 1)[-1]] if body.image else None
    return await AGENT.chat(body.text, body.device, images)


@app.post("/api/confirm")
async def confirm(body: ConfirmIn):
    return await AGENT.resolve_confirmation(body.id, body.approve, body.device)


@app.post("/api/briefing")
async def morning(body: DeviceIn):
    data = await briefing.gather(body.device)
    text = briefing.plain(data, config.USER_TITLE)
    if text:  # nothing personal connected: a factual briefing, no AI call needed
        now = dt.datetime.now(dt.timezone.utc).isoformat()
        AGENT.transcript += [{"role": "user", "text": "Good morning, Byte.", "ts": now}, {"role": "assistant", "text": text, "ts": now}]
        return {"data": data, "reply": text, "actions": [], "cards": [], "pending": [], "files": [], "sources": []}
    extra = "<briefing_data>\n" + office.to_json(data) + "\n</briefing_data>"
    result = await AGENT.chat("Good morning, Byte.", body.device, extra_context=extra + "\n" + briefing.BRIEFING_INSTRUCTION.format(title=config.USER_TITLE))
    return {"data": data, **result}


@app.get("/api/conversation")
async def conversation():
    return {"transcript": AGENT.transcript[-100:]}


@app.delete("/api/conversation")
async def clear_conversation():
    AGENT.reset()
    return {"cleared": True}


# ------------------------------------------------------------------ voice

@app.post("/api/stt")
async def stt(audio: UploadFile = File(...), language: str = Form("")):
    data = await audio.read()
    if len(data) > 15_000_000:
        raise HTTPException(413, "Audio too long.")
    try:
        text = await voice.transcribe(data, audio.filename or "speech.wav", language)
    except voice.VoiceError as e:
        return JSONResponse({"error": "stt", "detail": str(e)}, status_code=503)
    return {"text": text, "noise": voice.is_noise(text)}


# Streaming speech. The headset's audio player can't send the pairing-key header, so an authorised request
# first gets a one-time ticket (valid 60 s, single use, unguessable), and the player fetches /tts/<ticket>.
_TTS_TICKETS: dict[str, tuple[str, float]] = {}


@app.post("/api/tts/ticket")
async def tts_ticket(body: TTSIn):
    if voice.tts_settings()["provider"] == "browser":
        return {"browser": True}
    now = time.monotonic()
    for k, (_, exp) in list(_TTS_TICKETS.items()):
        if exp < now:
            _TTS_TICKETS.pop(k, None)
    if len(_TTS_TICKETS) > 200:
        raise HTTPException(429, "Too many pending speech requests.")
    token = secrets.token_urlsafe(24)
    _TTS_TICKETS[token] = (body.text, now + 60)
    return {"url": f"/tts/{token}"}


@app.get("/tts/{token}")
async def tts_stream(token: str):
    item = _TTS_TICKETS.pop(token, None)
    if not item or item[1] < time.monotonic():
        raise HTTPException(404, "Unknown or expired speech ticket.")
    try:
        opened = await voice.open_stream(item[0])
        if opened:
            gen, mime = opened
            return StreamingResponse(gen, media_type=mime, headers={"Cache-Control": "no-store"})
        audio, mime = await voice.synthesize(item[0])
    except voice.VoiceError as e:
        return JSONResponse({"error": "tts", "detail": str(e)}, status_code=503)
    return Response(content=audio, media_type=mime, headers={"Cache-Control": "no-store"})


@app.post("/api/tts")
async def tts(body: TTSIn):
    try:
        audio, mime = await voice.synthesize(body.text)
    except voice.VoiceError as e:
        if str(e) == "browser":
            return Response(status_code=204, headers={"X-TTS": "browser"})
        return JSONResponse({"error": "tts", "detail": str(e)}, status_code=503)
    return Response(content=audio, media_type=mime, headers={"Cache-Control": "no-store"})


# ------------------------------------------------------------------ live data

@app.get("/api/messages/summary")
async def messages_summary():
    return await services.unread_summary()


@app.get("/api/messages/list")
async def messages_list(limit: int = 20):
    if not services.mail_providers():
        raise oauth.NotConnected("Gmail/Outlook")
    return await services.search_mail("in:inbox", unread_only=True, max_results=min(limit, 40))


@app.get("/api/location/reverse")
async def reverse(lat: float, lon: float):
    try:
        label = await web.reverse_geocode(lat, lon)
    except Exception as e:
        return JSONResponse({"error": "geocode", "detail": str(e)[:200]}, status_code=502)
    storage.settings.update(lambda s: s.__setitem__("location_label", label))
    return {"label": label}


@app.get("/api/usage")
async def ai_usage():
    """What the AI provider reports is left of its limits (from its own response headers)."""
    return usage.snapshot()


@app.get("/api/weather")
async def weather(lat: float, lon: float):
    return await web.weather(lat, lon)


@app.get("/api/reminders/due")
async def reminders_due():
    return {"due": memory.due_reminders()}


@app.get("/api/reminders")
async def reminders_list():
    return {"items": memory.list_reminders()}


# ------------------------------------------------------------------ files

@app.get("/api/files")
async def files_list(path: str = ""):
    return {"path": path, "items": files.list_dir(path)}


@app.get("/api/files/search")
async def files_search(q: str):
    return {"items": files.search(q)}


@app.get("/api/files/recent")
async def files_recent():
    return {"items": files.recent()}


@app.get("/api/files/preview")
async def files_preview(path: str):
    p = files.resolve(path)
    if not p.is_file():
        raise HTTPException(404)
    return {**files.info(p), **office.outline(p)}


@app.get("/api/files/download")
async def files_download(path: str, inline: bool = False):
    p = files.resolve(path)
    if not p.is_file():
        raise HTTPException(404)
    return FileResponse(p, media_type=office.MIME.get(p.suffix.lower(), "application/octet-stream"), filename=p.name,
                        content_disposition_type="inline" if inline else "attachment")


@app.post("/api/files/upload")
async def files_upload(file: UploadFile = File(...), folder: str = Form("Uploads")):
    data = await file.read()
    if len(data) > 100_000_000:
        raise HTTPException(413, "File too large (100 MB max).")
    return files.save_bytes(folder, file.filename or "upload.bin", data)


@app.post("/api/files/move")
async def files_move(body: MoveIn):
    return files.move(body.source, body.destination)


@app.post("/api/files/mkdir")
async def files_mkdir(body: PathIn):
    return files.mkdir(body.path)


@app.post("/api/files/delete")
async def files_delete(body: PathIn):
    # The UI asks the user to confirm before calling this endpoint.
    return files.delete(body.path)


# ------------------------------------------------------------------ browser

@app.get("/api/web/read")
async def web_read(url: str):
    try:
        return await web.read_page(url)
    except ValueError as e:
        raise HTTPException(400, str(e))
    except Exception as e:
        return JSONResponse({"error": "fetch", "detail": f"Could not load the page: {e}"[:300]}, status_code=502)


@app.get("/api/web/search")
async def web_search(q: str):
    if config.BRAVE_API_KEY:
        return {"provider": "brave", "results": await web.brave_search(q)}
    if config.BRAIN == "groq":
        if not config.GROQ_API_KEY:
            raise HTTPException(503, "Search needs BRAVE_API_KEY or GROQ_API_KEY.")
        return {"provider": "groq_browser_search", "results": await AGENT.search(q)}
    if not config.ANTHROPIC_API_KEY:
        raise HTTPException(503, "Search needs BRAVE_API_KEY or ANTHROPIC_API_KEY.")
    # Use Claude's web search tool and read the result blocks directly (titles/urls come from the search index, not the model).
    resp = await AGENT.client.messages.create(
        model=config.CLAUDE_MODEL, max_tokens=2000, output_config={"effort": "low"},
        tools=[{"type": "web_search_20260318", "name": "web_search", "max_uses": 1}],
        messages=[{"role": "user", "content": f"Search the web for: {q}\nRun exactly one search, then reply 'done'."}],
    )
    results = []
    for b in resp.content:
        if b.type == "web_search_tool_result" and isinstance(b.content, list):
            for r in b.content:
                results.append({"title": r.title, "url": r.url, "snippet": getattr(r, "page_age", "") or ""})
    return {"provider": "claude_web_search", "results": results}


# ------------------------------------------------------------------ memory & settings

@app.get("/api/memory")
async def memory_list():
    return {"items": memory.all_items()}


@app.delete("/api/memory/{item_id}")
async def memory_delete(item_id: str):
    return {"deleted": memory.forget(item_id=item_id)}


@app.delete("/api/memory")
async def memory_clear():
    memory.forget_all()
    return {"cleared": True}


@app.get("/api/settings")
async def settings_get():
    return {**storage.settings.load(), "tts": voice.tts_settings()}


@app.post("/api/settings")
async def settings_set(body: SettingsIn):
    def upd(s):
        if body.tts_voice_id is not None:
            s["tts_voice_id"] = body.tts_voice_id.strip()
        if body.tts_provider is not None:
            if body.tts_provider not in ("", "fish", "openai", "browser"):
                raise HTTPException(400, "Unknown TTS provider")
            s["tts_provider"] = body.tts_provider
    storage.settings.update(upd)
    return await settings_get()


# ------------------------------------------------------------------ integrations / OAuth

def integrations_state() -> dict:
    return {
        "google": {"configured": oauth.GOOGLE.configured, "connected": google.connected(), "label": "Google (Gmail, Calendar, Tasks, Drive)"},
        "microsoft": {"configured": oauth.MICROSOFT.configured, "connected": microsoft.connected(), "label": "Microsoft 365 (Outlook, Calendar, To Do, OneDrive)"},
        "canva": {"configured": oauth.CANVA.configured, "connected": canva.connected(), "label": "Canva"},
    }


@app.get("/api/integrations")
async def integrations():
    return integrations_state()


@app.post("/api/integrations/{provider}/disconnect")
async def integration_disconnect(provider: str):
    if provider not in oauth.PROVIDERS:
        raise HTTPException(404)
    oauth.disconnect(provider)
    return integrations_state()


@app.get("/api/oauth/{provider}/url")
async def oauth_url(provider: str):
    """Authenticated: returns the provider's consent URL, which the headset opens in a browser tab."""
    p = oauth.PROVIDERS.get(provider)
    if not p:
        raise HTTPException(404)
    try:
        return {"url": oauth.authorization_url(p)}
    except oauth.NotConfigured as e:
        return JSONResponse({"error": "not_configured", "detail": str(e)}, status_code=400)


@app.get("/oauth/{provider}/callback")
async def oauth_callback(provider: str, state: str = "", code: str = "", error: str = ""):
    p = oauth.PROVIDERS.get(provider)
    if not p:
        raise HTTPException(404)
    if error:
        return HTMLResponse(_page("Connection cancelled", f"{provider}: {error}"), status_code=400)
    try:
        await oauth.complete(p, state, code)
    except Exception as e:
        log.warning("oauth callback failed: %s", e)
        return HTMLResponse(_page("Connection failed", str(e)), status_code=400)
    return HTMLResponse(_page("Connected", f"{provider.title()} is now connected to BYTESTEIN. You can close this tab and return to the headset view.", ok=True))


def _page(title: str, msg: str, ok: bool = False) -> str:
    from html import escape
    return f"""<!doctype html><meta name=viewport content="width=device-width"><title>BYTESTEIN · {escape(title)}</title>
<body style="margin:0;height:100vh;display:grid;place-items:center;background:#15171c;color:#eee;font:16px system-ui">
<div style="padding:32px 40px;border:1px solid #ffffff44;border-radius:24px;background:#ffffff10;max-width:520px">
<h2 style="letter-spacing:.2em;margin:0 0 12px">BYTESTEIN</h2><h3 style="margin:0 0 8px;color:{'#7ee2a8' if ok else '#f3a0a0'}">{escape(title)}</h3>
<p style="opacity:.8">{escape(msg)}</p><p><a style="color:#9cc3ff" href="/">Return to BYTESTEIN</a></p></div>
<script>if(window.opener){{try{{window.opener.postMessage({{bytestein:'oauth-done'}},'*')}}catch(e){{}}}}</script>"""


# ------------------------------------------------------------------ static client

app.mount("/", StaticFiles(directory=config.PUBLIC_DIR, html=True), name="public")


def run():
    import uvicorn
    if not config.ACCESS_KEY:
        log.warning("BYTESTEIN_ACCESS_KEY is not set: only this computer can use the API. Set it to pair the headset.")
    kw = {}
    if config.SSL_CERT and config.SSL_KEY:
        kw = {"ssl_certfile": config.SSL_CERT, "ssl_keyfile": config.SSL_KEY}
    uvicorn.run("server.main:app", host=config.HOST, port=config.PORT, proxy_headers=True, forwarded_allow_ips="127.0.0.1", **kw)


if __name__ == "__main__":
    run()
