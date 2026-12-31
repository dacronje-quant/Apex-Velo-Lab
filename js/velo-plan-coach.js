/**
 * APEX VELO // LAB - the coach that keeps the rider's own dated plan (js/velo-year-plan.js) up to date. Pure logic:
 * no DOM, storage or network.
 *
 * The rules in js/velo-year-plan.js already set weights, runs and long rides from what was done. This file is for what
 * rules cannot know: the rider's own words ("I am away next week") and the story of the last weeks. buildPrompt() asks
 * the AI for a short review and a few changes as JSON; read() checks every one of them (the session exists and is open,
 * the ride is one the app can build, the load fits the last weeks, recovery days stay) before the rider sees it. New
 * sessions, and sessions the rider left out before, come in only when the rider asks for them.
 * Nothing changes until they accept. offline() is the same review without an AI key.
 */
class VeloPlanCoach {
  static MAX_CHANGES = 8;
  static WEEKS_AHEAD = 4;
  static WEEKS_BACK = 6;
  static MAX_DONE = 60;
  static get T() { return typeof VeloTraining !== 'undefined' ? VeloTraining : require('./velo-training.js'); }
  static get Y() { return VeloPlanCoach.T.Year; }
  static get S() { return typeof VeloStrengthAnalytics !== 'undefined' ? VeloStrengthAnalytics : require('./velo-strength-ana.js'); }
  static day(d) { const T = VeloPlanCoach.T; return `${T.DAY_NAMES[T.dow(d)]} ${new Date(T.ms(d)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}`; }

  /** This week and the next ones of the plan, as they stand, without what the rider deleted: [{ monday, n, kind, sessions, all }]. `all` also has what is not of the plan. */
  static ahead(state, env, count = VeloPlanCoach.WEEKS_AHEAD) {
    const { T, Y } = VeloPlanCoach, plan = T.year(state), monday = T.mondayOf(env.today);
    if (!plan) return [];
    return plan.weeks.filter((w) => w.start >= monday).slice(0, count).map((w) => {
      const all = w.start === monday ? T.viewWeek(state, monday, env).sessions : T.sessionsOf(state, w.start).filter((s) => !s.removed).map((s) => ({ ...s, status: s.skipped ? 'skipped' : 'planned' }));
      return { monday: w.start, n: w.n, kind: w.kind, block: w.block === null ? '' : plan.blocks[w.block].name, sessions: all.filter((s) => s.year), all };
    });
  }

  /** The days of a week on which nothing is planned or done, from today and the start of the plan on. */
  static freeDays(w, state, env) {
    const { T } = VeloPlanCoach, plan = T.year(state), from = [env.today, T.planFrom(state, plan)].sort().pop();
    return Array.from({ length: 7 }, (_, i) => T.addDays(w.monday, i)).filter((d) => d >= from && d <= plan.end && !w.all.some((s) => s.status !== 'skipped' && s.status !== 'missed' && (s.doneOn || s.date) === d));
  }

  /** One recorded activity of any sport with its own numbers; a gym session with every set. */
  static didText(a) {
    const { T, Y, S } = VeloPlanCoach, pace = a.km > 0 && a.min > 0 ? a.min / a.km : 0, sec = Math.round(pace * 60);
    const more = a.sport === 'lift' ? [(a.lifts || []).map((e) => `${Y.text(e.rawTitle || e.title, 60)} ${S.setsText(e)}`).join('; ')]
      : [a.km > 0 ? `${Y.n1(a.km)} km` : '', a.sport === 'run' && pace ? `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')} min/km` : '', a.tss ? `TSS ${Math.round(a.tss)}` : '', a.ifac ? `intensity ${a.ifac.toFixed(2)}` : '', a.watts ? `${Math.round(a.watts)} W` : ''];
    return `- ${a.day} ${T.DAY_NAMES[T.dow(a.day)]} | ${{ lift: 'gym', other: 'other sport' }[a.sport] || a.sport} | ${Y.text(a.title, 50)} | ${Math.round(a.min)} min${[...more, a.avgHr ? `${Math.round(a.avgHr)} bpm` : ''].filter(Boolean).map((x) => ` | ${x}`).join('')}`;
  }
  static did(env) {
    const P = VeloPlanCoach, { T } = P, from = T.addDays(env.today, -7 * P.WEEKS_BACK);
    return env.activities.filter((a) => a.day >= from && a.day <= env.today).sort((a, b) => b.day.localeCompare(a.day)).slice(0, P.MAX_DONE).map(P.didText);
  }

  static sessionText(s, state, env) {
    const { T, Y } = VeloPlanCoach, what = s.sport === 'lift' ? Y.liftRows(s, state, env).filter((r) => r.main).map((r) => `${r.hevyName} ${r.sets}x${r.hi}${r.weight ? ` at ${r.weight} kg` : ''}`).join(', ') : s.sport === 'run' ? `${s.km} km` : s.ride;
    return `- id ${s.id} | ${T.DAY_NAMES[T.dow(s.date)]} ${s.date} | ${s.title} | ${s.min} min | ${what || 'exercises as in the plan'}${s.flag ? ` | ${s.flag}${s.event || s.role === 'test' ? ', fixed' : ''}` : ''}${s.status !== 'planned' ? ` | ${s.status}` : ''}${s.coach ? ` | already changed by the app: ${s.coach}` : ''}`;
  }

  /** ctx: { state, env, words: what the rider typed, earlier: the chat so far }. */
  static buildPrompt(ctx) {
    const { T, Y } = VeloPlanCoach, { state, env } = ctx, plan = T.year(state), monday = T.mondayOf(env.today), log = state.log[env.today] || {};
    const past = [3, 2, 1].map((n) => T.addDays(monday, -7 * n)).filter((m) => plan.byWeek.has(m) && T.addDays(m, 6) >= state.follow.from), F = T.fatigue(env.activities, env.today), review = Y.review(state, env);
    const block = (title, body) => (body ? `${title}\n${body}\n` : ''), checkins = Object.keys(state.log).filter((d) => T.diff(d, env.today) >= 0 && T.diff(d, env.today) <= 14).sort().map((d) => { const l = state.log[d]; return `${d}: ${[l.feel ? `feeling ${l.feel}/5` : '', l.legs ? `leg soreness ${l.legs}/5` : '', l.issue ? `reported ${l.issue === 'ill' ? 'illness' : 'pain'}` : '', l.weight ? `${l.weight} kg` : ''].filter(Boolean).join(', ')}`; }).filter((x) => !/: $/.test(x));
    return [
      'TASK: you are this person\'s coach for lifting, riding and running. They follow a dated plan of their own. Look at what they did, then keep the plan or change the coming weeks. The app shows your changes to them; each one is only made when they accept it.',
      `TODAY: ${env.today} (${T.DAY_NAMES[T.dow(env.today)]}).`,
      block('WHAT THEY SAY (their own words, this comes first)', ctx.words || 'Nothing typed: do the weekly review.'),
      block('EARLIER IN THIS CHAT (context)', ctx.earlier),
      T.brief(state, env), '',
      block('PLANNED AND DONE, WEEK BY WEEK', past.map((m) => `${plan.byWeek.get(m).n ? `Week ${plan.byWeek.get(m).n}` : 'First days'} (from ${m}, ${plan.byWeek.get(m).kind}):\n${Y.facts(state, env, m).map((x) => `  - ${x}`).join('\n') || '  - nothing'}`).concat(plan.byWeek.has(monday) ? [`This week so far:\n${Y.facts(state, env, monday).map((x) => `  - ${x}`).join('\n') || '  - nothing yet'}`] : []).join('\n')),
      block(`EVERYTHING THEY RECORDED IN THE LAST ${VeloPlanCoach.WEEKS_BACK} WEEKS, ALL SPORTS, NEWEST FIRST (gym sessions with every set)`, VeloPlanCoach.did(env).join('\n')),
      block('WHAT THE APP\'S RULES ALREADY DID OR FOUND (do not repeat these as changes)', [...review.points.map((p) => `- ${p.text}`), ...review.changes.map((c) => `- ${c.title}: ${c.why}`)].join('\n')),
      `CHECK-IN TODAY: feeling ${log.feel || '-'}/5, leg soreness ${log.legs || '-'}/5, ${log.issue || 'no pain or illness reported'}. TIREDNESS LEFT (estimates): ${Object.entries(F).map(([k, v]) => `${k} ${v.level}`).join(', ')}.${env.readiness && env.readiness.label ? ` RECOVERY: ${env.readiness.label}${(env.readiness.reasons || []).length ? ` (${env.readiness.reasons.join('; ')})` : ''}.` : ''}`,
      block('CHECK-INS, LAST 14 DAYS', checkins.map((x) => `- ${x}`).join('\n')),
      block('THE WEEKS YOU CAN CHANGE (ids and dates are exact)', VeloPlanCoach.ahead(state, env).map((w) => { const free = VeloPlanCoach.freeDays(w, state, env); return `${w.n ? `Week ${w.n}` : 'First days'} from ${w.monday}, ${w.kind}${w.block ? `, block "${w.block}"` : ''}:\n${w.sessions.map((s) => VeloPlanCoach.sessionText(s, state, env)).join('\n')}\n  Days with nothing planned: ${free.length ? free.map((d) => `${T.DAY_NAMES[T.dow(d)]} ${d}`).join(', ') : 'none'}`; }).join('\n')),
      block('LIFTING DAYS OF THE PLAN (key: title), for "add"', Object.entries(plan.lifts).map(([k, l]) => `${k}: ${l.title}`).join('; ')),
      `RIDES ARE WRITTEN LIKE THIS: "ss 3 10" sweet spot blocks x minutes, "th 3 12" threshold, "vo 4 4" VO2 max, "mb 3 9" sets of 30/15, "ez 90" easy minutes, "ez 150 t45" with the last 45 min at tempo. Watts follow their FTP by themselves.`,
      `RULES
- When they ask you to add, put back, move or change training, do exactly that with "changes": their wish goes before every rule below except pain, illness and events. Give one change for each day they name. Use "back" for a session marked skipped, "add" for a new one. If it is unwise, still propose it and say why in "why".
- You only propose. Never write that something was added or changed: write "I propose" and they accept it.
- If the plan fits what they did, change nothing and say so. A good week needs no change. ${VeloPlanCoach.MAX_CHANGES} changes at most.
- Never make up missed sessions by adding work on your own. Going on with the plan is the normal answer to a missed one.
- Weights, run lengths and long rides already follow what they did. Use "weight" only when their words or the log give a reason the rules cannot see.
- Do not move events or tests unless they ask. Do not raise watts: only an FTP test does that. Add minutes before intensity.
- Away, ill or an unusually busy week: make that week easier with "week", or move and leave out sessions, keeping the ones first in their order for a busy week.
- FTP under the target: look at missed sessions, sleep and food first. Change the training only when those were fine.
- Look at all their sports together: gym sessions and runs load the legs as rides do.
- Heavy legs and hard rides not on days that follow each other. Pain in running: ride instead. Chest pain, fever or trouble breathing: no training, and advise a doctor.
- Plain, short words with their own numbers. No praise that the numbers do not support.`,
      `ANSWER with only this JSON:
{
  "summary": "two or three plain sentences: how it went, what matters now",
  "points": [{ "tone": "good", "text": "one finding with its numbers" }],
  "changes": [
    { "op": "move", "session": "<id>", "day": "YYYY-MM-DD", "why": "short reason" },
    { "op": "skip", "session": "<id>", "why": "" },
    { "op": "ride", "session": "<id>", "ride": "ss 3 10", "why": "" },
    { "op": "run", "session": "<id>", "km": 4, "why": "" },
    { "op": "gym", "session": "<id>", "sets": 2, "percent": 90, "why": "" },
    { "op": "weight", "lift": "Squat (Barbell)", "kg": -2.5, "why": "from now on" },
    { "op": "week", "week": "YYYY-MM-DD", "as": "easy", "why": "" },
    { "op": "back", "session": "<id of a skipped one>", "why": "" },
    { "op": "add", "day": "YYYY-MM-DD", "ride": "ez 60", "why": "" },
    { "op": "add", "day": "YYYY-MM-DD", "run": 3, "why": "" },
    { "op": "add", "day": "YYYY-MM-DD", "lift": "<key of a lifting day>", "why": "" }
  ]
}
"tone" is good, watch or info; at most four points. "move" stays inside the week. "ride" also replaces a run. "week" takes the Monday; "as" is easy (about a third less), gentle (first week back: 60% of the time, 90% of the weights) or plan (back to the plan as written). "add" and "back" only when they ask for it; "add" holds one ride, run (km) or lift. "changes" is [] when nothing should change.`
    ].filter((x) => x !== '').join('\n');
  }

  static json(text) {
    const raw = String(text || '').replace(/^\s*```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
    try { return JSON.parse(raw); } catch (e) {
      const m = raw.match(/\{[\s\S]*\}/);
      if (!m) throw new Error('the answer could not be read');
      return JSON.parse(m[0]);
    }
  }

  /** The AI's answer, checked: { summary, points, changes: suggestions for My Training, left: what was not used and why }. */
  static read(text, ctx) {
    const { T, Y } = VeloPlanCoach, p = VeloPlanCoach.json(text), txt = (v, n) => Y.text(v, n), at = ctx.now || Date.now();
    const list = (Array.isArray(p.changes) ? p.changes : []).filter((c) => c && typeof c === 'object').slice(0, VeloPlanCoach.MAX_CHANGES), { changes, left } = VeloPlanCoach.check(list, ctx);
    const points = (Array.isArray(p.points) ? p.points : []).map((x) => ({ tone: ['good', 'watch', 'info'].includes(x && x.tone) ? x.tone : 'info', text: txt(x && x.text, 300) })).filter((x) => x.text).slice(0, 4);
    const summary = txt(p.summary, 900);
    if (!summary && !changes.length) throw new Error('the answer held no review');
    return { summary, points, changes: changes.map((c, i) => ({ ...c, key: `coach_${at}_${i}` })), left, asked: !!ctx.words };
  }

  /** What is hard on the body next to this session, in words; '' when there is room enough. */
  static crowded(s, weeks, env) {
    const { T, Y } = VeloPlanCoach, near = weeks.flatMap((w) => w.all.filter((x) => x.id !== s.id && x.status !== 'skipped' && x.status !== 'missed').map((x) => ({ ...x, date: x.doneOn || x.date })));
    const before = env.activities.filter((a) => T.real(a) && a.day < env.today && !near.some((x) => x.activity === a.id)).map((a) => ({ ...T.asFixed(a), title: a.title }));
    const cost = [...near, ...before].map((x) => { const g = T.diff(x.date, s.date); return { x, c: Math.abs(g) > 2 ? 0 : g >= 0 ? T.pairCost(x, s, g) : T.pairCost(s, x, -g) }; }).sort((a, b) => b.c - a.c);
    if (near.filter((x) => x.date === s.date).length >= 2) return 'That day has two sessions already.';
    return cost.length && cost.reduce((a, x) => a + x.c, 0) >= 40 ? `Little recovery next to ${Y.lower(cost[0].x.title)} on ${VeloPlanCoach.day(cost[0].x.date)}: keep one of the two light.` : '';
  }

  /** A new session the rider asked for, held to what the last weeks allow: { session, notes } or { no: why not }. */
  static extra(c, day, w, weeks, state, env) {
    const { T, Y } = VeloPlanCoach, plan = T.year(state), week = plan.byWeek.get(w.monday), d = T.dow(day), notes = [];
    const planned = weeks.flatMap((x) => x.sessions).filter((s) => s.sport === 'ride' && s.ride && !s.event && !s.added);
    if (c.ride !== undefined) {
      const r = Y.ride(c.ride);
      if (!r || r.kind === 'test') return { no: r ? 'the FTP tests have their own days in your plan' : 'the ride could not be read' };
      let spec = r.spec;
      if (r.kind === 'ez') {
        const lim = Y.longLimit(state, env), most = Math.max(90, lim ? lim.min : 0, ...planned.map((s) => s.min));
        if (r.min > most) { spec = Y.easyRide(spec, most); notes.push(`${Y.hm(most)} is the most that fits now.`); }
      } else {
        const tss = (x) => Y.load(Y.intervals(x)).tss, most = Math.max(60, ...planned.filter((s) => s.hard && s.role !== 'test').map((s) => tss(s.ride) * 1.15));
        for (let less = Y.lessRide(spec); tss(spec) > most && less !== spec; less = Y.lessRide(spec)) spec = less;
        if (tss(spec) > most) return { no: `${Y.lower(r.title)} is much more than your plan has now` };
        if (spec !== r.spec) notes.push('Shorter than asked, to fit the hard rides of your plan.');
      }
      return { session: Y.session(plan, week, { d, ride: spec }), notes };
    }
    if (c.run !== undefined) {
      const lim = Y.runLimit(state, env), km = Math.round(Y.num(c.run) * 10) / 10;
      if (km < 0.5) return { no: 'the length of the run could not be read' };
      if (km > lim.km + 0.05) notes.push(`${Y.n1(lim.km)} km instead of ${Y.n1(km)} km. ${lim.why}`);
      return { session: Y.session(plan, week, { d, run: Math.min(km, lim.km) }), notes };
    }
    const name = Y.text(c.lift, 60).toLowerCase(), key = Object.keys(plan.lifts).find((k) => k.toLowerCase() === name) || Object.keys(plan.lifts).find((k) => name && plan.lifts[k].title.toLowerCase() === name);
    if (!key) return { no: name ? `"${Y.text(c.lift, 60)}" is no lifting day of your plan` : 'it is not one ride, run or lift' };
    const like = plan.weeks.flatMap((x) => x.s.filter((s) => s.lift === key).map((s) => ({ s, far: Math.abs(T.diff(T.addDays(x.start, s.d), day)) }))).sort((a, b) => a.far - b.far)[0], from = like ? like.s : {};
    const sets = Number.isInteger(c.sets) && c.sets >= 1 && c.sets <= 5 ? c.sets : null, load = Y.num(c.percent) >= 50 && Y.num(c.percent) < 100 ? Math.round(c.percent) / 100 : null;
    const s = Y.session(plan, week, { d, lift: key, role: from.role || 'liftC', ...(from.main ? { main: from.main } : {}), ...(from.sets ? { sets: from.sets } : {}) });
    return { session: sets || load ? Y.patch(plan, s, { ...(sets ? { sets } : {}), ...(load ? { load } : {}) }) : s, notes };
  }

  /** Proposed changes against the plan. Moves of one week are judged and offered together, so a swap stays a swap. */
  static check(list, ctx) {
    const P = VeloPlanCoach, { T, Y } = P, { state, env } = ctx, plan = T.year(state), weeks = P.ahead(state, env), left = [], out = [], moves = new Map();
    const all = new Map(weeks.flatMap((w) => w.sessions.map((s) => [s.id, { s, w }]))), used = new Set(), say = (what, why) => left.push(`${what}: ${why}.`), more = [], back = new Set(), asked = !!Y.text(ctx.words, 40);
    const main = (name) => [...new Set(plan.weeks.flatMap((w) => w.s.flatMap((s) => (s.main || []).map((r) => r[0]))))].find((n) => Y.same(n, name));
    for (const c of list) {
      const why = Y.text(c.why, 300), found = all.get(String(c.session)), s = found && found.s;
      if (c.op === 'weight') {
        const name = main(Y.text(c.lift, 100)), kg = Y.plate(Y.num(c.kg));
        if (!name) { say(Y.text(c.lift, 60) || 'A weight', 'not one of the main lifts of your plan'); continue; }
        const row = plan.weeks.filter((w) => w.start >= T.mondayOf(env.today)).flatMap((w) => w.s.flatMap((x) => (x.main || []).filter((r) => Y.same(r[0], name)))).map((r) => Y.readRow(r)).find((r) => r.kg), most = row ? Math.max(2.5, row.kg * 0.1) : 0;
        if (!kg || !row || Math.abs(kg) > most) { say(Y.canon(name), kg ? `${Y.n1(Math.abs(kg))} kg at once is too big a step` : 'no change of weight given'); continue; }
        out.push({ title: `${Y.canon(name).replace(/\s*\([^)]*\)$/, '')}: ${Y.n1(Math.abs(kg))} kg ${kg > 0 ? 'more' : 'less'} from now on`, reason: why, weights: [{ name, kg }], sport: 'lift' });
        continue;
      }
      if (c.op === 'add') {
        const name = c.run !== undefined ? 'A run' : c.lift !== undefined ? 'A lifting session' : 'A ride', day = String(c.day), w = T.isDay(c.day) && weeks.find((x) => x.monday === T.mondayOf(day)), what = T.isDay(c.day) ? `${name} on ${P.day(day)}` : name, sport = { 'A run': 'run', 'A ride': 'ride' }[name] || 'lift';
        if (!asked) { say(what, 'new sessions only come in when you ask for them'); continue; }
        if (!T.isDay(c.day) || day < env.today) { say(what, T.isDay(c.day) ? 'that day is over' : 'its day could not be read'); continue; }
        if (day < T.planFrom(state, plan)) { say(what, `your plan begins on ${P.day(T.planFrom(state, plan))}`); continue; }
        if (!w || day > plan.end) { say(what, day > plan.end ? `your plan ends on ${P.day(plan.end)}` : `only the next ${P.WEEKS_AHEAD} weeks can be changed`); continue; }
        const that = w.all.filter((x) => (x.doneOn || x.date) === day), on = that.filter((x) => (x.status !== 'skipped' && x.status !== 'missed') || back.has(x.id)), event = on.find((x) => x.event), same = on.find((x) => x.sport === sport);
        if (event) { say(what, `it is the day of ${event.flag || event.title}`); continue; }
        if (same) { say(what, same.status === 'done' ? `you did ${Y.lower(same.title)} that day already` : `${Y.lower(same.title)} is planned that day already`); continue; }
        const x = P.extra(c, day, w, weeks, state, env);
        if (x.no) { say(what, x.no); continue; }
        const n = x.session, old = that.find((s) => s.year && s.status === 'skipped' && s.sport === sport && (sport !== 'lift' || s.lift === n.lift) && !s.event && s.role !== 'test');
        const title = `${Y.lower(n.title)} on ${P.day(day)}${n.sport === 'run' ? '' : `, ${Y.hm(n.min)}`}`, reason = [why, ...x.notes, P.crowded(n, weeks, env)].filter(Boolean).join(' ');
        if (old) { back.add(old.id); more.push({ title: `Put back ${title}`, reason, changes: [{ monday: w.monday, id: old.id, skipped: false, ...(n.ride && n.ride !== old.ride ? { ride: n.ride } : {}), ...(n.km && n.km !== old.km ? { km: n.km } : {}), ...(n.load ? { load: n.load } : {}), ...(sport === 'lift' && Number.isInteger(c.sets) && n.sets ? { sets: n.sets } : {}) }], day, sport }); continue; }
        w.all.push({ ...n, id: `${n.id}_new${more.length}`, status: 'planned' });
        more.push({ title: `Add ${title}`, reason, add: [{ monday: w.monday, session: n }], day, sport });
        continue;
      }
      if (c.op === 'week') {
        const w = weeks.find((x) => x.monday === c.week), to = { easy: 'easier', gentle: 'a gentle first week back', plan: 'as written again' }[c.as];
        if (!w || !to) { say('A change to a whole week', 'that week cannot be changed'); continue; }
        if (c.as !== 'plan' && w.kind !== 'build') { say(w.n ? `Week ${w.n}` : 'The first days', w.kind === 'easy' ? 'it is an easier week already' : 'it holds an event'); continue; }
        if (used.has(w.monday)) continue;
        used.add(w.monday);
        out.push({ title: c.as === 'plan' ? `Put ${w.n ? `week ${w.n}` : 'the first days'} back as written` : `Make ${w.n ? `week ${w.n}` : 'the first days'} ${to}`, reason: why, week: { monday: w.monday, as: c.as }, day: T.addDays(w.monday, 6) });
        continue;
      }
      if (!s) { say(Y.text(c.op, 20) || 'A change', 'that session is not in the coming weeks'); continue; }
      const what = `${s.title} on ${P.day(s.date)}`;
      const out_ = s.status === 'skipped' && s.date >= env.today; // left out by the rider: open again only when they ask
      if (c.op === 'back' && s.status === 'planned') { say(what, 'it is in your plan already'); continue; }
      if (s.date < env.today || (s.status !== 'planned' && !(out_ && asked && c.op !== 'skip'))) { say(what, out_ ? c.op === 'skip' ? 'you left it out already' : 'you left it out, so it stays out until you ask for it' : s.status === 'done' ? 'you did it already' : 'its day is over'); continue; }
      if (s.event || (s.role === 'test' && !['move', 'skip', 'back'].includes(c.op))) { say(what, 'events and tests stay as they are'); continue; }
      const monday = found.w.monday, add = (title, change, extra = {}) => { const k = `${c.op} ${s.id}`; if (!used.has(k)) { used.add(k); out.push({ title: out_ && c.op !== 'back' ? `Put back ${Y.lower(title)}` : title, reason: why, changes: [{ monday, id: s.id, ...(out_ ? { skipped: false } : {}), ...change }], day: s.date, sport: s.sport, ...extra }); } };
      if (c.op === 'back') { if (!back.has(s.id)) { back.add(s.id); more.push({ title: `Put back ${Y.lower(s.title)} on ${P.day(s.date)}${s.sport === 'run' ? '' : `, ${Y.hm(s.min)}`}`, reason: [why, P.crowded(s, weeks, env)].filter(Boolean).join(' '), changes: [{ monday, id: s.id, skipped: false }], day: s.date, sport: s.sport }); } }
      else if (c.op === 'skip') add(`Leave out ${Y.lower(s.title)} on ${P.day(s.date)}`, { skipped: true });
      else if (c.op === 'move') {
        if (!T.isDay(c.day) || T.mondayOf(c.day) !== monday || c.day < env.today || c.day > plan.end || c.day === s.date) { say(what, 'it can only move to another day of the same week'); continue; }
        if (!moves.has(monday)) moves.set(monday, []);
        moves.get(monday).push({ s, day: c.day, why, back: out_ });
      } else if (c.op === 'ride') {
        const r = Y.ride(c.ride);
        if (!r || r.kind === 'test' || s.sport === 'lift') { say(what, s.sport === 'lift' ? 'a lift cannot become a ride' : 'the new ride could not be read'); continue; }
        const old = s.ride && s.ride !== 'test' ? Y.load(Y.intervals(s.ride)) : { tss: 45, min: s.min }, now = Y.load(Y.intervals(r)), lim = s.role === 'long' ? Y.longLimit(state, env) : null;
        if (r.min > Math.max(lim ? lim.min : 0, old.min + 30) || now.tss > Math.max(55, old.tss * 1.3)) { say(what, `${Y.lower(r.title)} would be much more than planned`); continue; }
        if (r.spec === s.ride && !out_) continue;
        const next = Y.withRide(s, r.spec);
        add(out_ ? `${next.title} on ${P.day(s.date)}, ${Y.hm(next.min)}` : next.title === s.title ? `${s.title} on ${P.day(s.date)}: ${Y.hm(next.min)} instead of ${Y.hm(s.min)}` : `${next.title}${r.kind === 'ez' ? `, ${Y.hm(next.min)},` : ''} on ${P.day(s.date)} instead of ${Y.lower(s.title)}`, { ride: r.spec }, { sport: 'ride' });
      } else if (c.op === 'run') {
        const km = Math.round(Y.num(c.km) * 10) / 10, lim = Y.runLimit(state, env);
        if (s.sport !== 'run' || km < 1) { say(what, 'it is not a run'); continue; }
        if (km > Math.max(lim.km, s.km) + 0.05) { say(what, `${Y.n1(km)} km is too big a step now`); continue; }
        if (km !== s.km || out_) add(out_ ? `Easy run ${Y.n1(km)} km on ${P.day(s.date)}` : `Run ${Y.n1(km)} km on ${P.day(s.date)} instead of ${Y.n1(s.km)} km`, { km });
      } else if (c.op === 'gym') {
        const sets = Number.isInteger(c.sets) && c.sets >= 1 && c.sets <= 5 ? c.sets : null, load = Y.num(c.percent) >= 50 && Y.num(c.percent) < 100 ? Math.round(c.percent) / 100 : null;
        if (s.sport !== 'lift' || (!sets && !load)) { say(what, 'the change to its sets could not be read'); continue; }
        add(`${s.title} on ${P.day(s.date)}: ${[sets ? `${sets} set${sets === 1 ? '' : 's'} of each` : '', load ? `${Math.round(load * 100)}% of the weights` : ''].filter(Boolean).join(' at ')}`, { ...(sets ? { sets } : {}), ...(load ? { load } : {}) });
      } else say(what, 'this kind of change is not known');
    }
    for (const [monday, group] of moves) {
      const w = weeks.find((x) => x.monday === monday), gone = new Set(out.flatMap((o) => (o.changes || []).filter((c) => c.skipped).map((c) => c.id))), to = new Map(group.map((g) => [g.s.id, g.day]));
      const after = w.all.filter((s) => (to.has(s.id) || (s.status !== 'skipped' && s.status !== 'missed')) && !gone.has(s.id)).map((s) => (to.has(s.id) ? { ...s, date: to.get(s.id) } : s.doneOn ? { ...s, date: s.doneOn } : s));
      const tight = group.find((g) => { const me = after.find((s) => s.id === g.s.id); return me && T.costWith(me, g.day, after.filter((s) => s.id !== g.s.id)) >= 40; });
      if (tight && !asked) { say(`${tight.s.title} to ${P.day(tight.day)}`, 'that day leaves too little recovery'); continue; }
      const full = group.find((g) => after.some((x) => x.id !== g.s.id && x.sport === g.s.sport && x.date === g.day));
      if (full) { say(`${full.s.title} to ${P.day(full.day)}`, `there is a ${{ lift: 'lifting session' }[full.s.sport] || full.s.sport} on that day already`); continue; }
      out.push({ title: `Move ${group.map((g) => `${Y.lower(g.s.title)} to ${P.day(g.day)}`).join(' and ')}`, reason: [...new Set(group.map((g) => g.why).filter(Boolean)), ...(tight ? ['That day leaves little recovery, so take it easy.'] : [])].join(' '), changes: group.map((g) => ({ monday, id: g.s.id, date: g.day, ...(g.back ? { skipped: false } : {}) })), day: group.map((g) => g.s.date).concat(group.map((g) => g.day)).filter((d) => d >= env.today).sort()[0], sport: group[0].s.sport });
    }
    return { changes: [...out.filter((c) => c.week), ...more, ...out.filter((c) => !c.week)], left }; // a whole week first, then what is new and what is changed inside it
  }

  /** The review without an AI: the rules' findings, and the few things in the rider's words that need no AI to be understood. */
  static offline(ctx) {
    const P = VeloPlanCoach, { T, Y } = P, { state, env } = ctx, plan = T.year(state), at = ctx.now || Date.now(), r = Y.review(state, env), i = Y.weekInfo(plan, T.mondayOf(env.today)), words = String(ctx.words || '').toLowerCase(), list = [];
    const weeks = P.ahead(state, env), target = /next week/.test(words) ? weeks.find((w) => w.monday > env.today) : weeks[0], day = target && target.monday;
    if (target && /travel|holiday|vacation|\baway\b|trip|busy|no time|\bill\b|sick|\bcold\b|flu|tired|exhausted/.test(words)) {
      if (/\bill\b|sick|\bcold\b|flu/.test(words)) list.push({ op: 'week', week: day, as: 'gentle', why: 'Ill: rest until you feel well, then a gentle week.' });
      else list.push({ op: 'week', week: day, as: 'easy', why: 'About a third less, so the important sessions still fit. Then the plan goes on.' });
    }
    if (target && /pain|hurt|injur|sore knee|achilles|shin/.test(words) && /run|knee|achilles|shin/.test(words)) for (const s of target.sessions.filter((x) => x.sport === 'run' && x.status === 'planned')) list.push({ op: 'ride', session: s.id, ride: 'ez 45', why: 'Ride for a week while running hurts, then start again at 3 km.' });
    const wishes = P.wishes(words, weeks, state, env), { changes, left } = P.check([...list, ...wishes], ctx), first = wishes.length ? changes.length ? 'This is what I propose. It goes into your plan when you accept it. ' : 'That does not fit into your plan as it is. ' : '';
    const summary = i.before && !changes.length && !left.length ? `Your plan starts on ${P.day(plan.start)}. Nothing to change yet.`
      : r.last ? `${r.last.n ? `Week ${r.last.n}` : 'The first days'}: ${r.last.done} of ${r.last.total} sessions done. ${r.last.done / r.last.total >= 0.75 ? 'The plan goes on as written.' : r.last.done / r.last.total >= 0.5 ? 'Carry on with this week, and do not make up what was missed.' : 'Much was missed, so see the suggestions for this week.'}`
        : i.before ? `Your plan starts on ${P.day(plan.start)}.` : 'The first full review comes after your first week.';
    return { summary: first + summary, points: r.points.map((p) => ({ ...p, text: r.last ? p.text.replace(/^\d+ of \d+ sessions done\.\s*/, '') : p.text })).filter((p) => p.text), changes: changes.map((c, n) => ({ ...c, key: `coach_${at}_${n}` })), left, asked: !!words.trim() };
  }

  /** The days named in plain words, "1 Jan", "January 3rd", "2027-01-03", "Friday", "today", "tomorrow": [{ at: its place in the text, d }], each once. */
  static daysIn(words, today) {
    const { T } = VeloPlanCoach, names = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' '), out = [], put = (at, d) => { if (d && T.isDay(d)) out.push({ at, d }); };
    const month = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*', date = (day, mon) => { const [y] = today.split('-').map(Number), md = `${String(names.indexOf(mon) + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`; return `${y}-${md}` >= today ? `${y}-${md}` : `${y + 1}-${md}`; };
    for (const m of words.matchAll(/\b\d{4}-\d{2}-\d{2}\b/g)) put(m.index, m[0]);
    // "1 and 3 January": the first day has no month of its own.
    for (const m of words.matchAll(new RegExp(`\\b((?:\\d{1,2}(?:st|nd|rd|th)?(?:\\s*,\\s*|\\s+and\\s+|\\s*&\\s*))*)(\\d{1,2})(?:st|nd|rd|th)?(?:\\s+of)?\\s+${month}\\b`, 'g'))) for (const n of [...(m[1].match(/\d{1,2}/g) || []), m[2]]) put(m.index, date(n, m[3]));
    if (!out.length) for (const m of words.matchAll(new RegExp(`\\b${month}\\s+((?:\\d{1,2}(?:st|nd|rd|th)?(?:\\s*,\\s*|\\s+and\\s+|\\s*&\\s*))*\\d{1,2})(?:st|nd|rd|th)?\\b`, 'g'))) for (const n of m[2].match(/\d{1,2}/g)) put(m.index, date(n, m[1]));
    for (const m of words.matchAll(/\b(today|tomorrow)\b/g)) put(m.index, T.addDays(today, m[1] === 'today' ? 0 : 1));
    T.DAY_NAMES.forEach((name, i) => { for (const m of words.matchAll(new RegExp(`\\b${name.slice(0, 3).toLowerCase()}(?:[a-z]*day)?s?\\b`, 'g'))) put(m.index, T.addDays(today, (i - T.dow(today) + 7) % 7)); });
    return out.sort((a, b) => a.at - b.at).filter((x, i) => out.findIndex((y) => y.d === x.d) === i).slice(0, 7);
  }

  /** "Add a ride on 1 Jan and 3 Jan" without an AI: puts back what was left out on those days, or adds a plain session. */
  static wishes(words, weeks, state, env) {
    const P = VeloPlanCoach, { T, Y } = P;
    if (!/\b(add|put|schedule|fill|insert|include)\b/.test(words)) return [];
    const said = [['run', /\b(runs?|running|jog)\b/g], ['lift', /\b(gym|lift\w*|weights?|strength)\b/g], ['ride', /\b(rides?|riding|bike|cycl\w*|spin)\b/g]].flatMap(([sport, re]) => [...words.matchAll(re)].map((m) => ({ sport, at: m.index }))).sort((a, b) => a.at - b.at);
    const min = /(\d{2,3})\s*min/.exec(words), hours = /(\d(?:[.,]\d+)?)\s*(?:h|hours?)\b/.exec(words), km = /(\d{1,2}(?:[.,]\d+)?)\s*km\b/.exec(words), of = (m) => Number(m[1].replace(',', '.'));
    return P.daysIn(words, env.today).flatMap(({ at, d: day }) => {
      const { sport } = said.filter((x) => x.at < at).pop() || said[0] || { sport: '' }; // "a gym session on Monday and a run on Friday"
      const w = weeks.find((x) => x.monday === T.mondayOf(day)), out = w ? w.sessions.filter((s) => s.date === day && s.status === 'skipped' && (!sport || s.sport === sport)) : [];
      if (out.length) return out.map((s) => ({ op: 'back', session: s.id }));
      if (sport === 'run') return [{ op: 'add', day, run: km ? of(km) : Math.min(5, Y.runLimit(state, env).km) }];
      if (sport === 'lift') { const near = w ? w.sessions.filter((s) => s.sport === 'lift' && s.lift).sort((a, b) => Math.abs(T.diff(b.date, day)) - Math.abs(T.diff(a.date, day)))[0] : null; return [{ op: 'add', day, lift: near ? near.lift : Object.keys(T.year(state).lifts)[0] }]; }
      return [{ op: 'add', day, ride: `ez ${Math.max(20, min ? of(min) : hours ? Math.round(of(hours) * 60) : 60)}` }];
    });
  }

  /** The review as text the AI can read back in the chat. */
  static text(r) { return [r.summary, ...(r.points || []).map((p) => p.text), (r.changes || []).length ? `Proposed: ${r.changes.map((c) => c.title).join('; ')}.` : 'No changes proposed.'].filter(Boolean).join(' '); }

  /** Whether the weekly review is due: a week of the plan has ended since the last one. */
  static due(state, env) {
    const { T } = VeloPlanCoach, plan = T.year(state), monday = T.mondayOf(env.today);
    if (!plan || state.follow.auto === false || env.today < plan.start || T.addDays(monday, -1) < state.follow.from || monday > T.addDays(plan.end, 7)) return false;
    return !state.review || !state.review.monday || state.review.monday < monday;
  }
}

if (typeof window !== 'undefined') window.VeloPlanCoach = VeloPlanCoach;
if (typeof module !== 'undefined' && module.exports) module.exports = VeloPlanCoach;
