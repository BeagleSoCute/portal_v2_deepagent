import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, messageOf } from '../api';
import { useAgents } from '../agents';
import { useChats, usePins } from '../chats';
import { Icon } from '../components/Icon';
import { Problems } from '../components/Problems';

/** "แชทใหม่" in the sidebar: pick the agent first, then the chat opens. */
export function NewChat() {
  const { agents } = useAgents();
  const { reload } = useChats();
  const { pins } = usePins();
  const navigate = useNavigate();
  const [starting, setStarting] = useState('');
  const [problems, setProblems] = useState<string[]>([]);

  async function start(agentId: string) {
    setStarting(agentId);
    setProblems([]);
    try {
      const chat = await api.createChat(agentId);
      await reload();
      navigate(`/chats/${chat.id}`);
    } catch (error) {
      setProblems([messageOf(error)]);
      setStarting('');
    }
  }

  if (!agents) return null;
  const ordered = [...agents].sort(
    (a, b) => Number(pins.includes(b.id)) - Number(pins.includes(a.id)) || a.name.localeCompare(b.name),
  );

  return (
    <main className="page new-chat">
      <h1>แชทใหม่</h1>
      <p className="muted">เลือก agent ที่จะคุยด้วย แชทจะถูกบันทึกไว้ กลับมาคุยต่อได้จากแถบด้านซ้าย</p>
      <Problems items={problems} />
      {agents.length === 0 ? (
        <p className="empty-inline">ยังไม่มี agent สร้างจากปุ่ม + ข้างหัวข้อ Agents ทางซ้าย</p>
      ) : (
        <div className="agent-picks">
          {ordered.map((agent) => (
            <button
              key={agent.id}
              type="button"
              className="agent-pick"
              disabled={Boolean(starting)}
              onClick={() => void start(agent.id)}
            >
              <span className="agent-pick-name">
                {agent.name}
                {pins.includes(agent.id) && <Icon name="pin" size={12} />}
              </span>
              <span className="muted agent-pick-desc">{agent.description || 'ไม่มีคำอธิบาย'}</span>
              {starting === agent.id && <span className="muted small">กำลังเปิดแชท…</span>}
            </button>
          ))}
        </div>
      )}
    </main>
  );
}
