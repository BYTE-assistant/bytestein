"""One interface over Gmail/Outlook, Google/Microsoft calendars and tasks."""
from __future__ import annotations

import asyncio
import datetime as dt

from .integrations import google, microsoft
from .integrations.oauth import NotConnected


def mail_providers() -> list[str]:
    return [p for p, ok in (("gmail", google.connected()), ("outlook", microsoft.connected())) if ok]


def calendar_providers() -> list[str]:
    return [p for p, ok in (("google", google.connected()), ("outlook", microsoft.connected())) if ok]


def _need(kind: str, providers: list[str]):
    if not providers:
        raise NotConnected("Gmail/Outlook" if kind == "mail" else "Google/Microsoft calendar")


async def _gather(calls: dict) -> tuple[dict, dict]:
    keys = list(calls)
    res = await asyncio.gather(*calls.values(), return_exceptions=True)
    ok, errors = {}, {}
    for k, r in zip(keys, res):
        if isinstance(r, Exception):
            errors[k] = str(r)
        else:
            ok[k] = r
    return ok, errors


async def search_mail(query: str = "", unread_only: bool = False, max_results: int = 15, provider: str = "all",
                      with_body: bool = False, days: int = 0) -> dict:
    provs = [p for p in mail_providers() if provider in ("all", p)]
    _need("mail", provs)
    calls = {}
    if "gmail" in provs:
        q = query or "in:inbox"
        if unread_only:
            q += " is:unread"
        if days:
            q += f" newer_than:{days}d"
        calls["gmail"] = google.list_messages(q, max_results, with_body)
    if "outlook" in provs:
        calls["outlook"] = microsoft.list_messages(query, unread_only, max_results, with_body)
    ok, errors = await _gather(calls)
    msgs = [m for v in ok.values() for m in v]
    return {"messages": msgs, "errors": errors}


async def get_mail(provider: str, message_id: str) -> dict:
    return await (google.get_message(message_id) if provider == "gmail" else microsoft.get_message(message_id))


async def get_thread(provider: str, thread_id: str) -> list[dict]:
    return await (google.get_thread(thread_id) if provider == "gmail" else microsoft.get_thread(thread_id))


async def unanswered(days: int = 7) -> dict:
    provs = mail_providers()
    _need("mail", provs)
    calls = {}
    if "gmail" in provs:
        calls["gmail"] = google.unanswered(days)
    if "outlook" in provs:
        async def ms():
            msgs = await microsoft.list_messages(max_results=25)
            return [m for m in msgs if m.get("important") or m.get("unread")]
        calls["outlook"] = ms()
    ok, errors = await _gather(calls)
    return {"threads": [m for v in ok.values() for m in v], "errors": errors,
            "note": "Gmail: threads whose latest message is not from you. Outlook: recent focused/unread messages."}


async def unread_summary() -> dict:
    calls = {}
    if google.connected():
        calls["gmail"] = google.unread_count()
    if microsoft.connected():
        calls["outlook"] = microsoft.unread_count()
    if not calls:
        return {"connected": [], "unread": 0, "latest": None, "errors": {}}
    ok, errors = await _gather(calls)
    latest = None
    for v in ok.values():
        if v.get("latest") and (latest is None):
            latest = v["latest"]
    return {"connected": list(calls), "unread": sum(v.get("unread", 0) for v in ok.values()), "byProvider": {k: v.get("unread", 0) for k, v in ok.items()},
            "latest": latest, "errors": errors}


async def attachment_bytes(provider: str, message_id: str, attachment_id: str) -> bytes:
    if provider == "gmail":
        return await google.download_attachment(message_id, attachment_id)
    return await microsoft.download_attachment(message_id, attachment_id)


def _mail_mod(provider: str):
    if provider not in mail_providers():
        raise NotConnected(provider)
    return google if provider == "gmail" else microsoft


async def create_draft(provider: str, **kw) -> dict:
    return await _mail_mod(provider).create_draft(**kw)


async def send_email(provider: str, **kw) -> dict:
    return await _mail_mod(provider).send_email(**kw)


async def send_draft(provider: str, draft_id: str) -> dict:
    return await _mail_mod(provider).send_draft(draft_id)


# ---------------- calendar ----------------

async def events(time_min: str, time_max: str, tz: str = "UTC", query: str = "") -> dict:
    provs = calendar_providers()
    _need("calendar", provs)
    calls = {}
    if "google" in provs:
        calls["google"] = google.list_events(time_min, time_max, query)
    if "outlook" in provs:
        calls["outlook"] = microsoft.list_events(time_min, time_max, tz)
    ok, errors = await _gather(calls)
    evs = [e for v in ok.values() for e in v]
    if query:
        evs = [e for e in evs if e["provider"] == "google" or query.lower() in (e["title"] + e.get("description", "")).lower()]
    evs.sort(key=lambda e: e.get("start") or "")
    return {"events": evs, "errors": errors, "timeZone": tz}


def _cal_mod(provider: str):
    provs = calendar_providers()
    if provider in ("", "default"):
        if not provs:
            raise NotConnected("calendar")
        provider = provs[0]
    if provider not in provs:
        raise NotConnected(provider)
    return google if provider == "google" else microsoft


async def create_event(provider: str = "", **kw) -> dict:
    return await _cal_mod(provider).create_event(**kw)


async def update_event(provider: str, event_id: str, changes: dict, tz: str = "") -> dict:
    return await _cal_mod(provider).update_event(event_id, changes, tz)


async def delete_event(provider: str, event_id: str) -> dict:
    return await _cal_mod(provider).delete_event(event_id)


# ---------------- tasks ----------------

async def tasks(show_completed: bool = False) -> dict:
    calls = {}
    if google.connected():
        calls["google"] = google.list_tasks(show_completed)
    if microsoft.connected():
        calls["microsoft"] = microsoft.list_tasks(show_completed)
    if not calls:
        raise NotConnected("Google Tasks / Microsoft To Do")
    ok, errors = await _gather(calls)
    return {"tasks": [t for v in ok.values() for t in v], "errors": errors}


async def create_task(provider: str, title: str, notes: str = "", due: str = "") -> dict:
    if not provider:
        provider = "google" if google.connected() else "microsoft"
    mod = google if provider == "google" else microsoft
    if not mod.connected():
        raise NotConnected(provider)
    return await mod.create_task(title, notes, due)


async def complete_task(provider: str, list_id: str, task_id: str) -> dict:
    mod = google if provider == "google" else microsoft
    return await mod.complete_task(list_id, task_id)


def day_bounds(tz_offset_minutes: int, days_ahead: int = 0, span_days: int = 1) -> tuple[str, str]:
    """Local-day window expressed in UTC ISO strings. tz_offset_minutes = minutes east of UTC."""
    tz = dt.timezone(dt.timedelta(minutes=tz_offset_minutes))
    now = dt.datetime.now(tz)
    start = now.replace(hour=0, minute=0, second=0, microsecond=0) + dt.timedelta(days=days_ahead)
    end = start + dt.timedelta(days=span_days)
    return start.isoformat(), end.isoformat()
