import type { GenerateResult } from './api';

// A drafted agent lives in the tab until the user saves it, so a refresh keeps it
// but nothing reaches the server unsaved. Storage can be blocked, so every call is guarded.
const NEW_DRAFT = 'agent-builder:new-draft';
const DESCRIPTION = 'agent-builder:description';
const LAST_CONNECTION = 'agent-builder:last-connection';

function read(store: () => Storage, key: string): string | null {
  try {
    return store().getItem(key);
  } catch {
    return null;
  }
}

function write(store: () => Storage, key: string, value: string | null) {
  try {
    if (value === null) store().removeItem(key);
    else store().setItem(key, value);
  } catch {
    // Storage blocked: the draft only lives in memory for this page.
  }
}

const session = () => window.sessionStorage;
const local = () => window.localStorage;

export const drafts = {
  getNew(): GenerateResult | null {
    const raw = read(session, NEW_DRAFT);
    try {
      return raw ? (JSON.parse(raw) as GenerateResult) : null;
    } catch {
      return null;
    }
  },
  setNew(result: GenerateResult | null) {
    write(session, NEW_DRAFT, result ? JSON.stringify(result) : null);
  },
  /** What the user typed, kept if they leave to add a connection first. */
  getDescription: () => read(local, DESCRIPTION) ?? '',
  setDescription: (text: string) => write(local, DESCRIPTION, text || null),
  getLastConnection: () => read(local, LAST_CONNECTION),
  setLastConnection: (name: string) => write(local, LAST_CONNECTION, name),
};
