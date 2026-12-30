/* Nothing runs over its frame with real riding data: long titles, 4-digit power, every kind of activity.
 * The other layout review (ui-responsive-review.cjs) looks at the pages mostly empty. */
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { fixture } = require('./sqlite-fixture.cjs');

const LONG = 'Threshold progression — sustained climbing preparation';
const today = new Date(); today.setHours(9, 0, 0, 0);
const ago = (d) => new Date(+today - d * 864e5).toISOString();
function rides() {
  const list = [], start = Date.parse(ago(0));
  // Matching efforts with a slowly rising heart rate: the review shows its longest line, heart-rate drift over intervals.
  const samples = Array.from({ length: 3600 }, (_, k) => {
    const on = k % 900 < 600 && k > 600;
    return { time: k + 1, timestamp: start + k * 1000, power: (on ? 203 : 107) + (k % 7), hr: Math.round(118 + (on ? 34 : 12) * (1 - Math.exp(-(k % 900) / 90)) + k / 900), cadence: 88 + (k % 5), target: on ? 201 : 107, left: 49 };
  });
  for (let i = 0; i < 12; i++) list.push({ id: `r${i}`, date: ago(i * 2), title: LONG, name: LONG, profileName: 'Rider', duration: 3600, durationMin: 60, avgWatts: 172, np: 181, maxWatts: 412, if: .88, tss: 78, kj: 619, distanceKm: 31, avgHr: 128, maxHr: 160, avgCadence: 86, ftpAtRide: 205, source: 'APEX VELO Cockpit', ...(i ? {} : { samples, samplesCount: 3600 }) });
  list.push({ id: 'lift', date: ago(0), activityType: 'strength', sportType: 'WeightTraining', title: 'Legs and overhead press (heavy)', duration: 3300, tss: 0, strengthTss: 50, heavyLegs: true });
  list.push({ id: 'walk', date: ago(0), activityType: 'walk', sportType: 'Walk', title: 'Lunch walk with the dog around the reservoir', duration: 2700, tss: 0, distanceKm: 3.8 });
  return list;
}

(async () => {
  const f = await fixture(), browser = await chromium.launch(require('./browser-options.cjs'));
  try {
    const first = await (await fetch(`${f.base}/api/storage`)).json();
    const settings = { apex_velo_profiles: JSON.stringify([{ id: 'p', name: 'Rider', ftp: 205, weightKg: 78, maxHr: 185 }]), apex_velo_active_prof_id: 'p', apex_strava_autocheck: 'false' };
    const saved = await fetch(`${f.base}/api/storage/migrate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision: first.revision, operationId: 'fixture_operation_visual_fit', rides: rides(), settings, dbSettings: [] }) });
    assert.equal(saved.status, 200, 'the test rides are stored');
    const errors = [];

    const check = async (width, height) => {
      const context = await browser.newContext({ reducedMotion: 'reduce', serviceWorkers: 'block' }), page = await context.newPage(), at = `${width}x${height}`;
      page.on('pageerror', (e) => errors.push(`${at}: ${e.message}`));
      await page.setViewportSize({ width, height });
      await page.goto(f.base);
      await page.waitForFunction(() => window.app && window.VeloStorage?.enabled && app.completedWorkouts.length >= 14);
      const wider = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

      // The power number and its W stay inside the ring, in the cockpit and in Focus mode.
      for (const focus of [false, true]) {
        await page.evaluate((on) => { app.switchTab('cockpit'); if (on) app.toggleFocusMode(); }, focus);
        for (const watts of ['888', '1888']) {
          const gap = await page.evaluate(async (w) => {
            const n = document.getElementById('valInstantPower'); n.textContent = w;
            await new Promise((r) => setTimeout(r, 150));
            const unit = document.querySelector('.hud-hero-unit').getBoundingClientRect(), a = n.getBoundingClientRect(), ring = document.querySelector('.ss-ring').getBoundingClientRect();
            const cx = ring.left + ring.width / 2, cy = ring.top + ring.height / 2, inner = ring.width * 151 / 400;
            return Math.min(inner - Math.hypot(a.left - cx, a.top + a.height * .85 - cy), inner - Math.hypot(unit.right - cx, unit.bottom - 6 - cy));
          }, watts);
          assert.ok(gap >= 0, `${at}${focus ? ' focus' : ''}: ${watts} W runs ${Math.round(-gap)} px over the power ring`);
        }
        assert.ok(await wider() <= 1, `${at}${focus ? ' focus' : ''}: the cockpit scrolls sideways`);
      }
      await page.evaluate(() => app.toggleFocusMode());

      // Another page opens at its top, and its title starts below the menu.
      const top = await page.evaluate(() => { scrollTo({ top: 300, behavior: 'instant' }); app.switchTab('history'); app.showHistoryPanel('rides'); return scrollY; });
      assert.equal(top, 0, `${at}: History opens ${top} px down`);
      const title = await page.evaluate(() => { return document.querySelector('main').getBoundingClientRect().top - Math.max(...[...document.querySelectorAll('.app-header, .header-nav')].map((e) => e.getBoundingClientRect()).filter((r) => r.top < innerHeight / 2).map((r) => r.bottom)); });
      assert.ok(title >= -1, `${at}: the menu covers ${Math.round(-title)} px of the page`);
      const table = await page.evaluate(() => { const t = document.querySelector('#view-history .table-scroll'); return t.scrollWidth - t.clientWidth; });
      assert.ok(table <= 1, `${at}: the history table is ${table} px wider than its card`);

      // Calendar: a title with an icon ends in dots, like every other one.
      await page.evaluate(() => { app.switchTab('calendar'); document.querySelector('#calPresetPills [data-preset="1week"]').click(); });
      const cards = await page.locator('#calendarGrid .act-card .crc-title').evaluateAll((all) => all.map((e) => { const s = getComputedStyle(e); return { text: e.textContent, fine: e.scrollWidth <= e.clientWidth + 1 || (s.display === 'block' && s.textOverflow === 'ellipsis') }; }));
      assert.ok(cards.length >= 2, `${at}: the lift and the walk are in the week`);
      assert.deepEqual(cards.filter((c) => !c.fine), [], `${at}: calendar titles are cut without dots`);

      // Ride review: every label is readable and nothing sticks out of its card.
      await page.evaluate(() => app.showRideSummaryById('r0'));
      await page.waitForSelector('#rideSummaryModal.open .insight-chips .decoupling');
      const review = await page.evaluate(() => {
        const modal = document.querySelector('#rideSummaryModal .modal-content').getBoundingClientRect();
        return {
          cut: [...document.querySelectorAll('#rideSummaryModal .metric-cell-lbl')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent),
          out: [...document.querySelectorAll('#rideSummaryModal .insight-chips > *, #rideSummaryModal .modal-header button:not([hidden])')].filter((e) => { const r = e.getBoundingClientRect(), box = e.closest('.review-block')?.getBoundingClientRect() || modal; return r.right > box.right || r.left < box.left; }).map((e) => e.textContent.trim() || e.id),
          rows: new Set([...document.querySelectorAll('#rideSummaryModal .modal-header button:not([hidden])')].map((e) => { const r = e.getBoundingClientRect(); return Math.round((r.top + r.bottom) / 2); })).size,
        };
      });
      assert.deepEqual(review.cut, [], `${at}: labels are cut in the ride review`);
      assert.deepEqual(review.out, [], `${at}: these stick out in the ride review`);
      assert.equal(review.rows, 1, `${at}: the ride review's buttons are in one row`);
      await context.close();
      console.log(`${at} fits`);
    };
    await Promise.all([[1440, 900], [1024, 768], [880, 700], [768, 1024], [390, 844]].map((size) => check(...size)));
    assert.deepEqual(errors, [], 'no page errors');
  } finally { await browser.close(); await f.stop?.(); }
})().catch((e) => { console.error(e); process.exit(1); });
