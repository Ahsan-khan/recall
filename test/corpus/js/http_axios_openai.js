// Case: http_axios_openai
// Tests: axios.post to api.openai.com with the JSON body as the second argument: a chat
// completions body (messages) and a legacy completions body (prompt).
// Expected: SPEC 3: the data object is the body, so its messages list (slots
// body.messages[i].content) and its prompt (slot body.prompt) are read. The headers object (third
// argument) is not prompt text.
import axios from 'axios';

const headers = { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` };

export async function sqlHelper(question) {
  const { data } = await axios.post(
    'https://api.openai.com/v1/chat/completions',
    {
      model: 'gpt-4o-mini',
      messages: [
        { role: 'system', content: 'You write SQL.' },
        { role: 'user', content: question },
      ],
    },
    { headers },
  );
  return data;
}

export async function legacyTagline() {
  const { data } = await axios.post(
    'https://api.openai.com/v1/completions',
    { model: 'gpt-3.5-turbo-instruct', prompt: 'Write a tagline for a bike shop.', max_tokens: 20 },
    { headers },
  );
  return data;
}
