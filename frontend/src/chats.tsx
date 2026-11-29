import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, messageOf, Redirecting, type ChatRow } from './api';

type Chats = {
  /** Newest first. null until the first load finishes. */
  chats: ChatRow[] | null;
  problem: string;
  reload: () => Promise<void>;
};

const ChatsContext = createContext<Chats>({ chats: null, problem: '', reload: async () => {} });

// The sidebar and the open chat show the same list, so it is loaded once and shared.
export function ChatsProvider({ children }: { children: ReactNode }) {
  const [chats, setChats] = useState<ChatRow[] | null>(null);
  const [problem, setProblem] = useState('');

  const reload = useCallback(async () => {
    try {
      setChats(await api.chats());
      setProblem('');
    } catch (error) {
      if (!(error instanceof Redirecting)) setProblem(messageOf(error));
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  // A chat answering in another tab shows a dot here; check back until it is done.
  const running = chats?.some((c) => c.running) ?? false;
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => void reload(), 3000);
    return () => window.clearInterval(timer);
  }, [running, reload]);

  return <ChatsContext.Provider value={{ chats, problem, reload }}>{children}</ChatsContext.Provider>;
}

export const useChats = () => useContext(ChatsContext);

const PINS = 'agent-builder.pinned-agents';

function readPins(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(PINS) ?? '[]');
    return Array.isArray(raw) ? raw.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** Pinned agents stay at the top of the sidebar. Kept in this browser only (POC). */
export function usePins() {
  const [pins, setPins] = useState<string[]>(readPins);

  function toggle(agentId: string) {
    const next = pins.includes(agentId) ? pins.filter((p) => p !== agentId) : [...pins, agentId];
    setPins(next);
    try {
      localStorage.setItem(PINS, JSON.stringify(next));
    } catch {
      // Storage blocked: the pin lasts until the page reloads.
    }
  }

  return { pins, toggle };
}
