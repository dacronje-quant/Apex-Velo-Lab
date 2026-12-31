/**
 * APEX VELO // LAB - a dated plan of the rider's own (up to two years) that My Training follows, and the rules that
 * adapt it to what they really did. Pure logic: no DOM, storage or network.
 *
 * The plan is a file the rider loads (format "apex-plan", docs/YEAR-PLAN.md). It is personal, so none ships with the
 * app: it is kept in the setting apex_year_plan_v1 and joined between the rider's devices like the other settings.
 *
 * read() checks a file. sessions() gives a week in the shape js/velo-training.js works with. The plan says what was
 * meant; dose() and liftRows() say what is right now, from the recorded lifts, rides and runs:
 *  - weights go up 2.5 kg when the sets were easier than planned, and down 5% after two misses in a row;
 *  - watts follow the current FTP, so they change with a test and never by themselves;
 *  - a long ride or run grows only so far beyond the longest one of the last four weeks;
 *  - intervals lose a block after two hard rides that fell short.
 * suggestions() offers the changes that move or replace sessions. Those wait for the rider, as everywhere in My Training.
 */
class VeloYearPlan {
  static KEY = 'apex_year_plan_v1';
  static FORMAT = 'apex-plan';
  static MAX_CHARS = 600000;
  static MAX_WEEKS = 110;
  static DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  /** What a session is for. Lower ranks are kept first when a week gets busy; a plan can set its own order. */
  static ROLES = {
    event: 'event', test: 'test', long: 'long ride', liftA: 'main lift', key: 'intervals', liftB: 'second lift', liftC: 'third lift', run: 'run', easy: 'easy ride', run2: 'second run'
  };
  static PRIORITY = ['event', 'test', 'long', 'liftA', 'key', 'liftB', 'run', 'liftC', 'easy', 'run2'];
  static WEEK_KINDS = ['build', 'easy', 'event'];

  static get T() { return typeof VeloTraining !== 'undefined' ? VeloTraining : require('./velo-training.js'); }
  static num(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }
  static text(v, max) { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s; }
  static canon(name) { return typeof VeloStrengthAnalytics !== 'undefined' ? VeloStrengthAnalytics.canonicalName(name) : String(name || '').trim(); }
  static same(a, b) { const Y = VeloYearPlan; return Y.canon(a).toLowerCase() === Y.canon(b).toLowerCase(); }
  static n1(x) { return String(Math.round(x * 10) / 10); }
  static r5(x) { return Math.round(x / 5) * 5; }
  static plate(kg) { return Math.round(kg / 2.5) * 2.5; }
  static hm(min) { return min < 90 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${String(min % 60).padStart(2, '0')}` : ''}`; }

  // ----------------------------------------------------------------- rides ---
  /**
   * A ride in short: "ss 3 10" sweet spot, "th 3 12" threshold, "vo 4 4" VO2 max (blocks x minutes), "mb 3 9" sets of
   * 30 s hard / 15 s easy, "ez 90" easy, "ez 150 t45" with the last 45 min at tempo, "ez 45 3x3" with three short
   * efforts, "test" the ramp test. Returns null for anything else.
   */
  static ride(spec) {
    const Y = VeloYearPlan, s = String(spec || '').trim().toLowerCase();
    if (s === 'test') return { spec: s, kind: 'test', focus: 'test', title: 'FTP test', min: 35, hard: true };
    let m = /^(ss|th|vo|mb) (\d{1,2}) (\d{1,2})$/.exec(s);
    if (m) {
      const [, kind] = m, n = Number(m[2]), len = Number(m[3]);
      if (n < 1 || n > 12 || len < 1 || len > (kind === 'mb' ? 20 : 60)) return null;
      const rest = { ss: 5, th: 4, vo: 3, mb: 3 }[kind], main = kind === 'mb' ? Math.round(n * len * 0.75) : n * len, min = 20 + main + (n - 1) * rest;
      if (min > 180) return null;
      const range = { ss: [88, 93], th: [95, 100], vo: [105, 112], mb: [118, 125] }[kind];
      return {
        spec: s, kind, n, len, rest, range, min, hard: true, focus: { ss: 'sweetspot', th: 'threshold', vo: 'vo2max', mb: 'vo2max' }[kind],
        title: kind === 'mb' ? `30/15 intervals ${n} × ${len}` : `${{ ss: 'Sweet spot', th: 'Threshold', vo: 'VO2 max' }[kind]} ${n} × ${len} min`
      };
    }
    m = /^ez (\d{1,3})(?: t(\d{1,2}))?(?: (\d)x(\d{1,2}))?$/.exec(s);
    if (!m) return null;
    const min = Number(m[1]), tempo = Number(m[2]) || 0, n = Number(m[3]) || 0, len = Number(m[4]) || 0;
    if (min < 15 || min > 900 || tempo > min || n * len * 2 > min) return null;
    return { spec: s, kind: 'ez', min, tempo, n, len, range: [60, 72], hard: false, focus: 'endurance', title: 'Easy ride' };
  }

  /** The steps of a ride as % of FTP, for the trainer. `power`: another range for the steady part of an event. */
  static intervals(spec, { power = null } = {}) {
    const Y = VeloYearPlan, r = typeof spec === 'string' ? Y.ride(spec) : spec, out = [];
    if (!r || r.kind === 'test') return out;
    const add = (name, min, pctFtp, cadence = 88) => { if (min > 0) out.push({ name, duration: Math.round(min * 60), pctFtp, cadence }); };
    if (r.kind === 'ez') {
      const pct = power ? Math.round((power[0] + power[1]) / 2) : 66, warm = r.min >= 45 ? 5 : 3, cool = r.min >= 45 ? 5 : 2;
      let main = r.min - warm - cool - Math.max(0, r.tempo - cool);
      add('Warmup', warm, 55);
      if (r.n) {
        const set = r.n * r.len * 2, before = Math.max(5, Math.round((main - set) / 2));
        add('Easy ride', before, pct);
        for (let i = 1; i <= r.n; i++) { add(`Effort ${i}`, r.len, 97, 92); add(`Recovery ${i}`, r.len, 60); }
        main -= before + set;
      }
      add('Easy ride', main, pct);
      if (r.tempo) add('Tempo finish', r.tempo - cool, 80, 90);
      add('Cooldown', cool, 50, 85);
      return out;
    }
    add('Warmup', 4, 50); add('Warmup', 4, 62); add('Warmup', 2, 74);
    for (let i = 1; i <= 3; i++) { add(`Fast spin ${i}`, 1 / 3, 75, 110); add(`Warmup recovery ${i}`, 1 / 3, 52); }
    const pct = { ss: 90, th: 97, vo: 108, mb: 121 }[r.kind], word = { ss: 'Sweet spot', th: 'Threshold', vo: 'VO2 max' }[r.kind];
    for (let i = 1; i <= r.n; i++) {
      if (r.kind === 'mb') for (let k = 1; k <= r.len; k++) { add(`Set ${i} on ${k}`, 0.5, pct, 98); add(`Set ${i} rest ${k}`, 0.25, 50); }
      else add(`${word} ${i}`, r.len, pct, r.kind === 'vo' ? 95 : 90);
      if (i < r.n) add(`Recovery ${i}`, r.rest, 50, 85);
    }
    add('Cooldown', 8, 48, 85);
    return out;
  }

  /** Length, intensity and load of a list of steps (normalized power over 30 s, as everywhere in the app). */
  static load(intervals) {
    const pct = [];
    for (const iv of intervals) for (let k = 0; k < iv.duration; k++) pct.push(iv.pctFtp / 100);
    if (!pct.length) return { min: 0, ifac: 0, tss: 0 };
    let sum = 0, acc = 0, count = 0;
    for (let i = 0; i < pct.length; i++) { sum += pct[i]; if (i >= 30) sum -= pct[i - 30]; if (i >= 29) { acc += Math.pow(sum / 30, 4); count++; } }
    const ifac = count ? Math.pow(acc / count, 0.25) : pct[0];
    return { min: Math.round(pct.length / 60), ifac: Math.round(ifac * 100) / 100, tss: Math.round((pct.length / 3600) * ifac * ifac * 100) };
  }

  static watts(ftp, [lo, hi]) { const Y = VeloYearPlan; return ftp > 0 ? `${Y.r5(ftp * lo / 100)}–${Y.r5(ftp * hi / 100)} W` : `${lo}–${hi}% of FTP`; }

  /** What a ride asks for: the main line and the details under it, in watts of the rider's FTP. */
  static rideText(s, ftp) {
    const Y = VeloYearPlan, r = Y.ride(s.ride);
    if (!r) return { main: '', detail: '' };
    const easy = ftp > 0 ? `under ${Y.r5(ftp * 0.55)} W` : 'very easily';
    if (r.kind === 'test') return { main: 'Ramp until you cannot hold the power', detail: 'Stay seated and keep your cadence above 80. The result sets the watts of every ride after it.' };
    if (r.kind === 'ez') {
      const more = [r.n ? `Include ${r.n} × ${r.len} min at ${Y.watts(ftp, [95, 100])}, with ${r.len} min easy between.` : '', r.tempo ? `Ride the last ${r.tempo} min at ${Y.watts(ftp, [75, 85])}.` : ''].filter(Boolean).join(' ');
      return { main: `${Y.hm(r.min)} at ${Y.watts(ftp, s.power || r.range)}`, detail: more || (s.event ? '' : 'Easy enough to speak in full sentences, to the end.') };
    }
    if (r.kind === 'mb') return { main: `${r.n} sets of ${r.len} × 30 s at ${Y.watts(ftp, r.range)}`, detail: `15 s easy after each 30 s, and ${r.rest} min easy between sets.` };
    return { main: `${r.n} × ${r.len} min at ${Y.watts(ftp, r.range)}`, detail: `${r.rest} min easy between, ${easy}. ${{ ss: 'Finish able to do one more block.', th: 'Stop if your power drops more than 5%.', vo: 'Aim for the same power in all of them.' }[r.kind]}` };
  }

  /** The ride as a workout for the cockpit; null for the ramp test, which the app has in its library. */
  static workout(s) {
    const Y = VeloYearPlan, r = Y.ride(s.ride);
    if (!r || r.kind === 'test') return null;
    const intervals = Y.intervals(r, { power: s.power }), l = Y.load(intervals), t = Y.rideText(s, 0);
    return {
      id: `yr_${s.id}`, title: s.title, category: { ss: 'sweetspot', th: 'threshold', vo: 'vo2', mb: 'vo2', ez: 'endurance' }[r.kind], desc: `${t.main}. ${t.detail}`.trim(), notes: s.note || '',
      durationMin: l.min, tss: l.tss, if: l.ifac.toFixed(2), intervals
    };
  }

  // -------------------------------------------------------------- the file ---
  /** The plan in a file's text, checked and ready to use. Throws with words for the rider when it is not one. */
  static read(raw) {
    const Y = VeloYearPlan, T = Y.T;
    let p = raw;
    if (typeof raw === 'string') {
      if (raw.length > Y.MAX_CHARS) throw new Error('This file is too big for a training plan.');
      try { p = JSON.parse(raw); } catch (e) { throw new Error('This is not a plan file: it could not be read.'); }
    }
    if (!p || typeof p !== 'object' || p.format !== Y.FORMAT) throw new Error('This is not a plan file for My Training.');
    if (Number(p.v) !== 1) throw new Error('This plan file was made for a newer version of the app.');
    const bad = [], obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {}), int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
    const kgOk = (v) => v === null || v === undefined || (typeof v === 'number' && v > 0 && v <= 600);
    if (!T.isDay(p.start) || !T.isDay(p.end) || p.end <= p.start) throw new Error('The plan has no start and end date.');
    const plan = {
      format: Y.FORMAT, v: 1, id: /^[\w.-]{1,40}$/.test(p.id || '') ? p.id : `plan-${p.start}`, title: Y.text(p.title, 60) || 'My plan', start: p.start, end: p.end, about: Y.text(p.about, 400),
      rules: { runCap: int(obj(p.rules).runCap, 90, 220) ? p.rules.runCap : null, runPace: T.clamp(Y.num(obj(p.rules).runPace) || 7.5, 3.5, 12) },
      priority: [], targets: [], blocks: [], lifts: {}, tips: {}, weeks: []
    };
    const asked = (Array.isArray(p.priority) ? p.priority : []).filter((r) => Y.ROLES[r]);
    plan.priority = [...new Set(['event', 'test', ...asked, ...Y.PRIORITY])];
    for (const t of (Array.isArray(p.targets) ? p.targets : []).slice(0, 60)) {
      const f = Array.isArray(t && t.ftp) ? t.ftp.map(Number) : [];
      if (T.isDay(t && t.day) && f.length === 2 && f[0] > 50 && f[1] >= f[0] && f[1] < 700) plan.targets.push({ day: t.day, ftp: f }); else bad.push('a target without a day or FTP range');
    }
    plan.targets.sort((a, b) => a.day.localeCompare(b.day));
    plan.blocks = (Array.isArray(p.blocks) ? p.blocks : []).slice(0, 30).map((b) => ({ name: Y.text(b && b.name, 40) || 'Block', why: Y.text(b && b.why, 240) }));
    for (const [day, tip] of Object.entries(obj(p.tips)).slice(0, 400)) if (T.isDay(day) && tip) plan.tips[day] = Y.text(tip, 300);
    for (const [key, l] of Object.entries(obj(p.lifts)).slice(0, 80)) {
      const rows = (Array.isArray(l && l.rows) ? l.rows : []).slice(0, 14).map((r) => Y.readRow(r)).filter((r, i, all) => { if (!r) bad.push(`lift day "${Y.text(key, 20)}": exercise ${i + 1} cannot be read`); return !!r && all.length > 0; });
      plan.lifts[key] = { title: Y.text(l && l.title, 60) || 'Lifting', min: T.clamp(Math.round(Y.num(l && l.min)) || 60, 10, 240), heavyLegs: !!(l && l.heavyLegs), rir: Array.isArray(l && l.rir) || int(l && l.rir, 0, 6) ? [].concat(l.rir).map((n) => T.clamp(Math.round(Y.num(n)), 0, 6)).slice(0, 2) : [2], rows, finish: Y.text(l && l.finish, 200) };
    }
    let last = '';
    const weeks = Array.isArray(p.weeks) ? p.weeks : [];
    if (!weeks.length) throw new Error('The plan has no weeks.');
    if (weeks.length > Y.MAX_WEEKS) throw new Error(`The plan has more than ${Y.MAX_WEEKS} weeks.`);
    for (const w of weeks) {
      const start = w && w.start;
      if (!T.isDay(start) || T.dow(start) !== 0 || start <= last) { bad.push(`week "${Y.text(start, 20)}" does not start on a Monday after the one before it`); continue; }
      last = start;
      const block = int(w.block, 0, plan.blocks.length - 1) ? w.block : null, days = [];
      (Array.isArray(w.s) ? w.s : []).slice(0, 16).forEach((s, i) => {
        const problem = Y.problem(s, plan);
        if (problem) bad.push(`week of ${start}, session ${i + 1}: ${problem}`); else days.push(s);
      });
      plan.weeks.push({ start, n: int(w.n, 0, 999) ? w.n : null, block, kind: Y.WEEK_KINDS.includes(w.kind) ? w.kind : 'build', note: Y.text(w.note, 240), s: days });
    }
    if (bad.length) throw new Error(`The plan has ${bad.length === 1 ? 'a mistake' : `${bad.length} mistakes`}: ${bad.slice(0, 3).join('; ')}${bad.length > 3 ? '; and more' : ''}.`);
    let n = 0;
    for (const w of plan.weeks) n = w.n = w.n === null ? n + 1 : w.n;
    plan.byWeek = new Map(plan.weeks.map((w) => [w.start, w]));
    return plan;
  }

  /** [name, sets, reps or [low, high], kg or null] of an exercise; null when it cannot be read. */
  static readRow(r) {
    if (!Array.isArray(r)) return null;
    const Y = VeloYearPlan, name = Y.text(r[0], 100), sets = r[1], reps = Array.isArray(r[2]) ? r[2] : [r[2], r[2]], kg = r[3] ?? null;
    if (!name || !Number.isInteger(sets) || sets < 1 || sets > 10 || reps.length !== 2 || !reps.every((x) => Number.isInteger(x) && x >= 1 && x <= 100) || reps[1] < reps[0] || !(kg === null || (kg > 0 && kg <= 600))) return null;
    const warm = Array.isArray(r[4]) ? r[4].filter((w) => Array.isArray(w) && w[0] > 0 && w[1] > 0).slice(0, 6).map((w) => [Number(w[0]), Math.round(w[1])]) : null;
    return { name, sets, lo: reps[0], hi: reps[1], kg: kg === null ? null : Number(kg), warm };
  }

  /** Why a session of a week cannot be used, or ''. */
  static problem(s, plan) {
    const Y = VeloYearPlan;
    if (!s || typeof s !== 'object') return 'it is empty';
    if (!Number.isInteger(s.d) || s.d < 0 || s.d > 6) return 'its day is not 0 (Monday) to 6 (Sunday)';
    if (s.role !== undefined && !Y.ROLES[s.role]) return `"${Y.text(s.role, 20)}" is no role`;
    if ([s.ride, s.run, s.lift].filter((x) => x !== undefined).length !== 1) return 'it is not one ride, run or lift';
    if (s.ride !== undefined) return Y.ride(s.ride) ? '' : `"${Y.text(s.ride, 30)}" is no ride`;
    if (s.run !== undefined) return Y.num(s.run) >= 0.5 && Y.num(s.run) <= 60 ? '' : 'its distance is not between 0.5 and 60 km';
    if (!plan.lifts[s.lift]) return `there is no lift day "${Y.text(s.lift, 20)}"`;
    return (Array.isArray(s.main) ? s.main : []).every((r) => Y.readRow(r)) ? '' : 'a main lift cannot be read';
  }

  /** The same plan as text to store: what read() takes. */
  static write(plan) {
    const { byWeek, lifts, ...rest } = plan, row = (r) => [r.name, r.sets, [r.lo, r.hi], r.kg, ...(r.warm ? [r.warm] : [])];
    return JSON.stringify({ ...rest, lifts: Object.fromEntries(Object.entries(lifts).map(([k, l]) => [k, { ...l, rows: l.rows.map(row) }])) });
  }

  // ------------------------------------------------------------- its weeks ---
  /** The plan the rider follows now, or null. trainingState() hangs the plan onto the state when it reads it. */
  static of(state) { const p = state && state.plan; return p && state.follow && state.follow.id === p.id ? p : null; }
  static covers(plan, day) { return !!plan && day >= plan.start && day <= plan.end; }

  /** One week in the shape of js/velo-training.js, from the plan alone. [] for a week it does not have. */
  static sessions(plan, monday) {
    const Y = VeloYearPlan, w = plan.byWeek.get(monday), taken = new Set();
    if (!w) return [];
    return w.s.map((raw) => Y.session(plan, w, raw, taken)).filter((s) => s.date >= plan.start && s.date <= plan.end).sort((a, b) => a.date.localeCompare(b.date));
  }

  static session(plan, w, raw, taken = new Set()) {
    const Y = VeloYearPlan, T = Y.T, date = T.addDays(w.start, raw.d);
    const base = { date, year: true, ...(raw.flag ? { flag: Y.text(raw.flag, 60) } : {}), ...(raw.note ? { note: Y.text(raw.note, 600) } : {}) };
    let s;
    if (raw.ride !== undefined) {
      const r = Y.ride(raw.ride), role = raw.role || (r.kind === 'test' ? 'test' : r.hard ? 'key' : 'easy');
      s = {
        ...base, role, sport: 'ride', kind: role === 'long' || role === 'event' ? 'long' : r.hard ? 'key' : 'easy', focus: role === 'long' || role === 'event' ? 'long' : r.focus, ride: r.spec, min: r.min, hard: r.hard, heavyLegs: false,
        title: Y.text(raw.title, 60) || (role === 'long' ? 'Long ride' : r.title), ...(role === 'event' ? { event: true } : {}), ...(Array.isArray(raw.power) && raw.power.length === 2 ? { power: raw.power.map((x) => T.clamp(Y.num(x), 30, 130)) } : {})
      };
    } else if (raw.run !== undefined) {
      const role = raw.role || (taken.has('run') ? 'run2' : 'run'), km = Math.round(Y.num(raw.run) * 10) / 10;
      s = { ...base, role, sport: 'run', kind: 'run', km, min: Y.runMin(plan, km), hard: false, heavyLegs: false, title: Y.text(raw.title, 60) || `Easy run ${Y.n1(km)} km` };
    } else {
      const l = plan.lifts[raw.lift], role = raw.role || ['liftA', 'liftB', 'liftC'].find((r) => !taken.has(r)) || 'liftC';
      const sets = Number.isInteger(raw.sets) ? T.clamp(raw.sets, 1, 8) : null, main = (raw.main || []).map((r) => r.slice(0, 5));
      s = { ...base, role, sport: 'lift', kind: role, lift: raw.lift, main, ...(sets ? { sets } : {}), title: Y.text(raw.title, 60) || l.title, min: Math.round(Y.num(raw.min)) || (w.kind === 'build' ? l.min : Math.round(l.min * 0.7 / 5) * 5), hard: l.heavyLegs, heavyLegs: l.heavyLegs };
    }
    let tag = s.role;
    for (let n = 2; taken.has(tag); n++) tag = `${s.role}${n}`;
    taken.add(tag);
    return { id: `${w.start}_${tag}`, ...s };
  }

  static runMin(plan, km) { return Math.round(km * plan.rules.runPace) + 10; } // with five minutes of walking before and after
  static rank(plan, s) { const i = plan.priority.indexOf(s.role); return i < 0 ? plan.priority.length : i; }

  /** Where a week stands: the shape of VeloTraining.weekInfo, with the block it belongs to. */
  static weekInfo(plan, monday) {
    const w = plan.byWeek.get(monday), total = plan.weeks[plan.weeks.length - 1].n;
    if (!w) return { index: monday < plan.weeks[0].start ? 0 : total + 1, stage: 1, light: false, total, over: monday > plan.end, before: monday < plan.weeks[0].start, year: true };
    return { index: w.n, stage: w.kind === 'build' ? 2 : 4, light: w.kind === 'easy', total, over: false, year: true, kind: w.kind, block: w.block === null ? '' : plan.blocks[w.block].name, blockIndex: w.block, why: w.block === null ? '' : plan.blocks[w.block].why, note: w.note };
  }

  /** A value worked out from the plan alone, kept while the plan is in use. */
  static once(plan, key, make) {
    const all = VeloYearPlan._kept || (VeloYearPlan._kept = new WeakMap());
    if (!all.has(plan)) all.set(plan, {});
    const o = all.get(plan);
    return key in o ? o[key] : (o[key] = make());
  }

  /** Events, tests and firsts: every session with a flag, in order. */
  static milestones(plan) {
    return VeloYearPlan.once(plan, 'flags', () => plan.weeks.flatMap((w) => VeloYearPlan.sessions(plan, w.start)).filter((s) => s.flag).map((s) => ({ date: s.date, title: s.flag, sport: s.sport, event: !!s.event, id: s.id, monday: s.id.slice(0, 10) })));
  }

  /** The same without what the rider deleted from the plan. */
  static flags(state) {
    const gone = new Set(Object.values(state.weeks || {}).flatMap((w) => (w.sessions || []).filter((s) => s.removed).map((s) => s.id)));
    return VeloYearPlan.milestones(state.plan).filter((m) => !gone.has(m.id));
  }

  /** The year as a row of peaks: the size of each week, its kind and what waits in it. */
  static ridge(plan) {
    return VeloYearPlan.once(plan, 'ridge', () => plan.weeks.map((w) => {
      const s = VeloYearPlan.sessions(plan, w.start), min = s.reduce((a, x) => a + x.min, 0);
      return { monday: w.start, n: w.n, block: w.block, kind: w.kind, min, long: Math.max(0, ...s.filter((x) => x.sport === 'ride').map((x) => x.min)), event: s.some((x) => x.event), flag: (s.find((x) => x.event) || s.find((x) => x.flag) || {}).flag || '' };
    }));
  }

  // ------------------------------------------------- weights, from the log ---
  /** Every recorded session of one exercise up to `today`, oldest first. */
  static entries(name, activities, today) {
    const Y = VeloYearPlan, out = [];
    for (const a of activities) if (a.sport === 'lift' && a.day <= today) for (const e of a.lifts || []) if (Y.same(e.title, name) && !/assisted/i.test(e.rawTitle || e.title)) out.push({ day: a.day, weight: Y.num(e.bestSetWeightKg || e.bestWeightKg), reps: Y.num(e.bestReps), sets: Y.num(e.sets), volume: Y.num(e.volumeKg), rpe: Y.num(e.avgRpe) });
    return out.sort((a, b) => a.day.localeCompare(b.day));
  }

  /** What the plan (with the changes the rider accepted) asked of one main lift in the week of `day`. */
  static mainTarget(state, name, day) {
    const Y = VeloYearPlan, T = Y.T, plan = state.plan, monday = T.mondayOf(day);
    const list = (state.weeks[monday] && state.weeks[monday].sessions) || Y.sessions(plan, monday);
    const best = list.filter((s) => s.sport === 'lift' && s.main && !s.skipped && !s.removed).flatMap((s) => s.main.filter((r) => Y.same(r[0], name)).map((r) => ({ row: Y.readRow(r), load: s.load || 1, gap: Math.abs(T.diff(s.date, day)), rir: Y.rir(plan, s), kind: (plan.byWeek.get(monday) || {}).kind })))
      .filter((x) => x.row).sort((a, b) => a.gap - b.gap)[0];
    return best || null;
  }
  static rir(plan, s) { const l = plan.lifts[s.lift]; return Number.isInteger(s.rir) ? [s.rir] : (l && l.rir) || [2]; }

  /** The days the plan itself has one main lift on. Its own breaks (around an event) are no missed training. */
  static liftDays(plan, name) {
    const Y = VeloYearPlan;
    return Y.once(plan, `lift ${Y.canon(name).toLowerCase()}`, () => plan.weeks.flatMap((w) => Y.sessions(plan, w.start).filter((s) => s.main && s.main.some((r) => Y.same(r[0], name))).map((s) => ({ date: s.date, row: Y.readRow(s.main.find((r) => Y.same(r[0], name))) }))));
  }
  /** Days without a lift that the plan did have in between, from two weeks on; 0 otherwise. */
  static away(plan, name, last, day) {
    const Y = VeloYearPlan, T = Y.T, gap = T.diff(last, day);
    return gap >= 14 && Y.liftDays(plan, name).some((x) => T.diff(last, x.date) > 3 && T.diff(x.date, day) > 3) ? gap : 0;
  }
  /** How heavy a planned lift is whatever its reps: the one-rep weight it stands for. */
  static index(row) { return VeloYearPlan.T.e1rm(row.kg, row.hi); }

  static MOST = 0.12; // the rules raise a weight at most this far above the plan; more is for the rider or a new plan

  /**
   * Where the rider stands on one main lift, by going through every session since the plan began. Each session is held
   * against what was asked that day, not against the plan. Returns ask(row, day, load) => { kg, why } for the next one,
   * with x: the rider's level as a share above (+) or below (-) the plan.
   */
  static adjust(state, env, name) {
    const Y = VeloYearPlan, T = Y.T, plan = state.plan, from = (state.follow && state.follow.from) || plan.start;
    const own = Object.entries(state.adj || {}).filter(([k, a]) => a && Y.num(a.kg) && Y.same(k.slice(11), name) && k.slice(0, 10) <= env.today).map(([k, a]) => ({ day: k.slice(0, 10), own: Y.num(a.kg) }));
    const log = Y.entries(name, env.activities, env.today).filter((e) => e.day >= from && e.weight > 0 && e.reps > 0);
    const first = Y.liftDays(plan, name).find((d) => d.date >= from && d.row.kg);
    let x = 0, miss = 0, clean = 0, last = null, note = '';
    let held = null, level = first ? Y.index(first.row) : null; // held: go no heavier than this level until it is done; level: the plan's at the last building session
    const ask = (row, day, load = 1, later = false) => {
      const gap = Y.away(plan, name, last ? last.day : from, day), limit = gap && level !== null ? Math.min(held ?? Infinity, level) : held;
      const share = (1 + x) * (limit === null ? 1 : Math.min(1, limit / Y.index(row))), full = Y.plate(row.kg * share);
      return { gap, limit, full, kg: load < 1 ? Y.plate(full * load) : gap && !later ? Y.plate(full * 0.9) : full };
    };
    for (const e of [...log, ...own].sort((a, b) => a.day.localeCompare(b.day))) {
      const t = Y.mainTarget(state, name, e.day);
      if (e.own) { if (t && t.row.kg) { x += e.own / t.row.kg; held = null; miss = clean = 0; note = `${Math.abs(e.own)} kg ${e.own > 0 ? 'more' : 'less'}, as you and the coach agreed.`; } continue; }
      if (!t || !t.row.kg) { last = e; continue; }
      const { row } = t, want = ask(row, e.day, t.load), sets = row.sets, back = want.gap > 0, was = held;
      if (back) held = want.limit;
      last = e;
      if (t.kind !== 'build' || t.load < 1) continue; // an easy week proves nothing either way
      const all = !e.volume || e.volume >= sets * row.hi * Math.min(want.kg, e.weight) * 0.94, spare = t.rir[t.rir.length - 1];
      if (back) { note = 'On from the weight you had before the break.'; if (e.weight < want.full) continue; }
      if (e.weight >= want.kg - 1.25 && e.reps >= row.hi && all) {
        level = Y.index(row); miss = 0; clean++;
        if (held !== null) { x = want.full / row.kg - 1; held = null; clean = 1; }
        const easy = (e.rpe > 0 && e.rpe <= 9 - spare) || e.reps >= row.hi + 2;
        if (e.weight >= want.kg + 2) { x = Math.min(x + 0.1, e.weight / row.kg - 1); clean = 0; note = `Last time you lifted ${Y.n1(e.weight)} kg, more than planned, so the plan moves up with you.`; }
        else if (easy && x < Y.MOST) { x += 2.5 / row.kg; clean = 0; note = `2.5 kg more: ${e.reps >= row.hi + 2 ? `you had ${e.reps - row.hi} reps to spare` : 'every set was easier than planned'}.`; }
        else if (x < 0 && clean >= 2) { x = Math.min(0, x + 2.5 / row.kg); clean = 0; note = x < -0.01 ? 'Two clean sessions: 2.5 kg closer to the plan.' : ''; }
        else note = x > 0.01 ? 'Above the plan, from what you lifted.' : x < -0.01 ? 'Below the plan for now, while you build back up.' : '';
      } else {
        const lighter = e.weight < want.kg - 1.25, did = lighter ? `${Y.n1(e.weight)} kg instead of ${Y.n1(want.kg)}` : e.reps < row.hi ? `${e.reps} of ${row.hi} reps` : 'fewer reps in the later sets';
        clean = 0; miss++;
        const now = want.full / row.kg; // the share that was asked
        if (miss >= 2 && lighter && e.reps >= row.hi) { x = e.weight / row.kg - 1; miss = 0; held = null; level = Y.index(row); note = `You chose ${Y.n1(e.weight)} kg twice, so the plan goes on from there.`; }
        else if (miss >= 2) { x = now * 0.95 - 1; miss = 0; held = null; level = Y.index(row); note = `Two sessions short of the plan (last time ${did}): 5% less, then build again.`; }
        else { x = now * (lighter ? Math.max(0.9, e.weight / want.kg) : 1) - 1; held = Math.min(was ?? Infinity, Y.index(row)); note = `Last time ${did}: the same weight again before it goes up.`; }
      }
    }
    return {
      x, last,
      /** `later`: a week that is still to come, by when the first session back is done. */
      ask: (row, day, load = 1, later = false) => {
        const w = ask(row, day, load, later);
        let why = Math.abs(w.full - row.kg) < 1.25 ? 'As planned.' : note || (w.full < row.kg ? 'Below the plan for now, while you build back up.' : 'Above the plan, from what you lifted.');
        if (load < 1) why = `${Math.round(load * 100)}% this week, to get going again.`;
        else if (w.gap && !later) why = `${last ? `${w.gap} days since you did this lift` : 'No record of this lift since the plan began'}: 10% less the first time, then on from there.`;
        else if (/same weight again/.test(note) && w.full === row.kg) why = 'As planned.';
        return { kg: w.kg, full: w.full, why };
      }
    };
  }

  static warmups(kg, warm) {
    const Y = VeloYearPlan, list = warm || (kg >= 40 ? [[Y.plate(kg * 0.45), 8], [Y.plate(kg * 0.65), 5], [Y.plate(kg * 0.85), 2]] : []);
    return list.map(([w, reps]) => ({ type: 'warmup', weight: Math.max(warm ? 0 : 20, w), reps })).filter((s) => s.weight < kg);
  }

  static muscle(name) { return typeof VeloStrengthAnalytics !== 'undefined' ? VeloStrengthAnalytics.classifyMuscle(name) : ''; }

  static mainRow(r, s, state, env) {
    const Y = VeloYearPlan, plan = state.plan, t = Y.readRow(r), rir = Y.rir(plan, s);
    let kg = null, why = 'No weight planned: pick one that leaves two reps to spare.';
    if (t.kg) {
      ({ kg, why } = Y.adjust(state, env, t.name).ask(t, s.date > env.today ? s.date : env.today, s.load || 1, Y.T.mondayOf(s.date) > Y.T.mondayOf(env.today)));
      if (kg !== t.kg) why += ` The plan said ${Y.n1(t.kg)} kg.`;
    }
    const warm = kg ? Y.warmups(kg, t.warm ? t.warm.map(([w, n]) => [kg === t.kg ? w : Y.plate(w * kg / t.kg), n]) : null) : [];
    return {
      slot: null, main: true, name: Y.canon(t.name), hevyName: t.name, muscle: Y.muscle(t.name), sets: t.sets, lo: t.lo, hi: t.hi, weight: kg, target: t.hi, rir: rir[0], why, rest: 180, plan: t.kg,
      setList: [...warm, ...Array.from({ length: t.sets }, () => ({ type: 'normal', weight: kg, reps: t.hi }))]
    };
  }

  /** The other exercises: reps go up to the top of the range, then the weight. The plan's own number starts them off. */
  static otherRow(t, sets, s, state, env) {
    const Y = VeloYearPlan, T = Y.T, plan = state.plan, from = (state.follow && state.follow.from) || plan.start, muscle = Y.muscle(t.name), rir = Y.rir(plan, s)[0];
    const log = Y.entries(t.name, env.activities, env.today).filter((e) => e.day >= T.addDays(env.today, -120) && e.reps > 0), last = log[log.length - 1];
    const base = { slot: null, name: Y.canon(t.name), hevyName: t.name, muscle, sets, lo: t.lo, hi: t.hi, rir, rest: t.hi >= 12 ? 75 : 90, plan: t.kg };
    const step = t.kg && t.kg % 2.5 && !(t.kg % 2) ? 2 : 2.5;
    if (!last || last.day < from) {
      if (t.kg) return { ...base, weight: t.kg, target: t.lo, why: 'The weight your plan starts with.' };
      if (!last || !last.weight) return { ...base, weight: null, target: t.lo, why: 'No weight planned: pick one that leaves two reps to spare.' };
    }
    if (!last.weight) return { ...base, weight: t.kg, target: Math.min(t.hi, last.reps + 1), why: `Last time ${last.reps} reps.` };
    const began = Y.blockStart(plan, s.id.slice(0, 10));
    if (t.kg && !s.load && last.day < began) { // a new block has its own reps and weight; the last sets say whether that weight fits
      const can = T.e1rm(last.weight, last.reps) / (1 + (t.lo + rir) / 30), fits = can >= t.kg * 0.92 && can <= t.kg * 1.15, kg = fits ? t.kg : Math.max(step, Math.floor(can / step) * step);
      return { ...base, weight: kg, target: t.lo, why: kg === t.kg ? 'The weight your plan starts this block with.' : `From your last ${last.reps} reps at ${Y.n1(last.weight)} kg. The plan starts this block with ${Y.n1(t.kg)} kg.` };
    }
    const w = last.weight, away = T.diff(last.day, env.today), full = !last.volume || last.volume >= last.sets * t.hi * w * 0.94;
    if (s.load) return { ...base, weight: Math.max(step, Math.round(w * s.load / step) * step), target: t.lo, why: `${Math.round(s.load * 100)}% this week, to get going again.` };
    if (away >= 21) return { ...base, weight: Math.max(step, Math.floor(w * 0.9 / step) * step), target: t.lo, why: `${away} days since you did this one: 10% less today.` };
    if (last.reps >= t.hi && full && !(last.rpe >= 9.5)) return { ...base, weight: w + step, target: t.lo, why: `Every set reached ${t.hi} reps at ${Y.n1(w)} kg: add ${step} kg.` };
    if (last.reps < t.lo) return { ...base, weight: Math.max(step, w - step), target: t.lo, why: `Last time ${last.reps} reps at ${Y.n1(w)} kg: a little lighter, back to ${t.lo}.` };
    return { ...base, weight: w, target: Math.min(t.hi, last.reps + 1), why: `Last time ${last.reps} reps at ${Y.n1(w)} kg: aim for ${Math.min(t.hi, last.reps + 1)}.` };
  }

  /** The exercises of a planned lifting session with today's weights: rows in the shape of VeloTraining.prescribe(). */
  static liftRows(s, state, env) {
    const Y = VeloYearPlan, l = state.plan.lifts[s.lift], main = (s.main || []).map((r) => Y.mainRow(r, s, state, env));
    return [...main, ...((l && l.rows) || []).filter((t) => !main.some((m) => Y.same(m.name, t.name))).map((t) => Y.otherRow(t, s.sets || t.sets, s, state, env))];
  }

  // --------------------------------------------- rides and runs, from the log ---
  static longest(activities, sport, today, days, of) { const T = VeloYearPlan.T; return Math.max(0, ...activities.filter((a) => a.sport === sport && a.day <= today && T.diff(a.day, today) <= days).map(of)); }

  /** The furthest a run may go now: 10% beyond the longest one of the last 30 days, and 3 km after three weeks off. */
  static runLimit(state, env) {
    const Y = VeloYearPlan, T = Y.T, runs = env.activities.filter((a) => a.sport === 'run' && a.km > 0 && a.day <= env.today).sort((a, b) => b.day.localeCompare(a.day));
    const pain = Object.keys(state.log).filter((d) => d <= env.today && T.diff(d, env.today) <= 14 && state.log[d] && state.log[d].issue === 'pain').sort().pop();
    if (pain && !runs.some((r) => r.day > pain)) return { km: 3, why: 'You reported pain, so running starts again at 3 km.' };
    if (!runs.length || T.diff(runs[0].day, env.today) > 21) return { km: 3, why: runs.length ? 'Three weeks without a run: start again at 3 km.' : 'No run recorded yet: start at 3 km.' };
    const longest = (days) => Y.longest(env.activities, 'run', env.today, days, (a) => Y.num(a.km)), far = longest(30), before = Math.min(far + 0.5, longest(120)), km = Math.max(3, Math.round(far * 1.1 * 10 + 1e-6) / 10);
    if (before > km) return { km: Math.round(before * 10) / 10, why: `Back up by half a kilometre a run, from ${Y.n1(far)} km.` };
    return { km, why: `At most 10% further than your longest run of the last 30 days (${Y.n1(far)} km).` };
  }

  /** The longest a long ride may be now, from the rides of the last four weeks. Null: nothing to go by yet. */
  static longLimit(state, env) {
    const Y = VeloYearPlan, T = Y.T, far = Y.longest(env.activities, 'ride', env.today, 28, (a) => Y.num(a.min));
    if (far >= 20) return { min: Math.max(60, Y.r5(Math.max(far * 1.3, far + 30))), why: `Your longest ride of the last four weeks was ${Y.hm(Math.round(far))}, so this one grows from there.` };
    return T.diff((state.follow && state.follow.from) || state.plan.start, env.today) >= 21 ? { min: 90, why: 'No longer ride in the last four weeks: start again at 90 minutes.' } : null;
  }

  /**
   * The last two hard rides both fell short: { why }, else null. The ride after two short ones was asked with a block
   * less, so it is held against that: finishing the shorter one brings the full one back.
   */
  static keyShort(state, env) {
    const Y = VeloYearPlan, T = Y.T, monday = T.mondayOf(env.today);
    let short = 0, last = null;
    for (let n = 8; n >= 0; n--) {
      const m = T.addDays(monday, -7 * n);
      if (!state.weeks[m]) continue;
      for (const s of T.viewWeek(state, m, env, { raw: true }).sessions.filter((x) => x.role === 'key' && x.status === 'done').sort((a, b) => a.doneOn.localeCompare(b.doneOn))) {
        const a = env.activities.find((x) => x.id === s.activity);
        if (!a) continue;
        if (last && T.diff(last, s.doneOn) > 28) short = 0;
        const plan = Y.load(Y.intervals(short >= 2 && !s.own ? Y.lessRide(s.ride) : s.ride));
        short = a.min < plan.min * 0.8 || (a.ifac > 0 && a.ifac < plan.ifac - 0.07) ? short + 1 : 0;
        last = s.doneOn;
      }
    }
    return short >= 2 && T.diff(last, env.today) <= 28 ? { why: 'Your last two interval rides were cut short or below the planned power: one block less until you finish one.' } : null;
  }

  /** One block (or a few repeats) less of an interval ride. */
  static lessRide(spec) {
    const r = VeloYearPlan.ride(spec);
    if (!r || r.kind === 'ez' || r.kind === 'test') return spec;
    if (r.kind === 'mb') return r.len > 6 ? `mb ${r.n} ${Math.max(6, r.len - 3)}` : spec;
    return r.n > 2 ? `${r.kind} ${r.n - 1} ${r.len}` : `${r.kind} ${r.n} ${Math.max(4, Math.round(r.len * 0.75))}`;
  }

  /** A session with another ride, run or length: title, minutes and intensity follow. */
  static withRide(s, spec) {
    const Y = VeloYearPlan, r = Y.ride(spec), was = Y.ride(s.ride), own = s.sport === 'ride' && was && s.title !== was.title;
    const role = r.kind === 'test' ? 'test' : r.hard ? 'key' : s.role === 'long' ? 'long' : s.role === 'key' || s.role === 'test' || s.sport !== 'ride' ? 'easy' : s.role;
    const { km, lift, main, sets, load, event, power, ...rest } = s;
    return { ...rest, ...(event ? { event, power } : {}), role, sport: 'ride', kind: role === 'long' || event ? 'long' : r.hard ? 'key' : 'easy', focus: role === 'long' || event ? 'long' : r.focus, ride: r.spec, min: r.min, hard: r.hard, heavyLegs: false, title: event || (own && role === s.role) ? s.title : role === 'long' ? 'Long ride' : r.title };
  }
  static withRun(plan, s, km) { const Y = VeloYearPlan, d = Math.round(km * 10) / 10; return { ...s, km: d, min: Y.runMin(plan, d), title: /^Easy run [\d.]+ km$/.test(s.title) ? `Easy run ${Y.n1(d)} km` : s.title }; }
  /** The Monday the block of a week began. */
  static blockStart(plan, monday) {
    let i = plan.weeks.findIndex((w) => w.start === monday);
    while (i > 0 && plan.weeks[i - 1].block === plan.weeks[i].block) i--;
    return i < 0 ? plan.start : plan.weeks[i].start;
  }
  static easyRide(spec, min) { const r = VeloYearPlan.ride(spec), t = r && r.tempo && min >= 120 ? ` t${r.tempo}` : ''; return `ez ${min}${t}`; }

  /**
   * An open session of this week as it is right now. `was` holds what the plan said and `coach` why it is different;
   * neither is there when the plan stands. What the rider chose themselves (`own`) and events are left alone.
   * `short`: the answer of keyShort() when the caller knows it already (js/velo-plan-track.js looks ahead with it).
   */
  static dose(s, state, env, { short } = {}) {
    const Y = VeloYearPlan, plan = state.plan;
    if (!s.year || s.own || s.event) return s;
    const change = (next, coach) => ({ ...next, coach, was: { title: s.title, min: s.min, ...(s.ride ? { ride: s.ride } : {}), ...(s.km ? { km: s.km } : {}) } });
    if (s.sport === 'run') {
      const lim = Y.runLimit(state, env);
      if (s.km > lim.km + 0.05) return change(Y.withRun(plan, s, lim.km), lim.why);
      const rated = env.activities.filter((a) => a.sport === 'run' && a.km > 0 && a.day <= env.today && a.day >= plan.start).sort((a, b) => b.day.localeCompare(a.day)).slice(0, 2);
      const far = Math.max(...plan.weeks.flatMap((w) => w.s.map((x) => Y.num(x.run)))), up = Math.min(far, lim.km, s.km + 0.5), w = plan.byWeek.get(s.id.slice(0, 10));
      if (w && w.kind === 'build' && rated.length === 2 && rated.every((r) => r.km >= s.km - 0.05 && Y.num(state.rpe[r.id]) > 0 && state.rpe[r.id] <= 4) && up >= s.km + 0.2) return change(Y.withRun(plan, s, up), 'Your last two runs were this long and felt easy, so you go a little further.');
      return s;
    }
    if (s.sport !== 'ride') return s;
    if (s.role === 'long') {
      const lim = Y.longLimit(state, env);
      return lim && s.min > lim.min + 10 ? change(Y.withRide(s, Y.easyRide(s.ride, lim.min)), lim.why) : s;
    }
    if (s.role === 'key') {
      const cut = short === undefined ? Y.keyShort(state, env) : short, less = cut && Y.lessRide(s.ride);
      return less && less !== s.ride ? change(Y.withRide(s, less), cut.why) : s;
    }
    return s;
  }

  // ------------------------------------------------------ changes to a week ---
  /** A gentle first week back: about 60% of the time and 90% of the weights, and nothing hard on the bike. */
  static gentle(plan, sessions) {
    const Y = VeloYearPlan;
    return sessions.filter((s) => s.role !== 'run2').map((s) => {
      if (s.event) return s;
      if (s.sport === 'lift') return { ...s, load: 0.9, sets: 2, main: s.main.map((r) => [r[0], 2, r[2], r[3]]), min: Math.round(s.min * 0.6 / 5) * 5 };
      if (s.sport === 'run') return Y.withRun(plan, s, Math.max(3, s.km * 0.6));
      return Y.withRide(s, `ez ${Math.max(30, Y.r5(s.min * 0.6))}`);
    });
  }

  /** An easier week made from a building one: about a third less, two sets of everything, shorter intervals. */
  static easier(plan, sessions) {
    const Y = VeloYearPlan;
    return sessions.map((s) => {
      if (s.event || s.role === 'test') return s;
      if (s.sport === 'lift') return { ...s, sets: 2, main: s.main.map((r) => [r[0], Math.min(2, r[1]), r[2], r[3] ? Y.plate(r[3] * 0.92) : r[3]]), min: Math.min(s.min, 45) };
      if (s.sport === 'run') return Y.withRun(plan, s, Math.max(3, s.km * 0.8));
      if (s.role === 'key') { const r = Y.ride(s.ride); return Y.withRide(s, r.kind === 'mb' ? `mb 2 ${Math.min(r.len, 9)}` : `${r.kind} 2 ${Math.min(r.len, 12)}`); }
      return Y.withRide(s, `ez ${Math.max(45, Y.r5(s.min * 0.65))}`);
    });
  }

  /** The sessions of a week under another name: 'plan' as written, 'repeat' another week's, 'easy' or 'gentle'. */
  static reshape(state, monday, as, of = null) {
    const Y = VeloYearPlan, T = Y.T, plan = state.plan, base = Y.sessions(plan, monday);
    if (as === 'easy') return Y.easier(plan, base);
    if (as === 'gentle') return Y.gentle(plan, base);
    if (as === 'repeat' && of) {
      const keep = base.filter((s) => s.event || s.role === 'test'), days = new Set(keep.map((s) => s.date));
      return [...keep, ...Y.sessions(plan, of).filter((s) => !s.event && s.role !== 'test' && !s.flag).map((s) => ({ ...s, id: s.id.replace(of, monday), date: T.addDays(monday, T.diff(of, s.date)) })).filter((s) => !days.has(s.date))].sort((a, b) => a.date.localeCompare(b.date));
    }
    return base;
  }

  /** How a finished week went: { done, total, full: at least the three sessions that matter most }. */
  static tally(state, monday, env) {
    const Y = VeloYearPlan, T = Y.T, list = T.viewWeek(state, monday, env, { raw: true }).sessions.filter((s) => s.year), done = list.filter((s) => s.status === 'done').length;
    return { done, total: list.length, list, share: list.length ? done / list.length : 1 };
  }

  /** The plan's own suggestions for this week, in the shape of VeloTraining.suggestions(). */
  static suggestions(state, env, week) {
    const Y = VeloYearPlan, T = Y.T, plan = state.plan, out = [], monday = week.monday, w = plan.byWeek.get(monday), saved = state.weeks[monday];
    if (!w) return out;
    const nice = (d) => T.DAY_NAMES[T.dow(d)], ill = (state.log[env.today] || {}).issue === 'ill';
    const near = env.activities.filter((a) => T.real(a) && a.day >= T.addDays(env.today, -3) && a.day <= env.today).map(T.asFixed);
    const open = week.sessions.filter((s) => s.status === 'planned');
    const fits = (m, date, without) => T.costWith({ ...m, date }, date, [...near, ...open.filter((s) => s.id !== without && s.id !== m.id)]) < 40;

    // A week or more without training: go back in gently, or do the last full week again.
    const follows = (state.follow && state.follow.from) || plan.start, past = (n) => { const m = T.addDays(monday, -7 * n); return m >= T.mondayOf(follows) && plan.byWeek.has(m) && T.addDays(m, 3) >= follows ? { monday: m, ...Y.tally(state, m, env) } : null; };
    const one = past(1), two = past(2), missed = (x) => !!x && x.total >= 3 && x.done <= 1;
    if (saved && !saved.as && w.kind === 'build' && !open.some((s) => s.event)) {
      if (missed(one) && missed(two)) out.push({ key: `gentle_${monday}`, type: 'week', title: 'Start again gently this week', reason: 'Two weeks with hardly any training: about 60% of the time and 90% of the weights now, then back to the plan.', week: { monday, as: 'gentle' }, evidence: [] });
      else if (missed(one)) {
        const full = [2, 3, 4].map(past).find((x) => x && x.share >= 0.6 && (plan.byWeek.get(x.monday) || {}).kind === 'build');
        if (full) out.push({ key: `repeat_${monday}`, type: 'week', title: `Repeat week ${plan.byWeek.get(full.monday).n} this week`, reason: `Last week fell away, so do your last full week again. After it the plan goes on as written, so your events stay on their dates.`, week: { monday, as: 'repeat', of: full.monday }, evidence: [] });
      }
    }

    if (!ill) for (const m of week.sessions.filter((s) => s.status === 'missed' && s.year)) {
      const rank = Y.rank(plan, m), key = `missed_${m.id}_${m.date}`;
      if (rank > plan.priority.indexOf('key')) continue; // nothing to make up: the plan goes on
      const free = Array.from({ length: T.diff(env.today, week.end) + 1 }, (_, i) => T.addDays(env.today, i)).filter((d) => !week.sessions.some((s) => (s.doneOn || s.date) === d && s.status !== 'skipped' && s.id !== m.id) && !week.extra.some((a) => a.day === d));
      const day = free.find((d) => fits(m, d, null));
      if (day) { out.push({ key, type: 'move', title: `Do the missed ${Y.lower(m.title)} on ${nice(day)}`, reason: 'That day is still free and leaves enough recovery around it.', changes: [{ id: m.id, date: day }], evidence: ['spacing'] }); continue; }
      const swap = open.filter((s) => s.year && Y.rank(plan, s) > rank && !s.event).sort((a, b) => Y.rank(plan, b) - Y.rank(plan, a)).find((s) => fits(m, s.date, s.id));
      if (swap) out.push({ key, type: 'move', title: `Do the missed ${Y.lower(m.title)} on ${nice(swap.date)}, instead of the ${Y.lower(swap.title)}`, reason: `On a busy week your plan puts the ${Y.ROLES[m.role]} before the ${Y.ROLES[swap.role]}.`, changes: [{ id: m.id, date: swap.date }, { id: swap.id, skipped: true }], evidence: ['spacing'] });
      else if (m.role === 'test') {
        const next = T.addDays(monday, 7), to = Y.sessions(plan, next).find((s) => s.role === 'key');
        if (to) out.push({ key, type: 'move', title: `Do the missed FTP test on ${nice(to.date)} next week`, reason: `It takes the place of the ${Y.lower(to.title)}. Your watts stay as they are until then.`, changes: [{ monday: next, id: to.id, ride: 'test', flag: m.flag || 'FTP test' }], evidence: [] });
      }
    }

    // Pain: a week of riding instead of running.
    const pain = Object.keys(state.log).some((d) => d <= env.today && T.diff(d, env.today) <= 3 && state.log[d] && state.log[d].issue === 'pain');
    if (pain) for (const r of open.filter((s) => s.year && s.sport === 'run' && s.date > env.today)) out.push({ key: `ride_for_${r.id}`, type: 'swap', title: `Ride on ${nice(r.date)} instead of running`, reason: 'If running hurts, ride for a week. Then start again at 3 km.', changes: [{ id: r.id, ride: 'ez 45' }], evidence: ['run'] });
    return out;
  }
  static lower(t) { return /^(FTP|VO2|Lift [A-C]\b|\d)/.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1); }

  /**
   * One checked change to a planned session: a new day, left out, deleted, another ride or run, or its weights. Returns the
   * changed session. `own` marks it as the rider's choice, which dose() leaves alone.
   */
  static patch(plan, s, c) {
    const Y = VeloYearPlan;
    let next = { ...s };
    if (c.ride) next = { ...Y.withRide(s, c.ride), own: true };
    if (c.km) next = { ...Y.withRun(plan, s, c.km), own: true };
    if (c.load) next.load = c.load;
    if (c.sets && s.sport === 'lift') { next.sets = c.sets; next.main = (s.main || []).map((r) => [r[0], c.sets, ...r.slice(2)]); }
    if (c.date) { next.date = c.date; next.moved = true; }
    if (c.flag) next.flag = c.flag;
    if (c.skipped !== undefined) next.skipped = c.skipped;
    if (c.removed !== undefined) next.removed = c.removed;
    return next;
  }

  // ------------------------------------------------------------ plan and you ---
  /** The rider next to the plan today: FTP, main lifts, longest ride and run. */
  static standing(state, env) {
    const Y = VeloYearPlan, T = Y.T, plan = state.plan, out = [], today = env.today, monday = T.mondayOf(today), when = (d) => new Date(T.ms(d)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
    const next = plan.targets.find((t) => t.day >= today) || plan.targets[plan.targets.length - 1];
    if (env.ftp > 0 && next) out.push({ key: 'ftp', sport: 'ride', label: 'FTP', now: Math.round(env.ftp), unit: 'W', plan: `${next.ftp[0]}–${next.ftp[1]} W by ${when(next.day)}`, state: env.ftp >= next.ftp[0] ? 'good' : env.ftp < next.ftp[0] - 10 ? 'behind' : 'on' });
    const names = [...new Set(plan.weeks.filter((w) => w.start >= T.addDays(monday, -56) && w.start <= T.addDays(monday, 56)).flatMap((w) => w.s.flatMap((s) => (s.main || []).map((r) => r[0]))))].slice(0, 4);
    for (const name of names) {
      const a = Y.adjust(state, env, name), t = [0, 1, 2, 3].map((n) => Y.mainTarget(state, name, T.addDays(monday < plan.start ? T.mondayOf(plan.start) : monday, 7 * n + 3))).find(Boolean);
      if (!t || !t.row.kg) continue;
      const w = a.ask(t.row, today).full;
      out.push({ key: `lift_${name}`, sport: 'lift', label: Y.canon(name).replace(/\s*\([^)]*\)$/, ''), now: a.last ? w : '–', unit: a.last ? 'kg' : '', plan: `${Y.n1(t.row.kg)} kg planned`, state: !a.last ? 'on' : w > t.row.kg ? 'good' : w < t.row.kg ? 'behind' : 'on', started: !!a.last });
    }
    const long = Math.round(Y.longest(env.activities, 'ride', today, 42, (a) => Y.num(a.min))), ahead = Y.ridge(plan).filter((w) => w.monday >= monday && w.monday <= T.addDays(monday, 28));
    if (ahead.length) { const max = Math.max(...ahead.map((w) => w.long)); out.push({ key: 'long', sport: 'ride', label: 'Longest ride', now: long ? Y.hm(long) : '–', unit: '', plan: `${Y.hm(max)} within four weeks`, state: long >= max ? 'good' : 'on' }); }
    const run = Y.longest(env.activities, 'run', today, 30, (a) => Y.num(a.km)), far = Math.max(0, ...plan.weeks.filter((w) => w.start >= monday && w.start <= T.addDays(monday, 28)).flatMap((w) => w.s.map((s) => Y.num(s.run))));
    if (far) out.push({ key: 'run', sport: 'run', label: 'Longest run', now: run ? Y.n1(run) : '–', unit: run ? 'km' : '', plan: `${Y.n1(far)} km within four weeks`, state: run >= far ? 'good' : 'on' });
    return out;
  }

  /** What was planned and done in one week, a line per session, for the review and the AI. */
  static facts(state, env, monday) {
    const Y = VeloYearPlan, T = Y.T, view = T.viewWeek(state, monday, env, { raw: true }), out = [];
    for (const s of view.sessions) {
      const a = s.activity && env.activities.find((x) => x.id === s.activity), day = T.DAY_NAMES[T.dow(s.doneOn || s.date)];
      let text = `${day} ${s.title} (planned ${s.min} min${s.ride ? `, ${s.ride}` : ''})`;
      if (!a) text += `: ${s.status}`;
      else if (a.sport === 'lift') text += `: done, ${Math.round(a.min)} min; ${(s.main || []).map((r) => { const e = (a.lifts || []).find((x) => Y.same(x.title, r[0])); return `${r[0]} planned ${r[1]}x${[].concat(r[2]).pop()} at ${r[3]} kg, ${e ? `did ${e.sets} sets, best ${Y.n1(e.bestSetWeightKg || e.bestWeightKg)} kg x ${e.bestReps}${e.avgRpe ? `, RPE ${e.avgRpe}` : ''}` : 'not done'}`; }).join('; ')}`;
      else if (a.sport === 'ride') { const p = s.ride && s.ride !== 'test' ? Y.load(Y.intervals(s.ride, { power: s.power })) : null; text += `: done, ${Math.round(a.min)} min${a.ifac ? `, intensity ${a.ifac.toFixed(2)}${p ? ` (planned ${p.ifac.toFixed(2)})` : ''}` : ''}${a.watts ? `, ${Math.round(a.watts)} W` : ''}${a.avgHr ? `, ${Math.round(a.avgHr)} bpm` : ''}`; }
      else text += `: done, ${a.km ? `${Y.n1(a.km)} km in ` : ''}${Math.round(a.min)} min${a.avgHr ? `, ${Math.round(a.avgHr)} bpm` : ''}${state.rpe[a.id] ? `, felt ${state.rpe[a.id]}/10` : ''}`;
      out.push(text);
    }
    for (const a of view.extra) out.push(`${T.DAY_NAMES[T.dow(a.day)]} unplanned ${a.sport} "${Y.text(a.title, 40)}", ${Math.round(a.min)} min`);
    return out;
  }

  /**
   * The coach's look at the plan without an AI: how last week went, and everything the rules changed for this one.
   * { last: { n, done, total } | null, points: [{ tone: 'good'|'watch'|'info', text }], changes: [{ id, title, was, why }] }.
   */
  static review(state, env) {
    const Y = VeloYearPlan, T = Y.T, plan = state.plan, monday = T.mondayOf(env.today), points = [], before = T.addDays(monday, -7), follows = (state.follow && state.follow.from) || plan.start;
    const w = plan.byWeek.get(before) && T.addDays(before, 6) >= follows ? { n: plan.byWeek.get(before).n, ...Y.tally(state, before, env) } : null;
    const week = T.viewWeek(state, monday, env), changes = week.sessions.filter((s) => s.coach).map((s) => ({ id: s.id, sport: s.sport, title: s.title, min: s.min, was: s.was, why: s.coach }));
    if (w && w.total) {
      const lost = w.list.filter((s) => s.status === 'missed');
      points.push({ tone: w.share >= 0.75 ? 'good' : w.share >= 0.5 ? 'info' : 'watch', text: `${w.done} of ${w.total} sessions done${lost.length && w.done ? `. Missed: ${lost.map((s) => Y.lower(s.title)).join(', ')}. Nothing to make up` : ''}.` });
    }
    // The same important session missed again and again is worth a word: the plan has an order for that.
    const past = [1, 2, 3, 4].map((n) => T.addDays(monday, -7 * n)).filter((m) => plan.byWeek.has(m) && m >= follows).flatMap((m) => T.viewWeek(state, m, env, { raw: true }).sessions.filter((s) => s.year));
    for (const role of plan.priority.slice(0, 6)) {
      const mine = past.filter((s) => s.role === role && role !== 'event' && role !== 'test'), lost = mine.filter((s) => s.status === 'missed').length;
      if (mine.length >= 3 && lost >= 3 && w && w.done >= 2) { points.push({ tone: 'watch', text: `The ${Y.ROLES[role]} was missed in ${lost} of the last ${mine.length} weeks.${plan.priority.indexOf(role) <= plan.priority.indexOf('key') ? ' Your plan puts it among the three that matter most, so give it a day that works and leave out something smaller.' : ''}` }); break; }
    }
    const upNext = [...week.sessions, ...T.sessionsOf(state, T.addDays(monday, 7))].filter((s) => s.sport === 'lift' && !s.removed && !s.skipped && (!s.status || s.status === 'planned')), seen = new Set();
    for (const s of upNext) for (const r of s.main || []) {
      if (seen.has(r[0]) || !r[3]) continue;
      seen.add(r[0]);
      const row = Y.mainRow(r, s, state, env), name = Y.canon(r[0]).replace(/\s*\([^)]*\)$/, '');
      if (row.weight !== row.plan) { points.push({ tone: row.weight > row.plan ? 'good' : 'watch', text: `${name}: ${Y.n1(row.weight)} kg next, the plan said ${Y.n1(row.plan)}. ${row.why.replace(/ The plan said [\d.]+ kg\.$/, '')}` }); }
    }
    const test = (env.ftpHistory || []).filter((h) => h.day >= T.addDays(env.today, -10) && h.day <= env.today && h.day >= plan.start).sort((a, b) => a.day.localeCompare(b.day)).pop(), goal = plan.targets.filter((t) => T.diff(t.day, env.today) >= -14 && T.diff(t.day, env.today) <= 14)[0];
    if (test && goal) points.push(test.ftp >= goal.ftp[0] ? { tone: 'good', text: `Your FTP is ${Math.round(test.ftp)} W, on the plan's ${goal.ftp[0]}–${goal.ftp[1]} W. Every ride now uses it.` }
      : test.ftp <= goal.ftp[0] - 10 ? { tone: 'watch', text: `Your FTP is ${Math.round(test.ftp)} W, ${Math.round(goal.ftp[0] - test.ftp)} W under the plan. Look first at missed sessions and sleep; the training only changes if both were fine.` }
        : { tone: 'info', text: `Your FTP is ${Math.round(test.ftp)} W, close to the plan's ${goal.ftp[0]}–${goal.ftp[1]} W. Every ride now uses it.` });
    return { last: w && w.total ? { monday: before, n: w.n, done: w.done, total: w.total } : null, points, changes };
  }

  /** The plan for the AI: where it stands, what is ahead and how the rider compares with it. */
  static brief(state, env) {
    const Y = VeloYearPlan, T = Y.T, plan = state.plan, monday = T.mondayOf(env.today), i = Y.weekInfo(plan, monday);
    const flags = Y.flags(state).filter((m) => m.date >= env.today).slice(0, 6), day = (s) => `${T.DAY_NAMES[T.dow(s.date)]} ${s.title}${s.sport === 'lift' && s.main ? ` (${s.main.map((r) => `${r[0]} ${r[1]}x${[].concat(r[2]).pop()}${r[3] ? ` at ${r[3]} kg` : ''}`).join(', ')})` : ` ${s.min} min`}`;
    const next = T.addDays(monday, 7), nextWeek = plan.byWeek.has(next) ? (state.weeks[next] ? state.weeks[next].sessions.filter((s) => !s.skipped && !s.removed) : Y.sessions(plan, next)) : [];
    return [
      `THE RIDER'S OWN DATED PLAN "${plan.title}" (${plan.start} to ${plan.end}) decides the sessions: ${i.before ? `it starts on ${plan.start}` : i.over ? 'it is finished' : `${i.index ? `week ${i.index} of ${i.total}` : 'the first days, before week 1'}, block "${i.block}"${i.light ? ', an easier week' : ''}`}.${plan.about ? ` ${plan.about}` : ''}`,
      nextWeek.length ? `- next week: ${nextWeek.map(day).join('; ')}.` : '',
      flags.length ? `- ahead: ${flags.map((m) => `${m.date} ${m.title}`).join('; ')}.` : '',
      `- plan and rider: ${Y.standing(state, env).map((x) => `${x.label} ${x.now}${x.unit ? ` ${x.unit}` : ''} (plan: ${x.plan})`).join('; ') || 'nothing to compare yet'}.`,
      `- order on a busy week: ${plan.priority.filter((r) => Y.once(plan, 'roles', () => new Set(plan.weeks.flatMap((w) => Y.sessions(plan, w.start).map((s) => s.role)))).has(r)).map((r) => Y.ROLES[r]).join(', ')}.`
    ].filter(Boolean).join('\n');
  }
}

if (typeof window !== 'undefined') window.VeloYearPlan = VeloYearPlan;
if (typeof module !== 'undefined' && module.exports) module.exports = VeloYearPlan;
