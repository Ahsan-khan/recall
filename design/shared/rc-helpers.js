// Shared helpers for the design prototypes (browser, no modules): window.RC.
// Offsets in SourceRef/LiteralInfo are UTF-8 byte offsets into the raw file; sources in
// data.js are the decoded text, so convert before slicing.
(function () {
  /** UTF-8 length of one code point. */
  function cpBytes(cp) { return cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4; }

  /** Character (UTF-16) index in text for a UTF-8 byte offset. */
  function charIndex(text, byte) {
    let b = 0;
    let i = 0;
    while (i < text.length && b < byte) {
      const cp = text.codePointAt(i);
      b += cpBytes(cp);
      i += cp > 0xffff ? 2 : 1;
    }
    return i;
  }

  /** 1-based line number of a character index. */
  function lineOf(text, index) {
    let n = 1;
    for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
    return n;
  }

  /** Every segment of a call in order, with its part: [{ part, seg }]. */
  function segmentsOf(call) {
    const out = [];
    for (const part of call.prompt.parts) for (const seg of part.segments) out.push({ part, seg });
    return out;
  }

  /**
   * A rough preview of how a new value would be written into a literal. The real app uses
   * core/edit.js; this is only for showing the code change in a prototype.
   */
  function encodeForPreview(value, literal) {
    if (!literal || literal.kind === 'file') return value;
    const q = literal.quote || '"';
    if (q === '`') return value.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${');
    if (q.length === 3) return value.replace(/\\/g, '\\\\');
    return value.replace(/\\/g, '\\\\').replace(new RegExp(q, 'g'), '\\' + q).replace(/\n/g, '\\n');
  }

  /**
   * The source text with one literal's content replaced: { before, after, startLine, endLine }.
   * @param {string} text  the file's text from RC_DATA sources
   * @param {object} literal  SourceRef.literal (contentStart/contentEnd are UTF-8 bytes)
   * @param {string} newValue  what the user typed
   */
  function spliceLiteral(text, literal, newValue) {
    const s = charIndex(text, literal.contentStart);
    const e = charIndex(text, literal.contentEnd);
    const after = text.slice(0, s) + encodeForPreview(newValue, literal) + text.slice(e);
    return { before: text, after, startLine: lineOf(text, s), endLine: lineOf(text, e) };
  }

  /** "ticket.customer_name" -> "customer name"; "userPrefs" -> "user prefs". */
  function friendlyName(expr) {
    const last = String(expr || '').split(/[.[\]()'"\s]+/).filter(Boolean).pop() || String(expr || '');
    return last.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase().trim();
  }

  /** Rough token estimate (about 4 characters per token). */
  function tokens(call) {
    let chars = 0;
    for (const { seg } of segmentsOf(call)) chars += seg.type === 'text' ? seg.value.length : 12;
    return Math.max(1, Math.round(chars / 4));
  }

  window.RC = { charIndex, lineOf, segmentsOf, encodeForPreview, spliceLiteral, friendlyName, tokens };
})();
