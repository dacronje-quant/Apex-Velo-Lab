'use strict';
// The per-second samples of saved rides: the app starts without them, and no save, sync, backup or version change may lose them.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib'), crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { LocalStore } = require('../scripts/sqlite-store.cjs');
const { JsonTexts, JsonSplitter, writeSnapshotFile, readSnapshotFile, inspectSnapshotFile } = require('../scripts/snapshot-file.cjs');

const samples = (n, watts = 200) => Array.from({ length: n }, (_, i) => ({ time: i + 1, timestamp: Date.parse('2026-10-01T08:00:00Z') + i * 1000, power: watts + (i % 7), hr: 130 + (i % 5), cadence: 90 }));
const ride = (id, n = 1500, extra = {}) => ({ id, date: '2026-10-01T08:00:00.000Z', title: `Ride ${id}`, ftpAtRide: 250, avgWatts: 203, ...extra, ...(n ? { samples: samples(n) } : {}) });
const settings = { apex_velo_profiles: JSON.stringify([{ id: 'rider', name: 'Fixture', ftp: 230 }]), apex_velo_active_prof_id: 'rider' };
let op = 0;
const request = (s, extra = {}) => ({ revision: s.revision, operationId: 'fixture_operation_' + ++op, ...extra });
const open = new Map(); // folder -> its stores: Windows cannot remove a folder while a database in it is open
function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-detail-test-'));
  t.after(() => { if (!path.resolve(dir).startsWith(path.resolve(os.tmpdir()) + path.sep + 'apex-detail-test-')) throw new Error('Unsafe cleanup'); for (const s of open.get(dir)) try { s.close(); } catch {} open.delete(dir); fs.rmSync(dir, { recursive: true, force: true }); });
  open.set(dir, []);
  return dir;
}
function fixture(t, rides = [ride('a'), ride('b', 3), ride('c', 0), ride('d')], options = {}) {
  const dir = folder(t), s = new LocalStore({ dir, ...options });
  open.get(dir).push(s);
  s.migrate(request(s, { rides, settings, dbSettings: [] }));
  clearTimeout(s.backupTimer); clearTimeout(s.summaryTimer);
  return s;
}
const stored = s => s.db.prepare('SELECT id, json, position, updated_at, content_hash FROM rides ORDER BY position, id').all().map(r => ({ ...r }));
const finish = s => { while (s.makeSummaries().pending); };
const noSamples = ({ samples: _, ...r }) => r;

test('the app starts with every ride, without samples but with what the analytics need from them', t => {
  const s = fixture(t);
  let state = s.appState();
  assert.equal(state.onDemand, true); assert.equal(state.summariesPending, 3); assert.equal(state.dbSettings, undefined);
  assert.deepEqual(state.rides.map(r => r.id), ['a', 'b', 'c', 'd']);
  assert.ok(state.rides.every(r => !('samples' in r)));
  assert.deepEqual(state.rides.map(r => r.sampleSummary?.n), [1500, 3, undefined, 1500], 'a ride with stored samples says so from the start');
  finish(s); state = s.appState();
  assert.equal(state.summariesPending, 0);
  const { sampleSummary, ...a } = state.rides[0];
  assert.deepEqual(a, noSamples(ride('a')));
  assert.equal(sampleSummary.v, 1); assert.ok(sampleSummary.curve[0] > 200); assert.deepEqual(sampleSummary.ch, ['power', 'hr', 'cadence']);
  assert.equal(state.rides[1].sampleSummary.v, 0, 'three samples are too few for a summary');
  assert.deepEqual(s.rideDetail(['a', 'x', 'b']).rides, [{ id: 'a', samples: samples(1500) }, { id: 'b', samples: samples(3) }]);
});

test('ride detail comes in parts when it is much', t => {
  const s = fixture(t);
  const first = s.rideDetail(['a', 'b', 'd'], 1000);
  assert.deepEqual([first.rides.map(r => r.id), first.rest], [['a'], ['b', 'd']]);
  assert.throws(() => s.rideDetail('a'), /Invalid/);
});

test('making summaries never touches the saved rides', t => {
  const s = fixture(t), before = stored(s), revision = s.revision;
  s.appState(); finish(s); s.appState();
  assert.deepEqual(stored(s), before); assert.equal(s.revision, revision);
});

test('saving a ride as the app holds it keeps its samples, and the summary never ends up in the saved ride', t => {
  const s = fixture(t); finish(s);
  const slim = s.appState().rides;
  s.update(request(s, { put: slim.map(r => ({ ...r, title: r.title + ' edited' })) }));
  assert.deepEqual(s.rides().map(r => r.samples?.length), [1500, 3, undefined, 1500]);
  assert.deepEqual(s.rides()[0], { ...ride('a'), title: 'Ride a edited' });
  assert.equal(s.appState().summariesPending, 0, 'a new title needs no new summary');
  s.update(request(s, { put: [{ ...noSamples(ride('a')), ftpAtRide: 300 }] }));
  assert.equal(s.appState().summariesPending, 1, 'another FTP does');
  s.update(request(s, { put: [ride('c', 60)] }));
  assert.equal(s.appState().rides[2].sampleSummary.n, 60);
});

test('no save can take the samples out of a ride that stays', t => {
  const s = fixture(t), before = stored(s);
  const slim = noSamples(ride('a')), refused = e => e.status === 422 && /second-by-second/.test(e.message);
  assert.throws(() => s.update(request(s, { put: [ride('c', 9), slim], exact: true })), refused);
  assert.throws(() => s.update(request(s, { put: [{ ...slim, samples: [] }], del: ['a'] })), refused);
  assert.throws(() => s.update(request(s, { put: [{ ...slim, samples: null }], clear: true })), refused);
  assert.throws(() => s.update(request(s, { put: [slim], exact: true, dropSamples: ['b'] })), refused);
  assert.deepEqual(stored(s), before, 'a refused save changes nothing at all');
  // An exact save of a ride that never had samples is fine, and so is one that brings them.
  s.update(request(s, { put: [ride('c', 0), ride('a', 20)], exact: true }));
  assert.equal(s.rides()[0].samples.length, 20);
});

test('undoing a sync takes out only the samples that sync added', t => {
  const s = fixture(t);
  s.update(request(s, { put: [ride('c', 30)] }));
  s.update(request(s, { put: [noSamples(ride('a')), ride('c', 0)], dropSamples: ['c'] }));
  assert.deepEqual(s.rides().map(r => r.samples?.length), [1500, 3, undefined, 1500]);
  assert.equal(s.appState().rides[2].sampleSummary, undefined);
});

test('deleting, clearing and a phone sync keep the start list in step', t => {
  const s = fixture(t); finish(s);
  s.applySyncBatch({ putRides: [{ ride: { ...noSamples(ride('a')), title: 'Phone title', sampleSummary: { v: 1, n: 5 } }, updatedAt: Date.now() + 1000 }, { ride: ride('p', 40), updatedAt: Date.now() }], delRideIds: ['d'] });
  assert.deepEqual(s.appState().rides.map(r => [r.id, r.title, r.sampleSummary?.n]), [['a', 'Phone title', 1500], ['b', 'Ride b', 3], ['c', 'Ride c', undefined], ['p', 'Ride p', 40]]);
  assert.deepEqual(s.rides()[0], { ...ride('a'), title: 'Phone title' });
  s.update(request(s, { del: ['p'] })); assert.equal(s.appState().rides.length, 3);
  s.update(request(s, { clear: true })); assert.deepEqual(s.appState().rides, []);
});

test('an older version of Apex can use the database, and its changes are noticed', t => {
  const s = fixture(t); finish(s); s.close();
  const db = new DatabaseSync(s.file);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 4, 'the version older apps check is unchanged');
  // What an earlier version does on a save: it writes the ride and knows nothing of the summaries.
  const changed = { ...ride('a'), title: 'Changed by the old version' };
  db.prepare('UPDATE rides SET json=?, content_hash=? WHERE id=?').run(JSON.stringify(changed), 'other:hash', 'a');
  db.prepare("DELETE FROM rides WHERE id='d'").run();
  db.close();
  const again = new LocalStore({ dir: s.dir });
  try { assert.deepEqual(again.appState().rides.map(r => r.title), ['Changed by the old version', 'Ride b', 'Ride c']); assert.equal(again.appState().summariesPending, 1); } finally { again.close(); }
});

test('a background backup is the same file as before: one checksum, one gzip stream, every sample', async t => {
  const s = fixture(t, [ride('a', 1500, { title: 'Quotes " and \\ and é 🚴 ],[{' }), ride('b', 3), ride('c', 0)]);
  s.update(request(s, { dbPut: [{ key: 'strava_restore:1', idb: [ride('a', 20)] }] })); clearTimeout(s.backupTimer);
  const made = await s.backupInBackground('manual'), file = s.snapshotFile(made.name);
  assert.equal(made.rides, 3); assert.equal(made.reason, 'manual'); assert.equal(s.backupPending, false);
  // Read the way earlier versions and browsers do.
  const value = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8')), { storageBackup, ...payload } = value;
  assert.equal(storageBackup.checksum, crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex'));
  assert.deepEqual(payload.history, s.rides()); assert.deepEqual(payload.settings, s.settings()); assert.deepEqual(payload.dbSettings, s.dbSettings());
  assert.deepEqual(JSON.parse(await new Response(new Blob([fs.readFileSync(file)]).stream().pipeThrough(new DecompressionStream('gzip'))).text()), value);
  assert.deepEqual((await s.preview(made.name)).samples, 1503);
  const before = stored(s).map(r => r.json);
  s.update(request(s, { del: ['a'] })); clearTimeout(s.backupTimer);
  s.restore(request(s, { name: made.name })); clearTimeout(s.backupTimer);
  assert.deepEqual(stored(s).map(r => r.json), before);
});

test('older backups go only after the new one was read back, and never when that fails', async t => {
  let now = Date.parse('2026-01-01T08:00:00Z');
  const s = fixture(t, [ride('a', 10)], { clock: () => new Date(now) });
  for (let i = 0; i < 20; i++) { now += 1000; s.backup('manual'); }
  const files = s.backupFiles();
  const run = s.runWorker.bind(s);
  s.runWorker = async job => { if (job.op === 'backup') throw new Error('The new backup does not match the saved data.'); return run(job); };
  now += 1000; await assert.rejects(s.backupInBackground('automatic'), /does not match/);
  assert.deepEqual(s.backupFiles(), files);
  s.runWorker = run;
  // A backup nobody has read yet: nothing is removed until it is known what it is.
  fs.copyFileSync(s.snapshotFile(files[0]), path.join(s.backupDir, 'apex_2025-12-01T08-00-00-000Z_0badcafe.json.gz'));
  now += 1000; await s.backupInBackground('automatic');
  assert.equal(s.backupFiles().length, files.length + 2);
  assert.equal(s.backups({ read: false }).files.find(f => f.checking).at, '2025-12-01T08:00:00.000Z');
  await s.readNewBackups(); s.pruneBackups({ read: false });
  assert.ok(s.backupFiles().length < files.length + 2); assert.ok(!s.backups({ read: false }).files.some(f => f.checking));
});

test('saves made while a backup runs are in the next one; stopping the server waits for it', async t => {
  const s = fixture(t);
  s.scheduleBackup(3600000);
  const running = s.backupInBackground('automatic');
  await Promise.resolve();
  s.update(request(s, { put: [ride('late', 12)] }));
  await running;
  assert.equal(s.backupPending, true);
  await s.flushBackup();
  const newest = s.readSnapshot(path.join(s.backupDir, s.backupFiles()[0]));
  assert.ok(newest.payload.history.some(r => r.id === 'late' && r.samples.length === 12));
  assert.equal(s.backupPending, false);
});

test('a cut-off or altered backup is refused; reading works however its bytes arrive', async t => {
  const dir = folder(t), file = path.join(dir, 'x.json.gz');
  const payload = { app: 'APEX VELO LAB', exportedAt: '2026-10-01T08:00:00.000Z', skipped: undefined, health: null, history: new JsonTexts(() => [ride('a', 40), ride('b', 0)].map(r => JSON.stringify(r))), settings: { apex_x: '{"history":[1,"]"]}' }, dbSettings: [{ key: 'k', v: '}{' }] };
  const checksum = writeSnapshotFile(file, payload, 'manual');
  const { payload: _, ...info } = readSnapshotFile(file);
  assert.equal(info.checksum, checksum); assert.deepEqual([info.rides, info.samples, info.settings, info.verified], [2, 40, 1, true]);
  assert.deepEqual(await inspectSnapshotFile(file), info);
  const text = zlib.gunzipSync(fs.readFileSync(file)), value = JSON.parse(text.toString('utf8'));
  for (const size of [1, 2, 3, 7, 64, 1000]) {
    const got = {}, split = new JsonSplitter({ onValue: (k, b) => { got[k] = JSON.parse(b); }, onList: k => { got[k] = []; }, onItem: (k, b) => got[k].push(JSON.parse(b)) });
    for (let i = 0; i < text.length; i += size) split.push(Buffer.from(text.subarray(i, i + size)));
    split.end(); assert.deepEqual(got, value);
  }
  const whole = fs.readFileSync(file), write = b => fs.writeFileSync(file, b);
  const refused = async (why) => { assert.throws(() => readSnapshotFile(file), undefined, why); await assert.rejects(inspectSnapshotFile(file), undefined, why); };
  write(whole.subarray(0, whole.length - 20)); await refused('cut off');
  for (const bad of ['', '[]', '{"app":"APEX VELO LAB"}', '{"app":"APEX VELO LAB","history":[1,]}', '{"app":"APEX VELO LAB","history":[{"id":1}]}', '{"app":"Other","history":[]}', text.subarray(0, -2), Buffer.concat([text, Buffer.from('{}')]), text.toString('utf8').replace('"power":201', '"power":999')]) { write(zlib.gzipSync(bad)); await refused(String(bad).slice(0, 40)); }
});

test('Backup JSON has every ride with its samples and no restore points', t => {
  const s = fixture(t); s.update(request(s, { dbPut: [{ key: 'k', v: 1 }] }));
  const file = JSON.parse([...s.exportPieces()].join(''));
  assert.deepEqual(file.history, s.rides()); assert.equal(file.app, 'APEX VELO LAB'); assert.equal('dbSettings' in file, false);
  assert.equal(file.activeProfileId, 'rider'); assert.equal(file.profiles[0].name, 'Fixture');
});
