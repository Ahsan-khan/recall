import * as cheerio from 'cheerio';
import { env } from '@/lib/env';
import type { RecipePage } from '@/lib/recipes/types';

/** Most recipe pages fit well under this. Anything longer is mostly comments and links. */
const MAX_PAGE_CHARS = 24_000;

/** Parts of a page that are never the recipe. */
const NOISE_SELECTOR = [
  'script',
  'style',
  'noscript',
  'iframe',
  'svg',
  'nav',
  'header',
  'footer',
  'aside',
  'form',
  '[role="navigation"]',
  '[class*="comment"]',
  '[id*="comment"]',
  '[class*="newsletter"]',
  '[class*="related"]',
].join(', ');

/** The page could not be downloaded, or it is not an HTML page. */
export class PageFetchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PageFetchError';
  }
}

/**
 * Downloads a recipe page and returns its title and readable text.
 * @param url the link the cook pasted
 * @returns the page, without navigation, ads and comments
 */
export async function fetchRecipePage(url: string): Promise<RecipePage> {
  const response = await fetch(url, {
    headers: { 'user-agent': env.IMPORT_USER_AGENT, accept: 'text/html,application/xhtml+xml' },
    redirect: 'follow',
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    throw new PageFetchError(`The recipe site answered with an error (HTTP ${response.status}).`);
  }
  if (!(response.headers.get('content-type') ?? '').includes('text/html')) {
    throw new PageFetchError('That link is not a web page.');
  }
  return pageFromHtml(response.url || url, await response.text());
}

/**
 * Turns a page's HTML into the text the extract step reads: one line per heading, paragraph,
 * list item or table cell, in page order, with repeated lines dropped.
 * @param url the page's address
 * @param html the page's HTML
 * @returns the page
 */
export function pageFromHtml(url: string, html: string): RecipePage {
  const $ = cheerio.load(html);
  const title = ($('meta[property="og:title"]').attr('content') ?? $('title').first().text()).trim();
  $(NOISE_SELECTOR).remove();

  const article = $('article').first();
  const root = article.length > 0 ? article : $('body');
  const lines: string[] = [];
  root.find('h1, h2, h3, h4, p, li, td, figcaption').each((_, element) => {
    const line = $(element).text().replace(/\s+/g, ' ').trim();
    if (line && line !== lines[lines.length - 1]) lines.push(line);
  });

  return { url, title, text: clip(lines.join('\n'), MAX_PAGE_CHARS) };
}

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.lastIndexOf('\n', max);
  return text.slice(0, cut > 0 ? cut : max);
}
