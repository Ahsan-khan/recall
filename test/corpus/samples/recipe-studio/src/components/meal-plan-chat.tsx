'use client';

import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport } from 'ai';
import { useState, type FormEvent } from 'react';

/** The meal planner chat. Replies stream in from /api/meal-plan/chat. */
export function MealPlanChat({ firstName }: { firstName: string }) {
  const [input, setInput] = useState('');
  const { messages, sendMessage, status, error } = useChat({
    transport: new DefaultChatTransport({ api: '/api/meal-plan/chat' }),
  });
  const busy = status === 'submitted' || status === 'streaming';

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = input.trim();
    if (!text || busy) return;
    void sendMessage({ text });
    setInput('');
  }

  return (
    <section className="planner">
      <ol className="planner-messages" aria-live="polite">
        {messages.length === 0 && (
          <li className="planner-hint">
            Hi {firstName}. Tell me how many dinners you need this week and anything coming up, and I&apos;ll plan
            them from your recipes.
          </li>
        )}
        {messages.map((message) => (
          <li key={message.id} className={`planner-message planner-message--${message.role}`}>
            {message.parts.map((part, index) => {
              if (part.type === 'text') return <p key={index}>{part.text}</p>;
              if (part.type === 'tool-searchRecipes' && part.state !== 'output-available') {
                return (
                  <p key={index} className="planner-tool">
                    Looking through your recipes…
                  </p>
                );
              }
              if (part.type === 'tool-writeShoppingList' && part.state === 'output-available') {
                return (
                  <pre key={index} className="planner-list">
                    {(part.output as { markdown: string }).markdown}
                  </pre>
                );
              }
              return null;
            })}
          </li>
        ))}
      </ol>
      {error && <p role="alert">The planner hit a problem. Try sending that again.</p>}
      <form onSubmit={onSubmit} className="planner-form">
        <input
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder="Four dinners, nothing over 40 minutes on weeknights"
          aria-label="Message the meal planner"
        />
        <button type="submit" disabled={busy}>
          Send
        </button>
      </form>
    </section>
  );
}
