'use strict';
/* Who may open the iPhone app (/app), what the page is, and that the server tells the open pages about each other's changes. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { fixture } = require('./sqlite-fixture.cjs');
const { buildPage } = require('../scripts/iphone-page.cjs');

const root = path.resolve(__dirname, '..'), HOST = 'my-pc.example-net.ts.net';

function get(base, url, headers = {}) {
  const { port } = new URL(base);
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: url, headers: { Host: `localhost:${port}`, ...headers } }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    }).on('error', reject);
  });
}

test('the iPhone page is index.html with the phone screens, and every file it adds exists', () => {
  const html = buildPage(fs.readFileSync(path.join(root, 'index.html'), 'utf8'));
  assert.match(html, /<html lang="en" class="apex-native apex-companion">/);
  assert.match(html, /viewport-fit=cover/);
  for (const [, file] of html.matchAll(/(?:href|src)="((?:mobile\/|manifest)[^"]+)"/g)) assert.ok(fs.existsSync(path.join(root, file)), `${file} is missing`);
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest-iphone.json'), 'utf8'));
  assert.equal(manifest.display, 'standalone');
  assert.match(manifest.start_url, /app$/);
  const kept = fs.readFileSync(path.join(root, 'sw.js'), 'utf8').split('\n').find((l) => l.includes('./mobile/src/'));
  const seen = new Set(), files = ['mobile/src/companion.js'];
  while (files.length) {
    const file = files.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    assert.ok(kept.includes(`'${path.basename(file, '.js')}'`), `sw.js does not keep ${file}, so the app would not open offline`);
    for (const [, from] of fs.readFileSync(path.join(root, file), 'utf8').matchAll(/^(?:import|export)[^'"\n]*['"](\.[^'"]+)['"]/gm)) files.push(path.posix.join(path.posix.dirname(file), from));
  }
});

test('the iPhone app has every phone style that the Android app has', () => {
  const build = fs.readFileSync(path.join(root, 'mobile/scripts/build-web.cjs'), 'utf8'), page = buildPage(fs.readFileSync(path.join(root, 'index.html'), 'utf8'));
  const android = [...build.matchAll(/href="mobile\/(apex-[a-z]+)\.css"/g)].map((m) => m[1]);
  assert.ok(android.length > 5);
  assert.deepEqual([...page.matchAll(/href="mobile\/web\/(apex-[a-z]+)\.css"/g)].map((m) => m[1]), android, 'the same files in the same order');
});

test('the iPhone app opens on this PC and over Tailscale only', { timeout: 60000 }, async (t) => {
  const before = { a: process.env.APEX_ALLOW_TAILSCALE, h: process.env.APEX_TAILSCALE_HOST };
  process.env.APEX_ALLOW_TAILSCALE = '1'; process.env.APEX_TAILSCALE_HOST = HOST;
  const f = await fixture();
  for (const [k, v] of [['APEX_ALLOW_TAILSCALE', before.a], ['APEX_TAILSCALE_HOST', before.h]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  t.after(() => (f.close || f.stop)());

  const here = await get(f.base, '/app');
  assert.equal(here.status, 200);
  assert.match(here.body, /mobile\/src\/companion\.js/);
  assert.equal((await get(f.base, '/app', { 'If-None-Match': here.headers.etag })).status, 304);
  assert.equal((await get(f.base, '/app', { Host: HOST })).status, 200, 'the Tailscale address');

  for (const typed of ['/App', '/app/', '/APP/']) {
    const r = await get(f.base, typed, { Host: HOST });
    assert.equal(r.status, 302, typed);
    assert.equal(r.headers.location, '/app');
  }

  for (const host of ['192.168.1.5:8080', 'evil.example', `${HOST}.evil.example`]) {
    const r = await get(f.base, '/app', { Host: host });
    assert.equal(r.status, 403, host);
    assert.doesNotMatch(r.body, /companion\.js/);
    assert.equal((await get(f.base, '/api/storage', { Host: host })).status, 403, `saved data over ${host}`);
  }
  const funnel = await get(f.base, '/app', { Host: HOST, 'Tailscale-Funnel-Request': '?1' });
  assert.equal(funnel.status, 403, 'a visitor from the internet');
  assert.doesNotMatch(funnel.body, /companion\.js/);
});

test('a saved change is told to the open pages with the page that made it', { timeout: 60000 }, async (t) => {
  const f = await fixture();
  t.after(() => (f.close || f.stop)());
  const post = (url, body) => fetch(f.base + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const first = await (await fetch(`${f.base}/api/storage`)).json();
  const abort = new AbortController(), events = await fetch(`${f.base}/api/sync/events`, { signal: abort.signal });
  t.after(() => abort.abort());
  const reader = events.body.getReader();
  let text = '';
  const until = async (re) => { while (!re.test(text)) { const { done, value } = await reader.read(); assert.ok(!done, `no ${re} in ${text}`); text += Buffer.from(value).toString('utf8'); } };
  await until(/"reason":"connected"/);
  const r = await post('/api/storage/migrate', { revision: first.revision, operationId: 'iphone_app_event_1', tab: 'tab-one', rides: [{ id: 'a', title: 'A', date: '2026-01-01T08:00:00.000Z', duration: 60, samples: [] }], settings: {}, dbSettings: [] });
  assert.equal(r.status, 200);
  await until(/"tab":"tab-one"/);
});

test('a health export is announced when it arrives and to a page that opens later, and one page at a time collects it', { timeout: 60000 }, async (t) => {
  const f = await fixture(), abort = new AbortController();
  t.after(() => (f.close || f.stop)());
  t.after(() => abort.abort());
  const listen = async () => {
    const reader = (await fetch(`${f.base}/api/sync/events`, { signal: abort.signal })).body.getReader();
    let text = '';
    return async (re) => { while (!re.test(text)) { const { done, value } = await reader.read(); assert.ok(!done, `no ${re} in ${text}`); text += Buffer.from(value).toString('utf8'); } return text; };
  };
  const early = await listen();
  assert.doesNotMatch(await early(/"reason":"connected"/), /event: health/, 'nothing is waiting yet');
  const { token } = await (await fetch(`${f.base}/api/health/status`)).json();
  const sent = await fetch(`${f.base}/api/health`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ data: { metrics: [{ name: 'resting_heart_rate', units: 'bpm', data: [{ date: '2026-01-02 06:00:00 +0100', qty: 51 }] }] } }) });
  assert.equal(sent.status, 200);
  await early(/event: health/);
  await (await listen())(/event: health/);

  const inbox = async (tab) => (await fetch(`${f.base}/api/health/inbox`, { headers: tab ? { 'X-Apex-Tab': tab } : {} })).json();
  const mine = await inbox('one');
  assert.equal(mine.files.length, 1);
  assert.deepEqual(await inbox('two'), { files: [], remaining: 1, busy: true });
  assert.equal((await inbox('one')).files.length, 1, 'the page that has its turn may ask again');
  assert.equal((await inbox('')).files.length, 1, 'a page of an earlier version works as before');
  await fetch(`${f.base}/api/health/ack`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ names: mine.files.map((x) => x.name) }) });
  assert.deepEqual(await inbox('two'), { files: [], remaining: 0 });
});
