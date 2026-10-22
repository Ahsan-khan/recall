'use strict';

const en = require('../locales/en.json');
const es = require('../locales/es.json');

const LOCALES = { en, es };
const DEFAULT_LANGUAGE = 'en';
const LANGUAGE_NAMES = { en: 'English', es: 'Spanish' };

/**
 * The supported language to use for a call: the caller's, else the hotel's, else English.
 * @param {{ callerLanguage?: string|null, hotelLanguage?: string|null }} hints
 * @returns {'en'|'es'}
 */
function pickLanguage({ callerLanguage, hotelLanguage }) {
  for (const candidate of [callerLanguage, hotelLanguage]) {
    const base = String(candidate || '').slice(0, 2).toLowerCase();
    if (base in LOCALES) return base;
  }
  return DEFAULT_LANGUAGE;
}

/**
 * A translated string by dotted key, with {name} placeholders filled in from `vars`. Falls back
 * to English when the requested language does not have the key.
 * @param {string} language
 * @param {string} key  e.g. 'concierge.greeting'
 * @param {Record<string, string|number>} [vars]
 * @returns {string}
 */
function t(language, key, vars = {}) {
  const template = lookup(LOCALES[language], key) ?? lookup(LOCALES[DEFAULT_LANGUAGE], key);
  if (typeof template !== 'string') throw new Error(`Missing translation for "${key}"`);
  return template.replace(/\{(\w+)\}/g, (match, name) => (name in vars ? String(vars[name]) : match));
}

/**
 * The English name of a supported language, for prompts ("Spanish").
 * @param {string} language
 * @returns {string}
 */
function languageName(language) {
  return LANGUAGE_NAMES[language] ?? LANGUAGE_NAMES[DEFAULT_LANGUAGE];
}

function lookup(table, key) {
  return key.split('.').reduce((node, part) => (node == null ? undefined : node[part]), table);
}

module.exports = { t, languageName, pickLanguage, DEFAULT_LANGUAGE };
