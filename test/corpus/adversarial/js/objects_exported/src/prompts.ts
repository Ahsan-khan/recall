// Project: objects_exported (src/prompts.ts) - prompt objects exported for other modules: one
// wrapped in Object.freeze, a key table, a tone table that another module changes, and an object
// built with a spread.
export const PROMPTS = Object.freeze({
  triage: 'Sort the ticket by urgency.',
  reply: { system: 'Reply to the customer politely.' },
});

export const KEYS = { triage: 'triage' } as const;

export const TONES = { warm: 'Be warm.', formal: 'Be formal.' };

const BASE = { footer: 'Thanks, the team.' };

export const EXTENDED = { ...BASE, header: 'Hello!' };
