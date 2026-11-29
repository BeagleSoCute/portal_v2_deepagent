import { useEffect, useState, type FormEvent } from 'react';
import { api, messageOf, type AllowedHosts as Listing } from '../api';
import { useConfirm } from '../components/Confirm';
import { Problems } from '../components/Problems';

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' }) : '';

export function AllowedHosts() {
  const [data, setData] = useState<Listing | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [host, setHost] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const confirm = useConfirm();

  const load = () =>
    api
      .allowedHosts()
      .then(setData)
      .catch((error) => setProblems([messageOf(error)]));

  useEffect(() => {
    void load();
  }, []);

  async function allow(target: string, why: string) {
    setProblems([]);
    setBusy(true);
    try {
      await api.allowHost(target, why);
      setHost('');
      setNote('');
      await load();
    } catch (error) {
      setProblems([messageOf(error)]);
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!host.trim()) {
      setProblems(['ใส่ชื่อ host ก่อน เช่น mcp.example.com']);
      return;
    }
    void allow(host, note);
  }

  async function remove(target: string, usedBy: string[]) {
    const ok = await confirm({
      title: `เลิกอนุญาต ${target}?`,
      body: usedBy.length
        ? `agent ${usedBy.join(', ')} เรียก host นี้อยู่ จะเรียก tool ของ host นี้ไม่ได้ทันที`
        : 'HTTP tool และ MCP server ที่ชี้ไป host นี้จะเรียกไม่ได้ เพิ่มกลับได้ทุกเมื่อ',
      confirmLabel: 'เลิกอนุญาต',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.removeHost(target);
      await load();
    } catch (error) {
      setProblems([messageOf(error)]);
    }
  }

  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1>ปลายทางที่อนุญาต</h1>
          <p className="muted">
            HTTP tool และ MCP server เรียกได้เฉพาะ host ในรายการนี้ host ที่ไม่อยู่ในรายการจะถูกบล็อก
            กันไม่ให้ agent ส่งข้อมูลออกไปที่อื่น
          </p>
        </div>
      </div>

      <p className="notice">
        POC: ตอนนี้ทุกคนที่เข้าแอปได้แก้รายการนี้ได้ ยังไม่จำกัดเฉพาะผู้ดูแล และยังไม่ตรวจว่า host
        ชี้ไปเครื่องในเครือข่ายภายในหรือไม่
      </p>

      <form className="host-form" onSubmit={submit}>
        <label className="field">
          Host
          <input
            className="code"
            value={host}
            placeholder="mcp.example.com"
            onChange={(e) => {
              setHost(e.target.value);
              setProblems([]);
            }}
          />
        </label>
        <label className="field">
          หมายเหตุ (ไม่บังคับ)
          <input value={note} placeholder="ใช้ทำอะไร ใครขอ" onChange={(e) => setNote(e.target.value)} />
        </label>
        <button type="submit" className="primary" disabled={busy}>
          {busy ? 'กำลังเพิ่ม…' : 'อนุญาต'}
        </button>
      </form>
      <p className="hint">วาง URL เต็มก็ได้ ระบบตัดเหลือแค่ชื่อ host ให้ ยังไม่รองรับ wildcard</p>
      <Problems items={problems} />

      {data && data.blocked.length > 0 && (
        <div className="blocked-hosts">
          <p className="section-label">agent เรียก host เหล่านี้อยู่ แต่ยังไม่ได้อนุญาต</p>
          <ul className="rows">
            {data.blocked.map((b) => (
              <li key={b.host}>
                <div className="row-main">
                  <code>{b.host}</code>
                  <p className="muted">ใช้โดย {b.used_by.join(', ')}</p>
                </div>
                <button type="button" disabled={busy} onClick={() => void allow(b.host, '')}>
                  อนุญาต
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {data?.hosts.length === 0 && (
        <div className="empty-inline">
          <p>ยังไม่อนุญาตปลายทางไหนเลย</p>
          <p className="muted">ตอนนี้ HTTP tool และ MCP server ทุกตัวจะเรียกไม่ได้</p>
        </div>
      )}
      {data && data.hosts.length > 0 && (
        <table className="table">
          <thead>
            <tr>
              <th>Host</th>
              <th>ที่มา</th>
              <th>หมายเหตุ</th>
              <th>agent ที่ใช้</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data.hosts.map((h) => (
              <tr key={h.host}>
                <td>
                  <code>{h.host}</code>
                </td>
                <td>
                  {h.source === 'env' ? (
                    <span className="badge" title="ตั้งใน HTTP_TOOL_ALLOWED_HOSTS ของ server">
                      env ของ server
                    </span>
                  ) : (
                    <>
                      <span className="badge ok">หน้าเว็บ</span>
                      <div className="muted small">
                        {h.added_by} · {when(h.added_at)}
                      </div>
                    </>
                  )}
                </td>
                <td>{h.note || <span className="muted">-</span>}</td>
                <td>{h.used_by.length ? h.used_by.join(', ') : <span className="muted">ยังไม่มี</span>}</td>
                <td style={{ textAlign: 'right' }}>
                  {h.source === 'ui' ? (
                    <button type="button" className="ghost danger" onClick={() => void remove(h.host, h.used_by)}>
                      เลิกอนุญาต
                    </button>
                  ) : (
                    <span className="muted small">แก้ที่ env</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </main>
  );
}
