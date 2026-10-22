// Project: js-dedent-imports (src/prompts.ts)
// Tests: prompt constants built with dedent tags (dedent, outdent, common-tags stripIndent and
// oneLine) in one module and imported by another; package.json pins each library's exact version.
// Expected: SPEC 5 computes each tag's value as the library does: dedent removes the smallest indent
// (2) and trims; outdent removes the first line's indent (4) and the first and last line breaks;
// stripIndent removes the smallest indent (4) and trims; oneLine joins the lines with one space.
import { oneLine, stripIndent } from 'common-tags';
import dedent from 'dedent';
import outdent from 'outdent';

export const TUTOR_SYSTEM = dedent`
  You are a patient maths tutor.
    Show each step on its own line.
  Never give the final answer first.
`;

export const TUTOR_STYLE = outdent`
    Use short sentences.
    Ask one question at the end.
`;

export const TUTOR_RULES = stripIndent`
    Rules:
      - one hint at a time
      - praise effort
`;

export const TUTOR_TASK = oneLine`
  Help the student solve
  this problem:
`;
