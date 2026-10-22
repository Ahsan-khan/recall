import { describe, expect, it } from 'vitest';
import { formatNextSteps, formatTranscript, stripQuotedHistory } from '../src/text';

describe('formatTranscript', () => {
  it('merges consecutive turns by the same speaker and stamps each turn', () => {
    const text = formatTranscript([
      { speaker: 'Priya', startMs: 0, text: 'Thanks for making time today. ' },
      { speaker: 'Priya', startMs: 2_400, text: 'Shall we start with how outbound works now?' },
      { speaker: 'Dana', startMs: 65_000, text: 'Sure. Every rep researches accounts by hand.' },
    ]);
    expect(text).toBe(
      '[00:00] Priya: Thanks for making time today. Shall we start with how outbound works now?\n' +
        '[01:05] Dana: Sure. Every rep researches accounts by hand.',
    );
  });
});

describe('formatNextSteps', () => {
  it('marks a missing owner or date with [confirm]', () => {
    expect(formatNextSteps([{ action: 'Book a demo', owner: 'Dana', due: null, quote: 'let us book a demo' }])).toBe(
      '- Book a demo (owner: Dana, due: [confirm])',
    );
  });

  it('says so when nothing was agreed', () => {
    expect(formatNextSteps([])).toBe('No next steps were agreed on the call.');
  });
});

describe('stripQuotedHistory', () => {
  it('keeps the new text and drops the quoted thread and the signature', () => {
    const body = [
      'Not my area, but Marco Ruiz runs RevOps here.',
      '',
      '-- ',
      'Dana Whitfield | Larkfield Freight',
      '',
      'On Tue, 14 Oct 2026 at 09:12, Priya Shah <priya@pipewright.example> wrote:',
      '> Hi Dana, saw the news about your new VP of Sales.',
    ].join('\n');
    expect(stripQuotedHistory(body)).toBe('Not my area, but Marco Ruiz runs RevOps here.');
  });

  it('drops quoted lines without a header', () => {
    expect(stripQuotedHistory('Sounds good.\n> earlier message\n> more')).toBe('Sounds good.');
  });
});
