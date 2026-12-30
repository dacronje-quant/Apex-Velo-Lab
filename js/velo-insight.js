/**
 * APEX VELO // LAB - Post-ride insight (pure maths, no DOM, no storage).
 *
 *  - decoupling():  aerobic decoupling (Pw:HR drift) of a steady ride.
 *  - peaksOf():     best average power for the medal durations.
 *  - medals():      gold = all-time best, silver = best this year, bronze = best in 90 days
 *                   (always against rides BEFORE this one, so a ride's medals never change later).
 *  - ftpEvidence(): what one ride says about FTP (best 20 min x 0.95 or best 60 min, steadiness, HR).
 *  - ftpSuggestion(): whether to suggest a higher FTP - conservative: one ride is enough only when
 *                   it was steady AND heart rate shows a hard effort; otherwise a second ride within
 *                   21 days must confirm it, and the lower of the two is suggested.
 */
class VeloInsight {
  static MEDAL_DURATIONS = [5, 60, 300, 1200, 3600];
  static MEDAL_LABELS = ['5 s', '1 min', '5 min', '20 min', '60 min'];
  static DAY = 86400000;

  static hasSamples(r) { return !!(r && Array.isArray(r.samples) && r.samples.length >= 5); }

  // ------------------------------------------------------------ decoupling --
  /**
   * Heart-rate drift of a ride, by the kind of ride:
   *   kind 'steady'    decoupling():    Pw:HR, power per heartbeat in the first against the second half of the steady part.
   *   kind 'intervals' intervalDrift(): heart rate at the same power, first against last matching effort.
   * The two are different measurements: the 5% base-fitness bands belong to 'steady' only.
   * Returns the 'ok' result of one of them, or { status, why } with why = the reason for the rider (DRIFT_WHY).
   */
  static hrDrift(samples) {
    const series = VeloInsight.driftSeries(samples), steady = VeloInsight.decoupling(samples, series);
    return VeloInsight.driftOf(steady, steady.status === 'not-steady' ? VeloInsight.intervalDrift(samples, series) : null);
  }

  /** hrDrift from its two parts, as a ride's summary keeps them. */
  static driftOf(steady, reps) {
    if (steady.status === 'ok') return steady;
    if (reps && reps.status === 'ok') return reps;
    return { status: steady.status, why: VeloInsight.DRIFT_WHY[steady.status === 'not-steady' && reps ? reps.status : steady.status] || VeloInsight.DRIFT_WHY['no-efforts'] };
  }

  static DRIFT_WHY = {
    'too-short': 'needs at least 20 minutes with power and heart rate after the warm-up',
    'no-hr': 'no heart rate recorded',
    'no-efforts': 'neither a steady ride nor one with clear efforts and recoveries',
    'no-repeats': 'no efforts alike enough to compare (same power, 2½ minutes or longer)'
  };

  /**
   * 1 Hz power and heart rate for the drift maths. Left out (NaN / 0): power 0 while the cranks turn (a dropout;
   * coasting stays 0 W), heart rate outside 40-230 or stuck on one value for 2 min before it jumps (a strap without contact),
   * and heart rate in the 2 min after a stop of over 30 s, while it climbs back.
   */
  static driftSeries(samples) {
    const s = VeloMetrics.toOneHz(samples), n = s.length;
    const power = new Float64Array(n), hr = new Float64Array(n), pause = new Float64Array(n);
    const gap = (a, b) => (Number.isFinite(Number(a)) && Number.isFinite(Number(b)) ? Number(b) - Number(a) : 0);
    for (let i = 0; i < n; i++) {
      const x = s[i], w = x.power === null || x.power === undefined || x.power === '' ? NaN : Number(x.power), h = Number(x.hr);
      power[i] = w > 0 ? w : w <= 0 && !(Number(x.cadence) >= 30) ? 0 : NaN;
      hr[i] = h >= 40 && h <= 230 ? h : 0;
      if (i && VeloMetrics.isSampleBreak(s[i - 1], x)) pause[i] = Math.max(1, gap(s[i - 1].time, x.time) - 1, gap(s[i - 1].timestamp, x.timestamp) / 1000 - 1);
    }
    for (let i = 0, j; i < n; i = j) {
      for (j = i + 1; j < n && hr[j] === hr[i];) j++;
      if (j - i >= 120 && j < n && Math.abs(hr[j] - hr[i]) >= 5) hr.fill(0, i, j);
    }
    for (let i = 1; i < n; i++) if (pause[i] > 30) hr.fill(0, i, Math.min(n, i + 120));
    return { n, power, hr, pause };
  }

  // ------------------------------------------------------------ steady rides --
  /**
   * Aerobic decoupling (Pw:HR) of a steady ride: how much power per heartbeat fell from the first to the second half.
   * Measured on the ride's longest steady part, so a warm-up ramp, a cool-down or a hard finish is left out instead of
   * spoiling it. The part starts after 10 min (5 min in rides of 35 min or less, in between for 35-40 min), once power has been at its
   * level for 3 min (heart rate lags), lasts 20 min or more and covers at least half of the ride after the warm-up, with
   *  - variability index at most 1.05, and 90% of its minutes within 20% of its average power. Minutes, not seconds:
   *    pedalling noise alone is about 20 W a second, which at 110 W already is 20%;
   *  - both halves within 3% power. Heart rate is not proportional to power, so each 1% of difference would show up
   *    as about 0.65% of drift that is not there;
   *  - heart rate for 90% of each half, no stop over 5 min, and nothing clearly harder before it.
   * Returns { status: 'ok', kind: 'steady', pct, level, tier, label, minutes, vi, from, to (s), hr1, hr2, w1, w2 }
   * or { status: 'too-short' | 'no-hr' | 'not-steady' }.
   */
  static decoupling(samples, series = VeloInsight.driftSeries(samples)) {
    const { n, power, hr, pause } = series;
    if (n < 1200) return { status: 'too-short' };
    const N = Math.floor(n / 60), warm = Math.min(10, Math.max(5, N - 30));
    // Running sums (seconds with both power and heart rate; 30 s power to the 4th for NP) and the mean power per minute.
    const cnt = new Float64Array(n + 1), sumP = new Float64Array(n + 1), sumH = new Float64Array(n + 1), sum4 = new Float64Array(n + 1), cnt4 = new Float64Array(n + 1), stop = new Float64Array(n + 1);
    for (let i = 0, acc = 0, run = 0; i < n; i++) {
      const w = power[i] || 0, both = hr[i] > 0 && power[i] >= 0;
      if (pause[i]) { acc = 0; run = 0; }
      acc += w; run++;
      if (run > 30) acc -= power[i - 30] || 0;
      cnt[i + 1] = cnt[i] + (both ? 1 : 0);
      sumP[i + 1] = sumP[i] + (both ? w : 0);
      sumH[i + 1] = sumH[i] + (both ? hr[i] : 0);
      sum4[i + 1] = sum4[i] + (run >= 30 ? (acc / 30) ** 4 : 0);
      cnt4[i + 1] = cnt4[i] + (run >= 30 ? 1 : 0);
      stop[i + 1] = stop[i] + (pause[i] > 300 ? 1 : 0);
    }
    const timed = cnt[n] - cnt[warm * 60];
    if (!hr.some(h => h > 0)) return { status: 'no-hr' };
    if (timed < 1080 || N < warm + 20) return { status: 'too-short' };
    const minute = Array.from({ length: N }, (_, k) => {
      let sum = 0, c = 0;
      for (let i = k * 60; i < k * 60 + 60; i++) if (power[i] >= 0) { sum += power[i]; c++; }
      return c >= 30 ? sum / c : 0;
    });
    const over = (sums, a, b) => sums[b] - sums[a];
    let best = null;
    for (let len = N - warm; len >= Math.max(20, (N - warm) / 2) && !best; len--) for (let k = warm; k + len <= N; k++) {
      const a = k * 60, m = a + len * 30, b = a + len * 60, c1 = over(cnt, a, m), c2 = over(cnt, m, b);
      if (Math.min(c1, c2) < len * 27 || over(stop, a, b)) continue;
      const w1 = over(sumP, a, m) / c1, w2 = over(sumP, m, b) / c2, avg = (w1 + w2) / 2, uneven = Math.abs(w1 - w2) / Math.max(w1, w2);
      const vi = (over(sum4, a, b) / Math.max(1, over(cnt4, a, b))) ** 0.25 / avg;
      if (!(uneven <= 0.03) || !(vi <= 1.05) || (best && best.uneven <= uneven)) continue;
      const at = (j) => Math.abs(minute[j] - avg) <= avg * 0.2;
      if (!at(k - 3) || !at(k - 2) || !at(k - 1) || !at(k) || !at(k + len - 1)) continue;
      let near = 0, harder = false;
      for (let j = k; j < k + len; j++) if (at(j)) near++;
      for (let j = 2; j < k; j++) if (minute[j] + minute[j - 1] + minute[j - 2] > avg * 3.6) harder = true;
      if (near < len * 0.9 || harder) continue;
      best = { uneven, vi, a, b, len, w1, w2, h1: over(sumH, a, m) / c1, h2: over(sumH, m, b) / c2 };
    }
    if (!best) return { status: 'not-steady' };
    const { w1, w2, h1, h2 } = best, ef1 = w1 / h1, ef2 = w2 / h2;
    const pct = Math.round(((ef1 - ef2) / ef1) * 1000) / 10, band = VeloInsight.decouplingBand(pct);
    return {
      status: 'ok', kind: 'steady', pct, level: band.level, tier: band.tier, label: band.label, minutes: best.len, vi: Math.round(best.vi * 100) / 100,
      from: best.a, to: best.b, hr1: Math.round(h1), hr2: Math.round(h2), w1: Math.round(w1), w2: Math.round(w2)
    };
  }

  // ---------------------------------------------------------- interval rides --
  /** How heart rate answers a small difference in power: 1% more power, about 0.35% more heart rate. Evens out efforts a few watts apart. */
  static HR_PER_POWER = 0.35;

  /**
   * Heart-rate drift of a ride with repeated efforts: heart rate at the same power in the last against the first
   * matching effort. Works from power alone, so rides without targets count too.
   *  - Efforts: power smoothed over 105 s (30/15s, 40/20s and over-unders become one long effort) above the level that
   *    best splits the ride into effort and recovery. Rides without such a split (outdoor riding) are not measured.
   *  - Alike: average power within 6% and length within 10%, compared over the seconds they all have (150 s or more). Of all
   *    sets of alike efforts the one with the most repeats, time and power is used: three efforts, or two of 6 min and more.
   *  - Heart rate counts from half-way into the effort (3 min at most), when it has caught up with power.
   *  - With four or more efforts the first is left out: heart rate still climbs from one effort to the next because the
   *    body is warming up, which is not drift.
   *  - A straight line through the efforts gives the first and last value, so one odd effort does not decide.
   * Returns { status: 'ok', kind: 'intervals', pct, bpm, level, tier, label, reps, skipped, sec, watts, hr1, hr2, minutes, efforts: [{ at, sec, watts, hr }] }
   * or { status: 'too-short' | 'no-hr' | 'no-efforts' | 'no-repeats' }.
   */
  static intervalDrift(samples, series = VeloInsight.driftSeries(samples)) {
    const { n, power, hr } = series;
    if (n < 1200) return { status: 'too-short' };
    if (!hr.some(h => h > 0)) return { status: 'no-hr' };
    const load = VeloInsight.driftLoad(series), split = VeloInsight.twoLevels(load.subarray(300));
    if (!split || split.share < 0.72 || split.high < split.low * 1.3) return { status: 'no-efforts' };
    const mean = (values, a, b, ok) => {
      let sum = 0, c = 0;
      for (let i = a; i < b; i++) if (ok(values[i])) { sum += values[i]; c++; }
      return { v: c ? sum / c : 0, share: c / Math.max(1, b - a) };
    };
    const runs = [];
    for (let i = 0, j; i < n; i = j) {
      for (j = i + 1; j < n && load[j] >= split.at === load[i] >= split.at && !(series.pause[j] > 30);) j++;
      if (load[i] >= split.at && j - i >= 150 && i >= 240) runs.push({ a: i, len: j - i });
    }
    let best = null;
    for (const one of runs) {
      const level = mean(power, one.a, one.a + one.len, w => w >= 0).v;
      const alike = runs.filter(r => r.len >= one.len * 0.9 && Math.abs(mean(power, r.a, r.a + Math.min(r.len, one.len), w => w >= 0).v / level - 1) <= 0.06);
      const len = Math.min(...alike.map(r => r.len)), skip = Math.min(180, Math.round(len / 2)), read = len - skip;
      const set = [];
      for (const r of alike) {
        const w = mean(power, r.a, r.a + len, x => x >= 0), h = mean(hr, r.a + skip, r.a + len, x => x > 0);
        if (w.share >= 0.9 && h.share >= 0.8) set.push({ at: r.a, sec: len, t: r.a + (skip + len) / 2, watts: w.v, hr: h.v });
      }
      const used = set.length >= 4 ? set.slice(1) : set;
      if (used.length < 2 || (used.length === 2 && read < 180)) continue;
      const score = (set.length - 1) * Math.sqrt(read) * level;
      if (!best || score > best.score) best = { score, used, len, skipped: set.length - used.length };
    }
    if (!best) return { status: 'no-repeats' };
    const { used } = best, k = used.length, avg = (f) => used.reduce((sum, r) => sum + f(r), 0) / k;
    const watts = avg(r => r.watts), even = (r) => r.hr * (watts / r.watts) ** VeloInsight.HR_PER_POWER;
    const tm = avg(r => r.t), hm = avg(even), slope = avg(r => (r.t - tm) * (even(r) - hm)) / avg(r => (r.t - tm) ** 2);
    const h1 = hm + slope * (used[0].t - tm), h2 = hm + slope * (used[k - 1].t - tm);
    const pct = Math.round((1 - h1 / h2) * 1000) / 10; // power per heartbeat lost, as in decoupling()
    return {
      status: 'ok', kind: 'intervals', pct, bpm: Math.round(h2 - h1), ...VeloInsight.intervalDriftBand(pct), reps: k, skipped: best.skipped, sec: best.len, watts: Math.round(watts),
      hr1: Math.round(h1), hr2: Math.round(h2), minutes: Math.round((used[k - 1].t - used[0].t) / 60),
      efforts: used.map(r => ({ at: r.at, sec: r.sec, watts: Math.round(r.watts), hr: Math.round(r.hr) }))
    };
  }

  /** Bands for interval sessions. Heart rate normally climbs over repeated hard efforts; these are rules of thumb, not the 5% base-fitness line. */
  static intervalDriftBand(pct) {
    if (pct < 2) return { level: 'good', tier: 'held', label: 'heart rate held' };
    if (pct <= 6) return { level: 'mild', tier: 'usual', label: 'usual rise over intervals' };
    return { level: 'high', tier: 'strong', label: 'strong rise - fatigue, heat or fluids' };
  }

  /** Power averaged over 45 s and again over 60 s (both centred), so on/off patterns of up to a minute become one level. Stops of over 30 s split it. */
  static driftLoad({ n, power, pause }) {
    const out = new Float64Array(n);
    for (let a = 0, b; a < n; a = b) {
      for (b = a + 1; b < n && !(pause[b] > 30);) b++;
      let x = Array.from(power.subarray(a, b)), last = 0;
      x = x.map(w => (w >= 0 ? (last = w) : last));
      for (const span of [45, 60]) {
        const sums = [0], half = span >> 1;
        x.forEach((w, i) => sums.push(sums[i] + w));
        x = x.map((_, i) => { const from = Math.max(0, i - half), to = Math.min(x.length, i + span - half); return (sums[to] - sums[from]) / (to - from); });
      }
      out.set(x, a);
    }
    return out;
  }

  /**
   * The level that best splits values into two groups (Otsu's method): { at, low, high, share } with the group means and
   * the share of the variance the split explains (about 0.64 for one bell-shaped group, 0.8-0.95 for effort and recovery).
   */
  static twoLevels(values) {
    const n = values.length, min = values.reduce((a, b) => Math.min(a, b), Infinity), max = values.reduce((a, b) => Math.max(a, b), -Infinity);
    if (n < 2 || !(max > min)) return null;
    const BINS = 128, width = (max - min) / BINS, count = new Array(BINS).fill(0), sum = new Array(BINS).fill(0);
    let total = 0, squares = 0;
    for (const v of values) { const k = Math.min(BINS - 1, Math.floor((v - min) / width)); count[k]++; sum[k] += v; total += v; }
    for (const v of values) squares += (v - total / n) ** 2;
    let best = null;
    for (let k = 0, c = 0, s = 0; k < BINS - 1; k++) {
      c += count[k]; s += sum[k];
      if (!c || c === n) continue;
      const low = s / c, high = (total - s) / (n - c), between = (c * (n - c) * (high - low) ** 2) / n;
      if (!best || between > best.between) best = { between, at: min + (k + 1) * width, low, high };
    }
    return best && { at: best.at, low: best.low, high: best.high, share: best.between / squares };
  }

  /**
   * Four bands. Under 5% is the usual "aerobically coupled" line; 3.5% or less is the stricter
   * "base consolidated" tier. level (good / mild / high) drives the colour, tier the wording.
   */
  static decouplingBand(pct) {
    if (pct <= 3.5) return { level: 'good', tier: 'consolidated', label: 'base consolidated' };
    if (pct < 5) return { level: 'good', tier: 'coupled', label: 'coupled' };
    if (pct <= 8) return { level: 'mild', tier: 'mild', label: 'mild drift' };
    return { level: 'high', tier: 'high', label: 'decoupled - fatigue, heat or dehydration' };
  }

  // ---------------------------------------------------------- ride analysis --
  /** Seconds in each Coggan power zone (Z1-Z7) for 1 Hz samples. */
  static timeInZones(samples, ftp) {
    const z = [0, 0, 0, 0, 0, 0, 0];
    if (!ftp) return z;
    (samples || []).forEach(s => { z[VeloMetrics.zoneForPct(((Number(s.power) || 0) / ftp) * 100).idx - 1]++; });
    return z;
  }

  /**
   * Longest stretch held on target (+/-5%) without a break. Uses 3 s average power so a single
   * noisy sample does not break a stretch; any second off target ends it. Needs a target.
   * Returns { seconds, from, target } or null.
   */
  static longestOnTarget(samples) {
    const n = (samples || []).length;
    if (n < 10) return null;
    let best = null, runStart = -1, tSum = 0, segmentStart = 0;
    const p = samples.map(s => Number(s.power) || 0);
    const finishRun = end => {
      if (runStart < 0) return;
      const len = end - runStart;
      if (!best || len > best.seconds) best = { seconds: len, from: runStart, target: Math.round(tSum / len) };
      runStart = -1;
    };
    for (let i = 0; i <= n; i++) {
      const s = samples[i];
      if (VeloMetrics.isSampleBreak(samples[i - 1], s)) { finishRun(i); segmentStart = i; }
      const t = s ? Number(s.target) || 0 : 0;
      let on = false;
      if (t > 0) {
        const a = i - segmentStart >= 2 ? (p[i] + p[i - 1] + p[i - 2]) / 3 : p[i];
        on = Math.abs(a - t) <= t * 0.05;
      }
      if (on) {
        if (runStart < 0) { runStart = i; tSum = 0; }
        tSum += t;
      } else finishRun(i);
    }
    return best && best.seconds >= 10 ? best : null;
  }

  /**
   * Heart-rate recovery: how far HR falls in the 60 s after each hard effort that took HR to
   * 85% of max or more. A hard effort is a run of at least 30 s at >= 88% FTP (by target when
   * the ride has targets, else by 10 s power), followed by at least 60 s of easier riding.
   * In ERG you keep pedalling during recovery, so this is HR drop under a light load - compare
   * repeats within a ride, not across rides.
   * Returns { efforts: [{ n, at, hrEnd, hr60, drop }], slowing, first, last } or null.
   */
  static hrRecovery(samples, ftp, maxHr) {
    const n = (samples || []).length;
    if (n < 180 || !ftp || !maxHr) return null;
    const hr = samples.map(s => Number(s.hr) || 0);
    if (hr.filter(v => v > 0).length < n * 0.5) return null;
    const useTarget = samples.filter(s => Number(s.target) > 0).length > n * 0.5;
    const pw = samples.map(s => Number(s.power) || 0);
    const hard = new Array(n).fill(false);
    const segments = [];
    let acc = 0, segment = 0, runStart = 0;
    for (let i = 0; i < n; i++) {
      if (VeloMetrics.isSampleBreak(samples[i - 1], samples[i])) { acc = 0; segment++; runStart = i; }
      segments[i] = segment;
      if (useTarget) hard[i] = (Number(samples[i].target) || 0) >= ftp * 0.88;
      else {
        acc += pw[i] - (i - runStart >= 10 ? pw[i - 10] : 0);
        hard[i] = i - runStart >= 9 && acc / 10 >= ftp * 0.88;
      }
    }
    const avgHr = (a, b) => { const v = hr.slice(Math.max(0, a), Math.min(n, b)).filter(x => x > 0); return v.length ? v.reduce((x, y) => x + y, 0) / v.length : 0; };
    const efforts = [];
    let i = 0;
    while (i < n) {
      if (!hard[i]) { i++; continue; }
      let j = i;
      while (j < n && hard[j] && segments[j] === segments[i]) j++;
      const end = j; // first easy second
      if (end - i >= 30 && end + 60 <= n && segments[Math.min(n - 1, end + 62)] === segments[i] && !hard.slice(end, end + 60).some(Boolean)) {
        const peak = VeloMetrics.stats(hr.slice(i, Math.min(n, end + 10))).max;
        const hrEnd = Math.round(avgHr(end - 3, end + 2));
        const hr60 = Math.round(avgHr(end + 58, end + 63));
        if (peak >= maxHr * 0.85 && hrEnd > 0 && hr60 > 0) efforts.push({ n: efforts.length + 1, at: end, hrEnd, hr60, drop: hrEnd - hr60 });
      }
      i = end;
    }
    if (!efforts.length) return null;
    const first = efforts[0].drop, last = efforts[efforts.length - 1].drop;
    // Slowing: with 3+ repeats, the last recovery is at least 25% (and 5 bpm) smaller than the first.
    const slowing = efforts.length >= 3 && first > 0 && last <= first * 0.75 && first - last >= 5;
    return { efforts, slowing, first, last };
  }

  /** Average pedalling torque (N·m) while pedalling: power / crank angular speed. */
  static avgTorque(samples) {
    let sum = 0, cnt = 0;
    (samples || []).forEach(s => {
      const p = Number(s.power) || 0, c = Number(s.cadence) || 0;
      if (p > 0 && c >= 20) { sum += (p * 60) / (2 * Math.PI * c); cnt++; }
    });
    return cnt >= 30 ? Math.round((sum / cnt) * 10) / 10 : null;
  }

  // ---------------------------------------------------------------- medals --
  /** Best average power for each medal duration (null when the ride is shorter). */
  static peaksOf(samples) {
    const p = VeloMetrics.toOneHz(samples);
    return VeloInsight.MEDAL_DURATIONS.map(d => VeloMetrics.bestRollingAvg(p, d));
  }

  /**
   * Medals for one ride against earlier rides.
   *   ride:    { id, date, peaks }       history: [{ id, date, peaks }]  (rides with samples)
   *   archive: all-time bests per MEDAL_DURATIONS from before the app (HealthFit), or null
   * Returns [{ i, label, watts, medal: 'gold'|'silver'|'bronze', prev }] - one per duration at most.
   */
  static medals(ride, history, archive = null) {
    const t = Date.parse(ride.date);
    if (!ride.peaks || !Number.isFinite(t)) return [];
    const year = new Date(t).getFullYear();
    const before = (history || []).filter(r => r.id !== ride.id && r.peaks && Date.parse(r.date) < t);
    const out = [];
    VeloInsight.MEDAL_DURATIONS.forEach((d, i) => {
      const w = ride.peaks[i];
      if (!(w > 0)) return;
      const best = (list) => list.reduce((m, r) => Math.max(m, Number(r.peaks[i]) || 0), 0);
      const allTime = Math.max(best(before), Number(archive && archive[i]) || 0);
      const thisYear = best(before.filter(r => new Date(Date.parse(r.date)).getFullYear() === year));
      const last90 = best(before.filter(r => t - Date.parse(r.date) <= 90 * VeloInsight.DAY));
      let medal = null, prev = 0;
      if (w > allTime) { medal = 'gold'; prev = allTime; }
      else if (w > thisYear) { medal = 'silver'; prev = thisYear; }
      else if (w > last90) { medal = 'bronze'; prev = last90; }
      if (medal) out.push({ i, label: VeloInsight.MEDAL_LABELS[i], watts: w, medal, prev: prev || null });
    });
    return out;
  }

  static medalTitle(m, year) {
    const what = m.medal === 'gold' ? 'All-time best' : m.medal === 'silver' ? `Best of ${year}` : 'Best in 90 days';
    return `${what} ${m.label}: ${m.watts} W${m.prev ? ` (was ${m.prev} W)` : ''}`;
  }

  // --------------------------------------------------- interval breakdown --
  /**
   * One row per step (split where the recorded target changes): duration, target, average power,
   * execution %, and - for steps of 60 s or more - cadence fade and heart-rate rise between the
   * first and last third of the step. `work` = a step at or above 88% FTP.
   */
  static intervalRows(samples, ftp) { return VeloInsight.intervalWork(VeloInsight.intervalSteps(samples), ftp); }

  /** The rows of intervalRows without `work` / `iv`, which depend on the FTP (kept per ride). */
  static intervalSteps(samples) {
    const segs = [];
    let cur = null;
    (samples || []).forEach((s, i, all) => {
      if (!cur || s.target !== cur.target || VeloMetrics.isSampleBreak(all[i - 1], s)) { cur = { target: s.target, samples: [] }; segs.push(cur); }
      cur.samples.push(s);
    });
    const mean = (arr) => { const v = arr.filter(x => x > 0); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
    return segs.filter(g => g.samples.length >= 5).map((g, i) => {
      const n = g.samples.length, third = Math.floor(n / 3);
      const avgP = Math.round(g.samples.reduce((a, s) => a + (Number(s.power) || 0), 0) / n);
      const cad = (arr) => mean(arr.map(s => Number(s.cadence) || 0));
      const hr = (arr) => mean(arr.map(s => Number(s.hr) || 0));
      const long = n >= 60;
      const first = g.samples.slice(0, third), last = g.samples.slice(n - third);
      const cadFade = long && cad(first) && cad(last) ? Math.round(cad(last) - cad(first)) : null;
      const hrRise = long && hr(first) && hr(last) ? Math.round(hr(last) - hr(first)) : null;
      // Heart rate takes about 3 min to catch up with power: drift inside a step is what it still rises after that.
      const settled = n >= 480 ? g.samples.slice(180) : [], part = Math.floor(settled.length / 3);
      const hrDrift = part && hr(settled.slice(0, part)) && hr(settled.slice(-part)) ? Math.round(hr(settled.slice(-part)) - hr(settled.slice(0, part))) : null;
      const target = Number(g.target) || 0;
      return {
        n: i + 1, sec: n, target, avgP, pctOfTarget: target ? Math.round((avgP / target) * 100) : null,
        execution: VeloMetrics.complianceScore(g.samples),
        cadence: cad(g.samples) ? Math.round(cad(g.samples)) : null, cadFade,
        hr: hr(g.samples) ? Math.round(hr(g.samples)) : null, hrRise, hrDrift
      };
    });
  }

  /** Marks the hard steps (`work`: target at or above 88% FTP) and numbers them (`iv`). */
  static intervalWork(steps, ftp) {
    return (steps || []).map(r => ({ ...r, work: ftp > 0 && r.target >= ftp * 0.88 }))
      .map((r, _, all) => ({ ...r, iv: r.work ? all.filter(x => x.work && x.n <= r.n).length : null }));
  }

  /** Free, deterministic breakdown (always shown); the AI coach can add a richer one. drift = hrDrift() of the ride. */
  static offlineBreakdown(rows, drift = null) {
    const work = rows.filter(r => r.work);
    if (!work.length) return ['No hard steps (88% FTP or more) in this ride - nothing to break down.'];
    const lines = [];
    const locked = work.filter(r => r.pctOfTarget !== null && Math.abs(r.pctOfTarget - 100) <= 2);
    // Hard steps are named "Interval k" (k-th hard effort) with the step number of the workout in brackets.
    const name = (r) => `Interval ${r.iv} (step ${r.n})`;
    if (locked.length === work.length) lines.push(`All ${work.length} intervals were within 2% of target.`);
    else if (locked.length) lines.push(`Intervals ${locked.map(r => r.iv).join(', ')} were within 2% of target.`);
    work.filter(r => r.pctOfTarget !== null && r.pctOfTarget < 97).forEach(r => lines.push(`${name(r)} came in under target: ${r.avgP} W of ${r.target} W (${r.pctOfTarget}%).`));
    work.filter(r => r.cadFade !== null && r.cadFade <= -5).forEach(r => lines.push(`${name(r)}: cadence faded ${-r.cadFade} rpm from the first to the last third - a sign of muscular fatigue.`));
    work.filter(r => r.hrDrift >= 6).forEach(r => lines.push(`${name(r)}: heart rate rose another ${r.hrDrift} bpm after the first 3 minutes at steady power (cardiac drift) - think fuelling, fluids and cooling.`));
    if (drift && drift.kind === 'intervals' && drift.pct >= 2) lines.push(`At the same power (about ${drift.watts} W) heart rate rose from ${drift.hr1} to ${drift.hr2} bpm between the ${drift.skipped ? 'second' : 'first'} and the last of ${drift.reps + drift.skipped} matching efforts (${drift.pct}%).`);
    if (lines.length === 1 && locked.length === work.length) lines.push('No cadence fade or heart-rate drift worth noting - well paced.');
    return lines;
  }

  /** Compact prompt for the AI coach: the step table only (no raw samples), plain-text answer. */
  static breakdownPrompt(rows, meta = {}) {
    const head = 'step | interval | secs | target W | avg W | % of target | execution % | cadence | cadence fade (last-first third) | HR | HR rise';
    const table = rows.map(r => [r.n, r.iv ?? 'recovery/easy', r.sec, r.target || '-', r.avgP, r.pctOfTarget ?? '-', r.execution ?? '-', r.cadence ?? '-', r.cadFade ?? '-', r.hr ?? '-', r.hrRise ?? '-'].join(' | ')).join('\n');
    return [
      'You are a cycling coach reviewing an indoor ERG workout from its per-step data.',
      `Workout: ${meta.title || 'workout'}; FTP ${meta.ftp || '?'} W; duration ${meta.minutes || '?'} min${meta.avgHr ? `; avg HR ${meta.avgHr}` : ''}${meta.maxHr ? `; rider max HR ${meta.maxHr}` : ''}.`,
      'Per-step data (cadence fade and HR rise compare the first and last third of each step; heart rate needs about 3 min to catch up with power, so HR rise in a step under 8 min is mostly that, not drift; "-" = not recorded):',
      head, table,
      'Write 3 to 5 markdown bullet points, talking to the rider directly like a good coach: how the hard efforts went (group the ones on target, single out the ones that were not),',
      'where pedalling slowed or heart rate climbed and the most likely reasons (fatigue, fuelling, heat, pacing, targets set too high),',
      'what the session says about their current level, and one concrete change for the next session with a real target.',
      'Name the efforts and quote the numbers that make each point; do not restate the whole table. Give a few plain words the first time you use a less common term.',
      'Only use the data above and never invent any. Causes are your best reading of these measurements, not a diagnosis: say which is most likely and what would confirm it. No preamble.'
    ].join('\n');
  }

  // ------------------------------------------------------------------- FTP --
  /**
   * What one ride says about FTP. Uses the best 20 min x 0.95 and the best 60 min x 1.00 (the
   * higher one). The 20 min effort must be steady (VI <= 1.05) to count. `hard` = heart rate shows
   * a near-maximal effort in that window (>= 90% of threshold HR, or >= 85% of max HR).
   */
  static ftpEvidence(samples, opts = {}) { return VeloInsight.ftpEvidenceFor(VeloInsight.ftpEvidenceBase(samples), opts); }

  /**
   * The part of ftpEvidence that does not depend on the rider: best 20 / 60 min, steadiness and the average
   * heart rate of the 20 min window (kept per ride, so rides whose samples are not in memory still count).
   */
  static ftpEvidenceBase(samples) {
    samples = VeloMetrics.toOneHz(samples);
    if (samples.length < 1200) return null;
    const p = samples.map(s => Number(s.power) || 0);
    const bestWindow = (len) => {
      let best = -1, at = 0;
      VeloMetrics.powerWindows(samples, len, (avg, start) => {
        if (avg > best) { best = avg; at = start; }
      });
      return best < 0 ? null : { avg: best, at };
    };
    const w20 = bestWindow(1200);
    if (!w20) return null;
    const seg = p.slice(w20.at, w20.at + 1200);
    const vi20 = (VeloMetrics.normalizedPower(seg) || w20.avg) / Math.max(1, w20.avg);
    const steady = vi20 <= 1.05;
    const hrs = samples.slice(w20.at, w20.at + 1200).map(s => Number(s.hr) || 0).filter(h => h > 0);
    const hrAvg = hrs.length >= 600 ? hrs.reduce((a, b) => a + b, 0) / hrs.length : 0;
    const from20 = steady ? Math.round(w20.avg * 0.95) : 0;
    const w60 = p.length >= 3600 ? bestWindow(3600) : null;
    const from60 = w60 ? Math.round(w60.avg) : 0;
    const estimate = Math.max(from20, from60);
    if (!estimate) return { estimate: 0, steady, vi20: Math.round(vi20 * 100) / 100, hrAvg };
    return {
      estimate, steady, from20, from60,
      p20: Math.round(w20.avg), p60: w60 ? Math.round(w60.avg) : null,
      method: from60 >= from20 ? '60 min best' : '20 min best x 0.95',
      vi20: Math.round(vi20 * 100) / 100, hrAvg
    };
  }

  /** ftpEvidence from its rider-independent part and the rider's max / threshold heart rate. */
  static ftpEvidenceFor(base, { maxHr = 0, lthr = 0 } = {}) {
    if (!base) return null;
    const hrAvg = base.hrAvg;
    const hard = hrAvg > 0 && ((lthr > 0 && hrAvg >= 0.9 * lthr) || (maxHr > 0 && hrAvg >= 0.85 * maxHr));
    if (!base.estimate) return { estimate: 0, steady: base.steady, hard, reason: 'not-steady', vi20: base.vi20 };
    return {
      estimate: base.estimate, steady: base.steady, hard, from20: base.from20, from60: base.from60,
      p20: base.p20, p60: base.p60, method: base.method,
      hrPct: hrAvg && maxHr ? Math.round((hrAvg / maxHr) * 100) : null,
      vi20: base.vi20
    };
  }

  /** FTP evidence from a finished ramp test: 75% of the best minute. The test runs to the rider's limit, so it counts as a hard effort. */
  static rampEvidence(samples, opts = {}) { return VeloInsight.rampEvidenceFor(VeloInsight.rampEvidenceBase(samples), opts); }

  /** rampEvidence without the rider: the best minute and the average heart rate of the last minute. */
  static rampEvidenceBase(samples) {
    samples = VeloMetrics.toOneHz(samples);
    if (samples.length < 120) return null;
    let best = -1;
    VeloMetrics.powerWindows(samples, 60, avg => { if (avg > best) best = avg; });
    if (!(best > 0)) return null;
    const hrs = samples.slice(-60).map(s => Number(s.hr) || 0).filter(h => h > 0);
    return { best, hrAvg: hrs.length >= 30 ? hrs.reduce((a, b) => a + b, 0) / hrs.length : 0 };
  }

  static rampEvidenceFor(base, { maxHr = 0 } = {}) {
    if (!base) return null;
    const { best, hrAvg } = base;
    return {
      estimate: Math.round(best * 0.75), ramp: Math.round(best * 0.75), steady: true, hard: true,
      p20: null, p60: null, method: 'ramp test, best minute x 0.75',
      hrPct: hrAvg && maxHr ? Math.round((hrAvg / maxHr) * 100) : null
    };
  }

  /**
   * Suggest a higher FTP? `rides`: [{ id, date, evidence }] newest last (rides with power samples).
   * The newest ride must show an estimate >= current FTP + 2% (and + 3 W). It is enough on its own
   * when the effort was steady AND heart rate shows it was hard; otherwise another ride in the
   * previous 21 days must also be above FTP + 1.5%, and the LOWER of the two is suggested.
   * A value the rider dismissed (or lower) is not suggested again.
   */
  static ftpSuggestion(rides, currentFtp, { dismissed = 0 } = {}) {
    const ftp = Number(currentFtp) || 0;
    if (!ftp || !rides || !rides.length) return null;
    const latest = rides[rides.length - 1];
    const ev = latest.evidence;
    const need = Math.max(ftp * 1.02, ftp + 3);
    if (!ev || !(ev.estimate >= need)) return null;
    let value = ev.estimate, confirmedBy = null, basis;
    if (ev.steady && ev.hard) {
      basis = 'one steady, hard effort (heart rate confirms it)';
    } else {
      const t = Date.parse(latest.date);
      const support = rides.slice(0, -1).filter(r => r.evidence && r.evidence.estimate >= ftp * 1.015 && t - Date.parse(r.date) <= 21 * VeloInsight.DAY && t > Date.parse(r.date));
      if (!support.length) return null;
      const best = support.reduce((a, b) => (b.evidence.estimate > a.evidence.estimate ? b : a));
      value = Math.min(value, best.evidence.estimate);
      confirmedBy = best.id;
      basis = 'two rides within 21 days agree';
    }
    value = Math.round(value);
    if (value < need || value <= (Number(dismissed) || 0)) return null;
    return { ftp: value, from: ftp, gain: value - ftp, method: ev.method, basis, rideId: latest.id, confirmedBy, p20: ev.p20, p60: ev.p60, hrPct: ev.hrPct };
  }
}

if (typeof window !== 'undefined') window.VeloInsight = VeloInsight;
if (typeof module !== 'undefined' && module.exports) module.exports = VeloInsight;
