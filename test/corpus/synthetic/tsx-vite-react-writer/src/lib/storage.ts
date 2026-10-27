export interface Draft {
  id: string;
  title: string;
  body: string;
  updatedAt: number;
}

const STORAGE_KEY = 'inkling.drafts';

function readAll(): Draft[] {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]') as Draft[];
  } catch {
    return [];
  }
}

function writeAll(all: Draft[]): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
}

/** Drafts kept in this browser. Nothing here talks to a server. */
export const drafts = {
  list(): Draft[] {
    return readAll().sort((a, b) => b.updatedAt - a.updatedAt);
  },
  create(title: string): Draft {
    const draft: Draft = { id: crypto.randomUUID(), title, body: '', updatedAt: Date.now() };
    writeAll([draft, ...readAll()]);
    return draft;
  },
  save(draft: Draft): void {
    writeAll(readAll().map((d) => (d.id === draft.id ? { ...draft, updatedAt: Date.now() } : d)));
  },
  remove(id: string): void {
    writeAll(readAll().filter((d) => d.id !== id));
  },
};
