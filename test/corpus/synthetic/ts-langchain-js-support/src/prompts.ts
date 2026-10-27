import { ChatPromptTemplate, PromptTemplate } from '@langchain/core/prompts';

export const triagePrompt = ChatPromptTemplate.fromMessages([
  [
    'system',
    `You triage support tickets for Brightdesk, a help desk used by property managers and their tenants.
Read the ticket and decide its category, its urgency and whether a person must handle it.
Categories: maintenance, billing, lease, noise, login, other.
Urgency is "high" only when a tenant is locked out, there is a leak, no heat or a fire risk, or rent payments are failing for many tenants.
Answer with JSON only. Example: {{"category": "maintenance", "urgency": "high", "needsHuman": true}}`,
  ],
  ['human', 'Unit: {unit}\nSubject: {subject}\n\n{body}'],
]);

export const kbSearchQueryPrompt = PromptTemplate.fromTemplate(
  'Rewrite the tenant question below as a short search query for the Brightdesk help center. Use at most eight words and keep product names as written.\n\nQuestion: {question}\nSearch query:',
);
