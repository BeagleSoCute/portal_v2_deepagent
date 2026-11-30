# Guardrails: spec รวม

สถานะ: ร่าง (ยังไม่ได้ทำ) · อัปเดต 2026-11-29

Guardrail คือด่านตรวจรอบตัว agent ที่ทำงานด้วยโค้ดหรือ model ตัวตรวจแยกต่างหาก
ไม่ได้พึ่งให้ LLM ทำตาม instructions เอง instructions พลาดได้ guardrail ต้องทำงานทุกครั้ง

โฟลเดอร์นี้มี spec รวม (ไฟล์นี้) กับ spec ราย guardrail ทุกตัวใช้กติกากลางในไฟล์นี้

## Guardrail ที่จะมี

| # | Guardrail | ตรวจด้วย | ระยะ | Spec |
|---|---|---|---|---|
| 1 | ปิดบัง PII ทั้งขาเข้าและขาออก | Python | 1 | [01-pii.md](01-pii.md) |
| 2 | คำหรือ pattern ต้องห้าม | Python | 1 | [02-blocklist.md](02-blocklist.md) |
| 3 | กฎของ args ก่อนเรียก tool | Python | 1 | [03-tool-arg-rules.md](03-tool-arg-rules.md) |
| 4 | จำกัดจำนวนครั้งเรียก tool และ model | Python | 1 | [04-call-limits.md](04-call-limits.md) |
| 5 | หัวข้อต้องห้ามหรือนอกขอบเขต | Model | 2 | [05-denied-topics.md](05-denied-topics.md) |
| 6 | กัน prompt injection | Python + Model | 2 | [06-prompt-injection.md](06-prompt-injection.md) |
| 7 | กรองเนื้อหาขาออก | Model | 2 | [07-output-moderation.md](07-output-moderation.md) |
| 8 | ตรวจว่าคำตอบอิงข้อมูลจริง (grounding) | Model | 3 | [08-grounding.md](08-grounding.md) |

**ลำดับที่แนะนำ:** ทำระยะ 1 ให้ครบก่อน แล้วทำข้อ 6 เป็นตัวแรกของระยะ 2
เพราะตอนนี้ agent ต่อ MCP server ภายนอกได้แล้ว และผลจาก server ภายนอกเป็นช่องทาง injection ที่เสี่ยงที่สุด

### ที่มีอยู่แล้ว (ไม่อยู่ใน spec นี้)

- `tool_denylist`: บล็อก tool บางตัว
- `pii_redaction`: ปิดบัง email, เบอร์โทร, เลขบัตรประชาชนในผลของ tool (ข้อ 1 จะมาแทนตัวนี้)
- `tool_call_log`, `summarization`
- `hitl.interrupt_on`: ขออนุมัติก่อนเรียก tool ทุกครั้ง
- `limits`: `max_steps`, `run_timeout_s`, `max_tokens_per_run`
- ปลายทางที่อนุญาต (allowlist host) สำหรับ HTTP tool และ MCP

## หลักการ

1. **Code ตรวจก่อน model ตรวจทีหลัง** สิ่งที่ตรวจได้ด้วยกฎตายตัวใช้ Python เสมอ เร็ว ฟรี ผลเหมือนเดิมทุกครั้ง
   model ใช้เฉพาะเรื่องที่ต้องตีความความหมาย และถ้า code จับได้แล้วไม่ต้องเรียก model
2. **เลือกจาก catalog ไม่ใช่เขียนโค้ด** ผู้สร้าง agent เลือก guardrail และกรอกฟอร์ม
   ใช้ `MiddlewareEntry {ref, params}` ใน spec เดิม ไม่เพิ่ม field ใหม่ที่ root ของ `AgentSpec`
3. **ทุกครั้งที่ guardrail ทำงานต้องเห็นได้** ทั้งในแชท (ผู้ใช้รู้ว่าถูกบล็อกเพราะอะไร) และใน Audit
4. **ไม่เปิดเผยรายละเอียดที่ใช้หลบด่านได้** ข้อความถึงผู้ใช้บอกแค่ประเภท เช่น "ข้อความนี้อยู่นอกขอบเขตของ agent"
   ไม่บอก pattern หรือ prompt ที่ใช้ตรวจ รายละเอียดเต็มอยู่ใน Audit
5. **ภาษาไทยต้องใช้ได้** ทุก guardrail ต้องมีชุดทดสอบภาษาไทย ตัวตรวจสำเร็จรูปส่วนใหญ่ฝึกมากับภาษาอังกฤษ

## จุดตรวจ

| จุด | ตรวจอะไร | LangChain hook | ใช้กับ |
|---|---|---|---|
| ขาเข้า (`input`) | ข้อความผู้ใช้ล่าสุด ก่อน model เรียกครั้งแรกของ run | `before_model` (เฉพาะ call แรก) หรือ `before_agent` | 1, 2, 5, 6 |
| ก่อนเรียก tool (`tool_call`) | ชื่อ tool และ args | `wrap_tool_call` ก่อนเรียก handler | 3, 4 |
| ผลของ tool (`tool_result`) | ข้อความที่ tool หรือ MCP คืนมา | `wrap_tool_call` หลังเรียก handler | 1, 2, 6 |
| ขาออก (`output`) | คำตอบสุดท้าย (AIMessage ที่ไม่มี tool_calls) | `after_model` หรือ `after_agent` | 1, 2, 7, 8 |
| ทั้ง run (`run`) | จำนวนครั้งเรียก model และ tool | `ModelCallLimitMiddleware`, `ToolCallLimitMiddleware` | 4 |

LangChain 1.4 ที่ติดตั้งอยู่มี `PIIMiddleware`, `ToolCallLimitMiddleware`, `ModelCallLimitMiddleware` สำเร็จรูป
ข้อ 1 และ 4 ห่อตัวสำเร็จรูปเหล่านี้ ไม่ต้องเขียนใหม่

## Params กลาง

ทุก guardrail รับ params เหล่านี้ (ถ้าใช้กับตัวนั้นได้) นอกเหนือจาก params เฉพาะของตัวเอง

```jsonc
{
  "ref": "denied_topics",
  "params": {
    "apply_to": ["input"],        // จุดตรวจที่เปิด เลือกได้เฉพาะจุดที่ guardrail นั้นรองรับ
    "action": "block",            // block | redact | warn | approve ดูหัวข้อถัดไป
    "on_error": "block",          // block | allow ถ้าตัวตรวจล่มหรือ timeout
    "message": "",                // ข้อความถึงผู้ใช้ ว่างไว้ = ใช้ข้อความมาตรฐานของ guardrail
    "checker": {                  // เฉพาะ guardrail ที่ใช้ model
      "connection": "",           // ว่างไว้ = ใช้ connection เดียวกับ agent
      "model": "",                // ว่างไว้ = ใช้ model ตรวจเริ่มต้นของระบบ
      "timeout_s": 8
    }
  }
}
```

## เจอแล้วทำอะไร (`action`)

| action | ขาเข้า | ก่อนเรียก tool | ผลของ tool | ขาออก |
|---|---|---|---|---|
| `block` | จบ run ไม่ส่งให้ model ตอบผู้ใช้ด้วย `message` | ไม่เรียก tool คืน error ให้ model | แทนผลด้วยข้อความว่าถูกบล็อก | ไม่ส่งคำตอบ แสดง `message` แทน |
| `redact` | แทนส่วนที่เจอด้วย `[REDACTED:ชนิด]` แล้วทำต่อ | ไม่ใช้ (แก้ args ให้ model เงียบๆ อันตรายกว่าบล็อก) | แทนในผลแล้วทำต่อ | แทนในคำตอบ |
| `warn` | ทำต่อตามปกติ บันทึก Audit และแสดงป้ายเตือนในแชท | เหมือนกัน | เหมือนกัน | เหมือนกัน |
| `approve` | ไม่ใช้ | หยุดรอคนอนุมัติ (ใช้ระบบ HITL เดิม) | ไม่ใช้ | ไม่ใช้ |

แต่ละ guardrail ระบุใน spec ของตัวเองว่ารองรับ action ไหนและค่าเริ่มต้นคืออะไร

## ถ้าตัวตรวจล่ม (`on_error`)

ใช้กับ guardrail ที่เรียก model (ข้อ 5–8) และกรณี code ตรวจเจอ exception

- **ค่าเริ่มต้น `block`:** ข้อ 5 (หัวข้อต้องห้าม) และข้อ 6 (injection) ความเสี่ยงสูง ปิดไว้ก่อนดีกว่า
- **ค่าเริ่มต้น `allow`:** ข้อ 7 (กรองขาออก) และข้อ 8 (grounding) ปล่อยผ่าน แต่ต้องบันทึก Audit ว่าไม่ได้ตรวจ
- ผู้สร้าง agent แก้ค่าได้ แต่หน้าเว็บต้องเตือนเมื่อเปลี่ยน 5 หรือ 6 เป็น `allow`

## Model ที่ใช้ตรวจ

- ใช้ LLM connection ที่มีอยู่ ไม่ต้องตั้งระบบใหม่ ค่าเริ่มต้นคือ connection เดียวกับ agent
  และ model ตรวจเริ่มต้นของระบบ (ตั้งใน env `GUARDRAIL_CHECKER_MODEL` เช่น model รุ่น flash ของ gateway)
- ตัวตรวจต้องตอบเป็น JSON ตาม schema ที่กำหนด (`{"verdict": "allow" | "deny", "category": "...", "reason": "..."}`)
  ใช้ structured output ถ้า connection รองรับ ไม่อย่างนั้น parse JSON เอง parse ไม่ได้ถือเป็น error (`on_error`)
- prompt ของตัวตรวจอยู่ในโค้ด ผู้สร้าง agent ไม่เห็นและแก้ไม่ได้ แก้ได้แค่ params เช่นรายการหัวข้อ
- ข้อความที่ส่งไปตรวจต้องใส่ในกรอบที่บอกชัดว่าเป็นข้อมูล ไม่ใช่คำสั่ง (กันไม่ให้ข้อความที่ถูกตรวจสั่งตัวตรวจเอง)
- cache ผลตรวจตาม hash ของข้อความ + params ภายใน run เดียว กันการตรวจซ้ำ
- **ทางเลือกภายหลัง:** ตัวตรวจเฉพาะทางที่ host เอง เช่น Llama Guard หรือ Prompt Guard ต้องวัดผลกับภาษาไทยก่อนเลือก

## ความเร็วและ streaming

- **ขาเข้าด้วย model:** รันพร้อมกับ model หลักของ agent ถ้าตรวจไม่ผ่านค่อยยกเลิก run
  ผู้ใช้แทบไม่รอเพิ่ม ข้อเสียคือเสียค่า token ของ model หลักไปบางส่วนเมื่อถูกบล็อก
  ห้ามให้ tool ใดถูกเรียกก่อนผลตรวจขาเข้าจะกลับมา (tool อาจมีผลข้างเคียง)
- **ขาออกด้วย model หรือ action `block`/`redact`:** token ที่ stream ไปแล้วดึงกลับไม่ได้
  เมื่อ agent เปิด guardrail ขาออกแบบนี้ server ต้องเก็บ token ของคำตอบสุดท้ายไว้ก่อน แล้วส่งหลังตรวจผ่าน
  หน้าเว็บแสดง "กำลังตรวจคำตอบ…" ระหว่างนั้น ข้อความระหว่างเรียก tool ยัง stream ได้ตามปกติ
- **เป้าหมาย:** guardrail แบบ code ทั้งหมดรวมกันเพิ่มเวลาไม่เกิน 50 ms ต่อ run
  guardrail แบบ model เพิ่มเวลาไม่เกิน 2 วินาทีต่อจุดตรวจ (p95)

## แสดงผลในแชท

เพิ่ม SSE event ใหม่ `guardrail` และบันทึกลงแชทที่บันทึกไว้เหมือน event อื่น

```json
{ "event": "guardrail",
  "data": { "ref": "denied_topics", "where": "input", "action": "block",
            "category": "investment_advice", "message": "ข้อความนี้อยู่นอกขอบเขตของ agent" } }
```

- `block`: แสดงเป็นกล่องแจ้งแทนคำตอบ
- `redact`, `warn`: แสดงป้ายเล็กใต้ข้อความที่เกี่ยวข้อง เช่น "ปิดบังเลขบัตร 1 จุด"
- ไม่ส่งข้อความต้นฉบับที่ถูกบล็อกหรือปิดบังกลับมาใน event

## Audit

ทุกครั้งที่ guardrail ทำงาน (รวม `warn` และกรณีตัวตรวจล่ม) เขียน 1 แถว

| field | ค่า |
|---|---|
| `resource_type` | `agent_guardrail` |
| `resource_id` | agent id |
| `action` | `block` / `redact` / `warn` / `approve` / `error_allow` / `error_block` |
| `status` | `success` |
| `optional_info` | `{ref, where, category, run_id, thread_id, checker_model, latency_ms, matches: n}` |

- เก็บ reason ของตัวตรวจ แต่ **ไม่เก็บข้อความต้นฉบับที่เป็น PII** ใน Postgres (เก็บใน raw trace ได้ตามนโยบายเดิม)
- หน้า Audit เพิ่มตัวกรอง `agent_guardrail`

## หน้าเว็บ

- การ์ด Guardrails ในหน้าตั้งค่า agent แสดง guardrail ที่เปิด แยกตามจุดตรวจ
- เพิ่มจาก catalog แต่ละตัวมีฟอร์มของตัวเองจาก `params_schema` (ระบบเดิม) พร้อมคำอธิบายสั้นและตัวอย่าง
- ปุ่ม **"ลองตรวจ"** ในฟอร์ม: ใส่ข้อความตัวอย่างแล้วดูว่าจะถูกจับไหม ไม่ต้องรัน agent จริง
  (backend: `POST /api/guardrails/check {ref, params, where, text}`)
- AI ที่ช่วยสร้าง agent (generate/refine) เสนอ guardrail ได้ แต่ห้ามปิด guardrail ที่ผู้ใช้เปิดไว้เอง

## ลำดับการทำงานเมื่อเปิดหลายตัว

1. ขาเข้า: PII → blocklist → injection → หัวข้อต้องห้าม (ตัวที่ใช้ code ก่อน, ตัวที่ block ก่อนตัวที่ redact)
2. ก่อนเรียก tool: จำกัดจำนวนครั้ง → กฎของ args → HITL เดิม
3. ผลของ tool: injection → PII → blocklist
4. ขาออก: blocklist → PII → กรองเนื้อหา → grounding

ลำดับนี้ระบบกำหนด ผู้ใช้เรียงเองไม่ได้ (Tier B เหมือนลำดับ middleware เดิม)

## ระดับองค์กร (หลัง POC)

ตอนขึ้น Portal ผู้ดูแลต้องบังคับใช้บาง guardrail กับทุก agent ได้ และผู้สร้าง agent ปิดไม่ได้ เช่น PII และ injection
ช่วง POC ทำระดับ agent อย่างเดียว แต่ออกแบบ params ให้รวมสองระดับได้ (ระดับองค์กรเข้มกว่าเสมอ)

## เกณฑ์ว่าเสร็จ (ทุกตัว)

- มี unit test ทั้งกรณีจับได้และกรณีปล่อยผ่าน ภาษาไทยและอังกฤษ
- มี e2e test กับ mock model: เห็น event `guardrail` ในแชท, แชทแสดงย้อนหลังได้, มีแถวใน Audit
- ปุ่ม "ลองตรวจ" ใช้ได้
- README หลักของโปรเจกต์อัปเดตส่วน guardrail

## คำถามที่ยังเปิดอยู่

- model ตรวจเริ่มต้นของระบบใช้ตัวไหน และต้องวัด false positive กับข้อความภาษาไทยจริงก่อน
- ค่า token ของตัวตรวจคิดรวมใน `max_tokens_per_run` หรือแยก
- ผู้ใช้ปลายทางควรเห็นได้ไหมว่า guardrail ตัวไหนทำงาน หรือเห็นแค่ข้อความกลางๆ
- ข้อ 1 แทน `pii_redaction` เดิม: agent เดิมที่ใช้อยู่ต้อง migrate params อัตโนมัติ
