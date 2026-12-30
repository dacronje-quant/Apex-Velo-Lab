'use strict';
// Private local persistence. No browser, network, npm package or cloud service owns this file.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const crypto = require('node:crypto');
const { Worker } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');
const VeloSync = require('../js/velo-sync.js');
const VeloHealth = require('../js/velo-health.js');
const { RideAnalyticsIndex } = require('./sqlite-analytics.cjs');
const RawHealth = require('./raw-health.cjs');
const { own, settingKey, fail, rideChecker, validateRides, validateSettings, validateDbSettings } = require('./store-rules.cjs');
const { payloadPieces, writeSnapshotFile, readSnapshotFile, unpack, databasePayload, assertSame, publishSnapshot } = require('./snapshot-file.cjs');
const { RideSummaries } = require('./ride-summaries.cjs');
const MAX_BYTES = 200 * 1024 * 1024;
/** How many saves change_log looks back; a tab older than that must reload before it can save. */
const CHANGE_LOG_REVISIONS = 2000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const sha256 = text => crypto.createHash('sha256').update(String(text)).digest('hex');
function computeRideHash(ride) {
  const metaHash = sha256(VeloSync.rideMetaJson(ride));
  const samplesHash = Array.isArray(ride.samples) && ride.samples.length ? sha256(JSON.stringify(ride.samples)) : '0';
  return VeloSync.formatRideHash(metaHash, samplesHash);
}
const hasSamples = r => Array.isArray(r?.samples) && r.samples.length > 0;
/** `sampleSummary` is made from the samples and travels with a ride in memory; it is not part of the ride. */
const withoutSummary = r => { if (!r || typeof r !== 'object' || !own(r, 'sampleSummary')) return r; const { sampleSummary: _, ...ride } = r; return ride; };
function dataDirectory() {
  if (process.env.APEX_DATA_DIR) return path.resolve(process.env.APEX_DATA_DIR);
  if (process.platform === 'win32') return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'ApexVeloLab');
  return path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'ApexVeloLab');
}
/** A day of the health setting as the row the sync keeps for Apple Health. */
function appleRow(day, rec) {
  const summary = rec.summary ? { ...VeloHealth.fitSummary(rec.summary, rec.src) } : (() => { const s = VeloHealth.summarizeDay(day, rec); delete s.day; return s; })();
  if (!summary.hrvKind && summary.hrv !== null && summary.hrv !== undefined) summary.hrvKind = 'sdnn';
  return { summary, src: 'apple' };
}
/** When a backup was written, from its name. */
const writtenAt = name => { const m = /^apex_(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z/.exec(name); return m ? `${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z` : null; };
class LocalStore {
  constructor({ dir = dataDirectory(), legacyDir = null, mirrorDir = process.env.APEX_BACKUP_MIRROR_DIR || null, clock = () => new Date() } = {}) {
    this.dir = path.resolve(dir); this.legacyDir = legacyDir; this.clock = clock;
    this.backupDir = path.join(this.dir, 'backups'); this.file = path.join(this.dir, 'apex.sqlite');
    this.mirrorDir = mirrorDir ? path.resolve(mirrorDir) : null;
    this.snapshotCache = new Map();
    fs.mkdirSync(this.dir, { recursive: true });
    this.db = new DatabaseSync(this.file);
    try {
      try {
        this.db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
      } catch (e) {
        if (/not a database|malformed|corrupt/i.test(String(e && e.message))) fail('The local database failed its integrity check. It has been left untouched.', 503);
        throw e;
      }
      if (this.db.prepare('PRAGMA quick_check').get().quick_check !== 'ok') fail('The local database failed its integrity check. It has been left untouched.', 503);
      const version = this.db.prepare('PRAGMA user_version').get().user_version;
      if (version > 4) fail('This database needs a newer version of Apex. It has been left untouched.', 503);
      this.db.exec(`CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS rides (id TEXT PRIMARY KEY, json TEXT NOT NULL, position INTEGER NOT NULL, updated_at INTEGER NOT NULL DEFAULT 0, content_hash TEXT);
        CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS db_settings (key TEXT PRIMARY KEY, json TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS operations (id TEXT PRIMARY KEY, result TEXT NOT NULL, at INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS sync_tombstones (kind TEXT NOT NULL, id TEXT NOT NULL, deleted_at INTEGER NOT NULL, PRIMARY KEY(kind, id));
        CREATE TABLE IF NOT EXISTS wellness_days (day TEXT NOT NULL, source TEXT NOT NULL, json TEXT NOT NULL, updated_at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(day, source));
        CREATE TABLE IF NOT EXISTS change_log (revision INTEGER NOT NULL, tab TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS change_log_revision ON change_log(revision);
        CREATE TABLE IF NOT EXISTS backup_files (file TEXT PRIMARY KEY, size INTEGER NOT NULL, mtime REAL NOT NULL, info TEXT NOT NULL);`);
      for (const [table, col, def] of [
        ['rides', 'updated_at', 'INTEGER NOT NULL DEFAULT 0'],
        ['rides', 'content_hash', 'TEXT'],
        ['settings', 'updated_at', 'INTEGER NOT NULL DEFAULT 0'],
        ['wellness_days', 'updated_at', 'INTEGER NOT NULL DEFAULT 0']
      ]) {
        const cols = this.db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
        if (!cols.includes(col)) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
      }
      this.analytics = new RideAnalyticsIndex(this.db);
      this.analytics.initSchema();
      this.db.exec('PRAGMA user_version=4;');
      this.backfillSyncMetadata();
      this.analytics.syncAll();
      this.summaries = new RideSummaries(this.db);
      this.summaries.initSchema();
      if (!this.meta('storeId')) this.setMeta('storeId', crypto.randomUUID());
    } catch (e) { this.db.close(); throw e; }
    this.lastBackupError = null;
    this.backupRetryMs = 15000;
    this.backupPending = false;
  }
  meta(key) { return this.db.prepare('SELECT value FROM meta WHERE key=?').get(key)?.value; }
  setMeta(key, value) { this.db.prepare('INSERT OR REPLACE INTO meta VALUES (?,?)').run(key, String(value)); }
  get revision() { return Number(this.meta('revision') || 0); }
  get initialized() { return this.meta('initialized') === '1'; }
  rides() { return this.db.prepare('SELECT json FROM rides ORDER BY position, id').all().map(r => JSON.parse(r.json)); }
  settings() { return Object.fromEntries(this.db.prepare('SELECT key,value FROM settings ORDER BY key').all().map(r => [r.key, r.value])); }
  dbSettings() { return this.db.prepare('SELECT json FROM db_settings ORDER BY key').all().map(r => JSON.parse(r.json)); }
  /** One setting (key), or those with a prefix; heads leaves the rides out of Strava restore points. */
  dbSettingsLike({ key = null, prefix = '', heads = false } = {}) {
    const json = heads ? "json_remove(json, '$.local', '$.idb', '$.memory')" : 'json';
    const rows = key !== null ? this.db.prepare(`SELECT ${json} AS json FROM db_settings WHERE key = ?`).all(key)
      : this.db.prepare(`SELECT ${json} AS json FROM db_settings WHERE substr(key, 1, length(?)) = ? ORDER BY key`).all(prefix, prefix);
    return rows.map(r => JSON.parse(r.json));
  }
  stateHead() { return { ok: true, initialized: this.initialized, revision: this.revision, storeId: this.meta('storeId'), dir: this.dir, file: this.file }; }
  /** Everything saved, with every sample: for tools, and for a page of an earlier version that is still open. */
  state() { return { ...this.stateHead(),
    rides: this.rides(), settings: this.settings(), dbSettings: this.dbSettings(), migratedAt: this.meta('migratedAt') || null }; }
  /**
   * What the app starts with: the rides without samples (see ride-summaries.cjs), however long the history is.
   * `onDemand` tells it that the samples of a ride are here to be loaded, `summariesPending` how many rides
   * still wait for their summary.
   */
  appState() {
    const rides = this.summaries.rides();
    return { ...this.stateHead(), onDemand: true, rides, settings: this.settings(), migratedAt: this.meta('migratedAt') || null, summariesPending: this.summaries.pending().length };
  }
  /** The samples of these rides, up to about `maxBytes` of them at once; `rest` lists the rides left for the next call. */
  rideDetail(ids, maxBytes = 24 * 1024 * 1024) {
    if (!Array.isArray(ids) || ids.length > 5000 || ids.some(id => !['number', 'string'].includes(typeof id))) fail('Invalid ride IDs.');
    const read = this.db.prepare('SELECT json FROM rides WHERE id=?'), rides = [];
    let bytes = 0, i = 0;
    for (; i < ids.length && (!i || bytes < maxBytes); i++) {
      const row = read.get(String(ids[i]));
      if (!row) continue;
      bytes += row.json.length;
      rides.push({ id: ids[i], samples: JSON.parse(row.json).samples || [] });
    }
    return { ok: true, rides, rest: ids.slice(i) };
  }
  /** Makes ride summaries for a moment. Returns the ones made (and the current ones of `ids`) and how many are left. */
  makeSummaries(ids = null) {
    if (ids !== null && (!Array.isArray(ids) || ids.some(id => !['number', 'string'].includes(typeof id)))) fail('Invalid ride IDs.');
    this.summaries.catchUp();
    const { made, pending } = this.summaries.make({ ids });
    return { ok: true, summaries: ids ? { ...this.summaries.of(ids), ...made } : made, pending };
  }
  /** Summaries of rides saved just now, made one ride at a time while nothing else is going on. */
  scheduleSummaries(delayMs = 3000) {
    clearTimeout(this.summaryTimer);
    this.summaryTimer = setTimeout(() => {
      try { this.summaries.catchUp(); if (this.summaries.make({ budgetMs: 0 }).pending) this.scheduleSummaries(25); } catch { /* made when the app asks for them */ }
    }, delayMs);
    this.summaryTimer.unref();
  }
  checkRevision(input) {
    if (!Number.isSafeInteger(input.revision) || input.revision !== this.revision) fail('Another tab changed the saved data. Reload this tab before saving again; its recovery copy is retained.', 409);
  }
  /** The items a save writes, as [kind, id]. Clearing counts as touching every ride there is. */
  touchedBy(input) {
    const items = [];
    if (input.clear) for (const r of this.db.prepare('SELECT id FROM rides').all()) items.push(['ride', r.id]);
    if (Array.isArray(input.put)) for (const r of input.put) if (r) items.push(['ride', String(r.id)]);
    if (Array.isArray(input.del)) for (const id of input.del) items.push(['ride', String(id)]);
    if (input.settings && typeof input.settings === 'object') for (const k of Object.keys(input.settings)) items.push(['setting', k]);
    if (Array.isArray(input.dbPut)) for (const s of input.dbPut) if (s) items.push(['db', String(s.key)]);
    if (Array.isArray(input.dbDelete)) for (const k of input.dbDelete) items.push(['db', String(k)]);
    return items;
  }
  /**
   * Whether a save from a tab that has not seen every later change may still go through.
   *
   * A tab sends `base` (the revision it last loaded in full) and `tab` (its own ID). Everything changed after
   * `base` by someone else - a phone sync, another tab - is in change_log, so only a save of the *same* item is
   * a conflict (409); a finished ride is saved even if a phone synced while it was being ridden. Settings the
   * phone sync merges anyway are merged here too (`merge`). A save without base/tab, or one from before the log
   * reaches back, needs the exact current revision, as before.
   */
  checkConcurrent(input, touched) {
    const base = input.base, current = this.revision, clean = { behind: false, merge: new Set() };
    const known = Number.isSafeInteger(base) && base >= 0 && base <= current && /^[a-zA-Z0-9_-]{8,100}$/.test(input.tab || '')
      && this.db.prepare('SELECT COUNT(DISTINCT revision) AS n FROM change_log WHERE revision>?').get(base).n === current - base;
    if (!known) { this.checkRevision(input); return clean; }
    const others = new Set(this.db.prepare('SELECT DISTINCT kind, id FROM change_log WHERE revision>? AND tab<>?').all(base, input.tab).map(r => `${r.kind}|${r.id}`));
    if (!others.size) return clean;
    const conflict = () => fail('Another tab changed the saved data. Reload this tab before saving again; its recovery copy is retained.', 409);
    if (others.has('*|*')) conflict();
    // Clearing the history would also remove rides this tab has not shown yet.
    if (input.clear && [...others].some(k => k.startsWith('ride|'))) conflict();
    const merge = new Set();
    for (const [kind, id] of touched) {
      if (!others.has(`${kind}|${id}`)) continue;
      if (kind === 'setting' && VeloSync.isSyncedSetting(id) && input.settings[id] !== null) merge.add(id); else conflict();
    }
    return { behind: true, merge };
  }
  logChange(revision, tab, items) {
    const add = this.db.prepare('INSERT INTO change_log (revision, tab, kind, id) VALUES (?,?,?,?)');
    // Every revision gets a row, so a gap in the log is recognisable.
    for (const [kind, id] of items.length ? items : [['none', '']]) add.run(revision, tab, kind, id);
    this.db.prepare('DELETE FROM change_log WHERE revision<=?').run(revision - CHANGE_LOG_REVISIONS);
  }
  mutate(input, fn, { everything = false } = {}) {
    if (!input || !/^[a-zA-Z0-9_-]{12,100}$/.test(input.operationId || '')) fail('Missing save operation ID.');
    const previous = this.db.prepare('SELECT result FROM operations WHERE id=?').get(input.operationId);
    if (previous) return JSON.parse(previous.result);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const touched = everything ? [['*', '*']] : this.touchedBy(input);
      let concurrent = { behind: false, merge: new Set() };
      if (everything) this.checkRevision(input); else concurrent = this.checkConcurrent(input, touched);
      fn(concurrent);
      this.setMeta('revision', this.revision + 1);
      this.logChange(this.revision, String(input.tab || ''), touched);
      // `behind`: the tab still shows older data somewhere and should load the current state when it can.
      const result = { ok: true, revision: this.revision, storeId: this.meta('storeId'), ...(concurrent.behind ? { behind: true } : {}) };
      this.db.prepare('INSERT INTO operations VALUES (?,?,?)').run(input.operationId, JSON.stringify(result), this.clock().getTime());
      this.db.exec('DELETE FROM operations WHERE rowid NOT IN (SELECT rowid FROM operations ORDER BY rowid DESC LIMIT 1000); COMMIT;');
      this.scheduleBackup(); this.scheduleSummaries(); return result;
    } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
  backfillSyncMetadata() {
    const now = this.clock().getTime();
    const staleRides = this.db.prepare('SELECT id, json FROM rides WHERE content_hash IS NULL OR updated_at=0').all();
    const staleSettings = this.db.prepare('SELECT key FROM settings WHERE updated_at=0').all();
    const appleCount = this.db.prepare("SELECT COUNT(*) AS n FROM wellness_days WHERE source='apple'").get().n;
    const rawHealth = !appleCount ? this.db.prepare("SELECT value, updated_at FROM settings WHERE key='apex_health_v1'").get() : null;
    if (!staleRides.length && !staleSettings.length && !rawHealth) return;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const r of staleRides) {
        const ride = JSON.parse(r.json);
        this.db.prepare('UPDATE rides SET updated_at=?, content_hash=? WHERE id=?').run(now, computeRideHash(ride), r.id);
      }
      for (const s of staleSettings) {
        this.db.prepare('UPDATE settings SET updated_at=? WHERE key=? AND updated_at=0').run(now, s.key);
      }
      if (rawHealth) {
        try {
          const parsed = JSON.parse(rawHealth.value);
          const days = parsed && parsed.days && typeof parsed.days === 'object' ? parsed.days : {};
          const at = rawHealth.updated_at || now;
          for (const [day, rec] of Object.entries(days)) {
            if (!DAY_RE.test(day) || !rec || typeof rec !== 'object') continue;
            this.db.prepare('INSERT OR IGNORE INTO wellness_days (day, source, json, updated_at) VALUES (?,?,?,?)')
              .run(day, 'apple', JSON.stringify(appleRow(day, rec)), at);
          }
        } catch { /* ignore unreadable legacy health blob */ }
      }
      this.db.exec('COMMIT');
    } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
  putTombstones(list) {
    for (const t of list) this.db.prepare('INSERT INTO sync_tombstones (kind, id, deleted_at) VALUES (?,?,?) ON CONFLICT(kind, id) DO UPDATE SET deleted_at=MAX(deleted_at, excluded.deleted_at)').run(t.kind, t.id, t.deletedAt);
  }
  hasTombstone(kind, id) { return !!this.db.prepare('SELECT 1 FROM sync_tombstones WHERE kind=? AND id=?').get(kind, id); }
  /**
   * Settings of a tab that has not seen a sync: the values it saves are merged into the current ones exactly as
   * the sync itself would. `removed` lists what the tab deleted from a list, which a merge could not tell apart
   * from something it has not seen.
   */
  mergeStaleSettings(settings, keys, removed, ts) {
    const out = { ...settings };
    for (const k of keys) {
      const gone = Array.isArray(removed?.[k]) ? removed[k].filter(id => typeof id === 'string' && id.length <= 500) : [];
      this.putTombstones(VeloSync.listTombstones(k, JSON.stringify(gone.map(id => ({ id }))), '[]', ts));
      const now = this.settingsWithMeta([k]);
      const { settings: merged } = VeloSync.mergeSettings(now, { [k]: { value: settings[k], updatedAt: Math.max(ts, (now[k]?.updatedAt || 0) + 1) } }, this.syncTombstones());
      if (merged[k]) out[k] = merged[k].value;
    }
    return out;
  }
  applySettings(settings, { now } = {}) {
    validateSettings(settings);
    const ts = Number.isFinite(now) ? now : this.clock().getTime();
    for (const [k, v] of Object.entries(settings)) {
      if (v !== null && VeloSync.LIST_SETTINGS.includes(k)) this.putTombstones(VeloSync.listTombstones(k, this.db.prepare('SELECT value FROM settings WHERE key=?').get(k)?.value, v, ts, (kind, id) => this.hasTombstone(kind, id)));
      if (v === null) {
        this.db.prepare('DELETE FROM settings WHERE key=?').run(k);
        if (VeloSync.isSyncedSetting(k)) this.db.prepare('INSERT OR REPLACE INTO sync_tombstones (kind, id, deleted_at) VALUES (?,?,?)').run('setting', k, ts);
      } else {
        const prev = this.db.prepare('SELECT value, updated_at FROM settings WHERE key=?').get(k);
        const at = prev && prev.value === v && prev.updated_at > 0 ? prev.updated_at : ts;
        this.db.prepare('INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?,?,?)').run(k, v, at);
        this.db.prepare('DELETE FROM sync_tombstones WHERE kind=? AND id=?').run('setting', k);
      }
    }
    if (own(settings, 'apex_health_v1')) this.analytics.syncWellness();
  }
  /**
   * Saves and deletes rides. `replace` removes every ride first; with `clear` that is a deletion the user asked for,
   * which syncs like one.
   *
   * Second-by-second data is never dropped along the way: a ride saved without samples keeps the stored ones, and a
   * save that insists on writing it without them (`exact`) is refused, unless `dropSamples` names the ride - which only
   * undoing the sync that added those samples does. Deleting a ride, clearing the history and restoring a backup are
   * the user's own choices and not affected.
   */
  applyRides(put, del = [], { exact = false, replace = false, clear = false, dropSamples = [], now } = {}) {
    if (Array.isArray(put)) validateRides(put);
    if (!Array.isArray(del) || del.some(id => !['number', 'string'].includes(typeof id))) fail('Invalid deleted IDs.');
    if (!Array.isArray(dropSamples) || dropSamples.some(id => !['number', 'string'].includes(typeof id))) fail('Invalid ride IDs.');
    const ts = Number.isFinite(now) ? now : this.clock().getTime();
    const drop = new Set(dropSamples.map(String)), stored = this.db.prepare('SELECT json, position, updated_at, content_hash FROM rides WHERE id=?');
    const refuse = () => fail('This save would have removed the second-by-second data of a saved ride, so it was refused. Nothing was changed. Reload the app and try again.', 422);
    // A ride that is deleted and saved again in one go is still a ride being saved.
    if (clear || del.length) {
      const gone = clear ? null : new Set(del.map(String));
      for (const ride of put) {
        const id = String(ride.id);
        if (hasSamples(ride) || drop.has(id) || (gone && !gone.has(id))) continue;
        const row = stored.get(id);
        if (row && hasSamples(JSON.parse(row.json))) refuse();
      }
    }
    if (clear) this.db.prepare("INSERT OR REPLACE INTO sync_tombstones (kind, id, deleted_at) SELECT 'ride', id, ? FROM rides").run(ts);
    if (replace || clear) { this.db.exec('DELETE FROM rides'); this.analytics.clearRides(); this.summaries.clear(); }
    for (const id of del) {
      this.db.prepare('DELETE FROM rides WHERE id=?').run(String(id));
      this.db.prepare('INSERT OR REPLACE INTO sync_tombstones (kind, id, deleted_at) VALUES (?,?,?)').run('ride', String(id), ts);
      this.analytics.deleteRide(String(id)); this.summaries.delete(id);
    }
    let position = Number(this.db.prepare('SELECT COALESCE(MAX(position),-1) AS n FROM rides').get().n) + 1;
    for (const given of put) {
      const ride = withoutSummary(given);
      const previous = stored.get(String(ride.id));
      const old = previous ? JSON.parse(previous.json) : null;
      let value = ride;
      if (!hasSamples(ride) && hasSamples(old) && !drop.has(String(ride.id))) { if (exact) refuse(); value = { ...ride, samples: old.samples }; }
      const hash = computeRideHash(value);
      const at = previous && previous.content_hash === hash && previous.updated_at > 0 ? previous.updated_at : ts;
      this.db.prepare('INSERT OR REPLACE INTO rides (id, json, position, updated_at, content_hash) VALUES (?,?,?,?,?)')
        .run(String(ride.id), JSON.stringify(value), previous?.position ?? position++, at, hash);
      this.db.prepare('DELETE FROM sync_tombstones WHERE kind=? AND id=?').run('ride', String(ride.id));
      this.analytics.indexRide(value, hash); this.summaries.put(value, hash);
    }
  }
  /** After a restore: the Apple Health days of the backup, as rows too, or the next phone sync would rebuild without them. */
  restoreAppleDays() {
    let days = {};
    try { days = JSON.parse(this.db.prepare("SELECT value FROM settings WHERE key='apex_health_v1'").get()?.value || '{}')?.days || {}; } catch { /* unreadable health data has no days */ }
    const ts = this.clock().getTime();
    for (const [day, rec] of Object.entries(days)) {
      if (!DAY_RE.test(day) || !rec || typeof rec !== 'object' || !VeloSync.isAppleDay(rec)) continue;
      const row = appleRow(day, rec);
      if (['rhr', 'hrv', 'sleepH'].every(k => row.summary[k] === null || row.summary[k] === undefined)) continue;
      const text = JSON.stringify(row);
      if (this.db.prepare("SELECT json FROM wellness_days WHERE day=? AND source='apple'").get(day)?.json !== text) {
        this.db.prepare("INSERT OR REPLACE INTO wellness_days (day, source, json, updated_at) VALUES (?,'apple',?,?)").run(day, text, ts);
      }
      this.db.prepare("DELETE FROM sync_tombstones WHERE kind='wellness' AND id=?").run(`apple:${day}`);
    }
    this.analytics.syncWellness();
  }
  putWellnessDays(source, days, { now } = {}) {
    if (typeof source !== 'string' || !source.length || source.length > 100) fail('Invalid wellness source.');
    if (!days || typeof days !== 'object' || Array.isArray(days)) fail('Wellness days must be an object.');
    const ts = Number.isFinite(now) ? now : this.clock().getTime();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const [day, data] of Object.entries(days)) {
        if (!DAY_RE.test(day)) fail('Invalid wellness day.');
        if (data === null) {
          this.db.prepare('DELETE FROM wellness_days WHERE day=? AND source=?').run(day, source);
          this.db.prepare('INSERT OR REPLACE INTO sync_tombstones (kind, id, deleted_at) VALUES (?,?,?)').run('wellness', `${source}:${day}`, ts);
        } else {
          const text = JSON.stringify(data);
          const prev = this.db.prepare('SELECT json, updated_at FROM wellness_days WHERE day=? AND source=?').get(day, source);
          const at = prev && prev.json === text && prev.updated_at > 0 ? prev.updated_at : ts;
          this.db.prepare('INSERT OR REPLACE INTO wellness_days (day, source, json, updated_at) VALUES (?,?,?,?)').run(day, source, text, at);
          this.db.prepare('DELETE FROM sync_tombstones WHERE kind=? AND id=?').run('wellness', `${source}:${day}`);
        }
      }
      this.analytics.syncWellness();
      this.db.exec('COMMIT');
    } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
  listWellnessDays({ from, to, source } = {}) {
    const where = [], params = [];
    if (from !== undefined) { where.push('day>=?'); params.push(String(from)); }
    if (to !== undefined) { where.push('day<=?'); params.push(String(to)); }
    if (source !== undefined) { where.push('source=?'); params.push(String(source)); }
    return this.db.prepare(`SELECT day, source, json, updated_at FROM wellness_days${where.length ? ' WHERE ' + where.join(' AND ') : ''} ORDER BY day, source`)
      .all(...params).map(r => ({ day: r.day, source: r.source, data: JSON.parse(r.json), updatedAt: r.updated_at || 0 }));
  }
  syncTombstones() {
    return this.db.prepare('SELECT kind, id, deleted_at FROM sync_tombstones ORDER BY kind, id').all()
      .map(r => ({ kind: r.kind, id: r.id, deletedAt: r.deleted_at || 0 }));
  }
  syncManifest() {
    const rides = this.db.prepare('SELECT id, updated_at, content_hash FROM rides ORDER BY position, id').all()
      .map(r => ({ id: r.id, updatedAt: r.updated_at || 0, contentHash: r.content_hash || '' }));
    const settings = {};
    for (const r of this.db.prepare('SELECT key, value, updated_at FROM settings ORDER BY key').all()) {
      if (VeloSync.isSyncedSetting(r.key)) settings[r.key] = { updatedAt: r.updated_at || 0, hash: sha256(r.value) };
    }
    const wellness = this.db.prepare('SELECT day, source, json, updated_at FROM wellness_days ORDER BY day, source').all()
      .map(r => ({ day: r.day, source: r.source, updatedAt: r.updated_at || 0, hash: sha256(r.json) }));
    const tombstones = this.syncTombstones();
    return { storeId: this.meta('storeId'), revision: this.revision, rides, settings, wellness, tombstones };
  }
  ridesByIds(ids = []) {
    const out = [];
    for (const id of ids) {
      const r = this.db.prepare('SELECT json, updated_at, content_hash FROM rides WHERE id=?').get(String(id));
      if (r) out.push({ ride: JSON.parse(r.json), updatedAt: r.updated_at || 0, contentHash: r.content_hash || '' });
    }
    return out;
  }
  settingsWithMeta(keys = null) {
    const out = {};
    const want = keys ? new Set(keys) : null;
    for (const r of this.db.prepare('SELECT key, value, updated_at FROM settings ORDER BY key').all()) {
      if (!VeloSync.isSyncedSetting(r.key)) continue;
      if (want && !want.has(r.key)) continue;
      out[r.key] = { value: r.value, updatedAt: r.updated_at || 0 };
    }
    return out;
  }
  wellnessByKeys(keys = []) {
    const out = [];
    for (const k of keys) {
      if (!k || !k.day || !k.source) continue;
      const r = this.db.prepare('SELECT day, source, json, updated_at FROM wellness_days WHERE day=? AND source=?').get(String(k.day), String(k.source));
      if (r) out.push({ day: r.day, source: r.source, data: JSON.parse(r.json), updatedAt: r.updated_at || 0 });
    }
    return out;
  }
  applySyncBatch({ putRides = [], delRideIds = [], putSettings = {}, delSettingKeys = [], putWellness = [], tombstones = [], now } = {}) {
    const ts = Number.isFinite(now) ? now : this.clock().getTime();
    let changed = false;
    const touched = [];
    const mark = (kind, id) => { changed = true; touched.push([kind, String(id)]); };
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const id of delRideIds) {
        const res = this.db.prepare('DELETE FROM rides WHERE id=?').run(String(id));
        if (res.changes > 0) mark('ride', id);
        this.analytics.deleteRide(String(id)); this.summaries.delete(id);
      }
      let position = Number(this.db.prepare('SELECT COALESCE(MAX(position),-1) AS n FROM rides').get().n) + 1;
      for (const wrap of putRides) {
        const ride = withoutSummary(wrap && wrap.ride ? wrap.ride : wrap);
        if (!ride || !ride.id) continue;
        validateRides([ride]);
        const id = String(ride.id);
        const previous = this.db.prepare('SELECT json, position, updated_at, content_hash FROM rides WHERE id=?').get(id);
        const old = previous ? JSON.parse(previous.json) : null;
        const value = !hasSamples(ride) && hasSamples(old) ? { ...ride, samples: old.samples } : ride;
        const hash = computeRideHash(value);
        const at = Number(wrap.updatedAt) || ts;
        if (!previous || previous.content_hash !== hash || at > (previous.updated_at || 0)) {
          if (!previous || previous.content_hash !== hash) mark('ride', id);
          this.db.prepare('INSERT OR REPLACE INTO rides (id, json, position, updated_at, content_hash) VALUES (?,?,?,?,?)')
            .run(id, JSON.stringify(value), previous?.position ?? position++, Math.max(at, previous?.updated_at || 0), hash);
          this.analytics.indexRide(value, hash); this.summaries.put(value, hash);
        }
        this.db.prepare('DELETE FROM sync_tombstones WHERE kind=? AND id=?').run('ride', id);
      }
      for (const k of delSettingKeys) {
        if (!VeloSync.isSyncedSetting(k)) continue;
        const res = this.db.prepare('DELETE FROM settings WHERE key=?').run(k);
        if (res.changes > 0) mark('setting', k);
      }
      for (const [k, entry] of Object.entries(putSettings)) {
        if (!VeloSync.isSyncedSetting(k) || !entry || entry.value === null || entry.value === undefined) continue;
        const val = String(entry.value), at = Number(entry.updatedAt) || ts;
        const prev = this.db.prepare('SELECT value, updated_at FROM settings WHERE key=?').get(k);
        if (!prev || prev.value !== val || at > (prev.updated_at || 0)) {
          if (!prev || prev.value !== val) mark('setting', k);
          this.db.prepare('INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?,?,?)').run(k, val, Math.max(at, prev?.updated_at || 0));
        }
        this.db.prepare('DELETE FROM sync_tombstones WHERE kind=? AND id=?').run('setting', k);
      }
      for (const w of putWellness) {
        if (!w || !DAY_RE.test(w.day || '') || !w.source || !w.data) continue;
        const json = JSON.stringify(w.data), at = Number(w.updatedAt) || ts;
        const prev = this.db.prepare('SELECT json, updated_at FROM wellness_days WHERE day=? AND source=?').get(w.day, w.source);
        if (!prev || prev.json !== json || at > (prev.updated_at || 0)) {
          if (!prev || prev.json !== json) changed = true;
          this.db.prepare('INSERT OR REPLACE INTO wellness_days (day, source, json, updated_at) VALUES (?,?,?,?)').run(w.day, w.source, json, Math.max(at, prev?.updated_at || 0));
        }
        this.db.prepare('DELETE FROM sync_tombstones WHERE kind=? AND id=?').run('wellness', `${w.source}:${w.day}`);
      }
      for (const t of tombstones) {
        if (!t || !t.kind || t.id === undefined || t.id === null) continue;
        const id = String(t.id), at = Number(t.deletedAt) || ts;
        const prev = this.db.prepare('SELECT deleted_at FROM sync_tombstones WHERE kind=? AND id=?').get(t.kind, id);
        if (!prev || at > prev.deleted_at) {
          this.db.prepare('INSERT OR REPLACE INTO sync_tombstones (kind, id, deleted_at) VALUES (?,?,?)').run(t.kind, id, at);
        }
        if (t.kind === 'wellness') {
          const idx = id.indexOf(':');
          if (idx > 0) {
            const src = id.slice(0, idx), day = id.slice(idx + 1);
            const r = this.db.prepare('DELETE FROM wellness_days WHERE day=? AND source=? AND updated_at<=?').run(day, src, at);
            if (r.changes > 0) changed = true;
          }
        }
      }
      if (!this.initialized && (putRides.length || Object.keys(putSettings).length || putWellness.length)) {
        this.setMeta('initialized', 1);
        changed = true;
      }
      if (changed) { this.setMeta('revision', this.revision + 1); this.logChange(this.revision, '', touched); }
      this.analytics.syncWellness();
      this.db.exec('COMMIT');
      if (changed) { this.scheduleBackup(); this.scheduleSummaries(); }
      return { ok: true, changed, revision: this.revision, storeId: this.meta('storeId') };
    } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
  migrate(input) {
    validateRides(input.rides); validateSettings(input.settings); validateDbSettings(input.dbSettings || []);
    input = { ...input, rides: input.rides.map(withoutSummary) };
    const replay = this.db.prepare('SELECT result FROM operations WHERE id=?').get(input.operationId);
    if (replay) return JSON.parse(replay.result);
    this.checkRevision(input);
    if (this.initialized) fail('This PC already has saved data. Reload to use it.', 409);
    let profiles = [];
    try { profiles = JSON.parse(input.settings.apex_velo_profiles || '[]') || []; } catch { profiles = []; }
    // Verify a recovery snapshot of the complete browser export BEFORE committing migration.
    this.writeSnapshot({ app: 'APEX VELO LAB', exportedAt: this.clock().toISOString(), history: input.rides,
      settings: input.settings, dbSettings: input.dbSettings || [], profiles }, 'migration');
    return this.mutate(input, () => {
      this.applyRides(input.rides, [], { exact: true }); this.applySettings(input.settings);
      for (const s of input.dbSettings || []) this.db.prepare('INSERT OR REPLACE INTO db_settings VALUES (?,?)').run(s.key, JSON.stringify(s));
      this.setMeta('initialized', 1); this.setMeta('migratedAt', this.clock().toISOString());
      // Verify the complete serialized content before COMMIT, not just record counts.
      const savedRides = this.db.prepare('SELECT json FROM rides ORDER BY position, id').all(), savedSettings = this.settings(), wantedSettings = Object.entries(input.settings).filter(([,v]) => v !== null);
      const restorePoints = new Map(this.dbSettings().map(s => [s.key, JSON.stringify(s)]));
      if (savedRides.length !== input.rides.length || savedRides.some((r, i) => r.json !== JSON.stringify(input.rides[i])) || Object.keys(savedSettings).length !== wantedSettings.length
        || wantedSettings.some(([k,v]) => savedSettings[k] !== v) || restorePoints.size !== (input.dbSettings || []).length
        || (input.dbSettings || []).some(s => restorePoints.get(s.key) !== JSON.stringify(s))) fail('Migration verification failed.', 500);
    }, { everything: true });
  }
  update(input) {
    if (!this.initialized) fail('Finish migration before saving.', 409);
    return this.mutate(input, ({ merge }) => {
      if (input.put !== undefined || input.del !== undefined || input.clear) this.applyRides(input.put || [], input.del || [], { exact: !!input.exact, clear: !!input.clear, dropSamples: input.dropSamples });
      if (input.order) {
        if (!Array.isArray(input.order) || input.order.some(id => !['number','string'].includes(typeof id))) fail('Invalid ride order.');
        input.order.forEach((id, position) => this.db.prepare('UPDATE rides SET position=? WHERE id=?').run(position, String(id)));
      }
      if (input.settings) {
        validateSettings(input.settings);
        this.applySettings(merge.size ? this.mergeStaleSettings(input.settings, merge, input.removed, this.clock().getTime()) : input.settings);
      }
      if (input.dbPut) {
        validateDbSettings(input.dbPut);
        for (const s of input.dbPut) this.db.prepare('INSERT OR REPLACE INTO db_settings VALUES (?,?)').run(s.key, JSON.stringify(s));
      }
      if (input.dbDelete) {
        if (!Array.isArray(input.dbDelete) || input.dbDelete.some(k => typeof k !== 'string')) fail('Invalid restore point deletion.');
        for (const k of input.dbDelete) this.db.prepare('DELETE FROM db_settings WHERE key=?').run(k);
      }
    });
  }
  /** Everything a backup holds. Its rides are read from the database while the backup is written. */
  payload(seen) { return databasePayload(this.db, this.clock().toISOString(), seen); }
  /**
   * The JSON file of History > Backup JSON in pieces, with every ride's samples straight from the database and
   * from one moment, however long the download takes. Without restore points, as this file always was.
   */
  *exportPieces() {
    const db = new DatabaseSync(this.file, { readOnly: true });
    try {
      db.exec('PRAGMA busy_timeout=5000; BEGIN;');
      const { dbSettings: _, ...payload } = databasePayload(db, this.clock().toISOString());
      yield* payloadPieces(payload); yield '}';
    } finally { db.close(); }
  }
  snapshotName() { return `apex_${this.clock().toISOString().replace(/[:.]/g, '-')}_${crypto.randomBytes(4).toString('hex')}.json.gz`; }
  /** Writes a backup, reads it back and compares, and only then names it and lets older ones go. */
  writeSnapshot(payload, reason = 'automatic', seen = null) {
    if (Array.isArray(payload.history)) validateRides(payload.history);
    validateSettings(payload.settings || {}); if (Array.isArray(payload.dbSettings) || !payload.dbSettings) validateDbSettings(payload.dbSettings || []);
    const name = this.snapshotName(), target = path.join(this.backupDir, name), tmp = target + '.tmp';
    fs.mkdirSync(this.backupDir, { recursive: true });
    try {
      const checksum = writeSnapshotFile(tmp, payload, reason);
      const info = this.inspectSnapshot(tmp);
      assertSame(info, checksum, seen);
      return this.snapshotSaved({ name, info, ...publishSnapshot(tmp, target, this.mirrorDir) });
    } catch (e) { try { fs.unlinkSync(tmp); } catch {} throw e; }
  }
  /** After a new backup is in place: remember it, remove the ones retention no longer keeps, report a failed copy. */
  snapshotSaved({ name, info, bytes, mirrorError }, { read = true } = {}) {
    this.rememberSnapshot(path.join(this.backupDir, name), info);
    this.lastBackupError = null;
    this.backupRetryMs = 15000;
    try { this.pruneBackups({ read }); } catch (e) { this.lastBackupError = `Backup saved, but removing an older copy failed: ${e.message}`; }
    if (mirrorError) this.lastBackupError = mirrorError;
    return { name, at: info.at, rides: info.rides, reason: info.reason, bytes };
  }
  /** Checks a backup file and says what is in it, without keeping its rides. */
  inspectSnapshot(file) { const { payload: _, ...info } = readSnapshotFile(file); return info; }
  /** A backup file with all its rides. */
  readSnapshot(file) {
    const history = [], { payload, reason, verified } = readSnapshotFile(file, { onRide: ride => history.push(ride) });
    return { payload: { ...payload, history }, reason, verified };
  }
  /**
   * What the backup list and pruning need from a snapshot (date, counts, reason). A snapshot never changes
   * once written, so it is read and verified once and remembered by name, size and time - also over a restart -
   * instead of unpacking every backup again. Returns null for one that was not read yet when `read` is false.
   * Restoring always checks the whole file again.
   */
  snapshotInfo(file, { read = true } = {}) {
    let st; try { st = fs.statSync(file); } catch { return { corrupt: true }; }
    const same = hit => hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs;
    const hit = this.snapshotCache.get(file);
    if (same(hit)) return hit.info;
    const row = this.db.prepare('SELECT size, mtime AS mtimeMs, info FROM backup_files WHERE file=?').get(file);
    if (same(row)) { const info = JSON.parse(row.info); this.snapshotCache.set(file, { size: st.size, mtimeMs: st.mtimeMs, info }); return info; }
    if (!read) return null;
    try { return this.rememberSnapshot(file, this.inspectSnapshot(file), st); }
    catch { return { corrupt: true }; }
  }
  rememberSnapshot(file, { at, rides, profiles, reason, verified }, st = fs.statSync(file)) {
    const info = { at: at || st.mtime.toISOString(), rides, profiles, reason, verified, bytes: st.size };
    this.snapshotCache.set(file, { size: st.size, mtimeMs: st.mtimeMs, info });
    this.db.prepare('INSERT OR REPLACE INTO backup_files (file, size, mtime, info) VALUES (?,?,?,?)').run(file, st.size, st.mtimeMs, JSON.stringify(info));
    return info;
  }
  importSnapshot(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail('Not an Apex backup.');
    const { payload } = readSnapshotFile(Buffer.from(JSON.stringify(value)));
    return this.writeSnapshot({ ...payload, history: value.history, exportedAt: payload.exportedAt || this.clock().toISOString() }, 'imported');
  }
  backupFiles() {
    try { return fs.readdirSync(this.backupDir).filter(n => /^apex_\d{4}-\d{2}-\d{2}T[\w-]+\.json\.gz$/.test(n)).sort().reverse(); } catch { return []; }
  }
  legacyFiles() {
    try { return this.legacyDir ? fs.readdirSync(this.legacyDir).filter(n => /^apex_velo_backup_\d{4}-\d{2}-\d{2}_\d{6}\.json\.gz$/.test(n)) : []; } catch { return []; }
  }
  /** The backups there are. With `read: false` one that was not read yet is listed by its date and size (`checking`). */
  backups({ read = true } = {}) {
    const list = [];
    const add = (dir, name, legacy) => {
      const file = path.join(dir, name), info = this.snapshotInfo(file, { read }), shown = legacy ? 'legacy:' + name : name;
      if (!info) { const st = fs.statSync(file, { throwIfNoEntry: false }); if (st) list.push({ name: shown, at: (legacy ? null : writtenAt(name)) || st.mtime.toISOString(), checking: true, bytes: st.size }); }
      else list.push(info.corrupt ? { name: shown, corrupt: true, reason: 'Unreadable backup' } : { name: shown, ...info });
    };
    for (const n of this.backupFiles()) add(this.backupDir, n, false);
    for (const n of this.legacyFiles()) add(this.legacyDir, n, true);
    return { ok: true, dir: this.backupDir, error: this.lastBackupError, files: list.sort((a,b) => String(b.at || '').localeCompare(String(a.at || ''))) };
  }
  snapshotFile(name) {
    if (typeof name !== 'string') fail('Select a backup.');
    const legacy = name.startsWith('legacy:'); const raw = legacy ? name.slice(7) : name;
    const valid = legacy ? /^apex_velo_backup_\d{4}-\d{2}-\d{2}_\d{6}\.json\.gz$/ : /^apex_\d{4}-\d{2}-\d{2}T[\w-]+\.json\.gz$/;
    if (!valid.test(raw) || (legacy && !this.legacyDir)) fail('Invalid backup name.');
    return path.join(legacy ? this.legacyDir : this.backupDir, raw);
  }
  restore(input) {
    const replay = this.db.prepare('SELECT result FROM operations WHERE id=?').get(input.operationId);
    if (replay) return JSON.parse(replay.result);
    this.checkRevision(input);
    // Checked as a whole before anything is written; its rides are then read again one at a time.
    const bytes = unpack(this.snapshotFile(input.name)), spans = [];
    const { payload } = readSnapshotFile(bytes, { onRide: (_, text) => spans.push(text) });
    // A failed safety backup aborts the restore before any live data is changed.
    const seen = {};
    this.writeSnapshot(this.payload(seen), 'before-restore', seen);
    return this.mutate(input, () => {
      this.applyRides((function* () { for (const text of spans) yield JSON.parse(text.toString('utf8')); })(), [], { exact: true, replace: true });
      if (payload.settings) { this.db.exec('DELETE FROM settings'); this.applySettings(payload.settings); }
      else {
        const s = {};
        if (payload.profiles?.length) s.apex_velo_profiles = JSON.stringify(payload.profiles);
        if (payload.activeProfileId) s.apex_velo_active_prof_id = payload.activeProfileId;
        if (payload.workoutLibrary) s.apex_velo_saved_workouts = JSON.stringify(payload.workoutLibrary);
        if (payload.health) s.apex_health_v1 = JSON.stringify(payload.health);
        this.applySettings(s);
      }
      this.db.exec('DELETE FROM db_settings');
      for (const s of payload.dbSettings || []) this.db.prepare('INSERT INTO db_settings VALUES (?,?)').run(s.key, JSON.stringify(s));
      this.restoreAppleDays();
      this.setMeta('initialized', 1);
    }, { everything: true });
  }
  /** Removes the backups retention does not keep. Not before all of them are known: nothing is removed on a guess. */
  pruneBackups({ read = true } = {}) {
    if (!read && this.backupFiles().some(n => !this.snapshotInfo(path.join(this.backupDir, n), { read }))) return;
    const files = this.backupFiles(), keep = new Set(files.slice(0, 14)), days = new Set(), weeks = new Set(), months = new Set();
    let migration = false, restoreCount = 0;
    for (const n of files) {
      const snap = this.snapshotInfo(path.join(this.backupDir, n));
      if (snap.corrupt) { keep.add(n); continue; }
      const d = new Date(snap.at), day = d.toISOString().slice(0,10), month = day.slice(0,7);
      const monday = new Date(d); monday.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7); const week = monday.toISOString().slice(0,10);
      if (!days.has(day) && days.size < 30) { days.add(day); keep.add(n); }
      if (!weeks.has(week) && weeks.size < 12) { weeks.add(week); keep.add(n); }
      if (!months.has(month) && months.size < 12) { months.add(month); keep.add(n); }
      if (snap.reason === 'migration' && !migration) { migration = true; keep.add(n); }
      if (snap.reason === 'before-restore' && restoreCount++ < 5) keep.add(n);
    }
    for (const n of files) if (!keep.has(n)) { this.forgetSnapshot(path.join(this.backupDir, n)); }
  }
  forgetSnapshot(file) { fs.unlinkSync(file); this.snapshotCache.delete(file); this.db.prepare('DELETE FROM backup_files WHERE file=?').run(file); }
  /** Makes a backup here and now. The server uses backupInBackground, which does the same without holding it up. */
  backup(reason = 'manual') {
    if (!this.initialized) fail('Open Apex to migrate your browser data first.', 409);
    const seen = {}, saved = this.writeSnapshot(this.payload(seen), reason, seen);
    this.backupPending = false;
    return saved;
  }
  /** Runs one job of snapshot-worker.cjs; `onItem` gets what it reports along the way. */
  runWorker(job, onItem = () => {}) {
    return new Promise((resolve, reject) => {
      const worker = new Worker(path.join(__dirname, 'snapshot-worker.cjs'), { workerData: job });
      this.worker = worker;
      const end = (fn, value) => { if (this.worker === worker) this.worker = null; fn(value); };
      worker.on('message', m => {
        if (!m.done) { try { onItem(m); } catch { /* the store closed meanwhile */ } return; }
        if (m.error) end(reject, Object.assign(new Error(m.error), m.status ? { status: m.status } : {})); else end(resolve, m.result);
      });
      worker.on('error', e => end(reject, e));
      worker.on('exit', () => end(reject, new Error('The backup was interrupted.')));
    });
  }
  /** Backup work one after the other: two at a time would only slow each other down. */
  queueWork(work) {
    const run = (this.backupWork || Promise.resolve()).then(() => { if (this.closed) fail('The local database is closed.', 503); return work(); });
    this.backupWork = run.catch(() => {});
    return run;
  }
  /** A backup written, read back and compared on another thread. Saves made meanwhile count for the next one. */
  backupInBackground(reason = 'manual') {
    return this.queueWork(async () => {
      if (!this.initialized) fail('Open Apex to migrate your browser data first.', 409);
      const wasPending = this.backupPending;
      this.backupPending = false;
      try {
        const made = await this.runWorker({ op: 'backup', dbFile: this.file, dir: this.backupDir, name: this.snapshotName(), reason, exportedAt: this.clock().toISOString(), mirrorDir: this.mirrorDir });
        if (this.closed) return null;
        const saved = this.snapshotSaved(made, { read: false });
        this.clearLeftovers();
        return saved;
      } catch (e) { this.backupPending ||= wasPending; throw e; }
    });
  }
  /** Reads the backups that were not read yet (after an update, or copied into the folder), one after the other. */
  readNewBackups() {
    const remember = ({ file, info }) => {
      const st = fs.statSync(file, { throwIfNoEntry: false });
      if (!st || this.closed) return;
      // Not remembered over a restart: a file that could not be read may only have been in use.
      if (info) this.rememberSnapshot(file, info, st); else this.snapshotCache.set(file, { size: st.size, mtimeMs: st.mtimeMs, info: { corrupt: true } });
    };
    const run = async () => {
      const files = [...this.backupFiles().map(n => path.join(this.backupDir, n)), ...this.legacyFiles().map(n => path.join(this.legacyDir, n))]
        .filter(file => !this.snapshotInfo(file, { read: false }));
      // One job each, so that a new backup never waits for all of them.
      for (const file of files) await this.queueWork(() => this.runWorker({ op: 'inspect', files: [file] }, remember));
    };
    this.readingBackups ||= run().finally(() => { this.readingBackups = null; });
    return this.readingBackups;
  }
  /** Checks one backup completely, on another thread. */
  async preview(name) {
    const file = this.snapshotFile(name);
    let found = null, problem = 'Backup not found.';
    if (fs.existsSync(file)) await this.queueWork(() => this.runWorker({ op: 'inspect', files: [file] }, m => { found = m.info; problem = m.error; }));
    if (!found) fail(problem);
    const { at, rides, samples, profiles, reason, verified, settings } = found;
    return { ok: true, name, at, rides, samples, profiles, reason, verified, settings };
  }
  /** Unfinished files of a backup that was cut off (the PC was switched off): they were never backups. */
  clearLeftovers() {
    for (const n of fs.readdirSync(this.backupDir)) {
      if (!/^apex_\d{4}-\d{2}-\d{2}T[\w-]+\.json\.gz\.tmp$/.test(n)) continue;
      const file = path.join(this.backupDir, n), st = fs.statSync(file, { throwIfNoEntry: false });
      if (st && Date.now() - st.mtimeMs > 86400000) try { fs.unlinkSync(file); } catch { /* the next backup tries again */ }
    }
  }
  scheduleBackup(delayMs = 15000) {
    this.backupPending = true;
    clearTimeout(this.backupTimer);
    this.backupTimer = setTimeout(() => {
      this.backupInBackground('automatic').catch(e => {
        if (this.closed) return;
        this.lastBackupError = e.message;
        this.backupRetryMs = Math.min((this.backupRetryMs || 15000) * 2, 15 * 60000);
        this.scheduleBackup(this.backupRetryMs);
      });
    }, delayMs);
    this.backupTimer.unref();
  }
  /** Before the server stops: waits for a backup that is running and makes the one that is due. */
  async flushBackup() {
    clearTimeout(this.backupTimer);
    this.backupTimer = null;
    if (this.backupWork) await this.backupWork;
    if (!this.backupPending || !this.initialized || this.closed) return;
    try { await this.backupInBackground('automatic'); } catch (e) { this.lastBackupError = e.message; }
  }
  /** One backup a day even when nothing changes, judged by when the newest readable one was written. */
  startDailyBackups() {
    const check = async () => {
      if (this.closed || !this.initialized) return;
      const newest = this.backupFiles().find(n => !this.snapshotInfo(path.join(this.backupDir, n), { read: false })?.corrupt);
      const at = newest ? Date.parse(writtenAt(newest)) : NaN;
      if (Number.isFinite(at) && this.clock().getTime() - at < 86400000) return;
      try { await this.backupInBackground('daily'); } catch (e) { if (!this.closed) this.lastBackupError = e.message; }
    };
    this.dailyTimer = setInterval(check, 3600000); this.dailyTimer.unref();
    this.scheduleSummaries(200);
    return check().then(() => this.readNewBackups()).then(() => { if (!this.closed) this.pruneBackups({ read: false }); }).catch(e => { if (!this.closed) this.lastBackupError = e.message; });
  }
  ingestHealthAutoExport(payload) {
    const parsed = RawHealth.parseHealthAutoExportPayload(payload);
    if (!parsed.readings.length && !parsed.sleepSessions.length) {
      return { readings: 0, sleepSessions: 0, metrics: [], touchedDays: 0 };
    }
    return this.analytics.ingestRawHealth(parsed, { transactional: true });
  }
  healthMetricsView(opts = {}) { return this.analytics.healthMetricsView(opts); }
  analyticsStatus() { return this.analytics.status(); }
  close() {
    this.closed = true;
    clearTimeout(this.backupTimer); clearTimeout(this.summaryTimer); clearInterval(this.dailyTimer);
    if (this.worker) this.worker.terminate().catch(() => {});
    this.db.close();
  }
}
module.exports = { LocalStore, settingKey, dataDirectory, MAX_BYTES };
