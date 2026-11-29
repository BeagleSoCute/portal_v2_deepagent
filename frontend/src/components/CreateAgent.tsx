import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, messageOf, type Connection } from '../api';
import { useAgents } from '../agents';
import { DescribeAgent } from './DescribeAgent';
import { Modal } from './Modal';
import { Problems } from './Problems';

export function CreateAgent({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const { reload } = useAgents();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [problems, setProblems] = useState<string[]>([]);
  const [connections, setConnections] = useState<Connection[] | null>(null);
  const [connection, setConnection] = useState('');
  const [mode, setMode] = useState<'describe' | 'manual'>('describe');

  useEffect(() => {
    api
      .connections()
      .then((list) => {
        setConnections(list);
        setConnection(list[0]?.name ?? '');
      })
      .catch((error) => setProblems([messageOf(error)]));
  }, []);

  async function create(event: FormEvent) {
    event.preventDefault();
    const chosen = connections?.find((c) => c.name === connection);
    if (!chosen) {
      setProblems(['เลือก connection ของ model']);
      return;
    }
    try {
      const spec = await api.createAgent({
        name,
        description,
        instructions: 'คุณคือผู้ช่วยที่ตอบสั้น กระชับ และตรงคำถาม',
        model: {
          connection: chosen.name,
          ref: chosen.default_model || 'gpt-4o',
          temperature: null,
          max_tokens: null,
        },
      });
      await reload();
      onClose();
      navigate(`/agents/${spec.id}`);
    } catch (error) {
      setProblems(messageOf(error).split('\n'));
    }
  }

  return (
    <Modal title="สร้าง agent" wide onClose={onClose}>
      <div className="mode-switch" role="tablist">
        <button type="button" role="tab" aria-selected={mode === 'describe'} className={mode === 'describe' ? 'on' : ''} onClick={() => setMode('describe')}>
          บรรยายให้ AI ร่าง
        </button>
        <button type="button" role="tab" aria-selected={mode === 'manual'} className={mode === 'manual' ? 'on' : ''} onClick={() => setMode('manual')}>
          กรอกเอง
        </button>
      </div>
      {mode === 'describe' ? (
        <DescribeAgent compact onDone={onClose} />
      ) : (
      <form onSubmit={create}>
        <label className="field">
          ชื่อ (a-z, 0-9, _ และ -)
          <input value={name} placeholder="sales-helper" required onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          คำอธิบาย
          <input value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
        <label className="field">
          LLM connection
          <select value={connection} onChange={(e) => setConnection(e.target.value)}>
            {connections?.length === 0 && <option value="">ยังไม่มี connection</option>}
            {connections?.map((c) => (
              <option key={c.id} value={c.name}>
                {c.name} · {c.default_model || 'ยังไม่ระบุ model'}
              </option>
            ))}
          </select>
        </label>
        {connections?.length === 0 && (
          <p className="notice" style={{ marginBottom: 12 }}>
            ต้องมี connection ก่อนสร้าง agent <Link to="/connections" onClick={onClose}>ไปหน้า LLM Connections</Link>
          </p>
        )}
        <Problems items={problems} />
        <div className="row end">
          <button type="button" onClick={onClose}>
            ยกเลิก
          </button>
          <button type="submit" className="primary">
            สร้าง agent
          </button>
        </div>
      </form>
      )}
    </Modal>
  );
}
