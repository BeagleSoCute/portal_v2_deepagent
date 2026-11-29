"""ประวัติแชทของผู้ใช้กับ agent ที่บันทึกแล้ว เก็บเป็นไฟล์ (POC)

layout:
  data/chats/<chat_id>/meta.json     <- {id, agent_id, owner, title, created_at, updated_at, turns}
  data/chats/<chat_id>/events.jsonl  <- event ที่ส่งให้หน้าเว็บ ต่อท้ายทีละ run หน้าเว็บ replay ได้ตรงกับตอนคุยสด

แชทเป็นของคนที่สร้าง คนอื่นเปิดไม่ได้ ความจำของ agent อยู่ใน checkpointer ซึ่งยังเป็น
InMemorySaver ถ้า backend รีสตาร์ท history_messages() ใช้ปูบทสนทนาเดิมกลับเข้าไปแทน
"""

from __future__ import annotations

import json
import os
import shutil
import threading
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

_LOCK = threading.Lock()
TITLE_MAX = 80
# แชทที่กดสร้างแล้วไม่ได้พิมพ์อะไรเลย ลบทิ้งเมื่อเก่ากว่านี้
EMPTY_TTL = timedelta(hours=1)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def title_from(message: str) -> str:
    text = " ".join(message.split())
    return text if len(text) <= TITLE_MAX else text[: TITLE_MAX - 1] + "…"


class ChatStore:
    def __init__(self, root: str | Path | None = None):
        self.root = Path(root or os.getenv("DATA_DIR", "./data")).resolve() / "chats"
        self.root.mkdir(parents=True, exist_ok=True)
        # แชทที่กำลังมี run อยู่ หน้าเว็บโชว์จุดว่ากำลังตอบ (หายเมื่อรีสตาร์ท ซึ่งถูกต้อง)
        self.running: set[str] = set()

    # -- paths
    def _dir(self, chat_id: str) -> Path:
        if not chat_id.isalnum():
            raise FileNotFoundError(chat_id)
        return self.root / chat_id

    def _read_meta(self, chat_id: str) -> dict[str, Any]:
        try:
            return json.loads((self._dir(chat_id) / "meta.json").read_text(encoding="utf-8"))
        except (FileNotFoundError, json.JSONDecodeError) as exc:
            raise FileNotFoundError(f"ไม่พบแชท {chat_id}") from exc

    def _write_meta(self, meta: dict[str, Any]) -> None:
        path = self._dir(meta["id"]) / "meta.json"
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(path)

    def _public(self, meta: dict[str, Any]) -> dict[str, Any]:
        return {k: meta[k] for k in ("id", "agent_id", "title", "created_at", "updated_at", "turns")} | {
            "running": meta["id"] in self.running
        }

    # -- read
    def get(self, owner: str, chat_id: str) -> dict[str, Any]:
        meta = self._read_meta(chat_id)
        if meta.get("owner") != owner:
            raise FileNotFoundError(f"ไม่พบแชท {chat_id}")    # ไม่บอกว่ามีอยู่แต่เป็นของคนอื่น
        return meta

    def for_owner(self, owner: str, agent_ids: set[str]) -> list[dict[str, Any]]:
        """แชทของ owner ที่ agent ยังอยู่ ใหม่สุดก่อน ระหว่างนั้นเก็บกวาดแชทว่างที่ค้างไว้นาน"""
        out: list[dict[str, Any]] = []
        cutoff = datetime.now(timezone.utc) - EMPTY_TTL
        for d in self.root.iterdir():
            if not d.is_dir():
                continue
            try:
                meta = self._read_meta(d.name)
            except FileNotFoundError:
                continue
            if meta.get("owner") != owner:
                continue
            if (meta.get("turns", 0) == 0 and d.name not in self.running
                    and datetime.fromisoformat(meta["created_at"]) < cutoff):
                shutil.rmtree(d, ignore_errors=True)
                continue
            if meta.get("agent_id") in agent_ids:
                out.append(self._public(meta))
        return sorted(out, key=lambda m: m["updated_at"], reverse=True)

    def events(self, chat_id: str) -> list[dict[str, Any]]:
        path = self._dir(chat_id) / "events.jsonl"
        if not path.exists():
            return []
        out = []
        for line in path.read_text(encoding="utf-8").splitlines():
            if line.strip():
                out.append(json.loads(line))
        return out

    def detail(self, owner: str, chat_id: str) -> dict[str, Any]:
        return self._public(self.get(owner, chat_id)) | {"events": self.events(chat_id)}

    def history_messages(self, chat_id: str) -> list[dict[str, str]]:
        """บทสนทนาเดิมเป็นข้อความล้วน ใช้ปูให้ agent เมื่อความจำใน checkpointer หายไปแล้ว"""
        messages: list[dict[str, str]] = []
        for e in self.events(chat_id):
            if e["event"] == "user":
                messages.append({"role": "user", "content": e["data"]["text"]})
            elif e["event"] == "token" and e["data"].get("node") in (None, "model"):
                if messages and messages[-1]["role"] == "assistant":
                    messages[-1]["content"] += e["data"]["text"]
                else:
                    messages.append({"role": "assistant", "content": e["data"]["text"]})
        return messages

    # -- write
    def create(self, owner: str, agent_id: str) -> dict[str, Any]:
        chat_id = uuid.uuid4().hex[:12]
        now = _now()
        meta = {"id": chat_id, "agent_id": agent_id, "owner": owner, "title": "",
                "created_at": now, "updated_at": now, "turns": 0}
        with _LOCK:
            self._dir(chat_id).mkdir(parents=True)
            self._write_meta(meta)
        return self._public(meta)

    def rename(self, owner: str, chat_id: str, title: str) -> dict[str, Any]:
        with _LOCK:
            meta = self.get(owner, chat_id)
            meta["title"] = title_from(title)
            self._write_meta(meta)
        return self._public(meta)

    def delete(self, owner: str, chat_id: str) -> None:
        with _LOCK:
            self.get(owner, chat_id)
            shutil.rmtree(self._dir(chat_id))

    def begin_turn(self, chat_id: str, message: str | None) -> None:
        """เริ่ม run: ตั้งชื่อแชทจากข้อความแรก และนับ turn"""
        with _LOCK:
            meta = self._read_meta(chat_id)
            if message is not None:
                meta["turns"] = meta.get("turns", 0) + 1
                if not meta["title"]:
                    meta["title"] = title_from(message)
            meta["updated_at"] = _now()
            self._write_meta(meta)

    def append(self, chat_id: str, events: list[dict[str, Any]]) -> None:
        if not events:
            return
        with _LOCK:
            if not self._dir(chat_id).exists():      # ถูกลบระหว่าง run
                return
            with (self._dir(chat_id) / "events.jsonl").open("a", encoding="utf-8") as f:
                for e in events:
                    f.write(json.dumps(e, ensure_ascii=False, default=str) + "\n")


def compact(events: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """รวม token ของโมเดลที่ต่อกันเป็นก้อนเดียว ไฟล์จะได้ไม่บวมเป็นหมื่นบรรทัด

    token ของ node อื่น (เช่นผลของ tool) ไม่รวม เพราะหน้าเว็บใช้แต่ละอันแทนผลของ tool หนึ่งตัว
    """
    out: list[dict[str, Any]] = []
    for e in events:
        if e["event"] == "step":
            continue
        last = out[-1] if out else None
        if (e["event"] == "token" and last and last["event"] == "token"
                and e["data"].get("node") in (None, "model")
                and last["data"].get("node") == e["data"].get("node")):
            last["data"] = {**last["data"], "text": last["data"]["text"] + e["data"]["text"]}
        else:
            out.append({"event": e["event"], "data": dict(e["data"]) if isinstance(e["data"], dict) else e["data"]})
    return out
