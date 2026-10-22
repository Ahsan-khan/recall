'use strict';

// Text transforms (src/core/python/textops.js): textwrap.dedent and inspect.cleandoc as CPython
// implements them (both the old and the rewritten versions), str.strip/lstrip/rstrip and
// expandtabs; refusals when Python versions or runtime values could change the result; and the
// edit contexts that let one piece be changed without changing any other text.

const test = require('node:test');
const assert = require('node:assert/strict');

const T = require('../../src/core/python/textops');

const O = T.OPAQUE;
const units = (s) => T.toUnits(s);
const withValue = (before, after) => units(before).concat([O], units(after));
const joined = (out) => out.map((p) => p || '').join('');

// [input, dedent 3.12, dedent 3.14, cleandoc 3.12, cleandoc 3.13, expandtabs, strip, lstrip, rstrip, strip(' x')]
// Columns 2 and 3 come from CPython 3.12.15; columns 3 and 5 from ports of the 3.14 textwrap.dedent
// and the 3.13 inspect.cleandoc source, run under 3.12.15.
const CPYTHON = [
  ["","","","","","","","","",""],
  ["\n","\n","\n","","","\n","","","","\n"],
  ["  a\n    b\n","a\n  b\n","a\n  b\n","a\nb","a\nb","  a\n    b\n","a\n    b","a\n    b\n","  a\n    b","a\n    b\n"],
  ["\n    hello\n    world\n","\nhello\nworld\n","\nhello\nworld\n","hello\nworld","hello\nworld","\n    hello\n    world\n","hello\n    world","hello\n    world\n","\n    hello\n    world","\n    hello\n    world\n"],
  ["    hello\n  world","  hello\nworld","  hello\nworld","hello\nworld","hello\nworld","    hello\n  world","hello\n  world","hello\n  world","    hello\n  world","hello\n  world"],
  ["\thi\n\tthere","hi\nthere","hi\nthere","hi\nthere","hi\nthere","        hi\n        there","hi\n\tthere","hi\n\tthere","\thi\n\tthere","\thi\n\tthere"],
  ["  \t a\n  \t b","a\nb","a\nb","a\nb","a\nb","         a\n         b","a\n  \t b","a\n  \t b","  \t a\n  \t b","\t a\n  \t b"],
  ["  a\n\t b","  a\n\t b","  a\n\t b","a\nb","a\nb","  a\n         b","a\n\t b","a\n\t b","  a\n\t b","a\n\t b"],
  ["\n\n  x\n\n  y\n\n","\n\nx\n\ny\n\n","\n\nx\n\ny\n\n","x\n\ny","x\n\ny","\n\n  x\n\n  y\n\n","x\n\n  y","x\n\n  y\n\n","\n\n  x\n\n  y","\n\n  x\n\n  y\n\n"],
  ["   \n  a\n   \n  b\n   ","\na\n\nb\n","\na\n\nb\n","a\n \nb\n ","a\n \nb\n ","   \n  a\n   \n  b\n   ","a\n   \n  b","a\n   \n  b\n   ","   \n  a\n   \n  b","\n  a\n   \n  b\n"],
  ["a\n  b","a\n  b","a\n  b","a\nb","a\nb","a\n  b","a\n  b","a\n  b","a\n  b","a\n  b"],
  ["    line1\n\n    line2\n","line1\n\nline2\n","line1\n\nline2\n","line1\n\nline2","line1\n\nline2","    line1\n\n    line2\n","line1\n\n    line2","line1\n\n    line2\n","    line1\n\n    line2","line1\n\n    line2\n"],
  ["  x\r\n  y","x\r\ny","x\r\ny","x\r\ny","x\r\ny","  x\r\n  y","x\r\n  y","x\r\n  y","  x\r\n  y","\r\n  y"],
  ["  x\n  \f\n  y","x\n\f\ny","x\n\ny","x\n\f\ny","x\n\f\ny","  x\n  \f\n  y","x\n  \f\n  y","x\n  \f\n  y","  x\n  \f\n  y","\n  \f\n  y"],
  ["  x\n \f \n  y"," x\n\f \n y","x\n\ny","x\n \ny","x\n\f \n y","  x\n \f \n  y","x\n \f \n  y","x\n \f \n  y","  x\n \f \n  y","\n \f \n  y"],
  ["\f  x\n  y","\f  x\n  y","\f  x\n  y","x\ny","\f  x\ny","\f  x\n  y","x\n  y","x\n  y","\f  x\n  y","\f  x\n  y"],
  ["  x\n　\n  y","  x\n　\n  y","x\n\ny","x\n\ny","x\n　\n  y","  x\n　\n  y","x\n　\n  y","x\n　\n  y","  x\n　\n  y","\n　\n  y"],
  ["  x\n   y","x\n y","x\n y","x\ny","x\n y","  x\n   y","x\n   y","x\n   y","  x\n   y","\n   y"],
  ["line one\n    indented\n  less","line one\n    indented\n  less","line one\n    indented\n  less","line one\n  indented\nless","line one\n  indented\nless","line one\n    indented\n  less","line one\n    indented\n  less","line one\n    indented\n  less","line one\n    indented\n  less","line one\n    indented\n  less"],
  ["\n    Summary.\n\n    Details.\n    ","\nSummary.\n\nDetails.\n","\nSummary.\n\nDetails.\n","Summary.\n\nDetails.","Summary.\n\nDetails.","\n    Summary.\n\n    Details.\n    ","Summary.\n\n    Details.","Summary.\n\n    Details.\n    ","\n    Summary.\n\n    Details.","\n    Summary.\n\n    Details.\n"],
  ["Summary line.\n    More text.\n      Deeper.\n    ","Summary line.\n    More text.\n      Deeper.\n","Summary line.\n    More text.\n      Deeper.\n","Summary line.\nMore text.\n  Deeper.","Summary line.\nMore text.\n  Deeper.","Summary line.\n    More text.\n      Deeper.\n    ","Summary line.\n    More text.\n      Deeper.","Summary line.\n    More text.\n      Deeper.\n    ","Summary line.\n    More text.\n      Deeper.","Summary line.\n    More text.\n      Deeper.\n"],
  ["  only one line","only one line","only one line","only one line","only one line","  only one line","only one line","only one line","  only one line","only one line"],
  ["\t\tx\n\t\ty\n","x\ny\n","x\ny\n","x\ny","x\ny","                x\n                y\n","x\n\t\ty","x\n\t\ty\n","\t\tx\n\t\ty","\t\tx\n\t\ty\n"],
  ["  a\n  \n  b","a\n\nb","a\n\nb","a\n\nb","a\n\nb","  a\n  \n  b","a\n  \n  b","a\n  \n  b","  a\n  \n  b","a\n  \n  b"],
  ["    😀 emoji\n    中文\n","😀 emoji\n中文\n","😀 emoji\n中文\n","😀 emoji\n中文","😀 emoji\n中文","    😀 emoji\n    中文\n","😀 emoji\n    中文","😀 emoji\n    中文\n","    😀 emoji\n    中文","😀 emoji\n    中文\n"],
  ["  tab\tinside\n  x","tab\tinside\nx","tab\tinside\nx","tab   inside\nx","tab   inside\nx","  tab   inside\n  x","tab\tinside\n  x","tab\tinside\n  x","  tab\tinside\n  x","tab\tinside\n"],
  ["\n  \n","\n\n","\n\n","  ","  ","\n  \n","","","","\n  \n"],
  ["x\n\n","x\n\n","x\n\n","x","x","x\n\n","x","x\n\n","x","\n\n"],
  [" \n \n","\n\n","\n\n"," "," "," \n \n","","","","\n \n"],
  ["  a\n  b","  a\n  b","  a\n  b","a\nb","  a\n  b","  a\n  b","a\n  b","a\n  b","  a\n  b","  a\n  b"],
  ["b    \f \r　   \n\t    \n\r\fb\fb","b    \f \r　   \n\t    \n\r\fb\fb","b    \f \r　   \n\n\r\fb\fb","b    \f \r　   \n          \nb\fb","b    \f \r　   \n            \n\r\fb\fb","b    \f \r　   \n            \n\r\fb\fb","b    \f \r　   \n\t    \n\r\fb\fb","b    \f \r　   \n\t    \n\r\fb\fb","b    \f \r　   \n\t    \n\r\fb\fb","b    \f \r　   \n\t    \n\r\fb\fb"],
  ["  　 ","　 ","","","　 ","  　 ","","","","　"],
  ["","","","","","","","","",""],
  ["b\t \rxb \f\r x\f \n😀x","b\t \rxb \f\r x\f \n😀x","b\t \rxb \f\r x\f \n😀x","b        \rxb \f\r x\f \n😀x","b        \rxb \f\r x\f \n😀x","b        \rxb \f\r x\f \n😀x","b\t \rxb \f\r x\f \n😀x","b\t \rxb \f\r x\f \n😀x","b\t \rxb \f\r x\f \n😀x","b\t \rxb \f\r x\f \n😀"],
  ["\r\n","\r\n","\n","","\r","\r\n","","","","\r\n"],
  ["😀\n\n\t\r\tbx\r x  \n ","😀\n\n\t\r\tbx\r x  \n","😀\n\n\t\r\tbx\r x  \n","😀\n\nbx\r x  ","😀\n\n\r        bx\r x  ","😀\n\n        \r        bx\r x  \n ","😀\n\n\t\r\tbx\r x","😀\n\n\t\r\tbx\r x  \n ","😀\n\n\t\r\tbx\r x","😀\n\n\t\r\tbx\r x  \n"],
  ["b\ra   \fb  x\t  \n  x \r\nb","b\ra   \fb  x\t  \n  x \r\nb","b\ra   \fb  x\t  \n  x \r\nb","b\ra   \fb  x         \n  x \r\nb","b\ra   \fb  x         \n  x \r\nb","b\ra   \fb  x         \n  x \r\nb","b\ra   \fb  x\t  \n  x \r\nb","b\ra   \fb  x\t  \n  x \r\nb","b\ra   \fb  x\t  \n  x \r\nb","b\ra   \fb  x\t  \n  x \r\nb"],
  ["a","a","a","a","a","a","a","a","a","a"],
  ["\r   \n \n😀","\r   \n\n😀","\n\n😀"," \n😀","\r   \n \n😀","\r   \n \n😀","😀","😀","\r   \n \n😀","\r   \n \n😀"],
  [" 😀b "," 😀b "," 😀b ","😀b "," 😀b "," 😀b ","😀b","😀b "," 😀b"," 😀b"],
  ["a \nb\n\f😀bb  b😀😀\f b　","a \nb\n\f😀bb  b😀😀\f b　","a \nb\n\f😀bb  b😀😀\f b　","a \nb\n\f😀bb  b😀😀\f b　","a \nb\n\f😀bb  b😀😀\f b　","a \nb\n\f😀bb  b😀😀\f b　","a \nb\n\f😀bb  b😀😀\f b","a \nb\n\f😀bb  b😀😀\f b　","a \nb\n\f😀bb  b😀😀\f b","a \nb\n\f😀bb  b😀😀\f b　"],
  ["x😀b\n\n   aa  x 😀😀ba😀😀\r\n\r\t","x😀b\n\n   aa  x 😀😀ba😀😀\r\n\r\t","x😀b\n\n   aa  x 😀😀ba😀😀\r\n","x😀b\n\naa  x 😀😀ba😀😀\r\n      ","x😀b\n\n   aa  x 😀😀ba😀😀\r\n\r        ","x😀b\n\n   aa  x 😀😀ba😀😀\r\n\r        ","x😀b\n\n   aa  x 😀😀ba😀😀","x😀b\n\n   aa  x 😀😀ba😀😀\r\n\r\t","x😀b\n\n   aa  x 😀😀ba😀😀","😀b\n\n   aa  x 😀😀ba😀😀\r\n\r\t"],
  [" 　　  \f\n 😀😀　","　　  \f\n😀😀　","\n😀😀　","😀😀　","　　  \f\n😀😀　"," 　　  \f\n 😀😀　","😀😀","😀😀　"," 　　  \f\n 😀😀","　　  \f\n 😀😀　"],
  ["  b　  a\t \n","  b　  a\t \n","  b　  a\t \n","b　  a  ","  b　  a  ","  b　  a  \n","b　  a","b　  a\t \n","  b　  a","  b　  a\t \n"],
  ["\t","","","","","        ","","","","\t"],
  ["😀  　\n\nb \f\n😀 　a\t ","😀  　\n\nb \f\n😀 　a\t ","😀  　\n\nb \f\n😀 　a\t ","😀  　\n\nb \f\n😀 　a     ","😀  　\n\nb \f\n😀 　a     ","😀  　\n\nb \f\n😀 　a     ","😀  　\n\nb \f\n😀 　a","😀  　\n\nb \f\n😀 　a\t ","😀  　\n\nb \f\n😀 　a","😀  　\n\nb \f\n😀 　a\t"],
  ["\t　bx\t😀 \n😀\tx　","\t　bx\t😀 \n😀\tx　","\t　bx\t😀 \n😀\tx　","bx     😀 \n😀       x　","　bx     😀 \n😀       x　","        　bx     😀 \n😀       x　","bx\t😀 \n😀\tx","bx\t😀 \n😀\tx　","\t　bx\t😀 \n😀\tx","\t　bx\t😀 \n😀\tx　"],
  [" \f\t\n 😀\nx b xb"," \f\t\n 😀\nx b xb","\n 😀\nx b xb"," 😀\nx b xb","\f      \n 😀\nx b xb"," \f      \n 😀\nx b xb","😀\nx b xb","😀\nx b xb"," \f\t\n 😀\nx b xb","\f\t\n 😀\nx b xb"],
  ["   \f  😀x 　","\f  😀x 　","\f  😀x 　","😀x 　","\f  😀x 　","   \f  😀x 　","😀x","😀x 　","   \f  😀x","\f  😀x 　"],
  ["  \r\r \r    ","\r\r \r    ","","","\r\r \r    ","  \r\r \r    ","","","","\r\r \r   "],
  [" aa　\n\t","aa　\n","aa　\n","aa　\n        ","aa　\n        "," aa　\n        ","aa","aa　\n\t"," aa","aa　\n\t"],
  ["a😀\nx\r\na\n\r\f😀 😀x  \n\naa😀","a😀\nx\r\na\n\r\f😀 😀x  \n\naa😀","a😀\nx\r\na\n\r\f😀 😀x  \n\naa😀","a😀\nx\r\na\n\r\f😀 😀x  \n\naa😀","a😀\nx\r\na\n\r\f😀 😀x  \n\naa😀","a😀\nx\r\na\n\r\f😀 😀x  \n\naa😀","a😀\nx\r\na\n\r\f😀 😀x  \n\naa😀","a😀\nx\r\na\n\r\f😀 😀x  \n\naa😀","a😀\nx\r\na\n\r\f😀 😀x  \n\naa😀","a😀\nx\r\na\n\r\f😀 😀x  \n\naa😀"],
  ["\nx 　a\n\t\n　😀\fa \n😀b\t ","\nx 　a\n\n　😀\fa \n😀b\t ","\nx 　a\n\n　😀\fa \n😀b\t ","x 　a\n        \n　😀\fa \n😀b       ","x 　a\n        \n　😀\fa \n😀b       ","\nx 　a\n        \n　😀\fa \n😀b       ","x 　a\n\t\n　😀\fa \n😀b","x 　a\n\t\n　😀\fa \n😀b\t ","\nx 　a\n\t\n　😀\fa \n😀b","\nx 　a\n\t\n　😀\fa \n😀b\t "],
  [" a\n  ba\na😀\r😀b a"," a\n  ba\na😀\r😀b a"," a\n  ba\na😀\r😀b a","a\n  ba\na😀\r😀b a","a\n  ba\na😀\r😀b a"," a\n  ba\na😀\r😀b a","a\n  ba\na😀\r😀b a","a\n  ba\na😀\r😀b a"," a\n  ba\na😀\r😀b a","a\n  ba\na😀\r😀b a"],
  ["b \n\f\n\r\f\n\t x\fb \rb\r   ","b \n\f\n\r\f\n\t x\fb \rb\r   ","b \n\n\n\t x\fb \rb\r   ","b \n\n\nx\fb \rb\r   ","b \n\f\n\r\f\n         x\fb \rb\r   ","b \n\f\n\r\f\n         x\fb \rb\r   ","b \n\f\n\r\f\n\t x\fb \rb","b \n\f\n\r\f\n\t x\fb \rb\r   ","b \n\f\n\r\f\n\t x\fb \rb","b \n\f\n\r\f\n\t x\fb \rb\r   "],
  ["b\r   \n b  \f\n\n  \n\n\r\r\f\n\f\n","b\r   \n b  \f\n\n  \n\n\r\r\f\n\f\n","b\r   \n b  \f\n\n\n\n\n\n","b\r   \nb  \f\n\n \n\n\r\f","b\r   \n b  \f\n\n  \n\n\r\r\f\n\f","b\r   \n b  \f\n\n  \n\n\r\r\f\n\f\n","b\r   \n b","b\r   \n b  \f\n\n  \n\n\r\r\f\n\f\n","b\r   \n b","b\r   \n b  \f\n\n  \n\n\r\r\f\n\f\n"],
  ["\tx😀　\n x　\f\t\nx\n\nb\n  ","\tx😀　\n x　\f\t\nx\n\nb\n  ","\tx😀　\n x　\f\t\nx\n\nb\n","x😀　\n x　\f    \nx\n\nb\n  ","x😀　\n x　\f    \nx\n\nb\n  ","        x😀　\n x　\f    \nx\n\nb\n  ","x😀　\n x　\f\t\nx\n\nb","x😀　\n x　\f\t\nx\n\nb\n  ","\tx😀　\n x　\f\t\nx\n\nb","\tx😀　\n x　\f\t\nx\n\nb\n  "],
  ["\f\fx 😀\t\n\n 😀 a \r \t","\f\fx 😀\t\n\n 😀 a \r \t","\f\fx 😀\t\n\n 😀 a \r \t","x 😀   \n\n😀 a \r        ","\f\fx 😀   \n\n😀 a \r        ","\f\fx 😀   \n\n 😀 a \r        ","x 😀\t\n\n 😀 a","x 😀\t\n\n 😀 a \r \t","\f\fx 😀\t\n\n 😀 a","\f\fx 😀\t\n\n 😀 a \r \t"],
  [" \nx\nax 😀 \n\n　b\f\t\nx \r  ","\nx\nax 😀 \n\n　b\f\t\nx \r  ","\nx\nax 😀 \n\n　b\f\t\nx \r  ","x\nax 😀 \n\n　b\f     \nx \r  ","x\nax 😀 \n\n　b\f     \nx \r  "," \nx\nax 😀 \n\n　b\f     \nx \r  ","x\nax 😀 \n\n　b\f\t\nx","x\nax 😀 \n\n　b\f\t\nx \r  "," \nx\nax 😀 \n\n　b\f\t\nx","\nx\nax 😀 \n\n　b\f\t\nx \r "],
  ["\f\n😀\f\t bb\r\r x\f\f  x😀\t　 ","\f\n😀\f\t bb\r\r x\f\f  x😀\t　 ","\n😀\f\t bb\r\r x\f\f  x😀\t　 ","😀\f       bb\r\r x\f\f  x😀        　 ","\f\n😀\f       bb\r\r x\f\f  x😀        　 ","\f\n😀\f       bb\r\r x\f\f  x😀        　 ","😀\f\t bb\r\r x\f\f  x😀","😀\f\t bb\r\r x\f\f  x😀\t　 ","\f\n😀\f\t bb\r\r x\f\f  x😀","\f\n😀\f\t bb\r\r x\f\f  x😀\t　"],
  [" x　 a😀😀\n 　x\fx\f\f😀"," x　 a😀😀\n 　x\fx\f\f😀"," x　 a😀😀\n 　x\fx\f\f😀","x　 a😀😀\nx\fx\f\f😀"," x　 a😀😀\n　x\fx\f\f😀"," x　 a😀😀\n 　x\fx\f\f😀","x　 a😀😀\n 　x\fx\f\f😀","x　 a😀😀\n 　x\fx\f\f😀"," x　 a😀😀\n 　x\fx\f\f😀"," x　 a😀😀\n 　x\fx\f\f😀"],
  [" \n \n 😀\ra \f\f \n\t","\n\n 😀\ra \f\f \n","\n\n 😀\ra \f\f \n","😀\ra \f\f \n       "," \n 😀\ra \f\f \n        "," \n \n 😀\ra \f\f \n        ","😀\ra","😀\ra \f\f \n\t"," \n \n 😀\ra","\n \n 😀\ra \f\f \n\t"],
  [" \t\nx　 a\fb  b  😀\na\n "," \t\nx　 a\fb  b  😀\na\n","\nx　 a\fb  b  😀\na\n","x　 a\fb  b  😀\na\n ","        \nx　 a\fb  b  😀\na\n ","        \nx　 a\fb  b  😀\na\n ","x　 a\fb  b  😀\na","x　 a\fb  b  😀\na\n "," \t\nx　 a\fb  b  😀\na"," \t\nx　 a\fb  b  😀\na\n"],
  ["\r \r\t　  😀　\n\f\na  ","\r \r\t　  😀　\n\f\na  ","\r \r\t　  😀　\n\na  ","😀　\n\f\na  ","\r \r        　  😀　\n\f\na  ","\r \r        　  😀　\n\f\na  ","😀　\n\f\na","😀　\n\f\na  ","\r \r\t　  😀　\n\f\na","\r \r\t　  😀　\n\f\na"],
  [" \t \t😀\f\fx　 x \r\n\r　 \fb\n"," \t \t😀\f\fx　 x \r\n\r　 \fb\n"," \t \t😀\f\fx　 x \r\n\r　 \fb\n","😀\f\fx　 x \r\nb","        😀\f\fx　 x \r\n\r　 \fb","                😀\f\fx　 x \r\n\r　 \fb\n","😀\f\fx　 x \r\n\r　 \fb","😀\f\fx　 x \r\n\r　 \fb\n"," \t \t😀\f\fx　 x \r\n\r　 \fb","\t \t😀\f\fx　 x \r\n\r　 \fb\n"],
  ["　\n\naa \n\t\n \n\f\n x\f 😀\t","　\n\naa \n\n\n\f\n x\f 😀\t","\n\naa \n\n\n\n x\f 😀\t","aa \n        \n \n\f\n x\f 😀   ","　\n\naa \n        \n \n\f\n x\f 😀   ","　\n\naa \n        \n \n\f\n x\f 😀   ","aa \n\t\n \n\f\n x\f 😀","aa \n\t\n \n\f\n x\f 😀\t","　\n\naa \n\t\n \n\f\n x\f 😀","　\n\naa \n\t\n \n\f\n x\f 😀\t"],
  ["\f\f\nx \n\n\n😀\n　　\r b  ","\f\f\nx \n\n\n😀\n　　\r b  ","\nx \n\n\n😀\n　　\r b  ","x \n\n\n😀\n　　\r b  ","\f\f\nx \n\n\n😀\n　　\r b  ","\f\f\nx \n\n\n😀\n　　\r b  ","x \n\n\n😀\n　　\r b","x \n\n\n😀\n　　\r b  ","\f\f\nx \n\n\n😀\n　　\r b","\f\f\nx \n\n\n😀\n　　\r b"],
  ["　a\t\tb\n😀😀　 \n　\f😀😀ax","　a\t\tb\n😀😀　 \n　\f😀😀ax","　a\t\tb\n😀😀　 \n　\f😀😀ax","a              b\n😀😀　 \n　\f😀😀ax","　a              b\n😀😀　 \n　\f😀😀ax","　a              b\n😀😀　 \n　\f😀😀ax","a\t\tb\n😀😀　 \n　\f😀😀ax","a\t\tb\n😀😀　 \n　\f😀😀ax","　a\t\tb\n😀😀　 \n　\f😀😀ax","　a\t\tb\n😀😀　 \n　\f😀😀a"],
  [" \f\fb😀bxb　　 　\n\f "," \f\fb😀bxb　　 　\n\f "," \f\fb😀bxb　　 　\n","b😀bxb　　 　\n\f "," \f\fb😀bxb　　 　\n\f "," \f\fb😀bxb　　 　\n\f ","b😀bxb","b😀bxb　　 　\n\f "," \f\fb😀bxb"," \f\fb😀bxb　　 　\n\f"],
  ["\rx😀a😀\f   bb xx   \n\t　 \n","\rx😀a😀\f   bb xx   \n\t　 \n","\rx😀a😀\f   bb xx   \n\n","x😀a😀\f   bb xx   \n        　 ","\rx😀a😀\f   bb xx   \n　 ","\rx😀a😀\f   bb xx   \n        　 \n","x😀a😀\f   bb xx","x😀a😀\f   bb xx   \n\t　 \n","\rx😀a😀\f   bb xx","\rx😀a😀\f   bb xx   \n\t　 \n"],
  ["\n　x\nax😀\t\fb\r\r","\n　x\nax😀\t\fb\r\r","\n　x\nax😀\t\fb\r\r","　x\nax😀     \fb\r\r","　x\nax😀     \fb\r\r","\n　x\nax😀     \fb\r\r","x\nax😀\t\fb","x\nax😀\t\fb\r\r","\n　x\nax😀\t\fb","\n　x\nax😀\t\fb\r\r"],
  ["\nbx x b  \t \f\n ","\nbx x b  \t \f\n","\nbx x b  \t \f\n","bx x b           \f\n ","bx x b           \f\n ","\nbx x b           \f\n ","bx x b","bx x b  \t \f\n ","\nbx x b","\nbx x b  \t \f\n"],
  ["\n　\t\n  \r\n\f   ","\n　\t\n  \r\n\f   ","\n\n\n","　       \n  \r\n\f   ","　       \n  \r\n\f   ","\n　       \n  \r\n\f   ","","","","\n　\t\n  \r\n\f"],
  ["\na\n\n\n\fa　\f\r aa \n\f\f\n😀　\n","\na\n\n\n\fa　\f\r aa \n\f\f\n😀　\n","\na\n\n\n\fa　\f\r aa \n\n😀　\n","a\n\n\n\fa　\f\r aa \n\f\f\n😀　","a\n\n\n\fa　\f\r aa \n\f\f\n😀　","\na\n\n\n\fa　\f\r aa \n\f\f\n😀　\n","a\n\n\n\fa　\f\r aa \n\f\f\n😀","a\n\n\n\fa　\f\r aa \n\f\f\n😀　\n","\na\n\n\n\fa　\f\r aa \n\f\f\n😀","\na\n\n\n\fa　\f\r aa \n\f\f\n😀　\n"],
  ["\t 😀😀\t\fb\fbax😀\nx\n aa\n","\t 😀😀\t\fb\fbax😀\nx\n aa\n","\t 😀😀\t\fb\fbax😀\nx\n aa\n","😀😀     \fb\fbax😀\nx\n aa","😀😀     \fb\fbax😀\nx\n aa","         😀😀     \fb\fbax😀\nx\n aa\n","😀😀\t\fb\fbax😀\nx\n aa","😀😀\t\fb\fbax😀\nx\n aa\n","\t 😀😀\t\fb\fbax😀\nx\n aa","\t 😀😀\t\fb\fbax😀\nx\n aa\n"],
  ["\fb\n\t😀\n  a  \t\fx\n\rx\tab ","\fb\n\t😀\n  a  \t\fx\n\rx\tab ","\fb\n\t😀\n  a  \t\fx\n\rx\tab ","b\n       😀\n a     \fx\nx       ab ","\fb\n        😀\n  a     \fx\n\rx       ab ","\fb\n        😀\n  a     \fx\n\rx       ab ","b\n\t😀\n  a  \t\fx\n\rx\tab","b\n\t😀\n  a  \t\fx\n\rx\tab ","\fb\n\t😀\n  a  \t\fx\n\rx\tab","\fb\n\t😀\n  a  \t\fx\n\rx\tab"],
  ["a  　　  😀\t😀\ra　ba  ","a  　　  😀\t😀\ra　ba  ","a  　　  😀\t😀\ra　ba  ","a  　　  😀        😀\ra　ba  ","a  　　  😀        😀\ra　ba  ","a  　　  😀        😀\ra　ba  ","a  　　  😀\t😀\ra　ba","a  　　  😀\t😀\ra　ba  ","a  　　  😀\t😀\ra　ba","a  　　  😀\t😀\ra　ba  "],
  ["　\n😀x\n😀x","　\n😀x\n😀x","\n😀x\n😀x","😀x\n😀x","　\n😀x\n😀x","　\n😀x\n😀x","😀x\n😀x","😀x\n😀x","　\n😀x\n😀x","　\n😀x\n😀"],
  ["b \r\r \n    😀x   a","b \r\r \n    😀x   a","b \r\r \n    😀x   a","b \r\r \n😀x   a","b \r\r \n    😀x   a","b \r\r \n    😀x   a","b \r\r \n    😀x   a","b \r\r \n    😀x   a","b \r\r \n    😀x   a","b \r\r \n    😀x   a"],
  [" x \n bx \n\f \n😀"," x \n bx \n\f \n😀"," x \n bx \n\n😀","x \n bx \n\f \n😀","x \n bx \n\f \n😀"," x \n bx \n\f \n😀","x \n bx \n\f \n😀","x \n bx \n\f \n😀"," x \n bx \n\f \n😀","\n bx \n\f \n😀"],
  ["a😀　b\n😀\n   b\tb\t  \n😀 😀\r😀x\n","a😀　b\n😀\n   b\tb\t  \n😀 😀\r😀x\n","a😀　b\n😀\n   b\tb\t  \n😀 😀\r😀x\n","a😀　b\n😀\n   b    b         \n😀 😀\r😀x","a😀　b\n😀\n   b    b         \n😀 😀\r😀x","a😀　b\n😀\n   b    b         \n😀 😀\r😀x\n","a😀　b\n😀\n   b\tb\t  \n😀 😀\r😀x","a😀　b\n😀\n   b\tb\t  \n😀 😀\r😀x\n","a😀　b\n😀\n   b\tb\t  \n😀 😀\r😀x","a😀　b\n😀\n   b\tb\t  \n😀 😀\r😀x\n"],
  ["a\t\tx","a\t\tx","a\t\tx","a               x","a               x","a               x","a\t\tx","a\t\tx","a\t\tx","a\t\t"],
  [" \t\n　\r\fa\r x\n\t\r\t😀x","\n　\r\fa\r x\n\t\r\t😀x","\n　\r\fa\r x\n\t\r\t😀x","a\r x\n     \r        😀x","　\r\fa\r x\n        \r        😀x","        \n　\r\fa\r x\n        \r        😀x","a\r x\n\t\r\t😀x","a\r x\n\t\r\t😀x"," \t\n　\r\fa\r x\n\t\r\t😀x","\t\n　\r\fa\r x\n\t\r\t😀"],
  ["","","","","","","","","",""],
  ["","","","","","","","","",""],
  ["😀b\t\r  aaba\n","😀b\t\r  aaba\n","😀b\t\r  aaba\n","😀b      \r  aaba","😀b      \r  aaba","😀b      \r  aaba\n","😀b\t\r  aaba","😀b\t\r  aaba\n","😀b\t\r  aaba","😀b\t\r  aaba\n"],
  ["\fx\t \f \f 　\fb\nb\f  \n　\f ","\fx\t \f \f 　\fb\nb\f  \n　\f ","\fx\t \f \f 　\fb\nb\f  \n","x       \f \f 　\fb\nb\f  \n　\f ","\fx       \f \f 　\fb\nb\f  \n　\f ","\fx       \f \f 　\fb\nb\f  \n　\f ","x\t \f \f 　\fb\nb","x\t \f \f 　\fb\nb\f  \n　\f ","\fx\t \f \f 　\fb\nb","\fx\t \f \f 　\fb\nb\f  \n　\f"],
  ["\f😀 \taa\t aa a 😀","\f😀 \taa\t aa a 😀","\f😀 \taa\t aa a 😀","😀      aa       aa a 😀","\f😀      aa       aa a 😀","\f😀      aa       aa a 😀","😀 \taa\t aa a 😀","😀 \taa\t aa a 😀","\f😀 \taa\t aa a 😀","\f😀 \taa\t aa a 😀"],
  ["\f  　\n","\f  　\n","\n","","\f  　","\f  　\n","","","","\f  　\n"],
  ["　 \t  ","　 \t  ","","","　         ","　         ","","","","　 \t "],
  ["a  \n\rx \nx  \n　x  ","a  \n\rx \nx  \n　x  ","a  \n\rx \nx  \n　x  ","a  \n\rx \nx  \n　x  ","a  \n\rx \nx  \n　x  ","a  \n\rx \nx  \n　x  ","a  \n\rx \nx  \n　x","a  \n\rx \nx  \n　x  ","a  \n\rx \nx  \n　x","a  \n\rx \nx  \n　"],
  ["b 　 \n \t😀\fb\f \n","b 　 \n \t😀\fb\f \n","b 　 \n \t😀\fb\f \n","b 　 \n😀\fb\f ","b 　 \n😀\fb\f ","b 　 \n        😀\fb\f \n","b 　 \n \t😀\fb","b 　 \n \t😀\fb\f \n","b 　 \n \t😀\fb","b 　 \n \t😀\fb\f \n"],
  ["bb \n a\r","bb \n a\r","bb \n a\r","bb \na\r","bb \na\r","bb \n a\r","bb \n a","bb \n a\r","bb \n a","bb \n a\r"],
  ["\nx \n😀\r\n\r\f\t 　 \r\n\r　\fb a a","\nx \n😀\r\n\r\f\t 　 \r\n\r　\fb a a","\nx \n😀\r\n\n\r　\fb a a","x \n😀\r\n\r\f        　 \r\n\r　\fb a a","x \n😀\r\n\r\f        　 \r\n\r　\fb a a","\nx \n😀\r\n\r\f        　 \r\n\r　\fb a a","x \n😀\r\n\r\f\t 　 \r\n\r　\fb a a","x \n😀\r\n\r\f\t 　 \r\n\r　\fb a a","\nx \n😀\r\n\r\f\t 　 \r\n\r　\fb a a","\nx \n😀\r\n\r\f\t 　 \r\n\r　\fb a a"],
  ["\n\f\n😀  😀\f　a\f\nx　\f \r ab","\n\f\n😀  😀\f　a\f\nx　\f \r ab","\n\n😀  😀\f　a\f\nx　\f \r ab","\f\n😀  😀\f　a\f\nx　\f \r ab","\f\n😀  😀\f　a\f\nx　\f \r ab","\n\f\n😀  😀\f　a\f\nx　\f \r ab","😀  😀\f　a\f\nx　\f \r ab","😀  😀\f　a\f\nx　\f \r ab","\n\f\n😀  😀\f　a\f\nx　\f \r ab","\n\f\n😀  😀\f　a\f\nx　\f \r ab"],
  [" a xx\n\r\fxx\t\rx a "," a xx\n\r\fxx\t\rx a "," a xx\n\r\fxx\t\rx a ","a xx\nxx     \rx a ","a xx\n\r\fxx     \rx a "," a xx\n\r\fxx     \rx a ","a xx\n\r\fxx\t\rx a","a xx\n\r\fxx\t\rx a "," a xx\n\r\fxx\t\rx a","a xx\n\r\fxx\t\rx a"],
  ["　x \r😀 \r\r\n　","　x \r😀 \r\r\n　","　x \r😀 \r\r\n","x \r😀 \r\r\n　","　x \r😀 \r\r\n　","　x \r😀 \r\r\n　","x \r😀","x \r😀 \r\r\n　","　x \r😀","　x \r😀 \r\r\n　"],
  ["b\n😀😀   \fb \f \n \f\f\t  ","b\n😀😀   \fb \f \n \f\f\t  ","b\n😀😀   \fb \f \n","b\n😀😀   \fb \f \n \f\f       ","b\n😀😀   \fb \f \n \f\f       ","b\n😀😀   \fb \f \n \f\f       ","b\n😀😀   \fb","b\n😀😀   \fb \f \n \f\f\t  ","b\n😀😀   \fb","b\n😀😀   \fb \f \n \f\f\t  "],
  ["b　x \f \nx😀\r \f😀a\n\f\f \r\f\r","b　x \f \nx😀\r \f😀a\n\f\f \r\f\r","b　x \f \nx😀\r \f😀a\n","b　x \f \nx😀\r \f😀a\n\f\f \r\f\r","b　x \f \nx😀\r \f😀a\n\f\f \r\f\r","b　x \f \nx😀\r \f😀a\n\f\f \r\f\r","b　x \f \nx😀\r \f😀a","b　x \f \nx😀\r \f😀a\n\f\f \r\f\r","b　x \f \nx😀\r \f😀a","b　x \f \nx😀\r \f😀a\n\f\f \r\f\r"],
  ["😀x\n　\t x \t ","😀x\n　\t x \t ","😀x\n　\t x \t ","😀x\nx       ","😀x\n　        x       ","😀x\n　        x       ","😀x\n　\t x","😀x\n　\t x \t ","😀x\n　\t x","😀x\n　\t x \t"],
  ["\n    😀\nx\f\n\f\r\r😀a\f  ab \t \n","\n    😀\nx\f\n\f\r\r😀a\f  ab \t \n","\n    😀\nx\f\n\f\r\r😀a\f  ab \t \n","    😀\nx\f\n\f\r\r😀a\f  ab          ","    😀\nx\f\n\f\r\r😀a\f  ab          ","\n    😀\nx\f\n\f\r\r😀a\f  ab          \n","😀\nx\f\n\f\r\r😀a\f  ab","😀\nx\f\n\f\r\r😀a\f  ab \t \n","\n    😀\nx\f\n\f\r\r😀a\f  ab","\n    😀\nx\f\n\f\r\r😀a\f  ab \t \n"],
  ["\n\na\n　    b\n　　   \n\f  ","\n\na\n　    b\n　　   \n\f  ","\n\na\n　    b\n\n","a\n　    b\n　　   \n\f  ","a\n　    b\n　　   \n\f  ","\n\na\n　    b\n　　   \n\f  ","a\n　    b","a\n　    b\n　　   \n\f  ","\n\na\n　    b","\n\na\n　    b\n　　   \n\f"],
  ["\nx\fb\f x  a\r\n😀 a\n\tx ","\nx\fb\f x  a\r\n😀 a\n\tx ","\nx\fb\f x  a\r\n😀 a\n\tx ","x\fb\f x  a\r\n😀 a\n        x ","x\fb\f x  a\r\n😀 a\n        x ","\nx\fb\f x  a\r\n😀 a\n        x ","x\fb\f x  a\r\n😀 a\n\tx","x\fb\f x  a\r\n😀 a\n\tx ","\nx\fb\f x  a\r\n😀 a\n\tx","\nx\fb\f x  a\r\n😀 a\n\t"],
  ["😀\f\t　a \ra　b\r ax\rb　\fa","😀\f\t　a \ra　b\r ax\rb　\fa","😀\f\t　a \ra　b\r ax\rb　\fa","😀\f      　a \ra　b\r ax\rb　\fa","😀\f      　a \ra　b\r ax\rb　\fa","😀\f      　a \ra　b\r ax\rb　\fa","😀\f\t　a \ra　b\r ax\rb　\fa","😀\f\t　a \ra　b\r ax\rb　\fa","😀\f\t　a \ra　b\r ax\rb　\fa","😀\f\t　a \ra　b\r ax\rb　\fa"],
  ["\f\n\n \n 　\r😀","\f\n\n\n 　\r😀","\n\n\n　\r😀","😀","\f\n\n\n　\r😀","\f\n\n \n 　\r😀","😀","😀","\f\n\n \n 　\r😀","\f\n\n \n 　\r😀"],
  ["\f\n\t\n  \f\r","\f\n\n  \f\r","\n\n","        \n  \f\r","\f\n      \n\f\r","\f\n        \n  \f\r","","","","\f\n\t\n  \f\r"],
  ["　b \na\n😀 \n\r  　  x \t","　b \na\n😀 \n\r  　  x \t","　b \na\n😀 \n\r  　  x \t","b \na\n😀 \n\r  　  x  ","　b \na\n😀 \n\r  　  x  ","　b \na\n😀 \n\r  　  x  ","b \na\n😀 \n\r  　  x","b \na\n😀 \n\r  　  x \t","　b \na\n😀 \n\r  　  x","　b \na\n😀 \n\r  　  x \t"],
  ["\n\tb😀\ra\r\r\r \n\nxaa\nb\rx","\n\tb😀\ra\r\r\r \n\nxaa\nb\rx","\n\tb😀\ra\r\r\r \n\nxaa\nb\rx","        b😀\ra\r\r\r \n\nxaa\nb\rx","        b😀\ra\r\r\r \n\nxaa\nb\rx","\n        b😀\ra\r\r\r \n\nxaa\nb\rx","b😀\ra\r\r\r \n\nxaa\nb\rx","b😀\ra\r\r\r \n\nxaa\nb\rx","\n\tb😀\ra\r\r\r \n\nxaa\nb\rx","\n\tb😀\ra\r\r\r \n\nxaa\nb\r"],
  ["\f","\f","","","\f","\f","","","","\f"],
  ["\f\n\n\t \n a\f\n\na\na😀a\r\n\n　","\f\n\n\t \n a\f\n\na\na😀a\r\n\n　","\n\n\n a\f\n\na\na😀a\r\n\n","         \n a\f\n\na\na😀a\r\n\n　","\f\n\n         \n a\f\n\na\na😀a\r\n\n　","\f\n\n         \n a\f\n\na\na😀a\r\n\n　","a\f\n\na\na😀a","a\f\n\na\na😀a\r\n\n　","\f\n\n\t \n a\f\n\na\na😀a","\f\n\n\t \n a\f\n\na\na😀a\r\n\n　"],
  [" b\f\n\tx　😀  a\fb\f\r😀😀  "," b\f\n\tx　😀  a\fb\f\r😀😀  "," b\f\n\tx　😀  a\fb\f\r😀😀  ","b\f\nx　😀  a\fb\f\r😀😀  ","b\f\nx　😀  a\fb\f\r😀😀  "," b\f\n        x　😀  a\fb\f\r😀😀  ","b\f\n\tx　😀  a\fb\f\r😀😀","b\f\n\tx　😀  a\fb\f\r😀😀  "," b\f\n\tx　😀  a\fb\f\r😀😀","b\f\n\tx　😀  a\fb\f\r😀😀 "],
  ["a\n\na\f\n\t","a\n\na\f\n","a\n\na\f\n","a\n\na\f\n        ","a\n\na\f\n        ","a\n\na\f\n        ","a\n\na","a\n\na\f\n\t","a\n\na","a\n\na\f\n\t"],
  ["xb\n\r \r　  　","xb\n\r \r　  　","xb\n","xb\n\r \r　  　","xb\n\r \r　  　","xb\n\r \r　  　","xb","xb\n\r \r　  　","xb","b\n\r \r　  　"],
  ["\n ab\n \nb  xb😀b\r　😀","\n ab\n \nb  xb😀b\r　😀","\n ab\n\nb  xb😀b\r　😀"," ab\n \nb  xb😀b\r　😀"," ab\n \nb  xb😀b\r　😀","\n ab\n \nb  xb😀b\r　😀","ab\n \nb  xb😀b\r　😀","ab\n \nb  xb😀b\r　😀","\n ab\n \nb  xb😀b\r　😀","\n ab\n \nb  xb😀b\r　😀"],
  [" ","","","",""," ","","","",""],
  ["\n \ta a\f\f \t 😀😀\n\n😀\n \fx","\n \ta a\f\f \t 😀😀\n\n😀\n \fx","\n \ta a\f\f \t 😀😀\n\n😀\n \fx","        a a\f\f    😀😀\n\n😀\n \fx","        a a\f\f    😀😀\n\n😀\n \fx","\n        a a\f\f    😀😀\n\n😀\n \fx","a a\f\f \t 😀😀\n\n😀\n \fx","a a\f\f \t 😀😀\n\n😀\n \fx","\n \ta a\f\f \t 😀😀\n\n😀\n \fx","\n \ta a\f\f \t 😀😀\n\n😀\n \f"],
  [" b \t\f\f ba   \f"," b \t\f\f ba   \f"," b \t\f\f ba   \f","b      \f\f ba   \f"," b      \f\f ba   \f"," b      \f\f ba   \f","b \t\f\f ba","b \t\f\f ba   \f"," b \t\f\f ba"," b \t\f\f ba   \f"],
  [" ","","","",""," ","","","",""],
  ["   ","","","","","   ","","","",""],
  ["\n😀 x   \t \na\n\f　a","\n😀 x   \t \na\n\f　a","\n😀 x   \t \na\n\f　a","😀 x      \na\n\f　a","😀 x      \na\n\f　a","\n😀 x      \na\n\f　a","😀 x   \t \na\n\f　a","😀 x   \t \na\n\f　a","\n😀 x   \t \na\n\f　a","\n😀 x   \t \na\n\f　a"],
  [" \n\r\nb\t \n \t　\n\r　ax\n\rxb　"," \n\r\nb\t \n \t　\n\r　ax\n\rxb　","\n\nb\t \n\n\r　ax\n\rxb　","\r\nb        \n        　\n\r　ax\n\rxb　"," \n\r\nb        \n        　\n\r　ax\n\rxb　"," \n\r\nb        \n        　\n\r　ax\n\rxb　","b\t \n \t　\n\r　ax\n\rxb","b\t \n \t　\n\r　ax\n\rxb　"," \n\r\nb\t \n \t　\n\r　ax\n\rxb"," \n\r\nb\t \n \t　\n\r　ax\n\rxb　"],
  ["\n \r  \n\f  ","\n \r  \n\f  ","\n\n"," \r  \n\f  "," \r  \n\f  ","\n \r  \n\f  ","","","","\n \r  \n\f"],
  [" x\n\f\nb  a "," x\n\f\nb  a "," x\n\nb  a ","x\n\f\nb  a "," x\n\f\nb  a "," x\n\f\nb  a ","x\n\f\nb  a","x\n\f\nb  a "," x\n\f\nb  a"," x\n\f\nb  a"],
  ["\r\n\rax😀 　\n a\nb a a😀 \r\t　\rx","\r\n\rax😀 　\n a\nb a a😀 \r\t　\rx","\n\rax😀 　\n a\nb a a😀 \r\t　\rx","\rax😀 　\n a\nb a a😀 \r        　\rx","\r\n\rax😀 　\n a\nb a a😀 \r        　\rx","\r\n\rax😀 　\n a\nb a a😀 \r        　\rx","ax😀 　\n a\nb a a😀 \r\t　\rx","ax😀 　\n a\nb a a😀 \r\t　\rx","\r\n\rax😀 　\n a\nb a a😀 \r\t　\rx","\r\n\rax😀 　\n a\nb a a😀 \r\t　\r"],
  ["x  \f x\n\n　b \r  \r😀 \f","x  \f x\n\n　b \r  \r😀 \f","x  \f x\n\n　b \r  \r😀 \f","x  \f x\n\nb \r  \r😀 \f","x  \f x\n\n　b \r  \r😀 \f","x  \f x\n\n　b \r  \r😀 \f","x  \f x\n\n　b \r  \r😀","x  \f x\n\n　b \r  \r😀 \f","x  \f x\n\n　b \r  \r😀","  \f x\n\n　b \r  \r😀 \f"],
  ["\r\t😀\f   a\nxx \t\n\n\r ","\r\t😀\f   a\nxx \t\n\n\r ","\r\t😀\f   a\nxx \t\n\n","😀\f   a\nxx      \n\n\r ","\r        😀\f   a\nxx      \n\n\r ","\r        😀\f   a\nxx      \n\n\r ","😀\f   a\nxx","😀\f   a\nxx \t\n\n\r ","\r\t😀\f   a\nxx","\r\t😀\f   a\nxx \t\n\n\r "],
  ["  　\f\n\n\r😀\nab\r bax\n　😀\t","  　\f\n\n\r😀\nab\r bax\n　😀\t","\n\n\r😀\nab\r bax\n　😀\t","\r😀\nab\r bax\n　😀      ","　\f\n\n\r😀\nab\r bax\n　😀      ","  　\f\n\n\r😀\nab\r bax\n　😀      ","😀\nab\r bax\n　😀","😀\nab\r bax\n　😀\t","  　\f\n\n\r😀\nab\r bax\n　😀","　\f\n\n\r😀\nab\r bax\n　😀\t"],
  ["　\t \n \r","　\t \n \r","\n"," \r","　        \n\r","　        \n \r","","","","　\t \n \r"],
  ["x\r b \na　 \f😀 \f","x\r b \na　 \f😀 \f","x\r b \na　 \f😀 \f","x\r b \na　 \f😀 \f","x\r b \na　 \f😀 \f","x\r b \na　 \f😀 \f","x\r b \na　 \f😀","x\r b \na　 \f😀 \f","x\r b \na　 \f😀","\r b \na　 \f😀 \f"],
  ["aa  b\t\f \t\r \n \t\r\faa ","aa  b\t\f \t\r \n \t\r\faa ","aa  b\t\f \t\r \n \t\r\faa ","aa  b   \f       \r \naa ","aa  b   \f       \r \n\r\faa ","aa  b   \f       \r \n        \r\faa ","aa  b\t\f \t\r \n \t\r\faa","aa  b\t\f \t\r \n \t\r\faa ","aa  b\t\f \t\r \n \t\r\faa","aa  b\t\f \t\r \n \t\r\faa "]
];

test('dedent, cleandoc, expandtabs and strip match CPython on ' + CPYTHON.length + ' inputs', () => {
  for (const [s, dOld, dNew, cOld, cNew, exp, strip, lstrip, rstrip, stripSx] of CPYTHON) {
    const at = JSON.stringify(s);
    assert.equal(T.dedent(s, 'old'), dOld, 'dedent 3.12 ' + at);
    assert.equal(T.dedent(s, 'new'), dNew, 'dedent 3.14 ' + at);
    assert.equal(T.cleandoc(s, 'old'), cOld, 'cleandoc 3.12 ' + at);
    assert.equal(T.cleandoc(s, 'new'), cNew, 'cleandoc 3.13 ' + at);
    assert.equal(T.expandtabs(s), exp, 'expandtabs ' + at);
    assert.equal(T.pyStrip(s, 'strip'), strip, 'strip ' + at);
    assert.equal(T.pyStrip(s, 'lstrip'), lstrip, 'lstrip ' + at);
    assert.equal(T.pyStrip(s, 'rstrip'), rstrip, 'rstrip ' + at);
    assert.equal(T.pyStrip(s, 'strip', ' x'), stripSx, 'strip(" x") ' + at);
  }
});

test('applyUnits returns the shared result when every Python version agrees', () => {
  for (const [s, dOld, dNew, cOld, cNew] of CPYTHON) {
    const d = T.applyUnits('dedent', units(s));
    if (dOld === dNew) assert.deepEqual([d.ok, joined(d.out)], [true, dNew], JSON.stringify(s));
    else assert.deepEqual([d.ok, d.versions], [false, true], JSON.stringify(s));
    const c = T.applyUnits('cleandoc', units(s));
    if (cOld === cNew) assert.deepEqual([c.ok, joined(c.out)], [true, cNew], JSON.stringify(s));
    else assert.deepEqual([c.ok, c.versions], [false, true], JSON.stringify(s));
  }
});

test('a form feed on a blank line splits the dedent versions; it is refused, not guessed', () => {
  const r = T.applyUnits('dedent', units('  a\n  \f\n  b\n'));
  assert.equal(r.ok, false);
  assert.match(r.reason, /3\.13 and 3\.14/);
});

test('strip with explicit characters, and the names applyUnits accepts', () => {
  assert.equal(joined(T.applyUnits('strip:"\\n"', units('\n\nhi\n')).out), 'hi');
  assert.equal(joined(T.applyUnits('lstrip', units('  hi  ')).out), 'hi  ');
  assert.equal(joined(T.applyUnits('rstrip', units('  hi  ')).out), '  hi');
  assert.equal(T.applyUnits('strip:"😀"', units('x')).ok, false); // characters outside the BMP
  assert.equal(T.applyUnits('frobnicate', units('x')).ok, false);
});

// ---------------------------------------------------------------------------------------------
// Values filled in at runtime (OPAQUE)

test('dedent with a value: refused unless a literal line pins the margin to zero', () => {
  // indented text: a value with a line break could change the common margin
  assert.equal(T.applyUnits('dedent', withValue('\n    Answer this:\n    ', '\n    Thanks.\n')).ok, false);
  // a line that starts at column 0 with text: the margin is empty for any value
  const ok = T.applyUnits('dedent', withValue('Title\n  Name: ', '\n'));
  assert.equal(ok.ok, true);
  assert.equal(joined(ok.out), 'Title\n  Name: \u{FFFC}\n');
  // the spaces before a value at the start of a line could end up alone on a blank line
  assert.equal(T.applyUnits('dedent', withValue('Title\n  ', '\n')).ok, false);
  assert.equal(T.dedentIsExact(withValue('Title\n', ' tail')), true);
});

test('cleandoc with a value is refused', () => {
  assert.equal(T.applyUnits('cleandoc', withValue('Doc ', ' text')).ok, false);
});

test('strip with a value: exact only when no literal whitespace can be reached past the value', () => {
  assert.equal(joined(T.applyUnits('strip', withValue('\nHello ', '!\n')).out), 'Hello \u{FFFC}!');
  // "{a}\n\nAnswer" : if a is empty, the two line breaks are stripped too
  assert.equal(T.applyUnits('strip', withValue('', '\n\nAnswer')).ok, false);
  // "Hi {x}\n": if x is empty, the space after Hi goes
  assert.equal(T.applyUnits('strip', withValue('Hi ', '\n')).ok, false);
  // the other side removes it anyway
  assert.equal(joined(T.applyUnits('strip', withValue('  ', '  ')).out), '\u{FFFC}');
  assert.equal(T.stripIsExact(withValue('  ', '  '), 'strip', null), true);
  assert.equal(T.stripIsExact(withValue('  ', '  '), 'lstrip', null), false);
  assert.equal(T.applyUnits('rstrip', withValue('Hi ', '!')).ok, true);
});

test('a tab after a value has a width that depends on it (cleandoc expands tabs)', () => {
  assert.equal(T.expandtabsUnits(withValue('a', '\tb')).ok, false);
  assert.equal(T.expandtabsUnits(withValue('a', '\n\tb')).ok, true);
});

// ---------------------------------------------------------------------------------------------
// Edit contexts: forwardChunk recomputes the transform with one chunk replaced

function ctxFor(name, input, p0, p1) {
  const r = T.chunkContext(name, units(input), p0, p1);
  assert.ok(r.ok);
  return r.ctx;
}

test('forwardChunk gives the chunk value and refuses changes to the rest', () => {
  const input = '\n    Hello\n      there\n    ';
  const ctx = ctxFor('dedent', input, 0, input.length);
  assert.deepEqual(T.forwardChunk('dedent', input, ctx), { ok: true, value: '\nHello\n  there\n' });
  const two = 'Line one\n';
  const tail = '    indented';
  const c0 = ctxFor('dedent', two + tail, 0, two.length);
  // the first chunk may change as long as the other text keeps its runtime value
  assert.deepEqual(T.forwardChunk('dedent', 'Line 1\n', c0), { ok: true, value: 'Line 1\n' });
  // indenting the only line at column 0 would change what dedent removes from the other chunk
  const r = T.forwardChunk('dedent', '  Line 1\n', c0);
  assert.equal(r.ok, false);
  assert.match(r.reason, /other text/);
});

test('inverseChunk proposals round-trip through forwardChunk', () => {
  const cases = [
    ['dedent', '\n    Hello\n      there\n    ', ['\nHi\n', '\nA\n  B\n\nC\n', 'x', '\n😀 中文\n']],
    ['cleandoc', '\n    Summary.\n\n    Details.\n    ', ['Short.', 'One\n\nTwo', 'A\n  indented']],
    ['strip', '  padded  ', ['new', 'two words', '']],
    ['lstrip', '\n\nText', ['Other']],
    ['rstrip', 'Text\n\n', ['Other']],
  ];
  for (const [name, input, values] of cases) {
    const ctx = ctxFor(name, input, 0, input.length);
    for (const v of values) {
      const inv = T.inverseChunk(name, v, ctx);
      assert.ok(inv.ok);
      assert.deepEqual(T.forwardChunk(name, inv.value, ctx), { ok: true, value: v }, name + ' ' + JSON.stringify(v));
    }
  }
});

test('dedent inverse keeps the closing quotes indentation', () => {
  const input = '\n    Hello\n    ';
  const ctx = ctxFor('dedent', input, 0, input.length);
  assert.deepEqual(T.inverseChunk('dedent', '\nBye\n', ctx), { ok: true, value: '\n    Bye\n    ' });
});

test('values impossible to keep are refused by the forward check', () => {
  const input = '\n    Hello\n    ';
  const ctx = ctxFor('dedent', input, 0, input.length);
  const inv = T.inverseChunk('dedent', '\n   \n', ctx); // a line of spaces: dedent empties it
  assert.equal(T.forwardChunk('dedent', inv.value, ctx).value === '\n   \n', false);
  const s = ctxFor('strip', ' x ', 0, 3);
  assert.notEqual(T.forwardChunk('strip', T.inverseChunk('strip', ' y ', s).value, s).value, ' y ');
});

test('split ops: the chunk must stay text and every field must stay where it was', () => {
  const ctx = { input: 'Hi {name}, bye', values: [], p0: 0, p1: 3 };
  assert.deepEqual(T.forwardChunk('format', 'Hello ', ctx), { ok: true, value: 'Hello ' });
  assert.deepEqual(T.forwardChunk('format', 'Use {{x}} ', ctx), { ok: true, value: 'Use {x} ' });
  assert.equal(T.forwardChunk('format', 'Hi {', ctx).ok, false);
  assert.equal(T.forwardChunk('format', 'Hi {other} ', ctx).ok, false);
  assert.deepEqual(T.inverseChunk('format', 'a{b}', ctx), { ok: true, value: 'a{{b}}' });
  const pct = { input: 'Off: %d%% now', values: [], p0: 0, p1: 5 };
  assert.deepEqual(T.forwardChunk('percent', 'Save 100%% ', pct), { ok: true, value: 'Save 100% ' });
  assert.equal(T.forwardChunk('percent', 'Save %s ', pct).ok, false);
  assert.deepEqual(T.inverseChunk('percent', '5% off', pct), { ok: true, value: '5%% off' });
});

test('split ops refuse text that a value next to it could change', () => {
  const MARK = T.MARK;
  // a value before the chunk in a template: braces after it are not safe
  const tpl = { input: 'Lang ' + MARK + ': ask', values: [{ at: 5, unknown: true }], p0: 6, p1: 11 };
  assert.deepEqual(T.forwardChunk('template', ': ask', tpl), { ok: true, value: ': ask' });
  assert.equal(T.forwardChunk('template', ': {{q}}', tpl).ok, false);
  // replace("NAME", x): text next to a value must not complete "NAME"
  const rep = { input: 'Hi ' + MARK + 'AME!', values: [{ at: 3, unknown: true }], p0: 4, p1: 8 };
  assert.equal(T.forwardChunk('replace:"NAME"', 'AME!', rep).ok, false);
  const rep2 = { input: 'Hi ' + MARK + '!', values: [{ at: 3, unknown: true }], p0: 4, p1: 5 };
  assert.deepEqual(T.forwardChunk('replace:"NAME"', '.', rep2), { ok: true, value: '.' });
  assert.equal(T.forwardChunk('replace:"NAME"', 'xNAME', rep2).ok, false);
});

test('a missing or broken edit context is refused', () => {
  assert.equal(T.forwardChunk('dedent', 'x', null).ok, false);
  assert.equal(T.forwardChunk('dedent', 'x', { input: 'ab', p0: 1, p1: 5 }).ok, false);
  assert.equal(T.inverseChunk('strip', 'x', {}).ok, false);
  assert.equal(T.chunkContext('format', [], 0, 0).ok, false);
});
