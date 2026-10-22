// Project: wrapper_aliases (src/direct.ts) - the wrapper called by its own name.
import { askModelOnce } from './llm';

export const dnsQuestion = () => askModelOnce('What is DNS?');
