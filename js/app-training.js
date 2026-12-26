/**
 * APEX VELO // LAB - "My Training" (mixin on VeloApp): one plan for lifting, riding and running.
 *
 * The rules live in js/velo-training.js. This file feeds them the recorded activities, recovery and FTP,
 * draws the page and saves the rider's choices (setting apex_training_v1, joined between devices by VeloSync).
 */
(function () {
  const T = () => VeloTraining;
  const esc = (s) => VeloApp.esc(s);
  const icon = (id) => `<svg class="ic" aria-hidden="true"><use href="#i-${id}"/></svg>`;
  const SPORT = { lift: { icon: 'dumbbell', color: 'var(--violet)', name: 'Lifting' }, ride: { icon: 'crank', color: 'var(--cyan)', name: 'Riding' }, run: { icon: 'footsteps', color: 'var(--lime)', name: 'Running' }, other: { icon: 'activity', color: 'var(--text-3)', name: 'Other' } };
  const RIDE = {
    recovery: 'Very light pedalling, just to loosen the legs.', endurance: 'Easy enough to talk in full sentences.', long: 'Long and easy: you can talk all the way.',
    sweetspot: 'Comfortably hard blocks just below your FTP.', threshold: 'Hard, steady blocks close to your FTP.', vo2max: 'Short, very hard efforts above your FTP with easy pedalling between.', test: 'A ramp test that ends when you cannot hold the power.'
  };
  const SYSTEMS = [['legs', 'Legs'], ['upper', 'Upper body'], ['cardio', 'Heart and lungs'], ['impact', 'Running impact']];
  const FEEL = ['Very tired', 'Tired', 'Normal', 'Good', 'Great'];
  const SORE = ['Fresh', 'Slight', 'Some', 'Sore', 'Very sore'];
  const HEVY_SENT_KEY = 'apex_hevy_sent'; // { lifting day: { id: session, sig: what was sent } }, on this device only
  const today = () => VeloMetrics.localDateKey(new Date());
  const fmtDay = (day, opts = { weekday: 'long' }) => new Date(T().ms(day)).toLocaleDateString('en-US', { ...opts, timeZone: 'UTC' });
  const shortDay = (day) => fmtDay(day, { month: 'short', day: 'numeric' });
  const signed = (v, unit = '') => `${v > 0 ? '+' : ''}${v}${unit}`;

  Object.assign(VeloApp.prototype, {
    // ------------------------------------------------------------------ data --
    trainingState() {
      let raw = null;
      try { raw = localStorage.getItem(VeloTraining.KEY); } catch (e) { /* storage blocked */ }
      if (!this._training || this._trainingRaw !== raw) { this._training = T().parse(raw); this._trainingRaw = raw; }
      return this._training;
    },
    saveTraining(state) {
      if (state === this._training) return;
      const raw = JSON.stringify(T().compact(state, today()));
      try { localStorage.setItem(VeloTraining.KEY, raw); this._trainingRaw = raw; } catch (e) { this.showToast('Your training plan could not be saved in this browser.', 'error'); }
      this._training = state;
      if (this.scheduleAutoBackup) this.scheduleAutoBackup();
    },

    /** Recorded activities in the shape js/velo-training.js works with. */
    trainingActivities(state) {
      const now = today(), old = T().addDays(now, -130), start = state.startedAt ? T().addDays(state.startedAt, -42) : old;
      const from = start < old ? start : old;
      const cache = this._trainingActs || (this._trainingActs = new WeakMap()), out = [];
      for (const r of this.completedWorkouts || []) {
        const day = r && VeloMetrics.localDateKey(r.date);
        if (!day || day < from || day > now) continue;
        let a = cache.get(r);
        if (!a || a.day !== day || a.min !== (Number(r.duration) || 0) / 60) {
          const sport = VeloMetrics.isCycling(r) ? 'ride' : r.activityType === 'strength' ? 'lift' : r.activityType === 'run' ? 'run' : 'other';
          a = {
            id: String(r.id), day, sport, min: (Number(r.duration) || 0) / 60, title: r.title || SPORT[sport].name,
            km: Number(r.distanceKm) || (Number(r.totalDistanceMeters) || 0) / 1000, tss: Number(r.tss) || 0, ifac: Number(r.if) || 0, load: Number(r.strengthTss) || 0,
            heavyLegs: sport === 'lift' && !!(r.heavyLegs || Number(r.strengthTss) >= 45), avgHr: Number(r.avgHr) || 0, watts: Number(r.np || r.avgWatts) || 0, lifts: []
          };
          if (sport === 'lift') try { a.lifts = VeloStrengthAnalytics.parseExercises(r) || []; } catch (e) { /* no set details */ }
          cache.set(r, a);
        }
        out.push(a);
      }
      return out;
    },

    /** Rides of an active cycling plan: they stand in for the rides of the combined week. */
    trainingBlockRides() {
      const bp = this.blockPlanner;
      if (!bp || !bp.block) return [];
      return bp.allSessions().map((s) => ({ id: s.id, date: s.date, sport: 'ride', kind: s.key ? 'key' : 'easy', focus: s.focus, title: s.title, min: s.durationMin, hard: !!s.key || s.focus === 'test', heavyLegs: false, block: true, skipped: s.status === 'skipped' }));
    },

    trainingEnv(state = this.trainingState()) {
      const p = this.activeProfile || {};
      let readiness = null;
      try { readiness = this.healthReadiness ? this.healthReadiness() : null; } catch (e) { /* recovery data is optional */ }
      return {
        today: today(), activities: this.trainingActivities(state), readiness, blockSessions: this.trainingBlockRides(), ftp: Number(p.ftp) || 0, weightKg: Number(p.weightKg) || 0,
        ftpHistory: (Array.isArray(p.ftpHistory) ? p.ftpHistory : []).map((h) => ({ day: VeloMetrics.localDateKey(h.date), ftp: Number(h.ftp) }))
      };
    },

    /** State and surroundings, with this week planned and saved when a plan is running. */
    trainingNow() {
      let state = this.trainingState();
      const env = this.trainingEnv(state);
      const next = T().ensureWeek(state, env);
      if (next !== state) { this.saveTraining(next); state = next; }
      return { state, env };
    },

    /** The combined plan for the AI coach, or '' when there is none. */
    trainingBrief() {
      try { const { state, env } = this.trainingNow(); return [T().brief(state, env), this.ownPlanBrief()].filter(Boolean).join('\n'); } catch (e) { console.warn('Training summary failed', e); return ''; }
    },

    /** The plan the rider pasted for the coach (js/app-lift-coach.js), as part of its data, or ''. */
    ownPlanBrief() {
      const own = this.coachOwnPlan ? this.coachOwnPlan() : '';
      return own ? `THE RIDER'S OWN PLAN (text they pasted; find the week and day that fits the date. Where it differs from the combined plan, this one leads):\n${own}` : '';
    },

    /** Today's open sessions as they stand after the check-in, or null without a plan (the Android app's Today line). */
    trainingToday() {
      const { state, env } = this.trainingNow();
      if (!state.startedAt) return null;
      return T().viewWeek(state, T().mondayOf(env.today), env).sessions.filter((s) => s.date === env.today && s.status === 'planned').map((s) => {
        const d = T().today(s, state, env);
        return { id: s.id, sport: s.sport, title: d.action === 'rest' ? d.title : d.session.title, min: d.session.min };
      });
    },

    /** Open sessions of this week and the next for the Calendar. Rides of a cycling plan are already on it. */
    trainingPlanned() {
      const { state, env } = this.trainingNow();
      if (!state.startedAt) return [];
      const monday = T().mondayOf(env.today);
      return [monday, T().addDays(monday, 7)].flatMap((m) => T().viewWeek(state, m, env).sessions)
        .filter((s) => !s.block && (s.status === 'planned' || s.status === 'missed'))
        .map((s) => ({ id: s.id, date: s.date, title: s.title, durationMin: s.min, status: s.status, sport: s.sport, training: true, tss: s.sport === 'ride' ? VeloBlockPlanner.tssFor(s.focus, s.min) : 0 }));
    },

    trainingCardHtml(s, mini = false) {
      const S = SPORT[s.sport], missed = s.status === 'missed';
      return `<button type="button" class="calendar-ride-card planned tr-cal ${mini ? 'mini' : ''} ${missed ? 'missed' : ''}" data-training="${esc(s.id)}" style="--zc:${S.color}" title="${esc(s.title)}">
        <span class="crc-row">${icon(S.icon)}<span class="crc-title">${esc(s.title)}</span></span>
        <span class="crc-meta num">${missed ? 'Missed' : `Plan - ${s.durationMin} min`}</span></button>`;
    },

    // ---------------------------------------------------------------- events --
    initTrainingUi() {
      const view = document.getElementById('view-training');
      if (!view || typeof VeloTraining === 'undefined') return;
      this.on(view, 'click', (e) => this.onTrainingClick(e));
      this.on(view, 'change', (e) => this.onTrainingChange(e));
      this.on(view, 'submit', (e) => { e.preventDefault(); this.saveTrainingOptions(); });
      this.on(document, 'visibilitychange', () => { if (document.visibilityState === 'visible') this.refreshTraining(); });
      this.renderTraining();
    },

    /** Something the plan depends on changed (an activity, recovery, another device). */
    refreshTraining() { if (this.activeTab === 'training') this.renderTraining(); },

    onTrainingClick(e) {
      const b = e.target.closest('[data-tr]');
      if (!b) return;
      const { tr: act, v, id } = b.dataset, { state, env } = this.trainingNow(), day = env.today;
      const save = (next, msg) => { this.saveTraining(next); this.renderTraining(); this.renderCalendarView(); if (msg) this.showToast(msg, 'success'); };
      const log = (patch) => save({ ...state, log: { ...state.log, [day]: { ...state.log[day], ...patch, at: Date.now() } } });
      if (act === 'feel' || act === 'legs') { const n = Number(v); log({ [act]: state.log[day]?.[act] === n ? null : n }); }
      else if (act === 'issue') log({ issue: state.log[day]?.issue === v ? null : v });
      else if (act === 'keep') { const keep = { ...state.keep, [day]: !state.keep[day] }; save({ ...state, keep }, keep[day] ? 'Back to the planned session.' : 'Eased for today.'); }
      else if (act === 'accept' || act === 'dismiss') {
        const sg = T().suggestions(state, env).find((s) => s.key === id);
        if (!sg) return;
        if (act === 'accept') save(T().accept(state, sg, day), 'Plan changed.'); else save({ ...state, dismissed: { ...state.dismissed, [id]: true } });
      } else if (act === 'week') { this._trWeek = Math.max(-12, Math.min(3, (this._trWeek || 0) + Number(v))); this._trOpen = null; this.renderTraining(); }
      else if (act === 'open') { this._trOpen = this._trOpen === id ? null : id; this.renderTraining(); }
      else if (act === 'skip') this.changeTrainingSession(id, { skipped: v === '1' });
      else if (act === 'load') this.loadTrainingRide(id);
      else if (act === 'hevy') this.sendTrainingToHevy(id);
      else if (act === 'tailor') { this.openCoach('lift', { text: '' }); if (this.renderLiftBase) { this.renderLiftBase(id); this.updateCoachGoButton(); } }
      else if (act === 'uncustom') save({ ...state, custom: { ...state.custom, [id]: { at: Date.now() } } }, 'Back to the planned exercises.');
      else if (act === 'ride') this.showRideSummaryById(id);
      else if (act === 'settings') { this._trSettings = !this._trSettings; this.renderTraining(); if (this._trSettings) document.getElementById('trForm')?.scrollIntoView({ block: 'nearest' }); }
      else if (act === 'day') { b.classList.toggle('active'); b.setAttribute('aria-pressed', String(b.classList.contains('active'))); }
      else if (act === 'focus') document.querySelectorAll('#trForm [data-tr="focus"]').forEach((x) => { x.classList.toggle('active', x === b); x.setAttribute('aria-pressed', String(x === b)); });
      else if (act === 'coach') this.openCoach('chat', { text: 'Look at my combined plan for this week and what I have done so far. What matters most today, and what should I watch?' });
      else if (act === 'stop') {
        if (!confirm('Stop this plan? Your recorded activities and daily check-ins are kept.')) return;
        this._trSettings = false;
        save({ ...state, startedAt: null, optAt: Date.now(), weeks: {} }, 'Plan stopped.');
      }
    },

    onTrainingChange(e) {
      const el = e.target, { state, env } = this.trainingNow(), day = env.today;
      if (el.dataset.trLog) {
        const key = el.dataset.trLog, n = Number(el.value), [lo, hi] = key === 'weight' ? [30, 250] : [0, 500];
        if (el.value !== '' && !(n >= lo && n <= hi)) { this.showToast(key === 'weight' ? 'Enter a weight between 30 and 250 kg.' : 'Enter protein between 0 and 500 g.', 'warning'); el.value = state.log[day]?.[key] || ''; return; }
        this.saveTraining({ ...state, log: { ...state.log, [day]: { ...state.log[day], [key]: el.value === '' ? null : n, at: Date.now() } } });
        // Only the goals use these: redrawing the rest would take the focus, or a click that is under way.
        const goals = document.getElementById('trGoals');
        if (goals) goals.outerHTML = this.trainingProgressHtml(this.trainingState(), env);
      } else if (el.dataset.trMove) this.changeTrainingSession(el.dataset.trMove, { date: el.value });
      else if (el.dataset.trRpe) {
        const rpe = { ...state.rpe };
        rpe[el.dataset.trRpe] = Number(el.value) || 0; // 0, not removed: another device's copy would bring it back
        this.saveTraining({ ...state, rpe });
        this.renderTraining();
      }
    },

    /** The rider's own change to one session of the current week. */
    changeTrainingSession(id, patch) {
      const { state, env } = this.trainingNow(), monday = T().mondayOf(env.today), week = state.weeks[monday];
      if (!week || !week.sessions.some((s) => s.id === id)) return;
      this.saveTraining({ ...state, weeks: { ...state.weeks, [monday]: { ...week, at: Date.now(), sessions: T().withChanges(week.sessions, [{ id, ...patch }]) } } });
      this.renderTraining();
      this.renderCalendarView();
    },

    saveTrainingOptions() {
      const val = (id) => document.getElementById(id)?.value;
      const form = document.getElementById('trForm');
      const days = [...form.querySelectorAll('[data-tr="day"].active')].map((b) => Number(b.dataset.v));
      if (days.length < 2) { this.showToast('Pick at least two days you can train.', 'warning'); return; }
      const hours = val('trHours') === '' ? null : Number(val('trHours'));
      if (hours !== null && !(hours >= 1.5 && hours <= 20)) { this.showToast('Enter between 1.5 and 20 hours a week, or leave it empty for no limit.', 'warning'); return; }
      const { state, env } = this.trainingNow(), first = !state.startedAt;
      const options = { focus: form.querySelector('[data-tr="focus"].active')?.dataset.v, weeks: val('trWeeks'), lifts: val('trLifts'), rides: val('trRides'), runs: val('trRuns'), hours, days, runLevel: val('trRunLevel') };
      if (![options.lifts, options.rides, options.runs].some((n) => Number(n) > 0)) { this.showToast('Plan at least one session a week.', 'warning'); return; }
      // A finished block starts again at week 1.
      const over = state.startedAt && T().weekInfo(state, T().mondayOf(env.today)).over;
      this.saveTraining(T().changeOptions(over ? { ...state, startedAt: env.today } : state, options, env));
      this._trSettings = false; this._trWeek = 0; this._trOpen = null;
      this.renderTraining();
      this.renderCalendarView();
      document.getElementById('view-training').scrollIntoView({ block: 'start' });
      this.showToast(first ? 'Your plan is ready.' : 'Plan updated. What you already did this week is counted.', 'success');
    },

    /** What a planned lifting session asks for now, eased when today calls for it. Null when it is not to be done. */
    trainingLift(s, state, env) {
      const d = s.date === env.today && s.status === 'planned' ? T().today(s, state, env) : null;
      if (d && d.action === 'rest') return null;
      const eased = !!d && d.action !== 'keep', rows = T().liftPlan(d ? d.session : s, state, env, { ease: eased });
      return { eased, rows, sig: JSON.stringify([s.id, s.date, eased, rows.map((x) => [x.hevyName, x.sets, x.target, x.weight, ...(x.setList ? [x.setList] : [])])]) };
    },

    hevySent() { try { return JSON.parse(localStorage.getItem(HEVY_SENT_KEY)) || {}; } catch (e) { return {}; } },

    trainingHevyButton(s, state, env) {
      if (s.sport !== 'lift' || s.status !== 'planned' || T().mondayOf(s.date) !== T().mondayOf(env.today)) return '';
      const lift = this.trainingLift(s, state, env);
      if (!lift) return '';
      const sent = this.hevySent()[s.kind], same = !!sent && sent.sig === lift.sig, busy = this._hevySending === s.id;
      return `<button type="button" class="btn ${same ? '' : 'btn-primary'}" data-tr="hevy" data-id="${esc(s.id)}"${busy ? ' disabled' : ''}>${icon(same && !busy ? 'check' : 'upload')}${busy ? 'Sending...' : same ? 'Sent to Hevy' : sent && sent.id === s.id ? 'Update in Hevy' : 'Send to Hevy'}</button><button type="button" class="btn" data-tr="tailor" data-id="${esc(s.id)}">${icon('sparkles')}Change with the coach</button>`;
    },

    /** Sends one planned lifting session to Hevy as a routine. Each lifting day keeps one routine, updated every time. */
    /** Remembers which version of a planned lifting session is in Hevy, for the button in My Training. */
    markSentToHevy(s, state, env) {
      const lift = this.trainingLift(s, state, env);
      if (lift) try { localStorage.setItem(HEVY_SENT_KEY, JSON.stringify({ ...this.hevySent(), [s.kind]: { id: s.id, sig: lift.sig } })); } catch (e) { /* the button just says Send again */ }
    },
    /** Makes or updates the routine "Apex: <title>" in Hevy. Returns { routine, missing }; throws with words for the rider. */
    async postRoutineToHevy({ title, day, rows, eased }) {
      const ask = async (path, options) => {
        let r;
        try { r = await fetch(path, { cache: 'no-store', ...options }); } catch (e) { throw new Error('The app server is not running, so nothing was sent to Hevy.'); }
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || `Hevy did not answer (HTTP ${r.status}).`);
        return j;
      };
      const { exercises } = await ask('api/hevy/exercises');
      const made = VeloHevySync.buildRoutine({ title, day, rows, list: exercises, eased });
      if (!made.routine.exercises.length) throw new Error('None of these exercises are in your Hevy list.');
      await ask('api/hevy/routine', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(made.routine) });
      return made;
    },
    async sendTrainingToHevy(id) {
      if (this._hevySending || this._liftSending) return;
      if (window.__APEX_DEMO_MODE__) { this.showToast('Hevy is not connected in Demo mode.', 'info'); return; }
      const { state, env } = this.trainingNow(), s = T().viewWeek(state, T().mondayOf(env.today), env).sessions.find((x) => x.id === id);
      const lift = s && s.sport === 'lift' && s.status === 'planned' ? this.trainingLift(s, state, env) : null;
      if (!lift) return;
      this._hevySending = id;
      this.renderTraining();
      try {
        const { routine, missing } = await this.postRoutineToHevy({ title: T().LIFT_DAYS[s.kind].title, day: fmtDay(s.date), rows: lift.rows, eased: lift.eased });
        this.markSentToHevy(s, state, env);
        this.showToast(`In Hevy under Routines: "${routine.title}".${missing.length ? ` Not in your Hevy list, so left out: ${missing.join(', ')}.` : ''}`, missing.length ? 'warning' : 'success');
      } catch (e) {
        this.showToast(e.message, 'warning');
      } finally {
        this._hevySending = null;
        this.refreshTraining();
      }
    },

    /** Loads a planned ride, eased for today when needed, into the cockpit. */
    loadTrainingRide(id) {
      const { state, env } = this.trainingNow();
      const s = [0, 7].flatMap((n) => T().viewWeek(state, T().addDays(T().mondayOf(env.today), n), env).sessions).find((x) => x.id === id);
      if (!s) return;
      const ride = s.date === env.today ? T().today(s, state, env).session : s;
      if (s.block && !ride.eased) { this.loadBlockSession(s.id); return; }
      const focus = ride.focus === 'long' || ride.focus === 'test' ? 'endurance' : ride.focus;
      const { workout } = this.aiCoach.buildWorkout(focus, this.aiCoach.getPhysiologicalContext(focus, ride.min, 'ftp'));
      this.loadWorkoutObjectIntoCockpit({ ...workout, id: `tr_${s.id}_${Date.now()}`, title: `${ride.title} (${ride.min}m)` });
      this.showToast('Ride loaded - press START when ready.', 'success');
    },

    // --------------------------------------------------------------- drawing --
    renderTraining() {
      const root = document.getElementById('trainingBody');
      if (!root) return;
      const { state, env } = this.trainingNow(), on = !!state.startedAt;
      const setBtn = document.getElementById('btnTrainingSettings');
      if (setBtn) { setBtn.hidden = !on; setBtn.setAttribute('aria-expanded', String(!!this._trSettings)); }
      this.setText('trainingSub', on ? this.trainingSubtitle(state, env) : 'Lifting, riding and running in one week that adjusts to what you really do.');
      const focusId = root.contains(document.activeElement) ? document.activeElement.id : '';
      if (!on) root.innerHTML = this.trainingFormHtml(state, env);
      else {
        const week = T().viewWeek(state, T().addDays(T().mondayOf(env.today), 7 * (this._trWeek || 0)), env);
        root.innerHTML = `${this._trSettings ? this.trainingFormHtml(state, env) : ''}
          <div class="tr-grid"><div class="tr-main">${this.trainingTodayHtml(state, env)}${this.trainingSuggestionsHtml(state, env)}${this.trainingWeekHtml(week, state, env)}</div>
          <div class="tr-side">${this.trainingCheckinHtml(state, env)}${this.trainingLoadHtml(env)}</div></div>
          ${this.trainingProgressHtml(state, env)}${this.trainingWhyHtml()}`;
      }
      if (focusId) document.getElementById(focusId)?.focus({ preventScroll: true });
    },

    trainingSubtitle(state, env) {
      const i = T().weekInfo(state, T().mondayOf(env.today));
      return `${T().FOCUS[state.options.focus].label} - week ${i.index} of ${i.total}${i.light ? ', a lighter week' : ''}`;
    },

    trainingFormHtml(state, env) {
      const o = state.options, on = !!state.startedAt;
      const sel = (id, label, value, list) => `<label class="field"><span>${label}</span><select id="${id}" class="input-field">${list.map(([v, t]) => `<option value="${v}"${String(v) === String(value) ? ' selected' : ''}>${t}</option>`).join('')}</select></label>`;
      const n = (max) => Array.from({ length: max + 1 }, (_, i) => [i, i === 0 ? 'None' : String(i)]);
      return `<form class="card tr-form" id="trForm">
        <h3 class="card-title">${on ? 'Plan settings' : 'Set up your plan'}</h3>
        <div class="field"><span>What matters most now</span><div class="tr-pills">${Object.entries(T().FOCUS).map(([k, f]) => `<button type="button" class="day-chip ${o.focus === k ? 'active' : ''}" data-tr="focus" data-v="${k}" aria-pressed="${o.focus === k}">${f.label}</button>`).join('')}</div></div>
        <p class="field-help">The other goals keep going at a lower dose. Your main goal is planned first. Without an hours limit, recovery decides how much fits.</p>
        <div class="tr-fields">
          ${sel('trLifts', 'Lifting a week', o.lifts, n(4))}${sel('trRides', 'Rides a week', o.rides, n(4))}${sel('trRuns', 'Runs a week', o.runs, n(3))}
          <label class="field"><span>Hours limit</span><input type="number" id="trHours" class="input-field" min="1.5" max="20" step="0.5" inputmode="decimal" value="${o.hours || ''}" placeholder="No limit"></label>
          ${sel('trWeeks', 'Length', o.weeks, [4, 6, 8, 10, 12, 16].map((w) => [w, `${w} weeks`]))}
          ${sel('trRunLevel', 'Running now', o.runLevel, [['auto', 'Judge from my runs'], ['new', 'New to running'], ['5k', 'I run 5 km already']])}
        </div>
        ${env.blockSessions.some((s) => s.date >= env.today) ? '<p class="field-help">Your cycling plan from the AI Coach is active, so its rides are used here instead of new ones.</p>' : ''}
        <div class="field"><span>Days you can train</span><div class="tr-pills tr-days">${T().DAY_NAMES.map((d, i) => `<button type="button" class="day-chip ${o.days.includes(i) ? 'active' : ''}" data-tr="day" data-v="${i}" aria-pressed="${o.days.includes(i)}">${d}</button>`).join('')}</div></div>
        <div class="btn-row"><button type="submit" class="btn btn-primary">${on ? 'Save and plan again' : 'Make my plan'}</button>${on ? '<button type="button" class="btn" data-tr="settings">Cancel</button><button type="button" class="btn btn-ghost" data-tr="stop">Stop this plan</button>' : ''}</div>
      </form>`;
    },

    trainingEvidenceHtml(keys) {
      return keys.map((k) => T().EVIDENCE[k]).filter(Boolean).map((e) => `<li><b>${esc(e.topic)}.</b> ${esc(e.plain)} <span class="tr-ref">${esc(e.refs.join('; '))}${e.refs.length ? ' - ' : ''}${esc(T().GRADES[e.grade])}</span></li>`).join('');
    },

    trainingLiftHtml(rows) {
      return `<ul class="tr-lifts">${rows.map((x) => `<li><div class="tr-lift"><b>${esc(x.name)}</b><span class="num">${esc(VeloLiftCoach.setsText(x))}</span></div>${x.why ? `<small>${esc(x.why)}</small>` : ''}</li>`).join('')}</ul>`;
    },

    /** What a session asks for: exercises, the run steps, or the ride. */
    trainingDoseHtml(s, state, env, ease = false) {
      if (s.sport === 'lift') return this.trainingLiftHtml(T().liftPlan(s, state, env, { ease })) + (T().customLift(s, state) ? `<p class="hint">Your version, made with the coach. <button type="button" class="link-btn" data-tr="uncustom" data-id="${esc(s.id)}">Back to the planned exercises</button></p>` : '<p class="hint">Weights are for your best set. Warm up first, and keep about two reps in reserve.</p>');
      if (s.sport === 'run') {
        if (s.walk) return '<p class="tr-dose">30 minutes at a pace where you can talk easily.</p>';
        const r = T().runProgress(state, env.activities, env.today);
        return `<p class="tr-dose">${esc(T().runText(r.step))}</p><p class="hint">Step ${r.step} of ${r.total}. Walk 5 minutes first, then run slowly enough to talk. ${esc(r.note)}</p>`;
      }
      return `<p class="tr-dose">${esc(RIDE[s.focus] || '')}</p>`;
    },

    trainingTodayHtml(state, env) {
      const week = T().viewWeek(state, T().mondayOf(env.today), env);
      const open = week.sessions.filter((s) => s.date === env.today && s.status === 'planned');
      const done = [...week.sessions.filter((s) => s.status === 'done' && s.doneOn === env.today).map((s) => ({ id: s.activity, sport: s.sport, title: s.actualTitle, min: s.actualMin })),
        ...week.extra.filter((a) => a.day === env.today)];
      const items = open.map((s) => {
        const d = T().today(s, state, env), x = d.session, S = SPORT[s.sport], rest = d.action === 'rest', changed = d.action !== 'keep';
        const why = d.undone ? '' : changed ? `<p class="tr-reason">${esc(d.reasons.join(' '))}</p>` : d.reasons.length ? `<p class="tr-reason soft">${esc(d.reasons[0])} One mild sign alone is no reason to change the session.</p>` : '';
        return `<article class="tr-today" style="--tc:${S.color}">
          <div class="tr-today-head"><span class="tr-ic">${icon(S.icon)}</span><div><h3>${esc(rest ? d.title : x.title)}</h3><span class="tr-meta">${rest ? `Planned: ${esc(s.title)}` : `${S.name}, about ${x.min} min`}</span></div>
            ${changed ? `<span class="chip chip-amber chip-xs">${rest ? 'Rest' : 'Eased'}</span>` : ''}</div>
          ${why}${rest ? '' : this.trainingDoseHtml(x, state, env, changed)}
          <div class="btn-row">
            ${x.sport === 'ride' && !rest ? `<button type="button" class="btn btn-primary" data-tr="load" data-id="${esc(s.id)}">${icon('play')}Load ride</button>` : ''}${this.trainingHevyButton(s, state, env)}
            ${changed ? '<button type="button" class="btn" data-tr="keep">Do the planned session</button>' : d.undone ? `<button type="button" class="btn" data-tr="keep">Ease it after all</button>` : ''}
            ${!s.block ? `<button type="button" class="btn btn-ghost" data-tr="skip" data-v="1" data-id="${esc(s.id)}">Skip</button>` : ''}
          </div>
          ${d.evidence.length ? `<details class="tr-why"><summary>Why</summary><ul>${this.trainingEvidenceHtml(d.evidence)}</ul></details>` : ''}
        </article>`;
      }).join('');
      const next = week.sessions.filter((s) => s.status === 'planned' && s.date > env.today)[0];
      const nothing = open.length ? '' : `<p class="tr-none">${done.length ? 'Nothing more planned today.' : 'Rest day. Recovery is part of the plan.'}${next ? ` Next: ${esc(next.title)} on ${fmtDay(next.date)}.` : ' A new week starts on Monday.'}</p>`;
      return `<section class="card tr-card tr-o1"><div class="tr-head"><h3 class="card-title">Today</h3><button type="button" class="btn btn-sm btn-ghost" data-tr="coach">${icon('sparkles')}Ask the coach</button></div>
        ${done.map((a) => this.trainingDoneHtml(a, state)).join('')}${items}${nothing}</section>`;
    },

    trainingDoneHtml(a, state) {
      const S = SPORT[a.sport] || SPORT.other;
      const rate = a.sport === 'run' ? `<label class="tr-rpe"><span>How hard was it?</span><select class="input-field" id="trRpe_${esc(a.id)}" data-tr-rpe="${esc(a.id)}"><option value="">Rate</option>${[[2, 'Very easy'], [4, 'Easy'], [6, 'Moderate'], [8, 'Hard'], [10, 'All out']].map(([v, t]) => `<option value="${v}"${state.rpe[a.id] === v ? ' selected' : ''}>${t}</option>`).join('')}</select></label>` : '';
      return `<div class="tr-done" style="--tc:${S.color}"><span class="tr-ic">${icon('check')}</span><button type="button" class="tr-link" data-tr="ride" data-id="${esc(a.id)}">${esc(a.title)}</button><span class="num">${Math.round(a.min)} min</span>${rate}</div>`;
    },

    trainingSuggestionsHtml(state, env) {
      const list = T().suggestions(state, env);
      if (!list.length) return '';
      return `<section class="card tr-card tr-o3"><h3 class="card-title">Suggested changes</h3>${list.map((s) => `<div class="tr-sg"><div><b>${esc(s.title)}</b><p>${esc(s.reason)}</p>${s.evidence.length ? `<details class="tr-why"><summary>Why</summary><ul>${this.trainingEvidenceHtml(s.evidence)}</ul></details>` : ''}</div>
        <div class="btn-row">${s.type === 'end' ? '<button type="button" class="btn btn-primary" data-tr="settings">Choose the next goal</button>' : `<button type="button" class="btn btn-primary" data-tr="accept" data-id="${esc(s.key)}">Accept</button>`}<button type="button" class="btn" data-tr="dismiss" data-id="${esc(s.key)}">No thanks</button></div></div>`).join('')}</section>`;
    },

    trainingWeekHtml(week, state, env) {
      const off = this._trWeek || 0, done = week.sessions.filter((s) => s.status === 'done').length;
      const label = off === 0 ? 'This week' : off === 1 ? 'Next week' : `Week of ${shortDay(week.monday)}`;
      const days = Array.from({ length: 7 }, (_, i) => T().addDays(week.monday, i)).map((d) => {
        const own = week.sessions.filter((s) => (s.status === 'done' ? s.doneOn : s.date) === d), extra = week.extra.filter((a) => a.day === d);
        const chips = own.map((s) => {
          const S = SPORT[s.sport], text = { done: 'Done', missed: 'Missed', skipped: 'Skipped' }[s.status] || `${s.min} min`;
          return `<button type="button" class="tr-chip ${s.status}" style="--tc:${S.color}" data-tr="open" data-id="${esc(s.id)}" aria-expanded="${this._trOpen === s.id}">${icon(s.status === 'done' ? 'check' : S.icon)}<span>${esc(s.title)}</span><small class="num">${text}</small></button>`;
        }).join('') + extra.map((a) => `<button type="button" class="tr-chip done extra" style="--tc:${(SPORT[a.sport] || SPORT.other).color}" data-tr="ride" data-id="${esc(a.id)}">${icon('check')}<span>${esc(a.title)}</span><small class="num">${Math.round(a.min)} min</small></button>`).join('');
        return `<div class="tr-day ${d === env.today ? 'today' : ''}"><span class="tr-dname">${T().DAY_NAMES[T().dow(d)]}<b class="num">${Number(d.slice(8))}</b></span><div class="tr-chips">${chips || '<span class="tr-rest">Rest</span>'}</div></div>`;
      }).join('');
      const open = week.sessions.find((s) => s.id === this._trOpen);
      return `<section class="card tr-card tr-o4"><div class="tr-head"><div><h3 class="card-title">${label}</h3><span class="tr-meta">${off > 0 ? 'A preview: it is planned again from what you do until then' : `${done} of ${week.sessions.length} sessions done`}${week.info.light ? ' - lighter week' : ''}</span></div>
        <div class="tr-nav"><button type="button" class="btn btn-sm" id="trPrev" data-tr="week" data-v="-1" aria-label="Previous week">${icon('left')}</button><button type="button" class="btn btn-sm" id="trNext" data-tr="week" data-v="1" aria-label="Next week"${off >= 3 ? ' disabled' : ''}>${icon('right')}</button></div></div>
        <div class="tr-week">${days}</div>${open ? this.trainingDetailHtml(open, week, state, env) : ''}</section>`;
    },

    /** One session of the week: planned next to done, or its content with the ways to change it. */
    trainingDetailHtml(s, week, state, env) {
      const T_ = T(), current = week.monday === T_.mondayOf(env.today);
      if (s.status === 'done') {
        const a = env.activities.find((x) => x.id === s.activity);
        let body = `<p class="tr-dose">Planned ${s.min} min, done ${s.actualMin} min${s.doneOn !== s.date ? ` (moved from ${fmtDay(s.date)})` : ''}</p>`;
        if (s.sport === 'lift' && a && a.lifts.length) {
          const before = { ...env, today: a.day, activities: env.activities.filter((x) => x.day < a.day) };
          const plan = T_.liftPlan(s, state, before);
          body += `<ul class="tr-lifts">${plan.map((p) => { const d = a.lifts.find((x) => x.title === p.name) || a.lifts.find((x) => T_.SLOTS[p.slot][0].test(x.title)); return `<li><div class="tr-lift"><b>${esc(d ? d.title : p.name)}</b><span class="num">${d ? `${d.sets} sets, best ${d.bestWeightKg > 0 ? `${d.bestWeightKg} kg x ` : ''}${d.bestReps || '-'}` : 'Not done'}</span></div><small>Planned ${p.sets} x ${p.target}${p.weight ? ` at ${p.weight} kg` : ''}</small></li>`; }).join('')}</ul>`;
        } else if (a && a.sport === 'ride' && a.watts) body += `<p class="hint">${Math.round(a.watts)} W normalized${a.ifac ? `, intensity ${a.ifac.toFixed(2)}` : ''}${a.tss ? `, ${Math.round(a.tss)} TSS` : ''}${a.avgHr ? `, ${Math.round(a.avgHr)} bpm` : ''}.</p>`;
        else if (a && a.sport === 'run' && a.km > 0) { const pace = a.min / a.km; body += `<p class="hint">${a.km.toFixed(1)} km at ${Math.floor(pace)}:${String(Math.floor((pace % 1) * 60)).padStart(2, '0')} per km${a.avgHr ? `, ${Math.round(a.avgHr)} bpm` : ''}.</p>`; }
        return `<div class="tr-detail"><h4>${esc(s.title)}</h4>${body}<div class="btn-row"><button type="button" class="btn" data-tr="ride" data-id="${esc(s.activity)}">Open the activity</button></div></div>`;
      }
      const days = Array.from({ length: 7 }, (_, i) => T_.addDays(week.monday, i)).filter((d) => d >= env.today || d === s.date);
      const change = current && !s.block ? `${s.status !== 'skipped' ? `<label class="tr-move"><span>Move to</span><select class="input-field" id="trMove" data-tr-move="${esc(s.id)}">${days.map((d) => `<option value="${d}"${d === s.date ? ' selected' : ''}>${fmtDay(d)}</option>`).join('')}</select></label>` : ''}
        <button type="button" class="btn" data-tr="skip" data-v="${s.status === 'skipped' ? '0' : '1'}" data-id="${esc(s.id)}">${s.status === 'skipped' ? 'Put it back' : 'Skip'}</button>` : '';
      return `<div class="tr-detail"><h4>${esc(s.title)}, ${fmtDay(s.date)}, ${s.min} min</h4>${this.trainingDoseHtml(s, state, env, s.sport === 'lift' && !!this.trainingLift(s, state, env)?.eased)}
        <div class="btn-row">${s.sport === 'ride' && s.status === 'planned' ? `<button type="button" class="btn btn-primary" data-tr="load" data-id="${esc(s.id)}">${icon('play')}Load ride</button>` : ''}${this.trainingHevyButton(s, state, env)}${change}</div></div>`;
    },

    trainingCheckinHtml(state, env) {
      const l = state.log[env.today] || {}, r = env.readiness;
      const scale = (key, words) => `<div class="tr-scale" role="group" aria-label="${key === 'feel' ? 'How you feel' : 'Leg soreness'}">${words.map((w, i) => `<button type="button" class="day-chip ${l[key] === i + 1 ? 'active' : ''}" data-tr="${key}" data-v="${i + 1}" aria-pressed="${l[key] === i + 1}">${w}</button>`).join('')}</div>`;
      const known = r && ['green', 'amber', 'red'].includes(r.level);
      return `<section class="card tr-card tr-o2"><h3 class="card-title">Check-in</h3>
        <p class="tr-ready ${known ? r.level : ''}">${known ? `<b>${esc(r.label)}</b> ${esc((r.reasons || []).join('. ') || 'Heart rate variability, resting heart rate and sleep look normal for you.')}` : 'No fresh recovery data, so today is judged by how you feel and what you did.'}</p>
        <div class="field"><span>How do you feel?</span>${scale('feel', FEEL)}</div>
        <div class="field"><span>Leg soreness</span>${scale('legs', SORE)}</div>
        <div class="field"><span>Anything wrong?</span><div class="tr-scale two" role="group" aria-label="Pain or illness"><button type="button" class="day-chip ${l.issue === 'pain' ? 'active' : ''}" data-tr="issue" data-v="pain" aria-pressed="${l.issue === 'pain'}">Pain or injury</button><button type="button" class="day-chip ${l.issue === 'ill' ? 'active' : ''}" data-tr="issue" data-v="ill" aria-pressed="${l.issue === 'ill'}">Ill</button></div></div>
        ${l.issue ? `<p class="hint">${l.issue === 'pain' ? 'Pain that lasts more than a few days, or changes how you walk, is worth showing to a physiotherapist.' : 'Rest until you feel well. See a doctor for fever, chest pain or trouble breathing.'}</p>` : ''}
        <div class="field-pair"><label class="field"><span>Weight, kg</span><input type="number" class="input-field" id="trWeight" data-tr-log="weight" min="30" max="250" step="0.1" inputmode="decimal" value="${l.weight || ''}" placeholder="-"></label>
        <label class="field"><span>Protein, g</span><input type="number" class="input-field" id="trProtein" data-tr-log="protein" min="0" max="500" step="1" inputmode="numeric" value="${l.protein || ''}" placeholder="-"></label></div></section>`;
    },

    trainingLoadHtml(env) {
      const F = T().fatigue(env.activities, env.today), word = { low: 'Fresh', some: 'Some left', high: 'High' };
      return `<section class="card tr-card tr-o5"><h3 class="card-title">Tiredness left</h3>${SYSTEMS.map(([k, n]) => `<div class="tr-bar ${F[k].level}"><div><span>${n}</span><b>${word[F[k].level]}</b></div><i style="--w:${Math.min(100, F[k].pct)}%"></i></div>`).join('')}
        <p class="hint">An estimate from the last ten days${Object.values(F).some((f) => f.personal) ? ', compared with your own past weeks' : ''}. No proven formula joins the three sports.</p></section>`;
    },

    trainingProgressHtml(state, env) {
      const p = T().progress(state, env), max = 20;
      const tile = (sport, title, value, note) => `<div class="tr-goal" style="--tc:${SPORT[sport].color}"><span>${title}</span><b class="num">${value}</b><small>${note}</small></div>`;
      const lifts = p.lifts.filter((l) => l.change !== null).map((l) => `${esc(l.name)} ${signed(l.change, '%')}`).join(', ');
      return `<section class="card tr-card" id="trGoals"><h3 class="card-title">Your goals</h3>
        <div class="tr-goals">
          ${tile('lift', 'Strength', p.strength === null ? '-' : signed(p.strength, '%'), p.strength === null ? 'Needs about six weeks of lifts with weights' : `Estimated best lifts against six weeks before: ${lifts}`)}
          ${tile('ride', 'FTP', p.ftp ? `${Math.round(p.ftp)} W` : '-', p.ftpChange === null ? 'The six-week change shows once FTP has been tracked that long' : `${signed(p.ftpChange, ' W')} in six weeks`)}
          ${tile('run', '5 km easily', `Step ${p.run.step} of ${p.run.total}`, p.longest ? `Longest run in 30 days: ${p.longest} km` : esc(T().runText(p.run.step)))}
          ${tile('other', 'Body weight', p.weight ? `${p.weight} kg` : '-', p.rate === null ? 'Weigh in a few times a week for two weeks to see the trend' : `${signed(p.rate, '%')} a week`)}
        </div>
        <h4 class="tr-sub">Hard sets per muscle a week <span class="hint">Four-week average, main muscle of each lift only. Line at 10</span></h4>
        ${p.lifted ? `<div class="tr-sets">${p.muscles.map((m) => `<div class="tr-set"><span>${m.label}</span><i style="--w:${Math.min(100, m.sets / max * 100)}%"></i><b class="num">${m.sets}</b></div>`).join('')}</div>` : '<p class="hint">Sync Hevy, or record lifting with sets, to see this.</p>'}
        ${p.notes.length ? `<ul class="tr-notes">${p.notes.map((n) => `<li>${esc(n.text)}</li>`).join('')}</ul>` : ''}</section>`;
    },

    trainingWhyHtml() {
      return `<details class="card tr-card tr-why tr-science"><summary>The research behind this plan</summary><ul>${this.trainingEvidenceHtml(Object.keys(T().EVIDENCE))}</ul>
        <p class="hint">Reviewed December 2026. This is training guidance, not medical advice.</p></details>`;
    }
  });
})();
