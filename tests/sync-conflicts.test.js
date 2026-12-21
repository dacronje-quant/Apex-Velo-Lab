'use strict';
// Saves that cross a phone sync or another tab, and deletions that must survive the next sync.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { LocalStore } = require('../scripts/sqlite-store.cjs');
const VeloSync = require('../js/velo-sync.js');

const ride = (id, extra = {}) => ({ id, date: '2026-10-01T08:00:00.000Z', title: id, ...extra });
const workout = (id) => ({ id, title: id, intervals: [{ duration: 60, pctFtp: 90 }] });
const rider = (id) => ({ id, name: id, ftp: 230, weightKg: 70, maxHr: 185 });
const TAB = 'tab_desktop_1', OTHER = 'tab_desktop_2';
let op = 0;
/** A store with rides r1 and r2, saved workouts w1 and w2 and riders a and b. */
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-sync-conflict-'));
  let now = 1760000000000;
  const s = new LocalStore({ dir, clock: () => new Date(now) });
  s.tick = (ms = 1000) => (now += ms);
  t.after(() => { s.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  s.migrate({ revision: 0, operationId: 'operation_migrate', rides: [ride('r1'), ride('r2')], dbSettings: [], settings: {
    apex_velo_saved_workouts: JSON.stringify([workout('w1'), workout('w2')]), apex_velo_profiles: JSON.stringify([rider('a'), rider('b')]), apex_erg_response: 'steady' } });
  s.tick();
  return s;
}
/** What a tab sends that loaded the data at revision `base`. Its idea of the current revision is just as old. */
const save = (base, change, tab = TAB) => ({ revision: base, base, tab, operationId: 'operation_test_' + ++op, ...change });
const phoneRide = (s, id) => s.applySyncBatch({ putRides: [{ ride: ride(id), updatedAt: s.tick() }], now: s.tick() });
const ids = (s) => s.rides().map((r) => r.id).sort();
const listIds = (s, key) => JSON.parse(s.settings()[key]).map((x) => x.id).sort();
/** One phone sync, the way server.js merges it: the phone's settings and tombstones against the store's. */
function phoneSync(s, settings, tombstones = []) {
  const merged = VeloSync.mergeSettings(s.settingsWithMeta(), settings, [...s.syncTombstones(), ...tombstones]);
  s.applySyncBatch({ putSettings: merged.settings, tombstones: merged.tombstones, now: s.tick() });
}

test('a finished ride is saved although a phone synced while it was being ridden', (t) => {
  const s = fixture(t), base = s.revision;
  phoneRide(s, 'phone');
  const result = s.update(save(base, { put: [ride('desktop')], order: ['desktop', 'r1', 'r2'] }));
  assert.equal(result.behind, true, 'the tab learns that it still has to load the phone ride');
  assert.deepEqual(ids(s), ['desktop', 'phone', 'r1', 'r2']);
});

test('a tab keeps saving while it is behind, and its own saves never conflict with each other', (t) => {
  const s = fixture(t), base = s.revision;
  assert.equal(s.update(save(base, { put: [ride('r1', { title: 'first' })] })).behind, undefined);
  phoneRide(s, 'phone');
  s.update(save(base, { put: [ride('r1', { title: 'second' })] }));
  s.update(save(base, { settings: { apex_erg_response: 'smooth' } }));
  assert.equal(s.rides().find((r) => r.id === 'r1').title, 'second');
  assert.equal(s.settings().apex_erg_response, 'smooth');
});

test('saving the same ride, setting or restore point that someone else changed is still refused', (t) => {
  const s = fixture(t), base = s.revision;
  s.applySyncBatch({ putRides: [{ ride: ride('r1', { title: 'from phone' }), updatedAt: s.tick() }], now: s.tick() });
  s.update(save(s.revision, { settings: { apex_erg_response: 'responsive' }, dbPut: [{ key: 'point', v: 2 }] }, OTHER));
  const conflict = (e) => e.status === 409;
  assert.throws(() => s.update(save(base, { put: [ride('r1', { title: 'stale' })] })), conflict);
  assert.throws(() => s.update(save(base, { del: ['r1'] })), conflict);
  assert.throws(() => s.update(save(base, { settings: { apex_erg_response: 'smooth' } })), conflict);
  assert.throws(() => s.update(save(base, { dbPut: [{ key: 'point', v: 1 }] })), conflict);
  assert.equal(s.rides().find((r) => r.id === 'r1').title, 'from phone');
});

test('clearing the history is refused while the tab has not seen a newly synced ride', (t) => {
  const s = fixture(t), base = s.revision;
  phoneRide(s, 'phone');
  assert.throws(() => s.update(save(base, { clear: true })), (e) => e.status === 409);
  assert.deepEqual(ids(s), ['phone', 'r1', 'r2']);
});

test('after a restore every older tab has to reload', (t) => {
  const s = fixture(t), base = s.revision, backup = s.backup();
  s.restore({ revision: s.revision, operationId: 'operation_restore', name: backup.name });
  assert.throws(() => s.update(save(base, { settings: { apex_pdc_unit: 'w' } })), (e) => e.status === 409);
});

test('a save without base and tab, or older than the change log, needs the current revision', (t) => {
  const s = fixture(t), base = s.revision;
  phoneRide(s, 'phone');
  assert.throws(() => s.update({ revision: base, operationId: 'operation_no_base', put: [ride('x')] }), (e) => e.status === 409);
  s.db.exec('DELETE FROM change_log');
  assert.throws(() => s.update(save(base, { put: [ride('x')] })), (e) => e.status === 409);
  s.update({ ...save(base, { put: [ride('x')] }), revision: s.revision });
});

test('a synced setting changed on both sides is merged: additions stay, deletions stay deleted', (t) => {
  const s = fixture(t), base = s.revision, key = 'apex_velo_saved_workouts';
  phoneSync(s, { [key]: { value: JSON.stringify([workout('phone'), workout('w1'), workout('w2')]), updatedAt: s.tick() } });
  // The tab does not know "phone"; it deletes w1 and adds "desktop".
  const r = s.update(save(base, { settings: { [key]: JSON.stringify([workout('desktop'), workout('w2')]) }, removed: { [key]: ['w1'] } }));
  assert.equal(r.behind, true);
  assert.deepEqual(listIds(s, key), ['desktop', 'phone', 'w2']);
});

test('a deleted workout or rider does not come back from a phone that still has it', (t) => {
  const s = fixture(t);
  for (const [key, make, gone, left] of [['apex_velo_saved_workouts', workout, 'w1', 'w2'], ['apex_velo_profiles', rider, 'a', 'b']]) {
    const phoneCopy = { value: JSON.stringify([make(gone), make(left)]), updatedAt: s.tick(-500) };
    s.tick();
    s.update({ revision: s.revision, operationId: 'operation_del_' + key, settings: { [key]: JSON.stringify([make(left)]) } });
    s.tick();
    phoneSync(s, { [key]: phoneCopy });
    assert.deepEqual(listIds(s, key), [left], key);
    // Even when the phone changed the list later without knowing about the deletion.
    phoneSync(s, { [key]: { ...phoneCopy, updatedAt: s.tick(60000) } });
    assert.deepEqual(listIds(s, key), [left], key);
  }
});

test('a workout that is saved again after its deletion stays, also through a sync', (t) => {
  const s = fixture(t), key = 'apex_velo_saved_workouts';
  const put = (list) => { s.update({ revision: s.revision, operationId: 'operation_again_' + ++op, settings: { [key]: JSON.stringify(list) } }); s.tick(); };
  put([workout('w2')]);
  put([workout('w1'), workout('w2')]);
  phoneSync(s, { [key]: { value: JSON.stringify([workout('w2')]), updatedAt: s.tick() } });
  assert.deepEqual(listIds(s, key), ['w1', 'w2']);
});

test('cleared rides leave tombstones; a restore does not', (t) => {
  const s = fixture(t), backup = s.backup();
  s.update({ revision: s.revision, operationId: 'operation_clear', clear: true, put: [ride('r2')] });
  assert.deepEqual(s.syncTombstones().filter((x) => x.kind === 'ride').map((x) => x.id), ['r1']);
  phoneRide(s, 'phone');
  s.restore({ revision: s.revision, operationId: 'operation_restore2', name: backup.name });
  assert.deepEqual(s.syncTombstones().filter((x) => x.kind === 'ride'), [], 'restored rides are alive, and a ride only the phone has is not deleted there');
});

test('restored Apple Health days are kept as rows, so a sync rebuilds with them', (t) => {
  const s = fixture(t);
  const health = JSON.stringify({ v: 1, days: { '2026-09-01': { src: 'apple', summary: { rhr: 50, hrv: 60, sleepH: 7 } }, '2026-09-02': { src: 'icu', summary: { rhr: 51, hrv: null, sleepH: null } } } });
  s.update({ revision: s.revision, operationId: 'operation_health', settings: { apex_health_v1: health } });
  const backup = s.backup();
  s.putWellnessDays('apple', { '2026-09-01': null });
  s.tick();
  s.restore({ revision: s.revision, operationId: 'operation_restore3', name: backup.name });
  assert.deepEqual(s.listWellnessDays().map((w) => [w.day, w.source, w.data.summary.rhr]), [['2026-09-01', 'apple', 50]]);
  assert.equal(s.syncTombstones().some((x) => x.kind === 'wellness'), false);
});

test('health days without a source row are kept when the rows are merged', () => {
  const raw = JSON.stringify({ v: 1, days: { '2026-09-01': { summary: { rhr: 50 } }, '2026-09-02': { summary: { rhr: 51 } }, '2026-09-03': { summary: { rhr: 52 } } } });
  const rebuilt = { v: 1, days: { '2026-09-02': { summary: { rhr: 40 }, src: 'apple' } } };
  const kept = VeloSync.keepUnsourcedDays(rebuilt, raw, [{ day: '2026-09-02', source: 'apple' }], [{ kind: 'wellness', id: 'apple:2026-09-03', deletedAt: 1 }]);
  assert.deepEqual(Object.entries(kept.days).map(([d, x]) => [d, x.summary.rhr]), [['2026-09-01', 50], ['2026-09-02', 40]]);
});
