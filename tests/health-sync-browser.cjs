// History > Import & Sync > Sync health & sleep, in a disposable browser. Every request is intercepted; no rider server is contacted.
const { chromium } = require('playwright'), fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..'), origin = 'http://apex-health.local';
const out = path.join(root, 'test-output/health-sync'); fs.mkdirSync(out, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.ico': 'image/x-icon' };
const p2 = (n) => String(n).padStart(2, '0');
const day = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
(async () => {
  const browser = await chromium.launch(require('./browser-options.cjs'));
  const now = new Date(), today = day(now), yesterday = day(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  const body = { data: { metrics: [
    { name: 'resting_heart_rate', units: 'count/min', data: [{ date: `${today} 06:00:00 +0100`, qty: 47 }] },
    { name: 'heart_rate_variability', units: 'ms', data: [{ date: `${today} 04:00:00 +0100`, qty: 72 }] },
    { name: 'sleep_analysis', units: 'hr', data: [{ totalSleep: 7.5, deep: 1.3, rem: 1.9, core: 4.3, sleepStart: `${yesterday} 23:00:00 +0100`, sleepEnd: `${today} 06:50:00 +0100` }] }
  ] } };
  let inbox = [], down = false; const acked = [], errors = [];
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' });
    await context.route(origin + '/**', async route => {
      const u = new URL(route.request().url());
      if (u.pathname.startsWith('/api/health/')) {
        if (down) return route.abort();
        let data = { ok: true };
        if (u.pathname === '/api/health/inbox') data = { files: inbox, remaining: 0 };
        else if (u.pathname === '/api/health/status') data = { token: 'fixture', urls: [], phoneUrls: [], port: 8080, inbox: inbox.length, received: 1, lastReceived: now.toISOString() };
        else if (u.pathname === '/api/health/ack') { acked.push(...JSON.parse(route.request().postData()).names); inbox = []; }
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) });
      }
      if (u.pathname.startsWith('/api/')) return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, configured: false, models: [], providers: [] }) });
      const rel = u.pathname === '/' ? 'index.html' : u.pathname.slice(1), file = path.resolve(root, rel);
      if (!file.startsWith(root + path.sep) || rel.startsWith('.') || rel.startsWith('data/') || !fs.existsSync(file)) return route.fulfill({ status: 404, body: '' });
      return route.fulfill({ body: fs.readFileSync(file), contentType: types[path.extname(file)] || 'text/plain' });
    });
    const page = await context.newPage(); page.on('pageerror', e => errors.push(e.message));
    await page.goto(origin); await page.waitForFunction(() => window.app && window.app.completedWorkouts);
    await page.waitForTimeout(2500); // the start-up check is over, so only the button collects what comes next
    await page.evaluate(() => { app.switchTab('history'); app.showHistoryPanel('sync'); });
    const text = (id) => page.locator(id).innerText();
    const settled = () => page.waitForFunction(() => !document.getElementById('btnHealthSync').disabled && document.getElementById('healthSyncResult').textContent);
    await page.waitForFunction(() => /none yet/.test(document.getElementById('healthSyncStatus').textContent));

    inbox = [{ name: 'hae_1.json', body }];
    await page.locator('#btnHealthSync').click(); await settled();
    assert.equal(await text('#healthSyncResult'), 'Health sync complete: 1 export, 3 new readings.');
    assert.deepEqual(acked, ['hae_1.json']);
    const status = await text('#healthSyncStatus');
    assert.match(status, /7:30 sleep/); assert.match(status, /HRV 72 ms/); assert.match(status, /resting HR 47 bpm/); assert.match(status, /1\/56 nights/);
    await page.locator('#healthSyncCard').scrollIntoViewIfNeeded(); await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(out, 'desktop.png') });

    await page.locator('#btnHealthSync').click(); await settled();
    assert.equal(await text('#healthSyncResult'), 'Nothing new waiting from the iPhone.');

    down = true;
    await page.locator('#btnHealthSync').click(); await settled();
    assert.ok(await page.locator('#healthSyncResult.sync-error').count(), 'a failed sync is shown as one');
    assert.equal(await text('#healthSyncResult'), 'Local server not reachable.');
    assert.match(await text('#healthSyncStatus'), /not reachable/);
    down = false;

    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('#healthSyncCard').scrollIntoViewIfNeeded(); await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(out, 'phone-width.png') });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no sideways scroll');
    await page.locator('#btnHealthSyncSetup').click();
    assert.ok(await page.locator('#healthSettings').isVisible());
    assert.deepEqual(errors, []);
    console.log('ok  health sync card');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
