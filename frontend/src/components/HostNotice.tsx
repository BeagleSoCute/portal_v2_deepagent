import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, messageOf } from '../api';

// Hosts allowed from a dialog during this visit. The registry the dialogs get was loaded
// with the page, so without this a second dialog would warn about a host already allowed.
const allowedHere = new Set<string>();

/** Warns that a tool's host is blocked, with a button that allows it on the spot (POC). */
export function HostNotice({ host, allowedHosts, what }: { host: string; allowedHosts: string[]; what: string }) {
  const [, rerender] = useState(0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  if (!host || allowedHosts.includes(host) || allowedHere.has(host)) return null;

  async function allow() {
    setBusy(true);
    setProblem('');
    try {
      await api.allowHost(host, `เพิ่มจากหน้าตั้งค่า ${what}`);
      allowedHere.add(host);
      rerender((n) => n + 1);
    } catch (error) {
      setProblem(messageOf(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="notice host-notice">
      <span>
        ปลายทาง <code>{host}</code> ยังไม่อยู่ใน
        <Link to="/allowed-hosts" target="_blank">
          รายการที่อนุญาต
        </Link>
        {what} นี้จะเรียกไม่ได้จนกว่าจะอนุญาต
      </span>
      <button type="button" disabled={busy} onClick={() => void allow()}>
        {busy ? 'กำลังอนุญาต…' : 'อนุญาต host นี้'}
      </button>
      {problem && <span className="field-error">{problem}</span>}
    </div>
  );
}
