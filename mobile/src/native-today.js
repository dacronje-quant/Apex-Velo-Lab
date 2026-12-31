/**
 * First tab ("Today", docs/ANDROID-UX.md 2.1): recovery, the planned or loaded workout with Start ride, Change
 * workout and Free ride, the week and the latest activities of every sport, and the home server's sync state.
 * Plus the devices sheet. Everything reads the app's own state and presses the app's own buttons; the ride screen
 * itself is native-ride-view.js.
 */

import { RideView } from './native-ride-view.js';
import { workoutName, durationText, stageProfile } from './native-ui.js';
import { SPORTS, sportKey, sportTile, activityFacts, mainFigure, figureHtml, countSports, weekDays, agoText, dayText } from './native-sport.js';
import { planSport } from './native-training.js';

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
    this.el.innerHTML = `<div class="av-ready"></div>
      <div class="av-today-notices"></div>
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
    for (const id of this.shell.companion ? NOTICES.filter((n) => n !== 'interruptedRideRecovery') : NOTICES) { const n = this.doc.getElementById(id); if (n && n.parentNode !== box) box.appendChild(n); }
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

  /**
   * The top of the landscape: the readiness verdict in the sky, the sun as high as that verdict, and last night's
   * figures under the ridge. The 0-100 score only moves the sun within its verdict: a number here could read 83 beside
   * "Go easier"; the readiness page explains both. Without recovery data it says hello and sums up the week.
   */
  renderReadiness(app) {
    const el = this.el.querySelector('.av-ready');
    const r = app.healthReadiness ? app.healthReadiness() : null;
    if (!r || r.level === 'none') {
      const hour = new Date().getHours(), name = String((app.activeProfile && app.activeProfile.name) || '').trim().split(/\s+/)[0];
      const week = weekDays(app.completedWorkouts || []).flatMap((d) => d.activities);
      el.innerHTML = `<div class="av-ready-row" data-av-hero="70" data-level="none"><span class="av-ready-text"><b>${hour < 5 || hour >= 18 ? 'Good evening' : hour < 12 ? 'Good morning' : 'Good afternoon'}</b>
        <small>${esc(week.length ? `${countSports(week)} so far this week.` : name && !/^(rider|demo)$/i.test(name) ? `Your road starts here, ${name}.` : 'Your road starts here.')}</small></span><span class="av-sun" data-av-sun style="--up:.7" aria-hidden="true"></span></div>`;
      return;
    }
    // Without last night's data the verdict is yesterday's: said above it, so the verdict itself stays short.
    const label = r.stale || !app.readinessText ? r.label : app.readinessText(r);
    const scored = this.win.VeloWellness && this.win.VeloWellness.readinessScore ? this.win.VeloWellness.readinessScore(r) : null;
    const [low, high, mark] = { green: [.72, 1, 'i-check'], amber: [.36, .6, 'i-activity'], red: [0, .2, 'i-moon'] }[r.level] || [.6, .6, ''];
    const up = low + (high - low) * (scored ? scored.score / 100 : .5);
    const figures = this.recoveryFigures(app, r);
    el.innerHTML = `<button type="button" class="av-ready-row" data-av-hero="70" data-level="${esc(r.level)}">
      <span class="av-ready-text"><span class="eyebrow">Readiness${r.stale ? ' yesterday' : ''}</span><b${label.length > 14 ? ' class="long"' : ''}>${esc(label)}</b><small>${esc(r.advice || (r.reasons || []).join(' · '))}</small></span>
      <span class="av-sun" data-av-sun style="--up:${up.toFixed(2)}" aria-hidden="true">${mark ? icon(mark) : ''}</span></button>
      ${figures.length ? `<dl class="av-ready-figures">${figures.map((f) => `<div${f.state ? ` data-state="${f.state}"` : ''}><dt>${esc(f.label)}</dt><dd class="num">${esc(f.value || '–')}<small>${esc(f.unit)}</small></dd>${f.word ? `<dd class="av-ready-state">${esc(f.word)}</dd>` : ''}<dd class="av-ready-sub num">${esc(f.sub)}</dd></div>`).join('')}</dl>` : ''}
      ${figures.length && r.stale ? '<p class="av-ready-when">These are yesterday’s figures. Last night’s have not arrived yet.</p>' : ''}`;
    el.querySelector('button').addEventListener('click', () => app.showReadinessDetail && app.showReadinessDetail());
  }

  /**
   * Sleep, HRV and resting HR of the day the readiness is about: each with the rider's own normal range and where it
   * stands (state: ok, warn or bad on the side that matters to readiness, other on the harmless side). One that usually
   * comes but is missing keeps its place, without a value.
   */
  recoveryFigures(app, r) {
    const days = app.healthDays || [], day = days.find((d) => d.day === r.day);
    if (!day || r.level === 'stale') return [];
    const H = this.win.VeloHealth, flags = (H && H.dayFlags && H.dayFlags(days, r.day)) || {};
    const recent = days.filter((d) => d.day < r.day).slice(-14), whole = (v) => String(Math.round(v)), hours = (v) => (H ? H.fmtH(v) : v.toFixed(1));
    const figure = (label, field, unit, text, normal, flag, worse, words) => {
      const v = day[field];
      if (!v) return recent.some((d) => d[field]) ? { label, value: '', unit: '', sub: r.stale ? 'no data' : 'no data yet' } : null;
      const f = { label, value: text(v), unit, sub: '' };
      if (!normal || !normal.normalHigh) return f;
      const at = field === 'sleepH' ? v : Math.round(v), side = at < normal.normalLow ? 0 : at > normal.normalHigh ? 1 : -1;
      return { ...f, word: side < 0 ? 'In range' : words[side], state: side < 0 ? 'ok' : side !== worse ? 'other' : flag === 'bad' ? 'bad' : 'warn', sub: `normal ${text(normal.normalLow)}–${text(normal.normalHigh)}` };
    };
    return [
      figure('Sleep', 'sleepH', ' h', hours, r.sleep, flags.sleep, 0, ['Short', 'Long']),
      figure('HRV', 'hrv', ' ms', whole, r.hrv, flags.hrv, 0, ['Low', 'High']),
      figure('Resting HR', 'rhr', ' bpm', whole, r.rhr, flags.rhr, 1, ['Low', 'High'])
    ].filter(Boolean);
  }

  /** My Training (native-training.js) while its plan runs, else null. */
  get mine() { const t = this.win.ApexNative && this.win.ApexNative.training; return t && t.on ? t : null; }

  /** Today's ride of My Training as it stands after the check-in, or null. */
  myRide() { const day = this.mine ? this.mine.today() : null; return (day && day.open.find((o) => o.s.sport === 'ride' && !o.rest)) || null; }

  /** Today's session from the plan when there is one, else the loaded workout. */
  plannedToday(app) {
    const bp = app.blockPlanner;
    const P = this.win.VeloBlockPlanner;
    if (!bp || !bp.block || !P) return null;
    return (bp.sessionsByDate().get(P.today()) || []).find((x) => x.status === 'planned') || null;
  }

  renderPlan(app) {
    const el = this.el.querySelector('.av-plan');
    if (this.shell.companion) { if (this.mine) this.renderMyDay(el); else this.renderPlannedDay(el, this.plannedToday(app)); return; }
    const busy = app.isPlaying || app.totalElapsedSeconds > 0;
    // A workout the rider loaded themselves is what Start ride starts, so it is shown before the plan's session.
    const loaded = !!app._cockpitLoadedWorkout;
    if (this.mine && !busy && !loaded) { this.renderMyDay(el); return; }
    const planned = this.plannedToday(app);
    const w = app.currentWorkout || { title: '', intervals: [] };
    const loadedIsPlanned = planned && (w.blockSessionId === planned.id || w.title === planned.title);
    const riding = app.isPlaying || app.totalElapsedSeconds > 0;
    const showPlanned = !!(planned && !loadedIsPlanned && !riding && !loaded);
    const title = showPlanned ? planned.title : w.title;
    const eyebrow = riding ? 'Ride in progress' : (showPlanned || loadedIsPlanned) ? 'Planned today' : 'Ready to ride';
    const meta = showPlanned ? `${planned.durationMin} min · from your plan`
      : `${this.text('hudWorkoutDuration')}${loadedIsPlanned ? ' · from your plan' : title?.includes(' - ') ? ' · ' + title.split(' - ')[0] : ''}`;
    const stage = showPlanned ? '' : stageProfile(w.intervals, this.win.VeloMetrics);
    el.innerHTML = `<div class="av-plan-devices"><span class="eyebrow">${esc(eyebrow)}</span></div>
      <h3 class="av-plan-title" title="${esc(title)}">${esc(workoutName(title))}</h3>
      <p class="av-note">${esc(meta)}</p>
      ${stage}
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

  /** The card in the iPhone app without My Training: the plan's session of today, or the way to one. */
  renderPlannedDay(el, planned) {
    el.innerHTML = `<div class="av-plan-devices"><span class="eyebrow">${planned ? 'Planned today' : 'Today'}</span></div>
      <h3 class="av-plan-title">${esc(planned ? workoutName(planned.title) : 'Nothing planned')}</h3>
      <p class="av-note">${planned ? `${esc(planned.durationMin)} min · from your plan` : 'The coach can suggest a session from your training and recovery.'}</p>
      <button type="button" class="btn btn-primary av-big" id="avOpenPlan">${planned ? 'Open plan' : 'Ask the coach'}</button>
      <div class="btn-row av-plan-more"><button type="button" class="btn btn-ghost btn-grow" id="avChangeWorkout">Browse workouts</button></div>`;
    el.querySelector('#avOpenPlan').addEventListener('click', () => this.shell.go(planned ? 'train/plan' : 'train/coach'));
    el.querySelector('#avChangeWorkout').addEventListener('click', () => this.shell.go('train/workouts'));
  }

  /** The card while My Training runs: today's first session (a ride starts here, the others open), or the rest day. */
  renderMyDay(el) {
    const T = this.mine, now = T.now(), day = T.today(now), first = day.open.find((o) => !o.rest) || day.open[0], ride = first && first.s.sport === 'ride' && !first.rest;
    const others = day.open.filter((o) => o !== first), later = !ride && others.some((o) => o.s.sport === 'ride' && !o.rest); // a planned ride after the lift
    let title, note, body = '', flag = '';
    if (first) {
      const eased = first.d.action !== 'keep' && !first.rest;
      title = first.rest ? first.d.title : first.x.title;
      note = first.rest ? first.d.reasons.join(' ') : `about ${T.Year.hm(first.x.min)} · ${T.short(first.x, now)}`;
      flag = eased ? '<span class="av-tr-flag">Eased</span>' : '';
      if (ride) body = stageProfile(T.rideSteps(first.s, first.x), this.win.VeloMetrics);
      else if (!first.rest && first.s.sport === 'lift') body = T.liftBrief(first, now, eased);
      else if (!first.rest && first.x.year) body = `<div class="av-tr-run"><b class="num">${T.Year.n1(first.x.km)}<small>km</small></b><span>slow enough to talk</span></div>`;
      else if (!first.rest && !first.x.walk) body = T.stairs(T.T.runProgress(now.state, now.env.activities, now.env.today));
    } else {
      title = day.done.length ? 'Done for today' : T.waits(now) ? 'Today is yours' : 'Rest day';
      note = T.waits(now) ? `${T.T.year(now.state).title} starts on ${T.day(T.T.year(now.state).start)}.` : day.next ? `Next: ${workoutName(day.next.title)} on ${new Date(day.next.date + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'long' })}.` : 'Recovery is part of the plan.';
    }
    const pc = this.shell.companion;
    el.innerHTML = `<div class="av-plan-devices"><span class="eyebrow">Today in My Training</span>${flag}</div>
      <h3 class="av-plan-title${title.length > 17 ? ' long' : ''}">${esc(workoutName(title))}</h3><p class="av-note">${esc(note)}</p>${body}
      ${others.map((o) => `<p class="av-day-also">${icon(planSport(o.s).icon)}<span>Also today: ${esc(workoutName(o.rest ? o.d.title : o.x.title))}</span></p>`).join('')}
      ${ride && !pc ? `<button type="button" class="btn btn-start av-big" id="avStartRide">${icon('i-play')}Start ride</button>` : `<button type="button" class="btn ${first && !first.rest ? 'btn-primary ' : ''}av-big" id="avOpenSession">${first && !first.rest ? 'Open session' : 'Open My Training'}</button>`}
      ${pc ? '<div class="btn-row av-plan-more"><button type="button" class="btn btn-ghost btn-grow" id="avChangeWorkout">Browse workouts</button></div>' : `<div class="btn-row av-plan-more"><button type="button" class="btn btn-ghost btn-grow" id="${ride ? 'avOpenSession' : later ? 'avStartRide' : 'avChangeWorkout'}">${ride ? 'Open session' : later ? `${icon('i-play')}Start ride` : 'Ride instead'}</button>
        <button type="button" class="btn btn-ghost btn-grow" id="avFreeRide">Free ride</button></div>`}`;
    if (ride && !pc) el.querySelector('.av-plan-devices').appendChild(this.chip);
    const on = (id, fn) => { const b = el.querySelector(id); if (b) b.addEventListener('click', fn); };
    on('#avStartRide', () => this.start());
    on('#avOpenSession', () => T.open());
    on('#avChangeWorkout', () => this.shell.go('train/workouts'));
    on('#avFreeRide', () => this.freeRide());
  }

  text(id) { const n = this.doc.getElementById(id); return n ? n.textContent.trim() : ''; }

  /** Start ride, from here, the widget or the icon's shortcut: the workout the rider loaded, else today's planned session. */
  start() {
    const app = this.app;
    if (!app) return;
    const riding = app.isPlaying || app.totalElapsedSeconds > 0;
    const mine = this.myRide(), planned = this.mine ? null : this.plannedToday(app), w = app.currentWorkout || {};
    const keep = riding || app._cockpitLoadedWorkout;
    if (!keep && mine) app.loadTrainingRide(mine.s.id);
    else if (!keep && planned && w.blockSessionId !== planned.id && w.title !== planned.title && app.loadBlockSession) app.loadBlockSession(planned.id);
    this.startRide();
  }

  /** Opens the ride screen and starts (or arms) the loaded workout; a ride in progress is only reopened. */
  startRide() {
    const app = this.app;
    if (this.shell.companion) return;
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
    const minutes = (r) => (Number(r.duration) || 0) / 60;
    const most = Math.max(60, ...days.map((d) => d.activities.reduce((a, r) => a + minutes(r), 0)), ...[...planned.values()].map((list) => list.reduce((a, s) => a + s.min, 0)));
    const tall = (min) => `${Math.max(30, Math.round(min / most * 84))}px`;
    el.innerHTML = `<span class="av-week-head"><b>This week</b><small class="num">${esc(week.length ? durationText(secs) : 'Nothing yet')}</small>${icon('i-right')}</span>
      <span class="av-week-days" aria-hidden="true">${days.map((d) => {
        const todo = planned.get(d.date.toDateString());
        const blocks = d.activities.slice().reverse().map((r) => { const s = SPORTS[sportKey(r)]; return `<i style="--sport:${s.color};height:${tall(minutes(r))}">${icon(s.icon)}</i>`; }).join('');
        const ahead = (todo || []).map((s) => `<i class="planned" style="${s.sport ? `--av-accent:${s.sport.color};` : ''}height:${tall(s.min)}">${s.sport ? icon(s.sport.icon) : ''}</i>`).join('');
        return `<span class="av-week-day${d.today ? ' today' : ''}"><span class="av-week-bars">${this.mine ? ahead + blocks || '<i class="none"></i>' : blocks || ahead || '<i class="none"></i>'}</span>
          <small>${d.date.toLocaleDateString('en-GB', { weekday: 'narrow' })}</small></span>`;
      }).join('')}</span>`;
    el.onclick = () => this.shell.go('train/plan');

    const list = this.el.querySelector('.av-recent');
    const latest = all.slice(0, 3);
    list.hidden = !latest.length;
    list.innerHTML = '';
    latest.forEach((r, i) => {
      const main = mainFigure(r);
      const row = this.shell.row({ title: workoutName(r.title || 'Ride'), sub: [dayText(r.date), ...activityFacts(r).filter((f) => f !== (main && main.text))].join(' · '), id: i ? '' : 'avLastRide', onClick: () => this.shell.go('history/' + encodeURIComponent(r.id)) });
      row.insertAdjacentHTML('afterbegin', sportTile(r));
      if (main) row.querySelector('.av-row-chevron').outerHTML = figureHtml(main);
      list.appendChild(row);
    });
  }

  /** The open sessions of the plan by day, Map(Date.toDateString() -> [{ min, sport }]); a cycling plan has no sport to name. */
  plannedDays(app) {
    if (this.mine) return new Map([...this.mine.byDay()].map(([day, list]) => [new Date(day + 'T12:00:00').toDateString(), list.filter((s) => s.status === 'planned').map((s) => ({ min: s.min, sport: planSport(s) }))]));
    const bp = app.blockPlanner;
    if (!bp || !bp.block || !bp.sessionsByDate) return new Map();
    return new Map([...bp.sessionsByDate()].filter(([, list]) => list.some((s) => s.status === 'planned'))
      .map(([day, list]) => [new Date(day + 'T12:00:00').toDateString(), [{ min: list.reduce((a, s) => a + (s.status === 'planned' ? Number(s.durationMin) || 45 : 0), 0), sport: null }]]));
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
  // The app calls this when recovery data, an activity or another device's change came in, and when it is back on
  // screen (perhaps on a new day): an open Today shows it then, not at the next visit.
  win.addEventListener('DOMContentLoaded', () => {
    /* global VeloApp */
    const P = (typeof VeloApp !== 'undefined' ? VeloApp : win.VeloApp)?.prototype, refresh = P && P.refreshTraining;
    if (!refresh) return;
    P.refreshTraining = function (...args) {
      const r = refresh.apply(this, args);
      if (shell.current && shell.current.route === 'ride') today.render();
      return r;
    };
  });
  if (shell.companion) return { today, ride: null }; // riding stays on the PC
  const ride = new RideView({ shell, win });
  ride.today = today;
  win.addEventListener('DOMContentLoaded', () => {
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
