import test from 'node:test';
import assert from 'node:assert/strict';
import { placeOf, glanceData } from '../src/native-home.js';

test('links: only the app\'s own places open', () => {
  assert.equal(placeOf('apexvelo://open/start'), 'start');
  assert.equal(placeOf('apexvelo://open/coach/'), 'coach');
  for (const bad of ['apexvelo://open/constructor', 'apexvelo://open/', 'apexvelo://sync?url=x', 'apexvelo://localhost/strava', 'https://open/start', '', null]) assert.equal(placeOf(bad), null, String(bad));
});

const today = { recoveryFigures: () => [{ label: 'Sleep', value: '7:00' }, { label: 'HRV', value: '58' }, { label: 'Resting HR', value: '50' }], text: () => '46 min' };
const now = new Date(2026, 11, 26, 9);

test('widget: readiness and its figures, the plan day by day with rest days, the loaded workout', () => {
  const plan = new Map([['2026-12-26', [{ status: 'done', title: 'Easy' }]], ['2026-12-28', [{ status: 'planned', title: 'Threshold 2x20', durationMin: 60 }]]]);
  const app = {
    healthReadiness: () => ({ level: 'amber', label: 'Go easier', day: '2026-12-26' }), readinessText: (r) => r.label,
    blockPlanner: { block: {}, sessionsByDate: () => plan }, currentWorkout: { title: 'Sweet spot 5x5', durationMin: 46 }
  };
  const g = glanceData({ app, win: {}, today, now });
  assert.equal(g.day, '2026-12-26');
  assert.deepEqual(g.readiness, { level: 'amber', label: 'Go easier' });
  assert.equal(g.figures, 'Sleep 7:00 · HRV 58');
  assert.deepEqual(Object.keys(g.sessions), ['2026-12-26', '2026-12-27', '2026-12-28'], 'nothing past the end of the plan');
  assert.deepEqual([g.sessions['2026-12-26'].title, g.sessions['2026-12-26'].rest], ['Done for today', true]);
  assert.deepEqual([g.sessions['2026-12-27'].title, g.sessions['2026-12-27'].rest], ['Rest day', true]);
  assert.deepEqual(g.sessions['2026-12-28'], { title: 'Threshold 2 × 20', meta: '60 min · planned today' });
  assert.deepEqual(g.loaded, { title: 'Sweet spot 5 × 5', meta: '46 min' });
});

test('widget: without recovery data or a plan only the loaded workout shows; stale recovery is left out', () => {
  const app = { healthReadiness: () => ({ level: 'stale', label: 'No recent data' }), currentWorkout: { title: 'Ramp test' } };
  const g = glanceData({ app, win: {}, today, now });
  assert.equal(g.readiness, null); assert.equal(g.figures, ''); assert.deepEqual(g.sessions, {});
  assert.equal(g.loaded.title, 'Ramp test');
});
