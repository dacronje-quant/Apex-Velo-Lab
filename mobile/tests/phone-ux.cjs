// Phone UX checks (docs/ANDROID-UX.md, acceptance criteria) at 393x852 with touch, demo data and the fake native
// layer: tap counts from launch, no sideways page scroll, 44 px touch targets, the bottom bar and Android back.
// The helpers are exported for the screen workstreams (U2-U5): require('./phone-ux.cjs') and add flows, or
// add them to FLOWS below. Run `npm run build` first (npm run test:phone does).
const { chromium } = require('playwright');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

const www = path.resolve(__dirname, '..', 'www');
const ORIGIN = 'https://localhost';
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };
const executablePath = process.env.APEX_CHROMIUM || (fs.existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
const PHONE = { width: 393, height: 852 };
const out = path.join(__dirname, '..', 'test-output');

/**
 * A phone-sized page on the built app, demo data and the fake native layer; resolves once the shell is up.
 * `onboarding: true` lets a new install open the first-run onboarding (off otherwise, so flows start on Ride).
 */
async function openPhone(browser, { route = '', demo = true, onboarding = false } = {}) {
  const context = await browser.newContext({ viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await context.addInitScript({ path: path.join(__dirname, 'fake-native.js') });
  if (!onboarding) await context.addInitScript(() => { window.__apexNoOnboarding = true; });
  await context.route(`${ORIGIN}/**`, (r) => {
    const url = new URL(r.request().url());
    const file = path.resolve(www, url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1)));
    if (!file.startsWith(www + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return r.fulfill({ status: 404, body: '' });
    return r.fulfill({ body: fs.readFileSync(file), contentType: TYPES[path.extname(file)] || 'application/octet-stream' });
  });
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(String(e)));
  await page.goto(`${ORIGIN}/index.html${demo ? '?apexDemo=1' : ''}${route ? `#/${route}` : ''}`);
  await page.waitForFunction(() => window.app && window.ApexNative && ApexNative.shell && ApexNative.shell.current);
  return page;
}

/**
 * Waits until nothing is on its way: a page or sheet sliding in, a button pressed (drawn a little smaller). On a busy
 * machine that takes longer than any fixed pause; a tap then lands beside its target and a size or a colour is wrong.
 */
const still = (page) => page.waitForFunction(() => !document.querySelector('button:active, a:active, [role=button]:active')
  && !document.getAnimations().some((a) => a.playState === 'running' && (/^av-(in|up|fade)$/.test(a.animationName || '')
    || (a.transitionProperty === 'transform' && a.effect.target.matches('button, a, [role=button], .av-sheet')))));

/** Taps a visible element (counted) and waits until the page has got the click, and a frame. */
async function tap(page, selector, counter) {
  await still(page);
  await page.evaluate(() => { window.__tapArrived = false; addEventListener('click', () => { window.__tapArrived = true; }, { capture: true, once: true }); });
  await page.locator(selector).first().tap();
  if (counter) counter.taps++;
  await page.waitForFunction(() => window.__tapArrived, null, { timeout: 2000 }).catch(() => {});
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r())));
}

const route = (page) => page.evaluate(() => ApexNative.shell.current.route);
const back = (page) => page.evaluate(() => window.__nativeListeners && window.__nativeListeners.backButton ? window.__nativeListeners.backButton.forEach((f) => f()) : ApexNative.shell.back());

/**
 * Visible controls under 44x44 px (counting a ::after hit area) and the page's sideways overflow, for what is
 * on screen now. Inline links in prose are exempt; `ignore` is a selector of controls to skip.
 */
async function sweep(page, { ignore = '' } = {}) {
  await still(page);
  return page.evaluate((ignore) => {
    const px = (v) => parseFloat(v) || 0;
    const small = [];
    const sel = 'button, a[href], input:not([type=hidden]), select, summary, [role=button], [role=switch], [tabindex]:not([tabindex="-1"])';
    for (const el of document.querySelectorAll(sel)) {
      if (ignore && el.matches(ignore)) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || el.closest('[hidden], [inert]')) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.pointerEvents === 'none' || px(cs.opacity) === 0) continue;
      if (r.bottom < 0 || r.top > innerHeight * 4) continue;
      if (el.tagName === 'A' && cs.display === 'inline' && el.parentElement.closest('p, li, small, span.av-note')) continue;
      let w = r.width, h = r.height;
      const a = getComputedStyle(el, '::after');
      if (a.content && a.content !== 'none' && a.position === 'absolute') {
        w = Math.max(w, r.width - px(a.left) - px(a.right));
        h = Math.max(h, r.height - px(a.top) - px(a.bottom));
      }
      if (w < 43.5 || h < 43.5) small.push(`${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : ''} "${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 24)}" ${Math.round(w)}x${Math.round(h)}`);
    }
    return { small, overflowX: document.documentElement.scrollWidth - innerWidth };
  }, ignore);
}

async function screenshot(page, name) {
  fs.mkdirSync(out, { recursive: true });
  await page.screenshot({ path: path.join(out, `phone-${name}.png`) }).catch(() => {});
}

module.exports = { openPhone, tap, route, back, sweep, screenshot, seedMixedWeek, PHONE };

// ---------------------------------------------------------------------------------------------------- flows --

const step = (name) => console.log('  ok -', name);

const FLOWS = [
  ['shell: five bottom tabs, each opens its root; the open tab scrolls to top; back goes to Ride, then leaves', async (browser) => {
    const page = await openPhone(browser);
    assert.equal(await route(page), 'ride');
    const tabs = await page.locator('.av-tabbar [data-av-tab]').allTextContents();
    assert.deepEqual(tabs.map((t) => t.trim()), ['Today', 'Train', 'Coach', 'Activity', 'Progress']);
    for (const [tab, root] of [['train', 'train/plan'], ['coach', 'train/coach'], ['history', 'history'], ['progress', 'progress']]) {
      await tap(page, `.av-tabbar [data-av-tab="${tab}"]`);
      assert.equal(await route(page), root);
      assert.ok(await page.locator('.av-tabbar').isVisible(), `bottom bar on ${root}`);
      assert.equal(await page.locator('.av-tabbar .av-tab.on').getAttribute('data-av-tab'), tab, 'its own tab is marked');
      assert.ok(await page.locator('.av-topbar #avProfileBtn').isVisible(), `the avatar on ${root}`);
    }
    await tap(page, '#avProfileBtn');
    assert.equal(await route(page), 'you', 'the avatar opens You');
    await back(page);
    assert.equal(await route(page), 'ride', 'back from You goes to Today');
    await tap(page, '.av-tabbar [data-av-tab="progress"]');
    await back(page);
    assert.equal(await route(page), 'ride', 'back from a tab root goes to Today');
    await page.evaluate(() => { window.__exited = false; ApexNative.shell.exit = () => { window.__exited = true; }; });
    await back(page);
    assert.equal(await page.evaluate(() => window.__exited), true, 'back on Ride leaves the app');
    await page.context().close();
  }],
  ['shell: deep links open their screen; the app\'s own tab switches follow the routes; sheets close on back', async (browser) => {
    const page = await openPhone(browser, { route: 'train/workouts' });
    assert.equal(await route(page), 'train/workouts');
    assert.ok(await page.locator('#avWorkoutList').isVisible()); // the Train tab's library (U2)
    await tap(page, '.av-tabbar [data-av-tab="train"]');
    assert.equal(await route(page), 'train/plan');
    assert.ok(await page.locator('.av-week-strip').isVisible());
    await tap(page, '.av-tabbar [data-av-tab="coach"]');
    assert.equal(await route(page), 'train/coach');
    assert.ok(await page.locator('#view-ai-coach #askThread').isVisible());
    await page.evaluate(() => app.switchTab('history'));
    assert.equal(await route(page), 'history');
    await page.evaluate(() => { const d = document.createElement('div'); d.id = 'sheetProbe'; d.textContent = 'probe'; ApexNative.shell.openSheet(d, { title: 'Probe' }); });
    assert.ok(await page.locator('.av-sheet #sheetProbe').isVisible());
    await back(page);
    assert.equal(await page.locator('#sheetProbe').count(), 0);
    assert.equal(await route(page), 'history', 'back closed the sheet only');
    await page.context().close();
  }],
  ['history: open the last ride in 2 taps; the detail page hosts the ride summary; back returns to the list', async (browser) => {
    const page = await openPhone(browser);
    const c = { taps: 0 };
    await tap(page, '.av-tabbar [data-av-tab="history"]', c);
    assert.ok(await page.locator('.av-month').first().isVisible(), 'month groups');
    assert.equal(await page.locator('#view-history').isVisible(), false, 'the desktop table is not shown');
    let s = await sweep(page);
    assert.deepEqual(s.small, []); assert.ok(s.overflowX <= 0, 'no sideways scroll on history');
    const newest = await page.evaluate(() => [...app.completedWorkouts].sort((a, b) => new Date(b.date) - new Date(a.date))[0].id);
    await tap(page, '.av-ride-row', c);
    assert.equal(c.taps, 2);
    assert.equal(await route(page), `history/${newest}`);
    await page.locator('.av-ride-detail #modalRideDetails .av-act-top').waitFor();
    assert.equal(await page.evaluate(() => document.getElementById('rideSummaryModal').classList.contains('open')), false, 'no modal on the phone');
    assert.ok((await page.locator('.av-ride-detail .av-act-top').boundingBox()).y < 852, 'KPIs above the fold');
    assert.ok(await page.locator('.av-tabbar').isVisible());
    s = await sweep(page);
    assert.deepEqual(s.small, []); assert.ok(s.overflowX <= 0, 'no sideways scroll on the ride');
    await screenshot(page, 'history-ride');
    await tap(page, '#btnRidePrev');
    assert.notEqual(await route(page), `history/${newest}`, 'previous ride opens in place');
    await back(page);
    assert.equal(await route(page), 'history');
    assert.equal(await page.locator('#rideSummaryModal > .modal-content').count(), 1, 'the summary went back to its modal');
    // The app's own "open this ride" (analytics, calendar, Today) opens the page; deep links work.
    await page.evaluate((id) => { ApexNative.shell.go('progress'); app.showRideSummaryById(id); }, newest);
    assert.equal(await route(page), `history/${newest}`);
    assert.equal(page.errors.length, 0, page.errors.join('\n'));
    await page.context().close();
    const deep = await openPhone(browser, { route: `history/${newest}` });
    await deep.locator('.av-ride-detail .av-act-top').waitFor();
    await deep.context().close();
  }],
  ['history: import in 2 taps; the import card comes back after the sheet; search, filters and History options', async (browser) => {
    const page = await openPhone(browser);
    const c = { taps: 0 };
    await tap(page, '.av-tabbar [data-av-tab="history"]', c);
    await screenshot(page, 'history');
    await tap(page, '#avHistAdd', c);
    assert.equal(c.taps, 2);
    const b = await page.locator('.av-sheet #btnImportHistory').boundingBox();
    assert.ok(b && b.y + b.height <= 852, 'Import history above the fold');
    await page.locator('.av-sheet #btnChooseImportFiles').scrollIntoViewIfNeeded(); // restoring a backup is shown in the sheet, not folded
    assert.ok(await page.locator('.av-sheet #btnChooseImportFiles').isVisible());
    const s = await sweep(page);
    assert.deepEqual(s.small, []); assert.ok(s.overflowX <= 0);
    await screenshot(page, 'history-import');
    await back(page);
    assert.equal(await page.locator('#view-history #importSyncCard').count(), 1, 'import card restored');
    // Search and filters
    await page.fill('#avHistSearch', 'tempo');
    const titles = await page.locator('.av-ride-row b').allTextContents();
    assert.ok(titles.length && titles.every((t) => /tempo/i.test(t)), 'search filters by title');
    assert.equal(await page.locator('.av-hist-chips [data-filter="strength"]').isVisible(), false, 'no chip for a sport without activities');
    await tap(page, '.av-hist-chips [data-filter="rides"]');
    assert.match(await page.locator('#avHistCount').textContent(), / of /);
    await tap(page, '#avHistClear');
    assert.equal(await page.locator('#avHistCount').textContent(), `${await page.evaluate(() => app.completedWorkouts.length)} rides`, 'Clear filters restores every ride');
    // History options: Check Strava, exports, training-load options, clear
    await tap(page, '#avHistMore');
    const rows = (await page.locator('.av-sheet .av-row b').allTextContents()).join('|');
    for (const t of ['Export backup', 'Training-load options', 'Clear all history...']) assert.ok(rows.includes(t), t);
    for (const t of ['Check Strava', 'HealthFit', 'Current session']) assert.ok(!rows.includes(t), `unsupported/inactive action is absent: ${t}`);
    await tap(page, '.av-sheet .av-row:has-text("Training-load options")');
    assert.match(await route(page), /^you/, 'training-load options open You > Your data');
    assert.equal(page.errors.length, 0, page.errors.join('\n'));
    await page.context().close();
  }],
  ['history: a ride recorded here opens with its ride plot (lanes, scrub), interval diagnosis and AI breakdown', async (browser) => {
    const page = await openPhone(browser);
    await tap(page, '#avStartRide');
    await page.waitForFunction(() => app.totalElapsedSeconds >= 2, null, { timeout: 15000 });
    // Five minutes of 1 Hz data with hard steps (the few real seconds extended), then End.
    const id = await page.evaluate(() => {
      const ftp = app.activeProfile.ftp, last = app.recordedSamples.at(-1), t0 = last.timestamp;
      app.recordedSamples = Array.from({ length: 300 }, (_, i) => {
        const hard = Math.floor(i / 60) % 2 === 1, target = Math.round(ftp * (hard ? 1.05 : 0.55));
        return { ...last, time: i, timestamp: t0 + i * 1000, target, power: target + ((i * 7) % 11) - 5, hr: hard ? 160 : 125, cadence: hard ? 95 : 85 };
      });
      app.totalElapsedSeconds = 300;
      const before = app.completedWorkouts.length;
      app.finishWorkout(false);
      if (app.completedWorkouts.length !== before + 1) throw new Error('ride not saved');
      const ride = [...app.completedWorkouts].sort((a, b) => new Date(b.date) - new Date(a.date))[0];
      ride.aiBreakdown = { text: '**Steady repeats.** Cadence held on both hard steps.', model: 'test', label: 'Test coach', at: Date.now() };
      return ride.id;
    });
    await page.waitForFunction(() => /^ride($|\/summary\/)/.test(ApexNative.shell.current.route)); // End opens the ride summary page
    await page.evaluate(() => { app.closeModal('rideSummaryModal'); ApexNative.shell.go('ride'); }); // leave the full-screen summary
    await tap(page, '.av-tabbar [data-av-tab="history"]');
    await tap(page, `.av-ride-row[data-ride="${id}"]`);
    assert.equal(await route(page), `history/${id}`);
    const canvas = page.locator('.av-ride-detail #rideScrubCanvas');
    await canvas.waitFor();
    await page.waitForFunction(() => window.Chart && Chart.getChart(document.getElementById('rideScrubCanvas')));
    const box = await canvas.boundingBox();
    assert.ok(box.height > 150 && box.width > 250, 'the ride plot has its lanes');
    const readout = await page.locator('#scrubReadout').textContent();
    await canvas.scrollIntoViewIfNeeded();
    const b2 = await canvas.boundingBox();
    await page.mouse.move(b2.x + b2.width * 0.6, b2.y + b2.height * 0.3);
    await page.waitForFunction((t) => document.getElementById('scrubReadout').textContent !== t, readout, { timeout: 3000 }); // the scrub readout follows the pointer
    assert.ok(await page.locator('.av-ride-detail #intervalDiagnosis').isVisible(), 'interval diagnosis');
    assert.match(await page.locator('.av-ride-detail .ai-breakdown').textContent(), /Steady repeats/);
    assert.ok(await page.locator('.av-ride-detail [data-ai-breakdown]').count(), 'Ask again for a new breakdown');
    const s = await sweep(page);
    assert.deepEqual(s.small, []); assert.ok(s.overflowX <= 0);
    await screenshot(page, 'history-recorded');
    await back(page);
    assert.equal(await page.evaluate(() => Chart.getChart(document.getElementById('rideScrubCanvas')) || null), null, 'the chart is destroyed on leaving');
    assert.equal(page.errors.length, 0, page.errors.join('\n'));
    await page.context().close();
  }],
  ['history: ride options edit the title and notes, export and delete', async (browser) => {
    const page = await openPhone(browser, { route: 'history' });
    const id = await page.locator('.av-ride-row').first().getAttribute('data-ride');
    await tap(page, '.av-ride-row');
    await tap(page, '.av-topbar .av-more-btn');
    await tap(page, '.av-sheet .av-row:has-text("Edit title and notes")');
    await page.fill('#avRideTitle', 'Hill repeats');
    await page.fill('#avRideNotes', 'Windy, legs good');
    await tap(page, '.av-sheet button[type=submit]');
    assert.equal(await page.evaluate((id) => app.completedWorkouts.find((r) => r.id === id).title, id), 'Hill repeats');
    assert.equal(await page.locator('.av-ride-detail #modalRideTitle').textContent(), 'Hill repeats');
    assert.equal(await page.locator('.av-ride-notes').textContent(), 'Windy, legs good');
    await tap(page, '.av-topbar .av-more-btn');
    const rows = (await page.locator('.av-sheet .av-row b').allTextContents()).join('|');
    for (const t of ['Export FIT', 'Export TCX', 'Export CSV', 'Delete ride...']) assert.ok(rows.includes(t), t);
    page.once('dialog', (d) => d.accept());
    await tap(page, '.av-sheet .av-row:has-text("Delete ride...")');
    await page.waitForFunction(() => ApexNative.shell.current.route === 'history');
    assert.equal(await page.evaluate((id) => app.completedWorkouts.some((r) => r.id === id), id), false);
    assert.equal(page.errors.length, 0, page.errors.join('\n'));
    await page.context().close();
  }],

  // ------------------------------------------------------------------ U5: You and onboarding --
  ['you: six pages one tap from You; every You route passes the sweep; back follows page > You > Ride', async (browser) => {
    const page = await openPhone(browser);
    await tap(page, '#avProfileBtn');
    const rows = (await page.locator('#avYouList > .av-row b').allTextContents()).slice(1);
    assert.deepEqual(rows, ['Devices', 'Connections', 'Your data', 'App settings', 'Help & about']);
    for (const r of ['you', 'you/profile', 'you/devices', 'you/connections', 'you/connections/strava', 'you/connections/icu', 'you/connections/healthconnect',
      'you/connections/ai', 'you/data', 'you/data/backups', 'you/app', 'you/help', 'you/help/guide']) {
      await page.evaluate((r) => ApexNative.shell.go(r), r);
      await page.waitForTimeout(150);
      await page.evaluate(() => document.querySelectorAll('#avPages details').forEach((d) => { d.open = true; }));
      const s = await sweep(page);
      assert.equal(s.overflowX, 0, `${r}: no sideways scroll`);
      assert.deepEqual(s.small, [], `${r}: no controls under 44 px`);
      assert.ok(await page.locator('.av-tabbar').isVisible(), `${r}: bottom bar`);
      await screenshot(page, r.replace(/\//g, '-'));
    }
    await page.evaluate(() => ApexNative.shell.go('you/connections/strava'));
    await back(page); assert.equal(await route(page), 'you/connections');
    await back(page); assert.equal(await route(page), 'you');
    await back(page); assert.equal(await route(page), 'ride');
    assert.deepEqual(page.errors, []);
    await page.context().close();
  }],
  ['you: edit FTP or weight in 2 taps, saved and kept ready to edit; the root fits one screen', async (browser) => {
    const page = await openPhone(browser);
    const c = { taps: 0 };
    await tap(page, '#avProfileBtn', c);
    assert.ok((await page.evaluate(() => document.documentElement.scrollHeight)) <= 852 * 1.5, 'You fits 1.5 screens');
    await tap(page, '#avYouProfile', c);
    assert.equal(c.taps, 2);
    assert.equal(await route(page), 'you/profile');
    const ftp = page.locator('#profInputFtp');
    assert.equal(await ftp.inputValue(), String(await page.evaluate(() => app.activeProfile.ftp)), 'the active rider is ready to edit');
    assert.ok((await ftp.boundingBox()).y + 44 <= 852, 'FTP field above the fold');
    await ftp.fill('263');
    await page.locator('#profInputWeight').fill('71');
    await page.locator('#btnSaveNewProfile').tap();
    assert.deepEqual(await page.evaluate(() => [app.activeProfile.ftp, app.activeProfile.weightKg]), [263, 71]);
    assert.equal(await route(page), 'you/profile');
    assert.equal(await ftp.inputValue(), '263', 'still editing the active rider after saving');
    assert.equal(await page.evaluate(() => document.getElementById('profileManagerModal').classList.contains('open')), false, 'the old profile modal stays shut');
    await page.context().close();
  }],
  ['you: connect Strava or Health Connect in 3 taps; links into Settings land on the new pages', async (browser) => {
    const page = await openPhone(browser);
    let c = { taps: 0 };
    await page.evaluate(() => { window.__stravaConnects = 0; app.connectStrava = async () => { window.__stravaConnects++; }; });
    await tap(page, '#avProfileBtn', c);
    await tap(page, '#avYou-connections', c);
    await page.locator('#avConnStravaConnect').waitFor();
    await tap(page, '#avConnStravaConnect', c);
    assert.equal(c.taps, 3);
    assert.equal(await route(page), 'you/connections/strava', 'without a broker, Connect opens explicit account setup');
    c = { taps: 0 };
    await tap(page, '.av-tabbar [data-av-tab="ride"]');
    await tap(page, '#avProfileBtn', c);
    await tap(page, '#avYou-connections', c);
    await page.locator('#avConnHcConnect').waitFor();
    await tap(page, '#avConnHcConnect', c);
    assert.equal(c.taps, 3);
    assert.equal(await route(page), 'you/connections/healthconnect');
    assert.equal(await page.evaluate(() => __nativeLog.hc.requests.length), 0, 'opening setup does not request the wrong permission');
    await tap(page, '[data-hc-request="recovery"]');
    await page.waitForFunction(() => __nativeLog.hc.requests.length === 1);
    for (const [sec, r] of [['rider', 'you/profile'], ['strava', 'you/connections/strava'], ['health', 'you/connections/icu'], ['ai', 'you/connections/ai'],
      ['files', 'you/data'], ['importfolder', 'you/data'], ['guide', 'you/help/guide'], ['about', 'you/help'], [undefined, 'you']]) {
      await page.evaluate((s) => app.openSettings(s), sec);
      assert.equal(await route(page), r, `openSettings(${sec})`);
      assert.equal(await page.evaluate(() => document.getElementById('settingsModal').classList.contains('open')), false);
    }
    await page.evaluate(() => app.openSettings('ai'));
    await tap(page, '#avAiBox > summary');
    assert.ok(await page.locator('#avAiBox #selectCoachProvider').isVisible());
    assert.ok(await page.locator('#avAiAdvanced #nativeAiKey-claude').isVisible(), 'keys open when none is saved');
    if (await page.evaluate(() => typeof app.settingsLabel === 'function')) {
      assert.equal(await page.evaluate(() => app.settingsLabel('ai')), 'You > Connections > AI coach', 'js/ messages name the You page');
      assert.equal(await page.evaluate(() => app.settingsLabel('health', 'Settings > Health')), 'You > Connections > intervals.icu');
      assert.match(await page.evaluate(() => app.settingsLabel('appleHealth')), /Health Connect or intervals\.icu in You > Connections/, 'no Apple Health on the phone');
    }
    await page.evaluate(() => app.openModal('profileManagerModal'));
    assert.equal(await route(page), 'you/profile');
    await page.context().close();
  }],
  ['you: Your data holds import, backup, folder, ride files and (Advanced) training load; App settings switch audio and the simulator', async (browser) => {
    const page = await openPhone(browser);
    await page.evaluate(() => ApexNative.shell.go('you/data'));
    for (const id of ['#avDataImportFiles', '#avDataImportHistory', '#avDataBackup', '#avDataFolder #nativeImportSettings', '#avDataFiles #nativeAutoFit']) {
      assert.ok(await page.locator(id).isVisible(), id);
    }
    assert.equal(await page.locator('#view-history #stravaSyncCard').count(), 0, 'training load left History');
    assert.equal(await page.locator('#avDataAdvanced #chkStrengthInFatigue').isVisible(), false, 'folded under Advanced');
    await tap(page, '#avDataAdvanced > summary');
    assert.ok(await page.locator('#avDataAdvanced #chkStrengthInFatigue').isVisible());
    await page.evaluate(() => { window.__clicked = []; for (const id of ['btnExportJsonHistory', 'btnImportHistory']) document.getElementById(id).addEventListener('click', (e) => { e.stopImmediatePropagation(); window.__clicked.push(id); }, true); });
    await tap(page, '#avDataBackup');
    await tap(page, '#avDataImportFiles');
    assert.deepEqual(await page.evaluate(() => window.__clicked), ['btnExportJsonHistory', 'btnImportHistory']);
    await page.evaluate(() => ApexNative.shell.go('you/app'));
    const muted = await page.evaluate(() => app.audio.muted);
    await tap(page, '#avAudioCues');
    assert.equal(await page.evaluate(() => app.audio.muted), !muted);
    assert.equal(await page.locator('#avAudioCues').getAttribute('aria-checked'), String(muted));
    await tap(page, '#avAppAdvanced > summary');
    const sim = await page.evaluate(() => app.simulator.enabled);
    await tap(page, '#avSimulator');
    assert.equal(await page.evaluate(() => app.simulator.enabled), !sim);
    await page.context().close();
  }],
  ['onboarding: a new install opens it full screen; steps save the profile, resume after a restart, never show again once done', async (browser) => {
    const page = await openPhone(browser, { demo: false, onboarding: true });
    await page.waitForFunction(() => ApexNative.shell.current.route === 'onboarding/profile');
    assert.equal(await page.locator('.av-tabbar').isVisible(), false, 'no bottom bar during onboarding');
    assert.equal(await page.locator('#firstRunHelp').isVisible(), false, 'the welcome card is replaced');
    assert.equal(await page.locator('#onbDemo').getAttribute('href'), '?apexDemo=1', 'Explore a demo on step 1');
    let s = await sweep(page);
    assert.deepEqual(s.small, []); assert.equal(s.overflowX, 0);
    await page.locator('#onbName').fill('Sam');
    await page.locator('#onbFtp').fill('240');
    await page.locator('#onbWeight').fill('68');
    await tap(page, '[data-onb="next"]');
    assert.equal(await route(page), 'onboarding/devices');
    assert.deepEqual(await page.evaluate(() => [app.activeProfile.name, app.activeProfile.ftp, app.activeProfile.weightKg, !!app.activeProfile.needsSetup]), ['Sam', 240, 68, false]);
    s = await sweep(page);
    assert.deepEqual(s.small, []);
    await tap(page, '#onbPairTrainer');
    await page.locator('.apex-ble-item', { hasText: 'KICKR CORE' }).tap();
    await page.waitForFunction(() => app.ble.isTrainerConnected(), null, { timeout: 15000 });
    await page.waitForFunction(() => !/^\s*$|Disconnected/.test(document.getElementById('onbState-trainer').textContent), null, { timeout: 5000 });
    await page.goto(`${ORIGIN}/index.html`); // cold start: no hash
    await page.waitForFunction(() => window.app && ApexNative.shell.current && ApexNative.shell.current.route === 'onboarding/devices', null, { timeout: 10000 });
    await tap(page, '[data-onb="skip"]');
    assert.equal(await route(page), 'onboarding/connect');
    assert.ok(await page.locator('#onbStrava').isVisible() && await page.locator('#onbImport').isVisible());
    await back(page);
    assert.equal(await route(page), 'onboarding/devices', 'back goes to the previous step');
    await tap(page, '[data-onb="next"]');
    await tap(page, '[data-onb="next"]');
    assert.equal(await route(page), 'ride');
    assert.ok(await page.locator('.av-tabbar').isVisible());
    await page.goto(`${ORIGIN}/index.html`); // cold start: no hash
    await page.waitForFunction(() => window.app && ApexNative.shell.current);
    await page.waitForTimeout(300);
    assert.equal(await route(page), 'ride', 'never again once completed');
    await page.context().close();
  }],
  ['onboarding: Skip setup ends it for good; the demo never shows it', async (browser) => {
    let page = await openPhone(browser, { demo: false, onboarding: true });
    await page.waitForFunction(() => ApexNative.shell.current.route === 'onboarding/profile');
    await tap(page, '[data-onb="skipall"]');
    assert.equal(await route(page), 'ride');
    await page.goto(`${ORIGIN}/index.html`); // cold start: no hash
    await page.waitForFunction(() => window.app && ApexNative.shell.current);
    await page.waitForTimeout(300);
    assert.equal(await route(page), 'ride', 'never again once skipped');
    await page.context().close();
    page = await openPhone(browser);
    await page.waitForTimeout(300);
    assert.equal(await route(page), 'ride', 'demo opens on Ride');
    await page.context().close();
  }]
];


// ------------------------------------------------------------------------------------------ ride parity --
// Everything the phone's one ride screen offers, and where. [feature, where, selector]: where is screen (ride/live),
// metrics (the Metrics sheet), controls (the Controls sheet), devices (the devices sheet) or details (the app's
// Devices panel, opened from Controls). The PC's Zen, Focus, Mini-HUD and all-metrics cockpit are not on the phone.
const RIDE_TILES = ['hr', 'cadence', 'p1s', 'p3s', 'p30s', 'avg', 'np', 'wkg', 'wbal', 'lr', 'hrDrift', 'if', 'tss', 'distance', 'speed', 'gear', 'intensity', 'erg', 'source', 'powermatch'];
const PARITY = [
  ['current power (smoothed)', 'screen', '#avRidePower'], ['tap power to change its averaging', 'screen', '#avPowerView'], ['target power and % FTP', 'screen', '#avRideTarget'],
  ['power vs target deviation', 'screen', '#avRideDev'], ['step countdown (pulses before a change)', 'screen', '#avRideCountdown'],
  ['step name and number', 'screen', '#avRideStep'], ['total elapsed', 'screen', '#avRideClock'], ['workout time left', 'screen', '#avRideRemain'], ['workout progress', 'screen', '#avRideProgress'],
  ['live graph (power, HR, cadence over the targets)', 'screen', '#avRideGraph'], ['graph zoom (tap the graph)', 'screen', '#avGraphZoomLabel'], ['up next', 'screen', '#avRideNext'],
  ['coach / pedalling insight', 'screen', '#avRideCoach'], ['End (stop & save)', 'screen', '#avRideEnd'], ['Start / Pause / Resume', 'screen', '#avRidePause'], ['Skip step', 'screen', '#avRideSkip'],
  ...RIDE_TILES.map((t) => [`tile: ${t}`, 'screen', `[data-av-item="tile:${t}"]`]),
  ['panel switches', 'metrics', '#avMetricsSheet [data-item="panel:graph"]'], ['graph line switches', 'metrics', '#avMetricsSheet [data-line="cadence"]'],
  ...RIDE_TILES.map((t) => [`tile switch: ${t}`, 'metrics', `#avMetricsSheet [data-item="tile:${t}"]`]), ['restore the default screen', 'metrics', '#avMetricsReset'],
  ['intensity ±1 / ±5', 'controls', '#avIntensityRow [data-av-press="btnBiasPlus1"]'], ['intensity reset', 'controls', '#avBiasReset'],
  ['ERG on / off', 'controls', '#avErgSwitch'], ['shorten / extend step', 'controls', '[data-av-press="btnExtendInterval"]'], ['stand 30 s', 'controls', '#avStand'],
  ['reset workout', 'controls', '#avResetWorkout'], ['power shown: now / 3 s / 5 s / 10 s', 'controls', '#avPowerViews [data-sec="10"]'],
  ['intensity buttons on the screen (switch)', 'controls', '#avQuickIntensitySwitch'], ['interval length buttons on the screen (switch)', 'controls', '#avQuickLengthSwitch'],
  ['ERG response', 'controls', '#avControlsSheet #ergResponse'], ['audio cues', 'controls', '#avAudioSwitch'], ['simulator', 'controls', '#avSimSwitch'],
  ['devices', 'controls', '#avControlsDevices'], ['rider profile', 'controls', '#avRider'], ['device details', 'controls', '#avDeviceDetails'],
  ['device list, state, connect', 'devices', '#avDevicesSheet'], ['pair a new device', 'devices', '#avPairDevice'],
  ['calibration (zero offset)', 'details', '#btnCalibratePedalsModal'], ['PowerMatch', 'details', '#chkEnablePowerMatch'],
  ['power / cadence source', 'details', '#devicePowerSource'], ['fan (KICKR HEADWIND)', 'details', '#fanModeSelect'],
  ['rename / replace / forget', 'details', '#deviceRename-trainer'], ['connect saved / pair / all Bluetooth', 'details', '#btnPairDeviceBroad']
];

async function openWhere(page, where) {
  await page.evaluate(() => { while (ApexNative.shell.sheets.length) ApexNative.shell.closeSheet(); const m = document.getElementById('hardwareModal'); if (m && !m.hidden) app.closeDevicesFocus(); });
  if (where !== 'devices') await page.evaluate(() => ApexNative.shell.go('ride/live'));
  if (where === 'devices') { await page.evaluate(() => ApexNative.shell.go('ride')); await tap(page, '#avDevicesChip'); }
  if (where === 'metrics') await tap(page, '#avRideMetrics');
  if (where === 'controls' || where === 'details') await tap(page, '#avRideControls');
  if (where === 'details') { await page.locator('#avDeviceDetails').scrollIntoViewIfNeeded(); await tap(page, '#avDeviceDetails'); await page.evaluate(() => document.querySelectorAll('#hardwareModal details').forEach((d) => { d.open = true; })); }
}

/** Switches every panel, tile and graph line of the ride screen on. */
const allMetricsOn = (page) => page.evaluate(() => { const r = ApexNative.rideTab.ride, l = r.layout(); l.items.forEach((x) => { x.on = true; }); Object.keys(l.lines).forEach((k) => { l.lines[k] = true; }); r.saveLayout(l); r.applyLayout(); });

FLOWS.push(['ride parity: every ride feature is on the one ride screen, its Metrics sheet, Controls or Devices (all metrics on)', async (browser) => {
  const page = await openPhone(browser);
  await allMetricsOn(page);
  await tap(page, '#avStartRide');
  await page.waitForTimeout(1200);
  assert.equal(await page.locator('[data-av-item="tile:gear"]').isVisible(), false, 'no gear tile on a trainer without gears');
  await page.evaluate(() => app.handleBleTelemetry({ type: 'gear', gear: { front: 2, rear: 7, fronts: 2, rears: 12 } }));
  await page.waitForTimeout(1300);
  assert.match(await page.locator('[data-av-item="tile:gear"]').innerText(), /gear\s*2-7/i);
  const missing = [];
  let at = '';
  for (const [feature, where, sel] of PARITY) {
    if (where !== at) { await openWhere(page, where); at = where; }
    const loc = page.locator(sel).first();
    // The Devices panel is the app's own, unchanged: a device's card shows once a device of that kind is saved.
    const ok = where === 'details' ? (await loc.count()) > 0 && (await page.locator('#hardwareModal').isVisible()) : (await loc.count()) > 0 && (await loc.isVisible());
    if (!ok) missing.push(`${feature} (${where}: ${sel})`);
  }
  assert.deepEqual(missing, [], 'features missing from the ride screen');
  assert.deepEqual(page.errors, []);
  await page.context().close();
}]);

FLOWS.push(['ride: taps from launch (start 1, devices sheet 1, last ride 2), no sideways scroll, 44 px targets, Today ≤ 1.5 screens', async (browser) => {
  let page = await openPhone(browser);
  const c = { taps: 0 };
  assert.ok((await page.evaluate(() => document.documentElement.scrollHeight)) <= 852 * 1.5 + 80, 'Today fits 1.5 screens');
  let sw = await sweep(page);
  assert.deepEqual(sw.small, [], 'small targets on Today'); assert.ok(sw.overflowX <= 0, 'Today scrolls sideways');
  await tap(page, '#avDevicesChip', c);
  assert.equal(c.taps, 1); assert.ok(await page.locator('#avDevicesSheet').isVisible());
  sw = await sweep(page); assert.deepEqual(sw.small, [], 'small targets on the devices sheet');
  await back(page);
  c.taps = 0; await tap(page, '#avLastRide', c); assert.equal(c.taps, 1); // Today shows the last ride: 1 tap (budget 2)
  assert.match(await route(page), /^history\//);
  await page.context().close();
  page = await openPhone(browser);
  c.taps = 0; await tap(page, '#avStartRide', c);
  assert.equal(c.taps, 1); assert.equal(await route(page), 'ride/live');
  await page.waitForFunction(() => app.isPlaying);
  assert.equal(await page.locator('.av-tabbar').isVisible(), false, 'no tab bar while riding');
  await page.waitForTimeout(300);
  sw = await sweep(page);
  assert.deepEqual(sw.small, [], 'small targets on the ride screen'); assert.ok(sw.overflowX <= 0, `the ride screen scrolls sideways (${sw.overflowX})`);
  assert.ok((await page.evaluate(() => document.documentElement.scrollHeight)) <= 852, 'the default ride screen fits without scrolling');
  await page.evaluate(() => app.handleBleTelemetry({ type: 'gear', gear: { front: 2, rear: 12, fronts: 2, rears: 12 } }));
  await page.waitForTimeout(1200);
  assert.ok(await page.locator('[data-av-item="tile:gear"]').isVisible(), 'the gear shows as soon as the bike reports it');
  assert.ok((await page.evaluate(() => document.documentElement.scrollHeight)) <= 852, 'and the screen still fits');
  await screenshot(page, 'ride-live');
  // A tap on the power number steps its averaging; intensity and interval-length buttons can sit on the screen and it still fits.
  const views = [];
  for (let k = 0; k < 4; k++) { await tap(page, '#avRidePower'); views.push(await page.locator('#avPowerView').innerText()); }
  assert.deepEqual(views, ['5 s avg', '10 s avg', 'Now', '3 s avg'], 'tap power: 3 s > 5 s > 10 s > now > 3 s');
  assert.equal(await page.locator('.av-quick').first().isVisible(), false, 'no control buttons on the screen by default');
  await tap(page, '#avRideControls'); await tap(page, '#avQuickIntensitySwitch'); await tap(page, '#avQuickLengthSwitch');
  await page.evaluate(() => ApexNative.shell.closeSheet()); await page.waitForTimeout(400);
  const was = await page.evaluate(() => [app.ergBiasMultiplier, app.intervalSecondsRemaining]);
  await tap(page, '[data-av-quick="btnBiasPlus5"]'); await tap(page, '[data-av-quick="btnExtendInterval"]');
  const now = await page.evaluate(() => [app.ergBiasMultiplier, app.intervalSecondsRemaining]);
  assert.equal(now[0], 1.05, '+5% on the screen'); assert.ok(now[1] >= was[1] + 28, '+30 s on the screen');
  await tap(page, '[data-av-quick="btnBiasMinus5"]'); await tap(page, '[data-av-quick="btnShortenInterval"]');
  sw = await sweep(page);
  assert.deepEqual(sw.small, [], 'small targets with the control buttons on'); assert.ok(sw.overflowX <= 0);
  assert.ok((await page.evaluate(() => document.documentElement.scrollHeight)) <= 852, 'the ride screen with both control rows fits without scrolling');
  await tap(page, '#avRideControls'); await tap(page, '#avQuickIntensitySwitch'); await tap(page, '#avQuickLengthSwitch');
  await page.evaluate(() => ApexNative.shell.closeSheet()); await page.waitForTimeout(400);
  await allMetricsOn(page);
  await page.waitForTimeout(300);
  sw = await sweep(page);
  assert.deepEqual(sw.small, [], 'small targets with every metric on'); assert.ok(sw.overflowX <= 0, 'every metric on scrolls sideways');
  const ctrl = await page.locator('.av-ride-ctrl').boundingBox();
  assert.ok(ctrl.y + ctrl.height <= 852 + 1, 'End / Pause / Next stay on screen with every metric on');
  await tap(page, '#avRideMetrics');
  sw = await sweep(page); assert.deepEqual(sw.small, [], 'small targets on Metrics'); assert.ok(sw.overflowX <= 0);
  await back(page);
  await tap(page, '#avRideControls');
  sw = await sweep(page); assert.deepEqual(sw.small, [], 'small targets on Controls'); assert.ok(sw.overflowX <= 0);
  await page.context().close();
}]);

FLOWS.push(['ride: the default screen fits every phone under its system bars, upright or on its side; nothing under the controls', async (browser) => {
  await Promise.all([[393, 852, 44, 24], [360, 640, 24, 48], [430, 932, 54, 24], [852, 393, 0, 20]].map(async ([width, height, top, bottom]) => {
    const page = await openPhone(browser), at = `${width} x ${height}`;
    await page.setViewportSize({ width, height });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top, topMax: top, bottom, bottomMax: bottom } });
    await page.evaluate(() => document.getElementById('avStartRide').click());
    await page.waitForFunction(() => app.isPlaying && document.getElementById('avRide').dataset.fit);
    // With the gear tile, the fullest the default screen gets.
    await page.evaluate(() => app.handleBleTelemetry({ type: 'gear', gear: { front: 2, rear: 12, fronts: 2, rears: 12 } }));
    await page.waitForSelector('[data-av-item="tile:gear"]:not([hidden])');
    await page.waitForTimeout(600);
    await screenshot(page, `ride-gear-${width}`);
    // The words in the sun stay in the sun.
    const spill = await page.evaluate(() => {
      const sun = document.querySelector('.av-power-sun').getBoundingClientRect(), cx = sun.left + sun.width / 2, cy = sun.top + sun.height / 2, unit = document.getElementById('avRideUnit').getBoundingClientRect();
      return Math.max(...[unit.left, unit.right].map((x) => Math.hypot(x - cx, unit.bottom - 2 - cy))) - sun.width / 2;
    });
    assert.ok(spill <= 0, `${at}: the power zone runs ${Math.round(spill)} px out of its circle`);
    const m = await page.evaluate(() => {
      const box = (n) => n.getBoundingClientRect(), shown = (n) => n.getClientRects().length;
      return { over: document.documentElement.scrollHeight - innerHeight, top: Math.min(...[...document.querySelectorAll('.av-ride-top > *')].map((n) => box(n).top)),
        gap: box(document.querySelector('.av-ride-ctrl .btn')).top - Math.max(...[...document.querySelectorAll('.av-ride-grid > *')].filter(shown).map((n) => box(n).bottom)),
        low: innerHeight - box(document.querySelector('.av-ride-ctrl .btn')).bottom };
    });
    assert.ok(m.over <= 0, `${at}: no scrolling (${m.over})`); assert.ok(m.gap >= 0, `${at}: the controls cover nothing (${m.gap})`);
    assert.ok(m.top >= top && m.low >= bottom, `${at}: clear of the system bars`);
    assert.deepEqual(page.errors, []);
    await page.context().close();
  }));
}]);

FLOWS.push(['ride: back asks before ending, End saves and returns to Today', async (browser) => {
  const page = await openPhone(browser);
  await tap(page, '#avStartRide');
  await page.waitForFunction(() => app.totalElapsedSeconds >= 2, null, { timeout: 15000 });
  await back(page);
  assert.ok(await page.locator('#avEndConfirm').isVisible(), 'back mid-ride asks first');
  await tap(page, '#avEndCancel');
  assert.equal(await route(page), 'ride/live'); assert.ok(await page.evaluate(() => app.isPlaying));
  const before = await page.evaluate(() => app.completedWorkouts.length);
  await tap(page, '#avRideEnd'); await tap(page, '#avEndConfirm');
  await page.waitForFunction((n) => app.completedWorkouts.length === n + 1, before);
  assert.match(await route(page), /^ride\/summary\//, 'End opens the ride summary');
  assert.equal(await page.locator('#rideSummaryModal.open').count(), 0, 'not the desktop dialog');
  await tap(page, '#avSummaryDone');
  assert.equal(await route(page), 'ride');
  await page.context().close();
}]);

FLOWS.push(['ride summary: KPIs and graph, rename saves to history, Strava send, Full analysis, Discard asks then removes; 44 px, no sideways scroll', async (browser) => {
  const page = await openPhone(browser);
  await tap(page, '#avStartRide');
  await page.waitForFunction(() => app.totalElapsedSeconds >= 3, null, { timeout: 15000 });
  await tap(page, '#avRideEnd'); await tap(page, '#avEndConfirm');
  await page.waitForFunction(() => /^ride\/summary\//.test(ApexNative.shell.current.route));
  const id = await page.evaluate(() => ApexNative.shell.current.params.rideId);
  assert.ok(await page.locator('#avSummaryGraph').isVisible());
  await page.waitForFunction(() => { const c = document.getElementById('avSummaryGraph'); return c.width && c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((v, i) => i % 4 === 3 && v); }, null, { timeout: 3000 });
  assert.equal(await page.locator('.av-kpi').count(), 6);
  assert.ok(await page.locator('#avSummarySync').isVisible(), 'sync rows');
  const sw = await sweep(page); assert.deepEqual(sw.small, [], 'small targets on the summary'); assert.ok(sw.overflowX <= 0);
  await screenshot(page, 'summary');
  await page.locator('#avSummaryName').fill('Morning spin');
  await page.locator('#avSummaryName').blur();
  assert.equal(await page.evaluate((id) => app.completedWorkouts.find((r) => r.id === id).title, id), 'Morning spin');
  await tap(page, '#avSummaryAnalysis');
  assert.equal(await route(page), 'history/' + id);
  await page.evaluate((id) => { app.closeModal('rideSummaryModal'); ApexNative.shell.go('ride/summary/' + id); }, id);
  // Cancelling Discard keeps the ride and the summary.
  page.once('dialog', (d) => d.dismiss());
  await tap(page, '#avSummaryDiscard');
  await page.waitForTimeout(300);
  assert.ok(await page.evaluate((id) => app.completedWorkouts.some((r) => r.id === id), id), 'ride kept');
  assert.equal(await route(page), 'ride/summary/' + id);
  page.once('dialog', (d) => d.accept());
  await tap(page, '#avSummaryDiscard');
  await page.waitForFunction((id) => !app.completedWorkouts.some((r) => r.id === id), id);
  assert.equal(await route(page), 'ride');
  await page.context().close();
}]);

FLOWS.push(['ride summary: ramp-test result, FTP suggestion (Accept updates FTP), "completed & autosaved" after a natural end', async (browser) => {
  const page = await openPhone(browser);
  await tap(page, '#avStartRide');
  await page.waitForFunction(() => app.totalElapsedSeconds >= 6, null, { timeout: 20000 });
  await page.evaluate(() => app.finishWorkout(true, { fanfare: false })); // the workout's natural end
  await page.waitForFunction(() => /^ride\/summary\//.test(ApexNative.shell.current.route));
  assert.match(await page.locator('#avSummaryEyebrow').textContent(), /completed & autosaved/i);
  const ftp = await page.evaluate(() => app.activeProfile.ftp);
  await page.evaluate((ftp) => {
    const ride = app.completedWorkouts.find((r) => r.id === ApexNative.shell.current.params.rideId);
    ride.rampTest = { message: 'Ramp test complete: FTP estimate 214 W.' };
    const real = app.ftpSuggestionFor.bind(app);
    app.ftpSuggestionFor = (r) => (r === ride && app.activeProfile.ftp < ftp + 10 ? { ftp: ftp + 10, gain: 10, method: 'Ramp test', basis: 'one ride' } : real(r));
    ApexNative.shell.go(ApexNative.shell.current.route); // render the summary again
  }, ftp);
  assert.match(await page.locator('#avRampResult').textContent(), /FTP estimate 214 W/);
  assert.ok(await page.locator('#avSummaryInsight [data-ftp="accept"]').isVisible(), 'FTP suggestion shown');
  const sw = await sweep(page); assert.deepEqual(sw.small, [], 'small targets with the insight'); assert.ok(sw.overflowX <= 0);
  await tap(page, '#avSummaryInsight [data-ftp="accept"]');
  assert.equal(await page.evaluate(() => app.activeProfile.ftp), ftp + 10, 'Accept updates FTP');
  await page.waitForTimeout(100);
  assert.equal(await page.locator('#avSummaryInsight [data-ftp="accept"]').count(), 0, 'the suggestion is gone');
  await page.context().close();
}]);

FLOWS.push(['ride polish: HR-only hero and banner without a power source; deviation bar; step-change flash; trainer power when the pedals drop; HR drift tile', async (browser) => {
  const page = await openPhone(browser);
  await tap(page, '#avStartRide');
  await page.waitForFunction(() => app.totalElapsedSeconds >= 2, null, { timeout: 15000 });
  assert.ok(await page.locator('#avDevBar').isVisible(), 'deviation bar while riding to a target');
  // No power source: simulator off, no fresh pedal or trainer reading, heart rate present.
  await page.evaluate(() => { app.simulator.enabled = false; app.devicePowerFresh = () => ({ pedals: false, trainer: false }); document.getElementById('valHeartRate').textContent = '142'; });
  await page.waitForTimeout(400);
  assert.ok(await page.locator('#avRide.av-hr-only').count(), 'HR-only mode');
  assert.equal(await page.locator('#avRidePower').textContent(), '142');
  assert.ok(await page.locator('#avHrZones').isVisible());
  assert.ok(await page.locator('#avNoPowerBanner').isVisible(), 'no power source banner');
  assert.equal(await page.locator('#avDevBar').isVisible(), false);
  await tap(page, '#avNoPowerBanner');
  assert.ok(await page.locator('#avDevicesSheet').isVisible(), 'the banner opens the devices sheet');
  await back(page);
  // Pedals reconnecting while the trainer is connected: offer the trainer's power, which sets the source and resumes.
  await page.evaluate(() => {
    const diag = app.ble.getDiagnostics.bind(app.ble), conn = app.ble.isConnected.bind(app.ble);
    app.ble.getDiagnostics = (k) => (k === 'pedals' ? { ...diag(k), state: 'reconnecting' } : diag(k));
    app.ble.isConnected = (k) => (k === 'trainer' ? true : conn(k));
    document.getElementById('btnPlayPause').click(); // paused by the drop
  });
  await page.waitForTimeout(400);
  assert.ok(await page.locator('#avUseTrainerPower').isVisible());
  assert.equal((await page.locator('#avUseTrainerPower').textContent()).trim(), 'Use trainer power and resume', 'paused wording');
  await tap(page, '#avUseTrainerPower');
  assert.equal(await page.evaluate(() => app.powerSourcePreference), 'trainer');
  assert.ok(await page.evaluate(() => app.isPlaying), 'resumed');
  // Step change: the screen flashes.
  await page.evaluate(() => document.getElementById('btnSkipInterval').click());
  await page.waitForFunction(() => document.getElementById('avRide').classList.contains('av-flash'));
  // HR drift tile reads js/velo-insight.js.
  assert.equal(await page.evaluate(() => ApexNative.rideTab.ride.hrDrift()), 'after 20 min');
  await page.context().close();
}]);

FLOWS.push(['ride: one screen only - Controls offers no other view (Detailed, Zen, Focus, Mini-HUD); the retired all-metrics link opens Today', async (browser) => {
  const page = await openPhone(browser);
  await tap(page, '#avStartRide');
  await page.waitForFunction(() => app.isPlaying);
  await tap(page, '#avRideControls');
  for (const id of ['#avToggleFull', '#avZen', '#avFocusSwitch', '#avCustomise', '#avPip']) assert.equal(await page.locator(id).count(), 0, `${id} is gone`);
  await back(page);
  await page.evaluate(() => ApexNative.shell.go('ride/cockpit'));
  assert.equal(await route(page), 'ride');
  assert.equal(await page.locator('#view-cockpit').isVisible(), false, 'the PC cockpit is not shown');
  await tap(page, '#avStartRide'); // "Return to ride"
  assert.equal(await route(page), 'ride/live'); assert.ok(await page.evaluate(() => app.isPlaying), 'the ride went on');
  await page.context().close();
}]);

FLOWS.push(['ride graph: drawn from the ride; a tap steps the zoom (whole ride, 10 min, 3 min, 1 min), saved for the rider, and never moves the workout; Next interval takes two taps', async (browser) => {
  let page = await openPhone(browser, { demo: false }); // the demo keeps its storage in memory
  await tap(page, '#avStartRide');
  await page.waitForFunction(() => app.totalElapsedSeconds >= 2, null, { timeout: 15000 });
  await page.evaluate(() => { for (let k = 0; k < 400; k++) app.tick1Hz(); }); // some minutes of riding, into the second step
  await tap(page, '#avRidePause');
  await page.waitForTimeout(600);
  const picture = () => page.evaluate(() => { const c = document.getElementById('avRideGraph'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let ink = 0, sum = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) { ink++; sum = (sum + d[i - 3] * 3 + d[i - 2] * 5 + d[i - 1] * 7 + i) % 1000003; } return { ink, sum }; });
  const all = await picture();
  assert.ok(all.ink > 2000, 'the graph is drawn');
  const state = () => page.evaluate(() => ({ step: app.intervalIndex, left: app.intervalSecondsRemaining, elapsed: app.totalElapsedSeconds, playing: app.isPlaying }));
  const before = await state();
  assert.ok(before.step >= 1, 'riding the second step');
  assert.equal(await page.locator('#avRide #intervalCanvas').count(), 0, 'the tap-to-jump workout profile is not on the ride screen');
  assert.equal(await page.locator('.av-zoom, #avGraphZoom [data-zoom]').count(), 0, 'no separate zoom bar');
  // Taps anywhere on the graph step the zoom, whole ride > 10 min > 3 min > 1 min > whole ride, and nothing else.
  const zoom = () => page.evaluate(() => ApexNative.rideTab.ride.layout().zoom);
  assert.equal(await zoom(), 'all');
  assert.match(await page.locator('#avGraphZoomLabel').textContent(), /Whole ride/);
  const box = await page.locator('#avRideGraph').boundingBox();
  const seen = [];
  for (const [fx, fy] of [[0.04, 0.2], [0.5, 0.8], [0.95, 0.5], [0.3, 0.5], [0.7, 0.3]]) {
    await page.touchscreen.tap(box.x + box.width * fx, box.y + box.height * fy);
    seen.push(await zoom());
    assert.deepEqual(await state(), before, 'a tap on the graph does not seek, skip, pause or resume');
  }
  assert.deepEqual(seen, ['10m', '3m', '1m', 'all', '10m']);
  await tap(page, '#avGraphZoom'); await tap(page, '#avGraphZoom'); // 3 min, 1 min
  await page.waitForTimeout(400);
  assert.match(await page.locator('#avGraphZoomLabel').textContent(), /^1 min/);
  const zoomed = await picture();
  assert.ok(zoomed.ink > 2000 && zoomed.sum !== all.sum, 'zooming in redraws the graph');
  await tap(page, '#avGraphZoom'); await tap(page, '#avGraphZoom'); await tap(page, '#avGraphZoom'); // whole ride, 10 min, 3 min
  assert.equal(await zoom(), '3m');
  // Next interval: one tap only arms it, a second one skips; left alone it disarms.
  await tap(page, '#avRideSkip');
  assert.match(await page.locator('#avRideSkip').textContent(), /Tap again to skip/);
  assert.deepEqual(await state(), before, 'one tap does not skip');
  await page.waitForTimeout(3300);
  assert.match(await page.locator('#avRideSkip').textContent(), /Next interval/, 'disarmed after 3 s');
  await tap(page, '#avRideSkip'); await tap(page, '#avRideSkip');
  assert.equal((await state()).step, before.step + 1, 'two taps skip one step');
  assert.match(await page.locator('#avRideSkip').textContent(), /Next interval/);
  const sw = await sweep(page); assert.deepEqual(sw.small, [], 'small targets with the zoom buttons'); assert.ok(sw.overflowX <= 0);
  await screenshot(page, 'ride-graph-zoom');
  await page.reload();
  await page.waitForFunction(() => window.app && ApexNative.shell.current);
  assert.equal(await page.evaluate(() => ApexNative.rideTab.ride.layout().zoom), '3m', 'zoom kept after a restart');
  assert.equal(await page.evaluate(() => ApexNative.rideTab.ride.layouts.get('someone-else').zoom), 'all', 'per rider');
  await page.context().close();
}]);

FLOWS.push(['ride metrics: one tap shows or hides a tile, a panel or a graph line; saved per rider, kept after a restart; restore defaults; an earlier layout keeps its tiles', async (browser) => {
  let page = await openPhone(browser, { demo: false }); // the demo keeps its storage in memory
  await tap(page, '#avStartRide');
  const shown = async (item) => !(await page.locator(`#avRide [data-av-item="${item}"]`).isHidden());
  assert.deepEqual([await shown('panel:graph'), await shown('panel:next'), await shown('tile:hr'), await shown('tile:cadence'), await shown('tile:np'), await shown('panel:coach')], [true, true, true, true, false, false], 'the default screen');
  await tap(page, '#avRideMetrics');
  await tap(page, '#avMetricsSheet [data-item="tile:np"]');
  assert.equal(await page.locator('#avMetricsSheet [data-item="tile:np"]').getAttribute('aria-checked'), 'true');
  assert.ok(await shown('tile:np'), 'NP shows at once');
  assert.ok(await page.locator('#avMetricsSheet').isVisible(), 'the sheet stays open for the next switch');
  await tap(page, '#avMetricsSheet [data-item="tile:hr"]');
  assert.equal(await shown('tile:hr'), false, 'heart rate switched off');
  await tap(page, '#avMetricsSheet [data-item="panel:graph"]');
  assert.equal(await shown('panel:graph'), false, 'graph switched off');
  await tap(page, '#avMetricsSheet [data-line="cadence"]');
  assert.equal(await page.locator('#avMetricsSheet [data-line="cadence"]').getAttribute('aria-checked'), 'true');
  assert.match(await page.locator('#avMetricsSheet [data-item="tile:cadence"] .av-mchip-val').textContent(), /rpm|--/, 'switches show their live value');
  await page.reload();
  await page.waitForFunction(() => window.app && ApexNative.shell.current);
  const on = (l, id) => l.items.find((x) => x.id === id).on;
  let l = await page.evaluate(() => ApexNative.rideTab.ride.layout());
  assert.deepEqual([on(l, 'tile:np'), on(l, 'tile:hr'), on(l, 'panel:graph'), l.lines.cadence], [true, false, false, true], 'kept after a restart');
  const other = await page.evaluate(() => ApexNative.rideTab.ride.layouts.get('someone-else'));
  assert.deepEqual([on(other, 'tile:np'), on(other, 'tile:hr'), on(other, 'panel:graph'), other.lines.cadence], [false, true, true, false], 'per rider');
  await page.evaluate(() => ApexNative.shell.go('ride/live'));
  await tap(page, '#avRideMetrics');
  await page.locator('#avMetricsReset').scrollIntoViewIfNeeded(); await tap(page, '#avMetricsReset');
  assert.deepEqual([await shown('panel:graph'), await shown('tile:hr'), await shown('tile:np')], [true, true, false], 'Restore is the default screen');
  assert.equal(await page.locator('#avMetricsSheet [data-item="tile:np"]').getAttribute('aria-checked'), 'false');
  // More tiles: three to a row, and a tighter hero.
  await back(page);
  await allMetricsOn(page);
  assert.equal(await page.locator('#avRide').getAttribute('data-cols'), '3');
  assert.equal(await page.locator('#avRide').getAttribute('data-density'), 'packed');
  // A layout saved by the earlier two-view screen: its tiles stay, its workout profile becomes the live graph.
  l = await page.evaluate(() => {
    localStorage.setItem('apex_ride_layout_v1', JSON.stringify({ [app.activeProfileId]: {
      simple: [{ id: 'panel:hero', on: true }, { id: 'panel:profile', on: true }, { id: 'panel:next', on: false }, { id: 'tile:tss', on: true }, { id: 'tile:power', on: true }, { id: 'tile:hr', on: false }],
      full: [{ id: 'rideGraph', on: true }], lines: { power: true, target: true, cadence: true, hr: false }
    } }));
    ApexNative.rideTab.ride.applyLayout();
    return ApexNative.rideTab.ride.layout();
  });
  assert.deepEqual(l.items.filter((x) => x.on).map((x) => x.id), ['panel:graph', 'tile:tss', 'tile:gear'], 'earlier layout carried over, with the newer gear tile');
  assert.deepEqual([l.lines.hr, l.lines.cadence, l.zoom], [false, true, 'all']);
  assert.deepEqual([await shown('panel:graph'), await shown('panel:next'), await shown('tile:tss'), await shown('tile:hr')], [true, false, true, false]);
  await page.context().close();
}]);


// ------------------------------------------------------------------------------------------ train parity --
// Every feature of the Workouts, Calendar and AI Coach views (questions, workouts and plans now share one chat),
// and where the Train tab has it. [feature, route, selector, setup?]: setup runs on the route before the check.
const sheetOf = (id) => async (page) => { await page.evaluate((id) => ApexNative.trainTab.openWorkout(id), id); };
/** Ticks `intent` in the coach chat and opens its options. */
const trayOf = (intent) => async (page) => { await page.evaluate((i) => { app.setCoachIntent(i); app.toggleCoachOptions(true); }, intent); };
const TRAIN_PARITY = [
  ['week strip with planned and ridden days', 'train/plan', '.av-week-strip [data-av-day]'],
  ['the day\'s session: find a workout', 'train/plan', '#avPlanAskCoach'],
  ['training block: build (or re-plan, delete), open', 'train/plan', '#planWelcomeCard [data-coach-open="plan"]'],
  ['calendar', 'train/plan', '#avOpenCalendar'],
  ['today without a plan: the coach picks a workout', 'train/plan', '#avPlanCoach'],
  ['workouts to pick from, and the whole library', 'train/plan', '#avTopWorkouts'],
  ['a workout to pick from', 'train/plan', '.av-picks [data-av-pick]'],
  ['my training: from the week', 'train/plan', '#avMyTraining'],
  ['my training: set up the plan', 'train/my', '#view-training #trForm [type="submit"]'],
  ['library list (name, duration, TSS)', 'train/workouts', '#avWorkoutList [data-av-workout]'],
  ...['all', 'endurance', 'sweetspot', 'threshold', 'vo2', 'hardstart', 'custom', 'assessment'].map((c) => [`filter: ${c}`, 'train/workouts', `[data-av-cat="${c}"]`]),
  ['search', 'train/workouts', '#avWorkoutSearch'],
  ['show the whole library', 'train/workouts', '#avWorkoutsAll'],
  ['workout sheet: profile, ride it', 'train/workouts', '#avWorkoutSheet #avWorkoutRide', sheetOf('carson')],
  ['workout sheet: fine-tune', 'train/workouts', '#avWorkoutSheet #avWorkoutEdit', sheetOf('carson')],
  ['ramp test (Tests)', 'train/workouts', '#avWorkoutList [data-av-workout]', async (page) => { await tap(page, '[data-av-cat="assessment"]'); }],
  ['custom interval builder: steps table', 'train/builder', '#customIntervalTableBody tr'],
  ['custom interval builder: add step', 'train/builder', '#btnAddIntervalRow'],
  ['save as preset (saved workouts)', 'train/builder', '#btnSaveCustomAsPreset'],
  ['ride the fine-tuned workout', 'train/builder', '#avBuilderRide'],
  ['coach chat: what to do (ask, workout, plan)', 'train/coach', '#coachIntents [data-intent="plan"]'],
  ['coach chat: message box and send', 'train/coach', '#askInput'],
  ['coach chat: thread (examples, history)', 'train/coach', '#askThread'],
  ['coach chat: AI engine (in the options)', 'train/coach', '#coachTray #btnAskEngine', trayOf('chat')],
  ['plan: form, fitness, fatigue, readiness (what the coach sees)', 'train/plan', '#coachReadinessChip'],
  ['plan: training terms explained', 'train/plan', '#coachSide [data-training-guide]'],
  ['ask: period', 'train/coach', '#askPeriodPills .ask-period', trayOf('chat')],
  ['ask: what the AI sees', 'train/coach', '#askDataPeek > summary', trayOf('chat')],
  ['workout: goal', 'train/coach', '#aiCoachGoalPills [data-goal="vo2"]', trayOf('workout')],
  ['workout: time available', 'train/coach', '#selectAiCoachDuration + .chip-select', trayOf('workout')],
  ['workout: focus, look-back', 'train/coach', '#selectAiCoachFocus', trayOf('workout')],
  ['lift: start from', 'train/coach', '#selectLiftBase', trayOf('lift')],
  ['lift: your own plan', 'train/coach', '#coachTray .coach-pane:not([hidden]) details:has(#inputCoachOwnPlan) > summary', trayOf('lift')],
  ['plan: weeks', 'train/coach', '#selectBlockWeeks + .chip-select', trayOf('plan')],
  ['plan: days, long day, start', 'train/coach', '#blockDays [data-dow="5"]', trayOf('plan')],
  ['plan: hours per week', 'train/coach', '#inputBlockHours', trayOf('plan')],
  ['plan: the block (or how to build one)', 'train/plan', '#planWelcomeCard'],
  ['plan: what the coach reads', 'train/plan', '#aiCoachInsights', async (page) => { await tap(page, '#avNumbers'); }],
  ['calendar: week / month / year / all time', 'train/calendar', '#calPresetPills [data-preset="ytd"]'],
  ['calendar: prev / next / current', 'train/calendar', '#btnCalNextWeek'],
  ['calendar: load rollup', 'train/calendar', '#calWeeklyTss'],
  ['calendar: days', 'train/calendar', '#calendarContentArea > *']
];

FLOWS.push(['train parity: every Workouts, Calendar and AI Coach feature (questions, workouts, plans) is reachable from the Train tab', async (browser) => {
  const page = await openPhone(browser);
  const missing = [];
  for (const [feature, r, sel, setup] of TRAIN_PARITY) {
    await page.evaluate((r) => { while (ApexNative.shell.sheets.length) ApexNative.shell.closeSheet(); ApexNative.shell.go(r); }, r);
    if (setup) await setup(page);
    const loc = page.locator(sel).first();
    if (!((await loc.count()) > 0 && (await loc.isVisible()))) missing.push(`${feature} (${r}: ${sel})`);
  }
  assert.deepEqual(missing, [], 'features missing from the Train tab');
  // The recovery strip and rollup are the calendar's own (they show with recovery data); they stay in the hosted view.
  await page.evaluate(() => ApexNative.shell.go('train/calendar'));
  assert.equal(await page.locator('#view-calendar #calRecoveryRollup').count(), 1);
  for (const p of ['1month', 'ytd', '1week']) { await tap(page, `#calPresetPills [data-preset="${p}"]`); assert.ok(await page.locator('#calendarContentArea > *').first().isVisible(), p); }
  assert.deepEqual(page.errors, []);
  await page.context().close();
}]);

FLOWS.push(['train: taps from launch (library workout 4 → ride screen, coach chat 1), the home ≤ 1.5 screens, no sideways scroll, 44 px targets', async (browser) => {
  let page = await openPhone(browser);
  const c = { taps: 0 };
  await tap(page, '.av-tabbar [data-av-tab="train"]', c);
  assert.equal(await route(page), 'train/plan', 'Train opens on the week');
  await tap(page, '#avTopWorkouts', c);
  await tap(page, '#avWorkoutList [data-av-workout]:nth-child(3)', c);
  const id = await page.evaluate(() => document.querySelector('#avWorkoutList [data-av-workout]:nth-child(3)').dataset.avWorkout);
  await tap(page, '#avWorkoutRide', c);
  assert.equal(c.taps, 4, 'pick and start a library workout');
  assert.equal(await route(page), 'ride/live');
  await page.waitForFunction(() => app.isPlaying);
  assert.equal(await page.evaluate(() => app.currentWorkout.id), id);
  await page.context().close();
  page = await openPhone(browser);
  c.taps = 0;
  await tap(page, '.av-tabbar [data-av-tab="coach"]', c);
  assert.equal(c.taps, 1); assert.equal(await route(page), 'train/coach');
  assert.equal(await page.locator('.av-subnav').isVisible(), false, 'no segmented control');
  const box = await page.locator('#askInput').boundingBox();
  assert.ok(box && box.y + box.height <= 852 - 76, 'message box above the fold and the tab bar');
  for (const r of ['train/coach', 'train/plan', 'train/workouts', 'train/calendar', 'train/builder']) {
    await page.evaluate((r) => ApexNative.shell.go(r), r);
    await page.waitForTimeout(300);
    const sw = await sweep(page, { ignore: '.sr-only' });
    assert.deepEqual(sw.small, [], `small targets on ${r}`); assert.ok(sw.overflowX <= 0, `${r} scrolls sideways (${sw.overflowX})`);
    assert.ok(await page.locator('.av-tabbar').isVisible(), `bottom bar on ${r}`);
    if (r === 'train/coach') assert.ok((await page.evaluate(() => document.documentElement.scrollHeight)) <= 852 * 1.5 + 80, `${r} fits 1.5 screens`);
    if (r === 'train/workouts') assert.ok(await page.locator('.av-workout-card svg.av-workout-profile').first().isVisible(), 'workout browsing uses visual cards');
    await screenshot(page, r.replace('/', '-'));
  }
  // The chat keeps its send button above the fold, and each tick's options are all 44 px targets.
  await page.evaluate(() => ApexNative.shell.go('train/coach'));
  assert.ok(await page.locator('#btnAskSend').isVisible());
  for (const intent of ['chat', 'workout', 'plan']) {
    await page.evaluate((i) => { app.setCoachIntent(i); app.toggleCoachOptions(true); }, intent);
    const st = await sweep(page, { ignore: '.sr-only' });
    assert.deepEqual(st.small, [], `small targets in the ${intent} options`); assert.ok(st.overflowX <= 0, `${intent} options scroll sideways`);
    await screenshot(page, `train-coach-${intent}-options`);
  }
  await page.evaluate(() => { app.toggleCoachOptions(false); app.setCoachIntent('chat'); });
  await page.evaluate(() => ApexNative.trainTab.openWorkout('carson'));
  const sw = await sweep(page, { ignore: '.sr-only' }); assert.deepEqual(sw.small, [], 'small targets on the workout sheet');
  await page.evaluate(() => ApexNative.shell.closeSheet());
  assert.deepEqual(page.errors, []);
  await page.context().close();
}]);

FLOWS.push(['train: back follows the stack; the app\'s own switches land on Train; ramp test and Fine-tune ride; the coach chat kept', async (browser) => {
  let page = await openPhone(browser, { route: 'train/plan' });
  await tap(page, '#avMyTraining'); assert.equal(await route(page), 'train/my');
  await tap(page, '#trForm [type="submit"]'); await tap(page, '[data-av-seg="train/my/week"]'); assert.ok(await page.locator('.tr-week').isVisible(), 'the combined plan is made on the phone');
  await back(page); assert.equal(await route(page), 'train/plan', 'My Training goes back to the week');
  await page.evaluate(() => { const t = app.trainingState(); app.saveTraining({ ...t, startedAt: null, weeks: {} }); });
  await back(page); await tap(page, '.av-tabbar [data-av-tab="train"]');
  await tap(page, '#avOpenCalendar'); assert.equal(await route(page), 'train/calendar');
  await back(page); assert.equal(await route(page), 'train/plan');
  await back(page); assert.equal(await route(page), 'ride', 'the Train home goes back to Today');
  await page.evaluate(() => ApexNative.shell.go('train/coach'));
  assert.equal(await page.locator('#avToday').isVisible(), false, 'nothing planned: the chat starts at the top');
  await page.evaluate(() => app.openTrainingPlan()); assert.equal(await route(page), 'train/plan', 'the chat\'s View full plan opens Plan');
  await page.evaluate(() => ApexNative.shell.go('train/block')); await page.waitForFunction(() => ApexNative.shell.current.route === 'train/plan');
  await tap(page, '.av-tabbar [data-av-tab="coach"]');
  await back(page); assert.equal(await route(page), 'ride', 'the coach goes back to Today');
  await page.evaluate(() => app.switchTab('calendar')); assert.equal(await route(page), 'train/calendar');
  await page.evaluate(() => app.switchTab('ai-coach')); assert.equal(await route(page), 'train/coach');
  await page.evaluate(() => app.switchTab('workouts')); assert.equal(await route(page), 'train/workouts');
  await page.evaluate(() => app.switchTab('ask')); assert.equal(await route(page), 'train/coach', 'the old Ask lands on the coach chat');
  assert.equal(await page.locator('#coachIntents [data-intent="chat"]').getAttribute('aria-checked'), 'true');
  await page.evaluate(() => app.switchTab('workouts'));
  await back(page); assert.equal(await route(page), 'train/plan', 'Workouts goes back to Train');
  await page.evaluate(() => app.switchTab('workouts'));
  // Fine-tune: the builder edits the loaded workout; back returns to Workouts.
  await page.evaluate(() => ApexNative.trainTab.openWorkout('carson'));
  await tap(page, '#avWorkoutEdit'); assert.equal(await route(page), 'train/builder');
  assert.equal(await page.evaluate(() => app.currentWorkout.id), 'carson');
  const rows = await page.locator('#customIntervalTableBody tr').count();
  await tap(page, '#btnAddIntervalRow');
  assert.equal(await page.locator('#customIntervalTableBody tr').count(), rows + 1, 'add step');
  await back(page); assert.equal(await route(page), 'train/workouts');
  assert.equal(await page.locator('#view-workouts #customWorkoutTableSection').count(), 1, 'the table goes back to its view');
  // Ramp test from Tests: the open-ended test is loaded and the ride screen starts.
  await tap(page, '[data-av-cat="assessment"]');
  await tap(page, '#avWorkoutList [data-av-workout]');
  await tap(page, '#avWorkoutRide');
  assert.equal(await route(page), 'ride/live');
  assert.ok(await page.evaluate(() => !!app.rampTestConfig(app.currentWorkout)), 'ramp test loaded');
  await page.context().close();
  // Coach chat: Workout for today from the built-in engine, Load into cockpit opens Ride ready to start (not riding).
  page = await openPhone(browser, { route: 'train/plan' });
  await tap(page, '#avPlanCoach'); // nothing planned: "Pick one for me" asks the coach at once
  await page.waitForSelector('#askThread .coach-workout', { state: 'visible', timeout: 30000 });
  assert.equal(await route(page), 'train/coach');
  const title = (await page.locator('#askThread .coach-workout .cc-title').textContent()).trim();
  const coachLoadBtn = page.locator('#askThread .coach-workout [data-coach-act="ride"]');
  assert.match((await coachLoadBtn.textContent()).trim(), /Load into cockpit/);
  await coachLoadBtn.scrollIntoViewIfNeeded(); await tap(page, '#askThread .coach-workout [data-coach-act="ride"]');
  assert.equal(await route(page), 'ride');
  assert.equal(await page.evaluate(() => app.currentWorkout.title), title);
  assert.equal(await page.evaluate(() => app.isPlaying), false, 'loading a coach workout does not immediately start riding');
  assert.equal(await page.evaluate(() => app.totalElapsedSeconds), 0);
  assert.equal(await page.locator('.av-plan .av-plan-title').getAttribute('title'), title);
  assert.ok(await page.locator('#avStartRide').isVisible(), 'Start ride is ready on the Ride screen');
  await page.evaluate(() => app.resetWorkout(false));
  // Plan: a block from the built-in engine, built from the chat, shows on Plan with Re-plan; a planned day rides from Plan.
  await page.evaluate(() => ApexNative.trainTab.openCoach('plan'));
  await page.evaluate(() => document.querySelectorAll('#blockDays [data-dow]').forEach((b) => { if (!b.classList.contains('active')) b.click(); }));
  await tap(page, '#btnAskSend');
  await page.waitForFunction(() => app.blockPlanner.block, null, { timeout: 30000 });
  await page.waitForSelector('#askThread .coach-plan', { timeout: 10000 });
  await screenshot(page, 'train-coach-plan-card');
  // Even with a planned session today, loading an AI coach workout into the cockpit keeps it on Ride and starts it when ready.
  await page.locator('#askThread .coach-workout [data-coach-act="ride"]').first().scrollIntoViewIfNeeded();
  await tap(page, '#askThread .coach-workout [data-coach-act="ride"]');
  assert.equal(await route(page), 'ride');
  assert.equal(await page.evaluate(() => app.isPlaying), false);
  assert.equal((await page.locator('.av-plan .eyebrow').textContent()).trim(), 'Ready to ride');
  assert.equal(await page.locator('.av-plan .av-plan-title').getAttribute('title'), title);
  await tap(page, '#avStartRide');
  assert.equal(await route(page), 'ride/live');
  assert.equal(await page.evaluate(() => app.currentWorkout.title), title, 'Start ride starts the loaded coach workout, not the planned session');
  await page.evaluate(() => app.resetWorkout(false));
  await page.evaluate(() => ApexNative.shell.go('train/plan'));
  assert.ok(await page.locator('#btnReplanBlock').isVisible(), 'the block with Re-plan on Plan');
  const day = await page.evaluate(() => { const m = app.blockPlanner.sessionsByDate(); const d = [...document.querySelectorAll('[data-av-day]')].find((b) => (m.get(b.dataset.avDay) || []).some((s) => s.status === 'planned')); return d && d.dataset.avDay; });
  assert.ok(day, 'a planned day this week');
  await tap(page, `[data-av-day="${day}"]`);
  await screenshot(page, 'train-plan-block');
  await tap(page, '#avPlanRide');
  assert.equal(await route(page), 'ride/live');
  assert.ok(await page.evaluate(() => /^blk_/.test(app.currentWorkout.id)), 'planned session loaded');
  // Mid-ride, Plan's button only goes back to the ride: the planned session never replaces it.
  await page.waitForFunction(() => app.isPlaying);
  const riding = await page.evaluate(() => app.currentWorkout.id);
  await page.evaluate(() => ApexNative.shell.go('train/plan'));
  await tap(page, `[data-av-day="${day}"]`);
  assert.match(await page.locator('#avPlanRide').textContent(), /Return to ride/);
  await tap(page, '#avPlanRide');
  assert.equal(await route(page), 'ride/live');
  assert.equal(await page.evaluate(() => app.currentWorkout.id), riding, 'the ride kept its workout');
  await page.context().close();
  // The coach chat: the saved conversation, workout cards included, comes back after a restart.
  page = await openPhone(browser, { route: 'train/coach', demo: false });
  await page.evaluate(() => {
    app.askMessages.push({ role: 'user', content: 'Parity probe question' }, { role: 'assistant', content: 'Parity probe answer' });
    app.askMessages.push(app.coachWorkoutMessage({ workout: { id: 'probe', title: 'Probe Workout', durationMin: 30, tss: 20, if: 0.6, intervals: [{ duration: 600, pctFtp: 55 }, { duration: 600, pctFtp: 70 }, { duration: 600, pctFtp: 50 }] } }));
    app.saveAsk();
  });
  await page.reload();
  await page.waitForFunction(() => window.app && ApexNative.shell.current);
  assert.equal(await route(page), 'train/coach');
  assert.match(await page.locator('#askThread').textContent(), /Parity probe answer/);
  assert.match(await page.locator('#askThread .coach-workout').textContent(), /Probe Workout/);
  await page.evaluate(() => app.newAskChat());
  await page.context().close();
}]);

FLOWS.push(['train: a ride in progress is never swapped from Train (Fine-tune off, Ride it asks first)', async (browser) => {
  const page = await openPhone(browser);
  await tap(page, '#avStartRide');
  await page.waitForFunction(() => app.isPlaying && app.totalElapsedSeconds >= 1);
  const riding = await page.evaluate(() => app.currentWorkout.id);
  await page.evaluate(() => ApexNative.shell.go('train/workouts'));
  await page.evaluate(() => ApexNative.trainTab.openWorkout('carson'));
  assert.equal(await page.locator('#avWorkoutEdit').isDisabled(), true, 'Fine-tune is off during a ride');
  let asked = 0;
  page.once('dialog', (d) => { asked++; d.dismiss(); });
  await tap(page, '#avWorkoutRide');
  assert.equal(asked, 1, 'Ride it asks before replacing the ride');
  assert.equal(await page.evaluate(() => app.currentWorkout.id), riding);
  assert.ok(await page.evaluate(() => app.isPlaying), 'still riding');
  assert.deepEqual(page.errors, []);
  await page.context().close();
}]);

module.exports.TRAIN_PARITY = TRAIN_PARITY;

module.exports.PARITY = PARITY;

// ------------------------------------------------------------------------------------------ progress (U4) --
// Every Analytics card (Overview, Fitness & load, Power & CP, FTP incl. FTP over time, Intensity, Aerobic, Health,
// and the Analytics+ / studio parts) and the Progress topic that shows it. [feature, topic, selector]
const PROGRESS_PARITY = [
  ['readiness ring (tap a day)', 'health', '#anaCardReady'], ['your week (AI story)', 'fitness', '#anaCardStory'],
  ['today strip: fitness, form, ramp', 'fitness', '#anaTodayStrip'], ['key numbers: fitness, fatigue, form, FTP', '', '#avProgAnswer'],
  ['pinned charts', 'fitness', '#anaPinned'], ['what changed (insights)', 'fitness', '#anaCardInsights'], ['records', 'records', '#anaCardRecords'],
  ['performance management chart', 'fitness', '#anaCardPmc'], ['weekly load, KPIs, week rides', 'fitness', '#anaCardWeekly'], ['training year heatmap', 'fitness', '#anaCardYear'],
  ['power duration curve, scrubber, table', 'power', '#anaCardPdc'], ['critical power model', 'power', '#cpModelCard'], ['best efforts (5 s to 20 min)', 'power', '#avPowerSummary'],
  ['power profile (PRs)', 'records', '#anaCardProfile'], ['CP & W′ over time', 'power', '#anaCardCpHistory'], ['left / right balance', 'power', '#anaCardBalance'],
  ['FTP history & monthly peak NP, implied FTP', 'power', '#anaCardFtpHistory'], ['FTP over time (estimates, import, table)', 'power', '#ftpMetricsHistoryCard'],
  ['time in zones, polarisation', 'intensity', '#anaCardZones'], ['intensity mix', 'intensity', '#anaCardMix'], ['every ride: duration vs NP', 'intensity', '#anaCardScatter'],
  ['efficiency factor', 'intensity', '#anaCardEf'], ['aerobic decoupling', 'intensity', '#anaCardDrift'],
  ['health: no-data note', 'health', '#anaHealthEmpty'], ['health tiles', 'health', '#anaHealthTiles'], ['resting & sleeping HR', 'health', '#anaCardHealthHr'],
  ['HRV and normal range', 'health', '#anaCardHealthHrv'], ['rMSSD and SDNN', 'health', '#anaCardHealthHrvBoth'], ['sleep stages', 'health', '#anaCardHealthSleep'],
  ['sleep timeline', 'health', '#anaCardSleepTimeline'], ['sleep & readiness scores', 'health', '#anaCardHealthScores'], ['stress index', 'health', '#anaCardHealthStress'],
  ['breathing & SpO2', 'health', '#anaCardHealthBreath'], ['weight', 'health', '#anaCardHealthBody'], ['blood pressure, glucose, food', 'health', '#anaCardHealthVitals'],
  ['training vs next morning', 'health', '#anaCardHealthLoad'], ['correlation explorer', 'health', '#anaCardCorr']
];

/** 60 days of health values (the demo has none), as js/velo-health.js daily() gives them. */
async function seedHealth(page) {
  await page.evaluate(() => {
    const days = [];
    for (let i = 59; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400000); const day = app.localDayKey(d);
      days.push({ day, rhr: 50 + (i % 5), hrv: 60 + ((i * 7) % 11), sleepH: 7 + (i % 3) / 4, deepH: 1.2, remH: 1.5, coreH: 4, awakeH: 0.3 });
    }
    app.healthDays = days;
  });
}

FLOWS.push(['progress: taps from launch (FTP 1, HRV trend 2, no scroll), sweep of every route, root ≤ 1.5 screens, back', async (browser) => {
  const page = await openPhone(browser);
  await seedHealth(page);
  const c = { taps: 0 };
  await tap(page, '.av-tabbar [data-av-tab="progress"]', c);
  assert.equal(await route(page), 'progress');
  assert.match(await page.locator('#avProgFtpVal').innerText(), /\d+ W/, 'FTP on the answer card');
  assert.ok(await page.locator('#avProgFtpVal').isVisible()); assert.equal(c.taps, 1);
  assert.ok((await page.evaluate(() => document.documentElement.scrollHeight)) <= 852 * 1.5, 'Progress fits 1.5 screens');
  await tap(page, '#avProgRow-health', c);
  assert.equal(c.taps, 2); assert.equal(await route(page), 'progress/health');
  await page.waitForTimeout(400);
  assert.ok(await page.locator('#anaCardReady').isVisible(), 'today’s recovery is shown before historical charts');
  await page.locator('#anaCardHealthHrv').scrollIntoViewIfNeeded();
  assert.ok(await page.locator('#anaCardHealthHrv canvas').isVisible(), 'HRV trend remains accessible');
  for (const r of ['progress', 'progress/fitness', 'progress/power', 'progress/intensity', 'progress/health', 'progress/records']) {
    await page.evaluate((r) => ApexNative.shell.go(r), r);
    await page.waitForTimeout(500);
    assert.ok(await page.locator('.av-tabbar').isVisible(), `bottom bar on ${r}`);
    // Training-year day squares (13 px heatmap cells) are exempt: every day also opens from a tap on any time chart.
    const sw = await sweep(page, { ignore: '.yc' });
    assert.deepEqual(sw.small, [], `small targets on ${r}`); assert.ok(sw.overflowX <= 0, `${r} scrolls sideways (${sw.overflowX})`);
    if (r !== 'progress') assert.equal(await page.locator('#anaSectionNav').isVisible(), false, 'no desktop module dock');
  }
  await back(page); assert.equal(await route(page), 'progress', 'back from a topic goes to Progress');
  await back(page); assert.equal(await route(page), 'ride');
  assert.deepEqual(page.errors, []);
  await page.context().close();
}]);

FLOWS.push(['progress parity: every Analytics, Analytics+, Studio, Health and FTP-history card is on its topic page', async (browser) => {
  const page = await openPhone(browser);
  await seedHealth(page);
  const missing = [];
  for (const [feature, topic, sel] of PROGRESS_PARITY) {
    await page.evaluate((t) => ApexNative.shell.go(t ? 'progress/' + t : 'progress'), topic);
    // Cards without data hide themselves ([hidden]); the check is that the topic page shows the card when it has data.
    // Secondary cards sit in the page's "More detail" fold: opened here, as a rider would.
    const ok = await page.evaluate((sel) => {
      document.querySelectorAll('#view-analytics details.ana-more').forEach((d) => { d.open = true; });
      const el = document.querySelector(sel); if (!el) return false;
      const was = el.hidden; el.hidden = false;
      const r = el.getBoundingClientRect(); const vis = r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
      el.hidden = was; return vis;
    }, sel);
    if (!ok) missing.push(`${feature} (${topic}: ${sel})`);
  }
  assert.deepEqual(missing, [], 'Analytics cards missing from Progress');
  // Studio: expand a chart, pin one (it shows on Fitness), legend chips; Analytics+: tap a day.
  await page.evaluate(() => ApexNative.shell.go('progress/power'));
  await tap(page, '#anaCardPdc .ana-expand-btn');
  assert.ok(await page.locator('#anaZoomDialog').isVisible(), 'expanded chart');
  await back(page);
  assert.equal(await page.locator('#anaZoomDialog').isVisible(), false, 'back closes the expanded chart');
  assert.equal(await route(page), 'progress/power');
  await tap(page, '#anaCardPdc .ana-pin-btn');
  await page.evaluate(() => ApexNative.shell.go('progress/fitness'));
  assert.ok(await page.locator('#anaPinned').isVisible(), 'pinned chart on Fitness');
  await page.evaluate(() => ApexNative.shell.go('progress/health'));
  await tap(page, '#anaReadyRing');
  assert.ok(await page.locator('#anaDayModal').isVisible(), 'tap a day');
  await back(page);
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => document.getElementById('anaDayModal').classList.contains('open')), false, 'back closes the day');
  assert.equal(await route(page), 'progress/health');
  assert.deepEqual(page.errors, []);
  await page.context().close();
}]);

FLOWS.push(['progress: range chip changes the page range; tiles drill down to their topic; Update FTP on Power & FTP', async (browser) => {
  const page = await openPhone(browser, { route: 'progress/fitness' });
  await page.waitForTimeout(400);
  await tap(page, '#avProgRange');
  assert.ok(await page.locator('.av-sheet #anaRangePills').isVisible());
  const sw = await sweep(page, { ignore: '.yc' }); assert.deepEqual(sw.small, [], 'small targets in the range sheet');
  await tap(page, '.av-sheet .ana-range[data-range="1y"]');
  assert.equal(await page.locator('.av-sheet').count(), 0, 'sheet closed');
  assert.equal(await page.locator('#avProgRange').innerText(), '1 year');
  assert.equal(await page.evaluate(() => document.querySelector('#anaRangePills .ana-range.active').dataset.range), '1y');
  assert.equal(await page.locator('#view-analytics > .ana-head #anaRangePills').count(), 1, 'pills put back');
  await page.evaluate(() => app.showAnalyticsPanel('ftp', { spot: 'anaCardFtpHistory' }));
  assert.equal(await route(page), 'progress/power', 'drill-down opens the topic');
  await page.evaluate(() => { app.ftpSuggestionFor = () => ({ ftp: 260, from: 185, gain: 75, method: 'Best 20 min', basis: 'one ride' }); ApexNative.shell.go('progress'); ApexNative.shell.go('progress/power'); });
  assert.ok(await page.locator('#avProgFtpAccept').isVisible(), 'Update FTP above the fold');
  await tap(page, '#avProgFtpAccept');
  assert.equal(await page.evaluate(() => app.activeProfile.ftp), 260);
  assert.deepEqual(page.errors, []);
  await page.context().close();
}]);

module.exports.PROGRESS_PARITY = PROGRESS_PARITY;

FLOWS.push(['UI polish: visual workouts, explicit actions, form validation and responsive text fields', async (browser) => {
  const page = await openPhone(browser, { route: 'train/workouts' });
  const card = page.locator('.av-workout-card').first();
  assert.ok(await card.locator('.av-workout-profile rect').count() > 0, 'the preview uses real interval steps');
  assert.match(await card.innerText(), /View workout/);
  await page.selectOption('#avWorkoutDuration', '30');
  assert.ok(await page.locator('.av-workout-card').count() > 0);
  assert.ok(await page.evaluate(() => [...document.querySelectorAll('[data-av-workout]')].every((el) => {
    const w = app.workoutLibrary.find((w) => w.id === el.dataset.avWorkout);
    return Number(w.durationMin) <= 30;
  })), 'duration filtering changes the visible workouts');
  await page.locator('.av-workout-card').first().click();
  assert.equal(await page.locator('#avWorkoutRide').innerText(), 'Start ride');
  assert.ok(await page.locator('.av-sheet').evaluate((el) => el.contains(document.activeElement)), 'focus moves into a sheet');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.av-sheet').count(), 0);
  assert.ok(await page.locator('.av-workout-card').first().evaluate((el) => el === document.activeElement), 'focus returns to the opener');

  await page.evaluate(() => ApexNative.shell.go('you/connections'));
  await page.locator('#avConnAiRow').waitFor();
  assert.equal(await page.locator('#avConnOut b').filter({hasText:/^Health Connect$/}).count(), 1);
  await page.locator('#avConnHcConnect').click();
  assert.equal(await route(page), 'you/connections/healthconnect');
  assert.equal(await page.evaluate(() => __nativeLog.hc.requests.length), 0);
  assert.equal(await page.locator('button button').count(), 0, 'no nested action buttons');

  await page.evaluate(() => ApexNative.shell.go('you/profile'));
  const original = await page.evaluate(() => app.activeProfile.ftp);
  await page.fill('#profInputFtp', '999');
  await page.locator('#btnSaveNewProfile').click();
  assert.equal(await page.evaluate(() => app.activeProfile.ftp), original);
  assert.equal(await page.locator('#profInputFtp').getAttribute('aria-invalid'), 'true');
  assert.ok(await page.locator('#profInputFtpError').isVisible());
  await page.fill('#profInputFtp', '240');
  await page.locator('#btnSaveNewProfile').click();
  assert.equal(await page.evaluate(() => app.activeProfile.ftp), 240);

  for (const width of [360, 393, 412]) {
    await page.setViewportSize({width, height:852});
    for (const r of ['ride','train/workouts','train/builder','progress','you/connections','you/profile','you/connections/ai']) {
      await page.evaluate((r) => ApexNative.shell.go(r), r);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth-innerWidth);
      assert.ok(overflow <= 0, `${r} at ${width}px: no sideways scroll`);
      const clipped = await page.locator('input:not([type=hidden]),textarea,select').evaluateAll((nodes) => nodes.filter((n) => n.getClientRects().length && !n.closest('[hidden],details:not([open])')).filter((n) => n.getBoundingClientRect().right>innerWidth+1).map((n) => n.id));
      assert.deepEqual(clipped, [], `${r} at ${width}px: inputs stay in the viewport`);
    }
  }
  await page.setViewportSize({width:393, height:500});
  await page.evaluate(() => ApexNative.shell.go('history'));
  await page.fill('#avHistSearch', 'Tempo');
  assert.ok(await page.locator('.av-ride-row').count()>0, 'search works in a keyboard-sized viewport');
  assert.deepEqual(page.errors, []);
  await page.context().close();

  const setup = await openPhone(browser, {demo:false, onboarding:true});
  await setup.waitForFunction(() => ApexNative.shell.current.route === 'onboarding/profile');
  await setup.fill('#onbWeight','10');
  await tap(setup,'[data-onb="next"]');
  assert.equal(await route(setup),'onboarding/profile','invalid values cannot silently advance');
  assert.ok(await setup.locator('#onbWeightError').isVisible());
  await setup.fill('#onbWeight','72.3');
  await setup.locator('[data-onb="unknownftp"]').click();
  assert.ok(await setup.locator('#onbFtp').isDisabled());
  assert.ok(await setup.locator('#onbFtpHelp').isVisible());
  await tap(setup,'[data-onb="next"]');
  assert.equal(await route(setup),'onboarding/devices');
  assert.match(await setup.locator('#onbPairTrainer').innerText(),/Pair/);
  await setup.context().close();
}]);

// ------------------------------------------------------------------------------ one app for every sport --

/** A week of rides, Hevy lifts and a Strava run with 40 days of recovery data, and a paired home server. */
async function seedMixedWeek(page) {
  await page.evaluate(() => {
    const at = (d, h) => { const x = new Date(); x.setDate(x.getDate() - d); x.setHours(h, 10, 0, 0); return x.toISOString(); };
    app.completedWorkouts.unshift(
      { id: 'hevy_a', source: 'Hevy', activityType: 'strength', sportType: 'WeightTraining', title: 'Lower body strength', date: at(0, 0), duration: 5220, tss: 0, strengthTss: 42, avgHr: 118, maxHr: 151,
        hevy: { setCount: 19, workingSetCount: 16, volumeKg: 9840 }, exercises: ['Squat (Barbell): 4 x 5 @ 100 kg', 'Leg Press: 3 x 10 @ 160 kg'] },
      { id: 'strava_b', source: 'Strava', activityType: 'run', sportType: 'Run', title: 'Easy run', date: at(1, 23), duration: 1610, distanceKm: 4.2, tss: 0, avgHr: 146, strava: { state: 'imported', activityId: '1' } });
    app.healthDays = Array.from({ length: 41 }, (_, k) => { const i = 40 - k, d = new Date(); d.setDate(d.getDate() - i); return { day: app.localDayKey(d), rhr: 50 + (i % 4), hrv: 58 + ((i * 7) % 11), sleepH: 7 + (i % 3) / 4 }; });
    window.__sync = { url: 'https://home.example.ts.net', token: 'x', configured: true, useHostAi: true, lastAt: Date.now() - 6 * 60000, lastError: null, syncing: false };
    window.__syncs = [];
    ApexNative.sync.status = async () => ({ ...window.__sync });
    ApexNative.sync.sync = async (o) => { window.__syncs.push(o); };
    ApexNative.shell.go('progress'); ApexNative.shell.go('ride');
  });
  await page.locator('.av-sync-line button').waitFor();
}

FLOWS.push(['today: recovery figures, the week and the latest activities of every sport, and the home server; each opens its page', async (browser) => {
  const page = await openPhone(browser);
  await seedMixedWeek(page);
  await page.evaluate(() => { document.getElementById('firstRunHelp').hidden = true; });
  assert.match((await page.locator('.av-ready').innerText()).replace(/\s+/g, ' '), /Sleep 7:00 h.*HRV 58 ms.*Resting HR 50 bpm/);
  // Last night's data that comes in while Today is open is on it at once.
  const slept = (h) => page.evaluate((v) => { app.healthDays.at(-1).sleepH = v; app.afterHealthChange(); return document.querySelector('.av-ready').innerText.replace(/\s+/g, ' '); }, h);
  assert.match(await slept(7.5), /Sleep 7:30 h/); assert.match(await slept(7), /Sleep 7:00 h/);
  assert.match(await page.locator('#avWeek').getAttribute('aria-label'), /1 lift/);
  const rows = await page.locator('.av-recent .av-row-text').allInnerTexts();
  assert.equal(rows.length, 3);
  assert.match(rows[0], /Lower body strength[\s\S]*today · 1 h 27 min · 16 sets$/);
  assert.match(rows[1], /Easy run[\s\S]*yesterday · 27 min · 6:23 \/km$/);
  assert.deepEqual((await page.locator('.av-recent .av-row-figure').allInnerTexts()).slice(0, 2).map((t) => t.replace(/\s+/g, '')), ['9.8t', '4.2km'], 'the figure that sums it up stands large on the right');
  assert.match(await page.locator('#avSyncNow').innerText(), /Home server synced 6 min ago/);
  assert.ok((await page.evaluate(() => document.documentElement.scrollHeight)) <= 852 * 1.5 + 80, 'Today fits 1.5 screens');
  const s = await sweep(page); assert.deepEqual(s.small, []); assert.ok(s.overflowX <= 0);
  await screenshot(page, 'today-mixed');
  await tap(page, '#avSyncNow');
  assert.deepEqual(await page.evaluate(() => window.__syncs), [{ reason: 'manual', announce: true }], 'a tap syncs now');
  await page.evaluate(() => { window.__sync.lastError = 'timeout'; return ApexNative.rideTab.today.renderSync(); });
  assert.match(await page.locator('#avSyncNow').innerText(), /not reached · last synced 6 min ago/);
  await tap(page, '#avWeek'); assert.equal(await route(page), 'train/plan');
  await page.evaluate(() => ApexNative.shell.go('ride'));
  await tap(page, '#avLastRide'); assert.equal(await route(page), 'history/hevy_a');
  assert.deepEqual(page.errors, []);
  await page.context().close();
}]);

/** The lowest contrast of the texts that stand on the landscape: the canvas is read under every line of each. */
const SKY_TEXTS = () => {
  const cv = document.querySelector('.av-scene canvas'), c = cv.getContext('2d'), k = cv.width / cv.clientWidth, H = cv.clientHeight;
  const lin = (v) => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }, L = (r, g, b) => .2126 * lin(r) + .7152 * lin(g) + .0722 * lin(b);
  const found = [], texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const n = texts.currentNode, el = n.parentElement;
    if (!n.textContent.trim() || !el.getClientRects().length || el.closest('.av-tabbar, .av-seg, .card, .btn, [data-av-sun], .av-avatar, .av-day, .coach-composer, script, style')) continue;
    const st = getComputedStyle(el), range = document.createRange(), [r, g, b, a = 1] = st.color.match(/[\d.]+/g).map(Number);
    if (st.visibility === 'hidden') continue;
    range.selectNodeContents(n);
    for (const q of range.getClientRects()) {
      if (q.bottom > H - 4 || q.width < 4) continue;
      const x = Math.max(0, q.left) * k, d = c.getImageData(x, Math.max(0, q.top + q.height * .2) * k, Math.max(1, Math.min(cv.width - x, q.width * k)), Math.max(1, q.height * .6 * k)).data, all = [];
      for (let i = 0; i < d.length; i += 28) {
        const under = L(d[i], d[i + 1], d[i + 2]), ink = L(...[r, g, b].map((v, j) => v * a + d[i + j] * (1 - a)));
        all.push((Math.max(under, ink) + .05) / (Math.min(under, ink) + .05));
      }
      all.sort((p, q2) => p - q2);
      found.push({ text: n.textContent.trim().slice(0, 40), large: parseFloat(st.fontSize) >= 24, contrast: all[Math.floor(all.length * .03)] });
    }
  }
  return found;
};

/** The sky is painted and the page has slid into place: a text still on its way is measured against another part of the sky. */
const skySettled = async (page) => {
  await page.waitForTimeout(120);
  await page.waitForFunction(() => ApexNative.scene.t === 1);
  await still(page);
};

FLOWS.push(['landscape: every page has it and its text stays readable under every sky; the sky is a setting that is kept; still with reduced motion', async (browser) => {
  const page = await openPhone(browser);
  await page.evaluate(() => { document.getElementById('firstRunHelp').hidden = true; });
  await page.evaluate(() => ApexNative.shell.go('you/app'));
  assert.equal(await page.locator('[data-sky="auto"]').getAttribute('aria-checked'), 'true', 'it follows the time of day');
  const id = await page.evaluate(() => app.completedWorkouts[0].id);
  const wait = () => page.waitForFunction(() => ApexNative.scene.t === 1);
  for (const sky of ['dawn', 'day', 'dusk', 'night']) {
    await page.evaluate(() => ApexNative.shell.go('you/app'));
    await tap(page, `[data-sky="${sky}"]`);
    assert.equal(await page.evaluate(() => document.documentElement.dataset.avSky), sky);
    for (const r of ['ride', 'train/plan', 'train/my', 'train/coach', 'history', 'progress', 'you', 'you/connections', 'history/' + id, 'ride/summary/' + id]) {
      await page.evaluate((to) => { ApexNative.shell.go(to); scrollTo(0, 0); }, r); await skySettled(page);
      const texts = await page.evaluate(SKY_TEXTS);
      assert.ok(texts.length, `${r} has text on the landscape`);
      assert.deepEqual(texts.filter((t) => t.contrast < (t.large ? 3 : 4.5)), [], `${sky}, ${r}: readable`);
    }
  }
  await page.evaluate(() => ApexNative.shell.go('ride')); await wait();
  const off = await page.evaluate(async () => { await Promise.all(document.querySelector('.av-sun').closest('.av-page').getAnimations().map((a) => a.finished)); const m = document.querySelector('.av-sun').getBoundingClientRect(), s = ApexNative.scene.geo.sun; return Math.hypot(m.left + m.width / 2 - s.x, m.top + scrollY + m.height / 2 - s.y); });
  assert.ok(off < 1.5, `the sun is drawn where its mark stands (${off} px)`);
  await page.evaluate(() => { ApexNative.shell.go('history'); scrollTo(0, 0); }); await wait();
  await page.evaluate(() => scrollTo(0, 500)); await page.waitForTimeout(100);
  assert.equal(await page.locator('.av-topbar').evaluate((n) => Math.round(n.getBoundingClientRect().top)), 0, 'the top bar stays while the page scrolls');
  // A page without a text block of its own has the low strip, also after an activity was open.
  await page.evaluate(() => ApexNative.shell.go('you')); await wait();
  assert.ok(await page.evaluate(() => document.querySelector('.av-scene').clientHeight) < 110, 'a low strip on sub-pages');
  assert.deepEqual(page.errors, []);
  await page.context().close();
  const own = await openPhone(browser, { demo: false, route: 'you/app' }); // the demo keeps nothing
  await tap(own, '[data-sky="dusk"]');
  await own.waitForTimeout(400);
  await own.reload(); await own.waitForFunction(() => window.ApexNative && ApexNative.shell && ApexNative.shell.current && ApexNative.scene.t === 1);
  assert.equal(await own.evaluate(() => document.documentElement.dataset.avSky), 'dusk', 'the chosen sky is kept');
  assert.deepEqual(own.errors, []);
  await own.context().close();
  const still = await openPhone(browser);
  await still.emulateMedia({ reducedMotion: 'reduce' });
  await still.evaluate(() => ApexNative.shell.go('progress'));
  assert.equal(await still.evaluate(() => ApexNative.scene.t), 1, 'no entrance with reduced motion');
  await still.context().close();
}]);

FLOWS.push(['activity: sport filters; a lift shows its sets and exercises without empty figures or cycling talk', async (browser) => {
  const page = await openPhone(browser);
  await seedMixedWeek(page);
  await tap(page, '.av-tabbar [data-av-tab="history"]');
  assert.match(await page.locator('#avHistCount').textContent(), /\d+ rides · 1 lift · 1 run/);
  for (const [filter, sport] of [['strength', 'strength'], ['runs', 'run'], ['rides', 'ride']]) {
    await page.locator(`[data-filter="${filter}"]`).scrollIntoViewIfNeeded();
    await tap(page, `[data-filter="${filter}"]`);
    const sports = await page.locator('.av-ride-row').evaluateAll((l) => [...new Set(l.map((r) => r.dataset.sport))]);
    assert.deepEqual(sports, [sport], filter);
  }
  await tap(page, '#avHistClear');
  const s = await sweep(page); assert.deepEqual(s.small, []); assert.ok(s.overflowX <= 0);
  await tap(page, '[data-ride="hevy_a"]');
  await page.locator('.av-ride-detail .av-lift').waitFor();
  assert.equal(await page.locator('.av-topbar .av-title').textContent(), 'Strength');
  assert.equal(await page.locator('#modalRideTitle').textContent(), 'Lower body strength');
  const text = await page.locator('.av-ride-detail').innerText();
  assert.match(text.replace(/\s+/g, ' '), /Volume 9,840 ?kg.*Sets 16/); assert.equal(await page.locator('.av-lift .av-set-group[aria-label="4 sets of 5 reps at 100 kg"] .av-set').count(), 4, 'every set is a tile');
  assert.doesNotMatch(text, /4 x 5 @/, 'no lines of text to read the sets from');
  assert.match(await page.locator('.av-bar-card svg').getAttribute('aria-label'), /100 kg: 25, 15 kg on each side/);
  assert.match((await page.locator('.av-bar-text').innerText()).replace(/\s+/g, ' '), /100 ?kg × 5 Squat/);
  assert.doesNotMatch(text, /--|Upload unavailable|MMP/, 'nothing empty and nothing about cycling');
  await tap(page, '.av-topbar .av-back');
  await tap(page, '[data-ride="strava_b"]');
  assert.equal(await page.locator('.av-topbar .av-title').textContent(), 'Run');
  assert.deepEqual(page.errors, []);
  await page.context().close();
}]);

FLOWS.push(['activity: a tap on a figure explains it, a ride\'s analysis waits in a list, and it all fits a small phone', async (browser) => {
  const page = await openPhone(browser);
  await page.evaluate(() => {
    const samples = Array.from({ length: 2400 }, (_, t) => { const hard = t % 600 >= 300; return { t, power: (hard ? 240 : 120) + (t * 7) % 9, target: hard ? 240 : 120, cadence: 86 + t % 5, hr: hard ? 158 : 126, speed: 31 }; });
    app.completedWorkouts.unshift({ id: 'ride_steps', source: 'APEX VELO Cockpit', activityType: 'ride', title: '4 × 5 min', date: new Date(Date.now() - 36e5).toISOString(), duration: 2400, distanceKm: 20.7, avgWatts: 184, maxWatts: 248, np: 201, if: 0.8, tss: 43, kj: 442, avgHr: 142, maxHr: 158, avgCadence: 88, maxCadence: 90, samples });
    ApexNative.shell.go('history/ride_steps');
  });
  await page.locator('.av-act-top').waitFor();
  assert.equal(await page.locator('.av-act-main > *').count(), 3);
  const figs = page.locator('.av-act-fig'), seen = page.locator('.av-act-fig:visible'), total = await figs.count();
  assert.ok(total > 9, 'a ride with power has many figures'); assert.equal(await seen.count(), 6, 'the first six are in sight');
  await tap(page, '.av-act-fig >> nth=0');
  assert.equal(await page.locator('.av-act-tip').innerText(), await figs.first().getAttribute('data-tip'));
  await tap(page, '.av-act-fig >> nth=4');
  assert.equal(await page.locator('.av-act-tip').count(), 1, 'one explanation at a time');
  assert.equal(await page.locator('.av-act-fig[aria-expanded="true"]').count(), 1);
  await tap(page, '.av-act-fig >> nth=4');
  assert.equal(await page.locator('.av-act-tip').count(), 0, 'a second tap closes it');
  await tap(page, '[data-av-figs]');
  assert.equal(await seen.count(), total); assert.match(await page.locator('[data-av-figs]').innerText(), /Fewer/);
  await tap(page, '[data-av-figs]');
  assert.equal(await seen.count(), 6); assert.equal(await page.locator('[data-av-figs]').innerText(), `All ${total} figures`);

  const names = await page.locator('.av-act-depth summary').allInnerTexts();
  for (const n of ['Power analysis', 'Pacing and recovery', 'Power curve', 'Power distribution', 'Every interval']) assert.ok(names.includes(n), `${n} in ${names}`);
  assert.equal(await page.locator('.av-act-depth .review-block:visible').count(), 0, 'closed at first');
  assert.ok(await page.locator('#rideLanesCanvas, .ride-lanes, #modalRideDetails > .review-block').first().isVisible(), 'the plot stays in sight');
  await page.setViewportSize({ width: 340, height: 740 });
  for (const d of await page.locator('.av-act-depth summary').all()) { await d.scrollIntoViewIfNeeded(); await d.tap(); }
  await page.waitForFunction(() => [...document.querySelectorAll('.av-act-depth canvas')].every((c) => c.clientWidth > 200 && c.clientWidth <= c.parentNode.clientWidth));
  const table = await page.evaluate(() => { const b = document.querySelector('.av-act-depth .table-scroll'); return { wide: b.scrollWidth - b.clientWidth, cols: b.querySelectorAll('th').length }; });
  assert.deepEqual(table, { wide: 0, cols: 7 }, 'every column of the intervals is in sight');
  const s = await sweep(page); assert.deepEqual(s.small, []); assert.ok(s.overflowX <= 0);
  assert.deepEqual(page.errors, []);
  await page.context().close();
}]);

FLOWS.push(['home screen: the widget gets readiness and the session, never demo data; its links and the icon shortcuts open their place once', async (browser) => {
  const demo = await openPhone(browser);
  await demo.waitForTimeout(1600);
  assert.equal(await demo.evaluate(() => __nativeLog.home.glances.length), 0, 'made-up rides stay out of the widget');
  await demo.context().close();
  const page = await openPhone(browser, { demo: false });
  await seedMixedWeek(page);
  await page.waitForFunction(() => __nativeLog.home.glances.some((g) => g.readiness), null, { timeout: 5000 });
  const g = await page.evaluate(() => __nativeLog.home.glances.at(-1));
  assert.match(g.figures, /^Sleep 7:00 · HRV 58$/);
  assert.ok(g.loaded.title && /min|h/.test(g.loaded.meta), 'the loaded workout with its length');
  await tap(page, '.av-tabbar [data-av-tab="train"]');
  assert.deepEqual(await page.evaluate(() => __nativeLog.home.haptics), ['tick'], 'a light tap on a tab');
  for (const [place, r] of [['coach', 'train/coach'], ['activity', 'history'], ['today', 'ride']]) {
    await page.evaluate((p) => __fireNative('appUrlOpen', { url: `apexvelo://open/${p}` }), place);
    assert.equal(await route(page), r, place);
  }
  await page.evaluate(() => __fireNative('appUrlOpen', { url: 'apexvelo://open/start' }));
  assert.equal(await route(page), 'ride/live');
  await page.waitForFunction(() => app.isPlaying);
  const id = await page.evaluate(() => app.currentWorkout.id);
  await page.evaluate(() => { ApexNative.shell.go('ride'); return __fireNative('appUrlOpen', { url: 'apexvelo://open/start' }); });
  assert.deepEqual(await page.evaluate(() => [ApexNative.shell.current.route, app.isPlaying, app.currentWorkout.id]), ['ride/live', true, id], 'a second tap returns to the ride, it does not pause or restart it');
  // A cold start reports its link twice, as an event and as the launch link: it counts once.
  assert.equal(await page.evaluate(() => { ApexNative.shell.go('ride'); ApexNative.home.open('apexvelo://open/start', { launch: true }); return ApexNative.shell.current.route; }), 'ride', 'the second report is dropped');
  // The link that started the app is used once, also when the page loads again.
  assert.deepEqual(await page.evaluate(() => { ApexNative.shell.go('progress'); return [ApexNative.home.open('apexvelo://open/coach', { launch: true }), ApexNative.shell.current.route]; }), [true, 'train/coach']);
  assert.deepEqual(await page.evaluate(() => { ApexNative.shell.go('progress'); return [ApexNative.home.open('apexvelo://open/coach', { launch: true }), ApexNative.shell.current.route]; }), [true, 'progress']);
  assert.deepEqual(page.errors, []);
  await page.context().close();
}]);

FLOWS.push(['train: a Hevy workout from the coach chat fits the phone, and its card can be changed', async (browser) => {
  const page = await openPhone(browser, { route: 'train/coach' });
  await tap(page, '#coachIntents [data-intent="lift"]');
  await page.fill('#askInput', 'push day');
  await tap(page, '#btnAskSend');
  await page.waitForSelector('#askThread .coach-lift', { state: 'visible', timeout: 30000 });
  assert.match(await page.locator('#askThread .coach-lift').innerText(), /Upper body[\s\S]*Send to Hevy/i);
  const over = await page.evaluate(() => [...document.querySelectorAll('#view-ai-coach .coach-lift *, #coachIntents *')].filter((e) => e.getClientRects().length && e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.className || e.tagName));
  assert.deepEqual(over, [], 'nothing runs off the side');
  await screenshot(page, 'train-coach-lift');
  await page.evaluate(() => app.toggleCoachOptions(true));
  await tap(page, '#coachTray .coach-pane:not([hidden]) .coach-own > summary');
  assert.ok(await page.locator('#inputCoachOwnPlan').isVisible());
  await screenshot(page, 'train-coach-lift-options');
  await page.context().close();
}]);

/** My Training under way since last week, with a session of `sport` today (null: a rest day). Its rules are js/velo-training.js's own. */
const seedPlan = (page, sport) => page.evaluate((sport) => {
  document.getElementById('firstRunHelp').hidden = true;
  const at = (d) => { const x = new Date(); x.setDate(x.getDate() - d); x.setHours(18, 10, 0, 0); return x.toISOString(); };
  app.completedWorkouts.unshift(...[7, 14, 21].flatMap((d) => [
    { id: `h_${d}`, source: 'Hevy', activityType: 'strength', sportType: 'WeightTraining', title: 'Full body', date: at(d), duration: 3900, tss: 0, strengthTss: 52, hevy: { setCount: 9, workingSetCount: 9, volumeKg: 7800 },
      exercises: ['Squat (Barbell): 3x6 @ 100 kg', 'Bench Press (Barbell): 3x8 @ 72.5 kg', 'Romanian Deadlift (Barbell): 3x8 @ 90 kg'] },
    { id: `r_${d}`, source: 'Strava', activityType: 'run', sportType: 'Run', title: 'Easy run', date: at(d + 1), duration: 1560, distanceKm: 3.4, tss: 0, avgHr: 146 }]));
  const T = VeloTraining, t = app.trainingState(), env = app.trainingEnv(t), mon = T.mondayOf(env.today);
  const s = T.changeOptions({ ...t, startedAt: T.addDays(mon, -7) }, { focus: 'muscle', weeks: 10, lifts: 3, rides: 2, runs: 2, days: [0, 1, 2, 3, 4, 5, 6] }, env), w = s.weeks[mon];
  const kinds = { lift: { kind: 'legsA', title: 'Full body, squat focus', min: 65, heavyLegs: true, hard: true }, ride: { kind: 'key', focus: 'sweetspot', title: 'Sweet spot ride', min: 60, hard: true }, run: { kind: 'run', title: 'Easy run', min: 24 } };
  const sessions = [...w.sessions.filter((x) => x.date !== env.today), ...(sport ? [{ id: `${mon}-t-${sport}`, date: env.today, sport, ...kinds[sport] }] : [])];
  app.saveTraining({ ...s, weeks: { ...s.weeks, [mon]: { ...w, at: Date.now(), sessions } }, log: { [env.today]: { feel: 4, legs: 1, at: 1 } } });
  ApexNative.shell.go('you'); ApexNative.shell.go('ride');
}, sport);

FLOWS.push(['my training: made in one page; Today, Train and the coach show its session; a planned ride starts from each; the check-in can turn the day into rest', async (browser) => {
  let page = await openPhone(browser, { route: 'train/plan' });
  await page.evaluate(() => { document.getElementById('firstRunHelp').hidden = true; });
  await tap(page, '#avMyTraining');
  assert.equal(await route(page), 'train/my');
  const chosen = () => page.evaluate(() => ['trLifts', 'trRides', 'trRuns'].map((id) => { const on = document.querySelector(`[data-av-count="${id}"].active`); return [document.getElementById(id).value, on && on.dataset.v].join(); }));
  assert.deepEqual(await chosen(), ['3,3', '2,2', '2,2'], 'the count that is chosen is the one that is lit');
  await tap(page, '[data-av-count="trLifts"][data-v="4"]'); await tap(page, '#trForm [data-tr="focus"][data-v="ftp"]');
  assert.deepEqual((await chosen())[0], '4,4', 'kept when the page is drawn again');
  assert.ok(!(await page.locator('#trHours').isVisible()), 'a limit in hours is asked for by nobody');
  let s = await sweep(page); assert.deepEqual(s.small, []); assert.ok(s.overflowX <= 0);
  await screenshot(page, 'my-training-setup');
  await tap(page, '#view-training #trForm [type="submit"]');
  assert.deepEqual(await page.evaluate(() => { const o = app.trainingState().options; return [o.lifts, o.focus, o.hours]; }), [4, 'ftp', null]);
  assert.equal(await page.evaluate(() => scrollY), 0, 'the new plan is seen from its top');
  // Its settings are a page of their own: Back leaves them as they were, Save returns to the plan.
  await tap(page, '#avTrSettings'); assert.equal(await route(page), 'train/my/settings');
  await back(page); assert.equal(await route(page), 'train/my'); assert.equal(await page.locator('#trForm').count(), 0);
  await tap(page, '#avTrSettings'); await tap(page, '[data-av-count="trRuns"][data-v="1"]'); await tap(page, '#trForm [type="submit"]');
  assert.equal(await route(page), 'train/my'); assert.equal(await page.evaluate(() => app.trainingState().options.runs), 1);
  assert.deepEqual(page.errors, []);
  await page.context().close();

  // A lifting day: every tab says the same, and no page grows long.
  page = await openPhone(browser);
  await seedPlan(page, 'lift');
  assert.match(await page.locator('.av-plan').first().innerText(), /My Training[\s\S]*squat focus[\s\S]*kg[\s\S]*Open session/);
  assert.ok((await page.evaluate(() => document.documentElement.scrollHeight)) <= 852 * 1.5 + 80, 'Today fits 1.5 screens on a lifting day');
  s = await sweep(page); assert.deepEqual(s.small, []); assert.ok(s.overflowX <= 0);
  await screenshot(page, 'my-training-today');
  await tap(page, '#avOpenSession'); assert.equal(await route(page), 'train/my');
  assert.match(await page.locator('.av-tr-session').first().innerText(), /squat focus[\s\S]*Squat[\s\S]*Send to Hevy/);
  assert.ok(await page.locator('.av-tr-session .av-barbell').first().isVisible());
  s = await sweep(page); assert.deepEqual(s.small, []); assert.ok(s.overflowX <= 0);
  await screenshot(page, 'my-training');
  // Its text on the landscape, under every sky.
  for (const sky of ['dawn', 'day', 'dusk', 'night']) {
    await page.evaluate((k) => { ApexNative.scene.choice = k; }, sky);
    for (const r of ['train/my', 'train/my/week', 'train/my/goals', 'train/my/settings', 'train/plan', 'ride']) {
      await page.evaluate((to) => { ApexNative.shell.go(to); scrollTo(0, 0); }, r); await skySettled(page);
      const texts = await page.evaluate(SKY_TEXTS);
      assert.ok(texts.length, `${r} has text on the landscape`);
      assert.deepEqual(texts.filter((t) => t.contrast < (t.large ? 3 : 4.5)), [], `${sky}, ${r}: readable`);
    }
  }
  await page.evaluate(() => ApexNative.shell.go('train/plan'));
  assert.match(await page.locator('#avPlanDay').innerText(), /squat focus/);
  await tap(page, '#avPlanOpen'); assert.equal(await route(page), 'train/my');
  // Another day's session opens under its day.
  assert.deepEqual(await page.locator('.av-subnav button').allInnerTexts(), ['Today', 'Week', 'Goals'], 'the weekly rules have no year to show');
  await tap(page, '[data-av-seg="train/my/week"]');
  const other = page.locator('.av-tr-item[data-tr="open"]').last();
  await other.scrollIntoViewIfNeeded(); await other.tap();
  assert.ok(await page.locator('.tr-detail').isVisible());
  s = await sweep(page); assert.deepEqual(s.small, []); assert.ok(s.overflowX <= 0);
  // Ill: the day turns into rest here and on Today, and what was planned can still be done. The answered check-in is one line.
  await tap(page, '[data-av-seg="train/my"]');
  assert.match(await page.locator('.av-tr-check summary').innerText(), /Check-in[\s\S]*Good · legs: fresh/);
  assert.ok(!(await page.locator('[data-tr="feel"]').first().isVisible()));
  await tap(page, '.av-tr-check summary'); await tap(page, '[data-tr="issue"][data-v="ill"]');
  assert.ok(await page.locator('[data-tr="legs"]').first().isVisible(), 'it stays open while it is filled in');
  assert.match(await page.locator('.av-tr-session').first().innerText(), /Rest today[\s\S]*You are ill/);
  await page.evaluate(() => ApexNative.shell.go('ride'));
  assert.match(await page.locator('.av-plan').first().innerText(), /Rest today/);
  assert.deepEqual(page.errors, []);
  await page.context().close();

  // A riding day: Start ride on Today, on Train and on the page itself loads the planned ride.
  for (const [r, button] of [['ride', '#avStartRide'], ['train/plan', '#avPlanRide'], ['train/my', '.av-tr-session [data-tr="load"]']]) {
    page = await openPhone(browser);
    await seedPlan(page, 'ride');
    await page.evaluate((to) => ApexNative.shell.go(to), r);
    await tap(page, button);
    await page.waitForFunction(() => ApexNative.shell.current.route === 'ride/live');
    assert.match(await page.evaluate(() => app.currentWorkout.title), /sweet spot/i, `${r}: the planned ride is loaded`);
    assert.deepEqual(page.errors, []);
    await page.context().close();
  }
  // A coach workout loaded on a day with a planned ride: Today shows and starts that one; once it is discarded, the plan is back.
  page = await openPhone(browser);
  await seedPlan(page, 'ride');
  await page.evaluate(() => ApexNative.shell.go('train/coach'));
  await page.evaluate(() => app.loadWorkoutObjectIntoCockpit({ id: 'probe', title: 'Coach Probe', durationMin: 30, intervals: [{ duration: 900, pctFtp: 55 }, { duration: 900, pctFtp: 70 }] }));
  assert.equal(await route(page), 'ride');
  assert.equal(await page.locator('.av-plan .av-plan-title').getAttribute('title'), 'Coach Probe');
  await tap(page, '#avStartRide');
  await page.waitForFunction(() => ApexNative.shell.current.route === 'ride/live');
  assert.equal(await page.evaluate(() => app.currentWorkout.title), 'Coach Probe', 'the loaded workout starts, not the planned ride');
  await page.evaluate(() => { app.resetWorkout(false); ApexNative.shell.go('you'); ApexNative.shell.go('ride'); });
  assert.match(await page.locator('.av-plan').first().innerText(), /My Training[\s\S]*Sweet spot/);
  await tap(page, '#avStartRide');
  await page.waitForFunction(() => ApexNative.shell.current.route === 'ride/live');
  assert.match(await page.evaluate(() => app.currentWorkout.title), /sweet spot/i, 'after a discard the planned ride starts again');
  assert.deepEqual(page.errors, []);
  await page.context().close();
  // Two sessions on one day: the lift comes first, the planned ride can still be started from here.
  page = await openPhone(browser);
  await seedPlan(page, 'ride');
  await page.evaluate(() => { const t = app.trainingState(), T = VeloTraining, d = app.localDayKey(new Date()), m = T.mondayOf(d), w = t.weeks[m];
    app.saveTraining({ ...t, weeks: { ...t.weeks, [m]: { ...w, sessions: [...w.sessions, { id: 'two', date: d, sport: 'lift', kind: 'upperB', title: 'Upper body, second day', min: 50 }] } } }); ApexNative.shell.go('train/plan'); });
  assert.match(await page.locator('#avPlanDay').innerText(), /^Today\s+Upper body[\s\S]*Sweet spot ride/);
  assert.ok(await page.locator('#avPlanRide').isVisible());
  await page.evaluate(() => ApexNative.shell.go('ride'));
  assert.match(await page.locator('.av-plan').first().innerText(), /Upper body[\s\S]*Also today: Sweet spot ride[\s\S]*Open session/);
  await tap(page, '#avStartRide');
  await page.waitForFunction(() => ApexNative.shell.current.route === 'ride/live');
  assert.match(await page.evaluate(() => app.currentWorkout.title), /sweet spot/i);
  assert.deepEqual(page.errors, []);
  await page.context().close();
  // A day without a session.
  page = await openPhone(browser);
  await seedPlan(page, null);
  assert.match(await page.locator('.av-plan').first().innerText(), /Rest day|Done for today/);
  assert.deepEqual(page.errors, []);
  await page.context().close();
}]);

/** The made-up dated plan of the root tests, begun two weeks ago, with today's session of `sport` (an event: today's own). */
const { samplePlan } = require('../../tests/sample-plan.cjs');
const seedYear = (page, { sport = 'lift', weeksAgo = 2, follow = true } = {}) => page.evaluate(({ plan, sport, weeksAgo, follow }) => {
  document.getElementById('firstRunHelp').hidden = true;
  const T = VeloTraining, today = app.localDayKey(new Date()), monday = T.addDays(T.mondayOf(today), -7 * weeksAgo), move = (d) => T.addDays(monday, T.diff(plan.start, d));
  const wanted = { lift: 'liftA', run: 'run', ride: 'key', event: 'event' }[sport], all = JSON.parse(JSON.stringify(plan));
  for (const w of all.weeks) { // today's weekday gets the session under test, whatever day the tests run on
    const s = w.s.find((x) => (x.role || (x.ride ? 'key' : 'run')) === wanted), other = w.s.find((x) => x.d === T.dow(today));
    if (s && other && other !== s) other.d = s.d;
    if (s) s.d = T.dow(today);
    w.s.sort((a, b) => a.d - b.d); w.start = move(w.start);
  }
  Object.assign(all, { start: move(plan.start), end: move(plan.end), tips: { [move(plan.start)]: plan.tips[plan.start] }, targets: plan.targets.map((t) => ({ ...t, day: move(t.day) })) });
  const own = VeloYearPlan.read(JSON.stringify(all));
  if (follow) app.followYearPlan(own); else return JSON.stringify(all);
  ApexNative.shell.go('you'); ApexNative.shell.go('ride');
}, { plan: samplePlan(), sport, weeksAgo, follow });

FLOWS.push(['my training: a dated plan of the rider\'s own is loaded, followed on Today, Train and My Training, and changed by the coach only after a yes', async (browser) => {
  // Loading the file: what is in it is shown first; before its first day the app says when it starts.
  let page = await openPhone(browser, { route: 'train/my' });
  const file = await seedYear(page, { weeksAgo: -1, follow: false });
  await page.setInputFiles('#trPlanInput', { name: 'plan.json', mimeType: 'application/json', buffer: Buffer.from(file) });
  await page.locator('.tr-planname').waitFor();
  assert.match(await page.locator('#trPlanFile').innerText(), /Spring[\s\S]*12 weeks/);
  let s = await sweep(page); assert.deepEqual(s.small, []); assert.ok(s.overflowX <= 0);
  await tap(page, '[data-tr="plan-use"]');
  assert.equal(await route(page), 'train/my');
  assert.match(await page.locator('#view-training').innerText(), /start/i);
  s = await sweep(page); assert.deepEqual(s.small, []); assert.ok(s.overflowX <= 0);
  await page.evaluate(() => ApexNative.shell.go('ride'));
  assert.match(await page.locator('.av-plan').first().innerText(), /starts on/);
  assert.deepEqual(page.errors, []);
  await page.context().close();

  // Under way: today's session everywhere, nothing too small to touch, everything readable under every sky.
  for (const [sport, words] of [['lift', /Squat day/], ['run', /run/i], ['ride', /Sweet spot/i], ['event', /Lake ride/]]) {
    page = await openPhone(browser);
    await seedYear(page, { sport, weeksAgo: sport === 'event' ? 11 : 2 });
    assert.match(await page.locator('.av-plan').first().innerText(), words, `Today: ${sport}`);
    for (const r of ['ride', 'train/plan', 'train/my', 'train/my/week', 'train/my/plan', 'train/my/goals', 'train/my/settings', 'train/coach']) {
      await page.evaluate((to) => { ApexNative.shell.go(to); scrollTo(0, 0); }, r);
      s = await sweep(page); assert.deepEqual(s.small, [], `${sport}, ${r}`); assert.ok(s.overflowX <= 0, `${sport}, ${r}: no sideways scroll`);
    }
    await page.evaluate(() => ApexNative.shell.go('train/my'));
    assert.match(await page.locator('.av-tr-session').first().innerText(), words, `My Training: ${sport}`);
    await tap(page, '[data-av-seg="train/my/plan"]');
    assert.ok(await page.locator('#trYear').isVisible()); assert.ok(await page.locator('#trCoach').isVisible());
    await tap(page, '[data-av-seg="train/my"]');
    await screenshot(page, `my-plan-${sport}`);
    for (const sky of sport === 'lift' ? ['dawn', 'day', 'dusk', 'night'] : ['day']) for (const r of ['train/my', 'train/my/plan', 'ride']) {
      await page.evaluate(({ k, to }) => { ApexNative.scene.choice = k; ApexNative.shell.go(to); scrollTo(0, 0); }, { k: sky, to: r });
      await skySettled(page);
      assert.deepEqual((await page.evaluate(SKY_TEXTS)).filter((t) => t.contrast < (t.large ? 3 : 4.5)), [], `${sport}, ${sky}, ${r}: readable`);
    }
    // Each day has its own hills: the long headline of an event stays readable whether or not they stand before the sun.
    if (sport === 'event') for (const sky of ['dawn', 'day', 'dusk', 'night']) {
      await page.evaluate((k) => { ApexNative.scene.choice = k; ApexNative.shell.go('train/my'); scrollTo(0, 0); }, sky);
      await skySettled(page);
      for (let day = 0; day < 24; day++) {
        await page.evaluate((n) => { const scene = ApexNative.scene; scene.refresh(true); scene.spec.seed = n * 37 + 1; scene.paint(); }, day);
        assert.deepEqual((await page.evaluate(SKY_TEXTS)).filter((t) => t.contrast < (t.large ? 3 : 4.5)), [], `event, ${sky}, landscape ${day}: readable`);
      }
    }
    if (sport === 'lift') {
      // The coach, without an AI key: a few plain words become a change that waits for a yes.
      await page.evaluate(() => ApexNative.shell.go('train/my/plan'));
      await page.locator('#trCoachWords').fill('This week is very busy');
      await tap(page, '#trCoachForm [type="submit"]');
      const offer = page.locator('#trCoach .av-tr-sg', { hasText: 'easier' }); await offer.waitFor();
      const week = () => page.evaluate(() => { const t = app.trainingState(); return (t.weeks[VeloTraining.mondayOf(app.localDayKey(new Date()))] || {}).as; });
      assert.equal(await week(), undefined);
      await offer.locator('[data-tr="accept"]').tap();
      assert.equal(await week(), 'easy');
    }
    if (sport === 'ride') {
      await page.evaluate(() => ApexNative.shell.go('ride'));
      await tap(page, '#avStartRide');
      await page.waitForFunction(() => ApexNative.shell.current.route === 'ride/live');
      assert.match(await page.evaluate(() => app.currentWorkout.title), /sweet spot/i);
    }
    assert.deepEqual(page.errors, []);
    await page.context().close();
  }
}]);

/** Everything the one long page of My Training had, and the part that has it now: [what, route, selector, tap first]. */
const MY_PARITY = [
  ['today: the session, leave it out', 'train/my', '.av-tr-session [data-tr="skip"]'],
  ['today: how it feels', 'train/my', '[data-tr="feel"][data-v="3"]', '.av-tr-check:not([open]) > summary'],
  ['today: leg soreness', 'train/my', '[data-tr="legs"][data-v="3"]', '.av-tr-check:not([open]) > summary'],
  ['today: pain or illness', 'train/my', '[data-tr="issue"][data-v="pain"]', '.av-tr-check:not([open]) > summary'],
  ['today: weight', 'train/my', '#trWeight', '.av-tr-check:not([open]) > summary'],
  ['today: protein', 'train/my', '#trProtein', '.av-tr-check:not([open]) > summary'],
  ['today: ask the coach', 'train/my', '[data-tr="coach"]', '.av-tr-check:not([open]) > summary'],
  ['settings', 'train/my', '#avTrSettings'],
  ['week: every day', 'train/my/week', '.av-tr-day:nth-of-type(7)'],
  ['week: a session', 'train/my/week', '.av-tr-item[data-tr="open"]'],
  ['week: turn to another', 'train/my/week', '#trNext'],
  ['week: tiredness left', 'train/my/week', '.av-tr-tired .av-tr-levels'],
  ['plan: the coach', 'train/my/plan', '#trCoach .tr-say'],
  ['plan: tell the coach what changed', 'train/my/plan', '#trCoachForm [type="submit"]'],
  ['plan: undo a change', 'train/my/plan', '#trCoach [data-tr="move-undo"]', '#trCoach .pc-more:not([open]) > summary'],
  ['plan: the year', 'train/my/plan', '#trYearRange'],
  ['plan: open a week of it', 'train/my/plan', '[data-tr="plan-week"]'],
  ['goals: plan and you', 'train/my/goals', '#trYou .tr-goal'],
  ['goals: strength, weight, protein', 'train/my/goals', '#trGoals .av-tr-boxes'],
  ['goals: sets per muscle', 'train/my/goals', '#trGoals h4'],
  ['goals: the research', 'train/my/goals', '.tr-science > summary']
];

FLOWS.push(['my training: four short parts hold all of it; of two sessions on one day one is left out and put back alone; the Calendar and the year open the week', async (browser) => {
  const page = await openPhone(browser);
  await seedYear(page, { sport: 'lift' });
  // Two sessions a day where the weekly rules and the dated plan share a week, both saved under one id by earlier versions, and changes made by themselves.
  const { monday, day } = await page.evaluate(() => {
    const T = VeloTraining, today = app.localDayKey(new Date()), monday = T.mondayOf(today), t = app.trainingState(), w = t.weeks[monday];
    const day = T.addDays(monday, T.dow(today) === 6 ? 5 : 6), last = w.sessions.find((s) => s.sport === 'ride' && s.year), own = { ...last, id: `${monday}_easy`, date: day, skipped: false };
    const rule = { id: `${monday}_easy`, date: day, sport: 'run', kind: 'run', title: 'Easy run of the rules', min: 30 };
    const sessions = [...w.sessions.filter((s) => s !== last && s.date !== day), rule, own];
    const moves = Object.fromEntries([1, 2, 3, 4].map((n) => [`probe_${n}`, { day: today, at: n, monday, title: `Change ${n}`, reason: 'A probe.', was: [] }]));
    localStorage.setItem(T.KEY, JSON.stringify({ ...T.compact(t, today), weeks: { ...t.weeks, [monday]: { ...w, sessions } }, moves, log: { [today]: { feel: 3, legs: 1, at: 1 } } }));
    app._training = null; ApexNative.shell.go('you');
    return { monday, day };
  });
  const missing = [];
  for (const [what, r, sel, first] of MY_PARITY) {
    await page.evaluate((to) => { ApexNative.shell.go('you'); ApexNative.shell.go(to); }, r);
    if (first && await page.locator(first).count()) await tap(page, first);
    const loc = page.locator(sel).first();
    if (!((await loc.count()) > 0 && (await loc.isVisible()))) missing.push(`${what} (${r}: ${sel})`);
    assert.ok((await sweep(page)).overflowX <= 0, what);
  }
  assert.deepEqual(missing, [], 'missing from My Training');
  for (const [r, screens] of [['train/my', 2], ['train/my/week', 2.2], ['train/my/plan', 2.4], ['train/my/goals', 2.6]]) {
    await page.evaluate((to) => { ApexNative.shell.go('you'); ApexNative.shell.go(to); }, r);
    const h = await page.evaluate(() => document.documentElement.scrollHeight);
    assert.ok(h <= 852 * screens, `${r} is ${h} px, over ${screens} screens`);
  }

  // Two sessions on one day: each is its own.
  await page.evaluate(() => ApexNative.shell.go('train/my/week'));
  const both = () => page.evaluate(({ monday, day }) => app.trainingState().weeks[monday].sessions.filter((s) => s.date === day).map((s) => [s.sport, !!s.skipped]).sort(), { monday, day });
  const run = page.locator('.av-tr-item', { hasText: 'Easy run of the rules' });
  assert.deepEqual(await both(), [['ride', false], ['run', false]]);
  await run.tap(); await tap(page, '.tr-detail [data-tr="skip"][data-v="1"]');
  assert.deepEqual(await both(), [['ride', false], ['run', true]], 'only the run is left out');
  assert.match(await run.innerText(), /Skipped/); assert.equal(await page.locator('.av-tr-item.skipped').count(), 1);
  await tap(page, '.tr-detail [data-tr="skip"][data-v="0"]');
  assert.deepEqual(await both(), [['ride', false], ['run', false]], 'and put back alone');

  // Deleting one takes only that one out; Undo brings it back, and nothing else of it is shown.
  const gone = () => page.evaluate(({ monday }) => app.trainingState().weeks[monday].sessions.filter((s) => s.removed).map((s) => s.title), { monday });
  await tap(page, '.tr-detail [data-tr="delete"]');
  assert.deepEqual(await gone(), ['Easy run of the rules']); assert.equal(await run.count(), 0);
  assert.match(await page.locator('.toast-msg', { hasText: 'Deleted:' }).last().innerText(), /Easy run of the rules on \w+day, \w+ \d+/);
  await page.locator('.toast-action').last().tap();
  assert.deepEqual(await gone(), []); assert.equal(await run.count(), 1);
  if (!(await page.locator('.tr-detail').count())) await run.tap();
  await tap(page, '.tr-detail [data-tr="delete"]');
  assert.equal(await page.locator('.tr-removed, [data-tr="undelete"]').count(), 0, 'no list of deleted sessions');
  let sw = await sweep(page); assert.deepEqual(sw.small, []); assert.ok(sw.overflowX <= 0);
  await page.locator('.toast-action').last().tap();
  assert.deepEqual(await gone(), []); assert.equal(await run.count(), 1);

  // The same from the Calendar: every planned session of the week has its own Delete, big enough for a finger.
  await page.evaluate(({ day }) => { ApexNative.shell.go('train/calendar'); app.showCalendarWeek(day); }, { day });
  const del = page.locator('.pc-wrap', { hasText: 'Easy run of the rules' }).locator('[data-plan-del]').first();
  await del.scrollIntoViewIfNeeded();
  const box = await del.boundingBox(); assert.ok(box.width >= 44 && box.height >= 44, JSON.stringify(box));
  sw = await sweep(page); assert.deepEqual(sw.small, []); assert.ok(sw.overflowX <= 0);
  await del.tap();
  assert.deepEqual(await gone(), ['Easy run of the rules']); assert.equal(await route(page), 'train/calendar', 'it deletes, it does not open the session');
  assert.equal(await page.locator('.pc-wrap', { hasText: 'Easy run of the rules' }).count(), 0);
  await page.locator('.toast-action').last().tap(); assert.deepEqual(await gone(), []);
  await page.evaluate(() => ApexNative.shell.go('train/my/week'));

  // Undo keeps the list open and takes one change back.
  await tap(page, '[data-av-seg="train/my/plan"]'); await tap(page, '#trCoach .pc-more > summary');
  const undo = page.locator('#trCoach [data-tr="move-undo"]'), n = await undo.count();
  assert.ok(n >= 4); await undo.first().tap();
  assert.equal(await undo.count(), n - 1); assert.ok(await undo.first().isVisible(), 'the list is still open');

  // The year opens a week in the Week part; Back from the settings returns to the part they were opened from.
  await tap(page, '[data-tr="plan-week"]'); assert.equal(await route(page), 'train/my/week'); assert.ok(await page.locator('#trWeek').isVisible());
  await tap(page, '[data-av-seg="train/my/goals"]'); await tap(page, '#avTrSettings'); assert.equal(await route(page), 'train/my/settings');
  await back(page); assert.equal(await route(page), 'train/my/goals'); await back(page); assert.equal(await route(page), 'train/plan');
  // A far week that was looked at is not where Week starts the next time; a new day asks how the rider feels, on a page left open too.
  await page.evaluate(() => { ApexNative.shell.go('train/my/week'); app._trWeek = 5; app.renderTraining(); });
  assert.match(await page.locator('#trWeek h3').innerText(), /Week of/);
  await tap(page, '[data-av-seg="train/my"]');
  assert.equal(await page.locator('.av-tr-check[open]').count(), 0, 'answered today');
  await page.evaluate(() => { app.saveTraining({ ...app.trainingState(), log: {} }); ApexNative.training.checkDay = 'yesterday'; app.renderTraining(); });
  assert.equal(await page.locator('.av-tr-check[open]').count(), 1);
  await tap(page, '[data-av-seg="train/my/week"]'); assert.match(await page.locator('#trWeek h3').innerText(), /This week/);
  // A session in the Calendar opens in its week, of the rider's plan and of the weekly rules.
  for (const title of ['Easy run of the rules', null]) {
    await page.evaluate(({ day }) => { ApexNative.shell.go('train/calendar'); app.showCalendarWeek(day); }, { day });
    const card = page.locator(`[data-training][data-date="${day}"]`, title ? { hasText: title } : { hasNotText: 'Easy run of the rules' }).first();
    await card.scrollIntoViewIfNeeded(); await card.tap();
    assert.equal(await route(page), 'train/my/week'); assert.ok(await page.locator('.tr-detail').isVisible(), title || 'the plan');
  }
  assert.deepEqual(page.errors, []);
  await page.context().close();
}]);

if (require.main === module) {
  (async () => {
    // Every flow opens its own phone (context), so several run at once, each worker in a browser of its own.
    // The last flows are the longest: they start first. APEX_TEST_WORKERS=1 runs one at a time.
    const only = process.argv[2], queue = FLOWS.filter(([name]) => !only || name.includes(only)).reverse(), t0 = Date.now();
    const workers = Math.min(queue.length, Math.max(1, Number(process.env.APEX_TEST_WORKERS) || Math.min(4, os.availableParallelism())));
    if (!queue.length) { console.error(`No flow matches "${only}"`); process.exit(1); }
    const total = queue.length, slow = [];
    let failed = 0;
    await Promise.all(Array.from({ length: workers }, async () => {
      const browser = await chromium.launch({ executablePath });
      while (queue.length) {
        const [name, fn] = queue.shift(), from = Date.now();
        try { await fn(browser); step(name); } catch (e) { failed++; console.error('not ok -', name, '\n', e); }
        slow.push([Date.now() - from, name]);
      }
      await browser.close();
    }));
    slow.sort((a, b) => b[0] - a[0]).slice(0, 5).forEach(([ms, name]) => console.log(`  ${(ms / 1000).toFixed(1)} s  ${name.slice(0, 90)}`));
    if (failed) { console.error(`phone-ux: ${failed} of ${total} failed`); process.exit(1); }
    console.log(`phone-ux: all ${total} checks passed in ${Math.round((Date.now() - t0) / 1000)} s`);
  })();
} else module.exports.FLOWS = FLOWS;
