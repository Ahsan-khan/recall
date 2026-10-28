'use strict';

/**
 * The catalog of AI APIs (SPEC.md section 3): which calls send prompts to a model, and where the
 * prompt text sits in each call. It is data: a new SDK version means editing entries here.
 * Names were checked against the SDK sources and docs in October 2026 (see each entry's `docs`).
 *
 * module.exports = { version: 1, python: Entry[], javascript: Entry[], ...tables }
 * TypeScript files use the `javascript` list.
 *
 * ── Entry ───────────────────────────────────────────────────────────────────────────────────────
 *   id         unique within its language, e.g. 'anthropic.messages.create'. Becomes CallSite.api.id.
 *   provider   'anthropic', 'openai', 'google', 'langchain', ... Becomes CallSite.api.provider.
 *   kind       'sdk' (a provider SDK), 'framework' (provider-neutral library or agent framework),
 *              'http' (a raw HTTP request), 'event' (a realtime event object).
 *   label      plain words for the UI, e.g. 'OpenAI chat completion'.
 *   packages   import names that make a match confident. Python: module paths, matched as a prefix
 *              ('langchain_core' covers 'langchain_core.prompts'). JS: npm package names, matched with
 *              any subpath ('@mastra/core' covers '@mastra/core/agent'); a trailing '/*' covers a scope
 *              ('@langchain/*'). Python 'from google import genai' imports 'google.genai'.
 *   match      exactly one matcher (below). alsoMatch: more matchers for the same API (stream, parse,
 *              async and beta variants, older names). Every matcher has the same shape as `match`.
 *   slots      where the prompt lives, in the order the model receives it (system first). See Slot.
 *   modelArg   where the model name is: a slot path, a position, or an array of alternatives.
 *   requiresPackage  true when the method chain is too generic to trust on its own: the entry's method
 *              chains match only when the file imports one of `packages`, or the receiver resolves (through
 *              project imports) to a client made by one of them. (Callees and constructs always resolve
 *              through imports; event objects match without an import, as raw socket code has none.)
 *   Optional, all additive:
 *   receiverFrom  (methodChain matchers) the receiver must be a value made by one of these names: a
 *              class or function name, or a dotted suffix of the call that made it ('chats.create').
 *              Names resolve like callee: imported from the entry's packages (ollama's Client is not
 *              cohere's Client). It may sit on the entry (all its method chains) or on one matcher.
 *   requiresSlot  only a call site when at least one slot argument is present (generic chains).
 *   objectArg  (JS) index of the options object that named slots read from; default 0. It may sit on
 *              the entry or on one matcher (client.beta.assistants.update(assistantId, {...}) is 1).
 *   nestable   the value is usually a piece of another call (a message or a message template inside
 *              a list). Report it as its own call site only when it is not inside another call's slot.
 *   modelInputs   an eventObject describes a model input node (ComfyUI); no SDK import is needed.
 *              JS/TS reads its possible conditional prompt variants and explicit downstream links.
 *   dynamicDecorators  (Pydantic AI) `@<agent>.<name>` functions add a dynamic part to that agent.
 *   (Frameworks that are recognised but not read, such as DSPy, are in the `unsupported` table,
 *   not in the entry lists: an entry always describes calls the scanner reads.)
 *   clients    class names that construct a client for this API (a hint for receiver checks).
 *   providerByPackage  provider to report when the client comes from that package (OpenAI-compatible SDKs).
 *   docs       where the names were checked.
 *
 * ── Matchers ────────────────────────────────────────────────────────────────────────────────────
 *   methodChain  attribute-chain suffix on any receiver: ['chat', 'completions', 'create'] matches
 *                client.chat.completions.create(...) and self.client.beta.chat.completions.create(...).
 *                JS `?.` and `!` are ignored.
 *   callee       a function or Class.method after resolving import aliases, matched against the end
 *                of the resolved name; the root must be imported from one of `packages`. JS default
 *                and namespace imports add no name: `import ollama from 'ollama'; ollama.chat()` is 'chat'.
 *   construct    a class instantiation: Agent(...) in Python, new Agent(...) in JS, resolved like callee.
 *   eventObject  { key, value }: an object/dict literal with that string key and value anywhere.
 *   httpHosts    an HTTP client call (see the `http` table) whose URL contains one of these hosts.
 *   Precedence: when several entries match one call, the matcher with more tokens wins
 *   (['threads', 'messages', 'create'] beats ['messages', 'create']); on a tie, the entry whose
 *   packages the file imports wins; then the earlier entry.
 *
 * ── Slot ────────────────────────────────────────────────────────────────────────────────────────
 *   arg    a number: a positional argument. A string: a path. The first step is a Python keyword
 *          argument, or (JS) a property of the options object (argument `objectArg`). A leading number
 *          names a positional argument instead ('0.messages'). Later steps are dict keys, object
 *          properties, or keyword arguments of a constructor call ('config.system_instruction' reads
 *          config=types.GenerateContentConfig(system_instruction=...) and config={'system_instruction': ...}).
 *          '[*]' steps into every item of a list literal ('questions[*].instructions'): one part each.
 *          In an eventObject entry the path starts inside the event object; in an httpHosts entry
 *          'body.' is the JSON request body.
 *          JS positional-or-options rule: when an entry has both numeric and named slots, a numeric
 *          slot applies only when that argument is not an object literal, named slots only when it is.
 *   role   the PromptPart role; '*' takes the role from each message (shapes 'messages',
 *          'text-or-messages', 'text-or-parts'). roleArg: a single-message call whose role is in another
 *          argument (ChatMessage(role=..., content=...)); `role` is then the fallback when roleArg can't be read.
 *   shape  see SHAPES. templateVars: 'braces' (LangChain f-string: {name}; {{ and }} are literal
 *          braces), 'mustache' ({{name}}), 'jinja2' ({{ name }} and {% %}; the analyzers mark these
 *          dynamic), 'adk' (Google ADK session state: {name}, {app:name}, {name?}, {artifact.x};
 *          other braces are sent as they are, {{ is not an escape), 'safe-format' (LlamaIndex
 *          SafeFormatter: every {x} may be filled in, {{ is not an escape), 'crewai' (a plain {name};
 *          any other brace reads differently by CrewAI version, so it is dynamic): framework template
 *          variables inside the text, shown as 'template-var' placeholders. In JS, 'adk' and
 *          'safe-format' (the @google/adk and LlamaIndex.TS ports) are not verified: text with a
 *          brace is dynamic there, and typed braces are refused.
 *          templateFormatArg: the argument that switches the template syntax (LangChain
 *          template_format 'f-string' | 'mustache' | 'jinja2').
 *   textRole  (text-or-messages, text-or-parts) the role when the value is plain text; 'user' unless said.
 *   remoteReason  when present, the slot names a prompt stored outside the code (an id): mark it
 *          dynamic with this reason.
 */

/** @typedef {{ methodChain?: string[], callee?: string, construct?: string, eventObject?: {key: string, value: string}, httpHosts?: string[] }} Matcher */
/** @typedef {{ arg: string|number, role: string, shape: string, templateVars?: string, templateFormatArg?: string, textRole?: string, roleArg?: string, remoteReason?: string }} Slot */
/** @typedef {{ id: string, provider: string, kind: 'sdk'|'framework'|'http'|'event', label: string, packages: string[],
 *   match: Matcher, alsoMatch?: Matcher[], slots: Slot[], modelArg?: string|number|Array<string|number>,
 *   requiresPackage?: boolean, receiverFrom?: string[], requiresSlot?: boolean, objectArg?: number, nestable?: boolean,
 *   dynamicDecorators?: string[], clients?: string[], providerByPackage?: Object<string, string>,
 *   docs?: string }} Entry */

const SHAPES = {
  'text': 'One string expression.',
  'text-or-blocks': 'A string, or a list of content blocks: text blocks ({type: "text"|"input_text"|"output_text", text}, '
    + 'or {text} with no type) are text; other blocks become placeholders labelled image / file / audio / tool result.',
  'messages': 'A list of {role, content} dicts or objects, LangChain tuples ("system", "..."), or message class instances '
    + '(SystemMessage(content=...), new HumanMessage("...")). Each item becomes one part with its own role; '
    + 'content is text or blocks as in text-or-blocks.',
  'text-or-parts': 'Gemini contents: a string; a Part ({text} / types.Part); a list of strings or Parts (one user turn); '
    + 'a Content ({role, parts}) or a list of Contents (one part per Content, with its role).',
  'text-or-messages': 'A string (one part with the slot\'s textRole), or a list of messages as in shape "messages" '
    + '(OpenAI Responses input, LangChain .invoke, Vercel AI SDK prompt).',
  'text-or-list': 'A string (one part), or a list/tuple literal of strings (one part per item, slot "<arg>[i]") '
    + '(Pydantic AI system_prompt, Mastra instructions, Claude Agent SDK systemPrompt).',
};

const BLOCK_TYPES = {
  text: ['text', 'input_text', 'output_text'],
  image: ['image', 'image_url', 'input_image'],
  file: ['document', 'file', 'input_file'],
  audio: ['audio', 'input_audio'],
  toolResult: ['tool_result', 'function_call_output', 'tool'],
  toolUse: ['tool_use', 'function_call'],
  untypedTextKey: 'text',
};

const ROLE_ALIASES = {
  human: 'user', ai: 'assistant', model: 'assistant', chatbot: 'assistant', USER: 'user', SYSTEM: 'system',
  CHATBOT: 'assistant', 'MessageRole.SYSTEM': 'system', 'MessageRole.USER': 'user',
  'MessageRole.ASSISTANT': 'assistant', 'MessageRole.DEVELOPER': 'developer', 'MessageRole.MODEL': 'assistant',
  'MessageRole.CHATBOT': 'assistant',
};

// ---------------------------------------------------------------------------------------------
// Shared slot lists

const ANTHROPIC_SLOTS = [
  { arg: 'system', role: 'system', shape: 'text-or-blocks' },
  { arg: 'messages', role: '*', shape: 'messages' },
];
const CHAT_MESSAGES = [{ arg: 'messages', role: '*', shape: 'messages' }];
const PROMPT_ONLY = [{ arg: 'prompt', role: 'prompt', shape: 'text' }];
const OPENAI_PROMPT_REMOTE = { arg: 'prompt', role: 'prompt', shape: 'text', remoteReason: 'a prompt saved in the OpenAI dashboard' };
/** The same stored-prompt reference one level down ('session.prompt', 'response.prompt'). */
const openaiPromptRemoteAt = (base) => ({ ...OPENAI_PROMPT_REMOTE, arg: `${base}.prompt` });
// Legacy completions: the text before the insertion point, then the text after it.
const OPENAI_COMPLETION_SLOTS = [
  { arg: 'prompt', role: 'prompt', shape: 'text-or-list' },
  { arg: 'suffix', role: 'suffix', shape: 'text' },
];
// A Realtime session (RealtimeSessionCreateRequestParam): client_secrets.create(session=...) and the
// session.update event.
const REALTIME_SESSION_SLOTS = [
  { arg: 'session.instructions', role: 'instructions', shape: 'text' },
  openaiPromptRemoteAt('session'),
];
// A Realtime response.create event (RealtimeResponseCreateParamsParam): instructions, a stored prompt,
// and input items added to the prompt for this response.
const REALTIME_RESPONSE_SLOTS = [
  { arg: 'response.instructions', role: 'instructions', shape: 'text' },
  openaiPromptRemoteAt('response'),
  { arg: 'response.input', role: '*', shape: 'messages' },
];
// A Realtime conversation.item.create event (RealtimeConversationItem): a message item's content,
// or a function_call_output item's output, the tool result the model reads next.
const REALTIME_ITEM_SLOTS = [
  { arg: 'item.content', role: 'user', roleArg: 'item.role', shape: 'text-or-blocks' },
  { arg: 'item.output', role: 'tool', shape: 'text' },
];
// A Live session (MediaSessionConfigParam): instructions and the initial conversation items.
const LIVE_SESSION_SLOTS = [
  { arg: 'session.instructions', role: 'instructions', shape: 'text' },
  { arg: 'session.input', role: '*', shape: 'messages' },
];

// Managed Agents session events a client sends (client.beta.sessions.events.send): checked in
// @anthropic-ai/sdk 0.135.0 resources/beta/sessions/events.d.ts (BetaManagedAgentsEventParams).
const anthropicSessionEvents = (packages) => [
  {
    id: 'anthropic.event.user.message', provider: 'anthropic', kind: 'event', label: 'Anthropic agent session message',
    packages,
    match: { eventObject: { key: 'type', value: 'user.message' } },
    slots: [{ arg: 'content', role: 'user', shape: 'text-or-blocks' }],
    requiresPackage: true, docs: DOCS.anthropic,
  },
  {
    // "Privileged context ... appended to the session's system context as a role: system turn."
    id: 'anthropic.event.system.message', provider: 'anthropic', kind: 'event', label: 'Anthropic agent session system message',
    packages,
    match: { eventObject: { key: 'type', value: 'system.message' } },
    slots: [{ arg: 'content', role: 'system', shape: 'text-or-blocks' }],
    requiresPackage: true, docs: DOCS.anthropic,
  },
  {
    // The task specification and the grading rubric (inline text, or an uploaded file by id).
    id: 'anthropic.event.user.define_outcome', provider: 'anthropic', kind: 'event', label: 'Anthropic agent session outcome',
    packages,
    match: { eventObject: { key: 'type', value: 'user.define_outcome' } },
    slots: [
      { arg: 'description', role: 'description', shape: 'text' },
      { arg: 'rubric.content', role: 'rubric', shape: 'text' },
      { arg: 'rubric.file_id', role: 'rubric', shape: 'text', remoteReason: 'a rubric in an uploaded file' },
    ],
    requiresPackage: true, docs: DOCS.anthropic,
  },
];

const ANTHROPIC_CLIENTS = [
  'Anthropic', 'AsyncAnthropic', 'AnthropicBedrock', 'AsyncAnthropicBedrock', 'AnthropicBedrockMantle',
  'AnthropicVertex', 'AsyncAnthropicVertex', 'AnthropicFoundry', 'AsyncAnthropicFoundry',
  'AnthropicAWS', 'AsyncAnthropicAWS', 'AnthropicGoogleCloud', 'AsyncAnthropicGoogleCloud',
];
const OPENAI_CLIENTS = ['OpenAI', 'AsyncOpenAI', 'AzureOpenAI', 'AsyncAzureOpenAI'];
const OPENAI_COMPATIBLE = {
  groq: 'groq', together: 'together', 'cerebras.cloud.sdk': 'cerebras', fireworks: 'fireworks',
  'groq-sdk': 'groq', 'together-ai': 'together', '@cerebras/cerebras_cloud_sdk': 'cerebras',
};

const LANGCHAIN_PY = [
  'langchain', 'langchain_core', 'langchain_community', 'langchain_openai', 'langchain_anthropic',
  'langchain_google_genai', 'langchain_google_vertexai', 'langchain_ollama', 'langchain_mistralai', 'langchain_groq',
  'langchain_aws', 'langchain_cohere', 'langchain_together', 'langchain_fireworks', 'langchain_deepseek',
  'langchain_xai', 'langchain_litellm', 'langgraph',
];
const LANGCHAIN_JS = ['langchain', '@langchain/*'];
const CHAT_MODEL_CLASSES = [
  'ChatOpenAI', 'AzureChatOpenAI', 'ChatAnthropic', 'ChatGoogleGenerativeAI', 'ChatVertexAI', 'ChatOllama',
  'ChatMistralAI', 'ChatGroq', 'ChatBedrock', 'ChatBedrockConverse', 'ChatLiteLLM', 'ChatTogether',
  'ChatFireworks', 'ChatDeepSeek', 'ChatXAI', 'ChatCohere', 'init_chat_model', 'initChatModel',
];

const DOCS = {
  anthropic: 'https://platform.claude.com/docs/en/api/messages (and the claude-api skill reference)',
  claudeAgentSdk: 'https://code.claude.com/docs/en/agent-sdk/overview',
  openaiPy: 'https://github.com/openai/openai-python/blob/main/api.md',
  openaiJs: 'https://github.com/openai/openai-node/blob/master/api.md',
  openaiAgentsPy: 'https://github.com/openai/openai-agents-python/blob/main/src/agents/agent.py',
  openaiAgentsJs: 'https://github.com/openai/openai-agents-js',
  genaiPy: 'https://github.com/googleapis/python-genai',
  genaiJs: 'https://github.com/googleapis/js-genai',
  interactions: 'https://ai.google.dev/gemini-api/docs/interactions',
  legacyGemini: 'https://ai.google.dev/gemini-api/docs/migrate',
  adk: 'https://adk.dev/agents/llm-agents/',
  litellm: 'https://docs.litellm.ai/docs/completion',
  langchainPy: 'https://docs.langchain.com/oss/python/langchain/agents',
  langchainJs: 'https://docs.langchain.com/oss/javascript/langchain/agents',
  langgraphJs: 'https://reference.langchain.com/javascript/langchain-langgraph/prebuilt/CreateReactAgentParams',
  llamaindexPy: 'https://developers.llamaindex.ai/python/framework/module_guides/models/prompts/usage_pattern/',
  llamaindexTs: 'https://github.com/run-llama/LlamaIndexTS/tree/main/packages',
  crewai: 'https://docs.crewai.com/en/concepts/agents',
  pydanticAi: 'https://pydantic.dev/docs/ai/core-concepts/agent/',
  aiSdk: 'https://ai-sdk.dev/docs/reference/ai-sdk-core/generate-text',
  mastra: 'https://mastra.ai/reference/agents/agent',
  ollama: 'https://github.com/ollama/ollama-python',
  mistral: 'https://github.com/mistralai/client-python',
  cohere: 'https://github.com/cohere-ai/cohere-python',
  bedrock: 'https://docs.aws.amazon.com/bedrock/latest/userguide/conversation-inference.html',
};

// ---------------------------------------------------------------------------------------------
// Python

/** @type {Entry[]} */
const PYTHON = [
  // ── Anthropic ──
  {
    id: 'anthropic.messages.create', provider: 'anthropic', kind: 'sdk', label: 'Anthropic message',
    packages: ['anthropic'],
    match: { methodChain: ['messages', 'create'] },
    alsoMatch: [
      { methodChain: ['messages', 'stream'] },
      { methodChain: ['messages', 'parse'] },
      { methodChain: ['messages', 'tool_runner'] },
      { methodChain: ['messages', 'with_raw_response', 'create'] },
      { methodChain: ['messages', 'with_streaming_response', 'create'] },
    ],
    slots: ANTHROPIC_SLOTS, modelArg: 'model', clients: ANTHROPIC_CLIENTS, docs: DOCS.anthropic,
  },
  {
    id: 'anthropic.messages.batches.create', provider: 'anthropic', kind: 'sdk', label: 'Anthropic message batch',
    packages: ['anthropic'],
    match: { methodChain: ['messages', 'batches', 'create'] },
    slots: [
      { arg: 'requests[*].params.system', role: 'system', shape: 'text-or-blocks' },
      { arg: 'requests[*].params.messages', role: '*', shape: 'messages' },
    ],
    docs: DOCS.anthropic,
  },
  {
    id: 'anthropic.beta.agents.create', provider: 'anthropic', kind: 'sdk', label: 'Anthropic managed agent',
    packages: ['anthropic'],
    match: { methodChain: ['beta', 'agents', 'create'] },
    alsoMatch: [{ methodChain: ['beta', 'agents', 'update'] }],
    slots: [{ arg: 'system', role: 'system', shape: 'text' }],
    modelArg: 'model', requiresPackage: true, docs: DOCS.anthropic,
  },
  ...anthropicSessionEvents(['anthropic']),
  // ── Claude Agent SDK ──
  {
    id: 'claude_agent_sdk.query', provider: 'anthropic', kind: 'framework', label: 'Claude Agent SDK query',
    packages: ['claude_agent_sdk'],
    match: { callee: 'query' },
    slots: [
      { arg: 'options.system_prompt', role: 'system', shape: 'text-or-list' },
      { arg: 'options.system_prompt.prompt', role: 'system', shape: 'text-or-list' },
      { arg: 'options.system_prompt.append', role: 'system', shape: 'text' },
      { arg: 'prompt', role: 'prompt', shape: 'text' },
    ],
    modelArg: 'options.model', docs: DOCS.claudeAgentSdk,
  },
  {
    id: 'claude_agent_sdk.ClaudeSDKClient', provider: 'anthropic', kind: 'framework', label: 'Claude Agent SDK client',
    packages: ['claude_agent_sdk'],
    match: { construct: 'ClaudeSDKClient' },
    slots: [
      { arg: 'options.system_prompt', role: 'system', shape: 'text-or-list' },
      { arg: 'options.system_prompt.prompt', role: 'system', shape: 'text-or-list' },
      { arg: 'options.system_prompt.append', role: 'system', shape: 'text' },
    ],
    requiresSlot: true, docs: DOCS.claudeAgentSdk,
  },
  {
    id: 'claude_agent_sdk.ClaudeSDKClient.query', provider: 'anthropic', kind: 'framework', label: 'Claude Agent SDK client query',
    packages: ['claude_agent_sdk'],
    match: { methodChain: ['query'] },
    slots: [{ arg: 0, role: 'prompt', shape: 'text' }, { arg: 'prompt', role: 'prompt', shape: 'text' }],
    receiverFrom: ['ClaudeSDKClient'], requiresPackage: true, docs: DOCS.claudeAgentSdk,
  },
  {
    id: 'claude_agent_sdk.AgentDefinition', provider: 'anthropic', kind: 'framework', label: 'Claude Agent SDK subagent',
    packages: ['claude_agent_sdk'],
    match: { construct: 'AgentDefinition' },
    slots: [
      { arg: 'description', role: 'description', shape: 'text' },
      { arg: 'prompt', role: 'system', shape: 'text' },
    ],
    docs: DOCS.claudeAgentSdk,
  },

  // ── OpenAI ──
  {
    id: 'openai.chat.completions.create', provider: 'openai', kind: 'sdk', label: 'OpenAI chat completion',
    packages: ['openai', 'groq', 'together', 'cerebras.cloud.sdk', 'fireworks'],
    match: { methodChain: ['chat', 'completions', 'create'] },
    alsoMatch: [
      { methodChain: ['chat', 'completions', 'parse'] },
      { methodChain: ['chat', 'completions', 'stream'] },
      { methodChain: ['chat', 'completions', 'with_raw_response', 'create'] },
      { methodChain: ['chat', 'completions', 'with_streaming_response', 'create'] },
    ],
    slots: CHAT_MESSAGES, modelArg: 'model', clients: OPENAI_CLIENTS, providerByPackage: OPENAI_COMPATIBLE,
    docs: DOCS.openaiPy,
  },
  {
    id: 'openai.responses.create', provider: 'openai', kind: 'sdk', label: 'OpenAI response',
    packages: ['openai'],
    match: { methodChain: ['responses', 'create'] },
    alsoMatch: [
      { methodChain: ['responses', 'parse'] },
      { methodChain: ['responses', 'stream'] },
      { methodChain: ['responses', 'with_raw_response', 'create'] },
      { methodChain: ['responses', 'with_streaming_response', 'create'] },
    ],
    slots: [
      { arg: 'instructions', role: 'instructions', shape: 'text' },
      OPENAI_PROMPT_REMOTE,
      { arg: 'input', role: '*', shape: 'text-or-messages', textRole: 'user' },
    ],
    modelArg: 'model', clients: OPENAI_CLIENTS, docs: DOCS.openaiPy,
  },
  {
    id: 'openai.completions.create', provider: 'openai', kind: 'sdk', label: 'OpenAI text completion',
    packages: ['openai'],
    match: { methodChain: ['completions', 'create'] },
    slots: OPENAI_COMPLETION_SLOTS, modelArg: 'model', clients: OPENAI_CLIENTS, docs: DOCS.openaiPy,
  },
  {
    id: 'openai.audio.transcriptions.create', provider: 'openai', kind: 'sdk', label: 'OpenAI transcription',
    packages: ['openai'],
    match: { methodChain: ['audio', 'transcriptions', 'create'] },
    slots: PROMPT_ONLY, modelArg: 'model', docs: DOCS.openaiPy,
  },
  {
    id: 'openai.audio.translations.create', provider: 'openai', kind: 'sdk', label: 'OpenAI audio translation',
    packages: ['openai'],
    match: { methodChain: ['audio', 'translations', 'create'] },
    slots: PROMPT_ONLY, modelArg: 'model', docs: DOCS.openaiPy,
  },
  {
    id: 'openai.audio.speech.create', provider: 'openai', kind: 'sdk', label: 'OpenAI speech',
    packages: ['openai'],
    match: { methodChain: ['audio', 'speech', 'create'] },
    alsoMatch: [{ methodChain: ['audio', 'speech', 'with_streaming_response', 'create'] }],
    slots: [
      { arg: 'instructions', role: 'instructions', shape: 'text' },
      { arg: 'input', role: 'input', shape: 'text' },
    ],
    modelArg: 'model', docs: DOCS.openaiPy,
  },
  {
    id: 'openai.images.generate', provider: 'openai', kind: 'sdk', label: 'OpenAI image',
    packages: ['openai'],
    match: { methodChain: ['images', 'generate'] },
    alsoMatch: [{ methodChain: ['images', 'edit'] }],
    slots: PROMPT_ONLY, modelArg: 'model', docs: DOCS.openaiPy,
  },
  {
    id: 'openai.videos.create', provider: 'openai', kind: 'sdk', label: 'OpenAI video',
    packages: ['openai'],
    match: { methodChain: ['videos', 'create'] },
    alsoMatch: [
      { methodChain: ['videos', 'create_and_poll'] }, { methodChain: ['videos', 'remix'] },
      { methodChain: ['videos', 'edit'] }, { methodChain: ['videos', 'extend'] },
    ],
    slots: PROMPT_ONLY, modelArg: 'model', docs: DOCS.openaiPy,
  },
  {
    id: 'openai.beta.assistants.create', provider: 'openai', kind: 'sdk', label: 'OpenAI assistant',
    packages: ['openai'],
    match: { methodChain: ['assistants', 'create'] },
    alsoMatch: [{ methodChain: ['assistants', 'update'] }],
    slots: [{ arg: 'instructions', role: 'instructions', shape: 'text' }],
    modelArg: 'model', docs: DOCS.openaiPy,
  },
  {
    id: 'openai.beta.threads.create', provider: 'openai', kind: 'sdk', label: 'OpenAI thread',
    packages: ['openai'],
    match: { methodChain: ['beta', 'threads', 'create'] },
    slots: CHAT_MESSAGES, requiresSlot: true, docs: DOCS.openaiPy,
  },
  {
    id: 'openai.beta.threads.create_and_run', provider: 'openai', kind: 'sdk', label: 'OpenAI thread run',
    packages: ['openai'],
    match: { methodChain: ['threads', 'create_and_run'] },
    alsoMatch: [{ methodChain: ['threads', 'create_and_run_poll'] }, { methodChain: ['threads', 'create_and_run_stream'] }],
    slots: [
      { arg: 'instructions', role: 'instructions', shape: 'text' },
      { arg: 'thread.messages', role: '*', shape: 'messages' },
    ],
    modelArg: 'model', docs: DOCS.openaiPy,
  },
  {
    id: 'openai.beta.threads.messages.create', provider: 'openai', kind: 'sdk', label: 'OpenAI thread message',
    packages: ['openai'],
    match: { methodChain: ['threads', 'messages', 'create'] },
    slots: [{ arg: 'content', role: 'user', roleArg: 'role', shape: 'text-or-blocks' }],
    docs: DOCS.openaiPy,
  },
  {
    id: 'openai.beta.threads.runs.create', provider: 'openai', kind: 'sdk', label: 'OpenAI run',
    packages: ['openai'],
    match: { methodChain: ['threads', 'runs', 'create'] },
    alsoMatch: [
      { methodChain: ['threads', 'runs', 'create_and_poll'] }, { methodChain: ['threads', 'runs', 'create_and_stream'] },
      { methodChain: ['threads', 'runs', 'stream'] },
    ],
    slots: [
      { arg: 'instructions', role: 'instructions', shape: 'text' },
      { arg: 'additional_instructions', role: 'instructions', shape: 'text' },
      { arg: 'additional_messages', role: '*', shape: 'messages' },
    ],
    modelArg: 'model', docs: DOCS.openaiPy,
  },
  {
    id: 'openai.conversations.create', provider: 'openai', kind: 'sdk', label: 'OpenAI conversation',
    packages: ['openai'],
    match: { methodChain: ['conversations', 'create'] },
    alsoMatch: [{ methodChain: ['conversations', 'items', 'create'] }],
    slots: [{ arg: 'items', role: '*', shape: 'messages' }], requiresSlot: true, docs: DOCS.openaiPy,
  },
  {
    id: 'openai.decisions.create', provider: 'openai', kind: 'sdk', label: 'OpenAI decision',
    packages: ['openai'],
    match: { methodChain: ['decisions', 'create'] },
    slots: [
      { arg: 'questions[*].instructions', role: 'instructions', shape: 'text' },
      { arg: 'input', role: '*', shape: 'text-or-messages', textRole: 'user' },
    ],
    modelArg: 'model', docs: DOCS.openaiPy,
  },
  {
    id: 'openai.beta.agents.create', provider: 'openai', kind: 'sdk', label: 'OpenAI managed agent',
    packages: ['openai'],
    match: { methodChain: ['beta', 'agents', 'create'] },
    alsoMatch: [{ methodChain: ['beta', 'agents', 'update'] }],
    slots: [{ arg: 'instructions', role: 'instructions', shape: 'text' }],
    modelArg: 'model', requiresPackage: true, docs: DOCS.openaiPy,
  },
  {
    id: 'openai.realtime.client_secrets.create', provider: 'openai', kind: 'sdk', label: 'OpenAI realtime session',
    packages: ['openai'],
    match: { methodChain: ['realtime', 'client_secrets', 'create'] },
    slots: REALTIME_SESSION_SLOTS, modelArg: 'session.model', docs: DOCS.openaiPy,
  },
  {
    id: 'openai.beta.realtime.sessions.create', provider: 'openai', kind: 'sdk', label: 'OpenAI realtime session',
    packages: ['openai'],
    match: { methodChain: ['realtime', 'sessions', 'create'] },
    slots: [{ arg: 'instructions', role: 'instructions', shape: 'text' }], modelArg: 'model', docs: DOCS.openaiPy,
  },
  {
    id: 'openai.realtime.calls.accept', provider: 'openai', kind: 'sdk', label: 'OpenAI realtime call',
    packages: ['openai'],
    match: { methodChain: ['realtime', 'calls', 'accept'] },
    slots: [{ arg: 'instructions', role: 'instructions', shape: 'text' }, OPENAI_PROMPT_REMOTE],
    modelArg: 'model', docs: DOCS.openaiPy,
  },
  {
    id: 'openai.live.create', provider: 'openai', kind: 'sdk', label: 'OpenAI live session',
    packages: ['openai'],
    match: { methodChain: ['live', 'create'] },
    slots: LIVE_SESSION_SLOTS, modelArg: 'session.model', requiresPackage: true,
    docs: 'https://github.com/openai/openai-python/blob/main/src/openai/resources/live/api.md',
  },
  {
    id: 'openai.live.sessions.accept', provider: 'openai', kind: 'sdk', label: 'OpenAI live session',
    packages: ['openai'],
    match: { methodChain: ['live', 'sessions', 'accept'] },
    slots: [{ arg: 'session.instructions', role: 'instructions', shape: 'text' }],
    modelArg: 'session.model', docs: 'https://github.com/openai/openai-python/blob/main/src/openai/resources/live/api.md',
  },
  // Realtime: an event object ({"type": "session.update", "session": {...}}) sent over the socket, or the
  // SDK connection helper (connection.session.update(session={...})). The slot paths are the same.
  {
    id: 'openai.realtime.session.update', provider: 'openai', kind: 'event', label: 'OpenAI realtime session update',
    packages: ['openai'],
    match: { eventObject: { key: 'type', value: 'session.update' } },
    alsoMatch: [{ methodChain: ['session', 'update'] }],
    slots: REALTIME_SESSION_SLOTS,
    requiresPackage: true, requiresSlot: true, docs: 'https://github.com/openai/openai-python#realtime-api',
  },
  {
    id: 'openai.realtime.response.create', provider: 'openai', kind: 'event', label: 'OpenAI realtime response',
    packages: ['openai'],
    match: { eventObject: { key: 'type', value: 'response.create' } },
    alsoMatch: [{ methodChain: ['response', 'create'] }],
    slots: REALTIME_RESPONSE_SLOTS,
    requiresPackage: true, requiresSlot: true, docs: 'https://github.com/openai/openai-python#realtime-api',
  },
  {
    id: 'openai.realtime.conversation.item.create', provider: 'openai', kind: 'event', label: 'OpenAI realtime message',
    packages: ['openai'],
    match: { eventObject: { key: 'type', value: 'conversation.item.create' } },
    alsoMatch: [{ methodChain: ['conversation', 'item', 'create'] }],
    slots: REALTIME_ITEM_SLOTS,
    requiresPackage: true, requiresSlot: true, docs: 'https://github.com/openai/openai-python#realtime-api',
  },
  // ── OpenAI Agents SDK (module name `agents`) ──
  {
    id: 'openai.agents.Agent', provider: 'openai', kind: 'framework', label: 'OpenAI agent',
    packages: ['agents'],
    match: { construct: 'Agent' },
    alsoMatch: [{ construct: 'SandboxAgent' }, { construct: 'RealtimeAgent' }],
    slots: [
      { arg: 'instructions', role: 'instructions', shape: 'text' },
      OPENAI_PROMPT_REMOTE,
      { arg: 'handoff_description', role: 'description', shape: 'text' },
    ],
    modelArg: 'model', docs: DOCS.openaiAgentsPy,
  },
  {
    id: 'openai.agents.Agent.clone', provider: 'openai', kind: 'framework', label: 'OpenAI agent copy',
    packages: ['agents'],
    match: { methodChain: ['clone'] },
    slots: [{ arg: 'instructions', role: 'instructions', shape: 'text' }],
    receiverFrom: ['Agent', 'SandboxAgent'], requiresPackage: true, requiresSlot: true, docs: DOCS.openaiAgentsPy,
  },
  {
    id: 'openai.agents.Runner.run', provider: 'openai', kind: 'framework', label: 'OpenAI agent run',
    packages: ['agents'],
    match: { callee: 'Runner.run' },
    alsoMatch: [{ callee: 'Runner.run_sync' }, { callee: 'Runner.run_streamed' }],
    slots: [
      { arg: 1, role: '*', shape: 'text-or-messages', textRole: 'user' },
      { arg: 'input', role: '*', shape: 'text-or-messages', textRole: 'user' },
    ],
    docs: 'https://github.com/openai/openai-agents-python/blob/main/src/agents/run.py',
  },

  // ── Google: google-genai ──
  {
    id: 'google.genai.models.generate_content', provider: 'google', kind: 'sdk', label: 'Gemini content',
    packages: ['google.genai'],
    match: { methodChain: ['models', 'generate_content'] },
    alsoMatch: [{ methodChain: ['models', 'generate_content_stream'] }],
    slots: [
      { arg: 'config.system_instruction', role: 'system', shape: 'text-or-parts', textRole: 'system' },
      { arg: 'contents', role: '*', shape: 'text-or-parts', textRole: 'user' },
    ],
    modelArg: 'model', clients: ['Client'], docs: DOCS.genaiPy,
  },
  {
    id: 'google.genai.chats.create', provider: 'google', kind: 'sdk', label: 'Gemini chat',
    packages: ['google.genai'],
    match: { methodChain: ['chats', 'create'] },
    slots: [
      { arg: 'config.system_instruction', role: 'system', shape: 'text-or-parts', textRole: 'system' },
      { arg: 'history', role: '*', shape: 'text-or-parts', textRole: 'user' },
    ],
    modelArg: 'model', docs: DOCS.genaiPy,
  },
  {
    id: 'google.genai.chats.send_message', provider: 'google', kind: 'sdk', label: 'Gemini chat message',
    packages: ['google.genai'],
    match: { methodChain: ['send_message'] },
    alsoMatch: [{ methodChain: ['send_message_stream'] }],
    slots: [
      { arg: 0, role: '*', shape: 'text-or-parts', textRole: 'user' },
      { arg: 'message', role: '*', shape: 'text-or-parts', textRole: 'user' },
    ],
    receiverFrom: ['chats.create'], requiresPackage: true, docs: DOCS.genaiPy,
  },
  {
    id: 'google.genai.caches.create', provider: 'google', kind: 'sdk', label: 'Gemini context cache',
    packages: ['google.genai'],
    match: { methodChain: ['caches', 'create'] },
    slots: [
      { arg: 'config.system_instruction', role: 'system', shape: 'text-or-parts', textRole: 'system' },
      { arg: 'config.contents', role: '*', shape: 'text-or-parts', textRole: 'user' },
    ],
    modelArg: 'model', requiresPackage: true, docs: DOCS.genaiPy,
  },
  {
    id: 'google.genai.live.connect', provider: 'google', kind: 'sdk', label: 'Gemini live session',
    packages: ['google.genai'],
    match: { methodChain: ['live', 'connect'] },
    slots: [{ arg: 'config.system_instruction', role: 'system', shape: 'text-or-parts', textRole: 'system' }],
    modelArg: 'model', requiresPackage: true, docs: DOCS.genaiPy,
  },
  {
    id: 'google.genai.interactions.create', provider: 'google', kind: 'sdk', label: 'Gemini interaction',
    packages: ['google.genai'],
    match: { methodChain: ['interactions', 'create'] },
    slots: [
      { arg: 'system_instruction', role: 'system', shape: 'text' },
      { arg: 'input', role: 'input', shape: 'text-or-blocks' },
    ],
    modelArg: 'model', docs: DOCS.interactions,
  },
  {
    id: 'google.genai.models.generate_images', provider: 'google', kind: 'sdk', label: 'Gemini image or video',
    packages: ['google.genai'],
    match: { methodChain: ['models', 'generate_images'] },
    alsoMatch: [{ methodChain: ['models', 'generate_videos'] }, { methodChain: ['models', 'edit_image'] }],
    slots: PROMPT_ONLY, modelArg: 'model', docs: DOCS.genaiPy,
  },
  // ── Google: legacy google.generativeai and Vertex AI SDK ──
  {
    id: 'google.generativeai.GenerativeModel', provider: 'google', kind: 'sdk', label: 'Gemini model (legacy SDK)',
    packages: ['google.generativeai', 'vertexai'],
    match: { construct: 'GenerativeModel' },
    slots: [{ arg: 'system_instruction', role: 'system', shape: 'text-or-parts', textRole: 'system' }],
    modelArg: [0, 'model_name'], requiresSlot: true, docs: DOCS.legacyGemini,
  },
  {
    id: 'google.generativeai.generate_content', provider: 'google', kind: 'sdk', label: 'Gemini content (legacy SDK)',
    packages: ['google.generativeai', 'vertexai'],
    match: { methodChain: ['generate_content'] },
    alsoMatch: [{ methodChain: ['generate_content_async'] }],
    slots: [
      { arg: 0, role: '*', shape: 'text-or-parts', textRole: 'user' },
      { arg: 'contents', role: '*', shape: 'text-or-parts', textRole: 'user' },
    ],
    receiverFrom: ['GenerativeModel'], requiresPackage: true, docs: DOCS.legacyGemini,
  },
  {
    id: 'google.generativeai.start_chat', provider: 'google', kind: 'sdk', label: 'Gemini chat (legacy SDK)',
    packages: ['google.generativeai', 'vertexai'],
    match: { methodChain: ['start_chat'] },
    slots: [{ arg: 'history', role: '*', shape: 'text-or-parts', textRole: 'user' }],
    receiverFrom: ['GenerativeModel'], requiresPackage: true, requiresSlot: true, docs: DOCS.legacyGemini,
  },
  {
    id: 'google.generativeai.send_message', provider: 'google', kind: 'sdk', label: 'Gemini chat message (legacy SDK)',
    packages: ['google.generativeai', 'vertexai'],
    match: { methodChain: ['send_message'] },
    alsoMatch: [{ methodChain: ['send_message_async'] }],
    slots: [
      { arg: 0, role: '*', shape: 'text-or-parts', textRole: 'user' },
      { arg: 'content', role: '*', shape: 'text-or-parts', textRole: 'user' },
    ],
    receiverFrom: ['start_chat'], requiresPackage: true, docs: DOCS.legacyGemini,
  },
  // ── Google Agent Development Kit ──
  {
    id: 'google.adk.LlmAgent', provider: 'google', kind: 'framework', label: 'Google ADK agent',
    packages: ['google.adk'],
    match: { construct: 'LlmAgent' },
    alsoMatch: [{ construct: 'Agent' }],
    slots: [
      { arg: 'global_instruction', role: 'system', shape: 'text', templateVars: 'adk' },
      { arg: 'instruction', role: 'instructions', shape: 'text', templateVars: 'adk' },
      { arg: 'description', role: 'description', shape: 'text' },
    ],
    modelArg: 'model', docs: DOCS.adk,
  },

  // ── LiteLLM ──
  {
    id: 'litellm.completion', provider: 'litellm', kind: 'sdk', label: 'LiteLLM completion',
    packages: ['litellm'],
    match: { callee: 'completion' },
    alsoMatch: [
      { callee: 'acompletion' },
      { methodChain: ['completion'], receiverFrom: ['Router'] },
      { methodChain: ['acompletion'], receiverFrom: ['Router'] },
    ],
    slots: CHAT_MESSAGES, modelArg: 'model', docs: DOCS.litellm,
  },
  {
    id: 'litellm.responses', provider: 'litellm', kind: 'sdk', label: 'LiteLLM response',
    packages: ['litellm'],
    match: { callee: 'responses' },
    alsoMatch: [{ callee: 'aresponses' }],
    slots: [
      { arg: 'instructions', role: 'instructions', shape: 'text' },
      { arg: 'input', role: '*', shape: 'text-or-messages', textRole: 'user' },
    ],
    modelArg: 'model', docs: 'https://docs.litellm.ai/docs/response_api',
  },
  {
    id: 'litellm.text_completion', provider: 'litellm', kind: 'sdk', label: 'LiteLLM text completion',
    packages: ['litellm'],
    match: { callee: 'text_completion' },
    alsoMatch: [{ callee: 'atext_completion' }],
    slots: [{ arg: 'prompt', role: 'prompt', shape: 'text-or-list' }], modelArg: 'model', docs: DOCS.litellm,
  },

  // ── LangChain / LangGraph ──
  {
    id: 'langchain.ChatPromptTemplate.from_messages', provider: 'langchain', kind: 'framework', label: 'LangChain chat prompt',
    packages: LANGCHAIN_PY,
    match: { callee: 'ChatPromptTemplate.from_messages' },
    alsoMatch: [{ construct: 'ChatPromptTemplate' }],
    slots: [
      { arg: 0, role: '*', shape: 'messages', templateVars: 'braces', templateFormatArg: 'template_format' },
      { arg: 'messages', role: '*', shape: 'messages', templateVars: 'braces', templateFormatArg: 'template_format' },
    ],
    docs: 'https://reference.langchain.com/python/langchain-core/prompts/chat/ChatPromptTemplate',
  },
  {
    id: 'langchain.ChatPromptTemplate.from_template', provider: 'langchain', kind: 'framework', label: 'LangChain chat prompt',
    packages: LANGCHAIN_PY,
    match: { callee: 'ChatPromptTemplate.from_template' },
    slots: [
      { arg: 0, role: 'user', shape: 'text', templateVars: 'braces', templateFormatArg: 'template_format' },
      { arg: 'template', role: 'user', shape: 'text', templateVars: 'braces', templateFormatArg: 'template_format' },
    ],
    docs: 'https://reference.langchain.com/python/langchain-core/prompts/chat/ChatPromptTemplate',
  },
  {
    id: 'langchain.PromptTemplate.from_template', provider: 'langchain', kind: 'framework', label: 'LangChain prompt template',
    packages: LANGCHAIN_PY,
    match: { callee: 'PromptTemplate.from_template' },
    slots: [
      { arg: 0, role: 'template', shape: 'text', templateVars: 'braces', templateFormatArg: 'template_format' },
      { arg: 'template', role: 'template', shape: 'text', templateVars: 'braces', templateFormatArg: 'template_format' },
    ],
    docs: 'https://reference.langchain.com/python/langchain-core/prompts/prompt/PromptTemplate',
  },
  {
    id: 'langchain.PromptTemplate', provider: 'langchain', kind: 'framework', label: 'LangChain prompt template',
    packages: LANGCHAIN_PY,
    match: { construct: 'PromptTemplate' },
    slots: [{ arg: 'template', role: 'template', shape: 'text', templateVars: 'braces', templateFormatArg: 'template_format' }],
    docs: 'https://reference.langchain.com/python/langchain-core/prompts/prompt/PromptTemplate',
  },
  {
    id: 'langchain.SystemMessagePromptTemplate.from_template', provider: 'langchain', kind: 'framework',
    label: 'LangChain system message template', packages: LANGCHAIN_PY,
    match: { callee: 'SystemMessagePromptTemplate.from_template' },
    slots: [
      { arg: 0, role: 'system', shape: 'text', templateVars: 'braces', templateFormatArg: 'template_format' },
      { arg: 'template', role: 'system', shape: 'text', templateVars: 'braces', templateFormatArg: 'template_format' },
    ],
    nestable: true, docs: 'https://reference.langchain.com/python/langchain-core/prompts/chat',
  },
  {
    id: 'langchain.HumanMessagePromptTemplate.from_template', provider: 'langchain', kind: 'framework',
    label: 'LangChain user message template', packages: LANGCHAIN_PY,
    match: { callee: 'HumanMessagePromptTemplate.from_template' },
    slots: [
      { arg: 0, role: 'user', shape: 'text', templateVars: 'braces', templateFormatArg: 'template_format' },
      { arg: 'template', role: 'user', shape: 'text', templateVars: 'braces', templateFormatArg: 'template_format' },
    ],
    nestable: true, docs: 'https://reference.langchain.com/python/langchain-core/prompts/chat',
  },
  {
    id: 'langchain.AIMessagePromptTemplate.from_template', provider: 'langchain', kind: 'framework',
    label: 'LangChain assistant message template', packages: LANGCHAIN_PY,
    match: { callee: 'AIMessagePromptTemplate.from_template' },
    slots: [
      { arg: 0, role: 'assistant', shape: 'text', templateVars: 'braces', templateFormatArg: 'template_format' },
      { arg: 'template', role: 'assistant', shape: 'text', templateVars: 'braces', templateFormatArg: 'template_format' },
    ],
    nestable: true, docs: 'https://reference.langchain.com/python/langchain-core/prompts/chat',
  },
  {
    id: 'langchain.SystemMessage', provider: 'langchain', kind: 'framework', label: 'LangChain system message',
    packages: LANGCHAIN_PY,
    match: { construct: 'SystemMessage' },
    slots: [{ arg: 0, role: 'system', shape: 'text-or-blocks' }, { arg: 'content', role: 'system', shape: 'text-or-blocks' }],
    nestable: true, docs: 'https://reference.langchain.com/python/langchain-core/messages/system/SystemMessage',
  },
  {
    id: 'langchain.HumanMessage', provider: 'langchain', kind: 'framework', label: 'LangChain user message',
    packages: LANGCHAIN_PY,
    match: { construct: 'HumanMessage' },
    slots: [{ arg: 0, role: 'user', shape: 'text-or-blocks' }, { arg: 'content', role: 'user', shape: 'text-or-blocks' }],
    nestable: true, docs: 'https://reference.langchain.com/python/langchain-core/messages/human/HumanMessage',
  },
  {
    id: 'langchain.AIMessage', provider: 'langchain', kind: 'framework', label: 'LangChain assistant message',
    packages: LANGCHAIN_PY,
    match: { construct: 'AIMessage' },
    slots: [{ arg: 0, role: 'assistant', shape: 'text-or-blocks' }, { arg: 'content', role: 'assistant', shape: 'text-or-blocks' }],
    nestable: true, docs: 'https://reference.langchain.com/python/langchain-core/messages/ai/AIMessage',
  },
  {
    id: 'langgraph.create_react_agent', provider: 'langchain', kind: 'framework', label: 'LangGraph ReAct agent',
    packages: ['langgraph'],
    match: { callee: 'create_react_agent' },
    slots: [
      { arg: 'prompt', role: 'system', shape: 'text-or-blocks' },
      { arg: 'state_modifier', role: 'system', shape: 'text-or-blocks' },
      { arg: 'messages_modifier', role: 'system', shape: 'text-or-blocks' },
    ],
    modelArg: [0, 'model'], docs: 'https://docs.langchain.com/oss/python/langgraph/agentic-rag',
  },
  {
    id: 'langchain.create_agent', provider: 'langchain', kind: 'framework', label: 'LangChain agent',
    packages: ['langchain'],
    match: { callee: 'create_agent' },
    slots: [{ arg: 'system_prompt', role: 'system', shape: 'text-or-blocks' }],
    modelArg: [0, 'model'], docs: DOCS.langchainPy,
  },
  {
    id: 'langchain.chat_model.invoke', provider: 'langchain', kind: 'framework', label: 'LangChain model call',
    packages: LANGCHAIN_PY,
    match: { methodChain: ['invoke'] },
    alsoMatch: [{ methodChain: ['ainvoke'] }, { methodChain: ['stream'] }, { methodChain: ['astream'] }],
    slots: [
      { arg: 0, role: '*', shape: 'text-or-messages', textRole: 'user' },
      { arg: 'input', role: '*', shape: 'text-or-messages', textRole: 'user' },
    ],
    receiverFrom: CHAT_MODEL_CLASSES, requiresPackage: true,
    docs: 'https://docs.langchain.com/oss/python/langchain/models',
  },
  {
    id: 'langchain.agent.invoke', provider: 'langchain', kind: 'framework', label: 'LangChain agent call',
    packages: LANGCHAIN_PY,
    match: { methodChain: ['invoke'] },
    alsoMatch: [{ methodChain: ['ainvoke'] }, { methodChain: ['stream'] }, { methodChain: ['astream'] }],
    slots: [
      { arg: '0.messages', role: '*', shape: 'messages' },
      { arg: 'input.messages', role: '*', shape: 'messages' },
    ],
    receiverFrom: ['create_agent', 'create_react_agent'], requiresPackage: true, requiresSlot: true,
    docs: DOCS.langchainPy,
  },

  // ── LlamaIndex ──
  {
    id: 'llamaindex.PromptTemplate', provider: 'llamaindex', kind: 'framework', label: 'LlamaIndex prompt template',
    packages: ['llama_index'],
    match: { construct: 'PromptTemplate' },
    slots: [
      { arg: 0, role: 'template', shape: 'text', templateVars: 'safe-format' },
      { arg: 'template', role: 'template', shape: 'text', templateVars: 'safe-format' },
    ],
    docs: DOCS.llamaindexPy,
  },
  {
    id: 'llamaindex.RichPromptTemplate', provider: 'llamaindex', kind: 'framework', label: 'LlamaIndex prompt template',
    packages: ['llama_index'],
    match: { construct: 'RichPromptTemplate' },
    slots: [
      { arg: 0, role: 'template', shape: 'text', templateVars: 'jinja2' },
      { arg: 'template_str', role: 'template', shape: 'text', templateVars: 'jinja2' },
    ],
    docs: 'https://github.com/run-llama/llama_index/blob/main/llama-index-core/llama_index/core/prompts/rich.py',
  },
  {
    id: 'llamaindex.ChatPromptTemplate', provider: 'llamaindex', kind: 'framework', label: 'LlamaIndex chat prompt',
    packages: ['llama_index'],
    match: { construct: 'ChatPromptTemplate' },
    alsoMatch: [{ callee: 'ChatPromptTemplate.from_messages' }],
    slots: [
      { arg: 0, role: '*', shape: 'messages', templateVars: 'safe-format' },
      { arg: 'message_templates', role: '*', shape: 'messages', templateVars: 'safe-format' },
    ],
    docs: DOCS.llamaindexPy,
  },
  {
    id: 'llamaindex.ChatMessage', provider: 'llamaindex', kind: 'framework', label: 'LlamaIndex chat message',
    packages: ['llama_index'],
    match: { construct: 'ChatMessage' },
    slots: [
      { arg: 0, role: 'user', roleArg: 'role', shape: 'text-or-blocks' },
      { arg: 'content', role: 'user', roleArg: 'role', shape: 'text-or-blocks' },
    ],
    nestable: true, docs: DOCS.llamaindexPy,
  },
  {
    // SPEC 3: the system_prompt= keyword on chat engines and agents.
    id: 'llamaindex.system_prompt', provider: 'llamaindex', kind: 'framework', label: 'LlamaIndex system prompt',
    packages: ['llama_index'],
    match: { construct: 'FunctionAgent' },
    alsoMatch: [
      { construct: 'ReActAgent' }, { construct: 'CodeActAgent' }, { callee: 'AgentWorkflow.from_tools_or_functions' },
      { callee: 'ReActAgent.from_tools' }, { callee: 'OpenAIAgent.from_tools' }, { callee: 'FunctionCallingAgent.from_tools' },
      { methodChain: ['as_chat_engine'] }, { callee: 'SimpleChatEngine.from_defaults' }, { callee: 'ContextChatEngine.from_defaults' },
      { callee: 'CondensePlusContextChatEngine.from_defaults' }, { construct: 'CondensePlusContextChatEngine' },
    ],
    slots: [
      { arg: 'system_prompt', role: 'system', shape: 'text' },
      { arg: 'context_prompt', role: 'template', shape: 'text', templateVars: 'safe-format' },
    ],
    requiresPackage: true, requiresSlot: true,
    docs: 'https://developers.llamaindex.ai/python/framework/understanding/agent/ and .../chat_engines/simple/',
  },
  {
    id: 'llamaindex.agent.run', provider: 'llamaindex', kind: 'framework', label: 'LlamaIndex agent run',
    packages: ['llama_index'],
    match: { methodChain: ['run'] },
    slots: [{ arg: 'user_msg', role: 'user', shape: 'text' }, { arg: 0, role: 'user', shape: 'text' }],
    receiverFrom: ['FunctionAgent', 'ReActAgent', 'CodeActAgent', 'AgentWorkflow', 'from_tools_or_functions'],
    requiresPackage: true, requiresSlot: true,
    docs: 'https://developers.llamaindex.ai/python/framework/understanding/agent/',
  },
  {
    id: 'llamaindex.chat_engine.chat', provider: 'llamaindex', kind: 'framework', label: 'LlamaIndex chat message',
    packages: ['llama_index'],
    match: { methodChain: ['chat'] },
    alsoMatch: [{ methodChain: ['stream_chat'] }, { methodChain: ['achat'] }, { methodChain: ['astream_chat'] }],
    slots: [{ arg: 0, role: 'user', shape: 'text' }, { arg: 'message', role: 'user', shape: 'text' }],
    receiverFrom: ['as_chat_engine', 'from_defaults', 'CondensePlusContextChatEngine'], requiresPackage: true,
    docs: 'https://developers.llamaindex.ai/python/framework/module_guides/deploying/chat_engines/usage_pattern/',
  },

  // ── CrewAI ──
  {
    id: 'crewai.Agent', provider: 'crewai', kind: 'framework', label: 'CrewAI agent',
    packages: ['crewai'],
    match: { construct: 'Agent' },
    slots: [
      { arg: 'role', role: 'role', shape: 'text', templateVars: 'crewai' },
      { arg: 'goal', role: 'goal', shape: 'text', templateVars: 'crewai' },
      { arg: 'backstory', role: 'backstory', shape: 'text', templateVars: 'crewai' },
      { arg: 'system_template', role: 'template', shape: 'text' },
      { arg: 'prompt_template', role: 'template', shape: 'text' },
      { arg: 'response_template', role: 'template', shape: 'text' },
    ],
    modelArg: 'llm', docs: DOCS.crewai,
  },
  {
    id: 'crewai.Task', provider: 'crewai', kind: 'framework', label: 'CrewAI task',
    packages: ['crewai'],
    match: { construct: 'Task' },
    slots: [
      { arg: 'description', role: 'description', shape: 'text', templateVars: 'crewai' },
      { arg: 'expected_output', role: 'expected_output', shape: 'text', templateVars: 'crewai' },
    ],
    docs: 'https://docs.crewai.com/en/concepts/tasks',
  },

  // ── Pydantic AI ──
  {
    id: 'pydantic_ai.Agent', provider: 'pydantic-ai', kind: 'framework', label: 'Pydantic AI agent',
    packages: ['pydantic_ai'],
    match: { construct: 'Agent' },
    slots: [
      { arg: 'system_prompt', role: 'system', shape: 'text-or-list' },
      { arg: 'instructions', role: 'instructions', shape: 'text-or-list' },
    ],
    modelArg: [0, 'model'], dynamicDecorators: ['system_prompt', 'instructions'], docs: DOCS.pydanticAi,
  },
  {
    id: 'pydantic_ai.Agent.run', provider: 'pydantic-ai', kind: 'framework', label: 'Pydantic AI agent run',
    packages: ['pydantic_ai'],
    match: { methodChain: ['run_sync'] },
    alsoMatch: [
      { methodChain: ['run'] }, { methodChain: ['run_stream'] }, { methodChain: ['run_stream_events'] }, { methodChain: ['iter'] },
    ],
    slots: [{ arg: 0, role: 'user', shape: 'text-or-list' }, { arg: 'user_prompt', role: 'user', shape: 'text-or-list' }],
    receiverFrom: ['Agent'], requiresPackage: true, requiresSlot: true, docs: DOCS.pydanticAi,
  },

  // ── Instructor (patched clients) ──
  {
    id: 'instructor.create', provider: 'instructor', kind: 'framework', label: 'Instructor structured call',
    packages: ['instructor'],
    match: { methodChain: ['create'] },
    alsoMatch: [
      { methodChain: ['create_with_completion'] }, { methodChain: ['create_partial'] }, { methodChain: ['create_iterable'] },
    ],
    slots: [{ arg: 'system', role: 'system', shape: 'text-or-blocks' }, ...CHAT_MESSAGES],
    receiverFrom: ['from_provider', 'from_openai', 'from_anthropic', 'from_gemini', 'from_genai', 'from_litellm', 'patch'],
    requiresPackage: true, requiresSlot: true, docs: 'https://python.useinstructor.com/',
  },

  // ── Ollama ──
  {
    id: 'ollama.chat', provider: 'ollama', kind: 'sdk', label: 'Ollama chat',
    packages: ['ollama'],
    match: { callee: 'chat' },
    alsoMatch: [{ methodChain: ['chat'], receiverFrom: ['Client', 'AsyncClient'] }],
    slots: CHAT_MESSAGES, modelArg: 'model', requiresPackage: true, docs: DOCS.ollama,
  },
  {
    id: 'ollama.generate', provider: 'ollama', kind: 'sdk', label: 'Ollama generate',
    packages: ['ollama'],
    match: { callee: 'generate' },
    alsoMatch: [{ methodChain: ['generate'], receiverFrom: ['Client', 'AsyncClient'] }],
    slots: [
      { arg: 'system', role: 'system', shape: 'text' },
      { arg: 'template', role: 'template', shape: 'text' },
      { arg: 'prompt', role: 'prompt', shape: 'text' },
    ],
    modelArg: 'model', requiresPackage: true, docs: DOCS.ollama,
  },
  // ── Mistral ──
  {
    id: 'mistral.chat.complete', provider: 'mistral', kind: 'sdk', label: 'Mistral chat',
    packages: ['mistralai'],
    match: { methodChain: ['chat', 'complete'] },
    alsoMatch: [
      { methodChain: ['chat', 'complete_async'] }, { methodChain: ['chat', 'stream'] }, { methodChain: ['chat', 'stream_async'] },
      { methodChain: ['chat', 'parse'] },
    ],
    slots: CHAT_MESSAGES, modelArg: 'model', requiresPackage: true, clients: ['Mistral'], docs: DOCS.mistral,
  },
  {
    id: 'mistral.agents.complete', provider: 'mistral', kind: 'sdk', label: 'Mistral agent',
    packages: ['mistralai'],
    match: { methodChain: ['agents', 'complete'] },
    alsoMatch: [{ methodChain: ['agents', 'complete_async'] }, { methodChain: ['agents', 'stream'] }],
    slots: CHAT_MESSAGES, requiresPackage: true, docs: DOCS.mistral,
  },
  {
    id: 'mistral.fim.complete', provider: 'mistral', kind: 'sdk', label: 'Mistral code completion',
    packages: ['mistralai'],
    match: { methodChain: ['fim', 'complete'] },
    alsoMatch: [{ methodChain: ['fim', 'complete_async'] }],
    slots: PROMPT_ONLY, modelArg: 'model', requiresPackage: true, docs: DOCS.mistral,
  },
  // ── Cohere ──
  {
    id: 'cohere.chat', provider: 'cohere', kind: 'sdk', label: 'Cohere chat',
    packages: ['cohere'],
    match: { methodChain: ['chat'] },
    alsoMatch: [{ methodChain: ['chat_stream'] }],
    slots: [
      { arg: 'preamble', role: 'system', shape: 'text' },
      { arg: 'chat_history', role: '*', shape: 'messages' },
      { arg: 'messages', role: '*', shape: 'messages' },
      { arg: 'message', role: 'user', shape: 'text' },
    ],
    receiverFrom: ['ClientV2', 'AsyncClientV2', 'Client', 'AsyncClient', 'OciClientV2', 'OciClient'],
    modelArg: 'model', requiresPackage: true, docs: DOCS.cohere,
  },
  // ── AWS Bedrock ──
  {
    id: 'aws-bedrock.converse', provider: 'aws-bedrock', kind: 'sdk', label: 'Bedrock conversation',
    packages: ['boto3', 'aioboto3', 'botocore'],
    match: { methodChain: ['converse'] },
    alsoMatch: [{ methodChain: ['converse_stream'] }],
    slots: [
      { arg: 'system', role: 'system', shape: 'text-or-blocks' },
      { arg: 'messages', role: '*', shape: 'messages' },
    ],
    modelArg: 'modelId', requiresPackage: true, requiresSlot: true, docs: DOCS.bedrock,
  },
  {
    id: 'aws-bedrock.invoke_model', provider: 'aws-bedrock', kind: 'sdk', label: 'Bedrock model call',
    packages: ['boto3', 'aioboto3', 'botocore'],
    match: { methodChain: ['invoke_model'] },
    alsoMatch: [{ methodChain: ['invoke_model_with_response_stream'] }],
    // The body is a JSON string in each model family's own format, read when the code builds it
    // with json.dumps({...}): Anthropic system + messages, Llama/Mistral prompt or messages, Titan inputText.
    slots: [
      { arg: 'body.system', role: 'system', shape: 'text-or-blocks' },
      { arg: 'body.messages', role: '*', shape: 'messages' },
      { arg: 'body.prompt', role: 'user', shape: 'text' },
      { arg: 'body.inputText', role: 'user', shape: 'text' },
    ],
    modelArg: 'modelId', requiresPackage: true, docs: DOCS.bedrock,
  },

  // ── Raw HTTP ──
  {
    id: 'anthropic.http', provider: 'anthropic', kind: 'http', label: 'Anthropic API request', packages: [],
    match: { httpHosts: ['api.anthropic.com'] },
    slots: [
      { arg: 'body.system', role: 'system', shape: 'text-or-blocks' },
      { arg: 'body.messages', role: '*', shape: 'messages' },
    ],
    modelArg: 'body.model', docs: 'https://platform.claude.com/docs/en/api/messages',
  },
  {
    id: 'openai.http', provider: 'openai', kind: 'http', label: 'OpenAI API request', packages: [],
    match: { httpHosts: ['api.openai.com'] },
    slots: [
      { arg: 'body.instructions', role: 'instructions', shape: 'text' },
      { arg: 'body.messages', role: '*', shape: 'messages' },
      { arg: 'body.input', role: '*', shape: 'text-or-messages', textRole: 'user' },
      { arg: 'body.prompt', role: 'prompt', shape: 'text-or-list' },
    ],
    modelArg: 'body.model', docs: 'https://platform.openai.com/docs/api-reference',
  },
  {
    id: 'google.http', provider: 'google', kind: 'http', label: 'Gemini API request', packages: [],
    match: { httpHosts: ['generativelanguage.googleapis.com', 'aiplatform.googleapis.com'] },
    slots: [
      { arg: 'body.system_instruction', role: 'system', shape: 'text-or-parts', textRole: 'system' },
      { arg: 'body.systemInstruction', role: 'system', shape: 'text-or-parts', textRole: 'system' },
      { arg: 'body.system', role: 'system', shape: 'text-or-blocks' },
      { arg: 'body.contents', role: '*', shape: 'text-or-parts', textRole: 'user' },
      { arg: 'body.messages', role: '*', shape: 'messages' },
    ],
    docs: 'https://ai.google.dev/api/generate-content',
  },
  {
    id: 'openai-compatible.http', provider: 'openai-compatible', kind: 'http', label: 'OpenAI-compatible API request',
    packages: [],
    match: {
      httpHosts: [
        'api.groq.com', 'openrouter.ai', 'api.deepseek.com', 'api.together.xyz', 'api.x.ai', 'api.mistral.ai',
        'openai.azure.com', 'api.fireworks.ai', 'api.perplexity.ai', 'api.cerebras.ai',
      ],
    },
    slots: [
      { arg: 'body.instructions', role: 'instructions', shape: 'text' },
      { arg: 'body.messages', role: '*', shape: 'messages' },
      { arg: 'body.input', role: '*', shape: 'text-or-messages', textRole: 'user' },
      { arg: 'body.prompt', role: 'prompt', shape: 'text-or-list' },
    ],
    modelArg: 'body.model', docs: 'https://platform.openai.com/docs/api-reference/chat',
  },
  {
    id: 'ollama.http', provider: 'ollama', kind: 'http', label: 'Ollama API request', packages: [],
    match: { httpHosts: ['localhost:11434', '127.0.0.1:11434'] },
    slots: [
      { arg: 'body.system', role: 'system', shape: 'text' },
      { arg: 'body.messages', role: '*', shape: 'messages' },
      { arg: 'body.prompt', role: 'prompt', shape: 'text' },
    ],
    modelArg: 'body.model', docs: 'https://github.com/ollama/ollama/blob/main/docs/api.md',
  },
];

// ---------------------------------------------------------------------------------------------
// JavaScript and TypeScript

const ANTHROPIC_JS = ['@anthropic-ai/sdk', '@anthropic-ai/bedrock-sdk', '@anthropic-ai/vertex-sdk', '@anthropic-ai/foundry-sdk'];
// Vercel AI SDK: `system` (v3–v6) and `instructions` (current) hold the system text; `prompt` is a string
// (sent as a user message) or messages; `messages` is the conversation.
const AI_SDK_SLOTS = [
  { arg: 'system', role: 'system', shape: 'text-or-blocks' },
  { arg: 'instructions', role: 'instructions', shape: 'text-or-blocks' },
  { arg: 'prompt', role: '*', shape: 'text-or-messages', textRole: 'user' },
  { arg: 'messages', role: '*', shape: 'messages' },
];
const OPENAI_JS = ['openai'];
const OPENAI_AGENTS_JS = ['@openai/agents', '@openai/agents-core', '@openai/agents-openai', '@openai/agents-realtime'];
const LLAMAINDEX_JS = ['llamaindex', '@llamaindex/*'];

/** @type {Entry[]} */
const JAVASCRIPT = [
  // ── Anthropic ──
  {
    id: 'anthropic.messages.create', provider: 'anthropic', kind: 'sdk', label: 'Anthropic message',
    packages: ANTHROPIC_JS,
    match: { methodChain: ['messages', 'create'] },
    alsoMatch: [
      { methodChain: ['messages', 'stream'] },
      { methodChain: ['messages', 'parse'] },
      { methodChain: ['messages', 'toolRunner'] },
    ],
    slots: ANTHROPIC_SLOTS, modelArg: 'model', clients: ANTHROPIC_CLIENTS, docs: DOCS.anthropic,
  },
  {
    id: 'anthropic.messages.batches.create', provider: 'anthropic', kind: 'sdk', label: 'Anthropic message batch',
    packages: ANTHROPIC_JS,
    match: { methodChain: ['messages', 'batches', 'create'] },
    slots: [
      { arg: 'requests[*].params.system', role: 'system', shape: 'text-or-blocks' },
      { arg: 'requests[*].params.messages', role: '*', shape: 'messages' },
    ],
    docs: DOCS.anthropic,
  },
  {
    id: 'anthropic.beta.agents.create', provider: 'anthropic', kind: 'sdk', label: 'Anthropic managed agent',
    packages: ANTHROPIC_JS,
    match: { methodChain: ['beta', 'agents', 'create'] },
    slots: [{ arg: 'system', role: 'system', shape: 'text' }],
    modelArg: 'model', requiresPackage: true, docs: DOCS.anthropic,
  },
  {
    id: 'anthropic.beta.agents.update', provider: 'anthropic', kind: 'sdk', label: 'Anthropic managed agent update',
    packages: ANTHROPIC_JS,
    match: { methodChain: ['beta', 'agents', 'update'] },
    slots: [{ arg: 'system', role: 'system', shape: 'text' }],
    objectArg: 1, requiresPackage: true, requiresSlot: true, docs: DOCS.anthropic,
  },
  ...anthropicSessionEvents(ANTHROPIC_JS),
  // ── Claude Agent SDK ──
  {
    id: 'claude_agent_sdk.query', provider: 'anthropic', kind: 'framework', label: 'Claude Agent SDK query',
    packages: ['@anthropic-ai/claude-agent-sdk'],
    match: { callee: 'query' },
    slots: [
      { arg: 'options.systemPrompt', role: 'system', shape: 'text-or-list' },
      { arg: 'options.systemPrompt.prompt', role: 'system', shape: 'text-or-list' },
      { arg: 'options.systemPrompt.append', role: 'system', shape: 'text' },
      { arg: 'prompt', role: 'prompt', shape: 'text' },
    ],
    modelArg: 'options.model', docs: 'https://code.claude.com/docs/en/agent-sdk/typescript',
  },

  // ── OpenAI ──
  {
    id: 'openai.chat.completions.create', provider: 'openai', kind: 'sdk', label: 'OpenAI chat completion',
    packages: ['openai', 'groq-sdk', 'together-ai', '@cerebras/cerebras_cloud_sdk'],
    match: { methodChain: ['chat', 'completions', 'create'] },
    alsoMatch: [
      { methodChain: ['chat', 'completions', 'parse'] },
      { methodChain: ['chat', 'completions', 'stream'] },
      { methodChain: ['chat', 'completions', 'runTools'] },
    ],
    slots: CHAT_MESSAGES, modelArg: 'model', clients: OPENAI_CLIENTS, providerByPackage: OPENAI_COMPATIBLE,
    docs: DOCS.openaiJs,
  },
  {
    id: 'openai.responses.create', provider: 'openai', kind: 'sdk', label: 'OpenAI response',
    packages: OPENAI_JS,
    match: { methodChain: ['responses', 'create'] },
    alsoMatch: [{ methodChain: ['responses', 'parse'] }, { methodChain: ['responses', 'stream'] }],
    slots: [
      { arg: 'instructions', role: 'instructions', shape: 'text' },
      OPENAI_PROMPT_REMOTE,
      { arg: 'input', role: '*', shape: 'text-or-messages', textRole: 'user' },
    ],
    modelArg: 'model', clients: OPENAI_CLIENTS, docs: DOCS.openaiJs,
  },
  {
    id: 'openai.completions.create', provider: 'openai', kind: 'sdk', label: 'OpenAI text completion',
    packages: OPENAI_JS,
    match: { methodChain: ['completions', 'create'] },
    slots: OPENAI_COMPLETION_SLOTS, modelArg: 'model', docs: DOCS.openaiJs,
  },
  {
    id: 'openai.audio.transcriptions.create', provider: 'openai', kind: 'sdk', label: 'OpenAI transcription',
    packages: OPENAI_JS,
    match: { methodChain: ['audio', 'transcriptions', 'create'] },
    slots: PROMPT_ONLY, modelArg: 'model', docs: DOCS.openaiJs,
  },
  {
    id: 'openai.audio.translations.create', provider: 'openai', kind: 'sdk', label: 'OpenAI audio translation',
    packages: OPENAI_JS,
    match: { methodChain: ['audio', 'translations', 'create'] },
    slots: PROMPT_ONLY, modelArg: 'model', docs: DOCS.openaiJs,
  },
  {
    id: 'openai.audio.speech.create', provider: 'openai', kind: 'sdk', label: 'OpenAI speech',
    packages: OPENAI_JS,
    match: { methodChain: ['audio', 'speech', 'create'] },
    slots: [
      { arg: 'instructions', role: 'instructions', shape: 'text' },
      { arg: 'input', role: 'input', shape: 'text' },
    ],
    modelArg: 'model', docs: DOCS.openaiJs,
  },
  {
    id: 'openai.images.generate', provider: 'openai', kind: 'sdk', label: 'OpenAI image',
    packages: OPENAI_JS,
    match: { methodChain: ['images', 'generate'] },
    alsoMatch: [{ methodChain: ['images', 'edit'] }],
    slots: PROMPT_ONLY, modelArg: 'model', docs: DOCS.openaiJs,
  },
  {
    id: 'openai.videos.create', provider: 'openai', kind: 'sdk', label: 'OpenAI video',
    packages: OPENAI_JS,
    match: { methodChain: ['videos', 'create'] },
    alsoMatch: [
      { methodChain: ['videos', 'createAndPoll'] }, { methodChain: ['videos', 'edit'] }, { methodChain: ['videos', 'extend'] },
      { methodChain: ['videos', 'remix'], objectArg: 1 },
    ],
    slots: PROMPT_ONLY, modelArg: 'model', docs: DOCS.openaiJs,
  },
  {
    id: 'openai.beta.assistants.create', provider: 'openai', kind: 'sdk', label: 'OpenAI assistant',
    packages: OPENAI_JS,
    match: { methodChain: ['assistants', 'create'] },
    alsoMatch: [{ methodChain: ['assistants', 'update'], objectArg: 1 }],
    slots: [{ arg: 'instructions', role: 'instructions', shape: 'text' }], modelArg: 'model', docs: DOCS.openaiJs,
  },
  {
    id: 'openai.beta.threads.create', provider: 'openai', kind: 'sdk', label: 'OpenAI thread',
    packages: OPENAI_JS,
    match: { methodChain: ['beta', 'threads', 'create'] },
    slots: CHAT_MESSAGES, requiresSlot: true, docs: DOCS.openaiJs,
  },
  {
    id: 'openai.beta.threads.createAndRun', provider: 'openai', kind: 'sdk', label: 'OpenAI thread run',
    packages: OPENAI_JS,
    match: { methodChain: ['threads', 'createAndRun'] },
    alsoMatch: [{ methodChain: ['threads', 'createAndRunPoll'] }, { methodChain: ['threads', 'createAndRunStream'] }],
    slots: [
      { arg: 'instructions', role: 'instructions', shape: 'text' },
      { arg: 'thread.messages', role: '*', shape: 'messages' },
    ],
    modelArg: 'model', docs: DOCS.openaiJs,
  },
  {
    id: 'openai.beta.threads.messages.create', provider: 'openai', kind: 'sdk', label: 'OpenAI thread message',
    packages: OPENAI_JS,
    match: { methodChain: ['threads', 'messages', 'create'] },
    slots: [{ arg: 'content', role: 'user', roleArg: 'role', shape: 'text-or-blocks' }], objectArg: 1, docs: DOCS.openaiJs,
  },
  {
    id: 'openai.beta.threads.runs.create', provider: 'openai', kind: 'sdk', label: 'OpenAI run',
    packages: OPENAI_JS,
    match: { methodChain: ['threads', 'runs', 'create'] },
    alsoMatch: [
      { methodChain: ['threads', 'runs', 'createAndPoll'] }, { methodChain: ['threads', 'runs', 'createAndStream'] },
      { methodChain: ['threads', 'runs', 'stream'] },
    ],
    slots: [
      { arg: 'instructions', role: 'instructions', shape: 'text' },
      { arg: 'additional_instructions', role: 'instructions', shape: 'text' },
      { arg: 'additional_messages', role: '*', shape: 'messages' },
    ],
    objectArg: 1, modelArg: 'model', docs: DOCS.openaiJs,
  },
  {
    id: 'openai.conversations.create', provider: 'openai', kind: 'sdk', label: 'OpenAI conversation',
    packages: OPENAI_JS,
    match: { methodChain: ['conversations', 'create'] },
    slots: [{ arg: 'items', role: '*', shape: 'messages' }], requiresSlot: true, docs: DOCS.openaiJs,
  },
  {
    id: 'openai.conversations.items.create', provider: 'openai', kind: 'sdk', label: 'OpenAI conversation items',
    packages: OPENAI_JS,
    match: { methodChain: ['conversations', 'items', 'create'] },
    slots: [{ arg: 'items', role: '*', shape: 'messages' }], objectArg: 1, requiresSlot: true, docs: DOCS.openaiJs,
  },
  {
    id: 'openai.decisions.create', provider: 'openai', kind: 'sdk', label: 'OpenAI decision',
    packages: OPENAI_JS,
    match: { methodChain: ['decisions', 'create'] },
    slots: [
      { arg: 'questions[*].instructions', role: 'instructions', shape: 'text' },
      { arg: 'input', role: '*', shape: 'text-or-messages', textRole: 'user' },
    ],
    modelArg: 'model', docs: DOCS.openaiJs,
  },
  {
    id: 'openai.beta.agents.create', provider: 'openai', kind: 'sdk', label: 'OpenAI managed agent',
    packages: OPENAI_JS,
    match: { methodChain: ['beta', 'agents', 'create'] },
    slots: [{ arg: 'instructions', role: 'instructions', shape: 'text' }],
    modelArg: 'model', requiresPackage: true, docs: DOCS.openaiJs,
  },
  {
    id: 'openai.beta.agents.update', provider: 'openai', kind: 'sdk', label: 'OpenAI managed agent update',
    packages: OPENAI_JS,
    match: { methodChain: ['beta', 'agents', 'update'] },
    slots: [{ arg: 'instructions', role: 'instructions', shape: 'text' }],
    objectArg: 1, requiresPackage: true, requiresSlot: true, docs: DOCS.openaiJs,
  },
  {
    id: 'openai.realtime.clientSecrets.create', provider: 'openai', kind: 'sdk', label: 'OpenAI realtime session',
    packages: OPENAI_JS,
    match: { methodChain: ['realtime', 'clientSecrets', 'create'] },
    slots: REALTIME_SESSION_SLOTS, modelArg: 'session.model', docs: DOCS.openaiJs,
  },
  {
    id: 'openai.beta.realtime.sessions.create', provider: 'openai', kind: 'sdk', label: 'OpenAI realtime session',
    packages: OPENAI_JS,
    match: { methodChain: ['realtime', 'sessions', 'create'] },
    slots: [{ arg: 'instructions', role: 'instructions', shape: 'text' }], modelArg: 'model', docs: DOCS.openaiJs,
  },
  {
    id: 'openai.realtime.calls.accept', provider: 'openai', kind: 'sdk', label: 'OpenAI realtime call',
    packages: OPENAI_JS,
    match: { methodChain: ['realtime', 'calls', 'accept'] },
    slots: [{ arg: 'instructions', role: 'instructions', shape: 'text' }, OPENAI_PROMPT_REMOTE],
    objectArg: 1, modelArg: 'model', docs: DOCS.openaiJs,
  },
  {
    id: 'openai.live.create', provider: 'openai', kind: 'sdk', label: 'OpenAI live session',
    packages: OPENAI_JS,
    match: { methodChain: ['live', 'create'] },
    slots: LIVE_SESSION_SLOTS, modelArg: 'session.model', requiresPackage: true,
    docs: 'https://github.com/openai/openai-node/blob/master/src/resources/live/api.md',
  },
  {
    id: 'openai.live.sessions.accept', provider: 'openai', kind: 'sdk', label: 'OpenAI live session',
    packages: OPENAI_JS,
    match: { methodChain: ['live', 'sessions', 'accept'] },
    slots: [{ arg: 'session.instructions', role: 'instructions', shape: 'text' }],
    objectArg: 1, modelArg: 'session.model', docs: 'https://github.com/openai/openai-node/blob/master/src/resources/live/api.md',
  },
  {
    id: 'openai.realtime.session.update', provider: 'openai', kind: 'event', label: 'OpenAI realtime session update',
    packages: OPENAI_JS,
    match: { eventObject: { key: 'type', value: 'session.update' } },
    slots: REALTIME_SESSION_SLOTS,
    docs: 'https://github.com/openai/openai-node/blob/master/docs/realtime.md',
  },
  {
    id: 'openai.realtime.response.create', provider: 'openai', kind: 'event', label: 'OpenAI realtime response',
    packages: OPENAI_JS,
    match: { eventObject: { key: 'type', value: 'response.create' } },
    slots: REALTIME_RESPONSE_SLOTS, requiresSlot: true,
    docs: 'https://github.com/openai/openai-node/blob/master/docs/realtime.md',
  },
  {
    id: 'openai.realtime.conversation.item.create', provider: 'openai', kind: 'event', label: 'OpenAI realtime message',
    packages: OPENAI_JS,
    match: { eventObject: { key: 'type', value: 'conversation.item.create' } },
    slots: REALTIME_ITEM_SLOTS,
    docs: 'https://github.com/openai/openai-node/blob/master/docs/realtime.md',
  },
  // ── OpenAI Agents SDK ──
  {
    id: 'openai.agents.Agent', provider: 'openai', kind: 'framework', label: 'OpenAI agent',
    packages: OPENAI_AGENTS_JS,
    match: { construct: 'Agent' },
    alsoMatch: [{ callee: 'Agent.create' }, { construct: 'RealtimeAgent' }, { construct: 'SandboxAgent' }],
    slots: [
      { arg: 'instructions', role: 'instructions', shape: 'text' },
      OPENAI_PROMPT_REMOTE,
      { arg: 'handoffDescription', role: 'description', shape: 'text' },
    ],
    modelArg: 'model', docs: DOCS.openaiAgentsJs,
  },
  {
    id: 'openai.agents.run', provider: 'openai', kind: 'framework', label: 'OpenAI agent run',
    packages: OPENAI_AGENTS_JS,
    match: { callee: 'run' },
    alsoMatch: [{ methodChain: ['run'], receiverFrom: ['Runner'] }],
    slots: [{ arg: 1, role: '*', shape: 'text-or-messages', textRole: 'user' }], docs: DOCS.openaiAgentsJs,
  },

  // ── Google: @google/genai ──
  {
    id: 'google.genai.models.generateContent', provider: 'google', kind: 'sdk', label: 'Gemini content',
    packages: ['@google/genai'],
    match: { methodChain: ['models', 'generateContent'] },
    alsoMatch: [{ methodChain: ['models', 'generateContentStream'] }],
    slots: [
      { arg: 'config.systemInstruction', role: 'system', shape: 'text-or-parts', textRole: 'system' },
      { arg: 'contents', role: '*', shape: 'text-or-parts', textRole: 'user' },
    ],
    modelArg: 'model', clients: ['GoogleGenAI'], docs: DOCS.genaiJs,
  },
  {
    id: 'google.genai.chats.create', provider: 'google', kind: 'sdk', label: 'Gemini chat',
    packages: ['@google/genai'],
    match: { methodChain: ['chats', 'create'] },
    slots: [
      { arg: 'config.systemInstruction', role: 'system', shape: 'text-or-parts', textRole: 'system' },
      { arg: 'history', role: '*', shape: 'text-or-parts', textRole: 'user' },
    ],
    modelArg: 'model', docs: DOCS.genaiJs,
  },
  {
    id: 'google.genai.chats.sendMessage', provider: 'google', kind: 'sdk', label: 'Gemini chat message',
    packages: ['@google/genai'],
    match: { methodChain: ['sendMessage'] },
    alsoMatch: [{ methodChain: ['sendMessageStream'] }],
    slots: [{ arg: 'message', role: '*', shape: 'text-or-parts', textRole: 'user' }],
    receiverFrom: ['chats.create'], requiresPackage: true, docs: DOCS.genaiJs,
  },
  {
    id: 'google.genai.caches.create', provider: 'google', kind: 'sdk', label: 'Gemini context cache',
    packages: ['@google/genai'],
    match: { methodChain: ['caches', 'create'] },
    slots: [
      { arg: 'config.systemInstruction', role: 'system', shape: 'text-or-parts', textRole: 'system' },
      { arg: 'config.contents', role: '*', shape: 'text-or-parts', textRole: 'user' },
    ],
    modelArg: 'model', requiresPackage: true, docs: DOCS.genaiJs,
  },
  {
    id: 'google.genai.live.connect', provider: 'google', kind: 'sdk', label: 'Gemini live session',
    packages: ['@google/genai'],
    match: { methodChain: ['live', 'connect'] },
    slots: [{ arg: 'config.systemInstruction', role: 'system', shape: 'text-or-parts', textRole: 'system' }],
    modelArg: 'model', requiresPackage: true, docs: DOCS.genaiJs,
  },
  {
    id: 'google.genai.interactions.create', provider: 'google', kind: 'sdk', label: 'Gemini interaction',
    packages: ['@google/genai'],
    match: { methodChain: ['interactions', 'create'] },
    slots: [
      { arg: 'system_instruction', role: 'system', shape: 'text' },
      { arg: 'input', role: 'input', shape: 'text-or-blocks' },
    ],
    modelArg: 'model', docs: DOCS.interactions,
  },
  {
    id: 'google.genai.models.generateImages', provider: 'google', kind: 'sdk', label: 'Gemini image or video',
    packages: ['@google/genai'],
    match: { methodChain: ['models', 'generateImages'] },
    alsoMatch: [{ methodChain: ['models', 'generateVideos'] }, { methodChain: ['models', 'editImage'] }],
    slots: PROMPT_ONLY, modelArg: 'model', docs: DOCS.genaiJs,
  },
  // ── Google: legacy @google/generative-ai and Vertex AI SDK ──
  {
    id: 'google.generativeai.getGenerativeModel', provider: 'google', kind: 'sdk', label: 'Gemini model (legacy SDK)',
    packages: ['@google/generative-ai', '@google-cloud/vertexai'],
    match: { methodChain: ['getGenerativeModel'] },
    slots: [{ arg: 'systemInstruction', role: 'system', shape: 'text-or-parts', textRole: 'system' }],
    modelArg: 'model', requiresPackage: true, requiresSlot: true, docs: DOCS.legacyGemini,
  },
  {
    id: 'google.generativeai.generateContent', provider: 'google', kind: 'sdk', label: 'Gemini content (legacy SDK)',
    packages: ['@google/generative-ai', '@google-cloud/vertexai'],
    match: { methodChain: ['generateContent'] },
    alsoMatch: [{ methodChain: ['generateContentStream'] }],
    slots: [
      { arg: 'systemInstruction', role: 'system', shape: 'text-or-parts', textRole: 'system' },
      { arg: 0, role: '*', shape: 'text-or-parts', textRole: 'user' },
      { arg: 'contents', role: '*', shape: 'text-or-parts', textRole: 'user' },
    ],
    receiverFrom: ['getGenerativeModel'], requiresPackage: true, docs: DOCS.legacyGemini,
  },
  {
    id: 'google.generativeai.startChat', provider: 'google', kind: 'sdk', label: 'Gemini chat (legacy SDK)',
    packages: ['@google/generative-ai', '@google-cloud/vertexai'],
    match: { methodChain: ['startChat'] },
    slots: [
      { arg: 'systemInstruction', role: 'system', shape: 'text-or-parts', textRole: 'system' },
      { arg: 'history', role: '*', shape: 'text-or-parts', textRole: 'user' },
    ],
    receiverFrom: ['getGenerativeModel'], requiresPackage: true, requiresSlot: true, docs: DOCS.legacyGemini,
  },
  {
    id: 'google.generativeai.sendMessage', provider: 'google', kind: 'sdk', label: 'Gemini chat message (legacy SDK)',
    packages: ['@google/generative-ai', '@google-cloud/vertexai'],
    match: { methodChain: ['sendMessage'] },
    alsoMatch: [{ methodChain: ['sendMessageStream'] }],
    slots: [{ arg: 0, role: '*', shape: 'text-or-parts', textRole: 'user' }],
    receiverFrom: ['startChat'], requiresPackage: true, docs: DOCS.legacyGemini,
  },
  // ── Google Agent Development Kit ──
  {
    id: 'google.adk.LlmAgent', provider: 'google', kind: 'framework', label: 'Google ADK agent',
    packages: ['@google/adk'],
    match: { construct: 'LlmAgent' },
    slots: [
      { arg: 'globalInstruction', role: 'system', shape: 'text', templateVars: 'adk' },
      { arg: 'instruction', role: 'instructions', shape: 'text', templateVars: 'adk' },
      { arg: 'description', role: 'description', shape: 'text' },
    ],
    modelArg: 'model', docs: DOCS.adk,
  },

  // ── LangChain.js / LangGraph.js ──
  {
    id: 'langchain.ChatPromptTemplate.fromMessages', provider: 'langchain', kind: 'framework', label: 'LangChain chat prompt',
    packages: LANGCHAIN_JS,
    match: { callee: 'ChatPromptTemplate.fromMessages' },
    slots: [{ arg: 0, role: '*', shape: 'messages', templateVars: 'braces', templateFormatArg: '1.templateFormat' }],
    docs: 'https://reference.langchain.com/javascript/langchain-core/prompts/ChatPromptTemplate',
  },
  {
    id: 'langchain.ChatPromptTemplate.fromTemplate', provider: 'langchain', kind: 'framework', label: 'LangChain chat prompt',
    packages: LANGCHAIN_JS,
    match: { callee: 'ChatPromptTemplate.fromTemplate' },
    slots: [{ arg: 0, role: 'user', shape: 'text', templateVars: 'braces', templateFormatArg: '1.templateFormat' }],
    docs: 'https://reference.langchain.com/javascript/langchain-core/prompts/ChatPromptTemplate',
  },
  {
    id: 'langchain.PromptTemplate.fromTemplate', provider: 'langchain', kind: 'framework', label: 'LangChain prompt template',
    packages: LANGCHAIN_JS,
    match: { callee: 'PromptTemplate.fromTemplate' },
    slots: [{ arg: 0, role: 'template', shape: 'text', templateVars: 'braces', templateFormatArg: '1.templateFormat' }],
    docs: 'https://reference.langchain.com/javascript/langchain-core/prompts/PromptTemplate',
  },
  {
    id: 'langchain.PromptTemplate', provider: 'langchain', kind: 'framework', label: 'LangChain prompt template',
    packages: LANGCHAIN_JS,
    match: { construct: 'PromptTemplate' },
    slots: [{ arg: 'template', role: 'template', shape: 'text', templateVars: 'braces', templateFormatArg: 'templateFormat' }],
    docs: 'https://reference.langchain.com/javascript/langchain-core/prompts/PromptTemplate',
  },
  {
    id: 'langchain.SystemMessagePromptTemplate.fromTemplate', provider: 'langchain', kind: 'framework',
    label: 'LangChain system message template', packages: LANGCHAIN_JS,
    match: { callee: 'SystemMessagePromptTemplate.fromTemplate' },
    slots: [{ arg: 0, role: 'system', shape: 'text', templateVars: 'braces' }],
    nestable: true, docs: 'https://reference.langchain.com/javascript/langchain-core/prompts/SystemMessagePromptTemplate',
  },
  {
    id: 'langchain.HumanMessagePromptTemplate.fromTemplate', provider: 'langchain', kind: 'framework',
    label: 'LangChain user message template', packages: LANGCHAIN_JS,
    match: { callee: 'HumanMessagePromptTemplate.fromTemplate' },
    slots: [{ arg: 0, role: 'user', shape: 'text', templateVars: 'braces' }],
    nestable: true, docs: 'https://reference.langchain.com/javascript/langchain-core/prompts/HumanMessagePromptTemplate',
  },
  {
    id: 'langchain.AIMessagePromptTemplate.fromTemplate', provider: 'langchain', kind: 'framework',
    label: 'LangChain assistant message template', packages: LANGCHAIN_JS,
    match: { callee: 'AIMessagePromptTemplate.fromTemplate' },
    slots: [{ arg: 0, role: 'assistant', shape: 'text', templateVars: 'braces' }],
    nestable: true, docs: 'https://reference.langchain.com/javascript/langchain-core/prompts/AIMessagePromptTemplate',
  },
  {
    id: 'langchain.SystemMessage', provider: 'langchain', kind: 'framework', label: 'LangChain system message',
    packages: LANGCHAIN_JS,
    match: { construct: 'SystemMessage' },
    slots: [{ arg: 0, role: 'system', shape: 'text-or-blocks' }, { arg: 'content', role: 'system', shape: 'text-or-blocks' }],
    nestable: true, docs: 'https://reference.langchain.com/javascript/langchain-core/messages/SystemMessage',
  },
  {
    id: 'langchain.HumanMessage', provider: 'langchain', kind: 'framework', label: 'LangChain user message',
    packages: LANGCHAIN_JS,
    match: { construct: 'HumanMessage' },
    slots: [{ arg: 0, role: 'user', shape: 'text-or-blocks' }, { arg: 'content', role: 'user', shape: 'text-or-blocks' }],
    nestable: true, docs: 'https://reference.langchain.com/javascript/langchain-core/messages/HumanMessage',
  },
  {
    id: 'langchain.AIMessage', provider: 'langchain', kind: 'framework', label: 'LangChain assistant message',
    packages: LANGCHAIN_JS,
    match: { construct: 'AIMessage' },
    slots: [{ arg: 0, role: 'assistant', shape: 'text-or-blocks' }, { arg: 'content', role: 'assistant', shape: 'text-or-blocks' }],
    nestable: true, docs: 'https://reference.langchain.com/javascript/langchain-core/messages/AIMessage',
  },
  {
    id: 'langgraph.createReactAgent', provider: 'langchain', kind: 'framework', label: 'LangGraph ReAct agent',
    packages: ['@langchain/langgraph'],
    match: { callee: 'createReactAgent' },
    slots: [
      { arg: 'prompt', role: 'system', shape: 'text-or-blocks' },
      { arg: 'stateModifier', role: 'system', shape: 'text-or-blocks' },
      { arg: 'messageModifier', role: 'system', shape: 'text-or-blocks' },
      { arg: 'messagesModifier', role: 'system', shape: 'text-or-blocks' },
    ],
    modelArg: 'llm', docs: DOCS.langgraphJs,
  },
  {
    id: 'langchain.createAgent', provider: 'langchain', kind: 'framework', label: 'LangChain agent',
    packages: ['langchain'],
    match: { callee: 'createAgent' },
    slots: [{ arg: 'systemPrompt', role: 'system', shape: 'text-or-blocks' }], modelArg: 'model', docs: DOCS.langchainJs,
  },
  {
    id: 'langchain.chat_model.invoke', provider: 'langchain', kind: 'framework', label: 'LangChain model call',
    packages: LANGCHAIN_JS,
    match: { methodChain: ['invoke'] },
    alsoMatch: [{ methodChain: ['stream'] }],
    slots: [{ arg: 0, role: '*', shape: 'text-or-messages', textRole: 'user' }],
    receiverFrom: CHAT_MODEL_CLASSES, requiresPackage: true,
    docs: 'https://docs.langchain.com/oss/javascript/langchain/models',
  },
  {
    id: 'langchain.agent.invoke', provider: 'langchain', kind: 'framework', label: 'LangChain agent call',
    packages: LANGCHAIN_JS,
    match: { methodChain: ['invoke'] },
    alsoMatch: [{ methodChain: ['stream'] }],
    slots: [{ arg: '0.messages', role: '*', shape: 'messages' }],
    receiverFrom: ['createAgent', 'createReactAgent'], requiresPackage: true, requiresSlot: true, docs: DOCS.langchainJs,
  },

  // ── LlamaIndex.TS ──
  {
    id: 'llamaindex.PromptTemplate', provider: 'llamaindex', kind: 'framework', label: 'LlamaIndex prompt template',
    packages: LLAMAINDEX_JS,
    match: { construct: 'PromptTemplate' },
    slots: [{ arg: 'template', role: 'template', shape: 'text', templateVars: 'safe-format' }],
    docs: 'https://github.com/run-llama/LlamaIndexTS/blob/main/packages/core/src/prompts/base.ts',
  },
  {
    // SPEC 3: the systemPrompt option on agents and chat engines.
    id: 'llamaindex.systemPrompt', provider: 'llamaindex', kind: 'framework', label: 'LlamaIndex system prompt',
    packages: LLAMAINDEX_JS,
    match: { callee: 'agent' },
    alsoMatch: [
      { construct: 'FunctionAgent' }, { construct: 'OpenAIAgent' }, { construct: 'ReActAgent' }, { construct: 'AnthropicAgent' },
      { construct: 'ContextChatEngine' }, { methodChain: ['asChatEngine'] },
    ],
    slots: [{ arg: 'systemPrompt', role: 'system', shape: 'text' }],
    requiresPackage: true, requiresSlot: true,
    docs: 'https://github.com/run-llama/LlamaIndexTS/blob/main/packages/workflow/src/agent/agent-workflow.ts',
  },
  {
    id: 'llamaindex.llm.complete', provider: 'llamaindex', kind: 'framework', label: 'LlamaIndex model call',
    packages: LLAMAINDEX_JS,
    match: { methodChain: ['complete'] },
    slots: [{ arg: 'prompt', role: 'prompt', shape: 'text' }],
    receiverFrom: ['openai', 'anthropic', 'gemini', 'ollama', 'OpenAI', 'Anthropic', 'Gemini', 'Ollama'],
    requiresPackage: true, requiresSlot: true, docs: DOCS.llamaindexTs,
  },
  {
    id: 'llamaindex.llm.chat', provider: 'llamaindex', kind: 'framework', label: 'LlamaIndex model chat',
    packages: LLAMAINDEX_JS,
    match: { methodChain: ['chat'] },
    slots: CHAT_MESSAGES,
    receiverFrom: ['openai', 'anthropic', 'gemini', 'ollama', 'OpenAI', 'Anthropic', 'Gemini', 'Ollama'],
    requiresPackage: true, requiresSlot: true, docs: DOCS.llamaindexTs,
  },

  // ── Vercel AI SDK ──
  {
    id: 'vercel.generateText', provider: 'vercel-ai', kind: 'framework', label: 'AI SDK text generation',
    packages: ['ai', '@ai-sdk/rsc'],
    match: { callee: 'generateText' },
    alsoMatch: [{ callee: 'streamText' }, { callee: 'streamUI' }],
    slots: AI_SDK_SLOTS, modelArg: 'model', docs: DOCS.aiSdk,
  },
  {
    id: 'vercel.generateObject', provider: 'vercel-ai', kind: 'framework', label: 'AI SDK object generation',
    packages: ['ai'],
    match: { callee: 'generateObject' },
    alsoMatch: [{ callee: 'streamObject' }],
    slots: AI_SDK_SLOTS, modelArg: 'model', docs: 'https://ai-sdk.dev/docs/reference/ai-sdk-core/generate-object',
  },
  {
    id: 'vercel.Agent', provider: 'vercel-ai', kind: 'framework', label: 'AI SDK agent',
    packages: ['ai'],
    match: { construct: 'ToolLoopAgent' },
    alsoMatch: [{ construct: 'Experimental_Agent' }, { construct: 'Agent' }],
    slots: [
      { arg: 'system', role: 'system', shape: 'text-or-blocks' },
      { arg: 'instructions', role: 'instructions', shape: 'text-or-blocks' },
    ],
    modelArg: 'model', docs: 'https://ai-sdk.dev/docs/reference/ai-sdk-core/tool-loop-agent',
  },
  {
    id: 'vercel.Agent.generate', provider: 'vercel-ai', kind: 'framework', label: 'AI SDK agent call',
    packages: ['ai'],
    match: { methodChain: ['generate'] },
    alsoMatch: [{ methodChain: ['stream'] }],
    slots: [
      { arg: 'prompt', role: '*', shape: 'text-or-messages', textRole: 'user' },
      { arg: 'messages', role: '*', shape: 'messages' },
    ],
    receiverFrom: ['ToolLoopAgent', 'Experimental_Agent', 'Agent'], requiresPackage: true, requiresSlot: true,
    docs: 'https://ai-sdk.dev/docs/reference/ai-sdk-core/tool-loop-agent',
  },

  // ── Mastra ──
  {
    id: 'mastra.Agent', provider: 'mastra', kind: 'framework', label: 'Mastra agent',
    packages: ['@mastra/core'],
    match: { construct: 'Agent' },
    slots: [
      { arg: 'instructions', role: 'instructions', shape: 'text-or-list' },
      { arg: 'description', role: 'description', shape: 'text' },
    ],
    modelArg: 'model', docs: DOCS.mastra,
  },
  {
    id: 'mastra.Agent.generate', provider: 'mastra', kind: 'framework', label: 'Mastra agent call',
    packages: ['@mastra/core'],
    match: { methodChain: ['generate'] },
    alsoMatch: [
      { methodChain: ['stream'] }, { methodChain: ['generateLegacy'] }, { methodChain: ['streamLegacy'] },
      { methodChain: ['generateVNext'] }, { methodChain: ['streamVNext'] },
    ],
    slots: [{ arg: 0, role: '*', shape: 'text-or-messages', textRole: 'user' }],
    receiverFrom: ['Agent', 'getAgent'], requiresPackage: true, requiresSlot: true, docs: DOCS.mastra,
  },

  // ── Ollama ──
  {
    id: 'ollama.chat', provider: 'ollama', kind: 'sdk', label: 'Ollama chat',
    packages: ['ollama'],
    match: { callee: 'chat' },
    alsoMatch: [{ methodChain: ['chat'], receiverFrom: ['Ollama'] }],
    slots: CHAT_MESSAGES, modelArg: 'model', requiresPackage: true,
    docs: 'https://github.com/ollama/ollama-js',
  },
  {
    id: 'ollama.generate', provider: 'ollama', kind: 'sdk', label: 'Ollama generate',
    packages: ['ollama'],
    match: { callee: 'generate' },
    alsoMatch: [{ methodChain: ['generate'], receiverFrom: ['Ollama'] }],
    slots: [
      { arg: 'system', role: 'system', shape: 'text' },
      { arg: 'template', role: 'template', shape: 'text' },
      { arg: 'prompt', role: 'prompt', shape: 'text' },
    ],
    modelArg: 'model', requiresPackage: true, docs: 'https://github.com/ollama/ollama-js',
  },
  // ── Mistral ──
  {
    id: 'mistral.chat.complete', provider: 'mistral', kind: 'sdk', label: 'Mistral chat',
    packages: ['@mistralai/mistralai'],
    match: { methodChain: ['chat', 'complete'] },
    alsoMatch: [{ methodChain: ['chat', 'stream'] }, { methodChain: ['chat', 'parse'] }],
    slots: CHAT_MESSAGES, modelArg: 'model', requiresPackage: true, clients: ['Mistral'],
    docs: 'https://github.com/mistralai/client-ts',
  },
  {
    id: 'mistral.agents.complete', provider: 'mistral', kind: 'sdk', label: 'Mistral agent',
    packages: ['@mistralai/mistralai'],
    match: { methodChain: ['agents', 'complete'] },
    alsoMatch: [{ methodChain: ['agents', 'stream'] }],
    slots: CHAT_MESSAGES, requiresPackage: true, docs: 'https://github.com/mistralai/client-ts',
  },
  {
    id: 'mistral.fim.complete', provider: 'mistral', kind: 'sdk', label: 'Mistral code completion',
    packages: ['@mistralai/mistralai'],
    match: { methodChain: ['fim', 'complete'] },
    alsoMatch: [{ methodChain: ['fim', 'stream'] }],
    slots: PROMPT_ONLY, modelArg: 'model', requiresPackage: true, docs: 'https://github.com/mistralai/client-ts',
  },
  // ── Cohere ──
  {
    id: 'cohere.chat', provider: 'cohere', kind: 'sdk', label: 'Cohere chat',
    packages: ['cohere-ai'],
    match: { methodChain: ['chat'] },
    alsoMatch: [{ methodChain: ['chatStream'] }],
    slots: [
      { arg: 'preamble', role: 'system', shape: 'text' },
      { arg: 'chatHistory', role: '*', shape: 'messages' },
      { arg: 'messages', role: '*', shape: 'messages' },
      { arg: 'message', role: 'user', shape: 'text' },
    ],
    receiverFrom: ['CohereClientV2', 'CohereClient'], modelArg: 'model', requiresPackage: true,
    docs: 'https://github.com/cohere-ai/cohere-typescript',
  },
  // ── AWS Bedrock ──
  {
    id: 'aws-bedrock.ConverseCommand', provider: 'aws-bedrock', kind: 'sdk', label: 'Bedrock conversation',
    packages: ['@aws-sdk/client-bedrock-runtime'],
    match: { construct: 'ConverseCommand' },
    alsoMatch: [{ construct: 'ConverseStreamCommand' }],
    slots: [
      { arg: 'system', role: 'system', shape: 'text-or-blocks' },
      { arg: 'messages', role: '*', shape: 'messages' },
    ],
    modelArg: 'modelId', docs: DOCS.bedrock,
  },
  {
    id: 'aws-bedrock.InvokeModelCommand', provider: 'aws-bedrock', kind: 'sdk', label: 'Bedrock model call',
    packages: ['@aws-sdk/client-bedrock-runtime'],
    match: { construct: 'InvokeModelCommand' },
    alsoMatch: [{ construct: 'InvokeModelWithResponseStreamCommand' }],
    // The body is a JSON string in each model family's own format, read when the code builds it
    // with JSON.stringify({...}): Anthropic system + messages, Llama/Mistral prompt or messages, Titan inputText.
    slots: [
      { arg: 'body.system', role: 'system', shape: 'text-or-blocks' },
      { arg: 'body.messages', role: '*', shape: 'messages' },
      { arg: 'body.prompt', role: 'user', shape: 'text' },
      { arg: 'body.inputText', role: 'user', shape: 'text' },
    ],
    modelArg: 'modelId', docs: DOCS.bedrock,
  },

  // ── Raw HTTP ──
  ...PYTHON.filter((e) => e.kind === 'http'),
];

// ---------------------------------------------------------------------------------------------
// HTTP clients: how to find the URL and the JSON body of a request (used with httpHosts entries)

// url and body use slot paths. body encoding 'object': the argument is the JSON body itself (Python json=...,
// axios data). 'json-string': the argument is json.dumps(obj) / JSON.stringify(obj) (optionally .encode()),
// and the body is obj. `global`: the function needs no import (fetch); `packages` may also provide it.
// `baseUrl` (with receiverFrom): the slot path, in the call that made the receiver, of a base URL that a
// relative request URL is joined to the way axios does (axios.create({ baseURL }).post('/chat/completions')).

/** @typedef {{ callee?: string, methodChain?: string[], receiverFrom?: string[], packages?: string[], global?: boolean,
 *   baseUrl?: string, url: string|number|Array<string|number>,
 *   body: Array<{arg: string|number, encoding: 'object'|'json-string'}> }} HttpClient */

const HTTP_BODY_PY = [
  { arg: 'json', encoding: 'object' }, { arg: 'data', encoding: 'json-string' }, { arg: 'content', encoding: 'json-string' },
];

/** @type {{python: HttpClient[], javascript: HttpClient[]}} */
const HTTP_CLIENTS = {
  python: [
    { callee: 'requests.post', packages: ['requests'], url: [0, 'url'], body: HTTP_BODY_PY },
    { callee: 'requests.request', packages: ['requests'], url: [1, 'url'], body: HTTP_BODY_PY },
    { callee: 'httpx.post', packages: ['httpx'], url: [0, 'url'], body: HTTP_BODY_PY },
    { callee: 'httpx.request', packages: ['httpx'], url: [1, 'url'], body: HTTP_BODY_PY },
    {
      methodChain: ['post'], packages: ['requests', 'httpx', 'aiohttp'],
      receiverFrom: ['Session', 'Client', 'AsyncClient', 'ClientSession'], url: [0, 'url'], body: HTTP_BODY_PY,
    },
    {
      methodChain: ['request'], packages: ['requests', 'httpx', 'aiohttp'],
      receiverFrom: ['Session', 'Client', 'AsyncClient', 'ClientSession'], url: [1, 'url'], body: HTTP_BODY_PY,
    },
    { callee: 'urllib.request.Request', packages: ['urllib'], url: [0, 'url'], body: [{ arg: 'data', encoding: 'json-string' }] },
  ],
  javascript: [
    { callee: 'fetch', global: true, packages: ['node-fetch', 'undici', 'cross-fetch'], url: 0, body: [{ arg: '1.body', encoding: 'json-string' }] },
    { callee: 'axios.post', packages: ['axios'], url: 0, body: [{ arg: 1, encoding: 'object' }] },
    { callee: 'axios', packages: ['axios'], url: '0.url', body: [{ arg: '0.data', encoding: 'object' }] },
    { callee: 'axios.request', packages: ['axios'], url: '0.url', body: [{ arg: '0.data', encoding: 'object' }] },
    { methodChain: ['post'], packages: ['axios'], receiverFrom: ['axios.create', 'create'], baseUrl: '0.baseURL', url: 0, body: [{ arg: 1, encoding: 'object' }] },
    { callee: 'ky.post', packages: ['ky'], url: 0, body: [{ arg: '1.json', encoding: 'object' }, { arg: '1.body', encoding: 'json-string' }] },
    { callee: 'got.post', packages: ['got'], url: 0, body: [{ arg: '1.json', encoding: 'object' }, { arg: '1.body', encoding: 'json-string' }] },
    { callee: 'ofetch', packages: ['ofetch'], url: 0, body: [{ arg: '1.body', encoding: 'object' }] },
    { callee: '$fetch', global: true, packages: ['ofetch'], url: 0, body: [{ arg: '1.body', encoding: 'object' }] },
    { callee: 'request', packages: ['undici'], url: 0, body: [{ arg: '1.body', encoding: 'json-string' }] },
  ],
};

// API paths that show an AI request even when the host is in a variable (prefilter only).
const HTTP_PATHS = [
  'v1/messages', 'chat/completions', 'v1/responses', 'v1/completions', ':generateContent', ':streamGenerateContent',
];
// Paths that many apps also use for their own routes (Ollama's REST API): a weak signal only.
const HTTP_PATHS_WEAK = ['api/chat', 'api/generate'];

// ---------------------------------------------------------------------------------------------
// Recognised but not read in v0.1: one 'unsupported' issue per file that imports them.

const UNSUPPORTED = {
  python: [
    { packages: ['dspy'], label: 'DSPy', message: 'DSPy prompts (signatures and compiled programs) are not read yet.' },
    { packages: ['haystack', 'haystack_integrations'], label: 'Haystack', message: 'Haystack prompt builders are not read yet.' },
    { packages: ['autogen', 'autogen_agentchat', 'autogen_core', 'autogen_ext'], label: 'AutoGen', message: 'AutoGen agents are not read yet.' },
    { packages: ['semantic_kernel'], label: 'Semantic Kernel', message: 'Semantic Kernel prompts are not read yet.' },
    { packages: ['agent_framework'], label: 'Microsoft Agent Framework', message: 'Microsoft Agent Framework agents are not read yet.' },
    { packages: ['agno', 'phi'], label: 'Agno', message: 'Agno agents are not read yet.' },
    { packages: ['smolagents'], label: 'smolagents', message: 'smolagents agents are not read yet.' },
    { packages: ['mirascope'], label: 'Mirascope', message: 'Mirascope prompt functions are not read yet.' },
    { packages: ['baml_client', 'baml_py'], label: 'BAML', message: 'BAML prompts live in .baml files, which are not read yet.' },
    { packages: ['guidance'], label: 'Guidance', message: 'Guidance programs are not read yet.' },
    { packages: ['outlines'], label: 'Outlines', message: 'Outlines prompts are not read yet.' },
    { packages: ['marvin'], label: 'Marvin', message: 'Marvin functions are not read yet.' },
  ],
  javascript: [
    { packages: ['genkit', '@genkit-ai/*'], label: 'Genkit', message: 'Genkit prompts (ai.generate and .prompt files) are not read yet.' },
    { packages: ['@ax-llm/ax'], label: 'Ax', message: 'Ax signatures are not read yet.' },
    { packages: ['@boundaryml/baml'], label: 'BAML', message: 'BAML prompts live in .baml files, which are not read yet.' },
    { packages: ['modelfusion'], label: 'ModelFusion', message: 'ModelFusion prompts are not read yet.' },
  ],
};

// Prompt files a framework loads by convention (CrewAI). Reported once each, when the framework is imported.
const CONFIG_FILES = [
  {
    language: 'python', packages: ['crewai'], label: 'CrewAI',
    patterns: ['config/agents.yaml', 'config/agents.yml', 'config/tasks.yaml', 'config/tasks.yml', 'crew.jsonc', 'crew.json'],
    message: 'CrewAI prompts in YAML/JSON config files come in a later version; this file was not read.',
  },
];

// Calls that fetch a prompt from a registry at runtime: a slot built by one of these is dynamic with this reason.
const REMOTE_SOURCES = {
  python: [
    { callee: 'hub.pull', packages: ['langchain', 'langsmith'], reason: 'fetched from the LangSmith prompt hub' },
    { methodChain: ['pull_prompt'], packages: ['langsmith'], reason: 'fetched from the LangSmith prompt hub' },
    { methodChain: ['get_prompt'], packages: ['langfuse'], reason: 'fetched from Langfuse' },
    { methodChain: ['templates', 'get'], packages: ['promptlayer'], reason: 'fetched from PromptLayer' },
    { callee: 'load_prompt', packages: ['braintrust'], reason: 'fetched from Braintrust' },
  ],
  javascript: [
    { callee: 'pull', packages: ['langchain/hub', 'langchain'], reason: 'fetched from the LangSmith prompt hub' },
    { methodChain: ['pullPrompt'], packages: ['langsmith'], reason: 'fetched from the LangSmith prompt hub' },
    { methodChain: ['getPrompt'], packages: ['langfuse', '@langfuse/*'], reason: 'fetched from Langfuse' },
    { methodChain: ['get'], packages: ['promptlayer'], receiverFrom: ['templates'], reason: 'fetched from PromptLayer' },
    { callee: 'loadPrompt', packages: ['braintrust'], reason: 'fetched from Braintrust' },
  ],
};

// Imports that say little on their own (shared names, general AWS SDK): weak prefilter signals only.
const GENERIC_PACKAGES = { python: ['agents', 'boto3', 'aioboto3', 'botocore'], javascript: [] };

// Prompt keywords used as a keyword argument or property (prefilter, SPEC 4.3).
const PROMPT_KEYWORDS = ['system_prompt', 'systemPrompt', 'instructions', 'system_instruction', 'systemInstruction'];

// ---------------------------------------------------------------------------------------------
// Helpers (non-enumerable, so the data stays plain and clonable)

/**
 * The entry list for a file language: 'python', or 'javascript' for both JS and TS.
 * @param {object} catalog
 * @param {'python'|'javascript'|'typescript'} language
 * @returns {Entry[]}
 */
function entriesFor(catalog, language) {
  return language === 'python' ? catalog.python : catalog.javascript;
}

/**
 * Every matcher of an entry: match first, then alsoMatch in order.
 * @param {Entry} entry
 * @returns {Matcher[]}
 */
function matchersOf(entry) {
  return [entry.match, ...(entry.alsoMatch || [])];
}

/**
 * How specific a matcher is, for the precedence rule: tokens in a method chain or dotted callee.
 * @param {Matcher} matcher
 * @returns {number}
 */
function specificity(matcher) {
  if (matcher.methodChain) return matcher.methodChain.length;
  if (matcher.callee) return matcher.callee.split('.').length;
  if (matcher.construct) return matcher.construct.split('.').length;
  return 1;
}

/**
 * Whether an import names a catalog package. Python: `module` is a dotted module path and matches
 * the package or any submodule. JS: `module` is an import specifier and matches the package or a
 * subpath; '@scope/*' matches any package in the scope.
 * @param {string} pkg  a catalog package name
 * @param {string} module  the imported module path or specifier
 * @param {'python'|'javascript'|'typescript'} language
 * @returns {boolean}
 */
function importMatches(pkg, module, language) {
  if (language === 'python') return module === pkg || module.startsWith(pkg + '.');
  if (pkg.endsWith('/*')) return module.startsWith(pkg.slice(0, -1)) && module.length > pkg.length - 1;
  return module === pkg || module.startsWith(pkg + '/');
}

/**
 * A deep copy of the catalog data with the helpers attached, so one scan cannot change the next.
 * @returns {object}
 */
function cloneCatalog() {
  return withHelpers(structuredClone(DATA));
}

/**
 * Attaches the helper functions as non-enumerable properties.
 * @param {object} target
 * @returns {object}
 */
function withHelpers(target) {
  const helpers = { entriesFor, matchersOf, specificity, importMatches, cloneCatalog };
  for (const [name, fn] of Object.entries(helpers)) {
    Object.defineProperty(target, name, { value: fn, enumerable: false, writable: false, configurable: false });
  }
  return target;
}

const DATA = {
  version: 1,
  python: PYTHON.concat(require('./comfy').entries()),
  javascript: JAVASCRIPT.concat(require('./comfy').entries()),
  shapes: SHAPES,
  blockTypes: BLOCK_TYPES,
  roleAliases: ROLE_ALIASES,
  http: HTTP_CLIENTS,
  httpPaths: HTTP_PATHS,
  httpPathsWeak: HTTP_PATHS_WEAK,
  unsupported: UNSUPPORTED,
  configFiles: CONFIG_FILES,
  remoteSources: REMOTE_SOURCES,
  genericPackages: GENERIC_PACKAGES,
  promptKeywords: PROMPT_KEYWORDS,
};

module.exports = withHelpers(DATA);
