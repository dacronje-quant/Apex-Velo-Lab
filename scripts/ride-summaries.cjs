'use strict';
/**
 * Rides without their per-second samples, for the app's start.
 *
 * The app holds the whole ride list, but the samples of a long history are hundreds of megabytes. So the store
 * keeps next to each ride a small copy without samples, plus `sampleSummary` (js/velo-ride-summary.js): what the
 * analytics across rides need from the samples, made by the same code, so the numbers are the same. The app loads
 * the samples of a ride when a view needs them.
 *
 * The table is an addition only. The rides themselves stay stored exactly as before, everything here can be made
 * again from them, and an earlier version of Apex ignores the table: a row counts only while its content_hash is
 * the ride's, so rides changed by such a version are noticed and copied again.
 */
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');

/** VeloRideSummary with the page's own analytics files, kept apart from the server's globals. */
let loaded = null;
function rideSummary() {
  if (loaded) return loaded;
  const source = ['velo-metrics', 'velo-insight', 'velo-trends', 'velo-power'].map(n => fs.readFileSync(path.join(__dirname, '../js', `${n}.js`), 'utf8')).join('\n');
  const model = fs.readFileSync(path.join(__dirname, '../js/velo-ftp-model.js'), 'utf8');
  const summary = fs.readFileSync(path.join(__dirname, '../js/velo-ride-summary.js'), 'utf8');
  loaded = vm.runInThisContext(`(function (window, module) {\n${source}\nwindow.VeloPower = VeloPower;\n${model}\nconst VeloFtpModel = window.VeloFtpModel;\n${summary}\nreturn VeloRideSummary;\n})`,
    { filename: 'ride-summaries' })({}, undefined);
  return loaded;
}

const count = ride => (Array.isArray(ride.samples) ? ride.samples.length : 0);
/** What the ride recorded, for choosing the better of two copies (js/velo-dedupe.js) when the samples are not loaded. */
const channels = samples => ['power', 'hr', 'cadence', 'dist'].filter(k => samples.some(s => Number(s?.[k]) > 0));
/** Everything a summary depends on besides its version: the samples and the few ride fields VeloRideSummary.of reads. */
const basisOf = (ride, contentHash) => JSON.stringify([String(contentHash).split(':')[1] || '', ride.ftpAtRide, ride.activityType, ride.np, ride.avgWatts, ride.avgPower, ride.avgHr, ride.duration, ride.if]);

class RideSummaries {
  constructor(db) { this.db = db; }
  get version() { return rideSummary().VERSION; }
  initSchema() {
    this.db.exec(`CREATE TABLE IF NOT EXISTS ride_summaries (id TEXT PRIMARY KEY, content_hash TEXT NOT NULL, json TEXT NOT NULL, samples INTEGER NOT NULL,
      basis TEXT NOT NULL, summary TEXT, summary_basis TEXT);
      DELETE FROM ride_summaries WHERE id NOT IN (SELECT id FROM rides);`);
  }
  /** Keeps the copy without samples of a ride that is being saved. A summary made from the same samples stays. */
  put(ride, contentHash) {
    const n = count(ride);
    let slim = ride;
    if (n) { const { samples: _, ...rest } = ride; slim = rest; }
    this.db.prepare(`INSERT INTO ride_summaries (id, content_hash, json, samples, basis) VALUES (?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET content_hash=excluded.content_hash, json=excluded.json, samples=excluded.samples, basis=excluded.basis`)
      .run(String(ride.id), contentHash, JSON.stringify(slim), n, basisOf(ride, contentHash));
  }
  delete(id) { this.db.prepare('DELETE FROM ride_summaries WHERE id=?').run(String(id)); }
  clear() { this.db.exec('DELETE FROM ride_summaries'); }
  /** Copies rides that have none yet, or that an earlier version of Apex changed. */
  catchUp() {
    const ids = this.db.prepare('SELECT r.id FROM rides r LEFT JOIN ride_summaries s ON s.id=r.id WHERE s.id IS NULL OR s.content_hash<>COALESCE(r.content_hash,\'\')').all();
    const read = this.db.prepare('SELECT json, content_hash FROM rides WHERE id=?');
    for (let i = 0; i < ids.length; i += 50) {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        for (const { id } of ids.slice(i, i + 50)) { const row = read.get(id); if (row) this.put(JSON.parse(row.json), row.content_hash || ''); }
        this.db.exec('COMMIT');
      } catch (e) { this.db.exec('ROLLBACK'); throw e; }
    }
  }
  current(row) { return row.summary !== null && row.summary_basis === `${this.version}|${row.basis}`; }
  /**
   * Every ride in saved order without samples. A ride whose samples are stored says so in `sampleSummary`:
   * `n` is their number, and `v` is 0 while its summary is still to be made (or there is none to make).
   */
  rides() {
    this.catchUp();
    const full = this.db.prepare('SELECT json FROM rides WHERE id=?');
    return this.db.prepare(`SELECT r.id, s.json, s.samples, s.basis, s.summary, s.summary_basis FROM rides r
      LEFT JOIN ride_summaries s ON s.id=r.id AND s.content_hash=COALESCE(r.content_hash,'') ORDER BY r.position, r.id`).all().map(row => {
      if (row.json === null) return JSON.parse(full.get(row.id).json); // a ride is never left out, whatever became of its copy
      const ride = JSON.parse(row.json);
      if (row.samples > 0) ride.sampleSummary = this.current(row) ? JSON.parse(row.summary) : { v: 0, n: row.samples };
      return ride;
    });
  }
  /** The rides whose summary is still to be made. */
  pending() { return this.db.prepare("SELECT id FROM ride_summaries WHERE samples>0 AND (summary_basis IS NULL OR summary_basis <> ? || '|' || basis)").all(String(this.version)).map(r => r.id); }
  /** Makes summaries for about `budgetMs`, first those of `ids`. Returns { id: summary } of the ones made and how many are left. */
  make({ ids = null, budgetMs = 300 } = {}) {
    const wanted = this.pending(), first = ids ? new Set(ids.map(String)) : null;
    const queue = first ? wanted.filter(id => first.has(id)) : wanted;
    const end = Date.now() + budgetMs, made = {};
    const read = this.db.prepare('SELECT r.json, s.basis FROM rides r JOIN ride_summaries s ON s.id=r.id AND s.content_hash=COALESCE(r.content_hash,\'\') WHERE r.id=?');
    const done = [];
    for (const id of queue) {
      if (done.length && Date.now() >= end) break;
      const row = read.get(id);
      if (!row) continue;
      const ride = JSON.parse(row.json), n = count(ride);
      let summary = null;
      try { summary = rideSummary().of(ride); } catch { /* unusual samples: the ride's own view still shows them */ }
      done.push([id, row.basis, { ...(summary || { v: 0, n }), ch: channels(ride.samples || []) }]);
    }
    if (done.length) {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        for (const [id, basis, summary] of done) {
          this.db.prepare('UPDATE ride_summaries SET summary=?, summary_basis=? WHERE id=? AND basis=?').run(JSON.stringify(summary), `${this.version}|${basis}`, id, basis);
          made[id] = summary;
        }
        this.db.exec('COMMIT');
      } catch (e) { this.db.exec('ROLLBACK'); throw e; }
    }
    return { made, pending: queue.length - done.length };
  }
  /** The summaries of these rides that are made: { id: summary }. */
  of(ids) {
    const out = {}, read = this.db.prepare('SELECT samples, basis, summary, summary_basis FROM ride_summaries WHERE id=?');
    for (const id of ids) { const row = read.get(String(id)); if (row && row.samples > 0 && this.current(row)) out[id] = JSON.parse(row.summary); }
    return out;
  }
}
module.exports = { RideSummaries, rideSummary };
