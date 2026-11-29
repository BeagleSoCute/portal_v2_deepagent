"""ปลายทางที่ HTTP tool และ MCP server เรียกได้ ส่วนที่ตั้งจากหน้าเว็บ (POC)

รายชื่อที่ใช้จริง = env HTTP_TOOL_ALLOWED_HOSTS + ที่เก็บในไฟล์นี้
host จาก env เป็นนโยบายของ deployment ลบจากหน้าเว็บไม่ได้

POC: ยังไม่จำกัดว่าใครแก้ได้ (ยังไม่มี role ผู้ดูแล) และยังไม่ตรวจว่า host
resolve ไปเป็น IP ภายในหรือไม่ — ต้องทำทั้งสองอย่างก่อนใช้งานจริง
"""

from __future__ import annotations

import json
import os
import re
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

_LABEL = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
_HOST = re.compile(rf"^(?=.{{1,253}}$){_LABEL}(?:\.{_LABEL})*$")
_LOCK = threading.Lock()


def _path() -> Path:
    return Path(os.getenv("DATA_DIR", "./data")).resolve() / "settings" / "allowed_hosts.json"


def env_hosts() -> set[str]:
    raw = os.getenv("HTTP_TOOL_ALLOWED_HOSTS", "").strip()
    return {h.strip().lower() for h in raw.split(",") if h.strip()}


def _read() -> list[dict[str, Any]]:
    try:
        data = json.loads(_path().read_text(encoding="utf-8"))
    except FileNotFoundError:
        return []
    return [e for e in data if isinstance(e, dict) and e.get("host")]


def _write(entries: list[dict[str, Any]]) -> None:
    path = _path()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(entries, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(path)


def ui_hosts() -> set[str]:
    return {e["host"] for e in _read()}


def all_hosts() -> set[str]:
    return env_hosts() | ui_hosts()


def normalize(raw: str) -> str:
    """รับได้ทั้งชื่อ host และ URL เต็มที่วางมา แล้วคืนแค่ชื่อ host ตัวเล็ก"""
    text = raw.strip().lower()
    if "://" in text:
        text = urlparse(text).hostname or ""
    text = text.split("/")[0].rstrip(".")
    if "*" in text:
        raise ValueError("ยังไม่รองรับ wildcard ใส่ชื่อ host เต็ม เช่น mcp.example.com")
    if not _HOST.match(text):
        raise ValueError(f"'{raw.strip()}' ไม่ใช่ชื่อ host ที่ถูกต้อง ใส่แบบ mcp.example.com ไม่ต้องมี port")
    return text


def listing() -> list[dict[str, Any]]:
    """env ก่อน แล้วตามด้วยที่เพิ่มจากหน้าเว็บ เรียงตามชื่อ"""
    stored = {e["host"]: e for e in _read()}
    out: list[dict[str, Any]] = []
    for host in sorted(env_hosts()):
        out.append({"host": host, "source": "env", "note": "", "added_by": None, "added_at": None})
    for host in sorted(set(stored) - env_hosts()):
        e = stored[host]
        out.append({"host": host, "source": "ui", "note": e.get("note", ""),
                    "added_by": e.get("added_by"), "added_at": e.get("added_at")})
    return out


def add(raw: str, note: str, added_by: str | None) -> dict[str, Any]:
    host = normalize(raw)
    with _LOCK:
        if host in env_hosts():
            raise FileExistsError(f"{host} อนุญาตอยู่แล้วจาก env ของ server")
        entries = _read()
        if any(e["host"] == host for e in entries):
            raise FileExistsError(f"{host} อยู่ในรายการแล้ว")
        entry = {"host": host, "note": note.strip()[:200], "added_by": added_by,
                 "added_at": datetime.now(timezone.utc).isoformat(timespec="seconds")}
        _write([*entries, entry])
    return {**entry, "source": "ui"}


def remove(host: str) -> None:
    host = host.strip().lower()
    with _LOCK:
        if host in env_hosts():
            raise PermissionError(f"{host} ตั้งไว้ใน env ของ server ลบจากหน้าเว็บไม่ได้")
        entries = _read()
        kept = [e for e in entries if e["host"] != host]
        if len(kept) == len(entries):
            raise FileNotFoundError(f"ไม่มี {host} ในรายการ")
        _write(kept)
