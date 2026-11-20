"""Secrets — token และ API key ที่ tool ใช้ ตั้งจากหน้าเว็บแทน env ของ server.

เก็บเหมือน API key ของ Connection: เข้ารหัสก่อนลงดิสก์ และไม่เคยส่งค่าจริงกลับไป browser
spec อ้าง secret ด้วยชื่ออย่างเดียว (HTTP tool: auth.secret_ref, MCP: header ค่า "secret:NAME")
จึง export spec ข้ามเครื่องได้โดยไม่พาค่าลับติดไปด้วย

ชื่อที่ไม่พบในที่นี่จะลองอ่านจาก env ของ server เป็นทางสำรอง
เพื่อให้ spec เก่าที่อ้าง env ยังทำงานได้ แต่หน้าเว็บแสดงเฉพาะ secret ที่เก็บในนี้
"""

from __future__ import annotations

import json
import os
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from pydantic import BaseModel, ConfigDict, Field

from . import crypto

NAME = r"^[A-Z][A-Z0-9_]{0,63}$"
SECRET_PREFIX = "secret:"


class Secret(BaseModel):
    """รูปที่เก็บลงดิสก์ — ค่าอยู่ในรูป ciphertext เท่านั้น"""

    model_config = ConfigDict(extra="forbid")

    name: str = Field(pattern=NAME)
    description: str = ""
    value_enc: str
    created_at: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())
    updated_at: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())

    def public(self) -> dict[str, Any]:
        try:
            masked = crypto.mask(crypto.decrypt(self.value_enc))
        except Exception:  # noqa: BLE001 — กุญแจเปลี่ยน ถอดไม่ได้ ยังแสดงรายการได้
            masked = "ถอดรหัสไม่ได้"
        return {
            "name": self.name,
            "description": self.description,
            "value_masked": masked,
            "updated_at": self.updated_at,
        }


class SecretInput(BaseModel):
    """รูปที่รับจากฟอร์ม — value เป็น write-only เว้นว่างตอนแก้ = คงค่าเดิม"""

    model_config = ConfigDict(extra="forbid")

    name: str = Field(pattern=NAME, description="ตัวพิมพ์ใหญ่ ตัวเลข และ _ เช่น CRM_TOKEN")
    description: str = Field(default="", max_length=500)
    value: str | None = None


class SecretStore:
    def __init__(self, root: str | Path | None = None):
        self.root = Path(root or os.getenv("DATA_DIR", "./data")).resolve() / "secrets"
        self.root.mkdir(parents=True, exist_ok=True)

    def _file(self, name: str) -> Path:
        if not re.fullmatch(NAME, name):
            raise FileNotFoundError(f"ไม่พบ secret '{name}'")
        return self.root / f"{name}.json"

    def list(self) -> list[Secret]:
        out = []
        for f in sorted(self.root.glob("*.json")):
            try:
                out.append(Secret.model_validate(json.loads(f.read_text(encoding="utf-8"))))
            except Exception:  # noqa: BLE001
                continue
        return out

    def get(self, name: str) -> Secret:
        f = self._file(name)
        if not f.exists():
            raise FileNotFoundError(f"ไม่พบ secret '{name}'")
        return Secret.model_validate(json.loads(f.read_text(encoding="utf-8")))

    def exists(self, name: str) -> bool:
        try:
            return self._file(name).exists()
        except FileNotFoundError:
            return False

    def create(self, data: SecretInput) -> Secret:
        if self.exists(data.name):
            raise ValueError(f"มี secret ชื่อ '{data.name}' อยู่แล้ว")
        if not data.value:
            raise ValueError("ต้องใส่ค่าของ secret")
        secret = Secret(name=data.name, description=data.description, value_enc=crypto.encrypt(data.value))
        self._write(secret)
        return secret

    def update(self, name: str, data: SecretInput) -> Secret:
        """เปลี่ยนชื่อไม่ได้ เพราะ spec อ้างด้วยชื่อ — ต้องสร้างใหม่แล้วลบตัวเก่า"""
        secret = self.get(name)
        secret.description = data.description
        if data.value:
            secret.value_enc = crypto.encrypt(data.value)
        secret.updated_at = datetime.now(timezone.utc).isoformat()
        self._write(secret)
        return secret

    def delete(self, name: str) -> None:
        self._file(self.get(name).name).unlink(missing_ok=True)

    def _write(self, secret: Secret) -> None:
        p = self._file(secret.name)
        p.write_text(json.dumps(secret.model_dump(mode="json"), ensure_ascii=False, indent=2), encoding="utf-8")
        try:
            p.chmod(0o600)
        except OSError:
            pass


def resolve(name: str) -> str | None:
    """ค่าจริงของ secret — จากหน้า Secrets ก่อน แล้วค่อยลอง env ของ server"""
    store = SecretStore()
    if store.exists(name):
        return crypto.decrypt(store.get(name).value_enc)
    return os.getenv(name) or None


def available(name: str) -> bool:
    return SecretStore().exists(name) or bool(os.getenv(name))
