'use strict';
// What the local database and its backups accept. Shared by the store and by the worker that writes backups.
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const settingKey = k => typeof k === 'string' && /^apex_[a-zA-Z0-9_:-]{1,180}$/.test(k) && !['apex_velo_history', 'apex_auto_backup', 'apex_sqlite_migration'].includes(k);
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
/** Checks rides one at a time, so a long history never has to be in memory at once: `const check = rideChecker(); check(ride)`. */
function rideChecker() {
  const ids = new Set();
  return r => {
    if (!r || typeof r !== 'object' || !['string', 'number'].includes(typeof r.id) || !String(r.id).length || !r.date || !Number.isFinite(Date.parse(r.date))) fail('A ride has no valid ID or date.');
    if (ids.has(String(r.id))) fail('Duplicate ride ID.');
    ids.add(String(r.id));
    if (own(r, 'samples') && r.samples !== null && !Array.isArray(r.samples)) fail('Ride samples must be a list.');
    return r;
  };
}
function validateRides(rides) {
  if (!Array.isArray(rides)) fail('Rides must be a list.');
  rides.forEach(rideChecker());
}
function validateSettings(settings) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) fail('Settings must be an object.');
  for (const [k, v] of Object.entries(settings)) if (!settingKey(k) || (v !== null && typeof v !== 'string')) fail('Invalid setting.');
}
function validateDbSettings(settings) {
  if (!Array.isArray(settings) || settings.some(s => !s || typeof s.key !== 'string' || !s.key.length || s.key.length > 250)) fail('Invalid restore points.');
}
module.exports = { own, settingKey, fail, rideChecker, validateRides, validateSettings, validateDbSettings };
