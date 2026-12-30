// The rider's own dated plan in a real browser against a disposable server: loading the file, waiting for its first
// day, a week whose runs and rides follow what was done, the weekly review by the AI (played here), changes that wait
// for a yes, the rider's own words, the coach chat, a second device, and leaving the plan. The plan is the made-up one
// of tests/sample-plan.cjs. Set SHOTS=<folder> to keep screenshots.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { fixture } = require('./sqlite-fixture.cjs');
const { samplePlan } = require('./sample-plan.cjs');

const errors = [], file = (plan, name = 'plan.json') => ({ name, mimeType: 'application/json', buffer: Buffer.from(typeof plan === 'string' ? plan : JSON.stringify(plan)) });
const shot = async (page, name) => { if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`), fullPage: true }); };

(async () => {
  const server = await fixture(), browser = await chromium.launch(require('./browser-options.cjs')), prompts = [];
  let live = false, reply = null;
  const open = async (viewport) => {
    const context = await browser.newContext({ viewport, serviceWorkers: 'block' }), page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('dialog', (d) => d.accept());
    // The weekly review waits 15 seconds for other devices' news; the test does not.
    await page.clock.setFixedTime(new Date('2026-12-28T09:00:00')); // first, so that the next line wraps the clock's own timers
    await page.addInitScript(() => { const real = window.setTimeout; window.setTimeout = (f, ms, ...a) => real(f, ms === 15000 ? 30 : ms, ...a); });
    await page.route('**/api/coach/status*', (r) => r.fulfill({ json: { provider: 'claude', providers: { claude: { label: 'Claude', configured: live } }, model: 'claude-opus-5-5' } }));
    await page.route('**/api/coach', (r) => { prompts.push(r.request().postDataJSON().prompt); return reply.error ? r.fulfill({ status: 502, json: { error: reply.error } }) : r.fulfill({ json: { text: JSON.stringify(reply), provider: 'claude', model: 'claude-opus-5-5' } }); });
    return page;
  };
  const at = async (page, now) => { await page.clock.setFixedTime(new Date(now)); await page.goto(server.base); await page.waitForFunction(() => window.app && VeloStorage.enabled); };
  const mine = (page) => page.locator('.nav-btn[data-tab="training"]').click(), state = (page) => page.evaluate(() => { const { plan, ...s } = app.trainingState(); return s; });
  const reviewed = (page) => page.waitForFunction(() => !app._reviewAbort && !document.querySelector('#trCoachForm [disabled]'));
  try {
    const page = await open({ width: 1360, height: 950 });
    await at(page, '2026-12-28T09:00:00');
    await mine(page);

    // The file: a wrong one changes nothing and says why, a good one is shown before it is used.
    await page.setInputFiles('#trPlanInput', file('{"a":1}'));
    await page.locator('#trPlanFile [role="alert"]').waitFor();
    assert.match(await page.locator('#trPlanFile [role="alert"]').innerText(), /not a plan file/);
    await page.setInputFiles('#trPlanInput', file(samplePlan()));
    await page.locator('.tr-planname').waitFor();
    assert.match(await page.locator('#trPlanFile').innerText(), /Spring[\s\S]*12 weeks · 59 sessions[\s\S]*Lake ride[\s\S]*It starts on Monday 4 January/);
    assert.ok(!(await state(page)).follow, 'nothing is followed before "Use this plan"');
    await page.locator('[data-tr="plan-use"]').click();
    await page.locator('#trYear').waitFor();
    assert.match(await page.locator('#trainingSub').innerText(), /starts/);
    assert.equal(await page.locator('#trWeek .tr-chip').count(), 5, 'the first week is there to look at');
    await shot(page, 'before');

    // Two weeks later: the rides were short and there was no run, so this week follows from that, with its reason.
    await page.evaluate(async () => {
      const ride = (id, day, min) => ({ id, date: `${day}T09:00:00`, title: 'Ride', duration: min * 60, avgWatts: 130, np: 135, if: 0.68, tss: min * 0.75, distanceKm: min / 2 });
      app.completedWorkouts = [ride('r1', '2027-01-07', 57), ride('r2', '2027-01-10', 60), ride('r3', '2027-01-14', 60), ride('r4', '2027-01-17', 60),
        { id: 'l1', date: '2027-01-12T18:00:00', activityType: 'strength', sportType: 'WeightTraining', title: 'Squat day', duration: 3300, tss: 0, strengthTss: 50, heavyLegs: true, hevy: { exercises: [{ title: 'Squat (Barbell)', sets: [1, 2, 3].map(() => ({ type: 'normal', weight_kg: 80, reps: 3 })) }] } }];
      await app.saveHistory(); await VeloStorage.flush();
    });
    live = true;
    reply = { summary: 'Four rides and one lift in two weeks.', points: [{ tone: 'watch', text: 'No run yet.' }], changes: [
      { op: 'skip', session: '2027-01-18_run', why: 'One thing less.' }, { op: 'week', week: '2027-02-01', as: 'easy', why: 'You are away.' }, { op: 'run', session: '2027-01-25_run', km: 12, why: 'Further.' }] };
    await at(page, '2027-01-18T09:00:00');
    await mine(page);
    await page.waitForFunction(() => app.trainingState().review);
    await reviewed(page);
    const coach = page.locator('#trCoach');
    assert.equal(prompts.length, 1, 'the weekly review comes by itself, once');
    assert.match(prompts[0], /did 3 sets, best 80 kg x 3/);
    let text = await coach.innerText();
    assert.match(text, /Four rides and one lift[\s\S]*No run yet[\s\S]*Already adjusted this week[\s\S]*Easy run 3 km[\s\S]*Your call[\s\S]*Make week 5 easier/);
    assert.match(text, /Not used \(1\)/);
    assert.match(await page.locator('#trWeek').innerText(), /1 h 30/, 'the long ride grows from the longest one done');
    const before = (await state(page)).weeks;
    assert.ok(!before['2027-02-01'], 'nothing changes without a yes');
    await shot(page, 'coach');
    await coach.locator('.tr-sg', { hasText: 'Make week 5 easier' }).locator('[data-tr="accept"]').click();
    assert.equal((await state(page)).weeks['2027-02-01'].as, 'easy');
    await coach.locator('.tr-sg', { hasText: 'easy run' }).locator('[data-tr="dismiss"]').click();
    assert.equal((await state(page)).weeks['2027-01-18'].sessions.find((s) => /_run$/.test(s.id)).skipped, undefined);

    // The rider's own words. A failure says so and keeps what they typed; the answer after it is a new review.
    await page.clock.setFixedTime(new Date('2027-01-18T09:20:00'));
    reply = { error: 'The AI is overloaded. Try again in a minute.' };
    await page.locator('#trCoachWords').fill('My shoulder hurts'); await page.keyboard.press('Enter');
    await coach.locator('[role="alert"]').waitFor(); await reviewed(page);
    assert.match(await coach.innerText(), /overloaded/);
    assert.equal(await page.locator('#trCoachWords').inputValue(), 'My shoulder hurts');
    reply = { summary: 'Leave the bench lighter for now.', points: [], changes: [{ op: 'weight', lift: 'Bench Press (Barbell)', kg: -5, why: 'Your shoulder.' }] };
    await page.locator('#trCoachForm [type="submit"]').click();
    await coach.locator('.tr-sg', { hasText: 'Bench Press' }).waitFor(); await reviewed(page);
    assert.match(prompts[prompts.length - 1], /My shoulder hurts/);
    await coach.locator('.tr-sg [data-tr="accept"]').first().click();
    assert.equal(Object.values((await state(page)).adj)[0].kg, -5);

    // The year: any week can be opened, and the way back is one button.
    await page.locator('#trYearRange').evaluate((el) => { el.value = 11; el.dispatchEvent(new Event('input', { bubbles: true })); });
    assert.match(await page.locator('#trYear').innerText(), /Lake ride/);
    await page.locator('[data-tr="plan-week"]').click();
    assert.match(await page.locator('#trWeek').innerText(), /Lake ride, 100 km/);

    // "Plan" in the coach chat is the same review.
    await page.clock.setFixedTime(new Date('2027-01-18T09:40:00'));
    reply = { summary: 'Swap done.', points: [], changes: [{ op: 'skip', session: '2027-01-18_liftB', why: 'A busy week.' }] };
    await page.evaluate(() => app.openCoach('plan', { text: 'Saturday is taken', send: true }));
    const card = page.locator('.coach-review').last(); await card.waitFor();
    await card.locator('[data-coach-act="review-yes"]').click();
    assert.match(await card.innerText(), /In your plan/);
    assert.equal((await state(page)).weeks['2027-01-18'].sessions.find((s) => /_liftB$/.test(s.id)).skipped, true);

    // The plan and its changes are on the server: a phone-sized browser has both, and everything fits.
    await page.evaluate(() => VeloStorage.flush());
    const kept = await state(page), phone = await open({ width: 390, height: 844 });
    await at(phone, '2027-01-18T10:00:00');
    assert.equal(await phone.evaluate(() => app.yearPlan().title), 'Spring');
    assert.deepEqual((await state(phone)).weeks, kept.weeks);
    await mine(phone);
    for (const width of [320, 390, 768]) {
      await phone.setViewportSize({ width, height: 844 });
      for (const settings of [false, true]) {
        await phone.evaluate((f) => { app._trSettings = f; app.renderTraining(); }, settings);
        const box = await phone.evaluate(() => ({
          overflow: document.documentElement.scrollWidth - innerWidth,
          small: innerWidth > 600 ? [] : [...document.querySelectorAll('#view-training :is(button, input:not([type="checkbox"]), select, summary)')].filter((e) => e.checkVisibility() && e.getBoundingClientRect().height < 39.5).map((e) => `${e.outerHTML.slice(0, 90)} ${Math.round(e.getBoundingClientRect().height)}`)
        }));
        assert.deepEqual(box, { overflow: 0, small: [] }, `${width} px`);
        if (width === 390) await shot(phone, settings ? 'phone-settings' : 'phone');
      }
    }

    // The weekly review can be switched off, and leaving the plan keeps the file.
    await mine(page);
    await page.locator('#btnTrainingSettings').click();
    await page.locator('[data-tr="plan-auto"]').uncheck();
    await page.evaluate(() => VeloStorage.flush());
    const asked = prompts.length;
    await at(page, '2027-01-25T09:00:00'); await mine(page); await page.waitForTimeout(400);
    assert.equal(prompts.length, asked, 'switched off, no review comes by itself');
    await page.locator('#btnTrainingSettings').click();
    await page.locator('[data-tr="plan-stop"]').click();
    assert.ok(!(await state(page)).follow);
    assert.equal(await page.evaluate(() => app.yearPlan().title), 'Spring');
    assert.equal(await page.locator('#trYear').count(), 0);
    assert.deepEqual(errors, []);
    console.log('Year plan browser checks passed');
  } finally { await browser.close(); await server.close(); }
})().catch((e) => { console.error(e, errors); process.exit(1); });
