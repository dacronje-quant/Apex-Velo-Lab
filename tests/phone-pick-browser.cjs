// Choose workout on the phone view, on a real server with its own data: the library, the coach (built in, no AI key), a ride
// that must not be replaced, the button after a ride, and opening the app on the PC from the phone.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { chromium } = require('playwright');
// "Open it on the PC" must not open a real browser here: node ends at once on Chrome's option.
process.env.APEX_BROWSER = process.execPath;
const { fixture } = require('./sqlite-fixture.cjs');
const out = path.resolve(__dirname, '../test-output');

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const f = await fixture();
  let browser;
  try {
    browser = await chromium.launch(require('./browser-options.cjs'));
    const errors = [], opens = [];
    const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: 'reduce' })).newPage();
    phone.on('pageerror', (e) => errors.push('phone: ' + e.message));
    phone.on('response', (r) => { if (r.url().endsWith('/api/live/open')) opens.push(r.status()); });
    await phone.goto(f.base + '/live.html');

    // The app is not open on the PC: the phone can open it.
    await phone.locator('#btnOpenPc').waitFor();
    assert.equal(await phone.locator('#ovApp').isVisible(), false, 'the phone app is offered over Tailscale only');
    await phone.screenshot({ path: path.join(out, 'phone-pick-closed.png') });
    await phone.locator('#btnOpenPc').click();
    await phone.waitForFunction(() => document.getElementById('btnOpenPc').textContent === 'Opening…');
    await phone.waitForTimeout(300);
    assert.deepEqual(opens, [200]);

    const pcContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const pc = await pcContext.newPage(), dialogs = [];
    pc.on('pageerror', (e) => errors.push('pc: ' + e.message));
    pc.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss(); });
    await pc.goto(f.base);
    await pc.waitForFunction(() => window.app && VeloStorage.enabled);
    await phone.waitForFunction(() => !document.getElementById('overlay').classList.contains('show'));
    assert.deepEqual(await (await fetch(f.base + '/api/live/open', { method: 'POST' })).json(), { ok: true, open: true }, 'an open app is not opened twice');

    // Library: pick one, and it is in the cockpit on the PC, ready but not started.
    await phone.locator('#btnPick').click();
    await phone.locator('#pickList .pk-item').first().waitFor();
    const total = await pc.evaluate(() => app.workoutLibrary.length);
    assert.equal(await phone.locator('#pickList .pk-item').count(), total);
    await phone.screenshot({ path: path.join(out, 'phone-pick-library.png') });
    await phone.locator('#pickTypes [data-type="vo2"]').click();
    assert.equal(await phone.locator('#pickList .pk-item').count(), await pc.evaluate(() => app.workoutLibrary.filter((w) => w.category === 'vo2').length));
    await phone.locator('#pickSearch').fill('zzzz');
    assert.match(await phone.locator('#pickList').innerText(), /No workout matches/);
    await phone.locator('#pickSearch').fill('');
    const row = phone.locator('#pickList [data-id]').nth(2), id = await row.getAttribute('data-id');
    await row.click();
    await phone.screenshot({ path: path.join(out, 'phone-pick-chosen.png') });
    await phone.locator('#pickList [data-use]').click();
    await pc.waitForFunction((x) => app.currentWorkout.id === x, id);
    assert.deepEqual(await pc.evaluate(() => [app.isPlaying, app.totalElapsedSeconds, app.activeTab]), [false, 0, 'cockpit']);
    await phone.waitForFunction((t) => document.getElementById('title').textContent === t, await pc.evaluate(() => app.currentWorkout.title));
    assert.equal(await phone.locator('#pickSheet').isVisible(), false);

    // A workout saved on the PC reaches the phone's list.
    await pc.evaluate(() => app.saveWorkoutPermanently({ ...structuredClone(app.workoutLibrary[0]), id: 'mine_1', title: 'My own <b>ride</b>' }));
    await phone.locator('#btnPick').click();
    await phone.locator('#pickTypes [data-type="all"]').click();
    await phone.waitForFunction(() => [...document.querySelectorAll('.pk-name')].some((e) => e.textContent === 'My own <b>ride</b>'), null, { timeout: 10000 });

    // Coach: a gym session is refused, a ride is built, changed in the same chat, and loaded.
    await phone.locator('[data-pick-tab="coach"]').click();
    await pc.evaluate(() => { document.getElementById('askInput').value = 'half a question'; });
    await phone.locator('#pickText').fill('push day, 45 minutes');
    await phone.locator('#pickAsk').click();
    await phone.locator('#pickResult .bad').waitFor();
    await phone.locator('#pickText').fill('45 min sweet spot');
    await phone.locator('#pickAsk').click();
    await phone.locator('#pickResult [data-coach]').waitFor({ timeout: 20000 });
    assert.match(await phone.locator('#pickResult .pk-meta').innerText(), /^4\d min/);
    assert.equal(await pc.evaluate(() => document.getElementById('askInput').value), 'half a question', 'what was typed on the PC stays');
    await phone.screenshot({ path: path.join(out, 'phone-pick-coach.png') });
    const first = await phone.locator('#pickResult [data-coach]').getAttribute('data-coach');
    await phone.locator('#pickExamples button').first().click();
    await phone.waitForFunction((x) => { const b = document.querySelector('#pickResult [data-coach]'); return b && b.dataset.coach !== x; }, first, { timeout: 20000 });
    const made = await phone.locator('#pickResult .pk-name').innerText();
    await phone.locator('#pickResult [data-coach]').click();
    await phone.waitForFunction((t) => document.getElementById('title').textContent === t, made);
    assert.equal(await pc.evaluate(() => app.currentWorkout.title), made);

    // The step buttons come back with the ride, and a ride under way is never replaced.
    await phone.locator('#btnToggle').click();
    await pc.waitForFunction(() => app.isPlaying && app.totalElapsedSeconds > 1);
    await phone.locator('#btnSkip').waitFor();
    assert.equal(await phone.locator('#btnPick').isVisible(), false);
    const cmd = (body) => fetch(f.base + '/api/live/cmd', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await cmd({ cmd: 'load-workout', arg: id })).status, 200);
    await phone.locator('#btnToggle').click();
    await pc.waitForFunction(() => !app.isPlaying);
    assert.equal((await cmd({ cmd: 'load-workout', arg: id })).status, 200);
    await pc.waitForTimeout(1500);
    assert.equal(await pc.evaluate(() => app.currentWorkout.title), made, 'neither running nor paused');
    assert.equal(await phone.locator('#btnPick').isVisible(), false);

    // After the ride: the next one, with no question left open on the PC.
    await pc.evaluate(() => { app.totalElapsedSeconds = Math.max(20, app.totalElapsedSeconds); app.finishWorkout(false); });
    await phone.waitForFunction(() => document.getElementById('btnPick').textContent === 'Choose next workout');
    await phone.locator('#rideDownload').waitFor();
    await phone.screenshot({ path: path.join(out, 'phone-pick-finished.png') });
    await phone.locator('#btnPick').click();
    await phone.locator('[data-pick-tab="library"]').click();
    await phone.locator('#pickList [data-id]').nth(1).click();
    await phone.locator('#pickList [data-use]').click();
    await pc.waitForFunction(() => !app.isWorkoutCompleted && app.totalElapsedSeconds === 0);
    assert.deepEqual(dialogs, []);

    // Every size, with each set of ride controls, without scrolling or buttons on top of each other.
    for (const controls of [{}, { length: false }, { length: false, skip: false }, { skip: false }]) {
      await pc.evaluate((c) => { app.rideControls = () => ({ intensity: true, length: true, skip: true, ...c }); app._rideControls = null; app.publishSoon(); }, controls);
      await phone.waitForFunction((c) => document.body.classList.contains('no-length') === (c.length === false) && document.body.classList.contains('no-skip') === (c.skip === false), controls);
      for (const [width, height] of [[390, 844], [360, 740], [320, 568], [844, 390]]) {
        await phone.setViewportSize({ width, height });
        const where = `${JSON.stringify(controls)} ${width}x${height}`;
        const bad = await phone.evaluate(() => {
          const shown = [...document.querySelectorAll('.controls > button')].filter((b) => b.getClientRects().length), r = shown.map((b) => b.getBoundingClientRect()), no = [];
          r.forEach((a, i) => {
            if (a.right > innerWidth + 1 || a.bottom > innerHeight + 1 || shown[i].scrollWidth > shown[i].clientWidth + 2) no.push(shown[i].id + ' out');
            for (let j = i + 1; j < r.length; j++) if (a.left < r[j].right - 1 && r[j].left < a.right - 1 && a.top < r[j].bottom - 1 && r[j].top < a.bottom - 1) no.push(`${shown[i].id} on ${shown[j].id}`);
          });
          const page = document.getElementById('rideWorkout');
          if (page.scrollHeight > page.clientHeight + 2) no.push(`page ${page.scrollHeight} in ${page.clientHeight}`);
          return no;
        });
        assert.deepEqual(bad, [], where);
        assert.equal(await phone.locator('#btnPick').isVisible(), true, where);
        if (!Object.keys(controls).length) await phone.screenshot({ path: path.join(out, `phone-pick-ready-${width}.png`) });
      }
    }
    for (const [width, height] of [[320, 568], [844, 390]]) {
      await phone.setViewportSize({ width, height });
      await phone.locator('#btnPick').click();
      for (const tab of ['library', 'coach']) {
        await phone.locator(`[data-pick-tab="${tab}"]`).click();
        assert.equal(await phone.evaluate(() => [...document.querySelectorAll('#pickSheet button, #pickSheet input, #pickSheet textarea')].filter((e) => e.getClientRects().length && !e.closest('.pk-chips')).every((e) => { const b = e.getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth + 1; })), true, `${tab} ${width}`);
        await phone.screenshot({ path: path.join(out, `phone-pick-${tab}-${width}.png`) });
      }
      await phone.keyboard.press('Escape');
      assert.equal(await phone.locator('#pickSheet').isVisible(), false);
    }
    assert.deepEqual(errors, []);
    console.log('Passed: opening the app from the phone; library, types, search and a newly saved workout; coach request, change and load; a ride is never replaced; the next workout after a ride; 16 layouts.');
  } finally { if (browser) await browser.close(); await f.close(); }
})().catch((e) => { console.error(e); process.exitCode = 1; });
