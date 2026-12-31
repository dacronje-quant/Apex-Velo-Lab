// The page of one activity (src/native-activity.js): what its figures, comparisons and set tiles say, and what they leave out.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { clock, plainTitle, trend, liftsBefore, figures, topCard, exercisesCard } from '../src/native-activity.js';

const require = createRequire(import.meta.url);
const S = require('../../js/velo-strength-ana.js'), M = require('../../js/velo-metrics.js');
const profile = { maxHr: 180, weightKg: 75, ftp: 250 };
const day = (d) => new Date(Date.UTC(2026, 10, 1 + d, 9)).toISOString();
const lift = (id, d, exercises, extra = {}) => ({ id, date: day(d), activityType: 'strength', source: 'Hevy', duration: 3600, exercises, ...extra });
const run = (id, d, km, secs, extra = {}) => ({ id, date: day(d), activityType: 'run', distanceKm: km, duration: secs, ...extra });
const ride = (id, d, extra = {}) => ({ id, date: day(d), activityType: 'ride', duration: 3600, distanceKm: 30, ...extra });
const of = (r, all = [], extra = {}) => figures(r, { all: [r, ...all], profile, S, M, ...extra });
const get = (f, label) => f.more.find((x) => x.label === label);
const text = (html) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

test('times and titles', () => {
  assert.deepEqual([clock(4082), clock(1312), clock(13), clock(3599.6), clock(0)], ['1:08:02', '21:52', '0:13', '1:00:00', '0:00']);
  assert.equal(plainTitle('Sunday 29 Nov — Full Body A'), 'Full Body A');
  assert.equal(plainTitle('Saturday — Full Body A | Strength'), 'Full Body A | Strength');
  assert.equal(plainTitle('29 Nov 2026: Legs'), 'Legs');
  // A day that is all there is, or part of the name, stays.
  for (const t of ['Sunday', 'Sunday ride', 'Sunday Bay loop - hilly', 'Monster ride', '30/15s — 2 × 13', 'March on — tempo', '']) assert.equal(plainTitle(t), t);
});

test('a lift: volume, sets and effort come from its sets; the comparison is with lifts only', () => {
  const lines = ['Squat (Barbell): 2x5 @ 100 kg (RPE 8)', 'Bench Press (Barbell): 80 kg x 6 (RPE 7), 80 kg x 5 (RPE 9)'];
  const r = lift('a', 40, lines, { hevy: { setCount: 6, workingSetCount: 4, volumeKg: 1880 }, strengthTss: 45, strengthTssMethod: 'sets & RPE', heavyLegs: true });
  const before = [10, 20, 30].map((d) => lift(`b${d}`, d, ['Squat (Barbell): 2x5 @ 94 kg'], { duration: 3000, hevy: { workingSetCount: 2, volumeKg: 940 } }));
  const f = of(r, [...before, ride('r', 35, { duration: 36000 })]);
  assert.deepEqual(f.main.map((m) => [m.label, m.value, m.delta]), [['Time', '1:00:00', '+20%'], ['Volume', '1,880', '+100%'], ['Sets', '4', '+100%']]);
  assert.equal(f.against, 'Compared with your 90-day average');
  assert.equal(get(f, 'Reps').value, '21');
  assert.equal(get(f, 'Average effort').value, '8');
  assert.deepEqual([get(f, 'Hard sets').value, get(f, 'Hard sets').unit], ['3', '/ 4']);
  assert.equal(get(f, 'Warm-up sets').value, '2');
  assert.match(get(f, 'Strength load').tip, /your sets and their effort/);
  assert.match(get(f, 'Squat max').tip, /estimated one-rep max, from 100 kg × 5/);
  assert.deepEqual(f.chips.map((c) => c[1]), ['Best yet: Squat', 'Most volume in 90 days', 'Heavy leg day']);
  assert.match(f.strip, /Sets by muscle: Legs 2, Chest 2|Sets by muscle: Chest 2, Legs 2/);
});

test('without enough to compare with, or without data, nothing is claimed', () => {
  const alone = of(lift('a', 40, ['Squat (Barbell): 5 reps']));
  assert.equal(alone.against, '');
  assert.ok(alone.main.every((m) => !m.delta));
  assert.deepEqual(alone.more.map((m) => m.label), ['Reps'], 'no effort, load, heart rate or warm-ups that nobody logged');
  const two = of(lift('a', 40, []), [lift('b', 30, []), lift('c', 20, [])]);
  assert.equal(two.against, '', 'two sessions are no average');
  const later = of(lift('a', 5, []), [10, 20, 30].map((d) => lift(`l${d}`, d, [])));
  assert.equal(later.against, '', 'later sessions are not "before"');
  assert.equal(topCard({ id: 'x', date: day(1), activityType: 'strength' }, { all: [], profile, S, M }), '', 'no figures, no card');
  for (const r of [lift('a', 1, null), run('b', 1, 0, 0), run('c', 1, 5, 0), ride('d', 1, { duration: 0, distanceKm: 0 }), ride('e', 1, { np: 200 }), { id: 'f', date: 'nonsense', activityType: 'other', duration: 60 }]) {
    for (const p of [profile, {}, undefined]) assert.doesNotMatch(topCard(r, { all: [r], profile: p, S, M }), /NaN|undefined|Infinity|null/);
  }
});

test('the change of an exercise: against the last time, the best only when it beats every time', () => {
  const past = [lift('a', 1, ['Squat (Barbell): 1x5 @ 110 kg']), lift('b', 8, ['Squat (Barbell): 1x5 @ 100 kg', 'Pull Up: 3x8'])];
  const now = (l) => { const r = lift('now', 20, [l]), x = S.parseExercises(r, [])[0]; return trend(x, liftsBefore(r, past, S).get(x.title)); };
  assert.equal(now('Squat (Barbell): 1x5 @ 105 kg').kind, 'up');
  assert.match(now('Squat (Barbell): 1x5 @ 105 kg').text, /^\+\d.*kg$/);
  assert.equal(now('Squat (Barbell): 1x5 @ 120 kg').kind, 'best');
  assert.equal(now('Squat (Barbell): 1x5 @ 90 kg').kind, 'down');
  assert.deepEqual(now('Squat (Barbell): 1x5 @ 100 kg'), { kind: 'same', text: 'Same' });
  assert.deepEqual(now('Pull Up: 3x9'), { kind: 'up', text: '+1 rep' });
  assert.deepEqual(now('Deadlift (Barbell): 1x5 @ 100 kg'), { kind: 'new', text: 'New' });
  assert.equal(now('Pull Up: 3x5 @ 10 kg'), null, 'weight against bodyweight cannot be compared');
});

test('every set is a tile; equal sets share the one effort that was logged', () => {
  const r = lift('a', 1, ['Squat (Barbell): 5x5 @ 100 kg (RPE 8)', 'Pulldown (Wide Parellel Grip): 60 kg x 11 (RPE 6), 60 kg x 10', 'Plank: 2x60s', 'Pull Up: 8 reps']);
  const html = exercisesCard(r, { all: [r], S });
  assert.equal(html.match(/class="av-set[ "]/g).length, 5 + 2 + 2 + 1);
  assert.match(html, /aria-label="4 sets of 5 reps at 100 kg, effort 8 of 10" style="--n:4/, 'four to a row');
  assert.match(html, /aria-label="5 reps at 100 kg, effort 8 of 10" style="--n:1/);
  assert.match(html, /Pulldown <small>Wide Parallel Grip<\/small>/, 'the typing error of the source is not repeated');
  assert.match(text(html), /60 kg × 11 6 60 kg × 10/);
  assert.match(html, /<b class="num">60<\/b><em class="num">sec<\/em>/);
  assert.doesNotMatch(html, /As it was logged/, 'nothing was left out, so nothing to look up');
});

test('what cannot be read as sets stays readable, and text from outside is never markup', () => {
  const odd = lift('a', 1, ['Squat (Barbell): 5 reps', 'felt <b>great</b> today']), html = exercisesCard(odd, { all: [], S });
  assert.match(html, /As it was logged[\s\S]*felt &lt;b&gt;great&lt;\/b&gt; today/);
  const evil = lift('b', 1, ['<img src=x onerror=alert(1)>: 3x5 @ 50 kg']), both = exercisesCard(evil, { all: [], S }) + topCard(evil, { all: [], profile, S, M });
  assert.doesNotMatch(both, /<img/);
  assert.equal(exercisesCard(lift('c', 1, []), { all: [], S }), '');
});

test('a run: pace, both feet, heart rate zone, and the last run while there is no average', () => {
  const r = run('a', 20, 5, 1500, { avgHr: 150, maxHr: 171, avgCadence: 84, np: 240, elapsedSec: 1560, sufferScore: 40 });
  const f = of(r, [run('b', 10, 4, 1240)]);
  assert.deepEqual(f.main.map((m) => [m.label, m.value, m.delta]), [['Distance', '5', '+1 km'], ['Time', '25:00', ''], ['Pace', '5:00', '10 s faster']]);
  assert.match(f.against, /^Compared with your last run, 11 Nov$/);
  assert.equal(get(f, 'Steps a minute').value, '168');
  assert.equal(get(f, 'Metres per beat').value, '1.33');
  assert.equal(get(f, '10 km would be').value, '50:00');
  assert.equal(get(f, 'Of max HR').value, '83');
  assert.equal(get(f, 'Stopped').value, '1:00');
  assert.match(get(f, 'Power').tip, /estimate/);
  assert.match(f.strip, /Average 150 bpm: Zone 4/);
  const more = of(r, [5, 10, 15].map((d) => run(`c${d}`, d, 4, 1320)));
  assert.equal(more.against, 'Compared with your 90-day average');
  assert.deepEqual(more.chips.map((c) => c[1]), ['Longest run in 90 days', 'Fastest pace in 90 days']);
  const walk = of({ ...r, id: 'w', activityType: 'walk' }, []);
  assert.ok(!get(walk, 'Power') && !get(walk, '10 km would be'), 'no race sums or power for a walk');
});

test('a ride: its figures, the zones of its power, and the large ones are not repeated', () => {
  const r = ride('a', 20, { np: 200, avgWatts: 190, maxWatts: 700, if: 0.8, tss: 64, kj: 684, avgHr: 140, maxHr: 165, avgCadence: 88, maxCadence: 110, leftBal: 52.3, rightBal: 47.7, maxSpeedKmh: 51.2 });
  const f = of(r, [], { analysis: { metrics: { hrAvg: 141 }, zones: [600, 1800, 600, 400, 200, 0, 0] }, speed: 30 });
  assert.deepEqual(f.main.map((m) => `${m.label} ${m.value}`), ['Time 1:00:00', 'Distance 30', 'Norm. power 200']);
  const now = Object.fromEntries(f.more.map((m) => [m.label, m.value]));
  assert.deepEqual([now['Per kilo'], now.Intensity, now.Variability, now['Zone 4 and up'], now['Left / right'], now.Cadence, now.Speed, now['Top speed'], now.TSS], ['2.67', '0.80', '1.05', '10:00', '52 / 48', '88 / 110', '30', '51.2', '64']);
  assert.match(f.strip, /Z2 Endurance 50%/);
  assert.doesNotMatch(f.strip, /Z6/, 'no zone without time');
  const plain = of(ride('b', 20, { distanceKm: 0, tss: 17, tssEstimated: true, tssMethod: 'hr', avgHr: 140, maxHr: 146 }));
  assert.deepEqual(plain.main.map((m) => m.label), ['Time', 'TSS', 'Heart rate']);
  assert.match(plain.main[1].tip, /Estimated from heart rate/);
  assert.ok(!get(plain, 'TSS') && !get(plain, 'Heart rate'));
});

test('the card: explanations on every small figure, and a long list starts short', () => {
  const r = ride('a', 20, { np: 200, avgWatts: 190, maxWatts: 700, if: 0.8, tss: 64, kj: 684, avgHr: 140, maxHr: 165, avgCadence: 88, maxCadence: 110, maxSpeedKmh: 51.2, elevationGainM: 300 });
  const html = topCard(r, { all: [], profile, S, M, speed: 30 }), small = html.match(/<button type="button" class="av-act-fig"[^>]*>/g);
  assert.ok(small.length > 9 && small.every((b) => /data-tip="[^"]{8,}"/.test(b)));
  assert.equal(small.filter((b) => / hidden/.test(b)).length, small.length - 6);
  assert.match(html, new RegExp(`All ${small.length} figures`));
  const short = topCard(run('b', 1, 5, 1500), { all: [], profile, S, M });
  assert.doesNotMatch(short, / hidden|All \d/);
});
