// Local model provider (OpenAI-compatible Chat Completions) in server.js: request bodies, reply parsing, settings.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const srv = require('../server.js');

const ROOT = path.resolve(__dirname, '..');

test('the timeout is 600 s by default and kept within 30-3600 s', () => {
  assert.equal(srv.localTimeoutSec(''), 600);
  assert.equal(srv.localTimeoutSec('abc'), 600);
  assert.equal(srv.localTimeoutSec('5'), 30);
  assert.equal(srv.localTimeoutSec(' 900 '), 900);
  assert.equal(srv.localTimeoutSec('99999'), 3600);
});

test('every prompt that wants only JSON gets JSON mode; the prose ones do not', () => {
  // The phrases the app's JSON prompts end with, read from the sources so a reworded prompt fails here.
  const jsonSources = { 'js/velo-ai-coach.js': 'Return ONLY JSON matching', 'js/velo-block-planner.js': 'Return ONLY JSON:', 'js/velo-plan-coach.js': 'ANSWER with only this JSON', 'js/velo-lift-coach.js': 'ANSWER with only this JSON' };
  for (const [file, phrase] of Object.entries(jsonSources)) {
    assert.ok(fs.readFileSync(path.join(ROOT, file), 'utf8').includes(phrase), `${file} still says "${phrase}"`);
    assert.deepEqual(srv.buildLocalCoachRequest(`Plan it.\n${phrase} {}`, 'local:m').response_format, { type: 'json_object' }, file);
  }
  const breakdown = fs.readFileSync(path.join(ROOT, 'js/velo-insight.js'), 'utf8').match(/static breakdownPrompt[\s\S]*?\n {2}}/)[0];
  const story = fs.readFileSync(path.join(ROOT, 'js/app-ana-plus.js'), 'utf8').match(/WEEKLY STORY[\s\S]*?FACTS \(JSON\)/)[0];
  assert.equal(srv.buildLocalCoachRequest(breakdown, 'local:m').response_format, undefined);
  assert.equal(srv.buildLocalCoachRequest(story, 'local:m').response_format, undefined);
});

test('requests drop the local: prefix and carry the system prompt first', () => {
  const c = srv.buildLocalCoachRequest('Build it', 'local:org/model:Q4_K_M');
  assert.equal(c.model, 'org/model:Q4_K_M');
  assert.equal(c.stream, false);
  assert.equal(c.max_tokens, 16000);
  assert.equal(c.messages[0].role, 'system');
  assert.deepEqual(c.messages[1], { role: 'user', content: 'Build it' });
  const a = srv.buildLocalAskRequest([{ role: 'user', content: 'Q' }], '', 'local:m');
  assert.equal(a.messages[0].content, `${srv.ASK_SYSTEM_PROMPT}\n\nTRAINING DATA\n(no data for this period)`);
  assert.equal(a.response_format, undefined);
});

test('replies: text, reasoning in any of its forms, stop reasons and usage', () => {
  const ok = (message, finish = 'stop', usage) => srv.parseLocal(200, { choices: [{ finish_reason: finish, message }], usage }, 'local:m');
  let r = ok({ content: 'Hello', reasoning_content: 'R1' }, 'stop', { prompt_tokens: 10, completion_tokens: 3, prompt_tokens_details: { cached_tokens: 4 } });
  assert.deepEqual([r.text, r.thinking, r.model, r.stopReason, r.usage], ['Hello', 'R1', 'local:m', 'end_turn', { input_tokens: 10, output_tokens: 3, cache_read_input_tokens: 4 }]);
  r = ok({ content: '  <think>\nWeighing.\n</think>\n\n{"a":1}' });
  assert.equal(r.text, '{"a":1}');
  assert.equal(r.thinking, 'Weighing.');
  r = ok({ content: [{ type: 'text', text: 'A' }, { type: 'text', text: 'B' }], reasoning: 'R2' }, 'length');
  assert.deepEqual([r.text, r.thinking, r.stopReason], ['AB', 'R2', 'max_tokens']);
  assert.equal(ok({ content: null, tool_calls: [] }, 'tool_calls').stopReason, 'tool_use');
  assert.equal(ok({ content: '' }, 'content_filter').stopReason, 'refusal');
  assert.match(srv.parseLocal(200, { choices: [] }, 'local:m').error, /no answer/);
});

test('errors: OpenAI, plain and Open WebUI shapes, with hints for the local settings', () => {
  assert.match(srv.parseLocal(400, { error: { message: 'bad' } }, 'local:m').error, /^Local model error 400: bad\.$/);
  assert.match(srv.parseLocal(500, { error: 'boom' }, 'local:m').error, /500: boom/);
  assert.match(srv.parseLocal(401, { detail: 'Not authenticated' }, 'local:m').error, /Not authenticated\. Check LOCAL_AI_API_KEY/);
  assert.match(srv.aiErrorHint('local', 404), /LOCAL_AI_BASE_URL/);
  assert.equal(srv.aiErrorHint('local', 429), '');
});

test('a typed model name is found in the server list loosely, but never guessed between two', () => {
  const list = [
    { id: 'local:Qwen3.8-27B-UD-Q4_K_XL', label: 'Qwen3.8 27B (Q4, 224K)' },
    { id: 'local:Qwen3.8-27B-UD-Q5_K_XL', label: 'Qwen3.8 27B (Q5 168K)' },
    { id: 'local:gemma-4-26B-A4B-it-qat-UD-Q4_K_XL', label: 'Gemma 4 26B A4B (Q4 262K)' },
    { id: 'local:qwen3:8b', label: 'qwen3:8b' }
  ];
  const m = (w) => srv.matchLocalModel(w, list).id;
  assert.equal(m('Qwen3.8-27B-UD-Q4_K_XL'), 'local:Qwen3.8-27B-UD-Q4_K_XL', 'exact id');
  assert.equal(m('local:qwen3:8b'), 'local:qwen3:8b', 'the app prefix is ignored');
  assert.equal(m('qwen3.8-27b-ud-q4_k_xl'), 'local:Qwen3.8-27B-UD-Q4_K_XL', 'case');
  assert.equal(m('Qwen3.8 27B (Q5 168K)'), 'local:Qwen3.8-27B-UD-Q5_K_XL', 'display name');
  assert.equal(m('QWEN3 8B'), 'local:qwen3:8b', 'spaces and punctuation');
  assert.equal(m('gemma'), 'local:gemma-4-26B-A4B-it-qat-UD-Q4_K_XL', 'the only model containing it');
  const two = srv.matchLocalModel('qwen3.8 27b', list);
  assert.equal(two.id, null, 'two models contain it: no guess');
  assert.deepEqual(two.near.map((x) => x.id), ['local:Qwen3.8-27B-UD-Q4_K_XL', 'local:Qwen3.8-27B-UD-Q5_K_XL']);
  assert.deepEqual(srv.matchLocalModel('llama', list), { id: null, near: [] });
  assert.deepEqual(srv.matchLocalModel('', list), { id: null, near: [] });
});
