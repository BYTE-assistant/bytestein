"""BYTESTEIN's brain on Groq (OpenAI-compatible chat API), using the same tools, confirmations,
memory and personality as the Claude brain. Web research uses Groq's built-in browser search."""
from __future__ import annotations

import asyncio
import datetime as dt
import json
import logging
import re

import httpx

from . import config, tools, usage
from .agent import PERSONALITY, SYSTEM_PROMPT, Agent
from .integrations import web

log = logging.getLogger("bytestein.groq")
URL = "https://api.groq.com/openai/v1/chat/completions"
_THINK = re.compile(r"<think>.*?</think>", re.S)


def _strip_think(text: str) -> str:
    """Some models write their reasoning between <think> tags; only the answer is spoken."""
    return _THINK.sub("", text).split("</think>")[-1]

GROQ_NOTES = """
# This brain
- Research: use the browser_search tool for anything current or factual you are not sure of, then answer from what you read. To read one specific web page the user names, use read_web_page.
- Tools named web_search, web_fetch and capture_camera_frame do not exist here. Questions about what is in front of the user are answered from a camera photo the app takes automatically; earlier answers about the view are in the conversation.
- Never write citation markers such as 【1†L5-L12】 in your replies.
- Sensitive actions (sending email, deleting files or events): call the tool straight away. The system pauses it and asks the user to confirm, so don't ask for permission in words first.
- Always give an answer. For prices, dates, scores, figures and anything recent, search first and answer from what you find; if you still aren't sure, give your best estimate and say it's an estimate. Never just leave the question unanswered.
- Create each requested file once. The title slide of a presentation is added automatically and is not counted in the user's slide count. Never create a second copy to adjust it; if the user wants changes, they will ask.
- Always check today's date in the device context before searching, so you look for current information.
"""

READ_PAGE_TOOL = {
    "type": "function",
    "function": {
        "name": "read_web_page",
        "description": "Fetch one public web page by URL and return its readable text and links.",
        "parameters": {"type": "object", "properties": {"url": {"type": "string", "description": "Full http(s) URL"}}, "required": ["url"]},
    },
}

_CITE = re.compile(r"【[^】]*】")
_URL_LINE = re.compile(r"URL:\s*(?:\n?L\d+:\s*)?(https?://\S+)")


# Groq's free plan allows few tokens per minute, so each request carries only the tools it needs.
GROUPS = {
    "core": {"ui_action", "remember", "forget", "set_reminder", "list_reminders", "delete_reminder", "get_weather"},
    "email": {"search_email", "read_email", "read_email_thread", "find_unanswered_emails", "read_email_attachment", "draft_email", "send_email", "send_draft"},
    "calendar": {"get_calendar", "create_calendar_event", "update_calendar_event", "delete_calendar_event", "list_tasks", "create_task", "complete_task"},
    "office": {"create_word_document", "create_presentation", "create_spreadsheet", "create_pdf"},
    "files": {"list_files", "search_files", "read_file", "move_file", "create_folder", "delete_file", "save_file_to_cloud"},
    "canva": {"canva_create_design", "canva_list_designs", "canva_export_design"},
    "cards": {"show_card"},
    "web": {"read_web_page"},
}
ROUTES = {
    "email": r"e-?mail|mail|inbox|gmail|outlook|repl(y|ies)|messages?|drafts?|send|attachments?|unanswered|follow.?up",
    "calendar": r"calendar|schedule|meetings?|events?|appointments?|today|tomorrow|tonight|week|tasks?|to-?dos?|deadlines?|agenda|busy|free time|briefing|good morning",
    "office": r"presentations?|slides?|deck|power ?point|pptx?|word|documents?|docx?|report|letter|proposal|essay|notes|spreadsheets?|excel|xlsx|budget|tracker|table|pdfs?|summary file",
    "files": r"files?|folders?|open|move|delete|rename|save|drive|onedrive|upload|download",
    "canva": r"canva|poster|flyer|logo|thumbnail|design|instagram|social media|banner|graphic",
    "web": r"https?://|www\.|website|web ?page|link|url|article",
}


def select_groups(text: str, voice_only: bool) -> set[str]:
    g = {"core"} | {k for k, rx in ROUTES.items() if re.search(rx, text, re.I)}
    if not voice_only:
        g.add("cards")
    return g


def _function_tools(groups: set[str] | None = None) -> list[dict]:
    names = set().union(*(GROUPS[k] for k in groups)) if groups is not None else None
    out = []
    for t in tools.TOOLS:
        if t["name"] == "capture_camera_frame" or (names is not None and t["name"] not in names):
            continue
        out.append({"type": "function", "function": {"name": t["name"], "description": t["description"], "parameters": t["input_schema"]}})
    if names is None or "read_web_page" in names:
        out.append(READ_PAGE_TOOL)
    return out


def _wait_seconds(r: httpx.Response) -> float:
    """How long Groq asks us to wait (retry-after, or the token-bucket reset like '7.66s' / '1m2s')."""
    ra = r.headers.get("retry-after")
    if ra:
        try:
            return float(ra)
        except ValueError:
            pass
    v = r.headers.get("x-ratelimit-reset-tokens", "")
    m = re.fullmatch(r"(?:(\d+)m)?([\d.]+)s", v)
    return (int(m.group(1) or 0) * 60 + float(m.group(2))) if m else 60.0


def _result_text(result) -> str:
    if isinstance(result, list):  # e.g. image attachments: keep the text, say the image was left out
        parts = [b.get("text", "") for b in result if b.get("type") == "text"]
        if any(b.get("type") == "image" for b in result):
            parts.append("[An image was attached, but this brain cannot view images.]")
        return "\n".join(parts)
    r = tools.tool_result_content(result)
    return r if isinstance(r, str) else json.dumps(r, default=str)


def _sources(executed: list | None) -> list[dict]:
    """Pages the search tool actually opened (real URLs from its output, never from the model's text)."""
    found = []
    for t in executed or []:
        out = t.get("output") or ""
        for m in _URL_LINE.finditer(out):
            url = m.group(1).rstrip(").,]")
            if "exa.ai/search" in url or any(s["url"] == url for s in found):
                continue
            after = out[m.end():].split("\n")
            title = next((re.sub(r"^L\d+:\s*", "", ln).strip() for ln in after if re.sub(r"^L\d+:\s*", "", ln).strip()), url)
            found.append({"title": title[:140], "url": url})
    return found


class GroqAgent(Agent):
    """Same public interface as the Claude Agent: chat(), resolve_confirmation(), reset(), transcript."""

    def __init__(self):
        super().__init__()
        self.http = httpx.AsyncClient(timeout=120)

    def _system(self) -> str:
        return SYSTEM_PROMPT + GROQ_NOTES

    def _maybe_rollover(self):
        if len(self.messages) < 90:
            return
        recap = "\n".join(f"{t['role']}: {t['text'][:400]}" for t in self.transcript[-12:])
        self.messages = [{"role": "user", "content": "Recap of our earlier conversation (for context only):\n" + recap},
                         {"role": "assistant", "content": "Understood."}]

    async def chat(self, text: str, device: dict, images: list[str] | None = None, extra_context: str = "") -> dict:
        if not config.GROQ_API_KEY:
            return {"reply": f"My reasoning core isn't configured yet, {config.USER_TITLE}. Add GROQ_API_KEY to the server's .env file.",
                    "error": "no_api_key", "actions": [], "cards": [], "pending": [], "files": [], "sources": []}
        async with self.lock:
            self._maybe_rollover()
            ctx = tools.Ctx(device=device, user_text=text)
            groups = select_groups(text + " " + extra_context[:200], bool(device.get("voiceOnly")))
            if text.startswith("[The user CONFIRMED") or text.startswith("[The user DECLINED"):
                groups = {"core"}
            self.groups = groups | getattr(self, "last_groups", set())  # follow-ups ("send it") keep the last topic's tools
            self.last_groups = groups - {"core", "cards"}
            if images and config.GROQ_VISION_MODEL:
                return await self._look(text, device, images[0], ctx)
            note = "\n[A camera image was captured, but no vision model is configured.]" if images else ""
            self.messages.append({"role": "user", "content": self._context_block(device) + (("\n" + extra_context) if extra_context else "") + note + "\n\n" + text})
            self.transcript.append({"role": "user", "text": text, "ts": dt.datetime.now(dt.timezone.utc).isoformat()})
            reply, sources = await self._loop(ctx)
            self.transcript.append({"role": "assistant", "text": reply, "ts": dt.datetime.now(dt.timezone.utc).isoformat()})
            return {"reply": reply, "actions": ctx.actions, "cards": ctx.cards, "pending": ctx.pending,
                    "files": ctx.created_files, "sources": sources}

    async def _look(self, text: str, device: dict, image_b64: str, ctx) -> dict:
        """'What's in front of me?': one call to Groq's vision model with the camera photo, answered in BYTESTEIN's voice.
        The photo is sent once for this answer and not stored; only the spoken answer stays in the conversation."""
        now = dt.datetime.now(dt.timezone.utc).isoformat()
        system = (PERSONALITY + "\n\n# Your eyes\nThe image is a photo just taken by the user's headset camera, showing what is in front of them. "
                  "Answer their question about it in 1 to 4 short spoken sentences: no lists, no markdown. Read any text they ask about exactly as written. "
                  "Describe only what you can actually see; if something is unclear, say so. Address the user as " + config.USER_TITLE + ".")
        body = {"model": config.GROQ_VISION_MODEL, "max_completion_tokens": 500, "temperature": 0.4,
                "messages": [{"role": "system", "content": system},
                             {"role": "user", "content": [{"type": "text", "text": text},
                                                          {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64," + image_b64}}]}]}
        try:
            r = await self.http.post(URL, json=body, headers={"Authorization": f"Bearer {config.GROQ_API_KEY}"})
            usage.record("Groq", config.GROQ_VISION_MODEL, r.headers)
            if r.status_code == 429:
                reply = f"My eyes need a moment, {config.USER_TITLE}: Groq's usage limit is full. Ask me again in about {max(1, round(_wait_seconds(r)))} seconds."
            elif r.status_code != 200:
                reply = f"I couldn't look just now, {config.USER_TITLE}: the vision service answered {r.status_code}."
            else:
                reply = _strip_think(r.json()["choices"][0]["message"].get("content") or "").strip() or "I couldn't make out anything clearly."
        except httpx.HTTPError as e:
            reply = f"I couldn't reach the vision service, {config.USER_TITLE}: {type(e).__name__}."
        # keep the exchange in the conversation (text only) so follow-up questions have context
        self.messages.append({"role": "user", "content": "[Asked while looking through the headset camera] " + text})
        self.messages.append({"role": "assistant", "content": reply})
        self.transcript += [{"role": "user", "text": text, "ts": now}, {"role": "assistant", "text": reply, "ts": now}]
        return {"reply": reply, "actions": ctx.actions, "cards": ctx.cards, "pending": ctx.pending, "files": [], "sources": []}

    def _window(self) -> list[dict]:
        """Recent history only: the last few user turns, with older tool output shortened."""
        starts = [i for i, m in enumerate(self.messages) if m["role"] == "user"]
        cut = starts[-4] if len(starts) > 4 else 0
        cur = starts[-1] if starts else 0
        out = []
        for i, m in enumerate(self.messages[cut:], start=cut):
            if i < cur and m["role"] == "tool" and len(m["content"]) > 600:
                m = {**m, "content": m["content"][:600] + " …[shortened]"}
            if i < cur and m["role"] == "user" and "<device_context>" in m["content"]:
                m = {**m, "content": m["content"].split("</memories>")[-1].strip()}  # old context blocks are stale
            out.append(m)
        return out

    async def _call(self, with_search: bool = True) -> httpx.Response:
        body = {
            "model": config.GROQ_CHAT_MODEL,
            "messages": [{"role": "system", "content": self._system()}] + self._window(),
            "tools": ([{"type": "browser_search"}] if with_search else []) + _function_tools(getattr(self, "groups", None)),
            "tool_choice": "auto",
            "max_completion_tokens": 8192,
        }
        if config.GROQ_REASONING_EFFORT and config.GROQ_CHAT_MODEL.startswith("openai/gpt-oss"):
            body["reasoning_effort"] = config.GROQ_REASONING_EFFORT
        r = await self.http.post(URL, json=body, headers={"Authorization": f"Bearer {config.GROQ_API_KEY}"})
        usage.record("Groq", config.GROQ_CHAT_MODEL, r.headers)
        return r

    async def _run_tool(self, name: str, args: dict, ctx: tools.Ctx) -> str:
        if name == "read_web_page":
            try:
                page = await web.read_page(str(args.get("url", "")))
                return json.dumps(page, ensure_ascii=False, default=str)[:60000]
            except Exception as e:
                return f"Error: could not read the page ({e})"
        return _result_text(await tools.run(name, args, ctx))

    async def _loop(self, ctx: tools.Ctx) -> tuple[str, list]:
        sources: list[dict] = []
        text = ""
        search = True
        waited = 0.0
        bad_calls = 0
        base = len(self.messages) - 1  # this turn's user message; a failed turn is rolled back from here
        for _ in range(14):
            try:
                r = await self._call(with_search=search)
            except httpx.HTTPError:
                del self.messages[base:]
                return "I can't reach my reasoning service right now. Please check the server's internet connection.", sources
            if r.status_code == 400 and search and "browser_search" in r.text:
                search = False  # model doesn't offer built-in search: carry on without it
                continue
            if r.status_code == 401:
                del self.messages[base:]
                return "My Groq key was rejected. Please check GROQ_API_KEY on the server.", sources
            if r.status_code == 429:
                wait = _wait_seconds(r)
                if wait <= 25 and waited < 50:
                    waited += wait + 0.5
                    await asyncio.sleep(wait + 0.5)
                    continue
                del self.messages[base:]
                return (f"Groq's usage limit is full for the moment, {config.USER_TITLE}. Ask me again in about {max(5, round(wait))} seconds. "
                        "A paid Groq plan raises this limit."), sources
            if r.status_code == 400 and "tool" in r.text and getattr(self, "groups", None) is not None and "not in request.tools" in r.text:
                self.groups = None  # the model wanted a tool we didn't send: retry with every tool
                continue
            if r.status_code == 400 and "tool_use_failed" in r.text and bad_calls < 2:
                bad_calls += 1  # Groq rejected a tool call that didn't match its schema: tell the model why, let it fix it
                try:
                    why = r.json()["error"]["message"][:600]
                except Exception:
                    why = "the arguments did not match the tool's schema"
                self.messages.append({"role": "user", "content": f"[System note: your last tool call was rejected: {why}. Call the tool again with arguments that exactly match its schema.]"})
                continue
            if r.status_code >= 400:
                log.error("Groq error %s: %s", r.status_code, r.text[:500])
                del self.messages[base:]
                return f"Something went wrong on my side ({r.status_code}). Please try again.", sources

            choice = r.json()["choices"][0]
            msg = choice["message"]
            if msg.get("executed_tools"):
                ctx.searched = True
            for s in _sources(msg.get("executed_tools")):
                if all(x["url"] != s["url"] for x in sources):
                    sources.append(s)
            calls = msg.get("tool_calls") or []
            entry = {"role": "assistant", "content": msg.get("content") or ""}
            if calls:
                entry["tool_calls"] = [{"id": c["id"], "type": "function", "function": {"name": c["function"]["name"], "arguments": c["function"].get("arguments") or "{}"}} for c in calls]
            self.messages.append(entry)
            text = msg.get("content") or ""
            if not calls:
                break

            async def one(c):
                try:
                    args = json.loads(c["function"].get("arguments") or "{}")
                    if not isinstance(args, dict):
                        raise ValueError("arguments must be an object")
                except ValueError as e:
                    return f"Error: invalid tool arguments ({e}). Send valid JSON matching the schema."
                try:
                    return await self._run_tool(c["function"]["name"], args, ctx)
                except Exception as e:  # report real failure to the model
                    log.exception("tool %s failed", c["function"]["name"])
                    return f"Error: {e}"

            results = await asyncio.gather(*(one(c) for c in calls))
            for c, res in zip(calls, results):
                self.messages.append({"role": "tool", "tool_call_id": c["id"], "content": res[:120000]})
            text = ""

        if sources:
            ctx.cards.append({"title": "Sources", "items": [{"title": s["title"], "url": s["url"]} for s in sources[:12]]})
        reply = re.sub(r"\s{2,}", " ", _CITE.sub("", text)).strip() or "Done."
        return reply, sources

    async def search(self, q: str) -> list[dict]:
        """Browser-window search: run one web search and return the pages it found."""
        body = {"model": config.GROQ_CHAT_MODEL, "tools": [{"type": "browser_search"}], "max_completion_tokens": 1024,
                "messages": [{"role": "system", "content": f"Today is {dt.date.today().isoformat()}."},
                             {"role": "user", "content": f"Search the web for: {q}\nOpen the two most relevant results, then reply 'done'."}]}
        r = await self.http.post(URL, json=body, headers={"Authorization": f"Bearer {config.GROQ_API_KEY}"})
        r.raise_for_status()
        return [{"title": s["title"], "url": s["url"], "snippet": ""} for s in _sources(r.json()["choices"][0]["message"].get("executed_tools"))]
