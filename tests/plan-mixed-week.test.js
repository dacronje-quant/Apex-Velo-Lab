'use strict';
// The week in which the rider's own dated plan begins: its first days still come from the weekly rules, the rest from the
// plan. Every session is one of its own, no day gets a second one, and a change to one leaves the other alone.
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../js/velo-training.js');
const Y = require('../js/velo-year-plan.js');
const P = require('../js/velo-plan-track.js');
const C = require('../js/velo-plan-coach.js');
const { samplePlan } = require('./sample-plan.cjs');

const MONDAY = '2026-12-28', BEGINS = '2027-01-01'; // a Friday
const file = { ...samplePlan(MONDAY), start: BEGINS };
file.weeks = file.weeks.map((w, i) => (i ? w : { ...w, s: [{ d: 4, ride: 'ez 50', role: 'easy' }, { d: 5, lift: 'light', role: 'liftA', main: [['Squat (Barbell)', 2, 8, 70]] }, { d: 6, run: 2.5, role: 'run' }] }));
const plan = Y.read(JSON.stringify(file));
const env = (today, activities = []) => ({ today, activities, blockSessions: [], ftp: 200, weightKg: 75 });
const lift = { id: 'a1', day: '2026-12-31', sport: 'lift', min: 50, title: 'Full body', lifts: [], tss: 0, ifac: 0, km: 0, load: 50, heavyLegs: true };

/** My Training began on Wednesday by the weekly rules, and the plan file was loaded the same day. */
const begun = (adjust = false) => {
  const rules = T.changeOptions(T.emptyState(), {}, env('2026-12-30'), 1), s = T.followPlan(rules, plan, env('2026-12-30'), 2);
  return adjust ? { ...s, follow: { ...s.follow, adjust: true } } : s;
};
const week = (s) => s.weeks[MONDAY].sessions;
const doubles = (list) => list.filter((s, i) => !s.skipped && list.some((x, k) => k < i && !x.skipped && x.date === s.date && x.sport === s.sport)).map((s) => `${s.date} ${s.title}`);

/** The same week as earlier versions saved it: the sessions of the rules and of the plan share their ids. */
const old = () => {
  const s = begun(), rules = { heavyLegs: false, hard: false };
  return { ...s, plan: undefined, weeks: { [MONDAY]: { at: 5, from: '2026-12-30', counted: [], sessions: [
    { id: `${MONDAY}_run`, ...rules, sport: 'run', kind: 'run', title: 'Easy run', min: 35, date: '2027-01-03', moved: true },
    { id: `${MONDAY}_easy`, ...rules, sport: 'ride', kind: 'easy', focus: 'endurance', title: 'Easy endurance ride', min: 75, date: '2027-01-01', moved: true },
    ...Y.sessions(plan, MONDAY)
  ] } } };
};
const read = (s) => ({ ...T.parse(JSON.stringify(s)), plan });

test('every session of the week the plan begins in has an id of its own', () => {
  const ids = week(begun()).map((s) => s.id);
  assert.ok(week(begun()).some((s) => !s.year) && week(begun()).some((s) => s.year), 'both kinds are in it');
  assert.equal(new Set(ids).size, ids.length, ids.join(' '));
});

test('leaving out, moving or accepting a change for one session leaves the other alone', () => {
  const s = begun();
  for (const one of week(s)) {
    const after = T.withChanges(week(s), [{ id: one.id, skipped: true }], plan);
    assert.deepEqual(after.filter((x) => x.skipped).length, 1, one.id);
  }
});

test('the rules never put their sessions on the days of the plan, by themselves or as a suggestion', () => {
  for (const activities of [[], [lift]]) for (const today of ['2026-12-31', '2027-01-01', '2027-01-02']) {
    const e = env(today, activities.filter((a) => a.day <= today)), out = P.adjust(T.ensureWeek(begun(true), e), e, 3);
    assert.deepEqual(week(out.state).filter((x) => !x.year && x.date >= BEGINS).map((x) => x.id), [], today);
    assert.deepEqual(week(out.state).filter((x) => x.year && x.date < BEGINS).map((x) => x.id), [], today);
    assert.deepEqual(doubles(week(out.state)), [], today);
    assert.ok(out.made.length <= 2, `${today}: ${out.made.map((m) => m.title).join(' / ')}`);
    for (const sg of T.suggestions(out.state, e)) for (const c of sg.changes) assert.ok(!c.date || c.date < BEGINS || week(out.state).find((x) => x.id === c.id).year, sg.title);
  }
});

test('a week saved with shared ids is put right when it is read, the same way every time', () => {
  const s = read(old()), ids = week(s).map((x) => x.id);
  assert.equal(new Set(ids).size, 5);
  assert.deepEqual(week(s).filter((x) => x.year).map((x) => x.id).sort(), Y.sessions(plan, MONDAY).map((x) => x.id).sort(), 'the plan keeps its ids');
  assert.deepEqual(week(read(s)).map((x) => x.id), ids, 'reading it again changes nothing');
  const after = T.withChanges(week(s), [{ id: week(s).find((x) => x.title === 'Easy endurance ride').id, skipped: true }], plan);
  assert.deepEqual(after.filter((x) => x.skipped).map((x) => x.title), ['Easy endurance ride']);
});

test('undo puts back the right session of a week that was put right', () => {
  const raw = old(), run = { ...raw.weeks[MONDAY].sessions[0], date: '2026-12-30', moved: false };
  raw.moves = { [`missed_${run.id}_2026-12-30`]: { at: 3, day: '2026-12-31', monday: MONDAY, title: 'Move the missed easy run from Wed to Thu', was: { [MONDAY]: { sessions: [run] } }, missed: run.id } };
  const s = read(raw), key = Object.keys(s.moves)[0], back = P.undo(s, key, 9), was = week(back).filter((x) => x.sport === 'run');
  assert.deepEqual(was.map((x) => [x.date, !!x.year]).sort(), [['2026-12-30', false], ['2027-01-03', true]]);
  assert.equal(P.adjust({ ...back, follow: { ...back.follow, adjust: true } }, env('2026-12-31'), 10).made.filter((m) => m.key.startsWith('missed_')).length, 0, 'and it is not made again');
});

test('what was done counts for the session that is open, not for the one left out that day', () => {
  const s = begun(), [a, b] = [{ id: 'x', sport: 'ride', date: BEGINS, min: 75, hard: false, skipped: true, title: 'Left out' }, { id: 'y', sport: 'ride', date: BEGINS, min: 60, hard: false, title: 'Open' }];
  const e = env(BEGINS, [{ ...lift, id: 'r', sport: 'ride', day: BEGINS, heavyLegs: false }]), v = T.viewWeek({ ...s, weeks: { [MONDAY]: { at: 1, from: MONDAY, counted: [], sessions: [a, b] } } }, MONDAY, e, { raw: true });
  assert.deepEqual(v.sessions.map((x) => [x.title, x.status]).sort(), [['Left out', 'skipped'], ['Open', 'done']]);
});

test('an order of the week the rider undid is not made again the next day', () => {
  const heavy = (id, d) => ({ id: `${T.addDays(MONDAY, 7)}_${id}`, year: true, sport: 'lift', kind: 'liftA', role: id, lift: 'A', main: [], date: d, title: id, min: 60, hard: true, heavyLegs: true });
  const monday = T.addDays(MONDAY, 7), at = (n) => T.addDays(monday, n), acts = [{ ...lift, id: 'h', day: at(1) }];
  const s = { ...begun(true), weeks: { [monday]: { at: 1, from: monday, counted: [], sessions: [heavy('liftA', at(0)), heavy('liftB', at(4)), heavy('liftC', at(5))] } } };
  const first = P.adjust(s, env(at(2), acts), 3), key = first.made.map((m) => m.key).find((k) => k.startsWith('order_'));
  assert.ok(key, 'two heavy days in a row are moved apart');
  const back = P.undo(first.state, key, 4);
  assert.deepEqual(P.adjust(back, env(at(3), acts), 5).made.map((m) => m.key), []);
});

test('the coach can change the sessions of the plan and never reaches one of the weekly rules', () => {
  const s = begun(), e = env('2026-12-30'), rule = week(s).find((x) => !x.year), own = week(s).find((x) => x.year && x.sport === 'run');
  const { changes, left } = C.check([{ op: 'skip', session: rule.id, why: 'Probe' }, { op: 'skip', session: own.id, why: 'Probe' }], { state: s, env: e });
  assert.deepEqual(changes.flatMap((c) => c.changes.map((x) => x.id)), [own.id]);
  assert.equal(left.length, 1);
  assert.deepEqual(week(T.accept(s, { key: 'probe', ...changes[0] }, e.today)).filter((x) => x.skipped).map((x) => x.id), [own.id], 'one session is left out, not two');
});

test('the days before week 1 are the first days, never week 0', () => {
  const zero = Y.read(JSON.stringify({ ...file, weeks: file.weeks.map((w, i) => ({ ...w, n: i, kind: 'build' })) })), s = { ...begun(), plan: zero };
  assert.equal(Y.weekInfo(zero, MONDAY).index, 0);
  for (const today of ['2026-12-31', '2027-01-05']) {
    const e = env(today), ctx = { state: s, env: e, words: 'very busy' }, asked = C.check([{ op: 'week', week: MONDAY, as: 'easy' }, { op: 'week', week: MONDAY, as: 'plan' }], ctx);
    assert.doesNotMatch([C.offline(ctx), T.brief(s, e), asked].map((x) => JSON.stringify(x)).join('\n'), /week 0/i, today);
  }
});

test('a deleted session is out of the week and of every later proposal, and can be put back as it was', () => {
  const s = begun(), e = env('2026-12-31'), one = week(s).find((x) => x.year && x.sport === 'ride'), set = (st, removed) => ({ ...st, weeks: { ...st.weeks, [MONDAY]: { ...st.weeks[MONDAY], sessions: T.withChanges(week(st), [{ id: one.id, removed }], plan) } } });
  const gone = set(s, true), v = T.viewWeek(gone, MONDAY, e);
  assert.deepEqual(v.sessions.map((x) => x.id), T.viewWeek(s, MONDAY, e).sessions.map((x) => x.id).filter((x) => x !== one.id), 'only that one is gone');
  assert.deepEqual(v.removed.map((x) => x.id), [one.id]);
  for (const today of ['2027-01-01', '2027-01-02', '2027-01-03']) {
    const later = P.adjust(T.ensureWeek(gone, env(today)), env(today), 9).state;
    assert.ok(!T.viewWeek(later, MONDAY, env(today)).sessions.some((x) => x.id === one.id), today);
    for (const sg of T.suggestions(later, env(today))) assert.ok(!(sg.changes || []).some((c) => c.id === one.id), sg.title);
  }
  // What was done on that day anyway counts as extra, not as the deleted session.
  const rode = { id: 'r1', day: one.date, sport: 'ride', min: 60, title: 'Ride', lifts: [], tss: 40, ifac: 0.7, km: 25, load: 40, heavyLegs: false }, after = T.viewWeek(gone, MONDAY, env('2027-01-03', [rode]));
  assert.ok(after.extra.some((a) => a.id === 'r1') || after.sessions.some((x) => x.activity === 'r1' && x.id !== one.id));
  const back = T.viewWeek(read(set(gone, false)), MONDAY, e).sessions.find((x) => x.id === one.id);
  assert.deepEqual([back.date, back.min, back.ride, back.status], [one.date, one.min, one.ride, 'planned']);
});

test('a deleted event is no flag in the calendar any more', () => {
  const flagged = plan.weeks.flatMap((w) => Y.sessions(plan, w.start).map((x) => ({ x, m: w.start }))).find(({ x }) => x.event), s = begun(), before = Y.flags(s), left = before.length - 1;
  const list = T.sessionsOf(s, flagged.m), gone = { ...s, weeks: { ...s.weeks, [flagged.m]: { at: 1, from: flagged.m, counted: [], sessions: T.withChanges(list, [{ id: flagged.x.id, removed: true }], plan) } } };
  assert.ok(before.some((f) => f.id === flagged.x.id));
  assert.ok(!Y.flags(gone).some((f) => f.id === flagged.x.id));
  assert.equal(Y.flags(gone).length, left, 'the others stay');
});
