import { useState } from 'react';
import { api, messageOf, type McpServer, type McpToolInfo } from '../api';
import { HostNotice } from './HostNotice';
import { Modal } from './Modal';
import { Problems } from './Problems';

const SLUG = /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/;
const SECRET_PREFIX = 'secret:';

// 'secret' values are the name of an environment variable on the server; the token itself never enters the spec.
type Header = { name: string; source: 'text' | 'secret'; value: string };

const headersFrom = (headers: Record<string, string>): Header[] =>
  Object.entries(headers).map(([name, value]) =>
    value.startsWith(SECRET_PREFIX)
      ? { name, source: 'secret', value: value.slice(SECRET_PREFIX.length) }
      : { name, source: 'text', value },
  );

const headersTo = (rows: Header[]): Record<string, string> =>
  Object.fromEntries(
    rows.filter((h) => h.name.trim()).map((h) => [h.name.trim(), h.source === 'secret' ? SECRET_PREFIX + h.value : h.value]),
  );

export type McpChoice = { name: string; server: McpServer; tools: string[] };

export function McpServerDialog({
  initial,
  takenNames,
  allowedHosts,
  onSave,
  onClose,
}: {
  initial?: McpChoice;
  takenNames: string[];
  allowedHosts: string[];
  onSave: (choice: McpChoice) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [url, setUrl] = useState(initial?.server.url ?? 'https://');
  const [transport, setTransport] = useState<McpServer['transport']>(initial?.server.transport ?? 'http');
  const [headers, setHeaders] = useState<Header[]>(() => headersFrom(initial?.server.headers ?? {}));
  const [available, setAvailable] = useState<McpToolInfo[] | null>(null);
  const [picked, setPicked] = useState<string[]>(initial?.tools ?? []);
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    host = '';
  }

  const server = (): McpServer => ({
    transport,
    url: url.trim(),
    headers: headersTo(headers),
    default_tool_timeout: initial?.server.default_tool_timeout ?? null,
  });

  function setHeader(index: number, patch: Partial<Header>) {
    setHeaders(headers.map((h, i) => (i === index ? { ...h, ...patch } : h)));
  }

  async function connect() {
    setProblems([]);
    setBusy(true);
    try {
      const answer = await api.listMcpTools(server());
      if (!answer.ok) {
        setProblems([answer.error ?? 'ต่อ server ไม่ได้']);
        return;
      }
      const tools = answer.tools ?? [];
      setAvailable(tools);
      // A first connection picks every tool; later ones keep what the user chose.
      if (!initial && picked.length === 0) setPicked(tools.map((t) => t.name));
    } catch (error) {
      setProblems([messageOf(error)]);
    } finally {
      setBusy(false);
    }
  }

  function save() {
    const out: string[] = [];
    if (!SLUG.test(name)) out.push('ชื่อ server ต้องขึ้นต้นด้วยตัวอักษร และใช้ได้แค่ a-z, 0-9, _ และ -');
    if (takenNames.includes(name)) out.push(`มีชื่อ ${name} อยู่แล้ว`);
    if (!/^https?:\/\/[^/]+/.test(url)) out.push('URL ต้องขึ้นต้นด้วย http:// หรือ https://');
    if (headers.some((h) => h.source === 'secret' && !h.value)) out.push('ใส่ชื่อตัวแปร env ของทุก header ที่ดึงค่าจาก env');
    if (picked.length === 0) out.push('กด "เชื่อมต่อและดึงรายการ tool" แล้วเลือกอย่างน้อยหนึ่ง tool');
    setProblems(out);
    if (out.length) return;
    onSave({ name, server: server(), tools: picked });
  }

  const shown: McpToolInfo[] =
    available ?? picked.map((tool) => ({ name: tool, description: 'กดเชื่อมต่ออีกครั้งเพื่อดูคำอธิบาย' }));

  return (
    <Modal title={initial ? `แก้ MCP server: ${initial.name}` : 'เพิ่ม MCP server'} wide onClose={onClose}>
      <p className="muted" style={{ marginBottom: 14 }}>
        ดึง tool จากระบบที่มี MCP server อยู่แล้ว แล้วเลือกเฉพาะ tool ที่ให้ agent ใช้
      </p>
      <div className="grid-2">
        <label className="field">
          ชื่อ server
          <input value={name} placeholder="orders" disabled={Boolean(initial)} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          การเชื่อมต่อ
          <select value={transport} onChange={(e) => setTransport(e.target.value as McpServer['transport'])}>
            <option value="http">Streamable HTTP (แนะนำ)</option>
            <option value="sse">SSE (แบบเก่า)</option>
          </select>
        </label>
      </div>
      <label className="field">
        URL
        <input
          className="code"
          value={url}
          placeholder="https://mcp.internal/mcp"
          onChange={(e) => {
            setUrl(e.target.value);
            setAvailable(null);
          }}
        />
      </label>
      <HostNotice host={host} allowedHosts={allowedHosts} what="MCP server" />

      <p className="section-label">Header ที่ส่งไปด้วย</p>
      {headers.length === 0 && (
        <p className="hint">
          ไม่มี ถ้า server ต้องใช้ token ให้เพิ่ม header แล้วเลือก "ตัวแปร env บน server" token จะไม่ถูกเก็บใน config ของ agent
        </p>
      )}
      {headers.map((header, index) => (
        <div key={index} className="line line-headers">
          <label className="field">
            ชื่อ header
            <input value={header.name} placeholder="Authorization" onChange={(e) => setHeader(index, { name: e.target.value })} />
          </label>
          <label className="field">
            ค่ามาจาก
            <select
              value={header.source}
              onChange={(e) => setHeader(index, { source: e.target.value as Header['source'], value: '' })}
            >
              <option value="secret">ตัวแปร env บน server</option>
              <option value="text">พิมพ์ค่าเอง</option>
            </select>
          </label>
          {header.source === 'secret' ? (
            <label className="field">
              ชื่อตัวแปร env
              <input
                className="code"
                value={header.value}
                placeholder="ORDERS_MCP_TOKEN"
                onChange={(e) => setHeader(index, { value: e.target.value.trim() })}
              />
            </label>
          ) : (
            <label className="field">
              ค่า
              <input value={header.value} onChange={(e) => setHeader(index, { value: e.target.value })} />
            </label>
          )}
          <button type="button" className="ghost" onClick={() => setHeaders(headers.filter((_, i) => i !== index))}>
            ลบ
          </button>
        </div>
      ))}
      <div className="row" style={{ marginTop: 8 }}>
        <button type="button" onClick={() => setHeaders([...headers, { name: '', source: 'secret', value: '' }])}>
          เพิ่ม header
        </button>
        {headers.some((h) => h.source === 'text' && h.value) && (
          <span className="hint">ค่าที่พิมพ์เองจะถูกเก็บใน config และเห็นได้ในหน้า JSON อย่าใส่ token ตรงนี้</span>
        )}
      </div>

      <p className="section-label" style={{ marginTop: 18 }}>
        Tool ที่ให้ agent ใช้
      </p>
      <button type="button" disabled={busy} onClick={() => void connect()}>
        {busy ? 'กำลังเชื่อมต่อ…' : 'เชื่อมต่อและดึงรายการ tool'}
      </button>
      {shown.length > 0 && (
        <ul className="rows" style={{ marginTop: 10 }}>
          {shown.map((tool) => (
            <li key={tool.name}>
              <label className="check">
                <input
                  type="checkbox"
                  checked={picked.includes(tool.name)}
                  onChange={(e) =>
                    setPicked(e.target.checked ? [...picked, tool.name] : picked.filter((p) => p !== tool.name))
                  }
                />
                <code>{tool.name}</code>
              </label>
              <p className="muted row-main">{tool.description}</p>
            </li>
          ))}
        </ul>
      )}
      {available?.length === 0 && <p className="hint">server นี้ไม่มี tool</p>}

      <Problems items={problems} />
      <div className="row end">
        <button type="button" onClick={onClose}>
          ยกเลิก
        </button>
        <button type="button" className="primary" onClick={save}>
          {initial ? 'อัปเดต' : 'เพิ่มเข้า agent'}
        </button>
      </div>
    </Modal>
  );
}
