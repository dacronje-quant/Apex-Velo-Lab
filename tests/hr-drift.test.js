'use strict';
// Heart-rate drift (js/velo-insight.js): the steady part of a steady ride, matching efforts of an interval ride.
const test = require('node:test');
const assert = require('node:assert/strict');
global.VeloMetrics = require('../js/velo-metrics.js');
const I = require('../js/velo-insight.js');

/** 1 Hz ride from [seconds, watts] steps. Heart rate follows power with a 60 s time constant and climbs `rise` bpm an hour. */
function ride(steps, { rise = 0, noise = 0 } = {}) {
  const out = [];
  let hr = 90, t = 0;
  for (const [sec, watts] of steps) {
    for (let i = 0; i < sec; i++, t++) {
      hr += (80 + watts * 0.35 - hr) / 60;
      const wobble = noise * Math.sin(t * 1.7) * Math.cos(t * 0.31);
      out.push({ time: t, power: Math.max(0, Math.round(watts + wobble)), hr: Math.round(hr + (rise * t) / 3600), cadence: 88 });
    }
  }
  return out;
}
const reps = (n, on, off) => Array.from({ length: n }, () => [on, off]).flat();

test('a steady ride with pedalling noise is measured, warm-up and cool-down left out', () => {
  const flat = I.hrDrift(ride([[600, 90], [3600, 110], [480, 60]], { noise: 45 }));
  assert.equal(flat.kind, 'steady');
  assert.ok(Math.abs(flat.pct) < 1.5, `no drift read as ${flat.pct}%`);
  assert.ok(flat.from >= 540 && flat.to <= 4320, `steady part ${flat.from}-${flat.to}`);
  const up = I.hrDrift(ride([[600, 90], [3600, 110], [480, 60]], { noise: 45, rise: 16 }));
  assert.ok(up.pct > 4 && up.pct < 9, `16 bpm an hour read as ${up.pct}%`);
});

test('4 x 8 min has its own measure, never the steady one', () => {
  const steps = [[600, 110], ...reps(4, [480, 220], [240, 90]), [300, 80]];
  assert.notEqual(I.decoupling(ride(steps)).status, 'ok');
  const flat = I.hrDrift(ride(steps)), up = I.hrDrift(ride(steps, { rise: 12 }));
  assert.equal(flat.kind, 'intervals');
  assert.ok(Math.abs(flat.pct) < 1.5, `no drift read as ${flat.pct}%`);
  assert.ok(up.pct > flat.pct + 2, `12 bpm an hour read as ${up.pct}%`);
  assert.ok(up.hr2 > up.hr1);
});

test('30/15 blocks count as long efforts', () => {
  const block = reps(13, [30, 260], [15, 120]);
  const d = I.hrDrift(ride([[600, 110], ...block, [240, 90], ...block, [240, 90], ...block, [300, 80]], { rise: 12 }));
  assert.equal(d.kind, 'intervals');
  assert.ok(d.pct > 0);
});

test('a ride with neither says why', () => {
  const short = I.hrDrift(ride([[600, 150]]));
  assert.notEqual(short.status, 'ok');
  assert.ok(short.why, 'has a reason');
  const noHr = I.hrDrift(ride([[600, 90], [3600, 110]]).map(s => ({ ...s, hr: 0 })));
  assert.notEqual(noHr.status, 'ok');
  assert.ok(noHr.why, 'has a reason');
});
