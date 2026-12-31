/**
 * APEX VELO // LAB - the rider's own dated plan in the Calendar (mixin on VeloApp): planned next to done for the week,
 * month and year on show, what was adjusted and why, the next goals, and the switch that lets the plan adjust itself.
 *
 * The numbers and rules are js/velo-plan-track.js and js/velo-year-plan.js. js/app-history.js draws the days around it.
 */
(function () {
  const T = () => VeloTraining;
  const Y = () => VeloYearPlan;
  const K = () => VeloPlanTrack;
  const esc = (s) => VeloApp.esc(s);
  const icon = (id) => `<svg class="ic" aria-hidden="true"><use href="#i-${id}"/></svg>`;
  const SPORT = { lift: { icon: 'dumbbell', color: 'var(--violet)', name: 'Lifting' }, ride: { icon: 'crank', color: 'var(--cyan)', name: 'Riding' }, run: { icon: 'footsteps', color: 'var(--lime)', name: 'Running' } };
  const START_WAIT_MS = 45000; // after opening the app: yesterday's activities come in from Strava, Hevy or another device first
  const day = (d, opts = { weekday: 'short', day: 'numeric', month: 'short' }) => new Date(T().ms(d)).toLocaleDateString('en-GB', { ...opts, timeZone: 'UTC' });
  const inDays = (n) => (n === 0 ? 'today' : n === 1 ? 'tomorrow' : n < 14 ? `in ${n} days` : `in ${Math.round(n / 7)} weeks`);
  const hm = (min) => (min < 60 ? `${Math.round(min)} min` : Y().hm(Math.round(min)).replace(/^(\d+) min$/, (_, m) => `${Math.floor(m / 60)} h${m % 60 ? ` ${String(m % 60).padStart(2, '0')}` : ''}`));
  const meter = (share, color = 'var(--cyan)') => `<i class="pc-meter" style="--c:${color};--w:${Math.round(Math.max(0, Math.min(1, share || 0)) * 100)}%"></i>`;

  Object.assign(VeloApp.prototype, {
    // ------------------------------------------------------------------ data --
    /** Every week of the plan with what was done in it, for one drawing of the Calendar; null without a plan. */
    planTrack() {
      if (typeof VeloPlanTrack === 'undefined' || !this.followsYearPlan || !this.followsYearPlan()) return null;
      try {
        const { state, env } = this.trainingNow(), weeks = K().weeks(state, env), byActivity = new Map();
        for (const w of weeks) for (const s of w.sessions) if (s.activity) byActivity.set(s.activity, s);
        return { state, env, plan: T().year(state), weeks, byActivity };
      } catch (e) { console.warn('The plan could not be compared with your activities', e); return null; }
    },

    initPlanCalendar() {
      const box = document.getElementById('calPlan'), area = document.getElementById('calendarContentArea');
      if (box) this.on(box, 'click', (e) => this.onTrainingClick(e));
      if (area) {
        this.on(area, 'input', (e) => { if (e.target.matches('[data-pw]')) this.showPlanWeek(Number(e.target.value)); });
        this.on(area, 'pointermove', (e) => { const r = e.pointerType === 'mouse' && e.target.closest('[data-pw]'); if (!r) return; const b = r.getBoundingClientRect(), n = Number(r.max) + 1, i = Math.min(n - 1, Math.max(0, Math.floor((e.clientX - b.left) / b.width * n))); if (Number(r.value) !== i) { r.value = i; this.showPlanWeek(i); } });
      }
      // Undo draws the list again: it stays open.
      this.on(document, 'toggle', (e) => { if (e.target.matches && e.target.matches('.pc-more')) this._movesOpen = e.target.open; }, true);
      this.on(document, 'visibilitychange', () => { if (document.visibilityState !== 'visible') return; if (this.activeTab === 'calendar') this.renderCalendarView(); else this.schedulePlanAdjust(); });
      if (!window.__APEX_TEST_MODE__) setTimeout(() => { this._planAdjustReady = true; this.adjustPlan(); }, START_WAIT_MS);
    },

    // ------------------------------------------------------- the plan adjusts --
    /** Something was recorded or changed: look at the plan again in a moment. */
    schedulePlanAdjust() {
      if (!this._planAdjustReady || this._planAdjustTimer) return;
      this._planAdjustTimer = setTimeout(() => { this._planAdjustTimer = null; this.adjustPlan(); }, 1500);
    },

    /** Makes the changes the rules propose, for a rider who switched that on. Returns how many. */
    adjustPlan() {
      if (typeof VeloPlanTrack === 'undefined' || this.isPlaying || !this.followsYearPlan || !this.followsYearPlan()) return 0;
      try {
        const { state, env } = this.trainingNow(), out = K().adjust(state, env);
        if (out.state === state) return 0;
        this.saveTraining(out.state);
        this.renderTraining();
        this.renderCalendarView();
        if (out.made.length) this.showToast(out.made.length === 1 ? `Plan adjusted: ${out.made[0].title}.` : `Plan adjusted: ${out.made.length} changes. The Calendar shows them.`, 'success');
        return out.made.length;
      } catch (e) { console.warn('The plan could not be adjusted', e); return 0; }
    },

    /** The clicks of this file, from the Calendar and My Training; true when it was one of them. */
    onPlanCalendarClick(act, b, { state, env }) {
      if (act === 'plan-adjust') {
        const { adjust, ...follow } = state.follow;
        this.saveTraining({ ...state, follow: adjust ? follow : { ...follow, adjust: true }, optAt: Date.now() });
        if (adjust || !this.adjustPlan()) { this.renderTraining(); this.renderCalendarView(); }
      } else if (act === 'move-undo') {
        this.saveTraining(K().undo(state, b.dataset.id));
        this.renderTraining();
        this.renderCalendarView();
        this.showToast('Put back as it was.', 'success');
      } else if (act === 'cal-week') this.showCalendarWeek(b.dataset.v);
      else if (act === 'cal-month') this.jumpToCalendarMonth(Number(b.dataset.v.slice(0, 4)), Number(b.dataset.v.slice(5, 7)) - 1);
      else if (act === 'cal-open') this.openPlanSession(b.dataset.id || null, b.dataset.v);
      else return false;
      return true;
    },

    /** The Calendar on the week of one day. */
    showCalendarWeek(date) {
      this.calendarViewPreset = '1week';
      this.calendarWeekOffset = Math.round(T().diff(T().mondayOf(VeloMetrics.localDateKey(new Date())), T().mondayOf(date)) / 7);
      document.querySelectorAll('#calPresetPills .preset-pill').forEach((p) => p.classList.toggle('active', p.dataset.preset === '1week'));
      this.renderCalendarView();
      const col = document.querySelector(`#calendarGrid [data-day="${date}"]`);
      if (col && window.innerWidth <= 860) col.scrollIntoView({ block: 'start' }); else document.getElementById('view-calendar').scrollIntoView({ block: 'start' });
    },

    /** One session of the plan in My Training, where it can be loaded, moved or left out. */
    openPlanSession(id, date) {
      const { state, env } = this.trainingNow(), [lo, hi] = this.trainingWeekLimits(state, env);
      this._trWeek = Math.max(lo, Math.min(hi, Math.round(T().diff(T().mondayOf(env.today), T().mondayOf(date)) / 7)));
      this._trOpen = id;
      this.switchTab('training');
      document.getElementById('trWeek')?.scrollIntoView({ block: 'start' });
    },

    // --------------------------------------------------------------- in a day --
    /** What a session asks for, in one or two short lines (the week view). */
    planDetail(s, track) {
      const { state, env } = track;
      if (s.sport === 'ride') return [Y().rideText(s, env.ftp).main];
      if (s.sport === 'run') return track.plan.rules.runCap ? [`Easy, under ${track.plan.rules.runCap} bpm`] : ['Easy enough to talk'];
      return T().liftPlan(s, state, env).filter((r) => r.main).map((r) => `${r.name.replace(/\s*\([^)]*\)$/, '')} ${r.sets} × ${r.target}${r.weight ? `, ${Y().n1(r.weight)} kg` : ''}`);
    },

    /** A session of the plan that is not done: planned, missed or left out. */
    planCardHtml(s, mini, track) {
      const S = SPORT[s.sport], open = s.status === 'planned', was = open && s.was ? (s.was.min !== s.min ? s.was.min : 0) : 0, goal = s.flag || '';
      const word = { missed: 'Missed', skipped: 'Left out' }[s.status];
      const tip = [`${s.title}, ${Y().hm(s.min)}`, goal && goal !== s.title ? goal : '', word || '', open && s.coach ? s.coach : ''].filter(Boolean).join('\n');
      const more = mini || !open ? '' : `${this.planDetail(s, track).map((l) => `<span class="pc-line">${esc(l)}</span>`).join('')}${s.coach ? `<span class="pc-why">${esc(s.coach)}</span>` : ''}`;
      return this.planDeletable(`<button type="button" class="calendar-ride-card planned tr-cal pc-card ${mini ? 'mini' : ''} ${word ? s.status : ''} ${goal ? 'goal' : ''} ${was ? 'changed' : ''}" data-training="${esc(s.id)}" data-date="${s.date}" style="--zc:${S.color}" title="${esc(tip)}">
        ${goal && !mini && goal !== s.title ? `<span class="pc-goal">${icon('trophy')}${esc(goal)}</span>` : ''}<span class="crc-row">${icon(goal ? 'trophy' : S.icon)}<span class="crc-title">${esc(s.title)}</span></span>
        <span class="crc-meta num">${word || `${Y().hm(s.min)}${was ? ` <s>${Y().hm(was)}</s>` : ''}`}</span>${more}</button>`, s);
    },

    /** Under a recorded activity: the session of the plan it stands for. */
    planTickHtml(id, mini = false) {
      const s = this._planCal && this._planCal.byActivity.get(String(id));
      if (!s) return '';
      const min = K().planMin(s), late = s.doneOn !== s.date ? `, planned for ${day(s.date, { weekday: 'short' })}` : '';
      return `<div class="pc-tick" title="${esc(`From your plan: ${s.title}, ${Y().hm(min)}${late}`)}">${icon('check')}<span>${esc(s.title)}</span>${mini ? '' : `<small class="num">${s.actualMin} of ${min} min${late}</small>`}</div>`;
    },

    /** Small signs for one day of the month on a phone, where the cards do not fit. */
    planDotsHtml(rides, plans) {
      const kind = (r) => (VeloMetrics.isCycling(r) ? 'ride' : r.activityType === 'strength' ? 'lift' : r.activityType === 'run' ? 'run' : null);
      const dot = (sport, cls, goal) => { const S = SPORT[sport] || { icon: 'activity', color: 'var(--text-3)' }; return `<span class="pc-dot ${cls}" style="--c:${S.color}">${icon(goal ? 'trophy' : S.icon)}</span>`; };
      return `<div class="pc-dots" aria-hidden="true">${rides.map((r) => dot(kind(r), 'done')).join('')}${plans.filter((p) => p.status !== 'skipped').map((p) => dot(p.sport || 'ride', p.status === 'missed' ? 'missed' : 'open', p.flag)).join('')}</div>`;
    },

    /** The number of a day in the month, as the way to its week, and the week of the plan on Mondays. */
    planDayHead(date, first, rides, plans, tss) {
      const w = first && this._planCal && this._planCal.weeks.find((x) => date >= x.monday && date <= x.end), words = [...rides.map((r) => `${r.title}, done`), ...plans.map((p) => `${p.title}, ${p.status === 'missed' ? 'missed' : p.status === 'skipped' ? 'left out' : 'planned'}`)];
      return `<div class="cal-cell-head"><button type="button" class="cal-daynum num" data-cal-day="${date}" aria-label="${esc(`Open the week of ${day(date, { day: 'numeric', month: 'long' })}${words.length ? `: ${words.join('; ')}` : ''}`)}">${Number(date.slice(8))}</button>${w && w.n ? `<span class="cal-wk num" title="${esc(`Week ${w.n} of your plan${w.kind === 'easy' ? ', an easier week' : ''}`)}">W${w.n}</span>` : ''}${tss > 0 ? `<span class="cal-cell-tss num">${Math.round(tss)}</span>` : ''}</div>`;
    },

    // ---------------------------------------------------- the plan next to you --
    /** The card above the days: the plan against what was done between two days. `unit`: week, month, year or all. */
    renderPlanPanel(track, unit, from, to) {
      const box = document.getElementById('calPlan');
      if (!box) return;
      const html = track ? this.planPanelHtml(track, unit, from, to) : '';
      box.hidden = !html;
      box.dataset.unit = unit;
      box.innerHTML = html;
    },

    planPanelHtml(track, unit, from, to) {
      const { state, env, plan, weeks } = track, today = env.today, start = K().from(state), now = from <= today && to >= today;
      if (unit === 'all') { from = plan.start; to = plan.end; }
      if (to < start) return now ? `<section class="card pc-panel pc-soon"><div><h3 class="card-title">${esc(plan.title)}</h3><p class="tr-meta">Your plan starts on ${day(start, { weekday: 'long', day: 'numeric', month: 'long' })}, ${inDays(T().diff(today, start))}.</p></div><button type="button" class="btn" data-tr="cal-month" data-v="${start}">Show ${day(start, { month: 'long' })}</button></section>` : '';
      if (from > plan.end) return '';
      const x = K().sum(weeks, from, to, today), shown = weeks.filter((w) => w.end >= from && w.monday <= to), last = plan.weeks[plan.weeks.length - 1].n;
      const blocks = [...new Set(shown.map((w) => (w.block === null ? '' : plan.blocks[w.block].name)).filter(Boolean))];
      const place = unit === 'week' && shown[0] ? [shown[0].n ? `Week ${shown[0].n} of ${last}` : 'First days', blocks[0], shown[0].kind === 'easy' ? 'easier week' : shown[0].kind === 'event' ? 'event week' : ''] : unit === 'month' ? [`${shown.length} weeks`, blocks.join(', then ')] : [`${last} weeks`, `${plan.blocks.length} blocks`];
      const period = { week: 'this week', month: day(from, { month: 'long' }), year: from.slice(0, 4), all: 'the whole plan' }[unit], begun = x.due.n > 0, waits = begun && x.due.n < x.all.n;
      const tile = (name, value, note, bar) => `<div class="pc-stat"><span>${name}</span><b class="num">${value}</b><small>${note}</small>${bar}</div>`;
      const sports = ['lift', 'ride', 'run'].filter((k) => x.sport[k]).map((k) => { const s = x.sport[k], S = SPORT[k]; return `<li>${icon(S.icon)}<span>${S.name}</span>${meter(begun && s.due ? s.done / s.due : 0, S.color)}<b class="num">${s.due ? `${s.done} of ${s.due}` : s.open ? `${s.open} ahead` : 'Left out'}</b></li>`; }).join('');
      const lost = [x.missed ? `${x.missed} missed` : '', x.skipped ? `${x.skipped} left out` : '', x.extra.n ? `${x.extra.n} extra` : ''].filter(Boolean).join(', ');
      const stats = `<div class="pc-stats">
        ${begun ? tile('Sessions done', `${x.done.n} <small>of ${x.due.n}</small>`, [waits ? `so far, ${x.all.n} in ${period}` : '', lost].filter(Boolean).join('. ') || 'Everything done', meter(x.share)) : tile('Sessions planned', x.open.n, [`in ${period}`, x.skipped ? `${x.skipped} left out` : ''].filter(Boolean).join(', '), '')}
        ${begun ? tile('Time', `${hm(x.done.min)}`, `of ${hm(x.due.min)} planned${waits ? ' so far' : ''}${x.extra.min ? `, and ${hm(x.extra.min)} extra` : ''}`, meter(x.due.min ? x.done.min / x.due.min : 0)) : tile('Time planned', hm(x.open.min), `about ${hm(x.open.min / Math.max(1, unit === 'week' ? 7 : (T().diff([from, start].sort()[1], [to, plan.end].sort()[0]) + 1) / 7))} ${unit === 'week' ? 'a day' : 'a week'}`, '')}
        <ul class="pc-sports" aria-label="By sport">${sports}</ul></div>`;
      const goals = K().goals(state, env, weeks, 40).filter((g, i) => (now ? i < 3 : g.date >= from && g.date <= to)).slice(0, 4);
      const word = { good: 'On track', watch: 'Needs attention' };
      const goalHtml = goals.length ? `<div class="pc-col"><h4>${now ? 'Next goals' : `Goals in ${period}`}</h4><ol class="pc-goals">${goals.map((g) => `<li><button type="button" data-tr="cal-week" data-v="${g.date}"><b>${esc(g.title)}</b><span class="num">${day(g.date)}, ${inDays(T().diff(today, g.date))}</span></button>${g.text ? `<small>${g.state ? `<em class="${g.state}">${icon(g.state === 'good' ? 'check' : 'target')}${word[g.state]}</em> ` : ''}${esc(g.text)}</small>` : ''}</li>`).join('')}</ol></div>` : '';
      const side = to < today ? '' : `<div class="pc-col">${this.planChangesHtml(track, from, to, now)}</div>`;
      return `<section class="card pc-panel" aria-label="Your plan">
        <div class="tr-head"><div><h3 class="card-title">${esc(plan.title)}</h3><span class="tr-meta">${place.filter(Boolean).map(esc).join(' · ')}</span></div>${unit === 'week' ? `<button type="button" class="btn btn-sm" data-tr="cal-open" data-v="${from < start ? start : from}">Open in My Training</button>` : ''}</div>
        ${stats}${goalHtml || side ? `<div class="pc-cols">${goalHtml}${side}</div>` : ''}</section>`;
    },

    /** What the plan changed because of what was done, what waits for a yes, and the switch. */
    planChangesHtml(track, from, to, now) {
      const { state, env, weeks } = track, today = env.today;
      const list = weeks.flatMap((w) => w.sessions).filter((s) => s.was && s.status === 'planned' && s.date >= from && s.date <= to);
      const line = (s) => `<li><button type="button" data-tr="cal-open" data-id="${esc(s.id)}" data-v="${s.date}"><b>${esc(s.title)}, ${day(s.date)}</b></button><small>${esc(s.coach || '')}</small></li>`;
      const open = now ? T().suggestions(state, env).filter((s) => s.type !== 'end') : [];
      const moves = now ? this.planMovesHtml(state, env) : '';
      const changed = list.length ? `<ul class="pc-list">${list.slice(0, 3).map(line).join('')}</ul>${list.length > 3 ? `<details class="tr-why"><summary>${list.length - 3} more</summary><ul class="pc-list">${list.slice(3).map(line).join('')}</ul></details>` : ''}` : '';
      return `<h4>Adjusted to what you do</h4>${changed}${moves}${changed || moves ? '' : `<p class="hint">Nothing to adjust${now ? ' now' : ''}: ${now ? 'your plan stands as written' : 'these weeks stand as written'}.</p>`}
        ${open.length ? `<h4>Your call</h4>${open.slice(0, 4).map((s) => this.trainingSuggestionHtml(s)).join('')}` : ''}${now ? this.planAdjustSwitch(state) : ''}`;
    },

    planAdjustSwitch(state) {
      return `<label class="tr-switch"><input type="checkbox" data-tr="plan-adjust"${state.follow.adjust ? ' checked' : ''}><span><b>Adjust my plan by itself</b><small>Moves a missed key session to a day that fits, and eases or repeats a week after a break. You can undo every change. Events keep their dates.</small></span></label>`;
    },

    /**
     * The changes made by themselves in the last two weeks, each with its reason and the way back. The first `show` are
     * in sight, the others one tap away behind `more(n)`.
     */
    planMovesHtml(state, env, { show = 6, more = (n) => `${n} more` } = {}) {
      if (typeof VeloPlanTrack === 'undefined') return '';
      const monday = T().mondayOf(env.today), list = K().made(state, env.today), rest = list.slice(show);
      const ul = (a) => (a.length ? `<ul class="pc-list pc-moves">${a.map((m) => `<li><div><b>${esc(m.title)}</b><small>${esc(m.reason)}</small></div>${m.monday >= monday ? `<button type="button" class="btn btn-sm" data-tr="move-undo" data-id="${esc(m.key)}" aria-label="${esc(`Undo: ${m.title}`)}">Undo</button>` : ''}</li>`).join('')}</ul>` : '');
      return ul(list.slice(0, show)) + (rest.length ? `<details class="tr-why pc-more"${this._movesOpen ? ' open' : ''}><summary>${more(rest.length)}</summary>${ul(rest)}</details>` : '');
    },

    // --------------------------------------------------------------- the year --
    /** Planned and done sessions of one month, on its card in the year view. '' for a month without a plan. */
    planMonthHtml(track, from, to) {
      if (!track) return '';
      const { env, weeks } = track, x = K().sum(weeks, from, to, env.today);
      if (!x.all.n) return '';
      const goals = Y().flags(track.state).filter((m) => m.date >= from && m.date <= to);
      return `<div class="pc-month"><div class="pc-month-row"><span>Plan</span><b class="num">${x.due.n ? `${x.done.n} of ${x.due.n} done${x.due.n < x.all.n ? ' so far' : ''}` : `${x.open.n} ${x.open.n === 1 ? 'session' : 'sessions'}, ${hm(x.open.min)}`}</b></div>${meter(x.due.n ? x.share : 0)}${goals.length ? `<small>${goals.map((g) => `${Number(g.date.slice(8))} ${esc(g.title)}`).join(' · ')}</small>` : ''}</div>`;
    },

    /** Every week of the plan as a bar: the time planned, and how much of it was done. */
    planWeeksHtml(track, year) {
      if (!track) return '';
      const { env, plan, state } = track, list = track.weeks.filter((w) => w.end >= `${year}-01-01` && w.monday <= `${year}-12-31`);
      if (!list.length) return '';
      const flags = Y().flags(state), rows = this._planWeeks = list.map((w) => { const x = K().sum([w], w.monday, w.end, env.today); return { ...w, x, goals: flags.filter((m) => m.monday === w.monday) }; });
      const top = Math.max(1, ...rows.map((w) => Math.max(w.x.all.min, w.x.done.min))) / 60, step = [1, 2, 3, 5, 10, 20].find((s) => top / s <= 4) || 20, max = Math.ceil(top / step) * step, pct = (min) => Math.round(min / 60 / max * 1000) / 10;
      const ticks = Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step), at = rows.findIndex((w) => w.when === 'now'), i = this._pwWeek = Math.max(0, at);
      // A month is named at the week its first day falls in.
      const months = rows.map((w, k) => ({ k, d: Array.from({ length: 7 }, (_, n) => T().addDays(w.monday, n)).find((d) => d.slice(8) === '01' && d.slice(0, 4) === String(year)) })).filter((m) => m.d);
      const bars = rows.map((w, k) => `<span class="pw-bar ${w.when} ${k === i ? 'on' : ''}" style="--p:${pct(w.x.all.min)}%;--d:${pct(w.x.done.min)}%">${w.goals.length ? '<u></u>' : ''}</span>`).join('');
      const cell = (w) => `<tr><td>${w.n ? `Week ${w.n}` : 'First days'}</td><td class="num">${day(w.monday, { day: 'numeric', month: 'short' })}</td><td>${esc(w.block === null ? '' : plan.blocks[w.block].name)}${w.kind === 'easy' ? ', easier' : ''}</td><td class="num">${w.when === 'ahead' ? w.x.all.n : `${w.x.done.n} of ${w.x.all.n}`}</td><td class="num">${w.when === 'ahead' ? hm(w.x.all.min) : `${hm(w.x.done.min)} of ${hm(w.x.all.min)}`}</td><td>${w.goals.map((g) => esc(g.title)).join(', ')}</td><td><button type="button" class="link-btn" data-cal-day="${w.monday < K().from(state) ? K().from(state) : w.monday}">Open</button></td></tr>`;
      return `<section class="card pw"><div class="card-title"><span>Training time, week by week</span></div>
        <div class="pw-key"><span><i class="done"></i>Done</span><span><i class="plan"></i>Planned</span><span><i class="goal"></i>Test or event</span></div>
        <div class="pw-plot"><div class="pw-grid" aria-hidden="true">${ticks.map((t) => `<span class="num" style="bottom:${t / max * 100}%">${t} h</span>`).join('')}</div>
          <div class="pw-bars" style="--n:${rows.length}">${bars}<input type="range" data-pw min="0" max="${rows.length - 1}" step="1" value="${i}" aria-label="Week of the plan" aria-valuetext="${esc(this.planWeekText(rows[i]).say)}"></div></div>
        <div class="pw-months" aria-hidden="true">${months.map((m) => `<span style="left:${m.k / rows.length * 100}%">${day(m.d, { month: 'short' })}</span>`).join('')}</div>
        <div class="pw-now" id="planWeekNow">${this.planWeekNowHtml(rows[i])}</div>
        <details class="tr-why"><summary>Show as a table</summary><div class="table-scroll"><table class="data-table pw-table"><thead><tr><th>Week</th><th>From</th><th>Block</th><th>Sessions</th><th>Time</th><th>Goal</th><th><span class="sr-only">Open</span></th></tr></thead><tbody>${rows.map(cell).join('')}</tbody></table></div></details></section>`;
    },
    planWeekText(w) {
      const plan = this._planCal.plan, name = w.n ? `Week ${w.n}` : 'First days', dates = `${day(w.monday, { day: 'numeric', month: 'short' })} – ${day(w.end, { day: 'numeric', month: 'short' })}`, now = w.sessions.reduce((a, s) => a + (s.status === 'skipped' ? 0 : s.min), 0);
      const what = w.when === 'ahead' ? `${w.x.all.n} sessions, ${hm(w.x.all.min)}${Math.abs(now - w.x.all.min) >= 10 ? `, now ${hm(now)}` : ''}` : `${w.x.done.n} of ${w.x.all.n} sessions, ${hm(w.x.done.min)} of ${hm(w.x.all.min)}`;
      const about = [dates, w.block === null ? '' : plan.blocks[w.block].name, w.kind === 'easy' ? 'easier week' : ''].filter(Boolean).join(' · '), goal = w.goals.map((g) => `${day(g.date)}: ${g.title}`).join(' · ');
      return { name, about, what, goal, say: [name, about, what, goal].filter(Boolean).join(', ') };
    },
    planWeekNowHtml(w) {
      const t = this.planWeekText(w), from = K().from(this._planCal.state);
      return `<div><b>${esc(t.name)}</b><span class="tr-meta num">${esc(t.about)}</span><strong class="num">${esc(t.what)}</strong>${t.goal ? `<small>${esc(t.goal)}</small>` : ''}</div><button type="button" class="btn btn-sm" data-cal-day="${w.monday < from ? from : w.monday}">Open week</button>`;
    },
    /** Another week of the bars is pointed at: only the mark and the words under them change. */
    showPlanWeek(i) {
      const w = this._planWeeks && this._planWeeks[i], box = document.querySelector('.pw');
      if (!w || !box) return;
      box.querySelectorAll('.pw-bar.on').forEach((b) => b.classList.remove('on'));
      box.querySelectorAll('.pw-bar')[i].classList.add('on');
      box.querySelector('[data-pw]').setAttribute('aria-valuetext', this.planWeekText(w).say);
      document.getElementById('planWeekNow').innerHTML = this.planWeekNowHtml(w);
    }
  });
})();
