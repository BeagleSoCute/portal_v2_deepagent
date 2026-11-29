import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, ApiError, messageOf, type Connection, type Registry, type Spec } from '../api';
import { useAgents } from '../agents';
import { useChats } from '../chats';
import { drafts } from '../drafts';
import { Chat } from '../components/Chat';
import { ConfigPanel } from '../components/ConfigPanel';
import { useConfirm } from '../components/Confirm';
import { Modal } from '../components/Modal';
import { Problems } from '../components/Problems';
import { RefineBar, type AiNote } from '../components/RefineBar';

function Versions({
  agentId,
  onActivated,
  onClose,
}: {
  agentId: string;
  onActivated: (spec: Spec) => void;
  onClose: () => void;
}) {
  const [info, setInfo] = useState<{ versions: number[]; head: number } | null>(null);
  const [problem, setProblem] = useState('');

  useEffect(() => {
    api.versions(agentId).then(setInfo).catch((error) => setProblem(messageOf(error)));
  }, [agentId]);

  async function activate(version: number) {
    try {
      onActivated(await api.activate(agentId, version));
    } catch (error) {
      setProblem(messageOf(error));
    }
  }

  return (
    <Modal title="ประวัติเวอร์ชัน" onClose={onClose}>
      <p className="muted">ทุกการบันทึกเป็นเวอร์ชันใหม่ เลือกเวอร์ชันเก่าเพื่อ rollback ได้</p>
      {problem && <Problems items={[problem]} />}
      <ul className="rows">
        {info?.versions
          .slice()
          .reverse()
          .map((version) => (
            <li key={version}>
              <div className="row-main">
                <strong>v{version}</strong> {version === info.head && <span className="badge ok">ใช้งานอยู่</span>}
              </div>
              {version !== info.head && (
                <button type="button" onClick={() => void activate(version)}>
                  ใช้เวอร์ชันนี้
                </button>
              )}
            </li>
          ))}
      </ul>
    </Modal>
  );
}

export function Workbench() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { agents, reload } = useAgents();
  const { reload: reloadChats } = useChats();
  const [saved, setSaved] = useState<Spec | null>(null);
  const [draft, setDraft] = useState<Spec | null>(null);
  const [registry, setRegistry] = useState<Registry | null>(null);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [problems, setProblems] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [showVersions, setShowVersions] = useState(false);
  // Bumped by "ล้างแชททดลอง" so the test chat starts over with a fresh thread.
  const [testRoom, setTestRoom] = useState(0);
  const [startingChat, setStartingChat] = useState(false);
  const [resetKey, setResetKey] = useState(0);
  const [note, setNote] = useState<AiNote | null>(null);
  const isNew = id === 'new';
  const confirm = useConfirm();

  const load = useCallback((spec: Spec) => {
    setSaved(spec);
    setDraft(spec);
    setProblems([]);
    setResetKey((key) => key + 1);
  }, []);

  useEffect(() => {
    setSaved(null);
    setDraft(null);
    setNote(null);
    const fresh = isNew ? drafts.getNew() : null;
    if (isNew && !fresh) {
      navigate('/', { replace: true });
      return;
    }
    Promise.all([fresh ? Promise.resolve(fresh.spec) : api.agent(id), api.registry(), api.connections()])
      .then(([spec, reg, conns]) => {
        load(spec);
        if (fresh) setNote(fresh);
        setRegistry(reg);
        setConnections(conns);
      })
      .catch((error) => setProblems([messageOf(error)]));
  }, [id, isNew, load, navigate]);

  // An unsaved draft survives a refresh of this tab, edits included.
  useEffect(() => {
    if (isNew && draft) drafts.setNew({ ...(drafts.getNew() ?? { summary: '', todo: [], problems: [], attempts: 0 }), spec: draft });
  }, [isNew, draft]);

  if (!draft || !saved || !registry) {
    return (
      <main className="page">
        {problems.length > 0 ? <Problems items={problems} /> : <p className="muted">กำลังโหลด…</p>}
      </main>
    );
  }

  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const versions = agents?.find((agent) => agent.id === id)?.versions ?? [saved.version];

  async function save() {
    if (!draft) return;
    setSaving(true);
    try {
      if (isNew) {
        const created = await api.createAgent(draft);
        drafts.setNew(null);
        await reload();
        navigate(`/agents/${created.id}`, { replace: true });
        return;
      }
      load(await api.saveAgent(id, draft));
      await reload();
    } catch (error) {
      setProblems(error instanceof ApiError ? error.problems : [messageOf(error)]);
    } finally {
      setSaving(false);
    }
  }

  async function startChat() {
    setStartingChat(true);
    try {
      const chat = await api.createChat(id);
      await reloadChats();
      navigate(`/chats/${chat.id}`);
    } catch (error) {
      setProblems([messageOf(error)]);
    } finally {
      setStartingChat(false);
    }
  }

  async function remove() {
    if (isNew) {
      const ok = await confirm({
        title: 'ทิ้งร่างนี้?',
        body: 'สิ่งที่ AI ร่างและที่คุณแก้ไว้จะหายไป',
        confirmLabel: 'ทิ้งร่าง',
        danger: true,
      });
      if (!ok) return;
      drafts.setNew(null);
      navigate('/');
      return;
    }
    if (!saved) return;
    const ok = await confirm({
      title: `ลบ agent ${saved.name}?`,
      body: 'ลบทุกเวอร์ชันของ agent นี้ ลบแล้วกู้คืนไม่ได้ ประวัติใน Audit ยังอยู่',
      confirmLabel: 'ลบ agent',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.deleteAgent(id);
      await reload();
      navigate('/');
    } catch (error) {
      setProblems([messageOf(error)]);
    }
  }

  return (
    <main className="workbench">
      <Chat
        key={`chat-${id}-${testRoom}`}
        // Unsaved edits are sent along, so a change can be tried before it becomes a version.
        target={dirty || isNew ? { spec: draft } : { agent_id: id }}
        name={draft.name}
        header={
          <header className="chat-head">
            <div className="chat-title">
              <h1>{draft.name}</h1>
              {isNew ? <span className="badge warn">ร่างใหม่ ยังไม่บันทึก</span> : <span className="badge">v{saved.version}</span>}
              {dirty && !isNew && <span className="badge warn">กำลังลอง draft ที่ยังไม่บันทึก</span>}
              <p className="muted">{draft.description}</p>
            </div>
            <div className="row">
              <button type="button" onClick={() => setTestRoom((n) => n + 1)}>
                ล้างแชททดลอง
              </button>
              {!isNew && (
                <button type="button" className="primary" disabled={startingChat} onClick={() => void startChat()}>
                  เริ่มแชทจริง
                </button>
              )}
            </div>
          </header>
        }
        notice={
          !draft.model.connection && (
            <p className="notice">
              agent นี้ยังไม่ได้เลือก LLM connection เปิดการ์ด Model ทางขวาเพื่อเลือก หรือเพิ่มใหม่ด้วย Base URL และ API key
              (จัดการทั้งหมดได้ที่ <Link to="/connections">LLM Connections</Link>)
            </p>
          )
        }
        empty={
          <>
            <p className="chat-empty-title">ลองคุยกับ {draft.name}</p>
            <p className="muted">
              แชทนี้ไว้ทดลองระหว่างแก้ค่า ไม่ถูกบันทึก การแก้ค่าทางขวามีผลกับข้อความถัดไปทันที ยังไม่ต้องบันทึก
            </p>
          </>
        }
        banner={
          <RefineBar
            draft={draft}
            note={note}
            onDismissNote={() => setNote(null)}
            onApplied={(spec, next) => {
              setDraft(spec);
              setNote(next);
              setProblems([]);
            }}
          />
        }
      />
      <ConfigPanel
        key={`settings-${id}`}
        draft={draft}
        saved={saved}
        registry={registry}
        connections={connections}
        resetKey={resetKey}
        nextVersion={Math.max(...versions) + 1}
        saving={saving}
        problems={problems}
        onChange={(next) => {
          setDraft(next);
          setProblems([]);
        }}
        onSave={() => void save()}
        onDiscard={() => load(saved)}
        onVersions={() => setShowVersions(true)}
        onDelete={() => void remove()}
        isNew={isNew}
      />
      {showVersions && (
        <Versions
          agentId={id}
          onClose={() => setShowVersions(false)}
          onActivated={(spec) => {
            load(spec);
            setShowVersions(false);
            void reload();
          }}
        />
      )}
    </main>
  );
}
