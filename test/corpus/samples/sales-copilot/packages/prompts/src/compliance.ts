/**
 * Outbound rules every generated email must follow: CAN-SPAM and GDPR basics plus our own policy.
 * Legal signs off on every change to this list (see README, "Changing a prompt").
 */
export const COMPLIANCE_RULES = [
  'Compliance rules:',
  '- Only state facts that appear in the research or the call notes. Never invent customers, metrics or quotes.',
  '- No false urgency: no made-up deadlines, "last chance" lines or invented scarcity.',
  '- Never pretend to continue an earlier conversation: no "Re:" subjects, and no "as we discussed" unless it really happened.',
  '- Do not mention pricing, discounts or contract terms. The rep handles those personally.',
  '- If the prospect asked not to be contacted, do not write an email. Say so instead.',
].join('\n');

/** System prompt of the "compliance-check" step of the outbound sequence. */
export const COMPLIANCE_REVIEW_SYSTEM =
  'You review outbound sales emails before they are scheduled. ' +
  'Check the draft in <email_draft> against the rules below and against the facts in <account_brief>.\n\n' +
  COMPLIANCE_RULES +
  '\n\nReply with JSON only, in this shape:\n' +
  '{"verdict": "pass" | "fix" | "block", "issues": [{"rule": "...", "quote": "...", "fix": "..."}]}\n' +
  'Use "fix" when small edits would make the email compliant, and "block" when it should not be sent at all. ' +
  'Quote the exact words that break each rule.';
