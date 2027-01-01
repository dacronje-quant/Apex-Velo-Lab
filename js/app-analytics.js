/**
 * APEX VELO // LAB - Analytics mixin: Chart.js charts, PMC explorer, monthly peak NP and the weekly
 * progression charts. The power duration curve lives in app-pdc.js; the module dock, drill-down,
 * legend toggles, drag-zoom and expanded charts in app-ana-studio.js.
 */
(function () {
  // Categorical series colours for the Slipstream night surface (distinct hues, >=3:1 contrast).
  const VIZ = { cyan: '#4aa8ff', amber: '#ffae3d', rose: '#ff5c86', violet: '#9b7bff', lime: '#3ddc97', grey: '#7a85a3' };
  const INK = { primary: '#f1f4ff', secondary: '#a4acc6', muted: '#8f98b4', grid: 'rgba(255,255,255,0.06)' };

  function applyChartDefaults() {
    if (typeof Chart === 'undefined' || !Chart.defaults) return;
    try {
      Chart.defaults.font.family = "'Figtree', system-ui, sans-serif";
      Chart.defaults.font.size = 11;
      Chart.defaults.color = INK.secondary;
      Chart.defaults.borderColor = INK.grid;
      Chart.defaults.plugins.legend.display = false;
      Object.assign(Chart.defaults.plugins.tooltip, {
        backgroundColor: 'rgba(12, 16, 34, 0.94)', borderColor: 'rgba(255,255,255,0.14)', borderWidth: 1,
        titleColor: INK.primary, bodyColor: INK.secondary, padding: 12, cornerRadius: 14, boxPadding: 4,
        multiKeyBackground: 'transparent', footerColor: INK.muted, footerFont: { weight: '500' },
        titleFont: { weight: '600' }, bodyFont: { family: "'JetBrains Mono', ui-monospace, monospace", size: 11 }
      });
      // The swatch is the line's own colour, also where the area under it is nearly transparent.
      Chart.defaults.plugins.tooltip.callbacks.labelColor = (c) => {
        const solid = (v) => (typeof v === 'string' && !/^(transparent|#0b1220)$/i.test(v) ? v : null);
        const o = (c.element && c.element.options) || {}, bar = c.dataset.type === 'bar' || (!c.dataset.type && c.chart.config.type === 'bar');
        const color = bar ? solid(o.backgroundColor) || solid(c.dataset.hoverBackgroundColor) || INK.secondary : solid(c.dataset.borderColor) || solid(o.backgroundColor) || INK.secondary;
        return { borderColor: color, backgroundColor: color, borderRadius: 2 };
      };
      Chart.defaults.elements.line.borderWidth = 2;
      Chart.defaults.elements.point.radius = 0;
      Chart.defaults.elements.point.hoverRadius = 4;
    } catch (e) { /* older Chart.js - keep defaults */ }
  }

  const axis = (extra = {}) => ({ grid: { color: INK.grid, drawTicks: false }, border: { display: false }, ticks: { color: INK.muted, padding: 6 }, ...extra });

  /** Chart.js plugin: shaded TSB form-zone bands behind the PMC. */
  const formBandsPlugin = {
    id: 'formBands',
    beforeDatasetsDraw(chart) {
      const y = chart.scales.y;
      const area = y && chart.chartArea && { left: chart.chartArea.left, right: chart.chartArea.right, top: y.top, bottom: y.bottom };
      if (!area) return;
      const bands = [
        { from: 5, to: 60, color: 'rgba(34,197,94,0.06)' },
        { from: -10, to: 5, color: 'rgba(148,163,184,0.04)' },
        { from: -25, to: -10, color: 'rgba(8,145,178,0.07)' },
        { from: -40, to: -25, color: 'rgba(217,119,6,0.07)' },
        { from: -200, to: -40, color: 'rgba(225,29,72,0.08)' }
      ];
      const ctx = chart.ctx;
      ctx.save();
      bands.forEach(b => {
        const top = Math.max(area.top, y.getPixelForValue(b.to));
        const bottom = Math.min(area.bottom, y.getPixelForValue(b.from));
        if (bottom > top) { ctx.fillStyle = b.color; ctx.fillRect(area.left, top, area.right - area.left, bottom - top); }
      });
      ctx.restore();
    }
  };

  const DAY = 86400000;

  VeloApp.CHART = { VIZ, INK, axis };

  Object.assign(VeloApp.prototype, {
    // ---------------------------------------------------------------- init --
    initCharts() {
      applyChartDefaults();
      const ctxT = document.getElementById('liveTelemetryChart')?.getContext('2d');
      if (ctxT) {
        this.telemetryChart = new Chart(ctxT, {
          type: 'line',
          data: {
            labels: [],
            datasets: [
              { label: 'Power', data: [], borderColor: VIZ.cyan, backgroundColor: 'rgba(8,145,178,0.14)', fill: true, tension: 0.25, yAxisID: 'y' },
              { label: 'Target', data: [], borderColor: 'rgba(230,237,247,0.55)', borderDash: [4, 4], borderWidth: 1.5, stepped: true, yAxisID: 'y' },
              { label: 'Cadence', data: [], borderColor: VIZ.amber, borderWidth: 1.5, tension: 0.25, yAxisID: 'y1' },
              { label: 'Heart rate', data: [], borderColor: VIZ.rose, borderWidth: 1.5, tension: 0.25, yAxisID: 'y2' }
            ]
          },
          options: {
            responsive: true, maintainAspectRatio: false, animation: false, normalized: true,
            interaction: { mode: 'index', intersect: false },
            scales: {
              x: axis({ ticks: { color: INK.muted, maxTicksLimit: 8, maxRotation: 0 } }),
              y: axis({ position: 'left', beginAtZero: true, suggestedMax: Math.round((this.activeProfile.ftp || 200) * 1.3), title: { display: true, text: 'W', color: INK.muted } }),
              y1: { display: false, min: 40, max: 130 },
              y2: { display: false, min: 60, max: 200 }
            },
            plugins: { tooltip: { callbacks: { label: (c) => ` ${c.dataset.label}: ${c.parsed.y}${['Power', 'Target'].includes(c.dataset.label) ? ' W' : c.dataset.label === 'Cadence' ? ' rpm' : ' bpm'}` } } }
          }
        });
      }
      this.initPmcChart();
      this.initMmpChart();
      this.initFtpChart();
      if (this.initDriftChart) this.initDriftChart();
      this.initProgressionCharts();
      if (this.initDashboardCharts) this.initDashboardCharts();
    },

    initAnalyticsUi() {
      // One time range for the whole Analytics page (PMC, weekly load, trends).
      document.querySelectorAll('#anaRangePills .ana-range').forEach(p => this.on(p, 'click', () => this.setAnalyticsRange(p.dataset.range)));
      document.querySelectorAll('#progMetricPills .prog-metric').forEach(p => this.on(p, 'click', () => {
        document.querySelectorAll('#progMetricPills .prog-metric').forEach(x => { const on = x === p; x.classList.toggle('active', on); x.setAttribute('aria-checked', String(on)); });
        this.progMetric = p.dataset.metric;
        this.renderProgression();
      }));
      const delegateRide = (e) => {
        const el = e.target.closest('[data-ride]');
        if (el) this.showRideSummaryById(el.dataset.ride);
      };
      this.on(document.getElementById('progWeekRides'), 'click', delegateRide);
      this.on(document.getElementById('progRecords'), 'click', delegateRide);
      this.on(document.getElementById('mmpScrubReadout'), 'click', delegateRide);
      this.on(document.getElementById('cpModelBody'), 'click', delegateRide);
      this.initPdcControls();
      this.initAnalyticsNav();
      this.refreshAnalytics();
    },

    /** Sets the page-wide range: '6w' | '3m' | '6m' | '1y' | 'all'. */
    setAnalyticsRange(key) {
      const R = { '6w': [42, 6], '3m': [91, 13], '6m': [182, 26], '1y': [365, 52], all: [0, 0] };
      const v = R[key] || R['6m'];
      this.anaRange = R[key] ? key : '6m';
      this.pmcRange = v[0];
      this.progWeeks = v[1];
      document.querySelectorAll('#anaRangePills .ana-range').forEach(x => { const on = x.dataset.range === this.anaRange; x.classList.toggle('active', on); x.setAttribute('aria-checked', String(on)); });
      this.recalculatePmc();
      this.renderProgression();
      this.updateMmpChart();
      if (this.updateDriftChart) this.updateDriftChart();
      if (this.renderStrengthAnalytics) this.renderStrengthAnalytics();
      if (this.renderRunWalk) this.renderRunWalk();
      if (this.renderDashboard) this.renderDashboard();
    },

    /** Recomputes everything derived from history (cheap enough to call after any history change). */
    refreshAnalytics() {
      // Off screen nothing is drawn: opening the Analytics tab always comes through here again (handleTabSwitched).
      if (this.activeTab === 'analytics' || window.__APEX_TEST_MODE__) {
        this.recalculatePmc();
        this.updateFtpChart();
        if (this.renderFtpMethods) this.renderFtpMethods();
        if (this.updateDriftChart) this.updateDriftChart();
        this.updateMmpChart();
        this.renderProgression();
        if (this.renderStrengthAnalytics) this.renderStrengthAnalytics();
        if (this.renderRunWalk) this.renderRunWalk();
        if (this.renderDashboard) this.renderDashboard();
      }
      this.updateHeroStats && this.updateHeroStats();
      if (this.renderLiveWbal && !this.isPlaying) this.renderLiveWbal();
    },

    // ----------------------------------------------------------- telemetry --
    updateTelemetryChart(timeSec, power, cad, hr, target) {
      const chart = this.telemetryChart;
      if (!chart) return;
      chart.data.labels.push(this.fmtTime(timeSec));
      chart.data.datasets[0].data.push(power);
      chart.data.datasets[1].data.push(target);
      chart.data.datasets[2].data.push(cad || null);
      chart.data.datasets[3].data.push(hr || null);
      if (chart.data.labels.length > 120) {
        chart.data.labels.shift();
        chart.data.datasets.forEach(ds => ds.data.shift());
      }
      if (this.activeTab === 'cockpit' && !this.isZenMode && !document.hidden) chart.update('none');
    },

    // ------------------------------------------------------------------ PMC --
    pmcDays() {
      if (this.pmcRange === 'ytd') return VeloMetrics.daysYearToDate();
      return Number(this.pmcRange) || 0;
    },

    initPmcChart() {
      const ctx = document.getElementById('pmcChartCanvas')?.getContext('2d');
      if (!ctx) return;
      this.pmcChart = new Chart(ctx, {
        type: 'line',
        data: {
          labels: [],
          datasets: [
            { label: 'Fitness (CTL)', data: [], borderColor: VIZ.cyan, backgroundColor: 'rgba(8,145,178,0.12)', fill: 'origin', tension: 0.3, order: 1, yAxisID: 'y' },
            { label: 'Strain (ATL)', data: [], borderColor: VIZ.rose, tension: 0.3, order: 2, yAxisID: 'y' },
            { label: 'Freshness (TSB)', data: [], borderColor: VIZ.amber, borderDash: [5, 3], tension: 0.3, order: 3, yAxisID: 'y' },
            { label: 'Daily TSS', type: 'bar', data: [], backgroundColor: 'rgba(148,163,184,0.28)', hoverBackgroundColor: 'rgba(148,163,184,0.5)', borderRadius: 2, barPercentage: 0.9, categoryPercentage: 1, order: 4, yAxisID: 'yT' }
          ]
        },
        options: {
          responsive: true, maintainAspectRatio: false, animation: { duration: 400 },
          interaction: { mode: 'index', intersect: false },
          scales: {
            x: axis({ ticks: { color: INK.muted, maxTicksLimit: 10, maxRotation: 0, autoSkip: true } }),
            // Daily TSS in its own lane under the lines: on a shared axis one big day squashes them.
            yT: axis({ stack: 'pmc', stackWeight: 1.2, offset: true, beginAtZero: true, ticks: { color: INK.muted, maxTicksLimit: 4 }, title: { display: true, text: 'TSS', color: INK.muted } }),
            y: axis({ stack: 'pmc', stackWeight: 4, offset: true, title: { display: true, text: 'Load (TSS/day)', color: INK.muted } })
          },
          plugins: {
            tooltip: {
              callbacks: {
                title: (items) => {
                  const k = this._pmcKeys ? this._pmcKeys[items[0].dataIndex] : null;
                  return k ? new Date(k + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) : items[0].label;
                },
                label: (c) => ` ${c.dataset.label}: ${c.dataset.label === 'Daily TSS' ? c.parsed.y : (c.parsed.y > 0 && c.datasetIndex === 2 ? '+' : '') + c.parsed.y}`,
                footer: (items) => {
                  const tsb = items.find(i => i.datasetIndex === 2);
                  return tsb ? `Form: ${VeloMetrics.formZone(tsb.parsed.y).label}` : '';
                }
              }
            }
          }
        },
        plugins: [formBandsPlugin]
      });
      this.recalculatePmc();
    },

    recalculatePmc() {
      const pmc = this.analytics.calculatePmcHistory(this.completedWorkouts, this.pmcDays(), this.pmcOpts());
      if (this.pmcChart) {
        // New data under the chart: a drag-zoom on the old dates no longer means anything.
        if (this.resetChartZoom) this.resetChartZoom(this.pmcChart, true);
        this._pmcKeys = pmc.dateKeys;
        this.pmcChart.data.labels = pmc.labels;
        this.pmcChart.data.datasets[0].data = pmc.ctlData;
        this.pmcChart.data.datasets[1].data = pmc.atlData;
        this.pmcChart.data.datasets[2].data = pmc.tsbData;
        if (this.pmcChart.data.datasets[3]) this.pmcChart.data.datasets[3].data = pmc.tssData;
        this.pmcChart.update();
      }
      const has = this.cyclingRides().length > 0;
      this.setText('pmcValCtl', has ? pmc.currentCtl.toFixed(1) : '--');
      this.setText('pmcValAtl', has ? pmc.currentAtl.toFixed(1) : '--');
      this.setText('pmcValTsb', has ? (pmc.currentTsb >= 0 ? '+' : '') + pmc.currentTsb.toFixed(1) : '--');
      const badge = document.getElementById('pmcFormStatus');
      if (badge) {
        const z = VeloMetrics.formZone(pmc.currentTsb);
        badge.textContent = has ? z.label : '--';
        badge.className = `form-badge ${has ? 'form-' + z.key : ''}`;
        badge.title = has ? z.desc : '';
      }
      return pmc;
    },

    // ------------------------------------------------------------------ MMP --
    /** HealthFit archive bests at VeloMetrics.MMP_DURATIONS (from before the app), or null. */
    archiveMmp() {
      return (typeof APEX_LOCAL_HISTORY !== 'undefined' && APEX_LOCAL_HISTORY && APEX_LOCAL_HISTORY.allTimeMmp && Array.isArray(APEX_LOCAL_HISTORY.allTimeMmp.watts))
        ? APEX_LOCAL_HISTORY.allTimeMmp.watts : null;
    },

    /** All-time bests at VeloMetrics.MMP_DURATIONS: archive plus every recorded ride (cached curves). */
    getAllTimeMmpBests() {
      const rides = this.cyclingRides();
      if (!rides.length) return [];
      const archive = this.archiveMmp();
      const bests = VeloMetrics.MMP_DURATIONS.map((d, i) => (archive && Number(archive[i]) > 0 ? Number(archive[i]) : null));
      rides.forEach(w => {
        const curve = this.rideMmp(w);
        if (curve) curve.forEach((v, i) => { if (v !== null && (bests[i] === null || v > bests[i])) bests[i] = v; });
      });
      return bests;
    },

    getCurrentRideMmp() {
      if (!this.recordedSamples || this.recordedSamples.length < 5) return [];
      return VeloMetrics.mmpCurve(this.recordedSamples);
    },

    // ------------------------------------------------------ monthly peak NP --
    /**
     * Per month: peak NP (bars), the FTP in use at month end (from the FTP stored with each ride and
     * the profile's FTP-change log) and the best FTP the rides proved (20 min x 0.95 / 60 min).
     */
    getFtpProgressionData(now = new Date()) {
      const rides = this.cyclingRides();
      if (!rides.length) return { labels: [], data: [], ftp: [], proven: [] };
      const monthly = new Map();
      const monthKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      [...rides]
        .filter(w => w.date && (w.np > 0 || w.avgWatts > 0))
        .sort((a, b) => new Date(a.date) - new Date(b.date))
        .forEach(w => {
          const d = new Date(w.date);
          if (isNaN(d.getTime())) return;
          const key = monthKey(d);
          const val = w.np || w.avgWatts || 0;
          let e = monthly.get(key);
          if (!e) { e = { label: d.toLocaleDateString('en-US', { month: 'short', year: '2-digit' }), maxNp: val, ftp: null, ftpAt: 0, proven: null }; monthly.set(key, e); }
          else if (val > e.maxNp) e.maxNp = val;
          const f = Number(w.ftpAtRide) || 0;
          if (f > 0 && d.getTime() >= e.ftpAt) { e.ftp = f; e.ftpAt = d.getTime(); }
          const ev = this.ftpEvidenceOf ? this.ftpEvidenceOf(w) : null;
          if (ev && ev.estimate > 0 && (e.proven === null || ev.estimate > e.proven)) e.proven = ev.estimate;
        });
      // FTP changes made in the profile (one-click update or manual edit) count from their date.
      const log = Array.isArray(this.activeProfile.ftpHistory) ? this.activeProfile.ftpHistory : [];
      // Include months without rides, from the first FTP change through the current month.
      const currentMonth = monthKey(new Date(now));
      const changes = log.filter(x => x && x.date && !isNaN(new Date(x.date).getTime()) && Number(x.ftp) > 0)
        .map(x => new Date(x.date)).filter(d => monthKey(d) <= currentMonth);
      if (changes.length) {
        const first = new Date(Math.min(...changes.map(d => d.getTime())));
        for (let i = 0; ; i++) {
          const d = new Date(first.getFullYear(), first.getMonth() + i, 1, 12);
          const key = monthKey(d);
          if (key > currentMonth) break;
          if (!monthly.has(key)) monthly.set(key, { label: d.toLocaleDateString('en-US', { month: 'short', year: '2-digit' }), maxNp: null, ftp: null, ftpAt: 0, proven: null });
        }
      }
      log.forEach(x => {
        const d = new Date(x.date);
        const e = monthly.get(monthKey(d));
        if (e && d.getTime() >= e.ftpAt && Number(x.ftp) > 0) { e.ftp = Number(x.ftp); e.ftpAt = d.getTime(); }
      });
      const labels = [], data = [], ftp = [], proven = [];
      let carry = null;
      [...monthly.keys()].sort().map(key => monthly.get(key)).forEach(e => {
        carry = e.ftp || carry;
        // Only efforts that actually tested FTP (within 5% of it, or above): an easy hour only proves a floor.
        const tested = e.proven !== null && (!carry || e.proven >= carry * 0.95);
        labels.push(e.label); data.push(e.maxNp); ftp.push(carry); proven.push(tested ? e.proven : null);
      });
      return { labels, data, ftp, proven };
    },

    initFtpChart() {
      const ctx = document.getElementById('ftpProgressChartCanvas')?.getContext('2d');
      if (!ctx) return;
      const d = this.getFtpProgressionData();
      this.ftpChart = new Chart(ctx, {
        type: 'bar',
        data: {
          labels: d.labels,
          datasets: [
            { label: 'Peak monthly NP', data: d.data, backgroundColor: 'rgba(124,58,237,0.55)', hoverBackgroundColor: VIZ.violet, borderRadius: 4, maxBarThickness: 36, order: 3 },
            { type: 'line', label: 'FTP in use', data: d.ftp, borderColor: VIZ.amber, backgroundColor: VIZ.amber, borderWidth: 2, stepped: 'middle', pointRadius: 0, spanGaps: true, order: 1 },
            { type: 'line', label: 'FTP your rides proved', data: d.proven, borderColor: VIZ.lime, backgroundColor: VIZ.lime, showLine: false, pointStyle: 'triangle', pointRadius: 6, pointHoverRadius: 8, order: 0 }
          ]
        },
        options: {
          responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
          scales: { x: axis({ grid: { display: false } }), y: axis({ suggestedMin: 100, title: { display: true, text: 'W', color: INK.muted } }) },
          plugins: {
            legend: { display: true, labels: { color: INK.secondary, boxWidth: 10, usePointStyle: true } },
            tooltip: { filter: (c) => c.parsed.y !== null, callbacks: { label: (c) => c.datasetIndex === 0 ? ` Peak NP: ${c.parsed.y} W (${(c.parsed.y / this.activeProfile.ftp * 100).toFixed(0)}% of FTP)`
              : c.datasetIndex === 1 ? ` FTP in use: ${c.parsed.y} W` : ` Proven by a ride: ${c.parsed.y} W (best 20 min x 0.95 or 60 min)` } }
          }
        }
      });
      this.updateFtpDelta(d);
      if (this.initFtpMetricsChart) this.initFtpMetricsChart();
    },

    updateFtpChart() {
      if (!this.ftpChart) return;
      const d = this.getFtpProgressionData();
      this.ftpChart.data.labels = d.labels;
      this.ftpChart.data.datasets[0].data = d.data;
      if (this.ftpChart.data.datasets[1]) this.ftpChart.data.datasets[1].data = d.ftp;
      if (this.ftpChart.data.datasets[2]) this.ftpChart.data.datasets[2].data = d.proven;
      this.ftpChart.update();
      this.updateFtpDelta(d);
    },

    updateFtpDelta(d) {
      const el = document.getElementById('ftpDeltaLabel');
      if (!el) return;
      // FTP change over the period shown (the FTP in use), else the peak-NP change for rides without FTP.
      // Months without a value (no rides, or no FTP yet) are left out, so "since" names the first month compared.
      const points = (values) => (values || []).map((v, i) => ({ v, label: d.labels[i] })).filter(p => p.v > 0);
      const ftps = points(d.ftp), nps = points(d.data);
      const series = ftps.length >= 2 ? ftps : nps;
      if (series.length < 2) { el.textContent = ftps.length ? `FTP ${ftps[0].v} W` : nps.length ? `${nps[0].v} W` : '--'; el.classList.remove('chip-lime'); return; }
      const delta = series[series.length - 1].v - series[0].v;
      el.textContent = `${ftps.length >= 2 ? 'FTP ' : ''}${delta >= 0 ? '+' : ''}${delta} W since ${series[0].label}`;
      el.classList.toggle('chip-lime', delta > 0);
    },

    // ---------------------------------------------------------- biomechanics --
    // ------------------------------------------------- progression dashboard --
    initProgressionCharts() {
      const ctxW = document.getElementById('progWeeklyChart')?.getContext('2d');
      if (ctxW) {
        this.progWeeklyChart = new Chart(ctxW, {
          type: 'bar',
          data: { labels: [], datasets: [
            { label: 'Weekly', data: [], backgroundColor: [], borderRadius: 4, maxBarThickness: 28, order: 2 },
            { label: '4-week average', type: 'line', data: [], borderColor: VIZ.amber, borderWidth: 2, tension: 0.35, pointRadius: 0, order: 1 }
          ] },
          options: {
            responsive: true, maintainAspectRatio: false, animation: { duration: 350 },
            interaction: { mode: 'index', intersect: false },
            onClick: (evt, els) => { if (els && els.length) this.showWeekRides(els[0].index); },
            onHover: (evt, els) => { if (evt && evt.native && evt.native.target) evt.native.target.style.cursor = els && els.length ? 'pointer' : 'default'; },
            scales: { x: axis({ grid: { display: false }, ticks: { color: INK.muted, maxRotation: 0, autoSkip: true, maxTicksLimit: 12 } }), y: axis({ beginAtZero: true }) },
            plugins: { tooltip: { callbacks: {
              title: (items) => { const w = this._progWeeks && this._progWeeks[items[0].dataIndex]; return w ? `Week of ${w.start.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}` : ''; },
              label: (c) => ` ${c.dataset.label}: ${this.fmtProgMetric(c.parsed.y)}`,
              footer: (items) => { const w = this._progWeeks && this._progWeeks[items[0].dataIndex]; return w ? `${w.rides} ride${w.rides === 1 ? '' : 's'} - click for details` : ''; }
            } } }
          }
        });
      }
      const ctxS = document.getElementById('progScatterChart')?.getContext('2d');
      if (ctxS) {
        this.progScatterChart = new Chart(ctxS, {
          type: 'scatter',
          data: { datasets: [{ label: 'Rides', data: [], pointRadius: 5, pointHoverRadius: 8, pointBackgroundColor: [], pointBorderColor: '#0b1220', pointBorderWidth: 1.5 }] },
          options: {
            responsive: true, maintainAspectRatio: false, animation: { duration: 300 },
            interaction: { mode: 'nearest', intersect: false },
            onClick: (evt, els) => { const p = els && els.length ? this._progScatter[els[0].index] : null; if (p && this.chartOpens(evt, this.progScatterChart, els[0], 40)) this.showRideSummaryById(p.id); },
            onHover: (evt, els) => { if (evt && evt.native && evt.native.target) evt.native.target.style.cursor = els && els.length ? 'pointer' : 'default'; },
            scales: {
              x: axis({ title: { display: true, text: 'Duration (min)', color: INK.muted }, beginAtZero: true }),
              y: axis({ title: { display: true, text: 'NP (W)', color: INK.muted } })
            },
            plugins: { tooltip: { callbacks: {
              title: (items) => { const p = this._progScatter[items[0].dataIndex]; return p ? p.title : ''; },
              label: (c) => { const p = this._progScatter[c.dataIndex]; return p ? [` ${new Date(p.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`, ` ${p.x} min - NP ${p.y} W`, ` TSS ${p.tss}${p.ifac ? ` - IF ${p.ifac.toFixed(2)}` : ''}`] : ''; },
              footer: () => this.chartOpensHint()
            } } }
          }
        });
      }
    },

    fmtProgMetric(v) {
      if (v === null || v === undefined) return '--';
      switch (this.progMetric) {
        case 'hours': return `${Number(v).toFixed(1)} h`;
        case 'kj': return `${Math.round(v).toLocaleString()} kJ`;
        case 'rides': return `${v}`;
        case 'zones': return `${Number(v).toFixed(1)} h`;
        default: return `${Math.round(v)} TSS`;
      }
    },

    renderProgression() {
      const rides = this.cyclingRides();
      const weeks = VeloProgress.weekly(rides, this.progWeeks);
      this._progWeeks = weeks;
      const metric = this.progMetric || 'tss';
      const titles = { tss: 'Weekly training load (TSS)', hours: 'Weekly riding time', kj: 'Weekly mechanical work', rides: 'Rides per week', zones: 'Weekly time in power zones' };
      this.setText('progWeeklyTitle', titles[metric]);
      this.setText('progWeeklyHint', metric === 'zones' ? 'Hours per zone from 1 Hz power - click a week to list its rides' : 'Click a week to list its rides');

      const chart = this.progWeeklyChart;
      if (chart && metric === 'zones') {
        // Stacked hours per Coggan zone (rides with second-by-second power only).
        if (!this._progBaseDatasets) this._progBaseDatasets = chart.data.datasets;
        const byId = new Map(rides.map(r => [r.id, r]));
        const zoneHours = weeks.map(w => {
          const z = [0, 0, 0, 0, 0, 0, 0];
          w.rideIds.forEach(id => { const zs = byId.has(id) ? this.rideZoneSeconds(byId.get(id)) : null; if (zs) zs.forEach((v, i) => { z[i] += v / 3600; }); });
          return z;
        });
        chart.data.labels = weeks.map(w => w.label);
        chart.data.datasets = VeloMetrics.ZONES.map((Z, i) => ({
          label: `${Z.short} ${Z.name}`, data: zoneHours.map(z => Math.round(z[i] * 100) / 100), backgroundColor: Z.color,
          borderColor: '#0d1424', borderWidth: { top: 2, right: 0, bottom: 0, left: 0 }, borderSkipped: false, maxBarThickness: 28, stack: 'zones'
        }));
        chart.options.scales.x.stacked = true; chart.options.scales.y.stacked = true;
        chart.options.plugins.legend = { display: true, position: 'bottom', labels: { color: INK.secondary, boxWidth: 10, boxHeight: 10, padding: 10 } };
        chart.options.plugins.tooltip.filter = (it) => it.parsed.y > 0;
        chart.update();
      } else if (chart) {
        if (this._progBaseDatasets) { chart.data.datasets = this._progBaseDatasets; this._progBaseDatasets = null; }
        chart.options.scales.x.stacked = false; chart.options.scales.y.stacked = false;
        chart.options.plugins.legend = { display: false };
        chart.options.plugins.tooltip.filter = undefined;
      }

      if (chart && metric !== 'zones') {
        const vals = weeks.map(w => w[metric]);
        const avg = vals.map((_, i) => {
          const slice = vals.slice(Math.max(0, i - 3), i + 1);
          return Math.round((slice.reduce((a, b) => a + b, 0) / slice.length) * 10) / 10;
        });
        this.progWeeklyChart.data.labels = weeks.map(w => w.label);
        this.progWeeklyChart.data.datasets[0].data = vals;
        this.progWeeklyChart.data.datasets[0].label = titles[metric];
        this.progWeeklyChart.data.datasets[0].backgroundColor = weeks.map((w, i) => (i === weeks.length - 1 ? 'rgba(8,145,178,0.95)' : 'rgba(8,145,178,0.5)'));
        this.progWeeklyChart.data.datasets[1].data = avg;
        this.progWeeklyChart.update();
      }

      // KPIs with deltas vs the preceding period of equal length
      const k = VeloProgress.kpis(rides, this.progWeeks);
      this._progKpis = k;
      const kpiEl = document.getElementById('progKpis');
      if (kpiEl) {
        const delta = (cur, prev, fmt) => {
          if (!k.prev || prev === null || prev === undefined) return '';
          const d = cur - prev;
          if (!prev && !cur) return '<span class="delta flat">--</span>';
          const pct = prev ? Math.round((d / prev) * 100) : null;
          return `<span class="delta ${d > 0 ? 'up' : d < 0 ? 'down' : 'flat'}">${d > 0 ? '+' : ''}${fmt(d)}${pct !== null ? ` (${pct > 0 ? '+' : ''}${pct}%)` : ''}</span>`;
        };
        const c = k.cur, p = k.prev || {};
        const tiles = [
          ['Rides', c.rides, delta(c.rides, p.rides, v => v), 'gap'],
          ['Hours', c.hours.toFixed(1), delta(c.hours, p.hours, v => v.toFixed(1)), 'gap'],
          ['TSS', c.tss.toLocaleString(), delta(c.tss, p.tss, v => Math.round(v)), 'tss'],
          ['Work', `${Math.round(c.kj / 1000 * 10) / 10} MJ`, delta(c.kj / 1000, (p.kj || 0) / 1000, v => v.toFixed(1)), 'kj'],
          ['Avg NP', c.avgNp ? `${c.avgNp} W` : '--', c.avgNp && p.avgNp ? delta(c.avgNp, p.avgNp, v => Math.round(v)) : '', 'np'],
          ['Longest', c.longestSec ? this.fmtTime(c.longestSec) : '--', '', 'gap']
        ];
        kpiEl.innerHTML = tiles.map(([l, v, d, term]) => `<div class="kpi"${VeloGlossary.tip(term) ? ` title="${VeloApp.esc(VeloGlossary.tip(term))}"` : ''}><span class="kpi-lbl">${l}${VeloGlossary.html(term)}</span><span class="kpi-val num">${v}</span>${d || '<span class="delta flat">&nbsp;</span>'}</div>`).join('') +
          `<div class="kpi-caption">${k.prev ? 'vs previous ' + (this.progWeeks >= 52 ? '12 months' : this.progWeeks + ' weeks') : 'all recorded history'}</div>`;
      }

      // Intensity mix (hours by ride IF band)
      const from = this.progWeeks > 0 ? k.start : null;
      const mix = VeloProgress.intensityMix(rides, from);
      const mixEl = document.getElementById('progIntensityMix');
      if (mixEl) {
        const total = mix.bands.reduce((a, b) => a + b.hours, 0);
        mixEl.innerHTML = total > 0 ? mix.bands.map(b => {
          const pct = total ? (b.hours / total) * 100 : 0;
          return `<div class="mix-row" title="${b.rides} rides"><span class="mix-lbl"><i style="background:${b.color}"></i>${b.label}</span><span class="mix-bar"><span style="width:${pct.toFixed(1)}%;background:${b.color}"></span></span><span class="mix-val num">${b.hours.toFixed(1)}h</span></div>`;
        }).join('') + (mix.unknownRides ? `<div class="mix-note">${mix.unknownRides} ride${mix.unknownRides === 1 ? '' : 's'} (${mix.unknownHours.toFixed(1)} h) without recorded power are not classified.</div>` : '')
          : `<div class="mix-note">No rides with recorded power in this period${mix.unknownRides ? ` (${mix.unknownRides} without power data)` : ''}.</div>`;
      }

      // Records
      const rec = VeloProgress.records(rides);
      const recEl = document.getElementById('progRecords');
      if (recEl) {
        const row = (label, r, val) => r ? `<button type="button" class="record-row" data-ride="${VeloApp.esc(r.r.id)}"><svg class="ic ic-xs"><use href="#i-trophy"/></svg><span>${label}</span><b class="num">${val}</b><small>${new Date(r.r.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: '2-digit' })}</small></button>` : '';
        recEl.innerHTML = [
          row('Best NP', rec.bestNp, rec.bestNp ? `${rec.bestNp.v} W` : ''),
          row('Longest ride', rec.longest, rec.longest ? this.fmtTime(rec.longest.v) : ''),
          row('Biggest TSS', rec.bigTss, rec.bigTss ? `${rec.bigTss.v}` : ''),
          row('Most work', rec.bigKj, rec.bigKj ? `${rec.bigKj.v} kJ` : ''),
          rec.bestWeek && rec.bestWeek.tss ? `<div class="record-row static"><svg class="ic ic-xs"><use href="#i-trophy"/></svg><span>Biggest week</span><b class="num">${rec.bestWeek.tss} TSS</b><small>${rec.bestWeek.label}</small></div>` : '',
          rec.streak ? `<div class="record-row static"><svg class="ic ic-xs"><use href="#i-trophy"/></svg><span>Longest streak</span><b class="num">${rec.streak} day${rec.streak === 1 ? '' : 's'}</b><small></small></div>` : ''
        ].join('') || '<div class="mix-note">No rides yet.</div>';
      }

      // Scatter
      const pts = VeloProgress.scatter(rides, from);
      this._progScatter = pts;
      if (this.progScatterChart) {
        this.progScatterChart.data.datasets[0].data = pts.map(p => ({ x: p.x, y: p.y }));
        this.progScatterChart.data.datasets[0].pointBackgroundColor = pts.map(p => p.color);
        this.progScatterChart.update();
      }
      const wr = document.getElementById('progWeekRides');
      if (wr && !weeks.some(w => w.key === wr.dataset.week)) { wr.innerHTML = ''; delete wr.dataset.week; }
    },

    showWeekRides(index) {
      const w = this._progWeeks && this._progWeeks[index];
      const el = document.getElementById('progWeekRides');
      if (!w || !el) return;
      el.dataset.week = w.key;
      const rides = this.cyclingRides().filter(r => w.rideIds.includes(r.id)).sort((a, b) => new Date(a.date) - new Date(b.date));
      el.innerHTML = `<div class="week-rides-head">Week of ${w.start.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}: <b class="num">${w.tss} TSS</b> - <b class="num">${w.hours} h</b> - ${w.rides} ride${w.rides === 1 ? '' : 's'}</div>` +
        (rides.length ? rides.map(r => `<button type="button" class="ride-chip" data-ride="${VeloApp.esc(r.id)}"><span>${new Date(r.date).toLocaleDateString('en-US', { weekday: 'short' })}</span><b>${VeloApp.esc(r.title)}</b><small class="num">${this.fmtTime(r.duration)}${r.tss ? ` - ${r.tss} TSS` : ''}</small></button>`).join('') : '<span class="mix-note">Rest week.</span>');
    }
  });
})();
