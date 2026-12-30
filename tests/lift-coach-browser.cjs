// Hevy workouts from the coach chat in a real browser, against a disposable server. The AI and Hevy are played here:
// a new session, a change to it, "send it to Hevy", a tailored plan session that lands in My Training, several at once,
// a question back, failures, a pasted plan, no AI key, and the phone width. Set SHOTS=<folder> to keep screenshots.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { fixture } = require('./sqlite-fixture.cjs');

const NOW = '2026-12-22T09:00:00', errors = [];
const shot = async (page, name) => { if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) }); };
const HEVY = ['Squat (Barbell)', 'Bench Press (Barbell)', 'Overhead Press (Barbell)', 'Lat Pulldown (Cable)', 'Triceps Pushdown', 'Lateral Raise (Dumbbell)'].map((title, i) => ({ id: `T${i}`, title, type: 'weight_reps', custom: false }));

function history() {
  const at = (back) => { const d = new Date(NOW); d.setDate(d.getDate() - back); return d.toISOString(); };
  return Array.from({ length: 8 }, (_, w) => ({ id: `lift_${w}`, date: at(w * 7 + 4), activityType: 'strength', sportType: 'WeightTraining', title: 'Gym', duration: 3300, tss: 0, strengthTss: 45, heavyLegs: true, source: 'hevy',
    hevy: { exercises: [['Squat (Barbell)', 100, 6], ['Bench Press (Barbell)', 80, 8], ['Overhead Press (Barbell)', 45, 8]].map(([title, kg, reps]) => ({ title, sets: Array.from({ length: 3 }, () => ({ type: 'normal', weight_kg: kg, reps })) })) } }));
}
const ex = (name, sets, extra = {}) => ({ name, repRange: [6, 10], repsInReserve: 2, restSec: 120, superset: null, note: 'Last time 8 reps, so aim for 9.', sets: sets.map(([weightKg, reps, type = 'normal']) => ({ type, weightKg, reps })), ...extra });
const push = (title, planId = null, bench = [[40, 8, 'warmup'], [80, 9], [80, 9], [80, 9]]) => ({ title, planId, minutes: 45, why: 'Your chest and shoulders have had five days off.', evidence: ['volume'], exercises: [ex('Bench Press (Barbell)', bench), ex('Overhead Press (Barbell)', [[45, 9], [45, 9]]), ex('Triceps Pushdown', [[null, 12], [null, 12]], { superset: 'A' }), ex('Lateral Raise (Dumbbell)', [[null, 15], [null, 15]], { superset: 'A' })] });

(async () => {
  const server = await fixture(), browser = await chromium.launch(require('./browser-options.cjs'));
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' }), page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('dialog', (d) => d.accept());
    const prompts = [], sent = [];
    let live = true, reply = null, refuse = false;
    await page.route('**/api/coach/status*', (r) => r.fulfill({ json: { provider: 'claude', providers: { claude: { label: 'Claude', configured: live } }, model: 'claude-opus-5-5' } }));
    await page.route('**/api/coach', (r) => { prompts.push(r.request().postDataJSON().prompt); return reply.error ? r.fulfill({ status: 502, json: { error: reply.error } }) : r.fulfill({ json: { text: JSON.stringify(reply), provider: 'claude', model: 'claude-opus-5-5', stopReason: 'end_turn' } }); });
    await page.route('**/api/hevy/exercises', (r) => r.fulfill({ json: { exercises: HEVY } }));
    await page.route('**/api/hevy/routines', (r) => r.fulfill({ json: { routines: [{ title: 'My old legs', exercises: [{ title: 'Squat (Barbell)', sets: [{ type: 'normal', weight_kg: 95, reps: 5 }] }] }] } }));
    await page.route('**/api/hevy/routine', (r) => { if (refuse) return r.fulfill({ status: 429, json: { error: 'Hevy rate limit reached - try again in a minute.' } }); sent.push(r.request().postDataJSON()); return r.fulfill({ json: { ok: true } }); });
    await page.clock.setFixedTime(new Date(NOW));
    await page.goto(server.base);
    await page.waitForFunction(() => window.app && VeloStorage.enabled && app.aiCoach.isLive);
    await page.evaluate(async (list) => { app.completedWorkouts = list; await app.saveHistory(); await VeloStorage.flush(); }, history());
    const input = page.locator('#askInput'), cards = page.locator('#askThread .coach-lift'), last = cards.last();
    const say = async (text) => { await input.fill(text); await input.press('Enter'); await page.waitForFunction(() => !app._askBusy); };

    // Asked in plain words under "Ask": the coach builds a gym session, not a ride.
    await page.locator('.nav-btn[data-tab="ai-coach"]').click();
    await shot(page, 'welcome');
    reply = { reply: 'A push day around your bench press, with nothing for your legs.', workouts: [push('Push day')] };
    await say('Make me a push day, 45 minutes');
    assert.equal(await page.locator('#coachIntents [data-intent="lift"]').getAttribute('aria-checked'), 'true');
    assert.match(await last.innerText(), /Push day[\s\S]*3 x 9 at 80 kg, after 1 warm-up set[\s\S]*Superset A/);
    for (const s of ['Make me a push day, 45 minutes', 'best 80 kg x 8', '"My old legs"', 'Triceps Pushdown']) assert.ok(prompts[0].includes(s), s);
    assert.equal(sent.length, 0, 'nothing goes to Hevy by itself');
    await shot(page, 'card');

    // A change keeps the title, and the AI sees the session it changes. Typed "send it to Hevy" sends that one.
    reply = { reply: 'One bench set less.', workouts: [push('Push day', null, [[80, 9], [80, 9]])] };
    await say('make it shorter');
    assert.match(prompts[1], /Coach built: Lifting session "Push day"/);
    refuse = true;
    await say('send it to Hevy');
    await page.waitForFunction(() => /rate limit reached/.test(document.body.innerText));
    assert.match(await last.innerText(), /Send to Hevy/, 'a failure is not shown as sent');
    refuse = false;
    await last.locator('[data-coach-act="lift-send"]').click();
    await page.waitForFunction(() => /Sent to Hevy/.test([...document.querySelectorAll('.coach-lift')].pop().innerText));
    assert.equal(sent[0].title, 'Apex: Push day');
    assert.deepEqual(sent[0].exercises[0].sets, [{ type: 'normal', weight_kg: 80, reps: 9 }, { type: 'normal', weight_kg: 80, reps: 9 }]);
    assert.deepEqual(sent[0].exercises.map((x) => x.superset_id), [undefined, undefined, 0, 0]);
    assert.equal(prompts.length, 2, 'sending asks no AI');

    // From My Training: the planned session is tailored, goes to Hevy under its own name and replaces it in the plan.
    await page.evaluate(() => { const s = app.trainingState(); app.saveTraining(VeloTraining.changeOptions(s, { ...s.options }, app.trainingEnv(s))); });
    await page.locator('.nav-btn[data-tab="training"]').click();
    const planned = await page.evaluate(() => { const { state, env } = app.trainingNow(); return app.liftSessions(state, env)[0]; });
    assert.ok(planned, 'a lifting session is open this week');
    if (planned.date !== '2026-12-22') await page.locator(`[data-tr="open"][data-id="${planned.id}"]`).click();
    await page.locator(`[data-tr="tailor"][data-id="${planned.id}"]`).first().click();
    assert.equal(await page.locator('#selectLiftBase').inputValue(), planned.id);
    reply = { reply: 'No squats today.', workouts: [push('Whatever', planned.id)] };
    await say('no squats, my knees ache');
    assert.ok(prompts[2].includes(`STARTING POINT: ${planned.id}`));
    assert.match(await last.innerText(), new RegExp(planned.title));
    await last.locator('[data-coach-act="lift-send"]').click();
    await page.waitForFunction(() => /Sent to Hevy/.test([...document.querySelectorAll('.coach-lift')].pop().innerText));
    assert.equal(sent[1].title, `Apex: ${planned.title}`);
    await page.locator('.nav-btn[data-tab="training"]').click();
    if (await page.locator('.tr-detail').count() === 0 && planned.date !== '2026-12-22') await page.locator(`[data-tr="open"][data-id="${planned.id}"]`).click();
    const view = page.locator('#view-training');
    assert.match(await view.innerText(), /Your version, made with the coach/);
    assert.match(await view.innerText(), /Sent to Hevy/);
    await shot(page, 'my-training');
    await page.locator('[data-tr="uncustom"]').first().click();
    assert.doesNotMatch(await view.innerText(), /Your version, made with the coach/);

    // Several at once, a question back, and an AI error that gives the words back.
    await page.locator('.nav-btn[data-tab="ai-coach"]').click();
    reply = { reply: 'Two sessions for this week.', workouts: [push('Upper A'), push('Upper B')] };
    await say('two upper body sessions for this week');
    await page.locator('[data-coach-act="lift-send-all"]').click();
    await page.waitForFunction(() => /"Apex: Upper A", "Apex: Upper B"/.test(document.body.innerText));
    assert.deepEqual(sent.slice(2).map((x) => x.title), ['Apex: Upper A', 'Apex: Upper B']);
    const count = await cards.count();
    reply = { reply: 'Do you have a barbell at home?', workouts: [] };
    await say('a home workout');
    assert.equal(await cards.count(), count);
    assert.match(await page.locator('#askThread').innerText(), /Do you have a barbell at home\?/);
    reply = { error: 'The AI is overloaded.' };
    await say('a pull day');
    assert.match(await page.locator('#askThread .ask-error').innerText(), /overloaded/);
    assert.equal(await input.inputValue(), 'a pull day');

    // The rider's own plan is saved, and read by the lifting coach and by questions.
    await page.locator('#btnCoachOptions').click();
    await page.locator('#coachTray summary', { hasText: 'Your own plan' }).click();
    await page.locator('#inputCoachOwnPlan').fill('Week of 21 December: Tuesday Lift A, squat 3x5 at 102.5 kg');
    await page.locator('#inputCoachOwnPlan').blur();
    await shot(page, 'options');
    reply = { reply: 'From your plan.', workouts: [push('Lift A')] };
    await say('Lift A from my plan');
    assert.match(prompts[prompts.length - 1], /squat 3x5 at 102\.5 kg/);
    assert.match(await page.evaluate(() => app.askContext()), /squat 3x5 at 102\.5 kg/);

    // A reload keeps the cards; without an AI key the planned session is offered and says so.
    live = false;
    await page.reload();
    await page.waitForFunction(() => window.app && VeloStorage.enabled);
    await page.locator('.nav-btn[data-tab="ai-coach"]').click();
    const kept = await cards.count();
    assert.ok(kept >= 6);
    await say('something quick');
    assert.equal(await cards.count(), kept + 1);
    assert.match(await page.locator('#askThread').innerText(), /Add an AI key/);

    // Phone width: nothing runs off the side, and all four choices can be read.
    await page.setViewportSize({ width: 360, height: 780 });
    await page.evaluate(() => { app.renderAskThread(); });
    const wide = await page.evaluate(() => ({ page: document.documentElement.scrollWidth, cut: [...document.querySelectorAll('.coach-intent .ci-short')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent) }));
    assert.ok(wide.page <= 360, `page is ${wide.page}px wide`);
    assert.deepEqual(wide.cut, []);
    await last.scrollIntoViewIfNeeded();
    await shot(page, 'phone');
    assert.deepEqual(errors, []);
    console.log('PASS lift coach: new, changed, sent, tailored in the plan, several, question, failure, own plan, no key, phone width');
  } finally {
    await browser.close();
    await server.close();
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
