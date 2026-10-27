import { createContext, useContext, useState, type ReactNode } from 'react';
import { drafts, type Draft } from './lib/storage';

interface DraftState {
  current: Draft;
  draft: string;
  setDraft: (body: string) => void;
}

const DraftContext = createContext<DraftState | null>(null);

export function DraftProvider({ initial, children }: { initial: Draft; children: ReactNode }) {
  const [current, setCurrent] = useState(initial);

  const setDraft = (body: string) => {
    const next = { ...current, body };
    setCurrent(next);
    drafts.save(next);
  };

  return <DraftContext.Provider value={{ current, draft: current.body, setDraft }}>{children}</DraftContext.Provider>;
}

export function useDraft(): DraftState {
  const state = useContext(DraftContext);
  if (!state) throw new Error('useDraft must be used inside a DraftProvider');
  return state;
}
