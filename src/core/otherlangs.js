'use strict';

/**
 * Files in languages the scanner does not read (Go, C#, Java, Swift, Rust, notebooks, Vue...).
 * A file that names an AI API host or imports an AI SDK gets one 'unsupported' issue, at the first
 * line that does. A project written in those languages then shows where its AI code is, instead of
 * "No prompts found" (SPEC 4: never skip an AI call silently). Read-only, like the rest of the scan.
 */

const fsp = require('node:fs/promises');
const path = require('node:path');

// Extension → the language's name in messages.
const LANGUAGES = Object.freeze({
  '.go': 'Go', '.cs': 'C#', '.java': 'Java', '.kt': 'Kotlin', '.kts': 'Kotlin', '.scala': 'Scala',
  '.swift': 'Swift', '.rs': 'Rust', '.rb': 'Ruby', '.php': 'PHP', '.dart': 'Dart', '.ex': 'Elixir', '.exs': 'Elixir',
  '.ipynb': 'notebook', '.vue': 'Vue', '.svelte': 'Svelte', '.astro': 'Astro',
});

// Per language: [label, pattern] for the AI SDKs its code imports. Checked line by line.
const SDKS = {
  Go: [
    ['the OpenAI Go SDK', /"github\.com\/openai\/openai-go/],
    ['the Anthropic Go SDK', /"github\.com\/anthropics\/anthropic-sdk-go/],
    ['go-openai', /"github\.com\/sashabaranov\/go-openai/],
    ['the Google Gen AI SDK', /"google\.golang\.org\/genai"|"github\.com\/google\/generative-ai-go/],
    ['LangChainGo', /"github\.com\/tmc\/langchaingo/],
    ['the Ollama API', /"github\.com\/ollama\/ollama\/api"/],
    ['Genkit', /"github\.com\/firebase\/genkit\/go/],
  ],
  'C#': [
    ['an AI SDK', /^\s*using\s+(?:static\s+)?(?:OpenAI|Anthropic|Azure\.AI\.OpenAI|Azure\.AI\.Inference|Microsoft\.SemanticKernel|Microsoft\.Extensions\.AI|OllamaSharp|Google\.GenAI|Mscc\.GenerativeAI|LangChain)\b/],
  ],
  Java: [
    ['an AI SDK', /^\s*import\s+(?:static\s+)?(?:com\.openai|com\.anthropic|dev\.langchain4j|org\.springframework\.ai|com\.google\.genai|com\.google\.cloud\.vertexai|io\.github\.ollama4j|com\.theokanning\.openai|com\.aallam\.openai)\b/],
  ],
  Swift: [
    ['an AI SDK', /^\s*import\s+(?:OpenAI|SwiftOpenAI|SwiftAnthropic|AnthropicSwiftSDK|GoogleGenerativeAI|FirebaseVertexAI|FirebaseAI|FoundationModels|OllamaKit)\b/],
  ],
  Rust: [
    ['an AI crate', /^\s*(?:pub\s+)?use\s+(?:async_openai|anthropic_sdk|misanthropic|ollama_rs|genai|rig|openai_api_rust|llm_chain)\b/],
  ],
  Ruby: [
    ['an AI gem', /^\s*require\s+["'](?:openai|ruby\/openai|anthropic|ruby_llm|langchain|ollama-ai|gemini-ai)["']/],
    ['an AI client', /\b(?:OpenAI::Client|Anthropic::Client|RubyLLM\.chat)\b/],
  ],
  PHP: [
    ['an AI SDK', /^\s*use\s+(?:OpenAI|Anthropic|Prism\\Prism|LLPhant|Gemini)\b|\bOpenAI::(?:client|factory)\s*\(/],
  ],
  Dart: [
    ['an AI package', /^\s*import\s+['"]package:(?:openai_dart|dart_openai|anthropic_sdk_dart|google_generative_ai|firebase_vertexai|firebase_ai|langchain|ollama_dart)\//],
  ],
  Elixir: [
    ['an AI library', /\b(?:ExOpenAI|OpenAI\.Chat|Anthropix|LangChain\.ChatModels|ReqLLM|InstructorLite)\b/],
  ],
};
SDKS.Kotlin = SDKS.Java;
SDKS.Scala = SDKS.Java;

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_NOTEBOOK_BYTES = 16 * 1024 * 1024;
const READ_CONCURRENCY = 8;
const API_PATHS = ['chat/completions', ':generateContent', ':streamGenerateContent'];

/**
 * Escapes a string for use inside a RegExp.
 * @param {string} s
 * @returns {string}
 */
function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
}

/**
 * The language name for a path, or null when it is not one of LANGUAGES.
 * @param {string} rel
 * @returns {string|null}
 */
function otherLanguageOf(rel) {
  const ext = path.posix.extname(String(rel)).toLowerCase();
  return Object.prototype.hasOwnProperty.call(LANGUAGES, ext) ? LANGUAGES[ext] : null;
}

/**
 * The markers built from a catalog: the AI API hosts, and the AI packages of each catalog language
 * (catalog.genericPackages such as boto3 left out: importing them says nothing on its own).
 * @param {object} catalog
 * @returns {{hosts: string[], python: Array<[string, RegExp]>, javascript: Array<[string, RegExp]>}}
 */
function markersOf(catalog) {
  const hosts = new Set();
  const pkgs = { python: new Set(), javascript: new Set() };
  for (const key of ['python', 'javascript']) {
    const generic = new Set(((catalog.genericPackages || {})[key]) || []);
    for (const entry of catalog[key] || []) {
      for (const m of [entry.match, ...(entry.alsoMatch || [])]) for (const h of (m && m.httpHosts) || []) hosts.add(h);
      for (const p of entry.packages || []) if (!generic.has(p)) pkgs[key].add(p);
    }
  }
  const python = [...pkgs.python].sort().map((p) => {
    const name = escapeRe(p);
    const dot = p.lastIndexOf('.');
    const fromParent = dot > 0 ? `|^\\s*from\\s+${escapeRe(p.slice(0, dot))}\\s+import\\s+[^#]*\\b${escapeRe(p.slice(dot + 1))}\\b` : '';
    return [p, new RegExp(`^\\s*(?:from\\s+${name}(?:\\.[\\w.]+)?\\s+import\\b|import\\s+[^#;]*\\b${name}\\b${fromParent})`)];
  });
  const javascript = [...pkgs.javascript].sort().map((p) => {
    const name = p.endsWith('/*') ? `${escapeRe(p.slice(0, -2))}\\/[^'"\`/]+` : escapeRe(p);
    return [p.replace(/\/\*$/, ''), new RegExp(`(?:\\bfrom|\\brequire\\s*\\(|\\bimport\\s*\\(|\\bimport)\\s*['"\`]${name}(?:\\/[^'"\`]*)?['"\`]`)];
  });
  return { hosts: [...hosts].sort(), python, javascript };
}

/**
 * The code text of one raw notebook line: the JSON string it holds (`    "import openai\n",`),
 * or null when the line is not a string element.
 * @param {string} line
 * @returns {string|null}
 */
function notebookString(line) {
  const t = line.trim().replace(/,$/, '');
  if (!t.startsWith('"') || !t.endsWith('"') || t.length < 2) return null;
  try {
    const v = JSON.parse(t);
    return typeof v === 'string' ? v : null;
  } catch {
    return null;
  }
}

/**
 * What a line of a file in `language` shows about AI use: a short description, or null.
 * @param {string} line
 * @param {string} language
 * @param {{hosts: string[], python: Array<[string, RegExp]>, javascript: Array<[string, RegExp]>}} markers
 * @returns {string|null}
 */
function lineMarker(line, language, markers) {
  for (const host of markers.hosts) if (line.includes(host)) return `names ${host}`;
  for (const p of API_PATHS) if (line.includes(p)) return `names the AI API path ${p}`;
  if (language === 'notebook') {
    const code = notebookString(line);
    if (code !== null) for (const [pkg, re] of markers.python) if (re.test(code)) return `imports ${pkg}`;
    return null;
  }
  if (language === 'Vue' || language === 'Svelte' || language === 'Astro') {
    for (const [pkg, re] of markers.javascript) if (re.test(line)) return `imports ${pkg}`;
    return null;
  }
  for (const [label, re] of SDKS[language] || []) if (re.test(line)) return `uses ${label}`;
  return null;
}

/**
 * The issue for one file's text, or null when it shows no AI use.
 * @param {string} rel
 * @param {string} text
 * @param {string} language
 * @param {object} markers
 * @returns {{file: string, line: number, kind: 'unsupported', message: string}|null}
 */
function issueForText(rel, text, language, markers) {
  const lines = text.split(/\r\n|\r|\n/);
  for (let i = 0; i < lines.length; i++) {
    const what = lineMarker(lines[i], language, markers);
    if (!what) continue;
    const message = language === 'notebook'
      ? `This notebook ${what}, but Iris doesn't read notebooks yet, so its prompts are not shown.`
      : ['Vue', 'Svelte', 'Astro'].includes(language)
        ? `This ${language} file ${what}, but Iris doesn't read ${language} files yet, so its prompts are not shown.`
        : `This ${language} file ${what}, but Iris reads only Python and JavaScript/TypeScript, so its prompts are not shown.`;
    return { file: rel, line: i + 1, kind: 'unsupported', message };
  }
  return null;
}

/**
 * Reads the listed files in other languages and returns one 'unsupported' issue for each that shows
 * AI use. Files that can't be read, or are too large, are left out (they are not source the scanner
 * claims to read).
 * @param {string} root
 * @param {string[]} allPaths  project-relative POSIX paths
 * @param {object} catalog
 * @param {{signal?: AbortSignal}} [options]
 * @returns {Promise<object[]>}
 */
async function otherLanguageIssues(root, allPaths, catalog, options = {}) {
  const { signal } = options;
  const targets = (allPaths || []).filter((rel) => otherLanguageOf(rel));
  if (!targets.length) return [];
  const markers = markersOf(catalog);
  const out = new Array(targets.length).fill(null);
  let next = 0;
  const worker = async () => {
    while (next < targets.length) {
      const i = next++;
      if (signal) signal.throwIfAborted();
      const rel = targets[i];
      const language = otherLanguageOf(rel);
      const abs = path.join(root, ...rel.split('/'));
      try {
        const st = await fsp.lstat(abs);
        if (!st.isFile() || st.size > (language === 'notebook' ? MAX_NOTEBOOK_BYTES : MAX_BYTES)) continue;
        const text = (await fsp.readFile(abs)).toString('utf8');
        out[i] = issueForText(rel, text, language, markers);
      } catch {
        // unreadable: not a file the scanner reads, so nothing to report
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(READ_CONCURRENCY, targets.length) }, worker));
  return out.filter(Boolean);
}

module.exports = { LANGUAGES, otherLanguageOf, markersOf, issueForText, otherLanguageIssues };
