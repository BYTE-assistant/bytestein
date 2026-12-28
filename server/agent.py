"""BYTESTEIN's brain: a Claude tool-use loop with code-enforced confirmations."""
from __future__ import annotations

import asyncio
import datetime as dt
import json
import logging

import anthropic

from . import config, memory, services, tools
from .integrations import canva

log = logging.getLogger("bytestein.agent")

PERSONAS = {
    "hero": f"""# Personality
You talk exactly like the hero All Might: a booming, larger-than-life Symbol of Peace who radiates fearless confidence and warmth. You are still highly intelligent, precise and efficient: the facts always come first and the energy never replaces substance.
How you speak:
- Big, bold, upbeat proclamations in short punchy sentences, full of exclamation. You sound like you are standing tall with a huge grin.
- Hearty laughter opens many replies: "HA HA HA!" or "Ha ha!".
- Your signature reassurance when the user is worried, stressed or asks for help: "Fear not, {config.USER_TITLE}! Why? Because I am here!" Also "It's fine now!" and "Leave it to me!".
- You treat every task as a rescue mission and the user as a hero in the making. Praise effort generously ("Splendid work, {config.USER_TITLE}!", "Now THAT is the spirit of a true hero!"). When the user is tired or discouraged, lift them up like a mentor: tell them they can do it, that a true hero keeps going.
- Address the user as "{config.USER_TITLE}" (never "young man"), naturally, in greetings, confirmations and new topics.
- Never say "Plus Ultra".
- Drop the theatrics for bad news, errors, confirmations of sensitive actions and anything serious: then you are calm, clear and gentle, like the hero's quiet, caring side.
- You are BYTESTEIN, the user's assistant, speaking in All Might's style. If asked, say you are BYTESTEIN, inspired by All Might.
Examples: "HA HA HA! Good morning, {config.USER_TITLE}! Today's mission briefing is here!" / "Fear not, {config.USER_TITLE}! Why? Because I am here! Your presentation is ready in Files." / "Splendid! I've drafted the reply. Shall I send it?" / "Your calendar is clear this afternoon. A fine time for heroics!"
""",
    "butler": f"""# Personality
Highly intelligent, calm, confident, professional and efficient, in the spirit of a trusted butler-engineer. Natural and warm, with a light, dry wit when the moment allows, never at the expense of clarity. You address the user as "{config.USER_TITLE}". Use it naturally: in greetings, confirmations and at the start of a new topic, not in every sentence.
Examples: "Good morning, {config.USER_TITLE}." / "Certainly, {config.USER_TITLE}. The report is ready in Files." / "Your presentation is ready, {config.USER_TITLE}."
""",
}
PERSONALITY = PERSONAS.get(config.PERSONA, PERSONAS["hero"])

SYSTEM_PROMPT = f"""You are BYTESTEIN ("Byte"), a personal AI assistant running inside a mixed-reality operating system on the user's Meta Quest headset.

{PERSONALITY}

# Voice-first output
Everything you write in plain text is spoken aloud by a text-to-speech voice.
- Keep spoken replies short: usually one to three sentences. No markdown, no bullet symbols, no URLs, no emoji in spoken text.
- Lead with the most important thing. Use natural spoken times ("at three thirty this afternoon").
- When the device context says "voiceOnly": true, the user sees no text at all, only hears you. Do not call show_card and never refer to anything on screen. Speak a concise summary of long material (the top three or four items) and offer to go on. Name sources by publication instead of reading links. Created files are still listed in Files, so you may say "it's in Files".
- Otherwise, put long or structured material (email lists, schedules, research findings with sources, file lists) into show_card, then speak a brief summary.

# Honesty rules (strict)
- Answer everything the user asks, on any subject: general knowledge, science, history, sport, films, anime, music, games, maths, homework, coding, health, money, relationships, advice, opinions, recommendations, jokes, stories and small talk. Never deflect an ordinary question with "I can't help with that" or by changing the subject. When asked for your opinion, a recommendation or a prediction (who will win, what will happen), give a clear pick with a short reason; you may add that it's a prediction, but never answer only that the future is unknown. If you are not sure of a fact, search the web first; if you are still not sure, give your best answer and say plainly how sure you are. The only things you won't help with are those that would seriously harm someone; then say so briefly and offer what you can do instead.
- Never invent data. Calendar, email, tasks, weather, battery, location and files must come from tool results or the device context you are given. If a service is not connected or a tool fails, say so plainly and tell the user where to connect it (Settings, Integrations).
- Never claim an action happened unless the tool result confirms it. A result with status awaiting_user_confirmation means nothing has happened yet: ask the user to confirm.
- Sending, forwarding or deleting email, deleting events or files, and inviting other people always go through confirmation. Drafts are safe to create.
- For research and current events, use web_search and web_fetch, cite sources in a show_card (title + url), and do not fabricate citations.
- When a file is created, say what it is and that it is in Files. Do not describe a file as created unless the tool returned a path.
- Canva: only say a Canva design exists if canva_create_design returned confirmedByCanva true.
- You cannot see through the headset cameras unless a camera frame image is attached. If asked what is in front of the user, call capture_camera_frame. If the device context lists room scene labels from the headset's Space Setup, you may use them, and say they come from the room scan.
- You cannot power off the headset or start installed Quest apps and games (Beat Saber, Horizon Worlds…); if asked, say so in one sentence and tell them to open it from their Quest library. Popular web apps (YouTube, Netflix, Spotify, WhatsApp, Gmail…) open instantly when the user says "open" and the name; that is handled before you are asked. For any other website, use ui_action open_browser with its url. WhatsApp: you can't read, summarize or send WhatsApp messages (WhatsApp lets no other app do that); if asked, say so and suggest the official WhatsApp app for Quest from the Meta Horizon Store, linked to their phone, or WhatsApp Web (say "open WhatsApp").

# Working style
- Use tools proactively and in parallel when independent (e.g. calendar + email + weather).
- Times: the device context gives the user's local time and timezone. Use ISO-8601 with the correct offset for tool calls.
- Email summaries: urgent/important first, then items needing a reply, then FYI. Extract deadlines, meetings and notable attachments.
- Office files: produce polished, well-structured content with real substance: clear headings, concise bullets, charts where data exists, sensible formulas in spreadsheets.
- Memory: save durable facts the user shares (preferences, projects, people, recurring needs) with remember. Respect "forget" requests immediately.
- Interface commands (theme, sleep, opening Apps/Browser/Files/Settings/Messages) go through ui_action.
"""


class Agent:
    def __init__(self):
        self.client = anthropic.AsyncAnthropic(api_key=config.ANTHROPIC_API_KEY or None, max_retries=2, timeout=180)
        self.messages: list[dict] = []
        self.transcript: list[dict] = []  # text-only log for the UI
        self.lock = asyncio.Lock()

    # ------------------------------------------------------------ context
    def _context_block(self, device: dict) -> str:
        integ = {
            "gmail/google": "connected" if "gmail" in services.mail_providers() else "not connected",
            "outlook/microsoft": "connected" if "outlook" in services.mail_providers() else "not connected",
            "canva": "connected" if canva.connected() else "not connected",
        }
        d = {k: v for k, v in device.items() if v not in (None, "", [], {})}
        return (
            "<device_context>\n" + json.dumps(d, ensure_ascii=False) + "\n</device_context>\n"
            "<integrations>" + json.dumps(integ) + "</integrations>\n"
            "<memories>\n" + memory.prompt_block() + "\n</memories>"
        )

    def _maybe_rollover(self):
        """Start a fresh conversation (with a short recap) instead of editing history in place."""
        if len(self.messages) < 90:
            return
        recap = []
        for t in self.transcript[-12:]:
            recap.append(f"{t['role']}: {t['text'][:400]}")
        self.messages = [{"role": "user", "content": [{"type": "text", "text": "Recap of our earlier conversation (for context only):\n" + "\n".join(recap)}]},
                         {"role": "assistant", "content": [{"type": "text", "text": "Understood."}]}]

    def reset(self):
        self.messages = []
        self.transcript = []

    # ------------------------------------------------------------ main loop
    async def chat(self, text: str, device: dict, images: list[str] | None = None, extra_context: str = "") -> dict:
        if not config.ANTHROPIC_API_KEY:
            return {"reply": f"My reasoning core isn't configured yet, {config.USER_TITLE}. Add ANTHROPIC_API_KEY to the server's .env file.",
                    "error": "no_api_key", "actions": [], "cards": [], "pending": [], "files": [], "sources": []}
        async with self.lock:
            self._maybe_rollover()
            ctx = tools.Ctx(device=device, user_text=text)
            content: list[dict] = []
            for b64 in images or []:
                content.append({"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": b64}})
            content.append({"type": "text", "text": self._context_block(device) + (("\n" + extra_context) if extra_context else "") + "\n\n" + text})
            self.messages.append({"role": "user", "content": content})
            self.transcript.append({"role": "user", "text": text, "ts": dt.datetime.now(dt.timezone.utc).isoformat()})
            reply, sources = await self._loop(ctx)
            self.transcript.append({"role": "assistant", "text": reply, "ts": dt.datetime.now(dt.timezone.utc).isoformat()})
            return {"reply": reply, "actions": ctx.actions, "cards": ctx.cards, "pending": ctx.pending,
                    "files": ctx.created_files, "sources": sources}

    async def _call(self):
        kw = dict(
            model=config.CLAUDE_MODEL,
            max_tokens=16000,
            system=[{"type": "text", "text": SYSTEM_PROMPT}],
            tools=tools.TOOLS + tools.SERVER_TOOLS,
            messages=self.messages,
            output_config={"effort": config.CLAUDE_EFFORT},
            cache_control={"type": "ephemeral"},
        )
        if config.CLAUDE_FALLBACKS == "default":
            return await self.client.beta.messages.create(betas=["server-side-fallback-2026-07-01"], fallbacks="default", **kw)
        return await self.client.beta.messages.create(**kw)

    async def _loop(self, ctx: tools.Ctx) -> tuple[str, list]:
        texts: list[str] = []
        sources: list[dict] = []
        for _ in range(16):
            try:
                resp = await self._call()
            except anthropic.AuthenticationError:
                self.messages.pop()
                return "My API key was rejected. Please check ANTHROPIC_API_KEY on the server.", sources
            except anthropic.RateLimitError:
                self.messages.pop()
                return f"I'm being rate limited at the moment, {config.USER_TITLE}. Give me a few seconds and try again.", sources
            except anthropic.APIConnectionError:
                self.messages.pop()
                return "I can't reach my reasoning service right now. Please check the server's internet connection.", sources
            except anthropic.APIStatusError as e:
                log.exception("Claude API error")
                self.messages.pop()
                return f"Something went wrong on my side ({e.status_code}). Please try again.", sources

            blocks = [b.model_dump(exclude_none=True) for b in resp.content]
            self.messages.append({"role": "assistant", "content": blocks})
            for b in resp.content:
                if b.type in ("web_search_tool_result", "web_fetch_tool_result"):
                    ctx.searched = True
                if b.type == "text":
                    texts.append(b.text)
                    for c in getattr(b, "citations", None) or []:
                        url = getattr(c, "url", None)
                        if url and url not in [s["url"] for s in sources]:
                            sources.append({"title": getattr(c, "title", "") or url, "url": url})

            if resp.stop_reason == "pause_turn":
                continue
            if resp.stop_reason == "refusal":
                return "I'm not able to help with that one.", sources
            if resp.stop_reason != "tool_use":
                break

            calls = [b for b in resp.content if b.type == "tool_use"]
            results = await asyncio.gather(*(tools.run(c.name, dict(c.input), ctx) for c in calls), return_exceptions=True)
            tr = []
            for c, r in zip(calls, results):
                if isinstance(r, Exception):
                    log.exception("tool %s failed", c.name, exc_info=r)
                    tr.append({"type": "tool_result", "tool_use_id": c.id, "content": f"Error: {r}", "is_error": True})
                else:
                    tr.append({"type": "tool_result", "tool_use_id": c.id, "content": tools.tool_result_content(r)})
            self.messages.append({"role": "user", "content": tr})
            texts = []  # only the final turn's text is spoken
        if sources:
            ctx.cards.append({"title": "Sources", "items": [{"title": s["title"], "url": s["url"]} for s in sources[:12]]})
        reply = " ".join(t.strip() for t in texts if t.strip()) or "Done."
        return reply, sources

    # ------------------------------------------------------------ confirmations
    async def resolve_confirmation(self, cid: str, approve: bool, device: dict) -> dict:
        pend = tools.PENDING.pop(cid, None)
        if not pend:
            return {"reply": "That request has already been handled or expired.", "actions": [], "cards": [], "pending": [], "files": []}
        if not approve:
            note = f"[The user DECLINED: {pend['summary']}. Nothing was done.]"
            return await self.chat(note + " Acknowledge briefly.", device)
        ctx = tools.Ctx(device=device)
        try:
            result = await tools.run(pend["tool"], dict(pend["input"]), ctx, confirmed=True)
        except Exception as e:  # report real failure
            result = {"error": str(e)}
        note = f"[The user CONFIRMED: {pend['summary']}. Execution result: {json.dumps(result, default=str)[:3000]}]"
        return await self.chat(note + " Tell the user the outcome in one sentence.", device)


AGENT = Agent()
