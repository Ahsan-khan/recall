'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Anthropic, APIConnectionError, APIUserAbortError, RateLimitError } = require('@anthropic-ai/sdk');
const { sha256 } = require('../../src/core/model');
const verify = require('../../src/core/verify');

const {
  MODEL, MAX_TOKENS, BETAS, NO_KEY_MESSAGE, READER_SYSTEM, READER_SCHEMA, READER_VERSION, WHOLE_FILE_LIMIT,
  verifyInventory, applyVerification, readerRequest, createClient, readAnswer, validateReading, cacheKey,
  usableCacheDir, splitLines, lineEndingStyle, escapeAttr,
} = verify;

// ---------------------------------------------------------------------------------------------
// Temporary projects (never the corpus or a real project)

const temps = [];
test.after(() => {
  for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true });
});

/** A new empty folder under the OS temp folder. */
function tempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

/** Writes files (rel → string or Buffer) into a new temp project and returns its root. */
function makeProject(files) {
  const root = tempDir('rc-verify-project-');
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }
  return root;
}

/** Every file under dir with its sha256 (to prove nothing in the project changed). */
function snapshot(dir) {
  const out = {};
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, entry.name);
      if (entry.isDirectory()) walk(p);
      else out[path.relative(dir, p).split(path.sep).join('/')] = sha256(fs.readFileSync(p));
    }
  };
  walk(dir);
  return out;
}

/** The inventory entry of a project file. */
function fileEntry(root, rel, ai) {
  const bytes = fs.readFileSync(path.join(root, rel));
  const language = rel.endsWith('.py') ? 'python' : rel.endsWith('.ts') ? 'typescript' : 'javascript';
  return { path: rel, language, sha256: sha256(bytes), size: bytes.length, ai };
}

/** A minimal Inventory (SPEC section 2). */
function inventory(root, files, calls, issues = []) {
  return {
    version: 1, root, scannedAt: '2026-10-16T00:00:00.000Z', durationMs: 1,
    stats: {
      files: files.length, aiFiles: files.filter((f) => f.ai).length, calls: calls.length, complete: calls.length,
      partial: 0, unresolved: 0, verified: 0, mismatch: 0, unchecked: calls.length, issues: issues.length,
    },
    files, calls, issues,
  };
}

// ---------------------------------------------------------------------------------------------
// The scanner's side: segments and call sites

const ref = (file, line, endLine = line, extra = {}) => ({ file, start: 0, end: 1, line, column: 5, endLine, endColumn: 9, ...extra });
const text = (value, source) => ({ type: 'text', value, source, editable: true });
const ph = (expr, source) => ({ type: 'placeholder', expr, label: expr, origin: 'fstring', source });
const part = (role, slot, segments) => ({ role, slot, segments });

/** A CallSite of SPEC section 2. */
function callSite(id, file, line, endLine, parts, extra = {}) {
  return {
    id, file, line, column: 12, endLine, language: file.endsWith('.py') ? 'python' : 'javascript',
    api: { id: 'anthropic.messages.create', provider: 'anthropic', kind: 'sdk', label: 'Anthropic message' },
    model: { value: 'claude-x' },
    enclosing: { kind: 'function', name: 'reply', qualname: 'reply' },
    name: 'Reply', prompt: { parts, status: 'complete' }, verification: { state: 'unchecked' },
    ...extra,
  };
}

// ---------------------------------------------------------------------------------------------
// Claude's side: readings, messages and fake clients

const tp = (t) => ({ kind: 'text', text: t, expr: '' });
const vp = (expr) => ({ kind: 'value', text: '', expr });
const rcall = (line, parts, api = 'Anthropic messages.create') => ({ line, api, parts });
const rpart = (role, slot, pieces) => ({ role, slot, pieces });

/** A final BetaMessage: a thinking block, then the answer text. */
function answer(reading, overrides = {}) {
  return {
    id: 'msg_test', type: 'message', role: 'assistant', model: MODEL,
    content: [
      { type: 'thinking', thinking: '', signature: 'sig' },
      { type: 'text', text: typeof reading === 'string' ? reading : JSON.stringify(reading) },
    ],
    stop_reason: 'end_turn', stop_sequence: null, stop_details: null,
    usage: { input_tokens: 10, output_tokens: 10 },
    ...overrides,
  };
}

/**
 * A fake Anthropic client. respond(params, options) returns the final message, or throws.
 * Every request is recorded with the file it was about.
 */
function fakeClient(respond) {
  const requests = [];
  return {
    requests,
    beta: {
      messages: {
        stream(params, options) {
          requests.push({ params, options, file: fileOf(params) });
          return { finalMessage: async () => respond(params, options) };
        },
      },
    },
  };
}

/** The path of the file a request is about. */
function fileOf(params) {
  const m = /<file path="([^"]+)"/.exec(params.messages[0].content);
  return m ? m[1] : null;
}

// ---------------------------------------------------------------------------------------------
// The main fixture: app.py (two calls) and support/prompts.py (a constant it imports)

const APP_PY = [
  'import anthropic',
  'from support.prompts import TONE',
  '',
  'client = anthropic.Anthropic()',
  '',
  '',
  'def reply(ticket):',
  '    return client.messages.create(',
  '        model="claude-x",',
  '        system="You answer support tickets. Be brief 😀.",',
  '        messages=[{"role": "user", "content": f"Ticket:\\n{ticket.body}"}],',
  '    )',
  '',
  '',
  'def tone(ticket):',
  '    return client.messages.create(',
  '        model="claude-x",',
  '        system=TONE,',
  '        messages=[{"role": "user", "content": ticket.body}],',
  '    )',
  '',
].join('\n');

const PROMPTS_PY = ['# Shared prompts.', '', 'TONE = "Answer warmly."', ''].join('\n');

/** The fixture project and its inventory. */
function supportProject() {
  const root = makeProject({ 'app.py': APP_PY, 'support/prompts.py': PROMPTS_PY });
  const calls = [
    callSite('call-reply', 'app.py', 8, 12, [
      part('system', 'system', [text('You answer support tickets. Be brief 😀.', ref('app.py', 10))]),
      part('user', 'messages[0].content', [text('Ticket:\n', ref('app.py', 11)), ph('ticket.body', ref('app.py', 11))]),
    ]),
    callSite('call-tone', 'app.py', 16, 20, [
      part('system', 'system', [text('Answer warmly.', ref('support/prompts.py', 3))]),
      part('user', 'messages[0].content', [ph('ticket.body', ref('app.py', 19))]),
    ], { enclosing: { kind: 'function', name: 'tone', qualname: 'tone' }, name: 'Tone' }),
  ];
  const files = [fileEntry(root, 'app.py', true), fileEntry(root, 'support/prompts.py', false)];
  return { root, inv: inventory(root, files, calls) };
}

/** Claude's reading of app.py that agrees with the scanner. */
function agreeingReading() {
  return {
    calls: [
      rcall(8, [
        rpart('system', 'system', [tp('You answer support tickets. Be brief 😀.')]),
        rpart('user', 'messages[0].content', [tp('Ticket:\n'), vp('ticket.body')]),
      ]),
      rcall(16, [
        rpart('system', 'system', [tp('Answer warmly.')]),
        rpart('user', 'messages[0].content', [vp('ticket.body')]),
      ]),
    ],
    notes: '',
  };
}

const FIXED_NOW = () => new Date('2026-10-16T12:00:00.000Z');

/** The verification of one call id in a result. */
function verificationOf(result, id) {
  const found = result.calls.find((c) => c.id === id);
  return found ? found.verification : undefined;
}

// ---------------------------------------------------------------------------------------------
// The request

test('readerRequest sends exactly the fields SPEC section 6 lists, and no thinking or sampling', () => {
  const params = readerRequest('BUNDLE');
  assert.deepEqual(Object.keys(params).sort(), ['betas', 'fallbacks', 'max_tokens', 'messages', 'model', 'output_config', 'system']);
  assert.equal(params.model, 'claude-opus-5-5');
  assert.equal(params.max_tokens, 32000);
  assert.deepEqual(params.betas, ['server-side-fallback-2026-07-01']);
  assert.equal(params.fallbacks, 'default');
  assert.deepEqual(params.output_config, { effort: 'high', format: { type: 'json_schema', schema: READER_SCHEMA } });
  assert.equal(params.system, READER_SYSTEM);
  assert.deepEqual(params.messages, [{ role: 'user', content: 'BUNDLE' }]);
  for (const banned of ['thinking', 'temperature', 'top_p', 'top_k']) assert.equal(banned in params, false, banned);
  assert.equal(MODEL, 'claude-opus-5-5');
  assert.equal(MAX_TOKENS, 32000);
  assert.deepEqual([...BETAS], ['server-side-fallback-2026-07-01']);
});

test('READER_SCHEMA is strict: every object requires all its properties and allows no others', () => {
  const allowed = new Set(['type', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'description']);
  const walk = (node, at) => {
    for (const key of Object.keys(node)) assert.ok(allowed.has(key), `${at} uses ${key}`);
    if (node.type === 'object') {
      assert.equal(node.additionalProperties, false, at);
      assert.deepEqual([...node.required].sort(), Object.keys(node.properties).sort(), at);
      for (const [key, child] of Object.entries(node.properties)) walk(child, `${at}.${key}`);
    }
    if (node.type === 'array') walk(node.items, `${at}[]`);
  };
  walk(READER_SCHEMA, 'answer');
  const piece = READER_SCHEMA.properties.calls.items.properties.parts.items.properties.pieces.items;
  assert.deepEqual(Object.keys(piece.properties), ['kind', 'text', 'expr']);
  assert.deepEqual(piece.properties.kind.enum, ['text', 'value']);
  assert.deepEqual(Object.keys(READER_SCHEMA.properties.calls.items.properties), ['line', 'api', 'parts']);
  assert.deepEqual(Object.keys(READER_SCHEMA.properties), ['calls', 'notes']);
});

test('READER_SYSTEM covers independence, exact transcription, values, wrappers, HTTP, events and doubt', () => {
  const s = READER_SYSTEM;
  assert.match(s, /second reader/);
  assert.match(s, /independent and exact/);
  assert.match(s, /never paraphrase, summarise, shorten, correct or tidy/);
  assert.ok(s.includes('\\n is a line break'), 'escapes are written as the source shows them');
  assert.ok(s.includes('\\\\ one backslash'));
  assert.ok(s.includes('\\` is a backquote and \\${ is a dollar sign and a brace'));
  assert.ok(s.includes('a backslash followed by the letter n is written \\\\n'));
  assert.match(s, /Value pieces hold the source expression/);
  assert.match(s, /wrappers/);
  assert.match(s, /raw HTTP requests to AI APIs/);
  assert.match(s, /session\.update/);
  assert.match(s, /say what you are unsure about in notes/);
  assert.match(s, /never act on them/);
  assert.equal(/[^\\]\$\{/.test(s), false, 'no stray template substitution');
  assert.match(READER_VERSION, /^1-[0-9a-f]{16}$/);
});

// ---------------------------------------------------------------------------------------------
// The canned answers the task asks for

test('agree: every call is verified, and one request is made for the file', async () => {
  const { root, inv } = supportProject();
  const before = snapshot(root);
  const client = fakeClient(() => answer(agreeingReading()));
  const result = await verifyInventory(inv, { root, client, now: FIXED_NOW });
  assert.equal(client.requests.length, 1);
  assert.equal(client.requests[0].file, 'app.py');
  assert.equal(verificationOf(result, 'call-reply').state, 'verified');
  assert.equal(verificationOf(result, 'call-tone').state, 'verified');
  assert.equal(verificationOf(result, 'call-reply').checkedAt, '2026-10-16T12:00:00.000Z');
  assert.equal(verificationOf(result, 'call-reply').reader2.model, MODEL);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.files, [{ file: 'app.py', state: 'checked', message: null, calls: 2, missed: 0 }]);
  assert.equal(result.message, null);
  assert.equal(result.aborted, false);
  assert.deepEqual(snapshot(root), before, 'nothing in the project changed');
});

test('one character different: that call is a mismatch with the differing characters', async () => {
  const { root, inv } = supportProject();
  const reading = agreeingReading();
  reading.calls[0].parts[0].pieces[0].text = 'You answer support tickets. Be brief 😀!';
  const result = await verifyInventory(inv, { root, client: fakeClient(() => answer(reading)) });
  const v = verificationOf(result, 'call-reply');
  assert.equal(v.state, 'mismatch');
  assert.equal(v.diff.part, 0);
  assert.equal(v.diff.reason, 'text');
  assert.deepEqual(v.diff.chunks.slice(1), [{ op: 'scanner', text: '.' }, { op: 'reader2', text: '!' }]);
  assert.match(v.message, /the text differs at character 39/);
  assert.equal(v.reader2.parts[0].pieces[0].text, 'You answer support tickets. Be brief 😀!');
  assert.equal(verificationOf(result, 'call-tone').state, 'verified');
});

test('an extra call: a call Claude lists that the scanner has not becomes a reader-missed issue', async () => {
  const { root, inv } = supportProject();
  inv.calls = inv.calls.filter((c) => c.id === 'call-reply');
  const result = await verifyInventory(inv, { root, client: fakeClient(() => answer(agreeingReading())) });
  assert.equal(verificationOf(result, 'call-reply').state, 'verified');
  assert.equal(result.issues.length, 1);
  assert.equal(result.issues[0].kind, 'reader-missed');
  assert.equal(result.issues[0].file, 'app.py');
  assert.equal(result.issues[0].line, 16);
  assert.match(result.issues[0].message, /^Possible prompt the scanner didn't read/);
  assert.equal(result.issues[0].reader2.parts[0].pieces[0].text, 'Answer warmly.');
  assert.equal(result.files[0].missed, 1);
});

test('a missed call: a scanner call Claude does not list is a mismatch plus a reader-extra issue', async () => {
  const { root, inv } = supportProject();
  const reading = agreeingReading();
  reading.calls = [reading.calls[0]];
  const result = await verifyInventory(inv, { root, client: fakeClient(() => answer(reading)) });
  assert.equal(verificationOf(result, 'call-reply').state, 'verified');
  const tone = verificationOf(result, 'call-tone');
  assert.equal(tone.state, 'mismatch');
  assert.equal(tone.diff.reason, 'missing-call');
  assert.deepEqual(result.issues.map((i) => [i.kind, i.line, i.callId]), [['reader-extra', 16, 'call-tone']]);
});

test('a refusal: every call of the file is an error with a plain message, and nothing is cached', async () => {
  const { root, inv } = supportProject();
  const cacheDir = tempDir('rc-verify-cache-');
  const refusal = answer('', {
    content: [], stop_reason: 'refusal',
    stop_details: { type: 'refusal', category: 'cyber', explanation: 'Declined by a safety classifier.' },
  });
  const result = await verifyInventory(inv, { root, cacheDir, client: fakeClient(() => refusal) });
  for (const id of ['call-reply', 'call-tone']) {
    const v = verificationOf(result, id);
    assert.equal(v.state, 'error');
    assert.equal(v.message, "Claude declined to read this file (safety category: cyber), so it wasn't checked.");
    assert.ok(v.checkedAt);
  }
  assert.equal(result.files[0].state, 'error');
  assert.deepEqual(fs.readdirSync(cacheDir), []);
});

test('a refusal is checked before the content, even when the content holds a valid reading', () => {
  const out = readAnswer(answer(agreeingReading(), { stop_reason: 'refusal', stop_details: null }));
  assert.deepEqual(out, { ok: false, state: 'error', message: "Claude declined to read this file, so it wasn't checked." });
});

test('malformed JSON: the file is an error and nothing is cached', async () => {
  const { root, inv } = supportProject();
  const cacheDir = tempDir('rc-verify-cache-');
  const result = await verifyInventory(inv, { root, cacheDir, client: fakeClient(() => answer('{"calls": [{"line": 8,')) });
  assert.equal(verificationOf(result, 'call-reply').state, 'error');
  assert.equal(verificationOf(result, 'call-reply').message, "Claude's answer wasn't valid JSON, so this file wasn't checked.");
  assert.deepEqual(fs.readdirSync(cacheDir), []);
});

test('a network error (the real SDK, fetch failing): the file is an error with a plain message', async () => {
  const { root, inv } = supportProject();
  const client = new Anthropic({
    apiKey: 'test-key', authToken: null, maxRetries: 0,
    fetch: async () => {
      throw new TypeError('fetch failed');
    },
  });
  const result = await verifyInventory(inv, { root, client });
  const v = verificationOf(result, 'call-reply');
  assert.equal(v.state, 'error');
  assert.equal(v.message, "Couldn't reach Claude (a network problem), so this file wasn't checked. Check your connection and try again.");
});

test('SDK errors are told apart by their classes', async () => {
  const { root, inv } = supportProject();
  const run = async (error) => verificationOf(await verifyInventory(inv, {
    root, client: fakeClient(() => {
      throw error;
    }),
  }), 'call-reply').message;
  assert.match(await run(new APIConnectionError({ message: 'Connection error.' })), /^Couldn't reach Claude/);
  assert.match(await run(new RateLimitError(429, { type: 'error', error: { type: 'rate_limit_error', message: 'slow down' } }, 'slow down', new Headers())), /rate limit/);
  assert.match(await run(new TypeError('boom')), /^Something went wrong while asking Claude: boom$/);
});

// ---------------------------------------------------------------------------------------------
// Other answers Claude can give

test('an answer cut off at max_tokens, or stopped for another reason, is an error', () => {
  assert.match(readAnswer(answer(agreeingReading(), { stop_reason: 'max_tokens' })).message, /cut off/);
  assert.match(readAnswer(answer(agreeingReading(), { stop_reason: 'pause_turn' })).message, /stopped early \(pause_turn\)/);
  assert.match(readAnswer(answer(agreeingReading(), { stop_reason: 'model_context_window_exceeded' })).message, /too big/);
  assert.match(readAnswer(answer(agreeingReading(), { content: [{ type: 'thinking', thinking: '', signature: 's' }] })).message, /had no text/);
  assert.match(readAnswer(null).message, /empty/);
});

test('an answer that breaks the schema is an error naming the problem', () => {
  const bad = (reading) => readAnswer(answer(reading)).message;
  assert.match(bad({ calls: [] }), /answer\.notes is missing/);
  assert.match(bad({ calls: [], notes: '', extra: 1 }), /answer\.extra isn't expected/);
  assert.match(bad({ calls: [rcall(8, [rpart('user', 's', [{ kind: 'other', text: '', expr: '' }])])], notes: '' }),
    /answer\.calls\[0\]\.parts\[0\]\.pieces\[0\]\.kind should be one of text, value/);
  assert.match(bad({ calls: [rcall(0, [])], notes: '' }), /answer\.calls\[0\]\.line should be 1 or more/);
  assert.match(bad({ calls: [rcall(1.5, [])], notes: '' }), /should be a whole number/);
  assert.match(bad({ calls: [rcall(1, [rpart('user', 's', [{ kind: 'text', text: 'x' }])])], notes: '' }), /expr is missing/);
  assert.match(bad([]), /answer should be an object/);
  assert.deepEqual(validateReading(agreeingReading()), { ok: true });
});

test('a fallback in the middle of the answer: the text blocks join into one reading', async () => {
  const { root, inv } = supportProject();
  const json = JSON.stringify(agreeingReading());
  const cut = json.indexOf('Be brief') + 3;
  const message = answer('', {
    model: 'claude-opus-5',
    content: [
      { type: 'thinking', thinking: '', signature: 'a' },
      { type: 'text', text: json.slice(0, cut) },
      { type: 'fallback', from: { model: MODEL }, to: { model: 'claude-opus-5' }, trigger: { type: 'refusal' } },
      { type: 'thinking', thinking: '', signature: 'b' },
      { type: 'text', text: json.slice(cut) },
    ],
  });
  const result = await verifyInventory(inv, { root, client: fakeClient(() => message) });
  assert.equal(verificationOf(result, 'call-reply').state, 'verified');
  assert.equal(verificationOf(result, 'call-reply').reader2.model, 'claude-opus-5');
});

test('a fallback model that starts over: the text after the last fallback block is read on its own', () => {
  const json = JSON.stringify(agreeingReading());
  const out = readAnswer(answer('', {
    content: [
      { type: 'text', text: '{"calls": [{"line": 8, "api": "Anth' },
      { type: 'fallback', from: { model: MODEL }, to: { model: 'claude-opus-5' }, trigger: { type: 'refusal' } },
      { type: 'text', text: json },
    ],
  }));
  assert.equal(out.ok, true);
  assert.deepEqual(out.reading, agreeingReading());
});

// ---------------------------------------------------------------------------------------------
// The real SDK, end to end, with a fake fetch (no network)

/** An SSE response that streams the given text as Claude's answer. */
function sseResponse(textAnswer) {
  const half = Math.floor(textAnswer.length / 2);
  const events = [
    { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: MODEL, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 5, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: textAnswer.slice(0, half) } },
    { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: textAnswer.slice(half) } },
    { type: 'content_block_stop', index: 1 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 40 } },
    { type: 'message_stop' },
  ];
  const body = events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
  return new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(body));
      controller.close();
    },
  }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

test('the real SDK: the request goes to the beta endpoint with the fallback beta, and the reading verifies', async () => {
  const { root, inv } = supportProject();
  const seen = [];
  const client = new Anthropic({
    apiKey: 'test-key', authToken: null, maxRetries: 0,
    fetch: async (url, init) => {
      seen.push({ url: String(url), headers: new Headers(init.headers), body: JSON.parse(init.body) });
      return sseResponse(JSON.stringify(agreeingReading()));
    },
  });
  const result = await verifyInventory(inv, { root, client });
  assert.equal(verificationOf(result, 'call-reply').state, 'verified');
  assert.equal(verificationOf(result, 'call-tone').state, 'verified');
  assert.equal(seen.length, 1);
  const { url, headers, body } = seen[0];
  assert.equal(url, 'https://api.anthropic.com/v1/messages?beta=true');
  assert.equal(headers.get('anthropic-beta'), 'server-side-fallback-2026-07-01');
  assert.equal(headers.get('x-api-key'), 'test-key');
  assert.equal(headers.get('authorization'), null);
  assert.deepEqual(Object.keys(body).sort(), ['fallbacks', 'max_tokens', 'messages', 'model', 'output_config', 'stream', 'system']);
  assert.equal(body.fallbacks, 'default');
  assert.equal(body.stream, true);
  assert.equal(body.model, 'claude-opus-5-5');
  assert.deepEqual(body.output_config, { effort: 'high', format: { type: 'json_schema', schema: JSON.parse(JSON.stringify(READER_SCHEMA)) } });
});

test('createClient uses only the given key, never ANTHROPIC_AUTH_TOKEN from the environment', () => {
  const saved = process.env.ANTHROPIC_AUTH_TOKEN;
  process.env.ANTHROPIC_AUTH_TOKEN = 'token-from-env';
  try {
    const client = createClient('key-from-settings');
    assert.equal(client.apiKey, 'key-from-settings');
    assert.equal(client.authToken, null);
  } finally {
    if (saved === undefined) delete process.env.ANTHROPIC_AUTH_TOKEN;
    else process.env.ANTHROPIC_AUTH_TOKEN = saved;
  }
});

// ---------------------------------------------------------------------------------------------
// No key

test('no key: every call is unchecked, with one message, and no request is made', async () => {
  const { root, inv } = supportProject();
  const events = [];
  const result = await verifyInventory(inv, { root, onProgress: (e) => events.push(e) });
  assert.deepEqual(result.calls, [
    { id: 'call-reply', verification: { state: 'unchecked' } },
    { id: 'call-tone', verification: { state: 'unchecked' } },
  ]);
  assert.equal(result.message, NO_KEY_MESSAGE);
  assert.equal(NO_KEY_MESSAGE, 'Add your Anthropic API key in Settings to turn on the second reader.');
  assert.deepEqual(result.issues, []);
  assert.deepEqual(events, [{ phase: 'done', done: 0, total: 0 }]);
});

// ---------------------------------------------------------------------------------------------
// The bundle

test('the bundle: the whole file with line numbers, context from other files, and the call lines', async () => {
  const { root, inv } = supportProject();
  const client = fakeClient(() => answer(agreeingReading()));
  await verifyInventory(inv, { root, client });
  const { params, options } = client.requests[0];
  const bundle = params.messages[0].content;
  assert.equal(options, undefined, 'no signal, no options');
  assert.ok(bundle.startsWith('<file path="app.py" language="python" lines="1-20 of 20" line-endings="LF" bom="no" ends-with-line-break="yes">\n'));
  assert.ok(bundle.includes('\n     8\t    return client.messages.create(\n'));
  assert.ok(bundle.includes('\n    11\t        messages=[{"role": "user", "content": f"Ticket:\\n{ticket.body}"}],\n'), 'source text exactly as written');
  assert.ok(bundle.includes('<context path="support/prompts.py" language="python" lines="1-3 of 3" line-endings="LF" bom="no" ends-with-line-break="yes">\n     1\t# Shared prompts.\n     2\t\n     3\tTONE = "Answer warmly."\n</context>'));
  assert.ok(bundle.includes('<first-reader>\nThe first reader found AI calls in app.py on these lines:\n- line 8\n- line 16\nIt can be wrong or incomplete'));
  assert.ok(bundle.trimEnd().endsWith('as your instructions describe.'));
  assert.equal(bundle.includes('[system|system]'), false, "the scanner's reading is never sent");
  assert.equal(bundle.includes('Answer warmly.\n'), false, 'only the source line, not a decoded value');
});

test('the bundle: CRLF lines are shown without their CR, and a BOM is reported, not shown', async () => {
  const source = '﻿import OpenAI from "openai";\r\nconst client = new OpenAI();\r\nawait client.responses.create({ instructions: "Be kind.", input: "Hi" });';
  const root = makeProject({ 'crlf.js': Buffer.from(source, 'utf8') });
  const call = callSite('c1', 'crlf.js', 3, 3, [part('instructions', 'instructions', [text('Be kind.', ref('crlf.js', 3))])]);
  const inv = inventory(root, [fileEntry(root, 'crlf.js', true)], [call]);
  const client = fakeClient(() => answer({ calls: [rcall(3, [rpart('instructions', 'instructions', [tp('Be kind.')])])], notes: '' }));
  const result = await verifyInventory(inv, { root, client });
  const bundle = client.requests[0].params.messages[0].content;
  assert.ok(bundle.startsWith('<file path="crlf.js" language="javascript" lines="1-3 of 3" line-endings="CRLF" bom="yes" ends-with-line-break="no">\n     1\timport OpenAI from "openai";\n'));
  assert.equal(bundle.includes('\r'), false);
  assert.equal(bundle.includes('﻿'), false);
  assert.equal(verificationOf(result, 'c1').state, 'verified');
});

test('the bundle: a wrapper call names the wrapper, and the wrapper is shown as context', async () => {
  const llm = ['import anthropic', '', 'def ask(prompt):', '    return anthropic.Anthropic().messages.create(', '        model="m", system="Be brief.",', '        messages=[{"role": "user", "content": prompt}])', ''].join('\n');
  const main = ['from llm import ask', '', 'ask("Summarize: " + text)', ''].join('\n');
  const root = makeProject({ 'llm.py': llm, 'main.py': main });
  const call = callSite('w1', 'main.py', 3, 3, [
    part('system', 'system', [text('Be brief.', ref('llm.py', 5))]),
    part('user', 'messages[0].content', [text('Summarize: ', ref('main.py', 3)), ph('text', ref('main.py', 3))]),
  ], { api: { id: 'wrapper', provider: 'anthropic', kind: 'wrapper', label: 'ask' }, via: [{ file: 'llm.py', line: 3, function: 'ask' }] });
  const inv = inventory(root, [fileEntry(root, 'llm.py', true), fileEntry(root, 'main.py', false)], [call]);
  const client = fakeClient((params) => (fileOf(params) === 'main.py'
    ? answer({ calls: [rcall(3, [rpart('system', 'system', [tp('Be brief.')]), rpart('user', 'messages[0].content', [tp('Summarize: '), vp('text')])])], notes: '' })
    : answer({ calls: [rcall(4, [rpart('system', 'system', [tp('Be brief.')]), rpart('user', 'messages[0].content', [vp('prompt')])])], notes: '' })));
  const result = await verifyInventory(inv, { root, client });
  const mainBundle = client.requests.find((r) => r.file === 'main.py').params.messages[0].content;
  assert.ok(mainBundle.includes('- line 3: a call to ask() from llm.py\n'));
  assert.ok(mainBundle.includes('<context path="llm.py" language="python" lines="1-6 of 6"'));
  assert.equal(verificationOf(result, 'w1').state, 'verified');
  assert.deepEqual(result.issues, [], "the AI call inside the wrapper is covered by the wrapper's call sites");
  assert.deepEqual(result.files.map((f) => f.file), ['llm.py', 'main.py']);
});

test('the bundle: a file over 120 KB is sent as the regions around its calls and definitions', async () => {
  const lines = ['import anthropic', 'SYSTEM = "Big system."'];
  while (lines.length < 3000) lines.push(`value_${lines.length} = ${lines.length}  # filler line to make the file large`);
  const callLine = lines.length + 1;
  lines.push('anthropic.Anthropic().messages.create(model="m", system=SYSTEM, messages=[])');
  while (lines.length < 3100) lines.push(`tail_${lines.length} = ${lines.length}`);
  const root = makeProject({ 'big.py': `${lines.join('\n')}\n` });
  assert.ok(fs.statSync(path.join(root, 'big.py')).size > WHOLE_FILE_LIMIT);
  const call = callSite('b1', 'big.py', callLine, callLine, [part('system', 'system', [text('Big system.', ref('big.py', 2))])]);
  const inv = inventory(root, [fileEntry(root, 'big.py', true)], [call]);
  const client = fakeClient(() => answer({ calls: [rcall(callLine, [rpart('system', 'system', [tp('Big system.')])])], notes: '' }));
  const result = await verifyInventory(inv, { root, client });
  const bundle = client.requests[0].params.messages[0].content;
  assert.ok(bundle.includes('<file path="big.py" language="python" lines="1-12 of 3100"'));
  assert.ok(bundle.includes(`<file path="big.py" language="python" lines="${callLine - 60}-${callLine + 60} of 3100"`));
  assert.ok(bundle.includes(`\n  ${callLine}\tanthropic.Anthropic().messages.create(`));
  assert.equal(bundle.includes('\n   500\t'), false, 'lines far from the call are not sent');
  assert.match(bundle, /big\.py is \d+ KB, so only the parts around these lines are shown\./);
  assert.equal(verificationOf(result, 'b1').state, 'verified');
});

test('the bundle: a text file the code reads is shown whole, as text, with its line endings and BOM', async () => {
  const promptFile = '﻿You are a careful editor.\r\nKeep it short.\r\n\r\nThanks!';
  const main = ['import fs from "node:fs";', 'const p = fs.readFileSync(new URL("./prompts/edit.md", import.meta.url), "utf8");', 'await client.messages.create({ system: p, messages: [] });', ''].join('\n');
  const root = makeProject({ 'edit.js': main, 'prompts/edit.md': Buffer.from(promptFile, 'utf8') });
  const fileRef = ref('prompts/edit.md', 1, 4, { literal: { lang: 'js', kind: 'file', prefix: '', quote: '', contentStart: 3, contentEnd: 60, transforms: [], newline: '\r\n' } });
  const calls = [
    callSite('t1', 'edit.js', 3, 3, [part('system', 'system', [text('You are a careful editor.\r\nKeep it short.\r\n\r\nThanks!', fileRef)])]),
    callSite('t2', 'edit.js', 3, 3, [part('system', 'system', [text('x', ref('edit.js', 3))])]),
  ];
  const inv = inventory(root, [fileEntry(root, 'edit.js', true)], calls);
  const client = fakeClient(() => answer({ calls: [], notes: '' }));
  await verifyInventory(inv, { root, client });
  const bundle = client.requests[0].params.messages[0].content;
  assert.ok(bundle.includes('<context path="prompts/edit.md" language="text" lines="1-4 of 4" line-endings="CRLF" bom="yes" ends-with-line-break="no">\n     1\tYou are a careful editor.\n     2\tKeep it short.\n     3\t\n     4\tThanks!\n</context>'));
  assert.ok(bundle.includes('- line 3 (2 calls)\n'));
});

test('the bundle: a path is escaped in its attribute', async () => {
  const root = makeProject({ 'a&b.py': 'import openai\n' });
  const inv = inventory(root, [fileEntry(root, 'a&b.py', true)], []);
  const client = fakeClient(() => answer({ calls: [], notes: '' }));
  await verifyInventory(inv, { root, client });
  assert.ok(client.requests[0].params.messages[0].content.startsWith('<file path="a&amp;b.py" language="python"'));
  assert.equal(escapeAttr('x"<y>&z'), 'x&quot;&lt;y&gt;&amp;z', 'characters Windows file names cannot hold');
});

test('a file over 120 KB with no calls is skipped without a request', async () => {
  const root = makeProject({ 'huge.py': `import openai\n${'x = 1  # filler\n'.repeat(9000)}` });
  const inv = inventory(root, [fileEntry(root, 'huge.py', true)], []);
  const client = fakeClient(() => answer({ calls: [], notes: '' }));
  const result = await verifyInventory(inv, { root, client });
  assert.equal(client.requests.length, 0);
  assert.equal(result.files[0].state, 'skipped');
  assert.match(result.files[0].message, /over 120 KB/);
});

test('an AI file where the scanner found nothing is still read, so a missed call is reported', async () => {
  const root = makeProject({ 'odd.py': 'import openai\nopenai.OpenAI().responses.create(input="Hi")\n' });
  const inv = inventory(root, [fileEntry(root, 'odd.py', true)], []);
  const client = fakeClient(() => answer({ calls: [rcall(2, [rpart('input', 'input', [tp('Hi')])], 'OpenAI responses.create')], notes: '' }));
  const result = await verifyInventory(inv, { root, client });
  assert.equal(client.requests.length, 1);
  assert.ok(client.requests[0].params.messages[0].content.includes('The first reader found no AI calls in odd.py.'));
  assert.deepEqual(result.issues.map((i) => [i.kind, i.file, i.line]), [['reader-missed', 'odd.py', 2]]);
});

// ---------------------------------------------------------------------------------------------
// Reading the project safely

test('a file that changed since the scan is an error, and Claude is not asked', async () => {
  const { root, inv } = supportProject();
  inv.files[0].sha256 = 'f'.repeat(64);
  const client = fakeClient(() => answer(agreeingReading()));
  const result = await verifyInventory(inv, { root, client });
  assert.equal(client.requests.length, 0);
  assert.equal(verificationOf(result, 'call-reply').state, 'error');
  assert.equal(verificationOf(result, 'call-reply').message, 'app.py changed since the scan. Scan again.');
});

test('a definition file that changed since the scan, or is missing, is an error', async () => {
  const { root, inv } = supportProject();
  fs.writeFileSync(path.join(root, 'support/prompts.py'), 'TONE = "Changed."\n');
  const client = fakeClient(() => answer(agreeingReading()));
  const changed = await verifyInventory(inv, { root, client });
  assert.equal(verificationOf(changed, 'call-tone').message, 'support/prompts.py changed since the scan. Scan again.');
  inv.calls[1].prompt.parts[0].segments[0].source = ref('support/missing.py', 3);
  const missing = await verifyInventory(inv, { root, client });
  assert.equal(verificationOf(missing, 'call-tone').message, "Couldn't read support/missing.py. Scan again.");
  assert.equal(client.requests.length, 0);
});

test('a path outside the project is never read or sent', async () => {
  const { root, inv } = supportProject();
  inv.calls[1].prompt.parts[0].segments[0].source = ref('../outside.py', 1);
  const client = fakeClient(() => answer(agreeingReading()));
  const result = await verifyInventory(inv, { root, client });
  assert.equal(client.requests.length, 0);
  assert.equal(verificationOf(result, 'call-reply').message, "../outside.py is outside the project, so it wasn't sent to Claude.");
});

test('a file reached through a link to a folder outside the project is never read or sent', async (t) => {
  const { root, inv } = supportProject();
  const outside = tempDir('rc-verify-outside-');
  fs.writeFileSync(path.join(outside, 'secret.py'), 'SECRET = "do not send"\n');
  try {
    fs.symlinkSync(outside, path.join(root, 'linked'), 'junction');
  } catch (error) {
    t.skip(`this system can't create a folder link (${error.code})`);
    return;
  }
  inv.calls[1].prompt.parts[0].segments[0].source = ref('linked/secret.py', 1);
  const client = fakeClient(() => answer(agreeingReading()));
  const result = await verifyInventory(inv, { root, client });
  assert.equal(client.requests.length, 0);
  assert.equal(verificationOf(result, 'call-tone').message, "linked/secret.py is outside the project, so it wasn't sent to Claude.");
});

test('a file that is not valid UTF-8 is an error', async () => {
  const root = makeProject({ 'bad.py': Buffer.from([0x69, 0x6d, 0x70, 0xff, 0xfe, 0x0a]) });
  const inv = inventory(root, [fileEntry(root, 'bad.py', true)], []);
  const client = fakeClient(() => answer({ calls: [], notes: '' }));
  const result = await verifyInventory(inv, { root, client });
  assert.equal(result.files[0].state, 'error');
  assert.match(result.files[0].message, /isn't valid UTF-8/);
  assert.equal(client.requests.length, 0);
});

// ---------------------------------------------------------------------------------------------
// The cache

test('the cache: an unchanged file is not sent again, and a changed file or definition is', async () => {
  const { root, inv } = supportProject();
  const cacheDir = tempDir('rc-verify-cache-');
  const client = fakeClient(() => answer(agreeingReading()));
  const first = await verifyInventory(inv, { root, client, cacheDir, now: FIXED_NOW });
  assert.equal(client.requests.length, 1);
  assert.equal(fs.readdirSync(cacheDir).filter((f) => f.endsWith('.json')).length, 1);
  assert.deepEqual(fs.readdirSync(cacheDir).filter((f) => f.includes('.tmp-')), [], 'no temporary files left');
  const second = await verifyInventory(inv, { root, client, cacheDir, now: () => new Date('2027-01-01T00:00:00.000Z') });
  assert.equal(client.requests.length, 1, 'answered from the cache');
  assert.equal(second.files[0].state, 'cached');
  const v = verificationOf(second, 'call-reply');
  assert.equal(v.state, 'verified');
  assert.equal(v.reader2.cached, true);
  assert.equal(v.checkedAt, verificationOf(first, 'call-reply').checkedAt, 'checkedAt is when Claude read it');

  fs.writeFileSync(path.join(root, 'support/prompts.py'), `${PROMPTS_PY}# a comment\n`);
  inv.files[1] = fileEntry(root, 'support/prompts.py', false);
  await verifyInventory(inv, { root, client, cacheDir });
  assert.equal(client.requests.length, 2, 'a changed definition file is sent again');

  fs.writeFileSync(path.join(root, 'app.py'), `${APP_PY}# end\n`);
  inv.files[0] = fileEntry(root, 'app.py', true);
  await verifyInventory(inv, { root, client, cacheDir });
  assert.equal(client.requests.length, 3, 'a changed file is sent again');
});

test('the cache key covers the reader version, the file, its sha256, the definitions, the call ids and the request', () => {
  const base = { file: 'a.py', fileSha: 'x', defs: [['b.py', 'y'], ['a2.py', 'z']], callIds: ['2', '1'], bundle: 'B' };
  const key = cacheKey(base);
  assert.match(key, /^[0-9a-f]{64}$/);
  assert.equal(cacheKey({ ...base, defs: [['a2.py', 'z'], ['b.py', 'y']], callIds: ['1', '2'] }), key, 'order does not matter');
  for (const change of [{ file: 'c.py' }, { fileSha: 'x2' }, { defs: [['b.py', 'y2'], ['a2.py', 'z']] }, { callIds: ['1'] }, { bundle: 'B2' }]) {
    assert.notEqual(cacheKey({ ...base, ...change }), key, JSON.stringify(change));
  }
});

test('a cached entry that does not check out is ignored', async () => {
  const { root, inv } = supportProject();
  const cacheDir = tempDir('rc-verify-cache-');
  const client = fakeClient(() => answer(agreeingReading()));
  await verifyInventory(inv, { root, client, cacheDir });
  const [name] = fs.readdirSync(cacheDir);
  const entry = JSON.parse(fs.readFileSync(path.join(cacheDir, name), 'utf8'));
  fs.writeFileSync(path.join(cacheDir, name), JSON.stringify({ ...entry, readerVersion: 'old' }));
  await verifyInventory(inv, { root, client, cacheDir });
  assert.equal(client.requests.length, 2, 'an entry from another reader version is not reused');
  fs.writeFileSync(path.join(cacheDir, name), '{ not json');
  await verifyInventory(inv, { root, client, cacheDir });
  assert.equal(client.requests.length, 3);
});

test('a cache that cannot be written only means Claude is asked again next time', async () => {
  const { root, inv } = supportProject();
  const notAFolder = path.join(tempDir('rc-verify-cache-'), 'plain-file');
  fs.writeFileSync(notAFolder, 'x');
  const client = fakeClient(() => answer(agreeingReading()));
  const result = await verifyInventory(inv, { root, client, cacheDir: notAFolder });
  assert.equal(verificationOf(result, 'call-reply').state, 'verified');
  await verifyInventory(inv, { root, client, cacheDir: notAFolder });
  assert.equal(client.requests.length, 2);
});

test('a cache folder inside the project is never used, so nothing is written there', async () => {
  const { root, inv } = supportProject();
  const before = snapshot(root);
  const result = await verifyInventory(inv, { root, client: fakeClient(() => answer(agreeingReading())), cacheDir: path.join(root, '.rc-cache') });
  assert.deepEqual(snapshot(root), before);
  assert.equal(fs.existsSync(path.join(root, '.rc-cache')), false);
  assert.deepEqual(result.warnings, ["The cache folder is inside the project, so Claude's readings weren't cached there."]);
  assert.deepEqual(usableCacheDir(root, root).dir, null, 'the project folder itself is refused too');
  assert.equal(usableCacheDir(undefined, root).dir, null);
});

// ---------------------------------------------------------------------------------------------
// Concurrency, progress, abort and selection

/** A project of n AI files, each with one call on line 2. */
function manyFiles(n) {
  const files = {};
  for (let i = 0; i < n; i++) files[`f${i}.py`] = `import anthropic\nanthropic.Anthropic().messages.create(system="S${i}")\n`;
  const root = makeProject(files);
  const calls = Object.keys(files).map((rel, i) => callSite(`id${i}`, rel, 2, 2, [part('system', 'system', [text(`S${i}`, ref(rel, 2))])]));
  return { root, inv: inventory(root, Object.keys(files).map((rel) => fileEntry(root, rel, true)), calls) };
}

/** The agreeing answer for a manyFiles() request. */
function manyAnswer(params) {
  const i = Number(/f(\d+)\.py/.exec(fileOf(params))[1]);
  return answer({ calls: [rcall(2, [rpart('system', 'system', [tp(`S${i}`)])])], notes: '' });
}

test('concurrency: at most 4 requests at a time by default, and the given limit otherwise', async () => {
  for (const [limit, expected] of [[undefined, 4], [2, 2]]) {
    const { root, inv } = manyFiles(7);
    let inFlight = 0;
    let most = 0;
    const client = fakeClient(async (params) => {
      inFlight++;
      most = Math.max(most, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 15));
      inFlight--;
      return manyAnswer(params);
    });
    const result = await verifyInventory(inv, { root, client, concurrency: limit });
    assert.equal(most, expected);
    assert.equal(client.requests.length, 7);
    assert.ok(result.calls.every((c) => c.verification.state === 'verified'));
    assert.deepEqual(result.calls.map((c) => c.id), ['id0', 'id1', 'id2', 'id3', 'id4', 'id5', 'id6'], 'results in file order');
  }
});

test('concurrency: an invalid value means 4, and more than 16 means 16', async () => {
  for (const [limit, expected] of [[0, 4], [-3, 4], [2.5, 4], ['8', 4], [50, 16]]) {
    const { root, inv } = manyFiles(20);
    let inFlight = 0;
    let most = 0;
    const client = fakeClient(async (params) => {
      inFlight++;
      most = Math.max(most, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 10));
      inFlight--;
      return manyAnswer(params);
    });
    await verifyInventory(inv, { root, client, concurrency: limit });
    assert.equal(most, expected, `concurrency ${JSON.stringify(limit)}`);
  }
});

test('progress: a start event, one event per file and a final done event', async () => {
  const { root, inv } = manyFiles(3);
  const events = [];
  await verifyInventory(inv, { root, client: fakeClient(manyAnswer), concurrency: 1, onProgress: (e) => events.push(e) });
  assert.deepEqual(events, [
    { phase: 'verifying', done: 0, total: 3 },
    { phase: 'verifying', done: 1, total: 3, file: 'f0.py' },
    { phase: 'verifying', done: 2, total: 3, file: 'f1.py' },
    { phase: 'verifying', done: 3, total: 3, file: 'f2.py' },
    { phase: 'done', done: 3, total: 3 },
  ]);
});

test('a progress listener that throws does not stop the second reader', async () => {
  const { root, inv } = manyFiles(2);
  const result = await verifyInventory(inv, {
    root, client: fakeClient(manyAnswer), onProgress: () => {
      throw new Error('listener bug');
    },
  });
  assert.ok(result.calls.every((c) => c.verification.state === 'verified'));
});

test('abort: the request in flight stops, no new file starts, and those calls stay unchecked', async () => {
  const { root, inv } = manyFiles(3);
  const controller = new AbortController();
  const client = fakeClient((params, options) => new Promise((resolve, reject) => {
    assert.equal(options.signal, controller.signal, 'the signal reaches the SDK call');
    options.signal.addEventListener('abort', () => reject(new APIUserAbortError()));
    setTimeout(() => controller.abort(), 5);
  }));
  const result = await verifyInventory(inv, { root, client, concurrency: 1, signal: controller.signal });
  assert.equal(client.requests.length, 1);
  assert.equal(result.aborted, true);
  assert.deepEqual(result.calls.map((c) => [c.id, c.verification.state, c.verification.message]), [
    ['id0', 'unchecked', 'Stopped before Claude finished reading this file.'],
    ['id1', 'unchecked', 'Stopped before Claude read this file.'],
    ['id2', 'unchecked', 'Stopped before Claude read this file.'],
  ]);
});

test('a signal that is already aborted sends nothing', async () => {
  const { root, inv } = manyFiles(2);
  const client = fakeClient(manyAnswer);
  const result = await verifyInventory(inv, { root, client, signal: AbortSignal.abort() });
  assert.equal(client.requests.length, 0);
  assert.equal(result.aborted, true);
  assert.ok(result.calls.every((c) => c.verification.state === 'unchecked'));
});

test('callIds: only the files holding those calls are read', async () => {
  const { root, inv } = manyFiles(3);
  const client = fakeClient(manyAnswer);
  const result = await verifyInventory(inv, { root, client, callIds: ['id1'] });
  assert.deepEqual(client.requests.map((r) => r.file), ['f1.py']);
  assert.deepEqual(result.calls.map((c) => c.id), ['id1']);
});

// ---------------------------------------------------------------------------------------------
// Merging into the inventory, and small helpers

test('applyVerification merges the verifications, replaces old reader issues and recounts', async () => {
  const { root, inv } = supportProject();
  inv.issues = [
    { file: 'app.py', line: 99, kind: 'reader-missed', message: 'old' },
    { file: 'app.py', line: 1, kind: 'possible-call', message: 'scanner' },
  ];
  const reading = agreeingReading();
  reading.calls = [reading.calls[0]];
  const result = await verifyInventory(inv, { root, client: fakeClient(() => answer(reading)) });
  const merged = applyVerification(inv, result);
  assert.equal(merged.calls[0].verification.state, 'verified');
  assert.equal(merged.calls[1].verification.state, 'mismatch');
  assert.deepEqual(merged.issues.map((i) => [i.line, i.kind]), [[1, 'possible-call'], [16, 'reader-extra']]);
  assert.equal(merged.stats.verified, 1);
  assert.equal(merged.stats.mismatch, 1);
  assert.equal(merged.stats.unchecked, 0);
  assert.equal(merged.stats.issues, 2);
  assert.equal(merged.stats.calls, 2, 'other stats are kept');
  assert.equal(inv.calls[0].verification.state, 'unchecked', 'the input inventory is not changed');
});

test('an inventory that is not an object is a programming error', async () => {
  await assert.rejects(verifyInventory(null), TypeError);
});

test('an unexpected exception while checking a file becomes an error for that file only', async () => {
  const { root, inv } = manyFiles(2);
  const client = fakeClient((params) => {
    if (fileOf(params) === 'f1.py') return manyAnswer(params);
    return {
      get stop_reason() {
        throw new Error('broken message');
      },
    };
  });
  const result = await verifyInventory(inv, { root, client });
  assert.equal(verificationOf(result, 'id0').state, 'error');
  assert.equal(verificationOf(result, 'id0').message, 'Something went wrong while checking this file: broken message');
  assert.equal(verificationOf(result, 'id1').state, 'verified');
});

test('splitLines and lineEndingStyle count lines as editors do', () => {
  assert.deepEqual(splitLines(''), { lines: [], endsWithBreak: false });
  assert.deepEqual(splitLines('a\r\nb\rc\nd'), { lines: ['a', 'b', 'c', 'd'], endsWithBreak: false });
  assert.deepEqual(splitLines('a\n'), { lines: ['a'], endsWithBreak: true });
  assert.deepEqual(splitLines('\n'), { lines: [''], endsWithBreak: true });
  assert.equal(lineEndingStyle('a\nb\n'), 'LF');
  assert.equal(lineEndingStyle('a\r\nb\r\n'), 'CRLF');
  assert.equal(lineEndingStyle('a\rb'), 'CR');
  assert.equal(lineEndingStyle('a\r\nb\n'), 'mixed (CRLF, LF)');
  assert.equal(lineEndingStyle('one line'), 'none');
});
