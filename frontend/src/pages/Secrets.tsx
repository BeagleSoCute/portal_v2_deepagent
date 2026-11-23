import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, messageOf, type Secret, type SecretInput } from '../api';
import { Modal } from '../components/Modal';
import { Problems } from '../components/Problems';

const NAME = /^[A-Z][A-Z0-9_]{0,63}$/;
const EMPTY: SecretInput = { name: '', description: '', value: '' };

// Edit keeps the name: agents refer to a secret by its name, so renaming would break them.
function SecretDialog({
  editing,
  onSaved,
  onClose,
}: {
  editing?: Secret;
  onSaved: () => void;
  onClose: () => void;
}) {
  const [form, setForm] = useState<SecretInput>(
    editing ? { name: editing.name, description: editing.description, value: '' } : EMPTY,
  );
  const [problems, setProblems] = useState<string[]>([]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!editing && !NAME.test(form.name)) {
      setProblems(['ชื่อต้องขึ้นต้นด้วยตัวพิมพ์ใหญ่ และใช้ได้แค่ A-Z, 0-9 และ _ เช่น CRM_TOKEN']);
      return;
    }
    if (!editing && !form.value) {
      setProblems(['ใส่ค่าของ secret']);
      return;
    }
    try {
      if (editing) await api.updateSecret(editing.name, form);
      else await api.createSecret(form);
      onSaved();
    } catch (error) {
      setProblems(messageOf(error).split('\n'));
    }
  }

  return (
    <Modal title={editing ? `แก้ secret ${editing.name}` : 'เพิ่ม secret'} onClose={onClose}>
      <form onSubmit={save}>
        <label className="field">
          ชื่อ
          <input
            value={form.name}
            placeholder="CRM_TOKEN"
            disabled={Boolean(editing)}
            autoComplete="off"
            onChange={(e) => setForm({ ...form, name: e.target.value.toUpperCase() })}
          />
        </label>
        <label className="field">
          ใช้ทำอะไร
          <input
            value={form.description}
            placeholder="token สำหรับเรียก CRM API"
            onChange={(e) => setForm({ ...form, description: e.target.value })}
          />
        </label>
        <label className="field">
          {editing ? 'ค่าใหม่ (เว้นว่างถ้าไม่เปลี่ยน)' : 'ค่า'}
          <input
            type="password"
            autoComplete="new-password"
            value={form.value ?? ''}
            onChange={(e) => setForm({ ...form, value: e.target.value })}
          />
        </label>
        <Problems items={problems} />
        <div className="row end">
          <button type="button" onClick={onClose}>
            ยกเลิก
          </button>
          <button type="submit" className="primary">
            บันทึก
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function Secrets() {
  const [secrets, setSecrets] = useState<Secret[] | null>(null);
  const [problem, setProblem] = useState('');
  const [dialog, setDialog] = useState<{ editing?: Secret } | null>(null);
  const [confirming, setConfirming] = useState<Secret | null>(null);

  const load = () =>
    api
      .secrets()
      .then(setSecrets)
      .catch((error) => setProblem(messageOf(error)));

  useEffect(() => {
    void load();
  }, []);

  async function remove(secret: Secret) {
    try {
      await api.deleteSecret(secret.name);
      setConfirming(null);
      await load();
    } catch (error) {
      setProblem(messageOf(error));
    }
  }

  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1>Tool secrets</h1>
          <p className="muted">
            token ที่ HTTP tool และ MCP server ใช้ login เข้าระบบอื่น เช่น CRM ถูกเข้ารหัสก่อนเก็บ และไม่ถูกส่งกลับมาที่ browser
          </p>
          <p className="muted">
            Base URL และ API key ของ LLM ไม่ได้ตั้งที่นี่ ตั้งในหน้า <Link to="/connections">LLM Connections</Link>
          </p>
        </div>
        <button type="button" className="primary" onClick={() => setDialog({})}>
          เพิ่ม secret
        </button>
      </div>
      {problem && <Problems items={[problem]} />}
      {secrets?.length === 0 && (
        <div className="empty-inline">
          <p>ยังไม่มี secret</p>
          <p className="muted">เพิ่มเมื่อ HTTP tool หรือ MCP server ต้องใช้ token เพื่อเข้าระบบปลายทาง</p>
        </div>
      )}
      {secrets && secrets.length > 0 && (
        <table className="table">
          <thead>
            <tr>
              <th>ชื่อ</th>
              <th>ใช้ทำอะไร</th>
              <th>ค่า</th>
              <th>ใช้โดย</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {secrets.map((secret) => (
              <tr key={secret.name}>
                <td>
                  <code>{secret.name}</code>
                </td>
                <td className="wrap-cell">{secret.description || <span className="muted">–</span>}</td>
                <td>
                  <code>{secret.value_masked}</code>
                </td>
                <td className="wrap-cell">
                  {secret.used_by.length ? secret.used_by.join(', ') : <span className="muted">ยังไม่มี agent ใช้</span>}
                </td>
                <td>
                  <div className="row">
                    <button type="button" onClick={() => setDialog({ editing: secret })}>
                      แก้
                    </button>
                    <button type="button" className="ghost danger" onClick={() => setConfirming(secret)}>
                      ลบ
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {dialog && (
        <SecretDialog
          editing={dialog.editing}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            void load();
          }}
        />
      )}
      {confirming && (
        <Modal title={`ลบ secret ${confirming.name}?`} onClose={() => setConfirming(null)}>
          <p>ลบแล้วกู้คืนไม่ได้</p>
          {confirming.used_by.length > 0 && (
            <p className="notice" style={{ marginTop: 12 }}>
              agent เหล่านี้ใช้อยู่ และจะเรียก tool ไม่ได้จนกว่าจะเพิ่ม secret ชื่อเดิมกลับมา:{' '}
              {confirming.used_by.join(', ')}
            </p>
          )}
          <div className="row end">
            <button type="button" onClick={() => setConfirming(null)}>
              ยกเลิก
            </button>
            <button type="button" className="primary danger-fill" onClick={() => void remove(confirming)}>
              ลบ secret
            </button>
          </div>
        </Modal>
      )}
    </main>
  );
}
