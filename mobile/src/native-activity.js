/**
 * The page of one activity (native-history.js): its figures in one card, a lift set by set, and a ride's deeper analysis
 * as a list of folds. Everything but fold() is text in, text out: tests/native-activity.test.mjs.
 *
 * Nothing is guessed: a figure without data is left out, an estimate says so when it is tapped, and a comparison needs
 * activities of the same sport to compare with.
 */
import { SPORTS, sportKey } from './native-sport.js';

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (id) => `<svg class="ic" aria-hidden="true"><use href="#${id}"/></svg>`;
const num = (v) => (Number(v) > 0 ? Number(v) : 0);
const DAY = 86400000, FIRST = 6; // figures in sight before "All figures"
const round = (v, d = 0) => String(Number(v.toFixed(d)));
const thousands = (v) => Math.round(v).toLocaleString('en-US');
const signed = (v, d = 0) => `${v > 0 ? '+' : '−'}${round(Math.abs(v), d)}`;

/** 1:08:02, 21:52, 0:13 */
export function clock(seconds) {
  const s = Math.max(0, Math.round(num(seconds))), h = Math.floor(s / 3600), p = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}` : `${Math.floor(s / 60)}:${p(s % 60)}`;
}

/** "Sunday 29 Nov — Full Body A" is "Full Body A": the date stands under the title. */
export function plainTitle(title) {
  const t = String(title || '');
  const day = '(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?', date = '\\d{1,2}(?:st|nd|rd|th)?\\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*(?:\\s+\\d{4})?';
  const rest = t.replace(new RegExp(`^\\s*(?:${day},?\\s+${date}|${day}|${date})\\s*[—–:|-]\\s*(?=\\S)`, 'i'), '');
  return rest || t;
}

const secondsOf = (r) => num(r.duration) || num(r.durationMin) * 60;
const kmOf = (r) => num(r.distanceKm) || num(r.totalDistanceMeters) / 1000;
const paceOf = (r) => (kmOf(r) ? secondsOf(r) / kmOf(r) : 0);
const powerOf = (r) => num(r.np) || num(r.avgWatts);

// ------------------------------------------------------------------------------------------------------ lifting --

const parsed = new WeakMap();
/** { ex, rest } of a lift: its exercises with their sets, and the lines that are none. Read once per activity. */
function lifts(r, S) {
  const old = parsed.get(r);
  if (old && old.from === r.exercises) return old;
  const rest = [], ex = S ? S.parseExercises(r, rest) : [], now = { from: r.exercises, ex, rest };
  parsed.set(r, now);
  return now;
}

const topReps = (x) => Math.max(0, ...(x.setList || []).filter((s) => !s.kg).map((s) => s.reps));

/** Per exercise what earlier sessions reached: Map(title -> { n, best, last: { e1, reps } }). */
export function liftsBefore(ride, all, S) {
  const t = Date.parse(ride.date), out = new Map();
  const earlier = (all || []).filter((r) => r && r !== ride && r.id !== ride.id && sportKey(r) === 'strength' && Date.parse(r.date) < t).sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
  for (const r of earlier) for (const x of lifts(r, S).ex) {
    const was = out.get(x.title) || { n: 0, best: 0 };
    out.set(x.title, { n: was.n + 1, best: Math.max(was.best, x.bestE1rmKg), last: { e1: x.bestE1rmKg, reps: topReps(x) } });
  }
  return out;
}

/** How an exercise compares with the last time: { kind: 'new' | 'best' | 'up' | 'down' | 'same', text }, or null when it cannot be said. */
export function trend(x, before) {
  if (!before) return { kind: 'new', text: 'New' };
  const e1 = x.bestE1rmKg;
  if (e1 && before.last.e1) {
    const d = e1 - before.last.e1, text = Math.abs(d) < 0.5 ? 'Same' : `${signed(d, 1)} kg`;
    if (before.n > 1 && e1 > before.best) return { kind: 'best', text };
    return { kind: Math.abs(d) < 0.5 ? 'same' : d > 0 ? 'up' : 'down', text };
  }
  const reps = topReps(x);
  if (e1 || before.last.e1 || !reps || !before.last.reps) return null;
  const d = reps - before.last.reps;
  return { kind: d ? (d > 0 ? 'up' : 'down') : 'same', text: d ? `${signed(d)} ${Math.abs(d) === 1 ? 'rep' : 'reps'}` : 'Same' };
}

const EFFORT = [[6.5, '#4be3a6'], [7.5, '#a3e635'], [8.25, '#ffbe4a'], [9.25, '#fb923c'], [11, '#ff5c86']];
const effort = (rpe) => (EFFORT.find(([to]) => rpe < to) || EFFORT[EFFORT.length - 1])[1];
const nameParts = (title) => { const m = /^(.*?)\s*\(([^()]+)\)$/.exec(title); return m ? [m[1], m[2]] : [title, '']; };

/** Sets as tiles, four to a row; equal sets logged as one share their effort. */
function setTiles(x) {
  const best = x.bestE1rmKg ? x.setList.find((s) => s.kg === x.bestSetWeightKg && s.reps === x.bestReps) : null;
  return x.setList.flatMap((s) => Array.from({ length: Math.ceil(s.n / 4) }, (_, k) => [s, Math.min(4, s.n - 4 * k)])).map(([s, n]) => {
    const m = /^(\d+)\s*(s|m|sets?)$/.exec(s.label || ''), [big, unit, small] = s.kg ? [round(s.kg, 2), 'kg', s.reps ? `× ${s.reps}` : ''] : s.reps ? [s.reps, '', 'reps'] : m ? [m[1], '', { s: 'sec', m: 'm' }[m[2]] || m[2]] : [s.label || '–', '', ''];
    const say = `${n > 1 ? `${n} sets of ` : ''}${[s.reps ? `${s.reps} reps` : '', s.kg ? `${round(s.kg, 2)} kg` : ''].filter(Boolean).join(' at ') || s.label}${s.rpe ? `, effort ${s.rpe} of 10` : ''}`;
    return `<div class="av-set-group" role="img" aria-label="${esc(say)}" style="--n:${n}${s.rpe ? `;--effort:${effort(s.rpe)}` : ''}">${`<span class="av-set${s === best ? ' best' : ''}"><b class="num">${esc(big)}${unit ? `<small>${unit}</small>` : ''}</b><em class="num">${esc(small)}</em></span>`.repeat(n)}${s.rpe ? `<i class="num">${esc(round(s.rpe, 1))}</i>` : ''}</div>`;
  }).join('');
}

/** Every exercise of a lift with its sets and the change since the last time. */
export function exercisesCard(ride, { all = [], S }) {
  const lines = Array.isArray(ride.exercises) ? ride.exercises : [], { ex, rest } = lifts(ride, S);
  const log = `<ol class="exercise-list">${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ol>`;
  if (!ex.length) return lines.length ? `<section class="card av-lift"><h3>Exercises</h3>${log}</section>` : '';
  const before = liftsBefore(ride, all, S), color = (k) => (S.MUSCLE_GROUPS.find((g) => g.key === k) || {}).color;
  let changes = false;
  const rows = ex.map((x) => {
    const [name, gear] = nameParts(String(x.rawTitle || x.title).replace(/\bParellel\b/gi, 'Parallel')), t = trend(x, before.get(x.title));
    if (t && t.kind !== 'new') changes = true;
    return `<li><div class="av-lift-head"><i style="--c:${color(x.muscleGroup)}"></i><b>${esc(name)}${gear ? ` <small>${esc(gear)}</small>` : ''}</b>${t ? `<span class="av-lift-trend ${t.kind} num">${t.kind === 'best' ? icon('i-trophy') : ''}${esc(t.text)}</span>` : ''}</div><div class="av-sets">${setTiles(x)}</div></li>`;
  }).join('');
  const key = [changes ? '+ and −: estimated one-rep max against the last time.' : '', ex.some((x) => x.setList.some((s) => s.rpe)) ? 'Line under a set: effort (RPE, 10 = nothing left).' : ''].filter(Boolean).join(' ');
  return `<section class="card av-lift"><h3>Exercises</h3>${key ? `<p class="av-note">${key}</p>` : ''}<ul>${rows}</ul>${rest.length || ex.some((x) => x.cut) ? `<details class="av-act-fold"><summary><b>As it was logged</b></summary>${log}</details>` : ''}</section>`;
}

// ------------------------------------------------------------------------------------------------------ figures --

const fig = (label, value, unit = '', tip = '') => (value === '' || value === null || value === undefined ? null : { label, value: String(value), unit, tip });
const heart = (r) => (num(r.avgHr) ? fig('Heart rate', num(r.maxHr) ? `${r.avgHr} / ${r.maxHr}` : r.avgHr, num(r.maxHr) ? '' : 'bpm', num(r.maxHr) ? 'Average and highest, in beats a minute.' : 'Average.') : null);
const calories = (r, kj = 0) => (num(r.totalCalories) || kj ? fig('Calories', Math.round(num(r.totalCalories) || kj), 'kcal', 'An estimate by the device or service that recorded it.') : null);
const relative = (r) => (num(r.sufferScore) ? fig('Relative effort', Math.round(r.sufferScore), '', 'Strava’s score for how long and how hard your heart worked.') : null);

/** Activities of the same sport in the 90 days before; an average needs three. */
function usual(ride, all) {
  const t = Date.parse(ride.date), key = sportKey(ride);
  const list = (all || []).filter((r) => r && r.id !== ride.id && sportKey(r) === key && t - Date.parse(r.date) > 0 && t - Date.parse(r.date) <= 90 * DAY).sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
  return { list, avg: (f) => { const v = list.map(f).filter((x) => x > 0); return v.length >= 3 ? v.reduce((a, b) => a + b, 0) / v.length : 0; } };
}
const percent = (v, avg) => { if (!v || !avg) return ''; const d = Math.round((v / avg - 1) * 100); return d ? `${signed(d)}%` : 'as usual'; };

function liftFigures(r, { all, S }) {
  const h = r.hevy || {}, { ex } = lifts(r, S), sets = ex.flatMap((x) => x.setList), sum = (f) => sets.reduce((a, s) => a + s.n * f(s), 0);
  const of = (x) => { const { ex: e } = lifts(x, S), v = x.hevy || {}; return { sets: num(v.workingSetCount) || num(v.setCount) || e.reduce((a, y) => a + y.sets, 0), volume: num(v.volumeKg) || e.reduce((a, y) => a + y.volumeKg, 0) }; };
  const { sets: count, volume } = of(r), secs = secondsOf(r), u = usual(r, all), reps = sum((s) => s.reps);
  const rated = sum((s) => (s.rpe ? 1 : 0)), hard = sum((s) => (s.rpe >= 8 ? 1 : 0)), most = rated >= count / 2 && rated > 0;
  const top = ex.filter((x) => x.bestE1rmKg && S.COMPOUND_LIFTS.some(([, re]) => re.test(x.title))).sort((a, b) => b.bestE1rmKg - a.bestE1rmKg)[0];
  const how = { 'sets & RPE': 'your sets and their effort', sets: 'the number of sets', duration: 'the time it took', 'heart rate': 'your heart rate', 'relative effort': 'Strava’s relative effort' }[r.strengthTssMethod];
  const before = liftsBefore(r, all, S), bests = ex.filter((x) => (trend(x, before.get(x.title)) || {}).kind === 'best').map((x) => nameParts(x.title)[0]);
  const volumes = u.list.map((x) => of(x).volume).filter(Boolean);
  return {
    main: [fig('Time', secs ? clock(secs) : ''), volume ? fig('Volume', thousands(volume), 'kg') : null, count ? fig('Sets', count) : null],
    deltas: { Time: percent(secs, u.avg(secondsOf)), Volume: percent(volume, u.avg((x) => of(x).volume)), Sets: percent(count, u.avg((x) => of(x).sets)) },
    more: [
      reps ? fig('Reps', thousands(reps), '', 'Every rep of every working set.') : null,
      most ? fig('Average effort', round(sum((s) => s.rpe) / rated, 1), 'RPE', 'The average RPE of your sets. 10 is nothing left, 8 is about two more reps.') : null,
      most ? fig('Hard sets', hard, `/ ${rated}`, `${hard} of the ${rated} sets with an RPE were 8 or more: about two reps left, or fewer.`) : null,
      top ? fig(`${nameParts(top.title)[0]} max`, round(top.bestE1rmKg, 1), 'kg', `Your estimated one-rep max, from ${top.bestSetLabel.replace(' x ', ' × ')} (Epley formula).`) : null,
      volume && secs >= 300 ? fig('Per minute', Math.round(volume / (secs / 60)), 'kg', 'Volume divided by the whole session, rest included. More is denser training.') : null,
      num(r.strengthTss) ? fig('Strength load', Math.round(r.strengthTss), '', `What the session asked of you, from 0 to 60, estimated from ${how || 'the session'}.`) : null,
      num(h.setCount) > num(h.workingSetCount) && num(h.workingSetCount) ? fig('Warm-up sets', h.setCount - h.workingSetCount, '', `${h.setCount} sets in total. Warm-ups are not in the other figures.`) : null,
      heart(r), calories(r), relative(r)
    ],
    chips: [bests.length ? ['i-trophy', `Best yet: ${bests.slice(0, 3).join(', ')}${bests.length > 3 ? ` and ${bests.length - 3} more` : ''}`] : null, volume && volumes.length >= 3 && volume > Math.max(...volumes) ? ['i-trophy', 'Most volume in 90 days'] : null, r.heavyLegs ? ['i-dumbbell', 'Heavy leg day'] : null],
    strip: muscles(ex, S), noun: 'lifts', n: u.list.length
  };
}

function footFigures(r, { all, profile, M }) {
  const run = sportKey(r) === 'run', secs = secondsOf(r), km = kmOf(r), pace = paceOf(r), u = usual(r, all), avgKm = u.avg(kmOf), avgPace = u.avg(paceOf), last = u.list.find((x) => kmOf(x)), kg = num(profile.weightKg), power = powerOf(r);
  const steps = num(r.avgCadence) ? Math.round(r.avgCadence < 120 ? r.avgCadence * 2 : r.avgCadence) : 0; // Strava counts one leg
  const beat = km && num(r.avgHr) && secs ? km * 1000 / (r.avgHr * secs / 60) : 0, goal = km < 5 ? 5 : km < 10 ? 10 : 0;
  const deltas = {}, slower = (d) => (Math.abs(d) < 1 ? 'the same' : `${Math.abs(d) >= 60 ? clock(Math.abs(d)) : `${Math.round(Math.abs(d))} s`} ${d < 0 ? 'faster' : 'slower'}`);
  if (avgKm) Object.assign(deltas, { Distance: percent(km, avgKm), Time: percent(secs, u.avg(secondsOf)), Pace: pace && avgPace ? slower(pace - avgPace) : '' });
  else if (last && km) Object.assign(deltas, { Distance: Math.abs(km - kmOf(last)) < 0.05 ? 'the same' : `${signed(km - kmOf(last), 1)} km`, Pace: pace ? slower(pace - paceOf(last)) : '' });
  const enough = u.list.filter(kmOf).length >= 3, was = (f, best) => best(...u.list.map(f).filter(Boolean));
  return {
    main: [km ? fig('Distance', round(km, 2), 'km') : null, fig('Time', secs ? clock(secs) : ''), pace ? fig('Pace', clock(pace), '/km') : null],
    deltas,
    more: [
      heart(r),
      num(r.avgHr) && num(profile.maxHr) ? fig('Of max HR', Math.round(r.avgHr / profile.maxHr * 100), '%', `Your average against the ${profile.maxHr} bpm maximum in your profile.`) : null,
      run && pace && goal ? fig(`${goal} km would be`, clock(pace * goal), '', `This pace held for ${goal} km. A sum, not a prediction.`) : null,
      beat ? fig('Metres per beat', beat.toFixed(2), 'm', 'Distance per heartbeat. If it rises over the weeks, you go further for the same effort.') : null,
      km && secs ? fig('Speed', round(km / (secs / 3600), 1), 'km/h', 'Average while moving.') : null,
      steps ? fig('Steps a minute', steps, '', 'Average cadence, both feet.') : null,
      run && power ? fig('Power', Math.round(power), 'W', 'An estimate by the watch or Strava, not a measurement. Compare it with your other runs only.') : null,
      run && power && kg ? fig('Per kilo', (power / kg).toFixed(1), 'W/kg', `The estimated power for your ${round(kg, 1)} kg.`) : null,
      num(r.elevationGainM) ? fig('Climbing', Math.round(r.elevationGainM), 'm', 'Metres climbed in total.') : null,
      num(r.elapsedSec) - secs >= 30 ? fig('Stopped', clock(r.elapsedSec - secs), '', 'Time standing still. It is not in the pace.') : null,
      calories(r), relative(r)
    ],
    chips: run && enough ? [km > was(kmOf, Math.max) ? ['i-trophy', 'Longest run in 90 days'] : null, pace && pace < was(paceOf, Math.min) ? ['i-trophy', 'Fastest pace in 90 days'] : null] : [],
    strip: heartBar(r, profile, M), noun: run ? 'runs' : 'walks', n: u.list.length, last: !avgKm && last
  };
}

function rideFigures(r, { all, profile, M, analysis: A, speed = 0 }) {
  const secs = secondsOf(r), km = kmOf(r), np = num(r.np), avg = num(r.avgWatts), power = np || avg, hr = (A && A.metrics && num(A.metrics.hrAvg)) || num(r.avgHr), kg = num(profile.weightKg), u = usual(r, all);
  const zones = A && A.zones && A.zones.some((v) => v > 0) ? A.zones : null, by = { hr: 'heart rate', power: 'average power', 'power-stream': 'power', duration: 'the time alone' }[r.tssMethod];
  const tss = num(r.tss) ? fig('TSS', Math.round(r.tss), '', `Training stress: 100 is one hour as hard as you can hold.${r.tssEstimated ? ` Estimated${by ? ` from ${by}` : ''}.` : ''}`) : null, beats = heart(r);
  const main = [fig('Time', secs ? clock(secs) : ''), km ? fig('Distance', round(km, 2), 'km') : null, power ? fig(np ? 'Norm. power' : 'Power', Math.round(power), 'W', np ? 'Normalized power: the steady power that would have cost you the same. Hard seconds count more than easy ones.' : 'The average of the whole ride.') : null, tss, beats].filter(Boolean).slice(0, 3);
  const balance = num(r.leftBal) && num(r.rightBal) ? [r.leftBal, r.rightBal].map((v) => round(Number(v))).join(' / ') : '';
  return {
    main,
    deltas: { Time: percent(secs, u.avg(secondsOf)), Distance: percent(km, u.avg(kmOf)), 'Norm. power': percent(np, u.avg(powerOf)), Power: percent(power, u.avg(powerOf)), TSS: percent(num(r.tss), u.avg((x) => num(x.tss))) },
    more: [
      tss && { ...tss, extra: percent(num(r.tss), u.avg((x) => num(x.tss))) },
      power && kg ? fig('Per kilo', (power / kg).toFixed(2), 'W/kg', `${np ? 'Normalized' : 'Average'} power for your ${round(kg, 1)} kg.`) : null,
      num(r.if) ? fig('Intensity', Number(r.if).toFixed(2), '', 'Intensity factor: 1.00 is your threshold power (FTP). Endurance rides are about 0.65 to 0.75.') : null,
      beats,
      power && hr ? fig('Watts per beat', (power / hr).toFixed(2), '', 'Efficiency factor: power for each heartbeat. If it rises over the weeks on similar rides, your endurance is improving.') : null,
      zones ? fig('Zone 4 and up', clock(zones.slice(3).reduce((a, b) => a + b, 0)), '', 'Time at threshold power or harder: more than 90% of your FTP.') : null,
      np && avg ? fig('Average power', Math.round(avg), 'W', 'Every second counts the same. Normalized power counts hard seconds more.') : null,
      num(r.maxWatts) ? fig('Highest power', Math.round(r.maxWatts), 'W', 'The highest value of the ride.') : null,
      np && avg ? fig('Variability', (np / avg).toFixed(2), '', 'Normalized against average power: up to 1.05 is a steady ride, over 1.15 has many surges.') : null,
      num(r.kj) ? fig('Work', thousands(r.kj), 'kJ', 'What you put into the pedals.') : null,
      calories(r, num(r.kj) && M ? M.kcalFromKj(r.kj) : 0),
      num(r.avgCadence) ? fig('Cadence', num(r.maxCadence) ? `${r.avgCadence} / ${r.maxCadence}` : r.avgCadence, 'rpm', num(r.maxCadence) ? 'Average and highest.' : 'Average.') : null,
      speed ? fig('Speed', round(speed, 1), 'km/h', 'Average.') : null,
      num(r.maxSpeedKmh) ? fig('Top speed', round(num(r.maxSpeedKmh), 1), 'km/h', 'The highest value of the ride.') : null,
      balance ? fig('Left / right', balance, '%', 'How the power was split between your legs.') : null,
      num(r.elevationGainM) ? fig('Climbing', Math.round(r.elevationGainM), 'm', 'Metres climbed in total.') : null,
      relative(r)
    ].filter((f) => f && !main.some((m) => m.label === f.label)),
    chips: [], strip: zones ? powerZones(zones, M) : heartBar(r, profile, M), noun: 'rides', n: u.list.length
  };
}

function otherFigures(r) {
  const secs = secondsOf(r), km = kmOf(r), all = [fig('Time', secs ? clock(secs) : ''), km ? fig('Distance', round(km, 2), 'km') : null, heart(r), calories(r), relative(r)].filter(Boolean);
  return { main: all.slice(0, 3), deltas: {}, more: all.slice(3), chips: [], strip: '', noun: '', n: 0 };
}

/** What the top card says about an activity, by sport. ctx: { all, profile, S: VeloStrengthAnalytics, M: VeloMetrics, analysis, speed }. */
export function figures(ride, ctx) {
  const c = { all: [], ...ctx, profile: ctx.profile || {} }, key = sportKey(ride);
  const f = key === 'strength' && c.S ? liftFigures(ride, c) : key === 'run' || key === 'walk' ? footFigures(ride, c) : key === 'ride' ? rideFigures(ride, c) : otherFigures(ride);
  const main = f.main.filter(Boolean).map((m) => ({ ...m, delta: f.deltas[m.label] || '' }));
  const against = !main.some((m) => m.delta) ? '' : f.last ? `Compared with your last ${f.noun.slice(0, -1)}, ${new Date(f.last.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : 'Compared with your 90-day average';
  return { main, against, more: f.more.filter(Boolean), chips: f.chips.filter(Boolean), strip: f.strip };
}

// ------------------------------------------------------------------------------------------------------- strips --

const strip = (parts, legend, say) => `<div class="av-act-strip" role="img" aria-label="${esc(say)}"><div class="av-act-bar">${parts.map((p) => `<i style="flex-grow:${p.v};--c:${p.color}"></i>`).join('')}</div><div class="av-act-legend">${legend.map((p) => `<span><i style="--c:${p.color}"></i>${esc(p.name)} <b class="num">${esc(p.text)}</b></span>`).join('')}</div></div>`;

/** Working sets by muscle. */
function muscles(ex, S) {
  const parts = S.MUSCLE_GROUPS.map((g) => ({ color: g.color, name: { legs: 'Legs', core: 'Core, other' }[g.key] || g.label, v: ex.filter((x) => x.muscleGroup === g.key).reduce((a, x) => a + x.sets, 0) })).filter((p) => p.v).sort((a, b) => b.v - a.v).map((p) => ({ ...p, text: String(p.v) }));
  return parts.length ? strip(parts, parts, `Sets by muscle: ${parts.map((p) => `${p.name} ${p.v}`).join(', ')}`) : '';
}

/** Time in power zones; the longest three are named. */
function powerZones(zones, M) {
  if (!M) return '';
  const total = zones.reduce((a, b) => a + b, 0), parts = zones.map((v, i) => ({ v, color: M.ZONES[i].color, name: `${M.ZONES[i].short} ${M.ZONES[i].name.replace('Active Recovery', 'Recovery')}`, text: `${Math.round(v / total * 100)}%` })).filter((p) => p.v / total >= 0.005);
  return strip(parts, [...parts].sort((a, b) => b.v - a.v).slice(0, 3), `Time in power zones: ${parts.map((p) => `${p.name} ${p.text}`).join(', ')}`);
}

/** Where the average and the highest heart rate stand between half and all of the rider's maximum. */
function heartBar(r, profile, M) {
  const max = num(profile.maxHr), avg = num(r.avgHr), high = num(r.maxHr);
  if (!M || !max || !avg) return '';
  const at = (v) => Math.min(100, Math.max(0, (v / max * 100 - 50) * 2)).toFixed(1), zone = M.hrZone(avg, max), name = zone.label.replace(/^Z(\d) (.*)$/, 'Zone $1, $2').toLowerCase().replace('zone', 'Zone');
  const say = `Average ${avg} bpm: ${name}`;
  return `<div class="av-act-strip hr" role="img" aria-label="${esc(`${say}${high ? `. Highest ${high} bpm` : ''}`)}"><div class="av-act-bar">${[10, 12, 10, 7, 11].map((w, i) => `<i class="${i + 1 === zone.idx ? 'here' : ''}" style="flex-grow:${w}"></i>`).join('')}<u style="left:${at(avg)}%"></u>${high ? `<s style="left:${at(high)}%"></s>` : ''}</div><div class="av-act-legend"><span>${esc(say)}</span>${high ? `<span>Highest <b class="num">${high}</b></span>` : ''}</div></div>`;
}

// --------------------------------------------------------------------------------------------------------- card --

const value = (f) => `${esc(f.value)}${f.unit ? `<small>${esc(f.unit)}</small>` : ''}`;

/** The card at the top of an activity: three figures large, the rest small; a tap on a small one says what it means. */
export function topCard(ride, ctx) {
  const f = figures(ride, ctx);
  if (!f.main.length) return '';
  const cells = f.more.map((m, i) => `<button type="button" class="av-act-fig" data-av-fig aria-expanded="false" data-tip="${esc(m.tip)}"${i >= FIRST && f.more.length > FIRST + 3 ? ' data-more hidden' : ''}><span>${esc(m.label)}</span><b class="num">${value(m)}</b></button>`).join('');
  return `<section class="card av-act-top" style="--sport:${SPORTS[sportKey(ride)].color}">
    <div class="av-act-main">${f.main.map((m) => { const tag = m.tip ? 'button' : 'div'; return `<${tag}${m.tip ? ` type="button" data-av-fig aria-expanded="false" data-tip="${esc(m.tip)}"` : ''}><span>${esc(m.label)}</span><b class="num">${value(m)}</b>${m.delta ? `<em class="num">${esc(m.delta)}</em>` : ''}</${tag}>`; }).join('')}</div>
    ${f.against ? `<p class="av-act-against">${esc(f.against)}</p>` : ''}
    ${f.chips.length ? `<div class="av-act-chips">${f.chips.map(([ic, text]) => `<span>${icon(ic)}${esc(text)}</span>`).join('')}</div>` : ''}
    ${f.strip}
    ${cells ? `<div class="av-act-figs">${cells}</div>` : ''}
    ${f.more.length > FIRST + 3 ? `<button type="button" class="av-act-all" data-av-figs aria-expanded="false">All ${f.more.length} figures</button>` : ''}</section>`;
}

/** Taps in the top card. */
export function onTopCard(e) {
  const card = e.target.closest('.av-act-top'), b = e.target.closest('[data-av-fig]'), all = e.target.closest('[data-av-figs]');
  if (!card || (!b && !all)) return false;
  const open = card.querySelector('.av-act-tip');
  if (open) open.remove();
  for (const x of card.querySelectorAll('[data-av-fig][aria-expanded="true"]')) if (x !== b) x.setAttribute('aria-expanded', 'false');
  if (all) {
    const show = all.getAttribute('aria-expanded') !== 'true';
    for (const x of card.querySelectorAll('[data-more]')) x.hidden = !show;
    all.setAttribute('aria-expanded', String(show)); all.textContent = show ? 'Fewer figures' : `All ${card.querySelectorAll('.av-act-fig').length} figures`;
    return true;
  }
  const show = b.getAttribute('aria-expanded') !== 'true';
  b.setAttribute('aria-expanded', String(show));
  if (show && b.dataset.tip) {
    // Under the row that was tapped, so it is read where the finger is.
    const cells = [...card.querySelectorAll('.av-act-fig:not([hidden])')], i = cells.indexOf(b), end = i < 0 ? b.parentNode : cells[Math.min(cells.length - 1, i - i % 3 + 2)];
    const tip = card.ownerDocument.createElement('p');
    tip.className = 'av-act-tip'; tip.setAttribute('role', 'status'); tip.textContent = b.dataset.tip;
    end.after(tip);
  }
  return true;
}

// ----------------------------------------------------------------------------------------------- a ride's depth --

const DEPTH = [[/^Power analysis/, 'Power analysis'], [/^Ride power curve/, 'Power curve'], [/^Power distribution/, 'Power distribution'], [/^Pedalling/, 'Pedalling'], [/^Interval execution/, 'Every interval']];

/** The intervals' seven columns beside each other: a unit stands once, in the heading. */
function narrowTable(table) {
  const heads = { Duration: 'Time', Target: 'Target W', 'Avg power': 'Power W', Execution: 'On target', Cadence: 'rpm', 'Heart rate': 'bpm' };
  for (const th of table.querySelectorAll('th')) th.textContent = heads[th.textContent.trim()] || th.textContent;
  for (const td of table.querySelectorAll('td')) if (!td.children.length) td.textContent = td.textContent.replace(/^(\d+) (?:W|rpm|bpm)$/, '$1');
}

/** A ride's deeper analysis becomes a list; each block opens in place. Charts inside are sized when they are first seen. */
export function fold(root, Chart = null) {
  const doc = root.ownerDocument, rows = [];
  for (const block of root.querySelectorAll('.review-block')) {
    const text = (block.querySelector('.sub-title > span') || {}).firstChild, d = text && DEPTH.find(([re]) => re.test(text.textContent.trim()));
    if (d) { rows.push([block, d[1]]); text.remove(); } // the fold carries the title; its explanation stays inside
    else if (block.classList.contains('ride-analysis')) rows.push([block, 'Pacing and recovery']);
  }
  if (!rows.length) return;
  for (const t of root.querySelectorAll('.lap-breakdown-table')) narrowTable(t);
  const box = doc.createElement('section');
  box.className = 'card av-act-depth';
  box.innerHTML = '<h3>More about this ride</h3>';
  for (const [block, name] of rows) {
    const d = doc.createElement('details'), s = doc.createElement('summary'), b = doc.createElement('b');
    d.className = 'av-act-fold'; b.textContent = name; s.append(b); d.append(s);
    const pair = block.parentNode;
    d.append(block); box.append(d);
    if (pair.classList.contains('review-two') && !pair.children.length) pair.remove();
    d.addEventListener('toggle', () => { if (d.open && Chart) for (const c of d.querySelectorAll('canvas')) Chart.getChart(c)?.resize(); });
  }
  root.append(box);
}
