/**
 * APEX VELO // LAB - Run / Walk panel (mixin on VeloApp).
 *
 * Drives Analytics > Run / Walk: key numbers, distance per week, pace / heart rate / distance per heartbeat of every
 * session, records and the session list. The maths is in js/velo-run-walk.js.
 */
(function () {
  const R = () => VeloRunWalk;
  const esc = (s) => VeloApp.esc(s);
  // Darker steps of the run and walk colours on the calendar; the points differ in shape as well.
  const KIND = { run: { label: 'Run', color: '#e8791f', point: 'circle' }, walk: { label: 'Walk', color: '#1fa97c', point: 'triangle' } };
  const TREND = {
    pace: { title: 'Pace per session', unit: 'min/km', get: (s) => s.pace, fmt: (v) => `${R().fmtPace(v)} /km`, tick: (v) => R().fmtPace(v), reverse: true,
      note: 'Average pace of each session; higher on the chart is faster.' },
    hr: { title: 'Average heart rate per session', unit: 'bpm', get: (s) => s.hr, fmt: (v) => `${Math.round(v)} bpm`, tick: (v) => Math.round(v),
      note: 'A lower heart rate at the same pace means it costs you less effort.' },
    perBeat: { title: 'Distance per heartbeat', unit: 'metres', get: (s) => s.perBeat, fmt: (v) => `${v.toFixed(2)} m`, tick: (v) => v.toFixed(2),
      note: 'How far each heartbeat takes you. Rising over the weeks means you are getting fitter; hills, heat and wind lower it for a day.' }
  };
  const WEEK = { km: { title: 'distance', unit: 'km', dec: 1 }, hours: { title: 'time', unit: 'h', dec: 1 }, sessions: { title: 'sessions', unit: '', dec: 0 } };
  const day = (ms, extra = {}) => new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...extra });

  Object.assign(VeloApp.prototype, {
    initRunWalk() {
      const panel = document.getElementById('ana-panel-runwalk');
      if (!panel || typeof VeloRunWalk === 'undefined') return;
      this.rwKind = 'all'; this.rwWeek = 'km'; this.rwTrend = 'pace';
      // One set of pills each: what to show, the weekly measure and the trend measure.
      this.on(panel, 'click', (e) => {
        const ride = e.target.closest('[data-ride]');
        if (ride) { this.showRideSummaryById(ride.dataset.ride); return; }
        const b = e.target.closest('[data-rw]');
        if (!b) return;
        this[b.dataset.rw] = b.dataset.v;
        panel.querySelectorAll(`[data-rw="${b.dataset.rw}"]`).forEach(x => { const on = x === b; x.classList.toggle('active', on); x.setAttribute('aria-pressed', String(on)); });
        this.renderRunWalk();
      });
      this.initRunWalkCharts();
      this.renderRunWalk();
    },

    initRunWalkCharts() {
      if (typeof Chart === 'undefined') return;
      const { INK, axis } = VeloApp.CHART;
      const pointer = (evt, els) => { if (evt?.native?.target) evt.native.target.style.cursor = els?.length ? 'pointer' : 'default'; };
      const legend = { display: true, position: 'bottom', labels: { color: INK.secondary, boxWidth: 9, boxHeight: 9, padding: 14, usePointStyle: true } };
      const kinds = Object.entries(KIND);

      const w = document.getElementById('rwWeeklyCanvas')?.getContext('2d');
      if (w) this.rwWeeklyChart = new Chart(w, {
        type: 'bar',
        data: { labels: [], datasets: [
          ...kinds.map(([kind, k]) => ({ kind, label: k.label, data: [], backgroundColor: k.color, borderColor: '#0d1122', borderWidth: { top: 2 }, borderRadius: 4, borderSkipped: false, maxBarThickness: 28, stack: 'd', order: 2, pointStyle: k.point })),
          { label: '4-week average', data: [], type: 'line', borderColor: INK.primary, borderWidth: 2, cubicInterpolationMode: 'monotone', pointRadius: 0, pointHoverRadius: 4, stack: 'avg', order: 1, pointStyle: 'line' }
        ] },
        options: {
          responsive: true, maintainAspectRatio: false, animation: { duration: 300 }, interaction: { mode: 'index', intersect: false },
          onClick: (evt, els) => { if (els?.length) this.showRunWalkWeek(els[0].index); }, onHover: pointer,
          scales: {
            x: axis({ stacked: true, grid: { display: false }, ticks: { color: INK.muted, maxTicksLimit: 8, maxRotation: 0 } }),
            y: axis({ stacked: true, beginAtZero: true, ticks: { color: INK.muted, maxTicksLimit: 6 }, title: { display: true, text: 'km', color: INK.muted } })
          },
          plugins: { legend, tooltip: { callbacks: { label: (c) => { const m = WEEK[this.rwWeek]; return ` ${c.dataset.label}: ${c.parsed.y.toFixed(m.dec)} ${m.unit}`; } } } }
        }
      });

      const t = document.getElementById('rwTrendCanvas')?.getContext('2d');
      if (t) this.rwTrendChart = new Chart(t, {
        type: 'line',
        data: { datasets: kinds.map(([kind, k]) => ({ kind, label: k.label, data: [], borderColor: k.color, backgroundColor: k.color, borderWidth: 2, tension: 0, pointStyle: k.point, pointRadius: kind === 'walk' ? 6.5 : 5, pointHoverRadius: 8, pointHitRadius: 14, pointBorderColor: '#0d1122', pointBorderWidth: 2 })) },
        options: {
          responsive: true, maintainAspectRatio: false, animation: { duration: 280 }, interaction: { mode: 'nearest', intersect: false },
          onClick: (evt, els) => { const p = els?.length && this.rwTrendChart.data.datasets[els[0].datasetIndex].data[els[0].index]; if (p) this.showRideSummaryById(p.s.id); }, onHover: pointer,
          scales: {
            x: axis({ type: 'linear', grid: { display: false },
              afterBuildTicks: (x) => { const n = x.width < 420 ? 3 : 6; x.ticks = Array.from({ length: n + 1 }, (_, i) => ({ value: x.min + (x.max - x.min) * i / n })); },
              ticks: { color: INK.muted, maxTicksLimit: 7, maxRotation: 0, callback: (v) => day(v, this.progWeeks === 0 || this.progWeeks >= 52 ? { day: undefined, year: '2-digit' } : {}) } }),
            y: axis({ grace: '8%', ticks: { color: INK.muted, callback: (v) => TREND[this.rwTrend].tick(v) }, title: { display: true, text: 'min/km', color: INK.muted } })
          },
          plugins: { legend, tooltip: { callbacks: {
            title: (items) => items[0] ? `${day(items[0].raw.s.ms, { weekday: 'short', year: 'numeric' })} · ${items[0].raw.s.title}` : '',
            label: (c) => ` ${c.dataset.label}: ${TREND[this.rwTrend].fmt(c.parsed.y)}`,
            afterLabel: (c) => { const s = c.raw.s; return ` ${R().fmtKm(s.km)} in ${this.fmtTime(s.sec)}${s.hr ? `, ${Math.round(s.hr)} bpm` : ''}`; }
          } } }
        }
      });
    },

    renderRunWalk() {
      if (typeof VeloRunWalk === 'undefined' || !document.getElementById('ana-panel-runwalk') || !this.rwKind) return;
      const everything = R().sessions(this.completedWorkouts), all = this.rwKind === 'all' ? everything : everything.filter(s => s.kind === this.rwKind);
      document.getElementById('rwEmpty').hidden = everything.length > 0;
      document.getElementById('rwBody').hidden = !everything.length;
      if (!everything.length) return;
      const days = Number(this.pmcRange) || 0, weeks = this.progWeeks === 0 ? 0 : Number(this.progWeeks) || 26;
      this.renderRunWalkKpis(all, days, weeks);
      this.renderRunWalkWeeks(all, weeks);
      this.renderRunWalkTrend(R().inWindow(all, days), days);
      this.renderRunWalkRecords(all);
      this.renderRunWalkTable(R().inWindow(all, days));
    },

    renderRunWalkKpis(all, days, weeks) {
      // Pace and heartbeats of runs and walks together mean nothing, so with both shown those two are of the runs.
      const paceKind = this.rwKind === 'walk' ? 'walk' : all.some(s => s.kind === 'run') ? 'run' : 'walk';
      const { cur, prev } = R().kpis(all, days), one = R().kpis(all.filter(s => s.kind === paceKind), days), name = KIND[paceKind].label;
      const delta = (a, b, fmt, lowerIsBetter = false) => {
        if (!a || !b) return '<span class="delta flat">&nbsp;</span>';
        const d = a - b, good = lowerIsBetter ? d < 0 : d > 0, text = fmt(Math.abs(d));
        return `<span class="delta ${!d ? 'flat' : good ? 'up' : 'down'}">${d > 0 ? '+' : d < 0 ? '-' : ''}${text}</span>`;
      };
      const hours = (sec) => `${(sec / 3600).toFixed(1)} h`;
      const tiles = [
        ['Distance', R().fmtKm(cur.km), delta(cur.km, prev?.km, R().fmtKm)],
        ['Sessions', String(cur.sessions), delta(cur.sessions, prev?.sessions, String)],
        ['Moving time', hours(cur.sec), delta(cur.sec, prev?.sec, hours)],
        [`${name} pace`, one.cur.pace ? `${R().fmtPace(one.cur.pace)} /km` : '--', delta(one.cur.pace, one.prev?.pace, R().fmtPace, true)],
        ['Longest', cur.longest ? R().fmtKm(cur.longest.km) : '--', delta(cur.longest?.km, prev?.longest?.km, R().fmtKm)],
        [`${name} m per beat`, one.cur.perBeat ? one.cur.perBeat.toFixed(2) : '--', delta(one.cur.perBeat, one.prev?.perBeat, (v) => v.toFixed(2))]
      ];
      document.getElementById('rwKpis').innerHTML = tiles.map(([l, v, d]) => `<div class="kpi"><span class="kpi-lbl">${l}</span><span class="kpi-val num">${v}</span>${d}</div>`).join('')
        + `<div class="kpi-caption">${!days ? 'All recorded runs and walks' : prev ? `Compared with the ${weeks >= 52 ? '12 months' : `${weeks} weeks`} before` : 'Nothing recorded in the period before, so there is no comparison yet'}</div>`;
    },

    renderRunWalkWeeks(all, weeks) {
      const byWeek = R().weekly(all, weeks), monthly = !weeks && byWeek.length > 60, buckets = monthly ? R().monthly(all) : byWeek;
      const m = WEEK[this.rwWeek], unit = monthly ? 'month' : 'week';
      this._rwBuckets = buckets; this._rwUnit = unit;
      this.setText('rwWeeklyTitle', `${monthly ? 'Monthly' : 'Weekly'} ${m.title}${m.unit ? ` (${m.unit})` : ''}`);
      const now = R().thisWeek(all);
      this.setText('rwThisWeek', `${now.sessions ? `This week: ${R().fmtKm(now.km)} in ${now.sessions} session${now.sessions === 1 ? '' : 's'}.` : 'Nothing yet this week.'} Your last four full weeks averaged ${R().fmtKm(now.usualKm)} a week.`);
      const chart = this.rwWeeklyChart;
      if (chart) {
        const totals = buckets.map(b => b[this.rwWeek]);
        chart.data.labels = buckets.map(b => b.label);
        chart.data.datasets.forEach(ds => {
          ds.data = ds.kind ? buckets.map(b => b[ds.kind][this.rwWeek]) : totals.map((_, i) => { const s = totals.slice(Math.max(0, i - 3), i + 1); return s.reduce((a, b) => a + b, 0) / s.length; });
          if (ds.kind) ds.hidden = this.rwKind !== 'all' && ds.kind !== this.rwKind;
          else ds.label = `4-${unit} average`;
        });
        chart.options.plugins.legend.labels.filter = (item, data) => !data.datasets[item.datasetIndex].hidden;
        chart.options.scales.y.title.text = m.unit || 'sessions';
        chart.options.scales.y.ticks.precision = this.rwWeek === 'sessions' ? 0 : undefined;
        chart.update();
      }
      document.getElementById('rwWeekSessions').innerHTML = '';
    },

    showRunWalkWeek(index) {
      const b = this._rwBuckets?.[index], el = document.getElementById('rwWeekSessions');
      if (!b || !el) return;
      const list = R().sessions(this.completedWorkouts).filter(s => b.ids.includes(s.id));
      const head = this._rwUnit === 'month' ? b.start.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) : `Week of ${day(b.start)}`;
      el.innerHTML = `<div class="week-rides-head">${head}: <b class="num">${R().fmtKm(b.km)}</b> in ${b.sessions} session${b.sessions === 1 ? '' : 's'}</div>`
        + list.map(s => `<button type="button" class="ride-chip" data-ride="${esc(s.id)}"><span>${day(s.ms, { weekday: 'short' })}</span><b>${esc(s.title)}</b><small class="num">${R().fmtKm(s.km)} - ${this.fmtTime(s.sec)}</small></button>`).join('');
    },

    renderRunWalkTrend(list, days) {
      const m = TREND[this.rwTrend], chart = this.rwTrendChart, shown = list.filter(s => m.get(s) > 0);
      this.setText('rwTrendTitle', m.title);
      this.setText('rwTrendNote', shown.length ? `${m.note} Click a point to open the session.` : 'No session in this period has this value.');
      if (!chart) return;
      chart.data.datasets.forEach(ds => { ds.data = shown.filter(s => s.kind === ds.kind).map(s => ({ x: s.ms, y: m.get(s), s })); });
      chart.options.plugins.legend.labels.filter = (item, data) => data.datasets[item.datasetIndex].data.length > 0;
      const { x, y } = chart.options.scales, end = Date.now(), pad = 2 * R().DAY;
      x.min = days ? end - days * R().DAY : shown.length ? shown[0].ms - pad : undefined;
      x.max = days || !shown.length ? end : shown[shown.length - 1].ms + pad;
      y.reverse = !!m.reverse;
      y.title.text = m.unit;
      // Pace on whole and half minutes; the other two measures get Chart.js's own steps.
      const vals = shown.map(m.get), span = vals.length ? Math.max(...vals) - Math.min(...vals) : 0;
      y.ticks.stepSize = this.rwTrend === 'pace' ? [15, 30, 60, 120, 300].find(s => span * 1.2 / s <= 6) || 600 : undefined;
      chart.update();
    },

    renderRunWalkRecords(all) {
      const rec = R().records(all), rows = [], icon = '<svg class="ic ic-xs"><use href="#i-trophy"/></svg>';
      const add = (label, value, s, sub) => rows.push(s
        ? `<button type="button" class="record-row" data-ride="${esc(s.id)}">${icon}<span>${label}</span><b class="num">${value}</b><small>${sub || day(s.ms, { year: '2-digit' })}</small></button>`
        : `<div class="record-row static">${icon}<span>${label}</span><b class="num">${value}</b><small>${sub || ''}</small></div>`);
      if (rec.longestRun) add('Longest run', R().fmtKm(rec.longestRun.km), rec.longestRun);
      rec.fastestRuns.forEach(f => add(`Fastest run of ${f.km} km or more`, `${R().fmtPace(f.s.pace)} /km`, f.s));
      if (rec.fiveK) add('Estimated 5 km time', this.fmtTime(Math.round(rec.fiveK.sec)), rec.fiveK.from);
      if (rec.longestWalk) add(rec.longestWalk.hike ? 'Longest hike' : 'Longest walk', R().fmtKm(rec.longestWalk.km), rec.longestWalk);
      if (rec.fastestWalk) add('Fastest walk of 1 km or more', `${R().fmtPace(rec.fastestWalk.pace)} /km`, rec.fastestWalk);
      if (rec.bestWeek) add('Biggest week', R().fmtKm(rec.bestWeek.km), null, day(rec.bestWeek.start, { year: '2-digit' }));
      if (rec.weekStreak > 1) add('Most weeks in a row', `${rec.weekStreak} weeks`, null);
      document.getElementById('rwRecords').innerHTML = rows.join('') || '<div class="mix-note">Nothing recorded yet.</div>';
    },

    renderRunWalkTable(list) {
      document.getElementById('rwTableBody').innerHTML = [...list].reverse().map(s => `<tr data-ride="${esc(s.id)}">
          <td>${day(s.ms, { year: '2-digit' })}</td>
          <td><button type="button" class="link-btn" data-ride="${esc(s.id)}">${esc(s.title)}</button> <span class="chip chip-xs act-chip act-${s.kind}">${s.hike ? 'Hike' : KIND[s.kind].label}</span></td>
          <td class="num strong">${s.km ? R().fmtKm(s.km) : '--'}</td>
          <td class="num">${this.fmtTime(s.sec)}</td>
          <td class="num">${s.pace ? `${R().fmtPace(s.pace)} /km` : '--'}</td>
          <td class="num">${s.hr ? Math.round(s.hr) : '--'}</td>
          <td class="num">${s.perBeat ? s.perBeat.toFixed(2) : '--'}</td>
          <td class="num">${s.kcal ? Math.round(s.kcal) : '--'}</td>
        </tr>`).join('') || '<tr><td colspan="8" class="empty-cell">Nothing recorded in this period. Pick a longer one at the top of the page.</td></tr>';
    }
  });
})();
