import { useState } from 'react';
import { Link, NavLink, useMatch, useNavigate } from 'react-router-dom';
import { api, messageOf, type AgentRow, type ChatRow, type Me } from '../api';
import { useAgents } from '../agents';
import { useChats, usePins } from '../chats';
import { CreateAgent } from './CreateAgent';
import { Icon } from './Icon';

const RECENT = 5;
const PER_AGENT = 4;
// Below this many agents a filter box is just clutter.
const FILTER_FROM = 6;

export const chatTitle = (chat: ChatRow) => chat.title || 'แชทใหม่';

function ChatLink({ chat, agentName }: { chat: ChatRow; agentName?: string }) {
  return (
    <NavLink to={`/chats/${chat.id}`} className={`side-chat${agentName ? '' : ' nested'}`} title={chatTitle(chat)}>
      <span className="side-chat-title">{chatTitle(chat)}</span>
      {chat.running && <span className="live-dot" title="กำลังตอบ" />}
      {agentName && <span className="side-chat-agent">{agentName}</span>}
    </NavLink>
  );
}

export function Sidebar({ me }: { me: Me }) {
  const { agents, problem } = useAgents();
  const { chats, problem: chatProblem, reload: reloadChats } = useChats();
  const { pins, toggle: togglePin } = usePins();
  const navigate = useNavigate();
  const openChat = useMatch('/chats/:chatId')?.params.chatId;
  const [creating, setCreating] = useState(false);
  const [filter, setFilter] = useState('');
  // Only what the user clicked; the rest follows the defaults in isOpen.
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const [showAll, setShowAll] = useState<Record<string, boolean>>({});
  const [starting, setStarting] = useState('');
  const [startProblem, setStartProblem] = useState('');

  const names = new Map((agents ?? []).map((a) => [a.id, a.name]));
  // An empty chat is listed only while it is open, so a stray click on + leaves nothing behind.
  const visible = (chats ?? []).filter((c) => c.turns > 0 || c.running || c.id === openChat);
  const openAgent = visible.find((c) => c.id === openChat)?.agent_id;

  const isOpen = (agent: AgentRow) =>
    toggled[agent.id] ?? (pins.includes(agent.id) || agent.id === openAgent || Boolean(filter));

  const shown = (agents ?? [])
    .filter((a) => a.name.toLowerCase().includes(filter.trim().toLowerCase()))
    .sort((a, b) => Number(pins.includes(b.id)) - Number(pins.includes(a.id)) || a.name.localeCompare(b.name));

  async function startChat(agentId: string) {
    setStarting(agentId);
    setStartProblem('');
    try {
      const chat = await api.createChat(agentId);
      await reloadChats();
      setToggled((t) => ({ ...t, [agentId]: true }));
      navigate(`/chats/${chat.id}`);
    } catch (error) {
      setStartProblem(messageOf(error));
    } finally {
      setStarting('');
    }
  }

  return (
    <aside className="sidebar">
      <NavLink className="logo" to="/">
        <span className="logo-mark" aria-hidden="true" />
        Agent Builder
      </NavLink>
      <NavLink to="/chats/new" className="side-new">
        <Icon name="edit" />
        แชทใหม่
      </NavLink>

      <div className="side-scroll">
        {visible.length > 0 && (
          <nav aria-label="แชทล่าสุด">
            <p className="side-label">ล่าสุด</p>
            {visible.slice(0, RECENT).map((chat) => (
              <ChatLink key={chat.id} chat={chat} agentName={names.get(chat.agent_id) ?? ''} />
            ))}
          </nav>
        )}
        {chatProblem && <p className="field-error">{chatProblem}</p>}

        <nav aria-label="Agents">
          <div className="side-label side-label-row">
            Agents
            <button type="button" className="icon-btn" aria-label="สร้าง agent" title="สร้าง agent" onClick={() => setCreating(true)}>
              <Icon name="plus" />
            </button>
          </div>
          {problem && <p className="field-error">{problem}</p>}
          {startProblem && <p className="field-error">{startProblem}</p>}
          {(agents?.length ?? 0) >= FILTER_FROM && (
            <input
              className="side-filter"
              aria-label="กรอง agent"
              placeholder="กรอง agent"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          )}
          {agents?.length === 0 && (
            <button type="button" className="side-create" onClick={() => setCreating(true)}>
              + สร้าง agent แรก
            </button>
          )}
          {agents && agents.length > 0 && shown.length === 0 && <p className="side-empty">ไม่พบ agent ชื่อนี้</p>}

          {shown.map((agent) => {
            const open = isOpen(agent);
            const pinned = pins.includes(agent.id);
            const own = visible.filter((c) => c.agent_id === agent.id);
            const limit = showAll[agent.id] ? own.length : PER_AGENT;
            return (
              <div key={agent.id} className="side-group">
                <div className="side-group-head">
                  <button
                    type="button"
                    className="side-group-toggle"
                    aria-expanded={open}
                    onClick={() => setToggled((t) => ({ ...t, [agent.id]: !open }))}
                  >
                    <Icon name={open ? 'chevronDown' : 'chevronRight'} size={14} />
                    <span className="side-group-name">{agent.name}</span>
                    {pinned && (
                      <span className="side-pinned" title="ปักหมุดไว้">
                        <Icon name="pin" size={12} />
                      </span>
                    )}
                    {own.length > 0 && <span className="side-count">{own.length}</span>}
                  </button>
                  <span className="side-group-actions">
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={pinned ? `เลิกปักหมุด ${agent.name}` : `ปักหมุด ${agent.name}`}
                      title={pinned ? 'เลิกปักหมุด' : 'ปักหมุด'}
                      aria-pressed={pinned}
                      onClick={() => togglePin(agent.id)}
                    >
                      <Icon name="pin" />
                    </button>
                    <Link className="icon-btn" to={`/agents/${agent.id}`} aria-label={`ตั้งค่า ${agent.name}`} title="ตั้งค่า agent">
                      <Icon name="settings" />
                    </Link>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`แชทใหม่กับ ${agent.name}`}
                      title="แชทใหม่"
                      disabled={starting === agent.id}
                      onClick={() => void startChat(agent.id)}
                    >
                      <Icon name="plus" />
                    </button>
                  </span>
                </div>
                {open && (
                  <>
                    {own.length === 0 && (
                      <button type="button" className="side-more" onClick={() => void startChat(agent.id)}>
                        ยังไม่มีแชท เริ่มแชทแรก
                      </button>
                    )}
                    {own.slice(0, limit).map((chat) => (
                      <ChatLink key={chat.id} chat={chat} />
                    ))}
                    {own.length > limit && (
                      <button type="button" className="side-more" onClick={() => setShowAll((s) => ({ ...s, [agent.id]: true }))}>
                        ดูทั้งหมด ({own.length})
                      </button>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </nav>
      </div>

      <nav className="side-nav" aria-label="เมนูอื่น">
        <NavLink to="/connections">LLM Connections</NavLink>
        <NavLink to="/allowed-hosts">ปลายทางที่อนุญาต</NavLink>
        <NavLink to="/audit">Audit</NavLink>
      </nav>

      <div className="side-user">
        {me.auth ? (
          <>
            <span className="avatar" aria-hidden="true">
              {me.username.slice(0, 1).toUpperCase()}
            </span>
            <span className="side-user-name">{me.username}</span>
            {/* A form post, so the browser follows the redirect to Keycloak's logout. */}
            <form method="post" action="/auth/logout">
              <button type="submit" className="ghost">
                ออก
              </button>
            </form>
            <a className="side-portal" href={me.portal_url}>
              กลับ Portal
            </a>
          </>
        ) : (
          <span className="demo-tag" title="ปิด login อยู่ ทุกคนที่เปิดหน้านี้ได้คือผู้ใช้เดียวกัน">
            ไม่มี login
          </span>
        )}
      </div>

      {creating && <CreateAgent onClose={() => setCreating(false)} />}
    </aside>
  );
}
