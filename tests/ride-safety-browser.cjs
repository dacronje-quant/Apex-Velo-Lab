// Things a rider must be able to rely on, in a real browser against a real (disposable) server:
// a phone sync during a ride never costs data, Stop asks first, edits keep the ridden time, a file
// imported twice is one ride, dialogs keep the focus, and every page works by keyboard and on a phone.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { fixture } = require('./sqlite-fixture.cjs');

const sample = path.resolve(__dirname, '../data/sample_sweetspot_ride.tcx');
const errors = [];

async function openApp(browser, base, viewport = { width: 1440, height: 900 }) {
  const context = await browser.newContext({ viewport, serviceWorkers: 'block' });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.accept());
  await page.goto(base);
  await page.waitForFunction(() => window.app && VeloStorage.enabled);
  return page;
}
const startRide = async (page) => {
  await page.evaluate(() => { app.resetWorkout(false); app.simulator.enabled = true; app.switchTab('cockpit'); });
  await page.locator('#btnPlayPause').click();
  await page.waitForFunction(() => app.totalElapsedSeconds >= 2);
};
const serverRides = async (base) => (await (await fetch(base + '/api/storage')).json()).rides.map(r => r.title);

async function syncDuringRide(page, base) {
  const history = Array.from({ length: 30 }, (_, i) => ({ id: 'old_' + i, title: 'Old ride ' + i, date: new Date(Date.UTC(2026, 0, i + 1)).toISOString(), duration: 1800, avgWatts: 150, tss: 30 }));
  await page.evaluate(async (rides) => {
    app.completedWorkouts = rides; app.persistHistoryLocal(); await VeloDB.saveRidesBatch(rides); await VeloStorage.flush(); app.renderHistoryTable();
  }, history);
  await startRide(page);
  const token = (await (await fetch(base + '/api/sync/status')).json()).token;
  const push = await fetch(base + '/api/sync/push', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify({ clientName: 'phone', settings: {}, wellness: [], tombstones: [],
      rides: [{ ride: { id: 'phone_1', date: '2026-12-01T08:00:00Z', title: 'Phone ride', duration: 1200, avgWatts: 150 }, updatedAt: Date.now(), contentHash: 'x' }] })
  });
  assert.equal(push.status, 200);

  // Stop asks first: keep riding goes on, save stores the ride.
  await page.locator('#btnEndWorkout').click();
  await page.locator('#finishRideModal').waitFor({ state: 'visible' });
  assert.equal(await page.evaluate(() => app.isPlaying), true, 'the ride goes on while the question is open');
  await page.locator('#btnFinishRideKeep').click();
  await page.locator('#finishRideModal').waitFor({ state: 'hidden' });
  await page.waitForFunction((t) => app.totalElapsedSeconds > t, await page.evaluate(() => app.totalElapsedSeconds));

  const sent = [];
  page.on('request', r => { if (r.method() === 'POST' && /\/api\/storage\//.test(r.url())) sent.push(r.postData() || ''); });
  await page.locator('#btnEndWorkout').click();
  await page.locator('#btnFinishRideSave').click();
  await page.waitForFunction(() => app.completedWorkouts.some(r => r.id === 'phone_1') && app.completedWorkouts.length === 32, null, { timeout: 15000 });
  await page.evaluate(() => VeloStorage.flush());
  assert.equal(await page.evaluate(() => VeloStorage.conflict), false, 'no conflict');
  const titles = await serverRides(base);
  assert.equal(titles.length, 32, 'the ridden workout and the phone ride are both saved');
  assert.ok(titles.includes('Phone ride'));
  assert.ok(!sent.some(body => /"id":"old_/.test(body)), 'saving one ride does not send the whole history again');
  await page.reload();
  await page.waitForFunction(() => window.app && VeloStorage.enabled && app.completedWorkouts.length === 32);
  assert.equal(await page.locator('#unsavedChangeRecovery').isVisible(), false);
  assert.equal(await page.locator('#interruptedRideRecovery').isVisible(), false);

  // A try-out can be discarded.
  await startRide(page);
  await page.locator('#btnEndWorkout').click();
  await page.locator('#btnFinishRideDiscard').click();
  assert.deepEqual(await page.evaluate(() => [app.completedWorkouts.length, app.hasUnsavedRide()]), [32, false]);
}

async function editingAndImport(page) {
  const edit = await page.evaluate(() => {
    const w = app.workoutLibrary.find(x => x.intervals.length > 5), out = {};
    const setDuration = (sec) => { const i = document.querySelector('.tbl-iv-dur[data-idx="0"]'); i.value = sec; i.dispatchEvent(new Event('change', { bubbles: true })); };
    app.selectWorkout(w);
    const full = app.currentWorkout.intervals[0].duration;
    app.intervalSecondsRemaining = full - 40; // 40 s ridden
    setDuration(full + 300);
    out.leftAfterLengthening = app.intervalSecondsRemaining - (full - 40);
    app.selectWorkout(w); app.jumpToInterval(3);
    const current = app.currentWorkout.intervals[3];
    app.removeInterval(0);
    out.sameStep = app.currentWorkout.intervals[app.intervalIndex] === current;
    app.selectWorkout(w); app.removeInterval(0);
    out.countdown = app.intervalSecondsRemaining === app.currentWorkout.intervals[0].duration;
    out.cadenceTarget = document.getElementById('valCadenceSub').textContent === `TGT: ${app.getCurrentTargetCadence()} RPM`;
    return out;
  });
  assert.deepEqual(edit, { leftAfterLengthening: 300, sameStep: true, countdown: true, cadenceTarget: true });

  const before = await page.evaluate(() => app.completedWorkouts.length);
  await page.locator('#fileInputTcx').setInputFiles(sample);
  await page.waitForFunction((n) => app.completedWorkouts.length === n, before + 1);
  await page.locator('#fileInputTcx').setInputFiles(sample);
  await page.locator('.toast-msg', { hasText: 'is already in your history' }).waitFor();
  assert.equal(await page.evaluate(() => app.completedWorkouts.length), before + 1, 'the same file twice is one ride');
}

// "Check now" while the app is already checking by itself: the button still does its own check and answers.
async function healthCheckNow(page) {
  const results = await page.evaluate(() => Promise.all([app.pullHealthInbox({ force: true }), app.pullHealthInbox({ force: true }), app.pullHealthInbox()]));
  assert.deepEqual(results.map(r => r.ok), [true, true, false]);
}

async function keyboard(page) {
  await page.locator('.nav-btn[data-tab="history"]').click();
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.nav-btn[aria-current="page"]')].map(b => b.dataset.tab)), ['history']);
  const header = page.locator('#historyTable th[data-sort="duration"]');
  await header.locator('.th-sort').focus();
  await page.keyboard.press('Enter');
  assert.equal(await header.getAttribute('aria-sort'), 'descending');
  await page.keyboard.press('Space');
  assert.equal(await header.getAttribute('aria-sort'), 'ascending');
  assert.equal(await page.locator('#historyTable [aria-sort]').count(), 1);
  await page.locator('#historyTableBody .hist-open').first().focus();
  await page.keyboard.press('Enter');
  await page.locator('#rideSummaryModal').waitFor({ state: 'visible' });
  await page.keyboard.press('Escape');
  await page.locator('#rideSummaryModal').waitFor({ state: 'hidden' });

  await page.evaluate(() => app.openSettings());
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press(i % 4 === 3 ? 'Shift+Tab' : 'Tab');
    assert.ok(await page.evaluate(() => !!document.activeElement.closest('#settingsModal')), 'Tab stays inside the open dialog');
  }
  await page.keyboard.press('Escape');

  // A backup that names a rider it does not contain still leaves a rider selected.
  const rider = await page.evaluate(() => {
    app.importJsonText(JSON.stringify({ profiles: [{ id: 'a', name: 'A', ftp: 200, weightKg: 70, maxHr: 180 }], activeProfileId: 'missing', history: [] }), 'b.json');
    return !!app.activeProfile && app.profiles.some(p => p.id === app.activeProfileId);
  });
  assert.ok(rider);
}

async function phoneLayout(browser, base) {
  const page = await openApp(browser, base, { width: 390, height: 844 });
  for (const tab of ['training', 'workouts', 'ai-coach', 'analytics', 'calendar', 'history', 'cockpit']) {
    await page.locator(`.nav-btn[data-tab="${tab}"]`).click();
    const box = await page.evaluate((t) => {
      const r = [...document.querySelectorAll('.nav-btn')].map(b => b.getBoundingClientRect());
      return { shown: document.getElementById('view-' + t).classList.contains('active'), fits: r.every(b => b.left >= 0 && b.right <= innerWidth && b.bottom <= innerHeight && b.height >= 44),
        overflow: document.documentElement.scrollWidth - innerWidth };
    }, tab);
    assert.deepEqual(box, { shown: true, fits: true, overflow: 0 }, tab);
  }
  await page.locator('#btnOpenSettings').click();
  await page.locator('#settingsModal').waitFor({ state: 'visible' });
  await page.keyboard.press('Escape');

  await page.locator('.nav-btn[data-tab="workouts"]').click();
  const cards = () => page.locator('#workoutCardsContainer .workout-preset-card:visible').count();
  assert.ok(await cards() <= 13);
  await page.locator('.catalog-more').click();
  assert.equal(await cards(), await page.evaluate(() => app.workoutLibrary.length));

  await page.locator('.nav-btn[data-tab="history"]').click();
  const row = await page.evaluate(() => {
    const tr = document.querySelector('#historyTableBody tr[data-id]').getBoundingClientRect();
    return { inside: tr.left >= 0 && tr.right <= innerWidth, rows: document.querySelectorAll('#historyTableBody tr').length };
  });
  assert.deepEqual(row, { inside: true, rows: 15 });
  for (const width of [320, 360, 390, 560]) {
    await page.setViewportSize({ width, height: 844 });
    for (const menu of await page.locator('.hist-head-actions details.menu').all()) {
      await menu.locator('summary').click();
      const at = await menu.locator('.menu-pop').evaluate(el => { const r = el.getBoundingClientRect(); return [r.left, r.right]; });
      assert.ok(at[0] >= 0 && at[1] <= width, `the menu opens on screen at ${width} px: ${at}`);
      await menu.locator('summary').click();
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });

  // Several notices apply: only the most urgent one is on screen.
  const notices = await page.evaluate(() => {
    app.switchTab('cockpit');
    const all = [...document.querySelectorAll('#view-cockpit > .welcome-card')];
    all.forEach(n => { n.hidden = false; });
    return all.filter(n => n.checkVisibility()).map(n => n.id);
  });
  assert.deepEqual(notices, ['interruptedRideRecovery']);
}

(async () => {
  const f = await fixture();
  const browser = await chromium.launch(require('./browser-options.cjs'));
  try {
    const page = await openApp(browser, f.base);
    await syncDuringRide(page, f.base);
    await editingAndImport(page);
    await healthCheckNow(page);
    await phoneLayout(browser, f.base);
    await keyboard(page);
    assert.deepEqual(errors, []);
    console.log('Passed: phone sync during a ride; stop asks (save, keep, discard); step edits; duplicate import; health check during a check; keyboard sorting, rows and dialogs; phone tab bar, cards and menus; one notice at a time; no page errors.');
  } finally { await browser.close(); await f.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
