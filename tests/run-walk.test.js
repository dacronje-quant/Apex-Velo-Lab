const { test } = require('node:test');
const assert = require('node:assert/strict');
const R = require('../js/velo-run-walk.js');

const now = new Date(2026, 11, 30, 12); // a Wednesday
const at = (daysAgo) => new Date(now.getTime() - daysAgo * 86400000).toISOString();
const run = (id, daysAgo, km, sec, hr = 150, extra = {}) => ({ id, source: 'Strava', stravaActivityId: id, activityType: 'run', sportType: 'Run', title: id, date: at(daysAgo), duration: sec, distanceKm: km, avgHr: hr, ...extra });
const walk = (id, daysAgo, km, sec, hr = 100, extra = {}) => run(id, daysAgo, km, sec, hr, { activityType: 'walk', sportType: 'Walk', ...extra });
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} is not ${b}`);

test('sessions are runs, walks and hikes only, oldest first, with pace and distance per heartbeat', () => {
  const s = R.sessions([run('b', 1, 3, 1500, 150), walk('a', 5, 2, 1800), { id: 'ride', date: at(1), duration: 3600, distanceKm: 30 },
    { id: 'gym', activityType: 'strength', date: at(1), duration: 3600 }, run('nodate', 1, 3, 900, 150, { date: 'x' })]);
  assert.deepEqual(s.map(x => x.id), ['a', 'b']);
  near(s[1].pace, 500);
  near(s[1].perBeat, 3000 / (150 * 25));
  assert.deepEqual(R.sessions([run('b', 1, 3, 1500), walk('a', 5, 2, 1800)], 'run').map(x => x.id), ['b']);
  assert.equal(R.sessions([walk('h', 1, 5, 6000, 93, { sportType: 'Hike' })])[0].hike, true);
});

test('missing distance or heart rate leaves a value out instead of making one up', () => {
  const [a, b] = R.sessions([run('treadmill', 2, 0, 1800, 140), run('nohr', 1, 5, 1800, 0)]);
  assert.deepEqual([a.pace, a.perBeat, b.perBeat], [0, 0, 0]);
  const t = R.totals([a, b]);
  near(t.pace, 360); // the treadmill run has no distance, so its time does not slow the average down
  assert.equal(t.sec, 3600);
  assert.equal(R.fmtPace(0), '--');
  assert.deepEqual(R.records([a]), { longestRun: null, longestWalk: null, fastestRuns: [], fastestWalk: null, fiveK: null, bestWeek: null, weekStreak: 1 });
  assert.deepEqual(R.records([]).weekStreak, 0);
});

test('a session both linked to a recorded one and imported from Strava counts once', () => {
  const file = run('fit', 3, 5, 1800, 150, { source: 'FIT import', stravaActivityId: undefined, strava: { activityId: '77' } });
  assert.deepEqual(R.sessions([file, run('77', 3, 5, 1800)]).map(s => s.id), ['fit']);
});

test('average pace is total time over total distance, and the period is compared with the one before', () => {
  const s = R.sessions([run('a', 1, 2, 1000), run('b', 3, 8, 3200), run('old', 45, 5, 2000), run('older', 200, 9, 100)]);
  const { cur, prev } = R.kpis(s, 42, now);
  near(cur.pace, 420);
  assert.equal(cur.longest.id, 'b');
  assert.deepEqual([cur.sessions, prev.sessions], [2, 1]);
  assert.equal(R.kpis(s, 0, now).prev, null);
  assert.equal(R.kpis(R.sessions([run('a', 1, 2, 1000)]), 42, now).prev, null);
});

test('weeks start on Monday, keep empty weeks and split runs from walks', () => {
  const s = R.sessions([run('wed', 0, 3, 1200), walk('mon', 2, 1, 700), run('sun', 3, 4, 1600), run('far', 300, 4, 1600)]);
  const w = R.weekly(s, 6, now);
  assert.equal(w.length, 6);
  assert.deepEqual([w[5].run.km, w[5].walk.km, w[5].km, w[5].sessions], [3, 1, 4, 2]);
  assert.deepEqual([w[4].km, w[3].km], [4, 0]);
  assert.deepEqual(w[5].ids, ['mon', 'wed']);
  assert.ok(R.weekly(s, 0, now).length > 40);
  assert.equal(R.monthly(s, now).at(-1).km, 8);
  const t = R.thisWeek(s, now);
  assert.deepEqual([t.km, t.sessions, t.usualKm], [4, 2, 1]);
});

test('weeks stay whole across the clock change', () => {
  const s = R.sessions([run('x', 0, 3, 1200)]);
  for (const d of [new Date(2026, 10, 4), new Date(2026, 3, 1)]) {
    const w = R.weekly(s, 10, d);
    assert.equal(w.length, 10);
    assert.ok(w.every(b => b.start.getDay() === 1 && b.start.getHours() === 0));
  }
});

test('records name each run once at the longest distance it holds, and estimate 5 km from the best run', () => {
  const s = R.sessions([run('five', 20, 5.1, 1836), run('three', 10, 3.5, 1190), run('sprint', 5, 0.4, 80), walk('stroll', 4, 6, 5400), walk('hike', 2, 2, 1300)]);
  const r = R.records(s);
  assert.equal(r.longestRun.id, 'five');
  assert.deepEqual(r.fastestRuns.map(f => [f.km, f.s.id]), [[3, 'three'], [5, 'five']]);
  assert.equal(r.longestWalk.id, 'stroll');
  assert.equal(r.fastestWalk.id, 'hike');
  assert.equal(r.fiveK.from.id, 'three');
  near(r.fiveK.sec, 1190 * Math.pow(5 / 3.5, 1.06));
  assert.equal(R.fmtPace(359.6), '6:00');
});
