// Lifting sessions from the coach chat (js/velo-lift-coach.js): which messages ask for one, what the AI is told, and
// what is made of its answer - names Hevy knows, weights the rider's own lifts support, and the plan's own titles.
const { test } = require('node:test');
const assert = require('node:assert/strict');
global.VeloMetrics = require('../js/velo-metrics.js');
for (const [k, f] of [['VeloStrengthAnalytics', 'velo-strength-ana'], ['VeloHevySync', 'velo-hevy-sync'], ['VeloTraining', 'velo-training'], ['VeloLiftCoach', 'velo-lift-coach']]) {
  const m = require(`../js/${f}.js`);
  global[k] = typeof m === 'function' ? m : m[k] || global[k];
}
const L = global.VeloLiftCoach, T = global.VeloTraining, H = global.VeloHevySync, C = require('../js/velo-coach-chat.js');

const TODAY = '2026-12-22';
const lift = (back, ...ex) => ({
  id: `l${back}`, sport: 'lift', day: T.addDays(TODAY, -back), min: 60, title: 'Gym', heavyLegs: true,
  lifts: ex.map(([title, kg, reps]) => ({ title, rawTitle: title, muscleGroup: 'legs', sets: 3, bestSetWeightKg: kg, bestWeightKg: kg, bestReps: reps, bestE1rmKg: kg * (1 + reps / 30), avgRpe: 8 }))
});
const HEVY = [['S', 'Squat (Barbell)'], ['B', 'Bench Press (Barbell)'], ['P', 'Pull Up', 'reps_only'], ['F', 'Face Pull'], ['K', 'Plank', 'duration']].map(([id, title, type]) => ({ id, title, type: type || 'weight_reps', custom: false }));
const ctx = (extra = {}) => {
  const env = { today: TODAY, activities: [lift(3, ['Squat (Barbell)', 100, 5], ['Bench Press (Barbell)', 80, 8]), lift(10, ['Squat (Barbell)', 97.5, 5])], readiness: null, blockSessions: [], ftp: 210, weightKg: 80, ftpHistory: [] };
  return { words: '', earlier: '', said: '', state: T.emptyState(), env, sessions: [{ id: '2026-12-21_lift1', date: TODAY, kind: 'legsA', title: 'Full body, squat focus', min: 55, rows: [] }], hevy: { exercises: HEVY, routines: [] }, own: '', ...extra };
};
const answer = (exercises, w = {}) => JSON.stringify({ reply: 'Here you go.', workouts: [{ title: 'Push day', planId: null, minutes: 45, why: 'x', evidence: ['volume', 'made-up'], exercises, ...w }] });
const ex = (name, sets, extra = {}) => ({ name, repRange: [6, 10], repsInReserve: 2, restSec: 150, superset: null, sets: sets.map(([weightKg, reps, type = 'normal']) => ({ type, weightKg, reps })), note: 'n', ...extra });

test('a gym request is recognised, a question or a ride is not', () => {
  for (const t of ['make me a push day', 'Create a Hevy workout for tomorrow', 'can you build a 45 min full body session', 'update my Hevy routine', 'leg day please'.replace('leg', 'a leg')]) assert.equal(L.wantsLift(t), true, t);
  for (const t of ['how was my last leg day?', 'should I do a push day today?', 'make me a 60 min sweet spot ride', 'build a leg workout on the bike', 'why am I tired']) assert.equal(L.wantsLift(t), false, t);
  assert.equal(L.wantsLift('push day, 45 min', 'workout'), true);
  assert.equal(L.wantsLift('45 min, legs tired', 'workout'), false);
  assert.equal(L.looksLikeLift('Squat 3x5 at 100 kg, then bench press 3x8'), true);
  assert.equal(L.looksLikeLift('4x8 min at 105% of FTP'), false);
});

test('the AI gets the words, the plan, the lifts, the Hevy names and the pasted plan', () => {
  const p = L.buildPrompt(ctx({ words: 'shorter please', own: 'Tue Lift A squat 3x5', hevy: { exercises: HEVY, routines: [{ title: 'Apex: Push day', exercises: [{ title: 'Bench Press (Barbell)', sets: [{ type: 'normal', weight_kg: 80, reps: 8 }] }] }] } }));
  for (const s of ['shorter please', '2026-12-21_lift1', 'Tue Lift A squat 3x5', 'best 100 kg x 5', '"Apex: Push day": Bench Press (Barbell) 1 sets at 80 kg', 'Face Pull']) assert.ok(p.includes(s), s);
  assert.ok(!p.includes('Plank'), 'timed exercises cannot be sent, so they are not offered');
  assert.ok(L.buildPrompt(ctx({ own: 'x'.repeat(90000), hevy: { exercises: Array.from({ length: 500 }, (_, i) => ({ id: `${i}`, title: `Some Long Exercise Name ${i} (Barbell)`, type: 'weight_reps' })), routines: [] } })).length < 100000, 'fits the server limit');
});

test('an answer becomes checked sessions', () => {
  const r = L.read('```json\n' + answer([ex('bench press (barbell)', [[40, 8, 'warmup'], [80, 9], [80, 9]]), ex('Pull Up', [[20, 8]]), ex('Moon Press', [[50, 8]])]) + '\n```', ctx());
  const s = r.lifts[0], [bench, pull, moon] = s.rows;
  assert.equal(r.reply, 'Here you go.');
  assert.deepEqual([s.title, s.planId, s.min, s.evidence], ['Push day', null, 45, ['volume']]);
  assert.deepEqual([bench.name, bench.sets, bench.weight, bench.target, bench.setList.length], ['Bench Press (Barbell)', 2, 80, 9, 3]);
  assert.equal(L.setsText(bench), '2 x 9 at 80 kg, after 1 warm-up set');
  assert.equal(pull.weight, null, 'Hevy takes no weight for this one');
  assert.equal(moon.unknown, true);
  assert.match(s.notes.join(' '), /Not in your Hevy list.*Moon Press/);
});

test('weights stay within what the rider has lifted, unless they typed the number', () => {
  const heavy = answer([ex('Squat (Barbell)', [[200, 5]])]);
  const low = L.read(heavy, ctx()).lifts[0];
  assert.equal(low.rows[0].weight, 105);
  assert.match(low.notes.join(' '), /200 kg was more than your lifts support/);
  assert.equal(L.read(answer([ex('Squat (Barbell)', [[120, 1]])]), ctx()).lifts[0].notes.length, 0, 'a fair attempt at a best is left alone');
  assert.equal(L.read(heavy, ctx({ words: 'squat 200 kg for 5' })).lifts[0].rows[0].weight, 200);
  const first = L.read(answer([ex('Face Pull', [[25, 12]])]), ctx()).lifts[0].rows[0];
  assert.equal(first.weight, null, 'no record: no made-up weight');
  assert.match(first.why, /No record of this lift/);
  assert.equal(L.read(answer([ex('Face Pull', [[25, 12]])]), ctx({ said: 'Face Pull: 3 x 12 at 25 kg' })).lifts[0].rows[0].weight, 25);
  assert.equal(L.read(answer([ex('Face Pull', [[25, 12]])]), ctx({ own: 'face pull 25' })).lifts[0].rows[0].weight, 25, 'a weight from their own plan counts');
  assert.equal(L.read(heavy, ctx({ own: 'long ride 200 km' })).lifts[0].rows[0].weight, 105, 'but it does not lift the limit');
});

test('a tailored plan session keeps its title, so Hevy updates it; two sessions never share one', () => {
  const p = JSON.parse(answer([ex('Squat (Barbell)', [[100, 5]])], { planId: '2026-12-21_lift1', title: 'Other' }));
  p.workouts.push(JSON.parse(JSON.stringify(p.workouts[0])), { ...p.workouts[0], planId: 'nope', title: 'Apex: Other' });
  const { lifts } = L.read(JSON.stringify(p), ctx());
  assert.deepEqual(lifts.map((x) => [x.title, x.planId]), [['Full body, squat focus', '2026-12-21_lift1'], ['Other', null], ['Other 2', null]]);
});

test('a question back is an answer without a session; nonsense is an error', () => {
  assert.deepEqual(L.read('{"reply":"Which equipment do you have?","workouts":[]}', ctx()), { reply: 'Which equipment do you have?', lifts: [] });
  assert.throws(() => L.read('sorry', ctx()));
  assert.throws(() => L.read('{"workouts":[{"exercises":[{"name":"Squat (Barbell)","sets":[]}]}]}', ctx()));
});

test('without an AI: the planned session, the day the words name, or the day that is due', () => {
  assert.equal(L.offline(ctx()).lifts[0].planId, '2026-12-21_lift1');
  const free = L.offline(ctx({ sessions: [], words: 'push day' })).lifts[0];
  assert.equal(free.title, 'Upper body');
  assert.ok(free.rows.length >= 5);
  assert.equal(L.offline(ctx({ sessions: [] })).lifts[0].title, 'Upper body', 'legs were last');
});

test('the routine for Hevy keeps warm-ups, different sets, rests and pairs', () => {
  const pair = { superset: 'A' };
  const rows = L.read(answer([ex('Squat (Barbell)', [[60, 5, 'warmup'], [100, 5], [95, 8]], pair), ex('Bench Press (Barbell)', [[80, 8]], pair), ex('Moon Press', [[null, 8]], { superset: 'B' }), ex('Face Pull', [[null, 12]], { superset: 'B' })]), ctx()).lifts[0].rows;
  const { routine, missing } = H.buildRoutine({ title: 'Push day', rows, list: HEVY });
  assert.deepEqual(missing, ['Moon Press']);
  assert.deepEqual(routine.exercises[0].sets, [{ type: 'warmup', weight_kg: 60, reps: 5 }, { type: 'normal', weight_kg: 100, reps: 5 }, { type: 'normal', weight_kg: 95, reps: 8 }]);
  assert.deepEqual(routine.exercises.map((x) => x.superset_id), [0, 0, undefined], 'a partner that was left out ends the pair');
  assert.equal(routine.exercises[0].rest_seconds, 150);
});

test('a session from the chat takes the place of the planned one, is eased and can be undone', () => {
  const rows = L.read(answer([ex('Bench Press (Barbell)', [[40, 8, 'warmup'], [80, 8], [80, 8]])]), ctx()).lifts[0].rows, { env } = ctx();
  const s = { id: '2026-12-21_lift1', kind: 'legsA', sport: 'lift', date: TODAY }, state = T.parse({ ...T.emptyState(), startedAt: TODAY, custom: { [s.id]: { kind: 'legsA', rows, eased: false, at: 1 } } });
  assert.equal(T.liftPlan(s, state, env)[0].name, 'Bench Press (Barbell)');
  const eased = T.liftPlan(s, state, env, { ease: true })[0];
  assert.deepEqual([eased.sets, eased.setList.length], [1, 2]);
  assert.ok(T.liftPlan({ ...s, kind: 'upper' }, state, env).length > 1, 'another kind of day is not replaced');
  assert.ok(T.liftPlan(s, { ...state, custom: { [s.id]: { at: 2 } } }, env).length > 1);
  assert.deepEqual(Object.keys(T.compact(state, '2027-03-01').custom), []);
});

test('the chat reads a session back to the AI', () => {
  const l = L.read(answer([ex('Bench Press (Barbell)', [[80, 8]])]), ctx()).lifts[0], m = [{ role: 'user', content: '', intent: 'lift' }, { role: 'lift', lift: l, sent: 1 }];
  assert.match(C.brief(m), /Coach built: Lifting session "Push day" \(about 45 min\): Bench Press \(Barbell\): 1 x 8 at 80 kg\. Sent to Hevy\./);
  assert.equal(C.historyForApi(m).length, 2);
});
