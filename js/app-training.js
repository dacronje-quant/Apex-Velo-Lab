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
  const fullDay = (day) => fmtDay(day, { weekday: 'long', month: 'long', day: 'numeric' });
  const shortDay = (day) => fmtDay(day, { month: 'short', day: 'numeric' });
  const signed = (v, unit = '') => `${v > 0 ? '+' : ''}${v}${unit}`;

  Object.assign(VeloApp.prototype, {
    // ------------------------------------------------------------------ data --
    trainingState() {
      let raw = null;
      try { raw = localStorage.getItem(VeloTraining.KEY); } catch (e) { /* storage blocked */ }
      const plan = this.yearPlan ? this.yearPlan() : null; // the rider's own dated plan (js/app-year-plan.js)
      if (!this._training || this._trainingRaw !== raw || (this._training.plan || null) !== plan) { this._training = { ...(this._training && this._trainingRaw === raw ? this._training : T().parse(raw)), plan }; this._trainingRaw = raw; }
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
      for (const r of this.countedWorkouts ? this.countedWorkouts() : this.completedWorkouts || []) {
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
          if (sport === 'lift') try { a.lifts = VeloStrengthAnalytics.parseExercises(r, []) || []; } catch (e) { /* no set details */ }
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
      const plan = T().year(this.trainingState());
      return bp.allSessions().filter((s) => !plan || !VeloYearPlan.covers(plan, s.date)).map((s) => ({ id: s.id, date: s.date, sport: 'ride', kind: s.key ? 'key' : 'easy', focus: s.focus, title: s.title, min: s.durationMin, hard: !!s.key || s.focus === 'test', heavyLegs: false, block: true, skipped: s.status === 'skipped' }));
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
      const dated = this.followsYearPlan && this.followsYearPlan();
      return own ? `THE RIDER'S OWN PLAN (text they pasted; ${dated ? 'background only: the dated plan above, with its changes, leads' : 'find the week and day that fits the date. Where it differs from the combined plan, this one leads'}):\n${own}` : '';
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

    /**
     * Open sessions of this week and the next for the Calendar. Rides of a cycling plan are already on it. A plan of the
     * rider's own (`track`, js/app-plan-calendar.js) is there from its first day to its last, with what was missed or left out.
     */
    trainingPlanned(track = this.planTrack ? this.planTrack() : null) {
      const { state, env } = this.trainingNow();
      if (!state.startedAt) return [];
      const monday = T().mondayOf(env.today), plan = T().year(state);
      const near = [monday, T().addDays(monday, 7)].flatMap((m) => T().viewWeek(state, m, env).sessions).filter((s) => !s.block && !(track && s.year) && (s.status === 'planned' || s.status === 'missed'));
      const own = track ? track.weeks.flatMap((w) => w.sessions).filter((s) => s.status !== 'done') : [];
      const load = (s) => VeloYearPlan.load(VeloYearPlan.intervals(s.ride, { power: s.power })).tss;
      const tss = (s) => (s.sport !== 'ride' ? 0 : s.ride && s.ride !== 'test' ? (plan ? VeloYearPlan.once(plan, `tss ${s.ride} ${s.power || ''}`, () => load(s)) : load(s)) : VeloBlockPlanner.tssFor(s.focus, s.min));
      // A preview of the weekly rules' next week is made again until it begins, so there is nothing in it to delete yet.
      return [...near, ...own].map((s) => ({ id: s.id, date: s.date, title: s.title, durationMin: s.min, status: s.status, sport: s.sport, training: true, fixed: !!(s.year || state.weeks[String(s.id).slice(0, 10)]), tss: tss(s), ...(s.year ? { year: true, flag: s.flag, session: s } : {}) }));
    },

    trainingCardHtml(s, mini = false) {
      if (s.session && this._planCal) return this.planCardHtml(s.session, mini, this._planCal);
      const S = SPORT[s.sport], missed = s.status === 'missed';
      return this.planDeletable(`<button type="button" class="calendar-ride-card planned tr-cal ${mini ? 'mini' : ''} ${missed ? 'missed' : ''}" data-training="${esc(s.id)}"${s.date ? ` data-date="${esc(s.date)}"` : ''} style="--zc:${S.color}" title="${esc(s.title)}">
        <span class="crc-row">${icon(S.icon)}<span class="crc-title">${esc(s.title)}</span></span>
        <span class="crc-meta num">${missed ? 'Missed' : `Plan - ${s.durationMin} min`}</span></button>`, s.fixed && s);
    },

    /** A planned card of the Calendar with its own delete button on it. */
    planDeletable(card, s) {
      return s ? `<div class="pc-wrap">${card}<button type="button" class="pc-del" data-plan-del="${esc(s.id)}" aria-label="${esc(`Delete ${s.title}, ${fullDay(s.date)}, from the plan`)}" title="Delete from the plan">${icon('trash')}</button></div>` : card;
    },

    /** Takes a planned session out of the plan, with a moment to take that back. What the rider trains for asks first. */
    deletePlanned(id) {
      const block = this.blockPlanner && this.blockPlanner.block ? this.blockPlanner.findSession(id) : null;
      const name = (s) => `${String(s.title).replace(/ [\d.]+ km$/, '')} on ${fullDay(s.date)}`;
      if (block) {
        const set = (out) => { this.blockPlanner.leaveOut(id, out); this.renderTrainingBlock(); this.renderTraining(); this.renderCalendarView(); };
        set(true);
        this.showToast(`Deleted: ${name(block)}.`, 'info', false, { label: 'Undo', run: () => set(false) });
        return;
      }
      const { state } = this.trainingNow(), s = T().sessionsOf(state, String(id).slice(0, 10)).find((x) => x.id === id);
      if (!s) return;
      if ((s.event || s.flag || s.role === 'test') && !confirm(`Delete ${s.flag && s.flag !== s.title ? `"${s.flag}", ` : ''}${name(s)}? Your plan is built around it.`)) return;
      if (!this.changeTrainingSession(id, { removed: true })) return;
      this.showToast(`Deleted: ${name(s)}.`, 'info', false, { label: 'Undo', run: () => this.changeTrainingSession(id, { removed: false }) });
    },

    /** What was deleted from a week, folded, with the way back. '' when there is nothing. */
    trainingRemovedHtml(week) {
      const list = week.removed || [];
      return list.length ? `<details class="tr-why tr-removed"><summary>${list.length} deleted session${list.length === 1 ? '' : 's'}</summary><ul class="pc-list pc-moves">${list.map((s) => `<li><div><b>${esc(s.title)}</b><small class="num">${fmtDay(s.date)}, ${VeloYearPlan.hm(s.min)}</small></div><button type="button" class="btn btn-sm" data-tr="undelete" data-id="${esc(s.id)}" aria-label="${esc(`Put back ${s.title}, ${fullDay(s.date)}`)}">Put back</button></li>`).join('')}</ul></details>` : '';
    },

    // ---------------------------------------------------------------- events --
    initTrainingUi() {
      const view = document.getElementById('view-training');
      if (!view || typeof VeloTraining === 'undefined') return;
      this.on(view, 'click', (e) => this.onTrainingClick(e));
      this.on(view, 'change', (e) => this.onTrainingChange(e));
      this.on(view, 'submit', (e) => { e.preventDefault(); if (e.target.id === 'trCoachForm') this.askPlanCoach(document.getElementById('trCoachWords').value); else this.saveTrainingOptions(); });
      this.on(view, 'input', (e) => { if (e.target.matches('[data-tr-year]')) this.onYearRange(e.target); });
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
      if (this.onYearPlanClick(act, b, { state, env })) return;
      if (act === 'feel' || act === 'legs') { const n = Number(v); log({ [act]: state.log[day]?.[act] === n ? null : n }); }
      else if (act === 'issue') log({ issue: state.log[day]?.issue === v ? null : v });
      else if (act === 'keep') { const keep = { ...state.keep, [day]: !state.keep[day] }; save({ ...state, keep }, keep[day] ? 'Back to the planned session.' : 'Eased for today.'); }
      else if (act === 'accept' || act === 'dismiss') {
        const sg = T().suggestions(state, env).find((s) => s.key === id);
        if (!sg) return;
        if (act === 'accept') save(T().accept(state, sg, day), 'Plan changed.'); else save({ ...state, dismissed: { ...state.dismissed, [id]: true } });
      } else if (act === 'week') { const [lo, hi] = this.trainingWeekLimits(state, env); this._trWeek = Number(v) === 0 ? 0 : Math.max(lo, Math.min(hi, this.trainingWeekOffset(state, env) + Number(v))); this._trOpen = null; this.renderTraining(); }
      else if (act === 'open') { this._trOpen = this._trOpen === id ? null : id; this.renderTraining(); }
      else if (act === 'skip') this.changeTrainingSession(id, { skipped: v === '1' });
      else if (act === 'delete') this.deletePlanned(id);
      else if (act === 'undelete') this.changeTrainingSession(id, { removed: false });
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

    /** The week on show, in weeks from now. While a plan of the rider's own waits to begin, that is its first week. */
    trainingWeekOffset(state, env) {
      const plan = T().year(state);
      if (this._trWeek === undefined || this._trWeek === null) return plan && env.today < plan.start && state.startedAt >= plan.start ? Math.max(0, Math.round(T().diff(T().mondayOf(env.today), plan.weeks[0].start) / 7)) : 0;
      return this._trWeek;
    },
    /** How far back and ahead the week can be turned, in weeks from now: a plan of the rider's own opens all of it. */
    trainingWeekLimits(state, env) {
      const plan = T().year(state), monday = T().mondayOf(env.today), off = (d) => Math.round(T().diff(monday, d) / 7);
      return plan ? [Math.min(-12, off(plan.weeks[0].start)), Math.max(3, off(plan.weeks[plan.weeks.length - 1].start))] : [-12, 3];
    },

    onTrainingChange(e) {
      const el = e.target, { state, env } = this.trainingNow(), day = env.today;
      if (el.dataset.trFile !== undefined) { this.openPlanFile(el.files && el.files[0]); el.value = ''; return; }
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

    /** The rider's own change to one session: of this week, of a saved one, or of any week of a dated plan. */
    changeTrainingSession(id, patch) {
      const { state, env } = this.trainingNow(), plan = T().year(state), now = T().mondayOf(env.today), its = String(id).slice(0, 10), dated = !!plan && plan.byWeek.has(its);
      const monday = dated || state.weeks[its] ? its : now;
      const week = state.weeks[monday] || (dated ? (monday > now ? { from: monday, counted: [], sessions: VeloYearPlan.sessions(plan, monday) } : T().buildWeek(state, monday, env)) : null);
      if (!week || !week.sessions.some((s) => s.id === id)) return false;
      this.saveTraining({ ...state, weeks: { ...state.weeks, [monday]: { ...week, at: Date.now(), sessions: T().withChanges(week.sessions, [{ id, ...patch }], plan) } } });
      this.renderTraining();
      this.renderCalendarView();
      return true;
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
        const { routine, missing } = await this.postRoutineToHevy({ title: s.title, day: fmtDay(s.date), rows: lift.rows, eased: lift.eased });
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
      const s = [0, 7, 7 * this.trainingWeekOffset(state, env)].flatMap((n) => T().viewWeek(state, T().addDays(T().mondayOf(env.today), n), env).sessions).find((x) => x.id === id);
      if (!s) return;
      const ride = s.date === env.today ? T().today(s, state, env).session : s;
      if (s.block && !ride.eased) { this.loadBlockSession(s.id); return; }
      if (s.year) {
        // The plan says exactly what to ride; the ramp test is the library's own.
        const exact = ride.ride === 'test' ? DEFAULT_WORKOUT_LIBRARY.find((w) => w.id === 'ramp') : VeloYearPlan.workout(ride);
        if (exact) {
          this.loadWorkoutObjectIntoCockpit(ride.ride === 'test' ? exact : { ...exact, id: `tr_${s.id}_${Date.now()}`, title: ride.title });
          this.showToast('Ride loaded - press START when ready.', 'success');
          return;
        }
      }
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
      const plan = T().year(state), file = this.trainingPlanFileHtml(state, env);
      if (state.follow && !plan) root.innerHTML = `<section class="card tr-card"><h3 class="card-title">Your plan file is not on this device yet</h3><p class="field-help">It comes with the next sync. You can also load it here.</p></section>${file}${on ? '' : this.trainingFormHtml(state, env)}`;
      else if (!on) root.innerHTML = `${file}${this.trainingFormHtml(state, env)}`;
      else {
        const week = T().viewWeek(state, T().addDays(T().mondayOf(env.today), 7 * this.trainingWeekOffset(state, env)), env);
        root.innerHTML = `${this._trSettings || this._planPreview || this._planError ? `${file}${this._trSettings && this.trainingUsesForm(state, env) ? this.trainingFormHtml(state, env) : ''}` : ''}${plan ? this.trainingYearHtml(state, env) : ''}
          <div class="tr-grid"><div class="tr-main">${this.trainingTodayHtml(state, env)}${plan ? this.trainingCoachHtml(state, env) : this.trainingSuggestionsHtml(state, env)}${this.trainingWeekHtml(week, state, env)}</div>
          <div class="tr-side">${this.trainingCheckinHtml(state, env)}${this.trainingLoadHtml(env)}</div></div>
          ${plan ? this.trainingStandingHtml(state, env) : ''}${this.trainingProgressHtml(state, env)}${this.trainingWhyHtml()}`;
        if (plan) this.maybePlanReview();
      }
      if (focusId) document.getElementById(focusId)?.focus({ preventScroll: true });
    },

    /** The weekly rules only decide the days before the rider's own plan begins; after that their settings say nothing. */
    trainingUsesForm(state, env) {
      const plan = T().year(state);
      return !plan || (state.startedAt < plan.start && env.today < plan.start);
    },

    trainingSubtitle(state, env) {
      const i = T().weekInfo(state, T().mondayOf(env.today)), plan = T().year(state);
      if (plan && env.today < plan.start && state.startedAt >= plan.start) return `${plan.title} - starts on ${fmtDay(plan.start, { weekday: 'long', month: 'long', day: 'numeric' })}`;
      if (i.year) return i.over ? `${plan.title} - finished` : `${plan.title} - ${i.index ? `week ${i.index} of ${i.total}` : 'first days'}${i.block ? `, ${i.block}` : ''}${i.light ? ', an easier week' : ''}`;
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
      if (s.year && T().year(state)) return this.trainingYearDoseHtml(s, state, env, ease);
      if (s.sport === 'lift') return this.trainingLiftHtml(T().liftPlan(s, state, env, { ease })) + (T().customLift(s, state) ? `<p class="hint">Your version, made with the coach. <button type="button" class="link-btn" data-tr="uncustom" data-id="${esc(s.id)}">Back to the planned exercises</button></p>` : '<p class="hint">Weights are for your best set. Warm up first, and keep about two reps in reserve.</p>');
      if (s.sport === 'run') {
        if (s.walk) return '<p class="tr-dose">30 minutes at a pace where you can talk easily.</p>';
        const r = T().runProgress(state, env.activities, env.today);
        return `<p class="tr-dose">${esc(T().runText(r.step))}</p><p class="hint">Step ${r.step} of ${r.total}. Walk 5 minutes first, then run slowly enough to talk. ${esc(r.note)}</p>`;
      }
      return `<p class="tr-dose">${esc(RIDE[s.focus] || '')}</p>`;
    },

    /** The same for a session of the rider's own plan: its exact numbers, what the coach changed, and the plan's own words. */
    trainingYearDoseHtml(s, state, env, ease = false) {
      const plan = T().year(state), Y = VeloYearPlan, lift = s.sport === 'lift' ? plan.lifts[s.lift] : null, custom = T().customLift(s, state);
      const coach = s.coach ? `<p class="tr-coached">${icon('sparkles')}<span>${esc(s.coach)}${s.was && s.was.title !== s.title ? ` Your plan had: ${esc(Y.lower(s.was.title))}.` : s.was && s.was.min !== s.min ? ` Your plan had ${esc(Y.hm(s.was.min))}.` : ''}</span></p>` : '';
      const note = !ease && s.note ? `<p class="hint">${esc(s.note)}</p>` : '';
      if (lift) {
        const rir = Y.rir(plan, s), left = rir.length > 1 && rir[0] !== rir[1] ? `${rir[0]}–${rir[1]} reps` : `${rir[0]} rep${rir[0] === 1 ? '' : 's'}`;
        return this.trainingLiftHtml(T().liftPlan(s, state, env, { ease })) + (custom ? `<p class="hint">Your version, made with the coach. <button type="button" class="link-btn" data-tr="uncustom" data-id="${esc(s.id)}">Back to the planned exercises</button></p>` : `<p class="hint">Stop each set with ${left} left.${lift.finish && !ease ? ` ${esc(lift.finish)}` : ''}</p>${note}`);
      }
      if (s.sport === 'run') return `${coach}<p class="tr-dose">Run ${Y.n1(s.km)} km easily</p><p class="hint">Walk 5 minutes before and after. Slowly enough to speak in full sentences${plan.rules.runCap ? `, under ${plan.rules.runCap} bpm` : ''}.</p>${note}`;
      const t = Y.rideText(s, env.ftp);
      return `${coach}<p class="tr-dose">${esc(t.main)}</p>${t.detail ? `<p class="hint">${esc(t.detail)}</p>` : ''}${note}`;
    },

    trainingTodayHtml(state, env) {
      const plan = T().year(state), tip = plan && plan.tips[env.today];
      const week = T().viewWeek(state, T().mondayOf(env.today), env);
      const open = week.sessions.filter((s) => s.date === env.today && s.status === 'planned');
      const done = [...week.sessions.filter((s) => s.status === 'done' && s.doneOn === env.today).map((s) => ({ id: s.activity, sport: s.sport, title: s.actualTitle, min: s.actualMin })),
        ...week.extra.filter((a) => a.day === env.today)];
      const items = open.map((s) => {
        const d = T().today(s, state, env), x = d.session, S = SPORT[s.sport], rest = d.action === 'rest', changed = d.action !== 'keep';
        const why = d.undone ? '' : changed ? `<p class="tr-reason">${esc(d.reasons.join(' '))}</p>` : d.reasons.length ? `<p class="tr-reason soft">${esc(d.reasons[0])} One mild sign alone is no reason to change the session.</p>` : '';
        return `<article class="tr-today" style="--tc:${S.color}">
          <div class="tr-today-head"><span class="tr-ic">${icon(S.icon)}</span><div><h3>${esc(rest ? d.title : x.title)}</h3><span class="tr-meta">${rest ? `Planned: ${esc(s.title)}` : `${S.name}, about ${VeloYearPlan.hm(x.min)}`}</span></div>
            ${changed ? `<span class="chip chip-amber chip-xs">${rest ? 'Rest' : 'Eased'}</span>` : s.flag && !s.event ? `<span class="chip chip-lime chip-xs">${esc(s.flag)}</span>` : ''}</div>
          ${why}${rest ? '' : this.trainingDoseHtml(x, state, env, changed)}
          <div class="btn-row">
            ${x.sport === 'ride' && !rest ? `<button type="button" class="btn btn-primary" data-tr="load" data-id="${esc(s.id)}">${icon('play')}Load ride</button>` : ''}${this.trainingHevyButton(s, state, env)}
            ${changed ? '<button type="button" class="btn" data-tr="keep">Do the planned session</button>' : d.undone ? `<button type="button" class="btn" data-tr="keep">Ease it after all</button>` : ''}
            ${!s.block ? `<button type="button" class="btn btn-ghost" data-tr="skip" data-v="1" data-id="${esc(s.id)}">Skip</button>${this.trainingDeleteButton(s)}` : ''}
          </div>
          ${d.evidence.length ? `<details class="tr-why"><summary>Why</summary><ul>${this.trainingEvidenceHtml(d.evidence)}</ul></details>` : ''}
        </article>`;
      }).join('');
      const next = week.sessions.filter((s) => s.status === 'planned' && s.date > env.today)[0] || (plan ? T().viewWeek(state, T().addDays(week.monday, 7), env).sessions.find((s) => s.status === 'planned') : null);
      const waits = plan && env.today < plan.start && state.startedAt >= plan.start;
      const nothing = open.length ? '' : `<p class="tr-none">${done.length ? 'Nothing more planned today.' : waits ? 'Your plan has not started yet, so today is yours.' : 'Rest day. Recovery is part of the plan.'}${next ? ` Next: ${esc(next.title)} on ${T().diff(env.today, next.date) < 7 ? fmtDay(next.date) : fmtDay(next.date, { weekday: 'long', month: 'long', day: 'numeric' })}.` : ' A new week starts on Monday.'}</p>`;
      return `<section class="card tr-card tr-o1"><div class="tr-head"><h3 class="card-title">Today</h3><button type="button" class="btn btn-sm btn-ghost" data-tr="coach">${icon('sparkles')}Ask the coach</button></div>
        ${done.map((a) => this.trainingDoneHtml(a, state)).join('')}${items}${nothing}${tip ? `<p class="tr-tip">${esc(tip)}</p>` : ''}</section>`;
    },

    trainingDoneHtml(a, state) {
      const S = SPORT[a.sport] || SPORT.other;
      const rate = a.sport === 'run' ? `<label class="tr-rpe"><span>How hard was it?</span><select class="input-field" id="trRpe_${esc(a.id)}" data-tr-rpe="${esc(a.id)}"><option value="">Rate</option>${[[2, 'Very easy'], [4, 'Easy'], [6, 'Moderate'], [8, 'Hard'], [10, 'All out']].map(([v, t]) => `<option value="${v}"${state.rpe[a.id] === v ? ' selected' : ''}>${t}</option>`).join('')}</select></label>` : '';
      return `<div class="tr-done" style="--tc:${S.color}"><span class="tr-ic">${icon('check')}</span><button type="button" class="tr-link" data-tr="ride" data-id="${esc(a.id)}">${esc(a.title)}</button><span class="num">${Math.round(a.min)} min</span>${rate}</div>`;
    },

    trainingSuggestionsHtml(state, env) {
      const list = T().suggestions(state, env);
      if (!list.length) return '';
      return `<section class="card tr-card tr-o3"><h3 class="card-title">Suggested changes</h3>${list.map((s) => this.trainingSuggestionHtml(s)).join('')}</section>`;
    },

    trainingWeekHtml(week, state, env) {
      const off = this.trainingWeekOffset(state, env), done = week.sessions.filter((s) => s.status === 'done').length;
      const label = off === 0 ? 'This week' : off === 1 ? 'Next week' : `Week of ${shortDay(week.monday)}`;
      const days = Array.from({ length: 7 }, (_, i) => T().addDays(week.monday, i)).map((d) => {
        const own = week.sessions.filter((s) => (s.status === 'done' ? s.doneOn : s.date) === d), extra = week.extra.filter((a) => a.day === d);
        const chips = own.map((s) => {
          const S = SPORT[s.sport], text = { done: 'Done', missed: 'Missed', skipped: 'Skipped' }[s.status] || VeloYearPlan.hm(s.min);
          return `<button type="button" class="tr-chip ${s.status}" style="--tc:${S.color}" data-tr="open" data-id="${esc(s.id)}" aria-expanded="${this._trOpen === s.id}">${icon(s.status === 'done' ? 'check' : S.icon)}<span>${esc(s.title)}</span><small class="num">${text}</small></button>`;
        }).join('') + extra.map((a) => `<button type="button" class="tr-chip done extra" style="--tc:${(SPORT[a.sport] || SPORT.other).color}" data-tr="ride" data-id="${esc(a.id)}">${icon('check')}<span>${esc(a.title)}</span><small class="num">${Math.round(a.min)} min</small></button>`).join('');
        return `<div class="tr-day ${d === env.today ? 'today' : ''}"><span class="tr-dname">${T().DAY_NAMES[T().dow(d)]}<b class="num">${Number(d.slice(8))}</b></span><div class="tr-chips">${chips || '<span class="tr-rest">Rest</span>'}</div></div>`;
      }).join('');
      const open = week.sessions.find((s) => s.id === this._trOpen);
      const [lo, hi] = this.trainingWeekLimits(state, env), info = week.info, year = info.year && !info.before && !info.over;
      const meta = year ? [info.index ? `Week ${info.index}` : 'First days', info.block, info.kind === 'easy' ? 'easier week' : '', off > 0 ? 'weights follow what you do until then' : `${done} of ${week.sessions.length} done`].filter(Boolean).map(esc).join(' · ')
        : `${off > 0 ? 'A preview: it is planned again from what you do until then' : `${done} of ${week.sessions.length} sessions done`}${info.light ? ' - lighter week' : ''}`;
      return `<section class="card tr-card tr-o4" id="trWeek"><div class="tr-head"><div><h3 class="card-title">${label}</h3><span class="tr-meta">${meta}</span></div>
        <div class="tr-nav">${Math.abs(off) > 1 ? '<button type="button" class="btn btn-sm" data-tr="week" data-v="0">This week</button>' : ''}<button type="button" class="btn btn-sm" id="trPrev" data-tr="week" data-v="-1" aria-label="Previous week"${off <= lo ? ' disabled' : ''}>${icon('left')}</button><button type="button" class="btn btn-sm" id="trNext" data-tr="week" data-v="1" aria-label="Next week"${off >= hi ? ' disabled' : ''}>${icon('right')}</button></div></div>
        <div class="tr-week">${days}</div>${open ? this.trainingDetailHtml(open, week, state, env) : ''}${this.trainingRemovedHtml(week)}</section>`;
    },

    trainingDeleteButton(s) { return `<button type="button" class="btn btn-ghost" data-tr="delete" data-id="${esc(s.id)}" aria-label="${esc(`Delete ${s.title}, ${fullDay(s.date)}, from the plan`)}">${icon('trash')}Delete</button>`; },

    /** One session of the week: planned next to done, or its content with the ways to change it. */
    trainingDetailHtml(s, week, state, env) {
      const T_ = T(), current = week.monday === T_.mondayOf(env.today) || (!!s.year && week.monday > T_.mondayOf(env.today));
      if (s.status === 'done') {
        const a = env.activities.find((x) => x.id === s.activity);
        let body = `<p class="tr-dose">Planned ${s.min} min, done ${s.actualMin} min${s.doneOn !== s.date ? ` (moved from ${fmtDay(s.date)})` : ''}</p>`;
        if (s.sport === 'lift' && a && a.lifts.length) {
          const before = { ...env, today: a.day, activities: env.activities.filter((x) => x.day < a.day) };
          const plan = T_.liftPlan(s, state, before);
          body += `<ul class="tr-lifts">${plan.map((p) => { const d = a.lifts.find((x) => x.title === p.name) || (p.slot && a.lifts.find((x) => T_.SLOTS[p.slot][0].test(x.title))); return `<li><div class="tr-lift"><b>${esc(d ? d.title : p.name)}</b><span class="num">${d ? `${d.sets} sets, best ${d.bestWeightKg > 0 ? `${d.bestWeightKg} kg x ` : ''}${d.bestReps || '-'}` : 'Not done'}</span></div><small>Planned ${p.sets} x ${p.target}${p.weight ? ` at ${p.weight} kg` : ''}</small></li>`; }).join('')}</ul>`;
        } else if (a && a.sport === 'ride' && a.watts) body += `<p class="hint">${Math.round(a.watts)} W normalized${a.ifac ? `, intensity ${a.ifac.toFixed(2)}` : ''}${a.tss ? `, ${Math.round(a.tss)} TSS` : ''}${a.avgHr ? `, ${Math.round(a.avgHr)} bpm` : ''}.</p>`;
        else if (a && a.sport === 'run' && a.km > 0) { const pace = a.min / a.km; body += `<p class="hint">${a.km.toFixed(1)} km at ${Math.floor(pace)}:${String(Math.floor((pace % 1) * 60)).padStart(2, '0')} per km${a.avgHr ? `, ${Math.round(a.avgHr)} bpm` : ''}.</p>`; }
        if (s.year && s.ride && s.ride !== 'test') { const p = VeloYearPlan.load(VeloYearPlan.intervals(s.ride, { power: s.power })); if (a && a.ifac) body += `<p class="hint">Planned: ${esc(VeloYearPlan.rideText(s, env.ftp).main)}, intensity ${p.ifac.toFixed(2)}.</p>`; }
        return `<div class="tr-detail"><h4>${esc(s.title)}</h4>${body}<div class="btn-row"><button type="button" class="btn" data-tr="ride" data-id="${esc(s.activity)}">Open the activity</button></div></div>`;
      }
      const days = Array.from({ length: 7 }, (_, i) => T_.addDays(week.monday, i)).filter((d) => d >= env.today || d === s.date);
      const change = current && !s.block ? `${s.status !== 'skipped' ? `<label class="tr-move"><span>Move to</span><select class="input-field" id="trMove" data-tr-move="${esc(s.id)}">${days.map((d) => `<option value="${d}"${d === s.date ? ' selected' : ''}>${fmtDay(d)}</option>`).join('')}</select></label>` : ''}
        <button type="button" class="btn" data-tr="skip" data-v="${s.status === 'skipped' ? '0' : '1'}" data-id="${esc(s.id)}">${s.status === 'skipped' ? 'Put it back' : 'Skip'}</button>` : '', remove = !s.block && (s.year || week.saved) ? this.trainingDeleteButton(s) : '';
      return `<div class="tr-detail"><h4>${esc(s.title)}, ${fmtDay(s.date)}, ${VeloYearPlan.hm(s.min)}</h4>${this.trainingDoseHtml(s, state, env, s.sport === 'lift' && !!this.trainingLift(s, state, env)?.eased)}
        <div class="btn-row">${s.sport === 'ride' && s.status === 'planned' ? `<button type="button" class="btn btn-primary" data-tr="load" data-id="${esc(s.id)}">${icon('play')}Load ride</button>` : ''}${this.trainingHevyButton(s, state, env)}${change}${remove}</div></div>`;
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
          ${T().year(state) ? tile('run', 'Longest run', p.longest ? `${p.longest} km` : '-', 'In the last 30 days') : tile('run', '5 km easily', `Step ${p.run.step} of ${p.run.total}`, p.longest ? `Longest run in 30 days: ${p.longest} km` : esc(T().runText(p.run.step)))}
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
