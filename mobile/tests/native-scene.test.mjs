// The landscape at the top of the pages (src/native-scene*.js) and the drawn barbell (src/native-barbell.js): what
// they show comes from the rider's data, and without data they claim nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SKIES, skyAt, hills, ridgeLine } from '../src/native-scene-draw.js';
import { normalise, loadRidge, weekRidge, forestOf, effortRidge, skyTokens, SKY_CHOICES } from '../src/native-scene.js';
import { platesPerSide, parseLift, topBarbellLift, barbellCard } from '../src/native-barbell.js';

const lum = (hex) => { const n = parseInt(hex.slice(1), 16), f = (v) => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }; return .2126 * f(n >> 16) + .7152 * f((n >> 8) & 255) + .0722 * f(n & 255); };
const contrast = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + .05) / (lo + .05); };

test('the sky follows the clock', () => {
  const at = (h, m = 0) => skyAt(new Date(2026, 5, 1, h, m));
  assert.deepEqual([at(2), at(5), at(9, 29), at(9, 30), at(16, 29), at(16, 30), at(20, 59), at(21)], ['night', 'dawn', 'dawn', 'day', 'day', 'dusk', 'dusk', 'night']);
  assert.deepEqual(SKY_CHOICES.map(([k]) => k), ['auto', ...Object.keys(SKIES)]);
});

test('under every sky, text is readable on the page, cards, fields, buttons and selected controls', () => {
  for (const key of Object.keys(SKIES)) {
    const t = skyTokens(key);
    for (const ground of ['--bg-1', '--bg-2', '--bg-3', '--av-card-top', '--av-field', '--surface-2']) for (const text of ['--text-1', '--text-2', '--text-3']) assert.ok(contrast(t[text], t[ground]) >= 4.5, `${key}: ${text} on ${ground} is ${contrast(t[text], t[ground]).toFixed(2)}`);
    for (const sun of ['--av-sun-1', '--av-sun-2']) assert.ok(contrast('#1d1712', t[sun]) >= 7, `${key}: the main button`);
    assert.ok(contrast(t['--av-on-tonal'], t['--av-tonal']) >= 4.5, `${key}: a tonal button`);
    assert.ok(contrast(t['--av-accent'], t['--bg-3']) >= 4.5, `${key}: a link on a card`);
  }
});

test('Today: the ridge is six weeks of load plus the planned week; too little data gives no ridge', () => {
  assert.equal(loadRidge([]), null);
  assert.equal(loadRidge([0, 0, 50, 0, 60]), null, 'two days are not a trend');
  const quiet = loadRidge([...Array(21).fill(10), ...Array(21).fill(90)]);
  assert.equal(quiet.values.length, 49); assert.equal(quiet.planned, false);
  assert.ok(quiet.values[36] > quiet.values[8] + .5, 'the harder weeks stand higher');
  assert.ok(Math.abs(quiet.today - 41 / 48) < 1e-9, 'today is where the plan begins');
  assert.equal(loadRidge(Array(42).fill(40), [80]).planned, true);
  for (const v of quiet.values) assert.ok(v >= 0 && v <= 1);
});

test('steady values look steady: the ridge never blows a small change up into a mountain', () => {
  const v = normalise([50, 51, 50, 49, 50]);
  assert.ok(Math.max(...v) - Math.min(...v) < .1);
  assert.equal(normalise([0, 0, 0]), null);
});

test('Train: one peak for each day with training, the longest the highest', () => {
  assert.equal(weekRidge(Array(7).fill(0)), null);
  const v = weekRidge([60, 0, 0, 120, 0, 0, 0]), at = (day) => v[Math.round((1 / 14 + day / 7) * (v.length - 1))];
  assert.ok(at(3) > at(0) && at(0) > at(1) + .2 && at(5) < .1);
});

test('Activity: a tree for every activity of the last 30 days, taller for longer, in the colour of its sport', () => {
  const now = new Date(2026, 5, 30, 12).getTime(), day = (n) => new Date(now - n * 86400000).toISOString();
  const trees = forestOf([{ date: day(1), duration: 7200 }, { date: day(1), duration: 1200, activityType: 'strength' }, { date: day(20), duration: 1200, activityType: 'run' }, { date: day(45), duration: 9000 }], now);
  assert.equal(trees.length, 3, 'nothing older than 30 days');
  assert.ok(trees[0].x < trees[1].x, 'older on the left');
  assert.equal(new Set(trees.map((t) => t.x)).size, 3, 'two on one day stand side by side');
  assert.equal(new Set(trees.map((t) => t.color)).size, 3);
  const [run] = trees, ride = trees.find((t) => t.h > 40);
  assert.ok(ride && ride.h > run.h);
});

test('an activity: the ridge is its own power or heart rate, or nothing', () => {
  assert.equal(effortRidge(null), null); assert.equal(effortRidge(Array(500).fill({ power: 0 })), null);
  const v = effortRidge([...Array(300).fill({ power: 100 }), ...Array(300).fill({ power: 250 })]);
  assert.equal(v.length, 48); assert.ok(v[40] > v[5] + .4);
  const y = ridgeLine(hills(8, 3), { w: 300, base: 100, height: 60 });
  for (let x = 0; x <= 300; x += 10) assert.ok(Number.isFinite(y(x)));
});

test('barbell: the plates a lifter would load, heaviest first', () => {
  assert.deepEqual(platesPerSide(100), [25, 15]);
  assert.deepEqual(platesPerSide(142.5), [25, 25, 10, 1.25]);
  assert.deepEqual(platesPerSide(20), []); assert.deepEqual(platesPerSide(12), []); assert.deepEqual(platesPerSide(NaN), []);
  for (let kg = 20; kg <= 300; kg += 2.5) assert.ok(Math.abs(20 + 2 * platesPerSide(kg).reduce((a, p) => a + p, 0) - kg) < 1e-6, `${kg} kg`);
});

test('barbell: the heaviest set is read from both ways an exercise line is written', () => {
  assert.deepEqual(parseLift('Squat (Barbell): 4x5 @ 100 kg'), { name: 'Squat (Barbell)', kg: 100, reps: 5 });
  assert.deepEqual(parseLift('Bench Press (Barbell): 80 kg x 5, 87.5 kg x 3 (RPE 8), 80 kg x 6'), { name: 'Bench Press (Barbell)', kg: 87.5, reps: 3 });
  assert.equal(parseLift('Plank: 3x 60 s'), null); assert.equal(parseLift(''), null);
  const day = ['Leg Press (Machine): 3x10 @ 180 kg', 'Squat (Barbell): 4x5 @ 100 kg', 'Row (Barbell): 60 kg x 8'];
  assert.equal(topBarbellLift(day).kg, 100, 'a machine has no bar');
  assert.match(barbellCard(day), /100 kg: 25, 15 kg on each side of a 20 kg bar/);
  assert.equal(barbellCard(['Leg Press (Machine): 3x10 @ 180 kg']), ''); assert.equal(barbellCard(undefined), '');
  assert.doesNotMatch(barbellCard(['<img src=x> (Barbell): 1x1 @ 60 kg']), /<img/);
});
