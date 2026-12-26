/**
 * APEX VELO // LAB - lifting sessions from the AI Coach chat (pure logic: no DOM, storage or network).
 *
 * The rider says what they want ("push day, 45 minutes", "easier on the legs, long ride tomorrow", "swap the bench").
 * buildPrompt() gives the AI their plan, lifts, recovery, Hevy exercises and routines; read() checks its answer before
 * anything is shown: exercise names must exist in Hevy, and weights are held against what the rider has really lifted.
 * offline() builds the planned or next lifting day without an AI key.
 *
 * A session is { title, planId, min, why, rows, notes }. A row has the shape of VeloTraining.prescribe(), plus
 * `setList` (every set, warm-ups included), `rest` in seconds and `superset`, so the plan and "Send to Hevy" take both.
 */
class VeloLiftCoach {
  static MAX_LIFTS = 6;
  static MAX_EXERCISES = 12;
  static MAX_SETS = 10;
  static MAX_PLAN = 30000; // characters of the rider's own plan text
  static SET_TYPES = ['warmup', 'normal', 'failure', 'dropset'];
  static EVIDENCE = ['volume', 'effort', 'progression', 'concurrent', 'spacing', 'cyclist', 'deload', 'feel'];

  static text(v, max) { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s; }
  static canon(name) { return (typeof VeloStrengthAnalytics !== 'undefined' ? VeloStrengthAnalytics.canonicalName(name) : String(name || '')).toLowerCase().trim(); }
  static muscle(name) { return typeof VeloStrengthAnalytics !== 'undefined' ? VeloStrengthAnalytics.classifyMuscle(name) : ''; }

  // ------------------------------------------------------------- the rider's words --
  /**
   * True when a message typed under another tick plainly asks for a gym session ("make me a push day", "update my Hevy
   * workout"). Questions about lifting stay questions, and anything about a ride stays a ride.
   */
  static wantsLift(text, intent = 'chat') {
    const t = String(text || '').toLowerCase();
    if (/\b(?:ride|rides|riding|bike|cycling|erg|trainer|ftp|watts?|spin|sweet ?spot|vo2|run|running)\b/.test(t) && !/\bhevy\b/.test(t)) return false;
    const gym = /\b(?:hevy|gym|lifting|strength|push|pull|legs?|upper|lower|chest|back|shoulders?|arms?|glutes?)[\s-]*(?:body)?[\s-]*(?:workouts?|sessions?|days?|routines?)\b|\bfull[\s-]body\b|\b(?:for|in|to) hevy\b/.test(t);
    if (!gym) return false;
    if (intent === 'workout') return true;
    return /^(?:(?:please|ok|okay|hi|hey|now|and|then|so)[\s,]+)*(?:(?:can|could|would|will) you (?:please )?|i(?:'d| would) like (?:you to )?|i (?:want|need) (?:you to )?|let'?s |help me )?(?:create|make|build|give|write|plan|design|generate|prepare|set up|update|change|adjust|tailor|send|put|an?\b|my\b)/.test(t);
  }

  /** True when an answer describes a lifting session that could go to Hevy ("Squat 3x5 at 100 kg"). */
  static looksLikeLift(text) {
    const t = String(text || '');
    if (/%\s?(?:of\s)?ftp|\bwatts\b/i.test(t)) return false;
    return /\d\s?[x×]\s?\d/.test(t) && (t.match(/squat|bench|deadlift|press|\brow\b|pull[\s-]?(?:up|down)|curl|raise|lunge/gi) || []).length >= 2;
  }

  // --------------------------------------------------------------- what they lifted --
  /** Exercises of the last 120 days: Map(canonical name -> { name, muscle, entries newest first, best (estimated 1RM), assisted }). */
  static history(activities, today) {
    const T = VeloTraining, out = new Map();
    for (const a of activities || []) {
      if (a.sport !== 'lift' || a.day > today || T.diff(a.day, today) > 120) continue;
      for (const e of a.lifts || []) {
        const name = e.rawTitle || e.title, key = VeloLiftCoach.canon(name);
        if (!key) continue;
        if (!out.has(key)) out.set(key, { name, muscle: e.muscleGroup || VeloLiftCoach.muscle(name), entries: [], best: 0, assisted: /assisted/i.test(name) });
        const h = out.get(key);
        h.entries.push({ day: a.day, sets: T.num(e.sets), weight: T.num(e.bestSetWeightKg || e.bestWeightKg), reps: T.num(e.bestReps), rpe: T.num(e.avgRpe) });
        h.best = Math.max(h.best, T.num(e.bestE1rmKg));
      }
    }
    for (const h of out.values()) h.entries.sort((x, y) => y.day.localeCompare(x.day));
    return out;
  }

  /** "3 x 8 at 80 kg", or every working set when they differ; warm-ups are counted at the end. */
  static setsText(row) {
    const kg = (w) => (w > 0 ? ` at ${w} kg` : '');
    if (!Array.isArray(row.setList) || !row.setList.length) return `${row.sets} x ${row.target}${kg(row.weight)}`;
    const work = row.setList.filter((s) => s.type !== 'warmup'), warm = row.setList.length - work.length, out = [];
    for (const s of work) {
      const last = out[out.length - 1];
      if (last && last.reps === s.reps && last.weight === s.weight && last.type === s.type) last.n++; else out.push({ ...s, n: 1 });
    }
    const extra = { failure: ' to failure', dropset: ' drop set' };
    return out.map((s) => `${s.n} x ${s.reps}${kg(s.weight)}${extra[s.type] || ''}`).join(', ') + (warm ? `, after ${warm} warm-up set${warm === 1 ? '' : 's'}` : '');
  }

  static rowsText(rows) { return (rows || []).map((x) => `${x.hevyName || x.name}: ${VeloLiftCoach.setsText(x)}`).join('; '); }

  /** A lifting session as the AI reads it back in the conversation. */
  static liftText(lift) { return `Lifting session "${lift.title}"${lift.min ? ` (about ${lift.min} min)` : ''}: ${VeloLiftCoach.rowsText(lift.rows)}.`; }

  // ------------------------------------------------------------------------ prompt --
  /**
   * ctx: { words, earlier, said (earlier words of theirs and sessions already checked), isNew, state, env, sessions: [{ id, date, kind, title, min, rows, chosen }], own (their plan text),
   *        hevy: { exercises, routines } | null }
   */
  static buildPrompt(ctx) {
    const L = VeloLiftCoach, T = VeloTraining, { env, state } = ctx, today = env.today;
    const hist = [...L.history(env.activities, today).values()].sort((a, b) => b.entries.length - a.entries.length).slice(0, 40);
    const F = T.fatigue(env.activities, today), log = state.log[today] || {}, sets = T.weeklySets(env.activities, today);
    const recent = env.activities.filter((a) => T.diff(a.day, today) >= 0 && T.diff(a.day, today) <= 14).sort((a, b) => b.day.localeCompare(a.day)).slice(0, 25);
    const lastLift = env.activities.filter((a) => a.sport === 'lift' && a.day <= today).map((a) => a.day).sort().pop();
    const chosen = ctx.sessions.find((s) => s.chosen);
    const names = ctx.hevy && ctx.hevy.exercises ? ctx.hevy.exercises.filter((t) => !VeloHevySync.NO_REPS_TYPES.test(t.type || '')).map((t) => t.title) : null;
    const routines = (ctx.hevy && ctx.hevy.routines) || [];
    const block = (title, body) => (body ? `${title}\n${body}\n` : '');
    return [
      'TASK: you are this person\'s strength coach. Build, tailor or update the lifting session(s) they ask for. The result is shown in the app and sent to their Hevy app as routines. This is gym work with weights, not a bike session.',
      `TODAY: ${today} (${T.DAY_NAMES[T.dow(today)]}).`,
      block('WHAT THEY ASK FOR (their own words, this comes first)', ctx.words || 'Nothing typed: give them their next lifting session, adjusted to how they are today.'),
      block('EARLIER IN THIS CHAT (context; "it" or "that" means the newest session here)', ctx.earlier),
      chosen ? `THEY PICKED THIS PLANNED SESSION AS THE STARTING POINT: ${chosen.id}.\n` : '',
      block('LIFTING SESSIONS STILL OPEN IN THEIR PLAN THIS WEEK', ctx.sessions.map((s) => `- id ${s.id}, ${T.DAY_NAMES[T.dow(s.date)]} ${s.date}${s.date === today ? ' (today)' : ''}, "${s.title}": ${L.rowsText(s.rows)}`).join('\n')),
      block('THEIR COMBINED PLAN AND STATE', T.brief(state, env)),
      block(`THEIR OWN PLAN (text they pasted; ${T.year(state) ? 'background only: the dated plan above leads' : 'find the week and day that fits the date. Where it differs from the combined plan, this one leads'})`, ctx.own ? ctx.own.slice(0, L.MAX_PLAN) : ''),
      `MAIN GOAL: ${T.FOCUS[state.options.focus].label}. They also ride and run, so leg work has to fit around hard and long rides.`,
      `TIREDNESS LEFT (estimates): ${Object.entries(F).map(([k, v]) => `${k} ${v.level}`).join(', ')}. CHECK-IN TODAY: feeling ${log.feel || '-'}/5, leg soreness ${log.legs || '-'}/5, ${log.issue || 'no pain or illness reported'}.${env.readiness && env.readiness.label ? ` RECOVERY: ${env.readiness.label}${(env.readiness.reasons || []).length ? ` (${env.readiness.reasons.join('; ')})` : ''}.` : ''}`,
      `LAST LIFTING SESSION: ${lastLift ? `${lastLift} (${T.diff(lastLift, today)} days ago)` : 'none recorded'}. HARD SETS A WEEK, 4-WEEK AVERAGE: ${Object.entries(sets).map(([m, n]) => `${m} ${Math.round(n)}`).join(', ') || 'none'}.`,
      block('LAST 14 DAYS', recent.map((a) => `- ${a.day} ${a.sport} "${a.title}" ${Math.round(a.min)} min${a.tss ? `, load ${Math.round(a.tss)}` : ''}`).join('\n')),
      block('THEIR LIFTS, LAST 120 DAYS (best set of each session, newest first; 1RM estimated)', hist.map((h) => `- ${h.name} [${h.muscle}]: ${h.entries.slice(0, 4).map((e) => `${e.day} ${e.sets} sets, best ${e.weight ? `${e.weight} kg x ${e.reps}` : `${e.reps} reps`}${e.rpe ? ` RPE ${e.rpe}` : ''}`).join(' | ')}${h.best && !h.assisted ? `; best 1RM ${Math.round(h.best)} kg` : ''}${h.assisted ? ' (assisted: the weight is help, less is harder)' : ''}`).join('\n') || '- none recorded'),
      block('ROUTINES THEY HAVE IN HEVY', routines.slice(0, 25).map((r) => `- "${r.title}": ${(r.exercises || []).map((x) => `${x.title} ${(x.sets || []).filter((s) => s.type !== 'warmup').length} sets${x.sets && x.sets.find((s) => s.weight_kg) ? ` at ${Math.max(...x.sets.map((s) => Number(s.weight_kg) || 0))} kg` : ''}`).join(', ')}`).join('\n')),
      block('EXERCISES IN HEVY (use these names letter for letter)', names ? names.join('; ') : 'The list could not be read. Use the names Hevy uses, like "Squat (Barbell)", "Bench Press (Dumbbell)", "Lat Pulldown (Cable)".'),
      block('WHAT THE APP\'S RULES REST ON (cite only these keys)', L.EVIDENCE.map((k) => `- ${k}: ${T.EVIDENCE[k].plain} (${T.EVIDENCE[k].refs.join('; ')}; ${T.GRADES[T.EVIDENCE[k].grade]})`).join('\n')),
      `RULES
- Do what they ask. If their data argues against it, build it anyway, and say so once in "reply". Fit the time and equipment they name: a hard set with its rest takes about 3 minutes, heavy ones 4.
- Take weights from THEIR LIFTS: the last working weight, one rep more, or the next plate step (2.5 kg; 2 kg a dumbbell) once every set reached the top of the range. More than 21 days since they last did a lift: start about 10% lighter and with two sets. A lift they have not done and gave no number for: weightKg null.
- Heavy or high-volume leg work not the day before a hard or long ride. Stop one to three reps short of failure unless they ask otherwise.
- Keep the exercises they already use unless they want something else, or it does not suit them.
- Pain or illness: leave out what loads the sore part, say what you changed, and advise seeing a professional when it sounds serious.
- Tailoring a planned session: set planId to its id. When you change a session from this chat, or one of their "Apex:" routines, keep its title exactly (without "Apex:"), so Hevy updates that routine instead of getting a second one. Give a new session its own short title.
- One session unless they ask for more ("this week", "a 3-day split"); ${L.MAX_LIFTS} at most.
- Add one to three warm-up sets only for the first heavy barbell lifts.
- If you cannot build anything sensible without an answer from them, or they only ask a question, return no workouts and put your short question or answer in "reply".`,
      `ANSWER with only this JSON:
{
  "reply": "one to three plain sentences to them: what you built, what you changed and why, with their own numbers",
  "workouts": [{
    "title": "Push day", "planId": null, "minutes": 45, "why": "one or two sentences: why this session today",
    "evidence": ["volume"],
    "exercises": [{
      "name": "Bench Press (Barbell)", "repRange": [6, 10], "repsInReserve": 2, "restSec": 150, "superset": null,
      "sets": [{ "type": "warmup", "weightKg": 40, "reps": 8 }, { "type": "normal", "weightKg": 70, "reps": 8 }],
      "note": "short reason for this weight, or one useful cue"
    }]
  }]
}
"type" is warmup, normal, failure or dropset. "superset": the same letter on two exercises that follow each other and are done as a pair, else null. weightKg is per dumbbell for dumbbell lifts and null for body weight.`
    ].filter(Boolean).join('\n');
  }

  // ------------------------------------------------------------------------ answer --
  static json(text) {
    const raw = String(text || '').replace(/^\s*```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
    try { return JSON.parse(raw); } catch (e) {
      const m = raw.match(/\{[\s\S]*\}/);
      if (!m) throw new Error('the answer was not a workout');
      return JSON.parse(m[0]);
    }
  }

  /** The AI's answer, checked: { reply, lifts }. Throws when it cannot be read at all. */
  static read(text, ctx) {
    const L = VeloLiftCoach, T = VeloTraining, p = L.json(text), hist = L.history(ctx.env.activities, ctx.env.today);
    const list = ctx.hevy && ctx.hevy.exercises, numbers = (s) => new Set((String(s || '').match(/\d+(?:[.,]\d+)?/g) || []).map((n) => Number(n.replace(',', '.'))));
    const typed = numbers(`${ctx.words || ''} ${ctx.said || ''}`), given = new Set([...typed, ...numbers(ctx.own)]);
    const titles = new Set(), lifts = [];
    for (const w of Array.isArray(p.workouts) ? p.workouts.slice(0, L.MAX_LIFTS) : []) {
      const rows = [], notes = [], missing = [];
      for (const x of (w && Array.isArray(w.exercises) ? w.exercises : []).slice(0, L.MAX_EXERCISES)) {
        const row = L.readExercise(x, { hist, list, typed, given, notes });
        if (!row) continue;
        if (row.unknown) missing.push(row.name);
        rows.push(row);
      }
      if (!rows.length) continue;
      if (missing.length) notes.push(`Not in your Hevy list, so left out when you send it: ${missing.join(', ')}.`);
      rows.forEach((r, i) => { if (r.superset && !(rows[i - 1]?.superset === r.superset || rows[i + 1]?.superset === r.superset)) r.superset = null; });
      const planned = ctx.sessions.find((s) => s.id === w.planId && !lifts.some((l) => l.planId === s.id));
      let title = planned ? planned.title : L.text(String(w.title || '').replace(/^\s*(?:apex:\s*)+/i, ''), 80) || 'Lifting session';
      for (let n = 2, base = title; titles.has(title.toLowerCase()); n++) title = `${base} ${n}`;
      titles.add(title.toLowerCase());
      lifts.push({
        title, planId: planned ? planned.id : null, day: planned ? planned.date : null, min: T.clamp(Math.round(T.num(w.minutes)) || L.minutes(rows), 5, 240), why: L.text(w.why, 400), rows, notes,
        evidence: (Array.isArray(w.evidence) ? w.evidence : []).filter((k, i, a) => L.EVIDENCE.includes(k) && a.indexOf(k) === i).slice(0, 3)
      });
    }
    const reply = String(p.reply || '').trim().slice(0, 2000);
    if (!lifts.length && !reply) throw new Error('the answer held no workout');
    return { reply, lifts };
  }

  static minutes(rows) { return Math.round(rows.reduce((a, x) => a + (x.setList ? x.setList.length : x.sets) * (0.75 + (x.rest || 90) / 60), 5) / 5) * 5; }

  /** One exercise as a row. A weight far above anything the rider has lifted is brought down, and `notes` says so. */
  static readExercise(x, { hist, list, typed, given, notes }) {
    const L = VeloLiftCoach, T = VeloTraining, asked = L.text(x && x.name, 100);
    if (!asked) return null;
    const known = list ? VeloHevySync.findExercise(asked, list) : null, name = known ? known.title : asked;
    const h = hist.get(L.canon(name)) || hist.get(L.canon(asked)) || null, bodyweight = !!known && VeloHevySync.NO_WEIGHT_TYPES.test(known.type || '');
    const setList = [];
    let lowered = null, unsure = false;
    for (const s of (Array.isArray(x.sets) ? x.sets : []).slice(0, L.MAX_SETS)) {
      const reps = Math.round(T.num(s && s.reps));
      if (reps < 1 || reps > 100) continue;
      const type = L.SET_TYPES.includes(s.type) ? s.type : 'normal';
      let weight = T.num(s.weightKg) > 0 && T.num(s.weightKg) <= 600 && !bodyweight ? Math.round(T.num(s.weightKg) * 4) / 4 : null;
      if (weight && h && h.best && !h.assisted) {
        const most = (h.best * 1.05) / (reps === 1 ? 1 : 1 + reps / 30);
        if (weight > most && !typed.has(weight)) { lowered = lowered || weight; weight = Math.max(1, Math.floor(most / 2.5) * 2.5 || Math.floor(most)); }
      } else if (weight && !h && !given.has(weight) && type !== 'warmup') { weight = null; unsure = true; }
      setList.push({ type, weight, reps });
    }
    if (unsure) setList.forEach((s) => { if (!given.has(s.weight)) s.weight = null; });
    const work = setList.filter((s) => s.type !== 'warmup');
    if (!work.length) return null;
    if (lowered) notes.push(`${name}: ${lowered} kg was more than your lifts support, so it was brought down.`);
    const top = work.reduce((a, b) => ((b.weight || 0) > (a.weight || 0) ? b : a)), r = Array.isArray(x.repRange) ? x.repRange.map((n) => Math.round(T.num(n))) : [];
    const ok = r.length === 2 && r[0] >= 1 && r[1] >= r[0] && r[1] <= 100, reps = work.map((s) => s.reps);
    const note = L.text(x.note, 240);
    return {
      name, hevyName: name, muscle: L.muscle(name), sets: work.length, lo: ok ? r[0] : Math.min(...reps), hi: ok ? r[1] : Math.max(...reps), weight: top.weight, target: top.reps,
      rir: x.repsInReserve === null || x.repsInReserve === undefined || !Number.isFinite(Number(x.repsInReserve)) ? 2 : T.clamp(Math.round(Number(x.repsInReserve)), 0, 6),
      why: unsure ? `${note ? `${note} ` : ''}No record of this lift, so pick a weight that leaves two reps to spare.` : note,
      setList, rest: T.num(x.restSec) > 0 ? T.clamp(Math.round(T.num(x.restSec)), 15, 600) : null, superset: /^[a-z]$/i.test(String(x.superset || '')) ? String(x.superset).toUpperCase() : null,
      ...(list && !known ? { unknown: true } : {})
    };
  }

  // ------------------------------------------------------------------- without an AI --
  /** The planned session they picked, one that fits the words, the next one, or the lifting day that is due. */
  static offline(ctx) {
    const T = VeloTraining, words = String(ctx.words || '').toLowerCase(), { state, env } = ctx;
    const want = /upper|push|pull|chest|back|shoulder|\barms?\b|bench/.test(words) ? ['upper', 'upperB'] : /hinge|dead\s?lift|hamstring|glute/.test(words) ? ['legsB'] : /leg|squat|lower|quad/.test(words) ? ['legsA', 'legsB'] : null;
    const s = ctx.sessions.find((x) => x.chosen) || (ctx.isNew ? null : ctx.sessions.find((x) => !want || want.includes(x.kind) || (/^lift[ABC]/.test(x.kind) && x.rows.length && (x.rows[0].muscle === 'legs') === want.includes('legsA'))));
    if (s) return { reply: '', lifts: [{ title: s.title, planId: s.id, day: s.date, min: s.min, why: '', rows: s.rows, notes: [], evidence: [] }] };
    const last = env.activities.filter((a) => a.sport === 'lift' && a.day <= env.today).sort((a, b) => b.day.localeCompare(a.day))[0];
    const kind = want ? want[0] : last && last.heavyLegs ? 'upper' : 'legsA', rows = T.liftPlan({ kind, date: env.today }, state, env);
    return { reply: '', lifts: [{ title: T.LIFT_DAYS[kind].title, planId: null, day: null, min: 50, why: '', rows, notes: [], evidence: [] }] };
  }
}

if (typeof window !== 'undefined') window.VeloLiftCoach = VeloLiftCoach;
if (typeof module !== 'undefined' && module.exports) module.exports = VeloLiftCoach;
