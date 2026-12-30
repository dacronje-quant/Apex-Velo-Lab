/**
 * APEX VELO // LAB - Power duration curve (mixin on VeloApp, Analytics > Power).
 *
 * The chart is its own control: move or drag along it (mouse, pen, finger, arrow keys) to read any duration,
 * click to hold a duration while you go to the readout, Esc or a second click to let go.
 *  - Effort bands above the plot (sprint to endurance) zoom into their part of the curve.
 *  - The fill between this period and the one before is what you gained (green) or lost (red).
 *  - The strip under the plot shows which ride set each part of the curve, brighter = more recent;
 *    pointing at a piece draws that ride's whole curve, a click opens the ride.
 * Values come from VeloApp.pdcData() on VeloPower.GRID; nothing between two grid durations is made up.
 */
(function () {
  const esc = (v) => VeloApp.esc(v);
  const DAY = 86400000;
  const { VIZ, INK, axis } = VeloApp.CHART;
  const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  /** Labelled durations on the log axis. */
  const TICKS = [1, 5, 15, 30, 60, 120, 300, 600, 1200, 3600, 7200, 14400];
  const TICKS_NARROW = [1, 10, 60, 300, 1200, 3600, 14400];
  /** Durations the CP model curve is drawn at (log-spaced, 1 s to 1 h). */
  const MODEL_X = [...new Set(Array.from({ length: 61 }, (_, i) => Math.round(Math.pow(3600, i / 60))))];
  /** What limits an effort of each length. from / to in seconds. */
  const BANDS = [
    { key: 'sprint', name: 'Sprint', from: 1, to: 15, say: 'peak muscle power' },
    { key: 'anaerobic', name: 'Anaerobic', short: 'Anaer.', from: 15, to: 120, say: 'burst energy (W′)' },
    { key: 'vo2', name: 'VO₂max', short: 'VO₂', from: 120, to: 480, say: 'oxygen uptake' },
    { key: 'threshold', name: 'Threshold', short: 'Thresh.', from: 480, to: 3600, say: 'sustainable power' },
    { key: 'endurance', name: 'Endurance', short: 'End.', from: 3600, to: 14400, say: 'fuel and durability' }
  ];
  const bandOf = (sec) => BANDS.find(b => sec < b.to) || BANDS[BANDS.length - 1];
  const RIDE_DS = 5;
  const GAIN = 'rgba(61, 220, 151, 0.17)', LOSS = 'rgba(255, 92, 134, 0.18)';

  Object.assign(VeloApp.prototype, {
    /** Everything the power duration curve shows, on VeloPower.GRID (envelopes are memoised). */
    pdcData(now = Date.now()) {
      const G = VeloPower.GRID;
      const start = this.anaRangeStart ? this.anaRangeStart(now) : now - 182 * DAY;
      const days = this.anaRangeDays ? this.anaRangeDays() : 182;
      const range = this.powerEnvelope(start, now);
      const prev = days ? this.powerEnvelope(start - (now - start), start) : null;
      const all = this.powerEnvelope(-Infinity, Infinity);
      // All-time includes the HealthFit archive bests (from before the app) at its 9 durations.
      const allTime = { watts: all.watts.slice(), ids: all.ids.slice(), times: all.times.slice(), archive: new Array(G.length).fill(false) };
      const arch = this.archiveMmp();
      if (arch) {
        VeloMetrics.MMP_DURATIONS.forEach((d, i) => {
          const g = VeloPower.gridIndex(d), v = Number(arch[i]);
          if (v > 0 && (allTime.watts[g] === null || v > allTime.watts[g])) { allTime.watts[g] = v; allTime.ids[g] = null; allTime.times[g] = null; allTime.archive[g] = true; }
        });
      }
      const rec = this.recordedSamples || [];
      let live = null;
      if (rec.length >= 5) {
        if (!this._pdcLive || this._pdcLive.n !== rec.length || this._pdcLive.first !== rec[0]) this._pdcLive = { n: rec.length, first: rec[0], curve: VeloPower.mmp(VeloPower.prepare(rec)) };
        live = this._pdcLive.curve;
      }
      return { start, now, days, range, prev, allTime, live, model: this.powerModelAt(now) };
    },

    /** W, or W/kg when that is chosen and the rider's weight is known. */
    pdcKg() { return this.pdcUnit === 'wkg' ? Number(this.activeProfile.weightKg) || 0 : 0; },
    pdcConv(v) { const kg = this.pdcKg(); return kg > 0 ? Math.round((v / kg) * 100) / 100 : v; },
    pdcPoints(arr) { return arr ? VeloPower.GRID.map((t, i) => (arr[i] > 0 ? { x: t, y: this.pdcConv(arr[i]) } : null)).filter(Boolean) : []; },

    // ---------------------------------------------------------------- chart --
    initMmpChart() {
      const canvas = document.getElementById('mmpChartCanvas');
      const ctx = canvas?.getContext('2d');
      if (!ctx) return;
      const self = this;
      const fade = (c) => {
        const area = c.chart.chartArea;
        if (!area) return 'rgba(74,168,255,0.12)';
        const g = c.chart.ctx.createLinearGradient(0, area.top, 0, area.bottom);
        g.addColorStop(0, 'rgba(74,168,255,0.26)'); g.addColorStop(1, 'rgba(74,168,255,0.02)');
        return g;
      };
      const plugin = {
        id: 'pdcOverlay',
        beforeUpdate(chart) {
          // Gains against the period before; without one (or with it switched off) a plain fade to the axis.
          const ds = chart.data.datasets, vs = ds[2].data.length > 0 && chart.isDatasetVisible(2);
          ds[0].fill = vs ? { target: 2, above: GAIN, below: LOSS } : 'start';
        },
        afterLayout(chart) { self.pdcAlign(chart); },
        afterDatasetsDraw(chart) { self.pdcDrawCrosshair(chart); }
      };
      this.mmpChart = new Chart(ctx, {
        type: 'line',
        data: { datasets: [
          { label: 'This period', pdcRole: 'range', data: [], borderColor: VIZ.cyan, backgroundColor: fade, fill: 'start', borderWidth: 3, tension: 0.25, order: 1 },
          { label: 'All-time best', pdcRole: 'all', data: [], borderColor: '#e4e9ff', borderWidth: 1.5, tension: 0.25, order: 3 },
          { label: 'Previous period', pdcRole: 'prev', data: [], borderColor: VIZ.grey, borderWidth: 1.5, borderDash: [4, 4], tension: 0.25, order: 4 },
          { label: 'CP model', pdcRole: 'model', data: [], borderColor: VIZ.amber, borderWidth: 1.5, borderDash: [7, 4], tension: 0, order: 5 },
          { label: 'This session', pdcRole: 'live', data: [], borderColor: VIZ.rose, borderWidth: 2, tension: 0.25, order: 0 },
          { label: 'The ride behind it', pdcRole: 'ride', data: [], borderColor: 'rgba(124, 200, 255, 0.75)', borderWidth: 1.25, borderDash: [2, 3], tension: 0.25, order: 2 }
        ] },
        options: {
          responsive: true, maintainAspectRatio: false, normalized: true,
          animation: reducedMotion() ? false : { duration: 420, easing: 'easeOutCubic' },
          events: [], // the pointer is handled below: Chart.js would only look for the nearest element
          layout: { padding: { top: 4 } },
          scales: {
            x: axis({
              type: 'logarithmic', min: 1, max: 3600,
              afterBuildTicks: (ax) => {
                const list = this._pdcBand ? VeloPower.GRID : ax.width < 520 ? TICKS_NARROW : TICKS;
                ax.ticks = list.filter(v => v >= ax.min && v <= ax.max).map(v => ({ value: v }));
              },
              ticks: { color: INK.muted, autoSkip: false, maxRotation: 0, padding: 6, callback: (v) => VeloPower.durLabel(v) }
            }),
            y: axis({ min: 0, grace: '5%', title: { display: true, text: 'W', color: INK.muted } })
          },
          plugins: { tooltip: { enabled: false } }
        },
        plugins: [plugin]
      });
      this.bindPdcPointer(canvas);
      this.updateMmpChart();
    },

    /** Unit pills, effort bands, the ride strip and the table (once, from initAnalyticsUi). */
    initPdcControls() {
      // Watts or W/kg (remembered in this browser).
      try { this.pdcUnit = localStorage.getItem('apex_pdc_unit') === 'wkg' ? 'wkg' : 'w'; } catch (e) { this.pdcUnit = 'w'; }
      const pills = document.querySelectorAll('#pdcUnitPills .pdc-unit');
      const sync = () => pills.forEach(x => { const on = x.dataset.unit === this.pdcUnit; x.classList.toggle('active', on); x.setAttribute('aria-checked', String(on)); });
      sync();
      pills.forEach(p => this.on(p, 'click', () => {
        this.pdcUnit = p.dataset.unit === 'wkg' ? 'wkg' : 'w';
        try { localStorage.setItem('apex_pdc_unit', this.pdcUnit); } catch (e) { /* storage blocked */ }
        sync();
        this.updateMmpChart();
      }));
      const table = document.getElementById('pdcTableWrap');
      if (table) this.on(table, 'toggle', () => { if (table.open) document.getElementById('pdcTable').innerHTML = this.pdcTableHtml(); });
      const bands = document.getElementById('pdcBands');
      if (bands) this.on(bands, 'click', (e) => { const b = e.target.closest('[data-band]'); if (b) this.setPdcBand(b.dataset.band === this._pdcBand ? null : b.dataset.band); });
      const strip = document.getElementById('pdcStrip');
      if (strip) {
        const seg = (e) => e.target.closest('[data-i]');
        const show = (e) => { const s = seg(e); if (s) this.renderMmpScrub(Number(s.dataset.i)); };
        this.on(strip, 'pointerover', show);
        this.on(strip, 'focusin', show);
        this.on(strip, 'click', (e) => { const s = seg(e); if (s && s.dataset.ride) this.showRideSummaryById(s.dataset.ride); });
      }
    },

    /** Zooms the axes to one effort band; null = the whole curve. */
    setPdcBand(key) {
      const band = BANDS.find(b => b.key === key) || null;
      this._pdcBand = band ? band.key : null;
      if (band && !(this._pdcSel >= band.from && this._pdcSel <= band.to)) {
        // Bring the inspected duration along, to the best-known one of the band.
        const known = { sprint: 5, anaerobic: 60, vo2: 300, threshold: 1200, endurance: 3600 }[band.key];
        this._pdcHeld = false;
        this._pdcSel = known;
      }
      this.updateMmpChart();
    },

    // -------------------------------------------------------------- pointer --
    bindPdcPointer(canvas) {
      const chart = this.mmpChart;
      const at = (e) => {
        const r = canvas.getBoundingClientRect(), a = chart.chartArea;
        if (!a || !r.width) return null;
        const x = (e.clientX - r.left) * (chart.width / r.width);
        if (x < a.left - 12 || x > a.right + 12) return null;
        return this.pdcIndexAt(chart.scales.x.getValueForPixel(Math.max(a.left, Math.min(a.right, x))));
      };
      let down = null;
      this.on(canvas, 'pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        const i = at(e);
        if (i === null) return;
        down = { i, x: e.clientX, y: e.clientY, held: !!this._pdcHeld, sel: this._pdcSel };
        if (e.pointerType !== 'mouse') { this._pdcHeld = false; this.renderMmpScrub(i); }
      });
      this.on(canvas, 'pointermove', (e) => {
        if (this._pdcHeld && !(down && Math.abs(e.clientX - down.x) > 6)) return;
        const i = at(e);
        if (i === null) return;
        this._pdcHeld = false;
        this.renderMmpScrub(i);
      });
      this.on(canvas, 'pointerup', (e) => {
        const d = down; down = null;
        if (!d || Math.abs(e.clientX - d.x) > 6 || Math.abs(e.clientY - d.y) > 6) return;
        // A click holds the duration; a click on the held one lets go. A finger never hovers, so it needs no hold.
        if (e.pointerType !== 'mouse') return;
        const same = d.held && VeloPower.GRID[d.i] === d.sel;
        this._pdcHeld = !same;
        this.renderMmpScrub(d.i);
      });
      this.on(canvas, 'pointercancel', () => { down = null; });
      this.on(canvas, 'keydown', (e) => {
        const G = VeloPower.GRID, i = Math.max(0, G.indexOf(this._pdcSel)), [lo, hi] = this.pdcIndexRange();
        const to = { ArrowRight: i + 1, ArrowUp: i + 1, ArrowLeft: i - 1, ArrowDown: i - 1, PageUp: i + 3, PageDown: i - 3, Home: lo, End: hi }[e.key];
        if (to !== undefined) { e.preventDefault(); this._pdcHeld = false; this.renderMmpScrub(Math.max(lo, Math.min(hi, to))); }
        else if (e.key === 'Enter' || e.key === ' ') {
          const id = this._pdc && this._pdc.range.ids[i];
          if (id) { e.preventDefault(); this.showRideSummaryById(id); }
        } else if (e.key === 'Escape' && (this._pdcHeld || this._pdcBand)) {
          e.preventDefault(); e.stopPropagation();
          if (this._pdcHeld) { this._pdcHeld = false; this.renderMmpScrub(i); } else this.setPdcBand(null);
        }
      });
    },

    /** Grid index nearest to a duration (log distance), kept to what the axis shows. */
    pdcIndexAt(sec) {
      const G = VeloPower.GRID, [lo, hi] = this.pdcIndexRange();
      let best = lo;
      for (let i = lo; i <= hi; i++) if (Math.abs(Math.log(G[i] / sec)) < Math.abs(Math.log(G[best] / sec))) best = i;
      return best;
    },

    /** First and last grid index on the axis. */
    pdcIndexRange() {
      const G = VeloPower.GRID, x = this.mmpChart.options.scales.x;
      let lo = 0, hi = G.length - 1;
      while (lo < hi && G[lo] < x.min) lo++;
      while (hi > lo && G[hi] > x.max) hi--;
      return [lo, hi];
    },

    // --------------------------------------------------------------- update --
    updateMmpChart() {
      if (!this.mmpChart) return;
      const d = this.pdcData();
      this._pdc = d;
      const G = VeloPower.GRID, chart = this.mmpChart, x = chart.options.scales.x, y = chart.options.scales.y;
      const ds = chart.data.datasets;
      ds[0].data = this.pdcPoints(d.range.watts);
      ds[1].data = this.pdcPoints(d.allTime.watts);
      ds[2].data = this.pdcPoints(d.prev && d.prev.watts);
      ds[3].data = d.model && d.model.ok ? MODEL_X.map(t => ({ x: t, y: this.pdcConv(Math.round(VeloPower.model(t, d.model))) })) : [];
      ds[4].data = this.pdcPoints(d.live);
      const longest = (arr) => { let L = 0; (arr || []).forEach((v, i) => { if (v > 0) L = G[i]; }); return L; };
      const max = this._pdcMax = Math.max(600, longest(d.range.watts), longest(d.allTime.watts), longest(d.live));
      let band = BANDS.find(b => b.key === this._pdcBand);
      if (band && band.from >= max) { band = null; this._pdcBand = null; } // no effort that long in this range
      // Zoomed axes start and end on measured durations.
      x.min = band ? G.filter(t => t <= band.from).pop() : 1;
      x.max = band ? Math.min(G.find(t => t >= band.to) || max, max) : max;
      y.min = band ? undefined : 0; // a band is read against itself, the whole curve against zero
      y.title.text = this.pdcKg() ? 'W/kg' : 'W';
      if (!(this._pdcSel > 0)) this._pdcSel = 1200;
      this._pdcSel = G[this.pdcIndexAt(this._pdcSel)];
      this.pdcSetRide(G.indexOf(this._pdcSel), false);
      this._pdcX = null; // the crosshair jumps with the new axis instead of sliding across it
      this.renderPdcBands(max);
      this.renderPdcStrip();
      chart.update();
      const label = { 42: 'Last 6 weeks', 91: 'Last 3 months', 182: 'Last 6 months', 365: 'Last year' }[d.days] || (d.days ? `Last ${d.days} days` : 'All rides');
      this.setText('pdcRangeLegend', label);
      const prevWrap = document.getElementById('pdcPrevLegendWrap');
      if (prevWrap) prevWrap.hidden = !ds[2].data.length;
      const liveWrap = document.getElementById('pdcLiveLegendWrap');
      if (liveWrap) liveWrap.hidden = !ds[4].data.length;
      this.renderMmpScrub(G.indexOf(this._pdcSel));
      const table = document.getElementById('pdcTableWrap');
      if (table && table.open) document.getElementById('pdcTable').innerHTML = this.pdcTableHtml();
      if (this.renderCpModelCard) this.renderCpModelCard(d);
    },

    /** Draws the whole curve of the ride that set this period's best at grid index i. */
    pdcSetRide(i, redraw = true) {
      const id = this._pdc ? this._pdc.range.ids[i] : null;
      if (id === this._pdcRide && redraw) return;
      this._pdcRide = id;
      const r = id ? this.completedWorkouts.find(w => w.id === id) : null;
      const p = r ? this.ridePower(r) : null;
      this._pdcRideTitle = r ? r.title || 'Ride' : '';
      this.mmpChart.data.datasets[RIDE_DS].data = this.pdcPoints(p && p.curve);
      if (redraw) this.mmpChart.update('none');
      document.querySelectorAll('#pdcStrip [data-ride]').forEach(b => b.classList.toggle('is-on', !!id && b.dataset.ride === id));
    },

    /** Effort bands as buttons over the plot, each as wide as its part of the axis. */
    renderPdcBands(max) {
      const box = document.getElementById('pdcBands');
      if (!box) return;
      const zoomed = BANDS.find(b => b.key === this._pdcBand);
      const list = zoomed ? [zoomed] : BANDS.filter(b => b.from < max);
      const span = (b) => Math.log(Math.min(b.to, max) / b.from);
      box.classList.toggle('is-zoomed', !!zoomed);
      box.innerHTML = list.map(b => `<button type="button" class="pdc-band" data-band="${b.key}" aria-pressed="${!!zoomed}" aria-label="${esc(b.name)}" style="flex:${span(b).toFixed(3)} 1 0" title="${esc(zoomed ? 'Show the whole curve' : `Zoom in on ${b.name}: limited by ${b.say}`)}">${zoomed ? `<svg class="ic ic-xs"><use href="#i-reset"/></svg><span>${esc(b.name)} &middot; show the whole curve</span>` : `<span class="pdc-band-name">${esc(b.name)}</span><span class="pdc-band-short" aria-hidden="true">${esc(b.short || b.name)}</span>`}</button>`).join('');
    },

    /** One piece per run of durations that the same ride set. */
    renderPdcStrip() {
      const box = document.getElementById('pdcStrip'), d = this._pdc;
      if (!box || !d) return;
      const G = VeloPower.GRID, [lo, hi] = this.pdcIndexRange();
      const segs = [];
      for (let i = lo; i <= hi; i++) {
        if (!(d.range.watts[i] > 0)) continue;
        const last = segs[segs.length - 1];
        if (last && last.id === d.range.ids[i] && last.b === i - 1) last.b = i;
        else segs.push({ id: d.range.ids[i], t: d.range.times[i], a: i, b: i });
      }
      const wrap = document.getElementById('pdcStripWrap');
      if (wrap) wrap.hidden = !segs.length;
      const x = this.mmpChart.options.scales.x, total = Math.log(x.max / x.min);
      const pos = (sec) => Math.max(0, Math.min(1, Math.log(sec / x.min) / total));
      const edge = (i, j) => (j < lo || j > hi || !(d.range.watts[j] > 0) ? pos(G[i]) : pos(Math.sqrt(G[i] * G[j])));
      const oldest = Math.min(...segs.map(s => s.t || d.now));
      const byId = new Map(this.completedWorkouts.map(r => [r.id, r]));
      box.innerHTML = segs.map(s => {
        const l = s.a === lo ? 0 : edge(s.a, s.a - 1), r = s.b === hi ? 1 : edge(s.b, s.b + 1);
        const fresh = d.now > oldest ? (s.t - oldest) / (d.now - oldest) : 1;
        let pr = false;
        for (let i = s.a; i <= s.b; i++) if (!d.allTime.archive[i] && d.allTime.ids[i] === s.id) pr = true;
        const when = s.t ? new Date(s.t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '';
        const span = s.a === s.b ? VeloPower.durLabel(G[s.a]) : `${VeloPower.durLabel(G[s.a])} to ${VeloPower.durLabel(G[s.b])}`;
        const title = `${(byId.get(s.id) || {}).title || 'Ride'}, ${when}: your best for ${span}${pr ? ', an all-time best' : ''}. Click to open the ride.`;
        return `<button type="button" class="pdc-seg${pr ? ' is-pr' : ''}${s.id && s.id === this._pdcRide ? ' is-on' : ''}" data-i="${Math.round((s.a + s.b) / 2)}" data-ride="${esc(s.id || '')}" title="${esc(title)}" aria-label="${esc(title)}" style="left:${(l * 100).toFixed(2)}%;width:${((r - l) * 100).toFixed(2)}%;--fresh:${fresh.toFixed(2)}"><span>${esc(when)}</span></button>`;
      }).join('');
    },

    /** Lines the bands and the strip up with the plot area. */
    pdcAlign(chart) {
      const a = chart.chartArea, card = document.getElementById('anaCardPdc');
      if (!a || !card || !(chart.width > 0)) return;
      // A crosshair position belongs to one plot size: after a resize it starts from its duration again.
      const plot = `${a.left}|${a.right}`;
      if (this._pdcPlot !== plot) { this._pdcPlot = plot; this._pdcX = null; cancelAnimationFrame(this._pdcRaf); }
      const l = `${Math.round(a.left)}px`, r = `${Math.round(chart.width - a.right)}px`;
      if (this._pdcPad === l + r) return;
      this._pdcPad = l + r;
      card.style.setProperty('--pdc-l', l);
      card.style.setProperty('--pdc-r', r);
    },

    /** The inspected duration: a line, a ringed dot on every curve, and the reading beside it. */
    pdcDrawCrosshair(chart) {
      const sec = this._pdcSel, a = chart.chartArea;
      if (!sec || !a) return;
      const target = chart.scales.x.getPixelForValue(sec);
      if (!(target >= a.left - 1 && target <= a.right + 1)) return;
      const x = this._pdcX === null || this._pdcX === undefined ? target : this._pdcX;
      const settled = Math.abs(x - target) < 1;
      const c = chart.ctx;
      c.save();
      c.strokeStyle = this._pdcHeld ? 'rgba(124, 200, 255, 0.85)' : 'rgba(230, 237, 247, 0.38)'; c.lineWidth = this._pdcHeld ? 1.5 : 1;
      c.beginPath(); c.moveTo(x, a.top); c.lineTo(x, a.bottom); c.stroke();
      const G = VeloPower.GRID;
      if (settled) {
        // This period last: its dot stays on top where the curves meet.
        [2, 1, 4, 0].forEach(i => {
          const ds = chart.data.datasets[i], pt = chart.isDatasetVisible(i) ? ds.data.find(q => q.x === sec) : null;
          if (!pt) return;
          c.beginPath(); c.arc(x, chart.scales.y.getPixelForValue(pt.y), i === 0 ? 5.5 : 4, 0, Math.PI * 2);
          c.fillStyle = ds.borderColor; c.fill(); c.lineWidth = 2; c.strokeStyle = '#0b1220'; c.stroke();
        });
      }
      const w = this._pdc ? this._pdc.range.watts[G.indexOf(sec)] : null;
      const text = `${VeloPower.durLabel(sec)}${w > 0 ? `  ${this.pdcConv(w)} ${this.pdcKg() ? 'W/kg' : 'W'}` : ''}`;
      c.font = "600 12px 'Figtree', system-ui, sans-serif";
      const pw = c.measureText(text).width + 18, px = Math.max(a.left, Math.min(a.right - pw, x - pw / 2));
      c.fillStyle = 'rgba(12, 16, 34, 0.94)'; c.strokeStyle = this._pdcHeld ? 'rgba(124, 200, 255, 0.7)' : 'rgba(255, 255, 255, 0.18)'; c.lineWidth = 1;
      c.beginPath(); if (c.roundRect) c.roundRect(px, a.top + 3, pw, 22, 11); else c.rect(px, a.top + 3, pw, 22); c.fill(); c.stroke();
      c.fillStyle = INK.primary; c.textBaseline = 'middle'; c.fillText(text, px + 9, a.top + 14.5);
      c.restore();
    },

    /** Slides the crosshair to the inspected duration (a jump when motion is reduced or the axis changed). */
    pdcGlide() {
      const chart = this.mmpChart, xs = chart.scales.x;
      cancelAnimationFrame(this._pdcRaf);
      if (!xs || !chart.chartArea) return;
      const to = xs.getPixelForValue(this._pdcSel);
      if (this._pdcX === null || this._pdcX === undefined || !Number.isFinite(to) || reducedMotion() || this.activeTab !== 'analytics') {
        this._pdcX = Number.isFinite(to) ? to : null;
        chart.draw();
        return;
      }
      const from = this._pdcX, t0 = performance.now(), ms = 110;
      const step = (t) => {
        const k = Math.min(1, Math.max(0, (t - t0) / ms));
        this._pdcX = from + (to - from) * (1 - (1 - k) ** 3);
        chart.draw();
        if (k < 1) this._pdcRaf = requestAnimationFrame(step);
      };
      this._pdcRaf = requestAnimationFrame(step);
    },

    // -------------------------------------------------------------- readout --
    /** Readout for one grid duration: this period, all-time, previous period, the model and this session. */
    renderMmpScrub(idx) {
      const el = document.getElementById('mmpScrubReadout');
      if (!el || !this.mmpChart) return;
      const G = VeloPower.GRID;
      const i = Math.max(0, Math.min(G.length - 1, Number.isFinite(idx) ? idx : VeloPower.gridIndex(1200)));
      const sec = G[i];
      if (!this._pdc) this._pdc = this.pdcData();
      this._pdcSel = sec;
      this.pdcSetRide(i);
      this.pdcGlide();
      const d = this._pdc;
      const kg = Number(this.activeProfile.weightKg) || 0, perKg = this.pdcKg() > 0;
      const watts = (v) => (v > 0 ? `${v} W` : '--');
      const rel = (v) => (v > 0 && kg > 0 ? `${(v / kg).toFixed(2)} W/kg` : '');
      // The chosen unit leads, the other one follows.
      const lead = (v) => (perKg && v > 0 ? rel(v) : watts(v));
      const also = (v) => (perKg ? (v > 0 ? watts(v) : '') : rel(v));
      const when = (t) => (t ? new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: '2-digit' }) : '');
      const ride = (id, t) => (id ? `<button type="button" class="link-btn" data-ride="${esc(id)}" title="Open this ride">${when(t)}</button>` : '');
      const r = d.range.watts[i], a = d.allTime.watts[i], p = d.prev ? d.prev.watts[i] : null, live = d.live ? d.live[i] : null;
      const m = d.model && d.model.ok && sec <= 3600 ? Math.round(VeloPower.model(sec, d.model)) : null;
      const delta = r > 0 && p > 0 ? r - p : null;
      const pctOf = (v, base) => (v > 0 && base > 0 ? Math.round((v / base) * 100) : null);
      const livePct = pctOf(live, a);
      const isBest = r > 0 && r === a && !d.allTime.archive[i];
      const diff = (v) => (perKg && kg > 0 ? `${v > 0 ? '+' : ''}${(v / kg).toFixed(2)} W/kg` : `${v > 0 ? '+' : ''}${v} W`);
      const cells = [
        `<div class="scrub-cell"><span>Duration</span><b class="num">${VeloPower.durLabel(sec)}</b><small>${bandOf(sec).name}${sec >= 60 ? ` &middot; ${sec} s` : ''}</small></div>`,
        `<div class="scrub-cell" data-series="range"><span>This period</span><b class="num">${lead(r)}</b><small class="num">${also(r)} ${ride(d.range.ids[i], d.range.times[i])}</small></div>`,
        `<div class="scrub-cell" data-series="all"><span>All-time best</span><b class="num">${lead(a)}</b><small class="num">${isBest ? 'set in this period' : `${also(a)} ${d.allTime.archive[i] ? 'HealthFit archive' : ride(d.allTime.ids[i], d.allTime.times[i])}`}</small></div>`,
        d.prev ? `<div class="scrub-cell" data-series="prev"><span>vs previous period</span><b class="num ${delta > 0 ? 'pos' : delta < 0 ? 'neg' : ''}">${delta === null ? '--' : diff(delta)}</b><small class="num">${delta === null ? (p > 0 ? 'nothing this period' : 'no rides before') : `${lead(p)} before (${delta >= 0 ? '+' : ''}${Math.round((delta / p) * 100)}%)`}</small></div>` : '',
        `<div class="scrub-cell" data-series="model"><span>CP model</span><b class="num">${m ? lead(m) : '--'}</b><small class="num">${m && r > 0 ? `this period ${pctOf(r, m)}% of model` : d.model && d.model.ok ? 'model covers 1 s - 1 h' : 'no model yet'}</small></div>`,
        live > 0 || (this.recordedSamples || []).length >= 5 ? `<div class="scrub-cell" data-series="live"><span>This session</span><b class="num ${livePct !== null && livePct >= 100 ? 'pos' : ''}">${lead(live)}</b><small class="num">${live > 0 ? (livePct !== null ? `${livePct}% of PR${livePct >= 100 ? ' - New PR' : ''}` : also(live)) : `ride longer than ${VeloPower.durLabel(sec)}`}</small></div>` : ''
      ];
      el.innerHTML = cells.join('');
      if (!d.range.watts.some(v => v > 0) && !d.allTime.watts.some(v => v > 0)) {
        el.insertAdjacentHTML('beforeend', '<div class="scrub-empty">No rides with second-by-second power yet. Ride with your power meter, or import FIT / TCX files with power, and your curve appears here.</div>');
      }
      const canvas = this.mmpChart.canvas;
      canvas.setAttribute('aria-valuenow', String(i));
      canvas.setAttribute('aria-valuetext', `${VeloPower.durLabel(sec)}: ${r > 0 ? `${lead(r)} this period` : 'nothing this period'}${a > 0 ? `, all-time ${lead(a)}` : ''}`);
      document.querySelectorAll('#pdcBands .pdc-band').forEach(b => b.classList.toggle('is-on', b.dataset.band === bandOf(sec).key));
      const hint = document.getElementById('pdcHint');
      if (hint) hint.textContent = this._pdcHeld ? 'Held. Click the line again or press Esc to let go.' : 'Move along the curve to read it, click to hold a duration.';
    },

    /** Table view of the curve (accessible twin of the chart). */
    pdcTableHtml() {
      const d = this._pdc;
      if (!d) return '';
      const G = VeloPower.GRID;
      const m = d.model && d.model.ok ? d.model : null;
      const rows = G.map((t, i) => {
        const r = d.range.watts[i], a = d.allTime.watts[i], p = d.prev ? d.prev.watts[i] : null;
        if (!(r > 0) && !(a > 0)) return '';
        return `<tr><td>${VeloPower.durLabel(t)}</td><td class="num">${r > 0 ? r : '--'}</td><td class="num">${a > 0 ? a : '--'}</td>${d.prev ? `<td class="num">${p > 0 ? p : '--'}</td>` : ''}<td class="num">${m && t <= 3600 ? Math.round(VeloPower.model(t, m)) : '--'}</td></tr>`;
      }).join('');
      return `<table class="data-table pdc-table"><thead><tr><th>Duration</th><th>This period (W)</th><th>All-time (W)</th>${d.prev ? '<th>Previous (W)</th>' : ''}<th>Model (W)</th></tr></thead><tbody>${rows}</tbody></table>`;
    }
  });
})();
