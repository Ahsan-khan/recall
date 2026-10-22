'use strict';
// Builds the sample Inventory (SPEC section 2) from the sample project in sample-project.js.
//
// Nothing here is counted by hand: every byte offset, line, column, value, id, label and
// sha256 is derived from the sample files, with the core's own helpers from core/model.js.
// Values are decoded with a deliberately small set of escapes; a literal that uses anything
// else stops the build instead of being guessed.
//
// The SourceRefs follow the real core's conventions (the drift test in renderer.test.js scans
// the sample with the real core and compares): a Python f-string chunk's token is the whole
// f-string and its placeholder covers the braces ({ticket.id}); a JS template chunk's token is
// TypeScript's head, middle or tail token (`text${, }text${, }text`); a string split by template
// variables gives one text segment per stretch, all with the string's token; CrewAI strings carry
// the 'template' transform. API ids and labels come from core/catalog.js, and every
// verification (and Claude's reader-missed finding) is made by core/compare.js from a reading
// written here, exactly as core/verify.js makes them.
//
//   node src/renderer/fixtures/build-sample.js          rewrite sample-inventory.js
//   node src/renderer/fixtures/build-sample.js --check  exit 1 when sample-inventory.js is stale

const fs = require('node:fs');
const path = require('node:path');
const model = require('../../core/model.js');
const catalog = require('../../core/catalog.js');
const compare = require('../../core/compare.js');
const { ROOT, FILES, bytesOf } = require('./sample-project.js');

const OUT_FILE = path.join(__dirname, 'sample-inventory.js');
const SCANNED_AT = '2026-10-16T18:40:00.000Z';
const CHECKED_AT = '2026-10-16T18:40:07.000Z';
const DURATION_MS = 1840;
const READER_MODEL = 'claude-opus-5-5';

// ------------------------------------------------------------------------------ decoding

/**
 * Decodes the text between the quotes of a Python literal (a small, strict subset).
 * @param {string} raw
 * @param {{raw?: boolean, fstring?: boolean}} opts
 * @returns {string}
 */
function decodePython(raw, opts) {
  const text = raw.replace(/\r\n?/g, '\n');
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\\' && !opts.raw) {
      const n = text[i + 1];
      const map = { '\\': '\\', '\'': '\'', '"': '"', n: '\n', t: '\t', r: '\r', '\n': '' };
      if (!(n in map)) throw new Error(`fixture: unsupported Python escape \\${n}`);
      out += map[n];
      i++;
    } else if (opts.fstring && (c === '{' || c === '}')) {
      if (text[i + 1] !== c) throw new Error('fixture: single brace in an f-string chunk');
      out += c;
      i++;
    } else {
      out += c;
    }
  }
  return out;
}

/**
 * Decodes the text between the quotes of a JS string or template chunk (strict subset).
 * @param {string} raw
 * @param {{template?: boolean}} opts
 * @returns {string}
 */
function decodeJs(raw, opts) {
  const text = opts.template ? raw.replace(/\r\n?/g, '\n') : raw;
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c !== '\\') { out += c; continue; }
    const n = text[i + 1];
    const map = { '\\': '\\', '\'': '\'', '"': '"', '`': '`', $: '$', n: '\n', t: '\t', r: '\r', '\n': '' };
    if (!(n in map)) throw new Error(`fixture: unsupported JS escape \\${n}`);
    out += map[n];
    i++;
  }
  return out;
}

/**
 * Python's textwrap.dedent, line for line (whitespace-only lines become empty, then the
 * longest common leading whitespace of the other lines is removed).
 * @param {string} text
 * @returns {string}
 */
function pyDedent(text) {
  const normalised = text.replace(/^[ \t]+$/gm, '');
  let margin = null;
  for (const m of normalised.matchAll(/^([ \t]*)[^ \t\n]/gm)) {
    const indent = m[1];
    if (margin === null || margin.startsWith(indent)) margin = indent;
    else if (!indent.startsWith(margin)) {
      let i = 0;
      while (i < margin.length && margin[i] === indent[i]) i++;
      margin = margin.slice(0, i);
    }
  }
  return margin ? normalised.replace(new RegExp('^' + margin, 'gm'), '') : normalised;
}

/**
 * LangChain / CrewAI template text between variables: {{ and }} stand for one brace.
 * @param {string} text
 * @returns {string}
 */
function unescapeTemplate(text) {
  return text.replace(/\{\{|\}\}/g, (m) => m[0]);
}

// ------------------------------------------------------------------------------ files and refs

const fileCache = new Map();

/**
 * One sample file with its offset map.
 * @param {string} rel
 * @returns {{rel: string, text: string, newline: string, lang: 'python'|'js', map: object}}
 */
function sample(rel) {
  if (fileCache.has(rel)) return fileCache.get(rel);
  const entry = FILES[rel];
  if (!entry) throw new Error('fixture: no sample file ' + rel);
  const lang = rel.endsWith('.py') ? 'python' : 'js';
  const f = { rel, text: entry.text, newline: entry.newline, lang, map: model.createOffsetMap(entry.text, { bom: entry.bom }) };
  fileCache.set(rel, f);
  return f;
}

/**
 * UTF-16 index of a needle in a sample file; throws when it is missing.
 * @param {object} f
 * @param {string} needle
 * @param {number} [from]
 * @returns {number}
 */
function find(f, needle, from = 0) {
  const i = f.text.indexOf(needle, from);
  if (i < 0) throw new Error(`fixture: "${needle}" not found in ${f.rel} after ${from}`);
  return i;
}

/**
 * A SourceRef for [i, j) in a sample file.
 * @param {object} f
 * @param {number} i
 * @param {number} j
 * @param {object} [literal]
 * @returns {object}
 */
function ref(f, i, j, literal) {
  const out = { file: f.rel, ...f.map.span(i, j) };
  if (literal) out.literal = literal;
  return out;
}

/**
 * Splits a literal token's opening into prefix and quote.
 * @param {object} f
 * @param {string} token
 * @returns {{prefix: string, quote: string}}
 */
function opening(f, token) {
  const prefix = f.lang === 'python' ? token.match(/^[rRuUfFbB]*/)[0] : '';
  const rest = token.slice(prefix.length);
  const quote = ['"""', '\'\'\'', '"', '\'', '`'].find((q) => rest.startsWith(q));
  if (!quote || !rest.endsWith(quote)) throw new Error('fixture: not a literal token: ' + token);
  return { prefix, quote };
}

/**
 * Finds a literal token: `token` is its exact text, or { from, to } needles for a long one.
 * @param {object} f
 * @param {string|{from: string, to: string}} token
 * @param {{after?: string}} [opts]
 * @returns {{f: object, i: number, j: number, prefix: string, quote: string, cursor: number}}
 */
function locateToken(f, token, opts = {}) {
  const start = opts.after ? find(f, opts.after) + opts.after.length : 0;
  let i;
  let j;
  if (typeof token === 'string') {
    i = find(f, token, start);
    j = i + token.length;
  } else {
    i = find(f, token.from, start);
    j = find(f, token.to, i + token.from.length) + token.to.length;
  }
  const { prefix, quote } = opening(f, f.text.slice(i, j));
  return { f, i, j, prefix, quote, cursor: i + prefix.length + quote.length };
}

/**
 * The LiteralInfo for content [ci, cj) of a token.
 * @param {object} t  a located token
 * @param {number} ci
 * @param {number} cj
 * @param {string} kind
 * @param {string[]} transforms
 * @returns {object}
 */
function literalInfo(t, ci, cj, kind, transforms) {
  return {
    lang: t.f.lang, kind, prefix: t.prefix, quote: t.quote,
    contentStart: t.f.map.byteOffset(ci), contentEnd: t.f.map.byteOffset(cj),
    transforms, newline: t.f.newline,
  };
}

/**
 * Decodes raw literal content the way the token's language, prefix and transforms require.
 * @param {object} t
 * @param {string} raw
 * @param {boolean} chunk  true for an f-string chunk (braces are doubled in the source)
 * @param {string[]} transforms
 * @returns {string}
 */
function decode(t, raw, chunk, transforms) {
  const p = t.prefix.toLowerCase();
  if (p.includes('b')) throw new Error('fixture: bytes literal');
  let value = t.f.lang === 'python'
    ? decodePython(raw, { raw: p.includes('r'), fstring: chunk && p.includes('f') })
    : decodeJs(raw, { template: t.quote === '`' });
  for (const name of transforms) {
    if (name === 'template') value = unescapeTemplate(value);
    else if (name === 'crewai') continue; // CrewAI fills {name} fields but keeps other braces as typed
    else if (name === 'dedent') value = pyDedent(value);
    else throw new Error('fixture: unsupported transform ' + name);
  }
  return value;
}

/**
 * Builds a text segment.
 * @param {object} source
 * @param {string} value
 * @param {{readonly?: string}} opts
 * @returns {object}
 */
function textSegment(source, value, opts) {
  const seg = { type: 'text', value, source, editable: !opts.readonly };
  if (opts.readonly) seg.readonlyReason = opts.readonly;
  return seg;
}

// ------------------------------------------------------------------------------ segment helpers

/**
 * A whole string literal (or a template literal with no substitution) as one text segment.
 * @param {string} rel
 * @param {string|{from: string, to: string}} token
 * @param {{after?: string, transforms?: string[], readonly?: string}} [opts]
 * @returns {object}
 */
function lit(rel, token, opts = {}) {
  const t = locateToken(sample(rel), token, opts);
  const ci = t.i + t.prefix.length + t.quote.length;
  const cj = t.j - t.quote.length;
  const kind = t.quote === '`' ? 'template-chunk' : 'string';
  const transforms = opts.transforms || [];
  const value = decode(t, t.f.text.slice(ci, cj), false, transforms);
  return textSegment(ref(t.f, t.i, t.j, literalInfo(t, ci, cj, kind, transforms)), value, opts);
}

/**
 * The end of the JS template token that holds content ending at index cj: just after the next
 * unescaped ${ (a head or middle token) or the closing backtick (the tail).
 * @param {string} text
 * @param {number} cj
 * @returns {number}
 */
function templateTokenEnd(text, cj) {
  for (let k = cj; k < text.length; k++) {
    if (text[k] === '\\') { k++; continue; }
    if (text[k] === '`') return k + 1;
    if (text[k] === '$' && text[k + 1] === '{') return k + 2;
  }
  throw new Error('fixture: unterminated template literal');
}

/**
 * A literal token read in pieces: f-string chunks, template-literal chunks, the stretches of a
 * string between template variables, and the placeholders between them. Each call searches
 * forward from the previous piece.
 * @param {string} rel
 * @param {string|{from: string, to: string}} token
 * @param {{after?: string, transforms?: string[]}} [opts]
 * @returns {{text: Function, expr: Function}}
 */
function tok(rel, token, opts = {}) {
  const t = locateToken(sample(rel), token, opts);
  const f = t.f;
  const fstring = f.lang === 'python' && t.prefix.toLowerCase().includes('f');
  const template = f.lang === 'js' && t.quote === '`';
  const kind = fstring ? 'fstring-chunk' : template ? 'template-chunk' : 'string';
  const transforms = opts.transforms || [];
  let chunkStart = t.i; // a template chunk's token starts at the backtick, then at each closing }
  return {
    text(raw, segOpts = {}) {
      const ci = find(f, raw, t.cursor);
      const cj = ci + raw.length;
      t.cursor = cj;
      const value = decode(t, raw, fstring, transforms);
      const [ti, tj] = template ? [chunkStart, templateTokenEnd(f.text, cj)] : [t.i, t.j];
      return textSegment(ref(f, ti, tj, literalInfo(t, ci, cj, kind, transforms)), value, segOpts);
    },
    expr(text, segOpts = {}) {
      const expr = segOpts.expr || text;
      const origin = segOpts.origin || (template ? 'template' : 'fstring');
      let ei = find(f, text, t.cursor);
      let ej = ei + text.length;
      t.cursor = ej;
      if (template) chunkStart = find(f, '}', ej);
      // a Python f-string placeholder's source is the whole field, braces included
      if (fstring && origin === 'fstring') {
        if (f.text[ei - 1] !== '{' || f.text[ej] !== '}') throw new Error('fixture: f-string field needs braces: ' + text);
        ei -= 1;
        ej += 1;
        t.cursor = ej;
      }
      return { type: 'placeholder', expr, label: model.labelForExpr(expr), origin, source: ref(f, ei, ej) };
    },
  };
}

/**
 * A placeholder for an expression outside any literal (a function parameter, usually).
 * @param {string} rel
 * @param {string} text
 * @param {{after: string, origin?: string}} opts
 * @returns {object}
 */
function param(rel, text, opts) {
  const f = sample(rel);
  const i = find(f, text, find(f, opts.after) + opts.after.length);
  return { type: 'placeholder', expr: text, label: model.labelForExpr(text), origin: opts.origin || 'param', source: ref(f, i, i + text.length) };
}

/**
 * A dynamic segment: code the scanner can't read statically.
 * @param {string} rel
 * @param {string} text
 * @param {string} reason
 * @param {{after?: string}} [opts]
 * @returns {object}
 */
function dyn(rel, text, reason, opts = {}) {
  const f = sample(rel);
  const from = opts.after ? find(f, opts.after) + opts.after.length : 0;
  const i = find(f, text, from);
  return { type: 'dynamic', expr: text, reason, source: ref(f, i, i + text.length) };
}

/**
 * Read-only text with no literal of its own: a value the core reads from somewhere it can't
 * write back (a JSON file, say). Its source is the code it comes through (`needle`).
 * @param {string} rel
 * @param {string} needle
 * @param {string} value
 * @param {string} reason
 * @param {{after?: string}} [opts]
 * @returns {object}
 */
function readOnlyValue(rel, needle, value, reason, opts = {}) {
  const f = sample(rel);
  const i = find(f, needle, opts.after ? find(f, opts.after) + opts.after.length : 0);
  return textSegment(ref(f, i, i + needle.length), value, { readonly: reason });
}

/**
 * The whole content of a text file the code reads, as one text segment (literal kind 'file').
 * @param {string} rel
 * @param {{lang: 'python'|'js', readonly?: string}} opts  lang: the code that reads the file
 * @returns {object}
 */
function wholeFile(rel, opts) {
  const f = sample(rel);
  const end = f.text.length;
  const literal = {
    lang: opts.lang, kind: 'file', prefix: '', quote: '',
    contentStart: f.map.byteOffset(0), contentEnd: f.map.byteOffset(end), transforms: [], newline: f.newline,
  };
  const source = { file: rel, ...f.map.span(0, end), literal };
  source.start = 0;
  // Python reads text files with universal newlines; a ?raw import or readFileSync keeps them
  return textSegment(source, opts.lang === 'python' ? f.text.replace(/\r\n?/g, '\n') : f.text, opts);
}

/**
 * The position of a call: from the start of `needle` (or of its last opening bracket, with
 * fromBracket: an event object's own braces) to the bracket that closes it.
 * @param {string} rel
 * @param {string} needle  ends with the call's "(" or the object's "{"
 * @param {{fromBracket?: boolean}} [opts]
 * @returns {{line: number, column: number, endLine: number}}
 */
function callSpan(rel, needle, opts = {}) {
  const f = sample(rel);
  const i = find(f, needle);
  const open = i + needle.length - 1;
  if (f.text[open] !== '(' && f.text[open] !== '{') throw new Error('fixture: call needle must end with "(" or "{": ' + needle);
  const s = f.map.span(opts.fromBracket ? open : i, closeOf(f.text, open) + 1);
  return { line: s.line, column: s.column, endLine: s.endLine };
}

/**
 * Index of the bracket closing the one at `open`, skipping quoted strings.
 * @param {string} text
 * @param {number} open
 * @returns {number}
 */
function closeOf(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (c === '"' || c === '\'' || c === '`') {
      const triple = text.startsWith(c.repeat(3), i);
      const q = triple ? c.repeat(3) : c;
      let j = i + q.length;
      while (j < text.length && !text.startsWith(q, j)) j += text[j] === '\\' ? 2 : 1;
      i = j + q.length - 1;
    } else if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c) && --depth === 0) return i;
  }
  throw new Error('fixture: unbalanced call');
}

/**
 * The model of a call: its value and the source of the literal that names it.
 * @param {string} rel
 * @param {string} token
 * @param {string} value
 * @param {string} [after]
 * @returns {{value: string, source: object}}
 */
function modelAt(rel, token, value, after) {
  const f = sample(rel);
  const i = find(f, token, after ? find(f, after) : 0);
  return { value, source: ref(f, i, i + token.length) };
}

/**
 * The 1-based line of a needle.
 * @param {string} rel
 * @param {string} needle
 * @returns {number}
 */
function lineOf(rel, needle) {
  const f = sample(rel);
  return f.map.position(find(f, needle)).line;
}

// ------------------------------------------------------------------------------ the calls

/**
 * A call's api block, from the catalog entry with this id (so labels stay the catalog's).
 * @param {string} id
 * @returns {{id: string, provider: string, kind: string, label: string}}
 */
function api(id) {
  const entry = catalog.python.concat(catalog.javascript).find((e) => e.id === id);
  if (!entry) throw new Error('fixture: no catalog entry ' + id);
  return { id: entry.id, provider: entry.provider, kind: entry.kind, label: entry.label };
}

const fn = (name) => ({ kind: 'function', name, qualname: name });
// module-level calls, the way the core describes their place: Python by module, JS with no name
const pyModule = (rel) => ({ kind: 'module', name: path.posix.basename(rel, '.py'), qualname: '<module>' });
const jsModule = { kind: 'module', name: '', qualname: '' };
const part = (slot, role, segments) => ({ slot, role, segments });
const UNCHECKED = { state: 'unchecked' };
const READ = 'read'; // checked by Claude; compare.js decides the state from Claude's reading

const SUPPORT_VOICE = () => lit('support/prompts.py', { from: '"""You are the support', to: 'a person."""' });
const SUMMARY_STYLE = () => lit('web/src/lib/prompts.ts', { from: '`Summarise', to: 'words.`' });
const CREW = ['crewai']; // CrewAI fills {variables} in every one of these strings

/**
 * The call sites, in no particular order (the build sorts them by file and line). `name` is
 * set where the core names a module-level call after its module ("Crew (2)"): the fixture uses
 * the variable the call is assigned to, which reads better in the previews.
 * @returns {object[]}
 */
function callSpecs() {
  const extractUser = tok('support/extract.py', 'f"Ticket #{ticket.id} from {ticket.customer.name}:\\n{ticket.body}"');
  const reply1 = tok('support/reply.py', 'f"Write a reply to {ticket.customer.first_name}.\\n"');
  const reply2 = tok('support/reply.py', 'f"What we know so far: {facts}\\n"');
  const score = tok('support/score.py', { from: 'f"Reply with JSON', to: '{answer}"' });
  const followup = tok('support/followup.py', 'f"Write a two-line follow-up for ticket {ticket.id}. Ask whether the fix worked."');
  const task = tok('workers/crew.py', '"Write release notes for these tickets: {tickets}"', { transforms: CREW });
  const summary = tok('web/src/lib/summarize.ts', '`Conversation:\\n${thread.transcript}\\n\\nSummary:`');
  const routerSep = () => lit('web/src/agents/router.ts', '\'\\n\'', { after: '].join(' });
  return [
    {
      file: 'support/extract.py', call: 'client.chat.completions.create(', enclosing: fn('extract_fields'),
      api: api('openai.chat.completions.create'), model: modelAt('support/extract.py', '"gpt-4.1-mini"', 'gpt-4.1-mini'), check: READ,
      parts: [
        part('messages[0].content', 'system', [
          SUPPORT_VOICE(),
          lit('support/extract.py', '"\\n\\n"'),
          lit('support/prompts.py', '"Return JSON with the keys order_id, product and problem. "'),
          lit('support/prompts.py', '"Use null when the ticket doesn\'t say."'),
        ]),
        part('messages[1].content', 'user', [
          extractUser.text('Ticket #'), extractUser.expr('ticket.id'), extractUser.text(' from '),
          extractUser.expr('ticket.customer.name'), extractUser.text(':\\n'), extractUser.expr('ticket.body'),
        ]),
      ],
    },
    {
      file: 'support/reply.py', call: 'client.messages.create(', enclosing: fn('write_reply'),
      api: api('anthropic.messages.create'), model: modelAt('support/reply.py', '"claude-sonnet-4-5"', 'claude-sonnet-4-5'), check: READ,
      parts: [
        part('system', 'system', [SUPPORT_VOICE()]),
        part('messages[0].content', 'user', [
          reply1.text('Write a reply to '), reply1.expr('ticket.customer.first_name'), reply1.text('.\\n'),
          reply2.text('What we know so far: '), reply2.expr('facts'), reply2.text('\\n'),
          lit('support/reply.py', '"Sign off as “The Acme team 🌿”."'),
        ]),
      ],
    },
    {
      file: 'support/triage.py', call: 'client.messages.create(', enclosing: fn('triage_ticket'),
      api: api('anthropic.messages.create'), model: modelAt('support/triage.py', '"claude-haiku-4-5"', 'claude-haiku-4-5'), check: UNCHECKED,
      parts: [
        part('system', 'system', [
          lit('support/triage.py', '"Sort the ticket into exactly one label:\\n"'),
          dyn('support/triage.py', '"\\n".join(rules)', 'joined from a list built in a loop'),
        ]),
        part('messages[0].content', 'user', [param('support/triage.py', 'ticket.body', { after: '"content": ' })]),
      ],
    },
    {
      file: 'support/score.py', call: 'litellm.completion(', enclosing: fn('score_answer'),
      api: api('litellm.completion'), model: modelAt('support/score.py', '"gpt-4.1-mini"', 'gpt-4.1-mini'), check: READ,
      parts: [
        part('messages[0].content', 'user', [
          score.text('Reply with JSON like {{\\"score\\": 0}} for how well this answer fits.\\nQuestion: '), score.expr('question'),
          score.text('\\nAnswer: '), score.expr('answer'),
        ]),
      ],
      // Claude misreads the f-string's doubled braces
      reading: { replace: ['{"score": 0}', '{{"score": 0}}'] },
    },
    {
      file: 'support/followup.py', call: 'ask(', enclosing: fn('draft_followup'),
      api: { ...api('openai.chat.completions.create'), kind: 'wrapper' },
      via: [{ file: 'support/llm.py', line: lineOf('support/llm.py', 'client.chat.completions.create('), function: 'ask' }],
      model: modelAt('support/llm.py', '"gpt-4.1-mini"', 'gpt-4.1-mini'), check: READ,
      parts: [
        part('messages[0].content', 'user', [
          followup.text('Write a two-line follow-up for ticket '), followup.expr('ticket.id'),
          followup.text('. Ask whether the fix worked.'),
        ]),
      ],
    },
    {
      file: 'workers/refunds.py', call: 'Agent(', enclosing: pyModule('workers/refunds.py'), name: 'Refund agent',
      api: api('openai.agents.Agent'), model: modelAt('workers/refunds.py', '"gpt-4.1"', 'gpt-4.1'), check: READ,
      parts: [
        part('instructions', 'instructions', [
          lit('workers/refunds.py', '"You approve refunds under $50 without asking."'),
          lit('workers/refunds.py', '"Anything larger goes to a person on the billing team."'),
        ]),
      ],
      // Claude reads a space between the two implicitly joined strings
      reading: { replace: ['asking.Anything', 'asking. Anything'] },
    },
    {
      file: 'workers/onboarding.py', call: 'Agent(', enclosing: pyModule('workers/onboarding.py'), name: 'Onboarding agent',
      api: api('pydantic_ai.Agent'), model: modelAt('workers/onboarding.py', '"anthropic:claude-sonnet-4-5"', 'anthropic:claude-sonnet-4-5'),
      check: READ,
      parts: [
        part('instructions', 'instructions', [lit('workers/onboarding.py', { from: '"""', to: '"""' }, { transforms: ['dedent'] })]),
      ],
    },
    {
      file: 'workers/crew.py', call: 'Agent(', enclosing: pyModule('workers/crew.py'), name: 'Writer',
      api: api('crewai.Agent'), model: { value: null }, check: READ,
      parts: [
        part('role', 'role', [lit('workers/crew.py', '"Release notes writer"', { transforms: CREW })]),
        part('goal', 'goal', [lit('workers/crew.py', '"Turn merged tickets into release notes customers understand"', { transforms: CREW })]),
        part('backstory', 'backstory', [lit('workers/crew.py', '"You have written Acme\'s release notes for three years."', { transforms: CREW })]),
      ],
    },
    {
      file: 'workers/crew.py', call: 'Task(', enclosing: pyModule('workers/crew.py'), name: 'Notes task',
      api: api('crewai.Task'), model: { value: null }, check: READ,
      parts: [
        part('description', 'description', [
          task.text('Write release notes for these tickets: '),
          task.expr('{tickets}', { origin: 'template-var', expr: 'tickets' }),
        ]),
        part('expected_output', 'expected_output', [lit('workers/crew.py', '"A list of 3 to 6 bullet points, newest first."', { transforms: CREW })]),
      ],
    },
    {
      file: 'workers/escalate.py', call: 'llm.invoke(', enclosing: fn('escalation_note'),
      api: api('langchain.chat_model.invoke'), model: { value: null }, check: READ,
      parts: [part('arg0', '*', [dyn('workers/escalate.py', 'template.format(ticket=ticket.body)', 'built by a function call')])],
    },
    {
      file: 'scripts/backfill_tags.py', call: 'requests.post(', enclosing: fn('tag_ticket'),
      api: api('anthropic.http'), model: modelAt('scripts/backfill_tags.py', '"claude-haiku-4-5"', 'claude-haiku-4-5'), check: UNCHECKED,
      parts: [
        part('body.system', 'system', [wholeFile('scripts/tag_rules.md', {
          lang: 'python', readonly: "opened with newline='', so its line endings are sent as they are",
        })]),
        part('body.messages[0].content', 'user', [param('scripts/backfill_tags.py', 'text', { after: '"content": ' })]),
      ],
    },
    {
      file: 'web/src/lib/summarize.ts', call: 'generateText(', enclosing: fn('summarizeThread'),
      api: api('vercel.generateText'), model: { value: null }, check: READ,
      parts: [
        part('system', 'system', [SUMMARY_STYLE()]),
        part('prompt', 'user', [summary.text('Conversation:\\n'), summary.expr('thread.transcript'), summary.text('\\n\\nSummary:')]),
      ],
    },
    {
      file: 'web/src/lib/digest.ts', call: 'streamText(', enclosing: fn('streamDailyDigest'),
      api: api('vercel.generateText'), model: { value: null }, check: UNCHECKED,
      parts: [
        part('system', 'system', [
          SUMMARY_STYLE(),
          lit('web/src/lib/digest.ts', '\'\\n\''),
          readOnlyValue('web/src/lib/digest.ts', 'copy', 'Write one short paragraph per ticket, newest first.', 'from web/src/lib/copy.json, a JSON file', { after: 'import ' }),
        ]),
        // renderTickets() builds its text with a branch-free map/join the core can't read, so the
        // core points at the call in the caller, where the owner sees it (SPEC 5)
        part('messages[0].content', 'user', [dyn('web/src/lib/digest.ts', 'renderTickets(tickets)', 'built by a function call', { after: 'content: ' })]),
      ],
    },
    {
      file: 'web/src/lib/chat.ts', call: 'openai.responses.create(', enclosing: fn('answerQuestion'),
      api: api('openai.responses.create'), model: modelAt('web/src/lib/chat.ts', '\'gpt-4.1\'', 'gpt-4.1'), check: READ,
      parts: [
        part('instructions', 'instructions', [
          lit('web/src/lib/prompts.ts', '\'You answer questions about Acme Helpdesk features. \''),
          lit('web/src/lib/prompts.ts', '\'If a question is about billing, say that a person will follow up.\''),
        ]),
        part('input', 'user', [param('web/src/lib/chat.ts', 'question', { after: 'input: ' })]),
      ],
    },
    {
      file: 'web/src/agents/router.ts', call: 'new Agent(', enclosing: jsModule, name: 'Router agent',
      api: api('mastra.Agent'), model: { value: null }, check: READ,
      parts: [
        part('instructions', 'instructions', [
          lit('web/src/agents/router.ts', '\'You route each ticket to one team: billing, product or success.\''),
          routerSep(),
          lit('web/src/agents/router.ts', '\'Reply with the team name only.\''),
          routerSep(),
          lit('web/src/agents/router.ts', '\'If two teams fit, pick the one the customer asked for.\''),
        ]),
      ],
    },
    {
      file: 'web/src/voice/realtime.ts', call: 'JSON.stringify({', fromBracket: true, enclosing: fn('startVoiceSession'),
      api: api('openai.realtime.session.update'), model: { value: null }, check: READ,
      parts: [part('session.instructions', 'instructions', [wholeFile('web/src/voice/voice-prompt.md', { lang: 'js' })])],
    },
  ];
}

/**
 * The scanner's issues (worded as the core words them) and Claude's reading of the prompt it
 * found in web/src/lib/gateway.ts, which the scanner couldn't read.
 * @returns {{scanner: object[], missed: object}}
 */
function issueSpecs() {
  return {
    scanner: [
      {
        file: 'support/legacy.py', line: lineOf('support/legacy.py', 'http.request('), kind: 'possible-call',
        message: 'This sends a request to api.openai.com with http.request(), a client Recall does not read yet.',
      },
      {
        file: 'workers/qa_program.py', line: 1, kind: 'unsupported',
        message: 'DSPy: DSPy prompts (signatures and compiled programs) are not read yet.',
      },
    ],
    missed: {
      file: 'web/src/lib/gateway.ts',
      reader: {
        line: lineOf('web/src/lib/gateway.ts', 'fetch('), api: 'fetch() POST to an LLM gateway',
        parts: [{ role: 'user', slot: 'body.messages[0].content', pieces: [
          { kind: 'text', text: 'Classify the intent of this message: ' }, { kind: 'value', expr: 'text' },
        ] }],
      },
    },
  };
}

// ------------------------------------------------------------------------------ assembling

/**
 * A part as reader pieces: adjacent text merged, placeholders and dynamic pieces as values.
 * @param {object} p
 * @returns {object[]}
 */
function piecesOf(p) {
  const pieces = [];
  for (const s of p.segments) {
    const last = pieces[pieces.length - 1];
    if (s.type === 'text' && last && last.kind === 'text') last.text += s.value;
    else if (s.type === 'text') pieces.push({ kind: 'text', text: s.value });
    else pieces.push({ kind: 'value', expr: s.expr });
  }
  return pieces;
}

/**
 * Claude's reading of a call: the scanner's parts as pieces (a part the scanner could only
 * call '*' is a user turn to Claude), with one text replacement when the spec has one.
 * @param {object} call
 * @param {{replace?: [string, string]}} [change]
 * @returns {object}
 */
function readingOf(call, change) {
  const parts = call.prompt.parts.map((p) => ({ role: p.role === '*' ? 'user' : p.role, slot: p.slot, pieces: piecesOf(p) }));
  if (change && change.replace) {
    const piece = parts.flatMap((p) => p.pieces).find((x) => x.kind === 'text' && x.text.includes(change.replace[0]));
    if (!piece) throw new Error('fixture: reading text not found: ' + change.replace[0]);
    piece.text = piece.text.replace(change.replace[0], change.replace[1]);
  }
  return { line: call.line, api: call.api.label, parts };
}

/**
 * A call's verification, made by core/compare.js from Claude's reading (as core/verify.js does).
 * @param {object} call
 * @param {object} spec
 * @returns {object}
 */
function verificationOf(call, spec) {
  if (spec.check !== READ) return spec.check;
  const out = compare.compareFile({
    file: call.file, calls: [call], reading: { calls: [readingOf(call, spec.reading)], notes: '' },
    checkedAt: CHECKED_AT, model: READER_MODEL, cached: false,
  });
  const v = out.verifications[0].verification;
  const want = spec.reading ? 'mismatch' : 'verified';
  if (v.state !== want) throw new Error(`fixture: ${call.name} came out ${v.state}, not ${want}`);
  return v;
}

/**
 * Claude's finding of a prompt the scanner has no call for, made by core/compare.js.
 * @param {{file: string, reader: object}} missed
 * @returns {object}
 */
function missedIssueOf(missed) {
  const out = compare.compareFile({
    file: missed.file, calls: [], reading: { calls: [missed.reader], notes: '' },
    checkedAt: CHECKED_AT, model: READER_MODEL, cached: false,
  });
  if (out.issues.length !== 1 || out.issues[0].kind !== 'reader-missed') throw new Error('fixture: expected one reader-missed issue');
  return out.issues[0];
}

/**
 * Turns one call spec into a CallSite (id and verification filled in later).
 * @param {object} spec
 * @returns {object}
 */
function toCall(spec) {
  const pos = callSpan(spec.file, spec.call, { fromBracket: spec.fromBracket });
  const prompt = { parts: spec.parts, status: model.promptStatus({ parts: spec.parts }) };
  const call = {
    id: '', file: spec.file, line: pos.line, column: pos.column, endLine: pos.endLine,
    language: spec.file.endsWith('.py') ? 'python' : 'typescript',
    api: spec.api,
  };
  if (spec.via) call.via = spec.via;
  Object.assign(call, {
    model: spec.model, enclosing: spec.enclosing,
    name: spec.name || model.humanizeName(spec.enclosing.name),
    prompt,
    verification: UNCHECKED,
  });
  return call;
}

/**
 * Assigns ids (SPEC section 2: ordinal per file + qualname + api id, in source order).
 * @param {object[]} calls  sorted by file and line
 */
function assignIds(calls) {
  const seen = new Map();
  for (const c of calls) {
    const key = `${c.file}\0${c.enclosing.qualname}\0${c.api.id}`;
    const ordinal = seen.get(key) || 0;
    seen.set(key, ordinal + 1);
    c.id = model.makeCallId(c.file, c.enclosing.qualname, c.api.id, ordinal);
  }
}

/**
 * Fills sharedBy: the ids of every other call whose prompt includes the same literal (the same
 * file, token and content range, as core/index.js keys it).
 * @param {object[]} calls
 */
function fillSharedBy(calls) {
  const users = new Map();
  const keyOf = (s) => {
    const l = s.source.literal || {};
    return `${s.source.file}\0${s.source.start}\0${s.source.end}\0${l.contentStart}\0${l.contentEnd}`;
  };
  for (const c of calls) {
    for (const p of c.prompt.parts) {
      for (const s of p.segments) {
        if (s.type !== 'text') continue;
        if (!users.has(keyOf(s))) users.set(keyOf(s), new Set());
        users.get(keyOf(s)).add(c.id);
      }
    }
  }
  for (const c of calls) {
    for (const p of c.prompt.parts) {
      for (const s of p.segments) {
        if (s.type !== 'text') continue;
        const others = [...users.get(keyOf(s))].filter((id) => id !== c.id).sort();
        if (others.length) s.sharedBy = others;
      }
    }
  }
}

/**
 * Whether a file imports one of the catalog's packages (the core's AI-candidate rule, as far as
 * the sample needs it).
 * @param {string} rel
 * @returns {boolean}
 */
function importsAiPackage(rel) {
  const text = FILES[rel].text;
  if (rel.endsWith('.py')) {
    const pkgs = [...new Set(catalog.python.flatMap((e) => e.packages || []))];
    return [...text.matchAll(/^\s*(?:from|import)\s+([\w.]+)/gm)].some((m) => pkgs.some((p) => m[1] === p || m[1].startsWith(p + '.')));
  }
  const pkgs = [...new Set(catalog.javascript.flatMap((e) => e.packages || []))];
  const specs = [...text.matchAll(/from\s+'([^']+)'|require\('([^']+)'\)/g)].map((m) => m[1] || m[2]);
  return specs.some((s) => pkgs.some((p) => s === p || s.startsWith(p + '/')));
}

/**
 * The files list (SPEC section 2): every code file, with its hash and whether it matters for AI
 * (a call, a wrapper the calls go through, a scanner issue, or an import of an AI package).
 * @param {object[]} calls
 * @param {object[]} issues
 * @returns {object[]}
 */
/**
 * inventory.textFiles: the scan-time hash of every text file a prompt reads whole, as
 * src/main/scan-host.js lists them after each scan (recordTextFileHashes).
 * @param {object[]} calls
 * @returns {Array<{path: string, sha256: string, size: number}>}
 */
function textFileList(calls) {
  const rels = new Set();
  for (const c of calls) {
    for (const p of c.prompt.parts) for (const s of p.segments) if (s.source && s.source.literal && s.source.literal.kind === 'file') rels.add(s.source.file);
  }
  return [...rels].sort().map((rel) => {
    const bytes = bytesOf(rel);
    return { path: rel, sha256: model.sha256(bytes), size: bytes.length };
  });
}

function fileList(calls, issues) {
  const ai = new Set(issues.filter((i) => !i.kind.startsWith('reader-')).map((i) => i.file));
  for (const c of calls) {
    ai.add(c.file);
    for (const v of c.via || []) ai.add(v.file);
  }
  const langOf = (rel) => (rel.endsWith('.py') ? 'python' : rel.endsWith('.ts') ? 'typescript' : rel.endsWith('.js') ? 'javascript' : null);
  return Object.keys(FILES).filter(langOf).sort().map((rel) => {
    const bytes = bytesOf(rel);
    return { path: rel, language: langOf(rel), sha256: model.sha256(bytes), size: bytes.length, ai: ai.has(rel) || importsAiPackage(rel) };
  });
}

/**
 * The stats block, counted from the calls and issues.
 * @param {object[]} files
 * @param {object[]} calls
 * @param {object[]} issues
 * @returns {object}
 */
function statsOf(files, calls, issues) {
  const count = (fnc) => calls.filter(fnc).length;
  return {
    files: files.length, aiFiles: files.filter((f) => f.ai).length, calls: calls.length,
    complete: count((c) => c.prompt.status === 'complete'),
    partial: count((c) => c.prompt.status === 'partial'),
    unresolved: count((c) => c.prompt.status === 'unresolved'),
    verified: count((c) => c.verification.state === 'verified'),
    mismatch: count((c) => c.verification.state === 'mismatch'),
    unchecked: count((c) => c.verification.state !== 'verified' && c.verification.state !== 'mismatch'),
    issues: issues.length,
  };
}

/**
 * Builds the whole sample Inventory.
 * @returns {object}
 */
function buildSampleInventory() {
  fileCache.clear();
  const byPlace = (a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line || (a.column || 0) - (b.column || 0));
  const built = callSpecs().map((spec) => ({ call: toCall(spec), spec })).sort((a, b) => byPlace(a.call, b.call));
  const calls = built.map((x) => x.call);
  assignIds(calls);
  fillSharedBy(calls);
  for (const x of built) x.call.verification = verificationOf(x.call, x.spec);
  const found = issueSpecs();
  const issues = found.scanner.concat([missedIssueOf(found.missed)]).sort(byPlace);
  const files = fileList(calls, issues);
  return {
    version: 1, root: ROOT, scannedAt: SCANNED_AT, durationMs: DURATION_MS,
    stats: statsOf(files, calls, issues), files, calls, issues, textFiles: textFileList(calls),
  };
}

// ------------------------------------------------------------------------------ writing

/**
 * A JS source literal for a value: single-quoted strings, bare keys where possible.
 * @param {*} value
 * @param {string} indent
 * @returns {string}
 */
function toJs(value, indent = '') {
  if (value === null) return 'null';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (typeof value === 'string') return quote(value);
  const inner = indent + '  ';
  if (Array.isArray(value)) {
    if (!value.length) return '[]';
    return '[\n' + value.map((v) => inner + toJs(v, inner) + ',').join('\n') + '\n' + indent + ']';
  }
  const keys = Object.keys(value).filter((k) => value[k] !== undefined);
  if (!keys.length) return '{}';
  const key = (k) => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : quote(k));
  return '{\n' + keys.map((k) => `${inner}${key(k)}: ${toJs(value[k], inner)},`).join('\n') + '\n' + indent + '}';
}

/**
 * A single-quoted JS string literal.
 * @param {string} s
 * @returns {string}
 */
function quote(s) {
  let out = '\'';
  for (const ch of s) {
    const c = ch.codePointAt(0);
    if (ch === '\\') out += '\\\\';
    else if (ch === '\'') out += '\\\'';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\t') out += '\\t';
    else if (c < 0x20 || c === 0x2028 || c === 0x2029 || c === 0xfeff) out += '\\u' + c.toString(16).padStart(4, '0');
    else out += ch;
  }
  return out + '\'';
}

/**
 * The text of sample-inventory.js for an inventory.
 * @param {object} inventory
 * @returns {string}
 */
function inventorySource(inventory) {
  return [
    '// Generated by build-sample.js from sample-project.js. Do not edit by hand; run',
    '//   node src/renderer/fixtures/build-sample.js',
    '// A realistic Inventory (SPEC section 2): complete, partial, unresolved, mismatched, shared,',
    '// read-only and unchecked prompts in several folders, plus three issues. Loads as CommonJS',
    '// (module.exports) or as a classic browser script (window.RC_SAMPLE_INVENTORY).',
    '(function (root) {',
    '  \'use strict\';',
    '  const inventory = ' + toJs(inventory, '  ') + ';',
    '  if (typeof module === \'object\' && module.exports) module.exports = inventory;',
    '  else root.RC_SAMPLE_INVENTORY = inventory;',
    '})(typeof globalThis === \'object\' ? globalThis : this);',
    '',
  ].join('\n');
}

if (require.main === module) {
  const text = inventorySource(buildSampleInventory());
  if (process.argv.includes('--check')) {
    const current = fs.existsSync(OUT_FILE) ? fs.readFileSync(OUT_FILE, 'utf8') : '';
    if (current !== text) {
      console.error('sample-inventory.js is out of date: run node src/renderer/fixtures/build-sample.js');
      process.exit(1);
    }
    console.log('sample-inventory.js is up to date');
  } else {
    fs.writeFileSync(OUT_FILE, text);
    console.log('wrote ' + OUT_FILE);
  }
}

module.exports = { buildSampleInventory, inventorySource, decodePython, decodeJs, pyDedent, unescapeTemplate, READER_MODEL };
