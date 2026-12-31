/**
 * History tab on the phone (docs/ANDROID-UX.md, workstream U3): the ride list grouped by month with search and
 * filters, a ride detail page and + for imports. Android app only; the desktop History view is unchanged.
 *
 * Nothing is copied: the detail page hosts the app's own ride summary (#rideSummaryModal's content, moved into
 * the page while it is open), so the Strava panel, AI breakdown, ride analysis, exports and delete keep their
 * bindings. The import sheet shows the existing import card (#importSyncCard) the same way. The ride's samples
 * load on demand through the lazy loader around app.showRideSummary (src/native-app.js).
 */

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (id, cls = 'ic') => `<svg class="${cls}" aria-hidden="true"><use href="#${esc(id)}"/></svg>`;
const pos = (v) => Number(v) > 0;
import { durationText, workoutName, bigTime } from './native-ui.js';
import { sportKey, sportTile, activityFacts, mainFigure, figureHtml, countSports } from './native-sport.js';
import { barbellCard } from './native-barbell.js';
import { topCard, exercisesCard, onTopCard, fold, plainTitle } from './native-activity.js';
const PAGE_ROWS = 60;
const SPORT_TITLES = { ride: 'Ride', strength: 'Strength', run: 'Run', walk: 'Walk', mobility: 'Mobility', other: 'Activity' };
const ON_STRAVA = new Set(['sent', 'duplicate', 'found', 'imported']);

/** Filter chips: [key, label, test(ride, app)]. A sport without any activity has no chip. */
export const FILTERS = [
  ['all', 'All', () => true],
  ['rides', 'Rides', (r) => sportKey(r) === 'ride'],
  ['strength', 'Strength', (r) => sportKey(r) === 'strength'],
  ['runs', 'Runs', (r) => sportKey(r) === 'run'],
  ['walks', 'Walks', (r) => sportKey(r) === 'walk'],
  ['other', 'Other', (r) => ['mobility', 'other'].includes(sportKey(r))],
  ['power', 'With power', (r) => pos(r.np) || pos(r.avgWatts)],
  ['nostrava', 'Not on Strava', (r) => !(r.strava && ON_STRAVA.has(r.strava.state))]
];

/** Rides matching the search text (title, notes, source, rider) and the filter, newest first. */
export function filterRides(rides, { query = '', filter = 'all' } = {}, win = {}) {
  const q = String(query).trim().toLowerCase();
  const f = (FILTERS.find((x) => x[0] === filter) || FILTERS[0])[2];
  return (rides || [])
    .filter((r) => r && f(r, win) && (!q || [r.title, r.notes, r.source, r.profileName].some((v) => v && String(v).toLowerCase().includes(q))))
    .sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
}

/** [{ key: '2026-10', label: 'October 2026', rides }] in the rides' order. */
export function groupByMonth(rides) {
  const groups = [];
  let cur = null;
  for (const r of rides) {
    const d = new Date(r.date);
    const key = isNaN(d) ? 'undated' : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    if (!cur || cur.key !== key) {
      cur = { key, label: isNaN(d) ? 'No date' : d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }), rides: [] };
      groups.push(cur);
    }
    cur.rides.push(r);
  }
  return groups;
}

const CSS = `
.av-history .av-hist-tools { display: flex; flex-direction: column; gap: 10px; }
.av-history .av-hist-tools[hidden] { display: none; }
.av-history .av-hist-search { min-height: 44px; width: 100%; }
.av-history .av-hist-chips { display: flex; gap: 10px; overflow-x: auto; padding: 6px 2px; scrollbar-width: none; }
.av-history .av-hist-chips .chip { flex: none; cursor: pointer; font: inherit; }
.av-history .av-hist-head { margin: 0 4px; font-size: 14px; color: var(--text-2); }
.av-history .av-hist-list { display: flex; flex-direction: column; gap: 10px; }
.av-history .av-month { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin: 12px 4px 0; }
.av-history .av-month:first-child { margin-top: 0; }
.av-history .av-month span { white-space: nowrap; }
.av-history .av-month small { font-weight: 500; font-size: 13px; color: var(--text-2); text-align: right; }
.av-history .av-ride-row .ic-ok { color: var(--lime, #a3e635); }
.av-history .av-hist-empty { text-align: center; }
.av-ride-detail > .modal-content { position: static; width: auto; max-width: none; max-height: none; overflow: visible; margin: 0;
  padding: 16px; transform: none; animation: none; border-radius: 22px; }
.av-ride-detail #btnCloseModal, .av-ride-detail .modal-actions [data-act="close"] { display: none !important; }
.av-ride-detail .modal-header { flex-wrap: wrap; }
.av-import-sheet #importSyncCard .section-head { display: none; }
.av-ride-detail .btn, .av-import-sheet .btn, .av-import-sheet select.input-field { min-height: 44px; }
.av-ride-detail .table-scroll { max-width: 100%; overflow-x: auto; }
.av-ride-detail .av-ride-notes { white-space: pre-wrap; }
.av-edit-ride { display: flex; flex-direction: column; gap: 12px; }
.av-edit-ride .input-field { min-height: 44px; width: 100%; }
.av-edit-ride textarea.input-field { min-height: 120px; resize: vertical; }
`;

/**
 * Registers `history` and `history/:rideId` on the shell (replacing U1's interim pages) and, once the app exists,
 * routes the app's own "open this ride" calls (calendar, analytics, Today's last ride) to the detail page.
 */
export function installHistory(shell, { win = window } = {}) {
  const doc = shell.doc;
  const app = () => shell.getApp();
  const state = { query: '', filter: 'all', limit: PAGE_ROWS, tools: true };
  let showSummary = null; // the app's showRideSummary (with the lazy sample loader), before ours
  let detailFor = null; // the ride id the detail page shows while it is open
  let statusTimer = null;

  const style = doc.createElement('style');
  style.textContent = CSS;
  (doc.head || doc.documentElement).appendChild(style);

  const findRide = (id) => { const a = app(); return a && (a.completedWorkouts || []).find((r) => String(r.id) === String(id)); };
  const rideRoute = (id) => 'history/' + encodeURIComponent(id);

  // ------------------------------------------------------------------ list --

  const list = doc.createElement('div');
  list.className = 'av-page-body av-history';
  list.innerHTML = `
    <div class="av-hist-hero av-hero-text" data-av-hero="44"></div>
    <div class="av-hist-tools">
      <input type="search" class="input-field av-hist-search" id="avHistSearch" placeholder="Search name, notes or source" aria-label="Search activities">
      <div class="av-hist-chips" role="group" aria-label="Filter">${FILTERS.map(([k, l]) => `<button type="button" class="chip" data-filter="${k}" aria-pressed="false">${esc(l)}</button>`).join('')}</div>
      <button type="button" class="av-text-action" id="avHistClear" hidden>Clear filters</button>
    </div>
    <div class="av-hist-import" hidden></div>
    <div class="av-hist-head num" id="avHistCount"></div>
    <div class="av-hist-list"></div>`;
  const $ = (sel) => list.querySelector(sel);

  const rowHtml = (r, a) => {
    const d = new Date(r.date);
    const when = isNaN(d) ? '' : d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
    const main = mainFigure(r);
    const bits = [when, ...activityFacts(r).filter((f) => f !== (main && main.text))].filter(Boolean);
    const z = pos(r.if) && win.VeloProgress ? win.VeloProgress.ifBand(parseFloat(r.if)) : null;
    const st = r.strava && r.strava.state;
    const end = ON_STRAVA.has(st) ? `<span class="av-row-end" title="On Strava">${icon('i-check', 'ic ic-ok')}</span>`
      : st === 'failed' ? '<span class="av-row-end warn">Strava failed</span>'
        : st === 'queued' ? '<span class="av-row-end">Queued</span>' : st === 'sending' || st === 'processing' ? '<span class="av-row-end">Sending...</span>' : '';
    return `<button type="button" class="av-row av-ride-row" data-ride="${esc(r.id)}" data-sport="${sportKey(r)}">${sportTile(r, z ? `<i class="zone-dot" style="--zc:${z.color}" title="${esc(z.label)}"></i>` : '')}<div class="av-row-text"><b>${esc(workoutName(r.title || 'Ride'))}</b><small>${esc(bits.join(' · '))}</small></div>${end}${main ? figureHtml(main) : icon('i-right', 'ic av-row-chevron')}</button>`;
  };

  /** Time trained in the last 30 days, over a forest with one tree for each of its activities (native-scene.js). */
  function renderHero(all) {
    const from = Date.now() - 30 * 86400000;
    const recent = all.filter((r) => { const t = new Date(r.date).getTime(); return t > from && t <= Date.now() + 86400000; });
    const secs = recent.reduce((s, r) => s + (Number(r.duration) || 0), 0);
    $('.av-hist-hero').innerHTML = recent.length
      ? `<b class="num">${bigTime(secs)}</b><small>in the last 30 days. Every tree is an activity: ${esc(countSports(recent))}.</small>`
      : `<b>${all.length ? 'Quiet lately' : 'Plant your first tree'}</b><small>${all.length ? 'Nothing in the last 30 days. Every activity plants a tree here.' : 'Every activity plants a tree here: the longer it is, the taller it grows.'}</small>`;
  }

  function renderList() {
    const a = app();
    const box = $('.av-hist-list');
    if (!a) { box.innerHTML = '<p class="av-note">Loading...</p>'; return; }
    const all = a.completedWorkouts || [];
    const rides = filterRides(all, state, win);
    for (const b of list.querySelectorAll('[data-filter]')) {
      const key = b.dataset.filter, on = key === state.filter;
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
      if (['strength', 'runs', 'walks', 'other'].includes(key)) b.hidden = !on && !filterRides(all, { filter: key }, win).length;
    }
    renderHero(all);
    $('#avHistCount').textContent = rides.length === all.length ? countSports(all) : `${rides.length} of ${all.length}`;
    $('#avHistClear').hidden = !state.query && state.filter === 'all';
    if (!all.length) {
      box.innerHTML = `<div class="card av-hist-empty"><p>Nothing here yet. Record a ride, import your files, or connect your home server to bring in rides, lifts and runs.</p>
        <button type="button" class="btn btn-primary av-big" data-hist="import">${icon('i-download')}Import rides</button></div>`;
      return;
    }
    if (!rides.length) { box.innerHTML = '<p class="av-note">Nothing matches.</p>'; return; }
    const shown = rides.slice(0, state.limit);
    box.innerHTML = groupByMonth(shown).map((g) => {
      const tss = g.rides.reduce((s, r) => s + (Number(r.tss) || 0), 0);
      const secs = g.rides.reduce((s, r) => s + (Number(r.duration) || 0), 0);
      return `<div class="av-label av-month"><span>${esc(g.label.replace(` ${new Date().getFullYear()}`, ''))}</span><small class="num">${[`${g.rides.length} ${g.rides.length === 1 ? 'activity' : 'activities'}`, durationText(secs), tss >= 1 ? `${Math.round(tss)} TSS` : ''].filter(Boolean).map(esc).join(' · ')}</small></div>
        <div class="card av-list">${g.rides.map((r) => rowHtml(r, a)).join('')}</div>`;
    }).join('') + (rides.length > shown.length ? `<button type="button" class="btn av-big" data-hist="more">Show more (${rides.length - shown.length})</button>` : '');
  }

  list.addEventListener('click', (e) => {
    const row = e.target.closest('[data-ride]');
    if (row) { shell.go(rideRoute(row.dataset.ride)); return; }
    const f = e.target.closest('[data-filter]');
    if (f) { state.filter = f.dataset.filter; state.limit = PAGE_ROWS; renderList(); return; }
    const h = e.target.closest('[data-hist]');
    if (h && h.dataset.hist === 'more') { state.limit += PAGE_ROWS * 3; renderList(); }
    else if (h && h.dataset.hist === 'import') openImport();
  });
  $('#avHistSearch').addEventListener('input', (e) => { state.query = e.target.value; state.limit = PAGE_ROWS; renderList(); });
  $('#avHistClear').addEventListener('click', () => { state.query = ''; state.filter = 'all'; state.limit = PAGE_ROWS; $('#avHistSearch').value = ''; renderList(); });

  /** The running import (History > Import history) while its card is not on screen; tap opens the import sheet. */
  function renderImportStatus() {
    const panel = doc.getElementById('bulkImportPanel');
    const box = $('.av-hist-import');
    const inSheet = panel && panel.closest('.av-sheet');
    if (!panel || panel.hidden || inSheet) { box.hidden = true; return; }
    const n = (k) => (panel.querySelector(`[data-count="${k}"]`) || {}).textContent || '0';
    const status = (panel.querySelector('.bulk-status') || {}).textContent || '';
    box.hidden = false;
    box.innerHTML = '';
    box.appendChild(shell.row({ icon: 'i-download', title: status.trim() || 'Importing rides', sub: `${n('imported')} imported · ${n('duplicates')} duplicates · ${n('errors')} errors`, onClick: openImport, id: 'avHistImportStatus' }));
    box.firstChild.classList.add('card');
  }

  // ------------------------------------------------------------------ sheets --

  /** Moves an existing node into a sheet's content and puts it back where it was when the sheet closes. */
  function borrow(node, into) {
    if (!node) return () => {};
    const marker = doc.createComment('av-history');
    node.parentNode.insertBefore(marker, node);
    into.appendChild(node);
    return () => { marker.parentNode.insertBefore(node, marker); marker.remove(); };
  }

  /** + : the import card (files, Import history with its job status, HealthFit folder), the watched folder and share. */
  function openImport() {
    const box = doc.createElement('div');
    box.className = 'av-page-body av-import-sheet';
    const restore = borrow(doc.getElementById('importSyncCard'), box);
    const rows = doc.createElement('div');
    rows.className = 'card av-list';
    const a = app();
    if (doc.querySelector('#settingsNav [data-sec="importfolder"]')) {
      rows.appendChild(shell.row({ icon: 'i-folder', title: 'Auto-import from a folder', sub: 'Import new ride files automatically', id: 'avHistWatchFolder', onClick: () => { shell.closeSheet(); if (a) a.openSettings('importfolder'); } }));
    }
    rows.appendChild(shell.row({ icon: 'i-gear', title: 'Ride files and import settings', sub: 'Where exports are saved, sport filter', onClick: () => { shell.closeSheet(); if (a) a.openSettings('files'); } }));
    box.appendChild(rows);
    box.insertAdjacentHTML('beforeend', '<p class="av-note">You can also share ride files to Apex Velo from Garmin Connect, the Wahoo app, Files or an email.</p>');
    shell.openSheet(box, { title: 'Add rides', className: 'av-import', onClose: () => { restore(); renderImportStatus(); } });
  }

  /** Training-load options live in You > Your data (U5); until that page exists, You. */
  const openLoadOptions = () => shell.go(shell.resolve('you/data') ? 'you/data' : 'you');

  const click = (id) => () => { const b = doc.getElementById(id); if (b) b.click(); };
  const listMore = () => {
    const items = [
      { icon: 'i-download', title: 'Export backup', sub: 'Rides and settings; sign in again after restoring', onClick: click('btnExportJsonHistory') },
      ...(app()?.totalElapsedSeconds > 0 ? [
        { icon: 'i-download', title: 'Current session · FIT', onClick: click('btnExportFitActive') },
        { icon: 'i-download', title: 'Current session · TCX', onClick: click('btnExportTcxActive') },
        { icon: 'i-download', title: 'Current session · CSV', onClick: click('btnExportCsvRide') }
      ] : []),
      { icon: 'i-activity', title: 'Training-load options', sub: 'Strength sessions in fatigue and fitness', onClick: openLoadOptions },
      { icon: 'i-trash', title: 'Clear all history...', onClick: click('btnClearAllWorkoutsTable') }
    ];
    return items;
  };
  const moreBtn = shell.more(listMore, { title: 'Activity', label: 'Activity options' });
  moreBtn.id = 'avHistMore';

  shell.registerPage('history', {
    title: 'Activity',
    el: list,
    parent: null,
    actions: () => [
      moreBtn,
      (() => { return shell.button({ icon: 'i-plus', label: 'Import rides', id: 'avHistAdd', onClick: openImport }); })()
    ],
    mount: () => {
      renderList();
      renderImportStatus();
      clearInterval(statusTimer);
      statusTimer = win.setInterval(renderImportStatus, 1000);
    },
    unmount: () => { clearInterval(statusTimer); statusTimer = null; }
  });

  // ------------------------------------------------------------------ ride detail --

  const detail = doc.createElement('div');
  detail.className = 'av-page-body av-ride-detail';
  detail.innerHTML = '<div class="card av-ride-notes" hidden></div>';
  detail.addEventListener('click', onTopCard);
  let restoreSummary = null;

  const renderNotes = (ride) => {
    const n = detail.querySelector('.av-ride-notes');
    n.hidden = !(ride && ride.notes);
    n.textContent = (ride && ride.notes) || '';
  };

  /** Its own sky, title and ridge at the top; then the figures of its sport, and for a lift the bar and every set. */
  function dressDetail(root, ride) {
    const head = root.querySelector('.modal-header'), body = root.querySelector('#modalRideDetails'), a = app(), lift = sportKey(ride) === 'strength';
    if (head) { head.dataset.avHero = '62'; }
    const old = body && body.querySelector('.inspector-header-stats');
    if (old && a) {
      const ctx = { all: a.completedWorkouts || [], profile: a.activeProfile, S: win.VeloStrengthAnalytics, M: win.VeloMetrics,
        analysis: a.rideAnalysis ? a.rideAnalysis(ride) : null, speed: a.getRideAvgSpeedKmh ? a.getRideAvgSpeedKmh(ride) : 0 };
      const top = topCard(ride, ctx), block = body.querySelector('.review-block');
      if (top) old.outerHTML = top + (lift ? barbellCard(ride.exercises) : '');
      if (sportKey(ride) !== 'ride' && block) {
        // What was typed with the session, when it is more than its exercises.
        const said = String(ride.description || '').trim(), notes = said && !(ride.exercises || []).some((l) => said.includes(l)) ? `<section class="card av-act-said"><h3>Notes</h3><p>${esc(said)}</p></section>` : '';
        block.outerHTML = (lift ? exercisesCard(ride, ctx) : '') + notes;
      }
      for (const [i, n] of ['5 s', '1 min', '5 min', '20 min'].entries()) { const l = body.querySelectorAll('.peak-grid .metric-cell-lbl')[i]; if (l) l.textContent = n; }
      for (const v of body.querySelectorAll('.peak-grid .metric-cell-val')) if (v.firstChild) v.firstChild.textContent = v.firstChild.textContent.replace(/(\d)W$/, '$1\u00a0W');
      fold(body, win.Chart);
    }
    win.ApexNative?.scene?.update();
  }

  /** The app's summary as a phone page: the figures in one card, without empty ones, and "not for Strava" where it cannot go there. */
  function tidySummary(ride) {
    const root = detail.querySelector('.modal-content');
    if (!root || detailFor !== ride.id) return;
    dressDetail(root, ride);
    const d = new Date(ride.date);
    const sub = root.querySelector('#modalRideSub');
    if (sub) sub.textContent = [isNaN(d) ? '' : d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }),
      isNaN(d) ? '' : d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }), ride.source].filter(Boolean).join(' · ');
    for (const cell of root.querySelectorAll('.peak-grid .metric-cell')) {
      const value = (cell.querySelector('.metric-cell-val') || cell).textContent.trim();
      if (value === '--') cell.hidden = true;
    }
    // "105W", "118 / 151 bpm": the unit small, so the figure can be large.
    for (const v of root.querySelectorAll('.metric-cell-val')) {
      const m = !v.children.length && /^([\d.,:/ +−-]*\d)\s*([a-z/%²]+)$/i.exec(v.textContent.trim());
      if (m) v.innerHTML = `${esc(m[1])}<small> ${esc(m[2])}</small>`;
    }
    const title = root.querySelector('#modalRideTitle');
    if (title) setTitle(title, plainTitle(workoutName(ride.title || 'Ride')));
    for (const grid of root.querySelectorAll('.peak-grid')) grid.hidden = !grid.querySelector('.metric-cell:not([hidden])');
    const noStream = root.querySelector('.summary-only');
    if (noStream) noStream.innerHTML = '<p class="av-note">This activity has no second-by-second data, so there are no charts or peaks.</p>';
    if (sportKey(ride) !== 'ride') {
      const a = app();
      const panel = root.querySelector('#rideStravaPanel');
      if (panel) panel.hidden = !(ride.strava && ON_STRAVA.has(ride.strava.state)) && !(a && a.canSendToStrava && a.canSendToStrava(ride));
    }
  }

  /** The poster-sized title; a long one is set smaller, so no word is broken. */
  function setTitle(el, text) { el.textContent = text; el.classList.toggle('long', text.length > 24 || /\S{11}/.test(text)); }

  function editRide(ride) {
    const a = app();
    const form = doc.createElement('form');
    form.className = 'av-edit-ride';
    form.innerHTML = `<label class="field"><span>Title</span><input class="input-field" id="avRideTitle" maxlength="120" value="${esc(ride.title || '')}"></label>
      <label class="field"><span>Notes</span><textarea class="input-field" id="avRideNotes" maxlength="4000" placeholder="How it felt, the route, the weather...">${esc(ride.notes || '')}</textarea></label>
      <button type="submit" class="btn btn-primary av-big">Save</button>`;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const title = form.querySelector('#avRideTitle').value.trim();
      const notes = form.querySelector('#avRideNotes').value.trim();
      if (title) ride.title = title;
      if (notes) ride.notes = notes; else delete ride.notes;
      shell.closeSheet();
      const titleEl = doc.getElementById('modalRideTitle');
      if (titleEl) setTitle(titleEl, ride.title || 'Workout');
      renderNotes(ride);
      if (a) {
        await a.saveHistory();
        if (a.renderHistoryTable) a.renderHistoryTable();
        a.showToast('Ride saved.', 'success');
      }
    });
    shell.openSheet(form, { title: 'Edit ride' });
  }

  const rideMore = (ride) => shell.more(() => {
    const a = app();
    const id = ride.id;
    return [
      { icon: 'i-edit', title: 'Edit title and notes', onClick: () => editRide(ride) },
      { icon: 'i-download', title: 'Export FIT', onClick: () => a.exportFitForRide(id) },
      { icon: 'i-download', title: 'Export TCX', onClick: () => a.exportTcxForRide(id) },
      { icon: 'i-download', title: 'Export CSV', onClick: () => a.exportCsvForRide(id) },
      { icon: 'i-trash', title: 'Delete ride...', onClick: async () => {
        await a.deleteCompletedRide(id);
        if (!findRide(id)) shell.go('history', { replace: true });
      } }
    ];
  }, { title: ride.title || 'Ride', label: 'Ride options' });

  shell.registerPage('history/:rideId', {
    tab: 'history',
    parent: 'history',
    el: detail,
    title: ({ rideId }) => SPORT_TITLES[sportKey(findRide(rideId) || {})],
    actions: ({ rideId }) => { const r = findRide(rideId); return r ? rideMore(r) : null; },
    mount: (el, { rideId }) => {
      const a = app();
      const ride = findRide(rideId);
      detailFor = ride ? ride.id : null;
      renderNotes(ride);
      for (const n of el.querySelectorAll('.av-ride-missing')) n.remove();
      if (!ride) {
        el.insertAdjacentHTML('beforeend', '<div class="card av-ride-missing"><p>This ride is not in your history.</p></div>');
        if (!a) shell.whenApp(() => { if (shell.current && shell.current.page.el === detail) shell.render(shell.current.route); });
        return;
      }
      hookApp();
      const content = doc.querySelector('#rideSummaryModal > .modal-content') || detail.querySelector('.modal-content');
      if (content && content.parentNode !== detail) {
        const home = content.parentNode;
        detail.appendChild(content);
        restoreSummary = () => { home.appendChild(content); restoreSummary = null; };
      }
      Promise.resolve(showSummary.call(a, ride)).then(() => tidySummary(ride)).catch((e) => console.error(e));
    },
    unmount: () => {
      const a = app();
      detailFor = null;
      if (a && closeModal) closeModal.call(a, 'rideSummaryModal'); // destroys the chart, as closing the modal does
      if (restoreSummary) restoreSummary();
    }
  });

  // ------------------------------------------------------------------ app hooks --

  let closeModal = null;
  function hookApp() {
    const a = app();
    if (!a || showSummary) return;
    // The app's own "open this ride" (calendar, analytics, Today, prev/next) opens the detail page instead of the
    // modal. A ride that has just ended (from the ride screen) keeps the modal: the Ride tab takes it back to Today.
    showSummary = a.showRideSummary;
    const onRideScreen = () => !!shell.current && /^ride\/(live|cockpit)$/.test(shell.current.route);
    a.showRideSummary = function (record, isNaturalEnd = false) {
      if (isNaturalEnd || onRideScreen() || !record || !findRide(record.id)) return showSummary.call(this, record, isNaturalEnd);
      if (detailFor === record.id && shell.current && shell.current.page.el === detail) return Promise.resolve(showSummary.call(this, record)).then(() => tidySummary(record)); // drawn again
      shell.go(rideRoute(record.id), { replace: detailFor != null });
      return undefined;
    };
    const openModal = a.openModal;
    a.openModal = function (id, ...rest) {
      if (id === 'rideSummaryModal' && detailFor != null) return undefined; // the summary is on the page
      return openModal.call(this, id, ...rest);
    };
    closeModal = a.closeModal;
    a.closeModal = function (id, ...rest) {
      const r = closeModal.call(this, id, ...rest);
      // Delete, Close and "Set up Strava" in the summary close the modal: on the page that means leaving it.
      if (id === 'rideSummaryModal' && detailFor != null && shell.current && shell.current.page.el === detail) shell.go('history', { replace: true });
      return r;
    };
    const renderTable = a.renderHistoryTable;
    a.renderHistoryTable = function (...args) {
      const r = renderTable.apply(this, args);
      if (shell.current && shell.current.page.el === list) renderList();
      return r;
    };
    if (shell.current && shell.current.page.el === list) renderList();
  }
  shell.whenApp(hookApp);

  return { renderList, openImport };
}
