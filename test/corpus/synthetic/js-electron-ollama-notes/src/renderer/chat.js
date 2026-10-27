'use strict';

// The "Ask your notes" panel. These messages are only the bubbles on screen: the page sends the
// question text to the main process, which builds the model's prompt itself.
const messages = [
  { role: 'assistant', content: 'Ask me anything about your notes. I only read what is on this computer.' },
];

const list = document.querySelector('#chat-messages');
const form = document.querySelector('#chat-form');
const input = document.querySelector('#chat-input');

function render() {
  list.replaceChildren(
    ...messages.map((message) => {
      const bubble = document.createElement('div');
      bubble.className = `bubble bubble-${message.role}`;
      bubble.textContent = message.content;
      return bubble;
    }),
  );
  list.scrollTop = list.scrollHeight;
}

async function send(text) {
  messages.push({ role: 'user', content: text });
  messages.push({ role: 'assistant', content: 'Thinking...' });
  render();
  try {
    const answer = await window.quill.ask(text);
    messages[messages.length - 1] = { role: 'assistant', content: answer };
  } catch {
    messages[messages.length - 1] = { role: 'assistant', content: 'Ollama did not answer. Is it running?' };
  }
  render();
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  send(text);
});

render();
