'use strict';
// The sync endpoints of the real server: what the phone pushes must not undo what was done on the PC.
const test = require('node:test'), assert = require('node:assert/strict');
const { fixture } = require('./sqlite-fixture.cjs');

test('deletions and health days on the PC survive a phone that still has the old data', { timeout: 30000 }, async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const post = async (url, body, headers = {}) => {
    const r = await fetch(f.base + url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    assert.equal(r.status, 200, `${url}: ${r.status}`);
    return r.json();
  };
  const state = async () => (await fetch(f.base + '/api/storage')).json();
  let op = 0;
  const save = async (change) => post('/api/storage/save', { revision: (await state()).revision, operationId: 'operation_server_' + ++op, ...change });
  const token = (await (await fetch(f.base + '/api/sync/status')).json()).token;
  const push = (body) => post('/api/sync/push', { clientName: 'phone', rides: [], settings: {}, wellness: [], tombstones: [], ...body }, { Authorization: 'Bearer ' + token });

  const old = Date.now() - 60000;
  const rides = ['r1', 'r2'].map((id) => ({ id, date: '2026-10-01T08:00:00.000Z', title: id, duration: 600 }));
  const workouts = ['w1', 'w2'].map((id) => ({ id, title: id, intervals: [{ duration: 60, pctFtp: 90 }] }));
  const settings = { apex_velo_saved_workouts: JSON.stringify(workouts), apex_health_v1: JSON.stringify({ v: 1, days: { '2026-09-01': { summary: { rhr: 50, hrv: 61, sleepH: 7 }, src: 'apple' } } }) };
  await post('/api/storage/migrate', { revision: 0, operationId: 'operation_migrate', rides, settings, dbSettings: [] });

  // The phone has the same rides and workouts; the PC then clears its history and deletes a workout.
  await save({ clear: true });
  await save({ settings: { apex_velo_saved_workouts: JSON.stringify(workouts.slice(1)) } });
  const res = await push({
    rides: [...rides.map((ride) => ({ ride, updatedAt: old, contentHash: 'phone' })), { ride: { id: 'broken', title: 'no date' }, updatedAt: old }, { ride: { id: 'new', date: '2026-10-02T08:00:00.000Z', title: 'new' }, updatedAt: Date.now() }],
    settings: { apex_velo_saved_workouts: { value: settings.apex_velo_saved_workouts, updatedAt: old } },
    wellness: [{ day: '2026-09-02', source: 'apple', data: { summary: { rhr: 52, hrv: 60, sleepH: 8 } }, updatedAt: old }]
  });

  const after = await state();
  assert.deepEqual(after.rides.map((r) => r.id), ['new'], 'cleared rides stay deleted; the phone\'s new ride arrives');
  assert.equal(res.skippedRides, 1, 'one unusable ride does not stop the sync');
  assert.deepEqual(JSON.parse(after.settings.apex_velo_saved_workouts).map((w) => w.id), ['w2']);
  const days = JSON.parse(after.settings.apex_health_v1).days;
  assert.deepEqual(Object.entries(days).map(([d, x]) => [d, x.summary.rhr]), [['2026-09-01', 50], ['2026-09-02', 52]]);
  for (const id of ['r1', 'r2']) assert.ok(res.tombstones.some((x) => x.kind === 'ride' && x.id === id), 'the phone is told to delete ' + id);
});
