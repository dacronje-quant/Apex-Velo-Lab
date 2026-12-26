import test from 'node:test';
import assert from 'node:assert/strict';
import { sportKey, activityFacts, countSports, weekDays, agoText, dayText, latestBySource } from '../src/native-sport.js';

test('sports: an activity without a type is a ride; unknown types are "other"', () => {
  assert.equal(sportKey({}), 'ride');
  assert.equal(sportKey({ activityType: 'ride' }), 'ride');
  assert.equal(sportKey({ activityType: 'strength' }), 'strength');
  assert.equal(sportKey({ activityType: 'kayak' }), 'other');
});

test('facts: watts for a ride, sets and volume for a lift, distance and pace for a run', () => {
  assert.deepEqual(activityFacts({ duration: 3600, np: 201, avgWatts: 180 }), ['1 h', 'NP 201 W']);
  assert.deepEqual(activityFacts({ duration: 1800, avgWatts: 150 }), ['30 min', 'Avg 150 W']);
  assert.deepEqual(activityFacts({ activityType: 'strength', duration: 5220, hevy: { setCount: 19, workingSetCount: 16, volumeKg: 9840 } }), ['1 h 27 min', '16 sets', '9.8 t']);
  assert.deepEqual(activityFacts({ activityType: 'strength', duration: 1800, hevy: { setCount: 6, volumeKg: 640 } }), ['30 min', '6 sets', '640 kg']);
  assert.deepEqual(activityFacts({ activityType: 'run', duration: 1610, distanceKm: 4.2 }), ['4.2 km', '27 min', '6:23 /km']);
  assert.deepEqual(activityFacts({ activityType: 'walk', duration: 1800, distanceKm: 2 }), ['2.0 km', '30 min'], 'no pace for a walk');
  assert.deepEqual(activityFacts({ activityType: 'run', duration: 1200 }), ['20 min'], 'no pace without a distance');
});

test('counts: one line in a fixed order, singular and plural', () => {
  assert.equal(countSports([{}, {}, { activityType: 'run' }, { activityType: 'strength' }]), '2 rides · 1 lift · 1 run');
  assert.equal(countSports([]), '');
});

test('week: Monday to Sunday with the day an activity started, on the phone\'s own clock', () => {
  const now = new Date(2026, 11, 26, 9); // Saturday
  const days = weekDays([{ id: 'mon', date: new Date(2026, 11, 21, 0, 5) }, { id: 'sunBefore', date: new Date(2026, 11, 20, 23, 55) }, { id: 'today', date: new Date(2026, 11, 26, 7) }], now);
  assert.equal(days.length, 7);
  assert.deepEqual(days.map((d) => d.date.getDate()), [21, 22, 23, 24, 25, 26, 27]);
  assert.deepEqual(days.map((d) => d.activities.map((r) => r.id)), [['mon'], [], [], [], [], ['today'], []]);
  assert.deepEqual(days.map((d) => d.today), [false, false, false, false, false, true, false]);
  assert.equal(days[6].future, true);
});

test('times: minutes, hours, yesterday, then the date', () => {
  const now = new Date(2026, 11, 26, 9).getTime();
  assert.equal(agoText(now - 20000, now), 'just now');
  assert.equal(agoText(now - 6 * 60000, now), '6 min ago');
  assert.equal(agoText(now - 3 * 3600000, now), '3 h ago');
  assert.equal(agoText(now - 10 * 3600000, now), 'yesterday', 'the calendar day decides, not 24 hours');
  assert.equal(dayText(new Date(2026, 11, 20, 12), now), '6 days ago');
  assert.equal(dayText(new Date(2026, 10, 2, 12), now), '2 Nov');
  assert.equal(dayText(new Date(2025, 10, 2, 12), now), '2 Nov 2025');
  assert.equal(dayText('nonsense', now), '');
});

test('sources: the newest of each, what it brought, and stale recovery data flagged', () => {
  const now = new Date(2026, 11, 26, 9).getTime();
  const at = (d) => new Date(2026, 11, d, 8).toISOString();
  const out = latestBySource({
    now,
    activities: [{ source: 'Hevy', activityType: 'strength', date: at(20) }, { source: 'Hevy', activityType: 'strength', date: at(25) }, { source: 'Strava', activityType: 'run', date: at(24) }, { source: 'APEX VELO Cockpit', date: at(26) }],
    wellness: [
      { source: 'apple', day: '2026-12-25', data: { summary: { hrv: 60, sleepH: 7 } } }, { source: 'apple', day: '2026-12-26', data: { summary: { hrv: 61, rhr: 50 } } },
      { source: 'icu', day: '2026-12-20', data: { summary: { weight: 80 } } }, { source: 'healthconnect', day: '2026-12-26', data: { summary: {} } }
    ]
  });
  assert.equal(out.hevy.text, 'Last lift yesterday');
  assert.equal(out.strava.text, 'Last run 2 days ago');
  assert.deepEqual([out.apple.text, out.apple.stale], ['HRV, resting HR · today', false]);
  assert.deepEqual([out.icu.text, out.icu.stale], ['Weight · 6 days ago', true]);
  assert.equal(out.healthconnect, null, 'a day without any figure is not data');
});
