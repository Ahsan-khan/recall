// Case: emoji_cjk
// Tests: an ES module (.mjs) with emoji, CJK and Unicode escapes: CJK and a ZWJ emoji in template
// chunks around a placeholder, full-width punctuation, a \u{1F600} escape, a surrogate-pair escape
// (\uD83D\uDE00), and a lone surrogate escape (\uD83D) in a string literal.
// Expected: SPEC 5 decoding: both escapes give U+1F600; the lone surrogate stays one UTF-16 unit
// (it is what JS holds, not U+FFFD). textSources are UTF-8 byte offsets (CJK is 3 bytes a
// character, the emoji 4). "name" is a placeholder; nothing is called.
import { GoogleGenAI } from '@google/genai';

const ai = new GoogleGenAI({});

export async function emojiCjkGreeting(name) {
  return ai.models.generateContent({
    model: 'gemini-2.5-flash',
    contents: `こんにちは、${name}さん！👩‍💻 今日は何をしますか？`,
    config: { systemInstruction: '日本語で答えてください。 \u{1F600} \uD83D\uDE00 lone:\uD83D end' },
  });
}
