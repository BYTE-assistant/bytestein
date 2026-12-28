"""The BYTESTEIN file workspace (generated files, uploads, saved attachments)."""
from __future__ import annotations

import datetime as dt
import shutil
from pathlib import Path

from . import config
from .office import MIME


class FileError(Exception):
    pass


def resolve(rel_path: str) -> Path:
    p = (config.FILES_DIR / rel_path.lstrip("/")).resolve()
    if p != config.FILES_DIR and config.FILES_DIR not in p.parents:
        raise FileError("Path is outside the BYTESTEIN workspace.")
    return p


def info(p: Path) -> dict:
    st = p.stat()
    return {
        "path": str(p.relative_to(config.FILES_DIR)),
        "name": p.name,
        "dir": p.is_dir(),
        "size": st.st_size,
        "modified": dt.datetime.fromtimestamp(st.st_mtime, dt.timezone.utc).isoformat(),
        "type": p.suffix.lower().lstrip(".") if p.is_file() else "folder",
        "mime": MIME.get(p.suffix.lower(), "application/octet-stream"),
    }


def list_dir(rel_path: str = "") -> list[dict]:
    d = resolve(rel_path)
    if not d.is_dir():
        raise FileError("Not a folder.")
    items = [info(p) for p in d.iterdir() if not p.name.startswith(".")]
    return sorted(items, key=lambda i: (not i["dir"], i["name"].lower()))


def search(query: str, limit: int = 50) -> list[dict]:
    q = query.lower()
    out = [info(p) for p in config.FILES_DIR.rglob("*") if p.is_file() and q in p.name.lower()]
    return sorted(out, key=lambda i: i["modified"], reverse=True)[:limit]


def recent(limit: int = 20) -> list[dict]:
    out = [info(p) for p in config.FILES_DIR.rglob("*") if p.is_file() and not p.name.startswith(".")]
    return sorted(out, key=lambda i: i["modified"], reverse=True)[:limit]


def mkdir(rel_path: str) -> dict:
    p = resolve(rel_path)
    p.mkdir(parents=True, exist_ok=True)
    return info(p)


def move(src: str, dst: str) -> dict:
    s, d = resolve(src), resolve(dst)
    if not s.exists():
        raise FileError(f"{src} does not exist.")
    if d.is_dir():
        d = d / s.name
    if d.exists():
        raise FileError(f"{d.relative_to(config.FILES_DIR)} already exists.")
    d.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(str(s), str(d))
    return info(d)


def delete(rel_path: str) -> dict:
    p = resolve(rel_path)
    if p == config.FILES_DIR:
        raise FileError("Refusing to delete the workspace root.")
    if not p.exists():
        raise FileError(f"{rel_path} does not exist.")
    shutil.rmtree(p) if p.is_dir() else p.unlink()
    return {"deleted": rel_path}


def save_bytes(folder: str, filename: str, data: bytes) -> dict:
    name = Path(filename).name or "upload.bin"
    d = resolve(folder)
    d.mkdir(parents=True, exist_ok=True)
    p = d / name
    i = 2
    while p.exists():
        p = d / f"{Path(name).stem}_{i}{Path(name).suffix}"
        i += 1
    p.write_bytes(data)
    return info(p)
