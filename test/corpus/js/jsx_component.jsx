// Case: jsx_component
// Tests: a .jsx React component with a nested function (onAsk) that wraps an Anthropic call and is
// called once, inside a JSX event handler, with a literal question.
// Expected: SPEC 5 (wrappers): onAsk's parameter reaches the user message, and its only call passes
// a literal, so that call becomes the call site (line of the onAsk(...) call) and onAsk's own call
// site is dropped.
import Anthropic from '@anthropic-ai/sdk';
import { useState } from 'react';

const client = new Anthropic({ dangerouslyAllowBrowser: true });

export function AskBox() {
  const [answer, setAnswer] = useState('');
  async function onAsk(question) {
    const msg = await client.messages.create({
      model: 'claude-haiku-4-5',
      max_tokens: 200,
      system: 'You answer questions about our product in one line.',
      messages: [{ role: 'user', content: question }],
    });
    setAnswer(msg.content[0].text);
  }
  return <button onClick={() => onAsk('What does Pro cost?')}>{answer || 'Ask'}</button>;
}
