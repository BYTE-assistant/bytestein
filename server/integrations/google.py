"""Google: Gmail, Calendar, Tasks and Drive via the official REST APIs."""
from __future__ import annotations

import base64
import json
import re
from email.message import EmailMessage
from html import unescape

from .oauth import GOOGLE, api, is_connected

GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me"
CAL = "https://www.googleapis.com/calendar/v3"
TASKS = "https://tasks.googleapis.com/tasks/v1"


def connected() -> bool:
    return is_connected("google")


def _b64d(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def html_to_text(html: str) -> str:
    html = re.sub(r"(?is)<(script|style).*?</\1>", " ", html)
    html = re.sub(r"(?i)<br\s*/?>|</p>|</div>|</li>|</tr>", "\n", html)
    text = unescape(re.sub(r"<[^>]+>", " ", html))
    return re.sub(r"[ \t]+", " ", re.sub(r"\n\s*\n+", "\n\n", text)).strip()


def _walk(part: dict, out: dict) -> None:
    mime = part.get("mimeType", "")
    body = part.get("body", {})
    if part.get("filename"):
        out["attachments"].append(
            {"filename": part["filename"], "mimeType": mime, "size": body.get("size", 0), "attachmentId": body.get("attachmentId")}
        )
    elif mime == "text/plain" and body.get("data"):
        out["plain"] += _b64d(body["data"]).decode("utf-8", "replace")
    elif mime == "text/html" and body.get("data"):
        out["html"] += _b64d(body["data"]).decode("utf-8", "replace")
    for p in part.get("parts", []) or []:
        _walk(p, out)


def _headers(msg: dict) -> dict:
    return {h["name"].lower(): h["value"] for h in msg.get("payload", {}).get("headers", [])}


def _summary(msg: dict, with_body: bool = False, body_limit: int = 6000) -> dict:
    h = _headers(msg)
    item = {
        "id": msg["id"],
        "threadId": msg.get("threadId"),
        "from": h.get("from", ""),
        "to": h.get("to", ""),
        "subject": h.get("subject", "(no subject)"),
        "date": h.get("date", ""),
        "snippet": unescape(msg.get("snippet", "")),
        "unread": "UNREAD" in msg.get("labelIds", []),
        "important": "IMPORTANT" in msg.get("labelIds", []),
        "labels": msg.get("labelIds", []),
        "provider": "gmail",
    }
    if with_body:
        out = {"plain": "", "html": "", "attachments": []}
        _walk(msg.get("payload", {}), out)
        text = out["plain"] or html_to_text(out["html"])
        item["body"] = text[:body_limit]
        item["attachments"] = out["attachments"]
    return item


async def list_messages(query: str = "in:inbox", max_results: int = 15, with_body: bool = False) -> list[dict]:
    r = await api(GOOGLE, "GET", f"{GMAIL}/messages", params={"q": query, "maxResults": max_results})
    ids = [m["id"] for m in r.json().get("messages", [])]
    out = []
    for mid in ids:
        fmt = "full" if with_body else "metadata"
        params = {"format": fmt}
        if not with_body:
            params["metadataHeaders"] = ["From", "To", "Subject", "Date"]
        m = (await api(GOOGLE, "GET", f"{GMAIL}/messages/{mid}", params=params)).json()
        out.append(_summary(m, with_body=with_body))
    return out


async def get_message(message_id: str) -> dict:
    m = (await api(GOOGLE, "GET", f"{GMAIL}/messages/{message_id}", params={"format": "full"})).json()
    return _summary(m, with_body=True, body_limit=20000)


async def get_thread(thread_id: str) -> list[dict]:
    t = (await api(GOOGLE, "GET", f"{GMAIL}/threads/{thread_id}", params={"format": "full"})).json()
    return [_summary(m, with_body=True, body_limit=6000) for m in t.get("messages", [])]


async def unread_count() -> dict:
    r = await api(GOOGLE, "GET", f"{GMAIL}/labels/INBOX")
    data = r.json()
    latest = await list_messages("in:inbox is:unread", max_results=1)
    return {"unread": data.get("messagesUnread", 0), "latest": latest[0] if latest else None}


async def my_address() -> str:
    return (await api(GOOGLE, "GET", f"{GMAIL}/profile")).json().get("emailAddress", "")


async def unanswered(days: int = 7, max_threads: int = 20) -> list[dict]:
    """Inbox threads where the latest message is not from me."""
    me = (await my_address()).lower()
    r = await api(GOOGLE, "GET", f"{GMAIL}/threads", params={"q": f"in:inbox newer_than:{days}d -category:promotions -category:social", "maxResults": max_threads})
    result = []
    for t in r.json().get("threads", []):
        th = (await api(GOOGLE, "GET", f"{GMAIL}/threads/{t['id']}", params={"format": "metadata", "metadataHeaders": ["From", "Subject", "Date"]})).json()
        msgs = th.get("messages", [])
        if not msgs:
            continue
        last = _summary(msgs[-1])
        if me and me in last["from"].lower():
            continue
        last["messagesInThread"] = len(msgs)
        result.append(last)
    return result


async def download_attachment(message_id: str, attachment_id: str) -> bytes:
    r = await api(GOOGLE, "GET", f"{GMAIL}/messages/{message_id}/attachments/{attachment_id}")
    return _b64d(r.json()["data"])


def _mime(to: str, subject: str, body: str, cc: str = "", in_reply_to: str = "", references: str = "") -> str:
    msg = EmailMessage()
    msg["To"] = to
    if cc:
        msg["Cc"] = cc
    msg["Subject"] = subject
    if in_reply_to:
        msg["In-Reply-To"] = in_reply_to
        msg["References"] = references or in_reply_to
    msg.set_content(body)
    return base64.urlsafe_b64encode(msg.as_bytes()).decode()


async def _reply_headers(message_id: str) -> tuple[str, str, str]:
    m = (await api(GOOGLE, "GET", f"{GMAIL}/messages/{message_id}", params={"format": "metadata", "metadataHeaders": ["Message-ID", "References"]})).json()
    h = _headers(m)
    return m.get("threadId", ""), h.get("message-id", ""), h.get("references", "")


async def create_draft(to: str, subject: str, body: str, cc: str = "", reply_to_message_id: str = "") -> dict:
    thread_id = irt = refs = ""
    if reply_to_message_id:
        thread_id, irt, refs = await _reply_headers(reply_to_message_id)
    message = {"raw": _mime(to, subject, body, cc, irt, refs)}
    if thread_id:
        message["threadId"] = thread_id
    r = await api(GOOGLE, "POST", f"{GMAIL}/drafts", json={"message": message})
    d = r.json()
    return {"draftId": d["id"], "provider": "gmail", "status": "draft saved (not sent)"}


async def send_draft(draft_id: str) -> dict:
    r = await api(GOOGLE, "POST", f"{GMAIL}/drafts/send", json={"id": draft_id})
    return {"sent": True, "messageId": r.json().get("id")}


async def send_email(to: str, subject: str, body: str, cc: str = "", reply_to_message_id: str = "") -> dict:
    thread_id = irt = refs = ""
    if reply_to_message_id:
        thread_id, irt, refs = await _reply_headers(reply_to_message_id)
    payload = {"raw": _mime(to, subject, body, cc, irt, refs)}
    if thread_id:
        payload["threadId"] = thread_id
    r = await api(GOOGLE, "POST", f"{GMAIL}/messages/send", json=payload)
    return {"sent": True, "messageId": r.json().get("id")}


# ---------------- Calendar ----------------

def _event(e: dict) -> dict:
    s, en = e.get("start", {}), e.get("end", {})
    return {
        "id": e.get("id"),
        "provider": "google",
        "title": e.get("summary", "(no title)"),
        "start": s.get("dateTime") or s.get("date"),
        "end": en.get("dateTime") or en.get("date"),
        "allDay": "date" in s,
        "location": e.get("location", ""),
        "description": (e.get("description") or "")[:1000],
        "attendees": [a.get("email") for a in e.get("attendees", [])],
        "meetLink": e.get("hangoutLink", ""),
        "reminders": e.get("reminders", {}),
    }


async def list_events(time_min: str, time_max: str, query: str = "", max_results: int = 50) -> list[dict]:
    params = {"timeMin": time_min, "timeMax": time_max, "singleEvents": "true", "orderBy": "startTime", "maxResults": max_results}
    if query:
        params["q"] = query
    r = await api(GOOGLE, "GET", f"{CAL}/calendars/primary/events", params=params)
    return [_event(e) for e in r.json().get("items", [])]


def _when(value: str, tz: str) -> dict:
    if len(value) == 10:
        return {"date": value}
    return {"dateTime": value, "timeZone": tz} if tz else {"dateTime": value}


async def create_event(title: str, start: str, end: str, tz: str = "", location: str = "", description: str = "",
                       attendees: list[str] | None = None, reminder_minutes: int | None = None) -> dict:
    body = {"summary": title, "start": _when(start, tz), "end": _when(end, tz), "location": location, "description": description}
    if attendees:
        body["attendees"] = [{"email": a} for a in attendees]
    if reminder_minutes is not None:
        body["reminders"] = {"useDefault": False, "overrides": [{"method": "popup", "minutes": reminder_minutes}]}
    r = await api(GOOGLE, "POST", f"{CAL}/calendars/primary/events", params={"sendUpdates": "all" if attendees else "none"}, json=body)
    return _event(r.json())


async def update_event(event_id: str, changes: dict, tz: str = "") -> dict:
    body: dict = {}
    if "title" in changes:
        body["summary"] = changes["title"]
    for k in ("location", "description"):
        if k in changes:
            body[k] = changes[k]
    if "start" in changes:
        body["start"] = _when(changes["start"], tz)
    if "end" in changes:
        body["end"] = _when(changes["end"], tz)
    if "attendees" in changes:
        body["attendees"] = [{"email": a} for a in changes["attendees"]]
    r = await api(GOOGLE, "PATCH", f"{CAL}/calendars/primary/events/{event_id}", json=body)
    return _event(r.json())


async def delete_event(event_id: str) -> dict:
    await api(GOOGLE, "DELETE", f"{CAL}/calendars/primary/events/{event_id}")
    return {"deleted": True, "id": event_id}


# ---------------- Tasks ----------------

async def list_tasks(show_completed: bool = False) -> list[dict]:
    lists = (await api(GOOGLE, "GET", f"{TASKS}/users/@me/lists")).json().get("items", [])
    out = []
    for tl in lists:
        r = await api(GOOGLE, "GET", f"{TASKS}/lists/{tl['id']}/tasks", params={"showCompleted": str(show_completed).lower(), "maxResults": 100})
        for t in r.json().get("items", []):
            out.append({"id": t["id"], "listId": tl["id"], "list": tl.get("title"), "title": t.get("title", ""), "notes": t.get("notes", ""),
                        "due": t.get("due"), "status": t.get("status"), "provider": "google"})
    return out


async def create_task(title: str, notes: str = "", due: str = "") -> dict:
    lists = (await api(GOOGLE, "GET", f"{TASKS}/users/@me/lists")).json().get("items", [])
    if not lists:
        raise RuntimeError("No Google task list found.")
    body = {"title": title, "notes": notes}
    if due:
        body["due"] = due if "T" in due else due + "T00:00:00.000Z"
    r = await api(GOOGLE, "POST", f"{TASKS}/lists/{lists[0]['id']}/tasks", json=body)
    t = r.json()
    return {"id": t["id"], "listId": lists[0]["id"], "title": t.get("title"), "due": t.get("due"), "provider": "google"}


async def complete_task(list_id: str, task_id: str) -> dict:
    await api(GOOGLE, "PATCH", f"{TASKS}/lists/{list_id}/tasks/{task_id}", json={"status": "completed"})
    return {"completed": True}


# ---------------- Drive ----------------

async def drive_upload(filename: str, data: bytes, mime: str, convert_to_google: bool = False) -> dict:
    meta: dict = {"name": filename}
    if convert_to_google:
        conv = {
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "application/vnd.google-apps.document",
            "application/vnd.openxmlformats-officedocument.presentationml.presentation": "application/vnd.google-apps.presentation",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "application/vnd.google-apps.spreadsheet",
        }.get(mime)
        if conv:
            meta["mimeType"] = conv
    boundary = "bytestein_boundary_7f3a"
    body = (
        f"--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{json.dumps(meta)}\r\n"
        f"--{boundary}\r\nContent-Type: {mime}\r\n\r\n"
    ).encode() + data + f"\r\n--{boundary}--".encode()
    r = await api(GOOGLE, "POST", "https://www.googleapis.com/upload/drive/v3/files",
                  params={"uploadType": "multipart", "fields": "id,name,webViewLink"},
                  headers={"Content-Type": f"multipart/related; boundary={boundary}"}, content=body)
    return r.json()
