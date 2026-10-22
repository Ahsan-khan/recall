// Case: langchain_from_messages
// Tests: ChatPromptTemplate.fromMessages with [role, text] pairs holding LangChain {vars}.
// Expected: one part per pair (slot arg0[i].content). Corpus convention: "human" and "ai" become
// "user" and "assistant". {labels} and {ticket} are template-var placeholders.
import { ChatPromptTemplate } from '@langchain/core/prompts';

export const ticketPrompt = ChatPromptTemplate.fromMessages([
  ['system', 'You classify support tickets into {labels}.'],
  ['human', 'Ticket: {ticket}'],
  ['ai', 'Label:'],
]);
