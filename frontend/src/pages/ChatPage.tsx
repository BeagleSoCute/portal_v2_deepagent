import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, messageOf, type ChatDetail } from '../api';
import { useAgents } from '../agents';
import { useChats } from '../chats';
import { Chat } from '../components/Chat';
import { useConfirm } from '../components/Confirm';
import { Icon } from '../components/Icon';
import { Problems } from '../components/Problems';

/** A saved conversation with one agent. It always talks to the agent's active version. */
export function ChatPage() {
  const { chatId = '' } = useParams();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const { agents } = useAgents();
  const { chats, reload } = useChats();
  const [chat, setChat] = useState<ChatDetail | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [renaming, setRenaming] = useState<string | null>(null);

  useEffect(() => {
    setChat(null);
    setProblems([]);
    setRenaming(null);
    api
      .chat(chatId)
      .then(setChat)
      .catch((error) => setProblems([messageOf(error)]));
  }, [chatId]);

  if (!chat) {
    return (
      <main className="page">
        {problems.length > 0 ? (
          <>
            <Problems items={problems} />
            <p style={{ marginTop: 12 }}>
              <Link to="/chats/new">เริ่มแชทใหม่</Link>
            </p>
          </>
        ) : (
          <p className="muted">กำลังโหลด…</p>
        )}
      </main>
    );
  }

  const agent = agents?.find((a) => a.id === chat.agent_id);
  const name = agent?.name ?? 'agent';
  // The list is refreshed after every run, so it has the title the first message gave.
  const title = chats?.find((c) => c.id === chat.id)?.title || chat.title || 'แชทใหม่';

  async function rename(event: FormEvent) {
    event.preventDefault();
    const next = renaming?.trim();
    if (!next) {
      setProblems(['ใส่ชื่อแชทก่อน']);
      return;
    }
    try {
      await api.renameChat(chat!.id, next);
      setRenaming(null);
      setProblems([]);
      await reload();
    } catch (error) {
      setProblems([messageOf(error)]);
    }
  }

  async function remove() {
    const ok = await confirm({
      title: `ลบแชท "${title}"?`,
      body: 'ข้อความทั้งหมดในแชทนี้จะหายไป ลบแล้วกู้คืนไม่ได้ ประวัติการเรียกใช้ใน Audit ยังอยู่',
      confirmLabel: 'ลบแชท',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.deleteChat(chat!.id);
      await reload();
      navigate('/chats/new', { replace: true });
    } catch (error) {
      setProblems([messageOf(error)]);
    }
  }

  return (
    <main className="chat-page">
      <Chat
        key={chat.id}
        target={{ chat_id: chat.id }}
        name={name}
        initialEvents={chat.events}
        onActivity={() => void reload()}
        header={
          <header className="chat-head">
            <div className="chat-title">
              <Link to={`/agents/${chat.agent_id}`} className="chat-agent" title="ตั้งค่า agent">
                {name}
                {agent && <span className="muted"> · v{agent.version}</span>}
              </Link>
              {renaming === null ? (
                <h1>{title}</h1>
              ) : (
                <form className="rename" onSubmit={(e) => void rename(e)}>
                  <input
                    aria-label="ชื่อแชท"
                    autoFocus
                    onFocus={(e) => e.target.select()}
                    value={renaming}
                    maxLength={200}
                    onChange={(e) => {
                      setRenaming(e.target.value);
                      setProblems([]);
                    }}
                    onKeyDown={(e) => e.key === 'Escape' && setRenaming(null)}
                  />
                  <button type="submit" className="primary">
                    บันทึก
                  </button>
                  <button type="button" onClick={() => setRenaming(null)}>
                    ยกเลิก
                  </button>
                </form>
              )}
            </div>
            {renaming === null && (
              <div className="row">
                <button type="button" className="ghost" onClick={() => setRenaming(title)}>
                  <Icon name="edit" /> เปลี่ยนชื่อ
                </button>
                <button type="button" className="ghost danger" onClick={() => void remove()}>
                  <Icon name="trash" /> ลบ
                </button>
                <Link className="button" to={`/agents/${chat.agent_id}`}>
                  <Icon name="settings" /> ตั้งค่า agent
                </Link>
              </div>
            )}
          </header>
        }
        notice={
          <>
            {problems.length > 0 && <Problems items={problems} />}
            {chat.running && <p className="notice">แชทนี้กำลังตอบอยู่ในอีกหน้าต่าง รีเฟรชเมื่อตอบเสร็จเพื่อดูคำตอบ</p>}
          </>
        }
        empty={
          <>
            <p className="chat-empty-title">เริ่มคุยกับ {name}</p>
            {agent?.description && <p className="muted">{agent.description}</p>}
          </>
        }
      />
    </main>
  );
}
