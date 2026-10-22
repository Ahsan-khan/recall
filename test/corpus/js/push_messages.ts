// Case: push_messages
// Tests: a messages array built with .push() in straight-line code (one push with two items), and
// the same array built with .push() inside a for...of loop. Both use the shorthand "messages,".
// Expected: SPEC 5: straight-line pushes give one part per item in order (slots by final
// position). A loop-built array is one dynamic part (role "*", slot "messages", expr the
// array's name), so that call is unresolved.
import OpenAI from 'openai';

const client = new OpenAI();

export async function mathTutorOnce(question: string) {
  const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [{ role: 'system', content: 'You are a math tutor.' }];
  messages.push({ role: 'user', content: 'What is 2 + 2?' });
  messages.push({ role: 'assistant', content: '4' }, { role: 'user', content: question });
  return client.chat.completions.create({ model: 'gpt-4o', messages });
}

export async function mathTutorHistory(turns: string[]) {
  const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [{ role: 'system', content: 'You are a math tutor.' }];
  for (const turn of turns) {
    messages.push({ role: 'user', content: turn });
  }
  return client.chat.completions.create({ model: 'gpt-4o', messages });
}
