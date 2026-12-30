// What keeps the app light: unchanged files are not sent again, other devices get compressed answers, and only the
// settings that are asked for leave the database.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), vm = require('vm'), zlib = require('zlib');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-speed-'));
process.env.APEX_DATA_DIR = dir;
process.env.APEX_ALLOW_TAILSCALE = '1';
const { createServer } = require('../server.js');
const { LocalStore } = require('../scripts/sqlite-store.cjs');
const VeloHealth = require('../js/velo-health.js');

const get = (port, url, headers = {}) => new Promise((resolve, reject) => http.get({ port, host: '127.0.0.1', path: url, headers: { Host: `localhost:${port}`, ...headers } }, (res) => {
  const parts = []; res.on('data', d => parts.push(d)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) }));
}).on('error', reject));

test('an unchanged file is answered with 304, and compressed only for other devices', async (t) => {
  const server = createServer(); await new Promise(r => server.listen(0, '127.0.0.1', r)); t.after(() => server.close());
  const { port } = server.address(), file = fs.readFileSync(path.join(__dirname, '..', 'js', 'app.js'));
  const here = await get(port, '/js/app.js', { 'Accept-Encoding': 'gzip' });
  assert.equal(here.status, 200); assert.equal(here.headers['content-encoding'], undefined); assert.deepEqual(here.body, file);
  const again = await get(port, '/js/app.js', { 'If-None-Match': here.headers.etag });
  assert.equal(again.status, 304); assert.equal(again.body.length, 0);
  assert.equal((await get(port, '/js/app.js', { 'If-None-Match': 'W/"old"' })).status, 200);
  for (let i = 0; i < 2; i++) { // made once, then from memory
    const away = await get(port, '/js/app.js', { 'Accept-Encoding': 'gzip, br', 'X-Forwarded-For': '100.94.1.1' });
    assert.equal(away.headers['content-encoding'], 'gzip'); assert.ok(away.body.length < file.length / 2); assert.deepEqual(zlib.gunzipSync(away.body), file);
  }
  const plain = await get(port, '/js/app.js', { 'X-Forwarded-For': '100.94.1.1' });
  assert.equal(plain.headers['content-encoding'], undefined, 'a client that cannot read gzip never gets it');
  assert.equal((await get(port, '/.env', { 'If-None-Match': '*' })).status, 404);
});

test('settings: one by key, some by prefix, restore points without their rides', () => {
  const store = new LocalStore({ dir: path.join(dir, 'settings') });
  try {
    const point = (n) => ({ key: 'strava_sync_backup_' + n, createdAt: n, summary: 's' + n, local: '[1]', idb: [{ id: n }], memory: [{ id: n }] });
    const put = store.db.prepare('INSERT INTO db_settings VALUES (?,?)');
    for (const s of [point(1), point(2), { key: 'ftp_metric_history:v1:a', bundle: 5 }, { key: 'strava%', x: 1 }]) put.run(s.key, JSON.stringify(s));
    assert.deepEqual(store.dbSettingsLike({ key: 'strava_sync_backup_2' }), [point(2)]);
    assert.deepEqual(store.dbSettingsLike({ key: 'strava' }), []);
    assert.deepEqual(store.dbSettingsLike({ prefix: 'strava_sync_backup_' }), [point(1), point(2)]);
    assert.deepEqual(store.dbSettingsLike({ prefix: 'strava%' }).map(s => s.key), ['strava%'], 'no wildcards');
    assert.deepEqual(store.dbSettingsLike({ prefix: 'strava_sync', heads: true })[0], { key: 'strava_sync_backup_1', createdAt: 1, summary: 's1' });
    assert.equal(store.dbSettings().length, 4);
  } finally { store.close(); }
});

test('health averages over all time equal those over the days there are, and are quick', () => {
  const days = []; for (let i = 0; i < 400; i++) days.push({ day: VeloHealth.addDays('2025-11-01', i), rhr: 50 + i % 9, hrv: i % 5 ? 40 + i % 7 : null, sleepH: 6 + (i % 4) / 2 });
  const first = days[0].day, last = days.at(-1).day, t0 = performance.now();
  const all = VeloHealth.periodAverages(days, '1970-01-01', '2999-12-31');
  assert.ok(performance.now() - t0 < 100);
  assert.deepEqual(all, VeloHealth.periodAverages(days, first, last));
  const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
  assert.equal(all.rhr, Math.round(mean(days.map(d => d.rhr))));
  assert.equal(all.hrv, Math.round(mean(days.map(d => d.hrv).filter(v => v !== null))));
});

test('two open copies of the app do not push each other off the phone line without end', async () => {
  function VeloApp() {} let asked = 0;
  const env = vm.createContext({ VeloApp, window: {}, document: { addEventListener() {} }, location: { hostname: 'localhost' }, console, AbortController, Date, setTimeout, clearTimeout, setInterval, clearInterval, URL, Blob,
    fetch: async () => { asked++; if (asked > 50) throw new Error('storm'); return { ok: true, json: async () => ({ cmds: [] }) }; } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'app-remote.js'), 'utf8'), env);
  const app = new VeloApp(); Object.assign(app, { _remoteEnabled: true, _remoteCmdSeen: 0, takeRemoteCommands() {} });
  await app.remoteCmdLoop();
  assert.equal(asked, 1); assert.ok(app._remoteCmdUntil > Date.now() + 3000); assert.equal(app._remoteCmdLoop, false);
});

test.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* Windows may still hold it */ } });
