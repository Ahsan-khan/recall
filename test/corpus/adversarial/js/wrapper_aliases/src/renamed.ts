// Project: wrapper_aliases (src/renamed.ts) - the wrapper imported under another name.
import { askModelOnce as ask } from './llm';

export const tcpQuestion = () => ask('What is TCP?');
