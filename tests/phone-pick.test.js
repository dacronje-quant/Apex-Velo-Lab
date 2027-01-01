// What the phone may send and read for Choose workout (server.js), without a browser.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
process.env.APEX_BROWSER = process.execPath; // never a real browser
const { fixture } = require('./sqlite-fixture.cjs');

test('choosing a workout and opening the app from the phone', async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const post = (route, body, headers = {}) => fetch(f.base + route, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const lan = { Origin: 'http://192.168.1.2:' + new URL(f.base).port };
  const key = () => fs.readFileSync(path.join(f.appDir, 'data/phone-token.txt'), 'utf8').trim();

  await t.test('an unpaired phone can do none of it, a paired one cannot publish', async () => {
    assert.equal((await fetch(f.base + '/api/live/workouts', { headers: lan })).status, 401);
    assert.equal((await post('/api/live/open', {}, lan)).status, 401);
    assert.equal((await post('/api/live/cmd', { cmd: 'coach-workout', arg: 'x' }, lan)).status, 401);
    assert.equal((await post('/api/live/workouts?rev=a1', [], { ...lan, 'X-Apex-Phone': key() })).status, 403);
    assert.equal((await post('/api/live/open', {}, { Origin: 'https://example.com' })).status, 403);
  });
  await t.test('the library is kept with its version', async () => {
    assert.equal((await fetch(f.base + '/api/live/workouts')).status, 404);
    assert.equal((await post('/api/live/workouts?rev=../x', [])).status, 400);
    assert.equal((await post('/api/live/workouts?rev=a1', { not: 'a list' })).status, 400);
    assert.equal((await post('/api/live/workouts?rev=a1', [{ id: 'w1' }])).status, 200);
    assert.deepEqual(await (await fetch(f.base + '/api/live/workouts', { headers: { ...lan, 'X-Apex-Phone': key() } })).json(), { rev: 'a1', list: [{ id: 'w1' }] });
    assert.equal((await (await post('/api/live', { state: 'ready' })).json()).workouts, 'a1');
    assert.equal((await (await fetch(f.base + '/api/live')).json()).workouts, 'a1');
  });
  await t.test('commands carry their text, within limits', async () => {
    for (const body of [{ cmd: 'load-workout' }, { cmd: 'load-workout', arg: 5 }, { cmd: 'load-coach', arg: '' }, { cmd: 'coach-workout', arg: 'x'.repeat(501) }]) assert.equal((await post('/api/live/cmd', body)).status, 400, JSON.stringify(body).slice(0, 60));
    for (const body of [{ cmd: 'load-workout', arg: 'w1' }, { cmd: 'coach-workout', arg: '' }, { cmd: 'skip', arg: 'ignored' }]) assert.equal((await post('/api/live/cmd', body)).status, 200);
    const { cmds } = await (await fetch(f.base + '/api/live/cmds?after=0')).json();
    assert.deepEqual(cmds.map(({ cmd, arg }) => [cmd, arg]), [['load-workout', 'w1'], ['coach-workout', ''], ['skip', undefined]]);
  });
  await t.test('the app is opened once, and not when it is open', async () => {
    assert.deepEqual(await (await post('/api/live/open', {})).json(), { ok: true, open: true });
    await f.stop(); await f.start();
    assert.equal((await fetch(f.base + '/api/live/open')).status, 405);
    assert.deepEqual(await (await post('/api/live/open', {})).json(), { ok: true, opening: true });
    assert.deepEqual(await (await post('/api/live/open', {})).json(), { ok: true, opening: true });
  });
});
