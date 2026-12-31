/* The iPhone app (/app, docs/IPHONE-APP.md) beside an open PC page: every screen opens and fits, nothing starts a ride,
 * a change on either side reaches the other, and the two pages do not keep each other busy. SHOTS=<folder> keeps pictures. */
const assert = require('node:assert/strict'), path = require('node:path');
const { chromium } = require('playwright');
const { fixture } = require('./sqlite-fixture.cjs');
const { samplePlan } = require('./sample-plan.cjs');

const start = Date.now() - 864e5;
const RIDES = [{ id: 'r0', title: 'Threshold progression — sustained climbing preparation', profileName: 'Rider', date: new Date(start).toISOString(), duration: 1800, durationMin: 30, avgWatts: 172, np: 181, tss: 40, if: .88, kj: 310, avgHr: 140, maxHr: 160, ftpAtRide: 205, source: 'APEX VELO Cockpit',
  samples: Array.from({ length: 1800 }, (_, i) => ({ time: i + 1, timestamp: start + i * 1000, power: 170 + i % 9, hr: 135 + i % 9, cadence: 88 })) },
{ id: 'lift', title: 'Legs (heavy)', date: new Date(start - 864e5).toISOString(), activityType: 'strength', sportType: 'WeightTraining', duration: 3000, tss: 0, strengthTss: 40 }];

(async () => {
  const f = await fixture(), browser = await chromium.launch(require('./browser-options.cjs')), errors = [], asked = { pc: 0, phone: 0 };
  try {
    const first = await (await fetch(`${f.base}/api/storage`)).json();
    const settings = { apex_velo_profiles: JSON.stringify([{ id: 'p', name: 'Rider', ftp: 205, weightKg: 78, maxHr: 185 }]), apex_velo_active_prof_id: 'p', apex_strava_autocheck: 'false' };
    const saved = await fetch(`${f.base}/api/storage/migrate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision: first.revision, operationId: 'fixture_operation_iphone_app', rides: RIDES, settings, dbSettings: [] }) });
    assert.equal(saved.status, 200);
    const open = async (name, url, options) => {
      const page = await (await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', ...options })).newPage();
      page.setDefaultTimeout(15000);
      page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
      page.on('response', (r) => { if (r.status() >= 400) errors.push(`${name}: ${r.status()} ${r.url()}`); });
      page.on('request', () => { asked[name]++; });
      await page.goto(f.base + url);
      await page.waitForFunction(() => window.app && window.VeloStorage?.enabled && app.completedWorkouts.length === 2);
      return page;
    };
    const iphone = { viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true };
    const [pc, phone] = await Promise.all([open('pc', '/', { viewport: { width: 1280, height: 860 } }), open('phone', '/app', iphone)]);
    await phone.waitForFunction(() => window.ApexNative?.shell.current);

    const routes = await phone.evaluate(() => [...ApexNative.shell.pages.keys()].filter((r) => !/:|^train\/(ask|block)$/.test(r)).concat('history/r0', 'history/lift'));
    assert.ok(routes.length > 25 && !routes.includes('you/devices'), 'all the pages, without Devices');
    const walk = async (list, lands = (r) => r) => { for (const route of list) {
      await phone.evaluate((r) => ApexNative.shell.go(r), route);
      await phone.waitForTimeout(150);
      const m = await phone.evaluate(() => ({ route: ApexNative.shell.current.route, wider: document.documentElement.scrollWidth - innerWidth, text: document.querySelector('main').innerText.trim().length,
        ride: [...document.querySelectorAll('button, a')].filter((e) => e.checkVisibility() && /start ride|free ride|load ride|cockpit|^pair\b/i.test(e.textContent)).map((e) => e.textContent.trim()) }));
      assert.equal(m.route, lands(route));
      assert.ok(m.wider <= 0, `${route} scrolls ${m.wider} px sideways`);
      assert.ok(m.text > 20, `${route} is empty`);
      assert.deepEqual(m.ride, [], `${route} offers to ride`);
      if (process.env.SHOTS) await phone.screenshot({ path: path.join(process.env.SHOTS, `iphone-${route.replace(/\//g, '-')}.png`) });
    } };
    // Without a plan the parts of My Training lead to the page that makes one.
    const parts = ['train/my/week', 'train/my/plan', 'train/my/goals'];
    assert.ok(parts.every((r) => routes.includes(r)));
    await walk(routes, (r) => (parts.includes(r) ? 'train/my' : r));

    // The coach makes a workout, Save puts it in the library of both, and nothing loads it into a cockpit.
    await phone.evaluate(() => { ApexNative.shell.go('train/coach'); app.openCoach('workout', { send: true }); });
    await phone.locator('[data-coach-act="save"]').last().tap();
    const title = await phone.evaluate(() => app.workoutLibrary.find((w) => VeloApp.isCustomWorkout(w)).title);
    await pc.waitForFunction((t) => app.workoutLibrary.some((w) => w.title === t), title);
    assert.equal(await phone.evaluate(() => { const before = app.currentWorkout; app.loadWorkoutObjectIntoCockpit(app.workoutLibrary.at(-1)); return app.currentWorkout === before && !app._remoteEnabled; }), true, 'the phone neither loads a ride nor drives the remote');

    const rename = (page, text) => page.evaluate((t) => { app.completedWorkouts.find((r) => r.id === 'r0').title = t; return app.saveHistory(); }, text);
    const shows = (page, text) => page.waitForFunction((t) => app.completedWorkouts.find((r) => r.id === 'r0').title === t, text);
    await rename(phone, 'Renamed on the phone'); await shows(pc, 'Renamed on the phone');
    await rename(pc, 'Renamed on the PC'); await shows(phone, 'Renamed on the PC');

    // A backup restored on the PC is what the phone shows, and the phone can go on saving.
    const post = async (url, body) => { const r = await fetch(f.base + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); assert.equal(r.status, 200, `${url} ${r.status}`); return r.json(); };
    const backup = await post('/api/storage/backup', {});
    await rename(pc, 'After the backup'); await shows(phone, 'After the backup');
    await post('/api/storage/restore', { name: backup.name, revision: (await (await fetch(`${f.base}/api/storage`)).json()).revision, operationId: 'fixture_operation_restore_1' });
    await Promise.all([shows(phone, 'Renamed on the PC'), shows(pc, 'Renamed on the PC')]);
    await rename(phone, 'Saved after the restore'); await shows(pc, 'Saved after the restore');

    // A page that lost its connection catches up when it is back.
    await phone.context().setOffline(true);
    await rename(pc, 'Renamed while the phone was away');
    await phone.context().setOffline(false);
    await shows(phone, 'Renamed while the phone was away');

    // Last night from Apple Health is on the open Today page, and on the PC, as soon as the iPhone has sent it: also
    // when it came while the page was away, and without the two pages refusing each other's save.
    const local = (d, time) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${time} +0000`;
    const now = new Date(), eve = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1), { token } = await (await fetch(`${f.base}/api/health/status`)).json();
    const night = async (totalSleep, hrv) => { const r = await fetch(`${f.base}/api/health`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ data: { metrics: [
      { name: 'sleep_analysis', units: 'hr', data: [{ totalSleep, deep: 1, rem: 2, core: totalSleep - 3, awake: .1, sleepStart: local(eve, '22:30:00'), sleepEnd: local(now, '06:40:00'), source: 'Watch' }] },
      { name: 'heart_rate_variability', units: 'ms', data: [{ date: local(now, '03:00:00'), qty: hrv }] }] } }) }); assert.equal(r.status, 200); };
    const slept = (page, h) => page.waitForFunction((v) => app.healthDays.at(-1)?.sleepH === v, h);
    const figures = (re) => phone.waitForFunction((s) => new RegExp(s).test(document.querySelector('.av-ready').innerText.replace(/\s+/g, ' ')), re.source);
    await phone.evaluate(() => ApexNative.shell.go('ride'));
    await night(7.5, 48);
    await Promise.all([slept(phone, 7.5), slept(pc, 7.5), figures(/Sleep 7:30/)]);
    await phone.context().setOffline(true);
    await night(8, 50); await slept(pc, 8);
    await phone.context().setOffline(false);
    await Promise.all([slept(phone, 8), figures(/Sleep 8:00/)]);
    assert.deepEqual(await Promise.all([pc, phone].map((p) => p.evaluate(() => VeloStorage.conflict))), [false, false], 'neither page has to reload');
    assert.equal((await (await fetch(`${f.base}/api/health/status`)).json()).inbox, 0, 'nothing is left waiting');

    await phone.waitForTimeout(1500);
    const before = { ...asked };
    await phone.waitForTimeout(2500);
    assert.ok(asked.phone - before.phone <= 2 && asked.pc - before.pc <= 6, `two idle pages stay quiet (${asked.phone - before.phone} and ${asked.pc - before.pc} requests)`);

    // With a dated plan each part is a page of its own.
    await phone.evaluate((plan) => app.followYearPlan(VeloYearPlan.read(plan)), JSON.stringify(samplePlan(new Date(Date.now() - ((new Date().getUTCDay() + 6) % 7 + 14) * 864e5).toISOString().slice(0, 10))));
    await walk(['train/my', ...parts, 'train/my/settings']);
    assert.deepEqual(errors.filter((e) => !/ERR_INTERNET_DISCONNECTED/.test(e)), []);
    console.log(`iPhone app: ${routes.length} screens, changes both ways`);
  } finally { await browser.close(); await (f.close || f.stop)(); }
})().catch((e) => { console.error(e); process.exit(1); });
