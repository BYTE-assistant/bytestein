"""Tools BYTESTEIN's AI can call. Sensitive actions are held for explicit user confirmation in code."""
from __future__ import annotations

import base64
import json
import re
import uuid
from dataclasses import dataclass, field
from pathlib import Path

from . import config, files, memory, office, services
from .integrations import canva, google, microsoft, web
from .integrations.oauth import NotConfigured, NotConnected


@dataclass
class Ctx:
    device: dict = field(default_factory=dict)  # sent by the headset each turn
    actions: list = field(default_factory=list)  # UI actions for the client
    cards: list = field(default_factory=list)
    pending: list = field(default_factory=list)
    created_files: list = field(default_factory=list)
    user_text: str = ""  # what the user asked this turn
    searched: bool = False  # a web search or page fetch ran this turn (real figures were looked up)

    @property
    def tz(self) -> str:
        return self.device.get("timeZone") or "UTC"

    @property
    def tz_offset(self) -> int:
        return int(self.device.get("tzOffsetMinutes") or 0)


def _nums(text: str) -> set[float]:
    return {float(n.replace(",", "")) for n in re.findall(r"\d[\d,]*(?:\.\d+)?", str(text))}


def figures_from_user(slides: list, user_text: str) -> bool:
    """True when every number on the deck's chart and stats slides is one the user said. A number elsewhere in the
    request (such as "5 slides") doesn't count: the figures themselves must come from the user or a web search."""
    said = _nums(user_text)
    shown: set[float] = set()
    for s in slides:
        if not isinstance(s, dict):
            continue
        if s.get("layout") == "chart":
            for se in (s.get("chart") or {}).get("series", []) or []:
                shown |= {float(v) for v in se.get("values", []) or [] if isinstance(v, (int, float))}
        if s.get("layout") == "stats":
            for st in s.get("stats", []) or []:
                shown |= _nums(st.get("value", ""))
    return bool(shown) and shown <= said


PENDING: dict[str, dict] = {}  # confirmation_id -> {tool, input, summary}

S = lambda **props: props  # noqa: E731 (schema shorthand)
STR = {"type": "string"}
INT = {"type": "integer"}
BOOL = {"type": "boolean"}
STRLIST = {"type": "array", "items": {"type": "string"}}
PROVIDER_MAIL = {"type": "string", "enum": ["gmail", "outlook"]}
PROVIDER_CAL = {"type": "string", "enum": ["google", "outlook"]}


def tool(name, description, properties, required=()):
    return {"name": name, "description": description,
            "input_schema": {"type": "object", "properties": properties, "required": list(required)}}


SECTION = {"type": "object", "properties": {
    "heading": STR, "level": INT, "paragraphs": STRLIST, "bullets": STRLIST, "numbered": STRLIST, "callout": STR,
    "page_break_before": BOOL,
    "table": {"type": "object", "properties": {"headers": STRLIST, "rows": {"type": "array", "items": {"type": "array"}}, "caption": STR}}}}

CHART = {"type": "object", "properties": {
    "type": {"type": "string", "enum": ["column", "bar", "stacked_column", "line", "pie", "doughnut", "area"]},
    "title": STR, "categories": STRLIST,
    "series": {"type": "array", "items": {"type": "object", "properties": {"name": STR, "values": {"type": "array", "items": {"type": "number"}}}}}}}

SLIDE = {"type": "object", "properties": {
    "layout": {"type": "string", "enum": ["bullets", "section", "two_column", "chart", "table", "stats", "timeline", "quote", "closing"]},
    "title": STR, "subtitle": STR, "notes": {"type": "string", "description": "Speaker notes"},
    "bullets": {"type": "array", "items": {}, "description": "Strings, or {text, sub:true} for a sub-point"},
    "left": {"type": "object", "properties": {"heading": STR, "bullets": STRLIST}},
    "right": {"type": "object", "properties": {"heading": STR, "bullets": STRLIST}},
    "chart": CHART,
    "table": {"type": "object", "properties": {"headers": STRLIST, "rows": {"type": "array", "items": {"type": "array"}}}},
    "stats": {"type": "array", "items": {"type": "object", "properties": {"value": STR, "label": STR}}},
    "steps": {"type": "array", "items": {"type": "object", "properties": {"label": STR, "detail": STR}}},
    "quote": STR, "attribution": STR, "caption": STR}}

SHEET = {"type": "object", "properties": {
    "name": STR, "title": {"type": "string", "description": "Optional sheet title. With a title the header row is row 4 and data starts at row 5; without one the header is row 1."},
    "subtitle": STR,
    "kpis": {"type": "array", "description": "Dashboard tiles placed above the table (pushes the header down 3 rows).", "items": {"type": "object", "properties": {"label": STR, "value": {}, "format": STR}}},
    "columns": {"type": "array", "items": {"type": "object", "properties": {"header": STR, "width": INT, "format": {"type": "string", "enum": ["text", "number", "integer", "currency", "percent", "date"]}}}},
    "rows": {"type": "array", "items": {"type": "array"}, "description": "Cell values. Formulas are strings starting with '='. Use {r} for the current row, {first}/{last} for the first/last data row, e.g. '=B{r}-C{r}' or '=SUM(B{first}:B{last})'. Dates as YYYY-MM-DD."},
    "totals": {"description": "true for a SUM totals row on numeric columns, or {header: 'SUM'|'AVERAGE'|...}"},
    "as_table": BOOL, "data_bars": STRLIST,
    "charts": {"type": "array", "items": {"type": "object", "properties": {
        "type": {"type": "string", "enum": ["column", "bar", "line", "pie", "doughnut", "area"]}, "title": STR,
        "category_column": STR, "value_columns": STRLIST, "stacked": BOOL, "anchor": STR}}},
    "cells": {"type": "object", "description": "Extra cells by address, e.g. {'H2': '=SUM(Budget!B:B)'}"}}}

TOOLS = [
    tool("get_weather", "Current weather and 3-day forecast from Open-Meteo. Uses the headset's authorized location unless a place is named.",
         S(place={"type": "string", "description": "City name; omit to use current location"})),
    tool("get_calendar", "List calendar events from all connected calendars (Google, Outlook) between two ISO-8601 datetimes with offsets.",
         S(start=STR, end=STR, query=STR), ["start", "end"]),
    tool("create_calendar_event", "Create an event. Start/end are ISO-8601 local datetimes (YYYY-MM-DDTHH:MM:SS) or YYYY-MM-DD for all-day. Events with attendees send invitations and require user confirmation.",
         S(title=STR, start=STR, end=STR, location=STR, description=STR, attendees=STRLIST, reminder_minutes=INT, provider=PROVIDER_CAL), ["title", "start", "end"]),
    tool("update_calendar_event", "Edit an existing event. changes may contain title, start, end, location, description, attendees.",
         S(provider=PROVIDER_CAL, event_id=STR, changes={"type": "object"}), ["provider", "event_id", "changes"]),
    tool("delete_calendar_event", "Delete an event. Always requires the user's confirmation.",
         S(provider=PROVIDER_CAL, event_id=STR, description_for_user={"type": "string", "description": "e.g. 'Dentist, Tue 3 PM'"}), ["provider", "event_id", "description_for_user"]),
    tool("list_tasks", "List open tasks from Google Tasks and Microsoft To Do.", S(show_completed=BOOL)),
    tool("create_task", "Create a task.", S(title=STR, notes=STR, due={"type": "string", "description": "YYYY-MM-DD"}, provider={"type": "string", "enum": ["google", "microsoft"]}), ["title"]),
    tool("complete_task", "Mark a task complete.", S(provider={"type": "string", "enum": ["google", "microsoft"]}, list_id=STR, task_id=STR), ["provider", "list_id", "task_id"]),
    tool("set_reminder", "Set a BYTESTEIN reminder that the headset speaks at the given time (works in Sleep Mode). due must be ISO-8601 with offset.",
         S(text=STR, due=STR), ["text", "due"]),
    tool("list_reminders", "List pending BYTESTEIN reminders.", S()),
    tool("delete_reminder", "Delete a BYTESTEIN reminder by id.", S(id=STR), ["id"]),
    tool("search_email", "Search or list emails across connected Gmail/Outlook. query uses Gmail syntax for Gmail (from:, subject:, has:attachment, newer_than:) and keywords for Outlook.",
         S(query=STR, unread_only=BOOL, days=INT, max_results=INT, provider={"type": "string", "enum": ["all", "gmail", "outlook"]}, include_body=BOOL)),
    tool("read_email", "Read a full email including attachment list.", S(provider=PROVIDER_MAIL, message_id=STR), ["provider", "message_id"]),
    tool("read_email_thread", "Read a whole conversation thread.", S(provider=PROVIDER_MAIL, thread_id=STR), ["provider", "thread_id"]),
    tool("find_unanswered_emails", "Find inbox conversations awaiting the user's reply.", S(days=INT)),
    tool("read_email_attachment", "Download an attachment, extract its text (PDF, DOCX, PPTX, XLSX, CSV, TXT) and optionally save it to Files.",
         S(provider=PROVIDER_MAIL, message_id=STR, attachment_id=STR, filename=STR, save_to_files=BOOL), ["provider", "message_id", "attachment_id", "filename"]),
    tool("draft_email", "Save an email draft (does NOT send). Use reply_to_message_id to draft a reply in-thread.",
         S(provider=PROVIDER_MAIL, to=STR, subject=STR, body=STR, cc=STR, reply_to_message_id=STR), ["provider", "to", "subject", "body"]),
    tool("send_email", "Send an email. Always requires the user's explicit confirmation before it is sent.",
         S(provider=PROVIDER_MAIL, to=STR, subject=STR, body=STR, cc=STR, reply_to_message_id=STR), ["provider", "to", "subject", "body"]),
    tool("send_draft", "Send an existing draft. Requires confirmation.", S(provider=PROVIDER_MAIL, draft_id=STR, description_for_user=STR), ["provider", "draft_id"]),
    tool("create_word_document", "Create a real, editable .docx (report, proposal, letter, summary, notes). Returns the file path.",
         S(title=STR, subtitle=STR, filename=STR, doc_type={"type": "string", "enum": ["report", "proposal", "letter", "summary", "notes", "memo"]},
           author=STR, accent_color={"type": "string", "description": "hex like #2F3A4A"}, sender=STR, recipient=STR, closing=STR,
           sections={"type": "array", "items": SECTION}), ["title", "sections"]),
    tool("create_presentation", "Create a real, editable .pptx with a designed cover slide followed by the given slides. Native charts and tables. Themes: midnight (dark, BYTESTEIN), ivory (light, elegant), corporate (blue). "
         "Write a finished deck, not an outline: each bullet slide gets 4-6 specific points of 8-18 words (facts, names, numbers, examples), "
         "mix layouts (two_column, timeline, quote, table; stats and chart only with real figures) so no more than half the slides are plain bullets. "
         "Never invent numbers, percentages or statistics to fill a chart or stats slide: use only figures you are sure of or found with a search, and when unsure use another layout. "
         "and give every slide speaker notes of 2-4 sentences.",
         S(title=STR, subtitle=STR, filename=STR, theme={"type": "string", "enum": ["midnight", "ivory", "corporate"]}, footer=STR, byline=STR,
           slides={"type": "array", "items": SLIDE}), ["title", "slides"]),
    tool("create_spreadsheet", "Create a real, editable .xlsx with tables, live formulas, number formats, data bars and native charts. Good for budgets, trackers, dashboards and analyses.",
         S(title=STR, filename=STR, sheets={"type": "array", "items": SHEET}), ["sheets"]),
    tool("create_pdf", "Create a PDF document.", S(title=STR, subtitle=STR, filename=STR, author=STR, sections={"type": "array", "items": SECTION}), ["title", "sections"]),
    tool("list_files", "List a folder in the BYTESTEIN Files workspace ('' for root).", S(folder=STR)),
    tool("search_files", "Find files in the workspace by name.", S(query=STR), ["query"]),
    tool("read_file", "Read and extract text from a workspace file (PDF, DOCX, PPTX, XLSX, CSV, TXT, MD).", S(path=STR), ["path"]),
    tool("move_file", "Move or rename a file/folder inside the workspace.", S(source=STR, destination=STR), ["source", "destination"]),
    tool("create_folder", "Create a folder in the workspace.", S(path=STR), ["path"]),
    tool("delete_file", "Delete a workspace file or folder. Requires confirmation.", S(path=STR), ["path"]),
    tool("save_file_to_cloud", "Upload a workspace file to Google Drive or OneDrive and return a link that opens it in Docs/Office for the web.",
         S(path=STR, destination={"type": "string", "enum": ["google_drive", "onedrive"]}, convert_to_google_format=BOOL), ["path", "destination"]),
    tool("canva_create_design", "Create a real, editable Canva design via the Canva Connect API. Optionally places an image from Files into it.",
         S(design_type={"type": "string", "enum": list(canva.SIZES)}, title=STR, image_path={"type": "string", "description": "workspace image to insert"},
           width=INT, height=INT), ["design_type", "title"]),
    tool("canva_list_designs", "List or search the user's Canva designs.", S(query=STR)),
    tool("canva_export_design", "Export a Canva design (pdf, png, jpg, pptx) and return download links.",
         S(design_id=STR, format={"type": "string", "enum": ["pdf", "png", "jpg", "pptx", "gif", "mp4"]}), ["design_id"]),
    tool("remember", "Save a long-term memory about the user (preferences, ongoing projects, people, facts). Only save useful, durable information.",
         S(text=STR, category={"type": "string", "enum": list(memory.CATEGORIES)}), ["text"]),
    tool("forget", "Delete memories by id, or all memories containing a phrase.", S(id=STR, match=STR)),
    tool("show_card", "Display structured information in the headset (email lists, research findings, schedules, file lists). Speak only a brief summary aloud.",
         S(title=STR, body=STR, items={"type": "array", "items": {"type": "object", "properties": {
             "title": STR, "subtitle": STR, "detail": STR, "url": STR, "path": STR, "badge": STR}}}), ["title"]),
    tool("capture_camera_frame", "Ask the headset to capture ONE frame from the passthrough camera (if the device and permission allow) so you can see what the user sees. Use for 'what is in front of me', 'what am I looking at', 'read that screen'.",
         S(reason=STR), ["reason"]),
    tool("ui_action", "Control the BYTESTEIN interface.", S(action={"type": "string", "enum": [
        "theme_dark", "theme_light", "theme_auto", "sleep_mode", "wake", "open_apps", "open_browser", "open_files", "open_settings",
        "open_messages", "close_window", "recenter"]}, url={"type": "string", "description": "for open_browser"}), ["action"]),
]

SERVER_TOOLS = [
    {"type": "web_search_20260318", "name": "web_search", "max_uses": 8},
    {"type": "web_fetch_20260318", "name": "web_fetch", "max_uses": 6},
]

NEEDS_CONFIRMATION = {"send_email", "send_draft", "delete_calendar_event", "delete_file"}


def _summary_for(name: str, inp: dict) -> str:
    if name == "send_email":
        return f"Send email to {inp.get('to')} — “{inp.get('subject')}”"
    if name == "send_draft":
        return f"Send draft {inp.get('description_for_user') or inp.get('draft_id')}"
    if name == "delete_calendar_event":
        return f"Delete calendar event: {inp.get('description_for_user')}"
    if name == "delete_file":
        return f"Delete file {inp.get('path')}"
    if name == "create_calendar_event":
        return f"Create “{inp.get('title')}” and invite {', '.join(inp.get('attendees', []))}"
    return name


def requires_confirmation(name: str, inp: dict) -> bool:
    return name in NEEDS_CONFIRMATION or (name == "create_calendar_event" and bool(inp.get("attendees")))


async def run(name: str, inp: dict, ctx: Ctx, confirmed: bool = False):
    """Returns JSON-serialisable result, or a list of content blocks."""
    if requires_confirmation(name, inp) and not confirmed:
        cid = uuid.uuid4().hex[:12]
        summary = _summary_for(name, inp)
        PENDING[cid] = {"tool": name, "input": inp, "summary": summary, "device": ctx.device}
        ctx.pending.append({"id": cid, "summary": summary, "tool": name, "details": inp})
        return {"status": "awaiting_user_confirmation", "confirmation_id": cid, "summary": summary,
                "instruction": "Nothing has been done yet. Tell the user briefly what you are about to do and ask them to confirm "
                               "(they can say 'confirm' or tap Confirm). Do not claim it is done."}
    try:
        return await _dispatch(name, inp, ctx)
    except (NotConnected, NotConfigured) as e:
        return {"error": str(e), "needs_setup": True}
    except files.FileError as e:
        return {"error": str(e)}


async def _dispatch(name: str, i: dict, ctx: Ctx):
    tz = ctx.tz
    if name == "get_weather":
        if i.get("place"):
            g = await web.geocode_name(i["place"])
            if not g:
                return {"error": f"Could not find {i['place']}."}
            lat, lon, label = g["lat"], g["lon"], g["label"]
        else:
            loc = ctx.device.get("location") or {}
            if loc.get("lat") is None:
                return {"error": "Location permission not granted on the headset. Ask the user for a city or to allow location."}
            lat, lon, label = loc["lat"], loc["lon"], loc.get("label", "current location")
        return {"place": label, **(await web.weather(lat, lon))}
    if name == "get_calendar":
        return await services.events(i["start"], i["end"], tz, i.get("query", ""))
    if name == "create_calendar_event":
        prov = i.pop("provider", "")
        return await services.create_event(prov, tz=tz, **i)
    if name == "update_calendar_event":
        return await services.update_event(i["provider"], i["event_id"], i["changes"], tz)
    if name == "delete_calendar_event":
        return await services.delete_event(i["provider"], i["event_id"])
    if name == "list_tasks":
        return await services.tasks(bool(i.get("show_completed")))
    if name == "create_task":
        return await services.create_task(i.get("provider", ""), i["title"], i.get("notes", ""), i.get("due", ""))
    if name == "complete_task":
        return await services.complete_task(i["provider"], i["list_id"], i["task_id"])
    if name == "set_reminder":
        return memory.add_reminder(i["text"], i["due"])
    if name == "list_reminders":
        return memory.list_reminders()
    if name == "delete_reminder":
        return {"deleted": memory.delete_reminder(i["id"])}
    if name == "search_email":
        r = await services.search_mail(i.get("query", ""), bool(i.get("unread_only")), min(int(i.get("max_results") or 15), 40),
                                       i.get("provider", "all"), bool(i.get("include_body")), int(i.get("days") or 0))
        return r
    if name == "read_email":
        return await services.get_mail(i["provider"], i["message_id"])
    if name == "read_email_thread":
        return await services.get_thread(i["provider"], i["thread_id"])
    if name == "find_unanswered_emails":
        return await services.unanswered(int(i.get("days") or 7))
    if name == "read_email_attachment":
        data = await services.attachment_bytes(i["provider"], i["message_id"], i["attachment_id"])
        out = {"filename": i["filename"], "size": len(data)}
        if i.get("save_to_files"):
            out["saved"] = files.save_bytes("Attachments", i["filename"], data)["path"]
        suffix = Path(i["filename"]).suffix.lower()
        if suffix in (".png", ".jpg", ".jpeg", ".webp", ".gif"):
            mt = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".gif": "image/gif"}[suffix]
            return [{"type": "text", "text": json.dumps(out)},
                    {"type": "image", "source": {"type": "base64", "media_type": mt, "data": base64.b64encode(data).decode()}}]
        out["text"] = office.extract_text(data, i["filename"])
        return out
    if name == "draft_email":
        prov = i.pop("provider")
        return await services.create_draft(prov, **i)
    if name == "send_email":
        prov = i.pop("provider")
        return await services.send_email(prov, **i)
    if name == "send_draft":
        return await services.send_draft(i["provider"], i["draft_id"])
    if name == "create_presentation":
        figure_slides = [s.get("title", "") for s in i.get("slides", []) if isinstance(s, dict) and s.get("layout") in ("chart", "stats")]
        if figure_slides and not ctx.searched and not figures_from_user(i.get("slides", []), ctx.user_text):
            return ("Error: nothing was created. Chart and stats slides need real figures, but the user gave none and no web search ran this turn "
                    f"(slides: {', '.join(figure_slides)}). Never invent numbers. Search for the real figures first, "
                    "or use other layouts (bullets, two_column, timeline, quote, table) and call create_presentation again.")
    if name in ("create_word_document", "create_presentation", "create_spreadsheet", "create_pdf"):
        fn = {"create_word_document": office.create_docx, "create_presentation": office.create_pptx,
              "create_spreadsheet": office.create_xlsx, "create_pdf": office.create_pdf}[name]
        res = fn(i)
        memory.record_file(res["path"], res["type"], res.get("title", ""))
        ctx.created_files.append(res)
        return {**res, "status": "file created and saved in Files", "download": f"/api/files/download?path={res['path']}"}
    if name == "list_files":
        return files.list_dir(i.get("folder", ""))
    if name == "search_files":
        return files.search(i["query"])
    if name == "read_file":
        p = files.resolve(i["path"])
        if not p.is_file():
            return {"error": "File not found."}
        return {"path": i["path"], "text": office.extract_text(p.read_bytes(), p.name)}
    if name == "move_file":
        return files.move(i["source"], i["destination"])
    if name == "create_folder":
        return files.mkdir(i["path"])
    if name == "delete_file":
        return files.delete(i["path"])
    if name == "save_file_to_cloud":
        p = files.resolve(i["path"])
        data = p.read_bytes()
        if i["destination"] == "google_drive":
            if not google.connected():
                raise NotConnected("google")
            return await google.drive_upload(p.name, data, office.MIME.get(p.suffix.lower(), "application/octet-stream"),
                                             bool(i.get("convert_to_google_format")))
        if not microsoft.connected():
            raise NotConnected("microsoft")
        return await microsoft.onedrive_upload(p.name, data)
    if name == "canva_create_design":
        if not canva.connected():
            raise NotConnected("canva")
        asset_id = ""
        if i.get("image_path"):
            p = files.resolve(i["image_path"])
            asset_id = (await canva.upload_asset(p.stem, p.read_bytes()))["assetId"]
        res = await canva.create_design(i["design_type"], i["title"], asset_id, int(i.get("width") or 0), int(i.get("height") or 0))
        if res.get("editUrl"):
            ctx.cards.append({"title": f"Canva: {res['title']}", "items": [{"title": "Open in Canva", "url": res["editUrl"], "badge": i["design_type"]}]})
        return res
    if name == "canva_list_designs":
        if not canva.connected():
            raise NotConnected("canva")
        return await canva.list_designs(i.get("query", ""))
    if name == "canva_export_design":
        if not canva.connected():
            raise NotConnected("canva")
        return await canva.export_design(i["design_id"], i.get("format", "pdf"))
    if name == "remember":
        return memory.remember(i["text"], i.get("category", "fact"))
    if name == "forget":
        return {"deleted": memory.forget(i.get("id", ""), i.get("match", ""))}
    if name == "show_card":
        ctx.cards.append(i)
        return {"shown": True}
    if name == "capture_camera_frame":
        ctx.actions.append({"action": "capture_camera", "reason": i.get("reason", "")})
        return {"status": "requested",
                "instruction": "The headset will capture one frame and send it in the next message if the camera is available. "
                               "Tell the user you're taking a look; do not describe anything yet."}
    if name == "ui_action":
        ctx.actions.append(i)
        return {"done": True}
    return {"error": f"Unknown tool {name}"}


def tool_result_content(result) -> list | str:
    if isinstance(result, list):
        return result
    return office.to_json(result)[:120000]
