import { config } from '../config.js';
import { getContact, listRecentActivities } from '../db.js';
import { client } from '../lib/openai.js';
import { EMAIL_DRAFT_SYSTEM } from '../prompts.js';

export interface EmailDraft {
  subject: string;
  body: string;
}

/**
 * Drafts a follow-up email to a contact. The account manager edits it before sending.
 * @param contactId the contact to write to
 * @param goal what the email should achieve, in the account manager's words
 */
export async function draftFollowUpEmail(contactId: string, goal: string): Promise<EmailDraft> {
  const contact = await getContact(contactId);
  const activities = await listRecentActivities(contactId, 5);
  const history = activities
    .map((a) => `${a.occurredAt.toISOString().slice(0, 10)} ${a.kind}: ${a.summary}`)
    .join('\n');

  const completion = await client.chat.completions.create({
    model: config.models.drafting,
    temperature: 0.6,
    messages: [
      { role: 'system', content: EMAIL_DRAFT_SYSTEM },
      {
        role: 'user',
        content: `Contact: ${contact.fullName}, ${contact.title} at ${contact.company}\nGoal of this email: ${goal}\n\nRecent activity:\n${history}`,
      },
    ],
  });

  return parseDraft(completion.choices[0]?.message.content ?? '');
}

function parseDraft(text: string): EmailDraft {
  const [first, ...rest] = text.trim().split('\n');
  if (first?.startsWith('Subject:')) {
    return { subject: first.slice('Subject:'.length).trim(), body: rest.join('\n').trim() };
  }
  return { subject: 'Following up', body: text.trim() };
}
