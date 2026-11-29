import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  api,
  type Connection,
  type HttpTool,
  type McpTool,
  type PythonTool,
  type Registry,
  type Skill,
  type Spec,
  type SubAgent,
  type Tool,
} from '../api';
import { HttpToolDialog } from './HttpToolDialog';
import { McpServerDialog, type McpChoice } from './McpServerDialog';
import { ModelSelect } from './ModelSelect';
import { Modal } from './Modal';
import { ParamField } from './ParamField';
import { Problems } from './Problems';
import { PythonToolDialog } from './PythonToolDialog';

type Props = {
  draft: Spec;
  registry: Registry;
  connections: Connection[];
  onChange: (next: Spec) => void;
};

const toolName = (tool: Tool) => (tool.kind === 'mcp' ? tool.server : tool.ref);

/** Names the agent can call: one per tool, or each picked tool of an MCP server. */
const callableNames = (draft: Spec) =>
  draft.tools.flatMap((tool) => (tool.kind === 'mcp' ? tool.include_tools : [tool.ref]));

const KIND_LABEL: Record<Tool['kind'], string> = { builtin: 'builtin', python: 'python', http: 'HTTP', mcp: 'MCP' };

function ConnectionSelect({
  connections,
  value,
  onChange,
  emptyLabel,
}: {
  connections: Connection[];
  value: string | null;
  onChange: (connection: Connection | null) => void;
  emptyLabel: string;
}) {
  const chosen = connections.find((c) => c.name === value || c.id === value);
  return (
    <select
      value={chosen?.name ?? ''}
      onChange={(e) => onChange(connections.find((c) => c.name === e.target.value) ?? null)}
    >
      <option value="">{emptyLabel}</option>
      {connections.map((c) => (
        <option key={c.id} value={c.name}>
          {c.name}
        </option>
      ))}
    </select>
  );
}

const optionalNumber = (raw: string) => (raw === '' ? null : Number(raw));

function ModelSection({ draft, connections, onChange }: Props) {
  const model = draft.model;
  const chosen = connections.find((c) => c.name === model.connection || c.id === model.connection);

  return (
    <>
      <label className="field">
        Connection
        <ConnectionSelect
          connections={connections}
          value={model.connection}
          emptyLabel="เลือก connection"
          onChange={(next) =>
            onChange({
              ...draft,
              model: { ...model, connection: next?.name ?? null, ref: next?.default_model || model.ref },
            })
          }
        />
      </label>
      {!model.connection && (
        <p className="field-error">
          {connections.length === 0 ? (
            <>
              ยังไม่มี connection เพิ่ม Base URL และ API key ในหน้า <Link to="/connections">LLM Connections</Link>
            </>
          ) : (
            'เลือก connection ก่อน agent จะตอบได้'
          )}
        </p>
      )}
      {model.connection && !chosen && (
        <p className="field-error">ไม่พบ connection ชื่อ {model.connection} ให้เพิ่มในหน้า LLM Connections</p>
      )}
      {chosen && (
        <dl className="conn-facts">
          <div>
            <dt>Base URL</dt>
            <dd>{chosen.base_url ? <code>{chosen.base_url}</code> : <span className="muted">ค่าเริ่มต้นของ {chosen.kind_label}</span>}</dd>
          </div>
          <div>
            <dt>API key</dt>
            <dd>{chosen.has_key ? <code>{chosen.api_key_masked}</code> : <span className="muted">ไม่มี</span>}</dd>
          </div>
        </dl>
      )}
      <label className="field">
        Model
        <ModelSelect
          connection={chosen?.name ?? null}
          value={model.ref}
          onChange={(ref) => onChange({ ...draft, model: { ...model, ref } })}
        />
      </label>
      <div className="grid-2">
        <label className="field">
          Temperature (0–2)
          <input
            type="number"
            min={0}
            max={2}
            step={0.1}
            value={model.temperature ?? ''}
            placeholder="ค่าเริ่มต้นของ model"
            onChange={(e) => onChange({ ...draft, model: { ...model, temperature: optionalNumber(e.target.value) } })}
          />
          <span className="hint">ต่ำ = ตอบคงที่ สูง = หลากหลาย</span>
        </label>
        <label className="field">
          ความยาวคำตอบสูงสุด (token)
          <input
            type="number"
            min={1}
            max={200000}
            value={model.max_tokens ?? ''}
            placeholder="ค่าเริ่มต้นของ model"
            onChange={(e) => onChange({ ...draft, model: { ...model, max_tokens: optionalNumber(e.target.value) } })}
          />
        </label>
      </div>
    </>
  );
}

function InstructionsSection({ draft, onChange }: Props) {
  return (
    <>
      <label className="field">
        คำอธิบายสั้น
        <input value={draft.description} onChange={(e) => onChange({ ...draft, description: e.target.value })} />
      </label>
      <label className="field">
        Instructions
        <textarea
          rows={12}
          value={draft.instructions}
          onChange={(e) => onChange({ ...draft, instructions: e.target.value })}
        />
      </label>
    </>
  );
}

function LimitsSection({ draft, onChange }: Props) {
  return (
    <div className="grid-2">
      <label className="field">
        จำนวน step สูงสุด
        <input
          type="number"
          min={1}
          max={500}
          value={draft.limits.max_steps}
          onChange={(e) =>
            onChange({ ...draft, limits: { ...draft.limits, max_steps: Number(e.target.value) || 1 } })
          }
        />
      </label>
      <label className="field">
        เวลาต่อ run (วินาที)
        <input
          type="number"
          min={5}
          max={3600}
          value={draft.limits.run_timeout_s}
          onChange={(e) =>
            onChange({ ...draft, limits: { ...draft.limits, run_timeout_s: Number(e.target.value) || 5 } })
          }
        />
      </label>
    </div>
  );
}

type ToolDialog =
  | { kind: 'python'; tool?: PythonTool }
  | { kind: 'http'; tool?: HttpTool }
  | { kind: 'mcp'; choice?: McpChoice };

function Tools({ draft, registry, onChange }: Props) {
  const [dialog, setDialog] = useState<ToolDialog | null>(null);
  const names = draft.tools.map(toolName);
  const available = registry.tools.filter((t) => !names.includes(t.ref));
  const allowedHosts = registry.http_tools.allowed_hosts;

  // A tool's callable names leave everything that refers to them: approvals and subagents.
  function without(spec: Spec, gone: string[]): Spec {
    const interruptOn = Object.fromEntries(Object.entries(spec.hitl.interrupt_on).filter(([k]) => !gone.includes(k)));
    return {
      ...spec,
      hitl: { interrupt_on: interruptOn },
      subagents: spec.subagents.map((s) => ({ ...s, tools: s.tools.filter((t) => !gone.includes(t)) })),
    };
  }

  function remove(tool: Tool) {
    const name = toolName(tool);
    const next = { ...draft, tools: draft.tools.filter((t) => toolName(t) !== name) };
    if (tool.kind === 'mcp') {
      const { [tool.server]: _dropped, ...servers } = draft.mcp_servers;
      next.mcp_servers = servers;
    }
    onChange(without(next, tool.kind === 'mcp' ? tool.include_tools : [name]));
  }

  function setApproval(name: string, on: boolean) {
    const { [name]: _dropped, ...rest } = draft.hitl.interrupt_on;
    onChange({ ...draft, hitl: { interrupt_on: on ? { ...rest, [name]: true } : rest } });
  }

  function setParams(ref: string, params: Record<string, unknown>) {
    onChange({
      ...draft,
      tools: draft.tools.map((t) => (t.kind === 'builtin' && t.ref === ref ? { ...t, params } : t)),
    });
  }

  function replaceOrAdd(previous: string | undefined, tool: Tool) {
    const tools = previous ? draft.tools.map((t) => (toolName(t) === previous ? tool : t)) : [...draft.tools, tool];
    return { ...draft, tools };
  }

  // Save from a dialog. A renamed tool keeps its approval setting under the new name.
  function saveTool(previous: string | undefined, tool: PythonTool | HttpTool) {
    let next = replaceOrAdd(previous, tool);
    if (previous && previous !== tool.ref) {
      const approved = draft.hitl.interrupt_on[previous] === true;
      next = without(next, [previous]);
      if (approved) next.hitl = { interrupt_on: { ...next.hitl.interrupt_on, [tool.ref]: true } };
    }
    onChange(next);
    setDialog(null);
  }

  function saveMcp(choice: McpChoice) {
    const old = draft.tools.find((t): t is McpTool => t.kind === 'mcp' && t.server === choice.name);
    const entry: McpTool = { kind: 'mcp', server: choice.name, include_tools: choice.tools, exclude_tools: [] };
    const next = replaceOrAdd(old ? choice.name : undefined, entry);
    next.mcp_servers = { ...draft.mcp_servers, [choice.name]: choice.server };
    const dropped = (old?.include_tools ?? []).filter((t) => !choice.tools.includes(t));
    onChange(without(next, dropped));
    setDialog(null);
  }

  const approval = (name: string) => (
    <label className="check">
      <input
        type="checkbox"
        checked={draft.hitl.interrupt_on[name] === true}
        onChange={(e) => setApproval(name, e.target.checked)}
      />
      ต้องอนุมัติ
    </label>
  );

  return (
    <>
      {draft.tools.length === 0 && <p className="muted">agent ตัวนี้ยังไม่มี tool</p>}
      <ul className="rows">
        {draft.tools.map((tool) => {
          const name = toolName(tool);
          const builtin = tool.kind === 'builtin' ? registry.tools.find((t) => t.ref === tool.ref) : undefined;
          const params = Object.entries(builtin?.params_schema?.properties ?? {});
          return (
            <li key={name}>
              <div className="row-main">
                <strong>{name}</strong> <span className="badge">{KIND_LABEL[tool.kind]}</span>
                {tool.kind === 'builtin' && <p className="muted">{builtin?.doc}</p>}
                {tool.kind === 'http' && (
                  <p className="muted">
                    {tool.spec.method} {tool.spec.url_template}
                  </p>
                )}
                {tool.kind === 'mcp' && <p className="muted">{draft.mcp_servers[tool.server]?.url}</p>}
              </div>
              {tool.kind !== 'mcp' && approval(name)}
              {tool.kind === 'python' && (
                <button type="button" onClick={() => setDialog({ kind: 'python', tool })}>
                  แก้โค้ด
                </button>
              )}
              {tool.kind === 'http' && (
                <button type="button" onClick={() => setDialog({ kind: 'http', tool })}>
                  แก้
                </button>
              )}
              {tool.kind === 'mcp' && (
                <button
                  type="button"
                  onClick={() =>
                    setDialog({
                      kind: 'mcp',
                      choice: { name: tool.server, server: draft.mcp_servers[tool.server], tools: tool.include_tools },
                    })
                  }
                >
                  แก้
                </button>
              )}
              <button type="button" className="ghost" aria-label={`ลบ ${name}`} onClick={() => remove(tool)}>
                ลบ
              </button>
              {tool.kind === 'builtin' && params.length > 0 && (
                <div className="tool-extra">
                  {params.map(([key, schema]) => (
                    <ParamField
                      key={key}
                      name={key}
                      schema={schema}
                      value={tool.params[key]}
                      onChange={(value) => setParams(tool.ref, { ...tool.params, [key]: value })}
                    />
                  ))}
                </div>
              )}
              {tool.kind === 'mcp' && (
                <div className="tool-extra">
                  {tool.include_tools.map((inner) => (
                    <div key={inner} className="summary-line">
                      <code>{inner}</code>
                      {approval(inner)}
                    </div>
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <div className="row wrap">
        <select
          aria-label="เพิ่ม builtin tool"
          value=""
          onChange={(e) => {
            if (e.target.value) {
              onChange({ ...draft, tools: [...draft.tools, { kind: 'builtin', ref: e.target.value, params: {} }] });
            }
          }}
        >
          <option value="">เพิ่ม builtin tool…</option>
          {available.map((t) => (
            <option key={t.ref} value={t.ref}>
              {t.label}
            </option>
          ))}
        </select>
        <button type="button" onClick={() => setDialog({ kind: 'http' })}>
          เพิ่ม HTTP tool
        </button>
        <button type="button" onClick={() => setDialog({ kind: 'mcp' })}>
          เพิ่ม MCP server
        </button>
        <button type="button" onClick={() => setDialog({ kind: 'python' })}>
          เพิ่ม Python tool
        </button>
      </div>
      {!registry.python_tools.enabled && (
        <p className="hint">Python tool ถูกปิดโดยผู้ดูแลระบบ</p>
      )}
      {dialog?.kind === 'python' && (
        <PythonToolDialog
          initial={dialog.tool}
          takenRefs={names.filter((n) => n !== dialog.tool?.ref)}
          onSave={(tool) => saveTool(dialog.tool?.ref, tool)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'http' && (
        <HttpToolDialog
          initial={dialog.tool}
          takenRefs={names.filter((n) => n !== dialog.tool?.ref)}
          allowedHosts={allowedHosts}
          onSave={(tool) => saveTool(dialog.tool?.ref, tool)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'mcp' && (
        <McpServerDialog
          initial={dialog.choice}
          takenNames={dialog.choice ? [] : [...names, ...Object.keys(draft.mcp_servers)]}
          allowedHosts={allowedHosts}
          onSave={saveMcp}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  );
}

function MemorySection({ draft, onChange }: Props) {
  const set = (index: number, patch: Partial<Spec['memory'][number]>) =>
    onChange({ ...draft, memory: draft.memory.map((m, i) => (i === index ? { ...m, ...patch } : m)) });

  return (
    <>
      <p className="muted">ข้อความที่ agent อ่านทุกครั้งก่อนเริ่มงาน เช่นข้อมูลบริษัท ศัพท์เฉพาะ หรือข้อตกลงของทีม</p>
      {draft.memory.map((doc, index) => (
        <fieldset key={index} className="card">
          <label className="field">
            ชื่อไฟล์
            <input value={doc.name} onChange={(e) => set(index, { name: e.target.value })} />
          </label>
          <label className="field">
            เนื้อหา
            <textarea rows={6} value={doc.body} onChange={(e) => set(index, { body: e.target.value })} />
          </label>
          <button
            type="button"
            className="ghost"
            onClick={() => onChange({ ...draft, memory: draft.memory.filter((_, i) => i !== index) })}
          >
            ลบ
          </button>
        </fieldset>
      ))}
      <button
        type="button"
        onClick={() =>
          onChange({
            ...draft,
            memory: [
              ...draft.memory,
              { name: draft.memory.length ? `NOTES-${draft.memory.length + 1}.md` : 'AGENTS.md', body: '# ข้อมูลที่ต้องรู้\n' },
            ],
          })
        }
      >
        เพิ่ม memory
      </button>
    </>
  );
}

function Skills({ draft, onChange }: Props) {
  const set = (index: number, patch: Partial<Skill>) =>
    onChange({ ...draft, skills: draft.skills.map((s, i) => (i === index ? { ...s, ...patch } : s)) });

  return (
    <>
      <p className="muted">Playbook แบบ markdown ที่ agent โหลดมาอ่านเมื่อคำอธิบายตรงกับงาน</p>
      {draft.skills.map((skill, index) => (
        <fieldset key={index} className="card">
          <div className="grid-2">
            <label className="field">
              ชื่อ
              <input value={skill.name} onChange={(e) => set(index, { name: e.target.value })} />
            </label>
            <label className="field">
              ใช้เมื่อไร
              <input value={skill.description} onChange={(e) => set(index, { description: e.target.value })} />
            </label>
          </div>
          <label className="field">
            เนื้อหา
            <textarea rows={6} value={skill.body} onChange={(e) => set(index, { body: e.target.value })} />
          </label>
          <button
            type="button"
            className="ghost"
            onClick={() => onChange({ ...draft, skills: draft.skills.filter((_, i) => i !== index) })}
          >
            ลบ skill นี้
          </button>
        </fieldset>
      ))}
      <button
        type="button"
        onClick={() =>
          onChange({
            ...draft,
            skills: [...draft.skills, { name: `skill-${draft.skills.length + 1}`, description: 'ใช้เมื่อ…', body: '# ขั้นตอน\n' }],
          })
        }
      >
        เพิ่ม skill
      </button>
    </>
  );
}

function Subagents({ draft, connections, onChange }: Props) {
  const names = callableNames(draft);
  const set = (index: number, patch: Partial<SubAgent>) =>
    onChange({ ...draft, subagents: draft.subagents.map((s, i) => (i === index ? { ...s, ...patch } : s)) });

  return (
    <>
      <p className="muted">agent ลูกที่ตัวหลักโยนงานให้ได้ แต่ละตัวมี prompt และชุด tool ของตัวเอง</p>
      {draft.subagents.map((sub, index) => (
        <fieldset key={index} className="card">
          <div className="grid-2">
            <label className="field">
              ชื่อ
              <input value={sub.name} onChange={(e) => set(index, { name: e.target.value })} />
            </label>
            <label className="field">
              โยนงานให้เมื่อไร
              <input value={sub.description} onChange={(e) => set(index, { description: e.target.value })} />
            </label>
          </div>
          <label className="field">
            System prompt
            <textarea
              rows={4}
              value={sub.system_prompt ?? ''}
              disabled={sub.mode === 'fork'}
              onChange={(e) => set(index, { system_prompt: e.target.value || null })}
            />
            {sub.mode === 'fork' && <span className="hint">แบบ fork ใช้ system prompt ของตัวหลักเสมอ</span>}
          </label>
          <div className="grid-2">
            <label className="field">
              Connection
              <ConnectionSelect
                connections={connections}
                value={sub.connection}
                emptyLabel="ใช้ของตัวหลัก"
                onChange={(next) => set(index, { connection: next?.name ?? null })}
              />
            </label>
            <label className="field">
              Model
              <ModelSelect
                connection={sub.connection ?? draft.model.connection}
                value={sub.model ?? ''}
                emptyLabel={sub.connection ? 'เลือก model' : `ใช้ของตัวหลัก${draft.model.ref ? ` (${draft.model.ref})` : ''}`}
                onChange={(next) => set(index, { model: next || null })}
              />
            </label>
          </div>
          {sub.connection && !sub.model && (
            <p className="hint" style={{ marginTop: -6, marginBottom: 10 }}>
              เลือก connection อื่นแล้ว ควรใส่ชื่อ model ของ connection นั้นด้วย
            </p>
          )}
          <label className="field">
            บริบทที่ส่งให้
            <select value={sub.mode} onChange={(e) => set(index, { mode: e.target.value as SubAgent['mode'] })}>
              <option value="isolated">แยก: เห็นเฉพาะงานที่ตัวหลักสั่ง</option>
              <option value="fork">fork: เห็นบทสนทนาทั้งหมดของตัวหลัก (ทดลอง)</option>
            </select>
          </label>
          <p className="section-label">Tool ที่ใช้ได้</p>
          <div className="row wrap">
            {names.length === 0 && <span className="muted">เพิ่ม tool ในการ์ด Tools ก่อน</span>}
            {names.map((name) => (
              <label key={name} className="check">
                <input
                  type="checkbox"
                  checked={sub.tools.includes(name)}
                  onChange={(e) =>
                    set(index, {
                      tools: e.target.checked ? [...sub.tools, name] : sub.tools.filter((t) => t !== name),
                    })
                  }
                />
                {name}
              </label>
            ))}
          </div>
          <button
            type="button"
            className="ghost"
            onClick={() => onChange({ ...draft, subagents: draft.subagents.filter((_, i) => i !== index) })}
          >
            ลบ subagent นี้
          </button>
        </fieldset>
      ))}
      <button
        type="button"
        onClick={() =>
          onChange({
            ...draft,
            subagents: [
              ...draft.subagents,
              {
                name: `helper-${draft.subagents.length + 1}`,
                description: 'ใช้เมื่อ…',
                system_prompt: null,
                model: null,
                connection: null,
                tools: [],
                mode: 'isolated',
              },
            ],
          })
        }
      >
        เพิ่ม subagent
      </button>
    </>
  );
}

function Guardrails({ draft, registry, onChange }: Props) {
  return (
    <>
      <p className="muted">เลือกจากรายการที่ทีม dev เตรียมไว้ แล้วปรับได้เฉพาะค่า</p>
      {registry.middleware.map((entry) => {
        const active = draft.middleware.find((m) => m.ref === entry.ref);
        const properties = entry.params_schema.properties ?? {};
        return (
          <fieldset key={entry.ref} className="card">
            <label className="check strong">
              <input
                type="checkbox"
                checked={active !== undefined}
                onChange={(e) =>
                  onChange({
                    ...draft,
                    middleware: e.target.checked
                      ? [
                          ...draft.middleware,
                          {
                            ref: entry.ref,
                            // Required params have no usable value until the user fills them in.
                            params: Object.fromEntries(
                              Object.entries(properties).map(([key, schema]) => [key, schema.default ?? []]),
                            ),
                          },
                        ]
                      : draft.middleware.filter((m) => m.ref !== entry.ref),
                  })
                }
              />
              {entry.label}
            </label>
            {active &&
              Object.entries(properties).map(([key, schema]) => (
                <ParamField
                  key={key}
                  name={key}
                  schema={schema}
                  value={active.params[key]}
                  onChange={(value) =>
                    onChange({
                      ...draft,
                      middleware: draft.middleware.map((m) =>
                        m.ref === entry.ref ? { ...m, params: { ...m.params, [key]: value } } : m,
                      ),
                    })
                  }
                />
              ))}
          </fieldset>
        );
      })}
    </>
  );
}

function JsonTab({ draft, onChange }: Props) {
  const [text, setText] = useState(() => JSON.stringify(draft, null, 2));
  const [problems, setProblems] = useState<string[]>([]);
  const [ok, setOk] = useState(false);

  async function apply() {
    setOk(false);
    let parsed: Spec;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      setProblems([`JSON ไม่ถูกต้อง: ${(error as Error).message}`]);
      return;
    }
    const result = await api.validate(parsed);
    setProblems(result.problems);
    if (result.ok) {
      onChange(parsed);
      setOk(true);
    }
  }

  return (
    <>
      <p className="muted">spec ทั้งก้อนของ agent ตัวนี้ การ์ดตั้งค่าแก้ค่าชุดเดียวกัน</p>
      <textarea
        className="code"
        aria-label="AgentSpec JSON"
        rows={22}
        spellCheck={false}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setOk(false);
        }}
      />
      <Problems items={problems} />
      <div className="row">
        <button type="button" onClick={() => void apply()}>
          ตรวจและใช้ JSON นี้
        </button>
        {ok && <span className="muted">ใช้กับ draft แล้ว ยังไม่ได้บันทึก</span>}
      </div>
    </>
  );
}

type SectionId = 'model' | 'instructions' | 'tools' | 'guardrails' | 'skills' | 'memory' | 'subagents' | 'limits';

type Section = {
  id: SectionId;
  title: string;
  /** The parts of the spec this card edits, to tell whether it holds unsaved changes. */
  keys: (keyof Spec)[];
  summary: (props: Props) => ReactNode;
  Body: (props: Props) => ReactNode;
};

const firstLine = (text: string) => text.split('\n').find((line) => line.trim())?.trim() ?? '';
const none = <span className="muted">ยังไม่มี</span>;

const SECTIONS: Section[] = [
  {
    id: 'model',
    title: 'Model',
    keys: ['model'],
    summary: ({ draft }) =>
      draft.model.connection ? (
        `${draft.model.connection} · ${draft.model.ref}`
      ) : (
        <span className="badge warn">ยังไม่ได้เลือก connection</span>
      ),
    Body: ModelSection,
  },
  {
    id: 'instructions',
    title: 'Instructions',
    keys: ['instructions', 'description'],
    summary: ({ draft }) => firstLine(draft.instructions) || none,
    Body: InstructionsSection,
  },
  {
    id: 'tools',
    title: 'Tools',
    keys: ['tools', 'hitl', 'mcp_servers'],
    summary: ({ draft }) =>
      draft.tools.length === 0
        ? none
        : callableNames(draft).map((name) => {
            return (
              <span key={name} className="summary-line">
                {name}
                {draft.hitl.interrupt_on[name] ? (
                  <span className="badge warn">ต้องอนุมัติ</span>
                ) : (
                  <span className="muted">อัตโนมัติ</span>
                )}
              </span>
            );
          }),
    Body: Tools,
  },
  {
    id: 'guardrails',
    title: 'Guardrails',
    keys: ['middleware'],
    summary: ({ draft, registry }) =>
      draft.middleware.length === 0
        ? none
        : draft.middleware.map((m) => (
            <span key={m.ref} className="badge ok">
              {registry.middleware.find((entry) => entry.ref === m.ref)?.label ?? m.ref}
            </span>
          )),
    Body: Guardrails,
  },
  {
    id: 'skills',
    title: 'Skills',
    keys: ['skills'],
    summary: ({ draft }) => draft.skills.map((s) => s.name).join(', ') || none,
    Body: Skills,
  },
  {
    id: 'memory',
    title: 'Memory',
    keys: ['memory'],
    summary: ({ draft }) => draft.memory.map((m) => m.name).join(', ') || none,
    Body: MemorySection,
  },
  {
    id: 'subagents',
    title: 'Subagents',
    keys: ['subagents'],
    summary: ({ draft }) => draft.subagents.map((s) => s.name).join(', ') || none,
    Body: Subagents,
  },
  {
    id: 'limits',
    title: 'ขีดจำกัด',
    keys: ['limits'],
    summary: ({ draft }) => `${draft.limits.max_steps} step · ${draft.limits.run_timeout_s} วินาที`,
    Body: LimitsSection,
  },
];

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function ConfigPanel({
  saved,
  resetKey,
  nextVersion,
  saving,
  problems,
  onSave,
  onDiscard,
  onVersions,
  onDelete,
  isNew = false,
  ...props
}: Props & {
  saved: Spec;
  /** Changes when the draft was replaced from outside: saved, rolled back or discarded. */
  resetKey: number;
  nextVersion: number;
  saving: boolean;
  problems: string[];
  onSave: () => void;
  onDiscard: () => void;
  onVersions: () => void;
  onDelete: () => void;
  /** An AI draft that has never been saved: the button creates the agent. */
  isNew?: boolean;
}) {
  const [open, setOpen] = useState<SectionId | null>(null);
  const [showJson, setShowJson] = useState(false);
  const { draft } = props;

  const changed = SECTIONS.filter((section) => section.keys.some((key) => !same(draft[key], saved[key])));
  const dirty = !same(draft, saved);

  return (
    <aside className="settings" aria-label="ตั้งค่า agent">
      <div className="settings-head">
        <span className="settings-title">
          ตั้งค่า
          {dirty && <span className="badge warn">แก้ {Math.max(changed.length, 1)} จุด</span>}
        </span>
        <div className="row">
          {dirty && (
            <button type="button" className="ghost" onClick={onDiscard}>
              ยกเลิก
            </button>
          )}
          <button type="button" className="primary" disabled={(!dirty && !isNew) || saving} onClick={onSave}>
            {isNew ? 'สร้าง agent' : `บันทึก v${nextVersion}`}
          </button>
        </div>
      </div>
      <Problems items={problems} />

      <div className="settings-cards">
        {SECTIONS.map(({ id, title, summary, Body }) => {
          const expanded = open === id;
          const isChanged = changed.some((section) => section.id === id);
          return (
            <section key={id} className={isChanged ? 'setting changed' : 'setting'}>
              <button
                type="button"
                className="setting-head"
                aria-expanded={expanded}
                onClick={() => setOpen(expanded ? null : id)}
              >
                <span className="setting-title">
                  {title}
                  {isChanged && <span className="dot" title="ยังไม่บันทึก" />}
                </span>
                <span className="chevron" aria-hidden="true">
                  {expanded ? '−' : '+'}
                </span>
                {!expanded && <span className="setting-summary">{summary(props)}</span>}
              </button>
              {expanded && (
                <div className="setting-body">
                  <Body {...props} />
                </div>
              )}
            </section>
          );
        })}
      </div>

      <div className="settings-foot">
        {!isNew && (
          <button type="button" className="ghost" onClick={onVersions}>
            เวอร์ชัน
          </button>
        )}
        <button type="button" className="ghost" onClick={() => setShowJson(true)}>
          JSON
        </button>
        <button type="button" className="ghost danger" onClick={onDelete}>
          {isNew ? 'ทิ้งร่างนี้' : 'ลบ agent'}
        </button>
      </div>

      {showJson && (
        <Modal title={`JSON ของ ${draft.name}`} wide onClose={() => setShowJson(false)}>
          <JsonTab key={resetKey} {...props} />
        </Modal>
      )}
    </aside>
  );
}
