/**
 * Browser-test stand-in for the native side (loaded with page.addInitScript before the app).
 * window.__APEX_NATIVE_FAKE__ gives the Android layer a scripted FTMS trainer and heart-rate strap
 * (BleClient API), a scripted Strava (uploads only), Claude and intervals.icu API (CapacitorHttp API), a scripted Health Connect
 * plugin and recording plugin stubs.
 * Never part of the app build.
 */
(() => {
  const FTMS = '00001826-0000-1000-8000-00805f9b34fb', HRS = '0000180d-0000-1000-8000-00805f9b34fb';
  const uuid16 = (n) => '0000' + n.toString(16).padStart(4, '0') + '-0000-1000-8000-00805f9b34fb';
  const log = window.__nativeLog = { writes: [], http: [], opened: [], keepAwake: [], shared: [], files: [], scans: 0 };
  const listeners = window.__nativeListeners = {};
  const notify = new Map();
  const disconnectCb = new Map();
  const connected = new Set();
  const devices = {
    'AA:00:00:00:00:01': { name: 'KICKR CORE 1A2B', uuids: [FTMS], rssi: -52 },
    'AA:00:00:00:00:02': { name: 'TICKR 77', uuids: [HRS], rssi: -60 }
  };
  const services = {
    'AA:00:00:00:00:01': [
      { uuid: FTMS, characteristics: [
        { uuid: uuid16(0x2ad9), properties: { write: true, indicate: true } },
        { uuid: uuid16(0x2ad2), properties: { notify: true } },
        { uuid: uuid16(0x2ad8), properties: { read: true } }] },
      { uuid: uuid16(0x180f), characteristics: [{ uuid: uuid16(0x2a19), properties: { read: true, notify: true } }] }],
    'AA:00:00:00:00:02': [{ uuid: HRS, characteristics: [{ uuid: uuid16(0x2a37), properties: { notify: true } }] }]
  };
  const dv = (bytes) => new DataView(Uint8Array.from(bytes).buffer);
  const key = (id, s, c) => `${id}|${s}|${c}`.toLowerCase();
  const send = (id, s, c, bytes) => { const cb = notify.get(key(id, s, c)); if (cb) cb(dv(bytes)); };
  let scanCb = null;

  // Trainer data at 1 Hz: speed 32 km/h, cadence 90 rpm, power 200 W (FTMS Indoor Bike Data).
  setInterval(() => {
    if (connected.has('AA:00:00:00:00:01')) send('AA:00:00:00:00:01', FTMS, uuid16(0x2ad2), [0x44, 0x00, 0x80, 0x0c, 180, 0, 200, 0]);
    if (connected.has('AA:00:00:00:00:02')) send('AA:00:00:00:00:02', HRS, uuid16(0x2a37), [0x00, 142]);
  }, 1000);

  const ble = {
    async initialize() {}, async isEnabled() { return true; }, async requestEnable() {},
    async requestLEScan(opts, cb) {
      log.scans++; scanCb = cb;
      setTimeout(() => { for (const [id, d] of Object.entries(devices)) if (scanCb) scanCb({ device: { deviceId: id, name: d.name }, localName: d.name, rssi: d.rssi, uuids: d.uuids }); }, 50);
    },
    async stopLEScan() { scanCb = null; },
    async connect(id, onDisconnect) {
      if (!devices[id]) throw new Error('Device not found');
      if (window.__failConnect) throw new Error('Connection timeout');
      connected.add(id); disconnectCb.set(id, onDisconnect);
    },
    async disconnect(id) { connected.delete(id); },
    async getServices(id) { return services[id]; },
    async read(id, s, c) {
      if (c === uuid16(0x2ad8)) return dv([0, 0, 0xd0, 0x07, 1, 0]); // power range 0..2000 W, 1 W steps
      if (c === uuid16(0x2a19)) return dv([77]);
      throw new Error('not readable');
    },
    async write(id, s, c, value) {
      const bytes = [...new Uint8Array(value.buffer, value.byteOffset, value.byteLength)];
      log.writes.push({ id, c, bytes });
      if (c === uuid16(0x2ad9)) setTimeout(() => send(id, s, c, [0x80, bytes[0], 0x01]), 5); // FTMS: success
    },
    async writeWithoutResponse(id, s, c, value) { return this.write(id, s, c, value); },
    async startNotifications(id, s, c, cb) { notify.set(key(id, s, c), cb); },
    async stopNotifications(id, s, c) { notify.delete(key(id, s, c)); }
  };
  /** Drops the trainer link the way Android reports it. */
  window.__dropTrainer = () => { const id = 'AA:00:00:00:00:01'; connected.delete(id); const cb = disconnectCb.get(id); if (cb) cb(id); };

  // ------------------------------------------------------------------------- Strava --
  const strava = { uploadPolls: 0 };
  const http = {
    async request(opts) {
      log.http.push(opts);
      const u = new URL(opts.url);
      const ok = (data, headers = {}) => ({ status: 200, headers: { 'Content-Type': 'application/json', ...headers }, data });
      // The token broker (window.__brokerUrl): it adds the secret, so the phone must never send one.
      if (u.host === 'broker.test') {
        if (JSON.stringify(opts.data || {}).includes('client_secret')) throw new Error('client secret sent to the broker');
        if (u.pathname === '/strava/config') return ok({ clientId: '777' });
      }
      if (u.pathname === '/oauth/token' || (u.host === 'broker.test' && u.pathname === '/strava/token')) {
        if (opts.data.grant_type === 'authorization_code' && opts.data.code === 'good-code') return ok({ access_token: 'acc1', refresh_token: 'ref1', expires_at: Math.floor(Date.now() / 1000) + 3600, athlete: { id: 7, firstname: 'Test', lastname: 'Rider' } });
        if (opts.data.grant_type === 'refresh_token') return ok({ access_token: 'acc2', refresh_token: 'ref2', expires_at: Math.floor(Date.now() / 1000) + 3600 });
        return { status: 400, headers: {}, data: { message: 'Bad Request' } };
      }
      if (u.pathname === '/oauth/deauthorize') return ok({});
      // ------------------------------------------------------------ AI (Claude) --
      if (u.host === 'api.anthropic.com') {
        if (opts.headers['x-api-key'] !== window.__aiKey) return { status: 401, headers: {}, data: { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } } };
        if (u.pathname === '/v1/models') return ok({ data: [{ id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5' }, { id: 'claude-haiku-5-5', display_name: 'Claude Haiku 5.5' }] });
        if (u.pathname === '/v1/messages') {
          if (/today's indoor ERG session/.test(opts.data.messages[0].content)) {
            const iv = [{ name: 'Warmup', duration: 600, pctFtp: 55, cadence: 88 }, { name: 'Tempo', duration: 1200, pctFtp: 80, cadence: 90 }, { name: 'Cooldown', duration: 300, pctFtp: 45, cadence: 85 }];
            return ok({ model: opts.data.model, stop_reason: 'end_turn', usage: { input_tokens: 2000, output_tokens: 400 },
              content: [{ type: 'text', text: JSON.stringify({ coachAssessment: { formZone: 'Productive', fitnessDiagnosis: 'Steady.', fatigueStatus: 'Fresh enough.', trainingAdvice: 'Keep it smooth.' },
                workout: { title: 'Quick Tempo Thirty', category: 'endurance', desc: 'Twenty minutes of smooth tempo.', intervals: iv } }) }] });
          }
          const ask = Array.isArray(opts.data.system);
          return ok({ model: opts.data.model, stop_reason: 'end_turn', usage: { input_tokens: 900, output_tokens: 60 },
            content: [{ type: 'thinking', thinking: 'Looking at the data.' }, { type: 'text', text: ask ? 'You rode **1 ride** this week (test answer).' : 'Steps held well (test breakdown).' }] });
        }
      }
      // ------------------------------------------------------------ AI (local model) --
      if (u.host === 'webui.test') {
        if (opts.headers.Authorization !== 'Bearer sk-owui-test-key-1234') return { status: 401, headers: {}, data: { detail: 'Not authenticated' } };
        if (u.pathname === '/api/models') return ok({ data: [{ id: 'qwen3:8b', name: 'Qwen3 8B' }, { id: 'gemma3:4b', name: 'Gemma 3 4B' }, { id: 'nomic-embed-text' }] });
        if (u.pathname === '/api/chat/completions') {
          return ok({ model: opts.data.model, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '<think>Counting.</think>Local: you rode **1 ride** this week.' } }], usage: { prompt_tokens: 800, completion_tokens: 20 } });
        }
      }
      // ------------------------------------------------------------ intervals.icu --
      if (u.host === 'intervals.icu') {
        if (opts.headers.Authorization !== 'Basic ' + btoa('API_KEY:' + window.__icuKey)) return { status: 401, headers: {}, data: { status: 401, error: 'Access denied' } };
        if (u.pathname === '/api/v1/athlete/0') return ok({ id: 'i4242', name: 'Test Rider' });
        if (u.pathname === '/api/v1/athlete/0/wellness') {
          // 30 days of Apple Watch data (SDNN, as HealthFit sends it), steady so readiness is green.
          const newest = u.searchParams.get('newest'), rows = [];
          for (let i = 29; i >= 0; i--) {
            const d = new Date(newest + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - i);
            rows.push({ id: d.toISOString().slice(0, 10), restingHR: 48 + (i % 3), hrvSDNN: 62 + (i % 3), hrv: i < 3 ? 70 : null, sleepSecs: 27000 + (i % 4) * 600, DeepSleep: 3600, LightSleep: 18000, REMSleep: 5400, weight: 72,
              avgSleepingHR: 52 + (i % 3), sleepScore: 80 + (i % 5), readiness: 70 + (i % 7), baevskySI: 110.5, respiration: 14.6, spO2: 96.8, steps: 8000 + i * 10, vo2max: 54 });
          }
          rows.push({ id: '2020-01-01', weight: 70 }); // a day without recovery data
          return ok(rows.filter((r) => r.id >= u.searchParams.get('oldest') || r.id === '2020-01-01'));
        }
      }
      if (window.__stravaOffline && u.host === 'www.strava.com') throw new Error('Unable to resolve host "www.strava.com"');
      if (opts.headers.Authorization !== 'Bearer acc1' && opts.headers.Authorization !== 'Bearer acc2') return { status: 401, headers: {}, data: { message: 'Authorization Error' } };
      if (u.pathname === '/api/v3/uploads' && opts.method === 'POST') return ok({ id: 991, id_str: '991', status: 'Your activity is still being processed.', error: null, activity_id: null });
      if (u.pathname === '/api/v3/uploads/991') return ok(++strava.uploadPolls < 2 ? { id: 991, status: 'processing', activity_id: null } : { id: 991, status: 'Your activity is ready.', activity_id: 5550001 });
      // No activity reads: the phone is upload-only (the browser test checks none are made).
      return { status: 404, headers: {}, data: { message: 'Record Not Found' } };
    }
  };

  // ------------------------------------------------------------------ Health Connect --
  // 30 days of recovery data (Oura-like: overnight rMSSD 75, resting HR 45, staged sleep), one Zwift ride
  // yesterday at 18:00 with 1 Hz power and a session the app wrote itself (never imported). Permissions are
  // granted as asked; window.__hcChanges is what the changes token reports next.
  const hc = log.hc = { requests: [], writes: [], granted: { read: [], write: [], history: false } };
  window.__hcChanges = [];
  const hcRecords = () => {
    const out = [], day0 = new Date(); day0.setHours(0, 0, 0, 0);
    const at = (d, h, m = 0) => { const t = new Date(day0); t.setDate(t.getDate() - d); t.setHours(h, m, 0, 0); return t.getTime(); };
    for (let d = 0; d < 30; d++) {
      const o = 'com.ouraring.oura';
      out.push({ type: 'HeartRateVariabilityRmssd', id: 'hrv' + d, origin: o, time: at(d, 3), offset: null, value: 75 });
      out.push({ type: 'RestingHeartRate', id: 'rhr' + d, origin: o, time: at(d, 7), offset: null, value: 45 });
      const s = at(d + 1, 23), e = at(d, 7);
      out.push({ type: 'SleepSession', id: 'sl' + d, origin: o, start: s, startOffset: null, end: e, endOffset: null,
        stages: [{ start: s, end: s + 2 * 3600e3, stage: 5 }, { start: s + 2 * 3600e3, end: s + 6 * 3600e3, stage: 4 }, { start: s + 6 * 3600e3, end: e, stage: 6 }] });
    }
    const z = 'com.zwift.android.prod', rs = at(1, 18);
    out.push({ type: 'ExerciseSession', id: 'zwift1', origin: z, start: rs, startOffset: null, end: rs + 1200e3, endOffset: null, exerciseType: 9, title: 'Zwift - Volcano Circuit' });
    out.push({ type: 'Power', id: 'zp1', origin: z, start: rs, end: rs + 1200e3, samples: Array.from({ length: 1200 }, (_, i) => [rs + i * 1000, 200]) });
    out.push({ type: 'HeartRate', id: 'zh1', origin: z, start: rs, end: rs + 1200e3, samples: Array.from({ length: 240 }, (_, i) => [rs + i * 5000, 140]) });
    out.push({ type: 'ExerciseSession', id: 'self1', origin: 'com.apexvelo.lab', clientId: 'apexvelo-ride_1', start: at(2, 18), startOffset: null, end: at(2, 18) + 600e3, endOffset: null, exerciseType: 9 });
    return out;
  };
  const HealthConnect = {
    async availability() { return { status: window.__hcStatus || 'available', history: true }; },
    async grantedHealthPermissions() { return JSON.parse(JSON.stringify(hc.granted)); },
    async requestHealthPermissions(o) {
      hc.requests.push(o);
      const g = hc.granted;
      g.read = [...new Set([...g.read, ...o.read])]; g.write = [...new Set([...g.write, ...o.write])];
      g.history = g.history || o.history;
      return JSON.parse(JSON.stringify(g));
    },
    async readRecords({ type, start, end, origin }) {
      if (!hc.granted.read.includes(type)) throw Object.assign(new Error('SecurityException'), { code: 'PERMISSION' });
      return { records: hcRecords().filter((r) => r.type === type && (r.time ?? r.start) >= start && (r.time ?? r.start) < end && (!origin || r.origin === origin)), pageToken: null };
    },
    async startChanges() { hc.started = (hc.started || 0) + 1; },
    async pendingChanges() { return { changes: window.__hcChanges, hasToken: !!hc.started, tokenExpired: false }; },
    async ackChanges({ upTo }) { window.__hcChanges = window.__hcChanges.filter((c) => c.seq > upTo); },
    async writeRide(r) { hc.writes.push(r); return { id: 'hc-session-' + hc.writes.length }; },
    async openInstall() { log.opened.push('hc:install'); }, async openSettings() { log.opened.push('hc:settings'); },
    async disconnect() { hc.granted = { read: [], write: [], history: false }; }
  };
  window.__hcRecords = hcRecords;

  const prefsStore = new Map();
  const plugins = {
    App: {
      addListener(name, cb) { (listeners[name] = listeners[name] || []).push(cb); return Promise.resolve({ remove() {} }); },
      async getLaunchUrl() { return undefined; },
      async minimizeApp() { log.minimized = (log.minimized || 0) + 1; }
    },
    Browser: { async open({ url }) { log.opened.push(url); }, async close() {} },
    KeepAwake: { async keepAwake() { log.keepAwake.push('on'); }, async allowSleep() { log.keepAwake.push('off'); } },
    Filesystem: {
      async requestPermissions() { return { publicStorage: 'granted' }; },
      async mkdir() { if (log.files.length) throw new Error('Directory exists'); },
      async writeFile({ path, data, directory }) {
        // A file left by an earlier install cannot be replaced on Android 11+.
        if (directory === 'DOCUMENTS' && (window.__takenFiles || []).includes(path)) throw new Error('EACCES (Permission denied)');
        log.files.push({ path, data, directory });
        return { uri: 'file:///' + directory.toLowerCase() + '/' + path };
      }
    },
    Share: { async share(o) { log.shared.push(o); } },
    HealthConnect
  };
  // ------------------------------------------------------------------------- SQLite --
  // The runner exposes __sqlite(op, sql, params) and __backupFiles(op, ...) over node:sqlite and a folder.
  // window.__noSqlite = true starts the app as it was before the phone database (WebView storage only).
  const sqlite = {
    exec: (sql) => window.__sqlite('exec', sql),
    run: (sql, params = []) => window.__sqlite('run', sql, params),
    all: (sql, params = []) => window.__sqlite('all', sql, params),
    begin: () => window.__sqlite('begin'), commit: () => window.__sqlite('commit'), rollback: () => window.__sqlite('rollback'),
    async close() {}
  };
  const b64 = (bytes) => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); };
  const backupFiles = {
    write: (name, bytes) => window.__backupFiles('write', name, b64(bytes)),
    append: (name, bytes) => window.__backupFiles('append', name, b64(bytes)),
    read: async (name) => Uint8Array.from(atob(await window.__backupFiles('read', name)), (c) => c.charCodeAt(0)),
    list: () => window.__backupFiles('list'), stat: (name) => window.__backupFiles('stat', name),
    rename: (from, to) => window.__backupFiles('rename', from, to), remove: (name) => window.__backupFiles('remove', name)
  };
  // ---------------------------------------------------------------- ApexImport --
  // The native import plugin. Its folder, inbox and file reads are served by window.__importFs (exposed by
  // tests/native-browser.cjs from a real folder); without it there is no folder and the inbox is empty.
  const importLog = log.import = { opened: 0, reads: 0, closed: 0, seen: null, maxRead: 0 };
  const importListeners = {};
  const importFs = (...a) => (window.__importFs ? window.__importFs(...a) : Promise.resolve(null));
  const importPlugin = {
    async getFolder() { return (await importFs('getFolder')) || { uri: null }; },
    async pickFolder() { return importFs('pickFolder'); },
    async removeFolder() { await importFs('removeFolder'); },
    async listFolder() { const r = await importFs('listFolder'); if (!r) throw new Error('No folder is watched.'); return r; },
    async setSeen({ stamps }) { importLog.seen = stamps; },
    async listInbox() { return (await importFs('listInbox')) || { files: [] }; },
    async removeInbox({ uri }) { await importFs('removeInbox', uri); },
    async open({ uri }) { const r = await importFs('open', uri); if (!r) throw new Error('Could not open the file.'); importLog.opened++; return r; },
    async read({ handle, length }) { importLog.reads++; importLog.maxRead = Math.max(importLog.maxRead, length); return importFs('read', handle, length); },
    async close({ handle }) { importLog.closed++; await importFs('close', handle); },
    async closeAll() { await importFs('closeAll'); },
    addListener(name, cb) { (importListeners[name] = importListeners[name] || []).push(cb); return Promise.resolve({ remove() {} }); }
  };
  window.__fireImport = (name, data) => Promise.all((importListeners[name] || []).map((cb) => cb(data)));

  // ---------------------------------------------------------------- ApexRide --
  // The native ride recorder runs in the test runner (tests/fake-ride-native.cjs through window.__rideNative),
  // so it keeps recording while the test freezes the page. Without __rideNative the app has no ride plugin.
  const rideListeners = {};
  // Home-screen widget and haptics (ApexHomePlugin.kt): what the page sent.
  log.home = { glances: [], haptics: [] };
  const homePlugin = {
    glance: async ({ data }) => { log.home.glances.push(JSON.parse(JSON.stringify(data))); },
    haptic: async ({ kind }) => { log.home.haptics.push(kind); }
  };
  const ridePlugin = {};
  for (const op of ['start', 'sample', 'setPaused', 'handBack', 'stop', 'recovery', 'discardRecovery', 'batteryStatus', 'openBatterySettings', 'askNotifications', 'visibility']) {
    ridePlugin[op] = (args = {}) => window.__rideNative(op, args);
  }
  ridePlugin.addListener = (name, cb) => { (rideListeners[name] = rideListeners[name] || []).push(cb); return Promise.resolve({ remove() {} }); };
  window.__fireRide = (name, data) => (rideListeners[name] || []).forEach((cb) => cb(data));

  window.__fireNative = (name, data) => Promise.all((listeners[name] || []).map((cb) => cb(data)));
  window.__APEX_NATIVE_FAKE__ = {
    ble, http, plugins, importPlugin, homePlugin,
    get sqlite() { return window.__noSqlite || !window.__sqlite ? undefined : sqlite; },
    backupFiles,
    get ridePlugin() { return window.__rideNative ? ridePlugin : null; },
    get brokerUrl() { return window.__brokerUrl || ''; },
    prefs: { async get(k) { return prefsStore.has(k) ? prefsStore.get(k) : null; }, async set(k, v) { prefsStore.set(k, v); }, async remove(k) { prefsStore.delete(k); } }
  };
})();
