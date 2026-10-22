'use strict';

/**
 * The comparison of the two readings of a prompt (SPEC.md section 6): the scanner's segments
 * against Claude's pieces. Pure functions with no I/O; the same input always gives the same output.
 *
 * Normalisation, applied to both readings:
 * - each part becomes { role, slot, pieces }, where a piece is text or a value;
 * - the scanner's placeholder and dynamic segments become value pieces (a dynamic one is marked);
 * - adjacent text pieces merge, empty text pieces drop, and parts left with no pieces drop.
 *
 * Matching:
 * - parts are matched by order and role: conversation parts (system, developer, user, assistant,
 *   tool... see CONVERSATION_ROLES) pair up in order and their roles must match (after the
 *   aliases in ROLE_ALIASES; '*' matches any role); other parts are named fields (instructions,
 *   template, CrewAI's role, goal and backstory...) and pair up by role, in order within each role,
 *   because the order of separate fields is a convention, not something either reader can misread;
 * - text must be equal character for character;
 * - two values match when their expressions are equal after removing all whitespace and any outer {} or ${};
 * - a scanner dynamic segment matches one or more of Claude's value pieces in the same position.
 */

const { DYNAMIC_OPEN, DYNAMIC_CLOSE } = require('./model');

/** How many lines apart a scanner call and a Claude call may be and still be the same call. */
const LINE_WINDOW = 3;

/** Above this many single-character edits, the diff shows the differing middle as one replacement. */
const DIFF_MAX_EDITS = 1000;

/** Issue kinds of the scanner that mean "something is here that I couldn't fully read". */
const SCANNER_FLAG_KINDS = new Set(['possible-call', 'unresolved-call', 'unsupported', 'parse-error']);

/**
 * Role names that mean the same thing in different SDKs and frameworks, keyed by the role with
 * case and every character other than letters, digits and '*' removed (and a leading
 * 'MessageRole.' prefix). They follow the catalog's own roles: a field that holds the system
 * prompt is 'system', a user turn is 'user' (also when named after its field: Gemini contents,
 * the OpenAI Responses input, a chat's message), and so on.
 * 'prompt' is not an alias: it is a system prompt in some APIs and a user turn in others.
 */
const ROLE_ALIASES = Object.freeze({
  system: 'system',
  systemprompt: 'system',
  systeminstruction: 'system',
  systeminstructions: 'system',
  systemmessage: 'system',
  preamble: 'system',
  globalinstruction: 'system',
  statemodifier: 'system',
  messagemodifier: 'system',
  messagesmodifier: 'system',
  user: 'user',
  human: 'user',
  humanmessage: 'user',
  usermessage: 'user',
  userprompt: 'user',
  usermsg: 'user',
  contents: 'user',
  input: 'user',
  message: 'user',
  assistant: 'assistant',
  ai: 'assistant',
  aimessage: 'assistant',
  assistantmessage: 'assistant',
  model: 'assistant',
  chatbot: 'assistant',
  instructions: 'instructions',
  instruction: 'instructions',
  additionalinstructions: 'instructions',
  handoffdescription: 'description',
  systemtemplate: 'template',
  prompttemplate: 'template',
  responsetemplate: 'template',
  contextprompt: 'template',
});

/** Normalised roles of the turns of a conversation, whose order matters to the model. */
const CONVERSATION_ROLES = new Set(['system', 'developer', 'user', 'assistant', 'tool', 'function', 'placeholder', '*']);

/** @typedef {{ kind: 'text', text: string } | { kind: 'value', expr: string, dynamic?: boolean, reason?: string, invalid?: boolean }} NormPiece */
/** @typedef {{ role: string, slot: string, pieces: NormPiece[], index: number }} NormPart  index: the part's index in the original reading */
/** @typedef {{ op: 'equal'|'scanner'|'reader2', text: string }} DiffChunk */

// ---------------------------------------------------------------------------------------------
// Roles and expressions

/**
 * The canonical form of a role for matching: lower case, only letters, digits and '*', then the
 * aliases (human → user, ai → assistant, system_prompt → system, ...).
 * @param {string} role
 * @returns {string}
 */
function normalizeRole(role) {
  let key = String(role == null ? '' : role).toLowerCase().replace(/[^a-z0-9*]/g, '');
  if (key.startsWith('messagerole') && key.length > 'messagerole'.length) key = key.slice('messagerole'.length);
  return Object.prototype.hasOwnProperty.call(ROLE_ALIASES, key) ? ROLE_ALIASES[key] : key;
}

/**
 * True when two roles match: equal after normalizeRole, or either is '*' (roles unknown).
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
function rolesMatch(a, b) {
  const x = normalizeRole(a);
  const y = normalizeRole(b);
  return x === '*' || y === '*' || x === y;
}

/**
 * The canonical form of a value's expression: every whitespace character removed, then any
 * outer "${...}" or "{...}" that wraps the whole expression removed, repeatedly.
 * "{ ticket[ 'text' ] }" → "ticket['text']", "${user.name}" → "user.name", "{{name}}" → "name".
 * @param {string} expr
 * @returns {string}
 */
function normalizeExpr(expr) {
  let s = String(expr == null ? '' : expr).replace(/\s+/gu, '');
  for (;;) {
    let next = s;
    if (s.startsWith('${') && closesAtEnd(s, 1)) next = s.slice(2, -1);
    else if (s.startsWith('{') && closesAtEnd(s, 0)) next = s.slice(1, -1);
    if (next === s) return s;
    s = next;
  }
}

/**
 * True when the "{" at index open is closed by the last character of s, skipping quoted strings.
 * @param {string} s
 * @param {number} open
 * @returns {boolean}
 */
function closesAtEnd(s, open) {
  if (s[open] !== '{' || !s.endsWith('}')) return false;
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    const c = s[i];
    if (c === '"' || c === "'" || c === '`') {
      i = quoteEnd(s, i);
      continue;
    }
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return i === s.length - 1;
    }
  }
  return false;
}

/**
 * Index of the quote that closes the quoted string starting at i (the last index if unclosed).
 * @param {string} s
 * @param {number} i
 * @returns {number}
 */
function quoteEnd(s, i) {
  for (let j = i + 1; j < s.length; j++) {
    if (s[j] === '\\') j++;
    else if (s[j] === s[i]) return j;
  }
  return s.length - 1;
}

// ---------------------------------------------------------------------------------------------
// Normalising the two readings

/**
 * The scanner's prompt as normalised parts: text segments become text pieces, placeholders
 * value pieces, and dynamic segments value pieces marked dynamic.
 * @param {{ parts?: Array<{ role?: string, slot?: string, segments?: object[] }> }} prompt
 * @returns {NormPart[]}
 */
function scannerParts(prompt) {
  const parts = prompt && Array.isArray(prompt.parts) ? prompt.parts : [];
  return finishParts(parts.map((part) => ({
    role: textOf(part && part.role),
    slot: textOf(part && part.slot),
    pieces: (part && Array.isArray(part.segments) ? part.segments : []).map(segmentPiece),
  })));
}

/**
 * One scanner segment as a piece. An unknown segment type becomes a value that matches nothing.
 * @param {object} segment
 * @returns {NormPiece}
 */
function segmentPiece(segment) {
  const type = segment && segment.type;
  if (type === 'text') return { kind: 'text', text: textOf(segment.value) };
  if (type === 'placeholder') return { kind: 'value', expr: textOf(segment.expr) };
  if (type === 'dynamic') {
    return { kind: 'value', expr: textOf(segment.expr), dynamic: true, reason: textOf(segment.reason) };
  }
  return { kind: 'value', expr: `unknown segment type ${textOf(type)}`, invalid: true };
}

/**
 * Claude's reading of one call as normalised parts. An unknown piece kind becomes a value that
 * matches nothing.
 * @param {{ parts?: Array<{ role?: string, slot?: string, pieces?: object[] }> }} call
 * @returns {NormPart[]}
 */
function readerParts(call) {
  const parts = call && Array.isArray(call.parts) ? call.parts : [];
  return finishParts(parts.map((part) => ({
    role: textOf(part && part.role),
    slot: textOf(part && part.slot),
    pieces: (part && Array.isArray(part.pieces) ? part.pieces : []).map(readerPiece),
  })));
}

/**
 * One of Claude's pieces as a normalised piece.
 * @param {object} piece
 * @returns {NormPiece}
 */
function readerPiece(piece) {
  const kind = piece && piece.kind;
  if (kind === 'text') return { kind: 'text', text: textOf(piece.text) };
  if (kind === 'value') return { kind: 'value', expr: textOf(piece.expr) };
  return { kind: 'value', expr: `unknown piece kind ${textOf(kind)}`, invalid: true };
}

/**
 * Merges each part's pieces, records its original index and drops the parts left empty.
 * @param {Array<{ role: string, slot: string, pieces: NormPiece[] }>} parts
 * @returns {NormPart[]}
 */
function finishParts(parts) {
  return parts
    .map((part, index) => ({ role: part.role, slot: part.slot, pieces: mergePieces(part.pieces), index }))
    .filter((part) => part.pieces.length > 0);
}

/**
 * Joins adjacent text pieces and drops empty ones. Value pieces are kept as they are.
 * @param {NormPiece[]} pieces
 * @returns {NormPiece[]}
 */
function mergePieces(pieces) {
  const out = [];
  for (const piece of pieces) {
    if (piece.kind !== 'text') {
      out.push(piece);
    } else if (piece.text !== '') {
      const last = out[out.length - 1];
      if (last && last.kind === 'text') out[out.length - 1] = { kind: 'text', text: last.text + piece.text };
      else out.push(piece);
    }
  }
  return out;
}

/**
 * A string, or '' for null and undefined.
 * @param {unknown} value
 * @returns {string}
 */
function textOf(value) {
  return value == null ? '' : String(value);
}

// ---------------------------------------------------------------------------------------------
// Runs: a part's pieces as alternating text runs and value runs

/**
 * Groups merged pieces into runs. Text and value runs alternate, because adjacent texts merged.
 * @param {NormPiece[]} pieces
 * @returns {Array<{ type: 'text', text: string } | { type: 'values', items: NormPiece[] }>}
 */
function toRuns(pieces) {
  const runs = [];
  for (const piece of pieces) {
    const last = runs[runs.length - 1];
    if (piece.kind === 'text') runs.push({ type: 'text', text: piece.text });
    else if (last && last.type === 'values') last.items.push(piece);
    else runs.push({ type: 'values', items: [piece] });
  }
  return runs;
}

/**
 * True when a scanner run and a Claude run match under the rules at the top of this file.
 * @param {object} a  the scanner's run
 * @param {object} b  Claude's run
 * @returns {boolean}
 */
function runsMatch(a, b) {
  if (!a || !b || a.type !== b.type) return false;
  if (a.type === 'text') return a.text === b.text;
  return valuesMatch(a.items, b.items);
}

/**
 * True when the scanner's run of values matches Claude's: in order, each placeholder matches one
 * value with an equal normalised expression, and each dynamic segment matches one or more values.
 * @param {NormPiece[]} scanner
 * @param {NormPiece[]} reader
 * @returns {boolean}
 */
function valuesMatch(scanner, reader) {
  if (scanner.some((p) => p.invalid) || reader.some((p) => p.invalid)) return false;
  const memo = new Map();
  const go = (i, j) => {
    if (i === scanner.length) return j === reader.length;
    const key = i * (reader.length + 1) + j;
    if (memo.has(key)) return memo.get(key);
    let ok = false;
    if (scanner[i].dynamic) {
      for (let k = j + 1; k <= reader.length && !ok; k++) ok = go(i + 1, k);
    } else if (j < reader.length && normalizeExpr(scanner[i].expr) === normalizeExpr(reader[j].expr)) {
      ok = go(i + 1, j + 1);
    }
    memo.set(key, ok);
    return ok;
  };
  return go(0, 0);
}

/**
 * A run as display text: text as is, a value as {{expr}}, a dynamic piece as ⟦reason: expr⟧
 * (the same notation as renderPrompt() in model.js).
 * @param {object} run
 * @returns {string}
 */
function renderRun(run) {
  if (run.type === 'text') return run.text;
  return run.items.map((p) => (p.dynamic ? `${DYNAMIC_OPEN}${p.reason}: ${p.expr}${DYNAMIC_CLOSE}` : `{{${p.expr}}}`)).join('');
}

// ---------------------------------------------------------------------------------------------
// Comparing one prompt

/**
 * Compares the scanner's prompt with Claude's reading of the same call.
 * @param {object} prompt  the scanner's Prompt ({ parts: [{ role, slot, segments }] })
 * @param {object} readerCall  one call of Claude's reading ({ line, api, parts: [{ role, slot, pieces }] })
 * @returns {{ equal: true } | { equal: false, diff: object }}
 */
function comparePrompt(prompt, readerCall) {
  const problems = [];
  for (const [a, b] of pairParts(scannerParts(prompt), readerParts(readerCall))) {
    const reason = partProblem(a, b);
    if (reason) problems.push({ a, b, reason });
  }
  if (problems.length === 0) return { equal: true };
  problems.sort(byScannerOrder);
  const first = problems[0];
  return { equal: false, diff: makeDiff(first.a, first.b, first.reason) };
}

/**
 * Pairs the two readings' parts: conversation parts in order, field parts by role (in order
 * within each role). A part with no partner is paired with undefined.
 * @param {NormPart[]} s  the scanner's parts
 * @param {NormPart[]} r  Claude's parts
 * @returns {Array<[NormPart|undefined, NormPart|undefined]>}
 */
function pairParts(s, r) {
  const pairs = [];
  const sc = s.filter(isConversation);
  const rc = r.filter(isConversation);
  for (let k = 0; k < Math.max(sc.length, rc.length); k++) pairs.push([sc[k], rc[k]]);
  const sf = groupByRole(s.filter((p) => !isConversation(p)));
  const rf = groupByRole(r.filter((p) => !isConversation(p)));
  for (const role of new Set([...sf.keys(), ...rf.keys()])) {
    const a = sf.get(role) || [];
    const b = rf.get(role) || [];
    for (let k = 0; k < Math.max(a.length, b.length); k++) pairs.push([a[k], b[k]]);
  }
  return pairs;
}

/**
 * True when a part is a turn of the conversation (its order matters).
 * @param {NormPart} part
 * @returns {boolean}
 */
function isConversation(part) {
  return CONVERSATION_ROLES.has(normalizeRole(part.role));
}

/**
 * Parts grouped by normalised role, keeping their order.
 * @param {NormPart[]} parts
 * @returns {Map<string, NormPart[]>}
 */
function groupByRole(parts) {
  const map = new Map();
  for (const part of parts) {
    const role = normalizeRole(part.role);
    if (!map.has(role)) map.set(role, []);
    map.get(role).push(part);
  }
  return map;
}

/**
 * Orders problems by the scanner's part order; parts only Claude has come last, in its order.
 * @param {{ a?: NormPart, b?: NormPart }} p
 * @param {{ a?: NormPart, b?: NormPart }} q
 * @returns {number}
 */
function byScannerOrder(p, q) {
  const rank = (x) => (x.a ? x.a.index : Number.MAX_SAFE_INTEGER);
  return (rank(p) - rank(q)) || ((p.b ? p.b.index : -1) - (q.b ? q.b.index : -1));
}

/**
 * Why two paired parts don't match, or null when they do.
 * @param {NormPart|undefined} a  the scanner's part
 * @param {NormPart|undefined} b  Claude's part
 * @returns {null|'missing-part'|'extra-part'|'role'|'text'|'value'|'shape'}
 */
function partProblem(a, b) {
  if (!b) return 'missing-part';
  if (!a) return 'extra-part';
  if (!rolesMatch(a.role, b.role)) return 'role';
  const ra = toRuns(a.pieces);
  const rb = toRuns(b.pieces);
  for (let i = 0; i < Math.max(ra.length, rb.length); i++) {
    if (runsMatch(ra[i], rb[i])) continue;
    if (!ra[i] || !rb[i] || ra[i].type !== rb[i].type) return 'shape';
    return ra[i].type === 'text' ? 'text' : 'value';
  }
  return null;
}

/**
 * The diff object of the first part that differs.
 * - part / readerPart: the part's index in the scanner's prompt.parts / in Claude's parts (null when that side has no such part);
 * - scanner.text and reader2.text: the two parts as display text, with runs that match rendered
 *   the same way on both sides;
 * - chunks: their character-level diff: the 'equal' and 'scanner' chunks rebuild scanner.text,
 *   the 'equal' and 'reader2' chunks rebuild reader2.text.
 * @param {NormPart|undefined} a
 * @param {NormPart|undefined} b
 * @param {string} reason
 * @returns {object}
 */
function makeDiff(a, b, reason) {
  const texts = renderPair(a, b);
  const d = diffText(texts.scanner, texts.reader2);
  return {
    part: a ? a.index : null,
    readerPart: b ? b.index : null,
    reason,
    message: diffMessage(a, b, reason, d),
    scanner: a ? { role: a.role, slot: a.slot, text: texts.scanner } : null,
    reader2: b ? { role: b.role, slot: b.slot, text: texts.reader2 } : null,
    at: d.at,
    character: d.character,
    chunks: d.chunks,
  };
}

/**
 * Display texts of two parts. A run that matches the run at the same index on the other side is
 * rendered from the scanner's run on both sides, so only real differences show in the diff.
 * @param {NormPart|undefined} a
 * @param {NormPart|undefined} b
 * @returns {{ scanner: string, reader2: string }}
 */
function renderPair(a, b) {
  const ra = a ? toRuns(a.pieces) : [];
  const rb = b ? toRuns(b.pieces) : [];
  let scanner = '';
  let reader2 = '';
  for (let i = 0; i < Math.max(ra.length, rb.length); i++) {
    if (runsMatch(ra[i], rb[i])) {
      const shared = renderRun(ra[i]);
      scanner += shared;
      reader2 += shared;
    } else {
      if (ra[i]) scanner += renderRun(ra[i]);
      if (rb[i]) reader2 += renderRun(rb[i]);
    }
  }
  return { scanner, reader2 };
}

/**
 * The plain-words message for a mismatch. Part numbers count from 1, in the scanner's prompt
 * (or in Claude's reading, for a part only Claude found).
 * @param {NormPart|undefined} a
 * @param {NormPart|undefined} b
 * @param {string} reason
 * @param {{ at: number, character: number }} d
 * @returns {string}
 */
function diffMessage(a, b, reason, d) {
  if (reason === 'extra-part') return `Claude found a part the scanner didn't: its part ${b.index + 1} (${b.role}).`;
  const n = a.index + 1;
  if (reason === 'missing-part') return `Part ${n} (${a.role}): Claude didn't find this part.`;
  if (reason === 'role') return `Part ${n}: the scanner reads it as "${a.role}", Claude as "${b.role}".`;
  if (reason === 'value') return `Part ${n} (${a.role}): the values the code fills in differ.`;
  return `Part ${n} (${a.role}): the text differs at character ${d.character}.`;
}

// ---------------------------------------------------------------------------------------------
// Character-level diff

/**
 * A character-level diff of two strings, over code points (so emoji are never split).
 * Ops: 'equal' (in both), 'scanner' (only in a), 'reader2' (only in b).
 * @param {string} a  the scanner's text
 * @param {string} b  Claude's text
 * @returns {{ equal: boolean, at: number, character: number, chunks: DiffChunk[] }}
 *   at: UTF-16 index of the first difference (-1 when equal); character: its 1-based code point number (0 when equal)
 */
function diffText(a, b) {
  const x = Array.from(String(a));
  const y = Array.from(String(b));
  let pre = 0;
  while (pre < x.length && pre < y.length && x[pre] === y[pre]) pre++;
  let suf = 0;
  while (suf < x.length - pre && suf < y.length - pre && x[x.length - 1 - suf] === y[y.length - 1 - suf]) suf++;
  const chunks = [];
  pushChunk(chunks, 'equal', x.slice(0, pre).join(''));
  for (const chunk of middleDiff(x.slice(pre, x.length - suf), y.slice(pre, y.length - suf))) {
    pushChunk(chunks, chunk.op, chunk.text);
  }
  pushChunk(chunks, 'equal', x.slice(x.length - suf).join(''));
  const equal = pre === x.length && pre === y.length;
  return {
    equal,
    at: equal ? -1 : x.slice(0, pre).join('').length,
    character: equal ? 0 : pre + 1,
    chunks,
  };
}

/**
 * Appends text to the chunk list, joining it to the last chunk when the op is the same.
 * @param {DiffChunk[]} chunks
 * @param {string} op
 * @param {string} text
 */
function pushChunk(chunks, op, text) {
  if (text === '') return;
  const last = chunks[chunks.length - 1];
  if (last && last.op === op) last.text += text;
  else chunks.push({ op, text });
}

/**
 * The diff of the parts between the common prefix and suffix.
 * @param {string[]} a
 * @param {string[]} b
 * @returns {DiffChunk[]}
 */
function middleDiff(a, b) {
  if (a.length === 0 && b.length === 0) return [];
  if (a.length === 0) return [{ op: 'reader2', text: b.join('') }];
  if (b.length === 0) return [{ op: 'scanner', text: a.join('') }];
  const ops = myers(a, b, DIFF_MAX_EDITS);
  if (ops) return ops;
  return [{ op: 'scanner', text: a.join('') }, { op: 'reader2', text: b.join('') }];
}

/**
 * Myers' shortest edit script over two arrays of characters, or null when it needs more than
 * maxEdits single-character edits.
 * @param {string[]} a
 * @param {string[]} b
 * @param {number} maxEdits
 * @returns {DiffChunk[]|null}
 */
function myers(a, b, maxEdits) {
  const limit = Math.min(maxEdits, a.length + b.length);
  const trace = [];
  let v = new Map([[1, 0]]);
  for (let d = 0; d <= limit; d++) {
    const next = new Map();
    for (let k = -d; k <= d; k += 2) {
      let x = goesDown(v, k, d) ? v.get(k + 1) : v.get(k - 1) + 1;
      let y = x - k;
      while (x < a.length && y < b.length && a[x] === b[y]) {
        x++;
        y++;
      }
      next.set(k, x);
      if (x >= a.length && y >= b.length) {
        trace.push(next);
        return backtrack(trace, a, b);
      }
    }
    trace.push(next);
    v = next;
  }
  return null;
}

/**
 * Myers' choice at diagonal k on step d: true to come from k+1 (an insertion), false from k-1.
 * @param {Map<number, number>} v  furthest x per diagonal after step d-1
 * @param {number} k
 * @param {number} d
 * @returns {boolean}
 */
function goesDown(v, k, d) {
  return k === -d || (k !== d && v.get(k - 1) < v.get(k + 1));
}

/**
 * Walks Myers' trace back from the end to build the edit script.
 * @param {Map<number, number>[]} trace  trace[d] = furthest x per diagonal after step d
 * @param {string[]} a
 * @param {string[]} b
 * @returns {DiffChunk[]}
 */
function backtrack(trace, a, b) {
  const ops = [];
  let x = a.length;
  let y = b.length;
  for (let d = trace.length - 1; d >= 0; d--) {
    const v = d === 0 ? new Map([[1, 0]]) : trace[d - 1];
    const k = x - y;
    const prevK = goesDown(v, k, d) ? k + 1 : k - 1;
    const prevX = d === 0 ? 0 : v.get(prevK);
    const prevY = d === 0 ? 0 : prevX - prevK;
    while (x > prevX && y > prevY) {
      ops.push({ op: 'equal', text: a[x - 1] });
      x--;
      y--;
    }
    if (d > 0) {
      if (x === prevX) ops.push({ op: 'reader2', text: b[y - 1] });
      else ops.push({ op: 'scanner', text: a[x - 1] });
    }
    x = prevX;
    y = prevY;
  }
  const chunks = [];
  for (let i = ops.length - 1; i >= 0; i--) pushChunk(chunks, ops[i].op, ops[i].text);
  return chunks;
}

// ---------------------------------------------------------------------------------------------
// Matching calls and comparing a whole file

/**
 * Pairs the scanner's calls in one file with the calls Claude listed. A pair is possible when
 * Claude's line is within LINE_WINDOW lines of the scanner call's lines. Pairs where the two
 * readings agree are taken first, then the closest lines, then source order; each call is used once.
 * @param {object[]} scannerCalls  CallSites of one file
 * @param {object[]} readerCalls   Claude's calls for that file
 * @param {number} [window]
 * @returns {{ pairs: Array<{ call: object, reader: object }>, extra: object[], missed: object[] }}
 *   extra: scanner calls Claude didn't list; missed: Claude's calls with no scanner call
 */
function matchCalls(scannerCalls, readerCalls, window = LINE_WINDOW) {
  const candidates = [];
  scannerCalls.forEach((call, i) => {
    const from = call.line - window;
    const to = (Number.isInteger(call.endLine) && call.endLine >= call.line ? call.endLine : call.line) + window;
    readerCalls.forEach((reader, j) => {
      if (reader.line < from || reader.line > to) return;
      const agree = comparePrompt(call.prompt, reader).equal;
      candidates.push({ i, j, agree, cost: Math.abs(reader.line - call.line) });
    });
  });
  candidates.sort((p, q) => (Number(q.agree) - Number(p.agree)) || (p.cost - q.cost) || (p.i - q.i) || (p.j - q.j));
  const usedCalls = new Set();
  const usedReaders = new Set();
  const pairs = [];
  for (const c of candidates) {
    if (usedCalls.has(c.i) || usedReaders.has(c.j)) continue;
    usedCalls.add(c.i);
    usedReaders.add(c.j);
    pairs.push({ i: c.i, call: scannerCalls[c.i], reader: readerCalls[c.j] });
  }
  pairs.sort((p, q) => p.i - q.i);
  return {
    pairs: pairs.map((p) => ({ call: p.call, reader: p.reader })),
    extra: scannerCalls.filter((_, i) => !usedCalls.has(i)),
    missed: readerCalls.filter((_, j) => !usedReaders.has(j)),
  };
}

/**
 * Compares Claude's reading of one file with the scanner's calls in that file.
 * - A pair that agrees → 'verified'; one that differs → 'mismatch' with diff and reader2.
 * - A scanner call Claude didn't list → 'mismatch', plus a 'reader-extra' issue.
 * - A Claude call with no scanner call → a 'reader-missed' issue, unless it is within
 *   LINE_WINDOW lines of a line in coveredLines (a wrapper the scanner reports at its call sites).
 * @param {{
 *   file: string, calls: object[], reading: { calls: object[], notes: string },
 *   coveredLines?: number[], scannerIssues?: object[], checkedAt?: string, model?: string, cached?: boolean,
 * }} input
 * @returns {{ verifications: Array<{ id: string, verification: object }>, issues: object[] }}
 */
function compareFile(input) {
  const calls = [...(input.calls || [])].sort(byLine);
  const reading = input.reading || { calls: [], notes: '' };
  const { pairs, extra, missed } = matchCalls(calls, reading.calls || []);
  const context = { notes: textOf(reading.notes), model: input.model, cached: Boolean(input.cached) };
  const stamp = input.checkedAt ? { checkedAt: input.checkedAt } : {};
  const results = new Map();
  for (const { call, reader } of pairs) {
    const outcome = comparePrompt(call.prompt, reader);
    const reader2 = readerRecord(reader, context);
    results.set(call.id, outcome.equal
      ? { state: 'verified', reader2, ...stamp }
      : { state: 'mismatch', reader2, diff: outcome.diff, message: outcome.diff.message, ...stamp });
  }
  for (const call of extra) results.set(call.id, unlistedVerification(call, stamp));
  const verifications = calls.map((call) => ({ id: call.id, verification: results.get(call.id) }));
  const issues = [
    ...extra.map((call) => extraIssue(input.file, call)),
    ...missed
      .filter((reader) => !isCovered(reader.line, input.coveredLines || []))
      .map((reader) => missedIssue(input.file, reader, input.scannerIssues || [], context)),
  ];
  return { verifications, issues: issues.sort(byLineThenKind) };
}

/**
 * The verification of a scanner call that Claude didn't list.
 * @param {object} call
 * @param {object} stamp
 * @returns {object}
 */
function unlistedVerification(call, stamp) {
  const message = "Claude didn't list this call, so the two readers disagree.";
  const text = scannerParts(call.prompt).map(renderPart).join('\n---\n');
  const diff = {
    part: null,
    readerPart: null,
    reason: 'missing-call',
    message,
    scanner: { role: null, slot: null, text },
    reader2: null,
    at: text ? 0 : -1,
    character: text ? 1 : 0,
    chunks: text ? [{ op: 'scanner', text }] : [],
  };
  return { state: 'mismatch', reader2: null, diff, message, ...stamp };
}

/**
 * A normalised part as display text, with its "[role|slot]" header (as renderPrompt() shows it).
 * @param {NormPart} part
 * @returns {string}
 */
function renderPart(part) {
  return `[${part.role}|${part.slot}]\n${toRuns(part.pieces).map(renderRun).join('')}`;
}

/**
 * Claude's reading of one call, as kept in verification.reader2 and in reader-missed issues.
 * @param {object} reader
 * @param {{ notes: string, model?: string, cached: boolean }} context
 * @returns {object}
 */
function readerRecord(reader, context) {
  return {
    line: reader.line,
    api: textOf(reader.api),
    parts: (reader.parts || []).map((part) => ({
      role: textOf(part.role),
      slot: textOf(part.slot),
      pieces: (part.pieces || []).map((p) => (p.kind === 'text'
        ? { kind: 'text', text: textOf(p.text) }
        : { kind: 'value', expr: textOf(p.expr) })),
    })),
    notes: context.notes,
    model: context.model || null,
    cached: context.cached,
  };
}

/**
 * The 'reader-extra' issue for a scanner call Claude didn't list (informational).
 * @param {string} file
 * @param {object} call
 * @returns {object}
 */
function extraIssue(file, call) {
  return {
    file,
    line: call.line,
    kind: 'reader-extra',
    message: "Claude didn't list this call, so its prompt wasn't confirmed by the second reader.",
    callId: call.id,
  };
}

/**
 * The 'reader-missed' issue for a call Claude listed that the scanner has no call site for.
 * @param {string} file
 * @param {object} reader
 * @param {object[]} scannerIssues  the scanner's issues in this file
 * @param {{ notes: string, model?: string, cached: boolean }} context
 * @returns {object}
 */
function missedIssue(file, reader, scannerIssues, context) {
  const api = textOf(reader.api).trim().slice(0, 80);
  const flagged = scannerIssues.some((i) => SCANNER_FLAG_KINDS.has(i.kind) && Math.abs(i.line - reader.line) <= LINE_WINDOW);
  const message = `Possible prompt the scanner didn't read: Claude found ${api ? `a call (${api})` : 'a call'} here.`
    + (flagged ? ' The scanner also flagged this line.' : '');
  return { file, line: reader.line, kind: 'reader-missed', message, reader2: readerRecord(reader, context) };
}

/**
 * True when line is within LINE_WINDOW lines of one of the covered lines.
 * @param {number} line
 * @param {number[]} covered
 * @returns {boolean}
 */
function isCovered(line, covered) {
  return covered.some((c) => Math.abs(c - line) <= LINE_WINDOW);
}

/**
 * Sort order for calls: by line, then column, then id.
 * @param {object} a
 * @param {object} b
 * @returns {number}
 */
function byLine(a, b) {
  return (a.line - b.line) || ((a.column || 0) - (b.column || 0)) || compareStrings(String(a.id), String(b.id));
}

/**
 * Sort order for issues of one file: by line, then kind, then message.
 * @param {object} a
 * @param {object} b
 * @returns {number}
 */
function byLineThenKind(a, b) {
  return (a.line - b.line) || compareStrings(a.kind, b.kind) || compareStrings(a.message, b.message);
}

/**
 * Code-unit string order, the same on every machine (localeCompare depends on the locale).
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function compareStrings(a, b) {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

module.exports = {
  LINE_WINDOW,
  DIFF_MAX_EDITS,
  ROLE_ALIASES,
  normalizeRole,
  rolesMatch,
  normalizeExpr,
  scannerParts,
  readerParts,
  mergePieces,
  comparePrompt,
  diffText,
  matchCalls,
  compareFile,
};
