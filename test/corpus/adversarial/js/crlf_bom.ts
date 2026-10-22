// Case: crlf_bom
// Tests: a file with a UTF-8 BOM and CR LF line ends (written by a script; keep its bytes): a
// multi-line template with a placeholder and accented text, a string with an explicit \r\n escape
// (it stays CR LF), a line continuation (backslash + CR LF) in a string and in a template (both are
// removed), and String.raw over a CR LF line end (LF at runtime, the backslash kept).
// Expected: SPEC 5: CR LF inside a template is LF in the cooked and the raw value; a line
// continuation removes the backslash and the whole CR LF. textSources count the 3 BOM bytes and
// every CR. "note" is a placeholder; nothing is called.
import OpenAI from 'openai';

const client = new OpenAI();

export async function crlfBomPrompts(note: string) {
  return client.chat.completions.create({
    model: 'gpt-4o',
    messages: [
      { role: 'system', content: `Línea uno.
Línea dos: ${note}
Fin.` },
      { role: 'user', content: 'Keep\r\nthis CR LF. Join \
these lines.' },
      { role: 'assistant', content: `Template join \
here. ` + String.raw`Raw\d
next` },
    ],
  });
}
