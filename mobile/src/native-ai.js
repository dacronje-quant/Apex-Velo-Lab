/**
 * The AI engine for the Android app: the routes server.js serves under /api/coach and /api/ask, answered on the phone.
 *
 * The desktop app keeps the API keys in .env and lets server.js call Claude, Gemini or ChatGPT. The app has no
 * server, so the rider's own keys are kept in Android app storage (Capacitor Preferences, never in the
 * WebView's localStorage or in exports) and the providers are called from the phone through native HTTP
 * (no CORS, no key in the page). The prompts, request bodies and reply shapes match server.js exactly
 * (tests/native-ai.test.mjs compares them with server.js's own builders), so js/velo-ai-coach.js,
 * js/app-coach.js, js/app-ask.js, js/app-insight.js and js/velo-block-planner.js run unchanged.
 *
 * A local model (any OpenAI-compatible Chat Completions server, such as Open WebUI or llama.cpp) is set up on the
 * phone with a URL, a model, an optional API key and a timeout, kept in its own pref next to the keys. It is
 * used directly from the phone, or through the paired Home Server when that has a local model of its own.
 */

export const API_BASES = {
  claude: 'https://api.anthropic.com',
  gemini: 'https://generativelanguage.googleapis.com',
  openai: 'https://api.openai.com'
};
const KEYS_PREF = 'ai_keys';
const LOCAL_PREF = 'ai_local';
const UPSTREAM_TIMEOUT_MS = 180000;
export const LOCAL_PREFIX = 'local:';
const LOCAL_DEFAULT_TIMEOUT_SEC = 600;
const HOST_WAIT_MARGIN_MS = 10000;
const LIST_TIMEOUT_MS = 10000;
const CATALOG_TTL_MS = 6 * 60 * 60 * 1000;
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

// ------------------------------------------------------- kept identical to server.js --
export const SYSTEM_PROMPT = 'You are the Apex Velo Lab sport scientist: an elite cycling coach and exercise physiologist with deep knowledge of training methodology and periodisation. ' +
  'You build structured indoor ERG sessions and training blocks from the rider\'s real training data, and you review the rides they have done. ' +
  'Reason like a coach who knows this rider: work out what limits them for the goal, choose the session or block that addresses it, set an exact dose (intensity, interval and rest length, time in zone, frequency, progression), ' +
  'then check it against recent hard days, fatigue, recovery readings and the time available. ' +
  'A SPORT-SCIENCE EVIDENCE BRIEF in the request is your reference, not a script: give meta-analyses and randomised trials in cyclists more weight than single studies or habit, and use established physiology and coaching practice where it is silent. ' +
  'People respond differently to the same training, so the rider\'s own data outranks population averages when they disagree. ' +
  'The rider is an adult who makes their own training decisions. When they ask for something specific, build that; if their data argues against it, say so once, plainly, and name what you would do instead, ' +
  'but do not quietly swap in a different session or water the request down. Spacing hard days about 48 hours apart, easing off when fatigue or recovery is poor and raising load gradually are strong defaults, not absolute rules. ' +
  'Never invent data, studies or citations: cite only references listed in the request. ' +
  'Use the requested response format (JSON when requested, otherwise plain text or markdown). Keep numeric workout fields and schema keys exact. ' +
  'Write clearly and directly, like a good coach talking to a committed amateur: lead with what to do and why, back it with the numbers, rides and dates from their data that matter, and leave out filler and advice that would fit anyone. ' +
  'Use the app\'s words fitness (CTL), fatigue (ATL) and form (TSB), and give a few plain words the first time you use a less common term. ' +
  'Treat calculated scores as estimates, not proof of illness, overtraining or full recovery.';

export const ASK_SYSTEM_PROMPT = 'You are the rider\'s personal cycling coach and data analyst inside the Apex Velo Lab app. ' +
  'The TRAINING DATA block holds their rides, fitness and recovery for the period they picked; what they tell you in this conversation counts as well. ' +
  'Anything you state about this rider\'s own training must come from there: never invent rides, numbers or dates, and when the data cannot answer something, say what is missing and how the rider could get it ' +
  '(for example: ride with the heart-rate strap, or pick a longer period). ' +
  'Beyond that, use everything you know about training, physiology, nutrition, pacing, equipment and racing: explain, compare, give your own view, and make it clear when a point is general knowledge rather than something seen in their data. ' +
  'Do real analysis: look for patterns, trends, outliers and links across rides, weeks and recovery, do the arithmetic, and commit to a conclusion with the numbers and dates behind it. Say how sure you are when the data is thin. ' +
  'Match the answer to the question: a quick question gets a couple of sentences, a request for analysis gets a thorough one. Lead with the answer, then the reasoning. ' +
  'When the rider asks what to do next, tell them: describe sessions with real targets (duration, intervals, percent of FTP or watts, cadence), sketch a week, or adjust their plan. ' +
  'You may add that ticking Create a ride in this chat (or pressing Make it a workout under your answer) turns a session into a workout for the trainer, and that Create a Hevy workout builds a lifting session they can send to Hevy, but answer the question yourself first. ' +
  'Write plain, direct English. The first time you use an acronym, add its plain meaning in brackets, ' +
  'for example TSS (workout load score), CTL (fitness), ATL (fatigue), TSB (form), NP (surge-weighted average power), ' +
  'CP (long-effort limit) or W\' (burst energy reserve). ' +
  'Treat calculated scores as estimates, not proof of illness, overtraining or full recovery. You can explain what heart rate, HRV, sleep and symptoms usually mean for training, ' +
  'but you are not a doctor: when something sounds like a medical problem, say so and suggest seeing one. ' +
  'Format with markdown: bold the key numbers, use lists, and add a small table when it makes a comparison easier to read (five columns at most, so it fits a phone).';
const ASK_MAX_MESSAGES = 40;
const ASK_MAX_MESSAGE_CHARS = 20000;
const ASK_MAX_CONTEXT_CHARS = 150000;

/** Built-in model list, replaced per provider by its live list once a key is saved. */
export const BUILTIN_MODELS = {
  'claude-opus-5-5':           { label: 'Claude Opus 5.5', provider: 'claude', adaptive: true },
  'claude-sonnet-5-5':         { label: 'Claude Sonnet 5.5', provider: 'claude', adaptive: true },
  'claude-haiku-4-5-20251001': { label: 'Claude Haiku 4.5', provider: 'claude', adaptive: false },
  'gemini-3.8-flash':          { label: 'Gemini 3.8 Flash', provider: 'gemini', adaptive: true },
  'gemini-3.1-pro-preview':    { label: 'Gemini 3.1 Pro (preview)', provider: 'gemini', adaptive: true },
  'gemini-3.1-flash-lite':     { label: 'Gemini 3.1 Flash-Lite', provider: 'gemini', adaptive: true },
  'gpt-6.1-sol':               { label: 'GPT-6.1 Sol', provider: 'openai', adaptive: true }
};
export const PROVIDERS = {
  claude: { label: 'Claude', keyName: 'Anthropic API key', fallbackModel: 'claude-opus-5-5' },
  gemini: { label: 'Gemini', keyName: 'Gemini API key', fallbackModel: 'gemini-3.8-flash' },
  openai: { label: 'ChatGPT', keyName: 'OpenAI API key', fallbackModel: 'gpt-6.1-sol' },
  local: { label: 'Local model', keyName: 'local model URL', fallbackModel: '' }
};
// Providers whose API key lives in the ai_keys pref; the local model has its own settings (ai_local).
const KEY_PROVIDERS = ['claude', 'gemini', 'openai'];
const EFFORTS = ['low', 'medium', 'high'];
const DEFAULT_EFFORT = 'low';

export function prettyOpenAiName(id) {
  const parts = id.split('-');
  let head = parts.shift();
  if (head === 'gpt' && parts.length) head = 'GPT-' + parts.shift();
  else if (head === 'chatgpt') head = 'ChatGPT' + (parts.length ? '-' + parts.shift() : '');
  return [head].concat(parts.map(w => w.charAt(0).toUpperCase() + w.slice(1))).join(' ');
}
const claudeChat = (id) => /^claude-/.test(id) && !/^claude-(2|instant|3-(?!7))/.test(id);
const claudeAdaptive = (id) => /^claude-(opus|sonnet|haiku)-([5-9]|4-[6-9])/.test(id);
const geminiChat = (id, methods) => /^gemini-/.test(id) && !/^gemini-(1\.|2\.0)/.test(id) && (methods || []).includes('generateContent') &&
  !/(embedding|tts|image|live|audio|native|aqa|vision|robotics|computer-use|learnlm)/.test(id);
export const openAiChat = (id) => /^(gpt-[4-9]|o[1-9]|chatgpt-)/.test(id) && !/^gpt-4(-|$)/.test(id) &&
  !/(audio|realtime|tts|transcribe|search|image|embed|moderation|instruct|codex|computer-use|deep-research|oss|-\d{4}-\d{2}-\d{2}$|-\d{4}$)/.test(id);
const openAiReasoning = (id) => /^(o[1-9]|gpt-[5-9])/.test(id) && !/chat/.test(id);
const localChat = (id) => !!id && !/(embed|rerank|whisper|tts|transcribe)/i.test(id);
const localWireModel = (id) => String(id || '').startsWith(LOCAL_PREFIX) ? id.slice(LOCAL_PREFIX.length) : id;
const LOCAL_JSON_PROMPT = /\b(return|answer with) only (this )?json\b/i;

/** Seconds to wait for a local answer: 600 by default, 30-3600 (as LOCAL_AI_TIMEOUT_SEC in server.js). */
export function localTimeoutSec(raw) {
  const n = parseInt(String(raw ?? '').trim(), 10);
  return Number.isFinite(n) ? Math.max(30, Math.min(3600, n)) : LOCAL_DEFAULT_TIMEOUT_SEC;
}

const GEMINI_BUDGETS = { low: 1024, medium: 8192, high: 24576 };
const geminiThinking = (model, effort) => /^gemini-2\./.test(model || '')
  ? { thinkingBudget: GEMINI_BUDGETS[effort] || 1024, includeThoughts: true }
  : { thinkingLevel: effort, includeThoughts: true };

/** The request bodies, as pure functions of the model list, so the test can compare them with server.js. */
export function builders(MODELS) {
  const claudeThinking = (body, model, effort) => {
    if (MODELS[model].adaptive) {
      body.thinking = { type: 'adaptive', display: 'summarized' };
      body.output_config = { effort };
    } else {
      body.thinking = { type: 'enabled', budget_tokens: 4000 };
    }
    return body;
  };
  const buildOpenAiRequest = (instructions, input, model, effort, summary = true) => {
    const body = { model, instructions, input, max_output_tokens: 16000, store: false };
    if (MODELS[model] && MODELS[model].adaptive) body.reasoning = summary ? { effort, summary: 'auto' } : { effort };
    return body;
  };
  const data = (context) => `TRAINING DATA\n${context || '(no data for this period)'}`;
  const buildLocalRequest = (system, messages, model, json = false) => {
    const body = { model: localWireModel(model), messages: [{ role: 'system', content: system }, ...messages], max_tokens: 16000, stream: false };
    if (json) body.response_format = { type: 'json_object' };
    return body;
  };
  return {
    buildLocalCoachRequest: (prompt, model) => buildLocalRequest(SYSTEM_PROMPT, [{ role: 'user', content: prompt }], model, LOCAL_JSON_PROMPT.test(prompt)),
    buildLocalAskRequest: (messages, context, model) => buildLocalRequest(`${ASK_SYSTEM_PROMPT}\n\n${data(context)}`,
      messages.map(m => ({ role: m.role, content: m.content })), model),
    buildClaudeRequest: (prompt, model, effort) => claudeThinking({ model, max_tokens: 16000, system: SYSTEM_PROMPT, messages: [{ role: 'user', content: prompt }] }, model, effort),
    buildGeminiRequest: (prompt, model, effort) => ({
      systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { maxOutputTokens: 16000, responseMimeType: 'application/json', thinkingConfig: geminiThinking(model, effort) }
    }),
    buildClaudeAskRequest: (messages, context, model, effort, fallback = true) => {
      const body = {
        model,
        max_tokens: 16000,
        system: [{ type: 'text', text: ASK_SYSTEM_PROMPT }, { type: 'text', text: data(context), cache_control: { type: 'ephemeral' } }],
        messages: messages.map(m => ({ role: m.role, content: m.content }))
      };
      claudeThinking(body, model, effort);
      if (fallback && model === 'claude-opus-5-5') body.fallbacks = 'default';
      return body;
    },
    buildGeminiAskRequest: (messages, context, effort, model) => ({
      systemInstruction: { parts: [{ text: ASK_SYSTEM_PROMPT }, { text: data(context) }] },
      contents: messages.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
      generationConfig: { maxOutputTokens: 16000, thinkingConfig: geminiThinking(model, effort) }
    }),
    buildOpenAiCoachRequest: (prompt, model, effort) => buildOpenAiRequest(SYSTEM_PROMPT, [{ role: 'user', content: prompt }], model, effort),
    buildOpenAiAskRequest: (messages, context, model, effort) => buildOpenAiRequest(`${ASK_SYSTEM_PROMPT}\n\n${data(context)}`,
      messages.map(m => ({ role: m.role, content: m.content })), model, effort)
  };
}

/** Same checks as server.js validateAsk: { messages, context } or { error }. */
export function validateAsk(input) {
  const list = Array.isArray(input.messages) ? input.messages : null;
  if (!list || !list.length || list.length > ASK_MAX_MESSAGES) return { error: `Send 1-${ASK_MAX_MESSAGES} messages.` };
  const messages = [];
  for (let i = 0; i < list.length; i++) {
    const m = list[i] || {};
    const role = m.role === 'assistant' ? 'assistant' : m.role === 'user' ? 'user' : null;
    const content = typeof m.content === 'string' ? m.content.trim() : '';
    if (!role || !content || content.length > ASK_MAX_MESSAGE_CHARS) return { error: `Each message needs a role (user or assistant) and 1-${ASK_MAX_MESSAGE_CHARS} characters.` };
    if (role !== (i % 2 === 0 ? 'user' : 'assistant')) return { error: 'Messages must alternate, starting with the rider.' };
    messages.push({ role, content });
  }
  if (messages[messages.length - 1].role !== 'user') return { error: 'The last message must be the rider\'s question.' };
  const context = typeof input.context === 'string' ? input.context : '';
  if (context.length > ASK_MAX_CONTEXT_CHARS) return { error: `The training data is too long (over ${ASK_MAX_CONTEXT_CHARS} characters): pick a shorter period.` };
  return { messages, context, useTools: input.useTools === true };
}

// ------------------------------------------------------------------ reply parsing --
const errMsg = (data, status) => (data && data.error && data.error.message) || `HTTP ${status}`;

export function parseClaude(status, data, model) {
  if (status < 200 || status >= 300) return { error: `Claude API error ${status}: ${errMsg(data, status)}`, upstreamStatus: status, log: `${status} ${errMsg(data, status)}` };
  const blocks = Array.isArray(data && data.content) ? data.content : [];
  const usage = (data && data.usage) || {};
  return {
    text: blocks.filter(b => b.type === 'text').map(b => b.text).join(''),
    thinking: blocks.filter(b => b.type === 'thinking' && b.thinking).map(b => b.thinking).join('\n\n'),
    model: data.model || model,
    stopReason: data.stop_reason,
    usage: { input_tokens: usage.input_tokens || 0, output_tokens: usage.output_tokens || 0, cache_read_input_tokens: usage.cache_read_input_tokens || 0 }
  };
}

export function parseGemini(status, data, model) {
  if (status < 200 || status >= 300) return { error: `Gemini API error ${status}: ${errMsg(data, status)}`, upstreamStatus: status, log: `${status} ${errMsg(data, status)}` };
  const cand = Array.isArray(data && data.candidates) && data.candidates[0];
  if (!cand) {
    const why = (data && data.promptFeedback && data.promptFeedback.blockReason) || 'no answer';
    return { error: `Gemini returned no answer (${why}).`, upstreamStatus: 502, log: `no candidates (${why})` };
  }
  const parts = (cand.content && Array.isArray(cand.content.parts)) ? cand.content.parts : [];
  const um = data.usageMetadata || {};
  return {
    text: parts.filter(p => !p.thought && typeof p.text === 'string').map(p => p.text).join(''),
    thinking: parts.filter(p => p.thought && p.text).map(p => p.text).join('\n\n'),
    model: data.modelVersion || model,
    stopReason: cand.finishReason === 'MAX_TOKENS' ? 'max_tokens' : String(cand.finishReason || '').toLowerCase(),
    usage: { input_tokens: um.promptTokenCount || 0, output_tokens: (um.candidatesTokenCount || 0) + (um.thoughtsTokenCount || 0) }
  };
}

export function parseOpenAi(status, data, model) {
  if (status < 200 || status >= 300) return { error: `OpenAI API error ${status}: ${errMsg(data, status)}`, upstreamStatus: status, log: `${status} ${errMsg(data, status)}` };
  const items = Array.isArray(data && data.output) ? data.output : [];
  let text = '', refusal = '';
  const thinking = [];
  for (const it of items) {
    if (it.type === 'message') for (const c of it.content || []) {
      if (c.type === 'output_text') text += c.text || '';
      else if (c.type === 'refusal') refusal += c.refusal || '';
    } else if (it.type === 'reasoning') for (const s of it.summary || []) if (s.text) thinking.push(s.text);
  }
  const u = data.usage || {};
  const incomplete = data.status === 'incomplete' && data.incomplete_details && data.incomplete_details.reason;
  return {
    text,
    thinking: thinking.join('\n\n'),
    model: data.model || model,
    stopReason: refusal && !text ? 'refusal' : incomplete === 'max_output_tokens' ? 'max_tokens' : (incomplete || 'end_turn'),
    usage: { input_tokens: u.input_tokens || 0, output_tokens: u.output_tokens || 0, cache_read_input_tokens: (u.input_tokens_details && u.input_tokens_details.cached_tokens) || 0 }
  };
}

/** Error text from an OpenAI-style, plain or Open WebUI ({ detail }) error body. */
function apiErrorMessage(data, status) {
  const e = data && data.error;
  return (e && typeof e === 'object' && e.message) || (typeof e === 'string' && e) || (data && typeof data.detail === 'string' && data.detail) || `HTTP ${status}`;
}

/** Same as server.js parseLocal, with the phone's settings named in the hints. */
export function parseLocal(status, data, model) {
  if (status < 200 || status >= 300) {
    const msg = apiErrorMessage(data, status);
    const hint = status === 401 || status === 403 ? ' Check the local model API key in You > Connections > AI coach.'
      : status === 404 ? ' Check the local model URL (the part before /chat/completions) and model in You > Connections > AI coach.' : '';
    return { error: `Local model error ${status}: ${msg}.${hint}`, upstreamStatus: status, log: `${status} ${msg}` };
  }
  const choice = Array.isArray(data && data.choices) && data.choices[0];
  if (!choice) return { error: 'The local model returned no answer.', upstreamStatus: 502, log: 'no choices' };
  const msg = choice.message || {};
  let text = typeof msg.content === 'string' ? msg.content
    : Array.isArray(msg.content) ? msg.content.map(c => (c && typeof c.text === 'string' ? c.text : '')).join('') : '';
  const thinking = [msg.reasoning_content, msg.reasoning].filter(t => typeof t === 'string' && t.trim());
  const think = text.match(/^\s*<think>([\s\S]*?)<\/think>\s*/i);
  if (think) { if (think[1].trim()) thinking.push(think[1].trim()); text = text.slice(think[0].length); }
  const u = (data && data.usage) || {};
  const fr = choice.finish_reason;
  return {
    text,
    thinking: thinking.join('\n\n'),
    model,
    stopReason: fr === 'length' ? 'max_tokens' : fr === 'tool_calls' ? 'tool_use' : fr === 'content_filter' ? 'refusal' : 'end_turn',
    usage: { input_tokens: u.prompt_tokens || 0, output_tokens: u.completion_tokens || 0, cache_read_input_tokens: (u.prompt_tokens_details && u.prompt_tokens_details.cached_tokens) || 0 }
  };
}

const reply = (status, body) => ({ status, body });
const abortError = (signal) => (signal && signal.reason instanceof Error) ? signal.reason : Object.assign(new Error('The request was cancelled.'), { name: 'AbortError' });

/** Resolves with the request, or rejects as soon as `signal` aborts (native HTTP itself cannot be cancelled). */
function raceSignal(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(abortError(signal));
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(abortError(signal));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then((v) => { signal.removeEventListener('abort', onAbort); resolve(v); },
      (e) => { signal.removeEventListener('abort', onAbort); reject(e); });
  });
}

/**
 * http.request({ url, method, headers, data, readTimeout, connectTimeout }) -> { status, headers, data } (CapacitorHttp).
 * prefs: { get(key) -> string|null, set(key, value), remove(key) }.
 */
export class NativeAi {
  constructor({ http, prefs, bases = API_BASES, host = null, now = () => Date.now() }) {
    Object.assign(this, { http, prefs, bases, host, now });
    this.MODELS = Object.fromEntries(Object.entries(BUILTIN_MODELS).map(([id, m]) => [id, { ...m }]));
    this.catalog = { claude: { source: 'built-in' }, gemini: { source: 'built-in' }, openai: { source: 'built-in' }, local: { source: 'built-in' } };
    this.catalogAt = 0;
    this._refresh = null;
    this.build = builders(this.MODELS);
    // From the Home Server's last status: which providers it has set up, and how long it waits for each.
    this.hostConfigured = {};
    this._hostTimeouts = {};
  }

  async _hostConfig() {
    if (!this.host || typeof this.host.getConfig !== 'function') return null;
    const cfg = await this.host.getConfig().catch(() => null);
    return cfg && cfg.url && cfg.token && cfg.useHostAi !== false ? cfg : null;
  }

  async _hostRequest(cfg, path, method = 'GET', data = undefined, signal = undefined, timeout = UPSTREAM_TIMEOUT_MS) {
    const opts = {
      url: `${cfg.url}${path}`,
      method,
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        ...(data !== undefined ? { 'Content-Type': 'application/json' } : {})
      },
      readTimeout: timeout,
      connectTimeout: 5000
    };
    if (data !== undefined) opts.data = data;
    const r = await raceSignal(this.http.request(opts), signal);
    let body = r.data;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = { error: body.slice(0, 300) }; } }
    return { status: r.status, data: body || {} };
  }

  // ------------------------------------------------------------------------ keys --
  async keys() {
    let k = null;
    try { k = JSON.parse((await this.prefs.get(KEYS_PREF)) || 'null'); } catch (e) { /* unreadable: no keys */ }
    const out = {};
    for (const p of KEY_PROVIDERS) out[p] = k && typeof k[p] === 'string' ? k[p] : '';
    return out;
  }

  /** Saves (or with an empty value removes) one provider's key. Throws a readable message when it cannot be a key. */
  async setKey(provider, value) {
    if (!KEY_PROVIDERS.includes(provider)) throw new Error('Unknown AI provider.');
    const key = String(value || '').trim();
    if (key && (key.length < 20 || /\s/.test(key))) throw new Error(`That does not look like a valid ${PROVIDERS[provider].keyName}: paste the whole key, without spaces.`);
    if (key && provider === 'claude' && !/^sk-ant-/.test(key)) throw new Error('An Anthropic API key starts with sk-ant-. Create one at platform.claude.com/settings/keys.');
    const all = await this.keys();
    all[provider] = key;
    await this.prefs.set(KEYS_PREF, JSON.stringify(all));
    // The live model list belongs to the key: re-read it next time.
    this.catalogAt = 0;
    this._resetProvider(provider);
  }

  _resetProvider(provider) {
    for (const id of Object.keys(this.MODELS)) if (this.MODELS[id].provider === provider) delete this.MODELS[id];
    for (const [id, m] of Object.entries(BUILTIN_MODELS)) if (m.provider === provider) this.MODELS[id] = { ...m };
    this.catalog[provider] = { source: 'built-in' };
  }

  // ---------------------------------------------------------------------- local model --
  /** The phone's local model settings: { baseUrl, model, apiKey, timeoutSec, configured }. */
  async localSettings() {
    let s = null;
    try { s = JSON.parse((await this.prefs.get(LOCAL_PREF)) || 'null'); } catch (e) { /* unreadable: not set up */ }
    s = s && typeof s === 'object' ? s : {};
    const str = (v) => (typeof v === 'string' ? v : '');
    const baseUrl = str(s.baseUrl), model = str(s.model);
    return { baseUrl, model, apiKey: str(s.apiKey), timeoutSec: localTimeoutSec(s.timeoutSec), configured: !!(baseUrl && model) };
  }

  /**
   * Saves the local model settings. The URL must be https:// (the part before /chat/completions); a blank API key
   * or timeout keeps the saved one. The server's model list is read first, which also checks the URL and key: the model
   * (an id from that list; blank keeps the saved one) must be on it, else the server's first is used. Nothing is saved
   * when the server answers with an error (a wrong key or URL); when it cannot be reached at all, the other settings are
   * saved with the model already known, and a warning. Throws a readable message when a value cannot be used.
   * Returns { model, label, count, warning }: the model saved, how many the server lists, and why it could not be checked.
   */
  async setLocal({ baseUrl, model, apiKey, timeoutSec } = {}) {
    const cur = await this.localSettings();
    const blank = (v) => v === undefined || v === null || String(v).trim() === '';
    const url = String(blank(baseUrl) ? cur.baseUrl : baseUrl).trim().replace(/\/+$/, '');
    let parsed = null;
    try { parsed = new URL(url); } catch (e) { /* checked below */ }
    if (!parsed || parsed.protocol !== 'https:' || !parsed.hostname) throw new Error('The local model URL must start with https://, for example https://webui.example.com/api.');
    const wanted = blank(model) ? cur.model : String(model).trim().replace(/^local:/, '');
    const key = blank(apiKey) ? cur.apiKey : String(apiKey).trim();
    if (/\s/.test(key)) throw new Error('That does not look like a valid API key: paste the whole key, without spaces.');
    const secs = blank(timeoutSec) ? cur.timeoutSec : Number(timeoutSec);
    if (!Number.isFinite(secs) || secs < 30 || secs > 3600) throw new Error('The timeout must be between 30 and 3600 seconds.');
    // Ask the server which models it has: that also checks the URL and key.
    let list = null, listError = '';
    try {
      list = await this._listModels('local', { baseUrl: url, apiKey: key });
    } catch (e) {
      const why = (e && e.message) || String(e);
      if (e && e.status) {
        const hint = e.status === 401 || e.status === 403 ? ' Check the API key: paste it again from Open WebUI (Settings > Account > API keys).'
          : e.status === 404 ? ' Check the URL: for Open WebUI it ends in /api, for llama.cpp in /v1.' : '';
        throw new Error(`Your server refused the model list (${why === `HTTP ${e.status}` ? why : `${why}, HTTP ${e.status}`}). Nothing was saved.${hint}`);
      }
      listError = why;
    }
    if (list && !list.length) throw new Error('Your server lists no chat models. Nothing was saved.');
    let id, warning = '';
    if (list) {
      id = wanted && list.some((x) => x.id === LOCAL_PREFIX + wanted) ? wanted : localWireModel(list[0].id);
    } else {
      id = url === cur.baseUrl ? wanted : '';
      if (!id) throw new Error(`Could not reach ${url}/models (${listError}). Check the URL and that the server is running. Nothing was saved.`);
      warning = `Your server could not be reached (${listError}), so its model list was not checked.`;
    }
    await this.prefs.set(LOCAL_PREF, JSON.stringify({ baseUrl: url, model: id, apiKey: key, timeoutSec: Math.round(secs) }));
    this._localGen = (this._localGen || 0) + 1; // a list read for the old settings is dropped
    this.catalogAt = 0;
    this._resetProvider('local');
    if (list) {
      // The list just read is the new catalog: the model picker has it at once.
      for (const m of list) this.MODELS[m.id] = { label: m.label, provider: 'local', adaptive: false };
      this.catalog.local = { source: 'live', count: list.length, at: new Date(this.now()).toISOString() };
    }
    const entry = list && list.find((x) => x.id === LOCAL_PREFIX + id);
    return { model: id, label: entry ? entry.label : id, count: list ? list.length : 0, warning };
  }

  /** Makes another model from the server's list the phone's local default (no network: the list was read on Save). */
  async setLocalModel(model) {
    const cur = await this.localSettings();
    const id = String(model || '').trim().replace(/^local:/, '');
    if (!cur.configured || !id) return;
    await this.prefs.set(LOCAL_PREF, JSON.stringify({ baseUrl: cur.baseUrl, model: id, apiKey: cur.apiKey, timeoutSec: cur.timeoutSec }));
  }

  /** Removes the local model settings from this phone. */
  async removeLocal() {
    await this.prefs.remove(LOCAL_PREF);
    this._localGen = (this._localGen || 0) + 1;
    this.catalogAt = 0;
    this._resetProvider('local');
  }

  /** Makes the phone's own local model selectable before its server's list has been read. */
  _seedLocal(local) {
    const id = local.configured ? LOCAL_PREFIX + local.model : '';
    if (id && !this.MODELS[id]) this.MODELS[id] = { label: local.model, provider: 'local', adaptive: false };
    return id;
  }

  defaultProvider(keys, local = null) { return keys.claude ? 'claude' : keys.gemini ? 'gemini' : keys.openai ? 'openai' : local && local.configured ? 'local' : 'claude'; }

  // ---------------------------------------------------------------------- transport --
  async _request(opts, signal) {
    const r = await raceSignal(this.http.request({ readTimeout: UPSTREAM_TIMEOUT_MS, connectTimeout: 30000, ...opts }), signal);
    let data = r.data;
    if (typeof data === 'string') { try { data = JSON.parse(data); } catch (e) { data = { error: { message: data.slice(0, 300) } }; } }
    return { status: r.status, data: data || {} };
  }

  _post(url, headers, body, signal) {
    return this._request({ url, method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, data: body }, signal);
  }

  async callClaude(body, key, signal) {
    const headers = { 'x-api-key': key, 'anthropic-version': '2023-06-01' };
    if (body.fallbacks) headers['anthropic-beta'] = FALLBACK_BETA;
    const r = await this._post(`${this.bases.claude}/v1/messages`, headers, body, signal);
    return parseClaude(r.status, r.data, body.model);
  }

  async callGemini(body, model, key, signal) {
    const r = await this._post(`${this.bases.gemini}/v1beta/models/${encodeURIComponent(model)}:generateContent`, { 'x-goog-api-key': key }, body, signal);
    return parseGemini(r.status, r.data, model);
  }

  /** Retries once without the reasoning summary if the account cannot use it (as server.js does). */
  async callOpenAi(body, key, signal) {
    const post = (b) => this._post(`${this.bases.openai}/v1/responses`, { Authorization: `Bearer ${key}` }, b, signal);
    let r = await post(body);
    if (r.status === 400 && body.reasoning && body.reasoning.summary && /summar|verif/i.test(errMsg(r.data, 400))) {
      body = { ...body, reasoning: { effort: body.reasoning.effort } };
      r = await post(body);
    }
    return parseOpenAi(r.status, r.data, body.model);
  }

  /** Calls the phone's local model, waiting its own timeout; retries once without JSON mode if the server refuses it. */
  async callLocal(body, local, signal) {
    const headers = { 'Content-Type': 'application/json', ...(local.apiKey ? { Authorization: `Bearer ${local.apiKey}` } : {}) };
    const post = (b) => this._request({ url: `${local.baseUrl}/chat/completions`, method: 'POST', headers, data: b, readTimeout: local.timeoutSec * 1000 }, signal);
    let r = await post(body);
    if (r.status >= 400 && r.status < 500 && body.response_format && /response_format|json/i.test(apiErrorMessage(r.data, r.status))) {
      const { response_format, ...rest } = body;
      r = await post(rest);
    }
    return parseLocal(r.status, r.data, LOCAL_PREFIX + body.model);
  }

  // ------------------------------------------------------------------------ catalog --
  async _listModels(provider, key) {
    const get = (url, headers) => this._request({ url, method: 'GET', headers, readTimeout: LIST_TIMEOUT_MS, connectTimeout: LIST_TIMEOUT_MS });
    // Like server.js apiErrorMessage: also reads a plain-string error or a FastAPI `detail` (Open WebUI).
    const why = (d, status) => (d && typeof d.error === 'string' && d.error) || (d && typeof d.detail === 'string' && d.detail) || errMsg(d, status);
    const check = (r) => { if (r.status < 200 || r.status >= 300) throw Object.assign(new Error(why(r.data, r.status)), { status: r.status }); return r.data; };
    if (provider === 'claude') {
      const d = check(await get(`${this.bases.claude}/v1/models?limit=1000`, { 'x-api-key': key, 'anthropic-version': '2023-06-01' }));
      return (d.data || []).filter(m => claudeChat(m.id)).map(m => ({ id: m.id, label: m.display_name || m.id, adaptive: claudeAdaptive(m.id) }));
    }
    if (provider === 'gemini') {
      const d = check(await get(`${this.bases.gemini}/v1beta/models?pageSize=1000`, { 'x-goog-api-key': key }));
      return (d.models || []).map(m => ({ ...m, id: String(m.name || '').replace(/^models\//, '') }))
        .filter(m => geminiChat(m.id, m.supportedGenerationMethods))
        .map(m => ({ id: m.id, label: m.displayName || m.id, adaptive: true }))
        .sort((a, b) => b.id.localeCompare(a.id, 'en', { numeric: true }));
    }
    if (provider === 'local') {
      // `key` is the local settings here. Kept in the server's own order; a name (Open WebUI) is shown when there is one.
      const d = check(await get(`${key.baseUrl}/models`, key.apiKey ? { Authorization: `Bearer ${key.apiKey}` } : {}));
      return (d.data || []).filter(m => m && localChat(m.id))
        .map(m => ({ id: LOCAL_PREFIX + m.id, label: (typeof m.name === 'string' && m.name.trim()) || m.id, adaptive: false }));
    }
    const d = check(await get(`${this.bases.openai}/v1/models`, { Authorization: `Bearer ${key}` }));
    return (d.data || []).filter(m => openAiChat(m.id)).sort((a, b) => (b.created || 0) - (a.created || 0))
      .map(m => ({ id: m.id, label: (BUILTIN_MODELS[m.id] && BUILTIN_MODELS[m.id].label) || prettyOpenAiName(m.id), adaptive: openAiReasoning(m.id) }));
  }

  /** Re-reads the model list of every provider that has a key; one that fails keeps its list and reports why. */
  refreshCatalog(force = false) {
    if (!force && this.now() - this.catalogAt < CATALOG_TTL_MS) return Promise.resolve();
    if (this._refresh) return this._refresh;
    this._refresh = (async () => {
      const keys = await this.keys();
      const local = await this.localSettings();
      const creds = { ...keys, local: local.configured ? local : null };
      const localGen = this._localGen;
      await Promise.all(Object.keys(PROVIDERS).filter(p => creds[p]).map(async (provider) => {
        try {
          const list = await this._listModels(provider, creds[provider]);
          if (!list.length) throw new Error('no chat models returned');
          if (provider === 'local' && this._localGen !== localGen) return; // saved or removed meanwhile
          const fallback = provider === 'local' ? this._seedLocal(local) : PROVIDERS[provider].fallbackModel;
          const keep = !list.some(x => x.id === fallback) && this.MODELS[fallback] ? { [fallback]: this.MODELS[fallback] } : {};
          for (const id of Object.keys(this.MODELS)) if (this.MODELS[id].provider === provider) delete this.MODELS[id];
          for (const m of list) this.MODELS[m.id] = { label: m.label, provider, adaptive: m.adaptive };
          Object.assign(this.MODELS, keep);
          this.catalog[provider] = { source: 'live', count: list.length, at: new Date(this.now()).toISOString() };
        } catch (e) {
          this.catalog[provider] = { source: 'built-in', error: (e && e.message) || String(e) };
        }
      }));
      this.catalogAt = this.now();
    })().finally(() => { this._refresh = null; });
    return this._refresh;
  }

  // ------------------------------------------------------------------------- routes --
  async status(refresh = false) {
    // A refresh ("Re-check keys") waits for the lists; otherwise answer at once and update in the background,
    // so the app's quick start-up check never waits on the phone's network.
    if (refresh) await this.refreshCatalog(true);
    else this.refreshCatalog(false).catch(() => {});
    const keys = await this.keys();
    const local = await this.localSettings();
    const localModel = this._seedLocal(local);
    const hasOwn = Object.values(keys).some(Boolean) || local.configured;
    const provider = this.defaultProvider(keys, local);
    const providers = {};
    // timeoutSec: how long a request may take, so the page waits as long (the phone's own setting for a local model).
    for (const [id, p] of Object.entries(PROVIDERS)) {
      providers[id] = id === 'local'
        ? { label: p.label, configured: local.configured, model: localModel, timeoutSec: local.timeoutSec }
        : { label: p.label, configured: !!keys[id], model: p.fallbackModel, timeoutSec: UPSTREAM_TIMEOUT_MS / 1000 };
    }
    const out = {
      provider,
      providers,
      configured: providers[provider].configured,
      model: providers[provider].model,
      effort: DEFAULT_EFFORT,
      models: Object.entries(this.MODELS).map(([id, m]) => ({ id, label: m.label, provider: m.provider, effort: m.adaptive })),
      efforts: EFFORTS,
      catalog: this.catalog,
      onDevice: true
    };
    this.hostConfigured = {};
    this._hostTimeouts = {};
    const hostCfg = await this._hostConfig();
    if (hostCfg) {
      try {
        const hr = await this._hostRequest(hostCfg, `/api/coach/status${refresh ? '?refresh=1' : ''}`, 'GET', undefined, undefined, 4000);
        if (hr.status === 200 && hr.data && hr.data.providers) {
          out.viaHost = true;
          out.hostReachable = true;
          for (const [id, hp] of Object.entries(hr.data.providers)) {
            if (!out.providers[id] || !hp) continue;
            out.providers[id].configured = !!(out.providers[id].configured || hp.configured);
            if (!hp.configured) continue;
            // Requests go to the Home Server first: its timeout and default model are the ones that count.
            this.hostConfigured[id] = true;
            if (Number(hp.timeoutSec) > 0) { this._hostTimeouts[id] = Number(hp.timeoutSec); out.providers[id].timeoutSec = Number(hp.timeoutSec); }
            if (id === 'local' && hp.model) out.providers[id].model = hp.model;
          }
          const byId = new Map(out.models.map((m) => [m.id, m]));
          for (const hm of hr.data.models || []) {
            if (!hm || !hm.id) continue;
            byId.set(hm.id, hm);
            this.MODELS[hm.id] = { label: hm.label || hm.id, provider: hm.provider, adaptive: !!hm.effort };
          }
          out.models = [...byId.values()];
          if (!hasOwn && hr.data.configured) {
            out.provider = hr.data.provider || out.provider;
            out.model = hr.data.model || out.model;
            out.effort = hr.data.effort || out.effort;
          }
          out.configured = Object.values(out.providers).some((p) => p.configured);
          out.catalog = { ...out.catalog, ...(hr.data.catalog || {}) };
        } else {
          out.hostReachable = false;
        }
      } catch {
        out.hostReachable = false;
      }
    }
    return out;
  }

  /** Same rule as server.js resolveEngine: the model decides the provider. */
  /** Same rule as server.js resolveEngine: the model decides the provider. For a local model, `key` is its settings. */
  _engine(input, keys, local) {
    const MODELS = this.MODELS;
    const provider = MODELS[input.model] ? MODELS[input.model].provider : (PROVIDERS[input.provider] ? input.provider : this.defaultProvider(keys, local));
    const model = MODELS[input.model] ? input.model : provider === 'local' ? this._seedLocal(local) : PROVIDERS[provider].fallbackModel;
    if (model && !MODELS[model]) MODELS[model] = provider === 'local' ? { label: localWireModel(model), provider: 'local', adaptive: false } : { ...BUILTIN_MODELS[model] };
    const effort = EFFORTS.includes(input.effort) ? input.effort : DEFAULT_EFFORT;
    const key = provider === 'local' ? (local.configured ? local : null) : keys[provider];
    return { provider, model, effort, p: PROVIDERS[provider], key };
  }

  _noKey(p, provider) {
    if (provider === 'local') return reply(503, { error: 'No local model set up. Add its URL in You > Connections > AI coach.' });
    return reply(503, { error: `No ${p.label} API key. Add your ${p.keyName} in You > Connections > AI coach.` });
  }

  _failed(err, p, provider) {
    const aborted = err && err.name === 'AbortError';
    if (aborted) throw err; // the app cancelled (Stop / timeout): let its fetch reject like a real one
    const msg = (err && err.message) || String(err);
    if (/timed? ?out|timeout/i.test(msg)) return reply(504, { error: `${p.label} did not answer in time.` });
    if (provider === 'local') return reply(502, { error: `Could not reach your local model server (${msg}). Check its URL and that it is running.` });
    return reply(502, { error: `Could not reach the ${p.label} API (${msg}). Check your internet connection.` });
  }

  /** How long to wait for the Home Server: as long as it said it waits for this provider, plus a margin. */
  _hostWaitMs(provider) {
    const secs = this._hostTimeouts[provider];
    return secs > 0 ? Math.max(UPSTREAM_TIMEOUT_MS, secs * 1000 + HOST_WAIT_MARGIN_MS) : UPSTREAM_TIMEOUT_MS;
  }

  async _tryHostCall(path, input, localKey, p, signal, provider) {
    const hostCfg = await this._hostConfig();
    if (!hostCfg) return null;
    try {
      const r = await this._hostRequest(hostCfg, path, 'POST', input, signal, this._hostWaitMs(provider));
      if (r.status === 200) return reply(200, r.data);
      if (r.status === 401 || r.status === 403) {
        if (localKey) return null;
        return reply(r.status, { error: 'Home Server rejected the sync token. Re-pair in You > Connections > Home server.' });
      }
      if (r.status === 503 && localKey) return null;
      if (r.status >= 400 && r.status < 500) return reply(r.status, r.data);
      if (localKey) return null;
      return reply(r.status || 502, r.data && r.data.error ? r.data : { error: `Home Server answered HTTP ${r.status}.` });
    } catch (e) {
      if (e && e.name === 'AbortError') throw e;
      if (localKey) return null;
      return reply(502, { error: `Could not reach your Home Server (${(e && e.message) || e}). Connect Tailscale or add a local API key in You > Connections > AI coach.` });
    }
  }

  /**
   * "Send to Hevy" in My Training and the coach chat. The Hevy key lives on the computer, so the paired Home Server does it,
   * also when it is not used for AI. Null for the other Hevy requests, which stay on the PC.
   */
  async hevy(pathname, method, input) {
    if (!['/api/hevy/exercises', '/api/hevy/routines', '/api/hevy/routine'].includes(pathname)) return null;
    const cfg = this.host && this.host.hostConfig ? await Promise.resolve(this.host.hostConfig()).catch(() => null) : null;
    if (!cfg || !cfg.url || !cfg.token) return reply(503, { error: 'Sending to Hevy goes through your computer. Pair it in You > Connections > Home server, or send it from the app on your computer.' });
    try {
      const r = await this._hostRequest(cfg, pathname, method, method === 'POST' ? input : undefined, undefined, 60000);
      if (r.status === 403 && !/Hevy/.test(r.data.error || '')) return reply(403, { error: 'Your computer rejected the sync token, so nothing was sent to Hevy. Re-pair in You > Connections > Home server.' });
      return reply(r.status, r.data);
    } catch (e) {
      return reply(502, { error: 'Could not reach your computer, so nothing was sent to Hevy. Check that Apex Velo Lab is running there.' });
    }
  }

  async coach(input, signal) {
    const prompt = typeof input.prompt === 'string' ? input.prompt : '';
    if (!prompt.trim() || prompt.length > 100000) return reply(400, { error: 'A prompt of 1-100000 characters is required.' });
    const { provider, model, effort, p, key } = this._engine(input, await this.keys(), await this.localSettings());
    const proxied = await this._tryHostCall('/api/coach', input, key, p, signal, provider);
    if (proxied) return proxied;
    if (!key) return this._noKey(p, provider);
    let out;
    try {
      out = provider === 'gemini' ? await this.callGemini(this.build.buildGeminiRequest(prompt, model, effort), model, key, signal)
        : provider === 'openai' ? await this.callOpenAi(this.build.buildOpenAiCoachRequest(prompt, model, effort), key, signal)
          : provider === 'local' ? await this.callLocal(this.build.buildLocalCoachRequest(prompt, model), key, signal)
            : await this.callClaude(this.build.buildClaudeRequest(prompt, model, effort), key, signal);
    } catch (e) { return this._failed(e, p, provider); }
    if (out.error) return reply(502, { error: out.error, upstreamStatus: out.upstreamStatus });
    const shownEffort = this.MODELS[model].adaptive ? effort : null;
    return reply(200, { text: out.text, thinking: out.thinking, provider, model: out.model, effort: shownEffort, stopReason: out.stopReason, usage: out.usage });
  }

  async ask(input, signal) {
    const v = validateAsk(input);
    if (v.error) return reply(400, { error: v.error });
    const { provider, model, effort, p, key } = this._engine(input, await this.keys(), await this.localSettings());
    const proxied = await this._tryHostCall('/api/ask', input, key, p, signal, provider);
    if (proxied) return proxied;
    if (!key) return this._noKey(p, provider);
    let out;
    try {
      if (provider === 'gemini') out = await this.callGemini(this.build.buildGeminiAskRequest(v.messages, v.context, effort, model), model, key, signal);
      else if (provider === 'openai') out = await this.callOpenAi(this.build.buildOpenAiAskRequest(v.messages, v.context, model, effort), key, signal);
      else if (provider === 'local') out = await this.callLocal(this.build.buildLocalAskRequest(v.messages, v.context, model), key, signal);
      else {
        out = await this.callClaude(this.build.buildClaudeAskRequest(v.messages, v.context, model, effort), key, signal);
        // An account that does not accept the fallback option gets the same question without it.
        if (out.error && out.upstreamStatus === 400 && /fallback/i.test(out.log || '')) out = await this.callClaude(this.build.buildClaudeAskRequest(v.messages, v.context, model, effort, false), key, signal);
      }
    } catch (e) { return this._failed(e, p, provider); }
    if (out.error) return reply(502, { error: out.error, upstreamStatus: out.upstreamStatus });
    const refused = out.stopReason === 'refusal' && !out.text.trim();
    const text = refused ? 'I can\'t answer that one. Try asking it another way, or about a specific part of your training.' : out.text;
    return reply(200, { text, refused, provider, model: out.model, effort: this.MODELS[model].adaptive ? effort : null, stopReason: out.stopReason, usage: out.usage });
  }

  /** Answers one AI request: { status, body } or null when the path is not an AI route. Rejects when `signal` aborts. */
  async route(pathname, method, query, bodyText, signal) {
    if (pathname === '/api/coach/status') {
      if (method !== 'GET') return reply(405, { error: 'Method not allowed' });
      return reply(200, await raceSignal(this.status(query.get('refresh') === '1'), signal));
    }
    if (pathname !== '/api/coach' && pathname !== '/api/ask') return null;
    if (method !== 'POST') return reply(405, { error: 'Method not allowed' });
    let input;
    try { input = JSON.parse(bodyText || '{}'); } catch (e) { return reply(400, { error: 'Invalid JSON.' }); }
    if (!input || typeof input !== 'object') return reply(400, { error: 'Invalid JSON.' });
    return pathname === '/api/ask' ? this.ask(input, signal) : this.coach(input, signal);
  }
}
