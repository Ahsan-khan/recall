'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { setOpenAIForTests } = require('../src/ai/client');
const { complete } = require('../src/ai/llm');
const { fakeOpenAI } = require('./helpers/fakes');

test('complete() sends one system and one user message and trims the reply', async (t) => {
  const openai = fakeOpenAI({ chat: '  Ready.\n' });
  setOpenAIForTests(openai);
  t.after(() => setOpenAIForTests(null));

  const reply = await complete({ system: 'Reply with one word.', prompt: 'Are you ready?' });

  assert.equal(reply, 'Ready.');
  const [request] = openai.requests;
  assert.equal(request.body.model, 'gpt-4.1-mini');
  assert.deepEqual(request.body.messages.map((message) => message.role), ['system', 'user']);
});

test('complete() uses the model and the token limit it is given', async (t) => {
  const openai = fakeOpenAI({ chat: 'Two pillows, one toothbrush.' });
  setOpenAIForTests(openai);
  t.after(() => setOpenAIForTests(null));

  await complete({
    system: 'Summarize the request in five words or fewer.',
    prompt: 'The guest in room 214 would like two extra pillows and a toothbrush, please.',
    model: 'gpt-4.1',
    maxTokens: 20,
  });

  const [request] = openai.requests;
  assert.equal(request.body.model, 'gpt-4.1');
  assert.equal(request.body.max_completion_tokens, 20);
});
