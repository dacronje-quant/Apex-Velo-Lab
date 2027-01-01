'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../js/velo-training.js');
const S = require('../js/velo-sync.js');

const MON = '2026-12-21';
const start = (day, options = {}, rest = {}) => ({ ...T.emptyState(), startedAt: day, options: T.normaliseOptions(options), ...rest });
const env = (today, activities = [], rest = {}) => ({ today, activities, blockSessions: [], ftp: 200, weightKg: 80, ...rest });
const ex = (title, kg, reps, sets = 3, avgRpe = 0, muscleGroup = 'legs') => ({ title, muscleGroup, sets, bestWeightKg: kg, bestReps: reps, bestE1rmKg: T.e1rm(kg, reps), avgRpe });
let n = 0;
const act = (sport, day, o = {}) => ({ id: `a${++n}`, day, sport, min: 50, title: sport, lifts: [], tss: 0, ifac: 0, km: 0, load: 0, heavyLegs: false, ...o });
const legs = (day, o = {}) => act('lift', day, { heavyLegs: true, lifts: [ex('Squat (Barbell)', 100, 8)], ...o });
const day = (d) => T.addDays(MON, d);

test('days and week boundaries do not depend on the time zone or clock changes', () => {
  assert.equal(T.mondayOf('2026-12-27'), MON);
  assert.equal(T.addDays('2026-03-28', 2), '2026-03-30');
  assert.equal(T.diff('2026-10-24', '2026-10-26'), 2);
});

test('every mix of sessions keeps the recovery rules', () => {
  for (const focus of Object.keys(T.FOCUS)) for (let l = 0; l <= 4; l++) for (let r = 0; r <= 4; r++) for (let u = 0; u <= 3; u++) {
    if (!l && !r && !u) continue;
    const name = `${focus} ${l}/${r}/${u}`, s = start(MON, { focus, lifts: l, rides: r, runs: u, hours: 12 });
    const w = T.buildWeek(s, MON, env(MON)).sessions;
    assert.equal(w.length, l + r + u, name);
    const cyc = [...w, ...w.map((x) => ({ ...x, date: T.addDays(x.date, 7) }))];
    for (const a of cyc) for (const b of cyc) {
      if (a === b) continue;
      const gap = T.diff(a.date, b.date);
      if (gap === 0) assert.notEqual(a.sport, b.sport, `${name}: two ${a.sport} sessions on one day`);
      if (gap === 1 && a.heavyLegs) assert.ok(!b.heavyLegs, `${name}: heavy legs two days running`);
      if (gap === 1 && a.heavyLegs) assert.ok(!(b.sport === 'ride' && b.hard), `${name}: a hard ride the day after heavy legs`);
    }
    for (let d = 0; d < 7; d++) assert.ok(w.filter((x) => x.date === day(d)).length <= 2, `${name}: three sessions on one day`);
  }
});

test('a normal week keeps a rest day, uses only the chosen days and fits the hours', () => {
  const w = T.buildWeek(start(MON), MON, env(MON)).sessions;
  assert.equal(w.length, 7);
  assert.ok(new Set(w.map((x) => x.date)).size <= 6);
  const few = T.buildWeek(start(MON, { days: [1, 3, 5], hours: 3 }), MON, env(MON)).sessions;
  assert.ok(few.every((x) => [1, 3, 5].includes(T.dow(x.date))));
  assert.ok(few.reduce((a, x) => a + x.min, 0) <= 3 * 60 * 1.1);
  assert.equal(few[0].sport === 'lift' || few.some((x) => x.sport === 'lift'), true, 'the main goal is kept when time is short');
});

test('without an hours limit nothing is cut or shortened, and older saved limits still hold', () => {
  assert.equal(T.normaliseOptions({}).hours, null);
  assert.equal(T.normaliseOptions({ hours: '' }).hours, null);
  assert.equal(T.normaliseOptions({ hours: 6.5 }).hours, 6.5);
  const w = T.buildWeek(start(MON, { lifts: 4, rides: 4, runs: 3 }), MON, env(MON)).sessions;
  assert.equal(w.length, 11);
  assert.ok(w.filter((x) => x.sport === 'lift').every((x) => x.min === 55));
});

test('the next weight comes from one real set, and assistance is never treated as a load', () => {
  const p = (lifts, slot = 'squat') => T.prescribe(slot, [act('lift', day(-5), { lifts })], MON);
  const heavySingle = { ...ex('Squat (Barbell)', 100, 8), bestSetWeightKg: 80 };
  assert.equal(p([heavySingle]).weight, 82.5, '100 kg x 3 with 80 kg x 8 is not 100 kg x 8');
  const pull = p([{ ...ex('Pull Up (Assisted)', 30, 12), rawTitle: 'Pull Up (Assisted)' }], 'pull');
  assert.deepEqual([pull.name, pull.weight], ['Lat Pulldown (Cable)', null]);
  assert.equal(p([{ ...ex('Lat Pulldown', 50, 10), rawTitle: 'Lat Pulldown (Machine)' }], 'pull').hevyName, 'Lat Pulldown (Machine)');
});

test('the fourth week is lighter, and starting midweek plans less', () => {
  assert.equal(T.weekInfo(start(MON), day(21)).light, true);
  assert.equal(T.weekInfo(start(MON), day(28)).light, false);
  const thu = T.buildWeek(start(day(3)), MON, env(day(3))).sessions;
  assert.ok(thu.length < 7 && thu.every((x) => x.date >= day(3)));
});

test('what was done yesterday keeps heavy legs and hard rides away', () => {
  const w = T.buildWeek(start(day(2)), MON, env(day(2), [legs(day(1))])).sessions;
  assert.ok(!w.some((x) => x.date === day(2) && (x.heavyLegs || (x.sport === 'ride' && x.hard))));
});

test('a session done on another day counts, and an unplanned one is listed', () => {
  const s = T.ensureWeek(start(MON), env(MON)), lift = s.weeks[MON].sessions.find((x) => x.kind === 'legsA');
  const w = T.viewWeek(s, MON, env(day(2), [legs(day(1)), act('other', day(0)), act('ride', day(0), { ifac: 0.6 })]));
  const done = w.sessions.find((x) => x.id === lift.id);
  assert.deepEqual([done.status, done.doneOn], ['done', day(1)]);
  assert.equal(w.sessions.filter((x) => x.status === 'done').length, 2);
  assert.equal(w.sessions.find((x) => x.sport === 'ride' && x.status === 'done').hard, false, 'an easy ride fills the easy slot');
});

test('changing the plan midweek counts what was done and does not use it up twice', () => {
  const acts = [legs(day(0)), act('run', day(1), { min: 25 })], e = env(day(2), acts);
  const s = T.changeOptions(T.ensureWeek(start(MON), env(MON)), { lifts: 3, rides: 2, runs: 2 }, e, 5);
  const w = T.viewWeek(s, MON, e);
  assert.equal(w.sessions.filter((x) => x.status === 'done').length, 0);
  assert.equal(w.extra.length, 2);
  assert.ok(w.sessions.filter((x) => x.sport === 'lift').length <= 2);
  assert.equal(w.sessions.filter((x) => x.heavyLegs).length <= 1, true, 'the heavy day done on Monday is not planned again');
});

test('missed sessions become suggestions; nothing moves by itself and nothing is doubled up', () => {
  const s = T.ensureWeek(start(MON), env(MON)), before = JSON.stringify(s);
  const e = env(day(3)), list = T.suggestions(s, e);
  assert.ok(list.length > 0);
  assert.equal(JSON.stringify(s), before);
  let now = s;
  for (let i = 0; i < 12; i++) { const sg = T.suggestions(now, e)[0]; if (!sg) break; now = T.accept(now, sg, e.today, 9); }
  assert.equal(T.suggestions(now, e).length, 0, 'accepting ends');
  const left = T.viewWeek(now, MON, e).sessions.filter((x) => x.status === 'planned');
  for (let d = 3; d < 7; d++) assert.ok(left.filter((x) => x.date === day(d)).length <= 2);
  for (const a of left) for (const b of left) if (a !== b && a.heavyLegs && b.heavyLegs) assert.ok(Math.abs(T.diff(a.date, b.date)) >= 2);
});

test('a dismissed suggestion stays away, and illness stops suggestions to catch up', () => {
  const s = T.ensureWeek(start(MON), env(MON)), e = env(day(3)), sg = T.suggestions(s, e)[0];
  assert.ok(!T.suggestions({ ...s, dismissed: { [sg.key]: true } }, e).some((x) => x.key === sg.key));
  assert.equal(T.suggestions({ ...s, log: { [day(3)]: { issue: 'ill' } } }, e).filter((x) => x.type === 'move').length, 0);
});

test('two weeks below plan lead to a smaller plan, only when accepted', () => {
  const old = T.addDays(MON, -14);
  let s = start(old), acts = [];
  for (const w of [0, 7]) { s = T.ensureWeek(s, env(T.addDays(old, w), acts)); acts = [...acts, legs(T.addDays(old, w)), act('lift', T.addDays(old, w + 2)), act('ride', T.addDays(old, w + 3)), act('ride', T.addDays(old, w + 5)), act('run', T.addDays(old, w + 1)), act('run', T.addDays(old, w + 4))]; }
  s = T.ensureWeek(s, env(MON, acts));
  const sg = T.suggestions(s, env(MON, acts)).find((x) => x.type === 'plan');
  assert.deepEqual(sg.options, { lifts: 2 });
  assert.equal(T.accept(s, sg, MON).options.lifts, 2);
});

test('easing needs one clear sign or two mild ones, and can be undone', () => {
  const s = start(MON), ride = { id: 'x', date: MON, sport: 'ride', focus: 'threshold', title: 'Threshold ride', hard: true, min: 60 };
  const lift = { id: 'y', date: MON, sport: 'lift', kind: 'legsA', heavyLegs: true, title: 'Legs', min: 55 };
  const go = (x, log, readiness, keep) => T.today(x, { ...s, log: log ? { [MON]: log } : {}, keep: keep ? { [MON]: true } : {} }, env(MON, [], { readiness }));
  assert.equal(go(ride).action, 'keep');
  assert.equal(go(ride, null, { level: 'amber', reasons: ['Short sleep'] }).action, 'keep', 'one bad night changes nothing');
  assert.equal(go(ride, { feel: 2 }, { level: 'amber', reasons: ['Short sleep'] }).session.focus, 'endurance');
  assert.equal(go(ride, null, { level: 'red', reasons: ['HRV'] }).session.focus, 'recovery');
  assert.equal(go(lift, { issue: 'pain' }).action, 'rest');
  assert.equal(go({ ...lift, heavyLegs: false }, { issue: 'pain' }).action, 'keep');
  assert.equal(go(ride, { issue: 'ill' }).action, 'rest');
  const undone = go(ride, { feel: 1 }, null, true);
  assert.equal(undone.action, 'keep');
  assert.equal(undone.undone.action, 'ease');
});

test('next weight: reps first, then weight, lighter after a break or a slump', () => {
  const p = (list) => T.prescribe('squat', list, MON);
  assert.deepEqual([p([legs(day(-5), { lifts: [ex('Squat (Barbell)', 100, 6)] })]).weight, p([legs(day(-5), { lifts: [ex('Squat (Barbell)', 100, 6)] })]).target], [100, 7]);
  assert.deepEqual([p([legs(day(-5))]).weight, p([legs(day(-5))]).target], [105, 5]);
  assert.equal(p([legs(day(-5), { lifts: [ex('Squat (Barbell)', 100, 8, 3, 10)] })]).weight, 100, 'all-out sets are repeated');
  assert.equal(p([legs(day(-30))]).weight, 90);
  const slump = [[-4, 90], [-8, 90], [-12, 90], [-16, 110], [-20, 110]].map(([d, kg]) => legs(day(d), { lifts: [ex('Squat (Barbell)', kg, 6)] }));
  assert.match(p(slump).why, /weaker/);
  assert.equal(p([]).weight, null);
  assert.equal(T.prescribe('squat', [legs(day(-5), { lifts: [ex('Bulgarian Split Squat', 20, 10)] })], MON).weight, null, 'a split squat is not a squat');
  assert.equal(T.prescribe('bench', [act('lift', day(-3), { lifts: [ex('Incline Bench Press (Dumbbell)', 20, 10, 3, 0, 'chest')] })], MON).weight, null);
  for (const kg of [20, 42.5, 61.2]) { const w = p([legs(day(-5), { lifts: [ex('Squat (Barbell)', kg, 8)] })]).weight; assert.ok(w > kg && w <= Math.max(kg * 1.06, kg + 2.5), `${kg} -> ${w}`); }
});

test('an eased or lighter session never asks for more weight', () => {
  const list = [legs(day(-5))];
  for (const o of [{ ease: true }, { light: true }]) { const x = T.prescribe('squat', list, MON, o); assert.ok(x.weight <= 100 && x.sets < 3); }
});

test('run steps: up after good runs, back after pain or a gap, never a jump over about 10%', () => {
  const s = start(MON, { runLevel: 'new' }), run = (d, o = {}) => act('run', day(d), { min: 25, ...o });
  assert.equal(T.runProgress(s, [], MON).step, 1);
  assert.equal(T.runProgress(s, [run(0), run(2)], day(3)).step, 2);
  const hard = [run(0), run(2)];
  assert.equal(T.runProgress({ ...s, rpe: { [hard[1].id]: 8 } }, hard, day(3)).step, 1);
  const four = [run(0), run(2), run(4), run(6)];
  assert.equal(T.runProgress(s, four, day(7)).step, 3);
  assert.equal(T.runProgress({ ...s, log: { [day(7)]: { issue: 'pain' } } }, four, day(7)).step, 1);
  assert.equal(T.runProgress(s, four, day(21)).step, 2);
  assert.equal(T.runProgress(start(MON, { runLevel: '5k' }), [], MON).done, true);
  for (let i = 2; i <= T.RUN_STEPS.length; i++) assert.ok(T.runMinutes(i) <= T.runMinutes(i - 1) * 1.12, `step ${i}`);
  assert.equal(T.runText(2), '8 x (run 1:30 min, walk 1:30 min)');
});

test('loads stay apart: upper body work does not tire the legs, runs carry the impact', () => {
  const upper = T.loadOf(act('lift', MON, { lifts: [ex('Bench Press', 60, 8, 4, 0, 'chest')] }));
  assert.ok(upper.upper > 0 && upper.legs === 0);
  const run = T.loadOf(act('run', MON, { min: 30 })), ride = T.loadOf(act('ride', MON, { tss: 80, ifac: 0.9 }));
  assert.ok(run.impact > 0 && ride.impact === 0 && ride.legs > 0);
  const f = T.fatigue([legs(day(-1), { lifts: [ex('Squat (Barbell)', 100, 8, 12)] })], MON);
  assert.equal(f.upper.level, 'low');
  assert.ok(f.legs.value > f.upper.value);
  assert.ok(T.fatigue([legs(day(-9))], MON).legs.value <= 1, 'old work is gone');
});

test('progress: strength, weight and protein trends need enough entries', () => {
  const acts = [legs(day(-50), { lifts: [ex('Squat (Barbell)', 100, 5)] }), legs(day(-3), { lifts: [ex('Squat (Barbell)', 110, 5)] })];
  assert.equal(T.progress(start(MON), env(MON, acts)).strength, 10);
  const log = Object.fromEntries([-20, -15, -10, -5, 0].map((d, i) => [day(d), { weight: 80 + i * 0.25, protein: 90 }]));
  const p = T.progress(start(MON, {}, { log }), env(MON, acts));
  assert.ok(p.rate > 0.3 && p.rate < 0.5, String(p.rate));
  assert.ok(p.notes.some((x) => x.goal === 'protein'));
  assert.equal(T.progress(start(MON, {}, { log: { [MON]: { weight: 80 } } }), env(MON)).rate, null);
});

test('rides of a cycling plan replace the ones made here', () => {
  const block = [{ id: 'b0', date: day(3), sport: 'ride', kind: 'easy', focus: 'endurance', title: 'Deleted block ride', min: 60, hard: false, heavyLegs: false, block: true, skipped: true }, { id: 'b1', date: day(2), sport: 'ride', kind: 'key', focus: 'threshold', title: 'Block ride', min: 75, hard: true, heavyLegs: false, block: true }];
  const e = env(MON, [], { blockSessions: block }), s = T.ensureWeek(start(MON), e), w = T.viewWeek(s, MON, e);
  assert.deepEqual(w.sessions.filter((x) => x.sport === 'ride').map((x) => x.id), ['b1']);
  assert.ok(!w.sessions.some((x) => x.heavyLegs && x.date === day(1)));
  assert.ok(T.suggestions(s, { ...e, today: day(5) }).every((sg) => sg.changes.every((c) => c.id !== 'b1')), 'the cycling plan handles its own rides');
});

test('unreadable or hostile saved data gives an empty plan, and options are kept in range', () => {
  for (const raw of [null, '', '{', '[]', '"x"', '{"weeks":[],"log":5,"startedAt":"soon"}']) assert.equal(T.parse(raw).startedAt, null);
  const o = T.normaliseOptions({ focus: '<b>', weeks: 900, lifts: -3, rides: 'x', hours: 1e9, days: [9, 'a'] });
  assert.deepEqual([o.focus, o.weeks, o.lifts, o.rides, o.hours, o.days.length], ['muscle', 16, 0, 2, 20, 7]);
});

test('the coach gets the plan in words', () => {
  const s = T.ensureWeek(start(MON), env(MON)), text = T.brief(s, env(day(1), [legs(MON)]));
  assert.match(text, /week 1 of 10/);
  assert.match(text, /\(done\)/);
  assert.equal(T.brief(T.emptyState(), env(MON)), '');
});

test('two devices: the rider\'s own changes win over a week a device made by itself', () => {
  const base = T.ensureWeek(start(MON), env(MON));
  const id = base.weeks[MON].sessions[0].id;
  const a = { ...base, optAt: 10, weeks: { [MON]: { ...base.weeks[MON], at: 50, sessions: T.withChanges(base.weeks[MON].sessions, [{ id, skipped: true }]) } }, log: { [MON]: { weight: 80, at: 40 } } };
  const b = { ...base, optAt: 10, log: { [MON]: { weight: 81, at: 60 }, [day(1)]: { feel: 3, at: 70 } } };
  const [x, y] = [S.mergeTraining(JSON.stringify(a), 100, JSON.stringify(b), 200), S.mergeTraining(JSON.stringify(b), 200, JSON.stringify(a), 100)];
  assert.equal(x.value, y.value, 'both sides end up with the same plan');
  const m = T.parse(x.value);
  assert.equal(m.weeks[MON].sessions.find((z) => z.id === id).skipped, true);
  assert.equal(m.log[MON].weight, 81);
  assert.equal(m.log[day(1)].feel, 3);
  assert.equal(T.parse(S.mergeTraining(JSON.stringify({ ...a, startedAt: null, optAt: 99, weeks: {} }), 1, JSON.stringify(b), 200).value).startedAt, null, 'stopping the plan holds');
  assert.equal(S.mergeTraining(null, 0, JSON.stringify(b), 5).value, JSON.stringify(b));
  assert.equal(S.isSyncedSetting(T.KEY), true);
});

test('every rule names its evidence', () => {
  for (const e of Object.values(T.EVIDENCE)) { assert.ok(T.GRADES[e.grade]); assert.ok(e.refs.length || e.grade === 'E'); }
});
