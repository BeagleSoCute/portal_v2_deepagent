import { useEffect, useState, type FormEvent } from 'react';
import { api, messageOf, type Connection, type ConnectionInput, type Registry } from '../api';
import { Modal } from './Modal';
import { Problems } from './Problems';

// What each kind of LLM needs from the user, in the order the form shows it.
const KIND_HELP: Record<string, { baseUrl: 'required' | 'optional' | 'none'; urlHint: string; modelHint: string }> = {
  openai_compatible: {
    baseUrl: 'required',
    urlHint: 'เช่น https://api.openai.com/v1 หรือ gateway ขององค์กร (ใส่ถึง /v1)',
    modelHint: 'gpt-4o',
  },
  anthropic: { baseUrl: 'optional', urlHint: 'เว้นว่างถ้าเรียก Anthropic โดยตรง ใส่เมื่อผ่าน gateway', modelHint: 'claude-sonnet-4-6' },
  google_genai: { baseUrl: 'none', urlHint: '', modelHint: 'gemini-2.5-flash' },
  mock: { baseUrl: 'none', urlHint: '', modelHint: 'mock' },
};

const NAME = /^[\w .-]+$/;

/** Add or edit an LLM connection: where the model is (base URL) and how to sign in (API key). */
export function ConnectionDialog({
  editing,
  onSaved,
  onClose,
}: {
  editing?: Connection;
  onSaved: (connection: Connection) => void;
  onClose: () => void;
}) {
  const [kinds, setKinds] = useState<Registry['connection_kinds']>([]);
  const [form, setForm] = useState<ConnectionInput>(
    editing
      ? { name: editing.name, kind: editing.kind, base_url: editing.base_url ?? '', default_model: editing.default_model, api_key: '' }
      : { name: '', kind: 'openai_compatible', base_url: '', default_model: '', api_key: '' },
  );
  const [problems, setProblems] = useState<string[]>([]);
  const [test, setTest] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .registry()
      .then((r) => setKinds(r.connection_kinds))
      .catch((error) => setProblems([messageOf(error)]));
  }, []);

  const help = KIND_HELP[form.kind] ?? KIND_HELP.openai_compatible;
  const needsKey = form.kind !== 'mock';
  const keepsKey = Boolean(editing?.has_key);

  const payload = (): ConnectionInput => ({
    ...form,
    name: form.name.trim(),
    base_url: help.baseUrl === 'none' ? null : form.base_url?.trim() || null,
    api_key: needsKey ? form.api_key || null : null,
  });

  function check(): string[] {
    const out: string[] = [];
    if (!NAME.test(form.name.trim())) out.push('ตั้งชื่อ connection เช่น company-gateway');
    if (help.baseUrl === 'required' && !/^https?:\/\/.+/.test(form.base_url?.trim() ?? ''))
      out.push('ใส่ Base URL ที่ขึ้นต้นด้วย http:// หรือ https://');
    if (!form.default_model.trim()) out.push('ใส่ชื่อ model');
    if (needsKey && !form.api_key && !keepsKey) out.push('ใส่ API key');
    return out;
  }

  async function runTest() {
    const found = check();
    setProblems(found);
    if (found.length) return;
    setBusy(true);
    setTest(null);
    try {
      const result = await api.testConnectionDraft({ ...payload(), id: editing?.id ?? null });
      setTest(
        result.ok
          ? { ok: true, text: `ใช้ได้ ตอบใน ${result.elapsed_s} วินาที: ${result.reply_preview ?? ''}` }
          : { ok: false, text: result.error ?? 'เรียกไม่สำเร็จ' },
      );
    } catch (error) {
      setTest({ ok: false, text: messageOf(error) });
    } finally {
      setBusy(false);
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    const found = check();
    setProblems(found);
    if (found.length) return;
    setBusy(true);
    try {
      const saved = editing ? await api.updateConnection(editing.id, payload()) : await api.createConnection(payload());
      onSaved(saved);
    } catch (error) {
      setProblems(messageOf(error).split('\n'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={editing ? `แก้ LLM connection: ${editing.name}` : 'เพิ่ม LLM connection'} onClose={onClose}>
      <form onSubmit={save}>
        <label className="field">
          ชื่อ connection
          <input
            value={form.name}
            placeholder="company-gateway"
            disabled={Boolean(editing)}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
          {editing && <span className="hint">เปลี่ยนชื่อไม่ได้ เพราะ agent อ้างถึง connection ด้วยชื่อนี้</span>}
        </label>
        <label className="field">
          ผู้ให้บริการ
          <select
            value={form.kind}
            onChange={(e) => {
              setForm({ ...form, kind: e.target.value });
              setTest(null);
            }}
          >
            {kinds.map((k) => (
              <option key={k.ref} value={k.ref}>
                {k.label}
              </option>
            ))}
          </select>
        </label>
        {help.baseUrl !== 'none' && (
          <label className="field">
            Base URL{help.baseUrl === 'optional' ? ' (ไม่บังคับ)' : ''}
            <input
              className="code"
              value={form.base_url ?? ''}
              placeholder="https://api.openai.com/v1"
              onChange={(e) => setForm({ ...form, base_url: e.target.value })}
            />
            <span className="hint">{help.urlHint}</span>
          </label>
        )}
        <label className="field">
          Model
          <input
            value={form.default_model}
            placeholder={help.modelHint}
            onChange={(e) => setForm({ ...form, default_model: e.target.value })}
          />
          <span className="hint">agent ที่เลือก connection นี้จะใช้ model นี้เป็นค่าเริ่มต้น</span>
        </label>
        {needsKey && (
          <label className="field">
            API key
            <input
              type="password"
              autoComplete="new-password"
              value={form.api_key ?? ''}
              placeholder={keepsKey ? `เว้นว่างเพื่อใช้ key เดิม (${editing?.api_key_masked})` : 'sk-...'}
              onChange={(e) => setForm({ ...form, api_key: e.target.value })}
            />
            <span className="hint">เข้ารหัสก่อนเก็บ และไม่ถูกส่งกลับมาแสดงที่ browser</span>
          </label>
        )}
        {test && <pre className={test.ok ? 'result-ok' : 'result-bad'}>{test.text}</pre>}
        <Problems items={problems} />
        <div className="row end">
          <button type="button" disabled={busy} onClick={() => void runTest()}>
            {busy ? 'กำลังทำงาน…' : 'ทดสอบ'}
          </button>
          <button type="submit" className="primary" disabled={busy}>
            บันทึก
          </button>
        </div>
      </form>
    </Modal>
  );
}
