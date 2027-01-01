const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const elements = {};
class Chart { constructor(_, config) { Object.assign(this, config); } }
const ctx = vm.createContext({ window: {}, console, Chart, document: { getElementById: id => elements[id] || null } });
vm.runInContext('class VeloApp { cyclingRides() { return this.completedWorkouts; } }', ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/app-analytics.js'), 'utf8'), ctx);
const VeloApp = vm.runInContext('VeloApp', ctx);
const local = (y, m, d) => new Date(y, m - 1, d, 12);
const at = (y, m, d) => local(y, m, d).toISOString();
const label = (y, m) => local(y, m, 1).toLocaleDateString('en-US', { month: 'short', year: '2-digit' });

function chart(rides, ftpHistory, now = local(2027, 3, 10)) {
  const app = new VeloApp();
  app.completedWorkouts = rides;
  app.activeProfile = { ftpHistory };
  return JSON.parse(JSON.stringify(app.getFtpProgressionData(now)));
}

test('FTP change in a month without rides appears and carries forward through the current month', () => {
  const rides = [{ date: at(2026, 12, 30), np: 150, ftpAtRide: 185 }];
  const history = [
    { date: at(2027, 2, 5), ftp: 205 },
    { date: at(2027, 1, 1), ftp: 195 },
    { date: at(2027, 1, 2), ftp: 200 }
  ];
  assert.deepEqual(chart(rides, history), {
    labels: [label(2026, 12), label(2027, 1), label(2027, 2), label(2027, 3)],
    data: [150, null, null, null],
    ftp: [185, 200, 205, 205],
    proven: [null, null, null, null]
  });
  assert.deepEqual(chart(rides, [{ date: at(2026, 12, 31), ftp: 195 }], local(2026, 12, 31)).ftp, [195]);
});

test('FTP history before the first ride is included and later rides can update FTP', () => {
  const d = chart([
    { date: at(2026, 11, 10), np: 160 },
    { date: at(2027, 1, 20), np: 180, ftpAtRide: 220 }
  ], [
    { date: at(2026, 10, 1), ftp: 180 },
    { date: at(2027, 1, 10), ftp: 200 }
  ], local(2027, 1, 25));
  assert.deepEqual(d.labels, [label(2026, 10), label(2026, 11), label(2026, 12), label(2027, 1)]);
  assert.deepEqual(d.ftp, [180, 180, 180, 220]);
});

test('invalid and future FTP history does not extend the chart; charts without history keep ride months', () => {
  const rides = [
    { date: at(2026, 10, 10), np: 150, ftpAtRide: 180 },
    { date: at(2026, 12, 10), np: 160 }
  ];
  assert.deepEqual(chart(rides, []).labels, [label(2026, 10), label(2026, 12)]);
  assert.deepEqual(chart(rides, [
    { date: 'invalid', ftp: 200 },
    { date: null, ftp: 200 },
    { date: at(2026, 11, 1), ftp: 0 },
    { date: at(2027, 6, 1), ftp: 250 }
  ]).labels, [label(2026, 10), label(2026, 12)]);
  assert.deepEqual(chart([], [{ date: at(2026, 12, 1), ftp: 195 }]), { labels: [], data: [], ftp: [], proven: [] });
});

test('the change label compares only months with a value', () => {
  const classes = new Set();
  const el = elements.ftpDeltaLabel = { textContent: '', classList: {
    toggle: (c, on) => { if (on) classes.add(c); else classes.delete(c); }, remove: c => classes.delete(c)
  } };
  try {
    const text = d => { new VeloApp().updateFtpDelta(d); return el.textContent; };
    assert.equal(text({ labels: ['Dec', 'Jan'], data: [150, null], ftp: [185, 195] }), 'FTP +10 W since Dec');
    assert.ok(classes.has('chip-lime'));
    assert.equal(text({ labels: ['Dec', 'Jan'], data: [150, null], ftp: [null, 195] }), 'FTP 195 W');
    assert.ok(!classes.has('chip-lime'));
    assert.equal(text({ labels: ['Nov', 'Dec', 'Jan'], data: [150, 160, null], ftp: [null, null, 195] }), '+10 W since Nov');
    assert.equal(text({ labels: ['Nov', 'Dec', 'Jan'], data: [150, 160, null], ftp: [null, 190, 195] }), 'FTP +5 W since Dec');
    assert.equal(text({ labels: [], data: [], ftp: [] }), '--');
  } finally { delete elements.ftpDeltaLabel; }
});

test('the chart tooltip leaves out values a month does not have', () => {
  elements.ftpProgressChartCanvas = { getContext: () => ({}) };
  try {
    const app = new VeloApp();
    app.completedWorkouts = [];
    app.activeProfile = { ftp: 195 };
    app.initFtpChart();
    const { filter } = app.ftpChart.options.plugins.tooltip;
    assert.equal(filter({ parsed: { y: null } }), false);
    assert.equal(filter({ parsed: { y: 150 } }), true);
  } finally { delete elements.ftpProgressChartCanvas; }
});
