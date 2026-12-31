/**
 * Train tab (docs/ANDROID-UX.md 2.1, workstream U2): the AI Coach chat is the tab's home; the library and the plan
 * are one tap away in the top bar.
 *
 *  train/coach     home: the app's AI Coach chat (js/app-coach-chat.js) - questions about the rider's training,
 *                  workouts and training plans in one conversation - under a one-line Today (today's planned session
 *                  with Ride, today's coach workout with Load, or Workout for today). train/ask (the old Ask page) opens it too
 *  train/plan      Plan: the week strip and the selected day's session (Start ride, Change workout), the plan from the
 *                  coach view (the block, its weeks, suggested changes, re-plan) and what the coach reads; train/block
 *                  (the earlier plan page) opens it
 *  train/calendar  the app's Calendar view (week, month, year, all time; the recovery strip)
 *  train/workouts  Workouts: a short library list with filter chips and search; a workout opens a sheet (Ride it,
 *                  Fine-tune, Delete)
 *  train/builder   the app's custom interval table (fine-tune the loaded workout, add steps, save as preset)
 *
 * Everything reads the app's own state and calls its own methods; the existing nodes are moved in (ids and
 * bindings intact), never copied. Starting a workout opens the Ride tab's ride screen (rideTab.today.startRide);
 * Load into cockpit on a workout the coach built in the chat loads it onto the Ride screen ready to start.
 */

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (id) => `<svg class="ic" aria-hidden="true"><use href="#${id}"/></svg>`;
import { workoutName, durationText, bigTime, labelIntervalFields } from './native-ui.js';
import { SPORTS, sportKey, activityFacts, countSports } from './native-sport.js';
import { planSport } from './native-training.js';


/** Library filters: the desktop's categories, in the phone's words. */
export const FILTERS = [
  { cat: 'all', label: 'All' }, { cat: 'endurance', label: 'Endurance' }, { cat: 'sweetspot', label: 'Sweet spot' },
  { cat: 'threshold', label: 'Threshold' }, { cat: 'vo2', label: 'VO2' }, { cat: 'hardstart', label: 'Hard-start' },
  { cat: 'custom', label: 'Saved' }, { cat: 'assessment', label: 'Tests' }
];
/** The zone colour of a category's dot (a typical % FTP of its work). */
const CAT_PCT = { recovery: 50, endurance: 68, sweetspot: 90, threshold: 100, vo2: 115, assessment: 125 };
const CATEGORY_NAMES = { recovery: 'Recovery', endurance: 'Endurance', sweetspot: 'Sweet spot', threshold: 'Threshold', vo2: 'VO₂ max', hardstart: 'Hard-start', assessment: 'FTP test', custom: 'Saved workout', free: 'Free ride' };

/** A small, responsive profile built from the workout itself; does not need a canvas or hover. */
export function workoutProfile(intervals = [], zoneFor) {
  const steps = intervals.filter((iv) => Number(iv.duration) > 0);
  const total = steps.reduce((sum, iv) => sum + Number(iv.duration), 0) || 1;
  const ceiling = Math.max(130, ...steps.map((iv) => Number(iv.pctFtp) || 0));
  let x = 0;
  const blocks = steps.map((iv) => {
    const width = Number(iv.duration) / total * 320;
    const height = Math.max(5, Math.min(52, (Number(iv.pctFtp) || 0) / ceiling * 52));
    const color = zoneFor ? zoneFor(Number(iv.pctFtp) || 0)?.color : '#78caff';
    const rect = `<rect x="${x.toFixed(2)}" y="${(60-height).toFixed(2)}" width="${Math.max(.5,width-1.5).toFixed(2)}" height="${height.toFixed(2)}" rx="2" fill="${esc(color || '#78caff')}"/>`;
    x += width;
    return rect;
  }).join('');
  return `<svg class="av-workout-profile" viewBox="0 0 320 64" preserveAspectRatio="none" aria-hidden="true"><path d="M0 20H320M0 40H320M0 61H320" stroke="currentColor" stroke-width=".5" opacity=".3"/>${blocks}</svg>`;
}
/** Rows shown before "Show all", so the Workouts root fits on the screen. */
export const LIST_CAP = 4;

/** The app's own library filter (js/app.js renderWorkoutCatalog). */
export function filterWorkouts(library, cat = 'all', query = '', App_ = null) {
  const q = String(query || '').trim().toLowerCase();
  const hard = (w) => (App_ && App_.isHardStart ? App_.isHardStart(w) : /^(hardstart_|billat_)/.test(w.id || ''));
  const custom = (w) => (App_ && App_.isCustomWorkout ? App_.isCustomWorkout(w) : !!w.isCustom);
  return (library || []).filter((w) => {
    const okCat = cat === 'all' ? true : cat === 'hardstart' ? hard(w) : cat === 'custom' ? custom(w) : w.category === cat;
    return okCat && (!q || String(w.title || '').toLowerCase().includes(q) || String(w.desc || '').toLowerCase().includes(q));
  });
}

export const fmtMin = (m) => { m = Math.round(Number(m) || 0); return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${m} min`; };

/** Monday-first date keys (YYYY-MM-DD, local) of the week holding `d`. */
export function weekKeys(d = new Date()) {
  const mon = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  mon.setDate(mon.getDate() - ((mon.getDay() + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => {
    const x = new Date(mon); x.setDate(mon.getDate() + i);
    return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  });
}
const dayKeyOf = (date) => { const x = new Date(date); return Number.isNaN(x.getTime()) ? '' : weekKeys(x)[(x.getDay() + 6) % 7]; };
const dateOf = (key) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d); };

/** Moves an existing node into `into` and returns a function that puts it back where it was. */
function borrow(node, into) {
  if (!node || node.parentNode === into) return () => {};
  const marker = node.ownerDocument.createComment('av-train');
  if (node.parentNode) node.parentNode.insertBefore(marker, node);
  into.appendChild(node);
  return () => { if (marker.parentNode) { marker.parentNode.insertBefore(node, marker); marker.remove(); } };
}

export class TrainTab {
  constructor({ shell, rideTab = null, win = window }) {
    this.shell = shell; this.rideTab = rideTab; this.win = win; this.doc = win.document;
    this.cat = 'all'; this.query = ''; this.showAll = false; this.day = null; this.searching = true; this.maxMinutes = 0;
    this.planEl = this.page('av-train-plan');
    this.planEl.innerHTML = '<div class="av-plan-week"></div><div class="av-plan-my"></div><div class="av-plan-picks"></div><div class="av-plan-rail"></div>';
    this.pitch = 'Tell the coach your goal, like "8 weeks to raise my FTP, no rides on Friday". It builds the weeks, keeps the hard days apart and suggests changes when you miss one.';
    this.workoutsEl = this.page('av-train-workouts');
    this.builderEl = this.page('av-train-builder');
    this.todayEl = this.doc.createElement('div');
    this.todayEl.className = 'card av-today-line';
    this.todayEl.id = 'avToday';
    const redirect = (to) => () => this.win.setTimeout(() => shell.go(to, { replace: true }), 0);
    // The coach has its own tab; Train opens on the week.
    shell.registerPage('train/coach', { title: 'Coach', tab: 'coach', view: 'ai-coach', parent: null, mount: () => this.mountCoach() });
    // The old Ask page and the earlier plan page land on their new homes (saved links, the app's own switchTab('ask')).
    shell.registerPage('train/ask', { title: 'Coach', tab: 'coach', view: 'ai-coach', parent: null, mount: redirect('train/coach') });
    shell.registerPage('train/block', { title: 'Train', el: this.page('av-train-redirect'), parent: 'train/plan', mount: redirect('train/plan') });
    shell.registerPage('train/plan', {
      title: 'Train', el: this.planEl, parent: null,
      actions: () => shell.button({ icon: 'i-calendar', label: 'Calendar', id: 'avOpenCalendar', onClick: () => shell.go('train/calendar') }),
      mount: () => this.renderPlan(), unmount: () => { if (this._restoreSide) this._restoreSide(); this._restoreSide = null; }
    });
    shell.registerPage('train/workouts', { title: 'Workouts', el: this.workoutsEl, parent: 'train/plan', mount: () => this.renderWorkouts() });
    shell.registerPage('train/calendar', { title: 'Calendar', view: 'calendar', parent: 'train/plan' });
    shell.registerPage('train/builder', {
      title: 'Custom workout', el: this.builderEl, parent: 'train/workouts',
      mount: () => this.mountBuilder(), unmount: () => { if (this._restoreBuilder) this._restoreBuilder(); this._restoreBuilder = null; }
    });
    // The app's own tab switches (Calendar button on a block, the AI Coach link, "Discuss with the coach") land here.
    shell.mapView('ai-coach', 'train/coach');
    shell.mapView('calendar', 'train/calendar');
    shell.mapView('workouts', 'train/workouts');
    shell.mapView('ask', 'train/coach');
    shell.whenApp(() => {
      // "View full plan" in the chat (and the app's other plan links) open the phone's Plan page.
      this.app.onOpenTrainingPlan = () => { this.shell.go('train/plan'); return true; };
    });
    this.watchCoachRide();
  }

  get app() { return this.shell.getApp(); }
  /** My Training (native-training.js) while its plan runs, else null. */
  get mine() { const t = this.win.ApexNative && this.win.ApexNative.training; return t && t.on ? t : null; }
  get App() { return this.win.VeloApp || (typeof VeloApp !== 'undefined' ? VeloApp : null); /* global VeloApp */ }

  page(cls) {
    const el = this.doc.createElement('div');
    el.className = `av-page-body ${cls}`;
    return el;
  }

  /** A ride is under way: playing, or paused with time on the clock and not yet finished (a saved ride is not). */
  riding() { const app = this.app; return !!(app && (app.isPlaying || (app.totalElapsedSeconds > 0 && !app.isWorkoutCompleted))); }

  /** Loads a workout (`load(app)`; none: the loaded one) and opens the ride screen with it (the Ride tab's flow). */
  ride(load = null) {
    const app = this.app;
    if (!app) return;
    // A ride in progress is never replaced without a confirm (the app itself asks only after 10 s).
    if (load && this.riding() && !(app.totalElapsedSeconds > 10) && !this.win.confirm('Replace the current ride with this workout?')) return;
    const before = app.currentWorkout;
    if (load) load(app);
    // "Cancel" on the app's own question keeps the ride and nothing starts.
    if (load && app.currentWorkout === before) return;
    this.startRide();
  }

  startRide() {
    this.shell.closeSheet();
    if (this.rideTab && this.rideTab.today) this.rideTab.today.startRide();
    else this.shell.go('ride/live');
  }

  /** Loads a workout into the Ride tab (cockpit) without starting the ride. */
  loadIntoCockpit(load) {
    const app = this.app;
    if (!app || !load) return;
    if (this.riding() && !(app.totalElapsedSeconds > 10) && !this.win.confirm('Replace the current ride with this workout?')) return;
    const before = app.currentWorkout;
    load(app);
    if (app.currentWorkout !== before) {
      this.shell.closeSheet();
      app.showToast('Workout loaded - press START when ready.', 'success');
    }
  }

  // ------------------------------------------------------------------------------------------------ Plan --
  // The Train home: this week (Calendar in the top bar), the selected day, a few workouts to pick from, then the plan
  // from the coach view (the block, suggested changes, re-plan, or Plan my training) and what the coach reads.

  plan() {
    const app = this.app;
    const bp = app && app.blockPlanner;
    return bp && bp.block ? bp : null;
  }

  renderPlan() {
    const app = this.app;
    const el = this.planEl.querySelector('.av-plan-week');
    if (!app) { el.innerHTML = '<p class="av-note">Loading…</p>'; this.shell.whenApp(() => this.renderPlan()); return; }
    const pitch = this.doc.querySelector('#planWelcomeCard .empty-state p');
    if (pitch) pitch.textContent = this.pitch;
    const only = this.doc.querySelector('#planWelcomeCard .ai-coach-card-title span');
    if (only) only.textContent = 'Only cycling?'; // My Training above plans all three sports; this one is the coach's cycling plan
    if (!this._restoreSide) this._restoreSide = borrow(this.doc.getElementById('coachSide'), this.planEl.querySelector('.av-plan-rail'));
    this.foldNumbers();
    if (app.renderTrainingBlock) app.renderTrainingBlock();
    if (app.updateAiCoachTelemetry) app.updateAiCoachTelemetry();
    this.renderWeek();
    this.renderMine();
    this.renderPicks();
  }

  /** What the coach reads: readiness is in sight, its ten numbers (Progress has them too) are a tap away. */
  foldNumbers() {
    const card = this.planEl.querySelector('.coach-numbers');
    if (!card || card.querySelector('#avNumbers')) return;
    const b = this.doc.createElement('button');
    b.type = 'button'; b.id = 'avNumbers'; b.className = 'av-numbers';
    b.setAttribute('aria-controls', 'aiCoachInsights');
    const set = (open) => { card.classList.toggle('av-folded', !open); b.setAttribute('aria-expanded', String(open)); b.textContent = open ? 'Hide the numbers' : 'Show the numbers'; };
    b.addEventListener('click', () => set(card.classList.contains('av-folded')));
    set(false);
    card.appendChild(b);
  }

  /** The way into My Training: where its plan stands, or an invitation to make one. */
  renderMine() {
    const box = this.planEl.querySelector('.av-plan-my'), mine = this.mine, open = () => this.shell.go('train/my');
    box.className = `card av-plan-my${mine ? ' av-list' : ''}`;
    this.planEl.classList.toggle('av-has-plan', !!mine);
    box.innerHTML = '';
    if (mine) { box.appendChild(this.shell.row({ icon: 'i-target', title: 'My Training', sub: mine.status(), id: 'avMyTraining', onClick: open })); return; }
    box.innerHTML = `<span class="av-plan-trio" aria-hidden="true">${['strength', 'ride', 'run'].map((k) => `<span class="av-sport" style="--sport:${SPORTS[k].color}">${icon(SPORTS[k].icon)}</span>`).join('')}</span>
      <h3 class="av-plan-title">One plan for all three</h3><p class="av-note">Lifting, riding and running in one week that adjusts to your recovery and to what you really do.</p>
      <button type="button" class="btn btn-grow" id="avMyTraining">Make my plan</button>`;
    box.querySelector('#avMyTraining').addEventListener('click', open);
  }

  /** A few workouts of different kinds, to start from without opening the library; easy ones first on a day that asks for it. */
  renderPicks() {
    const app = this.app;
    const el = this.planEl.querySelector('.av-plan-picks');
    const M = this.win.VeloMetrics;
    let easy = false;
    try { easy = ['amber', 'red'].includes((app.healthReadiness ? app.healthReadiness() : {}).level); } catch (e) { /* recovery data is optional */ }
    const order = easy ? ['endurance', 'sweetspot', 'endurance', 'threshold'] : ['sweetspot', 'endurance', 'vo2', 'threshold', 'endurance'];
    const used = {};
    const picks = order.map((cat) => { used[cat] = (used[cat] || 0) + 1; return filterWorkouts(app.workoutLibrary, cat, '', this.App)[used[cat] - 1]; }).filter(Boolean);
    el.innerHTML = `<div class="av-section-head"><div class="av-label">${easy ? 'Workouts, easier ones first' : 'Workouts'}</div><button type="button" class="av-see-all" id="avTopWorkouts">See all</button></div>
      <div class="av-picks" role="list">${picks.map((w) => {
        const secs = (w.intervals || []).reduce((a, iv) => a + Number(iv.duration || 0), 0) || Number(w.durationMin) * 60;
        const top = Math.max(0, ...(w.intervals || []).map((iv) => iv.pctFtp || 0));
        const accent = M ? M.zoneForPct(CAT_PCT[w.category] || top).color : 'var(--av-accent)';
        return `<div role="listitem"><button type="button" class="av-pick" data-av-pick="${esc(w.id)}" style="--workout-accent:${accent}"><span class="av-workout-type">${icon('i-bolt')}${esc(CATEGORY_NAMES[w.category] || 'Workout')}</span>
          <b>${esc(workoutName(w.title))}</b>${workoutProfile(w.intervals, M ? (pct) => M.zoneForPct(pct) : null)}<small class="num">${esc(durationText(secs))}</small></button></div>`;
      }).join('')}</div>`;
    el.querySelector('#avTopWorkouts').addEventListener('click', () => this.shell.go('train/workouts'));
    el.querySelectorAll('[data-av-pick]').forEach((b) => b.addEventListener('click', () => this.openWorkout(b.dataset.avPick)));
  }

  renderWeek() {
    const app = this.app;
    const el = this.planEl.querySelector('.av-plan-week');
    const keys = weekKeys();
    const today = keys[(new Date().getDay() + 6) % 7];
    if (!this.day || !keys.includes(this.day)) this.day = today;
    const bp = this.plan();
    const planned = bp ? bp.sessionsByDate() : new Map(), mine = this.mine ? this.mine.byDay() : null;
    const rides = new Map();
    for (const r of app.completedWorkouts || []) { const k = dayKeyOf(r.date); if (keys.includes(k)) { if (!rides.has(k)) rides.set(k, []); rides.get(k).push(r); } }
    const days = keys.map((k) => {
      const s = (planned.get(k) || [])[0];
      const done = rides.get(k);
      const sports = [...new Set((done || []).map(sportKey))].slice(0, 2);
      // My Training (which holds a cycling plan's rides too): the sport's icon in its colour once done, plain while planned.
      const todo = mine ? (mine.get(k) || []).filter((x) => x.status === 'planned') : [];
      const state = [sports.length ? `done: ${countSports(done)}` : '', todo.length ? `planned: ${todo.map((x) => x.title).join(' and ')}` : ''].filter(Boolean).join(', ') || (s && !mine ? (s.status === 'planned' ? `planned: ${s.title}` : s.status) : 'nothing planned');
      const name = dateOf(k).toLocaleDateString(undefined, { weekday: 'short' });
      return `<button type="button" class="av-day${k === this.day ? ' on' : ''}${k === today ? ' today' : ''}" data-av-day="${k}" aria-pressed="${k === this.day}" aria-label="${esc(`${dateOf(k).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}, ${state}`)}">
        <span>${esc(name)}</span><b>${dateOf(k).getDate()}</b><span class="av-day-marks">${[...sports.map((x) => `<i style="color:${SPORTS[x].color}">${icon(SPORTS[x].icon)}</i>`), ...todo.map((x) => `<i class="plan">${icon(planSport(x).icon)}</i>`)].slice(0, 2).join('') || (s && !mine && s.status === 'planned' ? '<i class="todo"></i>' : '')}</span></button>`;
    }).join('');
    const week = [...rides.values()].flat(), secs = week.reduce((a, r) => a + (Number(r.duration) || 0), 0);
    const open = mine ? keys.reduce((a, k) => a + (mine.get(k) || []).filter((x) => x.status === 'planned').length, 0)
      : keys.filter((k) => k >= today && (planned.get(k) || []).some((s) => s.status === 'planned') && !(rides.get(k) || []).length).length;
    el.innerHTML = `<div class="av-hero-text" data-av-hero="70"><b class="num">${week.length ? bigTime(secs) : 'This week'}</b>
        <small>${esc([week.length ? `this week · ${countSports(week)}` : bp || mine ? 'Your plan is ready.' : 'Nothing trained yet.', open ? `${open} ${open === 1 ? 'session' : 'sessions'} to go` : ''].filter(Boolean).join(' · '))}</small><span class="av-tr-sun" data-av-sun aria-hidden="true"></span></div>
      <div class="av-week-strip" role="group" aria-label="This week">${days}</div>
      <div class="card av-day-card" id="avPlanDay"></div>`;
    el.querySelectorAll('[data-av-day]').forEach((b) => b.addEventListener('click', () => { this.day = b.dataset.avDay; this.renderWeek(); }));
    this.renderDay(app, planned.get(this.day) || [], rides.get(this.day) || [], this.day === today);
  }

  /** Minutes of each day of this week, done or else planned: the peaks above the week (native-scene.js). */
  weekMinutes() {
    const app = this.app;
    if (!app) return [];
    const bp = this.plan(), mine = this.mine ? this.mine.byDay() : null, planned = mine || (bp ? bp.sessionsByDate() : new Map());
    return weekKeys().map((k) => (app.completedWorkouts || []).reduce((a, r) => a + (dayKeyOf(r.date) === k ? (Number(r.duration) || 0) / 60 : 0), 0)
      || (planned.get(k) || []).reduce((a, s) => a + (s.status === 'planned' ? Number(mine ? s.min : s.durationMin) || 45 : 0), 0));
  }

  renderDay(app, sessions, rides, isToday) {
    const el = this.planEl.querySelector('#avPlanDay');
    const when = isToday ? 'Today' : dateOf(this.day).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' });
    const mine = this.mine ? (this.mine.byDay().get(this.day) || []) : null;
    if (mine && mine.length) { this.renderMyDay(el, mine, rides, when, isToday); return; }
    const s = mine ? null : sessions.find((x) => x.status === 'planned') || sessions[0], plan = this.plan() || mine;
    const early = this.mine && this.mine.waits(this.mine.now()) ? this.mine.T.year(this.mine.now().state).start : null; // a dated plan that has not begun
    let body = '';
    if (s) {
      const status = s.status === 'done' ? ' · done' : s.status === 'missed' ? ' · missed' : '';
      body = `<h3 class="av-plan-title">${esc(s.title)}</h3><p class="av-note">${esc(fmtMin(s.durationMin))} · TSS ${esc(s.tss)} · from your plan${status}</p>`;
    } else if (rides.length) {
      body = `<h3 class="av-plan-title">${esc(workoutName(rides[0].title || 'Ride'))}</h3><p class="av-note">Done${rides.length > 1 ? ` (+${rides.length - 1} more)` : ''} · ${esc(activityFacts(rides[0]).join(' · '))}</p>`;
    } else body = `<h3 class="av-plan-title">${plan && !early ? 'Rest day' : 'Nothing planned'}</h3><p class="av-note">${early ? `Your plan starts on ${this.mine.day(early)}.` : plan ? 'No session planned for this day.' : isToday ? 'The coach can pick a workout from your recent training and recovery.' : 'Build a plan below, or choose a workout.'}</p>`;
    const canRide = s && s.status === 'planned' && !this.shell.companion;
    const riding = this.riding();
    el.innerHTML = `<span class="eyebrow">${esc(when)}</span>${body}
      <div class="btn-row av-plan-more">
        ${canRide ? `<button type="button" class="btn btn-start btn-grow" id="avPlanRide">${icon('i-play')}${riding ? 'Return to ride' : 'Start ride'}</button>`
          : rides.length && !s ? '<button type="button" class="btn btn-grow" id="avPlanSeeRide">See details</button>'
            : isToday && !plan ? `<button type="button" class="btn btn-primary btn-grow" id="avPlanCoach">${icon('i-sparkles')}Pick one for me</button>` : ''}
        <button type="button" class="btn btn-grow" id="${canRide || rides.length ? 'avPlanSwap' : 'avPlanAskCoach'}">${canRide ? 'Change workout' : 'Browse workouts'}</button>
      </div>`;
    const on = (id, fn) => { const b = el.querySelector(id); if (b) b.addEventListener('click', fn); };
    // During a ride this only goes back to it; the planned session is loaded once the ride has ended.
    on('#avPlanRide', () => (this.riding() ? this.shell.go('ride/live') : this.ride((a) => { a.loadBlockSession(s.id); })));
    on('#avPlanSeeRide', () => this.shell.go('history/' + encodeURIComponent(rides[0].id)));
    on('#avPlanCoach', () => this.openCoach('workout', { send: true }));
    on('#avPlanAskCoach', () => this.shell.go('train/workouts'));
    on('#avPlanSwap', () => this.shell.go('train/workouts'));
  }

  /** A day with sessions of My Training: the first one large, a ride with Start, the others open on its page. */
  renderMyDay(el, sessions, done, when, isToday) {
    const T = this.mine, now = T.now(), today = isToday ? T.today(now).open : [];
    const list = sessions.map((s) => { const t = today.find((o) => o.s.id === s.id); return { s, x: t ? t.x : s, rest: !!(t && t.rest), title: t && t.rest ? t.d.title : t ? t.x.title : s.title }; })
      .sort((a, b) => ['lift', 'ride', 'run'].indexOf(a.s.sport) - ['lift', 'ride', 'run'].indexOf(b.s.sport));
    const [first, ...more] = list, missed = first.s.status === 'missed', ride = list.find((o) => o.s.sport === 'ride' && o.s.status !== 'missed' && !o.rest && !this.shell.companion), lead = ride === first;
    const facts = [missed ? 'Missed' : '', first.rest ? '' : fmtMin(first.x.min), T.short(first.x, now)].filter(Boolean).join(' · ');
    el.innerHTML = `<div class="av-day-top"><span class="av-sport" style="--sport:${planSport(first.s).color}">${icon(planSport(first.s).icon)}</span><span class="eyebrow">${esc(when)}</span></div>
      <h3 class="av-plan-title${first.title.length > 17 ? ' long' : ''}">${esc(workoutName(first.title))}</h3><p class="av-note">${esc(facts)}</p>
      ${more.map((o) => `<p class="av-day-also">${icon(planSport(o.s).icon)}<span>${esc(workoutName(o.title))}, ${esc(fmtMin(o.x.min))}</span></p>`).join('')}${done.map((r) => `<p class="av-day-also">${icon('i-check')}<span>${esc(workoutName(r.title || 'Ride'))}, done</span></p>`).join('')}
      <div class="btn-row av-plan-more">${ride ? `<button type="button" class="btn ${lead ? 'btn-start ' : ''}btn-grow" id="avPlanRide">${icon('i-play')}${this.riding() ? 'Return to ride' : 'Start ride'}</button>` : ''}
        <button type="button" class="btn ${lead ? '' : 'btn-primary '}btn-grow" id="avPlanOpen"${ride && !lead ? ' style="order:-1"' : ''}>Open session</button></div>`;
    const start = el.querySelector('#avPlanRide');
    if (start) start.addEventListener('click', () => (this.riding() ? this.shell.go('ride/live') : this.ride((a) => { a.loadTrainingRide(ride.s.id); })));
    // Today's sessions stand at the top of My Training; another day's opens in its week.
    el.querySelector('#avPlanOpen').addEventListener('click', () => T.open(isToday && !missed ? null : first.s.id));
  }

  // ----------------------------------------------------------------------------------------------- Coach --
  // The chat. Above it, one line when today has something to go to: a planned session or the coach's workout (with
  // Ride), a ride under way, or what was done. Tap it for the week.

  /** The newest workout the coach built in the chat today, if any. */
  todaysCoachWorkout() {
    const list = (this.app && this.app.askMessages) || [];
    const today = dayKeyOf(new Date());
    for (let i = list.length - 1; i >= 0; i--) {
      const m = list[i];
      if (m && m.role === 'workout' && m.workout && dayKeyOf(m.at) === today) return m.workout;
    }
    return null;
  }

  mountCoach() {
    const app = this.app;
    if (!app) { this.shell.whenApp(() => { if (this.shell.current && this.shell.current.route === 'train/coach') this.mountCoach(); }); return; }
    const doc = this.doc;
    const main = doc.querySelector('#view-ai-coach .coach-main'), thread = doc.getElementById('askThread');
    if (main && thread && this.todayEl.parentNode !== main) main.insertBefore(this.todayEl, thread);
    // The engine is set once: on the phone it lives with the other options (the gear), not above the chat.
    const pick = doc.getElementById('btnAskEngine'), tray = doc.getElementById('coachTray');
    if (pick && tray && !tray.contains(pick)) {
      const row = doc.createElement('div');
      row.className = 'av-tray-engine';
      row.innerHTML = '<span class="ctrl-label">AI engine</span>';
      row.appendChild(pick);
      const hint = doc.getElementById('coachTrayHint');
      if (hint) hint.after(row); else tray.prepend(row);
    }
    // Today follows the chat: a workout the coach builds becomes today's, a cleared chat drops it.
    this.dressWelcome();
    if (thread && !this._todayWatch) {
      this._todayWatch = new this.win.MutationObserver(() => { if (this.shell.current && this.shell.current.route === 'train/coach') { this.renderToday(); this.dressWelcome(); } });
      this._todayWatch.observe(thread, { childList: true });
    }
    this.renderToday();
  }

  /** The empty chat's greeting stands in the coach's landscape, its spark in the sun. */
  dressWelcome() {
    const box = this.doc.querySelector('#askThread .coach-welcome');
    const spark = box && box.querySelector(':scope > .ask-empty-icon');
    if (spark) {
      const hero = this.doc.createElement('div');
      hero.className = 'av-coach-hero';
      hero.dataset.avHero = '58';
      spark.dataset.avSun = '';
      hero.append(spark, box.querySelector(':scope > h3'), box.querySelector(':scope > p'));
      hero.querySelector('p').textContent = 'Ask about your training, get a workout for today, or build a plan.';
      box.prepend(hero);
    }
    const scene = this.win.ApexNative && this.win.ApexNative.scene;
    if (scene) scene.refresh();
  }

  renderToday() {
    const app = this.app;
    const el = this.todayEl;
    if (!app) return;
    const today = dayKeyOf(new Date());
    const bp = this.plan();
    const s = bp ? (bp.sessionsByDate().get(today) || []).find((x) => x.status === 'planned') : null;
    const pc = this.shell.companion, w = s || pc ? null : this.todaysCoachWorkout();
    const ridden = (app.completedWorkouts || []).filter((r) => dayKeyOf(r.date) === today);
    // The combined plan (lifting, riding, running) covers the rides of a cycling plan too.
    const mine = app.trainingToday ? app.trainingToday() : null;
    let t;
    if (this.riding()) t = { label: 'Riding now', title: workoutName((app.currentWorkout && app.currentWorkout.title) || 'Your ride'), cls: 'btn-start', ic: 'i-play', go: 'Back to ride', act: () => this.shell.go('ride/live') };
    else if (mine && mine.length) t = { label: 'My Training today', title: mine.map((x) => x.title).join(' + '), meta: fmtMin(mine.reduce((a, x) => a + x.min, 0)), cls: 'btn-primary', ic: planSport(mine[0]).icon, go: 'Open', act: () => this.shell.go('train/my') };
    else if (s) t = { label: 'Today in your plan', title: s.title, meta: `${fmtMin(s.durationMin)} · TSS ${s.tss}`, cls: pc ? 'btn-primary' : 'btn-start', ic: pc ? 'i-calendar' : 'i-play', go: pc ? 'Open' : 'Ride', act: () => pc ? this.shell.go('train/plan') : this.ride((a) => { a.loadBlockSession(s.id); }) };
    else if (w) t = { label: "Today's coach workout", title: workoutName(w.title), meta: `${fmtMin(w.durationMin)} · TSS ${w.tss}`, cls: 'btn-start', ic: 'i-play', go: 'Load', act: () => this.loadIntoCockpit((a) => { a.loadWorkoutObjectIntoCockpit(w); }) };
    else if (ridden.length) t = { label: 'Done today', title: ridden[0].title || 'Ride', meta: fmtMin((ridden[0].duration || 0) / 60), cls: 'btn-ghost', ic: 'i-history', go: 'Details', act: () => this.shell.go('history/' + encodeURIComponent(ridden[0].id)) };
    // With nothing to go to, the chat starts at the top: the Workout switch below asks for one.
    el.hidden = !t;
    if (!t) { el.innerHTML = ''; return; }
    el.innerHTML = `<button type="button" class="av-today-main" id="avTodayOpen" aria-label="${esc(`${t.label}: ${t.title}. Open your plan`)}">
        <small>${esc(t.label)}</small><b>${esc(t.title)}</b>${t.meta ? `<span class="num">${esc(t.meta)}</span>` : ''}</button>
      <button type="button" class="btn ${t.cls}" id="avTodayGo">${icon(t.ic)}<span>${esc(t.go)}</span></button>`;
    el.querySelector('#avTodayOpen').addEventListener('click', () => this.shell.go(mine ? 'train/my' : 'train/plan'));
    el.querySelector('#avTodayGo').addEventListener('click', t.act);
  }

  /**
   * Opens the coach chat with `intent` ticked ('chat', 'workout' or 'plan'); `send` sends what is in the box at
   * once (an empty workout request leaves it to the coach). 'session' is the older name for 'workout'.
   */
  openCoach(intent = 'chat', { text = null, send = false } = {}) {
    const app = this.app;
    if (intent === 'session') intent = 'workout';
    this.shell.go('train/coach');
    if (!app || !app.openCoach) return;
    // On the phone the keyboard opens only when the rider is about to type.
    app.openCoach(intent, { text, send, focus: !send });
  }

  /** Loading a coach workout confirms before replacing a ride under 10 s; loadWorkoutObjectIntoCockpit then opens Ride (ready, not started). */
  watchCoachRide() {
    const hit = (e) => e.target.closest && e.target.closest('#view-ai-coach [data-coach-act="ride"]');
    this.doc.addEventListener('click', (e) => {
      if (!hit(e)) return;
      const app = this.app;
      // The app itself asks only after 10 s of riding; the phone never swaps a ride in progress without asking.
      if (app && this.riding() && !(app.totalElapsedSeconds > 10) && !this.win.confirm('Replace the current ride with this workout?')) e.stopPropagation();
    }, true);
  }

  // -------------------------------------------------------------------------------------------- Workouts --

  renderWorkouts() {
    const app = this.app;
    const el = this.workoutsEl;
    if (!app) { el.innerHTML = '<p class="av-note">Loading…</p>'; this.shell.whenApp(() => this.renderWorkouts()); return; }
    if (!el.querySelector('.av-wk-chips')) {
      el.innerHTML = `<div class="av-wk-filters"><label class="av-wk-search"><span class="sr-only">Search workouts</span><input type="search" id="avWorkoutSearch" class="input-field" placeholder="Search workouts" autocomplete="off"></label>
        <label class="av-wk-duration"><span class="sr-only">Maximum duration</span><select class="input-field" id="avWorkoutDuration"><option value="0">Any length</option><option value="30">≤ 30 min</option><option value="45">≤ 45 min</option><option value="60">≤ 1 hour</option></select></label></div>
        <div class="av-wk-chips" role="group" aria-label="Workout type">${FILTERS.map((f) => `<button type="button" class="chip" data-av-cat="${f.cat}">${esc(f.label)}</button>`).join('')}</div>
        <div class="av-workout-grid av-wk-list" id="avWorkoutList"></div>
        <div class="card av-list av-wk-tools"></div>`;
      el.querySelectorAll('[data-av-cat]').forEach((b) => b.addEventListener('click', () => { this.cat = b.dataset.avCat; this.showAll = false; this.renderWorkouts(); }));
      const input = el.querySelector('#avWorkoutSearch');
      el.querySelector('#avWorkoutDuration').addEventListener('change', (e) => { this.maxMinutes = Number(e.target.value); this.showAll = false; this.renderList(); });
      input.addEventListener('input', () => { this.query = input.value; this.showAll = false; this.renderList(); });
      const tools = el.querySelector('.av-wk-tools');
      tools.appendChild(this.shell.row({ icon: 'i-plus', id: 'avOpenBuilder', title: 'Build your own', sub: 'Fine-tune the loaded workout step by step, save it', onClick: () => this.shell.go('train/builder') }));
    }
    const search = el.querySelector('.av-wk-search');
    search.hidden = !this.searching;
    const input = el.querySelector('#avWorkoutSearch');
    if (input.value !== this.query) input.value = this.query;
    el.querySelectorAll('[data-av-cat]').forEach((b) => { const on = b.dataset.avCat === this.cat; b.classList.toggle('chip-accent', on); b.setAttribute('aria-pressed', String(on)); });
    this.renderList();
  }

  renderList() {
    const app = this.app;
    const box = this.workoutsEl.querySelector('#avWorkoutList');
    const list = filterWorkouts(app.workoutLibrary, this.cat, this.query, this.App).filter((w) => !this.maxMinutes || (Number(w.durationMin) || (w.intervals || []).reduce((s, v) => s + Number(v.duration || 0), 0) / 60) <= this.maxMinutes);
    box.innerHTML = '';
    if (!list.length) {
      box.innerHTML = `<p class="av-note av-empty">${this.cat === 'custom' && !this.query ? 'No saved workouts yet. Save one from the coach chat or Build your own.' : 'No workouts match. Try another type, or ask the coach for one.'}</p>`;
      return;
    }
    const M = this.win.VeloMetrics;
    const ftp = (app.activeProfile && app.activeProfile.ftp) || 200;
    const shown = this.showAll ? list : list.slice(0, LIST_CAP);
    for (const w of shown) {
      const maxPct = Math.max(0, ...(w.intervals || []).map((iv) => iv.pctFtp || 0));
      const test = app.rampTestConfig && app.rampTestConfig(w);
      const seconds = (w.intervals || []).reduce((sum, iv) => sum + Number(iv.duration || 0), 0);
      const category = CATEGORY_NAMES[w.category] || 'Workout';
      const sub = test ? `${fmtMin(w.durationMin || seconds / 60)} max · sets your FTP` : `${durationText(seconds || Number(w.durationMin) * 60)} · ${(w.intervals || []).length} steps`;
      const row = this.shell.row({ title: workoutName(w.title), sub, onClick: () => this.openWorkout(w.id) });
      row.classList.add('av-workout-card');
      row.title = w.title;
      row.dataset.avWorkout = w.id;
      const loaded = app.currentWorkout && app.currentWorkout.id === w.id;
      if (loaded) row.classList.add('av-wk-loaded');
      const accent = M ? M.zoneForPct(CAT_PCT[w.category] || maxPct).color : '#78caff';
      row.style.setProperty('--workout-accent', accent);
      row.querySelector('.av-row-chevron')?.remove();
      row.insertAdjacentHTML('afterbegin', `<span class="av-workout-card-head"><span class="av-workout-type">${icon(test ? 'i-target' : 'i-bolt')}${esc(category)}</span>${loaded ? '<span class="av-workout-selected">Selected</span>' : ''}</span>`);
      row.insertAdjacentHTML('beforeend', `${workoutProfile(w.intervals, M ? (pct) => M.zoneForPct(pct) : null)}<span class="av-workout-open">View workout ${icon('i-right')}</span>`);
      box.appendChild(row);
    }
    if (list.length > shown.length) {
      const more = this.doc.createElement('button');
      more.type = 'button'; more.className = 'btn btn-ghost av-wk-all'; more.id = 'avWorkoutsAll';
      more.textContent = `Show all ${list.length}`;
      more.addEventListener('click', () => { this.showAll = true; this.renderList(); });
      box.appendChild(more);
    }
  }

  /** A workout's sheet: profile, description, Ride it, Fine-tune and (saved ones) Delete. */
  openWorkout(id) {
    const app = this.app;
    const w = app && app.workoutLibrary.find((x) => x.id === id);
    if (!w) return;
    const App_ = this.App;
    const custom = App_ && App_.isCustomWorkout ? App_.isCustomWorkout(w) : !!w.isCustom;
    const test = app.rampTestConfig && app.rampTestConfig(w);
    const box = this.doc.createElement('div');
    box.className = 'av-wk-sheet';
    box.id = 'avWorkoutSheet';
    box.innerHTML = `<div class="w-card-tags"><span class="w-card-tag tag-${esc(w.category)}">${esc(CATEGORY_NAMES[w.category] || 'Workout')}</span>${App_ && App_.isHardStart && App_.isHardStart(w) ? '<span class="w-card-tag tag-hardstart">HARD-START</span>' : ''}${custom ? '<span class="w-card-tag tag-custom">SAVED</span>' : ''}</div>
      <canvas class="av-wk-profile" aria-hidden="true"></canvas>
      <p class="av-note av-wk-meta num">${test ? `Until your limit · auto finish and save · sets your FTP` : `${esc(fmtMin(w.durationMin))} · TSS ${esc(w.tss)} · IF ${esc(w.if)}`}</p>
      <p class="av-wk-desc">${esc(w.desc || '')}</p>
      ${this.shell.companion ? '<p class="av-note">Ride it on your PC: it is in the same workout library there.</p>' : `<button type="button" class="btn btn-start av-big" id="avWorkoutRide">${icon('i-play')}Start ride</button>`}
      <div class="btn-row av-plan-more">
        <button type="button" class="btn btn-ghost btn-grow" id="avWorkoutEdit"${this.riding() ? ' disabled' : ''}>Edit workout</button>
        ${custom ? `<button type="button" class="btn btn-danger btn-grow" id="avWorkoutDelete">${icon('i-trash')}Delete</button>` : ''}
      </div>${this.riding() ? '<p class="av-note">A ride is under way: finish it to fine-tune another workout.</p>' : ''}`;
    this.shell.openSheet(box, { title: workoutName(w.title) });
    const canvas = box.querySelector('canvas');
    if (app.drawMiniProfile) this.win.requestAnimationFrame(() => app.drawMiniProfile(canvas, w.intervals, { height: 64 }));
    box.querySelector('#avWorkoutRide')?.addEventListener('click', () => this.ride((a) => { a.loadWorkoutIntoCockpit(w.id); }));
    box.querySelector('#avWorkoutEdit').addEventListener('click', () => { if (this.riding()) return; this.shell.closeSheet(); app.selectWorkoutById(w.id); this.shell.go('train/builder'); });
    box.querySelector('#avWorkoutDelete')?.addEventListener('click', () => {
      const n = app.workoutLibrary.length;
      app.deleteWorkout(w.id);
      if (app.workoutLibrary.length !== n) { this.shell.closeSheet(); this.renderList(); }
    });
  }

  // --------------------------------------------------------------------------------------------- Builder --

  mountBuilder() {
    const app = this.app;
    const el = this.builderEl;
    if (!app) { this.shell.whenApp(() => { if (this.shell.current && this.shell.current.route === 'train/builder') this.mountBuilder(); }); return; }
    if (!el.querySelector('.av-builder-head')) {
      el.innerHTML = `<div class="card av-builder-head"><span class="eyebrow">Your workout</span><h3 class="av-plan-title" id="avBuilderTitle"></h3><p class="av-note" id="avBuilderMeta"></p><div id="avBuilderProfile"></div>
        ${this.shell.companion ? '' : `<button type="button" class="btn btn-start av-big" id="avBuilderRide">${icon('i-play')}Start ride</button>`}</div>
        <div class="av-builder-table"></div>
        <p class="av-note">Edit each step, then Save workout to keep your changes.${this.shell.companion ? ' It is on your PC at once, ready to ride.' : ''}</p>`;
      el.querySelector('#avBuilderRide')?.addEventListener('click', () => this.ride());
    }
    const w = app.currentWorkout || { title: '', intervals: [] };
    el.querySelector('#avBuilderTitle').textContent = workoutName(w.title);
    el.querySelector('#avBuilderProfile').innerHTML = workoutProfile(w.intervals, this.win.VeloMetrics ? (pct) => this.win.VeloMetrics.zoneForPct(pct) : null);
    const secs = (w.intervals || []).reduce((a, iv) => a + (Number(iv.duration) || 0), 0);
    el.querySelector('#avBuilderMeta').textContent = `${w.intervals.length} steps · ${fmtMin(secs / 60)}`;
    if (!this._restoreBuilder) this._restoreBuilder = borrow(this.doc.getElementById('customWorkoutTableSection'), el.querySelector('.av-builder-table'));
    if (app.populateCustomIntervalTable) app.populateCustomIntervalTable();
    labelIntervalFields(this.doc);
  }
}

export function installTrainTab({ shell, rideTab = null, win = window }) {
  return new TrainTab({ shell, rideTab, win });
}
