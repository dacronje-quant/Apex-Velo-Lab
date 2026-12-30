const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// js/velo-dedupe.js and js/velo-analytics.js as the page loads them (shared globals).
const js = (n) => fs.readFileSync(path.join(__dirname, '../js', `${n}.js`), 'utf8');
const ctx = vm.createContext({ console });
vm.runInContext(`${['velo-metrics', 'velo-dedupe', 'velo-analytics'].map(js).join('\n')};globalThis.D = VeloDedupe; globalThis.A = VeloAnalytics;`, ctx);
const { D, A } = ctx;

const strava = (o = {}) => ({ id: 'strava_1', source: 'Strava', stravaActivityId: '1', strava: { state: 'imported', activityId: '1' }, date: '2026-05-02T14:30:00Z', activityType: 'ride', duration: 3600, avgWatts: 150, avgHr: 140, avgCadence: 88, distanceKm: 30, tss: 60, ...o });
const file = (o = {}) => ({ id: 'ride_fit_1', source: 'HealthFit FIT', strava: { state: 'found', activityId: '1' }, date: '2026-05-02T16:30:00Z', duration: 3612, avgWatts: 149, avgHr: 140, avgCadence: 88, distanceKm: 30, tss: 58, ...o });
const ids = (list) => [...list].map(r => r.id);

test('a HealthFit file and the Strava import of one ride count once, as the copy with the true start time', () => {
  assert.deepEqual(ids(D.countOnce([strava(), file()])), ['strava_1']);
  assert.deepEqual(ids(D.countOnce([file(), strava()])), ['strava_1'], 'whatever the order');
});

test('the copy with more recorded channels stands for the ride', () => {
  assert.deepEqual(ids(D.countOnce([strava({ avgWatts: 0 }), file()])), ['ride_fit_1'], 'power beats the clock');
  assert.deepEqual(ids(D.countOnce([strava({ avgHr: 0 }), file()])), ['ride_fit_1']);
});

test('two rides recorded in this app are never copies of each other', () => {
  const here = (id) => strava({ id, source: 'APEX VELO Cockpit' });
  assert.deepEqual(ids(D.countOnce([here('a'), here('b'), strava({})])), ['a', 'b']);
});

test('recorded second-by-second power is never replaced by a summary-only import', () => {
  const summary = strava({ avgWatts: 150 });
  assert.deepEqual(ids(D.countOnce([summary, file({ sampleSummary: { n: 3600 } })])), ['ride_fit_1']);
  assert.deepEqual(ids(D.countOnce([strava({ sampleSummary: { n: 3600 } }), file({ sampleSummary: { n: 3600 } })])), ['strava_1']);
  assert.deepEqual(ids(D.countOnce([summary, file({ avgWatts: 0, sampleSummary: { n: 3600 } })])), ['strava_1'], 'samples without power do not count');
});

test('a ride recorded in this app is never the one left out', () => {
  const own = { id: 'own', source: 'APEX VELO Cockpit', strava: { state: 'sent', activityId: '1' }, date: '2026-05-02T14:30:01Z', duration: 3000, avgWatts: 150, tss: 50 };
  assert.deepEqual(ids(D.countOnce([strava(), own, file()])), ['own']);
});

test('only records of the same Strava activity are copies, and nothing is changed or removed', () => {
  const a = strava(), b = file({ strava: undefined }), c = strava({ id: 'strava_2', stravaActivityId: '2', strava: { activityId: '2' } });
  const list = [a, b, c], out = D.countOnce(list);
  assert.equal(out, list, 'no copies: the same array');
  const doubled = [strava(), file()], before = JSON.stringify(doubled);
  D.countOnce(doubled);
  assert.equal(doubled.length, 2);
  assert.equal(JSON.stringify(doubled), before);
  assert.deepEqual(ids(D.countOnce([])), []);
  assert.deepEqual(ids(D.countOnce(null)), []);
});

test('fitness, fatigue and daily load take a doubled ride once', () => {
  const day = (n) => new Date(Date.now() - n * 86400000).toISOString();
  const rides = [1, 3, 5].flatMap(n => [
    strava({ id: `s${n}`, stravaActivityId: String(n), strava: { activityId: String(n) }, date: day(n) }),
    file({ id: `f${n}`, strava: { activityId: String(n) }, date: day(n) })
  ]);
  const pmc = new A(200, 75).calculatePmcHistory(rides, 0), once = new A(200, 75).calculatePmcHistory(rides.filter(r => r.source === 'Strava'), 0);
  assert.equal(pmc.tssData.reduce((a, v) => a + v, 0), 180);
  assert.equal(pmc.currentCtl, once.currentCtl);
  assert.equal(pmc.currentAtl, once.currentAtl);
});
