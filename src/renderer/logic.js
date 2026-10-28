/* Iris renderer: the pure helpers (plain words, statuses, offsets, diffs, the preview
 * encoder that mirrors core/edit.js, the comparison of the two readings and the edit model).
 *
 * A classic script with no DOM access. In the page it sets window.RCLogic; under Node it is
 * required by the tests and by fixtures/fake-rc.js.
 */
(function (root) {
  'use strict';

  // ============================================================================ plain words

  const ROLE_LABELS = {
    system: 'System', developer: 'Developer', user: 'Message from the user', human: 'Message from the user',
    assistant: 'Assistant', ai: 'Assistant', model: 'Assistant', instructions: 'Instructions', input: 'Input',
    template: 'Template', role: 'Role', goal: 'Goal', backstory: 'Backstory', description: 'Task description',
    expected_output: 'Expected output', prompt: 'Prompt', tool: 'Tool result', function: 'Function result',
    unknown: 'Message',
  };

  const PROVIDER_NAMES = {
    openai: 'OpenAI', anthropic: 'Anthropic', google: 'Google', gemini: 'Google', 'google-genai': 'Google',
    litellm: 'LiteLLM', langchain: 'LangChain', langgraph: 'LangGraph', llamaindex: 'LlamaIndex', crewai: 'CrewAI',
    'pydantic-ai': 'Pydantic AI', pydantic_ai: 'Pydantic AI', 'vercel-ai': 'Vercel AI SDK', ai: 'Vercel AI SDK',
    mastra: 'Mastra', http: 'HTTP', dspy: 'DSPy', bedrock: 'Amazon Bedrock', 'aws-bedrock': 'Amazon Bedrock',
    azure: 'Azure OpenAI', 'openai-compatible': 'OpenAI-compatible', instructor: 'Instructor',
    mistral: 'Mistral', cohere: 'Cohere', groq: 'Groq', ollama: 'Ollama',
  };

  // Words at the start of a catalog label that already name its provider ("AI SDK text
  // generation" is the Vercel AI SDK's, "Gemini chat" Google's), so the provider isn't repeated.
  const PROVIDER_ALIASES = {
    anthropic: ['Claude'], google: ['Gemini'], 'vercel-ai': ['AI SDK', 'Vercel'], langchain: ['LangGraph'],
    'aws-bedrock': ['Bedrock', 'Amazon', 'AWS'], bedrock: ['Bedrock', 'Amazon', 'AWS'], 'openai-compatible': ['OpenAI'],
  };

  const ISSUE_TITLES = {
    'parse-error': 'Couldn’t read this file',
    'read-error': 'Couldn’t open this file',
    'unresolved-call': 'An AI call the scanner couldn’t follow',
    'possible-call': 'A possible AI call',
    unsupported: 'Not supported yet',
    'reader-missed': 'Claude found a possible prompt',
    'reader-extra': 'Claude didn’t list this call',
  };

  // [the whole literal, a part of it]. A template chunk's token is TypeScript's (the head, a
  // middle or the tail of the template), so its offsets can't tell the whole template from its
  // tail: the words are true for both.
  const LITERAL_WORDS = {
    string: ['a string', 'part of a string'],
    'fstring-chunk': ['an f-string', 'part of an f-string'],
    'template-chunk': ['template literal text', 'template literal text'],
  };

  const HINT_BLOCKED = 'The green and grey pieces come from your code, so typing can’t delete them or join two pieces. Edit one piece at a time.';
  const HINT_IDLE = 'Click any text to edit it. Green pieces are filled in by your code; grey ones are built while your app runs.';
  const NO_KEY_TEXT = 'Add your Anthropic API key in Settings to turn on the second reader.';

  /**
   * "1 prompt" / "2 prompts".
   * @param {number} n
   * @param {string} one
   * @param {string} [many]
   * @returns {string}
   */
  function plural(n, one, many) {
    return `${formatCount(n)} ${n === 1 ? one : (many || one + 's')}`;
  }

  /**
   * A count with thousands separators.
   * @param {number} n
   * @returns {string}
   */
  function formatCount(n) {
    return Number(n || 0).toLocaleString('en-US');
  }

  /**
   * The plain-words label of a prompt part's role. The catalog's '*' means "each message says
   * its own role"; a part keeps it when the scanner couldn't read the messages, so it is called
   * Messages (or Prompt, when the slot isn't a message list) rather than guessing a role.
   * @param {string} role
   * @param {string} [slot]  the part's slot
   * @returns {string}
   */
  function roleLabel(role, slot) {
    const key = String(role || '').trim();
    if (Object.prototype.hasOwnProperty.call(ROLE_LABELS, key)) return ROLE_LABELS[key];
    if (Object.prototype.hasOwnProperty.call(ROLE_LABELS, key.toLowerCase())) return ROLE_LABELS[key.toLowerCase()];
    const words = key.replace(/[_\-.]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim().toLowerCase();
    if (/[a-z]/.test(words)) return words[0].toUpperCase() + words.slice(1);
    return /messages/i.test(String(slot || '')) ? 'Messages' : 'Prompt';
  }

  /**
   * The display name of a catalog provider id.
   * @param {string} provider
   * @returns {string}
   */
  function providerName(provider) {
    const key = String(provider || '');
    if (PROVIDER_NAMES[key]) return PROVIDER_NAMES[key];
    if (PROVIDER_NAMES[key.toLowerCase()]) return PROVIDER_NAMES[key.toLowerCase()];
    return key ? key[0].toUpperCase() + key.slice(1) : 'Unknown';
  }

  /**
   * The API of a call in a few words: its catalog label, with the provider in front unless the
   * label already starts with its name or product ("Anthropic message", "AI SDK text generation",
   * "Gemini chat"; but "CrewAI · Task").
   * @param {{provider?: string, label?: string}} api
   * @returns {string}
   */
  function apiWords(api) {
    const provider = providerName(api && api.provider);
    const label = String((api && api.label) || '').trim();
    if (!label) return provider;
    const names = [provider].concat(PROVIDER_ALIASES[String(api.provider || '').toLowerCase()] || []);
    return names.some((n) => label.toLowerCase().startsWith(n.toLowerCase())) ? label : `${provider} · ${label}`;
  }

  /**
   * The plain-words title of an issue kind.
   * @param {string} kind
   * @returns {string}
   */
  function issueTitle(kind) {
    return ISSUE_TITLES[kind] || 'Something the scanner couldn’t read';
  }

  /**
   * What tells one issue from another of the same kind, in a few words: the start of its
   * message ("Mentions api.groq.com"), up to its first sentence or "but". The whole message is
   * in the row's tooltip and the issue's panel.
   * @param {{message?: string}} issue
   * @returns {string}
   */
  function issueDetail(issue) {
    let text = String((issue && issue.message) || '').replace(/\s+/g, ' ').trim();
    const stop = text.search(/[.!?](\s|$)/);
    if (stop > 0) text = text.slice(0, stop);
    const but = text.search(/[,;:] but /);
    if (but > 0) text = text.slice(0, but);
    const chars = Array.from(text);
    return chars.length > 90 ? chars.slice(0, 89).join('').trimEnd() + '…' : text;
  }

  /**
   * The last part of a slash path.
   * @param {string} p
   * @returns {string}
   */
  function basename(p) {
    const s = String(p || '');
    const i = s.lastIndexOf('/');
    return i < 0 ? s : s.slice(i + 1);
  }

  /**
   * The folder part of a slash path ('' for a file at the top).
   * @param {string} p
   * @returns {string}
   */
  function dirname(p) {
    const s = String(p || '');
    const i = s.lastIndexOf('/');
    return i < 0 ? '' : s.slice(0, i);
  }

  /**
   * The folder name of a project root (Windows or POSIX path).
   * @param {string} rootPath
   * @returns {string}
   */
  function projectName(rootPath) {
    const parts = String(rootPath || '').split(/[\\/]+/).filter(Boolean);
    return parts.length ? parts[parts.length - 1] : String(rootPath || '');
  }

  /**
   * The text of a scan or check progress event, in plain words.
   * @param {{phase?: string, done?: number, total?: number}} evt
   * @returns {string}
   */
  function progressText(evt) {
    if (!evt) return '';
    const done = formatCount(evt.done);
    const total = formatCount(evt.total);
    switch (evt.phase) {
      case 'listing': return evt.total ? `Listing files: ${total} found…` : 'Listing files…';
      case 'reading': return `Reading ${done} of ${total} files…`;
      case 'discovering': return evt.total ? `Claude is finding prompts: ${done} of ${total} sections…` : 'Claude is finding prompts…';
      case 'validating': return evt.total ? `Checking prompt sources: ${done} of ${total}…` : 'Checking prompt sources…';
      case 'analyzing': return `Finding prompts: ${done} of ${total} files…`;
      case 'verifying': return evt.total ? `Checking with Claude: ${done} of ${plural(evt.total, 'file')}` : 'Checking with Claude…';
      case 'done': return 'Done';
      default: return 'Working…';
    }
  }

  /**
   * The fraction (0..1) of work done for the progress line, or null when unknown.
   * @param {{done?: number, total?: number}} evt
   * @returns {number|null}
   */
  function progressFraction(evt) {
    if (!evt || !evt.total) return null;
    return Math.max(0, Math.min(1, (evt.done || 0) / evt.total));
  }

  // ============================================================================ calls and statuses

  /**
   * The verification state of a call ('unchecked' when missing).
   * @param {object} call
   * @returns {string}
   */
  function verifyState(call) {
    return (call && call.verification && call.verification.state) || 'unchecked';
  }

  /**
   * The one status a call's dot shows. The same rule as map.js (MapView.statusOf), so both
   * views colour every prompt alike: a mismatch is amber; a verified prompt is green, or grey
   * when part of it is built at runtime; anything not checked yet stays hollow.
   * @param {object} call
   * @returns {'mismatch'|'runtime'|'partial'|'verified'|'pending'|'error'|'unchecked'}
   */
  function statusOf(call) {
    const v = verifyState(call);
    if (v === 'mismatch') return 'mismatch';
    if (v === 'verified') {
      const p = call && call.prompt && call.prompt.status;
      if (p === 'unresolved') return 'runtime';
      if (p === 'partial') return 'partial';
      return 'verified';
    }
    if (v === 'pending' || v === 'error') return v;
    return 'unchecked';
  }

  /**
   * Words for a status dot (used for screen readers and tooltips).
   * @param {string} status
   * @returns {string}
   */
  function statusWord(status) {
    return {
      mismatch: 'Needs a look', runtime: 'Verified, no text readable from the code', partial: 'Partly built while your app runs',
      verified: 'Verified', pending: 'Checking with Claude', error: 'Check failed', unchecked: 'Not checked yet',
    }[status] || 'Not checked yet';
  }

  /**
   * Every segment of a call, flattened, with its part and segment index.
   * @param {object} call
   * @returns {Array<{seg: object, part: number, index: number}>}
   */
  function segmentsOf(call) {
    const out = [];
    const parts = (call && call.prompt && call.prompt.parts) || [];
    parts.forEach((part, pi) => (part.segments || []).forEach((seg, si) => out.push({ seg, part: pi, index: si })));
    return out;
  }

  /**
   * The status lines of a prompt's header, in plain words.
   * @param {object} call
   * @returns {Array<{tone: string, text: string, action?: string}>}
   */
  function statusLines(call) {
    const v = call.verification || {};
    const lines = [];
    if (v.state === 'verified') lines.push({ tone: 'verified', text: 'Verified: both readers agree' });
    else if (v.state === 'mismatch') lines.push({ tone: 'mismatch', text: 'Needs a look: the two readers disagree', action: 'compare' });
    else if (v.state === 'pending') lines.push({ tone: 'pending', text: 'Checking with Claude…' });
    else if (v.state === 'error') lines.push({ tone: 'error', text: v.message ? `Couldn’t check: ${v.message}` : 'Couldn’t check this prompt', action: 'check' });
    else lines.push({ tone: 'unchecked', text: 'Not checked yet', action: 'check' });
    const status = call.prompt && call.prompt.status;
    if (status === 'unresolved') {
      lines.push({ tone: 'runtime', text: unresolvedWords(call) });
    } else if (status === 'partial') {
      const n = segmentsOf(call).filter((x) => x.seg.type === 'dynamic').length;
      lines.push({ tone: 'runtime', text: `Partly built while your app runs: ${plural(n, 'piece')} ${n === 1 ? 'is' : 'are'} made at runtime` });
    }
    return lines;
  }

  /**
   * What the header says about a prompt the scanner read no text of. 'unresolved' only means
   * that: the text may be built while the app runs, or sit in code the scanner couldn't follow,
   * and a call may send no prompt at all. So the words say what is known, and no more.
   * @param {object} call
   * @returns {string}
   */
  function unresolvedWords(call) {
    const parts = (call && call.prompt && call.prompt.parts) || [];
    if (!parts.length) return 'The scanner found no prompt in this call';
    return 'None of its text could be read from the code: it is built while your app runs, or in code the scanner couldn’t follow';
  }

  /**
   * Counts for the summary, computed from the calls (verification can change after a scan).
   * @param {object} inv
   * @returns {object}
   */
  function computeStats(inv) {
    const calls = (inv && inv.calls) || [];
    const files = (inv && inv.files) || [];
    const count = (test) => calls.filter(test).length;
    return {
      files: files.length,
      aiFiles: files.filter((f) => f.ai).length,
      calls: calls.length,
      complete: count((c) => c.prompt && c.prompt.status === 'complete'),
      partial: count((c) => c.prompt && c.prompt.status === 'partial'),
      unresolved: count((c) => c.prompt && c.prompt.status === 'unresolved'),
      verified: count((c) => verifyState(c) === 'verified'),
      mismatch: count((c) => verifyState(c) === 'mismatch'),
      unchecked: count((c) => verifyState(c) !== 'verified' && verifyState(c) !== 'mismatch'),
      issues: ((inv && inv.issues) || []).length,
    };
  }

  /**
   * The summary chips of the top bar. `rank` orders which ones give way first when space is short.
   * @param {object} stats
   * @returns {Array<{key: string, text: string, filter: string|null, rank: number}>}
   */
  function summaryItems(stats) {
    const runtime = (stats.partial || 0) + (stats.unresolved || 0);
    const items = [
      { key: 'all', text: plural(stats.calls || 0, 'prompt'), filter: null, rank: 0 },
      { key: 'verified', text: `${formatCount(stats.verified)} verified`, filter: 'verified', rank: 3, n: stats.verified },
      { key: 'mismatch', text: `${formatCount(stats.mismatch)} ${stats.mismatch === 1 ? 'needs' : 'need'} a look`, filter: 'mismatch', rank: 1, n: stats.mismatch },
      { key: 'runtime', text: `${formatCount(runtime)} built partly at runtime`, filter: 'runtime', rank: 4, n: runtime },
      { key: 'unchecked', text: `${formatCount(stats.unchecked)} not checked`, filter: 'unchecked', rank: 2, n: stats.unchecked },
    ];
    return items.filter((it) => it.key === 'all' || it.n > 0).map(({ key, text, filter, rank }) => ({ key, text, filter, rank }));
  }

  /**
   * Whether a call passes a summary filter.
   * @param {object} call
   * @param {string|null} filter
   * @returns {boolean}
   */
  function passesFilter(call, filter) {
    if (!filter) return true;
    const v = verifyState(call);
    if (filter === 'verified') return v === 'verified';
    if (filter === 'mismatch') return v === 'mismatch';
    if (filter === 'unchecked') return v !== 'verified' && v !== 'mismatch';
    if (filter === 'runtime') return Boolean(call.prompt) && call.prompt.status !== 'complete';
    return true;
  }

  const haystacks = new WeakMap();

  /**
   * The lower-cased text a search looks through for one call.
   * @param {object} call
   * @returns {string}
   */
  function haystackOf(call) {
    if (haystacks.has(call)) return haystacks.get(call);
    const bits = [call.name, call.file, providerName(call.api && call.api.provider), call.api && call.api.label,
      call.model && call.model.value];
    for (const { seg } of segmentsOf(call)) bits.push(seg.value, seg.label, seg.expr, seg.reason);
    const text = bits.filter((b) => b != null).join('\n').toLowerCase();
    haystacks.set(call, text);
    return text;
  }

  /**
   * Whether a call matches a search: every word must appear in its name, file, provider,
   * model or prompt text.
   * @param {object} call
   * @param {string} query
   * @returns {boolean}
   */
  function callMatches(call, query) {
    const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return true;
    const text = haystackOf(call);
    return words.every((w) => text.includes(w));
  }

  /**
   * Groups calls by folder, keeping their order (the inventory is sorted by file and line).
   * @param {object[]} calls
   * @returns {Array<{folder: string, calls: object[]}>}
   */
  function groupByFolder(calls) {
    const groups = new Map();
    for (const call of calls) {
      const folder = dirname(call.file);
      if (!groups.has(folder)) groups.set(folder, []);
      groups.get(folder).push(call);
    }
    return [...groups.entries()].map(([folder, list]) => ({ folder, calls: list }));
  }

  /**
   * The scan-time sha256 of each text file a prompt reads whole (literal.kind 'file'). These
   * files aren't in inventory.files; main's scan host lists them in inventory.textFiles.
   * @param {object} inv
   * @returns {Map<string, string>}
   */
  function textFileHashes(inv) {
    const out = new Map();
    for (const f of (inv && Array.isArray(inv.textFiles) ? inv.textFiles : [])) {
      if (f && typeof f.path === 'string' && typeof f.sha256 === 'string' && !out.has(f.path)) out.set(f.path, f.sha256);
    }
    return out;
  }

  /**
   * The scanned sha256 of a file: its inventory.files entry, or the scan-time hash of a text
   * file the code reads. Null when the scan has none.
   * @param {object} inv
   * @param {string} file
   * @returns {string|null}
   */
  function scannedSha(inv, file) {
    const entry = ((inv && inv.files) || []).find((f) => f.path === file);
    if (entry) return entry.sha256;
    return textFileHashes(inv).get(file) || null;
  }

  /**
   * Merges the result of rc.verify into an inventory (a new object; the old one is untouched).
   * Claude's reader issues for the files that were checked are replaced by the new ones.
   * @param {object} inv
   * @param {{calls?: Array<{id: string, verification: object}>, issues?: object[]}} result
   * @returns {object}
   */
  function mergeVerifyResult(inv, result) {
    const updates = new Map(((result && result.calls) || []).map((c) => [c.id, c.verification]));
    const calls = inv.calls.map((c) => (updates.has(c.id) ? { ...c, verification: updates.get(c.id) } : c));
    const checkedFiles = new Set(calls.filter((c) => updates.has(c.id)).map((c) => c.file));
    const fresh = (result && result.issues) || [];
    for (const issue of fresh) checkedFiles.add(issue.file);
    const isReader = (i) => i.kind === 'reader-missed' || i.kind === 'reader-extra';
    const kept = (inv.issues || []).filter((i) => !(isReader(i) && checkedFiles.has(i.file)));
    const issues = kept.concat(fresh).sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));
    const next = { ...inv, calls, issues };
    next.stats = { ...(inv.stats || {}), ...computeStats(next) };
    return next;
  }

  /**
   * Marks the given calls (all when ids is empty) as being checked, remembering their last
   * verification so a check that doesn't answer for them can put it back.
   * @param {object} inv
   * @param {string[]|null} ids
   * @returns {object}
   */
  function markPending(inv, ids) {
    const want = ids && ids.length ? new Set(ids) : null;
    const calls = inv.calls.map((c) => {
      if (want && !want.has(c.id)) return c;
      const previous = verifyState(c) === 'pending' ? c.verification.previous : c.verification;
      return { ...c, verification: { state: 'pending', previous: previous || { state: 'unchecked' } } };
    });
    return { ...inv, calls };
  }

  /**
   * The calls to check again after a save: those the rescan left unchecked. Main carries the
   * verification over for every file whose check can't have changed (src/main/main.js
   * carryVerification), so these are the edited prompts, the prompts that read the edited files,
   * and any the last check didn't reach.
   * @param {object} inv
   * @returns {string[]}
   */
  function recheckAfterSave(inv) {
    return ((inv && inv.calls) || []).filter((c) => verifyState(c) === 'unchecked').map((c) => c.id);
  }

  /**
   * Puts back the last verification of calls a check didn't answer for (still 'pending').
   * @param {object} inv
   * @returns {object}
   */
  function settlePending(inv) {
    const calls = inv.calls.map((c) => (verifyState(c) === 'pending' ? { ...c, verification: c.verification.previous || { state: 'unchecked' } } : c));
    const next = { ...inv, calls };
    next.stats = { ...(inv.stats || {}), ...computeStats(next) };
    return next;
  }

  /**
   * Words for the piece bar when a piece of a prompt has focus.
   * @param {object} seg  the segment
   * @param {{others?: string[], repeats?: number, fileChanged?: boolean, locked?: string|null}} [ctx]  locked: why Save would refuse this literal
   * @returns {{tone: string, text: string}}
   */
  function describePiece(seg, ctx = {}) {
    if (!seg) return { tone: 'idle', text: HINT_IDLE };
    if (seg.type === 'placeholder') {
      if (seg.origin === 'template-var') return { tone: 'value', text: `Filled in by the framework from the template variable {${seg.expr}}.` };
      return { tone: 'value', text: `Filled in by your code when it runs: ${seg.expr}` };
    }
    if (seg.type === 'dynamic') return { tone: 'runtime', text: `Built while your app runs (${seg.reason}): ${seg.expr}` };
    if (ctx.fileChanged) return { tone: 'readonly', text: `${seg.source.file} changed since the scan. Scan again to edit this text.` };
    if (!seg.editable) return { tone: 'readonly', text: `Can’t be edited here: ${seg.readonlyReason || 'Iris can’t write this text back exactly.'}` };
    if (ctx.locked) return { tone: 'readonly', text: `Can’t be edited here: ${ctx.locked}` };
    if (!seg.source || !seg.source.literal) return { tone: 'readonly', text: 'Can’t be edited here: the scanner didn’t say where this text is written in the code.' };
    const others = ctx.others || [];
    if (others.length) {
      const names = others.length <= 3 ? others.join(', ') : `${others.slice(0, 2).join(', ')} and ${others.length - 2} more`;
      return { tone: 'shared', text: `Also used by ${plural(others.length, 'other prompt')} (${names}). Changing it changes ${others.length === 1 ? 'that one' : 'them'} too.` };
    }
    if (ctx.repeats > 1) return { tone: 'shared', text: `This text is used ${ctx.repeats} times in this prompt. Changing one changes all of them.` };
    const lit = seg.source.literal;
    if (lit && lit.kind === 'file') return { tone: 'text', text: `All of ${seg.source.file}, a text file your code reads. Type to change it.` };
    const what = lit ? literalWords(seg.source) : 'text';
    return { tone: 'text', text: `${what[0].toUpperCase()}${what.slice(1)} in ${seg.source.file}, line ${seg.source.line}. Type to change it.` };
  }

  /**
   * What kind of literal a text piece is, in a few words ("a string", "part of an f-string").
   * @param {object} source  a SourceRef with literal info
   * @returns {string}
   */
  function literalWords(source) {
    const lit = source.literal;
    const head = String(lit.prefix || '').length + String(lit.quote || '').length;
    const whole = lit.contentStart === source.start + head && lit.contentEnd === source.end - String(lit.quote || '').length;
    const words = LITERAL_WORDS[lit.kind] || LITERAL_WORDS.string;
    return whole ? words[0] : words[1];
  }

  // ============================================================================ offsets and the code view

  /**
   * UTF-8 byte length of a JS string (a lone surrogate counts 3, like the encoder writes U+FFFD).
   * @param {string} s
   * @returns {number}
   */
  function utf8Len(s) {
    let n = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c < 0x80) n += 1;
      else if (c < 0x800) n += 2;
      else if (isPairAt(s, i)) { n += 4; i++; } else n += 3;
    }
    return n;
  }

  /**
   * True when a surrogate pair starts at index i.
   * @param {string} s
   * @param {number} i
   * @returns {boolean}
   */
  function isPairAt(s, i) {
    const c = s.charCodeAt(i);
    return c >= 0xd800 && c <= 0xdbff && i + 1 < s.length && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00;
  }

  /**
   * The UTF-16 index of a 1-based column. Columns count code points ('cp', the contract) or
   * UTF-16 units ('utf16', a fallback). Returns null when the column is past the line's end.
   * @param {string} text
   * @param {number} column
   * @param {'cp'|'utf16'} unit
   * @returns {number|null}
   */
  function columnToIndex(text, column, unit) {
    if (!Number.isInteger(column) || column < 1) return null;
    if (unit === 'utf16') return column - 1 <= text.length ? column - 1 : null;
    let i = 0;
    for (let c = 1; c < column; c++) {
      if (i >= text.length) return null;
      i += isPairAt(text, i) ? 2 : 1;
    }
    return i;
  }

  /**
   * The 1-based column of a UTF-16 index (the inverse of columnToIndex).
   * @param {string} text
   * @param {number} index
   * @param {'cp'|'utf16'} unit
   * @returns {number}
   */
  function indexToColumn(text, index, unit) {
    if (unit === 'utf16') return index + 1;
    let col = 1;
    for (let i = 0; i < index && i < text.length; i += isPairAt(text, i) ? 2 : 1) col++;
    return col;
  }

  /**
   * Prepares lines from rc.readSource for mapping: drops a BOM on line 1 and a CR left at the
   * end of a line, and remembers each line's line-break length in bytes and whether the file
   * starts with a BOM (main says so in `bom`; a BOM left on line 1 says so too).
   * @param {{lines: string[], startLine: number, bom?: boolean}} res
   * @param {number|null} [newlineBytes]  the file's line break when known (1 for LF, 2 for CRLF);
   *   without it LF is assumed and mapRef may try CRLF too (`guessed`)
   * @returns {{firstLine: number, lines: string[], nl: number[], crKnown: boolean[], guessed: boolean, bom: boolean}}
   */
  function makeView(res, newlineBytes) {
    const lines = [];
    const nl = [];
    const crKnown = [];
    let bom = res.bom === true;
    (res.lines || []).forEach((raw, i) => {
      let text = String(raw);
      if (i === 0 && res.startLine === 1 && text.charCodeAt(0) === 0xfeff) { text = text.slice(1); bom = true; }
      let n = newlineBytes || 1;
      const cr = text.endsWith('\r');
      if (cr) { text = text.slice(0, -1); n = 2; }
      lines.push(text);
      nl.push(n);
      crKnown.push(cr);
    });
    const view = { firstLine: res.startLine || 1, lines, nl, crKnown, guessed: !newlineBytes, bom, invalid: res.invalidUtf8 === true };
    const exact = Array.isArray(res.lineStarts) && Array.isArray(res.lineEnds) &&
      res.lineStarts.length === lines.length && res.lineEnds.length === lines.length &&
      lines.every((t, i) => utf8Len(t) === res.lineEnds[i] - res.lineStarts[i]) &&
      !(bom && view.firstLine === 1 && lines.length && res.lineStarts[0] !== 3);
    if (exact) { view.byteStarts = res.lineStarts.slice(); view.byteEnds = res.lineEnds.slice(); }
    return view;
  }

  /**
   * A file byte offset as the view places it. Byte 0 of a file with a BOM is the start of the
   * file, and the first character a reader sees comes right after the 3 BOM bytes (SPEC section
   * 2 counts the BOM in offsets; core/model.js maps byte 0 to the first character too).
   * @param {{bom?: boolean}} view
   * @param {number} b
   * @returns {number}
   */
  function viewByte(view, b) {
    return b === 0 && view.bom ? 3 : b;
  }

  /**
   * The UTF-16 index in a line of a byte offset from the line's start, or null when the byte
   * falls inside a character.
   * @param {string} text
   * @param {number} k
   * @returns {number|null}
   */
  function indexOfByte(text, k) {
    let b = 0;
    let i = 0;
    while (b < k && i < text.length) {
      const pair = isPairAt(text, i);
      const c = text.charCodeAt(i);
      b += pair ? 4 : c < 0x80 ? 1 : c < 0x800 ? 2 : 3;
      i += pair ? 2 : 1;
    }
    return b === k ? i : null;
  }

  /**
   * The position of a file byte offset in a view that knows each line's byte range (from
   * rc.readSource). Null when the byte is outside the view, inside a line break or inside a
   * character.
   * @param {object} view
   * @param {number} b
   * @returns {{line: number, index: number}|null}
   */
  function posOfByte(view, b) {
    for (let i = 0; i < view.lines.length; i++) {
      if (b < view.byteStarts[i]) return null;
      if (b <= view.byteEnds[i]) {
        const index = indexOfByte(view.lines[i], b - view.byteStarts[i]);
        return index == null ? null : { line: view.firstLine + i, index };
      }
    }
    return null;
  }

  /**
   * Walks forward from a known (line, index, byte) anchor and finds the positions of the
   * target byte offsets. Returns null when a target falls inside a character or past the view.
   * @param {{firstLine: number, lines: string[], nl: number[]}} view
   * @param {number} line
   * @param {number} index
   * @param {number} byte
   * @param {number[]} targets
   * @returns {Map<number, {line: number, index: number}>|null}
   */
  function walkBytes(view, line, index, byte, targets) {
    const want = [...new Set(targets)].sort((a, b) => a - b);
    const found = new Map();
    let li = line - view.firstLine;
    let i = index;
    let b = byte;
    let t = 0;
    for (let guard = 0; guard < 5e6; guard++) {
      while (t < want.length && want[t] === b) found.set(want[t++], { line: li + view.firstLine, index: i });
      if (t >= want.length) return found;
      if (want[t] < b || li >= view.lines.length) return null;
      const text = view.lines[li];
      if (i < text.length) {
        const pair = isPairAt(text, i);
        const c = text.charCodeAt(i);
        b += pair ? 4 : c < 0x80 ? 1 : c < 0x800 ? 2 : 3;
        i += pair ? 2 : 1;
      } else {
        b += view.nl[li];
        li++;
        i = 0;
      }
    }
    return null;
  }

  /**
   * Maps a SourceRef onto the lines of a view: where the token (or expression) starts and
   * ends, and where its literal content starts and ends. Every mapping is checked against the
   * ref's own line/column facts; when it can't be lined up exactly the result is null, and the
   * code view shows no highlight rather than a guessed one.
   * @param {{firstLine: number, lines: string[], nl: number[]}} view
   * @param {object} ref  a SourceRef
   * @returns {{start: object, end: object, contentStart: object|null, contentEnd: object|null}|null}
   */
  function mapRef(view, ref) {
    if (!ref || !Number.isInteger(ref.line) || view.invalid) return null;
    if (!Number.isInteger(ref.start) || !Number.isInteger(ref.end) || ref.end < ref.start) return null;
    if (view.byteStarts) return mapRefByBytes(view, ref);
    const pos = walkRef(view, ref);
    if (pos || !view.guessed || !view.crKnown) return pos;
    // the file's line break wasn't known: try the other width; only an exact match is kept
    // (with the wrong width every line break crossed moves the end, so its column can't match)
    return walkRef({ ...view, nl: view.nl.map((n, i) => (view.crKnown[i] ? n : 3 - n)) }, ref);
  }

  /**
   * mapRef for a view of plain lines: walks the bytes from the ref's own line and column.
   * @param {object} view
   * @param {object} ref
   * @returns {object|null}
   */
  function walkRef(view, ref) {
    const lit = ref.literal || null;
    const isFile = Boolean(lit && lit.kind === 'file');
    const at = (b) => viewByte(view, b);
    const anchorByte = at(isFile ? lit.contentStart : ref.start);
    const lineText = view.lines[ref.line - view.firstLine];
    if (lineText == null) return null;
    const targets = [at(ref.end)];
    if (lit) targets.push(at(lit.contentStart), at(lit.contentEnd));
    for (const unit of ['cp', 'utf16']) {
      const index = columnToIndex(lineText, isFile ? 1 : ref.column, unit);
      if (index == null) continue;
      const found = walkBytes(view, ref.line, index, anchorByte, targets.filter((x) => x >= anchorByte));
      if (!found) continue;
      const pos = {
        start: { line: ref.line, index },
        end: found.get(at(ref.end)) || null,
        contentStart: lit ? found.get(at(lit.contentStart)) || null : null,
        contentEnd: lit ? found.get(at(lit.contentEnd)) || null : null,
      };
      if (refLooksRight(view, ref, pos, unit)) return pos;
    }
    return null;
  }

  /**
   * mapRef for a view with each line's byte range: every position comes straight from the
   * bytes, then the ref's own line and column must agree before anything is highlighted.
   * @param {object} view
   * @param {object} ref
   * @returns {object|null}
   */
  function mapRefByBytes(view, ref) {
    const lit = ref.literal || null;
    const isFile = Boolean(lit && lit.kind === 'file');
    const at = (b) => posOfByte(view, viewByte(view, b));
    const pos = {
      start: at(isFile ? lit.contentStart : ref.start),
      end: at(ref.end),
      contentStart: lit ? at(lit.contentStart) : null,
      contentEnd: lit ? at(lit.contentEnd) : null,
    };
    if (!pos.start || pos.start.line !== ref.line) return null;
    const startText = view.lines[pos.start.line - view.firstLine];
    for (const unit of ['cp', 'utf16']) {
      const colOk = isFile || indexToColumn(startText, pos.start.index, unit) === ref.column;
      if (colOk && refLooksRight(view, ref, pos, unit)) return pos;
    }
    return null;
  }

  /**
   * The opening and closing text of a literal token, read from the view at the mapped start and
   * end, or null when they aren't what the literal's kind says. A string (and a Python f-string,
   * whose token is the whole f-string) opens with prefix + quote and closes with the quote. A
   * template chunk is one of TypeScript's template tokens: it opens with ` (the whole template
   * or its head) or } (a middle or the tail), and closes with ` or ${.
   * @param {object} view
   * @param {object} ref
   * @param {object} pos
   * @returns {[string, string]|null}
   */
  function literalEdges(view, ref, pos) {
    const lit = ref.literal;
    const startText = view.lines[pos.start.line - view.firstLine];
    const endText = view.lines[pos.end.line - view.firstLine];
    if (startText == null || endText == null) return null;
    const opensWith = (s) => startText.startsWith(s, pos.start.index);
    const closesWith = (s) => pos.end.index >= s.length && endText.slice(pos.end.index - s.length, pos.end.index) === s;
    if (lit.kind === 'template-chunk') {
      const open = opensWith('`') ? '`' : opensWith('}') ? '}' : null;
      const close = closesWith('${') ? '${' : closesWith('`') ? '`' : null;
      return open && close ? [open, close] : null;
    }
    const quote = String(lit.quote || '');
    const open = String(lit.prefix || '') + quote;
    return quote && opensWith(open) && closesWith(quote) ? [open, quote] : null;
  }

  /**
   * Checks a mapping against facts the ref states independently. For a literal: the opening and
   * closing text of its token (literalEdges), and its content inside them, in order (a content
   * range may be any part of the token's text: a string split by format fields or template
   * variables gives one text segment per stretch). For a whole-file prompt: its text runs from
   * the very start of the file to its very end. For every ref: the end line and the (exclusive)
   * end column.
   * @param {object} view
   * @param {object} ref
   * @param {object} pos
   * @param {'cp'|'utf16'} unit
   * @returns {boolean}
   */
  function refLooksRight(view, ref, pos, unit) {
    const lit = ref.literal;
    if (!pos.end) return false;
    if (lit && (!pos.contentStart || !pos.contentEnd)) return false;
    if (lit && lit.kind === 'file') {
      if (lit.contentEnd !== ref.end || pos.contentStart.line !== 1 || pos.contentStart.index !== 0) return false;
    } else if (lit) {
      const edges = literalEdges(view, ref, pos);
      if (!edges) return false;
      const inside = lit.contentStart >= ref.start + edges[0].length && lit.contentEnd <= ref.end - edges[1].length;
      if (!inside || lit.contentEnd < lit.contentStart) return false;
    }
    if (Number.isInteger(ref.endLine) && pos.end.line !== ref.endLine) return false;
    const endText = view.lines[pos.end.line - view.firstLine];
    if (endText != null && Number.isInteger(ref.endColumn) && indexToColumn(endText, pos.end.index, unit) !== ref.endColumn) return false;
    return true;
  }

  /**
   * Splits a range of positions into per-line [from, to) index ranges within a view.
   * @param {object} view
   * @param {{line: number, index: number}} from
   * @param {{line: number, index: number}} to
   * @returns {Array<{line: number, from: number, to: number}>}
   */
  function lineRanges(view, from, to) {
    const out = [];
    const last = view.firstLine + view.lines.length - 1;
    for (let line = from.line; line <= Math.min(to.line, last); line++) {
      const text = view.lines[line - view.firstLine];
      const a = line === from.line ? from.index : 0;
      const b = line === to.line ? to.index : text.length;
      if (b > a) out.push({ line, from: a, to: b });
    }
    return out;
  }

  /**
   * Cuts one line into runs of equal paint. `marks` are per-line ranges with a class name;
   * the first mark to claim a character keeps it.
   * @param {string} text
   * @param {Array<{from: number, to: number, cls: string, key?: string}>} marks
   * @returns {Array<{text: string, cls: string, key: string}>}
   */
  function paintLine(text, marks) {
    const cls = new Array(text.length).fill('');
    const keys = new Array(text.length).fill('');
    for (const m of marks) {
      for (let i = Math.max(0, m.from); i < Math.min(text.length, m.to); i++) {
        if (!cls[i]) { cls[i] = m.cls; keys[i] = m.key || ''; }
      }
    }
    const runs = [];
    for (let i = 0; i < text.length; i++) {
      const last = runs[runs.length - 1];
      if (last && last.cls === cls[i] && last.key === keys[i]) last.text += text[i];
      else runs.push({ text: text[i], cls: cls[i], key: keys[i] });
    }
    return runs;
  }

  /**
   * What the code view marks for one mapped segment, and how. A text piece with literal info
   * marks its exact characters (its content range). A text piece without literal info (a value
   * from a JSON file, a tag whose result depends on the installed version...) is outlined where
   * it comes from, since those characters aren't the prompt's own. Values and runtime pieces mark
   * their expression.
   * @param {object} seg
   * @param {{start: object, end: object, contentStart: object|null, contentEnd: object|null}} pos  from mapRef
   * @param {boolean} [locked]  Save would refuse this literal (lockedPieces)
   * @returns {{from: object, to: object, cls: string}}
   */
  function markOf(seg, pos, locked) {
    if (seg.type === 'placeholder') return { from: pos.start, to: pos.end, cls: 'hl-value' };
    if (seg.type !== 'text') return { from: pos.start, to: pos.end, cls: 'hl-runtime' };
    if (!seg.source || !seg.source.literal || !pos.contentStart || !pos.contentEnd) return { from: pos.start, to: pos.end, cls: 'hl-ref' };
    const flags = ['hl-text', seg.sharedBy && seg.sharedBy.length ? 'is-shared' : '', seg.editable && !locked ? '' : 'is-readonly'];
    return { from: pos.contentStart, to: pos.contentEnd, cls: flags.filter(Boolean).join(' ') };
  }

  // what a code region holds, most important first, and its words in the region's header
  // ('ai' and 'hop' regions get words naming their function; see viaRegionWords)
  const REGION_ROLES = [
    ['call', 'The call'], ['ai', 'The AI call'], ['hop', 'Calls the next wrapper'], ['text', 'Prompt text'],
    ['runtime', 'Built while your app runs'], ['value', 'Filled in by your code'],
  ];

  /**
   * The function names of a call's wrapper chain, outermost first ('' where one isn't known).
   * @param {object} call
   * @returns {string[]}
   */
  function viaNames(call) {
    return ((call && call.via) || []).map((v) => (v && typeof v.function === 'string' ? v.function.trim() : ''));
  }

  /**
   * The wrapper chain in a few words: "extractFields() → callLLM()". A long chain keeps its
   * ends: "processUpload() → … → callLLM()" (short) or every step (full).
   * @param {object} call
   * @param {{short?: boolean}} [opts]
   * @returns {string}
   */
  function viaWords(call, opts = {}) {
    const names = viaNames(call).map((n) => (n ? `${n}()` : 'a function'));
    if (!names.length) return '';
    if (opts.short && names.length > 2) return `${names[0]} → … → ${names[names.length - 1]}`;
    return names.join(' → ');
  }

  /**
   * The header words of the region of one step of a wrapper chain. The last step is where the AI
   * call is made; each step before it calls the next wrapper.
   * @param {object} call
   * @param {number} i  index into call.via
   * @returns {{role: 'ai'|'hop', words: string}}
   */
  function viaRegionWords(call, i) {
    const names = viaNames(call);
    const fn = (n) => (n ? `${n}()` : 'a function');
    if (i === names.length - 1) return { role: 'ai', words: names[i] ? `The AI call, inside ${fn(names[i])}` : 'The AI call' };
    return { role: 'hop', words: names[i] ? `Inside ${fn(names[i])}: calls ${fn(names[i + 1])}` : `Calls ${fn(names[i + 1])}` };
  }

  /**
   * The code regions to show for a call: the call with 6 lines around it, every piece's lines
   * (text, values and runtime pieces, wherever they are), and each step of its wrapper chain
   * (the last one is the AI call). Regions in one file that touch are merged.
   * @param {object} call
   * @returns {Array<{file: string, startLine: number, endLine: number, roles: string[], words: Object<string, string>}>}
   */
  function codeRegions(call) {
    const raw = [{ file: call.file, startLine: Math.max(1, call.line - 6), endLine: (call.endLine || call.line) + 6, role: 'call' }];
    (call.via || []).forEach((v, i) => {
      const { role, words } = viaRegionWords(call, i);
      raw.push({ file: v.file, startLine: Math.max(1, v.line - 2), endLine: v.line + 4, role, words });
    });
    for (const { seg } of segmentsOf(call)) {
      const src = seg.source;
      if (!src || !src.file) continue;
      const pad = src.literal && src.literal.kind === 'file' ? 0 : 1;
      const role = seg.type === 'text' ? 'text' : seg.type === 'dynamic' ? 'runtime' : 'value';
      raw.push({ file: src.file, startLine: Math.max(1, src.line - pad), endLine: (src.endLine || src.line) + pad, role });
    }
    const order = [];
    for (const r of raw) if (!order.includes(r.file)) order.push(r.file);
    const out = [];
    for (const file of order) {
      const list = raw.filter((r) => r.file === file).sort((a, b) => a.startLine - b.startLine);
      for (const r of list) {
        const last = out[out.length - 1];
        if (last && last.file === file && r.startLine <= last.endLine + 4) {
          last.endLine = Math.max(last.endLine, r.endLine);
          if (!last.roles.includes(r.role)) last.roles.push(r.role);
          if (r.words && !last.words[r.role]) last.words[r.role] = r.words;
        } else {
          out.push({ file, startLine: r.startLine, endLine: r.endLine, roles: [r.role], words: r.words ? { [r.role]: r.words } : {} });
        }
      }
    }
    return out;
  }

  /**
   * The words in a code region's header: what it holds that matters most.
   * @param {string[]} roles  from codeRegions
   * @param {Object<string, string>} [words]  from codeRegions: words for a role, naming its function
   * @returns {string}
   */
  function regionLabel(roles, words) {
    const found = REGION_ROLES.find(([role]) => roles.includes(role));
    if (!found) return 'Prompt text';
    return (words && words[found[0]]) || found[1];
  }

  // ============================================================================ diffs

  /**
   * A shortest edit script between two sequences (Myers), as runs:
   * [{ type: 'equal'|'delete'|'insert', a: [from, to), b: [from, to) }].
   * Falls back to "replace everything in the middle" when the difference is very large.
   * @param {Array} a
   * @param {Array} b
   * @param {(x: *, y: *) => boolean} [eq]
   * @returns {Array<{type: string, a: number[], b: number[]}>}
   */
  function diffSeq(a, b, eq = (x, y) => x === y) {
    let pre = 0;
    while (pre < a.length && pre < b.length && eq(a[pre], b[pre])) pre++;
    let suf = 0;
    while (suf < a.length - pre && suf < b.length - pre && eq(a[a.length - 1 - suf], b[b.length - 1 - suf])) suf++;
    const ops = [];
    if (pre) ops.push({ type: 'equal', a: [0, pre], b: [0, pre] });
    const midA = a.slice(pre, a.length - suf);
    const midB = b.slice(pre, b.length - suf);
    for (const op of myers(midA, midB, eq)) {
      ops.push({ type: op.type, a: [op.a[0] + pre, op.a[1] + pre], b: [op.b[0] + pre, op.b[1] + pre] });
    }
    if (suf) ops.push({ type: 'equal', a: [a.length - suf, a.length], b: [b.length - suf, b.length] });
    return mergeRuns(ops);
  }

  /**
   * Myers' O(ND) diff of two sequences with no common prefix or suffix.
   * @param {Array} a
   * @param {Array} b
   * @param {Function} eq
   * @returns {Array<{type: string, a: number[], b: number[]}>}
   */
  function myers(a, b, eq) {
    const n = a.length;
    const m = b.length;
    if (!n && !m) return [];
    if (!n) return [{ type: 'insert', a: [0, 0], b: [0, m] }];
    if (!m) return [{ type: 'delete', a: [0, n], b: [0, 0] }];
    const max = n + m;
    const limit = Math.min(max, 4000);
    const off = max + 1;
    const v = new Int32Array(2 * max + 3);
    const trace = [];
    for (let d = 0; d <= limit; d++) {
      trace.push(v.slice(off - d - 1, off + d + 2));
      for (let k = -d; k <= d; k += 2) {
        let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
        let y = x - k;
        while (x < n && y < m && eq(a[x], b[y])) { x++; y++; }
        v[off + k] = x;
        if (x >= n && y >= m) return backtrack(trace, n, m);
      }
    }
    return [{ type: 'delete', a: [0, n], b: [0, 0] }, { type: 'insert', a: [n, n], b: [0, m] }];
  }

  /**
   * Walks Myers' trace back from the end and returns the edit runs in order.
   * @param {Int32Array[]} trace  trace[d] holds v[k] for k in [-d-1, d+1]
   * @param {number} n
   * @param {number} m
   * @returns {Array<{type: string, a: number[], b: number[]}>}
   */
  function backtrack(trace, n, m) {
    const steps = [];
    let x = n;
    let y = m;
    for (let d = trace.length - 1; d >= 0; d--) {
      const vd = trace[d];
      const at = (k) => vd[k + d + 1];
      const k = x - y;
      const prevK = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
      const prevX = d === 0 ? 0 : at(prevK);
      const prevY = prevX - prevK;
      while (x > prevX && y > prevY) { steps.push({ type: 'equal', a: [x - 1, x], b: [y - 1, y] }); x--; y--; }
      if (d > 0) {
        if (x === prevX) steps.push({ type: 'insert', a: [x, x], b: [prevY, y] });
        else steps.push({ type: 'delete', a: [prevX, x], b: [y, y] });
      }
      x = prevX;
      y = prevY;
    }
    return mergeRuns(steps.reverse());
  }

  /**
   * Joins neighbouring runs of the same type.
   * @param {Array<{type: string, a: number[], b: number[]}>} ops
   * @returns {Array<{type: string, a: number[], b: number[]}>}
   */
  function mergeRuns(ops) {
    const out = [];
    for (const op of ops) {
      if (op.a[0] === op.a[1] && op.b[0] === op.b[1]) continue;
      const last = out[out.length - 1];
      if (last && last.type === op.type && last.a[1] === op.a[0] && last.b[1] === op.b[0]) {
        last.a = [last.a[0], op.a[1]];
        last.b = [last.b[0], op.b[1]];
      } else {
        out.push({ type: op.type, a: op.a.slice(), b: op.b.slice() });
      }
    }
    return out;
  }

  /**
   * A character diff of two strings (code points), as runs on each side:
   * { a: [{text, changed}], b: [{text, changed}] }.
   * @param {string} before
   * @param {string} after
   * @returns {{a: Array<{text: string, changed: boolean}>, b: Array<{text: string, changed: boolean}>}}
   */
  function charDiff(before, after) {
    const a = Array.from(before);
    const b = Array.from(after);
    const out = { a: [], b: [] };
    const push = (side, text, changed) => {
      const last = side[side.length - 1];
      if (last && last.changed === changed) last.text += text;
      else if (text) side.push({ text, changed });
    };
    for (const op of diffSeq(a, b)) {
      if (op.type === 'equal') {
        push(out.a, a.slice(op.a[0], op.a[1]).join(''), false);
        push(out.b, b.slice(op.b[0], op.b[1]).join(''), false);
      } else if (op.type === 'delete') {
        push(out.a, a.slice(op.a[0], op.a[1]).join(''), true);
      } else {
        push(out.b, b.slice(op.b[0], op.b[1]).join(''), true);
      }
    }
    return out;
  }

  /**
   * A line diff as rows: { type: 'same'|'del'|'add', text, oldLine?, newLine? }.
   * @param {string[]} before
   * @param {string[]} after
   * @param {number} firstLine  the line number of before[0]
   * @returns {Array<{type: string, text: string, oldLine?: number, newLine?: number}>}
   */
  function lineDiff(before, after, firstLine) {
    const rows = [];
    for (const op of diffSeq(before, after)) {
      if (op.type === 'equal') {
        for (let i = op.a[0], j = op.b[0]; i < op.a[1]; i++, j++) rows.push({ type: 'same', text: before[i], oldLine: firstLine + i, newLine: firstLine + j });
      } else if (op.type === 'delete') {
        for (let i = op.a[0]; i < op.a[1]; i++) rows.push({ type: 'del', text: before[i], oldLine: firstLine + i });
      } else {
        for (let j = op.b[0]; j < op.b[1]; j++) rows.push({ type: 'add', text: after[j], newLine: firstLine + j });
      }
    }
    return rows;
  }

  // ============================================================================ preview encoding (mirrors SPEC section 7)

  // Transforms whose inverse is fixed, as the core's own edit helpers define it (core/python/
  // textops.js inverseChunk, core/js/strings.js): format strings and LangChain or CrewAI templates
  // double { and }, %-format strings double %. A JS 'template-vars' piece may be f-string or
  // mustache style, which SPEC's fields don't say, so only text without braces is mirrored there.
  const FIELD_INVERSES = {
    format: (v) => v.replace(/[{}]/g, (c) => c + c),
    template: (v) => v.replace(/[{}]/g, (c) => c + c),
    percent: (v) => v.replace(/%/g, '%%'),
    'template-vars': (v) => (/[{}]/.test(v) ? null : v),
    // CrewAI text is written as typed; core/edit.js refuses braces in it, so a brace means no preview
    crewai: (v) => (/[{}]/.test(v) ? null : v),
  };

  /**
   * The literal content the save would write for a new value, following SPEC section 7, for
   * the code view's before/after preview. The real write is done (and checked) by core/edit.js;
   * this returns null whenever it can't mirror that exactly (dedent, strip and other transforms
   * whose inverse depends on the original text, bytes, a raw string that can't hold the text...),
   * and the preview then shows the new text instead of code.
   * @param {string} value
   * @param {object} lit  LiteralInfo
   * @returns {string|null}
   */
  function previewEncode(value, lit) {
    if (!lit || typeof value !== 'string') return null;
    let text = value;
    const transforms = Array.isArray(lit.transforms) ? lit.transforms : [];
    for (const name of transforms.slice().reverse()) {
      const inverse = Object.prototype.hasOwnProperty.call(FIELD_INVERSES, name) ? FIELD_INVERSES[name] : null;
      text = inverse ? inverse(text) : null;
      if (text == null) return null;
    }
    const nl = lit.newline === '\r\n' ? '\r\n' : '\n';
    if (lit.kind === 'file') return text.replace(/\r\n?/g, '\n').replace(/\n/g, nl);
    if (lit.lang === 'python') return encodePython(text, lit, nl);
    if (lit.lang === 'js') return encodeJs(text, lit, nl);
    return null;
  }

  /**
   * Python literal content (plain, triple-quoted, raw, f-string chunk).
   * @param {string} value
   * @param {object} lit
   * @param {string} nl
   * @returns {string|null}
   */
  function encodePython(value, lit, nl) {
    const prefix = String(lit.prefix || '').toLowerCase();
    if (prefix.includes('b') || prefix.includes('t')) return null;
    const quote = String(lit.quote || '');
    if (!['"', '\'', '"""', '\'\'\''].includes(quote)) return null;
    const braces = lit.kind === 'fstring-chunk' || prefix.includes('f');
    if (prefix.includes('r')) return encodePythonRaw(value, quote, nl, braces);
    const q = quote[0];
    const triple = quote.length === 3;
    const chars = Array.from(value);
    let out = '';
    let run = 0;
    chars.forEach((ch, i) => {
      if (ch === q && triple) {
        const escape = run === 2 || i === chars.length - 1;
        out += escape ? '\\' + q : q;
        run = escape ? 0 : run + 1;
        return;
      }
      run = 0;
      if (ch === '\\') out += '\\\\';
      else if (ch === q) out += '\\' + q;
      else if (ch === '\n') out += triple ? nl : '\\n';
      else if (ch === '\r') out += '\\r';
      else if (braces && (ch === '{' || ch === '}')) out += ch + ch;
      else out += ch;
    });
    return out;
  }

  /**
   * Python raw-string content, or null when the value can't be written raw.
   * @param {string} value
   * @param {string} quote
   * @param {string} nl
   * @param {boolean} braces
   * @returns {string|null}
   */
  function encodePythonRaw(value, quote, nl, braces) {
    const q = quote[0];
    const triple = quote.length === 3;
    if (value.includes('\r') || (!triple && value.includes('\n'))) return null;
    const trailing = value.match(/\\*$/)[0].length;
    if (trailing % 2 === 1) return null;
    for (let i = 0; i < value.length; i++) {
      if (value[i] !== q) continue;
      let slashes = 0;
      for (let j = i - 1; j >= 0 && value[j] === '\\'; j--) slashes++;
      const escaped = slashes % 2 === 1;
      if (!triple && !escaped) return null;
      if (triple && !escaped && (value.startsWith(q.repeat(3), i) || i === value.length - 1)) return null;
    }
    let out = triple ? value.replace(/\n/g, nl) : value;
    if (braces) out = out.replace(/[{}]/g, (c) => c + c);
    return out;
  }

  /**
   * JS string or template chunk content.
   * @param {string} value
   * @param {object} lit
   * @param {string} nl
   * @returns {string|null}
   */
  function encodeJs(value, lit, nl) {
    const quote = String(lit.quote || '');
    if (quote === '`') {
      let out = '';
      for (let i = 0; i < value.length; i++) {
        const ch = value[i];
        if (ch === '\\') out += '\\\\';
        else if (ch === '`') out += '\\`';
        else if (ch === '$' && value[i + 1] === '{') out += '\\$';
        else if (ch === '\n') out += nl;
        else if (ch === '\r') out += '\\r';
        else out += ch;
      }
      return out;
    }
    if (quote !== '"' && quote !== '\'') return null;
    let out = '';
    for (const ch of value) {
      if (ch === '\\') out += '\\\\';
      else if (ch === quote) out += '\\' + quote;
      else if (ch === '\n') out += '\\n';
      else if (ch === '\r') out += '\\r';
      else if (ch === '\u2028') out += '\\u2028';
      else if (ch === '\u2029') out += '\\u2029';
      else out += ch;
    }
    return out;
  }

  // ============================================================================ comparing the two readings
  //
  // The second reader's rules, as core/compare.js has them (renderer.test.js checks that both
  // give the same verdict), so the Compare panel marks only what made the check disagree:
  // - roles match through the same aliases (human = user, ai = assistant...), and '*' matches any;
  // - turns of a conversation pair in order; other parts (instructions, a CrewAI goal...) pair by
  //   role, in order within a role; parts with nothing in them don't count;
  // - text must be equal; values match by expression without whitespace and outer {} / ${};
  // - a piece the scanner reads as built at runtime matches one or more of Claude's values.

  const ROLE_ALIASES = Object.freeze({
    system: 'system', systemprompt: 'system', systeminstruction: 'system', systeminstructions: 'system',
    systemmessage: 'system', preamble: 'system', globalinstruction: 'system', statemodifier: 'system',
    messagemodifier: 'system', messagesmodifier: 'system',
    user: 'user', human: 'user', humanmessage: 'user', usermessage: 'user', userprompt: 'user', usermsg: 'user',
    contents: 'user', input: 'user', message: 'user',
    assistant: 'assistant', ai: 'assistant', aimessage: 'assistant', assistantmessage: 'assistant', model: 'assistant',
    chatbot: 'assistant',
    instructions: 'instructions', instruction: 'instructions', additionalinstructions: 'instructions',
    handoffdescription: 'description',
    systemtemplate: 'template', prompttemplate: 'template', responsetemplate: 'template', contextprompt: 'template',
  });
  const CONVERSATION_ROLES = new Set(['system', 'developer', 'user', 'assistant', 'tool', 'function', 'placeholder', '*']);

  /**
   * A role in the form the second reader matches it by: lower case, letters, digits and '*'
   * only, then the aliases (core/compare.js normalizeRole).
   * @param {string} role
   * @returns {string}
   */
  function normalizeRole(role) {
    let key = String(role == null ? '' : role).toLowerCase().replace(/[^a-z0-9*]/g, '');
    if (key.startsWith('messagerole') && key.length > 'messagerole'.length) key = key.slice('messagerole'.length);
    return Object.prototype.hasOwnProperty.call(ROLE_ALIASES, key) ? ROLE_ALIASES[key] : key;
  }

  /**
   * Whether two roles match: equal after normalizeRole, or either is '*'.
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
   * An expression in the form values are matched by (SPEC section 6, core/compare.js
   * normalizeExpr): every whitespace character removed, then any outer ${...} or {...} that
   * wraps the whole expression, repeatedly ("{a}+{b}" keeps its braces).
   * @param {string} expr
   * @returns {string}
   */
  function normExpr(expr) {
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
   * Whether the "{" at index open is closed by the last character of s (quoted strings skipped).
   * @param {string} s
   * @param {number} open
   * @returns {boolean}
   */
  function closesAtEnd(s, open) {
    if (s[open] !== '{' || !s.endsWith('}')) return false;
    let depth = 0;
    for (let i = open; i < s.length; i++) {
      const c = s[i];
      if (c === '"' || c === '\'' || c === '`') {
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
   * The index of the quote that closes the quoted string starting at i (the last index if unclosed).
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

  /**
   * Joins neighbouring text pieces and drops empty ones (values are kept as they are).
   * @param {object[]} pieces
   * @returns {object[]}
   */
  function mergeReadingPieces(pieces) {
    const out = [];
    for (const piece of pieces) {
      const last = out[out.length - 1];
      if (piece.kind !== 'text') out.push(piece);
      else if (piece.text !== '' && last && last.kind === 'text') out[out.length - 1] = { ...last, text: last.text + piece.text };
      else if (piece.text !== '') out.push(piece);
    }
    return out;
  }

  /**
   * Parts with merged pieces and their index in the original reading, without empty parts.
   * @param {Array<{role: string, slot: string, pieces: object[]}>} parts
   * @returns {Array<{role: string, slot: string, index: number, pieces: object[]}>}
   */
  function finishReading(parts) {
    return parts.map((p, index) => ({ ...p, index, pieces: mergeReadingPieces(p.pieces) })).filter((p) => p.pieces.length > 0);
  }

  /**
   * The scanner's reading of a call: text pieces, and values (placeholders, and runtime pieces
   * marked dynamic).
   * @param {object} call
   * @returns {Array<{role: string, slot: string, index: number, pieces: object[]}>}
   */
  function scannerReading(call) {
    return finishReading(((call.prompt && call.prompt.parts) || []).map((part) => ({
      role: String(part.role || ''),
      slot: String(part.slot || ''),
      pieces: (part.segments || []).map((seg) => {
        if (seg.type === 'text') return { kind: 'text', text: String(seg.value == null ? '' : seg.value) };
        if (seg.type === 'dynamic') return { kind: 'value', expr: String(seg.expr || ''), label: seg.reason, dynamic: true };
        return { kind: 'value', expr: String(seg.expr || ''), label: seg.label };
      }),
    })));
  }

  /**
   * Claude's reading from a verification (or a reader-missed issue), in the same form; null
   * when there is none.
   * @param {{reader2?: {parts?: object[]}}} verification
   * @returns {Array<{role: string, slot: string, index: number, pieces: object[]}>|null}
   */
  function claudeReading(verification) {
    const parts = verification && verification.reader2 && verification.reader2.parts;
    if (!Array.isArray(parts)) return null;
    return finishReading(parts.map((p) => ({
      role: String(p.role || ''),
      slot: String(p.slot || ''),
      pieces: (p.pieces || []).map((piece) => (piece.kind === 'text'
        ? { kind: 'text', text: String(piece.text == null ? '' : piece.text) }
        : { kind: 'value', expr: String(piece.expr || ''), invalid: piece.kind !== 'value' })),
    })));
  }

  /**
   * Pairs the two readings' parts the way the second reader does: turns of a conversation in
   * order, other parts by role. Pairs come in the scanner's order; parts only Claude has come
   * last, in Claude's order. A part with no partner is paired with null.
   * @param {object[]} scanner
   * @param {object[]} claude
   * @returns {Array<[object|null, object|null]>}
   */
  function pairReadings(scanner, claude) {
    const isTurn = (p) => CONVERSATION_ROLES.has(normalizeRole(p.role));
    const pairs = [];
    const sc = scanner.filter(isTurn);
    const cc = claude.filter(isTurn);
    for (let k = 0; k < Math.max(sc.length, cc.length); k++) pairs.push([sc[k] || null, cc[k] || null]);
    const byRole = (parts) => {
      const map = new Map();
      for (const p of parts.filter((x) => !isTurn(x))) {
        const role = normalizeRole(p.role);
        if (!map.has(role)) map.set(role, []);
        map.get(role).push(p);
      }
      return map;
    };
    const sf = byRole(scanner);
    const cf = byRole(claude);
    for (const role of new Set([...sf.keys(), ...cf.keys()])) {
      const a = sf.get(role) || [];
      const b = cf.get(role) || [];
      for (let k = 0; k < Math.max(a.length, b.length); k++) pairs.push([a[k] || null, b[k] || null]);
    }
    const rank = (pair) => (pair[0] ? pair[0].index : Number.MAX_SAFE_INTEGER);
    return pairs.sort((p, q) => (rank(p) - rank(q)) || ((p[1] ? p[1].index : -1) - (q[1] ? q[1].index : -1)));
  }

  /**
   * A part's pieces as alternating runs of text and of values.
   * @param {object[]} pieces  merged
   * @returns {Array<{type: 'text', text: string}|{type: 'values', items: object[]}>}
   */
  function runsOf(pieces) {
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
   * Whether the scanner's run of values matches Claude's: in order, each placeholder one value
   * with the same expression, each runtime piece one or more values.
   * @param {object[]} scanner
   * @param {object[]} reader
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
      } else if (j < reader.length && normExpr(scanner[i].expr) === normExpr(reader[j].expr)) {
        ok = go(i + 1, j + 1);
      }
      memo.set(key, ok);
      return ok;
    };
    return go(0, 0);
  }

  /**
   * Why two paired parts disagree under the second reader's rules, or null when they agree.
   * @param {object|null} a  the scanner's part
   * @param {object|null} b  Claude's part
   * @returns {null|'missing-part'|'extra-part'|'role'|'text'|'value'|'shape'}
   */
  function partProblem(a, b) {
    if (!b) return 'missing-part';
    if (!a) return 'extra-part';
    if (!rolesMatch(a.role, b.role)) return 'role';
    const ra = runsOf(a.pieces);
    const rb = runsOf(b.pieces);
    for (let i = 0; i < Math.max(ra.length, rb.length); i++) {
      const x = ra[i];
      const y = rb[i];
      if (x && y && x.type === y.type && (x.type === 'text' ? x.text === y.text : valuesMatch(x.items, y.items))) continue;
      if (!x || !y || x.type !== y.type) return 'shape';
      return x.type === 'text' ? 'text' : 'value';
    }
    return null;
  }

  /**
   * Whether two readings agree (the verdict 'verified' needs), under the second reader's rules.
   * @param {object[]} scanner
   * @param {object[]} claude
   * @returns {boolean}
   */
  function readingsAgree(scanner, claude) {
    return pairReadings(scanner, claude).every(([a, b]) => partProblem(a, b) === null);
  }

  /**
   * Display runs of one pair of parts, with what differs marked. Value runs the rules match at
   * the same place are kept whole on both sides (a runtime piece may match several values);
   * everything else is compared character by character (values as single tokens).
   * @param {object|null} a  the scanner's part
   * @param {object|null} b  Claude's part
   * @returns {{a: object[], b: object[], same: boolean}}
   */
  function compareParts(a, b) {
    const ra = a ? runsOf(a.pieces) : [];
    const rb = b ? runsOf(b.pieces) : [];
    const tokens = (runs, other) => {
      const out = [];
      runs.forEach((run, i) => {
        const peer = other[i];
        if (run.type === 'text') for (const ch of run.text) out.push({ ch });
        else if (peer && peer.type === 'values' && (runs === ra ? valuesMatch(run.items, peer.items) : valuesMatch(peer.items, run.items))) out.push({ group: i, items: run.items });
        else for (const item of run.items) out.push({ value: item });
      });
      return out;
    };
    const ta = tokens(ra, rb);
    const tb = tokens(rb, ra);
    const eq = (x, y) => {
      if (x.ch != null || y.ch != null) return x.ch === y.ch;
      if (x.group != null || y.group != null) return x.group === y.group;
      if (x.value.invalid || y.value.invalid) return false;
      return Boolean(x.value.dynamic) || normExpr(x.value.expr) === normExpr(y.value.expr);
    };
    const out = { a: [], b: [], same: a && b ? partProblem(a, b) === null : false };
    const emit = (side, list, from, to, changed) => {
      for (let i = from; i < to; i++) {
        const t = list[i];
        const last = side[side.length - 1];
        if (t.group != null) for (const item of t.items) side.push({ value: item, changed });
        else if (t.value) side.push({ value: t.value, changed });
        else if (last && last.text != null && last.changed === changed) last.text += t.ch;
        else side.push({ text: t.ch, changed });
      }
    };
    for (const op of diffSeq(ta, tb, eq)) {
      emit(out.a, ta, op.a[0], op.a[1], op.type !== 'equal');
      emit(out.b, tb, op.b[0], op.b[1], op.type !== 'equal');
      // where one side has something the other lacks, the other side shows a thin gap marker
      if (op.type === 'insert') out.a.push({ gap: true });
      if (op.type === 'delete') out.b.push({ gap: true });
    }
    return out;
  }

  /**
   * What made the two readings disagree, in plain words. Uses the check's own diff when the
   * verification has one (core/compare.js), else the first problem under the same rules.
   * @param {object} verification
   * @param {object[]} scanner
   * @param {object[]|null} claude
   * @returns {string}
   */
  function differenceWords(verification, scanner, claude) {
    const d = verification && verification.diff;
    let problem = null;
    if (d && d.reason) {
      problem = { reason: d.reason, a: d.scanner || null, b: d.reader2 || null };
    } else if (claude) {
      const found = pairReadings(scanner, claude).map(([a, b]) => ({ a, b, reason: partProblem(a, b) })).find((p) => p.reason);
      problem = found || null;
    }
    if (!problem) return (verification && verification.message) || '';
    const A = problem.a ? roleLabel(problem.a.role, problem.a.slot) : '';
    const B = problem.b ? roleLabel(problem.b.role, problem.b.slot) : '';
    switch (problem.reason) {
      case 'missing-call': return 'Claude didn’t list this call, so the two readers disagree.';
      case 'missing-part': return `Claude didn’t find the part ${A}.`;
      case 'extra-part': return `Claude found a part the scanner didn’t: ${B}.`;
      case 'role': return `A part has a different role: ${A} for the scanner, ${B} for Claude.`;
      case 'value': return `In ${A}, the values your code fills in differ (marked below).`;
      case 'shape': return `In ${A}, the text and the values your code fills in don’t line up (marked below).`;
      default: return `In ${A}, the text differs (marked below).`;
    }
  }

  // ============================================================================ the edit model

  /**
   * The identity of a literal piece: one file, one token, one content range. Two segments with
   * the same key are the same characters in the file.
   * @param {object} source  a SourceRef
   * @returns {string}
   */
  function pieceKey(source) {
    const lit = source.literal || {};
    const transforms = Array.isArray(lit.transforms) ? lit.transforms.join(',') : '';
    return [source.file, source.start, source.end, lit.contentStart, lit.contentEnd, transforms].join('|');
  }

  /** Main's words (src/main/main.js buildSourceIndex) for a literal read in more than one way. */
  const READ_TWO_WAYS = 'This text is read in more than one way, so it can’t be edited here.';

  /**
   * The literals Save would refuse, with the reason, by pieceKey. The same rule as main's
   * buildSourceIndex: one literal can be edited only when every place that reads it, in every
   * prompt, is editable and reads the same text. One literal can read differently at two
   * places, e.g. (A + "|" + A).strip() strips A's start at one place and its end at the other.
   * @param {object[]} calls
   * @returns {Map<string, string>}
   */
  function lockedPieces(calls) {
    const seen = new Map();
    for (const call of calls || []) {
      for (const { seg } of segmentsOf(call)) {
        if (seg.type !== 'text' || !seg.source) continue;
        const key = pieceKey(seg.source);
        const editable = seg.editable === true;
        const prior = seen.get(key);
        if (!prior) seen.set(key, { value: seg.value, editable, reason: editable ? null : seg.readonlyReason || null });
        else if (prior.editable && (!editable || prior.value !== seg.value)) {
          seen.set(key, { value: prior.value, editable: false, reason: (!editable && seg.readonlyReason) || READ_TWO_WAYS });
        }
      }
    }
    const locks = new Map();
    for (const [key, entry] of seen) if (!entry.editable) locks.set(key, entry.reason || READ_TWO_WAYS);
    return locks;
  }

  /**
   * The editable pieces of a call (one per literal), with where each one appears. A piece Save
   * would refuse (see lockedPieces) is `locked` with the reason, and stays read-only. When one
   * literal reads differently at two places of the call (B4: (A + "|" + A).strip()), each
   * reading is its own locked piece, keyed `<pieceKey>#2`, `#3`..., so every place shows the
   * text the program sends there.
   * @param {object} call
   * @param {Map<string, string>} [locks]  from lockedPieces over the whole inventory (default: this call only)
   * @returns {Map<string, object>}
   */
  function piecesOf(call, locks) {
    const locked = locks || lockedPieces([call]);
    const pieces = new Map();
    for (const { seg, part, index } of segmentsOf(call)) {
      if (seg.type !== 'text' || !seg.source) continue;
      const base = pieceKey(seg.source);
      let key = base;
      for (let n = 2; pieces.has(key) && pieces.get(key).original !== seg.value; n++) key = `${base}#${n}`;
      if (!pieces.has(key)) {
        pieces.set(key, {
          key, source: seg.source, file: seg.source.file, original: seg.value, value: seg.value,
          places: [], undo: [], redo: [], last: null,
          locked: locked.get(base) || (key !== base ? READ_TWO_WAYS : null),
        });
      }
      pieces.get(key).places.push({ part, index });
    }
    return pieces;
  }

  /**
   * The piece shown at one place of a call (its own reading when the literal reads two ways).
   * @param {Map<string, object>|null} pieces  from piecesOf
   * @param {object} seg
   * @param {number} part
   * @param {number} index
   * @returns {object|null}
   */
  function pieceAt(pieces, seg, part, index) {
    if (!pieces || !seg || seg.type !== 'text' || !seg.source) return null;
    const base = pieceKey(seg.source);
    for (let n = 1; ; n++) {
      const piece = pieces.get(n === 1 ? base : `${base}#${n}`);
      if (!piece) return null;
      if (piece.places.some((p) => p.part === part && p.index === index)) return piece;
    }
  }

  /**
   * The text one place of a piece shows: the piece's (possibly edited) value, or, when the piece
   * is locked, the segment's own reading.
   * @param {object|null} piece
   * @param {object} seg
   * @returns {string}
   */
  function shownValue(piece, seg) {
    return piece && !piece.locked ? piece.value : seg.value;
  }

  /**
   * The pieces whose value differs from the file.
   * @param {Map<string, object>|null} pieces
   * @returns {object[]}
   */
  function dirtyPieces(pieces) {
    return pieces ? [...pieces.values()].filter((p) => p.value !== p.original) : [];
  }

  /**
   * The rc.saveEdits batches for the dirty pieces: one per file, with the file's scanned hash.
   * The hash is always the scan's (never one read later), so a file changed after the scan is
   * refused instead of overwritten. A file the scan has no hash for gets null (not saved).
   * @param {object[]} dirty
   * @param {object} inv
   * @returns {Array<{file: string, sha: string|null, edits: Array<{source: object, newValue: string}>}>}
   */
  function saveBatches(dirty, inv) {
    const byFile = new Map();
    for (const p of dirty) {
      if (!byFile.has(p.file)) byFile.set(p.file, []);
      byFile.get(p.file).push({ source: p.source, newValue: p.value });
    }
    return [...byFile.entries()].map(([file, edits]) => ({ file, sha: scannedSha(inv, file), edits }));
  }

  /**
   * Carries unsaved values over to a newly scanned inventory. A piece is kept only when the
   * same place in the same call still holds exactly the text the edit started from.
   * @param {object[]} dirty
   * @param {object} call  the call in the new inventory (or null)
   * @returns {{kept: Array<{key: string, value: string}>, dropped: number}}
   */
  function carryOver(dirty, call) {
    const kept = [];
    let dropped = 0;
    for (const p of dirty) {
      const place = p.places[0];
      const part = call && call.prompt && call.prompt.parts[place.part];
      const seg = part && part.segments[place.index];
      if (seg && seg.type === 'text' && seg.editable && seg.value === p.original && !p.locked) kept.push({ key: pieceKey(seg.source), value: p.value });
      else dropped++;
    }
    return { kept, dropped };
  }

  /**
   * Where two versions of a text stop differing, as an index into the second one (where the
   * caret goes after an undo or redo).
   * @param {string} a
   * @param {string} b
   * @returns {number}
   */
  function changeEnd(a, b) {
    if (a === b) return b.length;
    let suf = 0;
    while (suf < a.length && suf < b.length && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
    let pre = 0;
    while (pre < a.length - suf && pre < b.length - suf && a[pre] === b[pre]) pre++;
    return Math.max(pre, b.length - suf);
  }

  /**
   * Whether an edit continues the previous one, so undo takes them back together (typing a
   * word, holding Backspace).
   * @param {{kind: string, at: number, caret: number}|null} last
   * @param {string} kind
   * @param {number} start
   * @param {number} end
   * @param {number} now
   * @returns {boolean}
   */
  function continuesTyping(last, kind, start, end, now) {
    if (!last || last.kind !== kind || now - last.at > 1200) return false;
    if (kind === 'insertText') return start === end && start === last.caret;
    if (kind === 'deleteContentBackward') return end === last.caret;
    if (kind === 'deleteContentForward') return start === last.caret;
    return false;
  }

  /**
   * The range a collapsed-caret deletion removes when the browser gives no target range.
   * @param {string} inputType
   * @param {string} value
   * @param {number} caret
   * @returns {{start: number, end: number}}
   */
  function deletionRange(inputType, value, caret) {
    const back = /Backward$/.test(inputType);
    if (/^deleteContent/.test(inputType)) {
      if (back) return { start: caret > 0 ? caret - (caret > 1 && isPairAt(value, caret - 2) ? 2 : 1) : 0, end: caret };
      return { start: caret, end: caret < value.length ? caret + (isPairAt(value, caret) ? 2 : 1) : caret };
    }
    if (/^deleteWord/.test(inputType)) {
      if (back) {
        let i = caret;
        while (i > 0 && /\s/.test(value[i - 1])) i--;
        while (i > 0 && !/\s/.test(value[i - 1])) i--;
        return { start: i, end: caret };
      }
      let j = caret;
      while (j < value.length && /\s/.test(value[j])) j++;
      while (j < value.length && !/\s/.test(value[j])) j++;
      return { start: caret, end: j };
    }
    if (/Line/.test(inputType)) {
      if (back) return { start: value.lastIndexOf('\n', caret - 1) + 1, end: caret };
      const nl = value.indexOf('\n', caret);
      return { start: caret, end: nl < 0 ? value.length : nl };
    }
    return { start: caret, end: caret };
  }

  /**
   * The plain text an input event inserts, or null when it inserts nothing (deletions and
   * formatting). Line breaks become LF.
   * @param {string} inputType
   * @param {string|null} data
   * @param {string|null} transferText
   * @returns {string|null}
   */
  function insertedText(inputType, data, transferText) {
    switch (inputType) {
      case 'insertText':
      case 'insertReplacementText':
        return normaliseNewlines(data != null ? data : transferText || '');
      case 'insertLineBreak':
      case 'insertParagraph':
        return '\n';
      case 'insertFromPaste':
      case 'insertFromPasteAsQuotation':
      case 'insertFromDrop':
      case 'insertFromYank':
        return normaliseNewlines(transferText != null ? transferText : data || '');
      default:
        return null;
    }
  }

  /**
   * Whether a piece is nothing but whitespace with a line break in it (a join separator, say).
   * Such a piece would be invisible in the document, so it gets a faint ↵ marker.
   * @param {string} value
   * @returns {boolean}
   */
  function isLineBreakOnly(value) {
    return /^\s+$/.test(value) && /[\n\r]/.test(value);
  }

  /**
   * CRLF and lone CR become LF (prompt values use LF; the save writes the file's own newline).
   * @param {string} text
   * @returns {string}
   */
  function normaliseNewlines(text) {
    return String(text).replace(/\r\n?/g, '\n');
  }

  /**
   * What Settings says about the API key, from rc.getSettings() (which never includes the key).
   * @param {{hasKey?: boolean, keySource?: string|null, keyProblem?: string}} s
   * @returns {{tone: string, text: string}}
   */
  function keyWords(s) {
    if (s.keyProblem && !s.hasKey) return { tone: 'bad', text: s.keyProblem };
    if (s.keySource === 'env') return { tone: 'ok', text: 'Using the key from the ANTHROPIC_API_KEY environment variable. Save one here to keep it.' };
    if (s.keySource === 'session') return { tone: 'bad', text: s.keyProblem || 'The key is kept only until Iris closes.' };
    if (s.hasKey) return { tone: 'ok', text: 'A key is saved, encrypted on this computer. It is only used to ask Claude to read your code.' };
    return { tone: '', text: 'No key yet. Without one, prompts are read by the scanner only and marked “Not checked yet”.' };
  }

  /**
   * A plain message for a failed save.
   * @param {string} file
   * @param {{code?: string, message?: string}} res
   * @returns {string}
   */
  function saveErrorText(file, res) {
    const code = res && res.code;
    const message = res && res.message ? String(res.message).trim() : '';
    const detail = message ? ` (${message.replace(/\.$/, '')})` : '';
    if (code === 'FILE_CHANGED') return `${file} changed since the scan. Scan again, then make your edit. Nothing was written.`;
    if (code === 'CANNOT_ENCODE') return `This text can’t be written into that string in ${file} exactly${detail}. Nothing was written.`;
    if (code === 'VERIFY_FAILED') return `The change to ${file} didn’t check out before writing${detail}, so nothing was written.`;
    if (code === 'SAVE_UNKNOWN') return message || `Saving ${file} stopped unexpectedly, so the file may or may not have changed. Scan again to check it.`;
    const sentence = message ? `: ${/[.!?]$/.test(message) ? message : message + '.'}` : '.';
    return `Couldn’t save ${file}${sentence} Nothing was written.`;
  }

  /**
   * Whether a failed save is best followed by a fresh scan (the scan the save relied on is gone
   * or out of date). The unsaved text is kept and carried over where it still applies.
   * @param {{code?: string}} res
   * @returns {boolean}
   */
  function saveNeedsRescan(res) {
    return ['FILE_CHANGED', 'SAVE_UNKNOWN', 'NOT_SCANNED', 'UNKNOWN_SOURCE', 'STALE'].includes(res && res.code);
  }

  /**
   * Joins file names in plain English: "a", "a and b", "a, b and c".
   * @param {string[]} items
   * @returns {string}
   */
  function joinWords(items) {
    if (items.length <= 1) return items.join('');
    return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
  }

  /**
   * "2 minutes ago" style words for a time (ISO string or milliseconds); '' when unknown.
   * @param {string|number} when
   * @param {number} [now]
   * @returns {string}
   */
  function timeAgo(when, now = Date.now()) {
    const t = typeof when === 'number' ? when : Date.parse(when);
    if (!Number.isFinite(t)) return '';
    const s = Math.max(0, Math.round((now - t) / 1000));
    if (s < 60) return 'just now';
    const m = Math.round(s / 60);
    if (m < 60) return `${plural(m, 'minute')} ago`;
    const h = Math.round(m / 60);
    if (h < 24) return `${plural(h, 'hour')} ago`;
    const d = Math.round(h / 24);
    return d < 31 ? `${plural(d, 'day')} ago` : new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  const helpers = {
    ROLE_LABELS, HINT_BLOCKED, HINT_IDLE, NO_KEY_TEXT,
    plural, formatCount, roleLabel, providerName, apiWords, issueTitle, issueDetail, issueIndexOf, basename, dirname, projectName,
    progressText, progressFraction, verifyState, statusOf, statusWord, segmentsOf, statusLines, unresolvedWords,
    computeStats, summaryItems, passesFilter, callMatches, groupByFolder, scannedSha,
    mergeVerifyResult, markPending, settlePending, recheckAfterSave, describePiece,
    utf8Len, columnToIndex, indexToColumn, makeView, viewByte, indexOfByte, posOfByte, walkBytes, mapRef, literalEdges,
    lineRanges, paintLine, markOf, viaNames, viaWords, viaRegionWords, codeRegions, regionLabel,
    diffSeq, charDiff, lineDiff, previewEncode,
    normalizeRole, rolesMatch, normExpr, scannerReading, claudeReading, pairReadings, valuesMatch, partProblem,
    readingsAgree, compareParts, differenceWords,
    pieceKey, lockedPieces, piecesOf, pieceAt, shownValue, textFileHashes, dirtyPieces, saveBatches, carryOver, changeEnd, continuesTyping, deletionRange,
    insertedText, isLineBreakOnly, normaliseNewlines, keyWords, saveErrorText, saveNeedsRescan, joinWords, timeAgo,
  };

  /**
   * Where an issue is in a list: the same object, else the same file, line, kind and message.
   * @param {object[]} list
   * @param {object} issue
   * @returns {number}
   */
  function issueIndexOf(list, issue) {
    const same = list.indexOf(issue);
    if (same >= 0 || !issue) return same;
    return list.findIndex((i) => i.file === issue.file && i.line === issue.line && i.kind === issue.kind && i.message === issue.message);
  }

  if (typeof module === 'object' && module.exports) module.exports = helpers;
  else root.RCLogic = helpers;
})(typeof globalThis === 'object' ? globalThis : this);
