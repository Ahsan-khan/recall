import OpenAI from 'openai';

const KEY_STORAGE = 'inkling.apiKey';

export function saveApiKey(apiKey: string): void {
  localStorage.setItem(KEY_STORAGE, apiKey.trim());
}

export function hasApiKey(): boolean {
  return Boolean(localStorage.getItem(KEY_STORAGE));
}

/** A client for the key the writer pasted in Settings. Requests go straight from the browser to OpenAI. */
export function getClient(): OpenAI {
  const apiKey = localStorage.getItem(KEY_STORAGE) ?? '';
  return new OpenAI({ dangerouslyAllowBrowser: true, apiKey });
}
