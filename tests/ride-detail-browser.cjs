// Per-second samples of saved rides in a real browser against a real (disposable) server: the page starts without
// them, loads them when a view needs them, and no edit, export, Strava sync, undo, phone sync or failure loses one.
const assert = require('node:assert/strict');
const fs = require('node:fs'), crypto = require('node:crypto');
const { chromium } = require('playwright');
const { fixture } = require('./sqlite-fixture.cjs');

const DAY = 86400000, noon = new Date(); noon.setHours(12, 0, 0, 0);
const at = (daysAgo) => noon.getTime() - daysAgo * DAY;
const samples = (start, n, watts) => Array.from({ length: n }, (_, i) => ({ time: i + 1, timestamp: start + (i + 1) * 1000, power: watts + (i % 9), hr: 130 + (i % 6), cadence: 88, target: i % 600 < 300 ? watts : watts - 60 }));
const appRide = (id, daysAgo, n, extra = {}) => ({ id, source: 'APEX VELO Cockpit', title: `Recorded ${id}`, date: new Date(at(daysAgo)).toISOString(), profileName: 'Fixture', duration: n, durationMin: Math.round(n / 60),
  np: 204, avgWatts: 203, maxWatts: 211, tss: 40, if: '0.82', kj: Math.round(n * 0.203), ftpAtRide: 250, avgHr: 132, maxHr: 135, samplesCount: n, samples: samples(at(daysAgo), n, 200), ...extra });
const activity = (id, daysAgo, sec, extra = {}) => ({ id, name: `Strava ${id}`, sport_type: 'VirtualRide', type: 'VirtualRide', start_date: new Date(at(daysAgo)).toISOString(), moving_time: sec, elapsed_time: sec,
  distance: sec * 9, average_watts: 183, weighted_average_watts: 184, kilojoules: Math.round(sec * 0.183), device_watts: true, trainer: true, description: '', calories: 400, ...extra });
const streams = (n, watts) => ({ time: { data: Array.from({ length: n }, (_, i) => i) }, watts: { data: Array.from({ length: n }, (_, i) => watts + (i % 5)) } });

(async () => {
  const f = await fixture(), browser = await chromium.launch(require('./browser-options.cjs')), errors = [];
  const disk = async () => (await (await fetch(f.base + '/api/storage')).json()).rides;
  // Every field of every ride, whatever their order; the samples as a checksum, so a difference stays readable.
  const text = (rides) => rides.map(r => JSON.stringify(Object.keys(r).sort((a, b) => (b === 'id') - (a === 'id') || (a < b ? -1 : 1))
    .map(k => [k, k === 'samples' && r[k] ? crypto.createHash('sha1').update(JSON.stringify(r[k])).digest('hex') : r[k]]))).sort();
  try {
    // ---- a history as an earlier version of the app stored it -------------------------------------------
    const seed = [appRide('ck_new', 3, 2400), appRide('ck_linked', 5, 1500, { strava: { state: 'sent', activityId: '900', sentAt: 1 } }),
      appRide('ck_short', 6, 40), ...Array.from({ length: 12 }, (_, i) => appRide('old_' + i, 200 + i * 3, 1300)), { ...appRide('no_detail', 90, 1800), samples: undefined, samplesCount: 0 }];
    const settings = { apex_velo_profiles: JSON.stringify([{ id: 'p', name: 'Fixture', ftp: 250, weightKg: 70, maxHr: 185 }]), apex_velo_active_prof_id: 'p', apex_strava_autocheck: 'false' };
    const first = await (await fetch(f.base + '/api/storage')).json();
    const migrated = await fetch(f.base + '/api/storage/migrate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision: first.revision, operationId: 'fixture_operation_seed', rides: seed, settings, dbSettings: [] }) });
    assert.equal(migrated.status, 200, await migrated.text());
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block', acceptDownloads: true });
    const page = await context.newPage(); page.setDefaultTimeout(20000);
    page.on('pageerror', e => errors.push(e.message)); page.on('dialog', d => d.accept());
    let strava = [], streamsOf = {}; const uploads = [];
    await page.route('**/api/strava/sync?*', r => {
      const q = new URL(r.request().url()).searchParams;
      if (q.get('streams')) return r.fulfill({ json: streamsOf[q.get('streams')] ? { streams: streamsOf[q.get('streams')] } : { missing: true } });
      if (q.get('ids')) return r.fulfill({ json: { activities: strava.filter(a => q.get('ids').split(',').includes(a.id)) } });
      return r.fulfill({ json: { activities: strava.map(({ description, calories, ...a }) => a) } });
    });
    await page.route('**/api/strava/upload', r => { uploads.push(r.request().postDataJSON()); return r.fulfill({ json: { state: 'sent', activityId: '4711' } }); });
    const open = async () => { await page.goto(f.base); await page.waitForFunction(() => window.app && VeloStorage.enabled); await page.evaluate(() => VeloStorage.flush()); };
    const inMemory = () => page.evaluate(() => app.completedWorkouts.filter(r => r.samples?.length).map(r => r.id));
    const flush = () => page.evaluate(() => VeloStorage.flush());
    await open();

    // ---- the start: every ride, no samples, complete analytics ------------------------------------------
    const start = await page.evaluate(() => ({ onDemand: VeloStorage.onDemand, rides: app.completedWorkouts.length, full: app.completedWorkouts.filter(r => 'samples' in r).length,
      summaries: app.completedWorkouts.filter(r => VeloRideSummary.get(r)).length, entries: app.powerEntries().length, overlay: !!document.getElementById('storagePreparing') }));
    assert.deepEqual(start, { onDemand: true, rides: 16, full: 0, summaries: 15, entries: 15, overlay: false });
    const original = await disk();
    assert.deepEqual(original, JSON.parse(JSON.stringify(seed)), 'opening the app changes no stored ride');

    // ---- one ride: review, stepping, export --------------------------------------------------------------
    await page.evaluate(() => app.showRideSummaryById('ck_new'));
    await page.locator('#rideSummaryModal.open').waitFor();
    await page.waitForFunction(() => !!app.currentScrubChart);
    assert.ok(await page.locator('#intervalDiagnosis, .inspector-header-stats').count() > 0);
    const [fitFile] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => { app.releaseRideDetail(app._viewedRides.splice(0)); app.exportFitForRide('ck_new'); })]);
    const fitWant = await page.evaluate((ride) => Array.from(new Uint8Array(VeloExport.buildFit(ride, ride.samples))).length, seed[0]);
    assert.equal(fs.statSync(await fitFile.path()).size, fitWant, 'the FIT file has every recorded second');
    // Two quick requests: the last one asked for is shown, whichever arrives first.
    let hold = null;
    await page.route('**/api/storage/ride-detail', async r => { if (/old_1"/.test(r.request().postData())) await new Promise(go => { hold = go; }); await r.continue(); });
    await page.evaluate(() => { app.showRideSummaryById('old_1'); app.showRideSummaryById('old_2'); });
    await page.waitForFunction(() => document.getElementById('modalRideTitle').textContent === 'Recorded old_2');
    hold(); await page.waitForFunction(() => app.completedWorkouts.find(r => r.id === 'old_1').samples);
    await page.waitForTimeout(100);
    assert.equal(await page.locator('#modalRideTitle').textContent(), 'Recorded old_2');
    await page.unroute('**/api/storage/ride-detail');
    for (const id of ['old_3', 'old_4', 'old_5']) { await page.evaluate((x) => app.showRideSummaryById(x), id); await page.waitForFunction((x) => document.getElementById('modalRideTitle').textContent === 'Recorded ' + x, id); }
    assert.deepEqual((await inMemory()).sort(), ['old_3', 'old_4', 'old_5'], 'only the rides looked at last stay in memory');
    await page.evaluate(() => app.closeModal('rideSummaryModal'));

    // ---- edits send the ride, never lose its samples, and do not resend others ---------------------------
    const sent = []; page.on('request', r => { if (r.method() === 'POST' && /\/api\/storage\/save/.test(r.url())) sent.push(r.postDataJSON()); });
    await page.evaluate(async () => { for (const id of ['old_5', 'old_9']) app.completedWorkouts.find(r => r.id === id).title = 'Renamed ' + id; await app.saveHistory(); await VeloStorage.flush(); });
    assert.deepEqual(sent.flatMap(b => (b.put || []).map(r => r.id)).sort(), ['old_5', 'old_9']);
    assert.ok(!sent.some(b => (b.put || []).some(r => 'sampleSummary' in r)));
    const renamed = original.map(r => ['old_5', 'old_9'].includes(r.id) ? { ...r, title: 'Renamed ' + r.id } : r);
    assert.deepEqual(text(await disk()), text(renamed));

    // ---- Backup JSON -------------------------------------------------------------------------------------
    const [json] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => { app.exportJson(); })]);
    assert.match(json.suggestedFilename(), /^apex_velo_backup_\d{4}-\d\d-\d\d\.json$/);
    const file = JSON.parse(fs.readFileSync(await json.path(), 'utf8'));
    assert.deepEqual(file.history, await disk()); assert.equal(file.profiles[0].name, 'Fixture'); assert.equal(file.app, 'APEX VELO LAB');

    // ---- the PC cannot be read: nothing incomplete is exported, sent or synced ----------------------------
    await page.evaluate(() => app.releaseRideDetail(app._viewedRides.splice(0)));
    await page.route('**/api/storage/ride-detail', r => r.abort('failed'));
    let downloads = 0; const count = () => { downloads++; }; page.on('download', count);
    await page.evaluate(async () => { await app.exportFitForRide('ck_new'); await app.exportRide(app.completedWorkouts.find(r => r.id === 'ck_new'), 'tcx'); });
    await page.evaluate(async () => { app.strava = { connected: true, canUpload: true, canCheck: true, reachable: true, configured: true }; await app.sendRideToStrava('ck_new'); });
    assert.equal(uploads.length, 0); assert.equal(await page.evaluate(() => app.stravaStateOf(app.completedWorkouts.find(r => r.id === 'ck_new')).state), 'failed');
    await page.evaluate(async () => { delete app.completedWorkouts.find(r => r.id === 'ck_new').strava; await app.saveHistory(); await VeloStorage.flush(); });
    strava = [activity('100', 3, 2400)];
    assert.equal(await page.evaluate(() => app.previewStravaSync({ weeks: 4 })), null, 'a sync that cannot read the rides stops');
    await page.waitForTimeout(200); assert.equal(downloads, 0);
    page.off('download', count);
    await page.unroute('**/api/storage/ride-detail');
    assert.deepEqual(text(await disk()), text(renamed));

    // ---- Strava sync: link, import with streams, refresh, delete ------------------------------------------
    streamsOf = { 100: streams(2400, 90), 222: streams(1800, 180), 111: streams(1900, 170), 333: streams(1200, 160), 900: streams(1500, 90) };
    strava = [activity('111', 8, 1900), activity('333', 9, 1200), activity('222', 10, 1800, { device_watts: false }), activity('900', 5, 1500)];
    const sync = async () => { assert.ok(await page.evaluate(() => app.previewStravaSync({ weeks: 4 }))); const r = await page.evaluate(() => app.applyStravaSync().then(({ ok, error }) => ({ ok, error }))); await flush(); return r; };
    const undo = async () => { const r = await page.evaluate(() => app.undoLastStravaSync({ confirmFirst: false })); await flush(); return r; };
    assert.deepEqual(await sync(), { ok: true, error: undefined });
    let now = await disk();
    const get = (id, list = now) => list.find(r => r.id === id);
    assert.equal(get('strava_111').samples.length, 1900); assert.equal(get('strava_222').samples, undefined);
    assert.deepEqual(get('ck_linked').samples, get('ck_linked', original).samples, 'a recorded ride keeps its own samples, not the ones on Strava');
    assert.deepEqual(await inMemory(), [], 'saved samples leave memory again');
    assert.ok(await page.evaluate(() => app.completedWorkouts.filter(r => app.storedSampleCount(r) >= 5).every(r => VeloRideSummary.get(r)?.n === app.storedSampleCount(r))));
    const base = text(now);
    // The same sync again finds nothing to do, although the rides come without samples.
    assert.equal(await page.evaluate(() => app.previewStravaSync({ weeks: 4 }).then(p => p.hasChanges)), false);
    await page.evaluate(() => app.cancelStravaSync()); assert.deepEqual(await inMemory(), []);

    // Now one of each: ck_new gets linked, 111 is renamed, 222 has power data by now, 333 is gone.
    strava = [activity('100', 3, 2400), activity('111', 8, 1900, { name: 'Renamed on Strava' }), activity('222', 10, 1800), activity('900', 5, 1500), activity('444', 1, 700)];
    streamsOf[444] = streams(700, 150);
    const plan = await page.evaluate(() => app.previewStravaSync({ weeks: 4 }).then(p => ({ new: p.new.map(x => x.activity.id), linked: p.linked.map(x => x.rideId), refreshed: p.refreshed.map(x => [x.record.id, x.changes]), removed: p.removed.map(x => x.record.id) })));
    assert.deepEqual([plan.new, plan.linked, plan.removed], [['444'], ['ck_new'], ['strava_333']]);
    assert.deepEqual(plan.refreshed.map(x => x[0]).sort(), ['strava_111', 'strava_222']);
    assert.deepEqual(plan.refreshed.find(x => x[0] === 'strava_111')[1], ['title'], 'only the new name is a change');
    assert.deepEqual(text(await disk()), base, 'a preview changes nothing');
    // Every way it can fail puts everything back.
    for (const stage of ['backup', 'idb', 'local', 'after-local']) {
      await page.evaluate((s) => { app._syncFailAt = s; }, stage);
      const r = await page.evaluate(() => app.applyStravaSync().then(({ ok, error }) => ({ ok, error }))); await flush();
      assert.equal(r.ok, false, stage); assert.ok(!/Rolling back also failed/.test(r.error), r.error);
      assert.deepEqual(text(await disk()), base, `failed at ${stage}: the database is as before`);
    }
    await page.evaluate(() => { app._syncFailAt = null; });
    assert.equal((await page.evaluate(() => app.applyStravaSync().then(({ ok }) => ({ ok })))).ok, true); await flush();
    now = await disk();
    assert.deepEqual(get('ck_new').samples, seed[0].samples); assert.equal(get('ck_new').strava.activityId, '100');
    assert.equal(get('strava_111').title, 'Renamed on Strava'); assert.equal(get('strava_111').samples.length, 1900);
    assert.equal(get('strava_222').samples.length, 1800); assert.equal(get('strava_333'), undefined); assert.equal(get('strava_444').samples.length, 700);
    assert.deepEqual(await inMemory(), []);
    // Undo: exactly the state before, with the deleted ride's samples back and the added ones gone.
    assert.deepEqual(await undo(), { ok: true });
    assert.deepEqual(text(await disk()), base);
    assert.deepEqual(await inMemory(), []);
    assert.equal(await page.evaluate(() => app.storedSampleCount(app.completedWorkouts.find(r => r.id === 'strava_222'))), 0);
    assert.equal(await page.evaluate(() => VeloRideSummary.get(app.completedWorkouts.find(r => r.id === 'strava_333')).n), 1200);

    // A restore point written by the version before this one: references by count, no list of what was added.
    await sync();
    await page.evaluate(async () => { const b = await app.latestStravaBackup(); delete b.samplesAdded; if (!await VeloDB.putSetting(b)) throw new Error('not saved'); });
    // Samples that a ride got in another way since then are not the sync's to take away.
    await page.evaluate(async (s) => { const r = app.completedWorkouts.find(x => x.id === 'no_detail'); r.samples = s; await app.saveHistory(); await VeloStorage.flush(); }, samples(at(90), 1800, 210));
    assert.deepEqual(await undo(), { ok: true });
    now = await disk();
    assert.equal(get('no_detail').samples.length, 1800); assert.equal(get('strava_222').samples, undefined);
    assert.deepEqual(text(now.filter(r => r.id !== 'no_detail')), base.filter(x => !x.startsWith('[["id","no_detail"')));

    // ---- a phone sync while the page is open --------------------------------------------------------------
    const token = (await (await fetch(f.base + '/api/sync/status')).json()).token;
    const { samples: _, ...slim } = get('old_7');
    const push = await fetch(f.base + '/api/sync/push', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ clientName: 'phone', settings: {}, wellness: [], tombstones: [], rides: [{ ride: { ...slim, title: 'Named on the phone' }, updatedAt: Date.now() + 1000 }, { ride: appRide('phone_1', 2, 900), updatedAt: Date.now() }] }) });
    assert.equal(push.status, 200);
    await page.waitForFunction(() => app.completedWorkouts.some(r => r.id === 'phone_1' && VeloRideSummary.get(r)) && app.completedWorkouts.find(r => r.id === 'old_7').title === 'Named on the phone');
    await page.evaluate(async () => { await app.saveHistory(); await VeloStorage.flush(); });
    now = await disk(); assert.deepEqual(get('old_7').samples, get('old_7', original).samples); assert.equal(get('phone_1').samples.length, 900);

    // ---- delete, and a page and a server of different versions right after an update ------------------------
    await page.evaluate(() => app.deleteCompletedRide('old_0')); await flush();
    const rest = text((await disk())); assert.equal(rest.length, now.length - 1);
    await page.route(/\/api\/storage(\/rides)?\?rides=summary$/, async r => r.fulfill({ response: await r.fetch({ url: r.request().url().replace('?rides=summary', '') }) }));
    await open();
    assert.deepEqual(await page.evaluate(() => [VeloStorage.onDemand, app.completedWorkouts.find(r => r.id === 'old_7').samples.length]), [false, 1300]);
    assert.deepEqual(await sync(), { ok: true, error: undefined });
    // A page of the earlier version, still open after the update, undoes by saving rides without the added samples:
    // the server refuses that rather than guess, and nothing is lost.
    const synced = text(await disk());
    assert.equal((await page.evaluate(() => app.undoLastStravaSync({ confirmFirst: false }))).ok, false);
    assert.deepEqual(text(await disk()), synced);
    // The earlier server wrote such a save as it came, so the page has to send it every sample that must stay.
    await page.route('**/api/storage/save', r => { const b = r.request().postDataJSON(); return r.continue({ postData: JSON.stringify(b.exact ? { ...b, dropSamples: b.put.filter(x => !x.samples?.length).map(x => x.id) } : b) }); });
    await open(); assert.deepEqual(await undo(), { ok: true });
    assert.deepEqual(text(await disk()), rest);
    assert.deepEqual(errors, []);
    console.log('Passed: start without samples and unchanged rides; review, stepping, FIT and full JSON export; edits; failures never export, send or sync incomplete rides; Strava link, refresh, import, delete, four failed applies, undo (also of older restore points); phone sync; page and server of different versions; no page errors.');
  } finally { await browser.close(); await f.close(); }
})().catch(e => { console.error(e); process.exit(1); });
