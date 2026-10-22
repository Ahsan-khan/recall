'use strict';

/**
 * The JS template-tag ports (src/core/js/tags.js) against known outputs of the real published
 * packages, and the version detection that picks which ported behaviour applies (versions.js).
 *
 * KNOWN was produced by running the published npm packages themselves (dedent 0.1.1 ... 1.7.2,
 * ts-dedent 1.2.0 ... 2.3.0, outdent 0.4.1 ... 0.8.0, common-tags 1.4.0 ... 1.8.2) on the
 * templates below, in a scratch folder. Values were private-use sentinels (U+E000, U+E001).
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const tags = require('../../src/core/js/tags');
const versions = require('../../src/core/js/versions');
const strings = require('../../src/core/js/strings');

const KNOWN = {
  templates: {
    basic: '\n  You are a code tutor.\n\n  Explain one concept at a time.\n',
    nested: '\n      You are a weather reporter.\n        Mention the temperature first.\n      Then the wind.\n    ',
    firstLine: 'First line\n    second line\n    third line',
    tabs: '\n\tTabbed line\n\t\tdeeper\n\tback\n',
    escapes: '\n  Line one\\nstill one\n  A \\`tick\\` and \\${not} a value\n  Tab:\\tend\n',
    continuation: '\n  Joined \\\n  here\n  next\n',
    values: '\n  Hello ${v[0]},\n    welcome to ${v[1]}.\n  Bye\n',
    crlf: '\r\n  Windows line\r\n    deeper\r\n  back\r\n',
    blankLines: '\n\n  After a blank line\n\n  End\n\n',
    oneLine: '\n  What is the weather\n  like today?\n',
    unicode: '\n  Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\n    ok\n',
  },
  call: '\n    Called with a string\n      keeps relative indent\n    ',
  opt: '\n  Keep \\n raw\n    and spaces  \n',
  self: '\n      ${tag}\n    Indented by the marker\n      deeper\n',
  out: {
    basic: {
      dedent: {
        d01: '\nYou are a code tutor.\n\nExplain one concept at a time.\n',
        d02: 'You are a code tutor.\n\nExplain one concept at a time.',
        d04: 'You are a code tutor.\n\nExplain one concept at a time.',
        d06: 'You are a code tutor.\n\nExplain one concept at a time.',
        d07: 'You are a code tutor.\n\nExplain one concept at a time.',
        d10: 'You are a code tutor.\n\nExplain one concept at a time.',
        d14: 'You are a code tutor.\n\nExplain one concept at a time.',
        d150: 'You are a code tutor.\n\nExplain one concept at a time.',
        d152: 'You are a code tutor.\n\nExplain one concept at a time.',
        d16: 'You are a code tutor.\n\nExplain one concept at a time.',
        d171: 'You are a code tutor.\n\nExplain one concept at a time.',
        d172: 'You are a code tutor.\n\nExplain one concept at a time.',
      },
      'ts-dedent': {
        t1: 'You are a code tutor.\n\nExplain one concept at a time.',
        t20: 'You are a code tutor.\n\nExplain one concept at a time.',
        t21: 'You are a code tutor.\n\nExplain one concept at a time.',
        t211: 'You are a code tutor.\n\nExplain one concept at a time.',
      },
      outdent: { o4: 'You are a code tutor.\n\nExplain one concept at a time.', o5: 'You are a code tutor.\n\nExplain one concept at a time.', o8: 'You are a code tutor.\n\nExplain one concept at a time.' },
      stripIndent: {
        c14: 'You are a code tutor.\n\nExplain one concept at a time.',
        c15: 'You are a code tutor.\n\nExplain one concept at a time.',
        c151: 'You are a code tutor.\n\nExplain one concept at a time.',
        c16: 'You are a code tutor.\n\nExplain one concept at a time.',
        c181: 'You are a code tutor.\n\nExplain one concept at a time.\n',
      },
      stripIndents: {
        c14: 'You are a code tutor.\n\nExplain one concept at a time.',
        c15: 'You are a code tutor.\nExplain one concept at a time.',
        c151: 'You are a code tutor.\n\nExplain one concept at a time.',
        c16: 'You are a code tutor.\n\nExplain one concept at a time.',
        c181: 'You are a code tutor.\n\nExplain one concept at a time.\n',
      },
      oneLine: {
        c14: 'You are a code tutor. Explain one concept at a time.',
        c15: 'You are a code tutor. Explain one concept at a time.',
        c151: 'You are a code tutor. Explain one concept at a time.',
        c16: 'You are a code tutor. Explain one concept at a time.',
        c181: 'You are a code tutor. Explain one concept at a time.',
      },
      oneLineTrim: {
        c14: 'You are a code tutor.Explain one concept at a time.',
        c15: 'You are a code tutor.Explain one concept at a time.',
        c151: 'You are a code tutor.Explain one concept at a time.',
        c16: 'You are a code tutor.Explain one concept at a time.',
        c181: 'You are a code tutor.Explain one concept at a time.',
      },
      html: {
        c14: 'You are a code tutor.\n\nExplain one concept at a time.',
        c15: 'You are a code tutor.\n\nExplain one concept at a time.',
        c151: 'You are a code tutor.\n\nExplain one concept at a time.',
        c16: 'You are a code tutor.\n\nExplain one concept at a time.',
        c181: 'You are a code tutor.\n\nExplain one concept at a time.\n',
      },
      codeBlock: {
        c14: 'You are a code tutor.\n\nExplain one concept at a time.',
        c15: 'You are a code tutor.\n\nExplain one concept at a time.',
        c151: 'You are a code tutor.\n\nExplain one concept at a time.',
        c16: 'You are a code tutor.\n\nExplain one concept at a time.',
        c181: 'You are a code tutor.\n\nExplain one concept at a time.\n',
      },
      source: {
        c14: 'You are a code tutor.\n\nExplain one concept at a time.',
        c15: 'You are a code tutor.\n\nExplain one concept at a time.',
        c151: 'You are a code tutor.\n\nExplain one concept at a time.',
        c16: 'You are a code tutor.\n\nExplain one concept at a time.',
        c181: 'You are a code tutor.\n\nExplain one concept at a time.\n',
      },
    },
    nested: {
      dedent: {
        d01: '\nYou are a weather reporter.\nMention the temperature first.\nThen the wind.\n',
        d02: 'You are a weather reporter.\n  Mention the temperature first.\nThen the wind.',
        d04: 'You are a weather reporter.\n  Mention the temperature first.\nThen the wind.',
        d06: 'You are a weather reporter.\n  Mention the temperature first.\nThen the wind.',
        d07: 'You are a weather reporter.\n  Mention the temperature first.\nThen the wind.',
        d10: 'You are a weather reporter.\n  Mention the temperature first.\nThen the wind.',
        d14: 'You are a weather reporter.\n  Mention the temperature first.\nThen the wind.',
        d150: 'You are a weather reporter.\n  Mention the temperature first.\nThen the wind.',
        d152: 'You are a weather reporter.\n  Mention the temperature first.\nThen the wind.',
        d16: 'You are a weather reporter.\n  Mention the temperature first.\nThen the wind.',
        d171: 'You are a weather reporter.\n  Mention the temperature first.\nThen the wind.',
        d172: 'You are a weather reporter.\n  Mention the temperature first.\nThen the wind.',
      },
      'ts-dedent': {
        t1: 'You are a weather reporter.\n  Mention the temperature first.\nThen the wind.',
        t20: 'You are a weather reporter.\n  Mention the temperature first.\nThen the wind.',
        t21: 'You are a weather reporter.\n  Mention the temperature first.\nThen the wind.',
        t211: 'You are a weather reporter.\n  Mention the temperature first.\nThen the wind.',
      },
      outdent: { o4: 'You are a weather reporter.\n  Mention the temperature first.\nThen the wind.', o5: 'You are a weather reporter.\n  Mention the temperature first.\nThen the wind.', o8: 'You are a weather reporter.\n  Mention the temperature first.\nThen the wind.' },
      stripIndent: {
        c14: 'You are a weather reporter.\n  Mention the temperature first.\nThen the wind.',
        c15: 'You are a weather reporter.\n  Mention the temperature first.\nThen the wind.',
        c151: 'You are a weather reporter.\n  Mention the temperature first.\nThen the wind.',
        c16: 'You are a weather reporter.\n  Mention the temperature first.\nThen the wind.',
        c181: 'You are a weather reporter.\n  Mention the temperature first.\nThen the wind.\n',
      },
      stripIndents: {
        c14: 'You are a weather reporter.\nMention the temperature first.\nThen the wind.',
        c15: 'You are a weather reporter.\nMention the temperature first.\nThen the wind.',
        c151: 'You are a weather reporter.\nMention the temperature first.\nThen the wind.',
        c16: 'You are a weather reporter.\nMention the temperature first.\nThen the wind.',
        c181: 'You are a weather reporter.\nMention the temperature first.\nThen the wind.\n',
      },
      oneLine: {
        c14: 'You are a weather reporter. Mention the temperature first. Then the wind.',
        c15: 'You are a weather reporter. Mention the temperature first. Then the wind.',
        c151: 'You are a weather reporter. Mention the temperature first. Then the wind.',
        c16: 'You are a weather reporter. Mention the temperature first. Then the wind.',
        c181: 'You are a weather reporter. Mention the temperature first. Then the wind.',
      },
      oneLineTrim: {
        c14: 'You are a weather reporter.Mention the temperature first.Then the wind.',
        c15: 'You are a weather reporter.Mention the temperature first.Then the wind.',
        c151: 'You are a weather reporter.Mention the temperature first.Then the wind.',
        c16: 'You are a weather reporter.Mention the temperature first.Then the wind.',
        c181: 'You are a weather reporter.Mention the temperature first.Then the wind.',
      },
      html: {
        c14: 'You are a weather reporter.\n  Mention the temperature first.\nThen the wind.',
        c15: 'You are a weather reporter.\n  Mention the temperature first.\nThen the wind.',
        c151: 'You are a weather reporter.\n  Mention the temperature first.\nThen the wind.',
        c16: 'You are a weather reporter.\n  Mention the temperature first.\nThen the wind.',
        c181: 'You are a weather reporter.\n  Mention the temperature first.\nThen the wind.\n',
      },
      codeBlock: {
        c14: 'You are a weather reporter.\n  Mention the temperature first.\nThen the wind.',
        c15: 'You are a weather reporter.\n  Mention the temperature first.\nThen the wind.',
        c151: 'You are a weather reporter.\n  Mention the temperature first.\nThen the wind.',
        c16: 'You are a weather reporter.\n  Mention the temperature first.\nThen the wind.',
        c181: 'You are a weather reporter.\n  Mention the temperature first.\nThen the wind.\n',
      },
      source: {
        c14: 'You are a weather reporter.\n  Mention the temperature first.\nThen the wind.',
        c15: 'You are a weather reporter.\n  Mention the temperature first.\nThen the wind.',
        c151: 'You are a weather reporter.\n  Mention the temperature first.\nThen the wind.',
        c16: 'You are a weather reporter.\n  Mention the temperature first.\nThen the wind.',
        c181: 'You are a weather reporter.\n  Mention the temperature first.\nThen the wind.\n',
      },
    },
    firstLine: {
      dedent: {
        d01: 'First line\nsecond line\nthird line',
        d02: 'First line\nsecond line\nthird line',
        d04: 'First line\nsecond line\nthird line',
        d06: 'First line\nsecond line\nthird line',
        d07: 'First line\nsecond line\nthird line',
        d10: 'First line\nsecond line\nthird line',
        d14: 'First line\nsecond line\nthird line',
        d150: 'First line\nsecond line\nthird line',
        d152: 'First line\nsecond line\nthird line',
        d16: 'First line\nsecond line\nthird line',
        d171: 'First line\nsecond line\nthird line',
        d172: 'First line\nsecond line\nthird line',
      },
      'ts-dedent': {
        t1: 'First line\nsecond line\nthird line',
        t20: 'First line\nsecond line\nthird line',
        t21: 'First line\nsecond line\nthird line',
        t211: 'First line\nsecond line\nthird line',
      },
      outdent: { o4: 'First line\nsecond line\nthird line', o5: 'First line\nsecond line\nthird line', o8: 'First line\nsecond line\nthird line' },
      stripIndent: {
        c14: 'First line\n    second line\n    third line',
        c15: 'First line\n    second line\n    third line',
        c151: 'First line\n    second line\n    third line',
        c16: 'First line\n    second line\n    third line',
        c181: 'First line\n    second line\n    third line',
      },
      stripIndents: {
        c14: 'First line\nsecond line\nthird line',
        c15: 'First line\nsecond line\nthird line',
        c151: 'First line\nsecond line\nthird line',
        c16: 'First line\nsecond line\nthird line',
        c181: 'First line\nsecond line\nthird line',
      },
      oneLine: {
        c14: 'First line second line third line',
        c15: 'First line second line third line',
        c151: 'First line second line third line',
        c16: 'First line second line third line',
        c181: 'First line second line third line',
      },
      oneLineTrim: {
        c14: 'First linesecond linethird line',
        c15: 'First linesecond linethird line',
        c151: 'First linesecond linethird line',
        c16: 'First linesecond linethird line',
        c181: 'First linesecond linethird line',
      },
      html: {
        c14: 'First line\n    second line\n    third line',
        c15: 'First line\n    second line\n    third line',
        c151: 'First line\n    second line\n    third line',
        c16: 'First line\n    second line\n    third line',
        c181: 'First line\n    second line\n    third line',
      },
      codeBlock: {
        c14: 'First line\n    second line\n    third line',
        c15: 'First line\n    second line\n    third line',
        c151: 'First line\n    second line\n    third line',
        c16: 'First line\n    second line\n    third line',
        c181: 'First line\n    second line\n    third line',
      },
      source: {
        c14: 'First line\n    second line\n    third line',
        c15: 'First line\n    second line\n    third line',
        c151: 'First line\n    second line\n    third line',
        c16: 'First line\n    second line\n    third line',
        c181: 'First line\n    second line\n    third line',
      },
    },
    tabs: {
      dedent: {
        d01: '\nTabbed line\ndeeper\nback\n',
        d02: '\n\tTabbed line\n\t\tdeeper\n\tback\n',
        d04: 'Tabbed line\n\t\tdeeper\n\tback',
        d06: 'Tabbed line\n\t\tdeeper\n\tback',
        d07: 'Tabbed line\n\t\tdeeper\n\tback',
        d10: 'Tabbed line\n\tdeeper\nback',
        d14: 'Tabbed line\n\tdeeper\nback',
        d150: 'Tabbed line\n\tdeeper\nback',
        d152: 'Tabbed line\n\tdeeper\nback',
        d16: 'Tabbed line\n\tdeeper\nback',
        d171: 'Tabbed line\n\tdeeper\nback',
        d172: 'Tabbed line\n\tdeeper\nback',
      },
      'ts-dedent': {
        t1: 'Tabbed line\n\tdeeper\nback',
        t20: 'Tabbed line\n\tdeeper\nback',
        t21: 'Tabbed line\n\tdeeper\nback',
        t211: 'Tabbed line\n\tdeeper\nback',
      },
      outdent: { o4: 'Tabbed line\n\tdeeper\nback', o5: 'Tabbed line\n\tdeeper\nback', o8: 'Tabbed line\n\tdeeper\nback' },
      stripIndent: {
        c14: 'Tabbed line\n\tdeeper\nback',
        c15: 'Tabbed line\n\tdeeper\nback',
        c151: 'Tabbed line\n\tdeeper\nback',
        c16: 'Tabbed line\n\tdeeper\nback',
        c181: 'Tabbed line\n\tdeeper\nback\n',
      },
      stripIndents: {
        c14: 'Tabbed line\ndeeper\nback',
        c15: 'Tabbed line\ndeeper\nback',
        c151: 'Tabbed line\ndeeper\nback',
        c16: 'Tabbed line\ndeeper\nback',
        c181: 'Tabbed line\ndeeper\nback\n',
      },
      oneLine: {
        c14: 'Tabbed line deeper back',
        c15: 'Tabbed line deeper back',
        c151: 'Tabbed line deeper back',
        c16: 'Tabbed line deeper back',
        c181: 'Tabbed line deeper back',
      },
      oneLineTrim: {
        c14: 'Tabbed linedeeperback',
        c15: 'Tabbed linedeeperback',
        c151: 'Tabbed linedeeperback',
        c16: 'Tabbed linedeeperback',
        c181: 'Tabbed linedeeperback',
      },
      html: {
        c14: 'Tabbed line\n\tdeeper\nback',
        c15: 'Tabbed line\n\tdeeper\nback',
        c151: 'Tabbed line\n\tdeeper\nback',
        c16: 'Tabbed line\n\tdeeper\nback',
        c181: 'Tabbed line\n\tdeeper\nback\n',
      },
      codeBlock: {
        c14: 'Tabbed line\n\tdeeper\nback',
        c15: 'Tabbed line\n\tdeeper\nback',
        c151: 'Tabbed line\n\tdeeper\nback',
        c16: 'Tabbed line\n\tdeeper\nback',
        c181: 'Tabbed line\n\tdeeper\nback\n',
      },
      source: {
        c14: 'Tabbed line\n\tdeeper\nback',
        c15: 'Tabbed line\n\tdeeper\nback',
        c151: 'Tabbed line\n\tdeeper\nback',
        c16: 'Tabbed line\n\tdeeper\nback',
        c181: 'Tabbed line\n\tdeeper\nback\n',
      },
    },
    escapes: {
      dedent: {
        d01: '\nLine one\\nstill one\nA \\`tick\\` and \\${not} a value\nTab:\\tend\n',
        d02: 'Line one\\nstill one\nA \\`tick\\` and \\${not} a value\nTab:\\tend',
        d04: 'Line one\\nstill one\nA \\`tick\\` and \\${not} a value\nTab:\\tend',
        d06: 'Line one\nstill one\nA `tick` and \\${not} a value\nTab:\\tend',
        d07: 'Line one\nstill one\nA `tick` and \\${not} a value\nTab:\\tend',
        d10: 'Line one\nstill one\nA `tick` and \\${not} a value\nTab:\\tend',
        d14: 'Line one\nstill one\nA `tick` and ${not} a value\nTab:\\tend',
        d150: 'Line one\nstill one\nA `tick` and ${not} a value\nTab:\\tend',
        d152: 'Line one\nstill one\nA `tick` and ${not} a value\nTab:\\tend',
        d16: 'Line one\nstill one\nA `tick` and ${not} a value\nTab:\\tend',
        d171: 'Line one\nstill one\nA `tick` and ${not} a value\nTab:\\tend',
        d172: 'Line one\nstill one\nA `tick` and ${not} a value\nTab:\tend',
      },
      'ts-dedent': {
        t1: 'Line one\\nstill one\nA \\`tick\\` and \\${not} a value\nTab:\\tend',
        t20: 'Line one\\nstill one\nA \\`tick\\` and \\${not} a value\nTab:\\tend',
        t21: '  Line one\nstill one\n  A `tick` and ${not} a value\n  Tab:\tend',
        t211: '  Line one\nstill one\n  A `tick` and ${not} a value\n  Tab:\tend',
      },
      outdent: { o4: 'Line one\nill one\nA `tick` and ${not} a value\nTab:\tend', o5: 'Line one\nill one\nA `tick` and ${not} a value\nTab:\tend', o8: 'Line one\nill one\nA `tick` and ${not} a value\nTab:\tend' },
      stripIndent: {
        c14: 'Line one\nstill one\n  A `tick` and ${not} a value\n  Tab:\tend',
        c15: 'Line one\nstill one\n  A `tick` and ${not} a value\n  Tab:\tend',
        c151: 'Line one\nstill one\n  A `tick` and ${not} a value\n  Tab:\tend',
        c16: 'Line one\nstill one\n  A `tick` and ${not} a value\n  Tab:\tend',
        c181: '  Line one\nstill one\n  A `tick` and ${not} a value\n  Tab:\tend\n',
      },
      stripIndents: {
        c14: 'Line one\nstill one\nA `tick` and ${not} a value\nTab:\tend',
        c15: 'Line one\nstill one\nA `tick` and ${not} a value\nTab:\tend',
        c151: 'Line one\nstill one\nA `tick` and ${not} a value\nTab:\tend',
        c16: 'Line one\nstill one\nA `tick` and ${not} a value\nTab:\tend',
        c181: 'Line one\nstill one\nA `tick` and ${not} a value\nTab:\tend\n',
      },
      oneLine: {
        c14: 'Line one still one A `tick` and ${not} a value Tab: end',
        c15: 'Line one still one A `tick` and ${not} a value Tab:\tend',
        c151: 'Line one still one A `tick` and ${not} a value Tab:\tend',
        c16: 'Line one still one A `tick` and ${not} a value Tab:\tend',
        c181: 'Line one still one A `tick` and ${not} a value Tab:\tend',
      },
      oneLineTrim: {
        c14: 'Line one\nstill oneA `tick` and ${not} a valueTab:\tend',
        c15: 'Line onestill oneA `tick` and ${not} a valueTab:\tend',
        c151: 'Line onestill oneA `tick` and ${not} a valueTab:\tend',
        c16: 'Line onestill oneA `tick` and ${not} a valueTab:\tend',
        c181: 'Line onestill oneA `tick` and ${not} a valueTab:\tend',
      },
      html: {
        c14: 'Line one\nstill one\n  A `tick` and ${not} a value\n  Tab:\tend',
        c15: 'Line one\nstill one\n  A `tick` and ${not} a value\n  Tab:\tend',
        c151: 'Line one\nstill one\n  A `tick` and ${not} a value\n  Tab:\tend',
        c16: 'Line one\nstill one\n  A `tick` and ${not} a value\n  Tab:\tend',
        c181: '  Line one\nstill one\n  A `tick` and ${not} a value\n  Tab:\tend\n',
      },
      codeBlock: {
        c14: 'Line one\nstill one\n  A `tick` and ${not} a value\n  Tab:\tend',
        c15: 'Line one\nstill one\n  A `tick` and ${not} a value\n  Tab:\tend',
        c151: 'Line one\nstill one\n  A `tick` and ${not} a value\n  Tab:\tend',
        c16: 'Line one\nstill one\n  A `tick` and ${not} a value\n  Tab:\tend',
        c181: '  Line one\nstill one\n  A `tick` and ${not} a value\n  Tab:\tend\n',
      },
      source: {
        c14: 'Line one\nstill one\n  A `tick` and ${not} a value\n  Tab:\tend',
        c15: 'Line one\nstill one\n  A `tick` and ${not} a value\n  Tab:\tend',
        c151: 'Line one\nstill one\n  A `tick` and ${not} a value\n  Tab:\tend',
        c16: 'Line one\nstill one\n  A `tick` and ${not} a value\n  Tab:\tend',
        c181: '  Line one\nstill one\n  A `tick` and ${not} a value\n  Tab:\tend\n',
      },
    },
    continuation: {
      dedent: {
        d01: '\nJoined here\nnext\n',
        d02: 'Joined here\nnext',
        d04: 'Joined here\nnext',
        d06: 'Joined here\nnext',
        d07: 'Joined here\nnext',
        d10: 'Joined here\nnext',
        d14: 'Joined here\nnext',
        d150: 'Joined here\nnext',
        d152: 'Joined here\nnext',
        d16: 'Joined here\nnext',
        d171: 'Joined here\nnext',
        d172: 'Joined here\nnext',
      },
      'ts-dedent': {
        t1: 'Joined \\\nhere\nnext',
        t20: 'Joined \\\nhere\nnext',
        t21: 'Joined   here\nnext',
        t211: 'Joined   here\nnext',
      },
      outdent: { o4: 'Joined   here\nnext', o5: 'Joined   here\nnext', o8: 'Joined   here\nnext' },
      stripIndent: {
        c14: 'Joined   here\nnext',
        c15: 'Joined   here\nnext',
        c151: 'Joined   here\nnext',
        c16: 'Joined   here\nnext',
        c181: 'Joined   here\nnext\n',
      },
      stripIndents: {
        c14: 'Joined   here\nnext',
        c15: 'Joined   here\nnext',
        c151: 'Joined   here\nnext',
        c16: 'Joined   here\nnext',
        c181: 'Joined   here\nnext\n',
      },
      oneLine: {
        c14: 'Joined here next',
        c15: 'Joined   here next',
        c151: 'Joined   here next',
        c16: 'Joined   here next',
        c181: 'Joined   here next',
      },
      oneLineTrim: {
        c14: 'Joined   herenext',
        c15: 'Joined   herenext',
        c151: 'Joined   herenext',
        c16: 'Joined   herenext',
        c181: 'Joined   herenext',
      },
      html: {
        c14: 'Joined   here\nnext',
        c15: 'Joined   here\nnext',
        c151: 'Joined   here\nnext',
        c16: 'Joined   here\nnext',
        c181: 'Joined   here\nnext\n',
      },
      codeBlock: {
        c14: 'Joined   here\nnext',
        c15: 'Joined   here\nnext',
        c151: 'Joined   here\nnext',
        c16: 'Joined   here\nnext',
        c181: 'Joined   here\nnext\n',
      },
      source: {
        c14: 'Joined   here\nnext',
        c15: 'Joined   here\nnext',
        c151: 'Joined   here\nnext',
        c16: 'Joined   here\nnext',
        c181: 'Joined   here\nnext\n',
      },
    },
    values: {
      dedent: {
        d01: '\nHello \u{E000},\nwelcome to \u{E001}.\nBye\n',
        d02: 'Hello \u{E000},\n  welcome to \u{E001}.\nBye',
        d04: 'Hello \u{E000},\n  welcome to \u{E001}.\nBye',
        d06: 'Hello \u{E000},\n  welcome to \u{E001}.\nBye',
        d07: 'Hello \u{E000},\n  welcome to \u{E001}.\nBye',
        d10: 'Hello \u{E000},\n  welcome to \u{E001}.\nBye',
        d14: 'Hello \u{E000},\n  welcome to \u{E001}.\nBye',
        d150: 'Hello \u{E000},\n  welcome to \u{E001}.\nBye',
        d152: 'Hello \u{E000},\n  welcome to \u{E001}.\nBye',
        d16: 'Hello \u{E000},\n  welcome to \u{E001}.\nBye',
        d171: 'Hello \u{E000},\n  welcome to \u{E001}.\nBye',
        d172: 'Hello \u{E000},\n  welcome to \u{E001}.\nBye',
      },
      'ts-dedent': {
        t1: 'Hello \u{E000},\n  welcome to \u{E001}.\nBye',
        t20: 'Hello \u{E000},\n  welcome to \u{E001}.\nBye',
        t21: 'Hello \u{E000},\n  welcome to \u{E001}.\nBye',
        t211: 'Hello \u{E000},\n  welcome to \u{E001}.\nBye',
      },
      outdent: { o4: 'Hello \u{E000},\n  welcome to \u{E001}.\nBye', o5: 'Hello \u{E000},\n  welcome to \u{E001}.\nBye', o8: 'Hello \u{E000},\n  welcome to \u{E001}.\nBye' },
      stripIndent: {
        c14: 'Hello \u{E000},\n  welcome to \u{E001}.\nBye',
        c15: 'Hello \u{E000},\n  welcome to \u{E001}.\nBye',
        c151: 'Hello \u{E000},\n  welcome to \u{E001}.\nBye',
        c16: 'Hello \u{E000},\n  welcome to \u{E001}.\nBye',
        c181: 'Hello \u{E000},\n  welcome to \u{E001}.\nBye\n',
      },
      stripIndents: {
        c14: 'Hello \u{E000},\nwelcome to \u{E001}.\nBye',
        c15: 'Hello \u{E000},\nwelcome to \u{E001}.\nBye',
        c151: 'Hello \u{E000},\nwelcome to \u{E001}.\nBye',
        c16: 'Hello \u{E000},\nwelcome to \u{E001}.\nBye',
        c181: 'Hello \u{E000},\nwelcome to \u{E001}.\nBye\n',
      },
      oneLine: {
        c14: 'Hello \u{E000}, welcome to \u{E001}. Bye',
        c15: 'Hello \u{E000}, welcome to \u{E001}. Bye',
        c151: 'Hello \u{E000}, welcome to \u{E001}. Bye',
        c16: 'Hello \u{E000}, welcome to \u{E001}. Bye',
        c181: 'Hello \u{E000}, welcome to \u{E001}. Bye',
      },
      oneLineTrim: {
        c14: 'Hello \u{E000},welcome to \u{E001}.Bye',
        c15: 'Hello \u{E000},welcome to \u{E001}.Bye',
        c151: 'Hello \u{E000},welcome to \u{E001}.Bye',
        c16: 'Hello \u{E000},welcome to \u{E001}.Bye',
        c181: 'Hello \u{E000},welcome to \u{E001}.Bye',
      },
      html: {
        c14: 'Hello \u{E000},\n  welcome to \u{E001}.\nBye',
        c15: 'Hello \u{E000},\n  welcome to \u{E001}.\nBye',
        c151: 'Hello \u{E000},\n  welcome to \u{E001}.\nBye',
        c16: 'Hello \u{E000},\n  welcome to \u{E001}.\nBye',
        c181: 'Hello \u{E000},\n  welcome to \u{E001}.\nBye\n',
      },
      codeBlock: {
        c14: 'Hello \u{E000},\n  welcome to \u{E001}.\nBye',
        c15: 'Hello \u{E000},\n  welcome to \u{E001}.\nBye',
        c151: 'Hello \u{E000},\n  welcome to \u{E001}.\nBye',
        c16: 'Hello \u{E000},\n  welcome to \u{E001}.\nBye',
        c181: 'Hello \u{E000},\n  welcome to \u{E001}.\nBye\n',
      },
      source: {
        c14: 'Hello \u{E000},\n  welcome to \u{E001}.\nBye',
        c15: 'Hello \u{E000},\n  welcome to \u{E001}.\nBye',
        c151: 'Hello \u{E000},\n  welcome to \u{E001}.\nBye',
        c16: 'Hello \u{E000},\n  welcome to \u{E001}.\nBye',
        c181: 'Hello \u{E000},\n  welcome to \u{E001}.\nBye\n',
      },
    },
    crlf: {
      dedent: {
        d01: '\nWindows line\ndeeper\nback\n',
        d02: 'Windows line\n  deeper\nback',
        d04: 'Windows line\n  deeper\nback',
        d06: 'Windows line\n  deeper\nback',
        d07: 'Windows line\n  deeper\nback',
        d10: 'Windows line\n  deeper\nback',
        d14: 'Windows line\n  deeper\nback',
        d150: 'Windows line\n  deeper\nback',
        d152: 'Windows line\n  deeper\nback',
        d16: 'Windows line\n  deeper\nback',
        d171: 'Windows line\n  deeper\nback',
        d172: 'Windows line\n  deeper\nback',
      },
      'ts-dedent': {
        t1: 'Windows line\n  deeper\nback',
        t20: 'Windows line\n  deeper\nback',
        t21: 'Windows line\n  deeper\nback',
        t211: 'Windows line\n  deeper\nback',
      },
      outdent: { o4: 'Windows line\n  deeper\nback', o5: 'Windows line\n  deeper\nback', o8: 'Windows line\n  deeper\nback' },
      stripIndent: {
        c14: 'Windows line\n  deeper\nback',
        c15: 'Windows line\n  deeper\nback',
        c151: 'Windows line\n  deeper\nback',
        c16: 'Windows line\n  deeper\nback',
        c181: 'Windows line\n  deeper\nback\n',
      },
      stripIndents: {
        c14: 'Windows line\ndeeper\nback',
        c15: 'Windows line\ndeeper\nback',
        c151: 'Windows line\ndeeper\nback',
        c16: 'Windows line\ndeeper\nback',
        c181: 'Windows line\ndeeper\nback\n',
      },
      oneLine: {
        c14: 'Windows line deeper back',
        c15: 'Windows line deeper back',
        c151: 'Windows line deeper back',
        c16: 'Windows line deeper back',
        c181: 'Windows line deeper back',
      },
      oneLineTrim: {
        c14: 'Windows linedeeperback',
        c15: 'Windows linedeeperback',
        c151: 'Windows linedeeperback',
        c16: 'Windows linedeeperback',
        c181: 'Windows linedeeperback',
      },
      html: {
        c14: 'Windows line\n  deeper\nback',
        c15: 'Windows line\n  deeper\nback',
        c151: 'Windows line\n  deeper\nback',
        c16: 'Windows line\n  deeper\nback',
        c181: 'Windows line\n  deeper\nback\n',
      },
      codeBlock: {
        c14: 'Windows line\n  deeper\nback',
        c15: 'Windows line\n  deeper\nback',
        c151: 'Windows line\n  deeper\nback',
        c16: 'Windows line\n  deeper\nback',
        c181: 'Windows line\n  deeper\nback\n',
      },
      source: {
        c14: 'Windows line\n  deeper\nback',
        c15: 'Windows line\n  deeper\nback',
        c151: 'Windows line\n  deeper\nback',
        c16: 'Windows line\n  deeper\nback',
        c181: 'Windows line\n  deeper\nback\n',
      },
    },
    blankLines: {
      dedent: {
        d01: '\n\nAfter a blank line\n\nEnd\n\n',
        d02: 'After a blank line\n\nEnd',
        d04: 'After a blank line\n\nEnd',
        d06: 'After a blank line\n\nEnd',
        d07: 'After a blank line\n\nEnd',
        d10: 'After a blank line\n\nEnd',
        d14: 'After a blank line\n\nEnd',
        d150: 'After a blank line\n\nEnd',
        d152: 'After a blank line\n\nEnd',
        d16: 'After a blank line\n\nEnd',
        d171: 'After a blank line\n\nEnd',
        d172: 'After a blank line\n\nEnd',
      },
      'ts-dedent': {
        t1: '\nAfter a blank line\n\nEnd\n',
        t20: '\nAfter a blank line\n\nEnd\n',
        t21: '\nAfter a blank line\n\nEnd\n',
        t211: '\nAfter a blank line\n\nEnd\n',
      },
      outdent: { o4: '\nAfter a blank line\n\nEnd\n', o5: '\nAfter a blank line\n\nEnd\n', o8: '\nAfter a blank line\n\nEnd\n' },
      stripIndent: {
        c14: 'After a blank line\n\nEnd',
        c15: 'After a blank line\n\nEnd',
        c151: 'After a blank line\n\nEnd',
        c16: 'After a blank line\n\nEnd',
        c181: '\nAfter a blank line\n\nEnd\n\n',
      },
      stripIndents: {
        c14: 'After a blank line\n\nEnd',
        c15: 'After a blank line\nEnd',
        c151: 'After a blank line\n\nEnd',
        c16: 'After a blank line\n\nEnd',
        c181: '\nAfter a blank line\n\nEnd\n\n',
      },
      oneLine: {
        c14: 'After a blank line End',
        c15: 'After a blank line End',
        c151: 'After a blank line End',
        c16: 'After a blank line End',
        c181: 'After a blank line End',
      },
      oneLineTrim: {
        c14: 'After a blank lineEnd',
        c15: 'After a blank lineEnd',
        c151: 'After a blank lineEnd',
        c16: 'After a blank lineEnd',
        c181: 'After a blank lineEnd',
      },
      html: {
        c14: 'After a blank line\n\nEnd',
        c15: 'After a blank line\n\nEnd',
        c151: 'After a blank line\n\nEnd',
        c16: 'After a blank line\n\nEnd',
        c181: '\nAfter a blank line\n\nEnd\n\n',
      },
      codeBlock: {
        c14: 'After a blank line\n\nEnd',
        c15: 'After a blank line\n\nEnd',
        c151: 'After a blank line\n\nEnd',
        c16: 'After a blank line\n\nEnd',
        c181: '\nAfter a blank line\n\nEnd\n\n',
      },
      source: {
        c14: 'After a blank line\n\nEnd',
        c15: 'After a blank line\n\nEnd',
        c151: 'After a blank line\n\nEnd',
        c16: 'After a blank line\n\nEnd',
        c181: '\nAfter a blank line\n\nEnd\n\n',
      },
    },
    oneLine: {
      dedent: {
        d01: '\nWhat is the weather\nlike today?\n',
        d02: 'What is the weather\nlike today?',
        d04: 'What is the weather\nlike today?',
        d06: 'What is the weather\nlike today?',
        d07: 'What is the weather\nlike today?',
        d10: 'What is the weather\nlike today?',
        d14: 'What is the weather\nlike today?',
        d150: 'What is the weather\nlike today?',
        d152: 'What is the weather\nlike today?',
        d16: 'What is the weather\nlike today?',
        d171: 'What is the weather\nlike today?',
        d172: 'What is the weather\nlike today?',
      },
      'ts-dedent': {
        t1: 'What is the weather\nlike today?',
        t20: 'What is the weather\nlike today?',
        t21: 'What is the weather\nlike today?',
        t211: 'What is the weather\nlike today?',
      },
      outdent: { o4: 'What is the weather\nlike today?', o5: 'What is the weather\nlike today?', o8: 'What is the weather\nlike today?' },
      stripIndent: {
        c14: 'What is the weather\nlike today?',
        c15: 'What is the weather\nlike today?',
        c151: 'What is the weather\nlike today?',
        c16: 'What is the weather\nlike today?',
        c181: 'What is the weather\nlike today?\n',
      },
      stripIndents: {
        c14: 'What is the weather\nlike today?',
        c15: 'What is the weather\nlike today?',
        c151: 'What is the weather\nlike today?',
        c16: 'What is the weather\nlike today?',
        c181: 'What is the weather\nlike today?\n',
      },
      oneLine: {
        c14: 'What is the weather like today?',
        c15: 'What is the weather like today?',
        c151: 'What is the weather like today?',
        c16: 'What is the weather like today?',
        c181: 'What is the weather like today?',
      },
      oneLineTrim: {
        c14: 'What is the weatherlike today?',
        c15: 'What is the weatherlike today?',
        c151: 'What is the weatherlike today?',
        c16: 'What is the weatherlike today?',
        c181: 'What is the weatherlike today?',
      },
      html: {
        c14: 'What is the weather\nlike today?',
        c15: 'What is the weather\nlike today?',
        c151: 'What is the weather\nlike today?',
        c16: 'What is the weather\nlike today?',
        c181: 'What is the weather\nlike today?\n',
      },
      codeBlock: {
        c14: 'What is the weather\nlike today?',
        c15: 'What is the weather\nlike today?',
        c151: 'What is the weather\nlike today?',
        c16: 'What is the weather\nlike today?',
        c181: 'What is the weather\nlike today?\n',
      },
      source: {
        c14: 'What is the weather\nlike today?',
        c15: 'What is the weather\nlike today?',
        c151: 'What is the weather\nlike today?',
        c16: 'What is the weather\nlike today?',
        c181: 'What is the weather\nlike today?\n',
      },
    },
    unicode: {
      dedent: {
        d01: '\nGr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\nok\n',
        d02: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\nok',
        d04: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\nok',
        d06: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\nok',
        d07: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\n  ok',
        d10: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\n  ok',
        d14: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\n  ok',
        d150: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\n  ok',
        d152: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\n  ok',
        d16: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\n  ok',
        d171: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\n  ok',
        d172: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\n  ok',
      },
      'ts-dedent': {
        t1: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\n  ok',
        t20: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\n  ok',
        t21: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\n  ok',
        t211: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\n  ok',
      },
      outdent: { o4: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\n  ok', o5: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\n  ok', o8: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\n  ok' },
      stripIndent: {
        c14: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\n  ok',
        c15: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\n  ok',
        c151: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\n  ok',
        c16: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\n  ok',
        c181: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\n  ok\n',
      },
      stripIndents: {
        c14: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\nok',
        c15: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\nok',
        c151: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\nok',
        c16: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\nok',
        c181: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\nok\n',
      },
      oneLine: {
        c14: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587} ok',
        c15: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587} ok',
        c151: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587} ok',
        c16: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587} ok',
        c181: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587} ok',
      },
      oneLineTrim: {
        c14: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}ok',
        c15: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}ok',
        c151: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}ok',
        c16: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}ok',
        c181: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}ok',
      },
      html: {
        c14: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\n  ok',
        c15: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\n  ok',
        c151: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\n  ok',
        c16: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\n  ok',
        c181: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\n  ok\n',
      },
      codeBlock: {
        c14: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\n  ok',
        c15: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\n  ok',
        c151: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\n  ok',
        c16: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\n  ok',
        c181: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\n  ok\n',
      },
      source: {
        c14: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\n  ok',
        c15: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\n  ok',
        c151: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\n  ok',
        c16: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\n  ok',
        c181: 'Gr\u{FC}\u{DF}e \u{1F600} \u{4E2D}\u{6587}\n  ok\n',
      },
    },
    callForm: {
      dedent: {
        d04: 'Called with a string\nkeeps relative indent',
        d06: 'Called with a string\nkeeps relative indent',
        d07: 'Called with a string\n  keeps relative indent',
        d10: 'Called with a string\n  keeps relative indent',
        d14: 'Called with a string\n  keeps relative indent',
        d150: 'Called with a string\n  keeps relative indent',
        d152: 'Called with a string\n  keeps relative indent',
        d16: 'Called with a string\n  keeps relative indent',
        d171: 'Called with a string\n  keeps relative indent',
        d172: 'Called with a string\n  keeps relative indent',
      },
      'ts-dedent': {
        t1: 'Called with a string\n  keeps relative indent',
        t20: 'Called with a string\n  keeps relative indent',
        t21: 'Called with a string\n  keeps relative indent',
        t211: 'Called with a string\n  keeps relative indent',
      },
      outdent: { o5: 'Called with a string\n  keeps relative indent', o8: 'Called with a string\n  keeps relative indent' },
      stripIndent: { c16: 'Called with a string\n  keeps relative indent', c181: 'Called with a string\n  keeps relative indent\n' },
    },
    options: {
      noEscape: {
        d150: 'Keep \n raw\n  and spaces',
        d152: 'Keep \\n raw\n  and spaces',
        d16: 'Keep \\n raw\n  and spaces',
        d171: 'Keep \\n raw\n  and spaces',
        d172: 'Keep \\n raw\n  and spaces',
      },
      noTrim: { d16: '\nKeep \n raw\n  and spaces  \n', d171: '\nKeep \n raw\n  and spaces  \n', d172: '\nKeep \n raw\n  and spaces  \n' },
      outdentKeepNewlines: { o5: '\nKeep \naw\n  and spaces  \n', o8: '\nKeep \naw\n  and spaces  \n' },
      outdentCrlf: { o8: 'Keep \r\naw\r\n  and spaces  ' },
    },
    outdentSelf: { o4: 'dented by the marker\ndeeper', o5: 'dented by the marker\ndeeper', o8: 'dented by the marker\ndeeper' },
  },
};

const SENTINELS = [String.fromCharCode(0xe000), String.fromCharCode(0xe001)];
const COMMON_TAG_NAMES = ['stripIndent', 'stripIndents', 'oneLine', 'oneLineTrim', 'html', 'codeBlock', 'source'];

/**
 * The cooked and raw strings V8 gives a tag for a template body (test strings only).
 * @param {string} body  the text between the backticks, ${v[i]} for values
 * @returns {{cooked: Array<string|undefined>, raw: string[]}}
 */
function templateStrings(body) {
  // eslint-disable-next-line no-new-func
  return new Function('tag', 'v', 'return tag`' + body + '`')((s) => ({ cooked: Array.from(s), raw: Array.from(s.raw) }), SENTINELS);
}

/**
 * The pieces a family reads for a template: raw or cooked strings.
 * @param {string} tag
 * @param {string} family
 * @param {string} body
 * @returns {string[]}
 */
function piecesFor(tag, family, body) {
  const s = templateStrings(body);
  return tags.familyBase(tag, family) === 'raw' ? s.raw : s.cooked;
}

test('every family of every tag gives the published package output on each template', () => {
  let checked = 0;
  for (const [name, body] of Object.entries(KNOWN.templates)) {
    const values = SENTINELS.slice(0, (body.match(/\$\{v\[/g) || []).length);
    for (const [tag, fams] of Object.entries(KNOWN.out[name])) {
      for (const [family, expected] of Object.entries(fams)) {
        const strs = piecesFor(tag, family, body);
        if (expected && typeof expected === 'object') {
          assert.throws(() => tags.runFamily(tag, family, strs, values), undefined, `${name} ${tag} ${family} should throw`);
        } else {
          assert.equal(tags.runFamily(tag, family, strs, values), expected, `${name} ${tag} ${family}`);
        }
        checked++;
      }
    }
  }
  assert.ok(checked > 400, `checked ${checked}`);
});

test('call forms: dedent(str), ts-dedent(str), outdent.string(str), stripIndent(str)', () => {
  for (const [tag, fams] of Object.entries(KNOWN.out.callForm)) {
    for (const [family, expected] of Object.entries(fams)) {
      assert.equal(tags.runFamily(tag, family, [KNOWN.call], [], { form: 'call' }), expected, `${tag} ${family}`);
    }
  }
});

test('families that cannot be called with a string refuse the call form', () => {
  for (const [tag, family] of [['dedent', 'd01'], ['dedent', 'd02'], ['outdent', 'o4'], ['stripIndent', 'c14'], ['stripIndent', 'c15']]) {
    assert.throws(() => tags.runFamily(tag, family, ['x'], [], { form: 'call' }), (err) => err.code === 'UNSUPPORTED', `${tag} ${family}`);
  }
});

test('dedent.withOptions and outdent options give the published output', () => {
  const raw = templateStrings(KNOWN.opt).raw;
  const cooked = templateStrings(KNOWN.opt).cooked;
  for (const [family, expected] of Object.entries(KNOWN.out.options.noEscape)) {
    assert.equal(tags.runFamily('dedent', family, raw, [], { options: { escapeSpecialCharacters: false } }), expected, `noEscape ${family}`);
  }
  for (const [family, expected] of Object.entries(KNOWN.out.options.noTrim)) {
    assert.equal(tags.runFamily('dedent', family, raw, [], { options: { trimWhitespace: false } }), expected, `noTrim ${family}`);
  }
  for (const [family, expected] of Object.entries(KNOWN.out.options.outdentKeepNewlines)) {
    assert.equal(tags.runFamily('outdent', family, cooked, [], { options: { trimLeadingNewline: false, trimTrailingNewline: false } }), expected, family);
  }
  for (const [family, expected] of Object.entries(KNOWN.out.options.outdentCrlf)) {
    assert.equal(tags.runFamily('outdent', family, cooked, [], { options: { newline: '\r\n' } }), expected, family);
  }
  // families from before options existed refuse them
  assert.throws(() => tags.runFamily('dedent', 'd14', raw, [], { options: { trimWhitespace: false } }), (err) => err.code === 'UNSUPPORTED');
});

test('outdent: ${outdent} as the first value sets the indentation level, as the package does', () => {
  const body = KNOWN.self.replace('${tag}', '${v[0]}');
  const cooked = templateStrings(body).cooked;
  for (const [family, expected] of Object.entries(KNOWN.out.outdentSelf)) {
    assert.equal(tags.runFamily('outdent', family, cooked, [SENTINELS[0]], { firstIsOutdent: true }), expected, family);
  }
  assert.equal(tags.outdentFirstSetsIndent(cooked), true);
  assert.equal(tags.outdentFirstSetsIndent(['text before\n', '\nafter']), false, 'text before the marker');
  assert.equal(tags.outdentFirstSetsIndent(['\n  ', ' same line']), false, 'text after the marker on its line');
});

test('runWithSentinels returns the text between values, and refuses strings a family cannot read', () => {
  const s = templateStrings(KNOWN.templates.values);
  const [res] = tags.runWithSentinels('dedent', ['d172'], s);
  assert.deepEqual(res.pieces, ['Hello ', ',\n  welcome to ', '.\nBye']);
  const [bad] = tags.runWithSentinels('oneLineTrim', ['c16'], { raw: ['a\n  ', 'b'], cooked: ['a\n  ', 'b'] });
  assert.deepEqual(bad.pieces, ['a', 'b']);
  // an invalid escape leaves the cooked string undefined: families that read it cannot run
  const [inv] = tags.runWithSentinels('outdent', ['o8'], { raw: ['\\1 x'], cooked: [null] });
  assert.match(inv.error, /invalid in a template/);
});

test('runGroup reports text that depends on the installed version', () => {
  const s = templateStrings(KNOWN.templates.nested);
  const items = [{ raw: s.raw[0], cooked: s.cooked[0] }];
  const agree = strings.runGroup({ tag: 'stripIndent', families: ['c14', 'c15', 'c16'], form: 'tag' }, items);
  assert.equal(agree.ok, true);
  assert.equal(agree.byItem[0], KNOWN.out.nested.stripIndent.c16);
  const differ = strings.runGroup({ tag: 'stripIndent', families: ['c16', 'c181'], form: 'tag' }, items);
  assert.equal(differ.ok, false);
  assert.match(differ.reason, /depends on which version of common-tags/);
});

test('sentinels avoid private-use characters the text already holds', () => {
  const picked = tags.pickSentinels([String.fromCharCode(0xe000) + 'x' + String.fromCharCode(0xe002)], 2);
  assert.deepEqual(picked, [String.fromCharCode(0xe001), String.fromCharCode(0xe003)]);
  assert.equal(tags.splitAtSentinels('a' + picked[0] + 'b', [picked[0]]).join('|'), 'a|b');
  assert.equal(tags.splitAtSentinels('ab', [picked[0]]), null, 'a lost sentinel');
  assert.equal(tags.splitAtSentinels(picked[1] + picked[0], [picked[0], picked[1]]), null, 'out of order');
});

test('every common-tags name is registered with the same families', () => {
  for (const name of COMMON_TAG_NAMES) {
    assert.equal(tags.TAGS[name].pkg, 'common-tags');
    assert.deepEqual(Object.keys(tags.TAGS[name].families), ['c14', 'c15', 'c151', 'c16', 'c181']);
  }
});

// ---------------------------------------------------------------------------------------------
// versions.js

test('semver: npm range forms', () => {
  const cases = [
    ['1.7.2', '^1.5.0', true], ['2.0.0', '^1.5.0', false], ['0.7.0', '^0.7.0', true], ['0.8.0', '^0.7.0', false],
    ['0.0.3', '^0.0.3', true], ['0.0.4', '^0.0.3', false], ['1.4.9', '~1.4.0', true], ['1.5.0', '~1.4.0', false],
    ['1.2.3', '1.x', true], ['2.0.0', '1.x', false], ['1.2.3', '*', true], ['1.2.3', '', true],
    ['1.5.0', '>=1.4.0 <1.6.0', true], ['1.6.0', '>=1.4.0 <1.6.0', false], ['1.5.0', '1.4.0 - 1.5.0', true],
    ['1.5.1', '1.4.0 - 1.5', true], ['1.6.0', '1.4.0 - 1.5', false], ['0.8.0', '^0.7.0 || ^0.8.0', true],
    ['2.3.0-beta.2', '^2.2.0', false], ['2.3.0-beta.2', '>=2.3.0-beta.1', true], ['2.3.0', '2.3.0', true],
    ['1.8.1', '1.8.x', true], ['1.0.0', '>1.0.0', false], ['1.0.1', '>1.0', false], ['1.1.0', '>1.0', true],
    ['1.0.0', '<=1.0', true], ['1.1.0', '<=1.0', false], ['1.7.2', '>= 1.7', true],
  ];
  for (const [v, range, want] of cases) assert.equal(versions.satisfies(v, range), want, `${v} ${range}`);
  assert.equal(versions.satisfies('1.0.0', 'latest'), null, 'a tag is not a range');
  assert.equal(versions.satisfies('1.0.0', 'github:dmnd/dedent'), null);
});

test('newestVersion is the newest stable release in the table', () => {
  assert.equal(versions.newestVersion('dedent'), '1.7.2');
  assert.equal(versions.newestVersion('ts-dedent'), '2.3.0');
  assert.equal(versions.newestVersion('outdent'), '0.8.0');
  assert.equal(versions.newestVersion('common-tags'), '1.8.2');
  assert.equal(versions.newestVersion('nope'), null);
});

/**
 * A minimal project whose read() serves the given files.
 * @param {Record<string, string>} files
 * @returns {object}
 */
function fakeProject(files) {
  return {
    read(rel) {
      if (!Object.prototype.hasOwnProperty.call(files, rel)) throw Object.assign(new Error(`missing ${rel}`), { code: 'NOT_FOUND' });
      return { path: rel, text: files[rel], bytes: Buffer.from(files[rel], 'utf8') };
    },
  };
}

test('candidateVersions: installed copy, then lockfile, then package.json range, then the newest release', () => {
  const installed = fakeProject({
    'node_modules/dedent/package.json': JSON.stringify({ name: 'dedent', version: '0.7.0' }),
    'package.json': JSON.stringify({ dependencies: { dedent: '^1.5.0' } }),
  });
  assert.deepEqual(versions.candidateVersions(installed, 'src/a.ts', 'dedent'), { versions: ['0.7.0'], source: 'installed', bun: false });

  const npm3 = fakeProject({
    'package.json': JSON.stringify({ dependencies: { dedent: '^1.5.0' } }),
    'package-lock.json': JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/dedent': { version: '1.5.3' } } }),
  });
  assert.deepEqual(versions.candidateVersions(npm3, 'src/a.ts', 'dedent').versions, ['1.5.3']);

  const nested = fakeProject({
    'package-lock.json': JSON.stringify({ lockfileVersion: 3, packages: {
      'node_modules/dedent': { version: '0.7.0' }, 'packages/web/node_modules/dedent': { version: '1.7.2' },
    } }),
  });
  assert.deepEqual(versions.candidateVersions(nested, 'packages/web/src/a.ts', 'dedent').versions, ['1.7.2'], 'the nearest node_modules wins');
  assert.deepEqual(versions.candidateVersions(nested, 'packages/api/a.ts', 'dedent').versions, ['0.7.0']);

  const npm1 = fakeProject({ 'package-lock.json': JSON.stringify({ lockfileVersion: 1, dependencies: { outdent: { version: '0.8.0' } } }) });
  assert.deepEqual(versions.candidateVersions(npm1, 'a.js', 'outdent').versions, ['0.8.0']);

  const yarn1 = fakeProject({
    'package.json': JSON.stringify({ dependencies: { 'common-tags': '^1.8.0' } }),
    'yarn.lock': '# yarn lockfile v1\n\n"common-tags@^1.4.0":\n  version "1.4.0"\n\ncommon-tags@^1.8.0:\n  version "1.8.2"\n  resolved "x"\n',
  });
  assert.deepEqual(versions.candidateVersions(yarn1, 'a.js', 'common-tags').versions, ['1.8.2'], 'only the entry for the declared range');

  const berry = fakeProject({
    'yarn.lock': '__metadata:\n  version: 6\n\n"ts-dedent@npm:^2.2.0":\n  version: 2.2.0\n  resolution: "ts-dedent@npm:2.2.0"\n',
  });
  assert.deepEqual(versions.candidateVersions(berry, 'a.ts', 'ts-dedent').versions, ['2.2.0']);

  const pnpm = fakeProject({ 'pnpm-lock.yaml': "lockfileVersion: '9.0'\npackages:\n\n  dedent@1.5.3:\n    resolution: {integrity: sha512-x}\n" });
  assert.deepEqual(versions.candidateVersions(pnpm, 'a.ts', 'dedent').versions, ['1.5.3']);

  const bun = fakeProject({ 'bun.lock': '{\n  "packages": {\n    "dedent": ["dedent@1.7.1", "", {}, "sha512-x"],\n  }\n}\n' });
  assert.deepEqual(versions.candidateVersions(bun, 'a.ts', 'dedent'), { versions: ['1.7.1'], source: 'lockfile', bun: true });

  const range = fakeProject({ 'package.json': JSON.stringify({ devDependencies: { 'ts-dedent': '~2.1.0' } }) });
  assert.deepEqual(versions.candidateVersions(range, 'a.ts', 'ts-dedent'), { versions: ['2.1.0', '2.1.1'], source: 'package.json', bun: false });

  const alias = fakeProject({ 'package.json': JSON.stringify({ dependencies: { dedent: 'npm:dedent@1.4.0' } }) });
  assert.deepEqual(versions.candidateVersions(alias, 'a.ts', 'dedent').versions, ['1.4.0']);

  const latest = fakeProject({ 'package.json': JSON.stringify({ dependencies: { dedent: 'latest' } }) });
  assert.deepEqual(versions.candidateVersions(latest, 'a.ts', 'dedent').versions, ['1.7.2']);

  const git = fakeProject({ 'package.json': JSON.stringify({ dependencies: { dedent: 'github:dmnd/dedent' } }) });
  assert.deepEqual(versions.candidateVersions(git, 'a.ts', 'dedent').versions, ['unknown(github:dmnd/dedent)']);

  const future = fakeProject({ 'package.json': JSON.stringify({ dependencies: { dedent: '^9.0.0' } }) });
  assert.deepEqual(versions.candidateVersions(future, 'a.ts', 'dedent').versions, ['unknown(^9.0.0)'], 'a release newer than the table');

  const none = fakeProject({});
  assert.deepEqual(versions.candidateVersions(none, 'src/a.ts', 'dedent'), { versions: ['1.7.2'], source: 'newest', bun: false });
});

test('familiesFor maps versions to ported families, lists unported ones, and adds Bun variants', () => {
  assert.deepEqual(versions.familiesFor('dedent', { versions: ['1.5.3', '1.6.0', '1.7.0'], bun: false }), { families: ['d152', 'd16'], unported: [] });
  assert.deepEqual(versions.familiesFor('dedent', { versions: ['0.2.0'], bun: false }), { families: [], unported: ['0.2.0'] });
  assert.deepEqual(versions.familiesFor('dedent', { versions: ['1.7.2'], bun: true }), { families: ['d172', 'd172-bun'], unported: [] });
  assert.deepEqual(versions.familiesFor('dedent', { versions: ['unknown(^9.0.0)'], bun: false }).unported, ['unknown(^9.0.0)']);
  assert.deepEqual(versions.familiesFor('common-tags', { versions: ['1.8.1', '1.8.2'], bun: false }).families, ['c181', 'c16']);
});

test('every published version in the table maps to a family that exists in tags.js', () => {
  const byPkg = { dedent: tags.DEDENT_FAMILIES, 'ts-dedent': tags.TS_DEDENT_FAMILIES, outdent: tags.OUTDENT_FAMILIES, 'common-tags': tags.COMMON_TAGS_FAMILIES };
  for (const [pkg, table] of Object.entries(versions.PUBLISHED)) {
    for (const [v, fam] of Object.entries(table)) {
      assert.ok(versions.parseVersion(v), `${pkg} ${v} parses`);
      if (fam !== null) assert.ok(byPkg[pkg][fam], `${pkg} ${v} -> ${fam}`);
    }
  }
});
