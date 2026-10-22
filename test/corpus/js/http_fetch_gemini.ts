// Case: http_fetch_gemini
// Tests: raw fetch to generativelanguage.googleapis.com where the URL is a template literal with
// ${...} parts, and the body holds Gemini "contents" with text parts.
// Expected: the host is in the template's literal text, so this is an HTTP call. Corpus
// convention for Gemini Content lists: one part per Content (slot body.contents[0].parts, role
// "user" when the item has no role), each {text} part one text segment.
const GEMINI_MODEL = 'gemini-2.5-flash';

export async function explainViaGemini() {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${process.env.GEMINI_API_KEY}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: 'Explain how AI works in a few words.' }] }] }),
    },
  );
  return res.json();
}
