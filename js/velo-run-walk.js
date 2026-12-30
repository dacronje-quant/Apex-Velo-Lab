/**
 * APEX VELO // LAB - Run and walk analytics (pure JS, no DOM, no Chart.js).
 *
 * Reads the runs, walks and hikes in the history (imported from Strava or a file) as whole sessions: distance,
 * moving time, pace, heart rate and distance per heartbeat, per session, per week and as all-time records.
 * There are no splits: a session's pace is its average pace.
 */
class VeloRunWalk {
  static DAY = 86400000;
  /** Shorter sessions say little about pace (a few minutes to the shop), so they never set a pace record. */
  static MIN_PACE_KM = 1;

  static num(v) { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; }

  static dayKey(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  static weekStart(d) {
    const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
    return x;
  }

  /** 'run', 'walk' (hikes too) or '' for everything else. */
  static kindOf(r) { return r && (r.activityType === 'run' || r.activityType === 'walk') ? r.activityType : ''; }

  /**
   * The sessions, oldest first. A session that is in the history twice (recorded or imported from a file and linked to
   * Strava, and imported from Strava as well) counts once.
   * @param {'all'|'run'|'walk'} kind
   */
  static sessions(history, kind = 'all') {
    const N = VeloRunWalk.num, out = [];
    const linked = new Set((history || []).filter(r => r && r.source !== 'Strava' && r.strava && r.strava.activityId).map(r => String(r.strava.activityId)));
    for (const r of history || []) {
      const k = VeloRunWalk.kindOf(r), ms = r && Date.parse(r.date);
      if (!k || (kind !== 'all' && k !== kind) || !Number.isFinite(ms)) continue;
      if (r.source === 'Strava' && linked.has(String(r.stravaActivityId || ''))) continue;
      const sec = N(r.duration), km = N(r.distanceKm) || N(r.totalDistanceMeters) / 1000, hr = N(r.avgHr);
      out.push({
        id: r.id, ms, date: r.date, kind: k, hike: /hik/i.test(r.sportType || ''), title: r.title || (k === 'run' ? 'Run' : 'Walk'),
        sec, km, hr, maxHr: N(r.maxHr), kcal: N(r.totalCalories),
        pace: km > 0 && sec > 0 ? sec / km : 0,                        // seconds per km
        perBeat: km > 0 && sec > 0 && hr > 0 ? km * 1000 / (hr * sec / 60) : 0 // metres per heartbeat
      });
    }
    return out.sort((a, b) => a.ms - b.ms);
  }

  static inWindow(sessions, days, now = new Date()) {
    const end = now.getTime();
    return sessions.filter(s => s.ms <= end && (!(days > 0) || s.ms >= end - days * VeloRunWalk.DAY));
  }

  /** Pace over all sessions together: total time over total distance, of those that have both. */
  static totals(sessions) {
    const paced = sessions.filter(s => s.pace > 0), beats = sessions.filter(s => s.perBeat > 0);
    const sum = (list, f) => list.reduce((t, s) => t + f(s), 0);
    const km = sum(sessions, s => s.km), heartbeats = sum(beats, s => s.hr * s.sec / 60);
    return {
      sessions: sessions.length, km, sec: sum(sessions, s => s.sec),
      longest: sessions.reduce((m, s) => (s.km > (m ? m.km : 0) ? s : m), null),
      pace: paced.length ? sum(paced, s => s.sec) / sum(paced, s => s.km) : 0,
      perBeat: heartbeats ? sum(beats, s => s.km * 1000) / heartbeats : 0
    };
  }

  /** This period against the same length before it (prev is null for all time, or when nothing was done then). */
  static kpis(sessions, days = 182, now = new Date()) {
    const cur = VeloRunWalk.totals(VeloRunWalk.inWindow(sessions, days, now));
    if (!(days > 0)) return { cur, prev: null };
    const from = now.getTime() - 2 * days * VeloRunWalk.DAY, to = now.getTime() - days * VeloRunWalk.DAY;
    const prev = VeloRunWalk.totals(sessions.filter(s => s.ms >= from && s.ms < to));
    return { cur, prev: prev.sessions ? prev : null };
  }

  static bucket(start, label) {
    const zero = () => ({ km: 0, hours: 0, sessions: 0 });
    return { start, key: VeloRunWalk.dayKey(start), label, run: zero(), walk: zero(), km: 0, hours: 0, sessions: 0, ids: [] };
  }

  static fill(buckets, sessions, startOf) {
    const byKey = new Map(buckets.map(b => [b.key, b]));
    for (const s of sessions) {
      const b = byKey.get(VeloRunWalk.dayKey(startOf(new Date(s.ms))));
      if (!b) continue;
      for (const t of [b, b[s.kind]]) { t.km += s.km; t.hours += s.sec / 3600; t.sessions += 1; }
      b.ids.push(s.id);
    }
    return buckets;
  }

  /** Weeks (from Monday) up to this one, empty weeks included. weeks 0 = since the first session. */
  static weekly(sessions, weeks = 26, now = new Date()) {
    const R = VeloRunWalk, last = R.weekStart(now), buckets = [];
    const first = weeks > 0 ? new Date(last.getFullYear(), last.getMonth(), last.getDate() - (weeks - 1) * 7)
      : sessions.length ? R.weekStart(new Date(sessions[0].ms)) : last;
    for (let d = new Date(first); d <= last; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7))
      buckets.push(R.bucket(d, d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })));
    return R.fill(buckets, sessions, R.weekStart);
  }

  static monthly(sessions, now = new Date()) {
    const R = VeloRunWalk, startOf = (d) => new Date(d.getFullYear(), d.getMonth(), 1), buckets = [];
    for (let d = startOf(sessions.length ? new Date(sessions[0].ms) : now); d <= now; d = new Date(d.getFullYear(), d.getMonth() + 1, 1))
      buckets.push(R.bucket(d, d.toLocaleDateString('en-US', { month: 'short', year: '2-digit' })));
    return R.fill(buckets, sessions, startOf);
  }

  /** This week so far, and the average of the four full weeks before it. */
  static thisWeek(sessions, now = new Date()) {
    const w = VeloRunWalk.weekly(sessions, 5, now), before = w.slice(0, 4);
    return { km: w[4].km, sessions: w[4].sessions, usualKm: before.reduce((t, b) => t + b.km, 0) / 4 };
  }

  /** Riegel's formula: the time over another distance at the same effort. An estimate, best between 1.5 km and a marathon. */
  static predict(s, km) { return s.sec * Math.pow(km / s.km, 1.06); }

  /** All-time bests of the given sessions. */
  static records(sessions) {
    const R = VeloRunWalk, runs = sessions.filter(s => s.kind === 'run'), walks = sessions.filter(s => s.kind === 'walk');
    const max = (list, f) => list.reduce((m, s) => (f(s) > (m ? f(m) : 0) ? s : m), null);
    const fastest = (list, km) => list.filter(s => s.pace > 0 && s.km >= km).reduce((m, s) => (!m || s.pace < m.pace ? s : m), null);
    const from = runs.filter(s => s.sec > 0 && s.km >= 1.5 && s.km <= 42.5).reduce((m, s) => (!m || R.predict(s, 5) < R.predict(m, 5) ? s : m), null);
    // The same run can be the fastest over several distances: only the longest distance it holds is worth a line.
    const fast = [];
    for (const km of [10, 5, 3, R.MIN_PACE_KM]) { const s = fastest(runs, km); if (s && !fast.some(f => f.s.id === s.id)) fast.unshift({ km, s }); }
    const weeks = sessions.length ? R.weekly(sessions, 0, new Date(sessions[sessions.length - 1].ms)) : [];
    let streak = 0, run = 0;
    for (const w of weeks) { run = w.sessions ? run + 1 : 0; streak = Math.max(streak, run); }
    return {
      longestRun: max(runs, s => s.km), longestWalk: max(walks, s => s.km), fastestRuns: fast, fastestWalk: fastest(walks, R.MIN_PACE_KM),
      fiveK: from ? { sec: R.predict(from, 5), from } : null,
      bestWeek: max(weeks, w => w.km), weekStreak: streak
    };
  }

  /** 7:59 (minutes and seconds per km); '--' without a pace. */
  static fmtPace(sec) {
    const s = Math.round(Number(sec) || 0);
    return s > 0 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : '--';
  }

  static fmtKm(km) { return `${(Math.round(km * 100) / 100).toFixed(km >= 100 ? 0 : km >= 10 ? 1 : 2)} km`; }
}

if (typeof window !== 'undefined') window.VeloRunWalk = VeloRunWalk;
if (typeof module !== 'undefined') module.exports = VeloRunWalk;
