'use strict';
// The coach that updates the rider's own plan: what the AI is told, and that nothing it answers goes in unchecked.
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../js/velo-training.js');
const Y = require('../js/velo-year-plan.js');
const P = require('../js/velo-plan-coach.js');
const { samplePlan, START } = require('./sample-plan.cjs');

const day = (n) => T.addDays(START, n), env = (today, activities = []) => ({ today, activities, blockSessions: [], ftp: 200, weightKg: 75 });
const ride = (d, min) => ({ id: `r${d}`, day: d, sport: 'ride', min, title: 'ride', lifts: [], tss: 50, ifac: 0.7, km: 30, load: 50, heavyLegs: false });
const ctx = (words = '', today = day(14), acts = [ride(day(6), 90), ride(day(13), 100)]) => {
  let s = T.followPlan(T.emptyState(), Y.read(JSON.stringify(samplePlan())), env(START), 1);
  for (let d = START; d <= today; d = T.addDays(d, 7)) s = T.ensureWeek(s, env(d, acts));
  return { state: s, env: env(today, acts), words, now: 1000 };
};
const answer = (changes, rest = {}) => JSON.stringify({ summary: 'Two weeks done.', points: [], changes, ...rest });
const id = (n, role) => `${day(7 * n)}_${role}`;

test('the AI is told the plan, what was done, what the rider says and the exact ids', () => {
  const squat = { id: 'l1', day: day(8), sport: 'lift', min: 55, title: 'Squats', tss: 0, ifac: 0, km: 0, load: 50, heavyLegs: true, lifts: [{ title: 'Squat (Barbell)', rawTitle: 'Squat (Barbell)', muscleGroup: 'legs', sets: 3, bestWeightKg: 80, bestReps: 5, avgRpe: 8 }] };
  const c = ctx('I am away next week', day(14), [ride(day(6), 90), squat]), t = P.buildPrompt(c);
  for (const re of [/I am away next week/, /TODAY: 2027-01-18/, new RegExp(id(2, 'key')), new RegExp(id(5, 'long')), /planned 3x5 at 80 kg, did 3 sets, best 80 kg x 5, RPE 8/, /ss 3 11/, /WHAT THE APP'S RULES ALREADY DID/]) assert.match(t, re);
  assert.ok(!t.includes(id(6, 'key')), 'only the weeks it may change');
  assert.ok(!/undefined|NaN|\[object/.test(t));
  assert.match(P.buildPrompt(ctx('', day(77))), /Lake ride 100 km, fixed/);
});

test('good changes become suggestions, a swap stays one change, and accepting them changes only that', () => {
  const c = ctx(), r = P.read(`\`\`\`json\n${answer([
    { op: 'move', session: id(2, 'liftB'), day: day(17), why: 'Swap.' }, { op: 'move', session: id(2, 'key'), day: day(19), why: 'Swap.' },
    { op: 'ride', session: id(3, 'long'), ride: 'ez 60', why: 'Short on time.' }, { op: 'weight', lift: 'Squat (Barbell)', kg: -2.5, why: 'Sore back.' }, { op: 'week', week: day(28), as: 'easy', why: 'Holiday.' }
  ])}\n\`\`\``, c);
  assert.deepEqual(r.left, []);
  assert.deepEqual(r.changes.map((x) => x.title), ['Make week 5 easier', 'Long ride on Sun 31 Jan: 60 min instead of 75 min', 'Squat: 2.5 kg less from now on', 'Move bench day to Thu 21 Jan and sweet spot 3 × 11 min to Sat 23 Jan']);
  let s = { ...c.state, review: { monday: day(14), at: 1, summary: r.summary, points: [], changes: r.changes, left: [] } };
  const list = T.suggestions(s, c.env).filter((x) => /^coach_/.test(x.key));
  assert.equal(list.length, 4);
  for (const x of list) s = T.accept(s, x, c.env.today);
  const w = T.viewWeek(s, day(14), c.env).sessions, at = (role) => w.find((x) => x.role === role);
  assert.equal(at('liftB').date, day(17));
  assert.equal(at('key').date, day(19));
  assert.equal(T.liftPlan(at('liftA'), s, c.env)[0].plan - T.liftPlan(at('liftA'), s, c.env)[0].weight >= 2.5, true);
  assert.equal(s.weeks[day(21)].sessions.find((x) => x.id === id(3, 'long')).min, 60);
  assert.equal(s.weeks[day(28)].as, 'easy');
  assert.deepEqual(T.suggestions(s, c.env).filter((x) => /^coach_/.test(x.key)), [], 'what was accepted is not asked again');
});

test('unsafe, impossible or made-up changes are left out and the rider sees why', () => {
  const c = ctx(), r = P.read(answer([
    { op: 'ride', session: id(2, 'key'), ride: 'vo 6 5' }, { op: 'run', session: id(2, 'run'), km: 12 }, { op: 'weight', lift: 'Squat (Barbell)', kg: 30 }, { op: 'weight', lift: 'Snatch', kg: 2.5 },
    { op: 'move', session: id(2, 'key'), day: day(30) }, { op: 'skip', session: 'nope' }, { op: 'dance', session: id(2, 'run') }, { op: 'move', session: id(2, 'liftB'), day: day(16) }
  ]), c);
  assert.deepEqual(r.changes.filter((x) => !/bench/i.test(x.title)), []);
  assert.ok(r.left.length >= 7, r.left.join('\n'));
  const e = ctx('', day(77)), f = P.read(answer([{ op: 'skip', session: id(11, 'event') }]), e);
  assert.deepEqual(f.changes, []);
  assert.match(f.left[0], /events and tests stay/);
});

test('an answer that is no review is an error, and long or odd text is cut', () => {
  assert.throws(() => P.read('Sorry, no.', ctx()));
  assert.throws(() => P.read('{"changes":[]}', ctx()), /no review/);
  const r = P.read(answer(Array.from({ length: 30 }, () => ({ op: 'skip', session: id(2, 'run') })), { summary: 'x'.repeat(5000), points: Array.from({ length: 20 }, () => ({ tone: 'angry', text: 'a' })) }), ctx());
  assert.ok(r.summary.length <= 900);
  assert.equal(r.points.length, 4);
  assert.equal(r.points[0].tone, 'info');
  assert.equal(r.changes.length, 1);
});

test('without an AI key the coach still reviews the week and understands a few plain words', () => {
  assert.match(P.offline(ctx()).summary, /Week 2: 1 of 5 sessions done/);
  assert.deepEqual(P.offline(ctx('I am away next week', day(7))).changes.map((c) => c.title), ['Make week 3 easier']);
  assert.match(P.offline(ctx('I am away next week')).left[0], /Week 4: it is an easier week already/);
  assert.deepEqual(P.offline(ctx('This week is very busy')).changes.map((c) => c.title), ['Make week 3 easier']);
  const knee = P.offline(ctx('My knee hurts when I run'));
  assert.equal(knee.changes.length, 1);
  assert.equal(knee.changes[0].changes[0].ride, 'ez 45');
});

test('the weekly review is due once a week, and not when it is switched off or the plan has not begun', () => {
  const c = ctx();
  assert.equal(P.due(c.state, c.env), true);
  assert.equal(P.due({ ...c.state, review: { monday: day(14) } }, c.env), false);
  assert.equal(P.due({ ...c.state, review: { monday: day(7) } }, c.env), true);
  assert.equal(P.due({ ...c.state, follow: { ...c.state.follow, auto: false } }, c.env), false);
  assert.equal(P.due(c.state, env(day(-3))), false);
});
