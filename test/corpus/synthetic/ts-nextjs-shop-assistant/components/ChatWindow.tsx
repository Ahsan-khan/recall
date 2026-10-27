'use client';

import { useChat } from '@ai-sdk/react';
import { useState } from 'react';

// The floating chat window. useChat posts to /api/chat; this file sends no prompt itself.
export function ChatWindow({ chatId }: { chatId: string }) {
  const { messages, sendMessage, status } = useChat({ id: chatId });
  const [input, setInput] = useState('');

  return (
    <div className="chat-window">
      <ul className="chat-messages">
        {messages.map((message) => (
          <li key={message.id} className={`chat-message chat-message-${message.role}`}>
            {message.parts.map((part, index) => (part.type === 'text' ? <span key={index}>{part.text}</span> : null))}
          </li>
        ))}
      </ul>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!input.trim()) return;
          sendMessage({ text: input });
          setInput('');
        }}
      >
        <input
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder="Ask about gear, sizing or an order"
          disabled={status !== 'ready'}
        />
      </form>
    </div>
  );
}
