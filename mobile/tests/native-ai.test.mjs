// Unit tests for the Android AI engine (mobile/src/native-ai.js): same requests as server.js, keys in prefs, abort.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { NativeAi, builders, BUILTIN_MODELS, validateAsk, prettyOpenAiName, openAiChat, ASK_SYSTEM_PROMPT, parseLocal, localTimeoutSec } from '../src/native-ai.js';

const require = createRequire(import.meta.url);
const server = require('../../server.js');

const KEY = 'sk-ant-api03-' + 'x'.repeat(40);
const memPrefs = () => { const m = new Map(); return { m, get: async (k) => (m.has(k) ? m.get(k) : null), set: async (k, v) => { m.set(k, v); }, remove: async (k) => { m.delete(k); } }; };

/** Scripted CapacitorHttp: handler(opts) -> { status, data }; every request is logged. */
function fakeHttp(handler) {
  const log = [];
  return { log, async request(opts) { log.push(opts); const r = await handler(opts); return { headers: {}, ...r }; } };
}
const claudeOk = (text, extra = {}) => ({ status: 200, data: { model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: 'hmm' }, { type: 'text', text }], usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 3 }, ...extra } });

test('request bodies are identical to server.js for every provider and model', () => {
  const b = builders(Object.fromEntries(Object.entries(BUILTIN_MODELS).map(([id, m]) => [id, { ...m }])));
  const messages = [{ role: 'user', content: 'How was my week?' }, { role: 'assistant', content: 'Good.' }, { role: 'user', content: 'And sleep?' }];
  for (const model of Object.keys(BUILTIN_MODELS)) {
    for (const effort of ['low', 'high']) {
      assert.deepEqual(b.buildClaudeRequest('PROMPT', model, effort), server.buildClaudeRequest('PROMPT', model, effort), `coach claude ${model}`);
      assert.deepEqual(b.buildGeminiRequest('PROMPT', model, effort), server.buildGeminiRequest('PROMPT', model, effort), `coach gemini ${model}`);
      assert.deepEqual(b.buildOpenAiCoachRequest('PROMPT', model, effort), server.buildOpenAiCoachRequest('PROMPT', model, effort), `coach openai ${model}`);
      for (const ctx of ['DATA', '']) {
        assert.deepEqual(b.buildClaudeAskRequest(messages, ctx, model, effort), server.buildClaudeAskRequest(messages, ctx, model, effort), `ask claude ${model}`);
        assert.deepEqual(b.buildClaudeAskRequest(messages, ctx, model, effort, false), server.buildClaudeAskRequest(messages, ctx, model, effort, false));
        assert.deepEqual(b.buildGeminiAskRequest(messages, ctx, effort, model), server.buildGeminiAskRequest(messages, ctx, effort, model), `ask gemini ${model}`);
        assert.deepEqual(b.buildOpenAiAskRequest(messages, ctx, model, effort), server.buildOpenAiAskRequest(messages, ctx, model, effort), `ask openai ${model}`);
      }
    }
  }
  assert.equal(ASK_SYSTEM_PROMPT, server.ASK_SYSTEM_PROMPT);
  for (const model of ['local:qwen3:30b', 'local:org/model-Q4_K_M']) {
    for (const prompt of ['PROMPT', 'Build it.\nReturn ONLY JSON matching: {}', 'ANSWER with only this JSON: {}']) {
      assert.deepEqual(b.buildLocalCoachRequest(prompt, model), server.buildLocalCoachRequest(prompt, model), `coach local ${model} ${prompt}`);
    }
    for (const ctx of ['DATA', '']) assert.deepEqual(b.buildLocalAskRequest(messages, ctx, model), server.buildLocalAskRequest(messages, ctx, model), `ask local ${model}`);
  }
});

test('local model replies are read the same way as server.js', () => {
  const cases = [
    [200, { choices: [{ finish_reason: 'stop', message: { content: '<think>Hm.</think>\nHi', reasoning_content: 'R' } }], usage: { prompt_tokens: 5, completion_tokens: 2 } }],
    [200, { choices: [{ finish_reason: 'length', message: { content: [{ type: 'text', text: 'A' }], reasoning: 'R2' } }] }],
    [200, { choices: [] }],
    [500, { error: 'boom' }],
    [429, { detail: 'Too many requests' }]
  ];
  for (const [status, data] of cases) {
    const phone = parseLocal(status, data, 'local:m'), pc = server.parseLocal(status, data, 'local:m');
    // Same reply; error hints name the phone's settings instead of .env.
    if (pc.error) assert.equal(phone.error.split('.')[0], pc.error.split('.')[0]);
    else { delete pc.message; assert.deepEqual(phone, pc); }
  }
  assert.match(parseLocal(401, {}, 'local:m').error, /API key in You > Connections > AI coach/);
  assert.match(parseLocal(404, {}, 'local:m').error, /URL .* in You > Connections > AI coach/);
  for (const v of ['', 'x', '5', '900', '99999']) assert.equal(localTimeoutSec(v), server.localTimeoutSec(v), v);
});

test('model list, validation and name helpers match server.js', () => {
  // server.js reads the repo's .env, which may set up a local model: compare the built-in cloud models.
  const cloud = Object.fromEntries(Object.entries(server.MODELS).filter(([, m]) => m.provider !== 'local'));
  for (const [id, m] of Object.entries(cloud)) assert.deepEqual(BUILTIN_MODELS[id], m, id);
  assert.deepEqual(Object.keys(BUILTIN_MODELS).sort(), Object.keys(cloud).sort());
  for (const id of ['gpt-6.1-sol', 'o4-mini', 'chatgpt-4o-latest', 'gpt-4', 'gpt-5-2025-08-07', 'gpt-6-audio']) {
    assert.equal(openAiChat(id), server.openAiChat(id), id);
    assert.equal(prettyOpenAiName(id), server.prettyOpenAiName(id), id);
  }
  const cases = [
    { messages: [] }, { messages: [{ role: 'assistant', content: 'x' }] }, { messages: [{ role: 'user', content: 'q' }], context: 'c' },
    { messages: [{ role: 'user', content: 'q' }, { role: 'assistant', content: 'a' }] }, { messages: [{ role: 'user', content: 'q' }], context: 'x'.repeat(150001) },
    { messages: [{ role: 'user', content: '  ' }] }, { messages: 'nope' }
  ];
  for (const c of cases) assert.deepEqual(validateAsk(c), server.validateAsk(c));
});

test('keys: stored in prefs only, checked, and reported by status', async () => {
  const prefs = memPrefs();
  const ai = new NativeAi({ http: fakeHttp(() => ({ status: 500, data: {} })), prefs });
  let st = await ai.status();
  assert.equal(st.configured, false);
  assert.equal(st.providers.claude.configured, false);
  await assert.rejects(ai.setKey('claude', 'short'), /paste the whole key/);
  await assert.rejects(ai.setKey('claude', 'AIza' + 'y'.repeat(30)), /starts with sk-ant-/);
  await ai.setKey('claude', `  ${KEY}  `);
  assert.equal(JSON.parse(prefs.m.get('ai_keys')).claude, KEY);
  st = await ai.status();
  assert.equal(st.provider, 'claude');
  assert.equal(st.configured, true);
  assert.equal(st.model, 'claude-opus-5-5');
  assert.ok(st.models.some((m) => m.id === 'claude-haiku-4-5-20251001' && m.effort === false));
  await ai.setKey('claude', '');
  await ai.setKey('gemini', 'AIza' + 'y'.repeat(30));
  st = await ai.status();
  assert.equal(st.provider, 'gemini');
  assert.equal(st.providers.claude.configured, false);
});

test('coach: calls Claude with the key and returns the server reply shape', async () => {
  const http = fakeHttp(() => claudeOk('{"workout":{}}'));
  const ai = new NativeAi({ http, prefs: memPrefs() });
  const none = await ai.route('/api/coach', 'POST', new URLSearchParams(), JSON.stringify({ prompt: 'Build me a session' }));
  assert.equal(none.status, 503);
  assert.match(none.body.error, /You > Connections > AI coach/);
  assert.equal(http.log.length, 0);

  await ai.setKey('claude', KEY);
  const r = await ai.route('/api/coach', 'POST', new URLSearchParams(), JSON.stringify({ prompt: 'Build me a session', provider: 'claude', model: 'claude-sonnet-5-5', effort: 'medium' }));
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { text: '{"workout":{}}', thinking: 'hmm', provider: 'claude', model: 'claude-opus-5-5', effort: 'medium', stopReason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 3 } });
  const call = http.log.at(-1);
  assert.equal(call.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(call.method, 'POST');
  assert.equal(call.headers['x-api-key'], KEY);
  assert.equal(call.headers['anthropic-version'], '2023-06-01');
  assert.deepEqual(call.data, server.buildClaudeRequest('Build me a session', 'claude-sonnet-5-5', 'medium'));
  assert.equal((await ai.route('/api/coach', 'POST', new URLSearchParams(), '{"prompt":""}')).status, 400);
  assert.equal((await ai.route('/api/coach', 'GET', new URLSearchParams(), '')).status, 405);
  assert.equal(await ai.route('/api/strava/status', 'GET', new URLSearchParams(), ''), null);
});

test('ask: Opus uses the fallback beta, and retries without it when the account refuses', async () => {
  let n = 0;
  const http = fakeHttp((o) => (++n === 1 ? { status: 400, data: { error: { message: 'fallbacks: not enabled for this account' } } } : claudeOk('**12 rides**')));
  const ai = new NativeAi({ http, prefs: memPrefs() });
  await ai.setKey('claude', KEY);
  const body = { messages: [{ role: 'user', content: 'How many rides?' }], context: 'RIDES: 12', model: 'claude-opus-5-5', effort: 'low' };
  const r = await ai.route('/api/ask', 'POST', new URLSearchParams(), JSON.stringify(body));
  assert.equal(r.status, 200);
  assert.equal(r.body.text, '**12 rides**');
  assert.equal(r.body.refused, false);
  assert.equal(http.log[0].headers['anthropic-beta'], 'server-side-fallback-2026-07-01');
  assert.equal(http.log[0].data.fallbacks, 'default');
  assert.equal(http.log[1].headers['anthropic-beta'], undefined);
  assert.equal(http.log[1].data.fallbacks, undefined);
  assert.equal(http.log[1].data.system[1].text, 'TRAINING DATA\nRIDES: 12');
});

test('ask: a refusal and API errors come back as the server reports them', async () => {
  let next = { status: 200, data: { model: 'claude-opus-5-5', stop_reason: 'refusal', content: [], usage: {} } };
  const ai = new NativeAi({ http: fakeHttp(() => next), prefs: memPrefs() });
  await ai.setKey('claude', KEY);
  const ask = () => ai.route('/api/ask', 'POST', new URLSearchParams(), JSON.stringify({ messages: [{ role: 'user', content: 'q' }] }));
  let r = await ask();
  assert.equal(r.body.refused, true);
  assert.match(r.body.text, /can't answer that one/);
  next = { status: 401, data: { error: { message: 'invalid x-api-key' } } };
  r = await ask();
  assert.equal(r.status, 502);
  assert.equal(r.body.error, 'Claude API error 401: invalid x-api-key');
  assert.equal(r.body.upstreamStatus, 401);
  ai.http = { request: async () => { throw new Error('Unable to resolve host'); } };
  r = await ask();
  assert.equal(r.status, 502);
  assert.match(r.body.error, /Could not reach the Claude API \(Unable to resolve host\)/);
  assert.equal((await ai.route('/api/ask', 'POST', new URLSearchParams(), JSON.stringify({ messages: [] }))).status, 400);
});

test('Gemini and ChatGPT: right endpoint, key header and parsed reply; OpenAI retries without the summary', async () => {
  const http = fakeHttp((o) => {
    if (o.url.includes('generativelanguage')) return { status: 200, data: { modelVersion: 'gemini-3.8-flash', candidates: [{ finishReason: 'STOP', content: { parts: [{ thought: true, text: 'think' }, { text: 'Gemini says hi' }] } }], usageMetadata: { promptTokenCount: 4, candidatesTokenCount: 2, thoughtsTokenCount: 1 } } };
    if (o.data.reasoning && o.data.reasoning.summary) return { status: 400, data: { error: { message: 'Your organization must be verified to generate reasoning summaries' } } };
    return { status: 200, data: { model: 'gpt-6.1-sol', status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'GPT says hi' }] }], usage: { input_tokens: 3, output_tokens: 2 } } };
  });
  const ai = new NativeAi({ http, prefs: memPrefs() });
  await ai.setKey('gemini', 'AIza' + 'g'.repeat(30));
  await ai.setKey('openai', 'sk-proj-' + 'o'.repeat(30));
  const q = { messages: [{ role: 'user', content: 'Hi' }], context: '' };
  let r = await ai.route('/api/ask', 'POST', new URLSearchParams(), JSON.stringify({ ...q, model: 'gemini-3.8-flash' }));
  assert.equal(r.body.text, 'Gemini says hi');
  assert.equal(r.body.provider, 'gemini');
  assert.equal(http.log.at(-1).url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent');
  assert.equal(http.log.at(-1).headers['x-goog-api-key'], 'AIza' + 'g'.repeat(30));
  r = await ai.route('/api/coach', 'POST', new URLSearchParams(), JSON.stringify({ prompt: 'p', provider: 'openai' }));
  assert.equal(r.status, 200);
  assert.equal(r.body.text, 'GPT says hi');
  assert.equal(r.body.model, 'gpt-6.1-sol');
  assert.equal(http.log.at(-1).url, 'https://api.openai.com/v1/responses');
  assert.equal(http.log.at(-1).headers.Authorization, 'Bearer sk-proj-' + 'o'.repeat(30));
  assert.deepEqual(http.log.at(-1).data.reasoning, { effort: 'low' });
});

test('the app can cancel a request (Stop, or its own timeout)', async () => {
  const ai = new NativeAi({ http: { request: () => new Promise(() => {}) }, prefs: memPrefs() });
  await ai.setKey('claude', KEY);
  const ac = new AbortController();
  const p = ai.route('/api/ask', 'POST', new URLSearchParams(), JSON.stringify({ messages: [{ role: 'user', content: 'q' }] }), ac.signal);
  setTimeout(() => ac.abort('stop'), 10);
  await assert.rejects(p, (e) => e.name === 'AbortError');
  assert.equal(ac.signal.reason, 'stop');
});

test('Re-check keys reads the live model list; a failing provider keeps the built-in list', async () => {
  const http = fakeHttp((o) => {
    if (o.url.startsWith('https://api.anthropic.com/v1/models')) return { status: 200, data: { data: [{ id: 'claude-opus-5-6', display_name: 'Claude Opus 5.6' }, { id: 'claude-2.1', display_name: 'old' }] } };
    return { status: 403, data: { error: { message: 'API key not valid' } } };
  });
  const ai = new NativeAi({ http, prefs: memPrefs() });
  await ai.setKey('claude', KEY);
  await ai.setKey('gemini', 'AIza' + 'g'.repeat(30));
  const r = await ai.route('/api/coach/status', 'GET', new URLSearchParams('refresh=1'), '');
  const ids = r.body.models.map((m) => m.id);
  assert.ok(ids.includes('claude-opus-5-6'));
  assert.ok(ids.includes('claude-opus-5-5'), 'the default model stays selectable');
  assert.ok(!ids.includes('claude-2.1'));
  assert.ok(!ids.includes('claude-sonnet-5-5'), 'the live list replaces the built-in one');
  assert.ok(ids.includes('gemini-3.8-flash'));
  assert.equal(r.body.catalog.claude.source, 'live');
  assert.deepEqual(r.body.catalog.gemini, { source: 'built-in', error: 'API key not valid' });
  assert.equal(r.body.catalog.openai.source, 'built-in');
  // A coach request with the new live model goes to Claude with that model.
  http.log.length = 0;
  ai.http = fakeHttp(() => claudeOk('ok'));
  const c = await ai.route('/api/coach', 'POST', new URLSearchParams(), JSON.stringify({ prompt: 'p', model: 'claude-opus-5-6' }));
  assert.equal(c.status, 200);
  assert.equal(ai.http.log[0].data.model, 'claude-opus-5-6');
  assert.deepEqual(ai.http.log[0].data.output_config, { effort: 'low' });
});

test('host AI proxy uses Home Server .env keys when reachable and falls back to local key when offline', async () => {
  let hostMode = 'ok';
  const http = fakeHttp((o) => {
    if (o.url.startsWith('https://mac-mini.tailnet.ts.net/')) {
      assert.equal(o.headers.Authorization, 'Bearer tok123');
      if (hostMode === 'down') throw new Error('ECONNREFUSED');
      if (hostMode === 'unauth') return { status: 401, data: { error: 'Unauthorized' } };
      if (o.url.includes('/api/coach/status')) {
        return {
          status: 200,
          data: {
            configured: true,
            provider: 'gemini',
            model: 'gemini-3.8-flash',
            effort: 'low',
            providers: { claude: { label: 'Claude', configured: false }, gemini: { label: 'Gemini', configured: true }, openai: { label: 'ChatGPT', configured: false } },
            models: [{ id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', provider: 'gemini', effort: true }],
            catalog: { gemini: { source: 'live', count: 1 } }
          }
        };
      }
      return { status: 200, data: { text: 'Answer via Home Server', refused: false, provider: 'gemini', model: 'gemini-3.8-flash', effort: 'low' } };
    }
    if (o.url.startsWith('https://api.anthropic.com/v1/messages')) return claudeOk('Answer via local key');
    return { status: 500, data: {} };
  });

  const ai = new NativeAi({
    http,
    prefs: memPrefs(),
    host: { getConfig: async () => ({ url: 'https://mac-mini.tailnet.ts.net', token: 'tok123', useHostAi: true }) }
  });

  const st = await ai.status();
  assert.equal(st.viaHost, true);
  assert.equal(st.hostReachable, true);
  assert.equal(st.configured, true);
  assert.equal(st.providers.gemini.configured, true);

  const viaHost = await ai.route('/api/ask', 'POST', new URLSearchParams(), JSON.stringify({ messages: [{ role: 'user', content: 'How is my CTL?' }] }));
  assert.equal(viaHost.status, 200);
  assert.equal(viaHost.body.text, 'Answer via Home Server');

  // Host offline + local Claude key -> falls back cleanly to direct call
  await ai.setKey('claude', KEY);
  hostMode = 'down';
  const fallback = await ai.route('/api/ask', 'POST', new URLSearchParams(), JSON.stringify({ messages: [{ role: 'user', content: 'How is my CTL?' }], provider: 'claude' }));
  assert.equal(fallback.status, 200);
  assert.equal(fallback.body.text, 'Answer via local key');

  // Host auth error without local key -> clear re-pair message
  await ai.setKey('claude', '');
  hostMode = 'unauth';
  const bad = await ai.route('/api/ask', 'POST', new URLSearchParams(), JSON.stringify({ messages: [{ role: 'user', content: 'How is my CTL?' }] }));
  assert.equal(bad.status, 401);
  assert.match(bad.body.error, /Re-pair/i);
});

const LOCAL_URL = 'https://webui.tailnet.ts.net/api';
/** The local server's model list at LOCAL_URL/models, in front of another handler. */
const withModels = (ids, handler) => (o) => (o.url === `${LOCAL_URL}/models` ? { status: 200, data: { data: ids.map((id) => ({ id })) } } : handler(o));
const localOk = (content, extra = {}) => ({ status: 200, data: { model: 'qwen3:30b', choices: [{ finish_reason: 'stop', message: { role: 'assistant', content, ...extra } }], usage: { prompt_tokens: 40, completion_tokens: 8 } } });

test('local model settings: https only, the model is from the server list, blank key and timeout keep the saved ones', async () => {
  const prefs = memPrefs();
  const ai = new NativeAi({ http: fakeHttp(withModels(['qwen3:30b', 'qwen3:8b'], () => ({ status: 500, data: {} }))), prefs });
  let st = await ai.status();
  assert.equal(st.providers.local.configured, false);
  assert.equal(st.providers.local.model, '');
  assert.equal(st.providers.local.timeoutSec, 600);
  await assert.rejects(ai.setLocal({ baseUrl: 'http://192.168.1.10:3000/api', model: 'm' }), /must start with https:\/\//);
  await assert.rejects(ai.setLocal({ baseUrl: 'webui/api', model: 'm' }), /must start with https:\/\//);
  await assert.rejects(ai.setLocal({ baseUrl: LOCAL_URL, model: 'm', timeoutSec: 10 }), /30 and 3600/);
  await assert.rejects(ai.setLocal({ baseUrl: LOCAL_URL, model: 'm', timeoutSec: 'soon' }), /30 and 3600/);
  await ai.setLocal({ baseUrl: `${LOCAL_URL}/`, model: ' local:qwen3:30b ', apiKey: ' sk-owui-1 ', timeoutSec: '900' });
  assert.deepEqual(JSON.parse(prefs.m.get('ai_local')), { baseUrl: LOCAL_URL, model: 'qwen3:30b', apiKey: 'sk-owui-1', timeoutSec: 900 });
  assert.equal(prefs.m.get('ai_keys'), undefined, 'not mixed into the cloud keys');
  await ai.setLocal({ baseUrl: LOCAL_URL, model: 'qwen3:8b', apiKey: '', timeoutSec: '' });
  assert.deepEqual(JSON.parse(prefs.m.get('ai_local')), { baseUrl: LOCAL_URL, model: 'qwen3:8b', apiKey: 'sk-owui-1', timeoutSec: 900 });
  st = await ai.status();
  assert.equal(st.provider, 'local', 'the only provider set up becomes the default');
  assert.equal(st.configured, true);
  assert.equal(st.model, 'local:qwen3:8b');
  assert.deepEqual(st.providers.local, { label: 'Local model', configured: true, model: 'local:qwen3:8b', timeoutSec: 900 });
  assert.equal(st.providers.claude.timeoutSec, 180);
  assert.ok(st.models.some((m) => m.id === 'local:qwen3:8b' && m.provider === 'local' && m.effort === false));
  await ai.removeLocal();
  assert.equal(prefs.m.has('ai_local'), false);
  assert.equal((await ai.status()).providers.local.configured, false);
  assert.ok(!(await ai.status()).models.some((m) => m.provider === 'local'));
});

test('local model settings: Save reads the server list; a refused key or URL saves nothing; the model is picked from the list', async () => {
  const MODELS = [{ id: 'Qwen3.8-27B-UD-Q4_K_XL', name: 'Qwen3.8 27B (Q4, 224K)' }, { id: 'Qwen3.8-27B-UD-Q5_K_XL', name: 'Qwen3.8 27B (Q5 168K)' }, { id: 'Qwen3-Embedding-0.6B' }];
  let up = true;
  const http = fakeHttp((o) => {
    if (!up) throw new Error('Unable to resolve host');
    if (o.headers.Authorization !== 'Bearer sk-owui-1') return { status: 401, data: { detail: 'Not authenticated' } };
    if (o.url === `${LOCAL_URL}/models`) return { status: 200, data: { data: MODELS } };
    return { status: 404, data: { detail: 'Not Found' } };
  });
  const prefs = memPrefs();
  const ai = new NativeAi({ http, prefs });
  const saved = () => JSON.parse(prefs.m.get('ai_local'));
  // A wrong key is refused by the server: nothing is saved, and the message says to check the key.
  await assert.rejects(ai.setLocal({ baseUrl: LOCAL_URL, apiKey: 'sk-owui-old' }), /refused the model list \(Not authenticated, HTTP 401\)\. Nothing was saved\. Check the API key/);
  assert.equal(prefs.m.has('ai_local'), false);
  // The right key: the server's first chat model, and the whole list is ready to pick from at once.
  assert.deepEqual(await ai.setLocal({ baseUrl: LOCAL_URL, apiKey: 'sk-owui-1' }), { model: 'Qwen3.8-27B-UD-Q4_K_XL', label: 'Qwen3.8 27B (Q4, 224K)', count: 2, warning: '' });
  assert.equal(http.log.at(-1).url, `${LOCAL_URL}/models`);
  const st = await ai.status();
  assert.equal(st.catalog.local.source, 'live');
  assert.deepEqual(st.models.filter((m) => m.provider === 'local').map((m) => m.id), ['local:Qwen3.8-27B-UD-Q4_K_XL', 'local:Qwen3.8-27B-UD-Q5_K_XL']);
  // Picking another from the list needs no network; Save then keeps it while the server still has it.
  const calls = http.log.length;
  await ai.setLocalModel('local:Qwen3.8-27B-UD-Q5_K_XL');
  assert.equal(http.log.length, calls);
  assert.equal(saved().model, 'Qwen3.8-27B-UD-Q5_K_XL');
  assert.equal((await ai.setLocal({ baseUrl: LOCAL_URL, timeoutSec: 900 })).model, 'Qwen3.8-27B-UD-Q5_K_XL');
  // A model the server no longer has falls back to its first.
  assert.equal((await ai.setLocal({ baseUrl: LOCAL_URL, model: 'gone-model' })).model, 'Qwen3.8-27B-UD-Q4_K_XL');
  // A wrong URL is refused too.
  await assert.rejects(ai.setLocal({ baseUrl: 'https://webui.tailnet.ts.net/wrong' }), /Not Found, HTTP 404\)\. Nothing was saved\. Check the URL/);
  assert.equal(saved().baseUrl, LOCAL_URL);
  // Unreachable: the same server keeps its model and saves the rest with a warning; a new one cannot be saved.
  up = false;
  const r = await ai.setLocal({ baseUrl: LOCAL_URL, timeoutSec: 1200 });
  assert.deepEqual([r.model, saved().timeoutSec], ['Qwen3.8-27B-UD-Q4_K_XL', 1200]);
  assert.match(r.warning, /could not be reached \(Unable to resolve host\)/);
  await assert.rejects(ai.setLocal({ baseUrl: 'https://new.example.com/api' }), /Could not reach https:\/\/new\.example\.com\/api\/models .* Nothing was saved\./);
});

test('local model: calls the server from the phone with its key and its own timeout', async () => {
  const http = fakeHttp((o) => {
    if (o.url === `${LOCAL_URL}/models`) return { status: 200, data: { data: [{ id: 'qwen3:8b', name: 'Qwen3 8B' }, { id: 'nomic-embed-text' }, { id: 'gpt-oss-20b' }] } };
    if (o.data.response_format) return localOk('{"workout":{}}', { reasoning_content: 'Planning.' });
    return localOk('<think>Looking.</think>Local answer.');
  });
  const ai = new NativeAi({ http, prefs: memPrefs() });
  const none = await ai.route('/api/coach', 'POST', new URLSearchParams(), JSON.stringify({ prompt: 'p', provider: 'local' }));
  assert.equal(none.status, 503);
  assert.match(none.body.error, /No local model set up/);
  await ai.setLocal({ baseUrl: LOCAL_URL, model: 'qwen3:8b', apiKey: 'sk-owui-1', timeoutSec: 900 });

  let r = await ai.route('/api/coach', 'POST', new URLSearchParams(), JSON.stringify({ prompt: 'Build it.\nReturn ONLY JSON matching: {}', provider: 'local', effort: 'high' }));
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { text: '{"workout":{}}', thinking: 'Planning.', provider: 'local', model: 'local:qwen3:8b', effort: null, stopReason: 'end_turn', usage: { input_tokens: 40, output_tokens: 8, cache_read_input_tokens: 0 } });
  let call = http.log.at(-1);
  assert.equal(call.url, `${LOCAL_URL}/chat/completions`);
  assert.equal(call.headers.Authorization, 'Bearer sk-owui-1');
  assert.equal(call.readTimeout, 900000);
  assert.deepEqual(call.data, server.buildLocalCoachRequest('Build it.\nReturn ONLY JSON matching: {}', 'local:qwen3:8b'));

  const msgs = [{ role: 'user', content: 'How was my week?' }];
  r = await ai.route('/api/ask', 'POST', new URLSearchParams(), JSON.stringify({ messages: msgs, context: 'DATA', model: 'local:qwen3:8b' }));
  assert.equal(r.body.text, 'Local answer.');
  assert.equal(r.body.refused, false);
  assert.deepEqual(http.log.at(-1).data, server.buildLocalAskRequest(msgs, 'DATA', 'local:qwen3:8b'));

  // The model list: prefixed, without embedding models, sent with the key.
  const st = await ai.route('/api/coach/status', 'GET', new URLSearchParams('refresh=1'), '');
  assert.deepEqual(st.body.models.filter((m) => m.provider === 'local').map((m) => `${m.id}=${m.label}`), ['local:qwen3:8b=Qwen3 8B', 'local:gpt-oss-20b=gpt-oss-20b']);
  assert.equal(st.body.catalog.local.source, 'live');
  assert.equal(http.log.find((o) => o.url === `${LOCAL_URL}/models`).headers.Authorization, 'Bearer sk-owui-1');
  // A local model named like a cloud one still goes to the local server.
  r = await ai.route('/api/coach', 'POST', new URLSearchParams(), JSON.stringify({ prompt: 'p', model: 'local:gpt-oss-20b' }));
  assert.equal(r.body.provider, 'local');
  assert.equal(http.log.at(-1).data.model, 'gpt-oss-20b');
});

test('local model: retries without JSON mode, explains errors and an unreachable server', async () => {
  let mode = 'rejectJson';
  const http = fakeHttp(withModels(['m'], (o) => {
    if (mode === 'down') throw new Error('Unable to resolve host');
    if (mode === 'missing') return { status: 404, data: { detail: 'Model not found' } };
    if (o.data.response_format) return { status: 400, data: { error: { message: 'response_format is not supported' } } };
    return localOk('{}');
  }));
  const ai = new NativeAi({ http, prefs: memPrefs() });
  await ai.setLocal({ baseUrl: LOCAL_URL, model: 'm' });
  http.log.length = 0; // Save read the model list
  const coach = () => ai.route('/api/coach', 'POST', new URLSearchParams(), JSON.stringify({ prompt: 'Return ONLY JSON: {}', provider: 'local' }));
  let r = await coach();
  assert.equal(r.status, 200);
  assert.equal(http.log.length, 2);
  assert.ok(http.log[0].data.response_format && !('response_format' in http.log[1].data));
  assert.equal(http.log[0].headers.Authorization, undefined, 'no key, no Authorization header');
  mode = 'missing';
  r = await coach();
  assert.equal(r.status, 502);
  assert.match(r.body.error, /^Local model error 404: Model not found\. Check the local model URL/);
  mode = 'down';
  r = await coach();
  assert.equal(r.status, 502);
  assert.match(r.body.error, /Could not reach your local model server \(Unable to resolve host\)/);
});

test('local model through the Home Server: its timeout counts there, and the phone falls back to its own settings', async () => {
  let hostLocal = true;
  const http = fakeHttp((o) => {
    if (o.url.startsWith('https://mac-mini.tailnet.ts.net/')) {
      if (o.url.includes('/api/coach/status')) {
        return { status: 200, data: {
          configured: true, provider: 'local', model: 'local:big-model', effort: 'low',
          providers: { claude: { label: 'Claude', configured: false, timeoutSec: 180 }, local: { label: 'Local model', configured: hostLocal, model: hostLocal ? 'local:big-model' : '', timeoutSec: 1200 } },
          models: hostLocal ? [{ id: 'local:big-model', label: 'Big Model', provider: 'local', effort: false }] : []
        } };
      }
      if (!hostLocal) return { status: 503, data: { error: 'No local model set up.' } };
      return { status: 200, data: { text: 'Answer via Home Server', provider: 'local', model: 'local:big-model', effort: null } };
    }
    if (o.url === `${LOCAL_URL}/models`) return { status: 200, data: { data: [{ id: 'small' }] } };
    if (o.url.startsWith(LOCAL_URL)) return localOk('Answer from the phone');
    return { status: 500, data: {} };
  });
  const ai = new NativeAi({ http, prefs: memPrefs(), host: { getConfig: async () => ({ url: 'https://mac-mini.tailnet.ts.net', token: 'tok123', useHostAi: true }) } });
  await ai.setLocal({ baseUrl: LOCAL_URL, model: 'small', timeoutSec: 120 });

  let st = await ai.status();
  assert.equal(ai.hostConfigured.local, true);
  assert.equal(st.providers.local.timeoutSec, 1200, 'the page waits as long as the Home Server does');
  assert.equal(st.providers.local.model, 'local:big-model');
  let r = await ai.route('/api/ask', 'POST', new URLSearchParams(), JSON.stringify({ messages: [{ role: 'user', content: 'q' }], provider: 'local' }));
  assert.equal(r.body.text, 'Answer via Home Server');
  const proxied = http.log.at(-1);
  assert.equal(proxied.url, 'https://mac-mini.tailnet.ts.net/api/ask');
  assert.equal(proxied.readTimeout, 1210000, 'Home Server timeout plus a margin, not the phone setting');

  // The Home Server has no local model: the phone uses its own, with its own timeout.
  hostLocal = false;
  st = await ai.status();
  assert.equal(ai.hostConfigured.local, undefined);
  assert.equal(st.providers.local.timeoutSec, 120);
  r = await ai.route('/api/ask', 'POST', new URLSearchParams(), JSON.stringify({ messages: [{ role: 'user', content: 'q' }], provider: 'local' }));
  assert.equal(r.body.text, 'Answer from the phone');
  assert.equal(http.log.at(-1).url, `${LOCAL_URL}/chat/completions`);
  assert.equal(http.log.at(-1).readTimeout, 120000);
});

test('Send to Hevy goes through the paired computer, also with its AI switched off', async () => {
  const http = fakeHttp((o) => (/exercises$/.test(o.url) ? { status: 200, data: { exercises: [] } } : { status: 400, data: { error: 'Hevy is not set up yet.' } }));
  let cfg = null;
  const ai = new NativeAi({ http, prefs: memPrefs(), host: { getConfig: async () => null, hostConfig: async () => cfg } });
  let r = await ai.hevy('/api/hevy/exercises', 'GET');
  assert.equal(r.status, 503);
  assert.match(r.body.error, /Pair it in/);
  assert.equal(await ai.hevy('/api/hevy/workouts', 'GET'), null, 'reading workouts stays on the PC');
  cfg = { url: 'https://mac-mini.tailnet.ts.net', token: 'tok123' };
  assert.deepEqual((await ai.hevy('/api/hevy/exercises', 'GET')).body, { exercises: [] });
  assert.equal(http.log[0].headers.Authorization, 'Bearer tok123');
  assert.equal((await ai.hevy('/api/hevy/routines', 'GET')).status, 400, 'the coach may read the routines');
  r = await ai.hevy('/api/hevy/routine', 'POST', { title: 'Apex: x' });
  assert.deepEqual([r.status, r.body.error, http.log[2].data], [400, 'Hevy is not set up yet.', { title: 'Apex: x' }]);
  ai.http = { request: async () => { throw new Error('ECONNREFUSED'); } };
  assert.match((await ai.hevy('/api/hevy/exercises', 'GET')).body.error, /Could not reach your computer/);
});
