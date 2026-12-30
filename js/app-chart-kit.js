/**
 * APEX VELO // LAB - what every Analytics chart shares (loaded after app-analytics.js, before any chart exists).
 *
 *  - Reading: Chart.Interaction mode 'apexDay' snaps to the nearest day with data anywhere above or below the
 *    pointer and lists every line at that day in one tooltip, so a small dot never has to be hit.
 *  - Opening: chartOpens() - a click opens a point; on a touch screen the first tap reads it and the second opens it.
 *  - Speed: a chart nobody can see (another tab, a closed fold) keeps its new data and draws it when it is shown.
 */
(function () {
  if (typeof Chart === 'undefined') return;
  const DAY = 86400000;
  const visible = (el) => (typeof el.checkVisibility === 'function' ? el.checkVisibility() : el.getClientRects().length > 0);

  // ------------------------------------------------------------ reading --
  /** Nearest drawn element of one dataset to a pixel x: { el, i, d } or null. */
  function nearestInSet(chart, di, px, area) {
    const meta = chart.getDatasetMeta(di), data = meta.data || [];
    let best = null;
    for (let i = 0; i < data.length; i++) {
      const el = data[i];
      if (!el || el.skip || !Number.isFinite(el.x) || !Number.isFinite(el.y) || el.x < area.left - 1 || el.x > area.right + 1) continue;
      const d = Math.abs(el.x - px);
      if (!best || d < best.d) best = { el, i, d };
    }
    return best;
  }

  /**
   * Every visible series at the day nearest to the pointer. Datasets marked `aside: true` (a reference line)
   * or `hlHidden` never answer; a series joins when it has a point within `reach` days of that day
   * (dataset.reach, else 0.5; averages drawn every few days set their own step).
   */
  function atDay(chart, e) {
    const a = chart.chartArea;
    if (!a || e.x < a.left - 6 || e.x > a.right + 6 || e.y < a.top - 6 || e.y > a.bottom + 6) return [];
    const sets = [];
    chart.data.datasets.forEach((ds, di) => {
      if (!chart.isDatasetVisible(di) || ds.hlHidden || ds.aside) return;
      const n = nearestInSet(chart, di, e.x, a);
      if (n) sets.push({ di, ds, ...n });
    });
    if (!sets.length) return [];
    // Measured points lead; an average only sets the day when no point is near.
    const lead = sets.filter(s => !s.ds.reach).sort((p, q) => p.d - q.d)[0] || sets.sort((p, q) => p.d - q.d)[0];
    const xs = chart.scales.x, day = xs.getValueForPixel(lead.el.x);
    const out = [{ element: lead.el, datasetIndex: lead.di, index: lead.i }];
    sets.forEach(s => {
      if (s === lead) return;
      const n = nearestInSet(chart, s.di, lead.el.x, a);
      if (n && Math.abs(xs.getValueForPixel(n.el.x) - day) <= (s.ds.reach || 0.5) * DAY) out.push({ element: n.el, datasetIndex: s.di, index: n.i });
    });
    return out;
  }
  if (Chart.Interaction && Chart.Interaction.modes) Chart.Interaction.modes.apexDay = atDay;

  // -------------------------------------------------------------- speed --
  let seen = null; // one observer: a stale chart draws as soon as its canvas has a size again
  if (typeof ResizeObserver === 'function') {
    seen = new ResizeObserver(list => list.forEach(({ target }) => {
      const chart = Chart.getChart(target);
      if (chart && chart.$stale && visible(target)) chart.update('none');
    }));
  }
  const lazyPlugin = {
    id: 'apexLazy',
    install(chart) { if (seen && chart.canvas && chart.canvas.closest('#view-analytics')) { chart.$lazy = true; seen.observe(chart.canvas); } },
    uninstall(chart) { if (seen && chart.canvas) seen.unobserve(chart.canvas); },
    beforeUpdate(chart) {
      if (!chart.$lazy || !chart.canvas || visible(chart.canvas)) { chart.$stale = false; return undefined; }
      chart.$stale = true;
      return false; // cancels this update; the data is already in place for the next one
    }
  };
  if (Chart.register) Chart.register(lazyPlugin);

  // --------------------------------------------------------------- dates --
  /**
   * Ticks of a linear time axis on calendar steps: the 1st of a month (or every 2nd, 3rd, 6th; January) over a
   * long span, Mondays over weeks, days under that. Each label takes about 64 px.
   */
  function dateTicks(scale) {
    const { min, max } = scale, room = Math.max(2, Math.floor(scale.width / 64));
    if (!(max > min) || max - min > 40 * 366 * DAY) return;
    const span = (max - min) / DAY, out = [], d = new Date(min);
    d.setHours(0, 0, 0, 0);
    let label = { day: 'numeric', month: 'short' };
    if (span > 100 || span / 14 > room) {
      const step = [1, 2, 3, 6, 12, 24, 60].find(s => span / 30.4 / s <= room) || 120;
      d.setDate(1);
      d.setMonth(step >= 12 ? 0 : Math.floor(d.getMonth() / step) * step);
      label = null;
      for (; d <= max; d.setMonth(d.getMonth() + step)) if (+d >= min) out.push(+d);
    } else {
      const step = [1, 2, 7, 14].find(s => span / s <= room) || 14;
      if (step >= 7) d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
      for (; d <= max; d.setDate(d.getDate() + step)) if (+d >= min) out.push(+d);
    }
    if (!out.length) return;
    scale.ticks = out.map((value, i) => {
      const t = new Date(value), year = t.getMonth() === 0 || i === 0;
      return { value, label: label ? t.toLocaleDateString('en-GB', label) : t.toLocaleDateString('en-GB', year ? { month: 'short', year: '2-digit' } : { month: 'short' }) };
    });
  }
  /** Options of a linear time axis (x values in ms). */
  VeloApp.CHART.timeAxis = (extra = {}) => VeloApp.CHART.axis({
    type: 'linear', afterBuildTicks: dateTicks,
    ticks: { color: VeloApp.CHART.INK.muted, maxRotation: 0, autoSkip: true, autoSkipPadding: 8, callback(v, i, ticks) { return (ticks[i] && ticks[i].label) || new Date(v).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); } },
    ...extra
  });

  VeloApp.CHART.dayTip = { mode: 'apexDay', intersect: false };

  Object.assign(VeloApp.prototype, {
    /**
     * Whether a click on a chart point opens it. A mouse click always does. On a touch screen the first tap
     * shows the point's values and a second tap on the same point opens it. maxPx: how far off a click may be.
     */
    chartOpens(evt, chart, el, maxPx = 0) {
      if (!el) return false;
      if (maxPx && el.element && Math.hypot(el.element.x - evt.x, el.element.y - evt.y) > maxPx) return false;
      if (!(evt.native && evt.native.pointerType === 'touch')) return true;
      const key = `${el.datasetIndex}|${el.index}`, again = chart.$tap === key;
      chart.$tap = again ? null : key;
      return again;
    },
    /** Last tooltip line of a chart whose points open something. */
    chartOpensHint(what = 'the ride') {
      const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
      return `${touch ? 'Tap again' : 'Click'} to open ${what}`;
    }
  });
})();
