// The three figures under the readiness on Today: last night's sleep, HRV and resting HR, each against the rider's own
// normal range, and which day they are from when last night's have not arrived.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { TodayScreen } from '../src/native-today.js';

const H = createRequire(import.meta.url)('../../js/velo-health.js');
const TODAY = '2026-11-18', add = (n) => new Date(Date.parse(`${TODAY}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
/** Thirty ordinary nights before today; `last` is today's record. */
const nights = (last, before = {}) => [...Array.from({ length: 30 }, (_, i) => ({ day: add(i - 30), sleepH: 7 + (i % 3) * 0.2, hrv: 44 + (i % 5), rhr: 52 + (i % 3) })).map((d) => (d.day === add(-1) ? { ...d, ...before } : d)), ...(last ? [{ day: TODAY, sleepH: null, hrv: null, rhr: null, ...last }] : [])];
const figures = (days) => { const r = H.readiness(days, TODAY); return { r, f: TodayScreen.prototype.recoveryFigures.call({ win: { VeloHealth: H } }, { healthDays: days }, r) }; };

test('sleep, HRV and resting HR stand side by side, each with its normal range', () => {
  const { r, f } = figures(nights({ sleepH: 7.1, hrv: 46, rhr: 53 }));
  assert.equal(r.day, TODAY); assert.ok(!r.stale);
  assert.deepEqual(f.map((x) => [x.label, x.value, x.unit.trim(), x.word, x.state]), [['Sleep', '7:06', 'h', 'In range', 'ok'], ['HRV', '46', 'ms', 'In range', 'ok'], ['Resting HR', '53', 'bpm', 'In range', 'ok']]);
  for (const x of f) assert.match(x.sub, /^normal [\d:]+–[\d:]+$/);
});

test('out of range says on which side, and only the side that matters is a warning', () => {
  const by = (last) => Object.fromEntries(figures(nights(last)).f.map((x) => [x.label, [x.word, x.state]]));
  const bad = by({ sleepH: 4.5, hrv: 30, rhr: 63 });
  assert.deepEqual(bad.Sleep, ['Short', 'bad']); assert.deepEqual(bad.HRV, ['Low', 'bad']); assert.deepEqual(bad['Resting HR'], ['High', 'bad']);
  const good = by({ sleepH: 9.5, hrv: 70, rhr: 45 });
  assert.deepEqual(good.Sleep, ['Long', 'other']); assert.deepEqual(good.HRV, ['High', 'other']); assert.deepEqual(good['Resting HR'], ['Low', 'other']);
});

test('two evening readings are not last night: yesterday is shown, and said to be yesterday', () => {
  const { r, f } = figures(nights({ hrv: 33, hrvSrc: 'day' }, { sleepH: 7.3, hrv: 47, rhr: 55 }));
  assert.equal(r.day, add(-1)); assert.equal(r.stale, true);
  assert.deepEqual(f.map((x) => x.value), ['7:18', '47', '55']);
});

test('someone who never wears the watch at night still gets a verdict on today', () => {
  const days = nights(null).map((d) => ({ ...d, sleepH: null, rhr: null, hrvSrc: 'day' })).concat([{ day: TODAY, hrv: 45, sleepH: null, rhr: null, hrvSrc: 'day' }]), { r, f } = figures(days);
  assert.equal(r.day, TODAY);
  assert.deepEqual(f.map((x) => x.label), ['HRV'], 'what never comes takes no place');
});

test('a figure that usually comes but is missing keeps its place without a value', () => {
  const { f } = figures(nights({ sleepH: 7, hrv: 45 }));
  assert.deepEqual(f.map((x) => [x.label, x.value, x.word]), [['Sleep', '7:00', 'In range'], ['HRV', '45', 'In range'], ['Resting HR', '', undefined]]);
  assert.equal(f[2].sub, 'no data yet');
});
