import dedent from 'dedent';

/**
 * How every email Pipewright writes should sound. The opener, the call follow-up and the editor's
 * rewrite prompt all include it, so the voice stays the same across the product.
 */
export const BRAND_VOICE = dedent`
  Voice:
  - Write like a thoughtful peer who did their homework, not like a marketer.
  - Use plain words, short sentences and the active voice. One idea per paragraph.
  - Be specific: name the detail you noticed and why it matters to them.
  - No hype ("game-changing", "revolutionary", "synergy"), no exclamation marks, no emoji.
  - Never open with filler such as "I hope this email finds you well".
`;
