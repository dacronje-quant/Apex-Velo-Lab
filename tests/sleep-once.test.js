'use strict';
/**
 * One night is counted once (js/velo-health.js and the PC database): overlapping stages from two sources, a night
 * sent again with other times, totals longer than the night, and nights that were stored doubled. Made-up data.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const H = require('../js/velo-health.js');
const VeloSync = require('../js/velo-sync.js');

const p2 = (n) => String(n).padStart(2, '0');
/** Minutes after midnight of 27 September 2026 as the export writes them. */
const at = (m, zone = '+0200') => `2026-09-${27 + Math.floor(m / 1440)} ${p2(Math.floor(m / 60) % 24)}:${p2(Math.floor(m) % 60)}:${p2(Math.round((m % 1) * 60))} ${zone}`;
const seg = (value, a, b, source) => ({ startDate: at(a), endDate: at(b), value, qty: (b - a) / 60, ...(source ? { source } : {}) });
// Asleep 23:00-07:00: 7.5 h asleep (3 core, 1.5 deep, 3 REM) and half an hour awake.
const night = (source, o = 0) => [seg('Core', 1380 + o, 1560 + o, source), seg('Awake', 1560 + o, 1590 + o, source), seg('Deep', 1590 + o, 1680 + o, source), seg('REM', 1680 + o, 1860 + o, source)];
const payload = (data) => ({ data: { metrics: [{ name: 'sleep_analysis', units: 'hr', data }] } });
const storeOf = (...sends) => sends.reduce((st, data) => H.merge(st, H.parsePayload(payload(data))).store, H.emptyStore());
const last = (...sends) => H.daily(storeOf(...sends)).pop();
const hours = (d) => [d.sleepH, d.coreH, d.deepH, d.remH, d.awakeH];
const REAL = [7.5, 3, 1.5, 3, 0.5];

test('stages: a watch and a sleep app recording the same night count once', () => {
  assert.deepEqual(hours(last(night('Watch'))), REAL);
  assert.deepEqual(hours(last([...night('Watch'), ...night('Sleep app', 2)])), REAL, 'two minutes apart');
  assert.deepEqual(hours(last([...night('Watch'), ...night('Phone')])), REAL, 'the same times');
  assert.deepEqual(hours(last([...night('Watch'), ...night('App A', 3), ...night('App B', 7)])), REAL, 'three sources');
  assert.equal(last([...night('Watch'), ...night('Sleep app', 60)]).sleepH, 7.5, 'even an hour apart');
});

test('stages: a source without stages never replaces or adds to one with stages', () => {
  const phone = [seg('InBed', 1350, 1890, 'Phone'), seg('Asleep', 1370, 1870, 'Phone')];
  assert.deepEqual(hours(last([...phone, ...night('Watch')])), REAL);
  assert.equal(last(phone).sleepH, 8.3, 'alone it is used');
  assert.equal(last([seg('InBed', 1350, 1890, 'Phone')]), undefined, 'time in bed is not sleep');
});

test('stages: a night sent again with other times replaces the first', () => {
  assert.deepEqual(hours(last(night('Watch'), night('Watch'))), REAL, 'the same data twice');
  assert.deepEqual(hours(last([seg('Core', 1380, 1500, 'Watch')], night('Watch'))), REAL, 'a stage that was still going on');
  assert.deepEqual(hours(last(night(), night('Watch'))), REAL, 'stored before the source was part of the key');
  assert.equal(last([...night(), ...night('', 2)]).sleepH, 7.5, 'no source at all: every minute still counts once');
});

test('stages: naps and a night split in two still count', () => {
  const nap = [seg('Core', 2280, 2340, 'Watch')];
  assert.equal(last([...night('Watch'), ...nap]).sleepH, 8.5, 'a nap of an hour');
  assert.equal(last([...night('Watch'), seg('Core', 2280, 2340, 'Sleep app')]).sleepH, 8.5, 'a nap only the other source has');
  assert.equal(last([...night('Watch'), ...night('Sleep app', 2), ...nap, seg('Core', 2282, 2341, 'Sleep app')]).sleepH, 8.5, 'both recorded both');
  assert.equal(last([seg('Core', 1380, 1500, 'Watch'), seg('Core', 1620, 1860, 'Watch')]).sleepH, 6, 'two hours up in between');
});

test('stages: real hours when the clocks change', () => {
  // 24 -> 25 October 2026 in Europe: 03:00 +0200 becomes 02:00 +0100. Asleep 23:00-07:00 is nine hours.
  const rows = [{ startDate: '2026-10-24 23:00:00 +0200', endDate: '2026-10-25 02:30:00 +0200', value: 'Core', qty: 3.5, source: 'Watch' },
    { startDate: '2026-10-25 02:30:00 +0200', endDate: '2026-10-25 02:30:00 +0100', value: 'Deep', qty: 1, source: 'Watch' },
    { startDate: '2026-10-25 02:30:00 +0100', endDate: '2026-10-25 07:00:00 +0100', value: 'REM', qty: 4.5, source: 'Watch' }];
  assert.deepEqual([last(rows).sleepH, last(rows).deepH], [9, 1]);
});

test('the hypnogram shows one night, not two on top of each other', () => {
  const segs = H.sleepSegments(storeOf([...night('Watch'), ...night('Sleep app', 2)]), '2026-09-28');
  assert.deepEqual(segs, [{ stage: 'core', a: 1380, b: 1560 }, { stage: 'awake', a: 1560, b: 1590 }, { stage: 'deep', a: 1590, b: 1680 }, { stage: 'rem', a: 1680, b: 1860 }]);
});

const row = (k, source, extra = {}) => ({ date: at(1860), totalSleep: 7.5 * k, core: 3 * k, deep: 1.5 * k, rem: 3 * k, awake: 0.5 * k, sleepStart: at(1380), sleepEnd: at(1860), source, ...extra });

test('per-night rows: a total longer than the night gets its real hours back', () => {
  assert.deepEqual(hours(last([row(1, 'Watch')])), REAL);
  assert.deepEqual(hours(last([row(2, 'Watch|Sleep app')])), REAL, 'added up by the export app');
  assert.deepEqual(hours(last([row(2, 'Watch|Sleep app'), row(1, 'Watch')])), REAL);
  assert.equal(last([row(1, 'Watch', { awake: 1.2 })]).sleepH, 7.5, 'awake before falling asleep is outside the night: nothing changes');
  assert.equal(last([row(2, 'Watch', { sleepStart: undefined, sleepEnd: undefined })]).sleepH, 15, 'without times there is nothing to compare with');
});

test('nights stored doubled are repaired when read, real ones are left alone', () => {
  const s = { rhr: 50, hrv: 60, sleepH: 15, deepH: 3, remH: 6, coreH: 6, awakeH: 1, bed: 1380, wake: 420 };
  const day = (summary, src) => H.summarizeDay('2026-09-28', { summary, ...(src ? { src } : {}) });
  for (const src of [undefined, 'apple', 'merged', 'healthconnect']) assert.deepEqual(hours(day(s, src)), REAL, String(src));
  assert.deepEqual([day(s).rhr, day(s).hrv, day(s).bed, day(s).wake], [50, 60, 1380, 420]);
  assert.deepEqual(day(day(s)), day(s), 'repairing twice changes nothing');
  const fine = { ...s, sleepH: 7.5, deepH: 1.5, remH: 3, coreH: 3, awakeH: 0.5 };
  assert.equal(H.fitSummary(fine), fine);
  assert.equal(day({ ...fine, sleepH: 10 }, 'healthconnect').sleepH, 10, 'Health Connect gives the main sleep\'s times: 2.5 h of naps are possible');
  assert.equal(day({ sleepH: 15, bed: null, wake: null }, 'icu').sleepH, 15, 'no times to compare with');
});

test('sync: a doubled Apple Health night from another device is repaired in the merged days', () => {
  const rows = [{ day: '2026-09-28', source: 'apple', updatedAt: 1, data: { src: 'apple', summary: { rhr: 50, hrv: 60, hrvKind: 'sdnn', sleepH: 15, deepH: 3, remH: 6, coreH: 6, awakeH: 1, bed: 1380, wake: 420 } } }];
  assert.deepEqual(hours(VeloSync.buildHealthStore(rows, {}, H).days['2026-09-28'].summary), REAL);
});

test('PC database: the coach reads the real hours, for new and for stored nights', (t) => {
  const { LocalStore } = require('../scripts/sqlite-store.cjs');
  const { executeTool } = require('../scripts/ai-tools.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-sleep-'));
  const store = new LocalStore({ dir });
  t.after(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const doubled = { src: 'apple', summary: { rhr: 50, hrv: 60, hrvKind: 'sdnn', sleepH: 15, deepH: 3, remH: 6, coreH: 6, awakeH: 1, bed: 1380, wake: 420 } };
  store.putWellnessDays('apple', { '2026-09-28': doubled });
  store.analytics.syncWellness();
  assert.equal(store.db.prepare("SELECT sleep_h FROM wellness_index WHERE day='2026-09-28'").get().sleep_h, 7.5);
  assert.equal(store.db.prepare("SELECT sleep_h FROM wellness_by_source WHERE day='2026-09-28'").get().sleep_h, 7.5);

  const RawHealth = require('../scripts/raw-health.cjs');
  const rows = [...night('Watch'), row(2, 'Watch|Sleep app')];
  store.analytics.ingestRawHealth(RawHealth.parseHealthAutoExportPayload(payload(rows)));
  store.analytics.ingestRawHealth(RawHealth.parseApexHealthStoreRaw(storeOf(night())));   // stored before the source was kept
  store.analytics.ingestRawHealth(RawHealth.parseApexHealthStoreRaw(storeOf(night('Watch'))));
  const count = store.db.prepare("SELECT COUNT(*) AS n, SUM(duration_min) AS min FROM health_sleep_sessions WHERE kind='stage'").get();
  assert.deepEqual([count.n, count.min], [4, 480], 'each stage is stored once');
  const n = store.db.prepare("SELECT duration_min, deep_h, awake_h FROM health_sleep_sessions WHERE kind='night'").get();
  assert.deepEqual([n.duration_min, n.deep_h, n.awake_h], [450, 1.5, 0.5]);
  const seen = executeTool(store, 'get_health_readings', { metric: 'sleep', date: '2026-09-28' });
  assert.equal(seen.sleepSessions.length, 5);
  assert.match(seen.sleepNote, /never add them up/);
});
