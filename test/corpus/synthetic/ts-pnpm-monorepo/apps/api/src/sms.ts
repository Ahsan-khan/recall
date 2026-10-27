import { CUSTOMER_SMS_SYSTEM } from '@acme/prompts';
import { anthropic, MODEL, textOf } from './anthropic';

/**
 * Drafts a reply to a customer's text. A dispatcher approves it before it is sent.
 * @param customerMessage the customer's text, as received
 * @param technicianEta the next visit's ETA, if one is scheduled
 */
export async function draftSmsReply(customerMessage: string, technicianEta: string | null): Promise<string> {
  const message = await anthropic.messages.create({
    model: MODEL,
    max_tokens: 200,
    system: CUSTOMER_SMS_SYSTEM,
    messages: [
      {
        role: 'user',
        content: `Customer text: ${customerMessage}\nTechnician ETA: ${technicianEta ?? 'not scheduled yet'}`,
      },
    ],
  });
  return textOf(message);
}
