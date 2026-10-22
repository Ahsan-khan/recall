import { describe, expect, it } from 'vitest';
import { formatIngredient, formatMinutes, parseQuantity } from '@/lib/recipes/units';

describe('parseQuantity', () => {
  it.each([
    ['2', 2],
    ['1 1/2', 1.5],
    ['3/4', 0.75],
    ['½', 0.5],
    ['1½', 1.5],
    ['2-3', 2],
    ['2.5', 2.5],
    ['a pinch', null],
    ['', null],
  ])('reads "%s"', (text, expected) => {
    expect(parseQuantity(text)).toBe(expected);
  });
});

describe('formatMinutes', () => {
  it.each([
    [1, '1 minute'],
    [45, '45 minutes'],
    [60, '1 hour'],
    [75, '1 hour 15 minutes'],
    [150, '2 hours 30 minutes'],
  ])('formats %i minutes', (minutes, expected) => {
    expect(formatMinutes(minutes)).toBe(expected);
  });
});

describe('formatIngredient', () => {
  it('joins the parts of an ingredient into one line', () => {
    expect(formatIngredient({ quantity: '2', unit: 'cups', item: 'all-purpose flour', note: 'sifted' })).toBe(
      '2 cups all-purpose flour, sifted',
    );
    expect(formatIngredient({ quantity: '3', unit: '', item: 'ripe bananas', note: '' })).toBe('3 ripe bananas');
    expect(formatIngredient({ quantity: '', unit: '', item: 'flaky salt', note: 'to finish' })).toBe(
      'flaky salt, to finish',
    );
  });
});
