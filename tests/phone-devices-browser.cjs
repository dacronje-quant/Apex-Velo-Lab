// "Connect all" and "Disconnect all" on the phone view, on a real server with its own data. The PC app runs as it is;
// only the Bluetooth links are simulated.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { chromium } = require('playwright');
const { fixture } = require('./sqlite-fixture.cjs');
const out = path.resolve(__dirname, '../test-output');

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const f = await fixture();
  let browser;
  try {
    browser = await chromium.launch(require('./browser-options.cjs'));
    const errors = [];
    const pc = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
    pc.on('pageerror', (e) => errors.push('pc: ' + e.message));
    await pc.addInitScript(() => Object.defineProperty(Navigator.prototype, 'bluetooth', { configurable: true, get: () => ({ getDevices: async () => [], requestDevice: async () => { throw new Error('no chooser here'); } }) }));
    await pc.goto(f.base);
    await pc.waitForFunction(() => window.app && VeloStorage.enabled && app.ble);
    await pc.evaluate(() => {
      const ble = app.ble, saved = ['trainer', 'pedals', 'hr'];
      window.links = { tried: [], dropped: [], wait: 150 };
      ble.refreshPermitted = async () => ({});
      ble.canReconnect = (k) => saved.includes(k);
      ble.isConnected = (k) => ble.slots[k].state === 'connected';
      ble.reconnect = async (k) => {
        links.tried.push(k); ble.slots[k].state = 'connecting';
        await new Promise((r) => setTimeout(r, links.wait));
        if (ble.slots[k].state !== 'connecting') return false; // stopped meanwhile
        ble.slots[k].state = 'connected'; return true;
      };
      ble._disconnect = (k) => { links.dropped.push(k); ble.slots[k].state = 'disconnected'; };
    });
    const states = () => pc.evaluate(() => ['trainer', 'pedals', 'hr', 'fan'].map((k) => app.ble.getState(k)).join());
    const pcIs = (want) => pc.waitForFunction((w) => ['trainer', 'pedals', 'hr', 'fan'].map((k) => app.ble.getState(k)).join() === w, want, { timeout: 8000 });

    const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: 'reduce' })).newPage();
    phone.on('pageerror', (e) => errors.push('phone: ' + e.message));
    await phone.goto(f.base + '/live.html');
    await phone.waitForFunction(() => !document.getElementById('overlay').classList.contains('show'));
    await phone.locator('#tabs [data-page="5"]').click();
    const connect = phone.locator('#btnConnectAll'), disconnect = phone.locator('#btnDisconnectAll'), stop = phone.locator('#btnStopConnections');
    const enabled = (id, on) => phone.waitForFunction(([i, o]) => document.getElementById(i).disabled !== o, [id, on], { timeout: 8000 });

    // Nothing connected: there is nothing to disconnect.
    await enabled('btnConnectAll', true);
    assert.equal(await disconnect.isDisabled(), true);
    assert.equal(await disconnect.innerText(), 'Disconnect all');
    await phone.screenshot({ path: path.join(out, 'phone-devices-off.png') });

    // Connect all: every saved device, one after another; the fan was never paired.
    await connect.click();
    await pcIs('connected,connected,connected,disconnected');
    assert.deepEqual(await pc.evaluate(() => links.tried), ['trainer', 'pedals', 'hr']);
    await enabled('btnDisconnectAll', true);
    await enabled('btnConnectAll', false);
    await phone.screenshot({ path: path.join(out, 'phone-devices-on.png') });

    // Disconnect all: one tap does nothing but ask, and the question goes away by itself.
    await disconnect.click();
    assert.equal(await disconnect.innerText(), 'Tap again');
    await phone.screenshot({ path: path.join(out, 'phone-devices-armed.png') });
    await phone.waitForFunction(() => document.getElementById('btnDisconnectAll').textContent === 'Disconnect all', null, { timeout: 5000 });
    assert.equal(await states(), 'connected,connected,connected,disconnected');
    await disconnect.click();
    await disconnect.click();
    await pcIs('disconnected,disconnected,disconnected,disconnected');
    assert.deepEqual((await pc.evaluate(() => links.dropped)).sort(), ['hr', 'pedals', 'trainer']);
    await enabled('btnDisconnectAll', false);
    await enabled('btnConnectAll', true);

    // While "Connect all" still works through the devices, "Disconnect all" ends that too: nothing connects later.
    await pc.evaluate(() => { links.tried = []; links.wait = 1500; });
    await connect.click();
    await stop.waitFor();
    assert.equal(await connect.isVisible(), false);
    await enabled('btnDisconnectAll', true);
    await disconnect.click();
    await disconnect.click();
    await pcIs('disconnected,disconnected,disconnected,disconnected');
    await connect.waitFor();
    await phone.waitForTimeout(2000);
    assert.equal(await states(), 'disconnected,disconnected,disconnected,disconnected');
    assert.deepEqual(await pc.evaluate(() => links.tried), ['trainer']);

    // Both buttons fit, in full, at a size for a thumb.
    for (const [width, height] of [[390, 844], [360, 740], [320, 568], [844, 390]]) {
      await phone.setViewportSize({ width, height });
      await phone.waitForTimeout(150);
      const bad = await phone.evaluate(() => ['btnConnectAll', 'btnDisconnectAll'].filter((id) => {
        const e = document.getElementById(id), r = e.getBoundingClientRect();
        return r.height < 44 || r.left < 0 || r.right > innerWidth || r.bottom > innerHeight || e.scrollWidth > e.clientWidth + 1 || r.height > 50;
      }));
      assert.deepEqual(bad, [], `${width}x${height}`);
      await phone.screenshot({ path: path.join(out, `phone-devices-${width}.png`) });
    }
    assert.deepEqual(errors, []);
    console.log('phone devices: connect all and disconnect all pass');
  } finally {
    if (browser) await browser.close();
    await f.close?.();
  }
})().catch((e) => { console.error(e); process.exit(1); });
