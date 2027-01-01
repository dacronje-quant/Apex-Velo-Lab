'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const vm = require('node:vm');
const { spawn } = require('node:child_process');
const WS = require('../scripts/web-search.cjs');

const ROOT = path.resolve(__dirname, '..');
const URL_A = 'https://race.example/2027_(tour)', LINK_A = 'https://race.example/2027_%28tour%29';
const SECRET = 'RESTING-HR-47';

async function freePort() {
  const s = net.createServer();
  await new Promise(r => s.listen(0, '127.0.0.1', r));
  const port = s.address().port;
  await new Promise(r => s.close(r));
  return port;
}

/** All three providers: a coach request with search_web asks for one search; a search request answers it with a source. */
function startMockAi(state) {
  const calls = [];
  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', c => { raw += c; });
    req.on('end', () => {
      if (req.method !== 'POST') { res.writeHead(404); return res.end('{}'); } // the model list: the built-in one is used
      const body = JSON.parse(raw), u = req.url;
      const send = (obj, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
      const isSearch = /"web_search|"googleSearch"/.test(JSON.stringify(body.tools || []));
      calls.push({ isSearch, body, raw });
      const query = { query: 'When is the race in 2027?' };
      if (u === '/v1/messages') {
        const reply = (content, stop_reason = 'end_turn') => send({ model: body.model, stop_reason, content, usage: { input_tokens: 10, output_tokens: 5 } });
        if (isSearch) {
          if (state.searchOff) return send({ error: { type: 'invalid_request_error', message: 'Web search is not enabled for this organization' } }, 400);
          if (body.messages.length === 1) return reply([{ type: 'server_tool_use', id: 's1', name: 'web_search', input: query }], 'pause_turn');
          return reply([
            { type: 'web_search_tool_result', tool_use_id: 's1', content: [{ type: 'web_search_result', url: URL_A, title: 'Race [2027]', encrypted_content: 'x' }] },
            { type: 'text', text: 'It is on 4 July 2027', citations: [{ type: 'web_search_result_location', url: URL_A, title: 'Race [2027]', cited_text: 'x' }] },
            { type: 'text', text: '.' }
          ]);
        }
        const last = body.messages.at(-1).content;
        if (Array.isArray(last) && last[0].type === 'tool_result') return reply([{ type: 'text', text: /did not work/.test(last[0].content) ? 'I could not search.' : 'The race is on 4 July 2027 [1].' }]);
        return body.tools ? reply([{ type: 'tool_use', id: 't1', name: 'search_web', input: query }], 'tool_use') : reply([{ type: 'text', text: 'No tools.' }]);
      }
      if (u.includes(':generateContent')) {
        const reply = (parts, more = {}) => send({ candidates: [{ finishReason: 'STOP', content: { parts }, ...more }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 } });
        if (isSearch) return reply([{ text: 'Café: 4 July 2027.' }], { groundingMetadata: {
          webSearchQueries: ['race 2027'], groundingChunks: [{ web: { uri: URL_A, title: 'race.example' } }],
          groundingSupports: [{ segment: { endIndex: Buffer.byteLength('Café: 4 July 2027') }, groundingChunkIndices: [0] }] } });
        if (body.contents.at(-1).parts.some(p => p.functionResponse)) return reply([{ text: 'The race is on 4 July 2027 [1].' }]);
        return reply([{ functionCall: { name: 'search_web', args: query } }]);
      }
      const reply = (output) => send({ model: body.model, status: 'completed', output, usage: { input_tokens: 10, output_tokens: 5 } });
      const say = (text, annotations = []) => reply([{ type: 'message', content: [{ type: 'output_text', text, annotations }] }]);
      if (isSearch) {
        const text = `It is on 4 July 2027. ([race.example](${URL_A}))`, at = text.indexOf('([');
        return say(text, [{ type: 'url_citation', start_index: at, end_index: text.length, url: URL_A, title: 'Race' }]);
      }
      if (body.input.some(i => i.type === 'function_call_output')) return say('The race is on 4 July 2027 [1].');
      return reply([{ type: 'function_call', call_id: 'c1', name: 'search_web', arguments: JSON.stringify(query) }]);
    });
  });
  return new Promise(r => srv.listen(0, '127.0.0.1', () => r({ srv, calls, port: srv.address().port })));
}

test('POST /api/ask searches the web with every provider, sends only the search words, and links the sources', { timeout: 30000 }, async (t) => {
  const state = {}, mock = await startMockAi(state);
  t.after(() => mock.srv.close());
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-web-search-')), appDir = path.join(tmp, 'app');
  fs.mkdirSync(appDir);
  for (const name of ['index.html', 'server.js', 'js', 'scripts']) fs.cpSync(path.join(ROOT, name), path.join(appDir, name), { recursive: true });
  fs.mkdirSync(path.join(appDir, 'data'));
  const port = await freePort(), ai = `http://127.0.0.1:${mock.port}`;
  fs.writeFileSync(path.join(appDir, '.env'), `APEX_PORT=${port}\nANTHROPIC_API_KEY=a\nGEMINI_API_KEY=b\nOPENAI_API_KEY=c\nAPEX_ANTHROPIC_BASE_URL=${ai}\nAPEX_GEMINI_BASE_URL=${ai}\nAPEX_OPENAI_BASE_URL=${ai}\n`);
  const child = spawn(process.execPath, ['server.js'], { cwd: appDir, env: { ...process.env, APEX_DATA_DIR: path.join(tmp, 'data'), APEX_NO_BROWSER: '1', ANTHROPIC_API_KEY: '', GEMINI_API_KEY: '', OPENAI_API_KEY: '' }, stdio: 'ignore' });
  t.after(async () => {
    if (child.exitCode === null) { child.kill(); await new Promise(r => child.once('exit', r)); }
    fs.rmSync(tmp, { recursive: true, force: true });
  });
  const base = `http://localhost:${port}`;
  for (let i = 0; i < 80; i++) { try { if ((await fetch(`${base}/api/storage`)).ok) break; } catch {} await new Promise(r => setTimeout(r, 100)); }
  const ask = async (provider, more = {}) => {
    const from = mock.calls.length;
    const r = await fetch(`${base}/api/ask`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ messages: [{ role: 'user', content: 'When is the race?' }], context: SECRET, provider, webSearch: true, ...more }) });
    return { status: r.status, data: await r.json(), calls: mock.calls.slice(from) };
  };

  for (const provider of ['claude', 'gemini', 'openai']) {
    const { status, data, calls } = await ask(provider);
    assert.equal(status, 200, JSON.stringify(data));
    assert.ok(data.text.startsWith(`The race is on 4 July 2027 [1](${LINK_A}).`), `${provider}: ${data.text}`);
    assert.match(data.text, /\n\nSources: \[[^\]]+\]\(https:\/\/race\.example/);
    assert.equal(data.text.includes('Google searches: [race 2027](https://www.google.com/search?q=race%202027)'), provider === 'gemini');
    assert.deepEqual(data.toolsUsed.map(x => x.name), ['search_web']);
    const searches = calls.filter(c => c.isSearch);
    assert.equal(searches.length, provider === 'claude' ? 2 : 1, 'a paused Claude search is continued');
    for (const c of searches) assert.ok(!c.raw.includes(SECRET), `${provider}: the training data stays out of the search`);
    assert.ok(calls.some(c => !c.isSearch && /4 July 2027(\. )?\[1\]/.test(c.raw)), `${provider}: the coach reads the numbered result`);
    assert.equal(data.usage.input_tokens, calls.length * 10, 'the search tokens are counted');
  }

  const seeded = await fetch(`${base}/api/storage/migrate`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ revision: 0, operationId: 'seed_web_123456', rides: [], settings: {} }) });
  assert.ok(seeded.ok, await seeded.text());
  const both = await ask('claude', { useTools: true });
  const names = both.calls[0].body.tools.map(x => x.name);
  assert.ok(names.includes('search_web') && names.includes('get_ride_detail'), 'next to the database tools');

  assert.match(JSON.stringify(both.calls[0].body.system), /You have internet access/);

  const off = await ask('claude', { webSearch: false });
  assert.ok(!off.calls[0].raw.includes('You have internet access'), 'not claimed when the search is switched off');
  assert.equal(off.data.text, 'No tools.');
  assert.equal(off.calls.length, 1);

  state.searchOff = true;
  const denied = await ask('claude');
  assert.equal(denied.status, 200);
  assert.equal(denied.data.text, 'I could not search.', 'an account without web search still gets an answer');
});

test('searches are capped, numbers run on over several searches, and unsafe addresses never become links', async () => {
  let n = 0;
  const web = WS.withWebSearch(null, async () => { n++; return { text: `Fact [1]. Other [9].`, sources: [{ url: `https://s${n}.example/`, title: `S${n}` }] }; });
  const run = () => web.aiTools.executeTool(null, 'search_web', { query: 'q' });
  assert.match((await run()).answer, /Fact \[1\]/);
  assert.match((await run()).answer, /Fact \[2\]\. Other \[9\]/);
  await run(); await run();
  assert.match((await run()).error, /No more searches/);
  assert.equal(n, WS.MAX_SEARCHES);
  const text = web.finish('Both [1, 2], unknown [7].');
  assert.match(text, /^Both \[1\]\(https:\/\/s1\.example\/\) \[2\]\(https:\/\/s2\.example\/\), unknown \[7\]\./);
  assert.match(text, /Sources: \[S1\]\(https:\/\/s1\.example\/\) · \[S2\]\(https:\/\/s2\.example\/\)$/);
  assert.equal(WS.withoutNumberLinks('A fact [1](https://s1.example/).'), 'A fact.');
  const bad = WS.readClaude([{ type: 'web_search_tool_result', content: [] }, { type: 'text', text: 'x', citations: [{ url: 'javascript:alert(1)', title: 'bad' }] }]);
  assert.deepEqual(bad.sources, []);
  assert.match(WS.readClaude([{ type: 'web_search_tool_result', content: { error_code: 'unavailable' } }]).error, /unavailable/);
});

test('the chat shows web links, and only web links', () => {
  class VeloApp { static esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); } }
  const ctx = { VeloApp, window: {}, document: {} };
  ctx.window.window = ctx.window;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'js/app-coach.js'), 'utf8'), ctx);
  const md = ctx.window.VeloMarkdown.render, line = ctx.window.VeloMarkdown.line;
  assert.equal(line('## Good week\n- **3 rides**, 4 * 5 * 6 and *easy* `Z2` <img src=x>'), 'Good week <strong>3 rides</strong>, 4 * 5 * 6 and <em>easy</em> Z2 &lt;img src=x&gt;');
  assert.ok(!line('[x](javascript:alert(1)) [y](https://a.example/"onclick="z)').match(/javascript:[^)]*"|"onclick/));
  assert.equal(md('See [Race 200 W](https://a.example/x_*y*_FTP?a=1&b=2).'), '<p>See <a href="https://a.example/x_*y*_FTP?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">Race 200 W</a>.</p>');
  assert.ok(!md('[x](javascript:alert(1))').includes('<a'));
  assert.match(md('Salmon [6](https://a.example/)[7](https://b.example/)'), /<a class="md-src"[^>]*>6<\/a><a class="md-src"[^>]*>7<\/a>/);

  const table = md('Before\n| Rank | Item | Why |\n| :--- | :---: | --- |\n| **1** | Salmon [6](https://a.example/?a=1|2) | Protein for your legs after the squats |\n| 2 | <b>x</b> |\nAfter');
  assert.ok(table.startsWith('<p>Before</p><div class="md-table long"><table><thead><tr><th>Rank</th><th>Item</th><th>Why</th></tr></thead>') && table.endsWith('</table></div><p>After</p>'), table);
  assert.ok(table.includes('<td data-label="Rank"><strong>1</strong></td>') && table.includes('<td data-label="Why"></td>') && !/<b>|---/.test(table), table);
  assert.ok(md('| A | B |\n|---|---|\n| 1 | 2 |').startsWith('<div class="md-table"><table>'), 'short cells stay a table on a phone');
  assert.equal(md('1. a\n\n2. b\n\n---\n\n- c'), '<ol><li>a</li><li>b</li></ol><ul><li>c</li></ul>');
  assert.equal(md('a | b'), '<p>a | b</p>');
  const evil = md('[x](https://a.example/"onmouseover="alert(1)) [<img src=x>](https://b.example/)');
  assert.ok(!/"onmouseover|<img/.test(evil), evil);
});
