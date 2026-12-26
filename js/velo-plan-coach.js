/**
 * APEX VELO // LAB - the coach that keeps the rider's own dated plan (js/velo-year-plan.js) up to date. Pure logic:
 * no DOM, storage or network.
 *
 * The rules in js/velo-year-plan.js already set weights, runs and long rides from what was done. This file is for what
 * rules cannot know: the rider's own words ("I am away next week") and the story of the last weeks. buildPrompt() asks
 * the AI for a short review and a few changes as JSON; read() checks every one of them (the session exists and is open,
 * the ride is one the app can build, the load fits the last weeks, recovery days stay) before the rider sees it.
 * Nothing changes until they accept. offline() is the same review without an AI key.
 */
class VeloPlanCoach {
  static MAX_CHANGES = 8;
  static WEEKS_AHEAD = 4;
  static get T() { return typeof VeloTraining !== 'undefined' ? VeloTraining : require('./velo-training.js'); }
  static get Y() { return VeloPlanCoach.T.Year; }
  static day(d) { const T = VeloPlanCoach.T; return `${T.DAY_NAMES[T.dow(d)]} ${new Date(T.ms(d)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}`; }

  /** This week and the next ones of the plan, as they stand: [{ monday, n, kind, sessions }]. */
  static ahead(state, env, count = VeloPlanCoach.WEEKS_AHEAD) {
    const { T, Y } = VeloPlanCoach, plan = T.year(state), monday = T.mondayOf(env.today);
    if (!plan) return [];
    return plan.weeks.filter((w) => w.start >= monday).slice(0, count).map((w) => ({
      monday: w.start, n: w.n, kind: w.kind, block: w.block === null ? '' : plan.blocks[w.block].name,
      sessions: (w.start === monday ? T.viewWeek(state, monday, env).sessions : (state.weeks[w.start] ? state.weeks[w.start].sessions : Y.sessions(plan, w.start)).map((s) => ({ ...s, status: s.skipped ? 'skipped' : 'planned' }))).filter((s) => s.year)
    }));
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
      block('PLANNED AND DONE, WEEK BY WEEK', past.map((m) => `Week ${plan.byWeek.get(m).n} (from ${m}, ${plan.byWeek.get(m).kind}):\n${Y.facts(state, env, m).map((x) => `  - ${x}`).join('\n') || '  - nothing'}`).concat(plan.byWeek.has(monday) ? [`This week so far:\n${Y.facts(state, env, monday).map((x) => `  - ${x}`).join('\n') || '  - nothing yet'}`] : []).join('\n')),
      block('WHAT THE APP\'S RULES ALREADY DID OR FOUND (do not repeat these as changes)', [...review.points.map((p) => `- ${p.text}`), ...review.changes.map((c) => `- ${c.title}: ${c.why}`)].join('\n')),
      `CHECK-IN TODAY: feeling ${log.feel || '-'}/5, leg soreness ${log.legs || '-'}/5, ${log.issue || 'no pain or illness reported'}. TIREDNESS LEFT (estimates): ${Object.entries(F).map(([k, v]) => `${k} ${v.level}`).join(', ')}.${env.readiness && env.readiness.label ? ` RECOVERY: ${env.readiness.label}${(env.readiness.reasons || []).length ? ` (${env.readiness.reasons.join('; ')})` : ''}.` : ''}`,
      block('CHECK-INS, LAST 14 DAYS', checkins.map((x) => `- ${x}`).join('\n')),
      block('THE WEEKS YOU CAN CHANGE (ids and dates are exact)', VeloPlanCoach.ahead(state, env).map((w) => `Week ${w.n} from ${w.monday}, ${w.kind}${w.block ? `, block "${w.block}"` : ''}:\n${w.sessions.map((s) => VeloPlanCoach.sessionText(s, state, env)).join('\n')}`).join('\n')),
      `RIDES ARE WRITTEN LIKE THIS: "ss 3 10" sweet spot blocks x minutes, "th 3 12" threshold, "vo 4 4" VO2 max, "mb 3 9" sets of 30/15, "ez 90" easy minutes, "ez 150 t45" with the last 45 min at tempo. Watts follow their FTP by themselves.`,
      `RULES
- If the plan fits what they did, change nothing and say so. A good week needs no change. ${VeloPlanCoach.MAX_CHANGES} changes at most.
- Never make up missed sessions by adding work. Going on with the plan is the normal answer to a missed one.
- Weights, run lengths and long rides already follow what they did. Use "weight" only when their words or the log give a reason the rules cannot see.
- Do not move events or tests unless they ask. Do not raise watts: only an FTP test does that. Add minutes before intensity.
- Away, ill or an unusually busy week: make that week easier with "week", or move and leave out sessions, keeping the ones first in their order for a busy week.
- FTP under the target: look at missed sessions, sleep and food first. Change the training only when those were fine.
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
    { "op": "week", "week": "YYYY-MM-DD", "as": "easy", "why": "" }
  ]
}
"tone" is good, watch or info; at most four points. "move" stays inside the week. "ride" also replaces a run. "week" takes the Monday; "as" is easy (about a third less), gentle (first week back: 60% of the time, 90% of the weights) or plan (back to the plan as written). "changes" is [] when nothing should change.`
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
    return { summary, points, changes: changes.map((c, i) => ({ ...c, key: `coach_${at}_${i}` })), left };
  }

  /** Proposed changes against the plan. Moves of one week are judged and offered together, so a swap stays a swap. */
  static check(list, ctx) {
    const P = VeloPlanCoach, { T, Y } = P, { state, env } = ctx, plan = T.year(state), weeks = P.ahead(state, env), left = [], out = [], moves = new Map();
    const all = new Map(weeks.flatMap((w) => w.sessions.map((s) => [s.id, { s, w }]))), used = new Set(), say = (what, why) => left.push(`${what}: ${why}.`);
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
      if (c.op === 'week') {
        const w = weeks.find((x) => x.monday === c.week), to = { easy: 'easier', gentle: 'a gentle first week back', plan: 'as written again' }[c.as];
        if (!w || !to) { say('A change to a whole week', 'that week cannot be changed'); continue; }
        if (c.as !== 'plan' && w.kind !== 'build') { say(`Week ${w.n}`, w.kind === 'easy' ? 'it is an easier week already' : 'it holds an event'); continue; }
        if (used.has(w.monday)) continue;
        used.add(w.monday);
        out.push({ title: c.as === 'plan' ? `Put week ${w.n} back as written` : `Make week ${w.n} ${to}`, reason: why, week: { monday: w.monday, as: c.as }, day: T.addDays(w.monday, 6) });
        continue;
      }
      if (!s) { say(Y.text(c.op, 20) || 'A change', 'that session is not in the coming weeks'); continue; }
      const what = `${s.title} on ${P.day(s.date)}`;
      if (s.status !== 'planned' || s.date < env.today) { say(what, 'it is no longer open'); continue; }
      if (s.event || (s.role === 'test' && c.op !== 'move' && c.op !== 'skip')) { say(what, 'events and tests stay as they are'); continue; }
      const monday = found.w.monday, add = (title, change, extra = {}) => { const k = `${c.op} ${s.id}`; if (!used.has(k)) { used.add(k); out.push({ title, reason: why, changes: [{ monday, id: s.id, ...change }], day: s.date, sport: s.sport, ...extra }); } };
      if (c.op === 'skip') add(`Leave out ${Y.lower(s.title)} on ${P.day(s.date)}`, { skipped: true });
      else if (c.op === 'move') {
        if (!T.isDay(c.day) || T.mondayOf(c.day) !== monday || c.day < env.today || c.day > plan.end || c.day === s.date) { say(what, 'it can only move to another day of the same week'); continue; }
        if (!moves.has(monday)) moves.set(monday, []);
        moves.get(monday).push({ s, day: c.day, why });
      } else if (c.op === 'ride') {
        const r = Y.ride(c.ride);
        if (!r || r.kind === 'test' || s.sport === 'lift') { say(what, s.sport === 'lift' ? 'a lift cannot become a ride' : 'the new ride could not be read'); continue; }
        const old = s.ride && s.ride !== 'test' ? Y.load(Y.intervals(s.ride)) : { tss: 45, min: s.min }, now = Y.load(Y.intervals(r)), lim = s.role === 'long' ? Y.longLimit(state, env) : null;
        if (r.min > Math.max(lim ? lim.min : 0, old.min + 30) || now.tss > Math.max(55, old.tss * 1.3)) { say(what, `${Y.lower(r.title)} would be much more than planned`); continue; }
        if (r.spec === s.ride) continue;
        const next = Y.withRide(s, r.spec);
        add(next.title === s.title ? `${s.title} on ${P.day(s.date)}: ${Y.hm(next.min)} instead of ${Y.hm(s.min)}` : `${next.title}${r.kind === 'ez' ? `, ${Y.hm(next.min)},` : ''} on ${P.day(s.date)} instead of ${Y.lower(s.title)}`, { ride: r.spec }, { sport: 'ride' });
      } else if (c.op === 'run') {
        const km = Math.round(Y.num(c.km) * 10) / 10, lim = Y.runLimit(state, env);
        if (s.sport !== 'run' || km < 1) { say(what, 'it is not a run'); continue; }
        if (km > Math.max(lim.km, s.km) + 0.05) { say(what, `${Y.n1(km)} km is too big a step now`); continue; }
        if (km !== s.km) add(`Run ${Y.n1(km)} km on ${P.day(s.date)} instead of ${Y.n1(s.km)} km`, { km });
      } else if (c.op === 'gym') {
        const sets = Number.isInteger(c.sets) && c.sets >= 1 && c.sets <= 5 ? c.sets : null, load = Y.num(c.percent) >= 50 && Y.num(c.percent) < 100 ? Math.round(c.percent) / 100 : null;
        if (s.sport !== 'lift' || (!sets && !load)) { say(what, 'the change to its sets could not be read'); continue; }
        add(`${s.title} on ${P.day(s.date)}: ${[sets ? `${sets} set${sets === 1 ? '' : 's'} of each` : '', load ? `${Math.round(load * 100)}% of the weights` : ''].filter(Boolean).join(' at ')}`, { ...(sets ? { sets } : {}), ...(load ? { load } : {}) });
      } else say(what, 'this kind of change is not known');
    }
    for (const [monday, group] of moves) {
      const w = weeks.find((x) => x.monday === monday), gone = new Set(out.flatMap((o) => (o.changes || []).filter((c) => c.skipped).map((c) => c.id))), to = new Map(group.map((g) => [g.s.id, g.day]));
      const after = w.sessions.filter((s) => s.status !== 'skipped' && s.status !== 'missed' && !gone.has(s.id)).map((s) => (to.has(s.id) ? { ...s, date: to.get(s.id) } : s.doneOn ? { ...s, date: s.doneOn } : s));
      const tight = group.find((g) => { const me = after.find((s) => s.id === g.s.id); return me && T.costWith(me, g.day, after.filter((s) => s.id !== g.s.id)) >= 40; });
      if (tight) { say(`${tight.s.title} to ${P.day(tight.day)}`, 'that day leaves too little recovery'); continue; }
      out.push({ title: `Move ${group.map((g) => `${Y.lower(g.s.title)} to ${P.day(g.day)}`).join(' and ')}`, reason: [...new Set(group.map((g) => g.why).filter(Boolean))].join(' '), changes: group.map((g) => ({ monday, id: g.s.id, date: g.day })), day: group.map((g) => g.s.date).concat(group.map((g) => g.day)).filter((d) => d >= env.today).sort()[0], sport: group[0].s.sport });
    }
    return { changes: [...out.filter((c) => c.week), ...out.filter((c) => !c.week)], left }; // a whole week first, then what is changed inside it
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
    const { changes, left } = P.check(list, ctx);
    const summary = i.before ? `Your plan starts on ${P.day(plan.start)}. Nothing to change yet.`
      : r.last ? `Week ${r.last.n}: ${r.last.done} of ${r.last.total} sessions done. ${r.last.done / r.last.total >= 0.75 ? 'The plan goes on as written.' : r.last.done / r.last.total >= 0.5 ? 'Carry on with this week, and do not make up what was missed.' : 'Much was missed, so see the suggestions for this week.'}`
        : 'The first full review comes after your first week.';
    return { summary, points: r.points.map((p) => ({ ...p, text: r.last ? p.text.replace(/^\d+ of \d+ sessions done\.\s*/, '') : p.text })).filter((p) => p.text), changes: changes.map((c, n) => ({ ...c, key: `coach_${at}_${n}` })), left };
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
