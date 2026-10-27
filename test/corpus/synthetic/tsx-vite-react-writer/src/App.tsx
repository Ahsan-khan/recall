import { useState } from 'react';
import { DraftProvider } from './draft-context';
import { Editor } from './Editor';
import { TitleIdeas } from './TitleIdeas';
import { CritiquePanel } from './CritiquePanel';
import { drafts, type Draft } from './lib/storage';
import { hasApiKey, saveApiKey } from './lib/openai';

interface Toast {
  id: number;
  role: 'info' | 'error';
  content: string;
}

export function App() {
  const [list, setList] = useState(() => drafts.list());
  const [current, setCurrent] = useState<Draft>(() => list[0] ?? drafts.create('Untitled draft'));
  const [messages, setMessages] = useState<Toast[]>([]);
  const [keyInput, setKeyInput] = useState('');

  function notify(role: Toast['role'], content: string) {
    const id = Date.now();
    setMessages((all) => [...all, { id, role, content }]);
    setTimeout(() => setMessages((all) => all.filter((message) => message.id !== id)), 4000);
  }

  function newDraft() {
    const draft = drafts.create('Untitled draft');
    setList(drafts.list());
    setCurrent(draft);
    notify('info', 'New draft created.');
  }

  function storeKey() {
    saveApiKey(keyInput);
    setKeyInput('');
    notify('info', 'API key saved in this browser.');
  }

  return (
    <div className="app">
      <nav>
        <button onClick={newDraft}>New draft</button>
        <ul>
          {list.map((draft) => (
            <li key={draft.id} className={draft.id === current.id ? 'active' : ''} onClick={() => setCurrent(draft)}>
              {draft.title}
            </li>
          ))}
        </ul>
        {!hasApiKey() && (
          <form onSubmit={(event) => { event.preventDefault(); storeKey(); }}>
            <input value={keyInput} onChange={(event) => setKeyInput(event.target.value)} placeholder="OpenAI API key" />
            <button type="submit">Save key</button>
          </form>
        )}
      </nav>
      <DraftProvider key={current.id} initial={current}>
        <Editor />
        <TitleIdeas />
        <CritiquePanel />
      </DraftProvider>
      <div className="toasts">
        {messages.map((message) => (
          <p key={message.id} className={`toast toast-${message.role}`}>
            {message.content}
          </p>
        ))}
      </div>
    </div>
  );
}
