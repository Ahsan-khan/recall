import Anthropic from '@anthropic-ai/sdk';
import { handleAsk } from './handlers/ask';
import { handleAskStream } from './handlers/ask-stream';
import { handleTip } from './handlers/tip';
import { triageEmail, type InboundEmail } from './handlers/triage';
import { badRequest, corsHeaders, json, notFound } from './http';

export interface Env {
  ANTHROPIC_API_KEY: string;
  PRODUCT_NAME: string;
  SUPPORT_EMAIL: string;
  TRIAGE_TOKEN: string;
  DOCS: KVNamespace;
  ANSWER_CACHE: KVNamespace;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders });
    }

    const url = new URL(request.url);
    const anthropic = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });

    switch (`${request.method} ${url.pathname}`) {
      case 'POST /v1/ask':
        return handleAsk(request, env, anthropic, ctx);
      case 'POST /v1/ask/stream':
        return handleAskStream(request, env, anthropic);
      case 'POST /v1/triage': {
        if (request.headers.get('authorization') !== `Bearer ${env.TRIAGE_TOKEN}`) {
          return json({ error: 'Not allowed.' }, 403);
        }
        const email = (await request.json()) as InboundEmail;
        if (!email.subject && !email.body) {
          return badRequest('The email has no subject and no body.');
        }
        return json(await triageEmail(email, env.ANTHROPIC_API_KEY));
      }
      case 'GET /v1/tip':
        return handleTip(env, anthropic);
      case 'GET /health':
        return json({ ok: true });
      default:
        return notFound();
    }
  },
} satisfies ExportedHandler<Env>;
