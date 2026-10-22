// Project: default_exports (src/booking.ts)
// Tests: default exports in every form: a literal (export default '...'), a const exported with
// export { X as default } and imported under another name, a named default function and an
// anonymous default arrow used as helpers with literal arguments, and a CommonJS module.exports
// string read with TypeScript's import x = require(...).
// Expected: SPEC 5 (export default, module.exports, simple helpers): every piece is its literal
// text; the helpers are evaluated with their arguments ("Lisbon", 3). bookHotel takes no
// parameters, so its call site is complete text.
import Anthropic from '@anthropic-ai/sdk';
import SYSTEM from './prompts/system';
import greet from './prompts/greeting';
import buildRequest from './prompts/build';
import stayLength from './prompts/stay';
import footer = require('./prompts/footer.cjs');

const client = new Anthropic();

export async function bookHotel() {
  return client.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 300,
    system: SYSTEM + ' ' + greet,
    messages: [{ role: 'user', content: buildRequest('Lisbon') + ' ' + stayLength(3) + ' ' + footer }],
  });
}
