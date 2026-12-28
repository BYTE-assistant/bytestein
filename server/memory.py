"""Long-term memory and reminders. Both are user-viewable and deletable from Settings."""
from __future__ import annotations

import datetime as dt
import uuid

from . import storage

CATEGORIES = ("preference", "project", "task", "fact", "file", "person")


def remember(text: str, category: str = "fact") -> dict:
    item = {"id": uuid.uuid4().hex[:10], "text": text.strip(), "category": category if category in CATEGORIES else "fact",
            "created": dt.datetime.now(dt.timezone.utc).isoformat()}

    def add(d):
        # de-duplicate identical memories
        d["items"] = [i for i in d["items"] if i["text"].lower() != item["text"].lower()]
        d["items"].append(item)
        d["items"] = d["items"][-500:]

    storage.memory.update(add)
    return item


def forget(item_id: str = "", match: str = "") -> int:
    def rm(d):
        before = len(d["items"])
        d["items"] = [i for i in d["items"] if not (i["id"] == item_id or (match and match.lower() in i["text"].lower()))]
        return before - len(d["items"])

    return storage.memory.update(rm)


def forget_all() -> None:
    storage.memory.save({"items": []})


def all_items() -> list[dict]:
    return storage.memory.load()["items"]


def prompt_block() -> str:
    items = all_items()
    if not items:
        return "(no saved memories yet)"
    return "\n".join(f"- [{i['category']}] {i['text']} (id {i['id']})" for i in items[-120:])


def record_file(path: str, kind: str, title: str) -> None:
    remember(f"Created {kind.upper()} '{title}' at Files/{path}", "file")


# ---------------- reminders ----------------

def add_reminder(text: str, due_iso: str) -> dict:
    due = dt.datetime.fromisoformat(due_iso.replace("Z", "+00:00"))
    if due.tzinfo is None:
        raise ValueError("Reminder time must include a timezone offset, e.g. 2027-01-05T09:00:00+02:00")
    item = {"id": uuid.uuid4().hex[:10], "text": text, "due": due.isoformat(), "delivered": False}
    storage.reminders.update(lambda d: d["items"].append(item))
    return item


def list_reminders(include_delivered: bool = False) -> list[dict]:
    items = storage.reminders.load()["items"]
    return [i for i in items if include_delivered or not i["delivered"]]


def due_reminders() -> list[dict]:
    now = dt.datetime.now(dt.timezone.utc)

    def take(d):
        out = []
        for i in d["items"]:
            if not i["delivered"] and dt.datetime.fromisoformat(i["due"]) <= now:
                i["delivered"] = True
                out.append(i)
        d["items"] = [i for i in d["items"] if not i["delivered"] or dt.datetime.fromisoformat(i["due"]) > now - dt.timedelta(days=7)]
        return out

    return storage.reminders.update(take)


def delete_reminder(item_id: str) -> int:
    def rm(d):
        b = len(d["items"])
        d["items"] = [i for i in d["items"] if i["id"] != item_id]
        return b - len(d["items"])

    return storage.reminders.update(rm)
