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

const skip = (c, n, role) => { const m = day(7 * n), w = c.state.weeks[m] || { at: 1, from: m, counted: [], sessions: T.sessionsOf(c.state, m) }; return { ...c, state: { ...c.state, weeks: { ...c.state.weeks, [m]: { ...w, sessions: T.withChanges(w.sessions, [{ id: id(n, role), skipped: true }], T.year(c.state)) } } } }; };
const accepted = (c, r) => { let s = { ...c.state, review: { monday: day(14), at: 1, summary: r.summary, points: [], changes: r.changes, left: r.left } }; const list = T.suggestions(s, c.env).filter((x) => /^coach_/.test(x.key)); for (const x of list) s = T.accept(s, x, c.env.today); return { s, list }; };

test('the AI sees every sport with its own numbers: each set of the gym, pace of the runs', () => {
  const S = require('../js/velo-strength-ana.js'), lifts = S.parseExercises({ activityType: 'strength', exercises: ['Squat (Barbell): 60 kg x 6 (RPE 6), 80 kg x 5 (RPE 8)'] }, []);
  const t = P.buildPrompt(ctx('', day(14), [ride(day(13), 100), { ...ride(day(12), 24), sport: 'run', title: 'Easy run', km: 4, tss: 0, ifac: 0, avgHr: 148 }, { ...ride(day(11), 50), sport: 'lift', title: 'Gym', lifts, km: 0, tss: 0, ifac: 0 }]));
  assert.match(t, /EVERYTHING THEY RECORDED IN THE LAST 6 WEEKS, ALL SPORTS/);
  assert.match(t, /gym \| Gym \| 50 min \| Squat \(Barbell\) 1x6 @ 60 kg \(RPE 6\), 1x5 @ 80 kg \(RPE 8\)/);
  assert.match(t, /run \| Easy run \| 24 min \| 4 km \| 6:00 min\/km \| 148 bpm/);
  assert.match(t, /LIFTING DAYS OF THE PLAN \(key: title\), for "add"\nA: Squat day; B: Bench day; light: Light lift/);
});

test('asked for a session on a free day, the coach adds it, and it is in the week once accepted', () => {
  const c = ctx('Add a ride on Thursday and a run on Saturday'), r = P.read(answer([{ op: 'add', day: day(18), ride: 'ez 60', why: 'As you asked.' }, { op: 'add', day: day(19), run: 9, why: '' }]), c);
  assert.deepEqual(r.left, []);
  assert.match(r.changes[0].title, /^Add easy ride on Fri 22 Jan, 60 min/);
  assert.match(r.changes[1].reason, /km instead of 9 km/, 'a run is held to what the last weeks allow');
  const { s, list } = accepted(c, r), w = T.viewWeek(s, day(14), c.env).sessions, added = w.filter((x) => x.added);
  assert.equal(list.length, 2);
  assert.deepEqual(added.map((x) => [x.date, x.sport, x.status]), [[day(18), 'ride', 'planned'], [day(19), 'run', 'planned']]);
  assert.equal(new Set(w.map((x) => x.id)).size, w.length, 'each has an id of its own');
  assert.equal(w.length, T.viewWeek(c.state, day(14), c.env).sessions.length + 2, 'nothing else changed');
  // The plan is made anew for an easier week: what was added stays.
  const easy = T.accept(s, { key: 'k', week: { monday: day(14), as: 'easy' } }, c.env.today);
  assert.equal(T.sessionsOf(easy, day(14)).filter((x) => x.added).length, 2);
});

test('a session left out comes back when the rider asks for its day, never by itself', () => {
  const c = skip(ctx('Put my long ride back'), 2, 'long'), change = [{ op: 'back', session: id(2, 'long'), why: '' }], r = P.read(answer(change), c);
  assert.match(r.changes[0].title, /^Put back .* on Sun 24 Jan/);
  assert.equal(T.viewWeek(accepted(c, r).s, day(14), c.env).sessions.find((x) => x.id === id(2, 'long')).status, 'planned');
  const by = P.read(answer([{ op: 'add', day: day(20), ride: 'ez 60', why: '' }]), c);
  assert.deepEqual(by.changes[0].changes.map((x) => [x.id, x.skipped]), [[id(2, 'long'), false]], 'adding a ride on that day opens the same session, not a second one');
  const quiet = P.read(answer(change), { ...c, words: '' });
  assert.deepEqual(quiet.changes, []);
  assert.match(quiet.left[0], /stays out until you ask for it/);
  assert.match(P.read(answer([{ op: 'add', day: day(18), ride: 'ez 60' }]), { ...c, words: '' }).left[0], /only come in when you ask/);
});

test('what cannot be added is refused with the reason', () => {
  const c = ctx('add things'), no = (change) => { const r = P.read(answer([change]), c); assert.deepEqual(r.changes, [], JSON.stringify(change)); return r.left[0]; };
  assert.match(no({ op: 'add', day: day(13), ride: 'ez 60' }), /that day is over/);
  assert.match(no({ op: 'add', day: day(60), ride: 'ez 60' }), /only the next 4 weeks/);
  assert.match(no({ op: 'add', day: day(20), ride: 'ez 60' }), /is planned that day already/);
  assert.match(no({ op: 'add', day: day(18), ride: 'test' }), /FTP tests have their own days/);
  assert.match(no({ op: 'add', day: day(18), lift: 'Yoga' }), /no lifting day of your plan/);
  assert.match(no({ op: 'add', day: 'soon', ride: 'ez 60' }), /could not be read/);
  assert.match(no({ op: 'back', session: id(2, 'long') }), /in your plan already/);
  assert.equal(P.read(answer([{ op: 'add', day: day(18), ride: 'ez 60' }]), c).asked, true);
});

test('a deleted session is not shown to the AI and cannot be changed by it', () => {
  const c = ctx('Make it shorter'), m = day(14), s = { ...c.state, weeks: { ...c.state.weeks, [m]: { ...c.state.weeks[m], sessions: T.withChanges(c.state.weeks[m].sessions, [{ id: id(2, 'long'), removed: true }], T.year(c.state)) } } }, gone = { ...c, state: s };
  assert.ok(!P.buildPrompt(gone).includes(id(2, 'long')));
  assert.match(P.read(answer([{ op: 'ride', session: id(2, 'long'), ride: 'ez 45' }]), gone).left[0], /not in the coming weeks/);
  assert.match(P.read(answer([{ op: 'add', day: day(20), ride: 'ez 60' }]), gone).changes[0].title, /^Add /, 'its day is free again');
});

test('without an AI key, "add a ride on 1 Jan and 3 Jan" does just that', () => {
  const c = ctx('Add a ride on 22 January and a run on 23 Jan'), r = P.offline(c);
  assert.deepEqual(r.changes.map((x) => [x.day, x.sport]), [[day(18), 'ride'], [day(19), 'run']]);
  assert.match(r.summary, /when you accept it/);
  assert.match(P.offline(skip(ctx('add my workout on Sunday'), 2, 'long')).changes[0].title, /^Put back/);
  const full = P.offline(ctx('Add a ride on Sunday'));
  assert.deepEqual(full.changes, []);
  assert.match(full.summary, /does not fit/);
  assert.match(full.left[0], /planned that day already/);
  assert.deepEqual(P.offline(ctx('How was my week?')).changes, []);
});

test('days in plain words', () => {
  const days = (w, today = '2026-12-31') => P.daysIn(w.toLowerCase(), today).map((x) => x.d); // a Thursday
  assert.deepEqual(days('a ride on 1 Jan and 3 Jan'), ['2027-01-01', '2027-01-03']);
  assert.deepEqual(days('on 1 and 3 January please'), ['2027-01-01', '2027-01-03']);
  assert.deepEqual(days('January 1st and 3rd'), ['2027-01-01', '2027-01-03']);
  assert.deepEqual(days('tomorrow and on Sunday'), ['2027-01-01', '2027-01-03']);
  assert.deepEqual(days('2027-01-05'), ['2027-01-05']);
  assert.deepEqual(days('31 Dec, today'), ['2026-12-31']);
  assert.deepEqual(days('I rode 3 hours'), []);
});
