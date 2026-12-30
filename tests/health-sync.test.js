'use strict';
/** History > Import & Sync > Sync health & sleep: the coverage numbers its card shows. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const H = require('../js/velo-health.js');

const today = '2026-12-30';
const night = (i, v = {}) => ({ day: H.addDays(today, -i), sleepH: 7, hrv: 60, rhr: 48, ...v });

test('coverage counts each metric over the window and finds the latest day', () => {
  const days = [night(60), night(3), night(2, { hrv: null }), night(1, { sleepH: null }), night(0)];
  const c = H.coverage(days, today, 14);
  assert.deepEqual([c.sleep, c.hrv, c.rhr], [3, 3, 4], 'the night 60 days ago is outside the window');
  assert.equal(c.latest.day, today);
  assert.equal(c.to, today);
});

test('a night that has not arrived yet today is not a gap', () => {
  const c = H.coverage(Array.from({ length: 14 }, (_, k) => night(14 - k)), today, 14);
  assert.equal(c.to, '2026-12-29');
  assert.equal(c.sleep, 14);
});

test('no data, and days without values, give no latest day', () => {
  assert.equal(H.coverage([], today).latest, null);
  const c = H.coverage([night(1, { sleepH: null, hrv: null, rhr: null })], today);
  assert.equal(c.latest, null);
  assert.equal(c.sleep + c.hrv + c.rhr, 0);
});
