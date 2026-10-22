import type { Ingredient } from './types';

const UNICODE_FRACTIONS: Record<string, number> = {
  '¼': 1 / 4,
  '½': 1 / 2,
  '¾': 3 / 4,
  '⅓': 1 / 3,
  '⅔': 2 / 3,
  '⅛': 1 / 8,
};

/**
 * Reads the first amount in a quantity as written in a recipe: "2" is 2, "1 1/2" is 1.5,
 * "½" is 0.5 and "2-3" is 2.
 * @param text the quantity
 * @returns the amount, or null when there is no number ("a pinch")
 */
export function parseQuantity(text: string): number | null {
  const trimmed = text.trim();
  const mixed = /^(\d+)\s+(\d+)\/(\d+)/.exec(trimmed);
  if (mixed) return Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
  const fraction = /^(\d+)\/(\d+)/.exec(trimmed);
  if (fraction) return Number(fraction[1]) / Number(fraction[2]);
  const unicode = /^(\d+)?\s*([¼½¾⅓⅔⅛])/.exec(trimmed);
  if (unicode) return Number(unicode[1] ?? 0) + UNICODE_FRACTIONS[unicode[2]];
  const decimal = /^\d+(?:\.\d+)?/.exec(trimmed);
  return decimal ? Number(decimal[0]) : null;
}

/**
 * A duration for people to read: 45 is "45 minutes", 60 is "1 hour", 75 is "1 hour 15 minutes".
 * @param total whole minutes
 * @returns the duration in words
 */
export function formatMinutes(total: number): string {
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  const parts: string[] = [];
  if (hours > 0) parts.push(`${hours} ${hours === 1 ? 'hour' : 'hours'}`);
  if (minutes > 0 || hours === 0) parts.push(`${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`);
  return parts.join(' ');
}

/**
 * One ingredient as a single readable line: "2 cups all-purpose flour, sifted".
 * @param ingredient the ingredient
 * @returns the line
 */
export function formatIngredient({ quantity, unit, item, note }: Ingredient): string {
  const amount = [quantity, unit].filter(Boolean).join(' ');
  return `${amount ? `${amount} ` : ''}${item}${note ? `, ${note}` : ''}`;
}
