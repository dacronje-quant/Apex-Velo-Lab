// Runs every browser test, several at a time: each one has its own browser, server, port and data folder.
// node scripts/run-browser-tests.cjs [part of a name ...]   APEX_TEST_WORKERS=n changes how many run at once.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { spawn } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const LIMIT_MS = 180000;
// New files are picked up by name. Slowest first, so the last one to finish is a short one.
const FIRST = ['ui-responsive-review.cjs --phone', 'ui-responsive-review.cjs --app', 'erg-browser.cjs --suite', 'ride-safety-browser.cjs', 'plan-calendar-browser.cjs', 'sqlite-browser.cjs'];
const found = fs.readdirSync(path.join(root, 'tests')).filter((n) => n.endsWith('-browser.cjs')).sort();
const args = process.argv.slice(2), only = args.filter((a) => !a.startsWith('--shard='));
const [part, parts] = (args.find((a) => a.startsWith('--shard=')) || '--shard=1/1').slice(8).split('/').map(Number); // GitHub shares them between machines
if (!(part >= 1 && part <= parts)) { console.error('Use --shard=1/2 and --shard=2/2.'); process.exit(1); }
const jobs = [...new Set([...FIRST, ...found])].filter((j) => !only.length || only.some((o) => j.includes(o))).filter((j, i) => i % parts === part - 1);
if (!jobs.length) { console.error('No browser test matches ' + only.join(', ')); process.exit(1); }

function run(job) {
  return new Promise((resolve) => {
    const [file, ...args] = job.split(' '), t0 = Date.now();
    let out = '', late = false;
    const child = spawn(process.execPath, [path.join('tests', file), ...args], { cwd: root, env: process.env, windowsHide: true });
    const add = (b) => { out += b; };
    child.stdout.on('data', add); child.stderr.on('data', add);
    const timer = setTimeout(() => { late = true; child.kill(); }, LIMIT_MS);
    child.on('error', (e) => { out += e.message; });
    child.on('close', (code) => {
      clearTimeout(timer);
      const ok = code === 0 && !late;
      console.log(`${ok ? 'ok    ' : 'FAILED'} ${((Date.now() - t0) / 1000).toFixed(1).padStart(5)} s  ${job}${late ? `  (stopped after ${LIMIT_MS / 1000} s)` : ''}`);
      if (!ok) console.log(out.trimEnd().split('\n').map((l) => '    ' + l).join('\n'));
      resolve(ok);
    });
  });
}

(async () => {
  const t0 = Date.now(), queue = [...jobs], workers = Math.max(1, Number(process.env.APEX_TEST_WORKERS) || Math.min(4, os.availableParallelism()));
  let failed = 0;
  await Promise.all(Array.from({ length: workers }, async () => { while (queue.length) if (!await run(queue.shift())) failed++; }));
  console.log(`${jobs.length - failed} of ${jobs.length} browser tests passed in ${Math.round((Date.now() - t0) / 1000)} s`);
  process.exitCode = failed ? 1 : 0;
})();
