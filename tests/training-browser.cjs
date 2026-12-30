// "My Training" in a real browser against a disposable server: setting up a plan, today's session, the check-in that
// eases it (with an undo), a missed session, a synced activity, moving and skipping, the calendar, the coach's data,
// a reload, and the phone layout. Set SHOTS=<folder> to keep screenshots.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { fixture } = require('./sqlite-fixture.cjs');

const errors = [], NOW = '2026-12-22T09:00:00'; // a Tuesday
const shot = async (page, name) => { if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`), fullPage: true }); };

/** Ten weeks of lifting, riding and a few short runs. */
function history() {
  const out = [], at = (back, h = 7) => { const d = new Date(NOW); d.setDate(d.getDate() - back); d.setHours(h); return d.toISOString(); };
  const lift = (id, back, legs, ex) => out.push({ id, date: at(back, 17), activityType: 'strength', sportType: 'WeightTraining', title: legs ? 'Legs and press' : 'Upper body', duration: 3300, tss: 0, strengthTss: legs ? 50 : 30, heavyLegs: legs,
    hevy: { exercises: ex.map(([title, kg, reps]) => ({ title, sets: Array.from({ length: 3 }, () => ({ type: 'normal', weight_kg: kg, reps })) })) } });
  for (let w = 1; w <= 10; w++) {
    const up = (10 - w) * 1.25;
    lift(`lift_a${w}`, w * 7 - 1, true, [['Squat (Barbell)', 80 + up, w === 1 ? 8 : 6], ['Bench Press (Barbell)', 60 + up, 8], ['Lat Pulldown (Cable)', 50, 10]]);
    lift(`lift_b${w}`, w * 7 - 4, false, [['Overhead Press (Barbell)', 35, 8], ['Seated Cable Row', 55, 10], ['Bicep Curl (Dumbbell)', 12, 12]]);
    out.push({ id: `ride_${w}`, date: at(w * 7 - 2), title: 'Evening ride', duration: 3600, avgWatts: 150, np: 165, if: 0.75, tss: 56, distanceKm: 30 });
    if (w < 4) out.push({ id: `run_${w}`, date: at(w * 7 - 5), activityType: 'run', sportType: 'Run', title: 'Short jog', duration: 1200, tss: 0, distanceKm: 2.6 });
  }
  return out;
}

async function open(browser, base, viewport) {
  const context = await browser.newContext({ viewport, serviceWorkers: 'block' });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  await page.clock.setFixedTime(new Date(NOW));
  await page.goto(base);
  await page.waitForFunction(() => window.app && VeloStorage.enabled);
  return page;
}
const plan = (page) => page.evaluate(() => app.trainingState());
const add = (page, rec) => page.evaluate(async (r) => { app.completedWorkouts = [r, ...app.completedWorkouts]; await app.saveHistory(); await VeloStorage.flush(); }, rec);

(async () => {
  const server = await fixture(), browser = await chromium.launch(require('./browser-options.cjs'));
  try {
    const page = await open(browser, server.base, { width: 1440, height: 1000 });
    await page.evaluate(async (rides) => { app.completedWorkouts = rides; await app.saveHistory(); await VeloStorage.flush(); }, history());

    // Set up: nothing is planned before the rider asks for it.
    await page.locator('.nav-btn[data-tab="training"]').click();
    await page.locator('#trForm').waitFor();
    assert.equal((await plan(page)).startedAt, null);
    await shot(page, 'setup');
    await page.locator('#trHours').fill('99');
    await page.evaluate(() => { document.getElementById('trForm').noValidate = true; });
    await page.locator('#trForm [type="submit"]').click();
    assert.equal((await plan(page)).startedAt, null, 'impossible hours are refused');
    await page.locator('#trHours').fill('');
    await page.locator('#trForm [type="submit"]').click();
    await page.locator('.tr-week').waitFor();
    let s = await plan(page);
    assert.equal(s.startedAt, '2026-12-22');
    assert.equal(s.options.hours, null, 'an empty field means no limit');
    assert.ok(s.weeks['2026-12-21'].sessions.every((x) => x.date >= '2026-12-22'), 'nothing is planned in the past');

    // Put the squat session on today so the rest of the test does not depend on where the planner puts it.
    await page.evaluate(() => { const t = app.trainingState(), w = t.weeks['2026-12-21']; const x = w.sessions.find((y) => y.kind === 'legsA'); app.saveTraining({ ...t, weeks: { '2026-12-21': { ...w, sessions: w.sessions.map((y) => (y === x ? { ...y, date: '2026-12-22' } : y.date === '2026-12-22' ? { ...y, date: '2026-12-23' } : y)) } } }); app.renderTraining(); });
    const today = page.locator('.tr-today');
    assert.equal(await today.count(), 1);
    const text = await today.innerText();
    assert.match(text, /Squat \(Barbell\)/);
    assert.match(text, /You did 8 reps at 91.25 kg: add \d/, 'the next weight comes from the last session');
    await shot(page, 'desktop');

    // Send to Hevy, with Hevy itself played here: the session as shown, the rider's own exercises, one mistake explained.
    const sent = [], send = page.locator('.tr-today [data-tr="hevy"]'), toast = (re) => page.waitForFunction((src) => new RegExp(src).test(document.body.innerText), re.source);
    let refuse = true;
    await page.route('**/api/hevy/exercises', (r) => r.fulfill({ json: { exercises: [['S', 'Squat (Barbell)'], ['B', 'Bench Press (Barbell)'], ['C', 'Lying Leg Curl (Machine)'], ['L', 'Lateral Raise (Dumbbell)']].map(([id, title]) => ({ id, title, type: 'weight_reps', custom: false })) } }));
    await page.route('**/api/hevy/routine', (r) => { if (refuse) return r.fulfill({ status: 429, json: { error: 'Hevy rate limit reached - try again in a minute.' } }); sent.push(r.request().postDataJSON()); return r.fulfill({ json: { ok: true, updated: false } }); });
    await send.click();
    await toast(/Hevy rate limit reached/);
    assert.match(await send.innerText(), /Send to Hevy/, 'a failure is not shown as sent');
    refuse = false;
    await send.click();
    await toast(/In Hevy under Routines: "Apex: Full body, squat focus".*left out: Seated Cable Row/);
    assert.match(await send.innerText(), /Sent to Hevy/);
    assert.deepEqual(sent[0].exercises.map((x) => x.exercise_template_id), ['S', 'B', 'C', 'L']);
    assert.ok(sent[0].exercises[0].sets[0].weight_kg > 91.25 && text.includes(`${sent[0].exercises[0].sets.length} x ${sent[0].exercises[0].sets[0].reps} at ${sent[0].exercises[0].sets[0].weight_kg} kg`), 'Hevy gets what the page shows');
    await shot(page, 'hevy');

    // One mild sign changes nothing; two ease the session, and the rider can undo it.
    await page.locator('[data-tr="legs"][data-v="4"]').click();
    assert.equal(await page.locator('.tr-today .chip-amber').count(), 0);
    await page.locator('[data-tr="feel"][data-v="2"]').click();
    assert.equal(await page.locator('.tr-today .chip-amber').count(), 1);
    assert.match(await today.innerText(), /Your legs are sore/);
    assert.match(await send.innerText(), /Update in Hevy/, 'the session changed after it was sent');
    await send.click();
    await page.waitForFunction(() => /Sent to Hevy/.test(document.querySelector('.tr-today [data-tr="hevy"]').innerText));
    assert.ok(sent[1].exercises[0].sets.length < sent[0].exercises[0].sets.length && /Eased/.test(sent[1].notes), 'the eased session is sent');
    await shot(page, 'eased');
    await page.locator('[data-tr="keep"]').click();
    assert.equal(await page.locator('.tr-today .chip-amber').count(), 0);
    await page.locator('[data-tr="keep"]').click();
    assert.equal(await page.locator('.tr-today .chip-amber').count(), 1);
    await page.locator('[data-tr="issue"][data-v="ill"]').click();
    assert.match(await today.innerText(), /Rest today/);
    assert.equal(await send.count(), 0, 'nothing to send on a rest day');
    await page.locator('[data-tr="issue"][data-v="ill"]').click();

    // Weight is saved on leaving the field, and the next field keeps the focus.
    await page.locator('#trWeight').fill('78.4');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'trProtein');
    assert.equal((await plan(page)).log['2026-12-22'].weight, 78.4);

    // Doing the session: planned next to done.
    await add(page, { id: 'new_lift', date: '2026-12-22T08:00:00', activityType: 'strength', title: 'Squat day', duration: 3000, tss: 0, strengthTss: 50, heavyLegs: true, hevy: { exercises: [{ title: 'Squat (Barbell)', sets: [{ weight_kg: 95, reps: 6 }, { weight_kg: 95, reps: 6 }] }] } });
    assert.equal(await page.locator('.tr-chip.done').count(), 1, 'the page follows a synced workout by itself');
    await page.locator('.tr-chip.done').click();
    assert.match(await page.locator('.tr-detail').innerText(), /2 sets, best 95 kg x 6[\s\S]*Planned 3 x \d/);

    // Moving and skipping by hand.
    const open1 = page.locator('.tr-chip.planned').first();
    await open1.click();
    await page.locator('#trMove').selectOption('2026-12-27');
    assert.ok((await plan(page)).weeks['2026-12-21'].sessions.some((x) => x.date === '2026-12-27' && x.moved));
    await page.locator('.tr-detail [data-tr="skip"]').click();
    assert.equal(await page.locator('.tr-chip.skipped').count(), 1);
    await page.locator('.tr-detail [data-tr="skip"]').click();
    assert.equal(await page.locator('.tr-chip.skipped').count(), 0);

    // Two days later: what was not done is offered as a change, never moved silently.
    const before = (await plan(page)).weeks['2026-12-21'].sessions;
    await page.clock.setFixedTime(new Date('2026-12-25T09:00:00'));
    await page.evaluate(() => app.refreshTraining());
    const missed = await page.locator('.tr-chip.missed').count();
    assert.ok(missed >= 1);
    assert.deepEqual((await plan(page)).weeks['2026-12-21'].sessions, before);
    assert.ok(await page.locator('.tr-sg').count() >= 1);
    await shot(page, 'missed');
    const offers = await page.locator('.tr-sg').count();
    await page.locator('.tr-sg [data-tr="accept"]').first().click();
    assert.notDeepEqual((await plan(page)).weeks['2026-12-21'].sessions, before);
    assert.ok(await page.locator('.tr-sg').count() < offers + 1);

    // Calendar, coach data, a ride in the cockpit.
    await page.locator('.nav-btn[data-tab="calendar"]').click();
    assert.ok(await page.locator('#calendarContentArea [data-training]').count() >= 1);
    await shot(page, 'calendar');
    await page.locator('#calendarContentArea [data-training]').first().click();
    assert.equal(await page.evaluate(() => app.activeTab), 'training');
    const coach = await page.evaluate(() => ({ ask: app.askContext ? app.askContext() : VeloAsk.build(app.askInput(VeloAsk.range('6w'))), ctx: app.aiCoach.getPhysiologicalContext('auto', 60, 'ftp').training }));
    assert.match(coach.ask, /COMBINED PLAN/);
    assert.match(coach.ctx, /main goal Muscle and strength/);
    const rideId = (await plan(page)).weeks['2026-12-21'].sessions.find((x) => x.sport === 'ride').id;
    await page.evaluate((id) => app.loadTrainingRide(id), rideId);
    assert.equal(await page.evaluate(() => app.activeTab), 'cockpit');

    // The plan is on the server: another browser has it.
    await page.evaluate(() => VeloStorage.flush());
    const kept = await plan(page);
    const phone = await open(browser, server.base, { width: 390, height: 844 });
    await phone.clock.setFixedTime(new Date('2026-12-25T09:00:00'));
    assert.deepEqual((await plan(phone)).weeks, kept.weeks);
    await phone.locator('.nav-btn[data-tab="training"]').click();
    for (const width of [320, 360, 390, 430, 768]) {
      await phone.setViewportSize({ width, height: 844 });
      for (const form of [false, true]) {
        await phone.evaluate((f) => { app._trSettings = f; app._trOpen = app.trainingState().weeks['2026-12-21'].sessions[0].id; app.renderTraining(); document.querySelectorAll('#trainingBody details').forEach((d) => { d.open = true; }); }, form);
        const box = await phone.evaluate(() => ({
          overflow: document.documentElement.scrollWidth - innerWidth,
          small: innerWidth > 600 ? [] : [...document.querySelectorAll('#view-training :is(button, input, select, summary)')].filter((e) => e.checkVisibility()).filter((e) => { const r = e.getBoundingClientRect(); return Math.round(r.height) < 40 || r.left < 0 || r.right > innerWidth; }).map((e) => e.outerHTML.slice(0, 90)),
          clipped: [...document.querySelectorAll('.nav-btn span, #view-training button')].filter((e) => e.checkVisibility() && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline').map((e) => e.textContent.trim())
        }));
        assert.deepEqual(box, { overflow: 0, small: [], clipped: [] }, `${width} px`);
        if (width === 390) await shot(phone, form ? 'phone-settings' : 'phone');
      }
    }

    // Stopping keeps the check-ins.
    await page.locator('.nav-btn[data-tab="training"]').click();
    await page.locator('#btnTrainingSettings').click();
    await page.locator('[data-tr="stop"]').click();
    s = await plan(page);
    assert.equal(s.startedAt, null);
    assert.equal(s.log['2026-12-22'].weight, 78.4);
    assert.equal(await page.evaluate(() => app.trainingBrief()), '');
    assert.deepEqual(errors, []);
    console.log('My Training browser checks passed');
  } finally { await browser.close(); await server.close(); }
})().catch((e) => { console.error(e, errors); process.exit(1); });
