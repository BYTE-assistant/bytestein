"""'Good morning, Byte' briefing: gathers real data from every connected source in parallel."""
from __future__ import annotations

import asyncio
import datetime as dt

from . import memory, services
from .integrations import web
from .integrations.oauth import NotConnected


async def _safe(coro, label: str, missing: list, errors: dict):
    try:
        return await coro
    except NotConnected:
        missing.append(label)
    except Exception as e:  # keep the briefing going if one source fails
        errors[label] = str(e)[:200]
    return None


async def gather(device: dict) -> dict:
    off = int(device.get("tzOffsetMinutes") or 0)
    tz = device.get("timeZone") or "UTC"
    start, end = services.day_bounds(off, 0, 1)
    missing: list[str] = []
    errors: dict = {}
    loc = device.get("location") or {}

    async def weather():
        if loc.get("lat") is None:
            missing.append("location (for weather)")
            return None
        return await web.weather(loc["lat"], loc["lon"])

    cal, tasks, mail, unread, wx = await asyncio.gather(
        _safe(services.events(start, end, tz), "calendar", missing, errors),
        _safe(services.tasks(False), "tasks", missing, errors),
        _safe(services.search_mail("in:inbox is:unread is:important", False, 12, "all", False, 2), "email", missing, errors),
        _safe(services.unread_summary(), "messages", missing, errors),
        _safe(weather(), "weather", missing, errors),
    )
    if unread is not None and not unread.get("connected"):  # "0 unread" from no accounts at all is not a fact
        missing.append("messages")
        unread = None
    now = dt.datetime.now(dt.timezone(dt.timedelta(minutes=off)))
    today = now.date().isoformat()
    tasks_list = (tasks or {}).get("tasks", [])
    due_tasks = [t for t in tasks_list if t.get("due") and t["due"][:10] <= today]
    reminders = [r for r in memory.list_reminders() if r["due"][:10] <= today or
                 dt.datetime.fromisoformat(r["due"]) < now + dt.timedelta(hours=24)]
    # A source that isn't connected (or failed) is left out entirely, so it can never read as "nothing there";
    # it is named once in notConnected / unavailable instead.
    out = {
        "localTime": now.strftime("%A, %d %B %Y, %H:%M"),
        "timeZone": tz,
        "calendar": (cal or {}).get("events"),
        "tasksDueOrOverdue": due_tasks,
        "openTaskCount": len(tasks_list),
        "reminders": reminders,
        "importantEmails": (mail or {}).get("messages"),
        "unread": unread,
        "weather": wx,
        "battery": device.get("battery"),
    }
    drop = {"calendar": ["calendar"], "tasks": ["tasksDueOrOverdue", "openTaskCount"], "email": ["importantEmails"],
            "messages": ["unread"], "weather": ["weather"]}
    for label, keys in drop.items():
        if label in missing or label in errors:
            for k in keys:
                out.pop(k, None)
    out["notConnected"] = sorted(set(missing))
    out["unavailable"] = sorted(errors)
    out["errors"] = errors
    return out


BRIEFING_INSTRUCTION = (
    "The user just said 'Good morning'. You ALREADY greeted them aloud with 'Good morning, {title}.', so do NOT greet or say good morning again. "
    "Using ONLY the briefing data above, give a short spoken briefing of 3 to 6 sentences: today's appointments in order, important tasks and "
    "reminders, the most urgent emails, the weather in one sentence (condition and temperature only), and the battery only if it is below 20 percent. "
    "Talk ONLY about what is in the data. Sources listed in notConnected or unavailable are absent: do not mention them one by one and never "
    "say they are empty or that there is nothing; just say once, in one short sentence near the end, that they aren't connected yet (or unavailable). If the show_card tool is available, call it titled 'Today' with the schedule and top emails. "
    "End with a short offer to help."
)


PERSONAL = ("calendar", "tasksDueOrOverdue", "importantEmails", "unread")


def plain(data: dict, title: str) -> str | None:
    """When no personal source (calendar, tasks, email, messages) is connected, there is nothing for the AI to summarise,
    and a model asked to brief on nothing tends to invent "no appointments today". Build that briefing from the data
    directly instead, so every sentence is a fact. Returns None when the AI should write the briefing."""
    if any(k in data for k in PERSONAL):
        return None
    parts: list[str] = []
    wx = data.get("weather")
    if wx:
        c = wx["current"]
        parts.append(f"Right now it's {c['condition'].lower()} and {round(c['temperature'])} degrees.")
        if wx.get("daily"):
            d = wx["daily"][0]
            parts.append(f"Today will reach {round(d['max'])}, with a {d['precipProbability']} percent chance of rain.")
    else:
        parts.append("I couldn't reach the weather service just now.")
    for r in data.get("reminders") or []:
        parts.append(f"Reminder: {r['text']}.")
    b = data.get("battery") or {}
    if b.get("level") is not None and b["level"] < 0.2 and not b.get("charging"):
        parts.append(f"Your battery is low, at {round(b['level'] * 100)} percent.")
    names = [n for n in ("calendar", "email", "tasks") if n in (data.get("notConnected") or []) or n in (data.get("unavailable") or [])]
    if names:
        listed = names[0] if len(names) == 1 else ", ".join(names[:-1]) + " and " + names[-1]
        parts.append(f"Your {listed} aren't connected yet; you can link them in Settings.")
    parts.append(f"What shall we take on first, {title}?")
    return " ".join(parts)
