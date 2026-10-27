'use strict';

// Catalog slots -> prompt parts (SPEC 3 shapes, catalog.js "Slot" contract). Parts hold Vals
// here; segments.js turns them into SPEC segments when the call site is finished.

const V = require('./values');
const { parseArgs, dyn } = require('./resolve');
const { labelForExpr, sourceRef } = require('./util');

const STAR = Symbol('each item');

const DEFAULT_BLOCK_TYPES = {
  text: ['text', 'input_text', 'output_text'],
  image: ['image', 'image_url', 'input_image'],
  file: ['document', 'file', 'input_file'],
  audio: ['audio', 'input_audio'],
  toolResult: ['tool_result', 'function_call_output', 'tool'],
  toolUse: ['tool_use', 'function_call'],
  untypedTextKey: 'text',
};
const DEFAULT_ROLE_ALIASES = { human: 'user', ai: 'assistant', model: 'assistant', chatbot: 'assistant' };
const BLOCK_LABELS = { image: 'image', file: 'file', audio: 'audio', toolResult: 'tool result', toolUse: 'tool use' };

/**
 * Splits a slot path: 'config.system_instruction' -> ['config', 'system_instruction'],
 * '0.messages' -> [0, 'messages'], 'questions[*].instructions' -> ['questions', STAR, 'instructions'].
 * @param {string|number} arg
 * @returns {Array<string|number|symbol>}
 */
function parsePath(arg) {
  if (typeof arg === 'number') return [arg];
  const steps = [];
  for (const part of String(arg).split('.')) {
    const star = part.endsWith('[*]');
    const name = star ? part.slice(0, -3) : part;
    if (name !== '') steps.push(/^\d+$/.test(name) ? Number(name) : name);
    if (star) steps.push(STAR);
  }
  return steps;
}

function slotLabel(arg) {
  return typeof arg === 'number' ? 'arg' + arg : String(arg);
}

class SlotReader {
  /**
   * @param {import('./resolve').Evaluator} ev
   * @param {object} [catalog]  the full catalog (role aliases, block types)
   */
  constructor(ev, catalog) {
    this.ev = ev;
    this.roleAliases = (catalog && catalog.roleAliases) || DEFAULT_ROLE_ALIASES;
    const bt = (catalog && catalog.blockTypes) || DEFAULT_BLOCK_TYPES;
    this.textBlocks = new Set(bt.text || DEFAULT_BLOCK_TYPES.text);
    this.untypedTextKey = bt.untypedTextKey || 'text';
    this.blockLabel = new Map();
    for (const [group, label] of Object.entries(BLOCK_LABELS)) {
      for (const t of bt[group] || DEFAULT_BLOCK_TYPES[group] || []) this.blockLabel.set(t, label);
    }
    this.consumed = new Set(); // call nodes read as a piece of another call's slot ("nestable")
  }

  mod(node) {
    return this.ev.mod(node);
  }

  srcOf(node) {
    return { mod: this.mod(node), start: node.startIndex, end: node.endIndex };
  }

  dynVal(node, reason) {
    return [V.dynAtom({ expr: node ? node.text : '', reason, src: this.srcOf(node) })];
  }

  /**
   * dynVal for a value computed from `from` that could not be read: it keeps the function
   * parameters `from` depends on, so the function stays a wrapper candidate (SPEC 5).
   * @param {object} node
   * @param {string} reason
   * @param {Array} from  the Val the unreadable value was computed from
   * @returns {Array}
   */
  dynValFrom(node, reason, from) {
    const params = V.paramsIn(from);
    const val = this.dynVal(node, reason);
    return params.length ? [{ ...val[0], params }] : val;
  }

  consume(av) {
    if (av && av.k === 'call' && av.node) {
      const mod = this.mod(av.node);
      this.consumed.add((mod ? mod.rel : '') + ':' + av.node.startIndex + ':' + av.node.endIndex);
    }
  }

  isConsumed(mod, node) {
    return this.consumed.has(mod.rel + ':' + node.startIndex + ':' + node.endIndex);
  }

  normalizeRole(role) {
    if (Object.prototype.hasOwnProperty.call(this.roleAliases, role)) return this.roleAliases[role];
    return role;
  }

  // -------------------------------------------------------------------------------------------
  // Finding a slot's value

  /**
   * One call argument by position or keyword, also through **dict splats.
   * @returns {{ av: object, node: object } | { absent: true } | { unknown: string, node: object }}
   */
  callArg(args, ctx, key, callNode) {
    if (typeof key === 'number') {
      for (let i = 0; i <= key && i < args.positional.length; i++) {
        if (args.positional[i] && args.positional[i].splat) return { unknown: 'may be passed through *' + args.positional[i].splat.text, node: args.positional[i].splat };
      }
      const n = args.positional[key];
      if (!n) return { absent: true };
      return { av: this.ev.expr(n, ctx), node: n, ctx };
    }
    const kw = args.keywords.get(key);
    if (kw) return { av: this.ev.expr(kw, ctx), node: kw, ctx };
    for (const s of args.kwSplats) {
      // Read this field independently: changing request['thinking'] does not change its
      // system/messages fields. The projection applies only to this exact expression node.
      const d = this.ev.expr(s, { ...ctx, dictRead: { nodeId: s.id, key } });
      if (d.k !== 'dict') return { unknown: 'may be passed through **' + s.text, node: s };
      const r = this.ev.findDictValue(d, { v: key }, ctx);
      if (r.unknown) return { unknown: 'may be passed through **' + s.text, node: s };
      if (r.entry) {
        return { av: r.entry.av || this.ev.expr(r.entry.valueNode, r.entry.ctx || r.dict.ctx), node: r.entry.valueNode || s };
      }
    }
    // f(*args): the catalog does not say whether a parameter is keyword-only, so a positional
    // splat may fill this one too
    const star = args.positional.find((p) => p && p.splat);
    if (star) return { unknown: 'may be passed through *' + star.splat.text, node: star.splat };
    return { absent: true };
  }

  /** One step into a value: a dict key, a constructor's keyword argument, an attribute. */
  /**
   * The object a JSON string is made from, for a path that reads a member of it (Bedrock's
   * `body=json.dumps({...})`): X for json.dumps(X), json.dumps(X).encode(...), or a local name
   * assigned one of those once before. Null for anything else.
   * @param {object} node
   * @param {object} ctx
   * @returns {{av: object, node: object, ctx: object}|null}
   */
  jsonObject(node, ctx) {
    let n = node;
    for (let i = 0; i < 4 && n; i++) {
      if (n.type === 'identifier') { n = this.ev.assignedNode(n); continue; }
      if (n.type === 'parenthesized_expression' && n.namedChildCount === 1) { n = n.namedChildren[0]; continue; }
      if (n.type === 'call') {
        const fn = n.childForFieldName('function');
        if (fn && fn.type === 'attribute' && fn.childForFieldName('attribute').text === 'encode') { n = fn.childForFieldName('object'); continue; }
      }
      break;
    }
    if (!n || n.type !== 'call') return null;
    const callee = this.ev.expr(n.childForFieldName('function'), ctx);
    if (callee.k !== 'ext' || callee.qual !== 'json.dumps') return null;
    const a = parseArgs(n.childForFieldName('arguments'));
    const arg = a.positional[0];
    if (!arg || arg.splat) return null;
    return { av: this.ev.expr(arg, ctx), node: arg, ctx };
  }

  step(cur, key) {
    if (cur.ctx && cur.node && cur.av && cur.av.k !== 'dict') {
      const json = this.jsonObject(cur.node, cur.ctx);
      if (json) cur = json;
    }
    const av = cur.av;
    switch (av.k) {
      case 'dict': {
        const r = this.ev.findDictValue(av, { v: key }, null);
        if (r.unknown) return { unknown: 'the dictionary is built at runtime', node: cur.node };
        if (r.missing) return { absent: true };
        const ectx = r.entry.ctx || r.dict.ctx;
        return { av: r.entry.av || this.ev.expr(r.entry.valueNode, ectx), node: r.entry.valueNode || cur.node, ctx: ectx };
      }
      case 'call': {
        this.consume(av);
        return this.callArg(av.args, av.ctx, key, av.node);
      }
      case 'instance':
      case 'self': return { av: this.ev.getAttr(av, String(key), cur.node, this.ev.rootCtx()), node: cur.node };
      case 'param': return { av: { ...av, path: av.path + '.' + String(key) }, node: cur.node };
      case 'dyn': return { unknown: av.reason, node: cur.node };
      // a member of a string built at runtime (a JSON body the scanner can't open)
      case 'concat': return { unknown: 'a JSON string built at runtime', node: cur.node };
      default: return { absent: true };
    }
  }

  /**
   * Every value a slot path names (several with [*]), each with its slot label.
   * @param {object} root  { kind: 'call', node, args, ctx } | { kind: 'dict', node, av, ctx } | { kind: 'http', node, args, ctx, body }
   * @param {string|number} arg
   * @returns {Array<{ label: string, av?: object, node?: object, absent?: true, unknown?: string }>}
   */
  slotValues(root, arg) {
    const steps = parsePath(arg);
    const label = slotLabel(arg);
    if (!steps.length) return [{ label, absent: true }];
    let first;
    const head = steps[0];
    if (root.kind === 'dict') first = this.step({ av: root.av, node: root.node }, head);
    else if (root.kind === 'http' && head === 'body') first = root.body;
    else first = this.callArg(root.args, root.ctx, head, root.node);
    return this.walk(first, steps.slice(1), label, typeof head === 'number' && typeof arg !== 'number' ? String(head) : null);
  }

  walk(cur, steps, label, prefix) {
    if (!cur || cur.absent || cur.unknown || !steps.length) return [{ label, ...(cur || { absent: true }) }];
    const [head, ...rest] = steps;
    if (head === STAR) {
      const av = cur.av;
      if (av.k !== 'list') return [{ label, ...(av.k === 'none' ? { absent: true } : { unknown: av.k === 'dyn' ? av.reason : 'a list built at runtime', node: cur.node }) }];
      const out = [];
      av.items.forEach((it, i) => {
        const itemLabel = label.replace('[*]', '[' + i + ']');
        if (it.dynItem || it.splat) { out.push({ label: itemLabel, unknown: it.dynItem || 'items added from a list built at runtime', node: it.node || it.splat || cur.node }); return; }
        const iv = it.av || this.ev.expr(it.node, it.ctx || av.ctx);
        out.push(...this.walk({ av: iv, node: it.node || cur.node }, rest, itemLabel, prefix));
      });
      return out;
    }
    return this.walk(this.step(cur, head), rest, label, prefix);
  }

  // -------------------------------------------------------------------------------------------
  // Slots

  /**
   * Reads one catalog slot into parts: [{ slot, role, val }].
   * @param {object} slot  catalog Slot
   * @param {object} root
   */
  readSlot(slot, root) {
    const parts = [];
    for (const v of this.slotValues(root, slot.arg)) {
      if (v.absent) continue;
      const roleWhenUnknown = slot.role || '*';
      if (v.unknown) { parts.push({ slot: v.label, role: roleWhenUnknown, val: this.dynVal(v.node, v.unknown), unknownAt: v.node, unknownWhy: v.unknown }); continue; }
      if (slot.remoteReason) { parts.push({ slot: v.label, role: roleWhenUnknown === '*' ? (slot.textRole || '*') : roleWhenUnknown, val: this.dynVal(v.node, slot.remoteReason) }); continue; }
      parts.push(...this.byShape(slot, v, root));
    }
    return parts;
  }

  /** The slot's fixed role, or the value of roleArg (single-message calls). */
  fixedRole(slot, root) {
    if (slot.roleArg) {
      const [r] = this.slotValues(root, slot.roleArg);
      if (r && (r.av || r.unknown)) return (r.av && this.roleOf(r.av)) || '*';
    }
    return slot.role && slot.role !== '*' ? slot.role : null;
  }

  byShape(slot, v, root) {
    const av = v.av;
    if (av.k === 'none') return [];
    const fixed = this.fixedRole(slot, root);
    switch (slot.shape) {
      case 'text-or-blocks': {
        const role = fixed || 'unknown';
        if (av.k === 'list') return [{ slot: v.label, role, val: this.blocksVal(av, v.node) }];
        return [{ slot: v.label, role, val: this.textVal(av, v.node, slot, root) }];
      }
      case 'messages':
        return this.messagesParts(av, v.node, v.label, slot, root);
      case 'text-or-messages': {
        if (av.k === 'list') return this.messagesParts(av, v.node, v.label, slot, root);
        if (av.k === 'dyn') return [{ slot: v.label, role: fixed || '*', val: this.ev.toVal(av, v.node, root.ctx) }];
        return [{ slot: v.label, role: fixed || slot.textRole || 'user', val: this.textVal(av, v.node, slot, root) }];
      }
      case 'text-or-parts':
        return this.geminiParts(av, v.node, v.label, fixed || slot.textRole || 'user', slot.role === '*' && !fixed, root);
      case 'text-or-list': {
        const role = fixed || 'unknown';
        if (av.k === 'list') {
          return av.items.map((it, i) => {
            const label = v.label + '[' + i + ']';
            if (it.dynItem || it.splat) return { slot: label, role, val: this.dynVal(it.node || it.splat || v.node, it.dynItem || 'items added from a list built at runtime') };
            const iv = it.av || this.ev.expr(it.node, it.ctx || av.ctx);
            return { slot: label, role, val: this.textVal(iv, it.node || v.node, slot, root) };
          });
        }
        return [{ slot: v.label, role, val: this.textVal(av, v.node, slot, root) }];
      }
      default:
        return [{ slot: v.label, role: fixed || 'unknown', val: this.textVal(av, v.node, slot, root) }];
    }
  }

  textVal(av, node, slot, root) {
    if (av.k === 'list') return this.dynVal(node, 'a list, not text');
    if (av.k === 'dict') return this.dynVal(node, 'a dictionary, not text');
    if (av.k === 'call') this.consume(av);
    return this.template(this.ev.toVal(av, node, root.ctx), slot, root, node);
  }

  // -------------------------------------------------------------------------------------------
  // Content blocks

  blocksVal(list, listNode) {
    const val = [];
    for (const it of list.items) {
      if (it.dynItem) { val.push(...this.dynVal(it.node || listNode, it.dynItem)); continue; }
      if (it.splat) { val.push(...this.dynVal(it.splat, 'blocks added from a list built at runtime')); continue; }
      const iv = it.av || this.ev.expr(it.node, it.ctx || list.ctx);
      val.push(...this.blockVal(iv, it.node || listNode, it.ctx || list.ctx));
    }
    return val;
  }

  blockVal(iv, node, ctx) {
    if (iv.k === 'str' || iv.k === 'param') return this.ev.toVal(iv, node, ctx);
    if (iv.k === 'dict') {
      const typeR = this.ev.findDictValue(iv, { v: 'type' }, ctx);
      let type = null;
      if (typeR.entry) {
        const tv = typeR.entry.av || this.ev.expr(typeR.entry.valueNode, typeR.entry.ctx || iv.ctx);
        type = this.ev.plainText(tv);
        if (type === null) return this.dynVal(node, 'a content block whose type is known only at runtime');
      } else if (typeR.unknown) return this.dynVal(node, 'a content block built at runtime');
      if (type === null || this.textBlocks.has(type)) {
        const t = this.ev.findDictValue(iv, { v: this.untypedTextKey }, ctx);
        if (t.entry) {
          const tv = t.entry.av || this.ev.expr(t.entry.valueNode, t.entry.ctx || iv.ctx);
          return this.ev.toVal(tv, t.entry.valueNode || node, ctx);
        }
        return this.dynVal(node, type === null ? 'a content block Iris cannot read' : 'a text block built at runtime');
      }
      const label = this.blockLabel.get(type) || type.replace(/_/g, ' ');
      return [V.phAtom({ expr: node.text, label, origin: 'concat', src: this.srcOf(node) })];
    }
    if (iv.k === 'call') { this.consume(iv); return this.geminiPartVal(iv, node); }
    return this.ev.toVal(iv, node, ctx);
  }

  // -------------------------------------------------------------------------------------------
  // Message lists

  messagesParts(av, node, label, slot, root) {
    if (av.k === 'list') {
      const parts = [];
      av.items.forEach((it, i) => {
        const itemLabel = label + '[' + i + ']';
        if (it.dynItem) { parts.push({ slot: itemLabel, role: '*', val: this.dynVal(it.node || node, it.dynItem) }); return; }
        if (it.splat) {
          const sv = it.av || this.ev.expr(it.splat, it.ctx || av.ctx);
          parts.push({ slot: itemLabel, role: '*', val: sv.k === 'param' ? this.ev.toVal(sv, it.splat, it.ctx || av.ctx) : this.dynVal(it.splat, 'messages added from a list built at runtime') });
          return;
        }
        const iv = it.av || this.ev.expr(it.node, it.ctx || av.ctx);
        parts.push(...this.messageItem(iv, it.node || node, itemLabel, slot, root, it.ctx || av.ctx));
      });
      return parts;
    }
    if (av.k === 'str') return [{ slot: label, role: 'user', val: this.template(av.val, slot, root, node) }];
    if (av.k === 'call' || av.k === 'dict') return this.messageItem(av, node, label, slot, root, root.ctx);
    return [{ slot: label, role: '*', val: this.ev.toVal(av, node, root.ctx) }];
  }

  roleOf(av) {
    const t = this.ev.plainText(av);
    if (t !== null) return this.normalizeRole(t);
    if (av.k === 'ext') {
      const m = /(?:^|\.)(MessageRole\.[A-Za-z_]+)$/.exec(av.qual);
      if (m) {
        const alias = this.normalizeRole(m[1]);
        return alias !== m[1] ? alias : m[1].split('.')[1].toLowerCase();
      }
    }
    if (av.k === 'enum' && av.value) {
      const vt = this.ev.plainText(av.value);
      if (vt !== null) return this.normalizeRole(vt);
    }
    return null;
  }

  dictValue(d, key, ctx) {
    const r = this.ev.findDictValue(d, { v: key }, ctx);
    if (r.unknown) return { unknown: true };
    if (!r.entry) return { absent: true };
    return { av: r.entry.av || this.ev.expr(r.entry.valueNode, r.entry.ctx || r.dict.ctx), node: r.entry.valueNode };
  }

  messageItem(iv, node, itemLabel, slot, root, ctx) {
    const content = itemLabel + '.content';
    if (iv.k === 'dict') {
      const r = this.dictValue(iv, 'role', ctx);
      if (r.unknown) return [{ slot: itemLabel, role: '*', val: this.dynVal(node, 'a message built at runtime') }];
      let role = 'unknown';
      if (r.av) {
        role = this.roleOf(r.av);
        if (!role) return [{ slot: itemLabel, role: '*', val: this.dynVal(node, 'a message whose role is known only at runtime') }];
      }
      const c = this.dictValue(iv, 'content', ctx);
      if (c.unknown) return [{ slot: content, role, val: this.dynVal(node, 'a message built at runtime') }];
      if (c.av) {
        const cn = c.node || node;
        if (c.av.k === 'none') return [{ slot: content, role, val: [] }];
        if (c.av.k === 'list') return [{ slot: content, role, val: this.blocksVal(c.av, cn) }];
        return [{ slot: content, role, val: this.ev.toVal(c.av, cn, ctx) }];
      }
      const p = this.dictValue(iv, 'parts', ctx);
      if (p.av) return [{ slot: itemLabel + '.parts', role, val: this.geminiPartsVal(p.av, p.node || node, ctx) }];
      return [{ slot: content, role, val: [] }];
    }
    if (iv.k === 'list' && iv.tuple && iv.items.length === 2 && iv.items.every((x) => x.node)) {
      const rv = this.ev.expr(iv.items[0].node, iv.items[0].ctx || iv.ctx);
      const role = this.roleOf(rv);
      if (role === null) return [{ slot: itemLabel, role: '*', val: this.dynVal(node, 'a message whose role is known only at runtime') }];
      if (role === 'placeholder') return [{ slot: itemLabel, role: '*', val: this.dynVal(node, 'messages filled in at runtime') }];
      const cn = iv.items[1].node;
      const cv = this.ev.expr(cn, iv.items[1].ctx || iv.ctx);
      if (cv.k === 'list') return [{ slot: content, role, val: this.blocksVal(cv, cn) }];
      return [{ slot: content, role, val: this.template(this.ev.toVal(cv, cn, ctx), slot, root, cn) }];
    }
    if (iv.k === 'str') return [{ slot: content, role: 'user', val: this.template(iv.val, slot, root, node) }];
    if (iv.k === 'call') return this.messageCall(iv, node, itemLabel, slot, root);
    return [{ slot: itemLabel, role: '*', val: this.ev.toVal(iv, node, ctx) }];
  }

  /**
   * One message object written in a messages list. A LlamaIndex ChatMessage in a template's list
   * (ChatPromptTemplate(message_templates=[...])) is a template: LlamaIndex fills each message's
   * {variables}. LangChain message objects are never templates (their braces are text).
   */
  messageCall(call, node, itemLabel, slot = null, root = null) {
    const q = call.qual || '';
    const content = itemLabel + '.content';
    this.consume(call);
    if (/(?:^|\.)MessagesPlaceholder$/.test(q)) return [{ slot: itemLabel, role: '*', val: this.dynVal(node, 'messages filled in at runtime') }];
    let m = /(?:^|\.)(System|Human|AI|Chat|Tool|Function)MessagePromptTemplate\.from_template$/.exec(q);
    const callRoot = { kind: 'call', node: call.node, args: call.args, ctx: call.ctx };
    if (m) {
      let role = { System: 'system', Human: 'user', AI: 'assistant', Chat: null, Tool: 'tool', Function: 'function' }[m[1]];
      if (role === null) {
        const rr = this.callArgOf(call, 'role', -1);
        role = rr.av ? this.roleOf(rr.av) : null;
        if (!role) return [{ slot: itemLabel, role: '*', val: this.dynVal(node, 'a message whose role is known only at runtime') }];
      }
      const r = this.callArgOf(call, 'template', 0);
      if (r.absent) return [{ slot: content, role, val: [] }];
      if (r.unknown) return [{ slot: content, role, val: this.dynVal(r.node, r.unknown) }];
      return [{ slot: content, role, val: this.template(this.ev.toVal(r.av, r.node, call.ctx), { templateVars: 'braces', templateFormatArg: 'template_format' }, callRoot, r.node) }];
    }
    m = /(?:^|\.)(SystemMessage|HumanMessage|AIMessage|ToolMessage|FunctionMessage|ChatMessage|SystemMessageChunk|HumanMessageChunk|AIMessageChunk)$/.exec(q);
    let role = null;
    if (m) role = { SystemMessage: 'system', HumanMessage: 'user', AIMessage: 'assistant', ToolMessage: 'tool', FunctionMessage: 'function', SystemMessageChunk: 'system', HumanMessageChunk: 'user', AIMessageChunk: 'assistant', ChatMessage: null }[m[1]];
    if (m || (call.args.keywords.has('role') && call.args.keywords.has('content'))) {
      if (role === null) {
        const rr = this.callArgOf(call, 'role', -1);
        role = rr.av ? this.roleOf(rr.av) : null;
        if (!role) return [{ slot: itemLabel, role: '*', val: this.dynVal(node, 'a message whose role is known only at runtime') }];
      }
      const c = this.callArgOf(call, 'content', m && m[1] !== 'ChatMessage' ? 0 : -1);
      if (c.absent) return [{ slot: content, role, val: [] }];
      if (c.unknown) return [{ slot: content, role, val: this.dynVal(c.node, c.unknown) }];
      if (c.av.k === 'list') return [{ slot: content, role, val: this.blocksVal(c.av, c.node) }];
      const val = this.ev.toVal(c.av, c.node, call.ctx);
      if (slot && slot.templateVars && root && /^llama_index\./.test(q)) return [{ slot: content, role, val: this.template(val, slot, root, c.node) }];
      return [{ slot: content, role, val }];
    }
    if (/(?:^|\.)Content$/.test(q)) {
      const rr = this.callArgOf(call, 'role', -1);
      const r = rr.av ? this.roleOf(rr.av) || 'unknown' : 'user';
      const p = this.callArgOf(call, 'parts', -1);
      if (p.absent) return [{ slot: itemLabel + '.parts', role: r, val: [] }];
      if (p.unknown) return [{ slot: itemLabel + '.parts', role: r, val: this.dynVal(p.node, p.unknown) }];
      return [{ slot: itemLabel + '.parts', role: r, val: this.geminiPartsVal(p.av, p.node, call.ctx) }];
    }
    return [{ slot: itemLabel, role: '*', val: this.dynVal(node, 'built by a function call') }];
  }

  callArgOf(call, key, pos) {
    if (call.args.keywords.has(key)) return this.callArg(call.args, call.ctx, key, call.node);
    if (pos >= 0) return this.callArg(call.args, call.ctx, pos, call.node);
    return this.callArg(call.args, call.ctx, key, call.node);
  }

  // -------------------------------------------------------------------------------------------
  // Gemini contents / parts

  isContent(iv) {
    if (iv.k === 'dict') {
      return Boolean(this.ev.findDictValue(iv, { v: 'parts' }, null).entry || this.ev.findDictValue(iv, { v: 'role' }, null).entry);
    }
    return iv.k === 'call' && /(?:^|\.)Content$/.test(iv.qual || '');
  }

  geminiParts(av, node, label, textRole, roleFromItems, root) {
    if (av.k === 'list') {
      const items = av.items.map((it) => ({ it, iv: it.node && !it.dynItem && !it.splat ? (it.av || this.ev.expr(it.node, it.ctx || av.ctx)) : null }));
      if (items.length && items.every((x) => x.iv && this.isContent(x.iv))) {
        const parts = [];
        items.forEach(({ it, iv }, i) => {
          const itemLabel = label + '[' + i + ']';
          if (iv.k === 'dict') parts.push(...this.contentDict(iv, it.node, itemLabel, it.ctx || av.ctx));
          else parts.push(...this.messageCall(iv, it.node, itemLabel));
        });
        return parts;
      }
      return [{ slot: label, role: textRole, val: this.geminiPartsVal(av, node, root.ctx) }];
    }
    if (av.k === 'dict' && this.isContent(av)) {
      return this.contentDict(av, node, label, av.ctx).map((p) => ({ ...p, slot: label }));
    }
    if (av.k === 'call' && /(?:^|\.)Content$/.test(av.qual || '')) {
      return this.messageCall(av, node, label).map((p) => ({ ...p, slot: label }));
    }
    if (av.k === 'call') { this.consume(av); return [{ slot: label, role: textRole, val: this.geminiPartVal(av, node) }]; }
    if (av.k === 'dyn' && roleFromItems) return [{ slot: label, role: '*', val: this.ev.toVal(av, node, root.ctx) }];
    if (av.k === 'dict') return [{ slot: label, role: textRole, val: this.geminiPartItem(av, node, root.ctx) }];
    return [{ slot: label, role: textRole, val: this.textVal(av, node, {}, root) }];
  }

  contentDict(iv, node, itemLabel, ctx) {
    const r = this.dictValue(iv, 'role', ctx);
    const role = r.av ? this.roleOf(r.av) || 'unknown' : 'user';
    const p = this.dictValue(iv, 'parts', ctx);
    if (p.unknown) return [{ slot: itemLabel + '.parts', role, val: this.dynVal(node, 'a message built at runtime') }];
    return [{ slot: itemLabel + '.parts', role, val: p.av ? this.geminiPartsVal(p.av, p.node || node, iv.ctx) : [] }];
  }

  geminiPartsVal(pv, node, ctx) {
    if (pv.k === 'list') {
      const val = [];
      for (const it of pv.items) {
        if (it.dynItem || it.splat) { val.push(...this.dynVal(it.node || it.splat || node, it.dynItem || 'parts added at runtime')); continue; }
        const iv = it.av || this.ev.expr(it.node, it.ctx || pv.ctx);
        val.push(...this.geminiPartItem(iv, it.node || node, it.ctx || pv.ctx));
      }
      return val;
    }
    return this.geminiPartItem(pv, node, ctx);
  }

  geminiPartItem(iv, node, ctx) {
    if (iv.k === 'dict') {
      const t = this.ev.findDictValue(iv, { v: 'text' }, null);
      if (t.entry) return this.ev.toVal(t.entry.av || this.ev.expr(t.entry.valueNode, t.entry.ctx || iv.ctx), t.entry.valueNode || node, ctx);
      if (t.unknown) return this.dynVal(node, 'a part built at runtime');
      return [V.phAtom({ expr: node.text, label: 'file', origin: 'concat', src: this.srcOf(node) })];
    }
    if (iv.k === 'call') { this.consume(iv); return this.geminiPartVal(iv, node); }
    return this.ev.toVal(iv, node, ctx);
  }

  geminiPartVal(call, node) {
    const q = call.qual || '';
    if (/(?:^|\.)Part(\.from_text)?$/.test(q)) {
      const r = this.callArgOf(call, 'text', /from_text$/.test(q) ? 0 : -1);
      if (r.av) return this.ev.toVal(r.av, r.node, call.ctx);
      if (r.unknown) return this.dynVal(r.node, r.unknown);
    }
    if (/(?:^|\.)Part\.(from_bytes|from_uri|from_data|from_file)$/.test(q)) {
      return [V.phAtom({ expr: node.text, label: 'file', origin: 'concat', src: this.srcOf(node) })];
    }
    return this.dynVal(node, 'built by a function call');
  }

  // -------------------------------------------------------------------------------------------
  // Framework templates

  /** Splits template variables ({var}, {{var}}) of LangChain / LlamaIndex / CrewAI templates. */
  template(val, slot, root, node) {
    if (!slot || !slot.templateVars) return val;
    let format = String(slot.templateVars);
    if (format === 'braces') format = 'f-string';
    if (format === 'jinja') format = 'jinja2';
    const argName = slot.templateFormatArg || null;
    const tf = argName && root && root.args ? root.args.keywords.get(argName) : null;
    if (tf) {
      const fv = this.ev.plainText(this.ev.expr(tf, root.ctx));
      if (fv === null) return this.dynVal(node, 'a template whose format is known only at runtime');
      format = fv;
    }
    if (format === 'jinja2') return this.dynVal(node, 'a jinja2 template, filled in at runtime');
    if (format === 'adk' || format === 'safe-format' || format === 'crewai') {
      // ADK's session-state injection, LlamaIndex's SafeFormatter, CrewAI's interpolation: no
      // {{ escape; each field is a template variable (fields.js)
      const r = V.splitFields(val, format, (field, src) => [V.phAtom({
        expr: field.inner, label: labelForExpr(field.inner), origin: 'template-var',
        src: { mod: src.chunk.mod, start: src.start, end: src.end },
      })], this.ev.valueOpts());
      return r.ok ? r.val : this.dynValFrom(node, 'a template Iris cannot read (' + r.reason + ')', val);
    }
    if (format === 'mustache') {
      const r = V.splitFields(val, 'mustache', (field, src) => {
        if (/^[#^/!>&{=]/.test(field.inner) || field.text.startsWith('{{{')) {
          return [V.dynAtom({ expr: field.text, reason: 'a mustache section, filled in at runtime', src: { mod: src.chunk.mod, start: src.start, end: src.end } })];
        }
        return [V.phAtom({ expr: field.inner, label: labelForExpr(field.inner), origin: 'template-var', src: { mod: src.chunk.mod, start: src.start, end: src.end } })];
      }, this.ev.valueOpts());
      return r.ok ? r.val : this.dynValFrom(node, 'a template Iris cannot read (' + r.reason + ')', val);
    }
    if (format !== 'f-string') return this.dynVal(node, 'a ' + format + ' template, filled in at runtime');
    const r = V.splitFields(val, 'template', (field, src) => [V.phAtom({
      expr: field.text, label: labelForExpr(field.arg + field.rest || field.text), origin: 'template-var',
      src: { mod: src.chunk.mod, start: src.start, end: src.end },
    })], this.ev.valueOpts());
    return r.ok ? r.val : this.dynValFrom(node, 'a template Iris cannot read (' + r.reason + ')', val);
  }

  // -------------------------------------------------------------------------------------------
  // Model

  /** { value, source? } for the catalog's modelArg (a path, a position, or alternatives). */
  modelValue(root, modelArg) {
    if (modelArg === undefined || modelArg === null) return { value: null };
    const options = Array.isArray(modelArg) ? modelArg : [modelArg];
    for (const opt of options) {
      const [v] = this.slotValues(root, opt);
      if (!v || v.absent) continue;
      if (v.unknown) return { value: null };
      const av = v.av;
      if (av.k === 'str' && av.val.length && V.isPlainText(av.val)) {
        const out = { value: V.valText(av.val) };
        const first = av.val[0];
        if (av.val.length === 1 && first.chunk.info) out.source = sourceRef(first.chunk.mod, first.chunk.info.start, first.chunk.info.end);
        return out;
      }
      return { value: null };
    }
    return { value: null };
  }
}

module.exports = { SlotReader, slotLabel, parsePath, parseArgs, dyn };
