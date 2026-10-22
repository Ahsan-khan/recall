'use strict';

/**
 * Prompt slot shapes (SPEC section 3, catalog SHAPES): how one slot value becomes prompt parts.
 *   text             one string expression
 *   text-or-blocks   a string, or a list of content blocks (non-text blocks become placeholders)
 *   messages         a list of { role, content }, LangChain [role, text] pairs, or message classes
 *   text-or-parts    Gemini contents / parts
 *   text-or-messages a string (one part), or a list of messages
 *   text-or-list     a string (one part), or a list of strings (one part per item)
 * Parts are internal here: { slot, role, segs }. Whole lists the scanner cannot read keep the
 * catalog role "*" (corpus convention).
 */

const { ts } = require('./parse');
const strings = require('./strings');
const { unwrap, textOf, depsOf, isStringValue } = require('./resolve');
const R = require('./reasons');

const DEFAULT_BLOCK_TYPES = {
  text: ['text', 'input_text', 'output_text'], image: ['image', 'image_url', 'input_image'],
  file: ['document', 'file', 'input_file'], audio: ['audio', 'input_audio'],
  toolResult: ['tool_result', 'function_call_output', 'tool'], toolUse: ['tool_use', 'function_call'],
};
const BLOCK_LABEL_OF_GROUP = { image: 'image', file: 'file', audio: 'audio', toolResult: 'tool result', toolUse: 'tool use' };
const EXTRA_BLOCK_LABELS = { 'tool-result': 'tool result', 'tool-call': 'tool use', thinking: 'thinking', redacted_thinking: 'thinking', reasoning: 'thinking' };
const DEFAULT_ROLE_ALIASES = { human: 'user', ai: 'assistant', model: 'assistant' };
const MESSAGE_CLASS_ROLES = {
  SystemMessage: 'system', HumanMessage: 'user', AIMessage: 'assistant', ToolMessage: 'tool', FunctionMessage: 'function',
  SystemMessageChunk: 'system', HumanMessageChunk: 'user', AIMessageChunk: 'assistant',
};
const TEMPLATE_CLASS_ROLES = {
  SystemMessagePromptTemplate: 'system', HumanMessagePromptTemplate: 'user', AIMessagePromptTemplate: 'assistant',
};
const TUPLE_ROLES = new Set(['system', 'human', 'user', 'ai', 'assistant', 'developer', 'placeholder', 'tool', 'function', 'model']);

class Shapes {
  /**
   * @param {object} ev       an Evaluator
   * @param {object} catalog  for blockTypes and roleAliases
   */
  constructor(ev, catalog) {
    this.ev = ev;
    this.blockLabels = blockLabels((catalog && catalog.blockTypes) || DEFAULT_BLOCK_TYPES);
    this.textBlocks = new Set(((catalog && catalog.blockTypes) || DEFAULT_BLOCK_TYPES).text || ['text']);
    this.roleAliases = { ...DEFAULT_ROLE_ALIASES, ...((catalog && catalog.roleAliases) || {}) };
    this.consumed = new Set();
  }

  /**
   * A role as the model receives it (human → user, ai → assistant...).
   * @param {string} role
   * @returns {string}
   */
  role(role) {
    return Object.prototype.hasOwnProperty.call(this.roleAliases, role) ? this.roleAliases[role] : role;
  }

  /**
   * The parts one located slot value gives.
   * @param {{v: object, node: object, ctx: object}} at  the slot's value and the expression it came from
   * @param {object} slot   the catalog slot
   * @param {string} label  the slot path for PromptPart.slot
   * @param {{templateFormat?: string|null, roleFromArg?: string|null}} [opts]
   * @returns {Array<{slot: string, role: string, segs: object[]}>}
   */
  parts(at, slot, label, opts = {}) {
    const { v, node, ctx } = at;
    const fixed = slot.role && slot.role !== '*' ? slot.role : null;
    const role = opts.roleFromArg || fixed || '*';
    // catalog: textRole is the role of plain text where messages are allowed; 'user' unless said
    const textRole = opts.roleFromArg || fixed || slot.textRole || 'user';
    if (v.k === 'undef' || v.k === 'missing' || v.k === 'null') return [];
    if (slot.remoteReason) return [{ slot: label, role, segs: [dynamicSeg(node, ctx, slot.remoteReason, depsOf(v))] }];
    const vars = templateVars(slot, opts);
    if (vars === 'dynamic') return [{ slot: label, role, segs: [dynamicSeg(node, ctx, 'a template whose format is known only at runtime', [])] }];
    const isList = v.k === 'arr';
    switch (slot.shape) {
      case 'messages':
        return this.messageParts(at, label, slot, vars);
      case 'text-or-messages':
        if (isList || v.k === 'pkgInst' || this.langchainMessage(node, ctx)) return this.messageParts(at, label, slot, vars);
        return [this.withVars({ slot: label, role: textRole, segs: this.ev.toSegments(v, node, ctx, 'top') }, vars)];
      case 'text-or-blocks':
        return [this.withVars({ slot: label, role: role === '*' ? 'unknown' : role, segs: this.blockSegs(v, node, ctx) }, vars)];
      case 'text-or-parts':
        return this.geminiParts(at, label, textRole, vars);
      case 'text-or-list':
        if (isList) return this.listParts(at, label, role === '*' ? textRole : role, vars);
        return [this.withVars({ slot: label, role: role === '*' ? textRole : role, segs: this.ev.toSegments(v, node, ctx, 'top') }, vars)];
      default:
        if (isList) return [{ slot: label, role: role === '*' ? textRole : role, segs: [dynamicSeg(node, ctx, 'a list, not text', depsOf(v))] }];
        return [this.withVars({ slot: label, role: role === '*' ? textRole : role, segs: this.ev.toSegments(v, node, ctx, 'top') }, vars)];
    }
  }

  /**
   * Splits a part's text segments at template variables when the slot is a framework template.
   * @param {{slot: string, role: string, segs: object[]}} part
   * @param {string|null} vars  'f-string' | 'mustache' | null
   * @returns {{slot: string, role: string, segs: object[]}}
   */
  withVars(part, vars) {
    if (!vars) return part;
    // the template engine reads the pieces joined: check the whole text first (as Python does)
    const problem = part.segs.length ? wholeTemplateProblem(part.segs, vars) : null;
    if (problem) return { ...part, segs: [templateDynamic(part.segs, problem)] };
    return { ...part, segs: part.segs.flatMap((s) => (s.type === 'text' ? splitTemplateVars(s, vars) : [s])) };
  }

  /**
   * text-or-list: one part per string in a list literal.
   * @param {{v: object, node: object, ctx: object}} at
   * @param {string} label
   * @param {string} role
   * @param {string|null} vars
   * @returns {Array<object>}
   */
  listParts(at, label, role, vars) {
    const items = this.ev.arrayItems(at.v, at.ctx);
    if (items.dynamic) return [{ slot: label, role: '*', segs: [dynamicSeg(at.node, at.ctx, items.dynamic, depsOf(at.v))] }];
    return items.list.map((it, i) => {
      const slot = `${label}[${i}]`;
      if (it.dyn) return { slot, role, segs: [this.itemDynamic(it, at)] };
      const v = it.value || this.ev.evaluate(it.node, this.ev.deeper(it.ctx));
      return this.withVars({ slot, role, segs: this.ev.toSegments(v, it.node, it.ctx, 'top') }, vars);
    });
  }

  /**
   * A dynamic segment (or a placeholder, for ...param) for an array item the scanner cannot read.
   * @param {object} it
   * @param {{node: object, ctx: object}} at
   * @returns {object}
   */
  itemDynamic(it, at) {
    const ctx = it.ctx || at.ctx;
    if (it.spreadOf && it.spreadOf.k === 'param') return this.ev.toSegments(it.spreadOf, it.node.expression || it.node, ctx, 'top')[0];
    return dynamicSeg(it.node || at.node, ctx, it.dyn, it.spreadOf ? depsOf(it.spreadOf) : []);
  }

  /**
   * A string, or a list of content blocks: text blocks are text; other blocks a placeholder
   * whose expr is the block's source text (corpus convention, as in Python).
   * @param {object} v
   * @param {import('typescript').Node} node
   * @param {object} ctx
   * @returns {object[]}
   */
  blockSegs(v, node, ctx) {
    if (v.k !== 'arr') return this.ev.toSegments(v, node, ctx, 'top');
    const items = this.ev.arrayItems(v, ctx);
    if (items.dynamic) return [dynamicSeg(node, ctx, items.dynamic, depsOf(v))];
    const segs = [];
    for (const item of items.list) {
      if (item.dyn) { segs.push(this.itemDynamic(item, { node, ctx })); continue; }
      const iv = item.value || this.ev.evaluate(item.node, this.ev.deeper(item.ctx));
      segs.push(...this.blockSeg(iv, item.node, item.ctx || ctx));
    }
    return segs;
  }

  /**
   * One content block.
   * @param {object} v
   * @param {import('typescript').Node} node
   * @param {object} ctx
   * @returns {object[]}
   */
  blockSeg(v, node, ctx) {
    if (v.k !== 'obj') return this.ev.toSegments(v, node, ctx, 'top');
    const typeV = this.ev.getMember(v, 'type', node, ctx);
    const type = textOf(typeV);
    if (type === null && typeV.k !== 'missing') return [dynamicSeg(node, ctx, 'a content block whose type is known only at runtime', depsOf(typeV))];
    if (type === null || this.textBlocks.has(type)) {
      const t = this.ev.getMember(v, 'text', node, ctx);
      if (t.k === 'missing') return [type === null ? dynamicSeg(node, ctx, 'a content block Recall cannot read', []) : dynamicSeg(node, ctx, 'a text block built at runtime', [])];
      const tnode = memberNode(v, 'text');
      return this.ev.toSegments(t, tnode || node, tnode ? v.ctx : ctx, 'top');
    }
    const label = this.blockLabels[type] || EXTRA_BLOCK_LABELS[type] || type.replace(/[_-]+/g, ' ');
    return [placeholderSeg(node, ctx, label, 'concat')];
  }

  /**
   * A list of messages: one part per item, in order. A list the scanner cannot read is one
   * dynamic part with the catalog role "*".
   * @param {{v: object, node: object, ctx: object}} at
   * @param {string} label
   * @param {object} slot
   * @param {string|null} vars
   * @returns {Array<object>}
   */
  messageParts(at, label, slot, vars) {
    const { v, node, ctx } = at;
    if (v.k === 'param') return [{ slot: label, role: '*', segs: this.ev.toSegments(v, node, ctx, 'top') }];
    if (v.k === 'obj' || v.k === 'pkgInst' || this.langchainMessage(node, ctx)) {
      // one message where a list is expected (llm.invoke(new HumanMessage(...)))
      return [this.messagePart({ node, ctx, value: v }, label, slot, vars, ctx)];
    }
    if (isStringValue(v)) return [this.withVars({ slot: label, role: 'user', segs: this.ev.toSegments(v, node, ctx, 'top') }, vars)];
    if (v.k !== 'arr') return [{ slot: label, role: '*', segs: this.ev.toSegments(v, node, ctx, 'top') }];
    const items = this.ev.arrayItems(v, ctx);
    if (items.dynamic) return [{ slot: label, role: '*', segs: [dynamicSeg(node, ctx, items.dynamic, depsOf(v))] }];
    const parts = [];
    items.list.forEach((item, i) => {
      const at2 = `${label}[${i}]`;
      if (item.dyn) { parts.push({ slot: at2, role: '*', segs: [this.itemDynamic(item, at)] }); return; }
      parts.push(this.messagePart(item, at2, slot, vars, ctx));
    });
    return parts;
  }

  /**
   * One message item.
   * @param {{node: object, ctx: object, value?: object}} item
   * @param {string} at
   * @param {object} slot
   * @param {string|null} vars
   * @param {object} ctx
   * @returns {object}
   */
  messagePart(item, at, slot, vars, ctx) {
    const ictx = item.ctx || ctx;
    const lc = this.langchainMessage(item.node, ictx);
    if (lc) {
      if (lc.placeholder) return { slot: at, role: '*', segs: [dynamicSeg(lc.node, lc.ctx, 'messages filled in at runtime', [])] };
      const v = lc.contentNode ? this.ev.evaluate(lc.contentNode, this.ev.deeper(lc.ctx)) : { k: 'undef' };
      const segs = lc.contentNode && v.k !== 'undef' ? this.blockSegs(v, lc.contentNode, lc.ctx) : [];
      const part = { slot: `${at}.content`, role: lc.role, segs };
      return lc.template ? this.withVars(part, vars || 'f-string') : part;
    }
    const v = item.value || this.ev.evaluate(item.node, this.ev.deeper(ictx));
    if (v.k === 'arr') {
      const tuple = this.tupleOf(v, ictx);
      if (tuple) {
        if (tuple.role === null) return { slot: at, role: '*', segs: [dynamicSeg(item.node, ictx, 'a message whose role is known only at runtime', [])] };
        if (tuple.role === 'placeholder') return { slot: at, role: '*', segs: [dynamicSeg(item.node, ictx, 'messages filled in at runtime', [])] };
        const part = { slot: `${at}.content`, role: tuple.role, segs: this.blockSegs(tuple.content, tuple.node, tuple.ctx) };
        return slot.templateVars ? this.withVars(part, vars) : part;
      }
    }
    if (v.k === 'obj') {
      const roleV = this.ev.getMember(v, 'role', item.node, ictx);
      let role = roleV.k === 'missing' ? null : textOf(roleV);
      if (role === null && roleV.k !== 'missing') return { slot: at, role: '*', segs: [dynamicSeg(item.node, ictx, 'a message whose role is known only at runtime', depsOf(roleV))] };
      let key = 'content';
      if (this.ev.getMember(v, 'content', item.node, ictx).k === 'missing') {
        if (this.ev.getMember(v, 'parts', item.node, ictx).k !== 'missing') key = 'parts';
        else if (this.ev.getMember(v, 'output', item.node, ictx).k !== 'missing') { key = 'output'; role = role || 'tool'; }
      }
      role = this.role(role || (key === 'parts' ? 'user' : 'unknown'));
      const cv = this.ev.getMember(v, key, item.node, ictx);
      const cnode = memberNode(v, key);
      const cctx = cnode ? v.ctx : ictx;
      let segs = [];
      if (cv.k !== 'missing' && cv.k !== 'undef') {
        segs = key === 'parts' ? this.geminiPartList(cv, cnode || item.node, cctx) : this.blockSegs(cv, cnode || item.node, cctx);
      }
      const part = { slot: `${at}.${key}`, role, segs };
      return slot.templateVars ? this.withVars(part, vars) : part;
    }
    if (isStringValue(v)) {
      // LangChain reads a plain string in a message list as a user message template
      return this.withVars({ slot: `${at}.content`, role: 'user', segs: this.ev.toSegments(v, item.node, ictx, 'top') }, slot.templateVars ? vars : null);
    }
    return { slot: at, role: '*', segs: this.ev.toSegments(v, item.node, ictx, 'top') };
  }

  /**
   * A LangChain [role, content] pair, or null.
   * @param {object} v  an array value
   * @param {object} ctx
   * @returns {{role: string|null, content: object, node: object, ctx: object}|null}
   */
  tupleOf(v, ctx) {
    const els = this.ev.arrayItems(v, ctx);
    if (els.dynamic || els.list.length !== 2 || els.list.some((e) => e.dyn)) return null;
    const [r, c] = els.list;
    const rv = r.value || this.ev.evaluate(r.node, this.ev.deeper(r.ctx));
    const roleText = textOf(rv);
    if (roleText !== null && !TUPLE_ROLES.has(roleText)) return null;
    if (roleText === null && rv.k !== 'unknown' && rv.k !== 'param') return null;
    const cv = c.value || this.ev.evaluate(c.node, this.ev.deeper(c.ctx));
    return { role: roleText === null ? null : this.role(roleText), content: cv, node: c.node, ctx: c.ctx };
  }

  /**
   * LangChain message classes and message prompt templates (records the node as consumed):
   *   new SystemMessage("...") / new HumanMessage({ content: "..." }) / new ChatMessage({ role, content })
   *   SystemMessagePromptTemplate.fromTemplate("...") / new MessagesPlaceholder("history")
   * @param {import('typescript').Node|null} node
   * @param {object} ctx
   * @returns {object|null}
   */
  langchainMessage(node, ctx) {
    if (!node) return null;
    let target = unwrap(node);
    let tctx = ctx;
    if (ts.isIdentifier(target)) {
      const init = this.ev.constInitializer(target, ctx);
      if (!init) return null;
      target = unwrap(init.node);
      tctx = init.ctx;
    }
    if (!(ts.isNewExpression(target) || ts.isCallExpression(target))) return null;
    const cv = this.ev.evaluate(target.expression, this.ev.deeper(tctx));
    if (cv.k !== 'pkg') return null;
    const p = cv.path.filter((x) => x !== 'default');
    const args = target.arguments || [];
    let found = null;
    if (ts.isNewExpression(target)) {
      const cls = p[p.length - 1];
      if (cls === 'MessagesPlaceholder') found = { placeholder: true, node: target, ctx: tctx };
      else if (MESSAGE_CLASS_ROLES[cls] || cls === 'ChatMessage') found = this.messageInstance(cls, args, target, tctx);
    } else if (p[p.length - 1] === 'fromTemplate' && TEMPLATE_CLASS_ROLES[p[p.length - 2]]) {
      found = { role: TEMPLATE_CLASS_ROLES[p[p.length - 2]], contentNode: args[0] || null, ctx: tctx, template: true };
    }
    if (found) this.consumed.add(target);
    return found;
  }

  /**
   * new SystemMessage(text | { content }) / new ChatMessage({ role, content }) / new ChatMessage(text, role).
   * @param {string} cls
   * @param {readonly object[]} args
   * @param {object} target
   * @param {object} tctx
   * @returns {object}
   */
  messageInstance(cls, args, target, tctx) {
    const a0 = args[0];
    if (!a0) return { role: MESSAGE_CLASS_ROLES[cls] || 'unknown', contentNode: null, ctx: tctx };
    const av = this.ev.evaluate(a0, this.ev.deeper(tctx));
    if (av.k === 'obj') {
      let role = MESSAGE_CLASS_ROLES[cls];
      if (cls === 'ChatMessage') role = this.role(textOf(this.ev.getMember(av, 'role', a0, tctx)) || 'unknown');
      return { role, contentNode: memberNode(av, 'content'), ctx: av.ctx };
    }
    if (cls === 'ChatMessage') {
      const r = args[1] ? textOf(this.ev.evaluate(args[1], this.ev.deeper(tctx))) : null;
      return { role: this.role(r || 'unknown'), contentNode: a0, ctx: tctx };
    }
    return { role: MESSAGE_CLASS_ROLES[cls], contentNode: a0, ctx: tctx };
  }

  /**
   * Gemini contents / a system instruction: a string, a Part, a Content, or a list of them.
   * Corpus convention: a list of Contents is one part per Content (slot <label>[i].parts).
   * @param {{v: object, node: object, ctx: object}} at
   * @param {string} label
   * @param {string} role  the role of plain text
   * @param {string|null} vars
   * @returns {Array<object>}
   */
  geminiParts(at, label, role, vars) {
    const { v, node, ctx } = at;
    if (v.k === 'obj') {
      if (this.ev.getMember(v, 'parts', node, ctx).k !== 'missing') return [this.geminiContent(v, node, ctx, label, role)];
      return [{ slot: label, role, segs: this.geminiPartSegs(v, node, ctx) }];
    }
    if (v.k !== 'arr') return [this.withVars({ slot: label, role, segs: this.ev.toSegments(v, node, ctx, 'top') }, vars)];
    const items = this.ev.arrayItems(v, ctx);
    if (items.dynamic) return [{ slot: label, role: '*', segs: [dynamicSeg(node, ctx, items.dynamic, depsOf(v))] }];
    const values = items.list.map((it) => (it.dyn ? null : (it.value || this.ev.evaluate(it.node, this.ev.deeper(it.ctx)))));
    const isContent = (x) => x && x.k === 'obj' && (this.ev.getMember(x, 'parts', x.node, x.ctx).k !== 'missing'
      || this.ev.getMember(x, 'role', x.node, x.ctx).k !== 'missing');
    if (values.length && values.every((x, i) => x === null || isContent(x)) && values.some(isContent)) {
      return items.list.map((it, i) => {
        const at2 = `${label}[${i}]`;
        if (it.dyn) return { slot: at2, role: '*', segs: [this.itemDynamic(it, at)] };
        return this.geminiContent(values[i], it.node, it.ctx || ctx, at2, 'user');
      });
    }
    const segs = [];
    items.list.forEach((it, i) => {
      if (it.dyn) { segs.push(this.itemDynamic(it, at)); return; }
      const x = values[i];
      segs.push(...(x.k === 'obj' ? this.geminiPartSegs(x, it.node, it.ctx || ctx) : this.ev.toSegments(x, it.node, it.ctx || ctx, 'top')));
    });
    return [{ slot: label, role, segs }];
  }

  /**
   * One Content { role, parts } as a part (slot <at>.parts).
   * @param {object} v
   * @param {import('typescript').Node} node
   * @param {object} ctx
   * @param {string} at
   * @param {string} defaultRole
   * @returns {object}
   */
  geminiContent(v, node, ctx, at, defaultRole) {
    const roleV = this.ev.getMember(v, 'role', node, ctx);
    const roleText = roleV.k === 'missing' ? null : textOf(roleV);
    const role = roleV.k === 'missing' ? defaultRole : (roleText === null ? 'unknown' : this.role(roleText));
    const partsV = this.ev.getMember(v, 'parts', node, ctx);
    const pnode = memberNode(v, 'parts');
    if (partsV.k === 'missing') return { slot: `${at}.parts`, role, segs: [] };
    return { slot: `${at}.parts`, role, segs: this.geminiPartList(partsV, pnode || node, pnode ? v.ctx : ctx) };
  }

  /**
   * The segments of a parts list (or of one part).
   * @param {object} partsV
   * @param {import('typescript').Node} node
   * @param {object} ctx
   * @returns {object[]}
   */
  geminiPartList(partsV, node, ctx) {
    if (partsV.k === 'obj') return this.geminiPartSegs(partsV, node, ctx);
    if (partsV.k !== 'arr') return this.ev.toSegments(partsV, node, ctx, 'top');
    const items = this.ev.arrayItems(partsV, ctx);
    if (items.dynamic) return [dynamicSeg(node, ctx, items.dynamic, depsOf(partsV))];
    const segs = [];
    for (const it of items.list) {
      if (it.dyn) { segs.push(this.itemDynamic(it, { node, ctx })); continue; }
      const pv = it.value || this.ev.evaluate(it.node, this.ev.deeper(it.ctx));
      segs.push(...(pv.k === 'obj' ? this.geminiPartSegs(pv, it.node, it.ctx || ctx) : this.ev.toSegments(pv, it.node, it.ctx || ctx, 'top')));
    }
    return segs;
  }

  /**
   * A Gemini Part: { text } gives text; inlineData / fileData give a 'file' placeholder.
   * @param {object} v
   * @param {import('typescript').Node} node
   * @param {object} ctx
   * @returns {object[]}
   */
  geminiPartSegs(v, node, ctx) {
    const t = this.ev.getMember(v, 'text', node, ctx);
    if (t.k !== 'missing') {
      const tnode = memberNode(v, 'text');
      return this.ev.toSegments(t, tnode || node, tnode ? v.ctx : ctx, 'top');
    }
    if (this.ev.getMember(v, 'functionResponse', node, ctx).k !== 'missing') return [placeholderSeg(node, ctx, 'tool result', 'concat')];
    if (this.ev.getMember(v, 'functionCall', node, ctx).k !== 'missing') return [placeholderSeg(node, ctx, 'tool use', 'concat')];
    return [placeholderSeg(node, ctx, 'file', 'concat')];
  }
}

/**
 * type → label from the catalog's blockTypes groups.
 * @param {object} groups
 * @returns {Record<string, string>}
 */
function blockLabels(groups) {
  const out = {};
  for (const [group, types] of Object.entries(groups)) {
    if (!Array.isArray(types) || !BLOCK_LABEL_OF_GROUP[group]) continue;
    for (const t of types) out[t] = BLOCK_LABEL_OF_GROUP[group];
  }
  return out;
}

/**
 * The template-variable syntax for a slot: 'f-string', 'mustache', null (not a template),
 * 'unverified' (rules not checked for the package), 'unsupported' (jinja), or 'dynamic' (the format is chosen at runtime).
 * @param {object} slot
 * @param {{templateFormat?: string|null|undefined}} opts  undefined: no format argument; null: unknown
 * @returns {string|null}
 */
function templateVars(slot, opts) {
  if (!slot.templateVars) return null;
  if (opts.templateFormat === null) return 'dynamic';
  const fmt = opts.templateFormat;
  if (fmt === 'mustache') return 'mustache';
  if (fmt && fmt !== 'f-string') return 'unsupported';
  if (fmt === 'f-string') return 'f-string';
  if (slot.templateVars === 'mustache') return 'mustache';
  if (slot.templateVars === 'jinja' || slot.templateVars === 'jinja2') return 'unsupported';
  // the @google/adk and LlamaIndex.TS template rules are not verified (catalog.js): not guessed
  if (slot.templateVars === 'adk' || slot.templateVars === 'safe-format') return 'unverified';
  return 'f-string';
}

/**
 * The initializer node of an object literal member (for exact source ranges).
 * @param {object} v  an obj value
 * @param {string} key
 * @returns {import('typescript').Node|null}
 */
function memberNode(v, key) {
  if (!v || v.k !== 'obj') return null;
  let found = null;
  for (const prop of v.node.properties) {
    if (ts.isSpreadAssignment(prop)) { found = null; continue; }
    const name = prop.name && (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name) || ts.isNumericLiteral(prop.name)) ? prop.name.text : null;
    if (name !== key) continue;
    if (ts.isPropertyAssignment(prop)) found = prop.initializer;
    else if (ts.isShorthandPropertyAssignment(prop)) found = prop.name;
    else found = null;
  }
  return found;
}

/**
 * @param {import('typescript').Node} node
 * @param {object} ctx
 * @param {string} reason
 * @param {Array} deps
 * @returns {object}
 */
function dynamicSeg(node, ctx, reason, deps) {
  return { type: 'dynamic', expr: node.getText(ctx.fi.sf), reason, fi: ctx.fi, start: node.getStart(ctx.fi.sf), end: node.getEnd(), deps: deps || [] };
}

/**
 * @param {import('typescript').Node} node
 * @param {object} ctx
 * @param {string} label
 * @param {string} origin
 * @returns {object}
 */
function placeholderSeg(node, ctx, label, origin) {
  return { type: 'placeholder', expr: node.getText(ctx.fi.sf), label, origin, fi: ctx.fi, start: node.getStart(ctx.fi.sf), end: node.getEnd(), deps: [] };
}

/**
 * Splits one text segment at framework template variables, the way LangChain's parseFString
 * (f-string) or mustache reads them. Text between variables keeps an exact literal sub-range
 * when the segment maps back to its source; the variables become 'template-var' placeholders.
 * @param {object} seg  a text segment
 * @param {'f-string'|'mustache'|'unsupported'} format
 * @returns {object[]}
 */
function splitTemplateVars(seg, format) {
  const v = seg.value;
  if (format === 'unverified' && !parseSimpleBraces(v)) {
    return [{ type: 'dynamic', expr: shortText(v), reason: UNVERIFIED_BRACES, fi: seg.fi, file: seg.file, start: seg.start, end: seg.end, deps: [] }];
  }
  if (format === 'unsupported') {
    if (!/[{}]/.test(v)) return [seg];
    return [{ type: 'dynamic', expr: shortText(v), reason: 'a template format Recall does not read yet', fi: seg.fi, file: seg.file, start: seg.start, end: seg.end, deps: [] }];
  }
  const nodes = parseTemplate(v, format);
  if (!nodes) {
    return [{ type: 'dynamic', expr: shortText(v), reason: 'text the template engine cannot read (a lone { or })', fi: seg.fi, file: seg.file, start: seg.start, end: seg.end, deps: [] }];
  }
  if (!nodes.some((n) => n.type === 'variable') && !/[{}]/.test(v)) return [withVarsStep(seg, format)];
  const out = [];
  for (const node of nodes) {
    if (node.type === 'variable') {
      out.push({ type: 'placeholder', expr: node.name, origin: 'template-var', fi: seg.fi, file: seg.file, start: seg.start, end: seg.end, deps: [],
        sub: subRange(seg, node.start, node.end) });
      continue;
    }
    out.push(textPiece(seg, node.start, node.end, node.text, format));
  }
  return out;
}

/**
 * Template text with no variable or brace yet is still template text: the 'vars' step is recorded
 * on its literal, so an edit that types a brace is written as {{ (f-string) or refused (mustache),
 * never read by the template as a new variable. Text files keep their exact bytes (no step).
 * @param {object} seg  a text segment
 * @param {'f-string'|'mustache'} format
 * @returns {object}
 */
function withVarsStep(seg, format) {
  if (!seg.lit || !seg.lit.js || seg.lit.kind === 'file') return seg;
  const lit = {
    ...seg.lit,
    js: { ...seg.lit.js, steps: (seg.lit.js.steps || []).concat([{ t: 'vars', format }]) },
    transforms: (seg.lit.transforms || []).concat(['template-vars']),
  };
  return { ...seg, lit };
}

/**
 * A short JSON form of a text, for the expr of a dynamic piece made from text.
 * @param {string} v
 * @returns {string}
 */
function shortText(v) {
  return JSON.stringify(v.length > 60 ? v.slice(0, 57) + '...' : v);
}

/**
 * The content sub-range of seg's literal for value[a, b) (UTF-16), or null.
 * @param {object} seg
 * @param {number} a
 * @param {number} b
 * @returns {{cs: number, ce: number}|null}
 */
function subRange(seg, a, b) {
  if (!seg.lit || seg.lit.kind === 'file' || !seg.map || (seg.lit.js.steps || []).length) return null;
  const decoded = { value: seg.value, map: seg.map };
  if (!strings.isBoundary(decoded, a) || !strings.isBoundary(decoded, b)) return null;
  return { cs: seg.lit.cs + seg.map[a], ce: seg.lit.cs + seg.map[b] };
}

/**
 * A text piece of a template between variables.
 * @param {object} seg
 * @param {number} a  value start
 * @param {number} b  value end
 * @param {string} text  the runtime text ({{ already turned into {)
 * @param {string} format
 * @returns {object}
 */
function textPiece(seg, a, b, text, format) {
  const sub = subRange(seg, a, b);
  if (!sub) {
    return { ...seg, value: text, lit: null, map: null, editable: false,
      readonlyReason: seg.readonlyReason || 'text between template variables that Recall cannot map back to the code' };
  }
  const lit = { ...seg.lit, cs: sub.cs, ce: sub.ce, js: { ...seg.lit.js, sub: true, steps: seg.lit.js.steps.concat([{ t: 'vars', format }]) },
    transforms: seg.lit.transforms.concat(['template-vars']) };
  return { ...seg, value: text, lit, map: null, editable: seg.editable };
}

/**
 * LangChain's parseFString (langchain-core prompts/template.ts), with value offsets. Adjacent
 * literal pieces are merged. Null when LangChain would throw (an unclosed { or a single }).
 * @param {string} template
 * @returns {Array<{type: 'literal'|'variable', text?: string, name?: string, start: number, end: number}>|null}
 */
function parseFString(template) {
  const chars = template.split('');
  const nodes = [];
  const nextBracket = (bracket, start) => {
    for (let i = start; i < chars.length; i += 1) if (bracket.includes(chars[i])) return i;
    return -1;
  };
  let lit = null;
  const pushLiteral = (text, s, e) => {
    if (lit && lit.end === s) { lit.text += text; lit.end = e; return; }
    lit = { type: 'literal', text, start: s, end: e };
    nodes.push(lit);
  };
  let i = 0;
  while (i < chars.length) {
    if (chars[i] === '{' && i + 1 < chars.length && chars[i + 1] === '{') { pushLiteral('{', i, i + 2); i += 2; continue; }
    if (chars[i] === '}' && i + 1 < chars.length && chars[i + 1] === '}') { pushLiteral('}', i, i + 2); i += 2; continue; }
    if (chars[i] === '{') {
      const j = nextBracket('}', i);
      if (j < 0) return null;
      nodes.push({ type: 'variable', name: chars.slice(i + 1, j).join(''), start: i, end: j + 1 });
      lit = null;
      i = j + 1;
      continue;
    }
    if (chars[i] === '}') return null;
    const next = nextBracket('{}', i);
    const end = next < 0 ? chars.length : next;
    pushLiteral(chars.slice(i, end).join(''), i, end);
    i = end;
  }
  return nodes;
}

/**
 * Mustache variables {{name}}. Sections, partials, comments and triple braces are not read: null.
 * @param {string} template
 * @returns {Array<object>|null}
 */
function parseMustache(template) {
  // as mustache.js tokenizes: a tag opens at "{{" and closes at the next "}}", whatever is between
  const nodes = [];
  let last = 0;
  for (;;) {
    const open = template.indexOf('{{', last);
    if (open < 0) break;
    if (template[open + 2] === '{') return null;   // {{{ }}}: unescaped output
    const close = template.indexOf('}}', open + 2);
    if (close < 0) return null;                    // mustache.js throws on an unclosed tag
    const name = template.slice(open + 2, close).trim();
    if (/^[#^/!>&=]/.test(name)) return null;
    if (open > last) nodes.push({ type: 'literal', text: template.slice(last, open), start: last, end: open });
    nodes.push({ type: 'variable', name, start: open, end: close + 2 });
    last = close + 2;
  }
  if (last < template.length) nodes.push({ type: 'literal', text: template.slice(last), start: last, end: template.length });
  return nodes;
}

/** The reason for braces in a template of a package whose brace rules are not verified. */
const UNVERIFIED_BRACES = 'braces this package may read in a way Recall has not checked';

/**
 * The template nodes of a text for a format ('f-string', 'mustache', 'unverified'), or null.
 * @param {string} text
 * @param {string} format
 * @returns {Array<object>|null}
 */
function parseTemplate(text, format) {
  if (format === 'f-string') return parseFString(text);
  if (format === 'unverified') return parseSimpleBraces(text);
  return parseMustache(text);
}

/**
 * Plain {name} variables, the one form every brace-template engine reads alike (Python's
 * str.format, Google ADK's state injection, LlamaIndex's formatters): null when the text holds
 * any other brace, which those engines read differently.
 * @param {string} text
 * @returns {Array<object>|null}
 */
function parseSimpleBraces(text) {
  const nodes = [];
  const re = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g;
  let last = 0;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (/[{}]/.test(text.slice(last, m.index))) return null;
    if (m.index > last) nodes.push({ type: 'literal', text: text.slice(last, m.index), start: last, end: m.index });
    nodes.push({ type: 'variable', name: m[1], start: m.index, end: m.index + m[0].length });
    last = m.index + m[0].length;
  }
  if (/[{}]/.test(text.slice(last))) return null;
  if (last < text.length) nodes.push({ type: 'literal', text: text.slice(last), start: last, end: text.length });
  return nodes;
}

/** Stands for a value filled in at runtime in a joined template text. */
const VALUE_MARK = '\u{FFFC}';

/**
 * Why a whole template part cannot be split piece by piece, or null. The template engine reads
 * the text of all the pieces joined: a variable (or an f-string {{ / }} escape) that runs from
 * one piece into another, text it cannot read, or a value filled in at runtime that could hold a
 * brace where braces matter (after it, for f-string; anywhere, for mustache) make the reading
 * depend on more than each piece.
 * @param {object[]} segs
 * @param {string} format
 * @returns {string|null}
 */
function wholeTemplateProblem(segs, format) {
  if (format !== 'f-string' && format !== 'mustache' && format !== 'unverified') return null;
  let joined = '';
  const owner = [];
  let firstValue = -1;
  let knownBraces = false;
  segs.forEach((s, k) => {
    if (s.type === 'text') {
      joined += s.value;
      for (let j = 0; j < s.value.length; j++) owner.push(k);
    } else if (typeof s.known === 'string') {
      // a ${} whose text is known: the template reads that text (it is not split at)
      joined += s.known;
      for (let j = 0; j < s.known.length; j++) owner.push(-2);
      if (/[{}]/.test(s.known)) knownBraces = true;
    } else {
      if (firstValue < 0) firstValue = joined.length;
      joined += VALUE_MARK;
      owner.push(-1);
    }
  });
  if (!/[{}]/.test(joined)) return null;
  if (knownBraces) return 'a value filled in here holds braces, which the template reads as part of a variable';
  const nodes = parseTemplate(joined, format);
  if (!nodes) return format === 'unverified' ? UNVERIFIED_BRACES : 'a template the template engine cannot read (a lone brace, or an unclosed or special tag)';
  const onePiece = (a, b) => owner[a] >= 0 && owner.slice(a, b).every((o) => o === owner[a]);
  for (const n of nodes) if (n.type === 'variable' && !onePiece(n.start, n.end)) return 'a template variable runs across several pieces of the prompt';
  if (format === 'f-string') {
    for (let i = 0; i < joined.length; i++) {
      if ((joined[i] === '{' || joined[i] === '}') && joined[i + 1] === joined[i]) {
        if (!onePiece(i, i + 2)) return 'a {{ or }} runs across several pieces of the prompt';
        i++;
      }
    }
  }
  if (firstValue >= 0) {
    const from = format === 'f-string' ? firstValue + 1 : 0;
    for (let i = from; i < joined.length; i++) {
      if (owner[i] >= 0 && (joined[i] === '{' || joined[i] === '}')) {
        return format === 'f-string'
          ? 'the braces after a value filled in at runtime would be read differently if that value held a brace'
          : 'the braces next to a value filled in at runtime would be read differently if that value held a brace';
      }
    }
  }
  return null;
}

/**
 * One dynamic piece for a template part that is read only as a whole. It keeps the parameters
 * the part depends on, so each caller of a wrapper can read it again with its own values.
 * @param {object[]} segs
 * @param {string} reason
 * @returns {object}
 */
function templateDynamic(segs, reason) {
  const first = segs[0];
  const text = segs.map((s) => (s.type === 'text' ? s.value : `\${${s.expr}}`)).join('');
  const same = segs.filter((s) => s.fi === first.fi);
  return {
    type: 'dynamic', expr: shortText(text), reason, fi: first.fi, file: first.file,
    start: Math.min(...same.map((s) => s.start)), end: Math.max(...same.map((s) => s.end)),
    deps: segs.flatMap((s) => s.deps || []),
  };
}

module.exports = { Shapes, parseFString, parseMustache, splitTemplateVars, memberNode, dynamicSeg, placeholderSeg, templateVars };
