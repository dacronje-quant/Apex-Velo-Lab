'use strict';
// The rider's own plan next to what was done, how it goes on from there, and the changes it makes by itself.
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../js/velo-training.js');
const Y = require('../js/velo-year-plan.js');
const P = require('../js/velo-plan-track.js');
const S = require('../js/velo-sync.js');
const { samplePlan, START } = require('./sample-plan.cjs');

const plan = Y.read(JSON.stringify(samplePlan())), day = (n) => T.addDays(START, n);
const env = (today, activities = []) => ({ today, activities: activities.filter((a) => a.day <= today), blockSessions: [], ftp: 200, weightKg: 75 });
const live = (today, activities, adjust = false) => {
  let s = T.followPlan(T.emptyState(), plan, env(START, activities), 1);
  if (adjust) s = { ...s, follow: { ...s.follow, adjust: true } };
  for (let d = START; d <= today; d = T.addDays(d, 7)) s = T.ensureWeek(s, env(d, activities));
  return T.ensureWeek(s, env(today, activities));
};
let n = 0;
const act = (sport, d, o = {}) => ({ id: `a${++n}`, day: d, sport, min: 50, title: sport, lifts: [], tss: 0, ifac: 0, km: 0, load: 0, heavyLegs: false, ...o });
const as = (s) => act(s.sport, s.date, { min: s.min, km: s.km || 0, heavyLegs: !!s.heavyLegs, ifac: s.sport === 'ride' ? (s.ride === 'test' ? 0.9 : Y.load(Y.intervals(s.ride, { power: s.power })).ifac) : 0 });
const all = plan.weeks.flatMap((w) => Y.sessions(plan, w.start));
const done = (keep = () => true) => all.filter(keep).map(as);
const sum = (s, e) => P.sum(P.weeks(s, e), plan.start, plan.end, e.today);

test('a rider without a dated plan has nothing to track', () => {
  assert.deepEqual(P.weeks(T.emptyState(), env(START)), []);
  assert.equal(P.adjust(T.emptyState(), env(START)).made.length, 0);
});

test('before anything is done, the whole plan stands as written', () => {
  const x = sum(live(START, []), env(START));
  assert.equal(x.all.n, all.length);
  assert.equal(x.all.min, all.reduce((a, s) => a + s.min, 0));
  assert.equal(x.share, null, 'no score before the first session is due');
});

test('done, missed and extra are counted on their days, and later sessions are not held against the rider', () => {
  const today = day(16), miss = all.find((s) => s.sport === 'run' && s.date < day(14)), acts = [...done((s) => s.date < today && s !== miss), act('ride', day(-3))];
  const s = live(today, acts), x = sum(s, env(today, acts)), due = all.filter((q) => q.date < today);
  assert.equal(x.due.n, due.length);
  assert.equal(x.done.n, due.length - 1);
  assert.equal(x.missed, 1);
  assert.equal(x.extra.n, 0, 'nothing from before the plan');
});

test('doing everything as planned changes no week ahead', () => {
  const today = day(30), acts = done((s) => s.date < today);
  assert.deepEqual(P.weeks(live(today, acts), env(today, acts)).filter((w) => w.when === 'ahead').flatMap((w) => w.sessions).filter((s) => s.was), []);
});

test('after weeks without rides the long ones ahead start smaller, climb back and say why', () => {
  const today = day(37), acts = done((s) => s.date < today && !(s.sport === 'ride' && s.date >= day(7)));
  const long = P.weeks(live(today, acts), env(today, acts)).filter((w) => w.when === 'ahead').flatMap((w) => w.sessions).filter((s) => s.role === 'long');
  const cut = long.filter((s) => s.was);
  assert.ok(cut.length > 0);
  assert.ok(cut.every((s) => s.min < s.was.min && s.coach));
  assert.ok(cut.every((s, i) => !i || s.min >= cut[i - 1].min || s.was.min < cut[i - 1].was.min), 'no step back but where the plan has one');
});

test('two short interval rides ask for a shorter one, and finishing that brings the full one back', () => {
  const keys = all.filter((s) => s.role === 'key' && s.ride !== 'test').slice(0, 4);
  const half = keys.slice(0, 2).map((s) => ({ ...as(s), min: Math.round(s.min / 2) }));
  const at = (d, acts) => Y.keyShort(live(d, acts), env(d, acts));
  assert.ok(at(T.addDays(keys[1].date, 1), half));
  const less = act('ride', keys[2].date, { min: Y.load(Y.intervals(Y.lessRide(keys[2].ride))).min, ifac: 0.9 });
  assert.equal(at(T.addDays(keys[2].date, 1), [...half, less]), null);
});

/** The first day in the plan on which the rules want to move a missed session. */
const missing = () => {
  for (const m of all.filter((s) => s.date > day(6) && ['heavy', 'key', 'long', 'lift', 'main'].includes(s.role))) {
    for (let d = T.addDays(m.date, 1); d <= T.addDays(T.mondayOf(m.date), 6); d = T.addDays(d, 1)) {
      const acts = done((s) => s.date < d && s !== m), s = live(d, acts, true), sg = T.suggestions(s, env(d, acts)).find((q) => q.type === 'move');
      if (sg) return { m, d, acts, s };
    }
  }
  throw new Error('no such day');
};

test('the plan changes by itself only when the rider switched it on', () => {
  const { d, acts } = missing(), off = live(d, acts);
  assert.equal(P.adjust(off, env(d, acts)).state, off);
});

test('a missed session is moved once, with its reason, and undo puts the week back for good', () => {
  const { d, acts, s } = missing(), e = env(d, acts), out = P.adjust(s, e, 5), monday = T.mondayOf(d);
  assert.ok(out.made.length);
  assert.equal(P.adjust(out.state, e, 6).made.length, 0, 'not again');
  assert.ok(P.made(out.state, d).every((m) => m.reason && m.title));
  let back = out.state;
  for (const m of P.made(out.state, d)) back = P.undo(back, m.key, 7);
  const plain = (x) => x.weeks[monday].sessions.map((q) => [q.id, q.date, !!q.skipped]);
  assert.deepEqual(plain(back), plain(s));
  assert.equal(P.made(back, d).length, 0);
  assert.equal(P.adjust(back, e, 8).made.length, 0, 'the rider said no');
});

test('a session that arrives late from a watch puts its change back', () => {
  const { m, d, acts, s } = missing(), out = P.adjust(s, env(d, acts), 5), late = [...acts, as(m)], next = P.adjust(out.state, env(d, late), 6);
  assert.equal(P.made(next.state, d).filter((x) => x.missed === m.id).length, 0);
  assert.equal(T.viewWeek(next.state, T.mondayOf(d), env(d, late)).sessions.find((x) => x.id === m.id).status, 'done');
});

test('a missed week is eased by itself, and the coach still has to ask', () => {
  const d = day(14), acts = done((s) => s.date < day(7)), out = P.adjust(live(d, acts, true), env(d, acts), 5);
  assert.ok(out.state.weeks[d].as);
  assert.ok(!P.undo(out.state, out.made[0].key, 6).weeks[d].as);
  assert.equal(P.own({ type: 'week', coach: true }), false);
});

test('the switch and the changes survive saving and reach the other device', () => {
  const { d, acts, s } = missing(), out = P.adjust(s, env(d, acts), 5).state, stored = T.parse(JSON.stringify(T.compact(out, d)));
  assert.equal(stored.follow.adjust, true);
  assert.deepEqual(Object.keys(stored.moves), Object.keys(out.moves));
  const merged = T.parse(S.mergeTraining(JSON.stringify(T.compact(out, d)), 1, JSON.stringify(T.compact(s, d)), 2).value);
  assert.deepEqual(Object.keys(merged.moves), Object.keys(out.moves));
  assert.equal(merged.follow.adjust, true);
});

test('goals say what is at risk after missed long rides', () => {
  const today = day(72), good = done((s) => s.date < today), bad = good.filter((a) => !(a.sport === 'ride' && a.day >= day(28)));
  const g = (acts) => { const s = live(today, acts), e = env(today, acts); return P.goals(s, e, P.weeks(s, e), 9); };
  assert.ok(!g(good).some((x) => x.event && x.state === 'watch'));
  assert.ok(g(bad).some((x) => x.event && x.state === 'watch'));
});
