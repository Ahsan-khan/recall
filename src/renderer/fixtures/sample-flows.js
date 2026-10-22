'use strict';
// Hand-made workflows for the sample inventory, in the shape src/core/flows.js gives
// (inventory.flows, inventory.standalone, inventory.testCalls). The UI tests need a map with
// lines of steps; the sample project has no orchestrating function of its own, so the
// "Handle ticket" entry below names one for the fixture only. Calls are found by file and line,
// never by hand-copied ids, so a rebuilt sample keeps working or fails loudly.

/** The workflows: each step lists the calls (file:line) it holds, in run order. */
const FLOWS = [
  {
    id: 'support/pipeline.py#handle_ticket', name: 'Handle ticket', source: 'calls',
    entry: { file: 'support/pipeline.py', function: 'handle_ticket', line: 12 },
    steps: [
      { name: 'Triage ticket', function: 'triage_ticket', at: ['support/triage.py:13'] },
      { name: 'Extract fields', function: 'extract_fields', at: ['support/extract.py:10'] },
      { name: 'Write reply', function: 'write_reply', at: ['support/reply.py:10'] },
      { name: 'Score answer', function: 'score_answer', at: ['support/score.py:6'] },
    ],
  },
  {
    id: 'workers/crew.py#<module>', name: 'Notes crew', source: 'crewai',
    entry: { file: 'workers/crew.py', function: 'build_crew', line: 1 },
    steps: [
      { name: 'Writer', function: 'Agent', at: ['workers/crew.py:3'] },
      { name: 'Notes task', function: 'Task', at: ['workers/crew.py:9'] },
    ],
  },
];

/**
 * Adds flows, standalone and testCalls to a copy of the sample inventory (changes it in place
 * and returns it). Every call outside the workflows is standalone; the sample has no tests.
 * @param {object} inv  the sample inventory (a copy)
 * @returns {object}
 */
function withFlows(inv) {
  const byAt = new Map(inv.calls.map((c) => [`${c.file}:${c.line}`, c]));
  const used = new Set();
  inv.flows = FLOWS.map((f) => ({
    id: f.id, name: f.name, entry: { ...f.entry }, source: f.source,
    steps: f.steps.map((s) => {
      const calls = s.at.map((at) => {
        const c = byAt.get(at);
        if (!c) throw new Error(`sample-flows.js: no sample call at ${at}`);
        used.add(c.id);
        return c;
      });
      return { name: s.name, function: s.function, file: calls[0].file, line: calls[0].line, callIds: calls.map((c) => c.id) };
    }),
  }));
  inv.standalone = inv.calls.filter((c) => !used.has(c.id)).map((c) => c.id);
  inv.testCalls = [];
  return inv;
}

module.exports = { withFlows, FLOWS };
