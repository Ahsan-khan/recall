// Project: ts-wrappers (src/ai/tasks.ts)
// Tests: level-1 wrappers: an arrow function assigned to an exported const (extractFields) and a
// function declaration (classifyInvoice), both calling callLLM.
import { callLLM } from './llm';

const EXTRACT_SYSTEM = 'You extract invoice fields as JSON.';

export const extractFields = (invoiceText: string) => callLLM(EXTRACT_SYSTEM, 'Invoice:\n' + invoiceText);

export function classifyInvoice(invoiceText: string) {
  return callLLM('You classify invoices as paid or unpaid.', invoiceText);
}
