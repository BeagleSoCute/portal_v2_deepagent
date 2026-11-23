import { useEffect, useState } from 'react';
import { api, messageOf, type Connection } from '../api';
import { ConnectionDialog } from '../components/ConnectionDialog';
import { Problems } from '../components/Problems';

export function Connections() {
  const [connections, setConnections] = useState<Connection[] | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [dialog, setDialog] = useState<{ editing?: Connection } | null>(null);

  const load = () =>
    api
      .connections()
      .then(setConnections)
      .catch((error) => setProblems([messageOf(error)]));

  useEffect(() => {
    void load();
  }, []);

  async function act(id: string, action: () => Promise<string>) {
    setNotes((current) => ({ ...current, [id]: 'กำลังทำงาน…' }));
    try {
      const note = await action();
      setNotes((current) => ({ ...current, [id]: note }));
    } catch (error) {
      setNotes((current) => ({ ...current, [id]: messageOf(error) }));
    }
  }

  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1>LLM Connections</h1>
          <p className="muted">
            Base URL, model และ API key ของ LLM ที่ agent ใช้ API key ถูกเข้ารหัสก่อนเก็บ และไม่ถูกส่งกลับมาที่ browser
          </p>
        </div>
        <button type="button" className="primary" onClick={() => setDialog({})}>
          เพิ่ม connection
        </button>
      </div>
      <Problems items={problems} />

      {connections?.length === 0 && (
        <div className="empty-inline">
          <p>ยังไม่มี LLM connection</p>
          <p className="muted">เพิ่ม connection ด้วย Base URL และ API key ของ LLM ก่อน agent ถึงจะตอบได้</p>
        </div>
      )}
      {connections && connections.length > 0 && (
        <table className="table">
          <thead>
            <tr>
              <th>ชื่อ</th>
              <th>Base URL</th>
              <th>Model</th>
              <th>API key</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {connections.map((c) => (
              <tr key={c.id}>
                <td>
                  <strong>{c.name}</strong>
                  <div className="muted">{c.kind_label}</div>
                  {notes[c.id] && <p className="note">{notes[c.id]}</p>}
                </td>
                <td className="wrap-cell">
                  {c.base_url ? <code>{c.base_url}</code> : <span className="muted">ค่าเริ่มต้นของผู้ให้บริการ</span>}
                </td>
                <td>{c.default_model || <span className="muted">ยังไม่ระบุ</span>}</td>
                <td>{c.has_key ? <code>{c.api_key_masked}</code> : <span className="muted">ไม่มี</span>}</td>
                <td>
                  <div className="row wrap" style={{ marginBottom: 0, justifyContent: 'flex-end' }}>
                    <button type="button" onClick={() => setDialog({ editing: c })}>
                      แก้
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void act(c.id, async () => {
                          const result = await api.testConnection(c.id);
                          return result.ok
                            ? `ใช้ได้ ตอบใน ${result.elapsed_s} วินาที`
                            : `ใช้ไม่ได้: ${result.error}`;
                        })
                      }
                    >
                      ทดสอบ
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (!window.confirm(`ตั้ง ${c.name} ให้ agent ทุกตัว? แต่ละตัวจะถูกบันทึกเป็นเวอร์ชันใหม่`)) return;
                        void act(c.id, async () => {
                          const result = await api.applyConnection(c.id);
                          return `ตั้งให้ agent ${result.updated.length} ตัวแล้ว`;
                        });
                      }}
                    >
                      ใช้กับ agent ทั้งหมด
                    </button>
                    <button
                      type="button"
                      className="ghost danger"
                      onClick={() => {
                        if (!window.confirm(`ลบ connection ${c.name}? agent ที่ใช้อยู่จะตอบไม่ได้`)) return;
                        void api
                          .deleteConnection(c.id)
                          .then(load)
                          .catch((error) => setProblems([messageOf(error)]));
                      }}
                    >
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
        <ConnectionDialog
          editing={dialog.editing}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            void load();
          }}
        />
      )}
    </main>
  );
}
