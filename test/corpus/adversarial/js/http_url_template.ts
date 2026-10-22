// Case: http_url_template
// Tests: four fetch calls to the Anthropic API whose URL comes from one constant base: base + path
// (concatenation), a template `${BASE}/v1/messages`, the same template held in a local constant,
// and new URL(path, BASE).
// Expected: SPEC 3 raw HTTP: every URL resolves to https://api.anthropic.com/v1/messages, so all
// four are call sites. The host constant is used by a request that is read, so if the other three
// were missed there would be no warning at all (a silently skipped AI call).
const BASE = 'https://api.anthropic.com';
const HEADERS = { 'content-type': 'application/json', 'anthropic-version': '2023-06-01' };

export async function viaConcat() {
  return fetch(BASE + '/v1/messages', { method: 'POST', headers: HEADERS, body: JSON.stringify({ model: 'claude-haiku-4-5', max_tokens: 50, messages: [{ role: 'user', content: 'One.' }] }) });
}

export async function viaTemplate() {
  return fetch(`${BASE}/v1/messages`, { method: 'POST', headers: HEADERS, body: JSON.stringify({ model: 'claude-haiku-4-5', max_tokens: 50, messages: [{ role: 'user', content: 'Two.' }] }) });
}

export async function viaTemplateConst() {
  const url = `${BASE}/v1/messages`;
  return fetch(url, { method: 'POST', headers: HEADERS, body: JSON.stringify({ model: 'claude-haiku-4-5', max_tokens: 50, messages: [{ role: 'user', content: 'Three.' }] }) });
}

export async function viaUrlObject() {
  return fetch(new URL('/v1/messages', BASE), { method: 'POST', headers: HEADERS, body: JSON.stringify({ model: 'claude-haiku-4-5', max_tokens: 50, messages: [{ role: 'user', content: 'Four.' }] }) });
}
