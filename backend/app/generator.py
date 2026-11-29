"""ร่าง AgentSpec จากคำบรรยาย และแก้ draft ตามคำสั่ง ด้วย LLM ของ connection ที่ user เลือก.

หลักการ:
  - ผลลัพธ์เป็น draft เสมอ ไม่บันทึกเอง user ต้องตรวจและกดบันทึกเอง
  - ใช้เฉพาะ builtin tool และ guardrail ที่ระบบมีจริง (ส่งรายการให้ LLM เลือก)
  - ไม่ร่าง HTTP tool, MCP server หรือ secret เพราะ LLM จะเดาที่อยู่ระบบภายในเอง
    ถ้างานต้องใช้ จะบอกเป็นรายการ "ต้องเพิ่มเอง" แทน
  - Python tool ร่างได้ แต่ผ่าน AST guard ชุดเดียวกับที่ user วางเอง และไม่รันตอนร่าง
  - ตรวจด้วย AgentSpec + validate_refs ถ้าไม่ผ่านจะส่งปัญหากลับให้ LLM แก้ (สูงสุด MAX_ATTEMPTS รอบ)

ไม่ใช้ structured output ของ provider เพราะ AgentSpec มี union หลายชนิด ซึ่งแต่ละ provider
รองรับไม่เท่ากัน ให้ตอบเป็น JSON ล้วนแล้ว parse เองทำงานได้กับทุก connection
"""

from __future__ import annotations

import copy
import json
import logging
import re
import time
from typing import Any, Callable

from .connections import Connection, build_chat_model
from .registry import middleware as mw_registry
from .registry import python_tools
from .registry import tools as tool_registry
from .spec import AgentSpec, HttpTool, McpTool, PythonTool

log = logging.getLogger("agent.generator")

MAX_ATTEMPTS = 3
MAX_OUTPUT_TOKENS = 8000
MAX_INPUT_CHARS = 4000
# คำตอบถูก stream มา timeout นี้คือเวลาที่ยอมให้ LLM เงียบไปเฉย ๆ ไม่ใช่เวลาทั้งหมด
# model แบบคิดก่อนตอบ (gpt-5, glm) บางตัวคิดเงียบ ๆ ไม่ส่งอะไรมาเลยเป็นนาที จึงเผื่อไว้ยาว
IDLE_TIMEOUT_S = 180
# เวลารวมทุกรอบ เกินแล้วหยุดพร้อมบอก user แทนการรอไปเรื่อย ๆ
TOTAL_BUDGET_S = 420
# งานแก้ spec ไม่ต้องคิดลึก ลดการคิดลงเร็วขึ้นมาก (วัดกับ gateway จริง: glm-5.3-flash 65s -> 12s)
# ค่า default บาง model ใช้ token หมดไปกับการคิดจนไม่ได้เขียนคำตอบเลย
REASONING_EFFORT = "low"

# on_event รับ dict สถานะ เช่น {"phase": "writing", "attempt": 1, "chars": 1200}
# ถ้า user ยกเลิก on_event จะ raise Cancelled เพื่อหยุดงานกลางทาง
OnEvent = Callable[[dict[str, Any]], None]


class Cancelled(Exception):
    """user ปิดหน้าหรือกดยกเลิกระหว่างที่ AI กำลังเขียน"""


class GenerationError(Exception):
    """ร่างไม่สำเร็จ ข้อความเป็นคำสำหรับ user"""


# --------------------------------------------------------------------------- prompt

def _catalog() -> str:
    """สิ่งที่ agent ใช้ได้จริงในระบบนี้ — LLM ต้องเลือกจากรายการนี้เท่านั้น"""
    tools = [t for t in tool_registry.describe() if not t["ref"].startswith("mock_")]
    lines = ["Builtin tools (kind \"builtin\", ใช้ ref ตามนี้เท่านั้น):"]
    for t in tools:
        params = json.dumps((t.get("params_schema") or {}).get("properties") or {}, ensure_ascii=False)
        lines.append(f"- {t['ref']}: {t['doc'] or t['label']} · params: {params}")

    lines.append("\nGuardrails (ใส่ใน \"middleware\" ใช้ ref ตามนี้เท่านั้น):")
    for m in mw_registry.describe():
        params = json.dumps((m["params_schema"] or {}).get("properties") or {}, ensure_ascii=False)
        lines.append(f"- {m['ref']}: {m['label']} · params: {params}")

    py = python_tools.describe()
    if py["enabled"]:
        lines.append(
            "\nPython tool (kind \"python\") สร้างได้เมื่อไม่มี builtin ที่ทำงานนั้นได้ กติกา:\n"
            "- โค้ดต้องมี def run(...) ระดับบนสุด มี type hint ทุก argument และมี docstring อธิบายว่าใช้เมื่อไร\n"
            f"- import ได้เฉพาะ: {', '.join(py['allowed_imports'])}\n"
            f"- ห้ามใช้: {', '.join(py['blocked_names'])} และห้ามแตะ attribute แบบ __xxx__\n"
            "- เขียนไฟล์ให้ user ดาวน์โหลดด้วย save_file(name, data) ซึ่งคืน path ของไฟล์\n"
            "- คืนค่าเป็น dict หรือ str ที่อ่านเข้าใจ\n"
            "- ใส่ input_schema เป็น null และ timeout_s ไม่เกิน 30"
        )
    else:
        lines.append("\nPython tool ถูกปิดในระบบนี้ ห้ามสร้าง tool ชนิด python")
    return "\n".join(lines)


SPEC_SHAPE = """{
  "name": "slug ภาษาอังกฤษ a-z 0-9 - _ ขึ้นต้นด้วยตัวอักษร",
  "description": "อธิบายสั้น ๆ ว่า agent นี้ทำอะไร (ภาษาเดียวกับ user)",
  "instructions": "system prompt ละเอียด: บทบาท, ขั้นตอน, กฎ, รูปแบบคำตอบ, เมื่อไรต้องถามกลับ",
  "tools": [ {"kind": "builtin", "ref": "...", "params": {}} | {"kind": "python", "ref": "slug", "description": "", "code": "...", "input_schema": null, "timeout_s": 15} ],
  "hitl": {"interrupt_on": {"ชื่อ tool": true}},
  "middleware": [ {"ref": "...", "params": {}} ],
  "skills": [ {"name": "slug", "description": "ใช้เมื่อไร", "body": "markdown"} ],
  "memory": [ {"name": "AGENTS.md", "body": "ข้อมูลที่ agent ต้องรู้ทุกครั้ง"} ],
  "subagents": [ {"name": "slug", "description": "ตัวหลักโยนงานให้เมื่อไร", "system_prompt": "...", "model": null, "connection": null, "tools": ["ชื่อ tool ที่ประกาศใน tools"], "mode": "isolated"} ],
  "limits": {"max_steps": 30, "run_timeout_s": 180, "max_tokens_per_run": 100000}
}"""

RULES = """กฎการออกแบบ:
- เขียน instructions ให้ละเอียดพอที่ agent จะทำงานได้จริง ใช้ภาษาเดียวกับที่ user ใช้บรรยาย
- ใส่ tool เท่าที่จำเป็นกับงาน ถ้างานไม่ต้องใช้ tool ให้ tools เป็น []
- tool ที่มีผลข้างเคียงหรือเข้าถึงข้อมูลลูกค้า ให้ต้องอนุมัติใน hitl.interrupt_on
- ใช้ skills เมื่อมีเกณฑ์หรือขั้นตอนยาวที่ใช้เฉพาะบางงาน ใช้ memory เมื่อเป็นข้อมูลที่ต้องรู้ทุกครั้ง
- ใช้ subagents เฉพาะเมื่องานแยกเป็นส่วนย่อยที่ทำแยกกันได้จริง
- ห้ามสร้าง tool ชนิด http หรือ mcp และห้ามใส่ secret, URL ของระบบภายใน หรือ API key
  ถ้างานต้องต่อระบบอื่น (CRM, ฐานข้อมูล, API ภายใน) ให้เขียนลงใน "todo" ว่า user ต้องเพิ่ม tool อะไรเอง
- ห้ามแต่งข้อมูลจริงของบริษัท ถ้าต้องใช้ข้อมูลที่ไม่รู้ ให้เขียนลง "todo"
- ไม่ต้องใส่ "model", "id", "version" ระบบใส่ให้เอง"""

DRAFT_FORMAT = """ตอบเป็น JSON object เดียว ไม่มีข้อความอื่น ไม่มี markdown:
{"spec": <AgentSpec>, "summary": "สรุปสั้น ๆ ว่าร่างอะไร", "todo": ["สิ่งที่ user ต้องทำเอง"]}"""

# แก้ draft: ให้ส่งเฉพาะส่วนที่เปลี่ยน ระบบรวมกับของเดิมเอง
# agent ที่ใหญ่ (มีโค้ด Python หลายตัว) ไม่ต้องเขียนใหม่ทั้งก้อนทุกครั้ง ซึ่งเป็นส่วนที่กินเวลาที่สุด
REFINE_FORMAT = """ตอบเฉพาะส่วนที่เปลี่ยน ไม่ต้องส่ง spec ทั้งก้อน เป็น JSON object เดียว ไม่มีข้อความอื่น ไม่มี markdown:
{"changes": {
   "name" / "description" / "instructions" / "limits" / "hitl": ค่าใหม่ทั้งค่า ใส่เฉพาะ key ที่เปลี่ยน,
   "tools":      {"upsert": [tool ทั้งตัว], "remove": ["ref"]},
   "skills":     {"upsert": [skill ทั้งตัว], "remove": ["name"]},
   "memory":     {"upsert": [memory ทั้งตัว], "remove": ["name"]},
   "subagents":  {"upsert": [subagent ทั้งตัว], "remove": ["name"]},
   "middleware": {"upsert": [guardrail ทั้งตัว], "remove": ["ref"]}
 },
 "summary": "สรุปสั้น ๆ ว่าเปลี่ยนอะไร", "todo": ["สิ่งที่ user ต้องทำเอง"]}
กติกา:
- key ที่ไม่ได้เปลี่ยน ห้ามใส่ใน changes
- upsert ที่ชื่อ (ref หรือ name) ตรงกับของเดิมคือแทนที่ตัวนั้นทั้งตัว ไม่ตรงคือเพิ่มใหม่
- hitl ถ้าเปลี่ยน ให้ส่ง hitl ทั้งก้อน (interrupt_on ครบทุก tool ที่ต้องอนุมัติ)"""


def _system_prompt(output_format: str = DRAFT_FORMAT) -> str:
    return (
        "คุณเป็นผู้ช่วยออกแบบ AI agent ให้ระบบ Agent Builder ขององค์กร "
        "agent ทำงานบน deepagents (มี planning, ไฟล์, subagent อยู่แล้วในตัว)\n\n"
        f"รูปแบบ AgentSpec:\n{SPEC_SHAPE}\n\n{_catalog()}\n\n{RULES}\n\n{output_format}"
    )


def _editable(spec: AgentSpec) -> dict[str, Any]:
    """ส่วนของ spec ที่ส่งให้ LLM แก้ — ตัดสิ่งที่ระบบคุมเองออก"""
    data = spec.model_dump(mode="json", exclude={"id", "version", "updated_at", "schema_version", "model",
                                                  "response_format", "backend_preset"})
    return data


# --------------------------------------------------------------------------- parse + validate

def _extract_json(text: str) -> dict[str, Any]:
    text = text.strip()
    fenced = re.search(r"```(?:json)?\s*(\{.*\})\s*```", text, re.S)
    if fenced:
        text = fenced.group(1)
    else:
        start, end = text.find("{"), text.rfind("}")
        if start < 0 or end < start:
            raise ValueError("คำตอบไม่มี JSON")
        text = text[start:end + 1]
    data = json.loads(text)
    if not isinstance(data, dict) or not (isinstance(data.get("spec"), dict) or isinstance(data.get("changes"), dict)):
        raise ValueError('JSON ต้องมี key "spec" หรือ "changes" เป็น object')
    return data


# key ของแต่ละรายการใน spec ที่ใช้จับคู่ upsert/remove
_LIST_KEYS: dict[str, Callable[[dict[str, Any]], str]] = {
    "tools": lambda t: str(t.get("server") if t.get("kind") == "mcp" else t.get("ref")),
    "skills": lambda s: str(s.get("name")),
    "memory": lambda m: str(m.get("name")),
    "subagents": lambda s: str(s.get("name")),
    "middleware": lambda m: str(m.get("ref")),
}
_REPLACEABLE = {"name", "description", "instructions", "limits", "hitl"}


def apply_changes(base: AgentSpec, changes: dict[str, Any]) -> tuple[dict[str, Any], set[str]]:
    """รวม changes เข้ากับ spec เดิม คืน (spec dict ทั้งก้อน, ชื่อ tool ที่ AI สั่งลบ)

    key ที่ AI ไม่ได้ส่งมาคงค่าเดิมทุกตัวอักษร key ที่ระบบคุมเอง (model, mcp_servers ...) ไม่รับ
    """
    data = copy.deepcopy(_editable(base))
    removed_tools: set[str] = set()
    for key, value in changes.items():
        if key in _LIST_KEYS:
            key_of = _LIST_KEYS[key]
            if isinstance(value, list):  # AI ส่งรายการมาทั้งรายการ ก็รับ
                if key == "tools":
                    removed_tools |= {key_of(t) for t in data.get(key) or []} - {key_of(t) for t in value if isinstance(t, dict)}
                data[key] = value
                continue
            if not isinstance(value, dict):
                raise ValueError(f'changes.{key} ต้องเป็น {{"upsert": [...], "remove": [...]}}')
            remove = {str(x) for x in value.get("remove") or []}
            items = [item for item in data.get(key) or [] if key_of(item) not in remove]
            for new in value.get("upsert") or []:
                if not isinstance(new, dict):
                    raise ValueError(f"changes.{key}.upsert ต้องเป็นรายการของ object")
                at = next((i for i, item in enumerate(items) if key_of(item) == key_of(new)), None)
                if at is None:
                    items.append(new)
                else:
                    items[at] = new
            data[key] = items
            if key == "tools":
                removed_tools |= remove
        elif key in _REPLACEABLE:
            data[key] = value
    return data, removed_tools


def _finish(raw: dict[str, Any], connection: Connection, base: AgentSpec | None) -> tuple[AgentSpec, list[str], list[str]]:
    """สร้าง AgentSpec จากคำตอบ คืน (spec, todo เพิ่มเติม, ปัญหาที่ต้องให้ LLM แก้)"""
    removed: set[str] = set()
    if isinstance(raw.get("changes"), dict):
        if base is None:
            raise ValueError('ร่างใหม่ต้องตอบ "spec" ทั้งก้อน')
        spec_data, removed = apply_changes(base, raw["changes"])
    else:
        spec_data = dict(raw["spec"])
    for key in ("id", "version", "updated_at", "schema_version"):
        spec_data.pop(key, None)

    # model: ร่างใหม่ใช้ connection ที่ user เลือก · แก้ draft คงค่าเดิมไว้ LLM ไม่ได้แตะ
    if base is not None:
        spec_data["model"] = base.model.model_dump(mode="json")
        spec_data["response_format"] = base.response_format
        spec_data["backend_preset"] = base.backend_preset
        spec_data["mcp_servers"] = {k: v.model_dump(mode="json") for k, v in base.mcp_servers.items()}
    else:
        spec_data["model"] = {"connection": connection.name, "ref": connection.default_model or "",
                              "temperature": None, "max_tokens": None}
        spec_data.pop("mcp_servers", None)

    # HTTP และ MCP tool ที่ user เพิ่มเองใน draft เดิมต้องอยู่ต่อ ที่ LLM สร้างใหม่เองถูกตัด
    kept_by_user = {t.ref if not isinstance(t, McpTool) else t.server: t for t in (base.tools if base else [])
                    if isinstance(t, (HttpTool, McpTool))}
    todo: list[str] = []
    tools: list[Any] = []
    for t in spec_data.get("tools") or []:
        kind = (t or {}).get("kind")
        name = t.get("server") if kind == "mcp" else t.get("ref")
        if kind in ("http", "mcp"):
            if name in kept_by_user:
                # tool ที่ user ตั้งเองคงค่าเดิมทุกตัวอักษร LLM แก้ URL หรือ secret ไม่ได้
                tools.append(kept_by_user[name].model_dump(mode="json"))
            else:
                todo.append(f"tool '{name}' ต้องต่อระบบภายนอก เพิ่มเองในการ์ด Tools ด้วย \"เพิ่ม HTTP tool\" หรือ \"เพิ่ม MCP server\"")
            continue
        tools.append(t)
    for name, t in kept_by_user.items():
        if name in removed:  # user สั่ง AI ลบ tool ที่ตั้งเองได้ แต่ AI แก้ค่าข้างในไม่ได้
            continue
        if not any((x.get("server") if x.get("kind") == "mcp" else x.get("ref")) == name for x in tools):
            tools.append(t.model_dump(mode="json"))
    spec_data["tools"] = tools

    problems: list[str] = []
    try:
        spec = AgentSpec.model_validate(spec_data)
    except Exception as exc:  # noqa: BLE001
        return None, todo, [f"AgentSpec ไม่ถูกต้อง: {str(exc)[:1500]}"]  # type: ignore[return-value]

    # ตัด ref ที่อ้างถึง tool ที่ถูกตัดทิ้ง จะได้ไม่ต้องเสียรอบแก้เรื่องนี้
    known = set(spec.tool_names())
    spec.hitl.interrupt_on = {k: v for k, v in spec.hitl.interrupt_on.items() if k in known}
    for sa in spec.subagents:
        sa.tools = [t for t in sa.tools if t in known]

    problems += spec.validate_refs()
    builtin_refs = {t["ref"] for t in tool_registry.describe()}
    mw_refs = {m["ref"] for m in mw_registry.describe()}
    for t in spec.tools:
        if t.kind == "builtin" and (t.ref not in builtin_refs or t.ref.startswith("mock_")):
            problems.append(f"ไม่มี builtin tool '{t.ref}' ในระบบ ใช้ได้แค่ที่อยู่ในรายการ")
        if isinstance(t, PythonTool):
            if not python_tools.enabled():
                problems.append(f"Python tool ถูกปิด ลบ tool '{t.ref}' ออก")
            else:
                problems += [f"Python tool '{t.ref}': {p}" for p in python_tools.guard_code(t.code)]
    for m in spec.middleware:
        if m.ref not in mw_refs:
            problems.append(f"ไม่มี guardrail '{m.ref}' ในระบบ")
    return spec, todo, problems


# --------------------------------------------------------------------------- public


def _text_of(content: Any) -> str:
    if isinstance(content, list):
        return "".join(b.get("text", "") for b in content if isinstance(b, dict) and b.get("type", "text") == "text")
    return str(content or "")


def _noop(_: dict[str, Any]) -> None:
    pass


def _is_bad_request(exc: BaseException) -> bool:
    """HTTP 400 จาก provider — langchain ห่อ error ของ openai ไว้อีกชั้น จึงต้องไล่ดู __cause__ ด้วย"""
    seen: BaseException | None = exc
    while seen is not None:
        if getattr(seen, "status_code", None) == 400:
            return True
        seen = seen.__cause__
    return False


def _run(connection: Connection, messages: list[dict[str, str]], base: AgentSpec | None,
         invoke: Callable[[list[dict[str, str]]], str] | None = None,
         on_event: OnEvent | None = None, model_name: str | None = None) -> dict[str, Any]:
    emit = on_event or _noop
    model = model_name or connection.default_model or ""
    started = time.monotonic()

    def over_budget() -> bool:
        return time.monotonic() - started > TOTAL_BUDGET_S

    if invoke is None:
        # max_retries=0: ถ้า gateway error ให้รู้ทันที ไม่ลองซ้ำเงียบ ๆ จน user รอหลายนาที
        def make_llm(reasoning: str | None) -> Any:
            return build_chat_model(connection, model, temperature=0.2, max_tokens=MAX_OUTPUT_TOKENS,
                                    timeout=IDLE_TIMEOUT_S, max_retries=0, reasoning_effort=reasoning)

        llm_state = {"llm": make_llm(REASONING_EFFORT), "reasoning": REASONING_EFFORT}

        def invoke(msgs: list[dict[str, str]]) -> str:
            try:
                return stream_once(llm_state["llm"], msgs)
            except Exception as exc:  # noqa: BLE001
                # model ที่ไม่รู้จัก reasoning_effort ตอบ 400 ทันที ลองใหม่แบบไม่ส่งค่านี้ครั้งเดียว
                if llm_state["reasoning"] and _is_bad_request(exc):
                    log.info("model %s rejected reasoning_effort, retrying without it", model)
                    llm_state.update(llm=make_llm(None), reasoning=None)
                    return stream_once(llm_state["llm"], msgs)
                raise

        def stream_once(llm: Any, msgs: list[dict[str, str]]) -> str:
            parts: list[str] = []
            chars, last_emit = 0, 0.0
            for chunk in llm.stream(msgs):
                text = _text_of(chunk.content)
                if text:
                    parts.append(text)
                    chars += len(text)
                now = time.monotonic()
                if now - last_emit > 0.5:
                    emit({"phase": "writing" if chars else "thinking", "chars": chars})
                    last_emit = now
                if over_budget():
                    raise GenerationError(f"AI ใช้เวลาเกิน {TOTAL_BUDGET_S // 60} นาที หยุดไว้ก่อน "
                                          "ลองสั่งให้สั้นลงหรือแบ่งเป็นหลายคำสั่ง")
            emit({"phase": "checking", "chars": chars})
            return "".join(parts)

    last_problems: list[str] = []
    for attempt in range(1, MAX_ATTEMPTS + 1):
        if attempt > 1 and over_budget():
            break
        emit({"phase": "waiting", "attempt": attempt, "chars": 0, "model": model})
        text = invoke(messages)
        try:
            raw = _extract_json(text)
            spec, extra_todo, problems = _finish(raw, connection, base)
        except Exception as exc:  # noqa: BLE001
            spec, extra_todo, problems = None, [], [f"อ่าน JSON ไม่ได้: {exc}"]
            raw = {}
        if spec is not None and not problems:
            todo = [str(t) for t in (raw.get("todo") or []) if str(t).strip()] + extra_todo
            return {"spec": spec.model_dump(mode="json"), "summary": str(raw.get("summary") or ""),
                    "todo": todo, "attempts": attempt, "model": model,
                    "elapsed_s": round(time.monotonic() - started, 1)}
        last_problems = problems
        log.info("generation attempt %d had %d problem(s)", attempt, len(problems))
        emit({"phase": "retry", "attempt": attempt, "problems": problems[:3]})
        again = ("แก้ตามนี้แล้วตอบ changes ชุดใหม่ทั้งชุด เทียบกับ spec ตั้งต้น ไม่ใช่ต่อจากคำตอบที่แล้ว"
                 if base is not None else "แก้ตามนี้แล้วตอบ JSON ทั้งก้อนใหม่")
        messages = messages + [
            {"role": "assistant", "content": text[:20000]},
            {"role": "user", "content": f"ผลลัพธ์ยังไม่ผ่านการตรวจ {again}:\n- " + "\n- ".join(problems)},
        ]
    raise GenerationError("AI ร่าง agent ที่ผ่านการตรวจไม่ได้ใน "
                          f"{attempt} รอบ: " + "; ".join(last_problems[:3]))


def draft_from_description(connection: Connection, description: str,
                           invoke: Callable[[list[dict[str, str]]], str] | None = None,
                           on_event: OnEvent | None = None) -> dict[str, Any]:
    """ร่าง agent ใหม่จากคำบรรยาย"""
    description = description.strip()[:MAX_INPUT_CHARS]
    if len(description) < 10:
        raise GenerationError("บรรยายให้ยาวกว่านี้หน่อย ว่า agent ต้องทำอะไร ให้ใคร และต้องระวังอะไร")
    messages = [
        {"role": "system", "content": _system_prompt(DRAFT_FORMAT)},
        {"role": "user", "content": f"ร่าง agent ใหม่จากคำบรรยายนี้:\n\n{description}"},
    ]
    return _run(connection, messages, None, invoke, on_event)


def refine(connection: Connection, spec: AgentSpec, instruction: str,
           invoke: Callable[[list[dict[str, str]]], str] | None = None,
           on_event: OnEvent | None = None) -> dict[str, Any]:
    """แก้ draft ตามคำสั่ง AI ส่งเฉพาะส่วนที่เปลี่ยน คืน spec ทั้งก้อนที่รวมแล้ว

    ใช้ model ที่เลือกในการ์ด Model ของ agent (ตรงกับที่ user เห็นบนจอ)
    ถ้าการ์ดไม่ได้ระบุ หรือใช้ connection อื่น ถึงใช้ default model ของ connection
    """
    same_connection = spec.model.connection in (connection.name, connection.id)
    model_name = spec.model.ref if same_connection and spec.model.ref else None
    instruction = instruction.strip()[:MAX_INPUT_CHARS]
    if not instruction:
        raise GenerationError("พิมพ์ว่าจะให้แก้อะไร")
    current = json.dumps(_editable(spec), ensure_ascii=False, indent=1)
    messages = [
        {"role": "system", "content": _system_prompt(REFINE_FORMAT)},
        {"role": "user", "content": (
            "นี่คือ AgentSpec ปัจจุบัน:\n```json\n" + current + "\n```\n\n"
            f"แก้ตามคำสั่งนี้: {instruction}\n\n"
            "ตอบเฉพาะ changes ของส่วนที่คำสั่งเกี่ยวข้อง summary ให้บอกว่าเปลี่ยนอะไรไปบ้าง"
        )},
    ]
    return _run(connection, messages, spec, invoke, on_event, model_name)
