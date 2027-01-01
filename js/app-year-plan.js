/**
 * APEX VELO // LAB - the rider's own dated plan in "My Training" (mixin on VeloApp): loading the file, the year at a
 * glance, the rider next to the plan, and the coach that keeps the plan up to date.
 *
 * The plan and its rules are js/velo-year-plan.js; the coach's questions and checks are js/velo-plan-coach.js. The plan
 * file is kept in the setting apex_year_plan_v1 on the rider's own devices. js/app-training.js draws the rest of the page.
 */
(function () {
  const T = () => VeloTraining;
  const Y = () => VeloYearPlan;
  const P = () => VeloPlanCoach;
  const esc = (s) => VeloApp.esc(s);
  /** AI text that belongs on one line: its bold and links are drawn, never shown as signs. */
  const say = (s) => (window.VeloMarkdown ? window.VeloMarkdown.line(s) : esc(s));
  const icon = (id) => `<svg class="ic" aria-hidden="true"><use href="#i-${id}"/></svg>`;
  const COLOR = { lift: 'var(--violet)', ride: 'var(--cyan)', run: 'var(--lime)', other: 'var(--text-3)' };
  const TRY_KEY = 'apex_plan_review_try'; // when this device last asked for a weekly review
  const TIMEOUT_MS = 190000;
  const MAX_WORDS = 1500;
  /** The colours of the year's blocks, from a winter morning to a winter evening. */
  const SKY = ['#7cc8ff', '#8f9bff', '#c084fc', '#f472b6', '#fb923c', '#fbbf24', '#5eead4'];
  const day = (d, opts = { weekday: 'long', day: 'numeric', month: 'long' }) => new Date(T().ms(d)).toLocaleDateString('en-GB', { ...opts, timeZone: 'UTC' });
  const short = (d) => day(d, { day: 'numeric', month: 'short' });
  const inDays = (n) => (n === 0 ? 'today' : n === 1 ? 'tomorrow' : n < 14 ? `in ${n} days` : `in ${Math.round(n / 7)} weeks`);

  Object.assign(VeloApp.prototype, {
    // ------------------------------------------------------------------ data --
    /** The rider's plan file as js/velo-year-plan.js reads it, or null. */
    yearPlan() {
      let raw = null;
      try { raw = localStorage.getItem(Y().KEY); } catch (e) { /* storage blocked */ }
      if (this._yearRaw !== raw) {
        this._yearRaw = raw;
        try { this._yearPlan = raw ? Y().read(raw) : null; } catch (e) { console.warn('Plan file not used', e); this._yearPlan = null; }
      }
      return this._yearPlan || null;
    },
    saveYearPlan(plan) {
      try { localStorage.setItem(Y().KEY, plan ? Y().write(plan) : ''); } catch (e) { this.showToast('The plan could not be saved in this browser.', 'error'); return false; }
      return true;
    },

    /** Reads a plan file the rider picked and shows what is in it before anything changes. */
    async openPlanFile(file) {
      if (!file) return;
      try {
        if (file.size > Y().MAX_CHARS) throw new Error('This file is too big for a training plan.');
        this._planPreview = Y().read(await file.text());
        this._planError = '';
      } catch (e) { this._planPreview = null; this._planError = e.message; }
      this.renderTraining();
      document.getElementById('trPlanFile')?.scrollIntoView({ block: 'nearest' });
    },

    followYearPlan(plan) {
      const { state, env } = this.trainingNow();
      if (plan !== this.yearPlan() && !this.saveYearPlan(plan)) return;
      this._planPreview = null; this._planError = ''; this._trSettings = false; this._trWeek = null; this._trOpen = null; this._yrWeek = null;
      const own = this.yearPlan();
      this.saveTraining(T().followPlan(state, own, env));
      this.renderTraining();
      this.renderCalendarView();
      document.getElementById('view-training')?.scrollIntoView({ block: 'start' });
      this.showToast(own.start > env.today ? `Your plan is set. It starts on ${day(own.start)}.` : `You now follow "${own.title}".`, 'success');
    },

    stopYearPlan() {
      const { state, env } = this.trainingNow();
      if (!confirm('Stop following this plan? The plan file and everything you recorded are kept.')) return;
      this._trSettings = false; this._trWeek = 0; this._trOpen = null;
      this.saveTraining(T().followPlan(state, null, env));
      this.renderTraining();
      this.renderCalendarView();
      this.showToast('You no longer follow the plan.', 'success');
    },

    /** The clicks of this file; true when it was one of them. */
    onYearPlanClick(act, b, { state, env }) {
      if (act === 'plan-pick') document.getElementById('trPlanInput')?.click();
      else if (act === 'plan-use') this.followYearPlan(this._planPreview || this._planOffer || this.yearPlan());
      else if (act === 'plan-cancel') { this._planPreview = null; this._planError = ''; this.renderTraining(); }
      else if (act === 'plan-stop') this.stopYearPlan();
      else if (act === 'plan-remove') {
        if (!confirm('Remove this plan file from the app? Your recorded activities are kept.')) return true;
        this.saveYearPlan(null);
        this.renderTraining();
      } else if (act === 'plan-auto') {
        this.saveTraining({ ...state, follow: { ...state.follow, auto: state.follow.auto === false }, optAt: Date.now() });
        this.renderTraining();
      } else if (act === 'plan-week') { this._trWeek = Math.round(T().diff(T().mondayOf(env.today), b.dataset.v) / 7); this._trOpen = null; this.renderTraining(); document.getElementById('trWeek')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
      else if (act === 'accept-all') {
        const list = T().suggestions(state, env).filter((s) => s.type !== 'end');
        let next = state;
        for (const sg of list) next = T().accept(next, sg, env.today);
        this.saveTraining(next);
        this.renderTraining();
        this.renderCalendarView();
        this.showToast(`${list.length} changes made.`, 'success');
      } else if (act === 'review-stop') { if (this._reviewAbort) this._reviewAbort.abort('stop'); }
      else if (act === 'review') this.askPlanCoach(document.getElementById('trCoachWords')?.value || '');
      else return this.onPlanCalendarClick ? this.onPlanCalendarClick(act, b, { state, env }) : false;
      return true;
    },

    // ----------------------------------------------------------------- coach --
    /** One review of the plan: by the AI when there is one, else by the rules. Throws with words for the rider. */
    async planReview({ words = '', earlier = '', signal = null } = {}) {
      const c = this.aiCoach;
      if (c && !c.isLive) await c.detectEngine();
      const { state, env } = this.trainingNow(), ctx = { state, env, words, earlier, now: Date.now() };
      if (!c || !c.isLive || window.__APEX_DEMO_MODE__) return { review: P().offline(ctx), live: false, label: 'Built-in coach' };
      const res = await fetch(VeloAiCoach.COACH_URL, {
        method: 'POST', cache: 'no-store', signal, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: P().buildPrompt(ctx), provider: c.provider, model: c.model, effort: VeloAiCoach.supportsEffort(c.model) ? c.effort : null, useTools: true }) // the home server lets it look things up in the database
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw Object.assign(new Error(data.error || `The local server answered ${res.status}.`), { server: true });
      if (data.stopReason === 'max_tokens') throw new Error('The answer was cut off. Try again.');
      return { review: P().read(data.text, ctx), live: true, label: VeloAiCoach.labelFor(data.model || c.model) };
    },

    /** Keeps a review with the plan, so its proposals show in My Training on every device. */
    keepPlanReview({ review, live, label }, words = '') {
      const { state, env } = this.trainingNow();
      if (!T().year(state)) return;
      this.saveTraining({ ...state, review: { at: Date.now(), monday: T().mondayOf(env.today), by: live ? label : '', words: Y().text(words, 300), summary: review.summary, points: review.points, changes: review.changes, left: review.left, asked: !!review.asked } });
    },

    /** The rider's words to the coach, from the box in My Training. */
    async askPlanCoach(raw, { auto = false } = {}) {
      const words = String(raw || '').trim().slice(0, MAX_WORDS);
      if (this._reviewAbort) return;
      const ac = new AbortController(), timer = setTimeout(() => ac.abort('timeout'), TIMEOUT_MS);
      this._reviewAbort = ac;
      this._reviewError = '';
      this._reviewWords = auto ? this._reviewWords || '' : words;
      if (auto) try { localStorage.setItem(TRY_KEY, String(Date.now())); } catch (e) { /* only spaces out the tries */ }
      this.refreshTraining();
      try {
        const out = await this.planReview({ words, signal: ac.signal });
        if (!auto || out.live) this.keepPlanReview(out, words);
        if (!auto) this._reviewWords = '';
      } catch (e) {
        const why = ac.signal.aborted ? ac.signal.reason : null;
        console.warn('Plan review failed', e);
        if (!auto && why !== 'stop') this._reviewError = why === 'timeout' ? 'No answer after 3 minutes. Try again.' : e.server ? e.message : /fetch|network/i.test(e.message) ? 'The coach could not be reached. Check your connection and try again.' : `That did not work: ${e.message}`;
      } finally {
        clearTimeout(timer);
        this._reviewAbort = null;
        this.refreshTraining();
      }
    },

    /** Once a week, after a week of the plan has ended, the AI looks at it by itself. Without an AI the rules do, unasked. */
    maybePlanReview() {
      if (this._reviewAbort || this._reviewTimer || window.__APEX_DEMO_MODE__ || !this.aiCoach) return;
      const { state, env } = this.trainingNow();
      if (!P().due(state, env)) return;
      let last = 0;
      try { last = Number(localStorage.getItem(TRY_KEY)) || 0; } catch (e) { /* storage blocked */ }
      if (Date.now() - last < 6 * 3600 * 1000) return;
      // A moment for the other devices' and Hevy's news to come in first.
      this._reviewTimer = setTimeout(async () => {
        this._reviewTimer = null;
        try {
          if (document.visibilityState !== 'visible') return;
          if (!this.aiCoach.isLive) await this.aiCoach.detectEngine();
          const now = this.trainingNow();
          if (this.aiCoach.isLive && P().due(now.state, now.env)) this.askPlanCoach('', { auto: true });
        } catch (e) { console.warn('Weekly review not started', e); }
      }, 15000);
    },

    /** "Plan" in the coach chat while the rider follows a plan of their own: the same review, as a turn of the chat. */
    followsYearPlan() { try { return !!T().year(this.trainingState()); } catch (e) { return false; } },

    async coachUpdatePlan(raw) {
      const text = String(raw || '').trim(), input = document.getElementById('askInput');
      if (this._askBusy) return;
      if (text.length > MAX_WORDS) { this.showToast(`Please keep it under ${MAX_WORDS} characters.`, 'warning'); return; }
      const id = () => (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `msg_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`);
      const earlier = text ? VeloCoachChat.brief(this.askMessages, { maxChars: 4000 }) : '', ask = { id: id(), role: 'user', content: text || 'How is my plan going?', intent: 'plan', at: Date.now() };
      this.askMessages.push(ask);
      this.coachTakeInput();
      this.saveAsk();
      const ac = new AbortController(), timer = setTimeout(() => ac.abort('timeout'), TIMEOUT_MS);
      this._askAbort = ac;
      this.coachBusy('plan', 'Looking at your plan and your last weeks');
      try {
        const out = await this.planReview({ words: text, earlier, signal: ac.signal });
        this.keepPlanReview(out, text);
        this.askMessages.push({ id: id(), role: 'review', at: Date.now(), review: out.review, live: out.live, modelLabel: out.label, ...(!out.live && text ? { wordsUnread: true } : {}) });
      } catch (e) {
        const why = ac.signal.aborted ? ac.signal.reason : null;
        this.askMessages.splice(this.askMessages.indexOf(ask), 1);
        if (input && text && !input.value.trim()) { input.value = text; this.sizeAskInput(); }
        if (why !== 'stop') {
          console.warn('Coach chat: plan review failed', e);
          this.askMessages.push({ role: 'error', content: why === 'timeout' ? 'No answer after 3 minutes. Try again.' : e.server ? e.message : /fetch|network/i.test(e.message) ? `Can't reach the app server. Open the app with ${VeloApp.LAUNCHER}.` : `Could not look at the plan: ${e.message}` });
        }
      } finally {
        clearTimeout(timer);
        this.coachIdle();
        this.renderAskThread();
        this.saveAsk();
        this.refreshTraining();
      }
    },

    /** The plan the rider follows, beside the coach chat. Empty without one. */
    ownPlanCardHtml() {
      if (!this.followsYearPlan()) return '';
      const { state, env } = this.trainingNow(), plan = T().year(state), next = Y().flags(state).find((m) => m.date >= env.today);
      return `<div class="ai-coach-card-title"><span>${esc(plan.title)}</span><span class="chip chip-violet">Your plan</span></div>
        <p class="hint">${esc(this.trainingSubtitle(state, env).slice(plan.title.length + 3).replace(/^./, (c) => c.toUpperCase()))}.${next ? ` Next: ${esc(next.title)} on ${day(next.date, { day: 'numeric', month: 'long' })}.` : ''}</p>
        <button type="button" class="btn btn-sm">${icon('calendar')}Open My Training</button>`;
    },

    coachReviewCardHtml(m, i) {
      const r = m.review, done = m.done || {}, open = r.changes.filter((c) => !done[c.key]);
      const sure = (c) => (done[c.key] === 'yes' ? '<span class="chip chip-lime chip-xs">In your plan</span>' : done[c.key] ? '<span class="chip chip-ghost chip-xs">Left as it was</span>' : '');
      const list = r.changes.map((c) => `<li><div><b>${esc(c.title)}</b>${c.reason ? `<small>${say(c.reason)}</small>` : ''}</div>${sure(c) || `<div class="btn-row"><button type="button" class="btn btn-sm btn-primary" data-coach-act="review-yes" data-i="${i}" data-key="${esc(c.key)}">Accept</button><button type="button" class="btn btn-sm" data-coach-act="review-no" data-i="${i}" data-key="${esc(c.key)}">No</button></div>`}</li>`).join('');
      const unread = m.wordsUnread ? `<div class="ask-meta"><span>From the app's own rules · <button type="button" class="link-btn" data-coach-act="settings" data-i="${i}">Add an AI key</button> to have your own words read in full</span></div>` : '';
      return `<article class="coach-card coach-review"><div class="cc-eyebrow">${icon('calendar')}Your plan · ${esc(m.modelLabel || 'Built-in coach')}</div>
          <p class="cc-lead">${say(r.summary)}</p>
          ${(r.points || []).length ? `<ul class="tr-points">${r.points.map((p) => `<li class="${esc(p.tone)}">${say(p.text)}</li>`).join('')}</ul>` : ''}
          ${list ? `<ul class="cc-changes">${list}</ul>` : (r.left || []).length && r.asked ? '' : '<p class="cc-note">Nothing needs to change.</p>'}
          ${(r.left || []).length ? `<details class="cc-more"${r.asked ? ' open' : ''}><summary>${r.asked ? 'Not possible' : 'Not used'} (${r.left.length})</summary><ul>${r.left.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></details>` : ''}
          <div class="btn-row cc-actions">${open.length > 1 ? `<button type="button" class="btn btn-primary" data-coach-act="review-all" data-i="${i}">Accept all</button>` : ''}<button type="button" class="btn" data-coach-act="review-open" data-i="${i}">${icon('calendar')}Open My Training</button></div></article>${unread}`;
    },

    reviewCardAction(act, m, el) {
      if (act === 'review-open') { this._trWeek = 0; this.switchTab('training'); return; }
      const { state, env } = this.trainingNow(), known = m.review.changes, open = T().suggestions(state, env), pick = act === 'review-all' ? known.filter((c) => !(m.done || {})[c.key]) : known.filter((c) => c.key === el.dataset.key);
      let next = state, made = 0, gone = 0;
      m.done = { ...(m.done || {}) };
      for (const c of pick) {
        if (act === 'review-no') { m.done[c.key] = 'no'; next = { ...next, dismissed: { ...next.dismissed, [c.key]: true } }; continue; }
        if (!open.some((s) => s.key === c.key)) { gone++; m.done[c.key] = 'no'; continue; }
        next = T().accept(next, c, env.today);
        m.done[c.key] = 'yes';
        made++;
      }
      if (next !== state) { this.saveTraining(next); this.renderCalendarView(); this.refreshTraining(); }
      this.saveAsk();
      this.renderAskThread({ scroll: false });
      if (made || gone) this.showToast(gone ? `${made ? `${made} changed. ` : ''}${gone === 1 ? 'One change is' : `${gone} changes are`} out of date, so your plan was left as it is.` : made === 1 ? 'Your plan is changed.' : `${made} changes made in your plan.`, gone ? 'info' : 'success');
    },

    // --------------------------------------------------------------- drawing --
    /** Loading a plan, seeing what is in it, and what is followed now: on the setup form and in the settings. */
    trainingPlanFileHtml(state, env) {
      const now = T().year(state), stored = this.yearPlan(), offer = this._planOffer && (!stored || stored.id !== this._planOffer.id) ? this._planOffer : null, show = this._planPreview || (!now && (stored || offer)) || null;
      const pick = (label, cls = '') => `<button type="button" class="btn ${cls}" data-tr="plan-pick">${icon('upload')}${label}</button>`;
      const facts = (p) => {
        const s = p.weeks.reduce((a, w) => a + Y().sessions(p, w.start).length, 0), big = Y().milestones(p).filter((m) => m.event).slice(0, 4);
        return `<p class="tr-planfacts num"><b>${short(p.start)} – ${day(p.end, { day: 'numeric', month: 'short', year: 'numeric' })}</b> · ${p.weeks.length} weeks · ${s} sessions</p>${big.length ? `<p class="hint">${big.map((m) => `${esc(m.title)}, ${short(m.date)}`).join(' · ')}</p>` : ''}`;
      };
      const input = '<input type="file" id="trPlanInput" accept=".json,application/json" hidden data-tr-file>', error = this._planError ? `<p class="tr-reason" role="alert">${esc(this._planError)}</p>` : '';
      let body;
      if (show) body = `<h3 class="card-title">${this._planPreview ? 'Use this plan?' : 'Your own plan'}</h3><h4 class="tr-planname">${esc(show.title)}</h4>${facts(show)}
          <p class="hint">${show.start > env.today ? `It starts on ${day(show.start)}. ${state.startedAt && !now ? 'Until then your plan here goes on.' : ''}` : 'It starts today, in the middle of the plan.'} Weights, runs and long rides then follow what you really do.</p>
          <div class="btn-row"><button type="button" class="btn btn-primary" data-tr="plan-use">${icon('check')}Use this plan</button>${this._planPreview ? '<button type="button" class="btn" data-tr="plan-cancel">Cancel</button>' : `${pick('Load another file')}${stored ? '<button type="button" class="btn btn-ghost" data-tr="plan-remove">Remove</button>' : ''}`}</div>`;
      else if (now) body = `<h3 class="card-title">You follow "${esc(now.title)}"</h3>${facts(now)}
          <label class="tr-switch"><input type="checkbox" data-tr="plan-auto"${state.follow.auto !== false ? ' checked' : ''}><span><b>Weekly review by the AI coach</b><small>Once a week, after your week has ended. It uses your own AI key. You decide on every change it proposes.</small></span></label>${this.planAdjustSwitch ? this.planAdjustSwitch(state) : ''}
          <div class="btn-row">${pick('Load a newer file')}<button type="button" class="btn btn-ghost" data-tr="plan-stop">Stop following it</button></div>`;
      else body = `<h3 class="card-title">Do you have a plan of your own?</h3><p class="field-help">Load it as a plan file. My Training then follows its weeks, and the coach adjusts them to what you really do. It stays on your own devices.</p><div class="btn-row">${pick('Load a plan file')}</div>`;
      return `<section class="card tr-card tr-planfile" id="trPlanFile">${body}${error}${input}</section>`;
    },

    /** The coach: how it went, what the rules changed, what is proposed, and a box for the rider's own words. */
    trainingCoachHtml(state, env) {
      const kept = state.review, monday = T().mondayOf(env.today), fresh = kept && kept.monday === monday, rules = Y().review(state, env), r = fresh ? kept : P().offline({ state, env, words: '' });
      const list = T().suggestions(state, env), busy = !!this._reviewAbort, live = this.aiCoach && this.aiCoach.isLive;
      const points = (r.points || []).slice(0, 5);
      const did = rules.changes.map((c) => `<li><b>${esc(c.title)}</b>${c.was && c.was.title !== c.title ? ` instead of ${esc(Y().lower(c.was.title))}` : c.was && c.was.min !== c.min ? ` ${esc(Y().hm(c.min))} instead of ${esc(Y().hm(c.was.min))}` : ''}<small>${esc(c.why)}</small></li>`).join('');
      const moved = this.planMovesHtml ? this.planMovesHtml(state, env) : '';
      const left = fresh && kept.left && kept.left.length ? `<details class="tr-why"${kept.asked ? ' open' : ''}><summary>${kept.asked ? 'Not possible' : 'Not used'} (${kept.left.length})</summary><ul>${kept.left.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></details>` : '';
      return `<section class="card tr-card tr-coach tr-o3" id="trCoach"><div class="tr-head"><div><h3 class="card-title">Your coach</h3><span class="tr-meta">${busy ? 'Looking at your last weeks…' : fresh && kept.by ? `${esc(kept.by)}, ${day(VeloMetrics.localDateKey(new Date(kept.at)), { weekday: 'long' })}` : 'From what you did and your plan'}</span></div>${busy ? '<button type="button" class="btn btn-sm" data-tr="review-stop">Stop</button>' : ''}</div>
        <p class="tr-say">${say(r.summary)}</p>
        ${this.coachPointsHtml(points)}
        ${did || moved ? `<h4 class="tr-sub">Already adjusted this week</h4>${did ? `<ul class="tr-did">${did}</ul>` : ''}${moved}` : ''}
        ${list.length ? `<h4 class="tr-sub">Your call${list.filter((s) => s.type !== 'end').length > 1 ? '<button type="button" class="btn btn-sm" data-tr="accept-all">Accept all</button>' : ''}</h4>${list.map((s) => this.trainingSuggestionHtml(s)).join('')}` : ''}${left}
        <form class="tr-ask" id="trCoachForm"><label for="trCoachWords">Something changed?</label><div class="tr-askrow"><input type="text" class="input-field" id="trCoachWords" maxlength="${MAX_WORDS}" autocomplete="off" placeholder="${live ? 'e.g. away next week, only a hotel gym' : 'e.g. away next week, or a sore knee'}" value="${esc(this._reviewWords || '')}"${busy ? ' disabled' : ''}><button type="submit" class="btn btn-primary"${busy ? ' disabled' : ''}>${icon('sparkles')}${busy ? 'Thinking…' : 'Update my plan'}</button></div></form>
        ${this._reviewError ? `<p class="tr-reason" role="alert">${esc(this._reviewError)}</p>` : ''}</section>`;
    },

    coachPointsHtml(points) { return points.length ? `<ul class="tr-points">${points.map((p) => `<li class="${esc(p.tone)}">${say(p.text)}</li>`).join('')}</ul>` : ''; },

    trainingSuggestionHtml(s) {
      return `<div class="tr-sg"><div><b>${esc(s.title)}</b>${s.reason ? `<p>${say(s.reason)}</p>` : ''}${(s.evidence || []).length ? `<details class="tr-why"><summary>Why</summary><ul>${this.trainingEvidenceHtml(s.evidence)}</ul></details>` : ''}</div>
        <div class="btn-row">${s.type === 'end' ? '<button type="button" class="btn btn-primary" data-tr="settings">Choose the next goal</button>' : `<button type="button" class="btn btn-primary" data-tr="accept" data-id="${esc(s.key)}">Accept</button>`}<button type="button" class="btn" data-tr="dismiss" data-id="${esc(s.key)}">No thanks</button></div></div>`;
    },

    /**
     * The year as a mountain range: the height is the week's training time, the colour its block. `w`, `h`: the drawing's
     * size; `pad`: room above for the flags. Returns { svg, xs } with the place of every week in percent.
     */
    yearRidge(plan, today, { w = 1000, h = 190, pad = 44, id = 'yr' } = {}) {
      const real = Y().ridge(plan), n = real.length;
      // On a phone a week is only a few pixels wide: each summit then leans on its neighbours, so the range stays readable.
      const list = w / n > 12 ? real : real.map((x, i) => ({ ...x, min: (2 * x.min + (real[i - 1] || x).min + (real[i + 1] || x).min) / 4 }));
      const max = Math.max(1, ...list.map((x) => x.min)), base = h - 2, X = (i) => (n === 1 ? w / 2 : 14 + (i / (n - 1)) * (w - 28)), H = (x) => pad + (1 - (0.12 + 0.88 * Math.pow(x.min / max, 1.5))) * (base - pad);
      const pts = list.map((x, i) => [X(i), H(x)]), f = (v) => Math.round(v * 10) / 10;
      // A smooth line through the weeks that never overshoots them.
      const line = (p) => p.map(([x, y], i) => { if (!i) return `M${f(x)} ${f(y)}`; const [px, py] = p[i - 1], m = (x - px) / 2; return `C${f(px + m)} ${f(py)} ${f(x - m)} ${f(y)} ${f(x)} ${f(y)}`; }).join('');
      const far = list.map((x, i) => [X(i), H({ min: list.slice(Math.max(0, i - 2), i + 3).reduce((a, y) => a + y.min, 0) / list.slice(Math.max(0, i - 2), i + 3).length * 1.1 }) - 10]);
      const area = (p) => `${line(p)}L${f(p[n - 1][0] + 14)} ${f(p[n - 1][1])}V${h}H0V${f(p[0][1])}Z`;
      const blocks = [];
      list.forEach((x, i) => { const last = blocks[blocks.length - 1]; if (last && last.block === x.block) last.to = i; else blocks.push({ block: x.block, from: i, to: i }); });
      const color = (b) => SKY[b.block === null ? 0 : b.block % SKY.length], stops = blocks.map((b) => `<stop offset="${f((X(b.from) + X(b.to)) / 2 / w * 100)}%" stop-color="${color(b)}"/>`).join('');
      const at = list.findIndex((x) => today <= T().addDays(x.monday, 6)), here = today < plan.start ? -1 : at < 0 ? n : at, passed = here < 0 ? 0 : here >= n ? w : X(here) + (T().dow(today) / 7) * ((w - 28) / Math.max(1, n - 1));
      const flags = list.map((x, i) => ({ ...x, i })).filter((x) => x.flag);
      const marks = flags.map((x) => { const [px, py] = pts[x.i]; return x.event ? `<g class="yr-event"><path d="M${f(px)} ${f(py)}V${f(py - 26)}" /><path class="yr-pennant" d="M${f(px)} ${f(py - 27)}l15 5.5-15 5.5z"/></g>` : `<circle class="yr-test" cx="${f(px)}" cy="${f(py - 7)}" r="3.4"/>`; }).join('');
      const svg = `<svg class="yr-svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true" focusable="false"><defs>
          <linearGradient id="${id}c" x1="0" x2="1" y1="0" y2="0">${stops}</linearGradient><linearGradient id="${id}f" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity=".12"/></linearGradient>
          <mask id="${id}m"><rect width="${w}" height="${h}" fill="url(#${id}f)"/></mask><clipPath id="${id}p"><rect width="${f(passed)}" height="${h}"/></clipPath></defs>
          <path class="yr-far" d="${area(far)}" fill="url(#${id}c)"/><g mask="url(#${id}m)"><path class="yr-near" d="${area(pts)}" fill="url(#${id}c)"/>${passed ? `<path class="yr-done" d="${area(pts)}" fill="url(#${id}c)" clip-path="url(#${id}p)"/>` : ''}</g>
          <path class="yr-line" d="${line(pts)}" stroke="url(#${id}c)" vector-effect="non-scaling-stroke"/>${marks}</svg>`;
      return { svg, list: real, here, blocks: blocks.map((b) => ({ ...b, name: b.block === null ? '' : plan.blocks[b.block].name, color: color(b), left: X(b.from) / w * 100, width: (X(b.to) - X(b.from)) / w * 100 })), xs: list.map((_, i) => X(i) / w * 100), tops: pts.map((p) => p[1] / h * 100) };
    },

    /** One week of the ridge in words: { title, meta, flag }. */
    yearWeekText(plan, x) {
      const b = x.block === null ? null : plan.blocks[x.block], flags = Y().flags(this.trainingState()).filter((m) => m.monday === x.monday);
      return {
        title: x.n ? `Week ${x.n}` : 'First days', meta: [`${short(x.monday)} – ${short(T().addDays(x.monday, 6))}`, b && b.name, Y().hm(x.min), x.kind === 'easy' ? 'easier week' : ''].filter(Boolean).join(' · '),
        flag: flags.map((m) => `${day(m.date, { weekday: 'short', day: 'numeric', month: 'short' })}: ${m.title}`).join(' · '), why: b ? b.why : ''
      };
    },

    trainingYearHtml(state, env, size = {}) {
      const plan = T().year(state);
      if (!plan) return '';
      const R = this._yrGeo = this.yearRidge(plan, env.today, size), i = T().clamp(this._yrWeek ?? T().clamp(R.here, 0, R.list.length - 1), 0, R.list.length - 1), x = R.list[i], t = this.yearWeekText(plan, x);
      const next = Y().flags(state).filter((m) => m.date >= env.today).slice(0, 3), left = T().diff(env.today, plan.start);
      return `<section class="card tr-card tr-year tr-o6" id="trYear" data-n="${R.list.length}"><div class="tr-head"><div><h3 class="card-title">${esc(plan.title)}</h3><span class="tr-meta">${left > 0 ? `Starts ${day(plan.start)}, ${inDays(left)}` : R.here >= R.list.length ? 'Finished' : R.list[R.here].n ? `Week ${R.list[R.here].n} of ${R.list[R.list.length - 1].n}` : 'First days'}</span></div></div>
        <div class="yr" style="--x:${R.xs[i]}%;--top:${R.tops[i]}%">${R.svg}<span class="yr-pin" aria-hidden="true"></span>
          <input type="range" class="yr-range" id="trYearRange" data-tr-year min="0" max="${R.list.length - 1}" step="1" value="${i}" aria-label="Week of the plan" aria-valuetext="${esc(`${t.title}, ${t.meta}${t.flag ? `, ${t.flag}` : ''}`)}"></div>
        <div class="yr-blocks" aria-hidden="true">${R.blocks.map((b) => `<span style="left:${b.left}%;width:${b.width}%;--c:${b.color}">${b.width > 7 ? esc(b.name) : ''}</span>`).join('')}</div>
        <div class="yr-now" id="trYearNow">${this.yearNowHtml(t, x)}</div>
        ${next.length ? `<ol class="yr-next">${next.map((m) => `<li><b>${esc(m.title)}</b><span class="num">${short(m.date)}, ${inDays(T().diff(env.today, m.date))}</span></li>`).join('')}</ol>` : ''}</section>`;
    },
    yearNowHtml(t, x) {
      return `<div><b>${esc(t.title)}</b><span class="tr-meta num">${esc(t.meta)}</span>${t.flag ? `<strong>${esc(t.flag)}</strong>` : t.why ? `<small>${esc(t.why)}</small>` : ''}</div><button type="button" class="btn btn-sm" data-tr="plan-week" data-v="${x.monday}">Open week</button>`;
    },
    /** The slider over the ridge moves: only the marker and the words under it change, so dragging stays smooth. */
    onYearRange(el) {
      const plan = T().year(this.trainingState()), box = el.closest('.tr-year');
      if (!plan || !box) return;
      const i = Number(el.value), R = this._yrGeo, x = R.list[i], t = this.yearWeekText(plan, x);
      this._yrWeek = i;
      const yr = el.closest('.yr');
      yr.style.setProperty('--x', `${R.xs[i]}%`);
      yr.style.setProperty('--top', `${R.tops[i]}%`);
      el.setAttribute('aria-valuetext', `${t.title}, ${t.meta}${t.flag ? `, ${t.flag}` : ''}`);
      box.querySelector('.yr-now').innerHTML = this.yearNowHtml(t, x);
    },

    /** The rider next to the plan: FTP, the main lifts, the longest ride and run. */
    trainingStandingHtml(state, env) {
      const word = { good: 'On or above the plan', on: 'On the way', behind: 'Below the plan' };
      const list = Y().standing(state, env);
      if (!list.length) return '';
      return `<section class="card tr-card tr-you" id="trYou"><h3 class="card-title">Plan and you</h3><div class="tr-goals">${list.map((x) => `<div class="tr-goal ${x.state}" style="--tc:${(this.sportColors || COLOR)[x.sport]}"><span>${esc(x.label)}</span><b class="num">${esc(x.now)}${x.unit ? ` <small>${x.unit}</small>` : ''}</b><small>${esc(x.plan)}</small><em>${word[x.state]}</em></div>`).join('')}</div></section>`;
    }
  });
})();
