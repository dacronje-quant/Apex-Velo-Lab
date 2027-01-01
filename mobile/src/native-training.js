/**
 * My Training on the phone: the one plan for lifting, riding and running, drawn in the app's own look
 * (docs/ANDROID-UX.md 6.4 and 6.5). The plan itself, what the buttons do (`data-tr`) and what is saved are the shared
 * js/app-training.js and js/velo-training.js; this file replaces only that page's drawing functions on the app, and
 * tells the other tabs, the landscape and the widget what the plan holds for a day.
 */
import { SPORTS, sportKey } from './native-sport.js';
import { durationText, stageProfile, workoutName } from './native-ui.js';
import { BAR_KG, barbellSvg } from './native-barbell.js';

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const say = (s) => (window.VeloMarkdown ? window.VeloMarkdown.line(s) : esc(s)); // AI text inside a card
const icon = (id) => `<svg class="ic" aria-hidden="true"><use href="#${id}"/></svg>`;
const KEYS = { lift: 'strength', ride: 'ride', run: 'run' };
const NAMES = { lift: 'Lifting', ride: 'Riding', run: 'Running' };
const FIRST = { lift: 0, ride: 1, run: 2 }; // two sessions on one day: lift first, as the plan's research says
// The page in four parts, one thumb apart: what to do now, the days, the plan and its coach, and how far the rider is.
const PARTS = [{ route: 'train/my', label: 'Today' }, { route: 'train/my/week', label: 'Week' }, { route: 'train/my/plan', label: 'Plan' }, { route: 'train/my/goals', label: 'Goals' }];
const FEEL = ['Very tired', 'Tired', 'Normal', 'Good', 'Great'], LEGS = ['Fresh', 'Slight', 'Some', 'Sore', 'Very sore'];
const GOALS = { muscle: ['i-dumbbell', 'strength'], strength: ['i-trophy', 'strength'], ftp: ['i-av-bike', 'ride'], run: ['i-av-run', 'run'] };

/** The sport of a planned session (js/velo-training.js says lift, ride, run) as native-sport.js describes it. */
export const planSport = (s) => SPORTS[KEYS[s && s.sport] || 'other'];
const tile = (s, extra = '') => `<span class="av-sport" style="--sport:${planSport(s).color}">${icon(planSport(s).icon)}${extra}</span>`;

/**
 * The plan as a climb: one summit a week from `x0` to `x1` (shares of the width), each higher than the last, lower in
 * the lighter weeks, and falling away behind the last one. `light`: one true/false per week.
 */
export function planRidge(light, size = {}) {
  const last = light.length - 1;
  return climb(light.map((l, k) => .1 + .82 * (last ? k / last : 1) - (l ? .12 : 0)), size);
}

/** Summits of the given heights (0 to 1), one a week, with a saddle between each two. */
export function climb(top, { x0 = .07, x1 = .86, n = 140 } = {}) {
  const last = top.length - 1;
  if (last < 0) return null;
  return Array.from({ length: n }, (_, i) => {
    const x = i / (n - 1), u = last ? (x - x0) / (x1 - x0) * last : 0;
    if (x >= x1) return Math.max(.12, top[last] - (x - x1) * 3.4);
    const k = Math.max(0, Math.min(last, Math.floor(u))), f = Math.max(0, Math.min(1, u - k)), a = top[k], b = top[Math.min(last, k + 1)];
    return Math.max(0, a + (b - a) * f - .055 * (1 - Math.cos(2 * Math.PI * u)));
  });
}

/** Three low summits for the three athletes of a plan still to be made. */
const hills3 = () => Array.from({ length: 90 }, (_, i) => .06 + .3 * Math.max(...[.17, .5, .82].map((at) => Math.exp(-(((i / 89 - at) / .11) ** 2)))));

/** "3 × 9" and "72.5" of one exercise; `text` instead when its sets differ from each other. */
export function liftFigure(row, setsText = null) {
  const work = Array.isArray(row.setList) ? row.setList.filter((s) => s.type !== 'warmup') : [];
  const same = work.every((s) => s.reps === work[0].reps && s.weight === work[0].weight && (s.type || 'normal') === (work[0].type || 'normal'));
  if (work.length && !same) return { sets: `${work.length} sets`, kg: null, text: setsText ? setsText(row) : '' };
  const one = work[0], n = work.length || row.sets, reps = one ? one.reps : row.target, kg = one ? one.weight : row.weight;
  return { sets: `${n} × ${reps}`, kg: kg > 0 ? kg : null, text: work.length < (row.setList || []).length && setsText ? setsText(row) : '' };
}

/** "Bench Press (Barbell)" -> ["Bench Press", "Barbell"]. */
const nameParts = (name) => { const m = /^(.*?)\s*\(([^()]+)\)\s*$/.exec(String(name || '')); return m ? [m[1], m[2]] : [String(name || ''), '']; };

export class MyTraining {
  constructor({ shell, win = window }) {
    this.shell = shell; this.win = win; this.doc = win.document;
    const gear = () => (this.on ? shell.button({ icon: 'i-gear', label: 'Plan settings', id: 'avTrSettings', onClick: () => shell.go('train/my/settings') }) : null);
    this.checkOpen = null; this.part = 'train/my';
    for (const { route } of PARTS) shell.registerPage(route, {
      title: 'My Training', view: 'training', parent: 'train/plan', actions: gear, seg: () => this.parts(),
      mount: () => {
        this.part = route;
        if (route === 'train/my' && this.app) this.app._trWeek = this.app._trOpen = null; // Week then starts at this week again
        if (route !== 'train/my' && this.app && !this.parts().some((p) => p.route === route)) shell.go('train/my', { replace: true }); // a saved link, and the plan has ended
      },
      unmount: () => { this.checkOpen = null; this.pointsOpen = false; if (this.app) this.app._movesOpen = false; } // folded again on the next visit
    });
    shell.registerPage('train/my/settings', {
      title: 'Plan settings', view: 'training', parent: () => this.part,
      mount: () => { this.editing = true; if (this.app) this.app._trSettings = true; },
      unmount: () => { this.editing = false; if (this.app) this.app._trSettings = false; }
    });
    shell.mapView('training', 'train/my');
    shell.whenApp(() => this.install());
  }

  get app() { return this.shell.getApp(); }
  get T() { return this.win.VeloTraining || (typeof VeloTraining !== 'undefined' ? VeloTraining : null); /* global VeloTraining */ }
  get Year() { return this.win.VeloYearPlan || (typeof VeloYearPlan !== 'undefined' ? VeloYearPlan : null); /* global VeloYearPlan */ }
  get Lift() { return this.win.VeloLiftCoach || (typeof VeloLiftCoach !== 'undefined' ? VeloLiftCoach : null); /* global VeloLiftCoach */ }

  install() {
    const app = this.app, view = this.doc.getElementById('view-training');
    if (!view || !this.T || !app.trainingNow) return;
    this.shared = { detail: app.trainingDetailHtml, hevy: app.trainingHevyButton, save: app.saveTrainingOptions, card: app.coachLiftCardHtml, points: app.coachPointsHtml, moves: app.planMovesHtml, session: app.openPlanSession, review: app.reviewCardAction };
    Object.assign(app, {
      sportColors: Object.fromEntries(Object.entries(KEYS).map(([k, s]) => [k, SPORTS[s].color])),
      renderTraining: () => this.render(),
      trainingFormHtml: (state, env) => this.form(state, env),
      trainingLiftHtml: (rows) => this.lifts(rows),
      trainingDoseHtml: (s, state, env, ease = false) => this.dose(s, state, env, ease),
      trainingDetailHtml: (...args) => this.shared.detail.apply(app, args).replace('Load ride</button>', 'Start ride</button>'),
      trainingDoneHtml: (a, state) => this.done(a, state),
      trainingSuggestionHtml: (s) => this.suggestion(s),
      trainingProgressHtml: (state, env) => this.goals(state, env),
      // What asks for attention stands open; the rest of the coach's findings and a long list of changes are a tap away.
      coachPointsHtml: (points) => {
        const now = points.filter((p) => p.tone === 'watch'), more = points.filter((p) => p.tone !== 'watch'), html = (list) => this.shared.points.call(app, list);
        return points.length < 3 || more.length < 2 ? html(points) : `${html(now)}<details class="tr-why av-tr-points"${this.pointsOpen ? ' open' : ''}><summary>${now.length ? `${more.length} more from the coach` : `${more.length} notes from the coach`}</summary>${html(more)}</details>`;
      },
      planMovesHtml: (state, env) => { const few = this.win.VeloPlanTrack && this.win.VeloPlanTrack.made(state, env.today).length < 3; return this.shared.moves.call(app, state, env, few ? {} : { show: 0, more: (n) => `${n} changes made for you` }); },
      // A session or a week is opened from the Calendar, the coach or the year: that is the Week part.
      openPlanSession: (id, date) => { this.shell.go('train/my/week'); this.shared.session.call(app, id, date); this.show(id); },
      reviewCardAction: (act, m, el) => { if (act !== 'review-open') return this.shared.review.call(app, act, m, el); app._trWeek = 0; this.shell.go('train/my/week'); },
      // The coach's lifting card shows its exercises as My Training does, under the heaviest bar.
      coachLiftCardHtml: (m, i) => this.shared.card.call(app, m, i).replace(/<ul class="tr-lifts cc-lifts">[\s\S]*?<\/ul>/, () => { const bar = this.topBarbell(m.lift.rows); return (bar ? this.barHtml(bar) : '') + this.lifts(m.lift.rows); }),
      saveTrainingOptions: () => { this.shared.save.call(app); if (this.app.trainingState().startedAt) this.win.scrollTo(0, 0); }
    });
    // A planned ride starts at once here, as everywhere on the phone; the count buttons fill the form's hidden fields.
    view.addEventListener('click', (e) => {
      const load = e.target.closest('[data-tr="load"]'), count = e.target.closest('[data-av-count]'), part = e.target.closest('[data-av-part]');
      if (load) { e.stopPropagation(); this.startRide(load.dataset.id); }
      if (part) this.shell.go(part.dataset.avPart);
      if (e.target.closest('[data-tr="plan-week"]')) this.shell.go('train/my/week'); // js/app-year-plan.js then turns to the week
      if (!count) return;
      this.doc.getElementById(count.dataset.avCount).value = count.dataset.v;
      for (const b of count.parentNode.children) { b.classList.toggle('active', b === count); b.setAttribute('aria-pressed', String(b === count)); }
    }, true);
    // Drawn again after every answer, so what the rider folded or opened has to be remembered.
    view.addEventListener('toggle', (e) => {
      if (e.target.matches('.av-tr-check') && this.shell.current.route === 'train/my') this.checkOpen = e.target.open;
      if (e.target.matches('.av-tr-points')) this.pointsOpen = e.target.open;
    }, true);
    const cur = this.shell.current;
    if (cur && cur.page.view === 'training') { this.render(); this.shell.renderTopbar(cur.page, cur.params); }
    this.offer();
    if (this.on && app.maybePlanReview) app.maybePlanReview(); // the week's review is ready before My Training is opened
  }

  /** A plan file built into this copy of the app (mobile/my-plan.json, never in the repository): offered on the setup page. */
  async offer() {
    if (this.shell.companion) return; // the iPhone app follows the plan the PC has
    try {
      const r = await this.win.fetch('mobile/my-plan.json');
      if (!r.ok) return;
      this.app._planOffer = this.Year.read(await r.text());
      const cur = this.shell.current;
      if (cur && cur.page.view === 'training') this.render();
    } catch (e) { /* most copies carry none */ }
  }

  startRide(id) {
    const tab = this.win.ApexNative && this.win.ApexNative.trainTab;
    if (tab) tab.ride((app) => app.loadTrainingRide(id));
  }

  /** The parts this plan has: none before there is one, no Plan part for the weekly rules (they have no year and no coach's review). */
  parts() {
    const app = this.app;
    if (!this.on || !this.T) return [];
    const state = app.trainingState(), plan = this.T.year(state);
    return state.follow && !plan ? [] : PARTS.filter((p) => plan || p.route !== 'train/my/plan');
  }

  /** Brings an open session into sight, or the top of the week. */
  show(id) {
    const open = id && this.doc.querySelector('#view-training .tr-detail');
    if (open) open.previousElementSibling.scrollIntoView({ block: 'center' }); else this.win.scrollTo(0, 0);
  }

  /** Opens the page; `id`: with that session open in its week. */
  open(id = null) {
    const app = this.app;
    if (app) { app._trOpen = id; app._trWeek = id ? 0 : null; if (id && this.now() && !this.now().week.sessions.some((s) => s.id === id)) app._trWeek = 1; }
    this.shell.go(id ? 'train/my/week' : 'train/my');
    if (id) this.show(id);
  }

  // ------------------------------------------------------------------------ what the plan holds, for the other tabs --

  /** A plan is running. */
  get on() { const app = this.app; return !!(app && app.trainingState && app.trainingState().startedAt); }

  /** { state, env, week } of this week, or null without a plan. */
  now() {
    const app = this.app;
    if (!this.on || !this.T) return null;
    try { const { state, env } = app.trainingNow(); return { state, env, week: this.T.viewWeek(state, this.T.mondayOf(env.today), env) }; } catch (e) { console.error(e); return null; }
  }

  /** "Muscle and strength · week 2 of 10", and what waits for the rider's yes. */
  status(now = this.now()) {
    if (!now) return '';
    const n = this.T.year(now.state) ? this.T.suggestions(now.state, now.env).length : 0;
    return this.app.trainingSubtitle(now.state, now.env).replace(' - ', ' · ') + (n ? ` · ${n} ${n === 1 ? 'change' : 'changes'} to look at` : '');
  }

  /**
   * Today as it stands after the check-in: null without a plan, else { open, done, next }. An open entry is
   * { s: the planned session, x: its version for today, d: why (VeloTraining.today), rest }.
   */
  today(now = this.now()) {
    if (!now) return null;
    const { state, env, week } = now, T = this.T;
    const open = week.sessions.filter((s) => s.date === env.today && s.status === 'planned').sort((a, b) => FIRST[a.sport] - FIRST[b.sport])
      .map((s) => { const d = T.today(s, state, env); return { s, d, x: d.session, rest: d.action === 'rest' }; });
    const done = [...week.sessions.filter((s) => s.status === 'done' && s.doneOn === env.today).map((s) => ({ id: s.activity, sport: s.sport, title: s.actualTitle, min: s.actualMin })), ...week.extra.filter((a) => a.day === env.today)];
    let next = week.sessions.find((s) => s.status === 'planned' && s.date > env.today);
    if (!next) next = T.viewWeek(state, T.addDays(week.monday, 7), env).sessions.filter((s) => s.status === 'planned').sort((a, b) => a.date.localeCompare(b.date))[0];
    if (!next && this.waits(now)) next = T.viewWeek(state, T.mondayOf(T.year(state).start), env).sessions.find((s) => s.status === 'planned');
    return { open, done, next: next || null };
  }

  /** The rider's own dated plan is chosen but has not begun, and nothing else is planned until then. */
  waits({ state, env }) { const plan = this.T.year(state); return !!plan && env.today < plan.start && state.startedAt >= plan.start; }

  /** Map(day -> the plan's sessions still to do or missed) for this week and the next. */
  byDay() {
    const now = this.now(), out = new Map();
    if (!now) return out;
    const { state, env, week } = now, T = this.T;
    for (const s of [...week.sessions, ...T.viewWeek(state, T.addDays(week.monday, 7), env).sessions]) {
      if (s.status !== 'planned' && s.status !== 'missed') continue;
      if (!out.has(s.date)) out.set(s.date, []);
      out.get(s.date).push(s);
    }
    return out;
  }

  /** The steps of a planned ride, as js/app-training.js loadTrainingRide builds them. */
  rideSteps(s, x = s) {
    const app = this.app, key = [s.id, x.focus, x.min, !!x.eased, x.ride, x.power].join('|');
    this._steps = this._steps || new Map();
    if (this._steps.has(key)) return this._steps.get(key);
    let steps = [];
    try {
      const focus = x.focus === 'long' || x.focus === 'test' ? 'endurance' : x.focus;
      const w = s.year ? (x.ride === 'test' ? (this.win.DEFAULT_WORKOUT_LIBRARY || (typeof DEFAULT_WORKOUT_LIBRARY !== 'undefined' ? DEFAULT_WORKOUT_LIBRARY : [])).find((k) => k.id === 'ramp') : this.Year.workout(x)) /* global DEFAULT_WORKOUT_LIBRARY */
        : s.block && !x.eased ? app.blockPlanner.workoutFor(s.id) : app.aiCoach.buildWorkout(focus, app.aiCoach.getPhysiologicalContext(focus, x.min, 'ftp')).workout;
      steps = (w && w.intervals) || [];
    } catch (e) { console.error(e); }
    if (this._steps.size > 40) this._steps.clear();
    this._steps.set(key, steps);
    return steps;
  }

  /** What one session asks for in a line: exercises, the run step, or how the ride feels. */
  short(s, now = this.now()) {
    if (!now) return '';
    if (s.sport === 'lift') { const n = this.T.liftPlan(s, now.state, now.env).length; return `${n} ${n === 1 ? 'exercise' : 'exercises'}`; }
    if (s.year) return s.sport === 'run' ? `${this.Year.n1(s.km)} km, easy` : s.event ? 'the day you trained for' : this.Year.rideText(s, now.env.ftp).main;
    if (s.sport === 'run') return s.walk ? 'easy walk' : this.runText(this.T.runProgress(now.state, now.env.activities, now.env.today).step);
    return s.hard ? 'the hard ride of the week' : 'easy pace';
  }

  runText(step) { return this.T.runText(step).replace(/ x \(/, ' × ('); }

  /** The heaviest barbell exercise of a session's rows, or null. */
  topBarbell(rows) {
    return rows.filter((r) => /barbell/i.test(r.name) || /barbell/i.test(r.hevyName || '')).map((r) => ({ name: nameParts(r.name)[0], ...liftFigure(r) })).filter((r) => r.kg >= BAR_KG)
      .reduce((a, r) => (!a || r.kg > a.kg ? r : a), null);
  }

  /** The landscape of My Training (native-scene.js): the weeks as a climb with today's athlete on it. */
  scene() {
    const now = this.on && !this.editing ? this.now() : null;
    if (!now) return { near: hills3(), figures: [{ kind: 'strength', at: .17, scale: 1.12 }, { kind: 'ride', at: .5, phase: 1.1, scale: 1.08 }, { kind: 'run', at: .82, phase: .8, scale: 1.1 }], scrim: .38, headline: .3 };
    const { state, env, week } = now, T = this.T, x0 = .07, x1 = .86, total = Number(state.options.weeks) || 1, first = T.mondayOf(state.startedAt);
    if (T.year(state)) return this.yearScene(now, x0, x1);
    const light = Array.from({ length: total }, (_, k) => T.weekInfo(state, T.addDays(first, 7 * k)).light);
    const k = Math.min(total, Math.max(1, week.info.index)) - 1, at = total > 1 ? x0 + (x1 - x0) * k / (total - 1) : x1;
    const today = this.today(now), sport = (today.open[0] && today.open[0].s.sport) || (today.done[0] && today.done[0].sport) || { riding: 'ride', running: 'run' }[T.FOCUS[state.options.focus].lead] || 'lift';
    return { near: planRidge(light, { x0, x1 }), flagAt: x1, figure: { kind: KEYS[sport] || 'ride', at: k === total - 1 ? at - .075 : Math.max(.09, at), phase: 1.1, scale: 1.1 }, scrim: .38, headline: .3 };
  }

  sportToday(now) { const t = this.today(now); return KEYS[(t.open[0] && t.open[0].s.sport) || (t.done[0] && t.done[0].sport)] || 'ride'; }

  /** A dated plan: the block the rider is in as a range, each summit as high as its week, a flag on what
   * comes next. The range rises to the right, so the athlete never stands behind the headline. */
  yearScene(now, x0, x1) {
    const plan = this.T.year(now.state), all = this.Year.ridge(plan), here = Math.max(0, Math.min(all.length - 1, all.findIndex((x) => now.env.today <= this.T.addDays(x.monday, 6)))), block = all[here].block;
    let from = here, to = here;
    while (from > 0 && all[from - 1].block === block) from--;
    while (to < all.length - 1 && (all[to + 1].block === block || to - from < 5)) to++;
    from = Math.max(0, Math.min(from, to - 5));
    const list = all.slice(from, to + 1), most = Math.max(1, ...list.map((x) => x.min)), at = (k) => (list.length > 1 ? x0 + (x1 - x0) * k / (list.length - 1) : x1), k = here - from;
    const goal = list.findIndex((x, i) => i >= k && x.event), flag = goal >= 0 ? goal : list.length - 1;
    return { near: climb(list.map((x, i) => (.12 + .8 * Math.pow(x.min / most, 1.6)) * (.4 + .6 * i / Math.max(1, list.length - 1))), { x0, x1 }), flagAt: at(flag), figure: { kind: this.sportToday(now), at: k === flag ? at(k) - .075 : Math.max(.09, at(k)), phase: 1.1, scale: 1.1 }, scrim: .38, headline: this.yearTitle(now, plan).length > 11 ? 1 : .3 };
  }

  // ----------------------------------------------------------------------------------------------------- the page --

  render() {
    const root = this.doc.getElementById('trainingBody'), app = this.app, cur = this.shell.current;
    if (!root || !cur) return;
    // The app only knows an open or a closed form; here the form is a page of its own, so Back closes it.
    if (app._trSettings && cur.route !== 'train/my/settings' && this.on) { this.shell.go('train/my/settings'); return; }
    if (this.editing && !app._trSettings) { this.shell.go('train/my', { replace: true }); return; }
    const { state, env } = app.trainingNow(), on = this.on, form = !on || cur.route === 'train/my/settings';
    const focusId = root.contains(this.doc.activeElement) ? this.doc.activeElement.id : '';
    root.className = 'av-tr';
    const T = this.T, plan = T.year(state), file = app.trainingPlanFileHtml(state, env);
    if (state.follow && !plan) root.innerHTML = this.hero('Your plan is on its way', 'It comes with the next sync from your other device.') + file;
    else if (form && plan) root.innerHTML = this.hero('Your plan', 'It follows what you really do.') + file + (app.trainingUsesForm(state, env) ? this.form(state, env) : '');
    else if (form) root.innerHTML = this.hero(on ? 'Shape your plan' : 'Lift, ride and run', on ? 'What you already did this week is counted.' : 'One plan for all three. It adjusts to what you really do.') + file + this.form(state, env);
    else {
      const now = this.now(), info = now.week.info, part = this.parts().some((p) => p.route === cur.route) ? cur.route : 'train/my';
      if (part === 'train/my/week') {
        const off = app.trainingWeekOffset(state, env);
        root.innerHTML = this.week(off ? T.viewWeek(state, T.addDays(now.week.monday, 7 * off), env) : now.week, state, env) + this.tiredness(env);
      } else if (part === 'train/my/plan') root.innerHTML = app.trainingCoachHtml(state, env) + app.trainingYearHtml(state, env, { w: Math.min(640, this.doc.documentElement.clientWidth) - 68, h: 210, pad: 46, id: 'avyr' });
      else if (part === 'train/my/goals') root.innerHTML = (plan ? app.trainingStandingHtml(state, env) : '') + this.goals(state, env) + app.trainingWhyHtml();
      else if (plan) {
        const tip = plan.tips[env.today];
        root.innerHTML = (app._planPreview || app._planError ? file : '') + this.yearHero(now, plan) + this.todayHtml(now) + (tip ? `<section class="card av-tr-tip"><h3>For today</h3><p>${esc(tip)}</p></section>` : '') + this.asks(state, env) + this.checkin(state, env);
      } else root.innerHTML = this.hero(T.FOCUS[state.options.focus].label, `${this.tally(now.week)} this week`, info.over ? 'Plan finished' : `Week ${info.index} of ${info.total}${info.light ? ' · a lighter week' : ''}`)
        + this.todayHtml(now) + this.suggestions(state, env) + this.checkin(state, env);
      if (plan) app.maybePlanReview();
    }
    if (focusId) this.doc.getElementById(focusId)?.focus({ preventScroll: true });
    const chrome = [on, ...this.parts().map((p) => p.route)].join();
    if (this._chrome !== chrome) { this._chrome = chrome; if (this.shell.current === cur) this.shell.renderTopbar(cur.page, cur.params); }
    const scene = this.win.ApexNative && this.win.ApexNative.scene;
    if (scene && cur.page.view === 'training') scene.update();
  }

  /** The headline of a dated plan's page. A long one reaches the sun, so yearScene() shades the sky behind it. */
  yearTitle({ env, week }, plan) {
    const event = week.sessions.find((s) => s.event && s.date === env.today);
    return this.T.diff(env.today, plan.start) > 0 || week.info.over ? plan.title : event ? event.flag || event.title : week.info.block || plan.title;
  }

  yearHero(now, plan) {
    const { env, week } = now, i = week.info, days = this.T.diff(env.today, plan.start);
    const title = this.yearTitle(now, plan);
    if (this.waits(now)) return this.hero(title, days === 1 ? 'Tomorrow it begins' : `In ${days} days`, `Starts ${this.day(plan.start)}`);
    if (i.over) return this.hero(title, 'Load your next plan in the settings', 'Plan finished');
    const event = week.sessions.find((s) => s.event && s.date === env.today);
    if (event) return this.hero(title, event.status === 'done' ? 'You did it' : 'Today is the day', `Week ${i.index} of ${i.total}`);
    return this.hero(title, `${this.tally(week)} this week`, i.before ? `Starts ${this.day(plan.start)}` : i.index ? `Week ${i.index} of ${i.total}${i.light ? ' · an easier week' : ''}` : 'The first days');
  }

  day(d, o = { weekday: 'long', day: 'numeric', month: 'long' }) { return new Date(this.T.ms(d)).toLocaleDateString('en-GB', { ...o, timeZone: 'UTC' }); }

  /** "3 done, 2 to go": everything done in a week counts, planned or not. */
  tally(week) {
    const done = week.sessions.filter((s) => s.status === 'done').length + week.extra.length, left = week.sessions.filter((s) => s.status === 'planned').length;
    return [done ? `${done} done` : '', left ? `${left}${done ? '' : left === 1 ? ' session' : ' sessions'} to go` : ''].filter(Boolean).join(', ') || 'Nothing planned';
  }

  hero(title, sub, eyebrow = '') {
    return `<div class="av-hero-text av-tr-hero" data-av-hero="116">${eyebrow ? `<small>${esc(eyebrow)}</small>` : ''}<b>${esc(title).replace(/(\d) (?=(km|min|h)\b)/g, '$1&nbsp;')}</b><small>${esc(sub)}</small>${eyebrow ? '' : '<span class="av-tr-sun" data-av-sun aria-hidden="true"></span>'}</div>`;
  }

  // ------------------------------------------------------------------------------------------------------- today --

  todayHtml(now) {
    const { open, done, next } = this.today(now), { state, env } = now;
    const list = done.length ? `<section class="card av-list av-tr-dones">${done.map((a) => this.done(a, state)).join('')}</section>` : '';
    const when = (d) => (this.T.diff(env.today, d) < 7 ? this.day(d, { weekday: 'long' }) : this.day(d)), waits = this.waits(now);
    const rest = open.length ? '' : `<section class="card av-tr-session" style="--sport:var(--av-sun-2)"><div class="av-tr-top"><span class="av-sport">${icon(done.length ? 'i-check' : 'i-moon')}</span><span class="av-tr-when"><b>Today</b></span></div>
      <h3 class="av-plan-title">${done.length ? 'Done for today' : waits ? 'Today is yours' : 'Rest day'}</h3><p class="av-note">${done.length || waits ? '' : 'Recovery is part of the plan. '}${next ? `Next: ${esc(workoutName(next.title))} on ${when(next.date)}.` : ''}</p></section>`;
    return list + open.map((o) => this.session(o, state, env)).join('') + rest;
  }

  /** One of today's sessions as a poster in its sport's colour. */
  session({ s, x, d, rest }, state, env) {
    const changed = d.action !== 'keep', eased = changed && !rest;
    const why = d.undone ? '' : changed ? `<p class="av-tr-reason">${esc(d.reasons.join(' '))}</p>` : d.reasons.length ? `<p class="av-tr-reason soft">${esc(d.reasons[0])} One mild sign alone is no reason to change the session.</p>` : '';
    const rows = !rest && s.sport === 'lift' ? this.T.liftPlan(x, state, env, { ease: eased }) : null, bar = rows && this.topBarbell(rows);
    const hevy = this.shared.hevy.call(this.app, s, state, env);
    return `<section class="card av-tr-session" style="--sport:${planSport(s).color}">
      <div class="av-tr-top">${tile(s)}<span class="av-tr-when"><b>Today</b><small>${rest ? `Planned: ${esc(workoutName(s.title))}` : `${NAMES[s.sport]}, about ${this.Year.hm(x.min)}`}</small></span>${changed ? `<span class="av-tr-flag">${rest ? 'Rest' : 'Eased'}</span>` : s.flag && !s.event ? `<span class="av-tr-flag soft">${esc(s.flag)}</span>` : ''}</div>
      <h3 class="av-plan-title">${esc(rest ? d.title : workoutName(x.title))}</h3>${why}
      ${bar ? this.barHtml(bar) : ''}
      ${rest ? '' : s.sport === 'ride' ? stageProfile(this.rideSteps(s, x), this.win.VeloMetrics) : ''}${rest ? '' : this.dose(x, state, env, eased)}
      <div class="btn-row av-tr-actions">
        ${x.sport === 'ride' && !rest ? this.shell.companion ? '<p class="av-note">Start this ride on your PC.</p>' : `<button type="button" class="btn btn-start av-big" data-tr="load" data-id="${esc(s.id)}">${icon('i-play')}Start ride</button>` : hevy}
        ${changed ? '<button type="button" class="btn" data-tr="keep">Do the planned session</button>' : d.undone ? '<button type="button" class="btn" data-tr="keep">Ease it after all</button>' : ''}
        ${!s.block ? `<button type="button" class="btn" data-tr="skip" data-v="1" data-id="${esc(s.id)}">Skip</button>${this.app.trainingDeleteButton(s)}` : ''}
      </div>
      ${d.evidence.length ? `<details class="tr-why"><summary>Why</summary><ul>${this.app.trainingEvidenceHtml(d.evidence)}</ul></details>` : ''}</section>`;
  }

  barHtml(bar) { return `<div class="av-tr-bar">${barbellSvg(bar.kg)}<div class="av-bar-text"><b class="num">${esc(bar.kg)}<small>kg</small></b><span>${esc(bar.name)}, ${esc(bar.sets)}</span></div></div>`; }

  /** Exercises: the name with the reason under it, the sets and the weight as figures. */
  lifts(rows) {
    const setsText = (r) => (this.Lift ? this.Lift.setsText(r) : '');
    return `<ul class="av-tr-lifts">${rows.map((r) => {
      const [name, gear] = nameParts(r.name), f = liftFigure(r, setsText);
      return `<li><span class="av-tr-lift"><b>${esc(name)}${gear ? ` <i>${esc(gear)}</i>` : ''}</b>${r.superset ? `<small>Superset ${esc(r.superset)}</small>` : ''}${f.text ? `<small>${esc(f.text)}</small>` : ''}${r.why ? `<small>${esc(r.why)}</small>` : ''}</span>
        <span class="av-tr-fig num">${esc(f.sets)}${f.kg ? `<em>${esc(f.kg)}<small>kg</small></em>` : ''}</span></li>`;
    }).join('')}</ul>`;
  }

  /** Today's lifting on the Today tab: the heaviest bar and what else there is; without a bar, a line per exercise. */
  liftBrief({ x }, now, ease) {
    const rows = this.T.liftPlan(x, now.state, now.env, { ease }), bar = this.topBarbell(rows), name = (r) => nameParts(r.name)[0];
    if (!bar) return `<ul class="av-tr-brief">${rows.map((r) => { const f = liftFigure(r); return `<li><span>${esc(name(r))}</span><b class="num">${esc(f.sets)}${f.kg ? ` <em>${esc(f.kg)} kg</em>` : ''}</b></li>`; }).join('')}</ul>`;
    const also = rows.map(name).filter((n) => n !== bar.name);
    return `<div class="av-tr-bar">${barbellSvg(bar.kg)}<span class="av-tr-onbar"><b class="num">${esc(bar.kg)} kg</b>${esc(bar.name)}, ${esc(bar.sets)}</span></div>${also.length ? `<p class="av-note av-tr-also">Also ${esc(also.length > 3 ? `${also.slice(0, 2).join(', ')} and ${also.length - 2} more` : also.join(', '))}</p>` : ''}`;
  }

  /** A session of the rider's own dated plan: its exact numbers, what the coach changed, and the plan's own words. */
  yearDose(s, state, env, ease) {
    const Y = this.Year, plan = this.T.year(state), note = !ease && s.note ? `<p class="av-note">${esc(s.note)}</p>` : '';
    const coach = s.coach ? `<p class="av-tr-coached">${icon('i-sparkles')}<span>${esc(s.coach)}${s.was && s.was.title !== s.title ? ` Your plan had: ${esc(Y.lower(s.was.title))}.` : s.was && s.was.min !== s.min ? ` Your plan had ${esc(Y.hm(s.was.min))}.` : ''}</span></p>` : '';
    if (s.sport === 'lift') {
      const lift = plan.lifts[s.lift], rir = Y.rir(plan, s), left = rir.length > 1 && rir[0] !== rir[1] ? `${rir[0]}–${rir[1]} reps` : `${rir[0]} rep${rir[0] === 1 ? '' : 's'}`;
      return this.lifts(this.T.liftPlan(s, state, env, { ease })) + (this.T.customLift(s, state) ? `<p class="av-note">Your version, made with the coach. <button type="button" class="link-btn" data-tr="uncustom" data-id="${esc(s.id)}">Back to the planned exercises</button></p>`
        : `<p class="av-note">Stop each set with ${left} left.${lift.finish && !ease ? ` ${esc(lift.finish)}` : ''}</p>${note}`);
    }
    if (s.sport === 'run') return `${coach}<div class="av-tr-run"><b class="num">${Y.n1(s.km)}<small>km</small></b><span>easily, about ${s.min} min</span></div><p class="av-note">Walk 5 minutes before and after. Slowly enough to speak in full sentences${plan.rules.runCap ? `, under ${plan.rules.runCap} bpm` : ''}.</p>${note}`;
    const t = Y.rideText(s, env.ftp);
    return `${coach}<p class="av-tr-main">${esc(t.main).replace(/(\d) (s|W|min|h)\b/g, '$1&nbsp;$2')}</p>${t.detail ? `<p class="av-note">${esc(t.detail)}</p>` : ''}${note}`;
  }

  dose(s, state, env, ease = false) {
    if (s.year && this.T.year(state)) return this.yearDose(s, state, env, ease);
    if (s.sport === 'lift') {
      const own = this.T.customLift(s, state);
      return this.lifts(this.T.liftPlan(s, state, env, { ease })) + (own ? `<p class="av-note">Your version, made with the coach. <button type="button" class="link-btn" data-tr="uncustom" data-id="${esc(s.id)}">Back to the planned exercises</button></p>`
        : '<p class="av-note">Weights are for your best set. Warm up first, and keep about two reps in reserve.</p>');
    }
    if (s.sport === 'run') {
      if (s.walk) return '<p class="av-note">30 minutes at a pace where you can talk easily.</p>';
      const r = this.T.runProgress(state, env.activities, env.today);
      return `${this.runFigure(r.step)}${this.stairs(r)}<p class="av-note">Walk 5 minutes first, then run slowly enough to talk. ${esc(r.note)}</p>`;
    }
    const feel = { recovery: 'Very light pedalling, just to loosen the legs.', endurance: 'Easy enough to talk in full sentences.', long: 'Long and easy: you can talk all the way.', sweetspot: 'Comfortably hard blocks just below your FTP.', threshold: 'Hard, steady blocks close to your FTP.', vo2max: 'Short, very hard efforts above your FTP with easy pedalling between.', test: 'A ramp test that ends when you cannot hold the power.' };
    return `<p class="av-note">${esc(feel[s.focus] || '')}</p>`;
  }

  /** "6 × 2:30" with the walks between, and the running and walking as a strip. */
  runFigure(step) {
    const T = this.T, [run, walk, n] = T.RUN_STEPS[step - 1], t = (m) => (m % 1 ? `${Math.floor(m)}:${String(Math.round((m % 1) * 60)).padStart(2, '0')}` : String(m));
    const far = step === T.RUN_STEPS.length;
    const parts = walk ? Array.from({ length: n }, () => `<i style="flex-grow:${run}"></i><u style="flex-grow:${walk}"></u>`).join('') : '';
    return `<div class="av-tr-run"><b class="num">${far ? '5<small>km</small>' : `${n > 1 ? `${n} × ` : ''}${t(run)}<small>min</small>`}</b><span>${far ? 'without a break, about 35 min' : n > 1 ? `running, ${t(walk)} min walking between` : 'running easily, no break'}</span></div>
      ${parts ? `<div class="av-tr-strip" aria-hidden="true">${parts}</div>` : ''}`;
  }

  /** The steps up to an easy 5 km, lit as far as the rider has come. */
  stairs({ step, total }) {
    return `<div class="av-tr-stairs" role="img" aria-label="Step ${step} of ${total} to an easy 5 km">${Array.from({ length: total }, (_, i) => `<i class="${i + 1 < step ? 'past' : i + 1 === step ? 'here' : ''}" style="height:${Math.round(18 + 82 * i / Math.max(1, total - 1))}%"></i>`).join('')}</div>
      <div class="av-tr-stairs-text num"><span>Step ${step} of ${total}</span><span>5 km</span></div>`;
  }

  /** Something done today; a run can be rated, which decides when the next step comes. */
  done(a, state) {
    const S = planSport(a), rated = state.rpe[a.id];
    const rate = a.sport === 'run' ? `<label class="av-tr-rate"><span>How hard was it?</span><select class="input-field" id="trRpe_${esc(a.id)}" data-tr-rpe="${esc(a.id)}"><option value="">Rate</option>${[[2, 'Very easy'], [4, 'Easy'], [6, 'Moderate'], [8, 'Hard'], [10, 'All out']].map(([v, t]) => `<option value="${v}"${rated === v ? ' selected' : ''}>${t}</option>`).join('')}</select></label>` : '';
    return `<div class="av-tr-done"><button type="button" class="av-tr-doneb" data-tr="ride" data-id="${esc(a.id)}"><span class="av-sport" style="--sport:${S.color}">${icon(S.icon)}<span class="av-tr-tick">${icon('i-check')}</span></span>
      <span class="av-tr-lift"><b>${esc(workoutName(a.title))}</b><small>Done today</small></span><span class="av-row-figure num">${Math.round(a.min)}<small>min</small></span></button>${rate}</div>`;
  }

  /** The coach waits for a yes: the way to it from Today. */
  asks(state, env) {
    const list = this.T.suggestions(state, env), n = list.length;
    return n ? `<button type="button" class="card av-tr-asks" data-av-part="train/my/plan">${icon('i-sparkles')}<span><b>${n === 1 ? 'The coach suggests a change' : `The coach suggests ${n} changes`}</b><small>${esc(n === 1 ? list[0].title : 'You decide on each one')}</small></span>${icon('i-right')}</button>` : '';
  }

  // ---------------------------------------------------------------------------------------------------- check-in --

  /** Open until both questions are answered; from the next visit it is one line with the answers, a tap from all of it. */
  checkin(state, env) {
    const l = state.log[env.today] || {}, r = env.readiness, known = r && ['green', 'amber', 'red'].includes(r.level);
    if (this.checkDay !== env.today) { this.checkDay = env.today; this.checkOpen = null; } // left open overnight: a new day asks again
    if (this.checkOpen === null) this.checkOpen = !(l.feel && l.legs) || !!l.issue;
    const said = [l.issue ? { pain: 'Pain or injury', ill: 'Ill' }[l.issue] : '', l.feel ? FEEL[l.feel - 1] : '', l.legs ? `legs: ${LEGS[l.legs - 1].toLowerCase()}` : '', l.weight ? `${l.weight} kg` : '', l.protein ? `${l.protein} g protein` : ''].filter(Boolean).join(' · ');
    const ready = known ? `<b class="av-tr-ready ${r.level}">${esc(r.label)}</b>` : '';
    const scale = (key, label, words, mark) => `<div class="av-tr-q"><span>${label}</span><div class="av-tr-scale ${key}" role="group" aria-label="${label}">${words.map((w, i) => `<button type="button" data-tr="${key}" data-v="${i + 1}" aria-pressed="${l[key] === i + 1}" style="--n:${i}">${mark(i)}<small>${w}</small></button>`).join('')}</div></div>`;
    const issue = (v, text, ic) => `<button type="button" class="btn av-tr-issue" data-tr="issue" data-v="${v}" aria-pressed="${l.issue === v}">${icon(ic)}${text}</button>`;
    return `<details class="card av-tr-check"${this.checkOpen ? ' open' : ''}><summary><span><h3>Check-in</h3><small>${[ready, esc(said) || 'How are you today?'].filter(Boolean).join(' · ')}</small></span></summary>
      <p class="av-note">${known ? `${ready} ${esc((r.reasons || []).join('. ') || 'HRV, resting heart rate and sleep look normal for you.')}` : 'No fresh recovery data, so today is judged by how you feel and what you did.'}</p>
      ${scale('feel', 'How do you feel?', FEEL, () => '<i><s></s></i>')}
      ${scale('legs', 'Leg soreness', LEGS, (n) => `<i>${Array.from({ length: 5 }, (_, k) => `<s${k <= n ? ' class="on"' : ''}></s>`).join('')}</i>`)}
      <div class="av-tr-q"><span>Anything wrong?</span><div class="btn-row av-tr-issues" role="group" aria-label="Pain or illness">${issue('pain', 'Pain or injury', 'i-activity')}${issue('ill', 'Ill', 'i-moon')}</div></div>
      ${l.issue ? `<p class="av-note">${l.issue === 'pain' ? 'Pain that lasts more than a few days, or changes how you walk, is worth showing to a physiotherapist.' : 'Rest until you feel well. See a doctor for fever, chest pain or trouble breathing.'}</p>` : ''}
      <div class="av-tr-two"><label class="av-tr-num"><span>Weight</span><input type="number" id="trWeight" data-tr-log="weight" min="30" max="250" step="0.1" inputmode="decimal" value="${l.weight || ''}" placeholder="–" aria-label="Weight in kg"><em>kg</em></label>
        <label class="av-tr-num"><span>Protein</span><input type="number" id="trProtein" data-tr-log="protein" min="0" max="500" step="1" inputmode="numeric" value="${l.protein || ''}" placeholder="–" aria-label="Protein in grams"><em>g</em></label></div>
      <button type="button" class="btn av-tr-ask" data-tr="coach">${icon('i-sparkles')}Ask the coach</button></details>`;
  }

  suggestions(state, env) {
    const list = this.T.suggestions(state, env);
    if (!list.length) return '';
    return `<section class="card av-tr-sgs"><div class="av-tr-head"><h3>Suggested changes</h3></div>${list.map((s) => this.suggestion(s)).join('')}</section>`;
  }

  suggestion(s) {
    return `<div class="av-tr-sg"><b>${esc(s.title)}</b>${s.reason ? `<p class="av-note">${say(s.reason)}</p>` : ''}
      <div class="btn-row">${s.type === 'end' ? '<button type="button" class="btn btn-primary btn-grow" data-tr="settings">Choose the next goal</button>' : `<button type="button" class="btn btn-primary btn-grow" data-tr="accept" data-id="${esc(s.key)}">Accept</button>`}<button type="button" class="btn btn-grow" data-tr="dismiss" data-id="${esc(s.key)}">No thanks</button></div>
      ${(s.evidence || []).length ? `<details class="tr-why"><summary>Why</summary><ul>${this.app.trainingEvidenceHtml(s.evidence)}</ul></details>` : ''}</div>`;
  }

  // ---------------------------------------------------------------------------------------------------- the week --

  week(week, state, env) {
    const T = this.T, app = this.app, off = app.trainingWeekOffset(state, env), [lo, hi] = app.trainingWeekLimits(state, env), info = week.info, year = info.year && !info.before && !info.over;
    const short = this.day(week.monday, { day: 'numeric', month: 'short' });
    const label = off === 0 ? 'This week' : off === 1 ? 'Next week' : `Week of ${short}`;
    const item = (sport, title, sub, state_, attrs) => `<button type="button" class="av-tr-item ${state_}" style="--sport:${planSport({ sport }).color}" ${attrs}><span class="av-tr-dot">${icon(planSport({ sport }).icon)}${state_.includes('done') ? `<span class="av-tr-tick">${icon('i-check')}</span>` : ''}</span><span><b>${esc(workoutName(title))}</b><small class="num">${sub}</small></span></button>`;
    const days = Array.from({ length: 7 }, (_, i) => T.addDays(week.monday, i)).map((d) => {
      const own = week.sessions.filter((s) => (s.status === 'done' ? s.doneOn : s.date) === d), extra = week.extra.filter((a) => a.day === d), open = own.find((s) => s.id === app._trOpen);
      const items = own.map((s) => item(s.sport, s.title, s.status === 'done' ? `${s.actualMin} min, done` : { missed: 'Missed', skipped: 'Skipped' }[s.status] || this.Year.hm(s.min), s.status, `data-tr="open" data-id="${esc(s.id)}" aria-expanded="${app._trOpen === s.id}"`))
        .concat(extra.map((a) => item(a.sport, a.title, `${Math.round(a.min)} min, done`, 'done extra', `data-tr="ride" data-id="${esc(a.id)}"`)));
      return `<div class="av-tr-day${d === env.today ? ' today' : ''}${items.length ? '' : ' rest'}"><span class="av-tr-date">${T.DAY_NAMES[T.dow(d)]}<b class="num">${Number(d.slice(8))}</b></span><div class="av-tr-items">${items.join('') || '<span class="av-note">Rest</span>'}</div></div>${open ? app.trainingDetailHtml(open, week, state, env) : ''}`;
    }).join('');
    const meta = year ? [info.index ? `Week ${info.index}` : 'First days', info.block, info.light ? 'easier week' : '', off > 0 ? '' : this.tally(week)].filter(Boolean).map(esc).join(' · ')
      : `${off > 0 ? 'A preview: planned again from what you do until then' : this.tally(week)}${info.light ? ' · a lighter week' : ''}`;
    return `<section class="card av-tr-weekc" id="trWeek"><div class="av-tr-head"><div><h3>${label}</h3><small>${meta}</small></div>
      <div class="av-tr-nav"><button type="button" class="btn" id="trPrev" data-tr="week" data-v="-1" aria-label="Previous week"${off <= lo ? ' disabled' : ''}>${icon('i-left')}</button><button type="button" class="btn" id="trNext" data-tr="week" data-v="1" aria-label="Next week"${off >= hi ? ' disabled' : ''}>${icon('i-right')}</button></div></div>
      <div class="tr-week">${days}</div>${Math.abs(off) > 1 ? '<button type="button" class="btn av-tr-back" data-tr="week" data-v="0">Back to this week</button>' : ''}</section>`;
  }

  // ------------------------------------------------------------------------------------------- tiredness and goals --

  /** Where earlier sessions still sit, coloured on a body: legs, upper body, heart and lungs, and running impact. */
  tiredness(env) {
    const F = this.T.fatigue(env.activities, env.today), word = { low: 'Fresh', some: 'Some left', high: 'High' };
    const parts = [['cardio', 'Heart and lungs'], ['upper', 'Upper body'], ['legs', 'Legs'], ['impact', 'Running impact']];
    const both = (svg) => svg + `<g transform="matrix(-1 0 0 1 120 0)">${svg}</g>`;
    const body = `<svg class="av-tr-body" viewBox="0 0 120 232" aria-hidden="true"><defs><linearGradient id="avBodyLight" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="#fff" stop-opacity=".28"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".2"/></linearGradient></defs>
      <circle cx="60" cy="17" r="13.5" class="skin"/><path class="skin" d="M53 28h14v10H53z"/>
      <g class="${F.upper.level}">${both('<path d="M60.5 38H49c-4 2.5-9 3.5-13 5.5-4 2-6 5-6.5 9.5L39 60l3.5 24c.6 5 .4 9-.5 14h18.5z"/><path class="limb" d="M34 53 27.5 80" stroke-width="13"/><path class="limb" d="M27 83 25.5 106" stroke-width="10"/>')}</g>
      ${both('<circle cx="25" cy="116" r="5.5" class="skin"/>')}
      <g class="${F.legs.level}">${both('<path d="M42 102h18.5v14l-3 6-4 38H41l-4-34c-.4-9 1.5-17 5-24z"/>')}</g>
      <g class="${F.impact.level}">${both('<path d="M41.5 165h12.5c1 12-.5 25-2.5 42H43c-3-15-4-29-1.5-42z"/><path d="M42 211h10.5v7c0 3-1.5 5-4.5 5H34c-3 0-3.5-3-1-4.5 4-2.400 7.5-4 9-7.5z"/>')}</g>
      <path d="M36 43.5c4-2 9-3 13-5.5h22c4 2.5 9 3.5 13 5.5 4 2 6 5 6.5 9.5L81 60l-3.5 24c-.6 5-.4 9 .5 14H42c.9-5 1.1-9 .5-14L39 60l-9.5-7c.5-4.5 2.5-7.5 6.5-9.5z" style="fill:url(#avBodyLight)"/>
      <path class="heart ${F.cardio.level}" d="M67 74.5c-6-4.200-9.5-7.5-9.5-11.700a5.100 5.100 0 0 1 9.5-2.600 5.100 5.100 0 0 1 9.5 2.600c0 4.200-3.5 7.5-9.5 11.700z"/></svg>`;
    return `<section class="card av-tr-tired"><div class="av-tr-head"><h3>Tiredness left</h3></div><div class="av-tr-tired-row">${body}
      <div class="av-tr-levels">${parts.map(([k, n]) => `<div class="${F[k].level}"><span>${n}</span><b>${word[F[k].level]}</b><i style="--w:${Math.max(4, Math.min(100, F[k].pct))}%"></i></div>`).join('')}</div></div>
      <p class="av-note">An estimate from the last ten days${Object.values(F).some((f) => f.personal) ? ', compared with your own past weeks' : ''}. No proven formula joins the three sports.</p></section>`;
  }

  goals(state, env) {
    const own = !!this.T.year(state); // "Plan and you" above already shows FTP and running
    const p = this.T.progress(state, env), signed = (v, unit) => `${v > 0 ? '+' : ''}${v}${unit}`;
    const box = (sport, ic, title, value, note) => `<div class="av-tr-goal" style="--sport:${SPORTS[sport].color}"><span>${icon(ic)}${title}</span><b class="num">${value}</b><small>${esc(note)}</small></div>`;
    const lifts = p.lifts.slice(0, 5).map((l) => `<li><span>${esc(nameParts(l.name)[0])}</span><b class="num">${Math.round(l.now)}<small>kg</small></b><em class="num${l.change < 0 ? ' down' : l.change > 0 ? ' up' : ''}">${l.change === null ? 'new' : signed(l.change, '%')}</em></li>`).join('');
    const top = Math.max(11.5, ...p.muscles.map((m) => m.sets));
    return `<section class="card av-tr-goals" id="trGoals"><div class="av-tr-head"><h3>Your goals</h3></div>
      <div class="av-tr-strength" style="--sport:${SPORTS.strength.color}"><span>${icon('i-dumbbell')}Strength</span><b class="num">${p.strength === null ? '–' : signed(p.strength, '<small>%</small>')}</b>
        <small>${p.strength === null ? 'The change shows after about six weeks of lifts with weights.' : 'Estimated one-rep best, against six weeks before'}</small>${lifts ? `<ul>${lifts}</ul>` : ''}</div>
      <div class="av-tr-boxes">
        ${own ? '' : box('ride', 'i-av-bike', 'FTP', p.ftp ? `${Math.round(p.ftp)}<small>W</small>` : '–', p.ftpChange === null ? 'Its change shows after six weeks' : `${signed(p.ftpChange, ' W')} in six weeks`)}
        ${own ? '' : box('run', 'i-av-run', '5 km easily', `${p.run.step}<small>of ${p.run.total} steps</small>`, p.longest ? `Longest run in 30 days: ${p.longest} km` : this.runText(p.run.step))}
        ${box('walk', 'i-user', 'Body weight', p.weight ? `${p.weight}<small>kg</small>` : '–', p.rate === null ? 'Weigh in for two weeks to see the trend' : `${signed(p.rate, '%')} a week`)}
        ${box('mobility', 'i-heart', 'Protein a day', p.protein ? `${p.protein}<small>g</small>` : '–', p.proteinGoal ? `Aim for about ${p.proteinGoal} g` : 'Log it in the check-in')}
      </div>
      <h4>Hard sets per muscle a week</h4>
      ${p.lifted ? `<div class="av-tr-sets" style="--ten:${(10 / top).toFixed(3)}"><u><em>10</em></u>${p.muscles.map((m) => `<div><b class="num">${m.sets}</b><i class="${m.sets >= 10 ? 'full' : ''}" style="height:${Math.max(3, m.sets / top * 100).toFixed(1)}%"></i></div>`).join('')}</div><div class="av-tr-sets-text" aria-hidden="true">${p.muscles.map((m) => `<span>${m.label}</span>`).join('')}</div>
        <p class="av-note">Four-week average, main muscle of each lift only. About 10 a week is a good target.</p>` : '<p class="av-note">Sync Hevy, or record lifting with sets, to see this.</p>'}
      ${p.notes.length ? `<ul class="av-tr-notes">${p.notes.map((n) => `<li>${esc(n.text)}</li>`).join('')}</ul>` : ''}</section>`;
  }

  // --------------------------------------------------------------------------------------------- setting up a plan --

  form(state, env) {
    const T = this.T, o = state.options, on = !!state.startedAt;
    const count = (id, sport, value, max) => `<div class="av-tr-count">${tile({ sport })}<div><span>${NAMES[sport]}<small>a week</small></span><input type="hidden" id="${id}" value="${value}">
      <div class="av-tr-nums" role="group" aria-label="${NAMES[sport]} sessions a week">${Array.from({ length: max + 1 }, (_, n) => `<button type="button" class="num${n === value ? ' active' : ''}" style="--sport:${planSport({ sport }).color}" data-av-count="${id}" data-v="${n}" aria-pressed="${n === value}">${n}</button>`).join('')}</div></div></div>`;
    const select = (id, label, value, list) => `<label class="av-tr-field"><span>${label}</span><select id="${id}" class="input-field">${list.map(([v, t]) => `<option value="${v}"${String(v) === String(value) ? ' selected' : ''}>${t}</option>`).join('')}</select></label>`;
    return `<form class="av-tr-form" id="trForm">
      <section class="card"><div class="av-tr-head"><h3>What matters most now</h3></div>
        <div class="av-tr-focus">${Object.entries(T.FOCUS).map(([k, f]) => `<button type="button" class="${o.focus === k ? 'active' : ''}" style="--sport:${SPORTS[GOALS[k][1]].color}" data-tr="focus" data-v="${k}" aria-pressed="${o.focus === k}">${icon(GOALS[k][0])}<b>${f.label}</b></button>`).join('')}</div>
        <p class="av-note">Your main goal is planned first; the others keep going at a lower dose.</p></section>
      <section class="card"><div class="av-tr-head"><h3>Sessions a week</h3></div>${count('trLifts', 'lift', o.lifts, 4)}${count('trRides', 'ride', o.rides, 4)}${count('trRuns', 'run', o.runs, 3)}
        ${env.blockSessions.some((s) => s.date >= env.today) ? '<p class="av-note">Your cycling plan from the coach is active, so its rides are used here instead of new ones.</p>' : ''}</section>
      <section class="card"><div class="av-tr-head"><h3>Days you can train</h3></div>
        <div class="av-tr-days">${T.DAY_NAMES.map((d, i) => `<button type="button" class="${o.days.includes(i) ? 'active' : ''}" data-tr="day" data-v="${i}" aria-pressed="${o.days.includes(i)}">${d}</button>`).join('')}</div>
        <div class="av-tr-fields">${select('trWeeks', 'Length', o.weeks, [4, 6, 8, 10, 12, 16].map((w) => [w, `${w} weeks`]))}${select('trRunLevel', 'Running now', o.runLevel, [['auto', 'From my runs'], ['new', 'New to it'], ['5k', '5 km already']])}</div>
        <details class="av-tr-more"${o.hours ? ' open' : ''}><summary>Limit the hours</summary><label class="av-tr-field"><span>Hours a week, at most</span><input type="number" id="trHours" class="input-field" min="1.5" max="20" step="0.5" inputmode="decimal" value="${o.hours || ''}" placeholder="No limit"></label><p class="av-note">Without a limit, recovery decides how much fits.</p></details></section>
      <button type="submit" class="btn btn-primary av-big">${on ? 'Save and plan again' : 'Make my plan'}</button>
      ${on ? '<button type="button" class="btn av-tr-stop" data-tr="stop">Stop this plan</button>' : ''}
    </form>`;
  }
}

export function installTraining({ shell, win = window }) { return new MyTraining({ shell, win }); }
