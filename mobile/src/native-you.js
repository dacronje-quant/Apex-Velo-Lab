/**
 * The You tab (docs/ANDROID-UX.md 2.3, workstream U5): Profile, Devices, Connections, Your data, App settings and
 * Help & about. It replaces the Settings modal, the profile modal and the header's rider, Sim and audio controls.
 *
 * Nothing is copied: the Settings sections (js/ and the Android layer's own: Strava, Ride files, Import folder,
 * Health, AI engine, About), the profile form and History's training-load card are moved into the pages, so their
 * ids and bindings keep working. app.openSettings(section) and app.openModal('profileManagerModal') open the
 * matching page, so every link into Settings elsewhere in the app lands on its new home.
 */

import { latestBySource, agoText } from './native-sport.js';
import { SKIES } from './native-scene-draw.js';
import { SKY_CHOICES } from './native-scene.js';

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Settings section (app.openSettings) -> the You page that now holds it. */
export const SECTION_ROUTES = {
  rider: 'you/profile',
  sync: 'you/connections/sync',
  strava: 'you/connections/strava',
  health: 'you/connections/icu',
  ai: 'you/connections/ai',
  files: 'you/data',
  importfolder: 'you/data',
  backups: 'you/data/backups',
  guide: 'you/help/guide',
  about: 'you/help',
  phone: 'you'
};

const CSS = `
.av-you .settings-section { display: block !important; }
.av-you .card > .settings-section > :first-child { margin-top: 0; }
.av-you .form-group, .av-you .field { margin-bottom: 12px; }
.av-you #btnSettingsEditRider, .av-you .modal-header { display: none !important; }
.av-you details.av-more { margin-top: 4px; }
.av-you details.av-more > summary { justify-content: flex-start; padding: 0 4px; }
.av-split { display: flex; align-items: center; gap: 8px; border-bottom: 1px solid var(--line); }
.av-split:last-child { border-bottom: 0; }
.av-split > .av-row { flex: 1; min-width: 0; border-bottom: 0; }
.av-split > .btn { min-height: 44px; flex: none; }
.av-split.av-stale .av-row-text small { color: var(--amber); }
.av-you :is(input:not([type=checkbox]), select, .btn), .av-onb :is(input, .btn) { min-height: 44px; }
.av-you summary { display: flex; align-items: center; min-height: 44px; }
.av-you .native-toggle { display: flex; align-items: center; gap: 10px; min-height: 44px; }
.av-you input[type=checkbox] { appearance: none; position: relative; flex: none; width: 52px; height: 44px; margin: 0; cursor: pointer; }
.av-you input[type=checkbox]::before { content: ''; position: absolute; left: 3px; right: 3px; top: 8px; height: 28px; border-radius: 99px; background: rgba(255, 255, 255, .12); }
.av-you input[type=checkbox]::after { content: ''; position: absolute; top: 11px; left: 6px; width: 22px; height: 22px; border-radius: 50%; background: #fff; transition: left .2s; }
.av-you input[type=checkbox]:checked::before { background: var(--av-accent); }
.av-you input[type=checkbox]:checked::after { left: 24px; background: var(--av-on-accent); }
.av-you-avatar { display: grid; place-items: center; width: 44px; height: 44px; flex: none; border-radius: 50%; font-weight: 700;
  background: var(--av-tonal); color: var(--av-on-tonal); }
`;

/** The same in the iPhone app (companion.js), where the connections are the PC's own. */
const COMPANION_ROUTES = { ...SECTION_ROUTES, ride: 'you', sync: 'you/connections', health: 'you/connections/health', files: 'you/data', importfolder: 'you/data' };

/** The server's first name from its address ("mac-mini" of https://mac-mini.tailnet.ts.net); an IP address stays whole. */
export function hostName(url) {
  let host = '';
  try { host = new URL(url).hostname; } catch { return 'Home server'; }
  return /^[\d.]+$|:/.test(host) ? host : host.split('.')[0];
}

/** A row that opens a page, with a separate 44 px action button at the end (e.g. Connect). */
function splitRow(shell, row, action) {
  const wrap = shell.doc.createElement('div');
  wrap.className = 'av-split';
  wrap.appendChild(shell.row(row));
  if (action) {
    const b = shell.doc.createElement('button');
    b.type = 'button';
    b.className = 'btn btn-primary';
    b.textContent = action.label;
    if (action.id) b.id = action.id;
    b.hidden = !!action.hidden;
    b.addEventListener('click', action.onClick);
    wrap.appendChild(b);
  }
  return wrap;
}

/**
 * Registers the You pages on the shell and hooks VeloApp so Settings and the profile modal open them.
 * `services` are the Android layer's objects (strava, icu, healthConnect, ai) used for the status lines.
 */
export function installYou({ shell, win = window, services = {} }) {
  const doc = win.document, pc = shell.companion; // the iPhone app: no devices, and the PC's connections
  const app = () => shell.getApp();
  const $ = (id) => doc.getElementById(id);
  const style = doc.createElement('style');
  style.textContent = CSS;
  doc.head.appendChild(style);

  const page = (html = '') => {
    const el = doc.createElement('div');
    el.className = 'av-page-body av-you';
    el.innerHTML = html;
    return el;
  };
  /** Moves existing nodes (by id) into `box`, once; missing ones are skipped (e.g. no Health Connect). */
  const adopt = (box, ...ids) => {
    for (const id of ids) {
      const n = $(id);
      if (n && n.parentNode !== box) box.appendChild(n);
    }
  };
  const section = (sec) => { const a = app(); if (a && a.showSettingsSection) { try { a.showSettingsSection(sec); } catch (e) { console.error(e); } } };
  const clickId = (id) => () => { const b = $(id); if (b) b.click(); };

  // ------------------------------------------------------------------ You (root) --
  const root = page('<div class="card av-list" id="avYouList"></div>');
  const renderRoot = () => {
    const list = root.querySelector('#avYouList');
    list.innerHTML = '';
    const p = (app() && app().activeProfile) || {};
    const prof = shell.row({ title: p.name || 'Rider', sub: [p.ftp ? `FTP ${p.ftp} W` : '', p.weightKg ? `${p.weightKg} kg` : '', p.ftp && p.weightKg ? `${(p.ftp / p.weightKg).toFixed(1)} W/kg` : ''].filter(Boolean).join(' · ') || 'Name, weight, FTP, heart rate', onClick: () => shell.go('you/profile'), id: 'avYouProfile' });
    prof.insertAdjacentHTML('afterbegin', `<span class="av-you-avatar" aria-hidden="true">${esc((p.name || 'R').trim().charAt(0).toUpperCase())}</span>`);
    list.appendChild(prof);
    for (const r of [
      ...(pc ? [] : [{ icon: 'i-bluetooth', title: 'Devices', sub: 'Trainer, power meter, heart rate, fan', route: 'you/devices' }]),
      { icon: 'i-av-server', title: 'Connections', sub: `${pc ? '' : 'Home server, '}Hevy, Apple Health, Strava, AI coach`, route: 'you/connections' },
      { icon: 'i-folder', title: 'Your data', sub: pc ? 'Import rides, export, backups' : 'Import, watched folder, backup, ride files', route: 'you/data' },
      { icon: 'i-gear', title: 'App settings', sub: pc ? 'Sky' : 'Sky, audio cues, simulator', route: 'you/app' },
      { icon: 'i-book', title: pc ? 'Help' : 'Help & about', sub: pc ? 'Training terms explained' : 'Training guide, licences', route: 'you/help' }
    ]) list.appendChild(shell.row({ ...r, id: 'avYou-' + r.route.split('/')[1], onClick: () => shell.go(r.route) }));
  };
  shell.registerPage('you', { title: 'You', el: root, parent: shell.tabs.ride.root, mount: renderRoot });

  // ------------------------------------------------------------------ Profile --
  // The rider summary (Settings > Rider) and the profile form and list (the profile modal), on one page that opens
  // with the active rider ready to edit.
  const profile = page('<div class="card" id="avProfileForm"></div><div class="card" id="avProfileSummary"></div>');
  const fillProfile = () => {
    const a = app();
    if (a && a.populateEditProfile && a.activeProfileId) {
      a.populateEditProfile(a.activeProfileId);
      // Opening settings should not summon the phone keyboard before a field is tapped.
      if (doc.activeElement === $('profInputName')) doc.activeElement.blur();
    }
  };
  shell.registerPage('you/profile', {
    title: 'Profile', el: profile,
    mount: () => {
      adopt(profile.querySelector('#avProfileSummary'), 'settingsRiderSummary');
      const form = profile.querySelector('#avProfileForm');
      const modal = doc.querySelector('#profileManagerModal .modal-content');
      if (modal) for (const n of [...modal.children]) if (!n.classList.contains('modal-header')) form.appendChild(n);
      form.classList.add('av-profile-editing');
      if (!form.querySelector('#avAddRider')) {
        const add = doc.createElement('button'); add.id = 'avAddRider'; add.type = 'button'; add.className = 'btn btn-ghost'; add.textContent = 'Add rider';
        add.addEventListener('click', () => {
          const a = app(); if (a?.cancelEditProfile) a.cancelEditProfile();
          form.classList.remove('av-profile-editing');
          $('profileFormHeaderTitle').textContent = 'New rider'; $('btnSaveNewProfile').textContent = 'Create rider';
          $('profInputName')?.focus();
        });
        form.querySelector('#profileListContainer')?.after(add);
      }
      section('rider');
      fillProfile();
    }
  });

  // ------------------------------------------------------------------ Devices --
  const KINDS = [['trainer', 'Trainer / smart bike'], ['pedals', 'Power meter'], ['hr', 'Heart rate'], ['fan', 'Fan']];
  const devices = page('<div class="card av-list" id="avDeviceList"></div><p class="av-note">Tap a device for calibration, PowerMatch, its name, replacing or forgetting it.</p>');
  if (!pc) shell.registerPage('you/devices', {
    title: 'Devices', el: devices,
    mount: () => {
      const list = devices.querySelector('#avDeviceList');
      list.innerHTML = '';
      const open = clickId('btnOpenHardwareModal'); // the header's Devices button (disabled in the demo)
      for (const [k, label] of KINDS) {
        const name = ($('deviceName-' + k) || {}).textContent || label;
        const badge = doc.querySelector(`#deviceCard-${k} .hw-state`);
        list.appendChild(shell.row({ icon: k === 'hr' ? 'i-heart' : 'i-bluetooth', title: name.trim(), sub: badge ? badge.textContent.trim() : '', onClick: open, id: 'avDevice-' + k }));
      }
      list.appendChild(shell.row({ icon: 'i-plus', title: 'Pair a new device', id: 'avDevicePair', onClick: () => { open(); const d = $('deviceAddSection'); if (d) d.open = true; } }));
    }
  });

  // ------------------------------------------------------------------ Connections --
  // Two groups: what comes through the home server, and what is connected on this phone. Every row says what last
  // arrived from it, so a source that stopped sending is seen here and not in a wrong readiness.
  const conns = page();
  const status = { strava: '', hc: '', icu: '', ai: '' };
  let connsRun = 0;
  const renderConns = async () => {
    if (pc) return renderPcConns();
    const run = ++connsRun;
    const ask = (service, method = 'status') => Promise.resolve().then(() => services[service] && services[service][method]()).catch(() => null);
    const hasHc = !!$('nativeHc');
    const [syncSt, st, hc, icu, wellness] = await Promise.all([ask('sync'), ask('strava'), hasHc ? ask('healthConnect') : null, ask('icu'), recentWellness()]);
    if (run !== connsRun) return; // a newer render has started
    const latest = latestBySource({ activities: (app() && app().completedWorkouts) || [], wellness });
    const latestText = (key) => (latest[key] ? latest[key].text : '');
    conns.innerHTML = `<div class="av-label">Home server</div><div class="card av-list" id="avConnServer"></div>
      <div class="av-label">On this phone</div><div class="card av-list" id="avConnOut"></div>
      <p class="av-note">Your data stays on this phone and your own server unless you choose to share it.</p>`;
    const server = conns.querySelector('#avConnServer'), out = conns.querySelector('#avConnOut');
    const add = (box, row, action, source) => {
      const el = splitRow(shell, row, action);
      if (source && latest[source] && latest[source].stale) el.classList.add('av-stale');
      box.appendChild(el);
    };

    if (services.sync) {
      const on = !!(syncSt && syncSt.configured);
      const sub = !on ? 'Brings in Hevy lifts, Apple Health, rides, plans and the AI coach from your PC or Mac'
        : syncSt.syncing ? 'Syncing…' : syncSt.lastError ? `Not reached${syncSt.lastAt ? ` · last synced ${agoText(syncSt.lastAt)}` : ''}`
          : syncSt.lastAt ? `Synced ${agoText(syncSt.lastAt)}` : 'Connected · not synced yet';
      add(server, { icon: 'i-av-server', title: on ? hostName(syncSt.url) : 'Connect your home server', sub, onClick: () => shell.go('you/connections/sync'), id: 'avConnSync' },
        { label: on ? 'Sync now' : 'Set up', id: 'avConnSyncBtn', onClick: () => { if (on) { services.sync.sync({ reason: 'manual', announce: true }).then(() => renderConns()).catch(() => {}); renderConns(); } else shell.go('you/connections/sync'); } });
      server.lastChild.classList.toggle('av-stale', on && !!syncSt.lastError);
      if (on || latest.apple) add(server, { icon: 'i-heart', title: 'Apple Health', sub: latestText('apple') || 'Nothing received yet', id: 'avConnApple' }, null, 'apple');
      if (on || latest.hevy) add(server, { icon: 'i-dumbbell', title: 'Hevy', sub: latestText('hevy') || 'No lifts received yet', id: 'avConnHevy' });
    } else { server.previousElementSibling.remove(); server.remove(); }

    status.strava = !st ? '' : st.connected ? 'Connected · uploads new rides' : 'Not connected';
    add(out, { icon: 'i-upload', title: 'Strava', sub: st && !st.connected && latestText('strava') ? `${latestText('strava')} · connect to upload rides` : [status.strava, latestText('strava')].filter(Boolean).join(' · '), onClick: () => shell.go('you/connections/strava'), id: 'avConnStrava' },
      { label: 'Connect', id: 'avConnStravaConnect', hidden: !!(st && st.connected), onClick: () => { const a = app(); if (st?.brokerAvailable && a?.connectStrava) a.connectStrava(); else shell.go('you/connections/strava'); } });
    if (hasHc) {
      const hcOn = !!(hc && hc.granted && (hc.granted.read.length || hc.granted.write.length));
      status.hc = !hc ? '' : hc.availability.status !== 'available' ? 'Not installed on this phone' : hcOn ? 'Connected' : 'Not connected';
      add(out, { icon: 'i-heart', title: 'Health Connect', sub: `${status.hc || 'Check connection'} · ${latestText('healthconnect') || 'recovery data and rides'}`, onClick: () => shell.go('you/connections/healthconnect'), id: 'avConnHc' },
        { label: hcOn ? 'Manage' : 'Set up', id: 'avConnHcConnect', onClick: () => shell.go('you/connections/healthconnect') }, hcOn ? 'healthconnect' : '');
    }
    status.icu = icu?.configured ? 'Connected' : 'Not connected';
    add(out, { icon: 'i-activity', title: 'intervals.icu', sub: `${status.icu} · ${latestText('icu') || 'recovery data'}`, onClick: () => shell.go('you/connections/icu'), id: 'avConnIcu' },
      { label: icu?.configured ? 'Manage' : 'Connect', onClick: () => shell.go('you/connections/icu') }, icu?.configured ? 'icu' : '');
    // The coach may have to ask the home server for its keys, which takes seconds when that computer sleeps: fill it in later.
    add(out, { icon: 'i-sparkles', title: 'AI coach', sub: status.ai || 'Checking…', onClick: () => shell.go('you/connections/ai'), id: 'avConnAiRow' },
      { label: 'Manage', id: 'avConnAiBtn', onClick: () => shell.go('you/connections/ai') });
    const ai = await ask('ai');
    if (run !== connsRun) return;
    status.ai = ai?.configured ? (ai.viaHost ? 'Ready · through your home server' : 'Ready')
      : ai?.hostReachable === false ? 'Home server not reached' : 'Needs your home server or an API key';
    out.querySelector('#avConnAiRow small').textContent = status.ai;
    out.querySelector('#avConnAiBtn').textContent = ai?.configured ? 'Manage' : 'Set up';
  };
  /** The iPhone app: what the PC is connected to, and what last arrived. Each opens the PC's own card for it. */
  const renderPcConns = async () => {
    const run = ++connsRun;
    conns.innerHTML = `<div class="card av-list" id="avConnServer"></div><p class="av-note">Your PC (${esc(hostName(win.location.href))}) does the syncing and keeps the keys. What you change here is on the PC at once.</p>`;
    const list = conns.firstChild, a = app();
    const latest = latestBySource({ activities: (a && a.completedWorkouts) || [], wellness: [] });
    const day = a && (a.healthDays || []).at(-1);
    const rows = [
      { icon: 'i-heart', title: 'Apple Health', sub: day ? `Latest day ${day.day}` : 'Nothing received yet', route: 'you/connections/health', id: 'avConnApple' },
      { icon: 'i-dumbbell', title: 'Hevy', sub: latest.hevy ? latest.hevy.text : 'No lifts received yet', route: 'you/connections/hevy', id: 'avConnHevy' },
      { icon: 'i-upload', title: 'Strava', sub: 'Checking…', route: 'you/connections/strava', id: 'avConnStrava' },
      { icon: 'i-sparkles', title: 'AI coach', sub: 'Checking…', route: 'you/connections/ai', id: 'avConnAiRow' }
    ];
    for (const { route, ...r } of rows) list.appendChild(shell.row({ ...r, onClick: () => shell.go(route) }));
    const say = (id, text) => { if (run === connsRun) list.querySelector(`#${id} small`).textContent = text; };
    services.strava.status().then((s) => say('avConnStrava', [s.connected ? 'Connected' : 'Not connected', latest.strava && latest.strava.text].filter(Boolean).join(' · ')), () => say('avConnStrava', 'Your PC could not be reached'));
    services.ai.status().then((s) => say('avConnAiRow', Object.values(s.providers || {}).some((p) => p.configured) || s.configured ? 'Ready' : 'Needs an API key on your PC'), () => say('avConnAiRow', 'Your PC could not be reached'));
  };
  /** The last weeks of recovery days per source from the phone database ([] without one). */
  const recentWellness = async () => {
    if (!services.store) return [];
    const from = new Date(); from.setDate(from.getDate() - 60);
    try { return await (await services.store).listWellnessDays({ from: `${from.getFullYear()}-${String(from.getMonth() + 1).padStart(2, '0')}-${String(from.getDate()).padStart(2, '0')}` }); } catch (e) { return []; }
  };
  shell.registerPage('you/connections', { title: 'Connections', el: conns, mount: () => { renderConns().catch((e) => console.error(e)); } });

  if (pc) {
    // The PC's cards from History > Import & Sync and Settings, each on its own page.
    for (const [key, title, sec, ...ids] of [['hevy', 'Hevy', '', 'hevySyncCard'], ['strava', 'Strava', '', 'stravaSyncCard'], ['health', 'Apple Health', 'health', 'healthSyncCard', 'healthSettings']]) {
      const el = page('<div class="av-host"></div>');
      shell.registerPage(`you/connections/${key}`, { title, el, parent: 'you/connections', mount: () => {
        for (const id of ids) { const n = $(id); if (n && !el.contains(n)) { if (n.matches('.card')) el.firstChild.appendChild(n); else { const box = doc.createElement('div'); box.className = 'card'; box.appendChild(n); el.appendChild(box); } } }
        if (sec) section(sec);
        const a = app();
        if (key === 'hevy' && a && a.refreshHevyStatus) a.refreshHevyStatus();
        if (key === 'health' && a && a.renderHealthSyncCard) a.renderHealthSyncCard();
      } });
    }
  }
  const syncPage = page('<div class="card" id="avSyncBox"></div>');
  if (!pc) shell.registerPage('you/connections/sync', { title: 'Home server', el: syncPage, parent: 'you/connections', mount: () => { adopt(syncPage.firstChild, 'nativeSyncSettings'); section('sync'); } });

  const strava = page('<div class="card" id="avStravaBox"></div>');
  if (!pc) shell.registerPage('you/connections/strava', { title: 'Strava', el: strava, parent: 'you/connections', mount: () => { adopt(strava.firstChild, 'nativeStravaSettings'); section('strava'); } });

  const icuPage = page('<div class="card" id="avIcuBox"></div>');
  if (!pc) shell.registerPage('you/connections/icu', {
    title: 'intervals.icu', el: icuPage, parent: 'you/connections',
    mount: () => { const hc = $('nativeHc'); if (hc) adopt(hcPage.firstChild, 'nativeHc'); adopt(icuPage.firstChild, 'healthSettings'); section('health'); }
  });
  const hcPage = page('<div class="card" id="avHcBox"></div>');
  if (!pc) shell.registerPage('you/connections/healthconnect', {
    title: 'Health Connect', el: hcPage, parent: 'you/connections',
    mount: () => { adopt(hcPage.firstChild, 'nativeHc'); adopt(icuPage.firstChild, 'healthSettings'); section('health'); }
  });

  const ai = page('<details class="av-more card" id="avAiAdvanced"><summary>Connect AI coach</summary></details><details class="av-more card" id="avAiBox"><summary>Model options</summary></details>');
  shell.registerPage('you/connections/ai', {
    title: 'AI coach', el: ai, parent: 'you/connections',
    mount: () => {
      adopt(ai.querySelector('#avAiBox'), 'aiCoachConfigCard');
      if (pc) { ai.querySelector('#avAiAdvanced').hidden = true; ai.querySelector('#avAiBox').open = true; section('ai'); return; } // the keys are on the PC
      adopt(ai.querySelector('#avAiAdvanced'), 'nativeAiKeys');
      section('ai');
      // Without a key for the chosen provider the coach cannot run, so the keys are shown rather than folded.
      if (services.ai) services.ai.status().then((s) => { if (!s.configured) ai.querySelector('#avAiAdvanced').open = true; }).catch(() => {});
    }
  });

  // ------------------------------------------------------------------ Your data --
  const data = page(`<div class="card av-list" id="avDataActions"></div>
    <p class="av-label">Auto-import from a folder</p><div class="card" id="avDataFolder"></div>
    <p class="av-label">Ride files</p><div class="card" id="avDataFiles"></div>
    <details class="av-more card" id="avDataAdvanced"><summary>Advanced · training load, clear history</summary><div class="av-list" id="avDataDanger"></div></details>`);
  const dataActions = data.querySelector('#avDataActions');
  for (const r of [
    { icon: 'i-download', title: 'Import rides', sub: 'Ride files or a Garmin / Strava ZIP', onClick: clickId('btnImportHistory'), id: 'avDataImportFiles' },
    { icon: 'i-history', title: 'Restore a backup', sub: 'Choose a JSON backup file', onClick: clickId('btnChooseImportFiles'), id: 'avDataImportHistory' },
    { icon: 'i-save', title: 'Export backup', sub: 'Rides and settings; sign in again after restoring', onClick: clickId('btnExportJsonHistory'), id: 'avDataBackup' }
  ]) dataActions.appendChild(shell.row(r));
  // Backups on this phone (the phone database's snapshots): only with the phone database.
  const backupsRow = shell.row({ icon: 'i-refresh', title: 'Backups', sub: `Copies kept on ${pc ? 'your PC' : 'this phone'}: back up now, restore`, onClick: () => shell.go('you/data/backups'), id: 'avDataBackups' });
  dataActions.appendChild(backupsRow);
  data.querySelector('#avDataDanger').appendChild(shell.row({ icon: 'i-trash', title: 'Clear all history', sub: pc ? 'Deletes every ride, on your PC too' : 'Deletes every ride on this phone', onClick: clickId('btnClearAllWorkoutsTable'), id: 'avDataClear' }));
  if (pc) { data.querySelector('#avDataFiles').previousElementSibling.remove(); data.querySelector('#avDataFiles').remove(); data.querySelector('#avDataAdvanced > summary').textContent = 'Advanced · clear history'; }
  const placeData = () => {
    if (pc) return; // the sync cards have their own pages
    adopt(data.querySelector('#avDataFolder'), 'nativeImportSettings');
    adopt(data.querySelector('#avDataFiles'), 'nativeFileSettings');
    const adv = data.querySelector('#avDataAdvanced');
    const card = $('stravaSyncCard');
    if (card && card.parentNode !== adv) adv.insertBefore(card, adv.querySelector('#avDataDanger'));
  };
  shell.registerPage('you/data', {
    title: 'Your data', el: data,
    mount: () => {
      placeData();
      const hasFolder = !!$('nativeImportSettings');
      data.querySelector('#avDataFolder').hidden = !hasFolder;
      data.querySelector('#avDataFolder').previousElementSibling.hidden = !hasFolder;
      backupsRow.hidden = !(win.VeloStorage && win.VeloStorage.enabled);
      section('importfolder');
    }
  });

  // The Backups section of Settings (js/app-backup.js) works on the phone database's snapshots as on the PC's:
  // status, Back up now, the list with Preview & restore (asks first, makes a safety copy), open a backup file.
  const backups = page('<div class="card" id="avBackupsBox"></div>');
  shell.registerPage('you/data/backups', {
    title: 'Backups', el: backups, parent: 'you/data',
    mount: () => {
      const sec = doc.querySelector('.settings-section[data-sec="backups"]');
      if (sec && sec.parentNode !== backups.firstChild) backups.firstChild.appendChild(sec);
      const a = app();
      if (a && a.runAutoBackup) a.runAutoBackup().then(() => a.showLocalBackups && a.showLocalBackups()).catch(() => {});
    }
  });

  // ------------------------------------------------------------------ App settings --
  const appPage = page('<div class="card av-sky-card"><b id="avSkyTitle">Sky</b><p class="av-note" id="avSkyNote"></p><div class="av-skies" id="avSkies" role="radiogroup" aria-labelledby="avSkyTitle"></div></div><div class="card av-list" id="avAppList"></div><details class="av-more card" id="avAppAdvanced"><summary>Advanced · simulator</summary><div class="av-list" id="avAppAdvList"></div></details>');
  // The sky behind every page and the colours that go with it: the time of day, or always the same one.
  const skyBox = appPage.querySelector('#avSkies');
  const syncSky = () => {
    const now = win.ApexNative.scene ? win.ApexNative.scene.choice : 'auto';
    for (const b of skyBox.children) b.setAttribute('aria-checked', String(b.dataset.sky === now));
    appPage.querySelector('#avSkyNote').textContent = now === 'auto' ? 'The app follows the time of day: dawn, day, dusk and night.' : `Always ${now}.`;
  };
  const css = (sky) => `linear-gradient(180deg, ${SKIES[sky].sky.map(([at, color]) => `${color} ${at * 74}%`).join(', ')}, ${SKIES[sky].ink} 74%)`;
  skyBox.innerHTML = SKY_CHOICES.map(([key, label]) => `<button type="button" role="radio" data-sky="${key}"><i aria-hidden="true">${(key === 'auto' ? ['dawn', 'day', 'dusk', 'night'] : [key]).map((k) => `<u style="background:${css(k)}"></u>`).join('')}<s></s></i><span>${key === 'auto' ? 'Auto' : label}</span></button>`).join('');
  skyBox.addEventListener('click', (e) => {
    const b = e.target.closest('[data-sky]');
    if (b && win.ApexNative.scene) { win.ApexNative.scene.choice = b.dataset.sky; syncSky(); }
  });
  const switchRow = (id, title, sub, get, toggle) => {
    const sw = doc.createElement('button');
    sw.type = 'button'; sw.className = 'av-switch'; sw.id = id; sw.setAttribute('role', 'switch'); sw.setAttribute('aria-label', title);
    const sync = () => sw.setAttribute('aria-checked', String(!!get()));
    sw.addEventListener('click', () => { toggle(); sync(); });
    sync();
    return shell.row({ title, sub, end: sw });
  };
  shell.registerPage('you/app', {
    title: 'App settings', el: appPage,
    mount: () => {
      syncSky();
      const a = app();
      const list = appPage.querySelector('#avAppList'), adv = appPage.querySelector('#avAppAdvList');
      list.innerHTML = ''; adv.innerHTML = '';
      list.hidden = appPage.querySelector('#avAppAdvanced').hidden = pc;
      if (pc) return; // cues and the simulator belong to riding
      list.appendChild(switchRow('avAudioCues', 'Audio cues', 'Beeps at interval changes', () => a && a.audio && !a.audio.muted, () => { if (a && a.audio) a.audio.toggleMute(); }));
      const ridePlugin = win.ApexNative && win.ApexNative.ride && win.ApexNative.ride.plugin;
      if (ridePlugin && typeof ridePlugin.openBatterySettings === 'function') {
        list.appendChild(shell.row({ id: 'avBatterySettings', title: 'Background recording', sub: 'Open Android battery settings to allow Unrestricted / Don’t optimise', onClick: () => { ridePlugin.openBatterySettings().catch(() => {}); } }));
      }
      adv.appendChild(switchRow('avSimulator', 'Simulator', 'Simulated power when no trainer or power meter streams', () => a && a.simulator && a.simulator.enabled, clickId('simToggleBtn')));
    }
  });

  // ------------------------------------------------------------------ Help & about --
  const help = page('<div class="card av-list" id="avHelpList"></div><p class="av-label">About</p><div class="card" id="avHelpAbout"></div>');
  if (pc) { help.querySelector('.av-label').remove(); help.querySelector('#avHelpAbout').remove(); }
  else help.querySelector('#avHelpList').appendChild(shell.row({ icon: 'i-bluetooth', title: 'Pairing help', sub: 'Connect your trainer and sensors', onClick: () => shell.go('you/devices'), id: 'avHelpPairing' }));
  help.querySelector('#avHelpList').appendChild(shell.row({ icon: 'i-book', title: 'Training guide', sub: 'Training terms explained in plain words', onClick: () => shell.go('you/help/guide'), id: 'avHelpGuide' }));
  shell.registerPage('you/help', { title: pc ? 'Help' : 'Help & about', el: help, mount: () => adopt(help.querySelector('#avHelpAbout'), 'nativeAboutSettings') });
  const guide = page('<div class="card" id="avGuideBox"></div>');
  shell.registerPage('you/help/guide', { title: 'Training guide', el: guide, parent: 'you/help', mount: () => {
    const g = doc.querySelector('.settings-section[data-sec="guide"]');
    if (g && g.parentNode !== guide.firstChild) guide.firstChild.appendChild(g);
  } });

  // ------------------------------------------------------------------ app hooks --
  win.addEventListener('DOMContentLoaded', () => {
    /* global VeloApp */
    const App_ = typeof VeloApp !== 'undefined' ? VeloApp : win.VeloApp;
    const P = App_ && App_.prototype;
    if (!P) return;
    // Settings is now the You tab: every app.openSettings(section) opens the page that holds the section.
    P.openSettings = function (sec) { shell.go((pc ? COMPANION_ROUTES : SECTION_ROUTES)[sec] || 'you'); };
    // Messages in js/ that point to a setting name its You page (js/app-settings.js settingsLabel).
    P.settingsLabels = pc ? { ai: 'You > Connections > AI coach', health: 'You > Connections > Apple Health', appleHealth: 'Set up Apple Health in You > Connections' } : { ai: 'You > Connections > AI coach', health: 'You > Connections > intervals.icu',
      appleHealth: 'Connect your home server, Health Connect or intervals.icu in You > Connections' };
    const openModal = P.openModal, closeModal = P.closeModal;
    P.openModal = function (id, ...rest) {
      if (id === 'settingsModal') { shell.go('you'); return; }
      if (id === 'profileManagerModal') { if (!/^you\/profile$|^onboarding\//.test((shell.current || {}).route || '')) shell.go('you/profile'); return; }
      return openModal.call(this, id, ...rest);
    };
    P.closeModal = function (id, ...rest) {
      if (id === 'profileManagerModal' || id === 'settingsModal') {
        // Saving the profile resets the form to "new rider": keep the active rider ready to edit.
        if (id === 'profileManagerModal' && shell.current && shell.current.route === 'you/profile') { fillProfile(); section('rider'); }
        return;
      }
      return closeModal.call(this, id, ...rest);
    };
  });
  // History's training-load card belongs to Your data > Advanced from the start, not after the first visit.
  shell.whenApp(() => win.setTimeout(placeData, 0));
  return { renderConns, status };
}
