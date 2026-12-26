// My Training on the phone (src/native-training.js): the climb that stands for the plan, the figures of a lift, and
// what the home-screen widget gets from it. The plan's own rules are tested in tests/velo-training.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planRidge, liftFigure, planSport } from '../src/native-training.js';
import { glanceData } from '../src/native-home.js';
import { SPORTS } from '../src/native-sport.js';

test('the plan as a climb: a summit a week, each higher, lower in a lighter week, down behind the last', () => {
  assert.equal(planRidge([]), null);
  const at = (v, k, weeks) => v[Math.round((.07 + (.86 - .07) * k / (weeks - 1)) * (v.length - 1))];
  const even = planRidge(Array(10).fill(false), { n: 400 }), eased = planRidge(Array.from({ length: 10 }, (_, i) => i === 3), { n: 400 });
  for (let k = 1; k < 10; k++) assert.ok(at(even, k, 10) > at(even, k - 1, 10), `week ${k + 1} is higher`);
  assert.ok(at(eased, 3, 10) < at(even, 3, 10) - .08, 'a lighter week is a lower summit');
  assert.ok(even[even.length - 1] < at(even, 9, 10) - .3, 'it falls away behind the last week');
  for (const n of [1, 4, 26]) for (const h of planRidge(Array(n).fill(false))) assert.ok(h >= 0 && h <= 1, `${n} weeks: ${h}`);
});

test('a lift\'s figures: sets, reps and kilos; sets that differ are named in full, warm-ups apart', () => {
  const text = () => 'in words';
  assert.deepEqual(liftFigure({ sets: 3, target: 9, weight: 72.5 }, text), { sets: '3 × 9', kg: 72.5, text: '' });
  assert.deepEqual(liftFigure({ sets: 3, target: 12, weight: null }), { sets: '3 × 12', kg: null, text: '' }, 'no weight known, none claimed');
  const set = (reps, weight, type = 'normal') => ({ reps, weight, type });
  assert.deepEqual(liftFigure({ setList: [set(5, 100), set(5, 100)] }, text), { sets: '2 × 5', kg: 100, text: '' });
  assert.deepEqual(liftFigure({ setList: [set(8, 40, 'warmup'), set(5, 100), set(5, 100)] }, text), { sets: '2 × 5', kg: 100, text: 'in words' });
  assert.deepEqual(liftFigure({ setList: [set(5, 100), set(8, 85)] }, text), { sets: '2 sets', kg: null, text: 'in words' });
});

test('every sport of the plan has the colour it has in the rest of the app', () => {
  assert.equal(planSport({ sport: 'lift' }), SPORTS.strength); assert.equal(planSport({ sport: 'ride' }), SPORTS.ride); assert.equal(planSport({ sport: 'run' }), SPORTS.run);
  assert.equal(planSport(null), SPORTS.other);
});

test('widget: with My Training running its sessions are shown; only a ride can be started, rest and lifts have no button', () => {
  const s = (sport, title, min, status = 'planned') => ({ id: title, sport, title, min, status });
  const lift = s('lift', 'Upper body', 50), run = s('run', 'Easy run', 30), ride = s('ride', 'Sweet spot ride', 60);
  const days = new Map([['2026-12-26', [lift]], ['2026-12-27', [run, ride]], ['2026-12-29', [s('run', 'Missed run', 30, 'missed')]]]);
  const mine = { on: true, now: () => ({}), byDay: () => days, today: () => ({ open: [{ s: lift, x: { ...lift, min: 35 }, d: {}, rest: false }], done: [], next: ride }) };
  const app = { blockPlanner: { block: {}, sessionsByDate: () => { throw new Error('the cycling plan is not asked'); } } };
  const at = (training) => glanceData({ app, win: { ApexNative: { training } }, today: {}, now: new Date(2026, 11, 26, 9) }).sessions; // a Saturday
  const g = at(mine);
  assert.equal(Object.keys(g).length, 9, 'to the end of next week');
  assert.deepEqual([g['2026-12-26'].title, g['2026-12-26'].rest], ['Upper body', true]);
  assert.match(g['2026-12-26'].meta, /^35 min/, 'as eased by the check-in');
  assert.deepEqual([g['2026-12-27'].title, !!g['2026-12-27'].rest], ['Sweet spot ride', false], 'the ride first: it can be started');
  assert.match(g['2026-12-27'].meta, /2 sessions/);
  assert.deepEqual([g['2026-12-28'].title, g['2026-12-28'].rest], ['Rest day', true]);
  assert.equal(g['2026-12-29'].title, 'Rest day', 'a missed session is not planned any more');
  const rest = at({ ...mine, today: () => ({ open: [{ s: ride, x: ride, d: { title: 'Rest today' }, rest: true }], done: [], next: null }) });
  assert.deepEqual([rest['2026-12-26'].title, rest['2026-12-26'].rest], ['Rest today', true], 'ill: no ride to start');
  assert.equal(at({ ...mine, today: () => ({ open: [], done: [{}], next: null }) })['2026-12-26'].title, 'Done for today');
});
