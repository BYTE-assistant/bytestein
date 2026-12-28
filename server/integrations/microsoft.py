"""Microsoft 365 via Microsoft Graph: Outlook mail, calendar, To Do and OneDrive."""
from __future__ import annotations

from urllib.parse import quote

from .google import html_to_text
from .oauth import MICROSOFT, api, is_connected

G = "https://graph.microsoft.com/v1.0/me"


def connected() -> bool:
    return is_connected("microsoft")


def _addr(a: dict | None) -> str:
    if not a:
        return ""
    e = a.get("emailAddress", {})
    return f"{e.get('name', '')} <{e.get('address', '')}>".strip()


def _msg(m: dict, with_body: bool = False, limit: int = 6000) -> dict:
    item = {
        "id": m["id"],
        "threadId": m.get("conversationId"),
        "from": _addr(m.get("from")),
        "to": ", ".join(_addr(a) for a in m.get("toRecipients", [])),
        "subject": m.get("subject") or "(no subject)",
        "date": m.get("receivedDateTime", ""),
        "snippet": m.get("bodyPreview", ""),
        "unread": not m.get("isRead", True),
        "important": m.get("importance") == "high" or m.get("inferenceClassification") == "focused",
        "hasAttachments": m.get("hasAttachments", False),
        "provider": "outlook",
    }
    if with_body and m.get("body"):
        b = m["body"]
        text = b.get("content", "")
        item["body"] = (html_to_text(text) if b.get("contentType") == "html" else text)[:limit]
    return item


SELECT = "id,conversationId,from,toRecipients,subject,receivedDateTime,bodyPreview,isRead,importance,inferenceClassification,hasAttachments"


async def list_messages(search: str = "", unread_only: bool = False, max_results: int = 15, with_body: bool = False) -> list[dict]:
    params = {"$top": max_results, "$select": SELECT + (",body" if with_body else "")}
    headers = {}
    if search:
        params["$search"] = f'"{search}"'
        headers["ConsistencyLevel"] = "eventual"
    else:
        params["$orderby"] = "receivedDateTime desc"
        if unread_only:
            params["$filter"] = "isRead eq false"
    r = await api(MICROSOFT, "GET", f"{G}/mailFolders/inbox/messages", params=params, headers=headers)
    return [_msg(m, with_body) for m in r.json().get("value", [])]


async def get_message(message_id: str) -> dict:
    m = (await api(MICROSOFT, "GET", f"{G}/messages/{message_id}", params={"$select": SELECT + ",body"})).json()
    item = _msg(m, with_body=True, limit=20000)
    if m.get("hasAttachments"):
        a = (await api(MICROSOFT, "GET", f"{G}/messages/{message_id}/attachments", params={"$select": "id,name,contentType,size"})).json()
        item["attachments"] = [{"filename": x["name"], "mimeType": x.get("contentType"), "size": x.get("size"), "attachmentId": x["id"]} for x in a.get("value", [])]
    return item


async def get_thread(conversation_id: str) -> list[dict]:
    r = await api(MICROSOFT, "GET", f"{G}/messages", params={"$filter": f"conversationId eq '{conversation_id}'", "$select": SELECT + ",body", "$top": 25})
    msgs = [_msg(m, True) for m in r.json().get("value", [])]
    return sorted(msgs, key=lambda m: m["date"])


async def unread_count() -> dict:
    f = (await api(MICROSOFT, "GET", f"{G}/mailFolders/inbox", params={"$select": "unreadItemCount"})).json()
    latest = await list_messages(unread_only=True, max_results=1)
    return {"unread": f.get("unreadItemCount", 0), "latest": latest[0] if latest else None}


async def download_attachment(message_id: str, attachment_id: str) -> bytes:
    r = await api(MICROSOFT, "GET", f"{G}/messages/{message_id}/attachments/{attachment_id}/$value")
    return r.content


def _recips(csv: str) -> list[dict]:
    return [{"emailAddress": {"address": a.strip()}} for a in csv.split(",") if a.strip()]


async def create_draft(to: str, subject: str, body: str, cc: str = "", reply_to_message_id: str = "") -> dict:
    if reply_to_message_id:
        d = (await api(MICROSOFT, "POST", f"{G}/messages/{reply_to_message_id}/createReply")).json()
        await api(MICROSOFT, "PATCH", f"{G}/messages/{d['id']}", json={"body": {"contentType": "text", "content": body}})
    else:
        d = (await api(MICROSOFT, "POST", f"{G}/messages", json={
            "subject": subject, "body": {"contentType": "text", "content": body},
            "toRecipients": _recips(to), "ccRecipients": _recips(cc)})).json()
    return {"draftId": d["id"], "provider": "outlook", "status": "draft saved (not sent)"}


async def send_draft(draft_id: str) -> dict:
    await api(MICROSOFT, "POST", f"{G}/messages/{draft_id}/send")
    return {"sent": True}


async def send_email(to: str, subject: str, body: str, cc: str = "", reply_to_message_id: str = "") -> dict:
    d = await create_draft(to, subject, body, cc, reply_to_message_id)
    return await send_draft(d["draftId"])


# ---------------- Calendar ----------------

def _event(e: dict) -> dict:
    return {
        "id": e["id"],
        "provider": "outlook",
        "title": e.get("subject") or "(no title)",
        "start": e.get("start", {}).get("dateTime"),
        "end": e.get("end", {}).get("dateTime"),
        "timeZone": e.get("start", {}).get("timeZone"),
        "allDay": e.get("isAllDay", False),
        "location": (e.get("location") or {}).get("displayName", ""),
        "description": e.get("bodyPreview", "")[:1000],
        "attendees": [(a.get("emailAddress") or {}).get("address") for a in e.get("attendees", [])],
        "meetLink": (e.get("onlineMeeting") or {}).get("joinUrl", ""),
        "reminderMinutes": e.get("reminderMinutesBeforeStart"),
    }


async def list_events(time_min: str, time_max: str, tz: str = "UTC", max_results: int = 50) -> list[dict]:
    r = await api(MICROSOFT, "GET", f"{G}/calendarView",
                  params={"startDateTime": time_min, "endDateTime": time_max, "$top": max_results, "$orderby": "start/dateTime"},
                  headers={"Prefer": f'outlook.timezone="{tz or "UTC"}"'})
    return [_event(e) for e in r.json().get("value", [])]


def _dt(value: str, tz: str) -> dict:
    return {"dateTime": value[:19] if len(value) > 10 else value + "T00:00:00", "timeZone": tz or "UTC"}


async def create_event(title: str, start: str, end: str, tz: str = "", location: str = "", description: str = "",
                       attendees: list[str] | None = None, reminder_minutes: int | None = None) -> dict:
    body = {"subject": title, "start": _dt(start, tz), "end": _dt(end, tz),
            "location": {"displayName": location}, "body": {"contentType": "text", "content": description},
            "isAllDay": len(start) == 10}
    if attendees:
        body["attendees"] = [{"emailAddress": {"address": a}, "type": "required"} for a in attendees]
    if reminder_minutes is not None:
        body["isReminderOn"] = True
        body["reminderMinutesBeforeStart"] = reminder_minutes
    return _event((await api(MICROSOFT, "POST", f"{G}/events", json=body)).json())


async def update_event(event_id: str, changes: dict, tz: str = "") -> dict:
    body: dict = {}
    if "title" in changes:
        body["subject"] = changes["title"]
    if "location" in changes:
        body["location"] = {"displayName": changes["location"]}
    if "description" in changes:
        body["body"] = {"contentType": "text", "content": changes["description"]}
    if "start" in changes:
        body["start"] = _dt(changes["start"], tz)
    if "end" in changes:
        body["end"] = _dt(changes["end"], tz)
    if "attendees" in changes:
        body["attendees"] = [{"emailAddress": {"address": a}, "type": "required"} for a in changes["attendees"]]
    return _event((await api(MICROSOFT, "PATCH", f"{G}/events/{event_id}", json=body)).json())


async def delete_event(event_id: str) -> dict:
    await api(MICROSOFT, "DELETE", f"{G}/events/{event_id}")
    return {"deleted": True, "id": event_id}


# ---------------- To Do ----------------

async def list_tasks(show_completed: bool = False) -> list[dict]:
    lists = (await api(MICROSOFT, "GET", f"{G}/todo/lists")).json().get("value", [])
    out = []
    for tl in lists:
        params = {"$top": 100}
        if not show_completed:
            params["$filter"] = "status ne 'completed'"
        r = await api(MICROSOFT, "GET", f"{G}/todo/lists/{tl['id']}/tasks", params=params)
        for t in r.json().get("value", []):
            due = (t.get("dueDateTime") or {}).get("dateTime")
            out.append({"id": t["id"], "listId": tl["id"], "list": tl.get("displayName"), "title": t.get("title", ""),
                        "due": due, "status": t.get("status"), "importance": t.get("importance"), "provider": "microsoft"})
    return out


async def create_task(title: str, notes: str = "", due: str = "") -> dict:
    lists = (await api(MICROSOFT, "GET", f"{G}/todo/lists")).json().get("value", [])
    if not lists:
        raise RuntimeError("No Microsoft To Do list found.")
    body: dict = {"title": title}
    if notes:
        body["body"] = {"content": notes, "contentType": "text"}
    if due:
        body["dueDateTime"] = {"dateTime": due if "T" in due else due + "T00:00:00", "timeZone": "UTC"}
    t = (await api(MICROSOFT, "POST", f"{G}/todo/lists/{lists[0]['id']}/tasks", json=body)).json()
    return {"id": t["id"], "listId": lists[0]["id"], "title": t.get("title"), "provider": "microsoft"}


async def complete_task(list_id: str, task_id: str) -> dict:
    await api(MICROSOFT, "PATCH", f"{G}/todo/lists/{list_id}/tasks/{task_id}", json={"status": "completed"})
    return {"completed": True}


# ---------------- OneDrive ----------------

async def onedrive_upload(filename: str, data: bytes) -> dict:
    path = quote(f"BYTESTEIN/{filename}")
    r = await api(MICROSOFT, "PUT", f"{G}/drive/root:/{path}:/content", content=data)
    j = r.json()
    return {"id": j.get("id"), "name": j.get("name"), "webViewLink": j.get("webUrl")}
