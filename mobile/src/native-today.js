/**
 * First tab ("Today", docs/ANDROID-UX.md 2.1): recovery, the planned or loaded workout with Start ride, Change
 * workout and Free ride, the week and the latest activities of every sport, and the home server's sync state.
 * Plus the devices sheet. Everything reads the app's own state and presses the app's own buttons; the ride screen
 * itself is native-ride-view.js.
 */

import { RideView } from './native-ride-view.js';
import { workoutName, durationText } from './native-ui.js';
import { SPORTS, sportKey, sportTile, activityFacts, countSports, weekDays, agoText, dayText } from './native-sport.js';

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (id) => `<svg class="ic" aria-hidden="true"><use href="#${id}"/></svg>`;
const KINDS = [
  { kind: 'trainer', icon: 'i-bolt', label: 'Trainer', status: 'hwTrainerStatusBadge', button: 'btnConnectTrainerModal' },
  { kind: 'pedals', icon: 'i-crank', label: 'Power meter', status: 'hwPedalStatusBadge', button: 'btnConnectPedalsModal' },
  { kind: 'hr', icon: 'i-heart', label: 'Heart rate', status: 'hwHrStatusBadge', button: 'btnConnectHrModal' },
  { kind: 'fan', icon: 'i-refresh', label: 'Fan', status: 'hwFanStatusBadge', button: 'btnConnectFanModal' }
];
/** Cards the app shows at the top of the cockpit (recoveries, first run): they move to Today, ids and bindings intact. */
const NOTICES = ['interruptedRideRecovery', 'earlierBrowserRecovery', 'unsavedChangeRecovery', 'firstRunHelp'];

/** An open-ended ride without targets: one long easy step with ERG off (resistance mode). */
export const FREE_RIDE = { id: 'free_ride', title: 'Free ride', category: 'free', intervals: [{ name: 'Free ride', duration: 4 * 3600, pctFtp: 55 }] };

/** Connected / saved device counts, from the devices panel the app keeps up to date. */
/**
 * Free ride turns ERG off. The next workout loaded (library, plan, coach, builder: all go through
 * selectWorkout) turns it back on, so a structured session never starts on free resistance by accident.
 */
export function ergBackAfterFreeRide(app) {
  if (!app || app._ergBackAfterFreeRide || typeof app.selectWorkout !== 'function') return;
  const own = Object.prototype.hasOwnProperty.call(app, 'selectWorkout'), select = app.selectWorkout;
  app._ergBackAfterFreeRide = true;
  app.selectWorkout = function (workout, ...rest) {
    const result = select.call(this, workout, ...rest);
    if (workout && workout.id !== FREE_RIDE.id && workout.intervals && workout.intervals.length) {
      if (own) this.selectWorkout = select; else delete this.selectWorkout;
      this._ergBackAfterFreeRide = false;
      if (!this.ergModeEnabled && this.toggleErgMode) this.toggleErgMode();
    }
    return result;
  };
}

export function deviceSummary(doc) {
  let connected = 0, saved = 0, attention = false;
  for (const k of KINDS) {
    const card = doc.getElementById(`deviceCard-${k.kind}`);
    const badge = doc.getElementById(k.status);
    if (!badge || (card && card.hidden)) continue;
    saved++;
    const state = badge.dataset.state;
    if (state === 'connected') connected++;
    if (['failed', 'reconnecting'].includes(state)) attention = true;
  }
  return { connected, saved, attention };
}

export class TodayScreen {
  constructor({ shell, win = window, sync = null }) {
    this.shell = shell; this.win = win; this.doc = win.document; this.sync = sync;
    if (sync && sync.onChange) sync.onChange(() => { if (this.shell.current && this.shell.current.route === 'ride') this.render(); });
    this.el = this.doc.createElement('div');
    this.el.className = 'av-page-body av-today';
    this.el.innerHTML = `<div class="av-today-notices"></div>
      <div class="card av-ready" hidden></div>
      <div class="card av-plan"></div>
      <button type="button" class="card av-week" id="avWeek"></button>
      <div class="card av-list av-recent" hidden></div>
      <div class="av-sync-line" hidden></div>`;
    this.chip = this.doc.createElement('button');
    this.chip.type = 'button';
    this.chip.id = 'avDevicesChip';
    this.chip.className = 'av-devices-chip';
    this.chip.addEventListener('click', () => this.openDevices());
    shell.registerPage('ride', {
      title: 'Today', el: this.el,
      mount: () => this.render()
    });
  }

  get app() { return this.shell.getApp(); }

  /** Moves the app's recovery and welcome cards onto Today (they stay hidden until the app shows them). */
  adoptNotices() {
    const box = this.el.querySelector('.av-today-notices');
    for (const id of NOTICES) { const n = this.doc.getElementById(id); if (n && n.parentNode !== box) box.appendChild(n); }
    if (this.win.__APEX_DEMO_MODE__) {
      const text = this.doc.getElementById('firstRunText'), setup = this.doc.getElementById('btnSetupProfile');
      if (text) text.textContent = 'You are looking at made-up rides. Your own data is separate and untouched.';
      if (setup) setup.hidden = true;
    }
  }

  render() {
    const app = this.app;
    this.adoptNotices();
    this.renderChip();
    if (!app) { this.shell.whenApp(() => this.render()); return; }
    this.renderReadiness(app);
    this.renderPlan(app);
    this.renderWeek(app);
    this.renderSync().catch((e) => console.error(e));
  }

  renderChip() {
    const s = deviceSummary(this.doc);
    const trainer = this.doc.getElementById('hwTrainerStatusBadge');
    const text = s.attention ? 'A device needs attention' : s.connected ? `${s.connected} device${s.connected === 1 ? '' : 's'} connected` : 'Connect your trainer';
    this.chip.innerHTML = `<span class="av-dot" data-on="${s.connected ? (s.attention ? 'warn' : 'on') : 'off'}"></span><span>${esc(text)}</span>${icon('i-bluetooth')}`;
    this.chip.setAttribute('aria-label', `Devices: ${s.connected} connected. Trainer ${trainer?.dataset.state === 'connected' ? 'connected' : 'not connected'}`);
  }

  renderReadiness(app) {
    const el = this.el.querySelector('.av-ready');
    const r = app.healthReadiness ? app.healthReadiness() : null;
    el.hidden = !r || r.level === 'none';
    if (el.hidden) return;
    const label = app.readinessText ? app.readinessText(r) : r.label;
    const mark = { green: 'i-check', amber: 'i-activity', red: 'i-moon' }[r.level] || 'i-heart';
    const figures = this.recoveryFigures(app, r);
    el.innerHTML = `<button type="button" class="av-ready-row" data-level="${esc(r.level)}"><span class="av-ready-dot">${icon(mark)}</span>
      <span class="av-ready-text"><span class="eyebrow">Readiness</span><b>${esc(label)}</b><small>${esc(r.advice || (r.reasons || []).join(' · '))}</small></span>${icon('i-right')}</button>
      ${figures.length ? `<dl class="av-ready-figures">${figures.map((f) => `<div><dt>${esc(f.label)}</dt><dd class="num">${esc(f.value)}<small>${esc(f.unit)}</small></dd><dd class="av-ready-sub num">${esc(f.sub)}</dd></div>`).join('')}</dl>` : ''}`;
    el.querySelector('button').addEventListener('click', () => app.showReadinessDetail && app.showReadinessDetail());
  }

  /** Sleep, HRV and resting HR of the day the readiness is about, each next to the rider's own normal. */
  recoveryFigures(app, r) {
    const day = (app.healthDays || []).find((d) => d.day === r.day);
    if (!day || r.level === 'stale') return [];
    const H = this.win.VeloHealth;
    const out = [];
    if (day.sleepH) out.push({ label: 'Sleep', value: H ? H.fmtH(day.sleepH) : day.sleepH.toFixed(1), unit: ' h', sub: r.sleep && r.sleep.avg && H ? `usually ${H.fmtH(r.sleep.avg)}` : '' });
    if (day.hrv) out.push({ label: 'HRV', value: String(Math.round(day.hrv)), unit: ' ms', sub: r.hrv ? `normal ${r.hrv.normalLow}–${r.hrv.normalHigh}` : '' });
    if (day.rhr) out.push({ label: 'Resting HR', value: String(Math.round(day.rhr)), unit: ' bpm', sub: r.rhr ? `usually ${r.rhr.base}` : '' });
    return out;
  }

  /** Today's session from the plan when there is one, else the loaded workout. */
  plannedToday(app) {
    const bp = app.blockPlanner;
    const P = this.win.VeloBlockPlanner;
    if (!bp || !bp.block || !P) return null;
    return (bp.sessionsByDate().get(P.today()) || []).find((x) => x.status === 'planned') || null;
  }

  renderPlan(app) {
    const el = this.el.querySelector('.av-plan');
    const planned = this.plannedToday(app);
    const w = app.currentWorkout || { title: '', intervals: [] };
    const loadedIsPlanned = planned && (w.blockSessionId === planned.id || w.title === planned.title);
    const riding = app.isPlaying || app.totalElapsedSeconds > 0;
    const title = planned && !loadedIsPlanned && !riding ? planned.title : w.title;
    const eyebrow = riding ? 'Ride in progress' : planned ? 'Planned today' : 'Ready to ride';
    const meta = planned && !loadedIsPlanned && !riding ? `${planned.durationMin} min · from your plan`
      : `${this.text('hudWorkoutDuration')}${loadedIsPlanned ? ' · from your plan' : title?.includes(' - ') ? ' · ' + title.split(' - ')[0] : ''}`;
    const total = w.intervals.reduce((a, iv) => a + (Number(iv.duration) || 0), 0) || 1;
    const M = this.win.VeloMetrics;
    const bars = (planned && !loadedIsPlanned && !riding) ? '' : w.intervals.slice(0, 80).map((iv) => {
      const z = M ? M.zoneForPct(iv.pctFtp) : null;
      return `<i style="flex:${(Number(iv.duration) || 0) / total};height:${Math.max(12, Math.min(100, iv.pctFtp / 1.3))}%;background:${z ? z.color : 'var(--cyan)'}"></i>`;
    }).join('');
    el.innerHTML = `<span class="eyebrow">${esc(eyebrow)}</span>
      <h3 class="av-plan-title" title="${esc(title)}">${esc(workoutName(title))}</h3>
      <p class="av-note">${esc(meta)}</p>
      ${bars ? `<div class="av-profile" aria-hidden="true">${bars}</div>` : ''}
      <div class="av-plan-devices"></div>
      <button type="button" class="btn btn-start av-big" id="avStartRide">${icon('i-play')}${riding ? 'Return to ride' : 'Start ride'}</button>
      <div class="btn-row av-plan-more">
        <button type="button" class="btn btn-ghost btn-grow" id="avChangeWorkout">Change workout</button>
        <button type="button" class="btn btn-ghost btn-grow" id="avFreeRide">Free ride</button>
      </div>`;
    el.querySelector('.av-plan-devices').appendChild(this.chip);
    el.querySelector('#avStartRide').addEventListener('click', () => this.start());
    el.querySelector('#avChangeWorkout').addEventListener('click', () => this.shell.go('train/workouts'));
    el.querySelector('#avFreeRide').addEventListener('click', () => this.freeRide());
    el.querySelector('#avFreeRide').disabled = el.querySelector('#avChangeWorkout').disabled = riding;
  }

  text(id) { const n = this.doc.getElementById(id); return n ? n.textContent.trim() : ''; }

  /** Start ride, from here, the widget or the icon's shortcut: today's planned session, or the loaded workout. */
  start() {
    const app = this.app;
    if (!app) return;
    const riding = app.isPlaying || app.totalElapsedSeconds > 0;
    const planned = this.plannedToday(app), w = app.currentWorkout || {};
    if (!riding && planned && w.blockSessionId !== planned.id && w.title !== planned.title && app.loadBlockSession) app.loadBlockSession(planned.id);
    this.startRide();
  }

  /** Opens the ride screen and starts (or arms) the loaded workout; a ride in progress is only reopened. */
  startRide() {
    const app = this.app;
    this.shell.go('ride/live');
    if (app && !app.isPlaying && !(app.totalElapsedSeconds > 0)) this.doc.getElementById('btnPlayPause')?.click();
  }

  freeRide() {
    const app = this.app;
    if (!app) return;
    app.loadWorkoutObjectIntoCockpit(FREE_RIDE);
    if (!app.currentWorkout || app.currentWorkout.id !== FREE_RIDE.id) return;
    if (app.ergModeEnabled && app.toggleErgMode) { app.toggleErgMode(); ergBackAfterFreeRide(app); }
    this.startRide();
  }

  /** The week, one column a day with the sports done, then the latest activities whatever their sport. */
  renderWeek(app) {
    const all = (app.completedWorkouts || []).slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
    const days = weekDays(all);
    const week = days.flatMap((d) => d.activities);
    const secs = week.reduce((a, r) => a + (Number(r.duration) || 0), 0);
    const planned = this.plannedDays(app);
    const summary = week.length ? `${countSports(week)} · ${durationText(secs)}` : 'Nothing yet';
    const el = this.el.querySelector('.av-week');
    el.setAttribute('aria-label', `This week: ${summary}. Open the plan`);
    el.innerHTML = `<span class="av-week-head"><b>This week</b><small class="num">${esc(summary)}</small>${icon('i-right')}</span>
      <span class="av-week-days" aria-hidden="true">${days.map((d) => {
        const sports = [...new Set(d.activities.map(sportKey))];
        const first = sports[0];
        return `<span class="av-week-day${d.today ? ' today' : ''}"><small>${d.date.toLocaleDateString('en-GB', { weekday: 'narrow' })}</small>${first
          ? `<i class="done" style="--sport:${SPORTS[first].color}">${icon(SPORTS[first].icon)}</i>`
          : `<i class="${planned.has(d.date.toDateString()) ? 'planned' : ''} num">${d.date.getDate()}</i>`}
          <span class="av-week-more">${sports.slice(1).map((k) => `<u style="--sport:${SPORTS[k].color}"></u>`).join('')}</span></span>`;
      }).join('')}</span>`;
    el.onclick = () => this.shell.go('train/plan');

    const list = this.el.querySelector('.av-recent');
    const latest = all.slice(0, 3);
    list.hidden = !latest.length;
    list.innerHTML = '';
    latest.forEach((r, i) => {
      const row = this.shell.row({ title: workoutName(r.title || 'Ride'), sub: [dayText(r.date), ...activityFacts(r)].join(' · '), id: i ? '' : 'avLastRide', onClick: () => this.shell.go('history/' + encodeURIComponent(r.id)) });
      row.insertAdjacentHTML('afterbegin', sportTile(r));
      list.appendChild(row);
    });
  }

  /** Days of this week with an open session of the training plan, as Date.toDateString() keys. */
  plannedDays(app) {
    const bp = app.blockPlanner;
    if (!bp || !bp.block || !bp.sessionsByDate) return new Set();
    return new Set([...bp.sessionsByDate()].filter(([, list]) => list.some((s) => s.status === 'planned')).map(([day]) => new Date(day + 'T12:00:00').toDateString()));
  }

  /** The home server in one line: when it last synced, or that it could not be reached. A tap syncs now. */
  async renderSync() {
    const el = this.el.querySelector('.av-sync-line');
    const st = this.sync ? await this.sync.status().catch(() => null) : null;
    el.hidden = !st;
    if (!st) return;
    const last = st.lastAt ? agoText(st.lastAt) : '';
    const text = !st.configured ? 'Connect your home server' : st.syncing ? 'Syncing with your home server…'
      : st.lastError ? `Home server not reached${last ? ` · last synced ${last}` : ''}` : last ? `Home server synced ${last}` : 'Home server ready to sync';
    el.dataset.state = !st.configured ? 'off' : st.syncing ? 'busy' : st.lastError ? 'error' : 'ok';
    el.innerHTML = `<button type="button" id="avSyncNow"${st.syncing ? ' disabled' : ''}>${icon('i-av-server')}<span>${esc(text)}</span>${st.configured ? icon('i-refresh') : icon('i-right')}</button>`;
    el.querySelector('button').setAttribute('aria-label', st.configured ? `${text}. Sync now` : text);
    el.querySelector('button').addEventListener('click', () => {
      if (!st.configured) { this.shell.go('you/connections/sync'); return; }
      this.sync.sync({ reason: 'manual', announce: true }).catch((e) => console.error(e));
    });
  }

  // ------------------------------------------------------------------------------------------- devices --

  /** The devices sheet: one row per saved device with its state and Connect; tap a row for its details. */
  openDevices() {
    const list = this.doc.createElement('div');
    list.className = 'av-devices';
    list.id = 'avDevicesSheet';
    const render = () => {
      const app = this.app;
      if (app && app.renderDevicesPanel && !this._rendering) { this._rendering = true; try { app.renderDevicesPanel(); } finally { this._rendering = false; } }
      list.innerHTML = '<div class="card av-list"></div>';
      const box = list.firstChild;
      let any = false;
      for (const k of KINDS) {
        const card = this.doc.getElementById(`deviceCard-${k.kind}`);
        const badge = this.doc.getElementById(k.status);
        if (!badge || (card && card.hidden)) continue;
        any = true;
        const btn = this.doc.getElementById(k.button);
        const name = this.text(`deviceName-${k.kind}`) || k.label;
        const state = badge.dataset.state;
        let end;
        if (state === 'connected') { end = this.doc.createElement('span'); end.className = 'chip chip-lime'; end.textContent = 'On'; }
        else if (btn) {
          end = this.doc.createElement('button');
          end.type = 'button';
          end.className = 'btn btn-sm';
          end.textContent = /pair/i.test(btn.textContent) ? 'Pair' : /retry/i.test(btn.textContent) ? 'Retry' : 'Connect';
          end.disabled = btn.disabled;
          end.dataset.avConnect = k.kind;
          end.addEventListener('click', (e) => { e.stopPropagation(); btn.click(); setTimeout(render, 300); });
        }
        const row = this.shell.row({ icon: k.icon, title: name, sub: badge.textContent.trim(), end, onClick: () => this.openDeviceDetails() });
        row.dataset.avDevice = k.kind;
        box.appendChild(row);
      }
      if (!any) box.innerHTML = '<p class="av-note av-empty">No devices yet. Pair your trainer, power meter or heart-rate strap.</p>';
      const all = this.doc.getElementById('btnConnectSavedDevices');
      const actions = this.doc.createElement('div');
      actions.className = 'av-device-actions';
      actions.innerHTML = `${all && !all.disabled ? '<button type="button" class="btn btn-grow" id="avConnectAll">Connect saved devices</button>' : ''}
        <button type="button" class="btn btn-primary av-big" id="avPairDevice">${icon('i-plus')}Pair a new device</button>
        <p class="av-note">Open a device to calibrate it or change its settings.</p>`;
      list.appendChild(actions);
      const ca = actions.querySelector('#avConnectAll');
      if (ca) ca.addEventListener('click', () => { all.click(); setTimeout(render, 300); });
      actions.querySelector('#avPairDevice').addEventListener('click', () => this.openDeviceDetails(true));
    };
    render();
    const timer = this.win.setInterval(render, 1000);
    this.shell.openSheet(list, { title: 'Devices', onClose: () => { this.win.clearInterval(timer); this.renderChip(); } });
  }

  /** The app's full Devices panel (details, calibration, PowerMatch, fan, pairing). */
  openDeviceDetails(pair = false) {
    this.shell.closeSheet();
    const app = this.app;
    if (!app) return;
    app.openHardwareLab();
    if (pair) { const add = this.doc.getElementById('deviceAddSection'); if (add) { add.open = true; add.scrollIntoView({ block: 'start' }); } }
  }
}

/**
 * The Ride tab: Today, the ride screen and its sheets. When the app ends a ride (End, or the workout finishing),
 * the ride screen gives way to Today under the app's ride summary.
 */
export function installRideTab({ shell, win = window, sync = null }) {
  const today = new TodayScreen({ shell, win, sync });
  const ride = new RideView({ shell, win });
  ride.today = today;
  win.addEventListener('DOMContentLoaded', () => {
    /* global VeloApp */
    const App_ = typeof VeloApp !== 'undefined' ? VeloApp : win.VeloApp;
    const P = App_ && App_.prototype;
    if (!P || !P.finishWorkout || P.finishWorkout.__avShell) return;
    const finish = P.finishWorkout;
    P.finishWorkout = function (...args) {
      const before = new Set((this.completedWorkouts || []).map((r) => r.id));
      const r = finish.apply(this, args);
      const cur = shell.current && shell.current.route;
      if (this.isWorkoutCompleted && cur === 'ride/live') {
        // The phone's own summary (mock-up h) instead of the desktop's deep-dive dialog.
        const saved = (this.completedWorkouts || []).find((x) => !before.has(x.id));
        if (saved) {
          ride._finished = { id: saved.id, natural: !!args[0] }; // isNaturalEnd: the summary says "completed & autosaved"
          if (this.closeModal) this.closeModal('rideSummaryModal');
          shell.go('ride/summary/' + encodeURIComponent(saved.id), { replace: true });
        }
        else shell.go('ride', { replace: true });
      }
      return r;
    };
    P.finishWorkout.__avShell = true;
  });
  return { today, ride };
}
