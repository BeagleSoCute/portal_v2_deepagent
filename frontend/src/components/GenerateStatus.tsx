import { useCallback, useEffect, useRef, useState } from 'react';
import type { GenerateProgress, GenerateResult } from '../api';

type Start = (onProgress: (p: GenerateProgress) => void, signal: AbortSignal) => Promise<GenerateResult>;

/** Runs one AI draft or edit at a time, tracks its progress, and lets the user cancel it. */
export function useGeneration() {
  const [progress, setProgress] = useState<GenerateProgress | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  /** Resolves to null when the user cancelled. Other failures throw. */
  const run = useCallback(async (start: Start): Promise<GenerateResult | null> => {
    const abort = new AbortController();
    controller.current = abort;
    setProgress({ phase: 'waiting', attempt: 1, chars: 0 });
    setStartedAt(Date.now());
    try {
      return await start((next) => setProgress((prev) => ({ ...prev, ...next })), abort.signal);
    } catch (error) {
      if (abort.signal.aborted) return null;
      throw error;
    } finally {
      if (controller.current === abort) controller.current = null;
      setProgress(null);
      setStartedAt(null);
    }
  }, []);

  const cancel = useCallback(() => controller.current?.abort(), []);

  return { busy: startedAt !== null, progress, startedAt, run, cancel };
}

function describe(p: GenerateProgress): string {
  const round = (p.attempt ?? 1) > 1 ? `รอบที่ ${p.attempt} · ` : '';
  switch (p.phase) {
    case 'thinking':
      return `${round}AI กำลังคิด`;
    case 'writing':
      return `${round}AI กำลังเขียน ${(p.chars ?? 0).toLocaleString()} ตัวอักษร`;
    case 'checking':
      return `${round}กำลังตรวจผลลัพธ์`;
    case 'retry':
      return `${round}ผลลัพธ์ยังไม่ผ่านการตรวจ ให้ AI แก้อีกรอบ`;
    default:
      return (p.attempt ?? 1) > 1 ? `${round}ส่งผลตรวจกลับให้ AI แก้` : 'ส่งคำสั่งให้ AI แล้ว รอคำตอบ';
  }
}

/** One line under the input: what the AI is doing, how long it has taken, and a cancel button. */
export function GenerateStatus({
  progress,
  startedAt,
  onCancel,
}: {
  progress: GenerateProgress | null;
  startedAt: number | null;
  onCancel: () => void;
}) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (startedAt === null) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [startedAt]);

  if (!progress || startedAt === null) return null;
  const seconds = Math.max(0, Math.round((now - startedAt) / 1000));
  return (
    <div className="gen-status" role="status" aria-live="polite">
      <span className="spinner" aria-hidden="true" />
      <span className="gen-text">{describe(progress)}</span>
      {progress.model && <span className="gen-model">{progress.model}</span>}
      <span className="gen-time">{seconds} วิ</span>
      <button type="button" className="ghost" onClick={onCancel}>
        ยกเลิก
      </button>
    </div>
  );
}
