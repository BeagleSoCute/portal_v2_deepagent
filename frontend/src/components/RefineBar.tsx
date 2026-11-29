import { useState, type FormEvent } from 'react';
import { api, messageOf, type GenerateResult, type Spec } from '../api';
import { GenerateStatus, useGeneration } from './GenerateStatus';

export type AiNote = Pick<GenerateResult, 'summary' | 'todo' | 'problems'>;

/** Ask the AI to edit the draft in words. The result replaces the draft; nothing is saved. */
export function RefineBar({
  draft,
  note,
  onApplied,
  onDismissNote,
}: {
  draft: Spec;
  note: AiNote | null;
  onApplied: (spec: Spec, note: AiNote) => void;
  onDismissNote: () => void;
}) {
  const [text, setText] = useState('');
  const [problem, setProblem] = useState('');
  const { busy, progress, startedAt, run, cancel } = useGeneration();
  const connection = draft.model.connection;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!text.trim() || busy) return;
    setProblem('');
    try {
      const result = await run((onProgress, signal) => api.refineAgent(draft, text, connection, onProgress, signal));
      if (!result) return; // cancelled: keep the instruction so it can be sent again
      // The AI never sees identity fields, so the agent stays the same agent.
      onApplied({ ...result.spec, id: draft.id, version: draft.version }, result);
      setText('');
    } catch (error) {
      setProblem(messageOf(error));
    }
  }

  return (
    <div className="refine">
      <form className="refine-form" onSubmit={submit}>
        <input
          aria-label="สั่ง AI แก้ agent นี้"
          value={text}
          disabled={busy || !connection}
          placeholder={connection ? 'สั่ง AI แก้ agent นี้ เช่น ให้ตอบสั้นลง หรือขออนุมัติก่อนคิดราคา' : 'เลือก connection ในการ์ด Model ก่อน AI ถึงจะแก้ให้ได้'}
          onChange={(e) => {
            setText(e.target.value);
            setProblem('');
          }}
        />
        <button type="submit" disabled={busy || !connection || !text.trim()}>
          {busy ? 'AI กำลังแก้…' : 'ให้ AI แก้'}
        </button>
      </form>
      <GenerateStatus progress={progress} startedAt={startedAt} onCancel={cancel} />
      {problem && <p className="field-error refine-error">{problem}</p>}
      {note && (note.summary || note.todo.length > 0 || note.problems.length > 0) && (
        <div className="ai-note" role="status">
          <div className="ai-note-head">
            <strong>AI {note.summary ? 'สรุปสิ่งที่ทำ' : 'ร่างให้แล้ว'}</strong>
            <button type="button" className="ghost" aria-label="ปิด" onClick={onDismissNote}>
              ✕
            </button>
          </div>
          {note.summary && <p>{note.summary}</p>}
          {note.todo.length > 0 && (
            <>
              <p className="ai-note-label">ต้องทำเอง</p>
              <ul>
                {note.todo.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </>
          )}
          {note.problems.length > 0 && (
            <>
              <p className="ai-note-label">ต้องแก้ก่อนบันทึก</p>
              <ul>
                {note.problems.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </>
          )}
          <p className="hint">ยังไม่ได้บันทึก ตรวจในแผงตั้งค่าทางขวาและลองแชทก่อนบันทึก</p>
        </div>
      )}
    </div>
  );
}
