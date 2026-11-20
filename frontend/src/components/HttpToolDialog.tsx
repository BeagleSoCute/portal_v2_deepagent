import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, messageOf, type HttpTool, type HttpToolSpec, type JsonSchema, type Secret } from '../api';
import { Modal } from './Modal';
import { Problems } from './Problems';

type ArgType = 'string' | 'integer' | 'number' | 'boolean';
type Where = 'path' | 'query' | 'body';
type Arg = { name: string; type: ArgType; description: string; required: boolean; where: Where };

const SLUG = /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/;
const ARG_NAME = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const METHODS: HttpToolSpec['method'][] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
const TYPES: { value: ArgType; label: string }[] = [
  { value: 'string', label: 'ข้อความ' },
  { value: 'integer', label: 'จำนวนเต็ม' },
  { value: 'number', label: 'ตัวเลข' },
  { value: 'boolean', label: 'จริง/เท็จ' },
];

// Names written as {name} in the URL are path arguments.
const pathNames = (url: string) => [...url.matchAll(/\{([a-zA-Z_][a-zA-Z0-9_]*)\}/g)].map((m) => m[1]);
const bodyByDefault = (method: string) => !['GET', 'DELETE'].includes(method);

function argsFrom(spec: HttpToolSpec): Arg[] {
  const props = spec.input_schema.properties ?? {};
  const required = spec.input_schema.required ?? [];
  const inPath = pathNames(spec.url_template);
  return Object.entries(props).map(([name, schema]) => ({
    name,
    type: (schema.type as ArgType) ?? 'string',
    description: schema.description ?? '',
    required: required.includes(name) || inPath.includes(name),
    where: inPath.includes(name)
      ? 'path'
      : spec.body_params.includes(name)
        ? 'body'
        : spec.query_params.includes(name)
          ? 'query'
          : bodyByDefault(spec.method)
            ? 'body'
            : 'query',
  }));
}

function specFrom(base: HttpToolSpec, args: Arg[]): HttpToolSpec {
  const inPath = pathNames(base.url_template);
  const properties: Record<string, JsonSchema> = {};
  for (const arg of args) {
    properties[arg.name] = arg.description ? { type: arg.type, description: arg.description } : { type: arg.type };
  }
  const required = args.filter((a) => a.required || inPath.includes(a.name)).map((a) => a.name);
  return {
    ...base,
    input_schema: { type: 'object', properties, ...(required.length ? { required } : {}) },
    query_params: args.filter((a) => !inPath.includes(a.name) && a.where === 'query').map((a) => a.name),
    body_params: args.filter((a) => !inPath.includes(a.name) && a.where === 'body').map((a) => a.name),
  };
}

const EMPTY_SPEC: HttpToolSpec = {
  method: 'GET',
  url_template: 'https://',
  auth: { type: 'none', secret_ref: null, header_name: null },
  input_schema: { type: 'object', properties: {} },
  query_params: [],
  body_params: [],
  timeout_s: 15,
};

function castArg(type: ArgType, raw: string): unknown {
  if (type === 'integer') return Number.parseInt(raw, 10);
  if (type === 'number') return Number(raw);
  if (type === 'boolean') return raw === 'true';
  return raw;
}

export function HttpToolDialog({
  initial,
  takenRefs,
  secrets,
  allowedHosts,
  onSave,
  onClose,
}: {
  initial?: HttpTool;
  takenRefs: string[];
  secrets: Secret[];
  allowedHosts: string[];
  onSave: (tool: HttpTool) => void;
  onClose: () => void;
}) {
  const start = initial?.spec ?? EMPTY_SPEC;
  const [ref, setRef] = useState(initial?.ref ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [base, setBase] = useState<HttpToolSpec>(start);
  const [args, setArgs] = useState<Arg[]>(() => argsFrom(start));
  const [testValues, setTestValues] = useState<Record<string, string>>({});
  const [problems, setProblems] = useState<string[]>([]);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const inPath = pathNames(base.url_template);
  let host = '';
  try {
    host = new URL(base.url_template.replace(/\{[^}]*\}/g, 'x')).hostname.toLowerCase();
  } catch {
    host = '';
  }
  const hostAllowed = host !== '' && allowedHosts.includes(host);

  function setArg(index: number, patch: Partial<Arg>) {
    setArgs(args.map((a, i) => (i === index ? { ...a, ...patch } : a)));
  }

  // Each {name} in the URL needs an argument row, so add the missing ones as the user types.
  function setUrl(url: string) {
    const known = new Set(args.map((a) => a.name));
    const added = pathNames(url)
      .filter((name) => !known.has(name))
      .map((name): Arg => ({ name, type: 'string', description: '', required: true, where: 'path' }));
    setBase({ ...base, url_template: url });
    if (added.length) setArgs([...args, ...added]);
  }

  function check(): string[] {
    const out: string[] = [];
    if (!SLUG.test(ref)) out.push('ชื่อ tool ต้องขึ้นต้นด้วยตัวอักษร และใช้ได้แค่ a-z, 0-9, _ และ -');
    if (takenRefs.includes(ref)) out.push(`มี tool ชื่อ ${ref} อยู่แล้ว`);
    if (!description.trim()) out.push('ใส่คำอธิบาย agent ใช้ข้อความนี้ตัดสินใจว่าจะเรียก tool เมื่อไร');
    if (!/^https?:\/\/[^/]+/.test(base.url_template)) out.push('URL ต้องขึ้นต้นด้วย http:// หรือ https://');
    for (const arg of args) {
      if (!ARG_NAME.test(arg.name)) out.push(`ชื่อ argument "${arg.name}" ใช้ได้แค่ a-z, 0-9 และ _ และห้ามขึ้นต้นด้วยตัวเลข`);
    }
    const names = args.map((a) => a.name);
    if (new Set(names).size !== names.length) out.push('ชื่อ argument ซ้ำกัน');
    if (base.auth.type !== 'none' && !base.auth.secret_ref) out.push('เลือก secret ที่ใช้ login');
    if (base.auth.type === 'header' && !base.auth.header_name) out.push('ใส่ชื่อ header ที่ใช้ส่ง secret');
    return out;
  }

  async function test() {
    const found = check().filter((p) => !p.startsWith('ชื่อ tool') && !p.startsWith('มี tool') && !p.startsWith('ใส่คำอธิบาย'));
    setProblems(found);
    if (found.length) return;
    const values: Record<string, unknown> = {};
    for (const arg of args) {
      const raw = testValues[arg.name];
      if (raw !== undefined && raw !== '') values[arg.name] = castArg(arg.type, raw);
    }
    setBusy(true);
    setResult(null);
    try {
      const answer = await api.testHttpTool(specFrom(base, args), values);
      setResult(answer.ok ? { ok: true, text: answer.result ?? '' } : { ok: false, text: answer.error ?? '' });
    } catch (error) {
      setResult({ ok: false, text: messageOf(error) });
    } finally {
      setBusy(false);
    }
  }

  function save() {
    const found = check();
    setProblems(found);
    if (found.length) return;
    onSave({ kind: 'http', ref, description: description.trim(), spec: specFrom(base, args) });
  }

  return (
    <Modal title={initial ? `แก้ HTTP tool: ${initial.ref}` : 'เพิ่ม HTTP tool'} wide onClose={onClose}>
      <p className="muted" style={{ marginBottom: 14 }}>
        ให้ agent เรียก REST API ของระบบในองค์กรได้ โดยไม่ต้องเขียนโค้ด
      </p>
      <div className="grid-2">
        <label className="field">
          ชื่อ tool
          <input value={ref} placeholder="get_customer" onChange={(e) => setRef(e.target.value)} />
        </label>
        <label className="field">
          เวลารอสูงสุด (วินาที)
          <input
            type="number"
            min={1}
            max={120}
            value={base.timeout_s}
            onChange={(e) => setBase({ ...base, timeout_s: Number(e.target.value) || 15 })}
          />
        </label>
      </div>
      <label className="field">
        คำอธิบาย (agent อ่านข้อความนี้เพื่อตัดสินใจว่าจะเรียกเมื่อไร)
        <input
          value={description}
          placeholder="ดึงข้อมูลลูกค้าจาก CRM ด้วยรหัสลูกค้า"
          onChange={(e) => setDescription(e.target.value)}
        />
      </label>

      <p className="section-label">ปลายทาง</p>
      <div className="row" style={{ alignItems: 'flex-start' }}>
        <select
          aria-label="Method"
          value={base.method}
          style={{ flex: '0 0 auto', width: 'auto' }}
          onChange={(e) => setBase({ ...base, method: e.target.value as HttpToolSpec['method'] })}
        >
          {METHODS.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
        <div style={{ flex: 1, minWidth: 0 }}>
          <input
            aria-label="URL"
            className="code"
            value={base.url_template}
            placeholder="https://crm.internal/api/customers/{customer_id}"
            onChange={(e) => setUrl(e.target.value)}
          />
          <p className="hint">ใส่ {'{ชื่อ}'} ในที่ที่ต้องแทนด้วยค่าจาก agent เช่น /customers/{'{customer_id}'}</p>
        </div>
      </div>
      {host && !hostAllowed && (
        <p className="notice" style={{ margin: '10px 0' }}>
          ปลายทาง <code>{host}</code> ยังไม่อยู่ในรายการที่ผู้ดูแลระบบอนุญาต tool นี้จะเรียกไม่ได้จนกว่าจะเพิ่ม
          {allowedHosts.length > 0 && <> (ตอนนี้อนุญาต: {allowedHosts.join(', ')})</>}
        </p>
      )}

      <p className="section-label" style={{ marginTop: 14 }}>
        Login
      </p>
      <div className="grid-2">
        <label className="field">
          วิธีส่ง secret
          <select
            value={base.auth.type}
            onChange={(e) =>
              setBase({ ...base, auth: { ...base.auth, type: e.target.value as HttpToolSpec['auth']['type'] } })
            }
          >
            <option value="none">ไม่ต้อง login</option>
            <option value="bearer">Authorization: Bearer</option>
            <option value="header">Header อื่น</option>
          </select>
        </label>
        {base.auth.type !== 'none' && (
          <label className="field">
            Secret
            <select
              value={base.auth.secret_ref ?? ''}
              onChange={(e) => setBase({ ...base, auth: { ...base.auth, secret_ref: e.target.value || null } })}
            >
              <option value="">เลือก secret</option>
              {secrets.map((s) => (
                <option key={s.name} value={s.name}>
                  {s.name}
                </option>
              ))}
              {base.auth.secret_ref && !secrets.some((s) => s.name === base.auth.secret_ref) && (
                <option value={base.auth.secret_ref}>{base.auth.secret_ref} (ยังไม่มีในหน้า Secrets)</option>
              )}
            </select>
          </label>
        )}
        {base.auth.type === 'header' && (
          <label className="field">
            ชื่อ header
            <input
              value={base.auth.header_name ?? ''}
              placeholder="X-API-Key"
              onChange={(e) => setBase({ ...base, auth: { ...base.auth, header_name: e.target.value || null } })}
            />
          </label>
        )}
      </div>
      {base.auth.type !== 'none' && secrets.length === 0 && (
        <p className="hint" style={{ marginTop: -6, marginBottom: 12 }}>
          ยังไม่มี secret{' '}
          <Link to="/secrets" target="_blank">
            เพิ่มในหน้า Secrets
          </Link>{' '}
          แล้วเปิด dialog นี้ใหม่
        </p>
      )}

      <p className="section-label">ค่าที่ agent ต้องส่งมา</p>
      {args.length === 0 && <p className="hint">ยังไม่มี ถ้า API ไม่ต้องรับค่าอะไร ข้ามส่วนนี้ได้</p>}
      {args.map((arg, index) => {
        const isPath = inPath.includes(arg.name);
        return (
          <div key={index} className="line line-args">
            <label className="field">
              ชื่อ
              <input value={arg.name} onChange={(e) => setArg(index, { name: e.target.value })} />
            </label>
            <label className="field">
              ชนิด
              <select value={arg.type} onChange={(e) => setArg(index, { type: e.target.value as ArgType })}>
                {TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              ส่งไปทาง
              <select
                value={isPath ? 'path' : arg.where}
                disabled={isPath}
                onChange={(e) => setArg(index, { where: e.target.value as Where })}
              >
                {isPath && <option value="path">ใน URL</option>}
                <option value="query">Query string</option>
                <option value="body">JSON body</option>
              </select>
            </label>
            <button
              type="button"
              className="ghost"
              aria-label={`ลบ ${arg.name}`}
              disabled={isPath}
              title={isPath ? 'ลบ {ชื่อ} ออกจาก URL ก่อน' : undefined}
              onClick={() => setArgs(args.filter((_, i) => i !== index))}
            >
              ลบ
            </button>
            <label className="field line-wide">
              คำอธิบาย (ช่วยให้ agent ส่งค่าถูก)
              <input
                value={arg.description}
                placeholder="รหัสลูกค้า เช่น c-1024"
                onChange={(e) => setArg(index, { description: e.target.value })}
              />
            </label>
            <label className="check line-wide">
              <input
                type="checkbox"
                checked={arg.required || isPath}
                disabled={isPath}
                onChange={(e) => setArg(index, { required: e.target.checked })}
              />
              ต้องส่งทุกครั้ง
            </label>
          </div>
        );
      })}
      <button
        type="button"
        style={{ marginTop: 8 }}
        onClick={() =>
          setArgs([
            ...args,
            {
              name: `arg${args.length + 1}`,
              type: 'string',
              description: '',
              required: false,
              where: bodyByDefault(base.method) ? 'body' : 'query',
            },
          ])
        }
      >
        เพิ่มค่า
      </button>

      <p className="section-label" style={{ marginTop: 18 }}>
        ลองเรียกจริง
      </p>
      <div className="grid-2">
        {args.map((arg) => (
          <label key={arg.name} className="field">
            {arg.name}
            <input
              value={testValues[arg.name] ?? ''}
              placeholder={arg.type === 'boolean' ? 'true หรือ false' : ''}
              onChange={(e) => setTestValues({ ...testValues, [arg.name]: e.target.value })}
            />
          </label>
        ))}
      </div>
      {result && <pre className={result.ok ? 'result-ok' : 'result-bad'}>{result.text}</pre>}
      <Problems items={problems} />
      <div className="row end">
        <button type="button" disabled={busy} onClick={() => void test()}>
          {busy ? 'กำลังเรียก…' : 'ลองเรียก'}
        </button>
        <button type="button" className="primary" onClick={save}>
          {initial ? 'อัปเดต tool' : 'เพิ่มเข้า agent'}
        </button>
      </div>
    </Modal>
  );
}
