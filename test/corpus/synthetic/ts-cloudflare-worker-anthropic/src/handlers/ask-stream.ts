import type Anthropic from '@anthropic-ai/sdk';
import { badRequest, corsHeaders } from '../http';
import type { Env } from '../index';
import { STREAM_SYSTEM_PREAMBLE } from '../prompts';

export async function handleAskStream(request: Request, env: Env, anthropic: Anthropic): Promise<Response> {
  const body = (await request.json()) as { question?: string };
  if (!body.question) {
    return badRequest('Send a question.');
  }

  const stream = anthropic.messages.stream({
    model: 'claude-haiku-4-5',
    max_tokens: 600,
    system: [
      { type: 'text', text: STREAM_SYSTEM_PREAMBLE, cache_control: { type: 'ephemeral' } },
      { type: 'text', text: `\nThe app is called ${env.PRODUCT_NAME}. For anything you cannot answer, staff can write to ${env.SUPPORT_EMAIL}.` },
    ],
    messages: [{ role: 'user', content: body.question }],
  });

  const encoder = new TextEncoder();
  const readable = new ReadableStream<Uint8Array>({
    async start(controller) {
      stream.on('text', (text) => controller.enqueue(encoder.encode(text)));
      try {
        await stream.finalMessage();
      } finally {
        controller.close();
      }
    },
  });

  return new Response(readable, { headers: { 'content-type': 'text/plain; charset=utf-8', ...corsHeaders } });
}
