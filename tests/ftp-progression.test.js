const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ctx = vm.createContext({ window: {}, console, document: { getElementById: () => null } });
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
