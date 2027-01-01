/**
 * APEX VELO // LAB - lifting sessions in the AI Coach chat (mixin on VeloApp).
 *
 * "Create a Hevy workout" builds, tailors or updates lifting sessions from the rider's words, plan, lifts, recovery and
 * Hevy routines (js/velo-lift-coach.js). Each shows as a card in the thread. "Send to Hevy" makes or updates the routine
 * "Apex: <title>"; a session that belongs to My Training then replaces the planned one there too. Without an AI key the
 * planned or next lifting day is shown. The rider can paste a plan of their own (setting apex_coach_own_plan), which the
 * coach reads with every question, ride and lifting session.
 */
(function () {
  const L = () => VeloLiftCoach;
  const T = () => VeloTraining;
  const CC = () => VeloCoachChat;
  const OWN_PLAN_KEY = 'apex_coach_own_plan';
  const MAX_TEXT = 4000;
  const TIMEOUT_MS = 190000;
  const HEVY_MS = 5 * 60 * 1000;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => VeloApp.esc(s);
  /** AI text that belongs on one line: its bold and links are drawn, never shown as signs. */
  const say = (s) => (window.VeloMarkdown ? window.VeloMarkdown.line(s) : esc(s));
  const icon = (id, cls = 'ic') => `<svg class="${cls}" aria-hidden="true"><use href="#i-${id}"/></svg>`;
  const newId = () => (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `msg_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`);
  const weekday = (day) => new Date(T().ms(day)).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });

  Object.assign(VeloApp.prototype, {
    initLiftCoach() {
      const own = $('inputCoachOwnPlan');
      if (own) {
        own.maxLength = L().MAX_PLAN;
        this.on(own, 'change', () => {
          const text = own.value.trim();
          try { if (text) localStorage.setItem(OWN_PLAN_KEY, text); else localStorage.removeItem(OWN_PLAN_KEY); } catch (e) { this.showToast('Your plan could not be saved in this browser.', 'error'); return; }
          this.syncOwnPlan();
          this.showToast(text ? 'Saved. The coach reads this plan from now on.' : 'Your own plan was removed.', 'success');
        });
      }
      this.syncOwnPlan();
    },

    /** The plan text the rider pasted for the coach, or ''. */
    coachOwnPlan() { try { return (localStorage.getItem(OWN_PLAN_KEY) || '').slice(0, L().MAX_PLAN); } catch (e) { return ''; } },
    syncOwnPlan() {
      const own = $('inputCoachOwnPlan'), text = this.coachOwnPlan();
      if (own && document.activeElement !== own) own.value = text;
      this.setText('coachOwnPlanState', text ? 'The coach reads it' : 'None yet');
    },

    /** Lifting sessions still open in this week's plan, with the exercises as they stand after today's check-in. */
    liftSessions(state, env) {
      if (!state.startedAt) return [];
      return T().viewWeek(state, T().mondayOf(env.today), env).sessions.filter((s) => s.sport === 'lift' && s.status === 'planned').map((s) => {
        const lift = this.trainingLift(s, state, env); // null when the check-in says rest
        return { id: s.id, date: s.date, kind: s.kind, title: s.title, min: s.min, rows: lift ? lift.rows : T().liftPlan(s, state, env), eased: !!(lift && lift.eased) };
      });
    },

    /** "Start from" in the options: this week's open lifting sessions, or something new. Keeps the rider's choice. */
    renderLiftBase(pick = null) {
      const el = $('selectLiftBase');
      if (!el) return;
      let sessions = [];
      try { const { state, env } = this.trainingNow(); sessions = this.liftSessions(state, env).map((s) => ({ ...s, today: s.date === env.today })); } catch (e) { console.warn('Lift coach: no plan sessions', e); }
      const want = pick || el.value || 'auto';
      el.innerHTML = `<option value="auto">Coach decides</option>${sessions.map((s) => `<option value="${esc(s.id)}">${esc(s.today ? 'Today' : weekday(s.date))}: ${esc(s.title)}</option>`).join('')}<option value="new">Something new, outside my plan</option>`;
      el.value = [...el.options].some((o) => o.value === want) ? want : 'auto';
    },

    /** Hevy's exercise names and the rider's routines, kept for a few minutes: { exercises, routines, error }. */
    async hevyCatalog(signal) {
      if (this._hevyCatalog && Date.now() - this._hevyCatalog.at < HEVY_MS) return this._hevyCatalog;
      if (window.__APEX_DEMO_MODE__) return { exercises: null, routines: [], error: 'Hevy is not connected in Demo mode.' };
      const get = async (path) => { const r = await fetch(path, { cache: 'no-store', signal }), j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || `Hevy did not answer (HTTP ${r.status}).`); return j; };
      try {
        const [e, r] = await Promise.all([get('api/hevy/exercises'), get('api/hevy/routines').catch(() => ({ routines: [] }))]);
        this._hevyCatalog = { at: Date.now(), exercises: e.exercises && e.exercises.length ? e.exercises : null, routines: r.routines || [], error: '' };
        return this._hevyCatalog;
      } catch (e) {
        if (signal && signal.aborted) throw e;
        return { exercises: null, routines: [], error: e.message };
      }
    },

    /** "Create a Hevy workout": builds, tailors or updates lifting sessions from the rider's words. */
    async coachBuildLift(raw, { focusIndex = -1, base = null } = {}) {
      const text = String(raw || '').trim(), input = $('askInput'), c = this.aiCoach;
      if (this._askBusy || !c) return;
      if (text.length > MAX_TEXT) { this.showToast(`Please keep a message under ${MAX_TEXT} characters.`, 'warning'); return; }
      const pick = base || ($('selectLiftBase') || {}).value || 'auto';
      const before = this.askMessages, earlier = text || focusIndex >= 0 ? CC().brief(before, { focus: focusIndex, maxChars: 6000 }) : '';
      // Numbers the rider typed, or that were checked in an earlier session here, may be used as weights.
      const said = before.slice(-12).map((m) => (m.role === 'user' ? m.content : m.role === 'lift' ? L().liftText(m.lift) : '')).join(' ');
      const ask = { id: newId(), role: 'user', content: text, intent: 'lift', at: Date.now() };
      this.askMessages.push(ask);
      this.coachTakeInput();
      this.saveAsk();
      const ac = new AbortController(), timer = setTimeout(() => ac.abort('timeout'), TIMEOUT_MS);
      this._askAbort = ac;
      this.coachBusy('lift', 'Reading your lifts and plan');
      try {
        if (!c.isLive) await c.detectEngine();
        const live = c.isLive, hevy = await this.hevyCatalog(ac.signal), { state, env } = this.trainingNow();
        const sessions = this.liftSessions(state, env).map((s) => ({ ...s, chosen: s.id === pick }));
        const ctx = { words: text, earlier, said, isNew: pick === 'new', state, env, sessions, hevy, own: this.coachOwnPlan() };
        let out, label = '';
        if (live) {
          const effort = VeloAiCoach.supportsEffort(c.model) ? c.effort : null;
          this._askBusyInfo.label = `Building your lifting session with ${VeloAiCoach.labelFor(c.model)}`;
          this.renderAskThread();
          const prompt = L().buildPrompt(ctx) + (pick === 'new' ? '\nTHEY CHOSE "SOMETHING NEW, OUTSIDE MY PLAN": planId is null.' : '');
          const res = await fetch(VeloAiCoach.COACH_URL, { method: 'POST', cache: 'no-store', signal: ac.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt, provider: c.provider, model: c.model, effort }) });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw Object.assign(new Error(data.error || `The local server answered ${res.status}.`), { server: true });
          if (data.stopReason === 'max_tokens') throw new Error('the answer was cut off. Ask for fewer sessions at once');
          out = L().read(data.text, pick === 'new' ? { ...ctx, sessions: [] } : ctx);
          label = VeloAiCoach.labelFor(data.model || c.model);
        } else out = L().offline(ctx);
        const secs = ((performance.now() - this._askStarted) / 1000).toFixed(1), group = newId(), many = out.lifts.length > 1;
        if (out.reply && out.lifts.length !== 1) this.askMessages.push({ id: newId(), role: 'assistant', content: out.reply, meta: `${label} · ${secs} s`, at: Date.now() });
        out.lifts.forEach((lift, n) => this.askMessages.push({
          id: newId(), role: 'lift', at: Date.now() + n + 1, lift: { ...lift, eased: !!(sessions.find((s) => s.id === lift.planId) || {}).eased }, reply: many ? '' : out.reply, live, modelLabel: label,
          group: many ? group : '', base: pick, hevyError: hevy.error || '', ...(live || !text ? {} : { wordsUnread: true })
        }));
        this.renderLiftBase('auto');
      } catch (e) {
        const reason = ac.signal.aborted ? ac.signal.reason : null;
        if (this.askMessages.includes(ask)) this.askMessages.splice(this.askMessages.indexOf(ask), 1);
        if (input && text && !input.value.trim()) { input.value = text; this.sizeAskInput(); }
        if (reason !== 'stop') {
          console.warn('Coach chat: lifting session failed', e);
          this.askMessages.push({ role: 'error', content: reason === 'timeout' ? 'No answer after 3 minutes. Try again, or ask for less at once.' : e.server ? e.message : /fetch|network/i.test(e.message) ? `Can't reach the app server. Open the app with ${VeloApp.LAUNCHER}.` : `Could not build the session: ${e.message}. Try again.` });
        }
      } finally {
        clearTimeout(timer);
        this.coachIdle();
        this.renderAskThread();
        this.saveAsk();
      }
    },

    /** "send it to Hevy" typed in the chat: the newest session (or all of the newest set). True when that is what it was. */
    coachSendTyped(raw) {
      const t = String(raw || '').trim();
      if (!/^(?:(?:please|ok|okay|great|good|perfect|yes)[\s,.!]+)*(?:send|put|add|export|push|save|update)\s+(?:it|this|that|them|these|those|all|both|everything)(?:\s+(?:all|both|one|workouts?|sessions?))?\s+(?:to|in|into|on)\s+hevy(?:\s+(?:please|now))?[.!]*$/i.test(t)) return false;
      const last = [...this.askMessages].reverse().find((m) => m.role === 'lift');
      if (!last) return false;
      this.coachTakeInput();
      this.updateCoachGoButton();
      this.sendLiftsToHevy(last.group ? this.askMessages.filter((m) => m.role === 'lift' && m.group === last.group) : [last]);
      return true;
    },

    async sendLiftsToHevy(messages) {
      if (this._liftSending || this._hevySending) return;
      if (window.__APEX_DEMO_MODE__) { this.showToast('Hevy is not connected in Demo mode.', 'info'); return; }
      const left = [], names = [];
      let failed = '';
      for (const m of messages) {
        this._liftSending = m.id;
        this.renderAskThread({ scroll: false });
        try {
          const r = await this.postRoutineToHevy({ title: m.lift.title, day: m.lift.day ? weekday(m.lift.day) : '', rows: m.lift.rows, eased: m.lift.eased });
          m.sent = Date.now();
          names.push(r.routine.title);
          left.push(...r.missing);
          this._hevyCatalog = null; // the routines there have changed
          this.useLiftInPlan(m, true);
        } catch (e) { failed = e.message; break; }
      }
      this._liftSending = null;
      this.saveAsk();
      this.renderAskThread({ scroll: false });
      const done = names.length ? `In Hevy under Routines: ${names.map((n) => `"${n}"`).join(', ')}.${left.length ? ` Not in your Hevy list, so left out: ${[...new Set(left)].join(', ')}.` : ''}` : '';
      this.showToast([done, failed].filter(Boolean).join(' '), failed || left.length ? 'warning' : 'success');
      this.coachAnnounce(failed || 'Sent to Hevy');
    },

    /** Puts a session made in the chat in the place of the planned one in My Training. Returns whether it did. */
    useLiftInPlan(m, sent = false) {
      const { state, env } = this.trainingNow(), lift = m.lift;
      const s = lift.planId && state.startedAt ? T().viewWeek(state, T().mondayOf(env.today), env).sessions.find((x) => x.id === lift.planId && x.sport === 'lift' && x.status === 'planned') : null;
      if (!s) return false;
      let next = state;
      if (m.live) {
        next = { ...state, custom: { ...state.custom, [s.id]: { kind: s.kind, rows: lift.rows, eased: !!lift.eased, at: Date.now() } } };
        this.saveTraining(next);
        m.planned = true;
      }
      if (sent) this.markSentToHevy(s, next, env);
      this.refreshTraining();
      return true;
    },

    liftCardAction(act, m, i) {
      if (act === 'lift-send') this.sendLiftsToHevy([m]);
      else if (act === 'lift-send-all') this.sendLiftsToHevy(this.askMessages.filter((x) => x.role === 'lift' && x.group === m.group));
      else if (act === 'lift-plan') {
        const ok = this.useLiftInPlan(m);
        this.saveAsk();
        this.renderAskThread({ scroll: false });
        this.showToast(ok ? `My Training now shows this session on ${weekday(m.lift.day)}.` : 'That planned session is no longer open.', ok ? 'success' : 'info');
      } else if (act === 'change') {
        this.setCoachIntent('lift', { focus: true });
        const input = $('askInput');
        if (input) input.placeholder = window.matchMedia && window.matchMedia('(max-width: 640px)').matches ? 'How should it change?' : 'How should it change? e.g. shorter, no barbell, swap the bench press, more back work';
      } else if (act === 'again') {
        let text = '';
        for (let j = i - 1; j >= 0; j--) if (this.askMessages[j].role === 'user') { text = this.askMessages[j].content; break; }
        this.coachBuildLift(text, { base: m.base || 'auto' });
      }
    },

    coachLiftCardHtml(m, i) {
      const x = m.lift, sets = x.rows.reduce((a, r) => a + r.sets, 0), busy = this._liftSending === m.id, all = m.group ? this.askMessages.filter((y) => y.role === 'lift' && y.group === m.group) : [];
      const pair = (r) => (r.superset ? `<span class="chip chip-ghost chip-xs">Superset ${esc(r.superset)}</span>` : '');
      const rows = x.rows.map((r) => `<li><div class="tr-lift"><b>${esc(r.name)} ${pair(r)}</b><span class="num">${esc(L().setsText(r))}</span></div>${r.why ? `<small>${say(r.why)}</small>` : ''}</li>`).join('');
      const notes = [...(x.notes || []), ...(m.hevyError && !m.sent ? [/Hevy/.test(m.hevyError) ? m.hevyError : `Hevy: ${m.hevyError}`] : [])];
      const why = [x.why && x.why !== m.reply ? `<p>${say(x.why)}</p>` : '', (x.evidence || []).length ? `<h4>The science behind this</h4><ul class="evidence-list">${this.trainingEvidenceHtml(x.evidence)}</ul>` : ''].join('');
      const last = all.length > 1 && all[all.length - 1] === m, off = this._liftSending ? ' disabled' : '';
      return `<article class="coach-card coach-lift">
          <div class="cc-eyebrow">${icon('dumbbell', 'ic ic-xs')}Lifting · ${esc(m.live ? m.modelLabel : 'from your plan and lifts')}</div>
          <h3 class="cc-title">${esc(x.title)}</h3>
          <p class="cc-meta num"><b>About ${esc(x.min)} min</b> · ${x.rows.length} exercises · ${sets} sets${x.day ? ` · ${esc(weekday(x.day))} in My Training` : ''}</p>
          ${m.reply ? `<p class="cc-lead">${say(m.reply)}</p>` : ''}
          <ul class="tr-lifts cc-lifts">${rows}</ul>
          ${notes.map((n) => `<p class="cc-warn">${esc(n)}</p>`).join('')}
          ${why ? `<details class="cc-more"><summary>Why</summary>${why}</details>` : ''}
          <div class="btn-row cc-actions">
            <button type="button" class="btn ${m.sent ? '' : 'btn-primary'}" data-coach-act="lift-send" data-i="${i}"${off}>${icon(m.sent && !busy ? 'check' : 'upload')}${busy ? 'Sending...' : m.sent ? 'Sent to Hevy' : 'Send to Hevy'}</button>
            <button type="button" class="btn btn-ghost" data-coach-act="change" data-i="${i}">${icon('edit')}Change</button>
            ${x.planId && m.live && !m.planned ? `<button type="button" class="btn btn-ghost" data-coach-act="lift-plan" data-i="${i}">Use in My Training</button>` : ''}
            <button type="button" class="btn btn-ghost cc-icon-btn" data-coach-act="again" data-i="${i}" aria-label="Build it again" title="Build it again">${icon('refresh')}</button>
          </div>
          ${last ? `<button type="button" class="btn btn-primary" data-coach-act="lift-send-all" data-i="${i}"${off}>${icon('upload')}Send all ${all.length} to Hevy</button>` : ''}
        </article>${m.wordsUnread ? `<div class="ask-meta"><span>Your planned or next session · <button type="button" class="link-btn" data-coach-act="settings" data-i="${i}">Add an AI key</button> to build from your own words</span></div>` : ''}`;
    }
  });
})();
