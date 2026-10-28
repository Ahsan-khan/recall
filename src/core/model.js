'use strict';

/**
 * The Iris data model (SPEC.md section 2): the inventory typedefs, call ids,
 * renderPrompt(), names and placeholder labels, and the UTF-16 / UTF-8 offset helpers.
 * Plain Node (CommonJS), no Electron, no dependencies.
 *
 * Offsets: every SourceRef offset is a UTF-8 byte offset into the file's raw bytes, BOM included.
 * Both parsers (web-tree-sitter and the TypeScript compiler API) report UTF-16 code-unit indexes
 * into the decoded, BOM-less text, so analyzers convert with createOffsetMap(text, { bom }).
 *
 * Lines and columns are 1-based. Lines break at LF, CRLF and a lone CR, as editors show them.
 * Columns count characters (Unicode code points), so an emoji is one column and a tab is one column.
 */

const crypto = require('node:crypto');

/** @typedef {{
 *   version: 1, root: string, scannedAt: string, durationMs: number,
 *   stats: { files: number, aiFiles: number, calls: number, complete: number, partial: number, unresolved: number,
 *            verified: number, mismatch: number, unchecked: number, issues: number },
 *   files: Array<{ path: string, language: 'python'|'javascript'|'typescript', sha256: string, size: number, ai: boolean }>,
 *   calls: CallSite[],
 *   templates?: SourceTemplate[], // source definitions, not confirmed runtime calls
 *   connections?: Array<{from: string, to: string, kind: 'model-output'|'ai-inferred', certainty: 'direct'|'possible'}>,
 *   discovery?: {state: 'complete'|'partial'|'disabled'|'unavailable'|'reused', totalFiles: number, reviewedFiles: number, totalChunks: number, reviewedChunks: number},
 *   issues: Issue[],
 * }} Inventory */

/** @typedef {{
 *   id: string,                       // stable: sha1(file + '\0' + enclosing.qualname + '\0' + api.id + '\0' + ordinal) first 16 hex
 *   file: string, line: number, column: number, endLine: number,   // the call expression
 *   language: 'python'|'javascript'|'typescript',
 *   api: { id: string, provider: string, kind: 'sdk'|'framework'|'http'|'event'|'wrapper', label: string },
 *   via?: Array<{ file: string, line: number, function: string }>, // wrapper chain, outermost first
 *   model: { value: string|null, source?: SourceRef },
 *   enclosing: { kind: 'function'|'method'|'class'|'module', name: string, qualname: string },
 *   name: string,                     // human label, e.g. "Extract fields" (humanizeName of the enclosing function, etc.)
 *   prompt: Prompt,
 *   verification: Verification,
 *   analysis?: {kind?: 'model-input', conditions?: object[], downstream?: object[], upstream?: object[], branchLimit?: boolean, discovery?: object, discoveryDescriptor?: object},
 * }} CallSite */

/** @typedef {Omit<CallSite, 'api'> & {
 *   sourceOnly: true, symbol: string,
 *   api: { id: 'source.template', provider: string, kind: 'template', label: string }
 * }} SourceTemplate */

/** @typedef {{
 *   parts: PromptPart[],              // in the order the model receives them: system/instructions first, then messages in order
 *   status: 'complete'|'partial'|'unresolved',   // complete = no dynamic segment; unresolved = no readable text at all
 * }} Prompt */

/** @typedef {{
 *   slot: string,                     // where it came from: 'system', 'messages[1].content', 'instructions', 'config.system_instruction', 'arg0', ...
 *   role: string,                     // 'system'|'developer'|'user'|'assistant'|'instructions'|'input'|'template'|'role'|'goal'|'backstory'|'description'|'expected_output'|'prompt'|...
 *   segments: Segment[],
 * }} PromptPart */

/** @typedef {
 *   { type: 'text', value: string, source: SourceRef, editable: boolean, readonlyReason?: string, sharedBy?: string[] } |
 *   { type: 'placeholder', expr: string, label: string, origin: 'fstring'|'template'|'format'|'percent'|'param'|'concat'|'template-var', source: SourceRef } |
 *   { type: 'dynamic', expr: string, reason: string, source: SourceRef }
 * } Segment */
// text: `value` is the RUNTIME string (escapes resolved, Python CRLF→LF in source normalised, dedent applied...).
// placeholder: a value the code fills in at runtime (an f-string {expr}, a ${expr}, a .format field, a function parameter...),
//              or a template variable of a framework template ({name} in a LangChain PromptTemplate → origin 'template-var').
//              `label` is a friendly name derived from expr: 'customer.name' → 'customer name', 'ticket["text"]' → 'ticket text'.
// dynamic: a piece the scanner cannot read statically (a call to unknown code, a loop, a conditional, a value from a file whose
//          path isn't a literal, a database...). `reason` is short and plain: 'built by a function call', 'built in a loop', ...
// sharedBy: ids of every OTHER call site whose prompt includes this same literal (same file + byte range). Filled by core/index.js.

/** @typedef {{
 *   file: string, start: number, end: number,     // the whole literal token (or expression) in bytes
 *   line: number, column: number, endLine: number, endColumn: number,
 *   literal?: LiteralInfo,                       // present when the source is a string literal chunk that can be edited
 * }} SourceRef */

/** @typedef {{
 *   lang: 'python'|'js',
 *   kind: 'string'|'fstring-chunk'|'template-chunk'|'file',  // file = whole content of a text file the code reads
 *   prefix: string,                               // Python: '', 'r', 'u', 'f', 'rf', 'fr' (case kept); JS: ''
 *   quote: string,                                // "'", '"', "'''", '"""', '`'
 *   contentStart: number, contentEnd: number,     // bytes of the text between the quotes that this segment's value comes from
 *   transforms: string[],                         // e.g. ['dedent'], ['strip'], ['cleandoc'] — applied after decoding, in order
 *   newline: '\n'|'\r\n',                         // the file's line ending (for encoding multi-line edits)
 * }} LiteralInfo */

/** @typedef {{ state: 'verified'|'mismatch'|'pending'|'unchecked'|'error', reader2?: object, diff?: object, message?: string, checkedAt?: string }} Verification */

/** @typedef {{ file: string, line: number, kind: 'parse-error'|'unresolved-call'|'possible-call'|'unsupported'|'reader-missed'|'reader-extra'|'read-error', message: string, callId?: string }} Issue */

/** @typedef {{ phase: 'listing'|'reading'|'analyzing'|'verifying'|'done', done: number, total: number, file?: string }} ProgressEvent */

const INVENTORY_VERSION = 1;
const LANGUAGES = Object.freeze(['python', 'javascript', 'typescript']);
const API_KINDS = Object.freeze(['sdk', 'framework', 'http', 'event', 'wrapper']);
const ENCLOSING_KINDS = Object.freeze(['function', 'method', 'class', 'module']);
const PROMPT_STATUSES = Object.freeze(['complete', 'partial', 'unresolved']);
const SEGMENT_TYPES = Object.freeze(['text', 'placeholder', 'dynamic']);
const PLACEHOLDER_ORIGINS = Object.freeze(['fstring', 'template', 'format', 'percent', 'param', 'concat', 'template-var']);
const LITERAL_KINDS = Object.freeze(['string', 'fstring-chunk', 'template-chunk', 'file']);
const VERIFICATION_STATES = Object.freeze(['verified', 'mismatch', 'pending', 'unchecked', 'error']);
const ISSUE_KINDS = Object.freeze([
  'parse-error', 'unresolved-call', 'possible-call', 'unsupported', 'reader-missed', 'reader-extra', 'read-error',
]);
const PHASES = Object.freeze(['listing', 'reading', 'analyzing', 'verifying', 'done']);

const DYNAMIC_OPEN = '⟦'; // ⟦
const DYNAMIC_CLOSE = '⟧'; // ⟧

// ---------------------------------------------------------------------------------------------
// Hashes and ids

/**
 * Hex SHA-256 of raw bytes (a string is hashed as its UTF-8 encoding).
 * @param {Buffer|Uint8Array|string} bytes
 * @returns {string}
 */
function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

/**
 * The stable call id of SPEC section 2: the first 16 hex digits of
 * sha1(file + '\0' + qualname + '\0' + apiId + '\0' + ordinal). The ordinal counts, from 0 in
 * source order, the calls that share the same file, enclosing qualname and api id.
 * Also accepts one object: makeCallId({ file, qualname, apiId, ordinal }).
 * @param {string|{file: string, qualname: string, apiId: string, ordinal: number}} file
 * @param {string} [qualname]
 * @param {string} [apiId]
 * @param {number} [ordinal]
 * @returns {string}
 */
function makeCallId(file, qualname, apiId, ordinal) {
  if (file && typeof file === 'object') return makeCallId(file.file, file.qualname, file.apiId, file.ordinal);
  const key = `${file}\0${qualname}\0${apiId}\0${ordinal}`;
  return crypto.createHash('sha1').update(key, 'utf8').digest('hex').slice(0, 16);
}

// ---------------------------------------------------------------------------------------------
// Rendering

/**
 * Renders one segment the way renderPrompt() does: text as its value, a placeholder as
 * {{expr}}, a dynamic piece as ⟦reason: expr⟧.
 * @param {Segment} segment
 * @returns {string}
 */
function renderSegment(segment) {
  if (!segment || typeof segment !== 'object') throw new TypeError('renderSegment: not a segment');
  if (segment.type === 'text') return String(segment.value);
  if (segment.type === 'placeholder') return `{{${segment.expr}}}`;
  if (segment.type === 'dynamic') return `${DYNAMIC_OPEN}${segment.reason}: ${segment.expr}${DYNAMIC_CLOSE}`;
  throw new TypeError(`renderSegment: unknown segment type "${segment.type}"`);
}

/**
 * The canonical text of a prompt, used by the tests and the comparison (SPEC section 2):
 * each part as "[<role>|<slot>]" on its own line followed by its segments, parts joined
 * with "\n---\n". A prompt with no parts renders as ''.
 * @param {Prompt} prompt
 * @returns {string}
 */
function renderPrompt(prompt) {
  const parts = (prompt && Array.isArray(prompt.parts)) ? prompt.parts : [];
  return parts.map(renderPart).join('\n---\n');
}

/**
 * Renders one part: its "[role|slot]" header line, then its segments.
 * @param {PromptPart} part
 * @returns {string}
 */
function renderPart(part) {
  const segments = Array.isArray(part.segments) ? part.segments : [];
  return `[${part.role}|${part.slot}]\n${segments.map(renderSegment).join('')}`;
}

/**
 * The prompt status of SPEC section 2, computed from the segments:
 * - 'unresolved' when there is nothing at all, or no text segment carries any characters
 *   while at least one piece is dynamic (no readable text);
 * - 'complete' when no segment is dynamic (placeholders are fine: the code fills them in);
 * - 'partial' otherwise.
 * @param {Prompt|{parts: PromptPart[]}} prompt
 * @returns {'complete'|'partial'|'unresolved'}
 */
function promptStatus(prompt) {
  const segments = [];
  for (const part of (prompt && prompt.parts) || []) segments.push(...(part.segments || []));
  if (segments.length === 0) return 'unresolved';
  const hasDynamic = segments.some((s) => s.type === 'dynamic');
  if (!hasDynamic) return 'complete';
  const hasText = segments.some((s) => s.type === 'text' && String(s.value).length > 0);
  return hasText ? 'partial' : 'unresolved';
}

// ---------------------------------------------------------------------------------------------
// Names and labels

/**
 * Splits an identifier into words at '_', '-', '.', spaces and camelCase boundaries.
 * "parseHTMLReply" → ['parse', 'HTML', 'Reply'].
 * @param {string} id
 * @returns {string[]}
 */
function splitIdentifier(id) {
  const spaced = String(id)
    .replace(/([\p{Ll}\p{Nd}])(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2');
  return spaced.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/**
 * Lower-cases the words of one identifier, keeping acronyms (LLM, HTML) unless the whole
 * identifier is in capitals (SYSTEM_PROMPT → system prompt).
 * @param {string[]} words
 * @param {boolean} shouting  true when the identifier has no lower-case letter
 * @returns {string[]}
 */
function normaliseWords(words, shouting) {
  return words.map((w) => {
    const acronym = !shouting && w.length >= 2 && /\p{Lu}/u.test(w) && !/\p{Ll}/u.test(w);
    return acronym ? w : w.toLowerCase();
  });
}

/**
 * A human name from an identifier: extract_fields → "Extract fields",
 * buildReplyPrompt → "Build reply prompt", SYSTEM_PROMPT → "System prompt", get_LLM_reply → "Get LLM reply".
 * @param {string} id
 * @returns {string}
 */
function humanizeName(id) {
  const text = String(id == null ? '' : id);
  const words = normaliseWords(splitIdentifier(text), !/\p{Ll}/u.test(text));
  if (words.length === 0) return '';
  const sentence = words.join(' ');
  const first = String.fromCodePoint(sentence.codePointAt(0));
  return first.toUpperCase() + sentence.slice(first.length);
}

const LABEL_NOISE = new Set([
  'self', 'cls', 'this', 'await', 'new', 'typeof', 'void', 'lambda', 'not', 'and', 'or', 'in', 'is',
  'if', 'else', 'for', 'of', 'None', 'True', 'False', 'null', 'undefined', 'true', 'false',
]);
const LABEL_MAX_WORDS = 6;

/**
 * Removes one wrapping "${...}" or "{...}" when it encloses the whole expression.
 * @param {string} expr
 * @returns {string}
 */
function stripExprWrapper(expr) {
  let s = expr.trim();
  if (s.startsWith('${') && s.endsWith('}') && closingIndex(s, 1) === s.length - 1) s = s.slice(2, -1).trim();
  else if (s.startsWith('{') && s.endsWith('}') && closingIndex(s, 0) === s.length - 1) s = s.slice(1, -1).trim();
  return s;
}

/**
 * Index of the bracket that closes the one at `open`, skipping quoted strings; -1 if none.
 * @param {string} s
 * @param {number} open
 * @returns {number}
 */
function closingIndex(s, open) {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    const c = s[i];
    if (c === '"' || c === "'" || c === '`') { i = skipQuoted(s, i); continue; }
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') { depth--; if (depth === 0) return i; }
  }
  return -1;
}

/**
 * Index of the closing quote of the quoted string starting at i (or the last index).
 * @param {string} s
 * @param {number} i
 * @returns {number}
 */
function skipQuoted(s, i) {
  const q = s[i];
  for (let j = i + 1; j < s.length; j++) {
    if (s[j] === '\\') { j++; continue; }
    if (s[j] === q) return j;
  }
  return s.length - 1;
}

/**
 * Drops a Python f-string suffix from an interpolation's text: a top-level ":format_spec",
 * a "!r" / "!s" / "!a" conversion, and a self-documenting "=". A top-level ':' after a '?'
 * is a JS conditional, not a format spec, and is kept.
 * @param {string} expr
 * @returns {string}
 */
function stripFormatSuffix(expr) {
  let depth = 0;
  let sawQuestion = false;
  let cut = expr.length;
  for (let i = 0; i < expr.length; i++) {
    const c = expr[i];
    if (c === '"' || c === "'" || c === '`') { i = skipQuoted(expr, i); continue; }
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (depth === 0 && c === '?') sawQuestion = true;
    else if (depth === 0 && c === ':' && !sawQuestion) { cut = i; break; }
  }
  let s = expr.slice(0, cut).trimEnd();
  s = s.replace(/!\s*[rsa]$/, '').trimEnd();
  if (/[^=!<>]=$/.test(s)) s = s.slice(0, -1).trimEnd();
  return s;
}

/**
 * A friendly label for a placeholder expression: customer.name → "customer name",
 * ticket["text"] → "ticket text", self.system_prompt → "system prompt", {price:.2f} → "price".
 * Falls back to "value" when the expression has no words.
 * @param {string} expr
 * @returns {string}
 */
function labelForExpr(expr) {
  const s = stripFormatSuffix(stripExprWrapper(String(expr == null ? '' : expr)));
  const words = [];
  const token = /(["'`])((?:\\.|(?!\1)[^\\])*)\1|[\p{L}_$][\p{L}\p{N}_$]*|\p{N}+/gu;
  let m;
  while ((m = token.exec(s)) !== null) {
    if (m[1]) {
      words.push(...normaliseWords(splitIdentifier(m[2]), !/\p{Ll}/u.test(m[2])));
    } else if (/^\p{N}+$/u.test(m[0])) {
      words.push(m[0]);
    } else if (!LABEL_NOISE.has(m[0])) {
      words.push(...normaliseWords(splitIdentifier(m[0]), !/\p{Ll}/u.test(m[0])));
    }
  }
  const deduped = words.filter((w, i) => i === 0 || w !== words[i - 1]);
  return deduped.length ? deduped.slice(0, LABEL_MAX_WORDS).join(' ') : 'value';
}

// ---------------------------------------------------------------------------------------------
// Offsets: UTF-16 code-unit indexes (JS strings, both parsers) ⇄ UTF-8 byte offsets (SPEC)

const CHECKPOINT_STEP = 64;
const SMALL_TEXT = 256;
const CACHE_SIZE = 8;

/** @param {number} c */
const isHigh = (c) => c >= 0xd800 && c <= 0xdbff;
/** @param {number} c */
const isLow = (c) => c >= 0xdc00 && c <= 0xdfff;

/**
 * True when index i of text falls between the two halves of a surrogate pair.
 * @param {string} text
 * @param {number} i
 * @returns {boolean}
 */
function splitsPair(text, i) {
  return i > 0 && i < text.length && isHigh(text.charCodeAt(i - 1)) && isLow(text.charCodeAt(i));
}

/**
 * UTF-8 length of the code unit at j, treating a surrogate pair as 4 bytes on its high half
 * and 0 on its low half, and a lone surrogate as 3 bytes (U+FFFD), like Buffer.byteLength.
 * @param {string} text
 * @param {number} j
 * @returns {number}
 */
function unitBytes(text, j) {
  const c = text.charCodeAt(j);
  if (c < 0x80) return 1;
  if (c < 0x800) return 2;
  if (isHigh(c) && j + 1 < text.length && isLow(text.charCodeAt(j + 1))) return 4;
  if (isLow(c) && j > 0 && isHigh(text.charCodeAt(j - 1))) return 0;
  return 3;
}

/**
 * Converts between UTF-16 indexes into a decoded text and UTF-8 byte offsets into the file,
 * and gives 1-based line/column positions. Built once per file; queries are O(64) or O(log n).
 * Byte offsets include the BOM when the map was made with { bom: true }.
 */
class OffsetMap {
  /**
   * @param {string} text  the decoded text, without its BOM
   * @param {{bom?: boolean}} [options]
   */
  constructor(text, options = {}) {
    this.text = String(text);
    this.bomBytes = options.bom ? 3 : 0;
    this.ascii = /^[\x00-\x7f]*$/.test(this.text);
    this.textBytes = this.ascii ? this.text.length : Buffer.byteLength(this.text, 'utf8');
    this._checkpoints = null;
    this._lineStarts = null;
  }

  /** @returns {Int32Array} byte offset of every CHECKPOINT_STEP-th code unit */
  checkpoints() {
    if (this._checkpoints) return this._checkpoints;
    const text = this.text;
    const cps = new Int32Array(Math.floor(text.length / CHECKPOINT_STEP) + 1);
    let acc = 0;
    for (let j = 0; j < text.length; j++) {
      if (j % CHECKPOINT_STEP === 0) cps[j / CHECKPOINT_STEP] = acc;
      acc += unitBytes(text, j);
    }
    if (text.length % CHECKPOINT_STEP === 0) cps[text.length / CHECKPOINT_STEP] = acc;
    this._checkpoints = cps;
    return cps;
  }

  /**
   * Bytes of text.slice(0, i), without the BOM.
   * @param {number} i
   * @returns {number}
   */
  textByteOffset(i) {
    checkIndex(this.text, i);
    if (this.ascii) return i;
    const k = Math.floor(i / CHECKPOINT_STEP);
    let acc = this.checkpoints()[k];
    let j = k * CHECKPOINT_STEP;
    while (j < i) acc += unitBytes(this.text, j++);
    return acc;
  }

  /**
   * UTF-16 index for a byte offset into the text's UTF-8 encoding (no BOM).
   * @param {number} b
   * @returns {number}
   */
  textIndex(b) {
    if (!Number.isInteger(b) || b < 0 || b > this.textBytes) {
      throw new RangeError(`byte offset ${b} is outside 0..${this.textBytes}`);
    }
    if (this.ascii) return b;
    const cps = this.checkpoints();
    let lo = 0;
    let hi = cps.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (cps[mid] <= b) lo = mid; else hi = mid - 1;
    }
    let j = lo * CHECKPOINT_STEP;
    let acc = cps[lo];
    if (splitsPair(this.text, j)) j++;
    while (acc < b && j < this.text.length) {
      const n = unitBytes(this.text, j);
      acc += n;
      j += n === 4 ? 2 : 1;
    }
    if (acc !== b) throw new RangeError(`byte offset ${b} falls inside a character`);
    return j;
  }

  /**
   * File byte offset (BOM included) of UTF-16 index i.
   * @param {number} i
   * @returns {number}
   */
  byteOffset(i) {
    return this.bomBytes + this.textByteOffset(i);
  }

  /**
   * UTF-16 index of a file byte offset (BOM included). Byte 0 of a file with a BOM (the start
   * of the file) maps to index 0; bytes 1 and 2 fall inside the BOM and throw a RangeError.
   * @param {number} b
   * @returns {number}
   */
  index(b) {
    if (this.bomBytes && b === 0) return 0;
    if (Number.isInteger(b) && b > 0 && b < this.bomBytes) {
      throw new RangeError(`byte offset ${b} falls inside the BOM`);
    }
    return this.textIndex(b - this.bomBytes);
  }

  /** @returns {number[]} UTF-16 index of the start of every line */
  lineStarts() {
    if (this._lineStarts) return this._lineStarts;
    const text = this.text;
    const starts = [0];
    for (let j = 0; j < text.length; j++) {
      const c = text.charCodeAt(j);
      if (c === 10) starts.push(j + 1);
      else if (c === 13) {
        if (text.charCodeAt(j + 1) === 10) j++;
        starts.push(j + 1);
      }
    }
    this._lineStarts = starts;
    return starts;
  }

  /**
   * 1-based line and character column of UTF-16 index i.
   * @param {number} i
   * @returns {{line: number, column: number}}
   */
  position(i) {
    checkIndex(this.text, i);
    const starts = this.lineStarts();
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= i) lo = mid; else hi = mid - 1;
    }
    return { line: lo + 1, column: 1 + codePointCount(this.text, starts[lo], i) };
  }

  /**
   * 1-based line and column of a file byte offset (BOM included).
   * @param {number} b
   * @returns {{line: number, column: number}}
   */
  positionOfByte(b) {
    return this.position(this.index(b));
  }

  /**
   * The byte range and positions of [startIndex, endIndex): the SourceRef fields other than
   * file and literal. endColumn is the column just after the last character.
   * @param {number} startIndex
   * @param {number} endIndex
   * @returns {{start: number, end: number, line: number, column: number, endLine: number, endColumn: number}}
   */
  span(startIndex, endIndex) {
    if (endIndex < startIndex) throw new RangeError(`span end ${endIndex} is before start ${startIndex}`);
    const a = this.position(startIndex);
    const z = this.position(endIndex);
    return {
      start: this.byteOffset(startIndex), end: this.byteOffset(endIndex),
      line: a.line, column: a.column, endLine: z.line, endColumn: z.column,
    };
  }
}

/**
 * Throws a RangeError unless i is a valid UTF-16 boundary of text.
 * @param {string} text
 * @param {number} i
 */
function checkIndex(text, i) {
  if (!Number.isInteger(i) || i < 0 || i > text.length) {
    throw new RangeError(`index ${i} is outside 0..${text.length}`);
  }
  if (splitsPair(text, i)) throw new RangeError(`index ${i} splits a surrogate pair`);
}

/**
 * Number of code points in text.slice(from, to).
 * @param {string} text
 * @param {number} from
 * @param {number} to
 * @returns {number}
 */
function codePointCount(text, from, to) {
  let n = 0;
  for (let j = from; j < to; j++) {
    if (!(isLow(text.charCodeAt(j)) && j > from && isHigh(text.charCodeAt(j - 1)))) n++;
  }
  return n;
}

const mapCache = new Map();

/**
 * A cached BOM-less OffsetMap for text (the last few texts are kept).
 * @param {string} text
 * @returns {OffsetMap}
 */
function cachedMap(text) {
  let map = mapCache.get(text);
  if (map) {
    mapCache.delete(text);
  } else {
    map = new OffsetMap(text);
    if (mapCache.size >= CACHE_SIZE) mapCache.delete(mapCache.keys().next().value);
  }
  mapCache.set(text, map);
  return map;
}

/**
 * Creates an offset map for one file's decoded text. Pass { bom: true } when the file starts
 * with a UTF-8 BOM, so byte offsets count it (SPEC section 2).
 * @param {string} text
 * @param {{bom?: boolean}} [options]
 * @returns {OffsetMap}
 */
function createOffsetMap(text, options) {
  return new OffsetMap(text, options);
}

/**
 * UTF-8 byte length of text.slice(0, i). Throws a RangeError when i is out of range or
 * splits a surrogate pair. Add 3 for a file with a BOM, or use createOffsetMap(text, { bom }).
 * @param {string} text
 * @param {number} i  UTF-16 code-unit index
 * @returns {number}
 */
function utf16ToUtf8Offset(text, i) {
  const s = String(text);
  if (s.length <= SMALL_TEXT) {
    checkIndex(s, i);
    return Buffer.byteLength(s.slice(0, i), 'utf8');
  }
  return cachedMap(s).textByteOffset(i);
}

/**
 * UTF-16 index into text of the UTF-8 byte offset b (counted from the start of text, no BOM).
 * Throws a RangeError when b is out of range or falls inside a multi-byte character.
 * @param {string} text
 * @param {number} b
 * @returns {number}
 */
function utf8ToUtf16Offset(text, b) {
  return cachedMap(String(text)).textIndex(b);
}

/**
 * 1-based line and character column of UTF-16 index i in text.
 * @param {string} text
 * @param {number} i
 * @returns {{line: number, column: number}}
 */
function lineColumnAt(text, i) {
  return cachedMap(String(text)).position(i);
}

module.exports = {
  INVENTORY_VERSION,
  LANGUAGES,
  API_KINDS,
  ENCLOSING_KINDS,
  PROMPT_STATUSES,
  SEGMENT_TYPES,
  PLACEHOLDER_ORIGINS,
  LITERAL_KINDS,
  VERIFICATION_STATES,
  ISSUE_KINDS,
  PHASES,
  DYNAMIC_OPEN,
  DYNAMIC_CLOSE,
  sha256,
  makeCallId,
  renderSegment,
  renderPart,
  renderPrompt,
  promptStatus,
  splitIdentifier,
  humanizeName,
  labelForExpr,
  OffsetMap,
  createOffsetMap,
  utf16ToUtf8Offset,
  utf8ToUtf16Offset,
  lineColumnAt,
  codePointCount,
};
