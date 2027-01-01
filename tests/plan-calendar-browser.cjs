// The rider's own dated plan in the Calendar, in a real browser against a disposable server: planned next to done in
// the week, month and year, a missed session that moves by itself and comes back with Undo, and a phone.
// The plan is the made-up one of tests/sample-plan.cjs. Set SHOTS=<folder> to keep screenshots.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { fixture } = require('./sqlite-fixture.cjs');
const { samplePlan } = require('./sample-plan.cjs');

(async () => {
  const server = await fixture(), browser = await chromium.launch(require('./browser-options.cjs')), errors = [];
  try {
    const page = await (await browser.newContext({ viewport: { width: 1360, height: 950 }, serviceWorkers: 'block' })).newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('dialog', (d) => d.accept());
    const shot = async (name) => { if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`), fullPage: true }); };
    const at = async (now) => { await page.clock.setFixedTime(new Date(now)); await page.goto(server.base); await page.waitForFunction(() => window.app && VeloStorage.enabled); };
    const show = async (preset) => { await page.locator('.nav-btn[data-tab="calendar"]').click(); await page.locator(`#calPresetPills [data-preset="${preset}"]`).click(); };
    const panel = () => page.locator('#calPlan').innerText();

    await at('2026-12-28T09:00:00');
    await show('1week');
    assert.ok(await page.locator('#calPlan').isHidden(), 'no plan, no card');
    await page.evaluate(() => app.switchTab('training'));
    await page.setInputFiles('#trPlanInput', { name: 'plan.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(samplePlan())) });
    await page.locator('[data-tr="plan-use"]').click();
    await show('1week');
    assert.match(await panel(), /starts on Monday,? 4 January, in 7 days/);

    // Friday of the second week: all done but Thursday's intervals.
    await page.evaluate(async () => {
      const plan = app.yearPlan();
      app.completedWorkouts = plan.weeks.slice(0, 2).flatMap((w) => VeloYearPlan.sessions(plan, w.start)).filter((s) => s.date < '2027-01-14').map((s, i) => ({ id: `x${i}`, date: `${s.date}T17:00:00`, title: s.title, duration: s.min * 60, tss: 0,
        ...(s.sport === 'ride' ? { avgWatts: 130, np: 140, if: s.hard ? 0.86 : 0.68, tss: s.min } : s.sport === 'run' ? { activityType: 'run', sportType: 'Run', distanceKm: s.km } : { activityType: 'strength', sportType: 'WeightTraining', heavyLegs: s.heavyLegs }) }));
      await app.saveHistory(); await VeloStorage.flush();
    });
    await at('2027-01-15T09:00:00');
    await show('1week');
    assert.match(await panel(), /Week 2 of 12/);
    assert.match(await panel(), /2 of 3/);
    assert.equal(await page.locator('#calendarGrid .pc-card.missed').count(), 1);
    assert.equal(await page.locator('#calendarGrid .pc-tick').count(), 2);
    await shot('cal-week');

    // Switched on, the missed session finds its new day by itself; Undo puts it back and it stays there.
    const key = () => page.evaluate(() => app.trainingState().weeks['2027-01-11'].sessions.find((s) => s.role === 'key').date);
    assert.equal(await key(), '2027-01-14');
    await page.locator('#calPlan [data-tr="plan-adjust"]').click();
    await page.locator('#calPlan [data-tr="move-undo"]').waitFor();
    assert.equal(await key(), '2027-01-15');
    assert.equal(await page.locator('#calendarGrid .pc-card.missed').count(), 0);
    await shot('cal-adjusted');
    await page.locator('#calPlan [data-tr="move-undo"]').first().click();
    assert.equal(await key(), '2027-01-14');
    await page.evaluate(() => app.adjustPlan());
    assert.equal(await key(), '2027-01-14', 'an undone change is not made again');
    assert.ok(await page.locator('#calPlan [data-tr="plan-adjust"]').isChecked());

    // Every planned card has a Delete: only that session goes, the others and what was done stay; Undo returns it, and nothing else of it is shown.
    const cards = () => page.locator('#calendarGrid .pc-wrap').count(), n = await cards(), first = page.locator('#calendarGrid [data-plan-del]').first(), id = await first.getAttribute('data-plan-del');
    const removed = () => page.evaluate(() => Object.values(app.trainingState().weeks).flatMap((w) => w.sessions).filter((s) => s.removed).map((s) => s.id));
    assert.ok(n >= 2, `${n} planned cards`);
    await page.locator('#calendarGrid .pc-wrap').first().hover(); await first.click();
    assert.deepEqual(await removed(), [id]);
    assert.equal(await cards(), n - 1);
    assert.ok(await page.locator('#view-calendar').evaluate((v) => v.classList.contains('active')), 'the card is deleted, not opened');
    await page.locator('.toast-action').last().click();
    assert.deepEqual(await removed(), []); assert.equal(await cards(), n);
    await page.locator(`#calendarGrid [data-plan-del="${id}"]`).focus(); await page.keyboard.press('Enter');
    assert.deepEqual(await removed(), [id], 'by keyboard too');
    await page.reload(); await page.waitForFunction(() => window.app && VeloStorage.enabled); await show('1week');
    assert.equal(await cards(), n - 1, 'still gone after a restart');
    await page.evaluate(() => app.switchTab('training'));
    await page.locator('#trWeek .tr-week').waitFor();
    assert.doesNotMatch(await page.locator('#view-training').innerText(), /deleted|put back/i, 'a deleted session is not shown anywhere');
    await page.evaluate((x) => app.changeTrainingSession(x, { removed: false }), id);
    assert.deepEqual(await removed(), []);
    await show('1week'); assert.equal(await cards(), n);

    // The month and the year.
    await show('1month');
    assert.ok(await page.locator('#calendarContentArea .pc-card').count() >= 10);
    await shot('cal-month');
    await show('ytd');
    assert.equal(await page.locator('.pw-bar').count(), 12);
    await page.locator('[data-pw]').focus();
    await page.keyboard.press('ArrowRight');
    assert.match(await page.locator('#planWeekNow').innerText(), /Week 3/);
    await shot('cal-year');
    await page.locator('#planWeekNow [data-cal-day]').click();
    assert.match(await panel(), /Week 3 of 12/);

    // A planned card opens its session in My Training.
    await page.locator('#calendarGrid .pc-card').first().click();
    assert.ok(await page.locator('#view-training').evaluate((v) => v.classList.contains('active')));

    for (const width of [320, 390, 768]) {
      await page.setViewportSize({ width, height: 844 });
      for (const preset of ['1week', '1month', 'ytd', 'all']) {
        await show(preset);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 0, `${preset} fits ${width} px`);
      }
      if (width < 560) {
        await show('1month');
        assert.ok(await page.locator('.pc-dot').first().isVisible(), 'the month shows the plan on a phone');
        assert.ok(await page.evaluate(() => document.getElementById('calPlan').offsetTop > document.getElementById('calendarContentArea').offsetTop), 'days first on a phone');
      }
      await shot(`cal-phone-${width}`);
    }
    assert.deepEqual(errors, []);
    console.log('plan calendar browser test passed');
  } finally { await browser.close(); await server.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
