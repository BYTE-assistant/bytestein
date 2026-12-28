"""Canva Connect API. Creates real editable designs and reports only what Canva confirms."""
from __future__ import annotations

import asyncio
import base64
import json

from .oauth import CANVA, api, is_connected

BASE = "https://api.canva.com/rest/v1"

# Canva preset types are presentation | doc | whiteboard. Everything else is a custom size in pixels.
SIZES = {
    "presentation": None,
    "doc": None,
    "whiteboard": None,
    "instagram_post": (1080, 1080),
    "instagram_story": (1080, 1920),
    "facebook_post": (1200, 630),
    "linkedin_post": (1200, 627),
    "x_post": (1600, 900),
    "youtube_thumbnail": (1280, 720),
    "poster": (2480, 3508),  # A4 portrait at 300 dpi
    "flyer": (2550, 3300),  # US letter at 300 dpi
    "logo": (1000, 1000),
    "banner": (1500, 500),
    "business_card": (1050, 600),
}


def connected() -> bool:
    return is_connected("canva")


async def create_design(design_kind: str, title: str, asset_id: str = "", width: int = 0, height: int = 0) -> dict:
    if design_kind in ("presentation", "doc", "whiteboard"):
        design_type = {"type": "preset", "name": design_kind}
    else:
        w, h = (width, height) if width and height else SIZES.get(design_kind, (1080, 1080))
        design_type = {"type": "custom", "width": int(w), "height": int(h)}
    body = {"design_type": design_type, "title": title[:255]}
    if asset_id:
        body["asset_id"] = asset_id
    r = await api(CANVA, "POST", f"{BASE}/designs", json=body)
    d = r.json().get("design", {})
    return {
        "confirmedByCanva": bool(d.get("id")),
        "id": d.get("id"),
        "title": d.get("title"),
        "editUrl": (d.get("urls") or {}).get("edit_url"),
        "viewUrl": (d.get("urls") or {}).get("view_url"),
        "type": design_kind,
    }


async def list_designs(query: str = "") -> list[dict]:
    params = {"query": query} if query else {}
    r = await api(CANVA, "GET", f"{BASE}/designs", params=params)
    return [{"id": d["id"], "title": d.get("title"), "editUrl": (d.get("urls") or {}).get("edit_url"),
             "updated": d.get("updated_at")} for d in r.json().get("items", [])]


async def upload_asset(name: str, data: bytes) -> dict:
    meta = {"name_base64": base64.b64encode(name.encode()).decode()}
    r = await api(CANVA, "POST", f"{BASE}/asset-uploads", content=data,
                  headers={"Content-Type": "application/octet-stream", "Asset-Upload-Metadata": json.dumps(meta)})
    job = r.json()["job"]
    for _ in range(30):
        if job.get("status") != "in_progress":
            break
        await asyncio.sleep(1)
        job = (await api(CANVA, "GET", f"{BASE}/asset-uploads/{job['id']}")).json()["job"]
    if job.get("status") != "success":
        raise RuntimeError(f"Canva asset upload did not succeed: {job.get('error') or job.get('status')}")
    return {"assetId": job["asset"]["id"], "name": job["asset"].get("name")}


async def export_design(design_id: str, fmt: str = "pdf") -> dict:
    r = await api(CANVA, "POST", f"{BASE}/exports", json={"design_id": design_id, "format": {"type": fmt}})
    job = r.json()["job"]
    for _ in range(60):
        if job.get("status") != "in_progress":
            break
        await asyncio.sleep(1.5)
        job = (await api(CANVA, "GET", f"{BASE}/exports/{job['id']}")).json()["job"]
    if job.get("status") != "success":
        raise RuntimeError(f"Canva export failed: {job.get('error') or job.get('status')}")
    return {"urls": job.get("urls", []), "format": fmt}
