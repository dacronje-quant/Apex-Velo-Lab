'use strict';
/**
 * Backup files (data folder\backups\apex_*.json.gz), written and read a ride at a time.
 *
 * The file is what it always was: one JSON object, gzipped, with the SHA-256 of JSON.stringify(payload) in
 * `storageBackup` at its end. Earlier versions of Apex and the phone read these files, and this reads theirs.
 * Only the way there changed: a long history no longer has to fit in one string (which JavaScript caps at
 * about 512 MB, some 700 hours of rides), so neither a backup nor its check can fail because of its size.
 */
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), zlib = require('node:zlib');
const { pipeline } = require('node:stream/promises');
const { fail, rideChecker, validateSettings, validateDbSettings } = require('./store-rules.cjs');

/** The largest backup file that is opened, and the most it may unpack to. */
const MAX_FILE_BYTES = 1024 ** 3, MAX_CONTENT_BYTES = 8 * 1024 ** 3;
const PIECE = 1 << 20;
/** The payload's long lists: written and read one element at a time. */
const LISTS = new Set(['history', 'dbSettings']);

/** A list whose elements are JSON text already, made on demand (rides straight from the database). */
class JsonTexts {
  constructor(make) { this.make = make; }
  [Symbol.iterator]() { return this.make()[Symbol.iterator](); }
}

/** JSON.stringify(payload) in pieces, without the closing brace. */
function* payloadPieces(payload) {
  let comma = '{';
  for (const [key, value] of Object.entries(payload)) {
    if (LISTS.has(key) && (value instanceof JsonTexts || Array.isArray(value))) {
      yield `${comma}${JSON.stringify(key)}:[`;
      let sep = '';
      for (const item of value) { yield sep + (value instanceof JsonTexts ? item : JSON.stringify(item) ?? 'null'); sep = ','; }
      yield ']';
    } else {
      const text = JSON.stringify(value);
      if (text === undefined) continue;
      yield `${comma}${JSON.stringify(key)}:${text}`;
    }
    comma = ',';
  }
  if (comma === '{') yield '{';
}

/**
 * A gzip file written synchronously in pieces. Every piece is compressed on its own and ends on a byte boundary,
 * so together they are one ordinary gzip member, which browsers and phones can open as well.
 */
class GzipFile {
  constructor(file) {
    this.fd = fs.openSync(file, 'w'); this.crc = 0; this.size = 0; this.held = []; this.heldBytes = 0;
    fs.writeSync(this.fd, Buffer.from([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 0xff]));
  }
  write(bytes) {
    this.held.push(bytes); this.heldBytes += bytes.length;
    if (this.heldBytes >= PIECE) this.flush();
  }
  out(bytes) { for (let at = 0; at < bytes.length;) at += fs.writeSync(this.fd, bytes, at); }
  flush() {
    if (!this.heldBytes) return;
    const bytes = this.held.length === 1 ? this.held[0] : Buffer.concat(this.held, this.heldBytes);
    this.held = []; this.heldBytes = 0;
    this.crc = zlib.crc32(bytes, this.crc); this.size += bytes.length;
    this.out(zlib.deflateRawSync(bytes, { finishFlush: zlib.constants.Z_SYNC_FLUSH }));
  }
  /** Ends the stream and waits until it is on the disk. */
  finish() {
    this.flush();
    const tail = Buffer.alloc(10); tail[0] = 3; // an empty last block
    tail.writeUInt32LE(this.crc >>> 0, 2); tail.writeUInt32LE(this.size % 0x100000000, 6);
    this.out(tail); fs.fsyncSync(this.fd);
  }
  close() { if (this.fd !== null) { fs.closeSync(this.fd); this.fd = null; } }
}

/** Writes `payload` as a backup file. Returns its checksum. */
function writeSnapshotFile(file, payload, reason) {
  const out = new GzipFile(file), hash = crypto.createHash('sha256');
  try {
    for (const piece of payloadPieces(payload)) { const bytes = Buffer.from(piece); hash.update(bytes); out.write(bytes); }
    const checksum = hash.update('}').digest('hex');
    out.write(Buffer.from(`,"storageBackup":${JSON.stringify({ version: 1, checksum, reason })}}`));
    out.finish();
    return checksum;
  } finally { out.close(); }
}

const QUOTE = 0x22, BACKSLASH = 0x5c, COMMA = 0x2c, COLON = 0x3a, OPEN = 0x7b, CLOSE = 0x7d, LIST = 0x5b, LIST_END = 0x5d;
const isSpace = c => c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09;

/**
 * Splits the bytes of a JSON object into its values, and the LISTS into their elements, as they arrive:
 * onValue(key, bytes) and onItem(key, bytes); onList(key) opens a list. The pieces are not checked here
 * beyond their nesting; whoever parses them finds what is not JSON.
 */
class JsonSplitter {
  constructor({ onValue, onList, onItem }) { Object.assign(this, { onValue, onList, onItem }); this.state = 'start'; this.parts = []; }
  bad() { throw new SyntaxError('The backup is not valid JSON.'); }
  /** `from`..`to` of this chunk ends the value being read, which may have begun in earlier chunks. */
  take(chunk, from, to) {
    const last = chunk.subarray(from, to);
    if (!this.parts.length) return last;
    const all = Buffer.concat([...this.parts, last]); this.parts = [];
    return all;
  }
  push(chunk) {
    let i = 0, from = 0;
    const n = chunk.length;
    while (i < n) {
      const c = chunk[i];
      if (this.state === 'value' || this.state === 'key') {
        // Inside a value: up to the end of its string, its last bracket, or (a number, true, null) what follows it.
        let { depth, text, escaped } = this;
        const plain = this.plain;
        let done = false;
        for (; i < n; i++) {
          const b = chunk[i];
          if (text) {
            if (escaped) escaped = false;
            else if (b === BACKSLASH) escaped = true;
            else if (b === QUOTE) { text = false; if (!depth) { i++; done = true; break; } }
          } else if (plain) {
            if (b === COMMA || b === CLOSE || b === LIST_END || isSpace(b)) { done = true; break; }
          } else if (b === QUOTE) text = true;
          else if (b === OPEN || b === LIST) depth++;
          else if (b === CLOSE || b === LIST_END) { if (!--depth) { i++; done = true; break; } }
        }
        Object.assign(this, { depth, text, escaped });
        if (!done) break;
        const bytes = this.take(chunk, from, i);
        if (this.state === 'key') { this.key = JSON.parse(bytes.toString('utf8')); this.state = 'colon'; }
        else if (this.list) { this.onItem(this.key, bytes); this.state = 'item-end'; }
        else { this.onValue(this.key, bytes); this.state = 'value-end'; }
        continue;
      }
      i++;
      if (isSpace(c)) continue;
      const begin = state => { this.state = state; from = i - 1; this.depth = c === OPEN || c === LIST ? 1 : 0; this.text = c === QUOTE; this.escaped = false; this.plain = !this.depth && !this.text; };
      if (this.state === 'start') { if (c !== OPEN) this.bad(); this.state = 'first-key'; }
      else if (this.state === 'first-key' || this.state === 'next-key') {
        if (c === CLOSE && this.state === 'first-key') this.state = 'end'; else if (c === QUOTE) begin('key'); else this.bad();
      } else if (this.state === 'colon') { if (c !== COLON) this.bad(); this.state = 'before-value'; }
      else if (this.state === 'before-value') {
        if (c === LIST && LISTS.has(this.key)) { this.list = true; this.onList(this.key); this.state = 'first-item'; }
        else if (c === COMMA || c === CLOSE || c === LIST_END || c === COLON) this.bad();
        else begin('value');
      } else if (this.state === 'first-item' || this.state === 'next-item') {
        if (c === LIST_END && this.state === 'first-item') { this.list = false; this.state = 'value-end'; }
        else if (c === COMMA || c === CLOSE || c === LIST_END || c === COLON) this.bad();
        else begin('value');
      } else if (this.state === 'item-end') {
        if (c === COMMA) this.state = 'next-item'; else if (c === LIST_END) { this.list = false; this.state = 'value-end'; } else this.bad();
      } else if (this.state === 'value-end') { if (c === COMMA) this.state = 'next-key'; else if (c === CLOSE) this.state = 'end'; else this.bad(); }
      else this.bad(); // something after the end
    }
    if (this.state === 'value' || this.state === 'key') this.parts.push(chunk.subarray(from));
  }
  end() { if (this.state !== 'end') throw new SyntaxError('The backup is incomplete.'); }
}

/**
 * Reads and checks a backup as its bytes arrive: the checksum over the same text JSON.stringify(payload) gives,
 * every ride, the settings and the restore points. `onRide(ride, bytes)` sees each ride; `payload` keeps the rest
 * (its `history` is null, in the place the rides had).
 */
class SnapshotCheck {
  constructor({ onRide = null } = {}) {
    this.hash = crypto.createHash('sha256'); this.comma = '{'; this.payload = {}; this.rides = 0; this.samples = 0; this.problem = null;
    const checkRide = rideChecker(), lists = {};
    const sum = text => this.hash.update(text);
    this.splitter = new JsonSplitter({
      onList: key => { this.closeList(); lists[key] = 0; this.openList = true; if (key === 'dbSettings') this.payload.dbSettings = []; else { this.payload.history = null; this.hasHistory = true; } sum(`${this.comma}${JSON.stringify(key)}:[`); this.comma = ','; },
      onItem: (key, bytes) => {
        const item = JSON.parse(bytes.toString('utf8'));
        sum((lists[key]++ ? ',' : '') + JSON.stringify(item));
        if (key === 'dbSettings') { this.payload.dbSettings.push(item); return; }
        this.rides++; this.samples += item?.samples?.length || 0;
        // A wrong checksum is reported first: it says more than whichever ride looks odd because of it.
        try { checkRide(item); } catch (e) { this.problem ||= e; return; }
        if (onRide) onRide(item, bytes);
      },
      onValue: (key, bytes) => {
        this.closeList();
        const value = JSON.parse(bytes.toString('utf8'));
        if (key === 'storageBackup') { this.stamp = value; return; }
        this.payload[key] = value;
        sum(`${this.comma}${JSON.stringify(key)}:${JSON.stringify(value)}`); this.comma = ',';
      }
    });
  }
  closeList() { if (this.openList) { this.hash.update(']'); this.openList = false; } }
  push(bytes) { this.splitter.push(bytes); }
  /** What the backup holds; throws when it is damaged, was changed or is not a backup. */
  end() {
    this.splitter.end(); this.closeList();
    const { payload, stamp } = this;
    if (payload.app !== 'APEX VELO LAB') fail('Not an Apex backup.');
    const checksum = this.hash.update(this.comma === '{' ? '{}' : '}').digest('hex');
    if (stamp && (stamp.version !== 1 || checksum !== stamp.checksum)) fail('Backup checksum failed. Nothing was restored.');
    if (!this.hasHistory) fail('Rides must be a list.');
    if (this.problem) throw this.problem;
    validateSettings(payload.settings || {}); validateDbSettings(payload.dbSettings || []);
    if (payload.exportedAt && !Number.isFinite(Date.parse(payload.exportedAt))) fail('Invalid backup date.');
    return { payload, checksum, reason: stamp?.reason || 'legacy', verified: !!stamp,
      at: payload.exportedAt || null, rides: this.rides, samples: this.samples, profiles: payload.profiles?.length || 0, settings: Object.keys(payload.settings || {}).length };
  }
}

const tooLarge = () => fail('Backup is too large.');
/** The unpacked bytes of a backup file. */
function unpack(file) {
  if (fs.statSync(file).size > MAX_FILE_BYTES) tooLarge();
  try { return zlib.gunzipSync(fs.readFileSync(file), { maxOutputLength: MAX_CONTENT_BYTES }); }
  catch (e) { if (e.code === 'ERR_BUFFER_TOO_LARGE') tooLarge(); throw e; }
}
/** Reads and checks a backup file (or its unpacked bytes) in one go. */
function readSnapshotFile(source, options) {
  const check = new SnapshotCheck(options);
  check.push(Buffer.isBuffer(source) ? source : unpack(source));
  return check.end();
}
/** The same without the payload and without holding more than a ride in memory: for the backup worker. */
async function inspectSnapshotFile(file) {
  if ((await fs.promises.stat(file)).size > MAX_FILE_BYTES) tooLarge();
  const check = new SnapshotCheck();
  let size = 0;
  await pipeline(fs.createReadStream(file, { highWaterMark: PIECE }), zlib.createGunzip({ chunkSize: PIECE }), async source => {
    for await (const bytes of source) { if ((size += bytes.length) > MAX_CONTENT_BYTES) tooLarge(); check.push(bytes); }
  });
  const { payload: _, ...info } = check.end();
  return info;
}

function fileHash(file) {
  const fd = fs.openSync(file, 'r'), hash = crypto.createHash('sha256'), buf = Buffer.allocUnsafe(PIECE);
  try { for (let n; (n = fs.readSync(fd, buf, 0, PIECE, null)) > 0;) hash.update(buf.subarray(0, n)); } finally { fs.closeSync(fd); }
  return hash.digest('hex');
}

/** The rides of a database as JSON text, in saved order, counted in `seen`. */
function databaseRides(db, seen = {}) {
  return new JsonTexts(function* () {
    seen.rides = 0; seen.samples = 0;
    for (const row of db.prepare('SELECT json FROM rides ORDER BY position, id').iterate()) {
      const ride = JSON.parse(row.json);
      seen.rides++; seen.samples += ride.samples?.length || 0;
      yield JSON.stringify(ride);
    }
  });
}
/** Everything a backup holds, from an open database. */
function databasePayload(db, exportedAt, seen) {
  const settings = Object.fromEntries(db.prepare('SELECT key,value FROM settings ORDER BY key').all().map(r => [r.key, r.value]));
  const parse = (k, fallback) => { try { return JSON.parse(settings[k] || 'null') ?? fallback; } catch { return fallback; } };
  return { app: 'APEX VELO LAB', exportedAt, profiles: parse('apex_velo_profiles', []),
    activeProfileId: settings.apex_velo_active_prof_id || null, workoutLibrary: parse('apex_velo_saved_workouts', []),
    health: parse('apex_health_v1', null), history: databaseRides(db, seen), settings,
    dbSettings: new JsonTexts(function* () { for (const r of db.prepare('SELECT json FROM db_settings ORDER BY key').iterate()) yield JSON.stringify(JSON.parse(r.json)); }) };
}

/** What was read back from a new backup must be exactly what was written. */
function assertSame(info, checksum, seen) {
  if (info.checksum !== checksum || (seen && (info.rides !== seen.rides || info.samples !== seen.samples))) fail('The new backup does not match the saved data. It was not kept.', 500);
}
/** Gives a checked backup its name and makes the second copy. Returns its size, and what went wrong with the copy. */
function publishSnapshot(tmp, target, mirrorDir) {
  fs.renameSync(tmp, target);
  let mirrorError = null;
  if (mirrorDir && mirrorDir !== path.dirname(target)) {
    let copy;
    try {
      fs.mkdirSync(mirrorDir, { recursive: true });
      copy = path.join(mirrorDir, path.basename(target) + '.tmp');
      fs.copyFileSync(target, copy);
      const fd = fs.openSync(copy, 'r+'); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      if (fileHash(copy) !== fileHash(target)) fail('the copy differs from the original');
      fs.renameSync(copy, path.join(mirrorDir, path.basename(target)));
    } catch (e) {
      if (copy) try { fs.unlinkSync(copy); } catch {}
      mirrorError = `The local backup was saved, but its second copy failed: ${e.message}`;
    }
  }
  return { bytes: fs.statSync(target).size, mirrorError };
}

module.exports = { JsonTexts, JsonSplitter, payloadPieces, writeSnapshotFile, readSnapshotFile, inspectSnapshotFile, unpack,
  databaseRides, databasePayload, assertSame, publishSnapshot };
