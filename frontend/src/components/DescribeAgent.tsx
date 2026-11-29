import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, messageOf, type Connection } from '../api';
import { drafts } from '../drafts';
import { GenerateStatus, useGeneration } from './GenerateStatus';
import { Problems } from './Problems';

const EXAMPLES = [
  'ช่วยทีมขายคิดราคาเสนอ ถามจำนวน seat และระยะสัญญาก่อนเสมอ ถ้าส่วนลดเกิน 20% ให้เตือนว่าต้องขออนุมัติ',
  'สรุปข้อมูลที่ user ส่งมาเป็นรายงาน PDF ให้ดาวน์โหลด มีหัวข้อ ตาราง และข้อสรุปท้ายรายงาน',
  'คัดกรองเคส support จัดลำดับความสำคัญ P1 ถึง P3 และบอกว่าต้องส่งต่อให้ทีมไหน ตอบสั้นไม่เกิน 4 บรรทัด',
];

/** Describe an agent in words, pick the LLM, and open the AI draft in the workbench unsaved. */
export function DescribeAgent({ onDone, compact }: { onDone?: () => void; compact?: boolean }) {
  const navigate = useNavigate();
  const [connections, setConnections] = useState<Connection[] | null>(null);
  const [connection, setConnection] = useState('');
  const [text, setText] = useState(drafts.getDescription);
  const [problems, setProblems] = useState<string[]>([]);
  const { busy, progress, startedAt, run, cancel } = useGeneration();

  useEffect(() => {
    api
      .connections()
      .then((list) => {
        setConnections(list);
        const last = drafts.getLastConnection();
        setConnection(list.find((c) => c.name === last)?.name ?? list[0]?.name ?? '');
      })
      .catch((error) => setProblems([messageOf(error)]));
  }, []);

  function change(value: string) {
    setText(value);
    setProblems([]);
    drafts.setDescription(value);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (text.trim().length < 10) {
      setProblems(['บรรยายให้ยาวกว่านี้หน่อย ว่า agent ต้องทำอะไร ให้ใคร และต้องระวังอะไร']);
      return;
    }
    if (!connection) {
      setProblems(['เลือก LLM connection ที่ใช้ร่าง']);
      return;
    }
    setProblems([]);
    try {
      const result = await run((onProgress, signal) => api.generateAgent(connection, text, onProgress, signal));
      if (!result) return;
      drafts.setLastConnection(connection);
      drafts.setNew(result);
      drafts.setDescription('');
      onDone?.();
      navigate('/agents/new');
    } catch (error) {
      setProblems(messageOf(error).split('\n'));
    }
  }

  if (connections?.length === 0) {
    return (
      <div className="describe">
        <p className="notice">
          ต้องมี LLM connection ก่อน AI ถึงจะร่าง agent ได้ เพิ่ม Base URL และ API key ในหน้า{' '}
          <Link to="/connections" onClick={onDone}>
            LLM Connections
          </Link>{' '}
          แล้วกลับมาที่นี่ ข้อความที่พิมพ์ไว้จะยังอยู่
        </p>
        <textarea
          aria-label="บรรยาย agent ที่ต้องการ"
          rows={compact ? 4 : 5}
          value={text}
          placeholder="อยากได้ agent ที่ทำอะไร ให้ใครใช้ และต้องระวังอะไร"
          onChange={(e) => change(e.target.value)}
        />
      </div>
    );
  }

  return (
    <form className="describe" onSubmit={submit}>
      <textarea
        aria-label="บรรยาย agent ที่ต้องการ"
        rows={compact ? 4 : 5}
        value={text}
        disabled={busy}
        placeholder="อยากได้ agent ที่ทำอะไร ให้ใครใช้ และต้องระวังอะไร"
        onChange={(e) => change(e.target.value)}
      />
      {!text && (
        <div className="examples" aria-label="ตัวอย่าง">
          {EXAMPLES.map((example) => (
            <button key={example} type="button" className="example" onClick={() => change(example)}>
              {example}
            </button>
          ))}
        </div>
      )}
      <div className="describe-foot">
        {connections && connections.length > 1 ? (
          <label className="check">
            ร่างด้วย
            <select value={connection} disabled={busy} onChange={(e) => setConnection(e.target.value)}>
              {connections.map((c) => (
                <option key={c.id} value={c.name}>
                  {c.name} · {c.default_model || 'ยังไม่ระบุ model'}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <span className="hint">ร่างด้วย {connection || '…'}</span>
        )}
        <button type="submit" className="primary" disabled={busy || !connections}>
          {busy ? 'AI กำลังร่าง…' : 'ให้ AI ร่าง agent'}
        </button>
      </div>
      <GenerateStatus progress={progress} startedAt={startedAt} onCancel={cancel} />
      <Problems items={problems} />
    </form>
  );
}
