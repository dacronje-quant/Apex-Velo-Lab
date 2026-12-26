'use strict';
// Writes and checks backups on a thread of its own, so the app and a ride in progress never wait for one.
const { parentPort, workerData } = require('node:worker_threads');
const fs = require('node:fs'), path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { writeSnapshotFile, inspectSnapshotFile, databasePayload, assertSame, publishSnapshot } = require('./snapshot-file.cjs');

/** One consistent view of the database (saves made meanwhile are not in it) -> written, read back, then named. */
async function backup({ dbFile, dir, name, reason, exportedAt, mirrorDir }) {
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, name), tmp = target + '.tmp', seen = {};
  try {
    let checksum;
    const db = new DatabaseSync(dbFile, { readOnly: true });
    try { db.exec('PRAGMA busy_timeout=5000; BEGIN;'); checksum = writeSnapshotFile(tmp, databasePayload(db, exportedAt, seen), reason); }
    finally { db.close(); }
    const info = await inspectSnapshotFile(tmp);
    assertSame(info, checksum, seen);
    return { name, info, ...publishSnapshot(tmp, target, mirrorDir) };
  } catch (e) { try { fs.unlinkSync(tmp); } catch {} throw e; }
}
/** The details of earlier backups, one message each. */
async function inspect({ files }) {
  for (const file of files) {
    let info = null, error = null;
    try { info = await inspectSnapshotFile(file); } catch (e) { error = e.message; }
    parentPort.postMessage({ file, info, error });
  }
  return {};
}

(workerData.op === 'backup' ? backup : inspect)(workerData)
  .then(result => parentPort.postMessage({ done: true, result }), e => parentPort.postMessage({ done: true, error: e.message, status: e.status }));
