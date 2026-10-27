import { JsonOutputParser } from '@langchain/core/output_parsers';
import { ChatOpenAI } from '@langchain/openai';
import type { Ticket } from '../db';
import { triagePrompt } from '../prompts';

export interface Triage {
  category: 'maintenance' | 'billing' | 'lease' | 'noise' | 'login' | 'other';
  urgency: 'low' | 'normal' | 'high';
  needsHuman: boolean;
}

const gpt = new ChatOpenAI({ model: 'gpt-5-mini', temperature: 0 });

const triageChain = triagePrompt.pipe(gpt).pipe(new JsonOutputParser<Triage>());

/** Runs the triage chain. The chain fills the template variables; the model call happens inside it. */
export async function triageTicket(ticket: Ticket): Promise<Triage> {
  return triageChain.invoke({ unit: ticket.unit, subject: ticket.subject, body: ticket.body });
}
