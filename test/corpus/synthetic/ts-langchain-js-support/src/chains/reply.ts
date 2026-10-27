import { ChatAnthropic } from '@langchain/anthropic';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import type { Article, Ticket } from '../db';

const claude = new ChatAnthropic({ model: 'claude-sonnet-4-5', temperature: 0.3, maxTokens: 700 });

const REPLY_SYSTEM = `You write replies to tenants on behalf of their property manager, using Brightdesk.
Be warm and brief. Start with the answer, not with thanks for writing in.
Use only the help-center articles you are given for policies, fees and deadlines. If they do not cover the question, say the property manager will reply within one business day.
For anything that sounds like an emergency (gas smell, flooding, no heat in winter), tell the tenant to call the emergency line at the top of their portal first.`;

/**
 * Drafts a reply to a tenant. The property manager reviews it before it is sent.
 * @param ticket the tenant's ticket
 * @param articles help-center articles found for it
 */
export async function draftTenantReply(ticket: Ticket, articles: Article[]): Promise<string> {
  const context = articles.map((article) => `## ${article.title}\n${article.body}`).join('\n\n');
  const response = await claude.invoke([
    new SystemMessage(REPLY_SYSTEM),
    new SystemMessage('Help-center articles you may use:\n\n' + context),
    new HumanMessage(`Tenant: ${ticket.tenantName} (unit ${ticket.unit})\nSubject: ${ticket.subject}\n\n${ticket.body}`),
  ]);
  return typeof response.content === 'string' ? response.content : '';
}
