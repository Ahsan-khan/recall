// Project: ts-wrappers (src/routes/invoices.ts)
// Tests: the outermost callers of a chain up to 3 levels deep:
//   callLLM <- extractFields <- processUpload <- handleUploadRequest (never called)
//   callLLM <- classifyInvoice
// Expected: each call with literal arguments is its own call site. handleUploadRequest is never
// called, so its processUpload(rawBody) call is kept with rawBody as a placeholder; processUpload's
// own call (extractFields(body)) is not listed, because its only caller is visible.
import { classifyInvoice, extractFields } from '../ai/tasks';

export async function processSample() {
  await extractFields('ACME Corp, total $120.00, due 2026-11-01');
  await classifyInvoice('Invoice 77: paid in full');
}

export async function processUpload(body: string) {
  return extractFields(body);
}

export async function handleUploadRequest(rawBody: string) {
  return processUpload(rawBody);
}
