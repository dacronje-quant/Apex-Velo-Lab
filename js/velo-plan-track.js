/**
 * APEX VELO // LAB - the rider's own dated plan next to what they did, week by week, and how it goes on from there.
 * Pure logic for the Calendar: no DOM, storage or network. The plan and its rules are js/velo-year-plan.js.
 *
 *  - weeks() is every week of the plan: what was planned, done, missed or left out, and the weeks ahead as they
 *    stand when the rules follow what was done until now. The plan file itself never changes.
 *  - sum() counts any stretch of days; goals() says how the next tests and events look from here.
 *  - adjust() makes the changes the rules propose by itself, for a rider who switched that on (`follow.adjust`).
 *    Every one is kept in `moves` with what was there before, so undo() can put it back. The AI coach's proposals
 *    always wait for a yes.
 */
class VeloPlanTrack {
  static get T() { return typeof VeloTraining !== 'undefined' ? VeloTraining : require('./velo-training.js'); }
  static get Y() { return VeloPlanTrack.T.Year; }

  /** The first day that counts: the plan's, or the day the rider began to follow it. */
  static from(state) { const p = state.plan, f = state.follow && state.follow.from; return f && f > p.start ? f : p.start; }

  // ----------------------------------------------------------------- weeks ---
  /**
   * [{ monday, end, n, block, kind, when: 'past'|'now'|'ahead', sessions, extra }], or [] without a plan. Sessions have a
   * status as in VeloTraining.viewWeek; `was` holds what the plan said where the rules changed one, `coach` says why.
   */
  static weeks(state, env) {
    const P = VeloPlanTrack, T = P.T, plan = T.year(state);
    if (!plan) return [];
    const monday = T.mondayOf(env.today), from = P.from(state), ahead = P.ahead(state, env);
    return plan.weeks.map((w) => {
      const base = { monday: w.start, end: T.addDays(w.start, 6), n: w.n, block: w.block, kind: w.kind };
      if (w.start > monday) return { ...base, when: 'ahead', sessions: ahead.get(w.start), extra: [] };
      if (base.end < from) return { ...base, when: 'past', sessions: [], extra: [] }; // before the rider followed it
      const v = T.viewWeek(state, w.start, env);
      return { ...base, when: w.start === monday ? 'now' : 'past', sessions: v.sessions.filter((s) => s.year && s.date >= from), extra: v.extra.filter((a) => a.day >= from) };
    });
  }

  /**
   * The weeks after this one as Map(monday => sessions). The rules for runs and long rides grow each session from the
   * ones before it, so they are carried forward here as if the rest is done from now on: after a few missed long rides
   * the coming ones start smaller and climb back to the plan.
   */
  static ahead(state, env) {
    const P = VeloPlanTrack, T = P.T, Y = P.Y, plan = T.year(state), out = new Map(), monday = T.mondayOf(env.today);
    const done = env.activities.filter((a) => (a.sport === 'ride' || a.sport === 'run') && a.day <= env.today && T.diff(a.day, env.today) <= 125);
    const will = (s) => { if (s.sport !== 'lift') done.push({ id: `plan_${s.id}`, day: s.date, sport: s.sport, min: s.min, km: s.km || 0, ifac: 0, tss: 0, lifts: [] }); };
    const now = T.viewWeek(state, monday, env).sessions.filter((s) => s.status === 'planned');
    now.forEach(will);
    let short = now.some((s) => s.role === 'key') ? null : Y.keyShort(state, env); // one shorter interval ride, then on as planned
    for (const w of plan.weeks) {
      if (w.start <= monday) continue;
      out.set(w.start, T.sessionsOf(state, w.start).filter((s) => !s.removed && s.date >= P.from(state)).sort((a, b) => a.date.localeCompare(b.date)).map((s) => {
        if (s.skipped) return { ...s, status: 'skipped' };
        const x = Y.dose(s, state, { ...env, today: s.date, activities: done }, { short });
        if (s.role === 'key') short = null;
        will(x);
        if (!x.was) return { ...x, status: 'planned' };
        const why = x.sport === 'run' && x.km ? `Grows step by step from the runs you do: ${Y.n1(x.km)} km here, your plan has ${Y.n1(s.km)} km.`
          : x.role === 'long' ? `Grows step by step from the rides you do: ${Y.hm(x.min)} here, your plan has ${Y.hm(s.min)}.` : x.coach;
        return { ...x, coach: why, status: 'planned' };
      }));
    }
    return out;
  }

  // ---------------------------------------------------------------- numbers ---
  static planMin(s) { return s.was && s.was.min ? s.was.min : s.min; }

  /**
   * Planned and done between two days. A session belongs to its planned day. `due` are the ones whose day has passed
   * or that are done already: the fair number to hold `done` against. `open` leaves out what the rider left out.
   * Minutes are as the plan has them.
   */
  static sum(weeks, from, to, today) {
    const P = VeloPlanTrack, z = () => ({ n: 0, min: 0 });
    const out = { all: z(), open: z(), due: z(), done: z(), missed: 0, skipped: 0, extra: z(), sport: {} };
    const add = (o, min) => { o.n++; o.min += min; };
    for (const w of weeks) {
      if (w.end < from || w.monday > to) continue;
      for (const s of w.sessions) {
        if (s.date < from || s.date > to) continue;
        const min = P.planMin(s), sp = out.sport[s.sport] || (out.sport[s.sport] = { all: 0, open: 0, due: 0, done: 0 });
        add(out.all, min); sp.all++;
        if (s.status !== 'skipped') { add(out.open, min); sp.open++; }
        if (s.date < today || s.status === 'done') { add(out.due, min); sp.due++; }
        if (s.status === 'done') { add(out.done, s.actualMin); sp.done++; } else if (s.status === 'missed') out.missed++; else if (s.status === 'skipped') out.skipped++;
      }
      for (const a of w.extra) if (a.day >= from && a.day <= to) add(out.extra, Math.round(a.min));
    }
    out.share = out.due.n ? out.done.n / out.due.n : null;
    return out;
  }

  /** The next tests, firsts and events: { date, title, sport, event, id, monday, state: 'good'|'watch'|'', text }. */
  static goals(state, env, weeks, count = 3) {
    const P = VeloPlanTrack, T = P.T, Y = P.Y, plan = T.year(state);
    if (!plan) return [];
    const all = weeks.flatMap((w) => w.sessions), byId = new Map(all.map((s) => [s.id, s]));
    return Y.flags(state).filter((m) => m.date >= env.today && m.date >= P.from(state)).filter((m) => { const s = byId.get(m.id); return !s || (s.status !== 'done' && s.status !== 'skipped'); }).slice(0, count).map((m) => {
      const s = byId.get(m.id), out = { ...m, date: s ? s.date : m.date, state: '', text: '' };
      if (s && s.role === 'test') {
        const t = plan.targets.find((x) => x.day >= T.addDays(m.date, -10) && x.day <= T.addDays(m.date, 10));
        if (t && env.ftp > 0) { const f = Math.round(env.ftp); out.state = f >= t.ftp[0] ? 'good' : f < t.ftp[0] - 15 && T.diff(env.today, m.date) <= 42 ? 'watch' : ''; out.text = `FTP ${f} W now, your plan expects ${t.ftp[0]}–${t.ftp[1]} W`; }
      } else if (s && s.event && s.sport === 'ride') {
        // The longest ride of the ten weeks before says whether the legs will know the distance.
        const since = T.addDays(m.date, -70), before = all.filter((x) => x.sport === 'ride' && !x.event && x.date >= since && x.date < m.date && x.status !== 'skipped');
        const plans = Math.max(0, ...before.map(P.planMin)), rode = Math.max(0, ...env.activities.filter((a) => a.sport === 'ride' && a.day >= since && a.day < m.date).map((a) => Math.round(a.min)));
        const longest = Math.max(rode, ...before.filter((x) => x.status === 'planned').map((x) => x.min));
        if (plans > 0 && longest > 0) { const ok = longest >= plans * 0.9; out.state = ok ? 'good' : 'watch'; out.text = ok ? `Longest ride before it: ${Y.hm(longest)}, as your plan needs` : `Longest ride before it is heading for ${Y.hm(longest)}, your plan has ${Y.hm(plans)}: keep every long ride from here`; }
      } else if (s && s.km) { const w = s.was && s.was.km ? s.was.km : s.km, ok = s.km >= w - 0.05; out.state = ok ? 'good' : 'watch'; out.text = ok ? `The runs before it build up to ${Y.n1(w)} km` : `Heading for ${Y.n1(s.km)} km that day, your plan has ${Y.n1(w)} km`; }
      else if (s && s.sport === 'ride') { const w = P.planMin(s), ok = s.min >= w * 0.9; out.state = ok ? 'good' : 'watch'; out.text = ok ? `The rides before it build up to ${Y.hm(w)}` : `Heading for ${Y.hm(s.min)} that day, your plan has ${Y.hm(w)}`; }
      return out;
    });
  }

  // ----------------------------------------------------- changes by itself ---
  static MOST = 8; // changes in one go; more would mean the rules disagree with themselves

  /** What the rules alone may change: never the AI coach's proposals, and never the end of the plan. */
  static own(sg) { return !sg.coach && ['move', 'week', 'swap'].includes(sg.type); }

  /** The sessions a change is about to touch, as they are now: { monday: { sessions, all } }. */
  static before(state, sg, today) {
    const T = VeloPlanTrack.T, plan = T.year(state), out = {};
    const list = (m) => (state.weeks[m] ? state.weeks[m].sessions : T.Year.sessions(plan, m));
    if (sg.week) out[sg.week.monday] = { all: true, sessions: list(sg.week.monday) };
    for (const c of sg.changes || []) { const m = c.monday || T.mondayOf(today), s = list(m).find((x) => x.id === c.id); if (s) (out[m] = out[m] || { sessions: [] }).sessions.push(s); }
    return out;
  }

  /**
   * Makes the open suggestions of the rules. Returns { state, made: [{ key, title }] }; the same state when there is
   * nothing to do. A change whose reason went away (the "missed" session arrived later from a watch) is put back first.
   */
  static adjust(state, env, now = Date.now()) {
    const P = VeloPlanTrack, T = P.T, plan = T.year(state), made = [];
    if (!plan || !state.follow.adjust || !state.startedAt) return { state, made };
    let next = state;
    const monday = T.mondayOf(env.today);
    for (const [key, m] of Object.entries(state.moves || {})) {
      if (m.undone || m.monday !== monday || !next.weeks[monday]) continue;
      const back = P.undo(next, key, now, true); // the week before the change shows which session the late news belongs to
      const late = m.missed ? T.viewWeek(back, monday, env, { raw: true }).sessions.some((s) => s.id === m.missed && s.status === 'done' && s.doneOn < m.day)
        : m.back && P.trained(next, env, T.addDays(monday, -7));
      if (late) next = back;
    }
    // An order of this week the rider undid is not tried again in another way: it stays a suggestion.
    const kept = Object.entries(next.moves || {}).some(([key, m]) => key.startsWith('order_') && m.monday === monday && m.undone && !m.late);
    for (let i = 0; i < P.MOST; i++) {
      const sg = T.suggestions(next, env).find((x) => P.own(x) && !(kept && x.key.startsWith('order_')));
      if (!sg) break;
      const was = P.before(next, sg, env.today), first = (sg.changes || [])[0];
      next = T.accept(next, sg, env.today, now);
      next.moves = { ...next.moves, [sg.key]: { at: now, day: env.today, monday, title: sg.title, reason: sg.reason || '', was, ...(/^missed_/.test(sg.key) && first ? { missed: first.id } : {}), ...(sg.week ? { back: true } : {}) } };
      made.push({ key: sg.key, title: sg.title });
    }
    return { state: next, made };
  }
  /** More than one session of that week was done after all, so it was no week off. */
  static trained(state, env, monday) { return VeloPlanTrack.Y.tally(state, monday, env).done > 1; }

  /**
   * Puts back what one change replaced. It is not made again, unless it was only `late` news that undid it. What the
   * rider deleted or had added since then stays so.
   */
  static undo(state, key, now = Date.now(), late = false) {
    const m = state.moves && state.moves[key];
    if (!m || m.undone) return state;
    const weeks = { ...state.weeks };
    for (const [monday, b] of Object.entries(m.was || {})) {
      const w = weeks[monday], by = new Map(b.sessions.map((s) => [s.id, s]));
      if (!w) continue;
      const { as, of, ...rest } = w;
      const back = (s, old) => (old && !!old.removed !== !!s.removed ? { ...old, removed: !!s.removed } : old || s), is = new Map(w.sessions.map((s) => [s.id, s]));
      weeks[monday] = b.all ? { ...rest, at: now, sessions: [...b.sessions.map((s) => (is.has(s.id) ? back(is.get(s.id), s) : s)), ...w.sessions.filter((s) => s.added && !by.has(s.id))].sort((x, y) => x.date.localeCompare(y.date)) }
        : { ...w, at: now, sessions: w.sessions.map((s) => back(s, by.get(s.id))) };
    }
    const moves = { ...state.moves, [key]: { ...m, at: now, undone: true, ...(late ? { late: true } : {}) } };
    return { ...state, weeks, moves, dismissed: { ...state.dismissed, [key]: true } };
  }

  /** The changes made by themselves that still stand, newest first. */
  static made(state, today, days = 14) {
    const T = VeloPlanTrack.T;
    return Object.entries(state.moves || {}).filter(([, m]) => !m.undone && T.diff(m.day, today) <= days).map(([key, m]) => ({ key, ...m })).sort((a, b) => b.at - a.at || a.key.localeCompare(b.key));
  }
}

if (typeof window !== 'undefined') window.VeloPlanTrack = VeloPlanTrack;
if (typeof module !== 'undefined' && module.exports) module.exports = VeloPlanTrack;
