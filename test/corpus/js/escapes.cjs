// Case: escapes
// Tests: JS string escapes: \t \n \r \' \" \\ \xHH \uHHHH \u{H+} \v \f \b \0, and a backslash line
// continuation, in a CommonJS file.
// Expected: SPEC 5 rules: \x41 is "A", \u00e9 is "é", \u{1F600} is "😀", \r is a carriage return,
// \v \f \b are U+000B U+000C U+0008, \0 (not followed by a digit) is U+0000, and the backslash +
// newline inside the user string is removed.
const OpenAI = require('openai');

const client = new OpenAI();

client.chat.completions.create({
  model: 'gpt-4o',
  messages: [
    { role: 'system', content: 'Tab:\there, newline:\nnext, cr:\rback, quote: \' and ", backslash: \\, hex: \x41, uni: \u00e9, astral: \u{1F600}, vt:\v ff:\f bs:\b nul:\0 end.' },
    { role: 'user', content: "Line one \
continues here, \"quoted\"." },
  ],
});
