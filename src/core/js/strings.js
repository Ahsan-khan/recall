'use strict';

/**
 * JS literal decode/encode for the analyzer and core/edit.js (SPEC sections 5 and 7).
 *
 * A JS LiteralInfo carries SPEC's fields plus `js`, which says exactly how the segment's value
 * is computed from the source between contentStart and contentEnd:
 *   js.base   'string' (a '...' or "..." literal), 'cooked' (a template chunk), 'raw' (String.raw,
 *             or a tag that reads TemplateStringsArray.raw), or 'file' (a text file's content)
 *   js.chunk  'whole' | 'head' | 'middle' | 'tail' for a template chunk
 *   js.steps  what runs after decoding, in order:
 *             { t: 'tag', ... }   a dedent-style tag over the whole template (tags.js)
 *             { t: 'trim', side } .trim() / .trimStart() / .trimEnd() on the joined text
 *             { t: 'vars', format } LangChain template text: 'f-string' turns {{ }} into { }
 * `transforms` lists the same steps by name for display.
 */

const esc = require('./escapes');
const tags = require('./tags');
const { ts } = require('./parse');
const model = require('../model');

// ---------------------------------------------------------------------------------------------
// Tokens

/**
 * The content range of a literal token: the text between its delimiters, as UTF-16 indexes.
 * @param {import('typescript').Node} node
 * @param {import('typescript').SourceFile} sf
 * @returns {{start: number, end: number, chunk: 'whole'|'head'|'middle'|'tail', quote: string}|null}
 */
function tokenContentRange(node, sf) {
  const start = node.getStart(sf);
  const end = node.getEnd();
  if (ts.isStringLiteral(node)) return { start: start + 1, end: end - 1, chunk: 'whole', quote: sf.text[start] };
  if (ts.isNoSubstitutionTemplateLiteral(node)) return { start: start + 1, end: end - 1, chunk: 'whole', quote: '`' };
  if (node.kind === ts.SyntaxKind.TemplateHead) return { start: start + 1, end: end - 2, chunk: 'head', quote: '`' };
  if (node.kind === ts.SyntaxKind.TemplateMiddle) return { start: start + 1, end: end - 2, chunk: 'middle', quote: '`' };
  if (node.kind === ts.SyntaxKind.TemplateTail) return { start: start + 1, end: end - 1, chunk: 'tail', quote: '`' };
  return null;
}

/**
 * Finds the string literal or template chunk whose content range contains [start, end].
 * Two forms:
 *   findLiteralAt(sf, start, end)                         UTF-16 indexes into sf.text (no BOM)
 *   findLiteralAt(sf, text, byteStart, byteEnd, bom?)     UTF-8 byte offsets into the file, as in
 *                                                         SourceRef (bom: true or 3 when the file
 *                                                         starts with a BOM that `text` lacks)
 * The result: start/end, the range asked for, and contentStart/contentEnd, the token's whole
 * content range, as UTF-16 indexes; contentStartByte/contentEndByte, the token's content range
 * in file bytes (BOM counted in the byte form only).
 * @param {import('typescript').SourceFile} sf
 * @param {number|string} start
 * @param {number} [end]
 * @param {number} [byteEnd]
 * @param {boolean|number} [bom]
 * @returns {{node: import('typescript').Node, start: number, end: number, contentStart: number, contentEnd: number,
 *   chunk: string, quote: string, kind: 'string'|'template-chunk', contentStartByte: number, contentEndByte: number}|null}
 */
function findLiteralAt(sf, start, end, byteEnd, bom) {
  let map;
  let a = start;
  let b = end === undefined ? start : end;
  if (typeof start === 'string') {
    map = model.createOffsetMap(start, { bom: bom === true || bom === 3 });
    try {
      a = map.index(end);
      b = map.index(byteEnd === undefined ? end : byteEnd);
    } catch {
      return null;
    }
  } else {
    map = model.createOffsetMap(sf.text);
  }
  const found = findToken(sf, a, b);
  if (!found) return null;
  return {
    node: found.node, start: a, end: b, contentStart: found.start, contentEnd: found.end,
    chunk: found.chunk, quote: found.quote, kind: found.quote === '`' ? 'template-chunk' : 'string',
    contentStartByte: map.byteOffset(found.start), contentEndByte: map.byteOffset(found.end),
  };
}

/**
 * The innermost string literal or template chunk whose content range contains [a, b] (UTF-16).
 * @param {import('typescript').SourceFile} sf
 * @param {number} a
 * @param {number} b
 * @returns {{node: import('typescript').Node, start: number, end: number, chunk: string, quote: string}|null}
 */
function findToken(sf, a, b) {
  let found = null;
  const visit = (node) => {
    if (found || node.getEnd() < a || node.pos > b) return;
    const range = tokenContentRange(node, sf);
    if (range && range.start <= a && b <= range.end) {
      found = { node, ...range };
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

/**
 * The literal a token belongs to: the TemplateExpression of a head/middle/tail chunk, else the
 * token itself (a string literal or a no-substitution template).
 * @param {import('typescript').Node} node
 * @returns {import('typescript').Node}
 */
function templateOf(node) {
  if (ts.isNoSubstitutionTemplateLiteral(node) || ts.isStringLiteral(node)) return node;
  return node.kind === ts.SyntaxKind.TemplateHead ? node.parent : node.parent.parent;
}

/**
 * The chunk tokens of a template literal, in order.
 * @param {import('typescript').Node} template  NoSubstitutionTemplateLiteral or TemplateExpression
 * @returns {import('typescript').Node[]}
 */
function templateChunks(template) {
  if (ts.isNoSubstitutionTemplateLiteral(template) || ts.isStringLiteral(template)) return [template];
  return [template.head, ...template.templateSpans.map((s) => s.literal)];
}

/**
 * Every chunk token of the literal a token belongs to (the token alone for a string literal).
 * @param {import('typescript').Node} token
 * @returns {import('typescript').Node[]}
 */
function pieceTokens(token) {
  return templateChunks(templateOf(token));
}

// ---------------------------------------------------------------------------------------------
// Decoding

/**
 * Both readings of a template chunk: raw and cooked (null when an escape makes it undefined).
 * @param {string} content
 * @returns {{raw: string, cooked: string|null}}
 */
function chunkReadings(content) {
  const cooked = esc.decodeTemplateCooked(content);
  return { raw: esc.decodeTemplateRaw(content).value, cooked: cooked.invalid ? null : cooked.value };
}

/**
 * Decodes content per js.base.
 * @param {string} content
 * @param {string} base
 * @returns {{ok: true, value: string}|{ok: false, reason: string}}
 */
function decodeBase(content, base) {
  if (base === 'string') {
    const d = esc.decodeStringContent(content);
    return d.error ? { ok: false, reason: d.error } : { ok: true, value: d.value };
  }
  if (base === 'cooked') {
    const d = esc.decodeTemplateCooked(content);
    return d.invalid ? { ok: false, reason: d.invalid } : { ok: true, value: d.value };
  }
  if (base === 'raw') return { ok: true, value: esc.decodeTemplateRaw(content).value };
  if (base === 'file') return { ok: true, value: content };
  return { ok: false, reason: `unknown literal base "${base}"` };
}

/**
 * Runs a tag step's group with this segment's new content in place of the old one, and returns
 * this segment's runtime text. Fails when the families disagree or another piece of the group
 * would change (every other text piece whose step.post entry is a string must still give it).
 * A tag step (form 'tag') reads the chunk's own raw and cooked text; a call step (form 'call')
 * reads the value the earlier steps produced.
 * @param {object} step
 * @param {string} content  the segment's source content
 * @param {string} base     js.base of the segment
 * @param {string} incoming the value after the earlier steps
 * @returns {{ok: true, value: string}|{ok: false, reason: string}}
 */
function runTagStep(step, content, base, incoming) {
  const items = step.items.map((it) => (it === 0 ? 0 : { ...it }));
  const mine = step.form === 'call' ? { raw: incoming, cooked: incoming } : chunkReadings(content);
  items[step.at] = mine;
  const pieces = runGroup(step, items);
  if (!pieces.ok) return pieces;
  for (let k = 0; k < items.length; k++) {
    if (items[k] === 0 || k === step.at || typeof step.post[k] !== 'string') continue;
    if (pieces.byItem[k] !== step.post[k]) return { ok: false, reason: `the edit would change other text that ${step.tag} reshapes` };
  }
  return { ok: true, value: pieces.byItem[step.at] };
}

/**
 * Runs every family of a tag step over `items` and returns the runtime text of each text item.
 * @param {object} step
 * @param {Array<{raw: string, cooked: string|null}|0>} items
 * @returns {{ok: true, byItem: Array<string|null>}|{ok: false, reason: string}}
 */
function runGroup(step, items) {
  const opts = { form: step.form, options: step.options || {}, firstIsOutdent: Boolean(step.firstIsOutdent) };
  let results;
  if (step.form === 'call') {
    const texts = items.filter((it) => it !== 0);
    const sentinels = tags.pickSentinels(texts.map((t) => t.cooked || ''), items.length);
    if (!sentinels) return { ok: false, reason: 'the text uses private-use characters' };
    const used = [];
    const input = items.map((it) => (it === 0 ? (used.push(sentinels[used.length]), sentinels[used.length - 1]) : it.cooked)).join('');
    results = step.families.map((family) => {
      try {
        const out = String(tags.runFamily(step.tag, family, [input], [], { ...opts, form: 'call' }));
        const pieces = tags.splitAtSentinels(out, used);
        return pieces ? { family, pieces } : { family, error: 'the call cuts into a value' };
      } catch (err) {
        return { family, error: err && err.code === 'UNSUPPORTED' ? err.message : 'the call throws' };
      }
    });
  } else {
    const strings = items.filter((it) => it !== 0);
    results = tags.runWithSentinels(step.tag, step.families, {
      raw: strings.map((s) => s.raw), cooked: strings.map((s) => s.cooked),
    }, opts);
  }
  const bad = results.find((r) => r.error);
  if (bad) return { ok: false, reason: bad.error };
  const first = JSON.stringify(results[0].pieces);
  if (results.some((r) => JSON.stringify(r.pieces) !== first)) {
    return { ok: false, reason: `the result depends on which version of ${tags.TAGS[step.tag].pkg} is installed` };
  }
  const byItem = [];
  let p = 0;
  for (const it of items) byItem.push(it === 0 ? null : results[0].pieces[p++]);
  return { ok: true, byItem };
}

/**
 * Applies the steps after the base decode.
 * @param {string} value
 * @param {object[]} steps
 * @param {string} content
 * @param {string} base
 * @returns {{ok: true, value: string}|{ok: false, reason: string}}
 */
function applySteps(value, steps, content, base) {
  let v = value;
  for (const step of steps) {
    if (step.t === 'tag') {
      const r = runTagStep(step, content, base, v);
      if (!r.ok) return r;
      v = r.value;
    } else if (step.t === 'trim') {
      if (step.side === 'start' || step.side === 'both') v = v.trimStart();
      if (step.side === 'end' || step.side === 'both') v = v.trimEnd();
    } else if (step.t === 'vars') {
      if (step.format === 'f-string') {
        const r = unescapeFStringBraces(v);
        if (!r.ok) return r;
        v = r.value;
      } else if (step.format === 'unverified') {
        if (/[{}]/.test(v)) return { ok: false, reason: 'a brace, which this framework may read as part of a template variable' };
      } else if (/\{\{|\}\}/.test(v)) {
        return { ok: false, reason: 'text with {{ or }}, which the template reads as a variable' };
      }
    } else {
      return { ok: false, reason: `unknown step "${step.t}"` };
    }
  }
  return { ok: true, value: v };
}

/**
 * LangChain f-string text between variables: {{ → {, }} → }; a single brace is an error.
 * @param {string} text
 * @returns {{ok: true, value: string}|{ok: false, reason: string}}
 */
function unescapeFStringBraces(text) {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if ((c === '{' || c === '}') && text[i + 1] === c) { out += c; i++; continue; }
    if (c === '{' || c === '}') return { ok: false, reason: `a single ${c}, which the template reads as a variable` };
    out += c;
  }
  return { ok: true, value: out };
}

/**
 * Puts (literal, text) arguments in order: edit.js may call with the LiteralInfo first (as the
 * Python helpers take it) or second.
 * @param {unknown} a
 * @param {unknown} b
 * @returns {{literal: object, text: string}}
 */
function literalAndText(a, b) {
  if (a && typeof a === 'object' && !(b && typeof b === 'object')) return { literal: a, text: b };
  return { literal: b || {}, text: a };
}

/**
 * The runtime value of a segment's source content, per its LiteralInfo (base decode, then the
 * steps). `content` is the source text between contentStart and contentEnd. Takes
 * (content, literal) or (literal, content).
 * @param {string|object} content
 * @param {object|string} literal  a JS LiteralInfo
 * @returns {{ok: true, value: string}|{ok: false, reason: string}}
 */
function decodeLiteral(content, literal) {
  const args = literalAndText(content, literal);
  const info = literalJs(args.literal);
  const text = String(args.text);
  const base = decodeBase(text, info.base);
  if (!base.ok) return base;
  return applySteps(base.value, info.steps, text, info.base);
}

/**
 * The `js` part of a LiteralInfo, with defaults for a plain literal.
 * @param {object} literal
 * @returns {{base: string, chunk: string, steps: object[]}}
 */
function literalJs(literal) {
  const lit = literal || {};
  const js = lit.js || {};
  let base = js.base;
  if (!base) base = lit.kind === 'file' ? 'file' : lit.quote === '`' ? 'cooked' : 'string';
  return { base, chunk: js.chunk || 'whole', steps: js.steps || [], source: js.source };
}

// ---------------------------------------------------------------------------------------------
// Encoding

/**
 * Encodes a value per js.base.
 * @param {string} value
 * @param {string} base
 * @param {object} literal
 * @returns {{ok: true, content: string}|{ok: false, message: string}}
 */
function encodeBase(value, base, literal) {
  const newline = literal.newline === '\r\n' ? '\r\n' : '\n';
  if (base === 'string') return { ok: true, content: esc.encodeStringContent(value, literal.quote) };
  if (base === 'cooked') return { ok: true, content: esc.encodeTemplateContent(value, newline) };
  if (base === 'raw') {
    const r = esc.encodeRawTemplateContent(value, newline);
    return r.ok ? r : { ok: false, message: r.reason };
  }
  if (base === 'file') return { ok: true, content: value };
  return { ok: false, message: `unknown literal base "${base}"` };
}

/**
 * Source candidates for a new value of a chunk a dedent-style tag reshapes, best first: the value
 * with its new lines re-indented (by the indent the tag removes, found from the group's lines),
 * the original leading whitespace on the group's first piece and trailing whitespace on its last,
 * and finally the value as it is. encodeValue keeps the first candidate that decodes back exactly.
 * @param {string} value  the new text after the steps before the tag
 * @param {object} step   the tag step
 * @param {{base: string, source?: string}} info
 * @returns {string[]}
 */
function tagCandidates(value, step, info) {
  const original = info.source !== undefined ? decodeBase(info.source, info.base) : null;
  if (!original || !original.ok) return [value];
  const items = Array.isArray(step.items) ? step.items : [];
  const textAt = items.map((it, k) => (it === 0 ? -1 : k)).filter((k) => k >= 0);
  const isFirst = step.at === textAt[0];
  const isLast = step.at === textAt[textAt.length - 1];
  const indentsOf = (text) => {
    const found = [];
    String(text).replace(/\n([ \t]*)(?=\S)/g, (m, ws) => { found.push(ws); return m; });
    return found;
  };
  const group = textAt.flatMap((k) => indentsOf(info.base === 'raw' ? items[k].raw : items[k].cooked));
  const own = indentsOf(original.value);
  const shortest = (list) => (list.length ? list.reduce((a, b) => (b.length < a.length ? b : a)) : '');
  const indents = [...new Set([shortest(group.filter((w) => w)), shortest(own.filter((w) => w)), shortest(group), ''])];
  const out = [];
  for (const indent of indents) {
    out.push(rebuildTagChunk(value, original.value, indent, isFirst, isLast, info.base));
    out.push(rebuildTagChunk(value, original.value, indent, false, false, info.base));
  }
  out.push(value);
  return [...new Set(out)];
}

/**
 * Rebuilds a chunk's decoded text around a new value: every new line gets `indent`; the first
 * piece of the group keeps the original leading whitespace, the last its trailing whitespace.
 * @param {string} value
 * @param {string} original  the original decoded chunk text (raw or cooked)
 * @param {string} indent
 * @param {boolean} lead
 * @param {boolean} trail
 * @param {string} base
 * @returns {string}
 */
function rebuildTagChunk(value, original, indent, lead, trail, base) {
  const first = original.search(/\S/);
  const head = lead ? (first < 0 ? original : original.slice(0, first)) : '';
  const tail = trail && first >= 0 ? original.slice(/\s*$/.exec(original).index) : '';
  let text = value;
  // raw-reading tags turn \` and \${ back into ` and ${ (the families that do not are refused on checking)
  if (base === 'raw') text = text.replace(/`/g, '\\`').replace(/\$\{/g, '\\${');
  return head + text.replace(/\n(?=[^\n])/g, `\n${indent}`) + tail;
}

/**
 * Encodes a new runtime value as new literal content for SPEC section 7. The result is checked
 * by decoding it again (with every step); a value with no exact source form is refused.
 * Takes (value, literal) or (literal, value). The content is the text to put between
 * contentStart and contentEnd (UTF-8 encode it for the file).
 * @param {string|object} value
 * @param {object|string} literal  a JS LiteralInfo (from the inventory)
 * @returns {{ok: true, content: string}|{ok: false, code: 'CANNOT_ENCODE', reason: string, message: string}}
 */
function encodeContent(value, literal) {
  const args = literalAndText(value, literal);
  return encodeValue(args.text, args.literal);
}

/**
 * encodeContent with the arguments in order.
 * @param {string} value
 * @param {object} literal
 * @returns {{ok: true, content: string}|{ok: false, code: 'CANNOT_ENCODE', reason: string, message: string}}
 */
function encodeValue(value, literal) {
  const fail = (message) => ({ ok: false, code: 'CANNOT_ENCODE', reason: message, message });
  if (typeof value !== 'string') return fail('the new text is not a string');
  const info = literalJs(literal);
  const candidates = [];
  let target = value;
  for (let i = info.steps.length - 1; i >= 0; i--) {
    const step = info.steps[i];
    if (step.t === 'vars' && step.format === 'f-string') target = target.replace(/[{}]/g, (c) => c + c);
  }
  const tagStep = info.steps.find((s) => s.t === 'tag');
  candidates.push(...(tagStep ? tagCandidates(target, tagStep, info) : [target]));
  let lastReason = 'the text cannot be written into this literal';
  for (const candidate of candidates) {
    const enc = encodeBase(candidate, info.base, literal);
    if (!enc.ok) { lastReason = enc.message; continue; }
    const back = decodeLiteral(enc.content, literal);
    if (back.ok && back.value === value) return { ok: true, content: enc.content };
    lastReason = back.ok ? 'the text would not come back the same from this literal' : back.reason;
  }
  return fail(lastReason);
}

// ---------------------------------------------------------------------------------------------
// Re-reading an edited file

/**
 * The runtime value of an edited literal, read from the new file text (SPEC 7, step 4). Two forms:
 *   literalValue({ text, bom?, fileName?, sf?, literal })
 *       finds the token whose content holds [literal.contentStart, literal.contentEnd) (file
 *       bytes, BOM included); text is the new file text without its BOM, sf its parse (made
 *       from fileName when absent);
 *   literalValue(handle, text, literal)
 *       with a handle from findLiteralAt(sf, text, byteStart, byteEnd, bom) (the Python helpers'
 *       order).
 * Checks the token is still the same kind of literal, then decodes it with every step. For a
 * dedent-style tag, the other pieces of the tag's group are read again from the new text, and
 * every piece whose text did not change must still give its old runtime text.
 * @param {object} a
 * @param {string} [b]
 * @param {object} [c]
 * @returns {{ok: true, value: string, editable: true}|{ok: false, value: null, editable: false, reason: string, readonlyReason: string}}
 */
function literalValue(a, b, c) {
  const args = a && a.node && typeof b === 'string'
    ? { handle: a, text: b, literal: c, sf: a.node.getSourceFile() }
    : (a || {});
  const r = readLiteral(args);
  if (r.ok) return { ok: true, value: r.value, editable: true };
  return { ok: false, value: null, editable: false, reason: r.reason, readonlyReason: r.reason };
}

/**
 * literalValue's work: { ok, value } or { ok: false, reason }.
 * @param {{text: string, literal: object, bom?: boolean, fileName?: string, sf?: object, handle?: object}} args
 * @returns {{ok: true, value: string}|{ok: false, reason: string}}
 */
function readLiteral(args) {
  const { text, literal } = args;
  const fail = (reason) => ({ ok: false, reason });
  if (typeof text !== 'string' || !literal || typeof literal !== 'object') return fail('missing the file text or the literal info');
  const info = literalJs(literal);
  if (info.base === 'file') return decodeLiteral((args.bom ? '\ufeff' : '') + text, literal);
  let start;
  let end;
  let sf = args.sf;
  if (args.handle) {
    start = args.handle.start;
    end = args.handle.end;
  } else {
    const map = model.createOffsetMap(text, { bom: Boolean(args.bom) });
    try {
      start = map.index(literal.contentStart);
      end = map.index(literal.contentEnd);
    } catch (err) {
      return fail(`the literal's byte range no longer fits the file (${err.message})`);
    }
    sf = sf || require('./parse').parseJs(text, args.fileName || 'file.ts');
  }
  if (!sf || sf.text !== text) return fail('the parse does not belong to this text');
  const tok = findToken(sf, start, end);
  if (!tok) return fail('no string literal at that place any more');
  const sub = Boolean(literal.js && literal.js.sub);
  if (!sub && (tok.start !== start || tok.end !== end)) return fail('the literal boundaries moved');
  if ((tok.quote === '`') !== (literal.quote === '`') || (tok.quote !== '`' && tok.quote !== literal.quote)) return fail('the literal changed kind');
  if (tok.chunk !== info.chunk) return fail('the template changed shape');
  const content = text.slice(start, end);
  const tagAt = info.steps.findIndex((s) => s.t === 'tag');
  if (tagAt < 0) return decodeLiteral(content, literal);
  const fresh = freshTagStep(info.steps[tagAt], tok, text, sf, info);
  if (!fresh.ok) return fresh;
  const steps = info.steps.slice();
  steps[tagAt] = fresh.step;
  return decodeLiteral(content, { ...literal, js: { ...(literal.js || {}), steps } });
}

/**
 * A tag step with its group read from the current text: every chunk of the literal the token
 * belongs to, in the scan's order. Pieces whose readings are unchanged keep their post text
 * (it must come back the same); edited pieces are checked by their own literalValue call.
 * @param {object} step
 * @param {{node: object}} tok
 * @param {string} text
 * @param {import('typescript').SourceFile} sf
 * @param {{base: string}} info
 * @returns {{ok: true, step: object}|{ok: false, reason: string}}
 */
function freshTagStep(step, tok, text, sf, info) {
  const fail = (reason) => ({ ok: false, reason });
  if (!Array.isArray(step.items) || !Array.isArray(step.post)) return fail('the literal info has no tag group');
  const pieces = pieceTokens(tok.node);
  const own = pieces.indexOf(tok.node);
  const contents = pieces.map((p) => {
    const r = tokenContentRange(p, sf);
    return text.slice(r.start, r.end);
  });
  const items = step.items.map((it) => (it === 0 ? 0 : { ...it }));
  if (step.form === 'tag') {
    if (items.length !== pieces.length * 2 - 1 || step.at !== own * 2) return fail('the template changed shape');
    contents.forEach((cnt, i) => { items[2 * i] = chunkReadings(cnt); });
  } else {
    const chunkOf = step.chunkOf;
    if (!Array.isArray(chunkOf) || chunkOf.length !== items.length || chunkOf[step.at] !== own) {
      return fail('this text cannot be checked again after an edit');
    }
    for (let k = 0; k < items.length; k++) {
      if (!Number.isInteger(chunkOf[k])) continue;
      if (contents[chunkOf[k]] === undefined) return fail('the template changed shape');
      const d = decodeBase(contents[chunkOf[k]], info.base);
      if (!d.ok) return d;
      items[k] = { raw: d.value, cooked: d.value };
    }
  }
  const same = (x, y) => x && y && x !== 0 && y !== 0 && x.raw === y.raw && x.cooked === y.cooked;
  const post = step.post.map((p, k) => (same(items[k], step.items[k]) ? p : null));
  return { ok: true, step: { ...step, items, post } };
}

module.exports = {
  ...esc,
  tokenContentRange,
  findLiteralAt,
  findToken,
  templateOf,
  templateChunks,
  pieceTokens,
  chunkReadings,
  decodeBase,
  decodeLiteral,
  encodeContent,
  literalValue,
  runGroup,
};
