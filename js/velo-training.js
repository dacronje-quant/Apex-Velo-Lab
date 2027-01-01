/**
 * APEX VELO // LAB - My Training: one plan for lifting, riding and running (pure logic, no DOM).
 *
 * The plan is worked out from what was actually done, not from what was scheduled:
 *  - A week is placed on the calendar by rules (heavy legs away from hard rides, no runs back to back).
 *  - Recorded activities are matched to it, so a session done on another day counts.
 *  - Weights, run steps and today's dose are computed from the latest history each time they are shown.
 *  - Changes to the week are suggestions the rider accepts. Only easing today off is automatic, with an undo.
 *
 * Loads are kept apart (legs, upper body, heart and lungs, running impact) because no validated formula
 * joins lifting, riding and running in one number. Their weights and decay times are estimates, and are
 * compared with the rider's own last six weeks as soon as there is enough history.
 *
 * Shapes
 *  state     { v, startedAt, optAt, options, weeks: { monday: { at, sessions } }, log: { day: { feel, legs, issue, weight, protein, at } },
 *              (`at` = when the rider last changed it, 0 for a week the app made; lets VeloSync join two devices)
 *              rpe: { activityId: 1-10 }, keep: { day: true }, dismissed: { key: true } }
 *  activity  { id, day, sport: 'lift'|'ride'|'run'|'other', min, title, heavyLegs, lifts: [parsed exercises], load, tss, ifac, km }
 *  env       { today, activities, readiness, blockSessions, ftp, ftpHistory, weightKg }
 */
class VeloTraining {
  static KEY = 'apex_training_v1';
  static DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  static FOCUS = {
    muscle: { label: 'Muscle and strength', lead: 'lifting' },
    strength: { label: 'Maximum strength', lead: 'lifting' },
    ftp: { label: 'Raise FTP', lead: 'riding' },
    run: { label: 'Run 5 km easily', lead: 'running' }
  };
  /** hours: null = no limit, so recovery alone decides how much fits in a week. */
  static DEFAULTS = { focus: 'muscle', weeks: 10, lifts: 3, rides: 2, runs: 2, hours: null, days: [0, 1, 2, 3, 4, 5, 6], runLevel: 'auto' };

  static GRADES = { A: 'strong evidence', B: 'good evidence', C: 'expert consensus or early evidence', E: 'our estimate, no proven formula' };
  /** What each rule rests on. `plain` is shown to the rider; only these references are ever displayed. */
  static EVIDENCE = {
    concurrent: { grade: 'A', topic: 'Lifting and endurance together', plain: 'Doing both barely affects muscle and strength gains when the load is sensible. Explosive strength suffers most when both are done in one session.', refs: ['Schumann et al., 2022'] },
    spacing: { grade: 'C', topic: 'Keeping hard sessions apart', plain: 'In a seven-week trial, lifting and endurance back to back gave smaller strength gains than six or 24 hours apart. If they must be back to back, lift first.', refs: ['Robineau et al., 2016', 'Eddens et al., 2018'] },
    volume: { grade: 'A', topic: 'Sets per muscle', plain: 'More weekly sets build more muscle, with shrinking returns. About 10 or more hard sets per muscle a week is a good target, reached gradually.', refs: ['Schoenfeld et al., 2017', 'Baz-Valle et al., 2022'] },
    effort: { grade: 'B', topic: 'How close to failure', plain: 'Going all the way to failure adds little muscle over stopping a rep or two short. Holding back also leaves more for your rides and runs, which is our reasoning, not a study result.', refs: ['Refalo et al., 2023'] },
    progression: { grade: 'B', topic: 'Adding weight or reps', plain: 'Adding reps and adding weight work about equally well over eight weeks. Here you add reps to the top of the range, then weight.', refs: ['Plotkin et al., 2022'] },
    deload: { grade: 'C', topic: 'Lighter weeks', plain: 'Lighter weeks are common coaching practice for recovery. How often you need one is not well studied.', refs: ['Bell et al., 2023'] },
    cyclist: { grade: 'B', topic: 'Heavy lifting for cyclists', plain: 'Heavy leg work can improve cycling performance and economy without harming endurance.', refs: ['Rønnestad & Mujika, 2014'] },
    run: { grade: 'B', topic: 'Avoiding running injuries', plain: 'Runs more than about 10% longer than your longest of the last 30 days came with clearly more overuse injuries in 5,205 runners.', refs: ['Frandsen et al., 2025'] },
    recovery: { grade: 'B', topic: 'Heart rate variability', plain: 'Timing hard days by your heart rate variability trend did as well as a fixed plan or slightly better, in small studies. One night says little.', refs: ['Vesterinen et al., 2016', 'Javaloyes et al., 2019'] },
    feel: { grade: 'A', topic: 'How you feel', plain: 'Your own rating of tiredness and soreness follows training load more reliably than most body measurements.', refs: ['Saw et al., 2016'] },
    protein: { grade: 'A', topic: 'Protein', plain: 'About 1.6 g of protein per kg of body weight a day covers most people who lift. More adds little.', refs: ['Morton et al., 2018'] },
    gain: { grade: 'C', topic: 'Speed of weight gain', plain: 'Gaining about 0.25 to 0.5% of body weight a week limits fat gain while building muscle.', refs: ['Iraki et al., 2019'] },
    load: { grade: 'E', topic: 'Tiredness across sports', plain: 'Nobody has a proven way to add up lifting, riding and running tiredness. These bars are estimates compared with your own recent weeks.', refs: [] }
  };

  // ------------------------------------------------------------------ dates --
  // Days are plain YYYY-MM-DD keys; noon UTC keeps the arithmetic clear of clock changes.
  // Placing a week compares the same few days thousands of times, so each is read and written out once.
  static _ms = new Map();
  static _days = new Map();
  static ms(day) {
    let t = VeloTraining._ms.get(day);
    if (t !== undefined) return t;
    t = Date.parse(`${day}T12:00:00Z`);
    if (VeloTraining._ms.size > 20000) VeloTraining._ms.clear();
    VeloTraining._ms.set(day, t);
    return t;
  }
  static addDays(day, n) {
    const t = VeloTraining.ms(day) + n * 86400000;
    let out = VeloTraining._days.get(t);
    if (out !== undefined) return out;
    out = new Date(t).toISOString().slice(0, 10);
    if (VeloTraining._days.size > 20000) VeloTraining._days.clear();
    VeloTraining._days.set(t, out);
    return out;
  }
  static diff(a, b) { return Math.round((VeloTraining.ms(b) - VeloTraining.ms(a)) / 86400000); }
  static dow(day) { return (new Date(VeloTraining.ms(day)).getUTCDay() + 6) % 7; }
  static mondayOf(day) { return VeloTraining.addDays(day, -VeloTraining.dow(day)); }
  static isDay(d) { return /^\d{4}-\d{2}-\d{2}$/.test(d || '') && Number.isFinite(VeloTraining.ms(d)); }
  static num(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }
  static clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

  /** The rider's own dated plan (js/velo-year-plan.js), or null. While it runs, its weeks take the place of the ones made here. */
  static get Year() { return typeof VeloYearPlan !== 'undefined' ? VeloYearPlan : require('./velo-year-plan.js'); }
  static year(state) { return state.plan && state.follow && state.follow.id === state.plan.id ? state.plan : null; }
  static yearWeek(state, monday) { const p = VeloTraining.year(state); return p && p.byWeek.has(monday) ? p : null; }

  // ------------------------------------------------------------------ state --
  static normaliseOptions(o = {}) {
    const T = VeloTraining, D = T.DEFAULTS;
    const int = (v, lo, hi, d) => (v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? d : T.clamp(Math.round(Number(v)), lo, hi));
    let days = Array.isArray(o.days) ? [...new Set(o.days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => a - b) : [];
    if (days.length < 2) days = [...D.days];
    const hours = Number(o.hours) > 0 ? T.clamp(Math.round(Number(o.hours) * 2) / 2, 1.5, 20) : null;
    return {
      focus: T.FOCUS[o.focus] ? o.focus : D.focus, weeks: int(o.weeks, 4, 16, D.weeks),
      lifts: int(o.lifts, 0, 4, D.lifts), rides: int(o.rides, 0, 4, D.rides), runs: int(o.runs, 0, 3, D.runs),
      hours, days, runLevel: ['auto', 'new', '5k'].includes(o.runLevel) ? o.runLevel : D.runLevel
    };
  }

  static emptyState() { return { v: 1, startedAt: null, optAt: 0, options: VeloTraining.normaliseOptions(), weeks: {}, log: {}, rpe: {}, keep: {}, dismissed: {}, custom: {}, follow: null, moves: {}, adj: {}, review: null }; }

  static parse(raw) {
    let s = null;
    try { s = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { /* unreadable: start empty */ }
    const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
    s = obj(s);
    const own = VeloTraining.ownIds({ weeks: obj(s.weeks), moves: obj(s.moves), dismissed: obj(s.dismissed) });
    return {
      v: 1, startedAt: VeloTraining.isDay(s.startedAt) ? s.startedAt : null, optAt: VeloTraining.num(s.optAt), options: VeloTraining.normaliseOptions(obj(s.options)),
      weeks: own.weeks, log: obj(s.log), rpe: obj(s.rpe), keep: obj(s.keep), dismissed: own.dismissed, custom: obj(s.custom),
      // Following a plan of the rider's own: which one and since when, weights they agreed to change, the coach's last review.
      follow: s.follow && typeof s.follow === 'object' && s.follow.id && VeloTraining.isDay(s.follow.from) ? { id: String(s.follow.id), from: s.follow.from, auto: s.follow.auto !== false, ...(s.follow.adjust === true ? { adjust: true } : {}) } : null,
      moves: own.moves, // changes made by themselves (js/velo-plan-track.js), when `follow.adjust` is on
      adj: obj(s.adj), review: s.review && typeof s.review === 'object' && Array.isArray(s.review.changes) ? s.review : null
    };
  }

  /**
   * The week a dated plan begins in holds sessions of the weekly rules and of the plan, and both call one "easy" or "run".
   * The plan keeps its ids; a session of the rules gets an x behind its own. Returns { sessions, ids: { old: new } }.
   */
  static distinct(sessions) {
    const taken = new Set(), ids = {}, out = new Map();
    for (const s of [...sessions.filter((x) => x.year), ...sessions.filter((x) => !x.year)]) {
      let id = s.id;
      while (taken.has(id)) id += 'x';
      taken.add(id);
      if (id !== s.id && !s.year) ids[s.id] = id;
      out.set(s, id === s.id ? s : { ...s, id });
    }
    return { sessions: sessions.map((s) => out.get(s)), ids };
  }

  /** The same for weeks saved while two sessions could share an id, with the changes and refusals that speak of them. */
  static ownIds({ weeks, moves, dismissed }) {
    const T = VeloTraining, out = { weeks: { ...weeks }, moves: { ...moves }, dismissed: { ...dismissed } };
    for (const [monday, w] of Object.entries(weeks)) {
      if (!w || !Array.isArray(w.sessions) || !w.sessions.some((s) => s.year) || w.sessions.every((s) => s.year)) continue;
      const { sessions, ids } = T.distinct(w.sessions);
      if (!Object.keys(ids).length) continue;
      out.weeks[monday] = { ...w, sessions };
      for (const [key, m] of Object.entries(out.moves)) {
        const b = m && m.was && m.was[monday];
        if (!b || !Array.isArray(b.sessions)) continue;
        const missed = b.sessions.some((s) => !s.year && s.id === m.missed) && ids[m.missed];
        delete out.moves[key];
        out.moves[missed ? key.replace(m.missed, missed) : key] = { ...m, ...(missed ? { missed } : {}), was: { ...m.was, [monday]: { ...b, sessions: b.sessions.map((s) => (!s.year && ids[s.id] ? { ...s, id: ids[s.id] } : s)) } } };
      }
      for (const key of Object.keys(dismissed)) for (const [old, id] of Object.entries(ids)) if (key.startsWith(`missed_${old}_`)) out.dismissed[key.replace(old, id)] = dismissed[key];
    }
    return out;
  }

  /** A copy without old bookkeeping, so the saved plan stays small. Weight and protein entries are kept two years. */
  static compact(state, today) {
    const T = VeloTraining, { plan, ...s } = state; // the plan file has a setting of its own
    const keepFrom = (o, day) => Object.fromEntries(Object.entries(o).filter(([k]) => k >= day));
    s.weeks = keepFrom(s.weeks, T.addDays(today, -7 * (state.follow ? 60 : 26)));
    s.log = keepFrom(s.log, T.addDays(today, -730));
    s.keep = keepFrom(s.keep, T.addDays(today, -14));
    s.custom = keepFrom(s.custom, T.addDays(today, -28)); // session ids start with the Monday of their week
    s.dismissed = Object.fromEntries(Object.entries(s.dismissed).slice(-80));
    s.rpe = Object.fromEntries(Object.entries(s.rpe).slice(-400));
    if (!s.follow) delete s.follow; // without a plan of the rider's own the saved text stays as it always was
    if (!s.review) delete s.review;
    if (!Object.keys(s.adj || {}).length) delete s.adj;
    s.moves = Object.fromEntries(Object.entries(s.moves || {}).filter(([, m]) => m && m.day >= T.addDays(today, -28)).sort((a, b) => T.num(a[1].at) - T.num(b[1].at)).slice(-20));
    if (!Object.keys(s.moves).length) delete s.moves;
    return s;
  }

  /** Where a week sits in the plan: three building weeks, then a lighter one. */
  static weekInfo(state, monday) {
    const T = VeloTraining, plan = T.year(state);
    if (plan && (plan.byWeek.has(monday) || monday > plan.end || !state.startedAt || state.startedAt >= plan.start)) return T.Year.weekInfo(plan, monday);
    const index = state.startedAt ? Math.floor(T.diff(T.mondayOf(state.startedAt), monday) / 7) + 1 : 1;
    const stage = ((index - 1) % 4 + 4) % 4 + 1;
    return { index, stage, light: stage === 4, total: state.options.weeks, over: index > state.options.weeks };
  }

  // -------------------------------------------------------------- activities --
  /** Load of one activity on legs, upper body, heart and lungs, and running impact (rough points, about 0-100). */
  static loadOf(a) {
    const T = VeloTraining, min = T.num(a.min);
    if (a.sport === 'lift') {
      let legs = 0, upper = 0;
      for (const e of a.lifts || []) {
        const effort = e.avgRpe > 0 ? T.clamp(0.6 + (e.avgRpe - 6) * 0.15, 0.6, 1.2) : 1;
        const pts = T.num(e.sets) * 7 * effort;
        if (e.muscleGroup === 'legs' || /dead\s*lift|romanian/i.test(e.title)) legs += pts; else if (e.muscleGroup !== 'core') upper += pts;
      }
      if (!legs && !upper) { const l = T.num(a.load) || min * 0.6; if (a.heavyLegs) { legs = l; upper = l * 0.4; } else upper = l; }
      return { legs, upper, cardio: min * 0.25, impact: 0 };
    }
    if (a.sport === 'ride') {
      const tss = T.num(a.tss) || min * 0.7;
      return { legs: tss * (T.num(a.ifac) >= 0.83 ? 0.85 : 0.5), upper: 0, cardio: tss, impact: 0 };
    }
    if (a.sport === 'run') return { legs: min * 0.9, upper: 0, cardio: min, impact: min * 1.5 };
    return { legs: min * 0.15, upper: 0, cardio: min * 0.25, impact: min * 0.1 };
  }

  static DECAY = { legs: 1.5, upper: 1.5, cardio: 1.2, impact: 2 };          // days until about a third is left
  static HIGH = { legs: 55, upper: 60, cardio: 75, impact: 50 };             // used until there is a personal normal

  /** What is left of earlier loads on the morning of `day`. */
  static residual(activities, day) {
    const T = VeloTraining, out = { legs: 0, upper: 0, cardio: 0, impact: 0 };
    for (const a of activities) {
      const age = T.diff(a.day, day);
      if (age < 1 || age > 10) continue;
      const l = a.loads || T.loadOf(a);
      for (const k of Object.keys(out)) out[k] += l[k] * Math.exp(-age / T.DECAY[k]);
    }
    return out;
  }

  /** Today's tiredness per system against the rider's own last six weeks: 'low' | 'some' | 'high'. */
  static fatigue(activities, today) {
    const T = VeloTraining;
    const near = activities.filter((a) => T.diff(a.day, today) <= 53 && T.diff(a.day, today) >= 0).map((a) => ({ ...a, loads: T.loadOf(a) }));
    const now = T.residual(near, today);
    const past = Array.from({ length: 42 }, (_, i) => T.residual(near, T.addDays(today, -i - 1)));
    const out = {};
    for (const k of Object.keys(now)) {
      const seen = past.map((p) => p[k]).filter((v) => v > 5).sort((a, b) => a - b);
      const personal = seen.length >= 20;
      // The personal line may move the general one by half at most, so light weeks do not make every session "high".
      const high = personal ? T.clamp(seen[Math.floor(seen.length * 0.85)], T.HIGH[k] * 0.7, T.HIGH[k] * 1.5) : T.HIGH[k];
      out[k] = { value: Math.round(now[k]), high: Math.round(high), pct: Math.round(T.clamp(now[k] / high, 0, 1.3) * 100), level: now[k] >= high ? 'high' : now[k] >= high * 0.5 ? 'some' : 'low', personal };
    }
    return out;
  }

  // ---------------------------------------------------------------- running --
  /** Easy run/walk steps up to 5 km without a break: [run min, walk min, repeats]. */
  static RUN_STEPS = [
    [1, 2, 8], [1.5, 1.5, 8], [2.5, 1.5, 6], [4, 1, 5], [5.5, 1, 4], [8, 1, 3], [13, 1, 2], [25, 0, 1], [27, 0, 1], [30, 0, 1], [33, 0, 1], [35, 0, 1]
  ];
  static runMinutes(step) { const [r, w, n] = VeloTraining.RUN_STEPS[step - 1]; return Math.round((r + w) * n); }

  static startRunStep(state, activities) {
    const T = VeloTraining, last = T.RUN_STEPS.length;
    if (state.options.runLevel === 'new') return 1;
    if (state.options.runLevel === '5k') return last;
    const from = T.addDays(state.startedAt || '2000-01-01', -42);
    const runs = activities.filter((a) => a.sport === 'run' && a.day >= from && a.day < state.startedAt);
    let step = 1;
    for (const r of runs) {
      const steady = r.km > 0 && r.min > 0 && r.km / (r.min / 60) >= 7.5; // slower averages include walking
      const s = r.km >= 4.8 && steady ? last : r.min >= 25 ? 8 : r.min >= 20 ? 6 : r.min >= 12 ? 4 : 1;
      step = Math.max(step, steady ? s : Math.max(1, s - 3));
    }
    return step;
  }

  /** The run step reached by replaying every run since the start: two good runs move up, pain or a long gap moves back. */
  static runProgress(state, activities, today) {
    const T = VeloTraining, last = T.RUN_STEPS.length;
    let step = T.startRunStep(state, activities), good = 0, prev = null, note = '';
    const back = (gap) => { const n = gap >= 28 ? 2 : gap >= 14 ? 1 : 0; if (n) { step = Math.max(1, step - n); good = 0; note = `One step back after ${gap} days without a run.`; } };
    const runs = activities.filter((a) => a.sport === 'run' && a.day >= (state.startedAt || today) && a.day <= today).sort((a, b) => a.day.localeCompare(b.day));
    for (const r of runs) {
      if (prev) back(T.diff(prev, r.day));
      prev = r.day;
      const rpe = T.num(state.rpe[r.id]);
      const pain = [r.day, T.addDays(r.day, 1)].some((d) => state.log[d]?.issue === 'pain');
      if (pain) { step = Math.max(1, step - 1); good = 0; note = 'One step back because you reported pain.'; continue; }
      if (r.min < T.runMinutes(step) * 0.8) { note = 'Same step again: the last run was shorter than planned.'; continue; }
      if (rpe >= 8) { good = 0; note = 'Same step again: the last run felt hard.'; continue; }
      good += rpe > 0 && rpe <= 4 ? 2 : 1; note = '';
      if (good >= 2 && step < last) { step++; good = 0; note = 'Moved up after good runs.'; }
    }
    if (prev) back(T.diff(prev, today));
    return { step, total: last, note, done: step === last };
  }

  static runText(step) {
    const T = VeloTraining, [r, w, n] = T.RUN_STEPS[step - 1];
    const m = (x) => (x % 1 ? `${Math.floor(x)}:${String(Math.round((x % 1) * 60)).padStart(2, '0')}` : `${x}`);
    if (step === T.RUN_STEPS.length) return 'Easy 5 km without a break, about 35 min';
    return n === 1 ? `Run easily for ${m(r)} min` : `${n} x (run ${m(r)} min, walk ${m(w)} min)`;
  }

  // ---------------------------------------------------------------- lifting --
  // [slot, pattern in the rider's own exercise names, name to use when there is none, muscle, reps low-high, sets, lower body]
  /** Slot: [matches, name in Hevy's exercise list when the rider has none of their own, muscle, reps from, to, sets, lower body]. */
  static SLOTS = {
    squat: [/^(?!.*(split|bulgarian|goblet)).*squat/i, 'Squat (Barbell)', 'legs', 5, 8, 3, true],
    rdl: [/romanian|\brdl\b|stiff/i, 'Romanian Deadlift (Barbell)', 'legs', 6, 10, 3, true],
    legpress: [/leg\s*press|split\s*squat|bulgarian|lunge|hack/i, 'Leg Press (Machine)', 'legs', 10, 15, 3, true],
    legcurl: [/leg\s*curl|hamstring/i, 'Lying Leg Curl (Machine)', 'legs', 10, 15, 3, true],
    calf: [/calf/i, 'Standing Calf Raise (Machine)', 'legs', 10, 15, 3, true],
    bench: [/^(?!.*(incline|decline|close)).*(bench\s*press|chest\s*press)/i, 'Bench Press (Barbell)', 'chest', 6, 10, 3, false],
    incline: [/incline.*press|press.*incline|fly/i, 'Incline Bench Press (Dumbbell)', 'chest', 8, 12, 3, false],
    row: [/\brow\b/i, 'Seated Cable Row - V Grip (Cable)', 'back', 8, 12, 3, false],
    pull: [/pull\s*down|pull[\s-]*up|chin[\s-]*up/i, 'Lat Pulldown (Cable)', 'back', 8, 12, 3, false],
    press: [/overhead\s*press|shoulder\s*press|military|\bohp\b/i, 'Overhead Press (Barbell)', 'shoulders', 6, 10, 3, false],
    lateral: [/lateral\s*raise/i, 'Lateral Raise (Dumbbell)', 'shoulders', 12, 20, 3, false],
    curl: [/(bicep|hammer|preacher|ez|dumbbell|barbell|cable).*curl|^curl/i, 'Bicep Curl (Dumbbell)', 'arms', 10, 15, 3, false],
    triceps: [/tricep|push\s*down|skull/i, 'Triceps Pushdown', 'arms', 10, 15, 3, false]
  };
  static LIFT_DAYS = {
    legsA: { title: 'Full body, squat focus', heavyLegs: true, slots: ['squat', 'bench', 'row', 'legcurl', 'lateral'] },
    upper: { title: 'Upper body', heavyLegs: false, slots: ['press', 'pull', 'incline', 'curl', 'triceps'] },
    legsB: { title: 'Full body, hinge focus', heavyLegs: true, slots: ['rdl', 'legpress', 'bench', 'pull', 'calf'] },
    upperB: { title: 'Upper body, second day', heavyLegs: false, slots: ['incline', 'row', 'lateral', 'curl', 'triceps'] }
  };

  static e1rm(w, reps) { return w > 0 && reps >= 1 ? (reps === 1 ? w : w * (1 + reps / 30)) : 0; }

  /** The rider's own history of one slot, newest first, for the exercise they use most in the last 120 days. */
  static liftHistory(slot, activities, today) {
    const T = VeloTraining, re = T.SLOTS[slot][0], byName = new Map();
    for (const a of activities) {
      if (a.sport !== 'lift' || a.day > today || T.diff(a.day, today) > 120) continue;
      for (const e of a.lifts || []) {
        if (!re.test(e.title) || /assisted/i.test(e.rawTitle || e.title)) continue; // assistance is not a load: adding to it makes the lift easier
        if (!byName.has(e.title)) byName.set(e.title, []);
        // bestWeightKg is the heaviest set, bestReps belongs to the best set: a plan needs both from the same one.
        byName.get(e.title).push({ ...e, bestWeightKg: e.bestSetWeightKg || e.bestWeightKg, day: a.day });
      }
    }
    const best = [...byName.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))[0];
    if (!best) return { name: T.SLOTS[slot][1], hevyName: T.SLOTS[slot][1], entries: [] };
    const entries = best[1].sort((a, b) => b.day.localeCompare(a.day));
    return { name: best[0], hevyName: entries[0].rawTitle || best[0], entries };
  }

  static weeklySets(activities, today, weeks = 4) {
    const T = VeloTraining, out = {};
    for (const a of activities) {
      const age = T.diff(a.day, today);
      if (a.sport !== 'lift' || age < 0 || age >= weeks * 7) continue;
      for (const e of a.lifts || []) out[e.muscleGroup] = (out[e.muscleGroup] || 0) + T.num(e.sets) / weeks;
    }
    return out;
  }

  /** Next weight and reps for one slot, with the reason. */
  static prescribe(slot, activities, today, { focus = 'muscle', light = false, extraSet = false, easeIn = false, ease = false } = {}) {
    const T = VeloTraining;
    let [, , muscle, lo, hi, sets, lower] = T.SLOTS[slot];
    if (focus === 'strength' && ['squat', 'rdl', 'bench', 'press'].includes(slot)) { lo = 3; hi = 6; sets = 4; }
    const h = T.liftHistory(slot, activities, today);
    const step = /dumbbell/i.test(h.name) ? 2 : 2.5;
    const down = (w) => Math.max(step, Math.floor(w / step + 1e-6) * step);
    if (extraSet) sets++;
    if (easeIn) sets = Math.min(sets, 2);
    if (light) sets = Math.ceil(sets / 2);
    if (ease) sets = Math.max(1, sets - 1);
    const base = { slot, name: h.name, hevyName: h.hevyName, muscle, sets, lo, hi, weight: null, target: lo, rir: light || ease ? 4 : 2 };
    const last = h.entries.find((e) => e.bestWeightKg > 0 && e.bestReps > 0);
    if (!last) return { ...base, why: h.entries.length ? 'Body weight: add a rep when all sets reach the top of the range.' : `First time here: pick a weight you could lift ${lo + 3} times, and stop at ${lo}.` };
    const w = last.bestWeightKg, reps = last.bestReps, gap = T.diff(last.day, today);
    const est = h.entries.filter((e) => e.bestE1rmKg > 0).map((e) => e.bestE1rmKg);
    let weight = w, target = T.clamp(reps + 1, lo, hi), why;
    if (gap > 21) { weight = down(w * 0.9); target = lo; why = `${gap} days since the last time, so start 10% lighter.`; }
    else if (est.length >= 4 && Math.max(...est.slice(0, 3)) < Math.max(...est.slice(3, 8)) * 0.93) {
      weight = down(w * 0.9); target = lo; why = 'Your last three sessions were weaker than before: drop 10% and build back up.';
    } else if (reps < lo) { weight = Math.min(w, down(T.e1rm(w, reps) / (1 + (lo + 2) / 30))); target = lo; why = `Last time ${reps} reps at ${w} kg: a little lighter to stay in the ${lo}-${hi} range.`; }
    else if (reps >= hi && !(last.avgRpe >= 9.5)) {
      const add = Math.max(step, down(Math.min(lower ? 5 : 2.5, w * 0.05)));
      weight = w + add; target = lo; why = `You did ${reps} reps at ${w} kg: add ${add} kg.`;
    } else if (reps >= hi) { target = hi; why = `Last time was all out at ${w} kg: repeat it with a rep to spare first.`; }
    else why = `Last time ${reps} reps at ${w} kg: aim for ${target}.`;
    if (light) { weight = down(w * 0.9); target = lo; why = 'Lighter week: fewer sets, about 10% less weight.'; }
    if (ease) { weight = Math.min(weight, w); target = lo; why = 'Eased for today: one set less, and stop well before failure.'; }
    return { ...base, weight, target, why, last: { weight: w, reps, day: last.day } };
  }

  /** The rider's own version of a planned lifting session, made in the coach chat: { kind, rows, eased, at }, or null. */
  static customLift(session, state) {
    const c = state.custom && state.custom[session.id];
    return c && c.kind === session.kind && Array.isArray(c.rows) && c.rows.length ? c : null;
  }

  /** One working set less per exercise, further from failure: a session of the rider's own, eased for today. */
  static easeRow(x) {
    const sets = Math.max(1, x.sets - 1), list = x.setList;
    let left = sets;
    return { ...x, sets, rir: Math.max(4, x.rir || 0), why: 'Eased for today: one set less, and stop well before failure.', ...(list ? { setList: list.filter((s) => s.type === 'warmup' || left-- > 0) } : {}) };
  }

  static liftPlan(session, state, env, { ease = false } = {}) {
    const custom = VeloTraining.customLift(session, state);
    if (custom) return ease && !custom.eased ? custom.rows.map(VeloTraining.easeRow) : custom.rows;
    if (session.lift && VeloTraining.year(state)) { const rows = VeloTraining.Year.liftRows(session, state, env); return ease ? rows.map(VeloTraining.easeRow) : rows; }
    if (!VeloTraining.LIFT_DAYS[session.kind]) return []; // a week of a plan file that is no longer there
    const T = VeloTraining, info = T.weekInfo(state, T.mondayOf(session.date));
    const recent = Object.values(T.weeklySets(env.activities, env.today)).reduce((a, b) => a + b, 0);
    const easeIn = info.index <= 2 && recent < 12; // little lifting lately: two weeks of two sets each
    return T.LIFT_DAYS[session.kind].slots.map((slot, i) => T.prescribe(slot, env.activities, env.today, {
      focus: state.options.focus, light: info.light, extraSet: !easeIn && info.stage === 3 && i < 2, easeIn, ease
    }));
  }

  // ------------------------------------------------------------ week planning --
  static PRIORITY = {
    muscle: ['legsA', 'legsB', 'upper', 'key', 'run', 'upperB', 'run2', 'easy', 'key2', 'easy2', 'run3'],
    strength: ['legsA', 'legsB', 'upper', 'key', 'run', 'upperB', 'run2', 'easy', 'key2', 'easy2', 'run3'],
    ftp: ['key', 'easy', 'legsA', 'key2', 'run', 'legsB', 'upper', 'easy2', 'run2', 'upperB', 'run3'],
    run: ['run', 'run2', 'legsA', 'key', 'easy', 'legsB', 'run3', 'upper', 'key2', 'easy2', 'upperB']
  };

  /** The sessions a week should hold, most important first, cut to the hours there are. `counts` = sessions per sport. */
  static wishlist(state, monday, counts) {
    const T = VeloTraining, o = state.options, info = T.weekInfo(state, monday), S = [];
    const add = (tag, s) => S.push({ tag, id: `${monday}_${tag}`, heavyLegs: false, hard: false, ...s });
    // What was done already this week takes its kind off the list first.
    const left = (kinds, heavy, done = [], n) => {
      const list = [...kinds];
      for (const h of done) { const i = list.findIndex((k) => heavy(k) === h); if (i >= 0) list.splice(i, 1); }
      return list.slice(0, n);
    };
    const liftKinds = left([[], ['legsA'], ['legsA', 'legsB'], ['legsA', 'upper', 'legsB'], ['legsA', 'upper', 'legsB', 'upperB']][o.lifts], (k) => T.LIFT_DAYS[k].heavyLegs, counts.liftsDone, counts.lifts);
    liftKinds.forEach((k) => add(k, { sport: 'lift', kind: k, title: T.LIFT_DAYS[k].title, min: info.light ? 40 : 55, heavyLegs: T.LIFT_DAYS[k].heavyLegs, hard: T.LIFT_DAYS[k].heavyLegs }));
    const focusOf = ['sweetspot', 'threshold', 'vo2max'][Math.floor((Math.max(1, info.index) - 1) / 4) % 3];
    const names = { sweetspot: 'SweetSpot ride', threshold: 'Threshold ride', vo2max: 'VO2 max ride' };
    const rideKinds = left([[], ['key'], ['key', 'easy'], o.focus === 'ftp' ? ['key', 'easy', 'key2'] : ['key', 'easy', 'easy2'], ['key', 'easy', 'key2', 'easy2']][o.rides], (k) => k.startsWith('key'), counts.ridesDone, counts.rides);
    rideKinds.forEach((k) => {
      const key = k.startsWith('key'), focus = key ? (k === 'key2' ? 'sweetspot' : focusOf) : 'endurance';
      add(k, { sport: 'ride', kind: key ? 'key' : 'easy', focus, title: key ? names[focus] : 'Easy endurance ride', hard: key, min: info.light ? 45 : key ? 60 : (o.hours ? 60 : 75) + (info.stage - 1) * 5 });
    });
    for (let i = 1; i <= counts.runs; i++) add(i === 1 ? 'run' : 'run' + i, { sport: 'run', kind: 'run', title: 'Easy run', min: 35 });
    S.sort((a, b) => T.PRIORITY[o.focus].indexOf(a.tag) - T.PRIORITY[o.focus].indexOf(b.tag));
    // Shorten the easy parts first, then leave out the least important sessions.
    const total = () => S.reduce((a, s) => a + s.min, 0), limit = o.hours ? o.hours * 60 * (counts.share || 1) : Infinity;
    if (total() > limit) S.forEach((s) => { s.min = s.sport === 'ride' ? 45 : s.sport === 'lift' ? Math.min(s.min, 45) : s.min; });
    while (S.length > 1 && total() > limit * 1.1) S.pop();
    return S;
  }

  /** How badly two sessions fit together. a is on the earlier day, `gap` days before b. */
  static pairCost(a, b, gap) {
    const key = (s) => s.sport === 'ride' && s.hard, run = (s) => s.sport === 'run', lift = (s) => s.sport === 'lift';
    if (gap === 0) {
      if (a.sport === b.sport) return 1000;
      const legs = a.heavyLegs || b.heavyLegs;
      return 8 + (legs && (key(a) || key(b)) ? 16 : 0) + (legs && (run(a) || run(b)) ? 22 : 0) + ((key(a) && run(b)) || (run(a) && key(b)) ? 18 : 0);
    }
    if (gap === 1) {
      if (a.heavyLegs && b.heavyLegs) return 150;
      if (a.heavyLegs && key(b)) return 90;
      if (key(a) && key(b)) return 90;
      if (key(a) && b.heavyLegs) return 35;
      if (run(a) && run(b)) return 45;
      if (a.heavyLegs && run(b)) return 20;
      if (lift(a) && lift(b)) return 14;
      return key(a) && run(b) ? 6 : run(a) && b.heavyLegs ? 8 : 0;
    }
    return gap === 2 && a.heavyLegs && b.heavyLegs ? 12 : 0;
  }
  static costWith(s, day, placed) {
    const T = VeloTraining;
    let c = 0, same = 0;
    for (const p of placed) {
      const g = T.diff(p.date, day);
      if (Math.abs(g) > 2) continue;
      if (g === 0) same++;
      c += g >= 0 ? T.pairCost(p, s, g) : T.pairCost(s, p, -g);
    }
    // Next week starts like this one, so Sunday and Monday are neighbours too.
    for (const p of placed) {
      if (T.mondayOf(p.date) !== T.mondayOf(day)) continue;
      const g = 7 - Math.abs(T.diff(p.date, day));
      if (g === 1) c += p.date < day ? T.pairCost(s, p, 1) : T.pairCost(p, s, 1);
    }
    if (same >= 2) c += 300;
    if (s.sport === 'ride' && !s.hard && T.dow(day) >= 5) c -= 3; // longer easy rides fit weekends
    return c + T.dow(day) * 0.1;
  }

  /** Places sessions on the allowed days (`can`: of one session) around what is fixed. Returns { sessions, cost }; cost is Infinity when one has no day. */
  static place(sessions, days, fixed = [], can = () => true) {
    const T = VeloTraining;
    if (!days.length) return { sessions: [], cost: sessions.length ? Infinity : 0 };
    let beam = [{ placed: [], cost: 0 }];
    const order = [...sessions].sort((a, b) => (b.heavyLegs - a.heavyLegs) || (b.hard - a.hard) || (b.sport === 'run') - (a.sport === 'run'));
    for (const s of order) {
      const next = [], own = days.filter((day) => can(s, day));
      if (!own.length) return { sessions: [], cost: Infinity };
      for (const n of beam) for (const day of own) next.push({ placed: [...n.placed, { ...s, date: day }], cost: n.cost + T.costWith(s, day, [...fixed, ...n.placed]) });
      beam = next.sort((a, b) => a.cost - b.cost).slice(0, 150);
    }
    // A full week keeps one day free of training.
    const rest = (n) => (days.length >= 7 && days.every((d) => n.placed.some((p) => p.date === d) || fixed.some((f) => f.date === d)) ? 60 : 0);
    const best = beam.map((n) => ({ ...n, cost: n.cost + rest(n) })).sort((a, b) => a.cost - b.cost)[0];
    return { sessions: best.placed.sort((a, b) => a.date.localeCompare(b.date)), cost: best.cost };
  }

  /** An activity as something other sessions must keep away from. */
  static asFixed(a) { return { date: a.day, sport: a.sport, heavyLegs: !!a.heavyLegs, hard: a.sport === 'ride' ? VeloTraining.num(a.ifac) >= 0.83 : !!a.heavyLegs, min: a.min }; }
  static real(a) { return ['lift', 'ride', 'run'].includes(a.sport) && a.min >= 10; }
  static blockWeek(env, monday) { const end = VeloTraining.addDays(monday, 6); return (env.blockSessions || []).filter((s) => s.date >= monday && s.date <= end); }

  /** The first day the rider's own plan counts: its own, or the day they began to follow it. */
  static planFrom(state, plan) { return [plan.start, state.follow.from].sort().pop(); }

  /** A week of the rider's own plan; the days before the plan starts still come from the rules here. */
  static buildYearWeek(state, plan, monday, env) {
    const T = VeloTraining, start = T.planFrom(state, plan), own = T.Year.sessions(plan, monday).filter((s) => s.date >= start);
    if (start > monday && state.startedAt && state.startedAt < start) {
      const before = T.buildWeek({ ...state, follow: null }, monday, { ...env, blockSessions: env.blockSessions }, T.addDays(start, -1));
      return { ...before, sessions: T.distinct([...before.sessions, ...own]).sessions };
    }
    return { at: 0, from: start > monday ? start : monday, counted: [], sessions: own };
  }

  /** Builds the sessions of one week from `today` on, minus what was already done in it. Rides of a cycling plan stay as they are. */
  static buildWeek(state, monday, env, until = null) {
    const T = VeloTraining, o = state.options, plan = until ? null : T.yearWeek(state, monday);
    if (plan) return T.buildYearWeek(state, plan, monday, env);
    const end = until || T.addDays(monday, 6);
    if ((state.startedAt && state.startedAt > end) || (until && env.today > until && T.mondayOf(env.today) === monday)) return { at: 0, from: monday, counted: [], sessions: [] };
    const from = [monday, state.startedAt || monday, monday <= env.today && env.today <= end ? env.today : monday].sort().pop();
    const left = T.diff(from, end) + 1, share = left / 7;
    const block = T.blockWeek(env, monday).filter((s) => s.date <= end);
    const done = env.activities.filter((a) => T.real(a) && a.day >= monday && a.day <= end && a.day <= env.today);
    const count = (n, sport) => (left >= 7 ? n : Math.min(Math.round(n * share), Math.max(0, n - done.filter((a) => a.sport === sport).length)));
    const wish = T.wishlist(state, monday, {
      lifts: count(o.lifts, 'lift'), rides: block.length ? 0 : count(o.rides, 'ride'), runs: count(o.runs, 'run'), share,
      liftsDone: done.filter((a) => a.sport === 'lift').map((a) => !!a.heavyLegs), ridesDone: done.filter((a) => a.sport === 'ride').map((a) => T.num(a.ifac) >= 0.83)
    });
    const days = Array.from({ length: left }, (_, i) => T.addDays(from, i)).filter((d) => o.days.includes(T.dow(d)));
    const near = env.activities.filter((a) => T.real(a) && a.day >= T.addDays(monday, -2) && a.day <= env.today).map(T.asFixed);
    const before = (state.weeks[T.addDays(monday, -7)]?.sessions || []).filter((s) => !s.skipped && !s.removed && s.date > env.today && s.date >= T.addDays(monday, -2));
    const { sessions } = T.place(wish, days, [...near, ...before, ...block]);
    return { at: 0, from, counted: done.map((a) => a.id), sessions: sessions.map(({ tag, ...s }) => s) };
  }

  /** Makes sure the current week is saved. Returns the same state when nothing changed. */
  static ensureWeek(state, env) {
    const T = VeloTraining, monday = T.mondayOf(env.today);
    if (!state.startedAt || state.weeks[monday] || (state.follow && !T.year(state))) return state; // a plan that has not reached this device yet
    return { ...T.compact({ ...state, weeks: { ...state.weeks, [monday]: T.buildWeek(state, monday, env) } }, env.today), ...(state.plan ? { plan: state.plan } : {}) };
  }

  /**
   * A week with each session's status: done (also on another day), missed, skipped or planned, plus unplanned activities.
   * What the rider deleted is in none of them, only in `removed`; what they deleted from a cycling block is left out too. Open sessions of this week of the rider's own plan come as they are right now (Year.dose); `raw` leaves them as planned.
   */
  static viewWeek(state, monday, env, { raw = false } = {}) {
    const T = VeloTraining, end = T.addDays(monday, 6), block = T.blockWeek(env, monday);
    const week = state.weeks[monday] || T.buildWeek(state, monday, env), own = (week.sessions || []).filter((s) => !s.removed), removed = (week.sessions || []).filter((s) => s.removed);
    const sessions = [...own.filter((s) => s.year || !(block.length && s.sport === 'ride')), ...block.filter((s) => !s.skipped)].map((s) => ({ ...s, status: s.skipped ? 'skipped' : 'planned' }));
    const acts = env.activities.filter((a) => T.real(a) && a.day >= monday && a.day <= end && a.day <= env.today && a.day >= (state.startedAt || monday)).sort((a, b) => a.day.localeCompare(b.day));
    // Done before this version of the week was made: already taken into account, so it fills no session.
    const earlier = acts.filter((a) => a.day < (week.from || monday) || (week.counted || []).includes(a.id));
    const free = new Set(acts.filter((a) => !earlier.includes(a)));
    const fits = (s, a) => s.sport === a.sport && s.status !== 'done';
    const kindGap = (s, a) => (s.sport === 'lift' ? (!!s.heavyLegs !== !!a.heavyLegs ? 1 : 0) : s.sport === 'ride' ? (s.hard !== (T.num(a.ifac) >= 0.83) ? 1 : 0) : 0);
    const link = (s, a) => { s.status = 'done'; s.activity = a.id; s.doneOn = a.day; s.actualMin = Math.round(a.min); s.actualTitle = a.title; free.delete(a); };
    for (const a of [...free]) { const day = sessions.filter((x) => fits(x, a) && x.date === a.day), s = day.find((x) => x.status !== 'skipped') || day[0]; if (s) link(s, a); }
    for (const a of [...free]) {
      const s = sessions.filter((x) => fits(x, a)).sort((x, y) => kindGap(x, a) - kindGap(y, a) || Math.abs(T.diff(x.date, a.day)) - Math.abs(T.diff(y.date, a.day)))[0];
      if (s) link(s, a);
    }
    for (const s of sessions) if (s.status === 'planned' && s.date < env.today) s.status = 'missed';
    if (!raw && T.year(state) && monday === T.mondayOf(env.today)) sessions.forEach((s, i) => { if (s.year && s.status === 'planned') sessions[i] = T.Year.dose(s, state, env); });
    return { monday, end, info: T.weekInfo(state, monday), sessions: sessions.sort((a, b) => (a.doneOn || a.date).localeCompare(b.doneOn || b.date)), extra: [...earlier, ...free], removed, saved: !!state.weeks[monday] };
  }

  // -------------------------------------------------------------- adjustments --
  /** Suggested changes to this week and to the plan. Nothing is applied until the rider accepts. */
  static suggestions(state, env) {
    const T = VeloTraining, out = [], monday = T.mondayOf(env.today), week = T.viewWeek(state, monday, env);
    if (!state.startedAt) return out;
    const add = (s) => { if (!state.dismissed[s.key]) out.push({ changes: [], ...s }); };
    const plan = T.yearWeek(state, monday), review = state.review;
    // What the coach proposed in its review (js/velo-plan-coach.js), while the sessions it speaks of are still open.
    const statusOf = (m, id) => {
      if (m === monday) return (week.sessions.find((s) => s.id === id) || {}).status;
      const s = T.sessionsOf(state, m).find((x) => x.id === id);
      return !s || s.removed ? undefined : s.skipped ? 'skipped' : 'planned';
    };
    const stillOpen = (c) => { const now = statusOf(c.monday || monday, c.id); return now === 'planned' || (now === 'skipped' && c.skipped === false); };
    // A session it wants to add still fits while its day is to come and has nothing open of that sport.
    const stillFree = (a) => a.session.date >= env.today && !(a.monday === monday ? week.sessions.filter((s) => s.status === 'planned') : T.sessionsOf(state, a.monday).filter((s) => !s.removed && !s.skipped)).some((s) => s.date === a.session.date && s.sport === a.session.sport);
    if (T.year(state) && review) for (const c of review.changes) if (c.key && (!c.day || c.day >= env.today) && (c.changes || []).every(stillOpen) && (c.add || []).every(stillFree)) add({ ...c, type: c.type || 'coach', coach: true, evidence: [] });
    if (plan) T.Year.suggestions(state, env, week).forEach(add);
    const nice = (d) => T.DAY_NAMES[T.dow(d)];
    const near = env.activities.filter((a) => T.real(a) && a.day >= T.addDays(env.today, -3) && a.day <= env.today).map(T.asFixed);
    const open = week.sessions.filter((s) => s.status === 'planned');
    const mine = open.filter((s) => !s.block);
    const days = Array.from({ length: T.diff(env.today, week.end) + 1 }, (_, i) => T.addDays(env.today, i)).filter((d) => state.options.days.includes(T.dow(d)));
    const issue = state.log[env.today]?.issue;
    // In the week the rider's own plan begins, its days are full already: the rules' sessions stay before it, and once it runs they are over.
    // What the rider had the coach add stays on the day they asked for.
    const begins = plan ? T.planFrom(state, plan) : null, can = (s, day) => day === s.date || (!s.added && (!begins || !!s.year === (day >= begins)));

    if (issue !== 'ill' && !(begins && env.today >= begins)) for (const m of week.sessions.filter((s) => s.status === 'missed' && !s.block && !s.year)) {
      const key = `missed_${m.id}_${m.date}`;
      const optional = m.sport === 'ride' && !m.hard;
      const alone = optional ? null : T.place([m], days, [...near, ...open], can);
      if (alone && alone.cost < 40) {
        add({ key, type: 'move', title: `Move the missed ${m.title.toLowerCase()} from ${nice(m.date)} to ${nice(alone.sessions[0].date)}`, reason: 'There is still a day that leaves enough recovery around it.', changes: [{ id: m.id, date: alone.sessions[0].date }], evidence: ['spacing'] });
        continue;
      }
      const all = optional || !mine.length ? null : T.place([m, ...mine], days, [...near, ...open.filter((s) => s.block)], can);
      if (all && all.cost < 60) {
        const moved = all.sessions.filter((s) => s.date !== (s.id === m.id ? null : open.find((x) => x.id === s.id)?.date));
        add({ key, type: 'move', title: `Rearrange the rest of the week to fit the missed ${m.title.toLowerCase()}`, reason: `New days: ${moved.map((s) => `${s.title} ${nice(s.date)}`).join(', ')}.`, changes: moved.map((s) => ({ id: s.id, date: s.date })), evidence: ['spacing'] });
      } else add({ key, type: 'drop', title: `Leave out the missed ${m.title.toLowerCase()}`, reason: optional ? 'An easy ride is not worth squeezing in.' : 'No day left gives enough recovery around it. One missed session costs you almost nothing.', changes: [{ id: m.id, skipped: true }], evidence: ['spacing'] });
    }

    // What was actually done now clashes with what is still planned: look for a better order.
    // The order of a plan file is the rider's own, so it is only questioned after something was done on another day.
    const offPlan = !plan || week.extra.length > 0 || week.sessions.some((s) => (s.doneOn && s.doneOn !== s.date) || s.moved);
    if (mine.length && issue !== 'ill' && offPlan && !mine.some((s) => s.event)) {
      const costOf = (list) => list.reduce((c, s, i) => c + T.costWith(s, s.date, [...near, ...open.filter((x) => x.block), ...list.slice(0, i)]), 0);
      const now = costOf(mine), better = T.place(mine, days, [...near, ...open.filter((s) => s.block)], can);
      const moved = better.sessions.filter((s) => s.date !== mine.find((x) => x.id === s.id).date);
      if (now >= 60 && better.cost <= now - 40 && moved.length) {
        add({ key: `order_${moved.map((s) => s.id + s.date).join()}`, type: 'move', title: 'Give your legs more room this week', reason: `What you did puts hard leg days too close together. New days: ${moved.map((s) => `${s.title} ${nice(s.date)}`).join(', ')}.`, changes: moved.map((s) => ({ id: s.id, date: s.date })), evidence: ['spacing', 'concurrent'] });
      }
    }

    // Two full weeks below plan in one sport: plan what really fits.
    const past = plan ? [] : [1, 2].map((n) => T.addDays(monday, -7 * n)).filter((d) => state.weeks[d] && d >= state.startedAt);
    if (past.length === 2) for (const [sport, opt, word] of [['lift', 'lifts', 'lifting sessions'], ['ride', 'rides', 'rides'], ['run', 'runs', 'runs']]) {
      const got = past.map((d) => T.viewWeek(state, d, env).sessions.filter((s) => s.sport === sport && !s.block)).filter((l) => l.length >= 2);
      if (got.length < 2) continue;
      const done = Math.max(...got.map((l) => l.filter((s) => s.status === 'done').length));
      if (done < state.options[opt] && got.every((l) => l.filter((s) => s.status === 'done').length < l.length)) {
        const n = Math.max(1, done);
        if (n < state.options[opt]) add({ key: `count_${sport}_${monday}`, type: 'plan', title: `Plan ${n} ${n === 1 ? word.replace(/s$/, '') : word} a week instead of ${state.options[opt]}`, reason: `You did ${got.map((l) => l.filter((s) => s.status === 'done').length).join(' and ')} in the last two weeks. A plan you can finish works better than one you cannot.`, options: { [opt]: n }, evidence: [] });
      }
    }
    if (week.info.over && T.year(state)) add({ key: `end_${T.year(state).id}`, type: 'end', title: `Your plan "${T.year(state).title}" is finished`, reason: 'Look at your progress below, then load the next plan or pick a main goal in the plan settings.', evidence: [] });
    else if (week.info.over) add({ key: `end_${state.startedAt}`, type: 'end', title: `Your ${state.options.weeks}-week block is finished`, reason: 'Look at your progress below, then pick the main goal for the next block in the plan settings.', evidence: [] });
    return out;
  }

  /** The sessions of one week as saved, or as the rider's own plan has them. */
  static sessionsOf(state, monday) {
    const T = VeloTraining, plan = T.yearWeek(state, monday);
    return state.weeks[monday] ? state.weeks[monday].sessions : plan ? T.Year.sessions(plan, monday) : [];
  }

  /** A week made anew keeps what the rider decided about single sessions: deleted, left out or added ones. */
  static keepMarks(fresh, before, ease) {
    const by = new Map(before.map((s) => [s.id, s]));
    const marks = (s) => { const b = by.get(s.id); return b && (b.removed || b.skipped) ? { ...s, ...(b.removed ? { removed: true } : {}), ...(b.skipped ? { skipped: true } : {}) } : s; };
    return [...fresh.map(marks), ...ease(before.filter((s) => s.added && !fresh.some((x) => x.id === s.id)))].sort((a, b) => a.date.localeCompare(b.date));
  }

  /** Applies an accepted suggestion: moved, dropped or added sessions, or new session counts from next week on. */
  static accept(state, sg, today, now = Date.now()) {
    const T = VeloTraining, plan = T.year(state), next = { ...state, dismissed: { ...state.dismissed, [sg.key]: true }, weeks: { ...state.weeks } };
    if (sg.options) { next.options = T.normaliseOptions({ ...state.options, ...sg.options }); next.optAt = now; }
    // A week of the rider's own plan can be changed before it comes; then it is saved from here on.
    const weekOf = (monday) => next.weeks[monday] || (plan && plan.byWeek.has(monday) ? { at: 0, from: monday, counted: [], sessions: T.Year.sessions(plan, monday) } : null);
    if (sg.week && plan && weekOf(sg.week.monday)) {
      const w = weekOf(sg.week.monday), this_ = T.mondayOf(today) === sg.week.monday;
      // Days of this week that are over stay as they were, so what was done keeps its place.
      const as = sg.week.as, ease = (list) => (as === 'easy' ? T.Year.easier(plan, list) : as === 'gentle' ? T.Year.gentle(plan, list) : list);
      const made = T.Year.reshape(state, sg.week.monday, as, sg.week.of), fresh = as === 'plan' ? made : T.keepMarks(made, w.sessions, ease), sessions = this_ ? [...w.sessions.filter((s) => s.date < today), ...fresh.filter((s) => s.date >= today)] : fresh;
      const ids = new Set();
      next.weeks[sg.week.monday] = { ...w, at: now, as: sg.week.as, ...(sg.week.of ? { of: sg.week.of } : {}), sessions: sessions.map((s) => { let id = s.id; while (ids.has(id)) id += 'x'; ids.add(id); return id === s.id ? s : { ...s, id }; }) };
    }
    for (const monday of new Set((sg.changes || []).map((c) => c.monday || T.mondayOf(today)))) {
      const w = weekOf(monday);
      if (w) next.weeks[monday] = { ...w, at: now, sessions: T.withChanges(w.sessions, sg.changes.filter((c) => (c.monday || T.mondayOf(today)) === monday), plan) };
    }
    for (const { monday, session } of sg.add || []) {
      const w = weekOf(monday), ids = new Set(w ? w.sessions.map((s) => s.id) : []);
      if (!w) continue;
      let id = `${monday}_add`;
      for (let n = 2; ids.has(id); n++) id = `${monday}_add${n}`;
      next.weeks[monday] = { ...w, at: now, sessions: [...w.sessions, { ...session, id, year: true, own: true, added: true }].sort((a, b) => a.date.localeCompare(b.date)) };
    }
    if (sg.weights && plan) next.adj = { ...state.adj, ...Object.fromEntries(sg.weights.map((w) => [`${today}_${w.name}`, { kg: w.kg, at: now }])) };
    return next;
  }
  static withChanges(sessions, changes, plan = null) {
    const by = new Map(changes.map((c) => [c.id, c]));
    return sessions.map((s) => { const c = by.get(s.id); if (!c) return s; if (s.year && plan) return VeloTraining.Year.patch(plan, s, c); const { id, monday, ride, ...patch } = c; if (ride) s = VeloTraining.Year.withRide(s, ride); return { ...s, ...patch, moved: s.moved || !!c.date }; });
  }
  /** New plan settings: the rest of this week is planned again, what was done stays counted. A first save starts the plan. */
  /**
   * Starts (plan) or stops (null) following the rider's own plan. Weeks still to come are made again from it; a week that
   * is over keeps its sessions. Without a running plan the first day is the plan's.
   */
  static followPlan(state, plan, env, now = Date.now()) {
    const T = VeloTraining, monday = T.mondayOf(env.today), weeks = Object.fromEntries(Object.entries(state.weeks).filter(([m]) => m < monday));
    const same = plan && state.follow && state.follow.id === plan.id, from = same ? state.follow.from : plan ? [plan.start, env.today].sort().pop() : null;
    // My Training started by a plan file ends with it; one the rider had before goes on.
    const mine = state.startedAt && !(state.follow && state.startedAt >= state.follow.from);
    const next = {
      ...state, optAt: now, weeks, plan: plan || null, follow: plan ? { id: plan.id, from, auto: same ? state.follow.auto : true, ...(same && state.follow.adjust ? { adjust: true } : {}) } : null, startedAt: mine ? state.startedAt : from,
      moves: {}, adj: same ? state.adj : {}, review: same ? state.review : null
    };
    const out = T.ensureWeek(next, env);
    if (out.weeks[monday]) out.weeks[monday].at = now;
    return out;
  }

  static changeOptions(state, options, env, now = Date.now()) {
    const T = VeloTraining, monday = T.mondayOf(env.today), weeks = { ...state.weeks };
    delete weeks[monday];
    const next = T.ensureWeek({ ...state, startedAt: state.startedAt || env.today, optAt: now, options: T.normaliseOptions(options), weeks }, env);
    next.weeks[monday].at = now;
    return next;
  }

  /**
   * Today's version of a planned session. Easing needs a clear sign: feeling ill, pain, a red recovery score,
   * or two milder signs together. One bad night alone changes nothing.
   */
  static today(session, state, env) {
    const T = VeloTraining, F = T.fatigue(env.activities, env.today), log = state.log[env.today] || {}, r = env.readiness || {};
    const legsTired = T.num(log.legs) >= 4, reasons = [], evidence = [];
    const was = session.year ? [1, 2].map((n) => T.addDays(env.today, -n)).find((d) => state.log[d]?.issue === 'ill') : null;
    let signs = 0;
    const sign = (n, text, ev) => { signs += n; reasons.push(text); if (!evidence.includes(ev)) evidence.push(ev); };
    if (r.level === 'red') sign(2, `Recovery is low: ${(r.reasons || []).join('; ') || 'below your normal'}.`, 'recovery');
    else if (r.level === 'amber') sign(1, `Recovery is a little down: ${(r.reasons || []).join('; ')}.`, 'recovery');
    if (T.num(log.feel) === 1) sign(2, 'You feel very tired.', 'feel'); else if (T.num(log.feel) === 2) sign(1, 'You feel tired.', 'feel');
    if (was && (session.hard || session.sport === 'lift')) sign(2, `You were ill until ${T.DAY_NAMES[T.dow(was)]}: take two or three easy days first.`, 'feel');
    const usesLegs = session.sport !== 'lift' || session.heavyLegs;
    if (usesLegs && legsTired) sign(log.legs >= 5 ? 2 : 1, 'Your legs are sore.', 'feel');
    if (usesLegs && F.legs.level === 'high') sign(1, 'Your legs still carry a lot from the last days.', 'load');
    if (session.sport === 'run' && F.impact.level === 'high') sign(1, 'A lot of running impact in the last days.', 'load');
    if (session.sport === 'lift' && !session.heavyLegs && F.upper.level === 'high') sign(1, 'Your upper body still carries a lot from the last days.', 'load');

    const keep = { action: 'keep', session, reasons, evidence, signs };
    const to = (action, title, patch) => ({ action, title, session: { ...session, ...patch, ...(session.ride && patch.min ? { ride: `ez ${Math.max(15, patch.min)}` } : {}), eased: true }, reasons, evidence, signs });
    let out = keep;
    if (log.issue === 'ill') { reasons.unshift('You are ill.'); out = to('rest', 'Rest today', { min: 0, hard: false }); }
    else if (log.issue === 'pain' && (session.sport === 'run' || session.heavyLegs)) {
      reasons.unshift('You reported pain.');
      out = to('rest', 'Leave this one out today', { min: 0, hard: false });
    } else if (signs >= 2 && !session.event) { // on the day of an event the rider decides
      const deep = r.level === 'red' || signs >= 4;
      if (session.sport === 'ride') out = session.hard ? to('ease', deep ? 'Recovery spin instead' : 'Endurance ride instead', { focus: deep ? 'recovery' : 'endurance', title: deep ? 'Recovery spin' : 'Easy endurance ride', min: deep ? 40 : Math.min(session.min, 60), hard: false })
        : to('ease', 'Shorter and easier', { focus: deep ? 'recovery' : 'endurance', title: deep ? 'Recovery spin' : session.title, min: Math.min(session.min, 40) });
      else if (session.sport === 'lift') out = to('ease', 'Lighter session', { min: Math.round(session.min * 0.75) });
      else out = to('ease', 'Walk instead, or run tomorrow', { title: 'Easy walk', min: 30, walk: true });
    }
    if (out.action !== 'keep' && state.keep[env.today]) return { ...keep, undone: out };
    return out;
  }

  // ----------------------------------------------------------------- progress --
  static slope(points) {
    const n = points.length;
    if (n < 2) return 0;
    const mx = points.reduce((a, p) => a + p[0], 0) / n, my = points.reduce((a, p) => a + p[1], 0) / n;
    const d = points.reduce((a, p) => a + (p[0] - mx) ** 2, 0);
    return d ? points.reduce((a, p) => a + (p[0] - mx) * (p[1] - my), 0) / d : 0;
  }

  /** The goals in numbers. `state` of each: 'good' | 'watch' | 'none' (not enough data). */
  static progress(state, env) {
    const T = VeloTraining, { today, activities } = env;
    const sets = T.weeklySets(activities, today), groups = [['legs', 'Legs'], ['back', 'Back'], ['chest', 'Chest'], ['shoulders', 'Shoulders'], ['arms', 'Arms']];
    const muscles = groups.map(([k, label]) => ({ key: k, label, sets: Math.round(sets[k] || 0) }));
    const lifted = muscles.some((m) => m.sets > 0);

    const lifts = ['squat', 'bench', 'rdl', 'press', 'row'].map((slot) => {
      const e = T.liftHistory(slot, activities, today), v = e.entries.filter((x) => x.bestE1rmKg > 0);
      const now = Math.max(0, ...v.filter((x) => T.diff(x.day, today) <= 21).map((x) => x.bestE1rmKg));
      const old = Math.max(0, ...v.filter((x) => T.diff(x.day, today) > 35 && T.diff(x.day, today) <= 77).map((x) => x.bestE1rmKg));
      return { slot, name: e.name, now, change: now && old ? Math.round((now / old - 1) * 1000) / 10 : null };
    }).filter((l) => l.now > 0);
    const compared = lifts.filter((l) => l.change !== null);
    const strength = compared.length ? Math.round(compared.reduce((a, l) => a + l.change, 0) / compared.length * 10) / 10 : null;

    const weights = Object.entries(state.log).filter(([d, e]) => e.weight > 0 && d <= today && T.diff(d, today) <= 28).map(([d, e]) => [T.diff(today, d), Number(e.weight)]).sort((a, b) => a[0] - b[0]);
    const enough = weights.length >= 4 && weights[weights.length - 1][0] - weights[0][0] >= 10;
    const weight = weights.length ? weights[weights.length - 1][1] : null;
    const rate = enough ? Math.round(T.slope(weights) * 7 / weight * 1000) / 10 : null; // % of body weight a week
    const kg = weight || T.num(env.weightKg);
    const prot = Object.entries(state.log).filter(([d, e]) => e.protein > 0 && d <= today && T.diff(d, today) < 7).map(([, e]) => Number(e.protein));
    const protein = prot.length ? Math.round(prot.reduce((a, b) => a + b, 0) / prot.length) : null;

    const ftpOld = (env.ftpHistory || []).filter((h) => T.isDay(h.day) && h.day <= T.addDays(today, -42)).sort((a, b) => b.day.localeCompare(a.day))[0];
    const ftpChange = ftpOld && ftpOld.ftp > 0 && env.ftp > 0 ? Math.round(env.ftp - ftpOld.ftp) : null;
    const run = T.runProgress(state, activities, today);
    const runs = activities.filter((a) => a.sport === 'run' && a.day <= today && T.diff(a.day, today) <= 30);
    const longest = runs.reduce((m, r) => (T.num(r.km) > m ? T.num(r.km) : m), 0);

    // The longest look back has to pass before a goal can be called stuck.
    const weeksIn = state.startedAt ? T.diff(state.startedAt, today) / 7 : 0, notes = [];
    if (weeksIn >= 5 && strength !== null && strength < 1) notes.push({ goal: 'strength', text: rate !== null && rate < 0.1 ? 'Strength has stalled and your weight is not rising: eat a little more, about 200-300 kcal a day.' : 'Strength has stalled: check sleep and effort first, then add a set to your main lifts.' });
    if (weeksIn >= 5 && ['ftp'].includes(state.options.focus) && ftpChange !== null && ftpChange <= 0) notes.push({ goal: 'ftp', text: 'FTP has not moved in six weeks: do a ramp test, then add ten minutes to the hard ride before adding intensity.' });
    if (rate !== null && ['muscle', 'strength'].includes(state.options.focus)) {
      if (rate > 0.7) notes.push({ goal: 'weight', text: `You are gaining ${rate}% a week, faster than needed: eat slightly less.` });
      else if (rate < 0.05) notes.push({ goal: 'weight', text: 'Your weight is not rising. Muscle grows best on a small surplus, about 200-300 kcal a day.' });
    }
    if (protein !== null && kg > 0 && protein < kg * 1.4) notes.push({ goal: 'protein', text: `Protein averages ${protein} g. Aim for about ${Math.round(kg * 1.6 / 5) * 5} g a day.` });
    return {
      muscles, lifted, lifts, strength, weight, rate, protein, proteinGoal: kg > 0 ? Math.round(kg * 1.6 / 5) * 5 : null, ftp: T.num(env.ftp) || null, ftpChange, run, longest: Math.round(longest * 10) / 10, notes
    };
  }

  /** The plan in a few lines for the AI coach, so its answers fit what is planned and done. */
  static brief(state, env) {
    const T = VeloTraining;
    if (!state.startedAt) return '';
    const w = T.viewWeek(state, T.mondayOf(env.today), env), F = T.fatigue(env.activities, env.today), p = T.progress(state, env), log = state.log[env.today] || {};
    const line = (s) => `${T.DAY_NAMES[T.dow(s.doneOn || s.date)]} ${s.title} ${s.min} min (${s.status}${s.coach ? `; changed from the plan: ${s.coach}` : ''})`;
    const todays = w.sessions.filter((s) => s.date === env.today && s.status === 'planned').map((s) => T.today(s, state, env)), plan = T.year(state);
    return [
      plan ? T.Year.brief(state, env) : '',
      plan && w.info.year ? 'THIS WEEK (lifting, riding, running):' : `COMBINED PLAN (lifting, riding, running): main goal ${T.FOCUS[state.options.focus].label}; week ${w.info.index} of ${w.info.total}${w.info.light ? ', lighter week' : ''}.`,
      `- this week: ${w.sessions.map(line).join('; ') || 'nothing planned'}${w.extra.length ? `; unplanned: ${w.extra.map((a) => `${T.DAY_NAMES[T.dow(a.day)]} ${a.sport} ${Math.round(a.min)} min`).join(', ')}` : ''}.`,
      todays.length ? `- today: ${todays.map((d) => `${d.session.title}${d.action === 'keep' ? '' : ` (${d.title}: ${d.reasons.join(' ')})`}`).join('; ')}.` : '- today: no session left.',
      `- tiredness left from earlier days (estimates): ${Object.entries(F).map(([k, v]) => `${k} ${v.level}`).join(', ')}.`,
      `- check-in today: feeling ${log.feel || '-'}/5, leg soreness ${log.legs || '-'}/5, ${log.issue || 'no pain or illness reported'}.`,
      `- weekly hard sets (4-week average): ${p.muscles.map((m) => `${m.label} ${m.sets}`).join(', ')}; estimated 1RM: ${p.lifts.map((l) => `${l.name} ${l.now} kg${l.change === null ? '' : ` (${l.change > 0 ? '+' : ''}${l.change}%)`}`).join(', ') || 'none'}.`,
      `- running: ${plan ? '' : `step ${p.run.step} of ${p.run.total} (${T.runText(p.run.step)}); `}longest run in 30 days ${p.longest || '-'} km. Body weight trend ${p.rate === null ? 'unknown' : `${p.rate}% a week`}; protein ${p.protein === null ? 'not logged' : `${p.protein} g a day`}.`,
      '- Rules the app enforces: no hard ride the day after heavy legs, no runs on consecutive days, missed sessions are moved or dropped and never doubled up. Keep your advice within them.'
    ].filter(Boolean).join('\n');
  }
}

if (typeof window !== 'undefined') window.VeloTraining = VeloTraining;
if (typeof module !== 'undefined' && module.exports) module.exports = VeloTraining;
