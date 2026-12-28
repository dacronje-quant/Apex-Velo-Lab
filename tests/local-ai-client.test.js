// The page side of the local model provider (js/velo-ai-coach.js): naming, effort, status and how long it waits.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function load(fetchImpl) {
  const values = new Map();
  const ctx = vm.createContext({
    window: {}, fetch: fetchImpl, AbortController, setTimeout, clearTimeout,
    localStorage: { getItem: k => values.get(k) || null, setItem: (k, v) => values.set(k, v), removeItem: k => values.delete(k) }
  });
  vm.runInContext(fs.readFileSync('js/velo-ai-coach.js', 'utf8'), ctx);
  return ctx.window.VeloAiCoach;
}

const STATUS = {
  provider: 'claude', configured: true, model: 'claude-opus-5-5', effort: 'low', efforts: ['low', 'medium', 'high'],
  providers: {
    claude: { label: 'Claude', configured: true, model: 'claude-opus-5-5', timeoutSec: 180 },
    gemini: { label: 'Gemini', configured: false, model: 'gemini-3.8-flash', timeoutSec: 180 },
    openai: { label: 'ChatGPT', configured: false, model: 'gpt-6.1-sol', timeoutSec: 180 },
    local: { label: 'Local model', configured: true, model: 'local:qwen3-30b', timeoutSec: 900 }
  },
  models: [
    { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', provider: 'claude', effort: true },
    { id: 'local:qwen3-30b', label: 'Qwen3 30B', provider: 'local', effort: false },
    { id: 'local:gpt-oss-20b', label: 'gpt-oss-20b', provider: 'local', effort: false }
  ]
};

test('local model names never pick a cloud provider, and have no effort setting', () => {
  const C = load();
  for (const id of ['local:gpt-oss-20b', 'local:gemini-3-12b-it', 'local:o3-mini-distill', 'local:claude-ish']) {
    assert.equal(C.providerOf(id), 'local', id);
    assert.equal(C.supportsEffort(id), false, id);
  }
  assert.equal(C.providerOf('gpt-6.1-sol'), 'openai');
  assert.equal(C.labelFor('local:qwen3:30b-a3b'), 'qwen3:30b-a3b');
  assert.equal(C.missingText('local'), 'not set up');
  assert.match(C.setupHint('local'), /LOCAL_AI_BASE_URL=.*LOCAL_AI_MODEL=<\/code> is optional/);
  assert.match(C.setupHint('gemini'), /GEMINI_API_KEY=/);
});

test('the server status selects the local model and the page waits as long as the server does', async () => {
  const C = load(async () => ({ ok: true, json: async () => STATUS }));
  const coach = new C({});
  await coach.detectEngine();
  assert.equal(C.labelFor('local:qwen3-30b'), 'Qwen3 30B');
  assert.deepEqual([...C.modelsFor('local')], ['local:qwen3-30b', 'local:gpt-oss-20b']);

  assert.equal(coach.provider, 'claude');
  assert.equal(coach.waitMs(190000), 190000, 'a cloud provider keeps the page\'s own limit');

  coach.saveConfig({ provider: 'local', model: '' });
  assert.equal(coach.provider, 'local');
  assert.equal(coach.model, 'local:qwen3-30b');
  assert.equal(coach.isLive, true);
  assert.equal(coach.waitMs(190000), 910000, 'server timeout plus 10 s');
  assert.equal(C.waitText(910000), '15 minutes');
  assert.equal(C.waitText(45000), '45 seconds');

  coach.saveConfig({ provider: 'local', model: 'local:gpt-oss-20b' });
  assert.equal(coach.model, 'local:gpt-oss-20b');
  assert.equal(coach.provider, 'local');
});

test('an older server without timeouts, or no server, keeps the page\'s own limit', async () => {
  const old = JSON.parse(JSON.stringify(STATUS));
  for (const p of Object.values(old.providers)) delete p.timeoutSec;
  const C = load(async () => ({ ok: true, json: async () => old }));
  const coach = new C({});
  await coach.detectEngine();
  coach.saveConfig({ provider: 'local', model: '' });
  assert.equal(coach.waitMs(190000), 190000);
  const offline = new (load(async () => { throw new Error('down'); }))({});
  await offline.detectEngine();
  assert.equal(offline.waitMs(120000), 120000);
});
