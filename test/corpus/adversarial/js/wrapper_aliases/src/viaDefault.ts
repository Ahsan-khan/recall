// Project: wrapper_aliases (src/viaDefault.ts) - the wrapper reached through the default export,
// under a name that never spells the function's own name.
import askDefault from './llm';

export const udpQuestion = () => askDefault('What is UDP?');
