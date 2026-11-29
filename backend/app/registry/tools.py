"""ToolRegistry — จุดเดียวที่ "ชื่อใน JSON" กลายเป็น "ฟังก์ชันจริง".

สามชนิด:
  builtin : ฟังก์ชันที่ dev ลงทะเบียนไว้ในโค้ด user แค่เลือก + ใส่ params
  http    : ประกาศ REST endpoint แบบ declarative -> gen เป็น tool ให้อัตโนมัติ
  mcp     : ดึงจาก remote MCP server

POC นี้ built-in เป็น mock ทั้งหมด (ตกลงกันไว้) จะได้เดโมได้โดยไม่ต้องต่อระบบจริง
เพิ่ม tool ใหม่ = เพิ่ม @builtin ตัวเดียวในไฟล์นี้ ฟอร์มฝั่ง UI จะมีตัวเลือกใหม่เอง
"""

from __future__ import annotations

import ast
import json
import operator
import os
import random
from datetime import datetime, timezone
from typing import Any, Callable
from urllib.parse import urlparse

from langchain_core.tools import StructuredTool, tool

# --------------------------------------------------------------------------- builtin

_BUILTINS: dict[str, dict[str, Any]] = {}


def builtin(ref: str, *, label: str, params_schema: dict[str, Any] | None = None):
    """ลงทะเบียน builtin tool. `params_schema` คือ config ที่ user ตั้งได้จากฟอร์ม
    (ไม่ใช่ argument ที่ agent ส่งมา)."""

    def deco(factory: Callable[..., Any]):
        _BUILTINS[ref] = {
            "ref": ref,
            "label": label,
            "params_schema": params_schema or {"type": "object", "properties": {}},
            "factory": factory,
            "doc": (factory.__doc__ or "").strip(),
        }
        return factory

    return deco


@builtin(
    "mock_web_search",
    label="Mock web search",
    params_schema={
        "type": "object",
        "properties": {"max_results": {"type": "integer", "default": 3, "minimum": 1, "maximum": 10}},
    },
)
def _mock_web_search(max_results: int = 3):
    """ค้นเว็บ (mock) — คืนผลลัพธ์สมมติที่หน้าตาเหมือนของจริง"""

    @tool("mock_web_search")
    def _t(query: str) -> str:
        """Search the web for a query and return a list of results with title, url and snippet."""
        rows = [
            {
                "title": f"{query} — overview ({i + 1})",
                "url": f"https://example.invalid/{query.replace(' ', '-').lower()}/{i + 1}",
                "snippet": f"[MOCK] ผลการค้นหาจำลองอันดับ {i + 1} สำหรับ '{query}'.",
            }
            for i in range(max_results)
        ]
        return json.dumps(rows, ensure_ascii=False, indent=2)

    return _t


@builtin(
    "mock_crm_lookup",
    label="Mock CRM lookup",
    params_schema={"type": "object", "properties": {}},
)
def _mock_crm_lookup():
    """ดึงข้อมูลลูกค้าจาก CRM (mock)"""

    @tool("mock_crm_lookup")
    def _t(customer_id: str) -> str:
        """Look up a customer record by id. Returns tier, open tickets and MRR."""
        rnd = random.Random(customer_id)
        rec = {
            "customer_id": customer_id,
            "name": f"[MOCK] Customer {customer_id.upper()}",
            "tier": rnd.choice(["free", "pro", "enterprise"]),
            "open_tickets": rnd.randint(0, 5),
            "mrr_thb": rnd.choice([0, 1500, 12000, 88000]),
            # ใส่ไว้ให้ middleware pii_redaction มีของให้ปิดจริง ตอนเดโม
            "contact_email": f"{customer_id.lower()}@example.invalid",
            "contact_phone": f"08{rnd.randint(10000000, 99999999)}",
            "note": "ข้อมูลจำลอง ไม่ใช่ของจริง",
        }
        return json.dumps(rec, ensure_ascii=False, indent=2)

    return _t


_SAFE_OPS = {
    ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul,
    ast.Div: operator.truediv, ast.Pow: operator.pow, ast.Mod: operator.mod,
    ast.FloorDiv: operator.floordiv, ast.USub: operator.neg, ast.UAdd: operator.pos,
}


def _safe_eval(node: ast.AST) -> float:
    if isinstance(node, ast.Expression):
        return _safe_eval(node.body)
    if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
        return node.value
    if isinstance(node, ast.BinOp) and type(node.op) in _SAFE_OPS:
        return _SAFE_OPS[type(node.op)](_safe_eval(node.left), _safe_eval(node.right))
    if isinstance(node, ast.UnaryOp) and type(node.op) in _SAFE_OPS:
        return _SAFE_OPS[type(node.op)](_safe_eval(node.operand))
    raise ValueError("นิพจน์นี้ไม่อนุญาต — รับเฉพาะเลขและ + - * / % // **")


@builtin("calculator", label="Calculator", params_schema={"type": "object", "properties": {}})
def _calculator():
    """คำนวณเลขคณิตแบบปลอดภัย (ไม่ใช่ eval)"""

    @tool("calculator")
    def _t(expression: str) -> str:
        """Evaluate an arithmetic expression, e.g. '(1200 * 12) / 4'."""
        try:
            return str(_safe_eval(ast.parse(expression, mode="eval")))
        except Exception as exc:  # noqa: BLE001
            return f"error: {exc}"

    return _t


@builtin("current_time", label="Current time", params_schema={"type": "object", "properties": {}})
def _current_time():
    """เวลาปัจจุบัน UTC"""

    @tool("current_time")
    def _t() -> str:
        """Return the current UTC time in ISO-8601 format."""
        return datetime.now(timezone.utc).isoformat()

    return _t


# --------------------------------------------------------------------------- http

def allowed_hosts() -> set[str]:
    """ปลายทางที่ HTTP tool และ MCP server เรียกได้ = env + ที่ตั้งจากหน้าเว็บ · ว่าง = บล็อกหมด"""
    from .. import allowed_hosts as hosts_store

    return hosts_store.all_hosts()


def host_problem(url: str) -> str | None:
    """เหตุผลที่เรียก url นี้ไม่ได้ เป็นคำสำหรับ user · None = เรียกได้ (กัน SSRF)"""
    parts = urlparse(url)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        return f"'{url}' ต้องเป็นที่อยู่แบบ http:// หรือ https://"
    host = parts.hostname.lower()
    if host not in allowed_hosts():
        return f"ปลายทาง '{host}' ยังไม่อยู่ในรายการที่ผู้ดูแลระบบอนุญาต"
    return None


def build_http_tool(ref: str, description: str, spec: Any) -> Any:
    """แปลง HttpToolSpec (ข้อมูลล้วน) -> StructuredTool.

    egress allowlist เป็น Tier B: user ตั้งไม่ได้จากฟอร์ม อยู่ใน env ของ deployment
    """
    import httpx

    from .. import secrets_store

    if problem := host_problem(spec.url_template):
        raise RuntimeError(f"tool '{ref}': {problem}")

    def _headers() -> dict[str, str]:
        h: dict[str, str] = {}
        auth = spec.auth
        if auth.type != "none":
            if not auth.secret_ref:
                raise RuntimeError(f"tool '{ref}': ต้องเลือก secret สำหรับ login")
            value = secrets_store.resolve(auth.secret_ref)
            if not value:
                raise RuntimeError(f"tool '{ref}': ยังไม่มี secret ชื่อ '{auth.secret_ref}' ในหน้า Secrets")
            if auth.type == "bearer":
                h["Authorization"] = f"Bearer {value}"
            else:
                h[auth.header_name or "X-API-Key"] = value
        return h

    def _call(**kwargs: Any) -> str:
        url = spec.url_template
        path_args = {k: v for k, v in kwargs.items()
                     if "{" + k + "}" in spec.url_template}
        for k, v in path_args.items():
            url = url.replace("{" + k + "}", str(v))

        params = {k: kwargs[k] for k in spec.query_params if k in kwargs}
        body = {k: kwargs[k] for k in spec.body_params if k in kwargs}

        with httpx.Client(timeout=spec.timeout_s, follow_redirects=False) as client:
            resp = client.request(
                spec.method, url, params=params or None,
                json=body or None, headers=_headers(),
            )
        text = resp.text[:20_000]
        return f"HTTP {resp.status_code}\n{text}"

    return StructuredTool.from_function(
        func=_call,
        name=ref,
        description=description,
        args_schema=spec.input_schema,
    )


# --------------------------------------------------------------------------- mcp

# spec ใช้ชื่อสั้น "http" ส่วน adapter เรียกว่า streamable_http
_MCP_TRANSPORTS = {"http": "streamable_http", "sse": "sse"}


def mcp_connection(server: Any) -> dict[str, Any]:
    """McpServer ใน spec -> config ของ adapter · header ค่า "secret:NAME" ถูกแทนด้วยค่าจริง"""
    from .. import secrets_store

    if problem := host_problem(server.url):
        raise RuntimeError(problem)
    headers: dict[str, str] = {}
    for key, value in server.headers.items():
        if value.startswith(secrets_store.SECRET_PREFIX):
            name = value[len(secrets_store.SECRET_PREFIX):]
            real = secrets_store.resolve(name)
            if not real:
                raise RuntimeError(f"ไม่พบค่า '{name}' บน server — ให้ผู้ดูแลตั้งตัวแปร env ชื่อนี้ แล้วรีสตาร์ท backend")
            headers[key] = real
        else:
            headers[key] = value
    conf: dict[str, Any] = {"transport": _MCP_TRANSPORTS[server.transport], "url": server.url}
    if headers:
        conf["headers"] = headers
    return conf


def _run_async(coro: Any) -> Any:
    """factory เป็น sync แต่ถูกเรียกจาก endpoint ที่มี event loop อยู่แล้ว จึงรันใน thread แยก"""
    import asyncio
    from concurrent.futures import ThreadPoolExecutor

    with ThreadPoolExecutor(max_workers=1) as pool:
        return pool.submit(asyncio.run, coro).result(timeout=60)


def list_mcp_tools(server: Any) -> list[Any]:
    """tool ทั้งหมดที่ server นี้มี — ใช้ทั้งตอนสร้าง agent และตอนให้ user เลือกในฟอร์ม"""
    from langchain_mcp_adapters.client import MultiServerMCPClient

    client = MultiServerMCPClient({"server": mcp_connection(server)})
    try:
        return _run_async(client.get_tools())
    except BaseException as exc:  # noqa: BLE001 — the adapter wraps the real error in ExceptionGroups
        raise RuntimeError(_mcp_problem(exc)) from exc


def _mcp_problem(exc: BaseException) -> str:
    """ข้อความที่ user อ่านรู้เรื่อง แทน 'unhandled errors in a TaskGroup'"""
    import httpx

    leaf = exc
    while isinstance(leaf, BaseExceptionGroup) and leaf.exceptions:
        leaf = leaf.exceptions[0]
    if isinstance(leaf, httpx.HTTPStatusError):
        code = leaf.response.status_code
        if code in (401, 403):
            return f"server ปฏิเสธการเชื่อมต่อ ({code}) token ใน header ผิดหรือไม่ได้ใส่"
        if code == 404:
            return "ไม่พบ MCP ที่ URL นี้ (404) ตรวจ path เช่น /mcp"
        return f"server ตอบกลับ HTTP {code}"
    if isinstance(leaf, httpx.ConnectError):
        return "ต่อ server ไม่ได้ ตรวจ URL ว่า server เปิดอยู่ และเครื่องนี้เข้าถึงได้"
    if isinstance(leaf, httpx.TimeoutException):
        return "server ไม่ตอบภายในเวลาที่กำหนด"
    return f"{type(leaf).__name__}: {leaf}"[:500]


def build_mcp_tools(servers: dict[str, Any], entries: list[Any]) -> list[Any]:
    """tool จาก remote MCP server ตามที่ spec เลือกไว้ (include / exclude)."""
    keep: list[Any] = []
    for e in entries:
        server = servers.get(e.server)
        if server is None:
            raise RuntimeError(f"ไม่พบ MCP server '{e.server}'")
        try:
            tools = list_mcp_tools(server)
        except Exception as exc:  # noqa: BLE001
            raise RuntimeError(f"ต่อ MCP server '{e.server}' ไม่ได้: {exc}") from exc
        for t in tools:
            name = getattr(t, "name", "")
            if e.include_tools and name not in e.include_tools:
                continue
            if e.exclude_tools and name in e.exclude_tools:
                continue
            keep.append(t)
    return keep


# --------------------------------------------------------------------------- public

def resolve_builtin(ref: str, params: dict[str, Any]) -> Any:
    entry = _BUILTINS.get(ref)
    if entry is None:
        raise RuntimeError(f"ไม่รู้จัก builtin tool '{ref}' — มีให้เลือก: {', '.join(sorted(_BUILTINS))}")
    return entry["factory"](**params)


def describe() -> list[dict[str, Any]]:
    return [
        {"kind": "builtin", "ref": e["ref"], "label": e["label"],
         "doc": e["doc"], "params_schema": e["params_schema"]}
        for e in sorted(_BUILTINS.values(), key=lambda x: x["ref"])
    ]
