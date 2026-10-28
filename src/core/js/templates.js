'use strict';

// Recover named prompt definitions when runtime assembly prevents a complete call reading.
// These are source definitions, not a claim that a particular request uses this value.
const { ts, languageOf } = require('./parse');
const { humanizeName, promptStatus } = require('../model');

function findTemplates(analyzer, calls) {
  const covered = new Set(calls.flatMap((c) => c.prompt.parts.flatMap((p) => p.segments))
    .filter((s) => s.type === 'text' && s.source)
    .map((s) => `${s.source.file}:${s.source.start}:${s.source.end}`));
  const templates = [];
  for (const rel of analyzer.allFiles()) {
    const fi = analyzer.ws.file(rel);
    if (!fi || fi.errors.length) continue;
    for (const statement of fi.sf.statements) {
      if (!ts.isVariableStatement(statement)) continue;
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name) || !declaration.initializer) continue;
        const name = declaration.name.text;
        const words = name.replace(/([a-z])([A-Z])/g, '$1_$2');
        if (!/(?:^|_)(?:prompts?|instructions?)(?:_|$)/i.test(words)
          && !/(?:^|_)(?:system|user|assistant|developer|llm|ai)_templates?(?:_|$)/i.test(words)) continue;
        const ctx = analyzer.ev.ctxFor(fi);
        const value = analyzer.ev.evaluate(declaration.name, ctx);
        if (value.k !== 'str') continue;
        const segments = value.segs.map((s) => analyzer.segment(s));
        const texts = segments.filter((s) => s.type === 'text' && s.value.trim());
        if (!texts.length || texts.some((s) => covered.has(`${s.source.file}:${s.source.start}:${s.source.end}`))) continue;
        const pos = fi.map.position(declaration.name.getStart(fi.sf));
        const parts = [{ role: 'template', slot: name, segments }];
        templates.push({
          file: rel, line: pos.line, column: pos.column, endLine: fi.map.position(declaration.end).line,
          language: languageOf(rel), name: humanizeName(name), symbol: name,
          api: { id: 'source.template', provider: 'Source template', kind: 'template', label: 'Source template' },
          enclosing: { kind: 'module', name, qualname: 'template:' + name },
          prompt: { parts, status: promptStatus(parts) }, verification: { state: 'unchecked' },
        });
      }
    }
  }
  return templates;
}

module.exports = { findTemplates };
