// Case: openai_chat_parse_stream
// Tests: chat.completions.parse (current and beta namespaces) and chat.completions.stream.
// Expected: SPEC 3 lists .parse and .stream as the same chat completions API, so all three calls
// are found with their literal messages. The zod schema is not prompt text.
import OpenAI from 'openai';
import { zodResponseFormat } from 'openai/helpers/zod';
import { z } from 'zod';

const client = new OpenAI();
const CalendarEvent = z.object({ name: z.string(), date: z.string() });

export async function extractEvent() {
  return client.chat.completions.parse({
    model: 'gpt-4o-2024-08-06',
    messages: [
      { role: 'system', content: 'Extract the event information.' },
      { role: 'user', content: 'Alice and Bob are going to a science fair on Friday.' },
    ],
    response_format: zodResponseFormat(CalendarEvent, 'event'),
  });
}

export async function extractEventBeta() {
  return client.beta.chat.completions.parse({
    model: 'gpt-4o-2024-08-06',
    messages: [{ role: 'user', content: 'Dinner with Sam next Tuesday.' }],
    response_format: zodResponseFormat(CalendarEvent, 'event'),
  });
}

export function countToFive() {
  return client.chat.completions.stream({
    model: 'gpt-4o',
    messages: [{ role: 'user', content: 'Count from one to five.' }],
  });
}
