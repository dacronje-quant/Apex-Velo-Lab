// The internet search in the coach chat, in a real browser against a disposable server with the AI played here:
// the switch under Options, what is sent, the links in an answer, and the phone width. Set SHOTS=<folder> for screenshots.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { fixture } = require('./sqlite-fixture.cjs');

const errors = [];
const shot = async (page, name) => { if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) }); };
const TEXT = 'The 2027 race starts in **Barcelona** on 3 July [1](https://race.example/2027_start).\n\n| Option | What is in it | Why it fits |\n| :--- | :--- | :--- |\n| **Salmon bowl** | Salmon, rice, mango, avocado, soybeans, kimchi [6](https://race.example/a)[7](https://race.example/b) | Protein and carbohydrate after the ride and the squats |\n| **Chicken bowl** | Chicken thigh, rice, mango, teriyaki, cucumber | Lean and not fried |\n\nSources: [Race 2027 - route and dates](https://race.example/2027_start)';

(async () => {
  const server = await fixture(), browser = await chromium.launch(require('./browser-options.cjs'));
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' }), page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', (e) => errors.push(e.message));
    const sent = [];
    await page.route('**/api/coach/status*', (r) => r.fulfill({ json: { provider: 'claude', providers: { claude: { label: 'Claude', configured: true } }, model: 'claude-opus-5-5' } }));
    await page.route('**/api/ask', (r) => { sent.push(r.request().postDataJSON()); return r.fulfill({ json: { text: TEXT, model: 'claude-opus-5-5', toolsUsed: [{ name: 'get_training_totals' }, { name: 'search_web' }, { name: 'search_web' }] } }); });
    const open = async () => {
      await page.goto(server.base);
      await page.waitForFunction(() => window.app && VeloStorage.enabled && app.aiCoach.isLive);
      await page.evaluate(() => app.switchTab('ai-coach'));
    };
    const ask = async (text) => { await page.locator('#askInput').fill(text); await page.locator('#askInput').press('Enter'); await page.waitForFunction(() => !app._askBusy); };
    await open();
    await ask('Where does the race start in 2027?');
    assert.equal(sent[0].webSearch, true, 'on from the start');
    const links = page.locator('#askThread a[href="https://race.example/2027_start"]');
    assert.equal(await links.count(), 2);
    assert.equal(await links.first().getAttribute('target'), '_blank');
    assert.match(await page.locator('#askThread').innerText(), /1 DB query · 2 web searches/);
    await shot(page, 'ask-web-desktop');

    await page.locator('#btnCoachOptions').click();
    const row = page.locator('#askWebRow');
    await row.waitFor();
    await shot(page, 'ask-web-options');
    await row.click();
    await ask('And without the internet?');
    assert.equal(sent[1].webSearch, false, 'switched off');
    await open();
    assert.equal(await page.locator('#chkAskWeb').isChecked(), false, 'the choice is kept');

    await page.setViewportSize({ width: 390, height: 844 });
    await open();
    await page.locator('#askThread .md-table').first().scrollIntoViewIfNeeded();
    await shot(page, 'ask-table-phone');
    assert.ok(!(await page.locator('#askThread').innerText()).includes('|'), 'a table is drawn, not shown as text');
    assert.ok(await page.evaluate(() => [...document.querySelectorAll('.md-table')].every((t) => t.scrollWidth <= t.clientWidth + 1)), 'a table with long cells fits a phone');
    if (!await row.isVisible()) await page.locator('#btnCoachOptions').click();
    await row.waitFor();
    await row.scrollIntoViewIfNeeded();
    await shot(page, 'ask-web-phone');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll on a phone');
    assert.deepEqual(errors, []);
    console.log('ask-web-browser: all checks passed');
  } finally {
    await browser.close();
    await server.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
