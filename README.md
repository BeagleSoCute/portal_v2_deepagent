# Agent Builder

Service แยกสำหรับสร้างและปรับ DeepAgent ด้วยฟอร์ม โดยไม่ต้องแก้โค้ดหรือ deploy ใหม่
ต่อเข้า Portal เป็น app ตัวหนึ่งแบบเดียวกับ Todo: login ผ่าน Keycloak ของ Portal และ Portal เป็นคนสร้าง route ให้

Backend ยกมาจาก [poc-deep-agent](https://github.com/BeagleSoCute/poc-deep-agent) ส่วน frontend เขียนใหม่

## รันบนเครื่องตัวเอง (ไม่มี login)

ต้องมี [uv](https://docs.astral.sh/uv/) และ Node 22

```bash
cd backend && uv sync && AGENTS_AUTH_DISABLED=1 ALLOW_PYTHON_TOOLS=1 uv run uvicorn app.main:app --port 8100
```

```bash
cd frontend && npm install && npm run dev
```

เปิด <http://127.0.0.1:5190> Vite ส่งต่อ `/api`, `/auth` และ `/downloads` ไปที่ backend พอร์ต 8100
(พอร์ต 8000 เว้นไว้ให้ Portal)

`AGENTS_AUTH_DISABLED=1` ปิด login ทุกคนที่เข้าพอร์ตได้คือผู้ใช้ `demo` ใช้บนเครื่องตัวเองเท่านั้น
ถ้าไม่ตั้งค่านี้และยังไม่ได้ตั้งค่า login backend จะไม่ยอมเริ่มทำงาน

## รันเป็น app ใน Portal

ต้องมี stack ของ Portal รันอยู่ก่อน (`just up` และ `just seed` ใน app-portal)

1. **ลงทะเบียนใน Portal:** เข้า <http://portal.localhost> ด้วย admin แล้วสร้าง app
   ตั้ง slug เป็น `agents` และ "ที่อยู่ของ app" เป็น `http://agents:8000` เลือก group ที่ให้เข้าใช้
   แล้วคัดลอก client secret ที่แสดงครั้งเดียว
2. **ตั้งค่า:** คัดลอก `.env.example` เป็น `.env` ใส่ `AGENTS_CLIENT_SECRET` และ `AGENTS_TOKEN_ENCRYPTION_KEY`
3. **เริ่ม container:**

```bash
docker compose up -d --build --wait
```

4. เปิด <http://agents.localhost> หรือกด tile ใน Launcher ของ Portal

[docker-compose.yml](docker-compose.yml) เอา container เข้า network `portal-local_default` ของ Portal
ไม่มี label ของ Traefik และไม่เปิดพอร์ตออกมา ทางเข้าเดียวคือ route ที่ Portal สร้างจากที่อยู่ในข้อ 1

| เรื่อง | ทำอย่างไร |
|---|---|
| Login | โค้ดชุดเดียวกับ Todo ([backend/app/auth](backend/app/auth)): code flow + PKCE, session ฝั่ง server, refresh, back-channel logout |
| สิทธิ์ | ต้องมี client role `access` ของ `agents` ไม่มีจะถูกส่งไปหน้า `/denied` ของ Portal |
| API | ทุก route ใต้ `/api` และไฟล์ใต้ `/downloads` ต้องมี session การเขียนต้องมี `Origin` ตรงกับ `AGENTS_APP_URL` |
| Audit | ชื่อผู้กระทำมาจาก session ที่ login |
| Container | ไม่ได้รันเป็น root และเขียนได้เฉพาะ volume `/data` |

### ครั้งแรก: ตั้ง LLM

Agent ตัวอย่าง 2 ตัว (`quote-desk` และ `pdf-generator`) ถูกสร้างให้ตอน backend เริ่มทำงาน แต่ยังตอบไม่ได้จนกว่าจะมี connection

- หน้า **LLM Connections** กด "เพิ่ม connection" ใส่ Base URL, model และ API key ของ OpenAI-compatible, Anthropic หรือ Gemini แล้วกด "ทดสอบ"
- กด "ใช้กับ agent ทั้งหมด" หรือเลือก connection ในการ์ด Model ของแต่ละ agent

สำหรับนักพัฒนา: connection ชนิด `mock` ([backend/app/mock_llm.py](backend/app/mock_llm.py)) ยังใช้ได้ผ่าน API เพื่อทดสอบโดยไม่มี key แต่ไม่แสดงในหน้าเว็บ
เช่นเดียวกับ builtin tool `mock_*` ที่ไม่เสนอในหน้าเว็บ

ทุก agent ต้องเลือก connection ที่สร้างในหน้า Connections บันทึกหรือแชทโดยไม่เลือกจะถูกปฏิเสธพร้อมบอกให้ไปเลือก
หน้าเว็บไม่มีตัวเลือก "อ่านจาก environment" แล้ว เพราะ user ตั้ง env ของ server เองไม่ได้
(backend ยังรองรับ spec ที่ไม่มี connection สำหรับรันผ่าน `cli.py` เท่านั้น)

## หน้าจอ

| ส่วน | ทำอะไรได้ |
|---|---|
| แถบซ้าย | รายการ agent สลับได้ในคลิกเดียว, สร้าง agent, ลิงก์ไป Connections, Secrets และ Audit, ผู้ใช้และปุ่มออกจากระบบ |
| แชท (กลาง) | ทดลองคุยกับ agent ที่เปิดอยู่ เห็น tool ที่ถูกเรียก และการ์ดขออนุมัติพร้อมค่าที่จะส่ง |
| ตั้งค่า (ขวา) | การ์ดสรุป กดเพื่อเปิดฟอร์มแก้ · บันทึกเป็นเวอร์ชันใหม่, เวอร์ชัน (rollback), JSON, ลบ agent |
| Connections | เพิ่ม, ทดสอบ, ตั้งให้ agent ทั้งหมด |
| Secrets | เก็บ token และ API key ที่ tool ใช้ login เข้าระบบอื่น เห็นว่า agent ตัวไหนใช้อยู่ |
| Audit | run ล่าสุดพร้อมแถวของแต่ละ run, การแก้ config และ secret, ปุ่มพิสูจน์ว่าแก้และลบแถวไม่ได้ |

### แต่ละการ์ดในแผงตั้งค่าแก้อะไรได้

ทุกค่าใน AgentSpec แก้จากฟอร์มได้แล้ว ยกเว้น 2 ค่าที่ระบุไว้ท้ายตาราง

| การ์ด | แก้อะไรได้ |
|---|---|
| Model | connection, ชื่อ model, temperature, ความยาวคำตอบสูงสุด |
| Instructions | คำอธิบายสั้นและ system prompt |
| Tools | builtin tool และค่าของมัน, HTTP tool, MCP server, Python tool, ต้องอนุมัติก่อนเรียกหรือไม่ (รายตัว รวมถึงแต่ละ tool ของ MCP) |
| Guardrails | เปิดปิดและตั้งค่า guardrail จากรายการที่มี |
| Skills | playbook แบบ markdown |
| Memory | ข้อความที่ agent อ่านทุกครั้งก่อนเริ่มงาน เช่น AGENTS.md |
| Subagents | ชื่อ, ใช้เมื่อไร, system prompt, connection และ model ของตัวเอง, บริบทที่เห็น (แยกหรือ fork), tool ที่ใช้ได้ |
| ขีดจำกัด | จำนวน step และเวลาต่อ run |

ยังแก้ได้เฉพาะใน JSON: `response_format` (บังคับรูปแบบคำตอบ) และ `backend_preset` (ที่เก็บไฟล์ของ agent)

### สร้างและแก้ agent ด้วย AI

- **สร้าง:** กด "+ สร้าง agent" แล้วบรรยายว่าอยากได้ agent แบบไหน (หรือพิมพ์ในหน้าแรกเมื่อยังไม่มี agent)
  เลือก LLM connection ที่ใช้ร่าง ถ้ามีตัวเดียวระบบเลือกให้ และจำตัวที่ใช้ล่าสุดไว้ใน browser
- **ร่างแล้วยังไม่บันทึก:** draft เปิดที่ `/agents/new` ลองแชท แก้ในแผงตั้งค่า แล้วกด "สร้าง agent" เอง
  draft อยู่ใน tab นั้น (refresh ได้) และไม่ถึง server จนกว่าจะกดสร้าง
- **แก้ด้วย AI:** ช่อง "สั่ง AI แก้ agent นี้" เหนือแชท ใช้ connection ของ agent ผลเป็นการแก้ที่ยังไม่บันทึกเหมือนแก้เอง
- **AI ทำได้:** instructions, builtin tool, guardrail, การอนุมัติ, skills, memory, subagents และ Python tool
  (โค้ดผ่าน AST guard และไม่รันตอนร่าง)
- **AI ไม่ทำ:** HTTP tool, MCP server และ secret ระบบตัดทิ้งและบอกเป็นรายการ "ต้องทำเอง" แทน
  ตอนแก้ agent ที่มี HTTP หรือ MCP tool อยู่แล้ว AI เปลี่ยน URL หรือ secret ของ tool เหล่านั้นไม่ได้ และเปลี่ยน connection ของ agent ไม่ได้
- **ตรวจก่อนส่ง:** ผลจาก AI ผ่าน AgentSpec และการตรวจชุดเดียวกับตอนบันทึก ถ้าไม่ผ่านจะส่งปัญหากลับให้ AI แก้สูงสุด 3 รอบ
- **Audit:** ทุกการร่างและแก้บันทึกเป็น `agent.generate` และ `agent.refine` พร้อมคำสั่งของ user

### HTTP tool และ MCP server

- **HTTP tool:** กรอก method, URL (ใส่ `{ชื่อ}` ในจุดที่ต้องแทนค่า), วิธี login, และค่าที่ agent ต้องส่ง พร้อมเลือกว่าแต่ละค่าไปทาง URL, query string หรือ JSON body
  มีปุ่ม "ลองเรียก" ยิงจริงหนึ่งครั้งก่อนเพิ่มเข้า agent
- **MCP server:** กรอก URL และ header แล้วกด "เชื่อมต่อและดึงรายการ tool" เพื่อเลือกเฉพาะ tool ที่ให้ agent ใช้
- **Token:** ทั้งสองแบบเลือก secret จากหน้า Secrets ไม่ต้องตั้ง env ของ server
- **ปลายทางที่เรียกได้:** ยังเป็นนโยบายของ deployment (`HTTP_TOOL_ALLOWED_HOSTS` ใช้กับทั้ง HTTP tool และ MCP server ว่าง = บล็อกหมด)
  ฟอร์มเตือนทันทีถ้าปลายทางยังไม่อยู่ในรายการ และบันทึก agent ไม่ได้จนกว่าผู้ดูแลระบบจะเพิ่ม

แชทส่ง draft ที่ยังไม่บันทึกไปด้วย จึงลองการแก้ได้ก่อนบันทึกเป็นเวอร์ชัน การ์ดที่ถูกแก้จะมีขอบสีและจุดกำกับ

## ลำดับ demo ที่แนะนำ

ต้องมี LLM connection จริงก่อน

1. เลือก `quote-desk` จากแถบซ้าย พิมพ์ `ขอราคาแพ็กเกจ pro 60 seats สัญญา 12 เดือน` agent จะเรียก Python tool `price_quote` คำนวณราคา
2. เปิดการ์ด Tools ทางขวา ติ๊ก "ต้องอนุมัติ" ที่ `price_quote` กด "ห้องใหม่" แล้วส่งข้อความเดิม คราวนี้แชทหยุดรออนุมัติก่อน โดยยังไม่ได้บันทึก
3. กด "เพิ่ม Python tool" ตั้งชื่อ `greet_user` กด "ลองรัน" แล้ว "เพิ่มเข้า agent" จากนั้นพิมพ์ `ทักทายสมชายหน่อย`
4. กด "บันทึก v…" แล้วเปิด "เวอร์ชัน" ที่ท้ายแผงตั้งค่าเพื่อ rollback
5. เลือก `pdf-generator` พิมพ์ `ทำรายงาน PDF ยอดขาย Q1 120 และ Q2 150` จะได้ปุ่มดาวน์โหลดไฟล์
6. เปิดหน้า Audit ดู run, tool call และการอนุมัติที่เพิ่งทำ

## ที่แก้จาก POC

- **การอนุมัติ tool:** `/api/runs/resume` ส่ง `{"decisions": [...]}` ชนิด `approve | edit | reject` ตาม langchain 1.x
  (ของเดิมส่ง `accept` แบบเก่าและใช้ไม่ได้กับ library ปัจจุบัน) API ยังรับคำว่า `accept` เหมือนเดิม
- **event `interrupt`:** ส่ง `action_requests` เป็น JSON จริง UI จึงแสดงชื่อ tool และ args ที่รออนุมัติได้
- **Guardrails 3 ตัว:** `tool_denylist` และ `tool_call_log` อ่านชื่อ tool ผิดที่ ส่วน `pii_redaction` ไม่เคยปิดข้อมูลจริง
  และ middleware สองตัวขึ้นไปใน agent เดียวกันทำให้สร้าง agent ไม่ได้ แก้ครบแล้ว
- **Connection ชนิด `mock`:** สำหรับนักพัฒนาทดสอบผ่าน API โดยไม่มี key ไม่แสดงในหน้าเว็บ
- **Login:** ทุก API อยู่หลัง login หน้า playground และ audit แบบ HTML เดิมถูกลบ เพราะ frontend ใหม่แทนที่แล้ว
- **Audit** เก็บใต้ `DATA_DIR` เหมือน store ตัวอื่น (ของเดิมเขียนลงโฟลเดอร์โค้ดเสมอ)
- **`fpdf`** อยู่ในรายการ import ที่ Python tool ใช้ได้ตั้งแต่ต้น เพราะ agent ตัวอย่างใช้
- **Secret ของ tool:** HTTP tool และ header ของ MCP อ้าง secret จากหน้า Secrets (ของเดิมต้องตั้ง env ของ server)
  ชื่อที่ไม่มีในหน้า Secrets ยังลองอ่านจาก env เป็นทางสำรอง เพื่อให้ spec เก่าทำงานต่อได้
- **MCP:** โหลด tool ผ่าน `langchain-mcp-adapters` เวอร์ชันปัจจุบันได้แล้ว (ของเดิมยังไม่ได้ติดตั้งและเรียก API แบบเก่า)
  และใช้รายการปลายทางที่อนุญาตชุดเดียวกับ HTTP tool (ของเดิมเรียก URL ไหนก็ได้)

## ยังไม่ได้ทำ

- **นโยบายของ deployment ยังอยู่ใน env:** `HTTP_TOOL_ALLOWED_HOSTS`, `ALLOW_PYTHON_TOOLS`, `PYTHON_TOOL_ALLOWED_IMPORTS`, `LLM_BASE_URL_ALLOWED_HOSTS`
  แผนคือย้ายไปหน้า Admin settings ที่เฉพาะผู้ดูแลแก้ได้ (เฟส 3)
- **แยกสิทธิ์:** ทุกคนที่มี role `access` แก้ agent, connection และ Python tool ได้เท่ากัน ยังไม่แยก "แก้ prompt" กับ "เพิ่ม tool"
- **Python tool** ยังไม่ใช่ sandbox จริง ใน container มันรันด้วยสิทธิ์เดียวกับ service และออกเน็ตได้
  จึงปิดเป็นค่าเริ่มต้น (`ALLOW_PYTHON_TOOLS`) ดูเงื่อนไขใน [backend/app/registry/python_tools.py](backend/app/registry/python_tools.py)
- **ประวัติแชท** อยู่ในหน่วยความจำ หายเมื่อ restart
- **Test อัตโนมัติ** ยังไม่มีทั้ง backend และ frontend

ข้อมูลตอนรันบนเครื่องอยู่ที่ `backend/data/` และ `backend/downloads/` ลบสองโฟลเดอร์นี้เพื่อเริ่มใหม่ ส่วนใน container อยู่ใน volume `agents-data`
