'use strict';
// A dated plan of the rider's own: reading the file, its weeks in My Training, and how it follows what was really done.
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../js/velo-training.js');
const Y = require('../js/velo-year-plan.js');
const S = require('../js/velo-sync.js');
const { samplePlan, START } = require('./sample-plan.cjs');

const text = () => JSON.stringify(samplePlan()), plan = () => Y.read(text()), day = (n) => T.addDays(START, n);
const env = (today, activities = [], rest = {}) => ({ today, activities, blockSessions: [], ftp: 200, weightKg: 75, ...rest });
const follow = (today, activities = [], state = {}) => T.followPlan({ ...T.emptyState(), ...state }, plan(), env(today, activities), 1);
/** The state as it stands on `today` after living through every week since the plan began. */
const live = (today, activities) => { let s = follow(START, activities); for (let d = START; d <= today; d = T.addDays(d, 7)) s = T.ensureWeek(s, env(d, activities.filter((a) => a.day < d))); return T.ensureWeek(s, env(today, activities)); };
let n = 0;
const act = (sport, d, o = {}) => ({ id: `a${++n}`, day: d, sport, min: 50, title: sport, lifts: [], tss: 0, ifac: 0, km: 0, load: 0, heavyLegs: false, ...o });
const lift = (d, name, kg, reps, sets = 3, rpe = 0) => act('lift', d, { heavyLegs: /Squat/.test(name), lifts: [{ title: name, rawTitle: name, muscleGroup: 'legs', sets, bestWeightKg: kg, bestSetWeightKg: kg, bestReps: reps, volumeKg: kg * reps * sets, bestE1rmKg: T.e1rm(kg, reps), avgRpe: rpe }] });
const squat = (d, kg, reps = 5, sets = 3, rpe = 0) => lift(d, 'Squat (Barbell)', kg, reps, sets, rpe);
const week = (s, e, n = 0) => T.viewWeek(s, T.addDays(T.mondayOf(e.today), 7 * n), e);
const role = (w, r) => w.sessions.find((s) => s.role === r);

// ------------------------------------------------------------------------------------------------------- the file --

test('a plan file is read, and written back so that it reads the same', () => {
  const p = plan();
  assert.equal(p.weeks.length, 12);
  assert.deepEqual(p.weeks.map((w) => w.n), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  assert.deepEqual(Y.read(Y.write(p)), p);
});

test('the example in docs/YEAR-PLAN.md is a plan the app reads', () => {
  const doc = require('node:fs').readFileSync(require('node:path').join(__dirname, '../docs/YEAR-PLAN.md'), 'utf8'), p = Y.read(/```json\r?\n([\s\S]*?)```/.exec(doc)[1]);
  assert.equal(p.title, 'Spring');
  for (const [, spec] of doc.matchAll(/^\| `([a-z]+(?: [\dtx ]+)?)` \|/gm)) assert.ok(Y.ride(spec), spec);
});

test('a file that is no plan, or has mistakes, is refused with words that say where', () => {
  const bad = (change, re) => { const p = samplePlan(); change(p); assert.throws(() => Y.read(JSON.stringify(p)), re); };
  assert.throws(() => Y.read('{'), /could not be read/);
  assert.throws(() => Y.read('{"a":1}'), /not a plan file/);
  assert.throws(() => Y.read('x'.repeat(Y.MAX_CHARS + 1)), /too big/);
  bad((p) => { p.v = 2; }, /newer version/);
  bad((p) => { p.end = p.start; }, /start and end/);
  bad((p) => { p.weeks = []; }, /no weeks/);
  bad((p) => { p.weeks[1].start = '2027-01-12'; }, /does not start on a Monday/);
  bad((p) => { p.weeks[0].s[1] = { d: 9, run: 3 }; }, /week of 2027-01-04, session 2: its day/);
  bad((p) => { p.weeks[0].s[1] = { d: 1, ride: 'fast 20' }; }, /"fast 20" is no ride/);
  bad((p) => { p.weeks[0].s[1] = { d: 1, ride: 'ez 60', run: 3 }; }, /not one ride, run or lift/);
  bad((p) => { p.weeks[0].s[0].lift = 'Z'; }, /no lift day "Z"/);
  bad((p) => { p.lifts.A.rows[0][1] = 40; }, /exercise 1 cannot be read/);
  bad((p) => { p.lifts.A.rows[0][1] = 40; p.weeks[0].s[1].run = 0; }, /2 mistakes/);
});

test('text from a file is only ever text', () => {
  const p = samplePlan(); p.title = `<img src=x onerror=alert(1)>${'a'.repeat(200)}`; p.id = '../../x';
  const r = Y.read(JSON.stringify(p));
  assert.ok(r.title.length <= 60);
  assert.match(r.id, /^plan-/);
});

test('rides in short become steps that add up to their minutes', () => {
  for (const spec of ['ss 3 10', 'th 3 12', 'vo 4 4', 'mb 3 9', 'ez 90', 'ez 150 t45', 'ez 45 3x3', 'ez 20']) {
    const r = Y.ride(spec), min = Y.intervals(spec).reduce((a, i) => a + i.duration, 0) / 60;
    assert.ok(Math.abs(min - r.min) <= 3, `${spec}: ${min} for ${r.min} minutes`);
    assert.ok(Y.intervals(spec).every((i) => i.duration > 0 && i.pctFtp >= 40 && i.pctFtp <= 130), spec);
  }
  for (const spec of ['', 'ss 0 10', 'ss 3', 'vo 30 30', 'ez 5', 'ez 60 t90', 'xx 3 3']) assert.equal(Y.ride(spec), null, spec);
  assert.deepEqual([60, 90, 120, 483].map(Y.hm), ['60 min', '1 h 30', '2 h', '8 h 03']);
  const hard = Y.intervals('ss 3 10').filter((i) => i.pctFtp >= 88);
  assert.equal(hard.length, 3);
  assert.ok(hard.every((i) => i.duration === 600));
});

// ------------------------------------------------------------------------------------------- the plan in My Training --

test('following a plan gives its own sessions on its own days, from its first day on', () => {
  const s = follow(day(-9)), e = env(day(-9));
  assert.equal(s.startedAt, START);
  assert.deepEqual(s.weeks[day(-14)].sessions, [], 'nothing is planned before it starts');
  const w = week(follow(START), env(START));
  assert.deepEqual(w.sessions.map((x) => [x.date, x.sport]), [[day(1), 'lift'], [day(2), 'run'], [day(3), 'ride'], [day(5), 'lift'], [day(6), 'ride']]);
  assert.equal(w.info.index, 1);
  assert.equal(w.info.total, 12);
  assert.equal(w.info.block, 'Base');
  assert.equal(T.year({ ...s, plan: null }), null, 'without its file there is no plan to follow');
  assert.ok(e.today < START);
});

test('a plan of the weekly rules goes on until the file begins, and comes back when it is left', () => {
  const before = T.changeOptions({ ...T.emptyState(), startedAt: day(-14) }, {}, env(day(-10)));
  const s = T.followPlan(before, plan(), env(day(-10)), 1);
  assert.equal(s.startedAt, day(-14));
  assert.ok(s.weeks[day(-14)].sessions.length > 0 && !s.weeks[day(-14)].sessions[0].year);
  const back = T.followPlan({ ...s }, null, env(day(8)), 2);
  assert.ok(!back.follow);
  assert.ok(back.weeks[day(7)].sessions.length > 0 && !back.weeks[day(7)].sessions[0].year);
});

test('stored state holds what the rider follows but never the plan itself, and losing the file changes nothing', () => {
  const s = follow(START), kept = T.parse(T.compact(s, START));
  assert.equal(kept.plan, undefined);
  assert.equal(kept.follow.id, 'sample');
  const lost = T.ensureWeek({ ...kept, plan: null }, env(day(8)));
  assert.equal(lost.weeks[day(7)], undefined, 'no week is made up while the file is still on its way');
});

test('a rider who does everything as planned is left alone', () => {
  const acts = [], p = plan();
  for (const w of p.weeks.slice(0, 6)) for (const x of Y.sessions(p, w.start)) {
    if (x.sport === 'lift') acts.push(...x.main.map((r) => lift(x.date, r[0], r[3], r[2], r[1])));
    else if (x.sport === 'run') acts.push(act('run', x.date, { km: x.km, min: x.min }));
    else acts.push(act('ride', x.date, { min: x.min, ifac: x.hard ? 0.82 : 0.65 }));
  }
  for (let i = 1; i < 6; i++) {
    const today = day(7 * i), a = acts.filter((x) => x.day < today), s = live(today, a), e = env(today, a);
    assert.deepEqual(T.suggestions(s, e), [], `week ${i + 1}`);
    assert.deepEqual(week(s, e).sessions.filter((x) => x.coach).map((x) => x.title), [], `week ${i + 1}`);
    assert.equal(Y.review(s, e).last.done, 5, `week ${i}`);
    const lifts = T.liftPlan(role(week(s, e), 'liftA'), s, e);
    assert.equal(lifts[0].weight, role(week(s, e), 'liftA').main[0][3]);
    assert.match(lifts[0].why, /As planned/);
  }
});

// --------------------------------------------------------------------------------------- weights, runs and rides --

const next = (acts, today = day(7)) => { const s = live(today, acts), e = env(today, acts); return T.liftPlan(role(week(s, e), 'liftA'), s, e)[0]; };

test('a missed weight is asked again, and two misses in a row take 5% off', () => {
  const one = next([squat(day(1), 80, 3)]);
  assert.equal(one.weight, 80);
  assert.match(one.why, /same weight again|As planned/);
  const two = next([squat(day(1), 80, 3), squat(day(8), 80, 3)], day(14));
  assert.ok(two.weight <= 80 && two.weight >= 75, `${two.weight}`);
  assert.match(two.why, /5% less/);
  assert.match(two.why, /The plan said 82\.5 kg/);
});

test('sets that were easier than planned add 2.5 kg, and the rise above the plan has an end', () => {
  const easy = next([squat(day(1), 80, 5, 3, 6)]);
  assert.equal(easy.weight, 82.5);
  assert.match(easy.why, /2\.5 kg more/);
  const acts = [];
  for (let i = 0; i < 11; i++) if (i % 4 !== 3) acts.push(squat(day(7 * i + 1), next(acts, day(7 * i)).weight, 5, 3, 5));
  const top = next(acts, day(7 * 10));
  assert.ok(top.weight > top.plan && top.weight <= top.plan * 1.15, `${top.weight} for ${top.plan}`);
});

test('after weeks without a lift it starts 10% lighter', () => {
  const back = next([squat(day(1), 80)], day(28));
  assert.ok(back.weight < 80);
  assert.match(back.why, /28 days since you did this lift: 10% less/);
});

test('the other exercises add reps first, then weight', () => {
  const row = (reps, kg = 50) => { const a = [squat(day(1), 80), lift(day(1), 'Seated Cable Row - V Grip (Cable)', kg, reps)], s = live(day(7), a), e = env(day(7), a); return T.liftPlan(role(week(s, e), 'liftA'), s, e).find((r) => /Row/.test(r.hevyName)); };
  assert.deepEqual([row(8).weight, row(8).target], [50, 9]);
  assert.deepEqual([row(10).weight, row(10).target], [52.5, 8]);
  assert.deepEqual([row(6).weight, row(6).target], [47.5, 8]);
});

test('a run or long ride grows only so far beyond what was done, and says why', () => {
  const acts = [act('run', day(2), { km: 3, min: 30 }), act('ride', day(6), { min: 60, ifac: 0.65 })], today = day(35), late = [...acts, act('run', day(30), { km: 3, min: 30 }), act('ride', day(32), { min: 60, ifac: 0.65 })];
  const s = live(today, late), w = week(s, env(today, late)), run = role(w, 'run'), long = role(w, 'long');
  assert.ok(run.km <= 3.5 && run.was.km > run.km, `${run.km} km`);
  assert.match(run.coach, /longest run/);
  assert.equal(long.min, 90);
  assert.equal(long.was.min, 140);
  assert.match(long.coach, /longest ride/);
});

test('two interval rides cut short take a block off the next one', () => {
  const acts = [act('ride', day(3), { min: 25, ifac: 0.8 }), act('ride', day(10), { min: 25, ifac: 0.8 })], s = live(day(14), acts), key = role(week(s, env(day(14), acts)), 'key');
  assert.equal(key.ride, 'ss 2 11');
  assert.match(key.coach, /one block less/);
});

test('an event is never eased or shortened', () => {
  const today = day(77), s = live(today, []), e = env(today, []), ev = role(week(s, e), 'event');
  assert.equal(ev.min, 240);
  assert.equal(ev.coach, undefined);
  assert.equal(ev.title, 'Lake ride, 100 km');
  const onDay = env(day(83), []), d = T.today(role(week(live(day(83), []), onDay), 'event'), { ...live(day(83), []), log: { [day(83)]: { feel: 1, legs: 5, at: 1 } } }, onDay);
  assert.notEqual(d.action, 'ease');
});

// --------------------------------------------------------------------------------------------- changes to the plan --

test('a missed week is repeated and two missed weeks start gently, only after the rider says yes', () => {
  const p = plan(), first = Y.sessions(p, START).map((x) => (x.sport === 'lift' ? squat(x.date, 80) : x.sport === 'run' ? act('run', x.date, { km: 3, min: 31 }) : act('ride', x.date, { min: x.min, ifac: 0.7 })));
  const s = live(day(14), first), e = env(day(14), first), sg = T.suggestions(s, e).find((x) => x.type === 'week');
  assert.equal(sg.title, 'Repeat week 1 this week');
  assert.equal(role(week(s, e), 'key').ride, 'ss 3 11', 'nothing changes by itself');
  const yes = T.accept(s, sg, e.today);
  assert.equal(role(week(yes, e), 'key').ride, 'ss 3 9');
  const g = live(day(14), []), again = T.suggestions(g, env(day(14))).find((x) => x.type === 'week');
  assert.equal(again.title, 'Start again gently this week');
  assert.ok(week(T.accept(g, again, day(14)), env(day(14))).sessions.every((x) => !x.hard || x.sport === 'lift'));
});

test('a change the rider accepted for a week ahead is there when that week comes', () => {
  const s = follow(START), e = env(START), id = role(week(s, e, 2), 'key').id;
  const next = T.accept(s, { key: 'k', changes: [{ monday: day(14), id, ride: 'ez 45' }] }, START);
  assert.equal(next.weeks[day(14)].sessions.find((x) => x.id === id).ride, 'ez 45');
  const then = T.ensureWeek(next, env(day(14)));
  assert.equal(then.weeks[day(14)].sessions.find((x) => x.id === id).title, 'Easy ride');
  assert.equal(role(week(then, env(day(14)), 2), 'key').ride, 'ss 3 13', 'later weeks are still the plan');
});

test('two devices end up with the same plan: the newer choice of plan, and every accepted change', () => {
  const base = T.compact(follow(START), START), id = `${day(7)}_key`;
  const phone = T.compact(T.accept({ ...follow(START), plan: plan() }, { key: 'k', changes: [{ monday: day(7), id, skipped: true }] }, START), START);
  const pc = { ...base, adj: { [`${START}_Squat (Barbell)`]: { kg: -2.5, at: 5 } } };
  const join = (a, at, b, bt) => T.parse(S.mergeTraining(JSON.stringify(a), at, JSON.stringify(b), bt).value);
  const x = join(phone, 10, pc, 20), y = join(pc, 20, phone, 10);
  assert.deepEqual(x, y);
  assert.equal(x.follow.id, 'sample');
  assert.equal(x.weeks[day(7)].sessions.find((s) => s.id === id).skipped, true);
  assert.equal(Object.values(x.adj)[0].kg, -2.5);
  const left = T.compact(T.followPlan(follow(START), null, env(START), Date.now() + 1000), START);
  assert.equal(join(left, 30, pc, 20).follow, null, 'leaving the plan holds');
  assert.ok(S.isSyncedSetting(Y.KEY), 'the plan file itself reaches the other device');
});
