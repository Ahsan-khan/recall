'use strict';

// Re-read a known model input for each reachable conditional outcome. This is a
// bounded abstract interpretation, never execution of the scanned application.
function readInputVariants(read, ctx) {
  const queue = [new Map()];
  const variants = [];
  while (queue.length && variants.length + queue.length <= 16) {
    const choices = queue.shift();
    const branchCollector = [];
    const result = read({ ...ctx, variantChoices: choices, branchCollector });
    const next = branchCollector.find((b) => !choices.has(b.key));
    if (next && variants.length + queue.length < 15) {
      for (const value of [true, false]) queue.push(new Map([...choices, [next.key, { ...next, value }]]));
    } else {
      variants.push({ ...result, deps: result.deps.concat(branchCollector.flatMap((b) => b.deps || [])),
        conditions: [...choices.values()].map(({ key, deps, ...c }) => c), branchLimit: Boolean(next),
        choiceContext: { variantChoices: choices, branchCollector: [] } });
    }
  }
  return variants;
}

module.exports = { readInputVariants };
