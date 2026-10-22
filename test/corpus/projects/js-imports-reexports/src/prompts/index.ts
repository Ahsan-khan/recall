// Project: js-imports-reexports (src/prompts/index.ts) - a barrel: export *, a re-exported default
// under a new name, and a renamed re-export.
export * from './system';
export { default as LANGUAGE_RULE } from './system';
export { GREETING as HELLO } from './greeting';
