// The gear a KICKR BIKE is in: read over Bluetooth, shown on the desktop, sent to the phone, and never in the way.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function fixture() {
  const ctx = vm.createContext({
    window: { addEventListener() {} }, navigator: { bluetooth: {} }, localStorage: { getItem: () => null, setItem() {} },
    performance: { now: () => 10000 }, console: { warn() {}, error() {} }, setTimeout, clearTimeout, setInterval, clearInterval, AbortController
  });
  for (const file of ['velo-metrics', 'velo-ble', 'app', 'app-devices', 'app-remote']) vm.runInContext(fs.readFileSync(`js/${file}.js`, 'utf8'), ctx);
  const Ble = vm.runInContext('VeloBle', ctx), App = vm.runInContext('VeloApp', ctx);
  Ble.delay = async () => {};
  const events = [], ble = new Ble((e) => events.push(e));
  return { Ble, App, ble, events, ctx };
}
const view = (...bytes) => new DataView(Uint8Array.from(bytes).buffer);
const plain = (x) => JSON.parse(JSON.stringify(x));

/** A characteristic: `notify(value)` plays a notification; `value` answers a read. */
function char(props = {}, value = null) {
  const handlers = [], writes = [];
  return {
    properties: props, writes, started: false,
    addEventListener(e, h) { handlers.push(h); }, removeEventListener(e, h) { handlers.splice(handlers.indexOf(h), 1); },
    async startNotifications() { this.started = true; }, async readValue() { if (!value) throw new Error('not readable'); return value; },
    async writeValueWithResponse(b) { writes.push([...b]); }, async writeValue(b) { writes.push([...b]); },
    notify(v) { handlers.slice().forEach((h) => h({ target: { value: v } })); }
  };
}
/** A trainer with FTMS; `gears` answers a request for the Wahoo gear service. */
async function trainer(f, name, gears) {
  const control = char(), data = char();
  const ftms = { async getCharacteristic(u) { if (u === f.Ble.UUID.FTMS_CONTROL) return control; if (u === f.Ble.UUID.FTMS_BIKE_DATA) return data; throw new Error('none'); } };
  const server = { connected: true, async getPrimaryService(u) { return u === f.Ble.UUID.WAHOO_GEARS ? gears() : ftms; } };
  const slot = f.ble.slots.trainer;
  slot.device = { name, gatt: { connected: true } };
  await f.ble._setupTrainer(server);
  return { control, data, slot };
}

test('gear packets: positions count from 1; short or impossible packets are ignored', () => {
  const { Ble } = fixture(), read = (...b) => plain(Ble.parseWahooGear(view(...b)));
  assert.deepEqual(read(0, 0, 1, 6, 2, 12), { front: 2, rear: 7, fronts: 2, rears: 12 });
  assert.deepEqual(read(0, 0, 0, 0, 1, 12), { front: 1, rear: 1, fronts: 1, rears: 12 });
  for (const bad of [[0, 0, 2, 0, 2, 12], [0, 0, 0, 12, 2, 12], [0, 0, 0, 0, 0, 12], [0, 0, 0, 0, 1, 0], [0, 0, 1]]) assert.equal(read(...bad), null);
  assert.deepEqual(plain(Ble.gearLabel({ front: 2, rear: 7, fronts: 2, rears: 12 })), { text: '2-7', sub: 'of 2 \u00d7 12' });
  assert.deepEqual(plain(Ble.gearLabel({ front: 1, rear: 7, fronts: 1, rears: 12 })), { text: '7', sub: 'of 12' });
  assert.equal(Ble.gearLabel(null), null);
});

test('a KICKR BIKE reports its gear at once when it can be read, then on every shift', async () => {
  const f = fixture(), ch = char({ notify: true, read: true }, view(0, 0, 0, 4, 2, 12));
  const { slot } = await trainer(f, 'KICKR BIKE SHIFT 0000', async () => ({ getCharacteristic: async () => ch }));
  const gears = () => plain(f.events.filter((e) => e.type === 'gear').map((e) => [e.gear.front, e.gear.rear]));
  assert.deepEqual(gears(), [[1, 5]]);
  ch.notify(view(0, 0, 1, 4, 2, 12)); ch.notify(view(9, 9, 9, 9, 2, 12));
  assert.deepEqual(gears(), [[1, 5], [2, 5]], 'a packet that makes no sense changes nothing');
  assert.equal(slot.gearState, 'on');
  f.ble._teardown('trainer');
  ch.notify(view(0, 0, 0, 0, 2, 12));
  assert.equal(gears().length, 2, 'nothing after the link is gone');
});

test('no gears, a refused service or no answer: the trainer connects and holds ERG control as before', async () => {
  const deny = (name) => async () => { throw Object.assign(new Error(name), { name }); };
  const cases = [['KICKR CORE', deny('NotFoundError'), null], ['KICKR CORE', deny('SecurityError'), null],
    ['KICKR BIKE SHIFT 0000', deny('SecurityError'), 'pair'], ['KICKR BIKE SHIFT 0000', () => new Promise(() => {}), null]];
  for (const [name, gears, state] of cases) {
    const f = fixture(); f.Ble.GEAR_SETUP_MS = 20;
    const { slot, control, data } = await trainer(f, name, gears);
    assert.equal(slot.gearState, state, name);
    assert.equal(slot.chars.control, control);
    assert.deepEqual(control.writes[0], [0], 'control was requested');
    assert.ok(data.started, 'trainer readings are on');
    assert.equal(f.events.some((e) => e.type === 'gear'), false);
  }
});

test('choosing a trainer asks Chrome for the gear service', async () => {
  const f = fixture(); let asked;
  f.ctx.navigator.bluetooth.requestDevice = async (o) => { asked = o; throw Object.assign(new Error('cancelled'), { name: 'NotFoundError' }); };
  await assert.rejects(f.ble.connectTrainer());
  assert.ok(asked.optionalServices.includes(f.Ble.UUID.WAHOO_GEARS));
});

test('the cockpit and Zen show the gear, hide it without one, and a lost trainer clears it', () => {
  const f = fixture(), text = {}, el = { gearBadge: { hidden: true }, zenTileGear: { hidden: true } };
  let sent = 0;
  const app = Object.assign(Object.create(f.App.prototype), { bleTrainer: { gear: null }, lowBatteryWarned: {}, bleBattery: {}, ble: null,
    setText: (id, v) => { text[id] = v; }, $: (id) => el[id] || null, publishSoon: () => { sent++; }, showToast() {}, updateDeviceBadge() {} });
  app.handleBleTelemetry({ type: 'gear', gear: { front: 2, rear: 7, fronts: 2, rears: 12 } });
  assert.deepEqual([text.valGear, text.zenGear, text.valGearSub], ['2-7', '2-7', 'of 2 \u00d7 12']);
  assert.deepEqual([el.gearBadge.hidden, el.zenTileGear.hidden, sent], [false, false, 1], 'and the phone is told at once');
  app.onDeviceDisconnected('trainer', true);
  assert.deepEqual([el.gearBadge.hidden, el.zenTileGear.hidden, app.gearLabel()], [true, true, null]);
});
