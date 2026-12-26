/**
 * One way to name, colour and describe an activity on the phone, whatever its sport and wherever it came from
 * (recorded here, Hevy, Strava, Health Connect, a file). Today, History and the week strip all use it.
 */
import { durationText } from './native-ui.js';

/** Colours match the activity chips of js/app-history.js. */
export const SPORTS = {
  ride: { icon: 'i-av-bike', color: '#7cc8ff', one: 'ride', many: 'rides' },
  strength: { icon: 'i-dumbbell', color: '#f472b6', one: 'lift', many: 'lifts' },
  run: { icon: 'i-av-run', color: '#fb923c', one: 'run', many: 'runs' },
  walk: { icon: 'i-footsteps', color: '#34d399', one: 'walk', many: 'walks' },
  mobility: { icon: 'i-lotus', color: '#a78bfa', one: 'mobility session', many: 'mobility sessions' },
  other: { icon: 'i-activity', color: '#94a3b8', one: 'other', many: 'other' }
};

/** Key of SPORTS for an activity; activities without a type are rides, as in VeloMetrics.isCycling. */
export function sportKey(r) {
  const t = r && r.activityType;
  return !t || t === 'ride' || t === 'cycling' ? 'ride' : SPORTS[t] ? t : 'other';
}

const num = (v) => (Number(v) > 0 ? Number(v) : 0);

/** The two or three figures that matter for that sport: watts for a ride, sets and volume for a lift, pace for a run. */
export function activityFacts(r) {
  const key = sportKey(r);
  const secs = num(r.duration) || num(r.durationMin) * 60;
  const time = secs ? durationText(secs) : '';
  const km = num(r.distanceKm);
  if (key === 'strength') {
    const h = r.hevy || {};
    const sets = num(h.workingSetCount) || num(h.setCount);
    return [time, sets ? `${sets} sets` : '', num(h.volumeKg) ? (h.volumeKg >= 1000 ? `${(h.volumeKg / 1000).toFixed(1)} t` : `${Math.round(h.volumeKg)} kg`) : ''].filter(Boolean);
  }
  if (key === 'run' || key === 'walk') {
    const pace = km && secs ? secs / km : 0;
    return [km ? `${km.toFixed(1)} km` : '', time, key === 'run' && pace ? `${Math.floor(Math.round(pace) / 60)}:${String(Math.round(pace) % 60).padStart(2, '0')} /km` : ''].filter(Boolean);
  }
  const watts = num(r.np) || num(r.avgWatts);
  return [time, watts ? `${num(r.np) ? 'NP' : 'Avg'} ${watts} W` : ''].filter(Boolean);
}

/** The one figure an activity is remembered by: { value, unit, text }, text as activityFacts writes it; null without one. */
export function mainFigure(r) {
  const key = sportKey(r), facts = activityFacts(r);
  const text = key === 'strength' ? facts.find((f) => /(\d t|kg)$/.test(f)) || facts.find((f) => / sets$/.test(f)) : key === 'ride' ? facts.find((f) => / W$/.test(f)) : facts.find((f) => / km$/.test(f));
  const m = text && /^(?:(NP|Avg) )?([\d.,]+) (.+)$/.exec(text);
  return m ? { value: m[2], unit: m[3], text } : null;
}

export function figureHtml(f) { return `<span class="av-row-figure num">${f.value}<small>${f.unit}</small></span>`; }

/** "3 rides · 2 lifts" for a list of activities, in the order of SPORTS. */
export function countSports(list) {
  const n = {};
  for (const r of list || []) { const k = sportKey(r); n[k] = (n[k] || 0) + 1; }
  return Object.keys(SPORTS).filter((k) => n[k]).map((k) => `${n[k]} ${n[k] === 1 ? SPORTS[k].one : SPORTS[k].many}`).join(' · ');
}

const dayStart = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };

/** Monday to Sunday of the week `now` is in: [{ date, today, future, activities }]. */
export function weekDays(activities, now = new Date()) {
  const today = dayStart(now);
  const monday = new Date(today); monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => {
    const date = new Date(monday); date.setDate(monday.getDate() + i);
    const next = new Date(date); next.setDate(date.getDate() + 1);
    return { date, today: date.getTime() === today.getTime(), future: date > today,
      activities: (activities || []).filter((r) => { const t = new Date(r.date); return t >= date && t < next; }) };
  });
}

/** The tinted icon tile that leads an activity row. */
export function sportTile(r, extra = '') {
  const s = SPORTS[sportKey(r)];
  return `<span class="av-sport" style="--sport:${s.color}"><svg class="ic" aria-hidden="true"><use href="#${s.icon}"/></svg>${extra}</span>`;
}

/** "just now", "5 min ago", "3 h ago", "yesterday", then the date. */
export function agoText(at, now = Date.now()) {
  const t = new Date(at).getTime();
  if (!Number.isFinite(t)) return '';
  const min = Math.round((now - t) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const days = Math.round((dayStart(now) - dayStart(t)) / 86400000);
  if (days <= 0) return `${Math.floor(min / 60)} h ago`;
  return dayText(t, now);
}

/** "today", "yesterday", "3 days ago", then the date. */
export function dayText(at, now = Date.now()) {
  const t = new Date(at);
  if (!Number.isFinite(t.getTime())) return '';
  const days = Math.round((dayStart(now) - dayStart(t)) / 86400000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  return t.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(t.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }) });
}

const FIELD_NAMES = [['sleepH', 'sleep'], ['hrv', 'HRV'], ['rhr', 'resting HR'], ['weight', 'weight']];

/**
 * What last arrived from each source: { hevy, strava, healthconnect, apple, icu }, each null or
 * { at, text, stale }. Activities carry their source; recovery days are the phone's wellness_days rows.
 */
export function latestBySource({ activities = [], wellness = [], now = Date.now() } = {}) {
  const out = { hevy: null, strava: null, healthconnect: null, apple: null, icu: null };
  const newest = (test) => activities.filter(test).reduce((a, r) => (!a || new Date(r.date) > new Date(a.date) ? r : a), null);
  const source = (r) => String(r.source || '').toLowerCase();
  const last = {
    hevy: newest((r) => source(r) === 'hevy'),
    strava: newest((r) => source(r) === 'strava'),
    healthconnect: newest((r) => source(r).replace(/\s/g, '') === 'healthconnect')
  };
  for (const [k, r] of Object.entries(last)) if (r) out[k] = { at: new Date(r.date).getTime(), text: `Last ${SPORTS[sportKey(r)].one} ${dayText(r.date, now)}`, stale: false };
  for (const src of ['apple', 'healthconnect', 'icu']) {
    let best = null, fields = [];
    for (const w of wellness) {
      if (w.source !== src || (best && w.day <= best)) continue;
      const v = (w.data && (w.data.summary || w.data)) || {};
      const has = FIELD_NAMES.filter(([k]) => num(v[k])).map(([, label]) => label);
      if (has.length) { best = w.day; fields = has; }
    }
    if (!best) continue;
    const at = new Date(best + 'T12:00:00').getTime();
    const day = dayText(at, now);
    const list = fields.join(', ');
    // Recovery data is only useful when it is fresh: more than two days without any is worth a look.
    const health = { at, text: `${list[0].toUpperCase()}${list.slice(1)} · ${day}`, stale: dayStart(now) - dayStart(at) > 2.5 * 86400000 };
    out[src] = out[src] ? { ...health, text: `${health.text} · ${out[src].text.toLowerCase()}` } : health;
  }
  return out;
}
