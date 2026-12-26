# SQLite storage verification

Verified on Windows with Node 24 and desktop Edge, using temporary data folders and synthetic records. No test launches the rider's real server, pairs hardware, uses personal service credentials or writes to the default user database.

## Covered behavior

- The actual batch launcher, PowerShell entry point and direct Node server open the same SQLite API. First-use portable runtime download verifies SHA-256; a second launch reuses it offline.
- Migration preserves complete rides, IndexedDB-only samples, profiles, preferences, health records and Strava restore points. Original browser data and legacy snapshots remain recoverable. An unreadable browser database stops migration.
- A new browser loads confirmed PC data. Preference edits and metadata-only ride updates persist; summaries cannot discard existing samples. Deletes remain deleted after reload.
- Concurrent tabs/connections reject a stale write to an item that someone else changed since; writes to other items go through, and rider, workout and health lists are merged as in a phone sync. Failed saves retain an ordered recovery outbox, including later queued changes. Repeated operation IDs cannot commit the same save twice. Reload retains conflicting changes for export and allows new saves.
- Backups verify checksums before publication. Preview, in-app restore and imported gzip files work; restore requires a safety snapshot first. Invalid names, corrupted snapshots and failed safety backups leave live data unchanged.
- The app starts with ride summaries instead of samples. Upgrading adds two tables and leaves every stored ride row unchanged; the previous version opens the upgraded database with identical analytics and reads its new backups. A save that would remove a ride's samples is refused as a whole.
- Edits, FIT/JSON exports, Strava link/refresh/import/delete, applies that fail at each stage, undo (also of restore points from the previous version), phone sync and a page and server of different versions keep every sample. If the samples cannot be loaded, nothing is exported, uploaded or synced.
- Snapshots are written and checked a ride at a time on a worker thread. Unread snapshots are never pruned.
- Retention preserves recent, daily, weekly, monthly, migration and before-restore copies. Daily checks run without a browser. An optional second-copy destination receives verified snapshots; mirror failure retains the local copy and reports an error.
- Database writes roll back after validation failures or process death during a transaction. Corrupt databases and newer schemas are never reset automatically.
- Interrupted rides recover paused with their original samples. A completed ride is marked saved only after database confirmation. Health inbox exports are acknowledged only after SQLite confirms their save. Existing Strava snapshot/undo helpers work with SQLite.
- Demo/test modes do not access production SQLite. Storage APIs reject LAN and unrelated browser origins. Database, backup and server-helper files are not served as static assets.

## Reproduce

```text
npm test
npm run test:storage
node tests/ride-detail-browser.cjs
npm run test:browser
npm run test:suite
npm run check:share
```

Browser checks need optional development dependencies (`npm install`) and a supported installed browser. The app itself requires no npm install. Windows uses installed Edge by default for tests.

The public integration branch starts from public `main` at `9808abad6e3715b4b3b183343f031c9f9e073069`, with only the SQLite feature transferred from the older development history. Its 150 Node checks, 109 broad browser checks, actual SQLite browser workflow and public-installation browser checks passed on Windows. Main's current strength-coaching assertions are retained. GitHub checks use Node 24 on Windows/Linux and include the SQLite browser workflow.

`node tests/sqlite-real-data-trial.cjs` optionally checks the newest legacy snapshot by full-content hash in a separate ignored private trial folder. It leaves the source unchanged and does not activate the real database.

## Long histories

Measured on Linux with Node 24 and Chromium, using synthetic rides of about an hour (300 rides, 291 h) and the version before ride summaries for comparison:

| | Before | Now |
|---|---|---|
| Opening the app, 300 rides | 8.7 s | 1.9 s (10 s once, for the summaries) |
| Browser memory, 300 rides | 325 MB | 12 MB |
| Longest wait for the server during a backup, 300 rides | 8.3 s | under 0.1 s |
| 800 rides (776 h) | failed to load and to back up | opens in 2.4 s (18 s once); backup 26 s; restore 46 s, every ride identical |

A restore still holds the unpacked backup in memory (about 2.4 GB at 776 h).

## Practical limits

These checks establish the tested behavior, not a guarantee against every OS, hardware or disk failure. Interrupted-ride checkpoints run approximately every five seconds and require working browser storage. Daily backups require the server to be running. Protecting against loss of the PC requires a separate backup destination. SQLite, browser recovery copies and snapshots are not encrypted by Apex.
