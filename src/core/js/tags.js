'use strict';

/**
 * Exact ports of the JS template tags SPEC section 5 asks for: npm `dedent`, `ts-dedent`,
 * `outdent` and `common-tags` (stripIndent, stripIndents, oneLine, oneLineTrim, html /
 * codeBlock / source).
 *
 * Each package changed behaviour between releases, so every published behaviour is kept as its
 * own "family" (the function bodies mirror the published dist code; see notes/js.md). The
 * analyzer runs every family the installed version can be (versions.js) and only shows text
 * all of them agree on.
 *
 * Values the scanner cannot see are run as SENTINELS: one private-use character per ${...}.
 * A sentinel stands for a non-empty, one-line value with no surrounding spaces and no
 * backslash. The text between sentinels in the output is then exactly what the tag produces for
 * any such value.
 */

// ---------------------------------------------------------------------------------------------
// npm "dedent" (github.com/dmnd/dedent). raw = the strings the package reads (strings.raw for a
// tag, [str] for a call); isArray = Array.isArray(strings), true for a tag.

/** 0.1.x: removes every line's indentation; tag form only. */
function dedent01(raw, values) {
  let result = '';
  for (let i = 0; i < raw.length; i++) {
    const next = raw[i].replace(/\\\n[ \t]*/g, '').replace(/\n[ \t]*/g, '\n');
    result += next;
    if (i < values.length) result += values[i];
  }
  return result;
}

/** 0.2.0 - 0.3.0: tag form only; returns the untrimmed text when no line is indented. */
function dedent02(raw, values) {
  let result = '';
  for (let i = 0; i < raw.length; i++) {
    result += raw[i].replace(/\\\n[ \t]*/g, '');
    if (i < values.length) result += values[i];
  }
  const lines = result.trim().split('\n');
  let mindent = null;
  lines.forEach((l) => {
    const m = l.match(/^ +/);
    if (m) {
      const indent = m[0].length;
      if (!mindent) mindent = indent;
      else mindent = Math.min(mindent, indent);
    }
  });
  if (mindent === null) return result;
  return lines.map((l) => (l[0] === ' ' ? l.slice(mindent) : l)).join('\n');
}

/** 0.4.0 */
function dedent04(raw, values) {
  let result = '';
  for (let i = 0; i < raw.length; i++) {
    result += raw[i].replace(/\\\n[ \t]*/g, '');
    if (i < values.length) result += values[i];
  }
  result = result.trim();
  const lines = result.split('\n');
  let mindent = null;
  lines.forEach((l) => {
    const m = l.match(/^ +/);
    if (m) {
      const indent = m[0].length;
      if (!mindent) mindent = indent;
      else mindent = Math.min(mindent, indent);
    }
  });
  if (mindent === null) return result;
  return lines.map((l) => (l[0] === ' ' ? l.slice(mindent) : l)).join('\n');
}

/** 0.6.0 */
function dedent06(raw, values) {
  let result = '';
  for (let i = 0; i < raw.length; i++) {
    result += raw[i].replace(/\\\n[ \t]*/g, '').replace(/\\`/g, '`');
    if (i < values.length) result += values[i];
  }
  result = result.trim();
  const lines = result.split('\n');
  let mindent = null;
  lines.forEach((l) => {
    const m = l.match(/^ +/);
    if (m) {
      const indent = m[0].length;
      if (!mindent) mindent = indent;
      else mindent = Math.min(mindent, indent);
    }
  });
  if (mindent !== null) result = lines.map((l) => (l[0] === ' ' ? l.slice(mindent) : l)).join('\n');
  return result.replace(/\\n/g, '\n');
}

/**
 * The 0.7.0 - 1.4.0 shape: strip the smallest /^(\s+)\S+/ indent, then trim, then \n.
 * @param {string} interpolated
 * @param {boolean} tabs  1.0.0 and later also strip lines that start with a tab
 */
function dedentStrip07(interpolated, tabs) {
  let result = interpolated;
  const lines = result.split('\n');
  let mindent = null;
  for (const l of lines) {
    const m = l.match(/^(\s+)\S+/);
    if (m) {
      const indent = m[1].length;
      if (!mindent) mindent = indent;
      else mindent = Math.min(mindent, indent);
    }
  }
  if (mindent !== null) {
    const m = mindent;
    result = lines.map((l) => (l[0] === ' ' || (tabs && l[0] === '\t') ? l.slice(m) : l)).join('\n');
  }
  return result;
}

/** 0.7.0 */
function dedent07(raw, values) {
  let result = '';
  for (let i = 0; i < raw.length; i++) {
    result += raw[i].replace(/\\\n[ \t]*/g, '').replace(/\\`/g, '`');
    if (i < values.length) result += values[i];
  }
  return dedentStrip07(result, false).trim().replace(/\\n/g, '\n');
}

/** 0.8.0-beta, 1.0.0 - 1.3.0 */
function dedent10(raw, values) {
  let result = '';
  for (let i = 0; i < raw.length; i++) {
    result += raw[i].replace(/\\\n[ \t]*/g, '').replace(/\\`/g, '`');
    if (i < values.length) result += values[i];
  }
  return dedentStrip07(result, true).trim().replace(/\\n/g, '\n');
}

/** 1.4.0 */
function dedent14(raw, values) {
  let result = '';
  for (let i = 0; i < raw.length; i++) {
    result += raw[i].replace(/\\`/g, '`').replace(/\\\n[ \t]*/g, '').replace(/\\\$/g, '$').replace(/\\\{/g, '{');
    if (i < values.length) result += values[i];
  }
  return dedentStrip07(result, true).trim().replace(/\\n/g, '\n');
}

/**
 * 1.5.0 and later: the options object of dedent.withOptions().
 * @param {string[]} raw
 * @param {string[]} values
 * @param {boolean} isArray
 * @param {object} options
 * @param {{trimOption: boolean, unescapeAlways: boolean, unescapeAll: boolean, bun: boolean}} f
 */
function dedent15plus(raw, values, isArray, options, f) {
  const escapeSpecialCharacters = options.escapeSpecialCharacters === undefined ? isArray : options.escapeSpecialCharacters;
  const trimWhitespace = f.trimOption && options.trimWhitespace !== undefined ? options.trimWhitespace : true;
  let result = '';
  for (let i = 0; i < raw.length; i++) {
    let next = raw[i];
    if (escapeSpecialCharacters) {
      next = next.replace(/\\\n[ \t]*/g, '').replace(/\\`/g, '`').replace(/\\\$/g, '$').replace(/\\\{/g, '{');
    }
    result += next;
    if (i < values.length) result += values[i];
  }
  result = dedentStrip07(result, true);
  if (trimWhitespace) result = result.trim();
  if (escapeSpecialCharacters || f.unescapeAlways) {
    if (f.unescapeAll) {
      result = result.replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/\\r/g, '\r').replace(/\\v/g, '\v')
        .replace(/\\b/g, '\b').replace(/\\f/g, '\f').replace(/\\0/g, '\0')
        .replace(/\\x([\da-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
        .replace(/\\u\{([\da-fA-F]{1,6})\}/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
        .replace(/\\u([\da-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
    } else {
      result = result.replace(/\\n/g, '\n');
    }
  }
  if (f.bun) {
    result = result.replace(/\\u(?:\{([\da-fA-F]{1,6})\}|([\da-fA-F]{4}))/g, (_, braced, unbraced) => {
      const hex = (braced !== null && braced !== undefined ? braced : unbraced) || '';
      return String.fromCodePoint(parseInt(hex, 16));
    });
  }
  return result;
}

const DEDENT_FAMILIES = {
  d01: { tagOnly: true, base: 'raw', run: (raw, values) => dedent01(raw, values) },
  d02: { tagOnly: true, base: 'raw', run: (raw, values) => dedent02(raw, values) },
  d04: { base: 'raw', run: (raw, values) => dedent04(raw, values) },
  d06: { base: 'raw', run: (raw, values) => dedent06(raw, values) },
  d07: { base: 'raw', run: (raw, values) => dedent07(raw, values) },
  d10: { base: 'raw', run: (raw, values) => dedent10(raw, values) },
  d14: { base: 'raw', run: (raw, values) => dedent14(raw, values) },
  d150: { base: 'raw', options: true, run: (raw, values, isArray, o) => dedent15plus(raw, values, isArray, o, { unescapeAlways: true }) },
  d152: { base: 'raw', options: true, run: (raw, values, isArray, o) => dedent15plus(raw, values, isArray, o, {}) },
  d16: { base: 'raw', options: true, run: (raw, values, isArray, o) => dedent15plus(raw, values, isArray, o, { trimOption: true }) },
  d171: { base: 'raw', options: true, run: (raw, values, isArray, o) => dedent15plus(raw, values, isArray, o, { trimOption: true }) },
  'd171-bun': { base: 'raw', options: true, run: (raw, values, isArray, o) => dedent15plus(raw, values, isArray, o, { trimOption: true, bun: true }) },
  d172: { base: 'raw', options: true, run: (raw, values, isArray, o) => dedent15plus(raw, values, isArray, o, { trimOption: true, unescapeAll: true }) },
  'd172-bun': { base: 'raw', options: true, run: (raw, values, isArray, o) => dedent15plus(raw, values, isArray, o, { trimOption: true, unescapeAll: true, bun: true }) },
};

// ---------------------------------------------------------------------------------------------
// ts-dedent (github.com/tamino-martinius/node-ts-dedent). strings = what the package reads.

/**
 * @param {string[]} input
 * @param {string[]} values
 * @param {{newIndent: boolean, reindentValues: boolean}} f
 * @returns {string}
 */
function tsDedent(input, values, f) {
  let strings = Array.from(input);
  strings[strings.length - 1] = strings[strings.length - 1].replace(/\r?\n([\t ]*)$/, '');
  const indentLengths = strings.reduce((arr, str) => {
    if (f.newIndent) {
      const matches = str.match(/\n([\t ]+|(?!\s).)/g);
      if (matches) return arr.concat(matches.map((match) => { const ws = match.match(/[\t ]/g); return ws ? ws.length : 0; }));
      return arr;
    }
    const matches = str.match(/\n[\t ]+/g);
    if (matches) return arr.concat(matches.map((match) => match.length - 1));
    return arr;
  }, []);
  if (indentLengths.length) {
    const pattern = new RegExp(`\n[\t ]{${Math.min(...indentLengths)}}`, 'g');
    strings = strings.map((str) => str.replace(pattern, '\n'));
  }
  strings[0] = strings[0].replace(/^\r?\n/, '');
  let string = strings[0];
  values.forEach((value, i) => {
    let indentedValue = value;
    if (f.reindentValues) {
      const endentations = string.match(/(?:^|\n)( *)$/);
      const endentation = endentations ? endentations[1] : '';
      if (typeof value === 'string' && value.includes('\n')) {
        indentedValue = String(value).split('\n').map((str, j) => (j === 0 ? str : `${endentation}${str}`)).join('\n');
      }
    }
    string += indentedValue + strings[i + 1];
  });
  return string;
}

const TS_DEDENT_FAMILIES = {
  t1: { base: 'raw', run: (s, v) => tsDedent(s, v, {}) },
  t20: { base: 'raw', run: (s, v) => tsDedent(s, v, { newIndent: true }) },
  t21: { base: 'cooked', run: (s, v) => tsDedent(s, v, { newIndent: true }) },
  t211: { base: 'cooked', run: (s, v) => tsDedent(s, v, { newIndent: true, reindentValues: true }) },
};

// ---------------------------------------------------------------------------------------------
// outdent (github.com/cspotcode/outdent), 0.4.1 - 0.8.0. Reads the cooked strings.

const reLeadingNewline = /^[ \t]*(?:\r\n|\r|\n)/;
const reTrailingNewline = /(?:\r\n|\r|\n)[ \t]*$/;
const reStartsWithNewlineOrIsEmpty = /^(?:[\r\n]|$)/;
const reDetectIndentation = /(?:\r\n|\r|\n)([ \t]*)(?:[^ \t\r\n]|$)/;
const reOnlyWhitespaceWithAtLeastOneNewline = /^[ \t]*[\r\n][ \t\r\n]*$/;

/**
 * outdent's _outdentArray.
 * @param {string[]} strings
 * @param {boolean} firstInterpolatedValueSetsIndentationLevel
 * @param {{trimLeadingNewline?: boolean, trimTrailingNewline?: boolean, newline?: string|null}} options
 * @returns {string[]}
 */
function outdentArray(strings, firstInterpolatedValueSetsIndentationLevel, options) {
  let indentationLevel = 0;
  const match = strings[0].match(reDetectIndentation);
  if (match) indentationLevel = match[1].length;
  const reMatchIndent = new RegExp(`(\\r\\n|\\r|\\n).{0,${indentationLevel}}`, 'g');
  let list = strings;
  if (firstInterpolatedValueSetsIndentationLevel) list = list.slice(1);
  const { newline, trimLeadingNewline, trimTrailingNewline } = options;
  const normalizeNewlines = typeof newline === 'string';
  const l = list.length;
  return list.map((v, i) => {
    let s = v.replace(reMatchIndent, '$1');
    if (i === 0 && trimLeadingNewline) s = s.replace(reLeadingNewline, '');
    if (i === l - 1 && trimTrailingNewline) s = s.replace(reTrailingNewline, '');
    if (normalizeNewlines) s = s.replace(/\r\n|\n|\r/g, () => newline);
    return s;
  });
}

/**
 * outdent's condition for `${outdent}` as the first value to set the indentation level: the text
 * before it is only whitespace with a line break, and the text after it starts a new line or is
 * empty. Otherwise outdent inserts itself (its own source text) as an ordinary value.
 * @param {string[]} cooked  the template's cooked strings
 * @returns {boolean}
 */
function outdentFirstSetsIndent(cooked) {
  return cooked.length > 1 && reOnlyWhitespaceWithAtLeastOneNewline.test(cooked[0]) && reStartsWithNewlineOrIsEmpty.test(cooked[1]);
}

/**
 * The outdent tag. `firstIsOutdent` says the first ${} is outdent itself (read from the code).
 * @param {string[]} strings
 * @param {string[]} values
 * @param {object} options
 * @param {boolean} firstIsOutdent
 * @returns {string}
 */
function outdentTag(strings, values, options, firstIsOutdent) {
  const firstSets = firstIsOutdent && outdentFirstSetsIndent(strings);
  const rendered = outdentArray(strings, firstSets, options);
  if (values.length === 0) return rendered[0];
  const vals = firstSets ? values.slice(1) : values;
  let ret = '';
  for (let i = 0, l = rendered.length; i < l; i++) {
    ret += rendered[i];
    if (i < l - 1) ret += vals[i];
  }
  return ret;
}

const OUTDENT_DEFAULTS = Object.freeze({ trimLeadingNewline: true, trimTrailingNewline: true });

/**
 * outdent as a tag, or outdent.string(str) for a call.
 * @param {string[]} s
 * @param {string[]} v
 * @param {boolean} isArray
 * @param {object} o
 * @param {boolean} firstIsOutdent
 * @returns {string}
 */
function runOutdent(s, v, isArray, o, firstIsOutdent) {
  const options = { ...OUTDENT_DEFAULTS, ...o };
  return isArray ? outdentTag(s, v, options, firstIsOutdent) : outdentArray(s, false, options)[0];
}

/**
 * outdent before 0.8.0, which had no `newline` option (it was ignored).
 * @param {string[]} s
 * @param {string[]} v
 * @param {boolean} isArray
 * @param {object} o
 * @param {boolean} firstIsOutdent
 * @returns {string}
 */
function runOutdentNoNewline(s, v, isArray, o, firstIsOutdent) {
  const { newline, ...rest } = o || {};
  return runOutdent(s, v, isArray, rest, firstIsOutdent);
}

const OUTDENT_FAMILIES = {
  o4: { base: 'cooked', options: true, tagOnly: true, run: runOutdentNoNewline },   // 0.4.x: no outdent.string()
  o5: { base: 'cooked', options: true, run: runOutdentNoNewline },                  // 0.5.0 - 0.7.1
  o8: { base: 'cooked', options: true, run: runOutdent },                           // 0.8.0: the newline option
};

// ---------------------------------------------------------------------------------------------
// common-tags (github.com/zspecza/common-tags). TemplateTag reads the cooked strings and runs
// each transformer's onEndResult on the whole interpolated text.

/** common-tags 1.6.0 and later. */
const CT16 = {
  stripIndent(endResult) {
    const match = endResult.match(/^[^\S\n]*(?=\S)/gm);
    const indent = match && Math.min(...match.map((el) => el.length));
    if (indent) {
      const regexp = new RegExp(`^.{${indent}}`, 'gm');
      return endResult.replace(regexp, '');
    }
    return endResult;
  },
  stripIndents: (endResult) => endResult.replace(/^[^\S\n]+/gm, ''),
  trim: (endResult) => endResult.trim(),
  oneLine: (endResult) => endResult.replace(/(?:\n(?:\s*))+/g, ' '),
  oneLineTrim: (endResult) => endResult.replace(/(?:\n\s*)/g, ''),
};

/** common-tags 1.5.x */
const CT15 = {
  stripIndent(endResult) {
    const match = endResult.match(/^[ \t]*(?=\S)/gm);
    if (match === null) return endResult;
    const indent = Math.min(...match.map((el) => el.length));
    const regexp = new RegExp(`^[ \\t]{${indent}}`, 'gm');
    return indent > 0 ? endResult.replace(regexp, '') : endResult;
  },
  stripIndents: (endResult) => endResult.replace(/(?:\n\s*)/g, '\n'),
  trim: CT16.trim,
  oneLine: CT16.oneLine,
  oneLineTrim: CT16.oneLineTrim,
};

/** common-tags 1.4.x */
const CT14 = {
  stripIndent: CT15.stripIndent,
  stripIndents: (endResult) => endResult.split('\n').map((line) => line.trimStart()).join('\n'),
  trim: (endResult) => endResult.trim(),
  oneLine: (endResult) => endResult.replace(/(?:\s+)/g, ' '),
  oneLineTrim: (endResult) => endResult.replace(/(?:\n\s+)/g, ''),
};

/** common-tags 1.8.1 only (published 2021-11-11, replaced five days later): the 2.0 code base. */
const CT181 = {
  ...CT16,
  smartTrim: (endResult) => endResult.replace(/[^\S\n]+$/gm, '').replace(/^\n/, ''),
};

const COMMON_TAG_PIPELINES = {
  stripIndent: ['stripIndent', 'trim'],
  stripIndents: ['stripIndents', 'trim'],
  oneLine: ['oneLine', 'trim'],
  oneLineTrim: ['oneLineTrim', 'trim'],
  html: ['stripIndent', 'trim'],
  codeBlock: ['stripIndent', 'trim'],
  source: ['stripIndent', 'trim'],
};

const COMMON_TAG_PIPELINES_181 = {
  ...COMMON_TAG_PIPELINES,
  stripIndent: ['stripIndent', 'smartTrim'],
  stripIndents: ['stripIndents', 'smartTrim'],
  html: ['stripIndent', 'smartTrim'],
  codeBlock: ['stripIndent', 'smartTrim'],
  source: ['stripIndent', 'smartTrim'],
};

/**
 * One common-tags family: interpolate (TemplateTag reduce), then the onEndResult steps.
 * @param {object} impl  CT14 / CT15 / CT16 / CT181
 * @param {boolean} callForm  whether the family accepts tag('string')
 * @param {object} [pipelines]
 */
function commonTagsFamily(impl, callForm, pipelines = COMMON_TAG_PIPELINES) {
  return {
    base: 'cooked',
    callForm,
    run(tagName, strings, values, isArray) {
      const steps = pipelines[tagName];
      let text;
      if (isArray) {
        const rest = values.slice();
        text = strings.reduce((resultSoFar, remainingPart) => resultSoFar + rest.shift() + remainingPart);
      } else {
        text = strings[0];
      }
      return steps.reduce((res, step) => impl[step](res), text);
    },
  };
}

const COMMON_TAGS_FAMILIES = {
  c14: commonTagsFamily(CT14, false),
  c15: commonTagsFamily(CT15, false),
  c151: commonTagsFamily({ ...CT15, stripIndents: (endResult) => endResult.replace(/(?:\n[^\S\n]*)/g, '\n') }, false),
  c16: commonTagsFamily(CT16, true),
  c181: commonTagsFamily(CT181, true, COMMON_TAG_PIPELINES_181),
};

// ---------------------------------------------------------------------------------------------
// The registry: tag name → package, families, and how to run them.

const TAGS = Object.freeze({
  dedent: { pkg: 'dedent', label: 'dedent', families: DEDENT_FAMILIES, processesValues: true },
  'ts-dedent': { pkg: 'ts-dedent', label: 'ts-dedent', families: TS_DEDENT_FAMILIES, processesValues: false },
  outdent: { pkg: 'outdent', label: 'outdent', families: OUTDENT_FAMILIES, processesValues: false },
  stripIndent: { pkg: 'common-tags', label: 'stripIndent', families: COMMON_TAGS_FAMILIES, processesValues: true },
  stripIndents: { pkg: 'common-tags', label: 'stripIndents', families: COMMON_TAGS_FAMILIES, processesValues: true },
  oneLine: { pkg: 'common-tags', label: 'oneLine', families: COMMON_TAGS_FAMILIES, processesValues: true },
  oneLineTrim: { pkg: 'common-tags', label: 'oneLineTrim', families: COMMON_TAGS_FAMILIES, processesValues: true },
  html: { pkg: 'common-tags', label: 'html', families: COMMON_TAGS_FAMILIES, processesValues: true },
  codeBlock: { pkg: 'common-tags', label: 'codeBlock', families: COMMON_TAGS_FAMILIES, processesValues: true },
  source: { pkg: 'common-tags', label: 'source', families: COMMON_TAGS_FAMILIES, processesValues: true },
});

/**
 * Which pieces a family reads: 'raw' (TemplateStringsArray.raw) or 'cooked'.
 * @param {string} tag
 * @param {string} family
 * @returns {'raw'|'cooked'}
 */
function familyBase(tag, family) {
  return TAGS[tag].families[family].base;
}

/**
 * Runs one family of a tag.
 * @param {string} tag      a TAGS key
 * @param {string} family
 * @param {string[]} strings  the template pieces in the family's base (or [text] for a call)
 * @param {string[]} values   one string per ${...}
 * @param {{form?: 'tag'|'call', options?: object, firstIsOutdent?: boolean}} [opts]
 * @returns {string}  throws like the package would, or with code UNSUPPORTED
 */
function runFamily(tag, family, strings, values, opts = {}) {
  const def = TAGS[tag];
  const fam = def && def.families[family];
  if (!fam) throw Object.assign(new Error(`unknown ${tag} family ${family}`), { code: 'UNSUPPORTED' });
  const isArray = (opts.form || 'tag') === 'tag';
  const options = opts.options || {};
  if (!isArray && (fam.tagOnly || fam.callForm === false)) {
    throw Object.assign(new Error(`${def.pkg} ${family} cannot be called with a string`), { code: 'UNSUPPORTED' });
  }
  if (Object.keys(options).length && !fam.options) {
    throw Object.assign(new Error(`${def.pkg} ${family} has no options`), { code: 'UNSUPPORTED' });
  }
  if (def.families === COMMON_TAGS_FAMILIES) return fam.run(tag, strings, values, isArray);
  return fam.run(strings, values, isArray, options, Boolean(opts.firstIsOutdent));
}

// ---------------------------------------------------------------------------------------------
// Sentinels

const SENTINEL_BASE = 0xe000;
const SENTINEL_LIMIT = 0xf8ff;

/**
 * Picks `count` private-use characters that occur in none of `texts`.
 * @param {string[]} texts
 * @param {number} count
 * @returns {string[]|null}
 */
function pickSentinels(texts, count) {
  const used = new Set();
  for (const t of texts) {
    for (const ch of t) {
      const cp = ch.codePointAt(0);
      if (cp >= SENTINEL_BASE && cp <= SENTINEL_LIMIT) used.add(cp);
    }
  }
  const out = [];
  for (let cp = SENTINEL_BASE; cp <= SENTINEL_LIMIT && out.length < count; cp++) {
    if (!used.has(cp)) out.push(String.fromCharCode(cp));
  }
  return out.length === count ? out : null;
}

/**
 * Splits `output` at the sentinels, which must each appear once and in order.
 * @param {string} output
 * @param {string[]} sentinels
 * @returns {string[]|null}  sentinels.length + 1 pieces, or null when a sentinel was lost
 */
function splitAtSentinels(output, sentinels) {
  const pieces = [];
  let from = 0;
  for (const s of sentinels) {
    const at = output.indexOf(s, from);
    if (at < 0) return null;
    pieces.push(output.slice(from, at));
    from = at + s.length;
  }
  pieces.push(output.slice(from));
  for (const piece of pieces) {
    for (const s of sentinels) if (piece.includes(s)) return null;
  }
  return pieces;
}

/**
 * Runs a tag over a template whose ${...} values are unknown, once per candidate family.
 * `chunks` holds both readings of every template piece; `cooked[i]` is null when the piece has
 * an escape that is invalid in a template (the cooked value is then undefined at runtime).
 * The result for each family is the runtime text of every piece, or an error.
 * @param {string} tag
 * @param {string[]} families
 * @param {{raw: string[], cooked: Array<string|null>}} chunks
 * @param {{form?: 'tag'|'call', options?: object, firstIsOutdent?: boolean}} [opts]
 * @returns {Array<{family: string, pieces?: string[], error?: string}>}
 */
function runWithSentinels(tag, families, chunks, opts = {}) {
  const n = chunks.raw.length;
  const sentinels = pickSentinels(chunks.raw.concat(chunks.cooked.filter((c) => c !== null)), n - 1);
  return families.map((family) => {
    if (!sentinels) return { family, error: 'the text uses private-use characters' };
    const fam = TAGS[tag] && TAGS[tag].families[family];
    if (!fam) return { family, error: `unknown version family ${family}` };
    const strings = fam.base === 'raw' ? chunks.raw : chunks.cooked;
    if (strings.some((s) => s === null)) return { family, error: 'an escape that is invalid in a template' };
    try {
      const values = sentinels.slice(0, n - 1);
      const output = String(runFamily(tag, family, strings, values, opts));
      let pieces = splitAtSentinels(output, values);
      if (!pieces && opts.firstIsOutdent && n > 1 && !output.includes(values[0])) {
        // outdent dropped piece 0 and its own ${outdent}: the text starts at piece 1
        const rest = splitAtSentinels(output, values.slice(1));
        if (rest) pieces = [''].concat(rest);
      }
      if (!pieces) return { family, error: 'the tag cuts into a ${} value' };
      return { family, pieces };
    } catch (err) {
      return { family, error: err && err.code === 'UNSUPPORTED' ? err.message : 'the tag throws on this template' };
    }
  });
}

module.exports = {
  TAGS,
  DEDENT_FAMILIES,
  TS_DEDENT_FAMILIES,
  OUTDENT_FAMILIES,
  COMMON_TAGS_FAMILIES,
  familyBase,
  runFamily,
  outdentFirstSetsIndent,
  runWithSentinels,
  pickSentinels,
  splitAtSentinels,
};
