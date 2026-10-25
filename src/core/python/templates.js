'use strict';

// Source definitions are useful even when runtime configuration replaces or formats them.
// They are kept outside calls: reading a definition is not proof that a model receives it.
const { humanizeName } = require('../model');
const { valToSegments, promptStatus } = require('./segments');
const { innermostBlock } = require('./scopes');

function findTemplates(analyzer, calls) {
  const { pp, ev } = analyzer;
  const covered = new Set(calls.flatMap((c) => c.prompt.parts.flatMap((p) => p.segments))
    .filter((s) => s.type === 'text' && s.source)
    .map((s) => `${s.source.file}:${s.source.start}:${s.source.end}`));
  const out = [];
  for (const file of pp.pythonFiles()) {
    const mod = pp.module(file);
    if (!mod || mod.error || mod.hasError) continue;
    for (const [name, bindings] of mod.moduleScope.bindings) {
      const words = name.replace(/([a-z])([A-Z])/g, '$1_$2');
      const promptName = /(?:^|_)(?:prompts?|instructions?)(?:_|$)/i.test(words);
      const roleTemplate = /(?:^|_)(?:system|user|assistant|developer|llm|ai)_templates?(?:_|$)/i.test(words);
      if (!promptName && !roleTemplate) continue;
      if (bindings.length !== 1 || bindings[0].kind !== 'assign' || !bindings[0].value) continue;
      const binding = bindings[0];
      if (innermostBlock(binding.stmt, mod.moduleScope.node).id !== mod.moduleScope.node.id) continue;
      const ctx = ev.rootCtx();
      const value = ev.lookupIn(mod.moduleScope, name, null, ctx, binding.target);
      if (value.k !== 'str') continue;
      const segments = valToSegments(ev.toVal(value, binding.value, ctx));
      const texts = segments.filter((s) => s.type === 'text');
      if (!texts.length || texts.some((s) => covered.has(`${s.source.file}:${s.source.start}:${s.source.end}`))) continue;
      const pos = mod.offsets.lineCol(binding.target.startIndex);
      const parts = [{ role: 'template', slot: name, segments }];
      out.push({
        file, line: pos.line, column: pos.column, endLine: mod.offsets.line(binding.value.endIndex), language: 'python',
        api: { id: 'source.template', provider: 'Source template', kind: 'template', label: 'Source template' },
        name: humanizeName(name), symbol: name,
        enclosing: { kind: 'module', name, qualname: 'template:' + name },
        prompt: { parts, status: promptStatus(parts) },
        verification: { state: 'unchecked', message: 'Text defined in your source. Your app may replace or format it before sending.' },
      });
    }
  }
  return out;
}

module.exports = { findTemplates };
