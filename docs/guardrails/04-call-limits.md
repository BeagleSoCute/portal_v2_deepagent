# 4. จำกัดจำนวนครั้งเรียก tool และ model

ระยะ 1 · ตรวจด้วย Python · ref `call_limits`

## ทำไมต้องมี

- agent วนเรียก tool เดิมไม่หยุด เปลือง token และเงิน
- tool ที่มีผลข้างเคียง เช่น ส่งอีเมลหรือสร้าง ticket ถูกเรียกซ้ำหลายครั้งใน run เดียว
- `limits.max_steps` เดิมนับรวมทุก step ไม่แยกตาม tool

## ตัวอย่างการใช้

- `send_email` ไม่เกิน 3 ครั้งต่อ run และไม่เกิน 10 ครั้งต่อแชท
- `web_search` ไม่เกิน 5 ครั้งต่อ run
- model ไม่เกิน 15 ครั้งต่อ run

## จุดตรวจและ action

| จุด | รองรับ |
|---|---|
| `run` | ✓ |

เมื่อเกิน เลือกได้ 2 แบบ:
- `continue` (ค่าเริ่มต้นของ tool): บอก model ว่าเรียก tool นี้ไม่ได้แล้ว ให้ตอบด้วยข้อมูลที่มี
- `end`: จบ run ทันที แสดง `message`

## ตรวจอย่างไร

ห่อ `ToolCallLimitMiddleware` (ต่อ tool หรือรวมทุก tool) และ `ModelCallLimitMiddleware` ที่มีใน LangChain 1.4
- `run_limit`: นับใน run เดียว (หนึ่งข้อความของผู้ใช้)
- `thread_limit`: นับทั้งแชท (ใช้ได้เมื่อแชทถูกบันทึกและ checkpointer ยังจำอยู่)

## Config

```json
{
  "ref": "call_limits",
  "params": {
    "model": { "run_limit": 15, "exit_behavior": "end" },
    "tools": [
      { "tool": "send_email", "run_limit": 3, "thread_limit": 10, "exit_behavior": "continue" },
      { "tool": "*", "run_limit": 30, "exit_behavior": "end" }
    ]
  }
}
```

## สิ่งที่ผู้ใช้เห็น

- `continue`: คำตอบปกติ แต่มีป้าย "send_email ถึงจำนวนครั้งที่กำหนดแล้ว"
- `end`: กล่องแจ้ง "agent เรียก tool เกินจำนวนที่กำหนด ลองถามให้แคบลง"

## ข้อจำกัด

- `thread_limit` รีเซ็ตเมื่อ backend รีสตาร์ท เพราะ checkpointer ยังเป็น memory
  (แชทที่บันทึกไว้ปูข้อความใหม่ได้ แต่ตัวนับไม่กลับมา) ต้องแก้พร้อมกับการเปลี่ยน checkpointer เป็นแบบถาวร
- ซ้อนกับ `limits.max_steps` ได้ ตัวไหนถึงก่อนก็หยุดก่อน

## เกณฑ์ว่าเสร็จ

- tool ที่ตั้ง `run_limit: 2` ถูกเรียกครั้งที่ 3 แล้ว model ได้ข้อความว่าเรียกไม่ได้ และ run จบปกติ
- `end` จบ run พร้อม event `guardrail` และแถวใน Audit
- `"*"` นับรวมทุก tool รวม MCP

## งานที่ต้องทำ

- backend: แปลง params เป็น middleware สำเร็จรูป, map ผลเป็น event `guardrail`
- frontend: ฟอร์มตาราง tool + จำนวน + พฤติกรรม, ป้ายในแชท
