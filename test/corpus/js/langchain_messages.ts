// Case: langchain_messages
// Tests: new SystemMessage('...'), new HumanMessage({ content }) and new AIMessage('...').
// Expected: the array is not passed to any AI call, so each constructor is a call site of its own,
// with one part (system / user / assistant). A message is not a template, so "{minutes}: {style}"
// is plain text.
import { AIMessage, HumanMessage, SystemMessage } from '@langchain/core/messages';

export const cookingHistory = [
  new SystemMessage('You are a cooking assistant.'),
  new HumanMessage({ content: 'How long do I boil an egg? Use the format {minutes}: {style}' }),
  new AIMessage('About nine minutes for hard-boiled.'),
];
