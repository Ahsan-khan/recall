'use strict';

// Position helpers for one file. tree-sitter gives UTF-16 indexes into the parsed text;
// the inventory wants UTF-8 byte offsets into the raw file (BOM included), 1-based lines,
// and 1-based columns counted in characters (code points).

/**
 * @param {string} text  the parsed text (without the BOM)
 * @param {number} [bomBytes]  bytes before `text` in the file (3 for a UTF-8 BOM)
 */
class OffsetMap {
  constructor(text, bomBytes = 0) {
    this.text = text;
    this.bom = bomBytes;
    const n = text.length;
    const bytes = new Uint32Array(n + 1);
    let b = bomBytes;
    for (let i = 0; i < n; i++) {
      bytes[i] = b;
      const c = text.charCodeAt(i);
      if (c < 0x80) b += 1;
      else if (c < 0x800) b += 2;
      else if (c >= 0xd800 && c <= 0xdbff && i + 1 < n) {
        const c2 = text.charCodeAt(i + 1);
        if (c2 >= 0xdc00 && c2 <= 0xdfff) {
          bytes[i + 1] = b; // the middle of a pair maps to the pair's start
          b += 4;
          i++;
          continue;
        }
        b += 3;
      } else b += 3;
    }
    bytes[n] = b;
    this.bytes = bytes;
    this.byteLength = b;
    // line starts: after \n, after \r\n, and after a lone \r (Python and editors both break there)
    const starts = [0];
    for (let i = 0; i < n; i++) {
      const c = text.charCodeAt(i);
      if (c === 10) starts.push(i + 1);
      else if (c === 13 && text.charCodeAt(i + 1) !== 10) starts.push(i + 1);
    }
    this.lineStarts = Int32Array.from(starts);
  }

  /** UTF-8 byte offset in the file of UTF-16 index `i`. */
  byteAt(i) {
    return this.bytes[Math.max(0, Math.min(i, this.text.length))];
  }

  /**
   * UTF-16 index of a file byte offset, or -1 when the offset is not on a character boundary.
   * @param {number} b
   */
  indexAtByte(b) {
    const bytes = this.bytes;
    let lo = 0;
    let hi = this.text.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (bytes[mid] < b) lo = mid + 1;
      else hi = mid;
    }
    if (bytes[lo] !== b) return -1;
    // the low half of a surrogate pair shares its start byte with the high half
    if (lo > 0 && bytes[lo - 1] === b) return lo - 1;
    return lo;
  }

  /** 0-based line index of UTF-16 index `i`. */
  lineIndex(i) {
    const starts = this.lineStarts;
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= i) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /** 1-based line and 1-based column (in code points) of UTF-16 index `i`. */
  lineCol(i) {
    const line = this.lineIndex(i);
    const start = this.lineStarts[line];
    let col = 1;
    for (let k = start; k < i; k++) {
      const c = this.text.charCodeAt(k);
      if (c >= 0xd800 && c <= 0xdbff && k + 1 < i) {
        const c2 = this.text.charCodeAt(k + 1);
        if (c2 >= 0xdc00 && c2 <= 0xdfff) k++;
      }
      col++;
    }
    return { line: line + 1, column: col };
  }

  /** 1-based line of UTF-16 index `i`. */
  line(i) {
    return this.lineIndex(i) + 1;
  }
}

/**
 * Number of bytes before the text: 3 when the raw bytes start with a UTF-8 BOM that the
 * decoded text does not include, else 0.
 * @param {Buffer|Uint8Array} bytes
 * @param {string} text
 */
function bomLength(bytes, text) {
  const hasBom = bytes && bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  return hasBom && text.charCodeAt(0) !== 0xfeff ? 3 : 0;
}

module.exports = { OffsetMap, bomLength };
