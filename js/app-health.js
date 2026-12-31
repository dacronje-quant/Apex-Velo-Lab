/**
 * APEX VELO // LAB - Apple Health recovery data and daily readiness (mixin on VeloApp).
 *
 * Health Auto Export on the iPhone POSTs resting HR, HRV and sleep to the local server, which keeps
 * the payloads in data\health\inbox. This mixin collects them (at start-up, every 10 minutes and
 * when Settings opens), folds them into one record per day (js/velo-health.js - duplicates never
 * count twice), stores that in this browser and in the automatic backups, and then tells the server
 * to delete the processed payloads. Readiness is advisory only - it never blocks a workout.
 */
(function () {
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const STORE_KEY = 'apex_health_v1';
  const PULL_EVERY_MS = 10 * 60 * 1000;

  const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  Object.assign(VeloApp.prototype, {
    initHealth() {
      this.healthStore = this.loadHealthStore();
      this.refreshHealthDerived();
      const on = (id, fn) => this.on(document.getElementById(id), 'click', fn);
      on('btnHealthRefresh', () => this.pullHealthInbox({ force: true, announce: true }).then(() => this.renderHealthSettings()));
      on('btnHealthSync', () => this.syncHealthFromHistory());
      on('btnHealthSyncSetup', () => this.openSettings && this.openSettings('health'));
      on('btnHealthCopyUrl', () => this.copyText(this._healthStatus && this._healthStatus.urls && this._healthStatus.urls[0], 'URL copied.'));
      on('btnHealthCopyToken', () => this.copyText(this._healthStatus && this._healthStatus.token, 'Token copied.'));
      on('btnHealthNewToken', async () => {
        if (!confirm('Make a new token? Health Auto Export stops working until you paste the new one into its Authorization header.')) return;
        try {
          const r = await fetch('api/health/token', { method: 'POST', cache: 'no-store' });
          if (!r.ok) throw new Error(r.status);
          this._healthStatus = await r.json();
          this.renderHealthSettings(this._healthStatus);
          this.showToast('New token made - update it in Health Auto Export.', 'success');
        } catch (e) { this.showToast('Could not make a new token - is the local server running?', 'error'); }
      });
      on('cockpitReadinessChip', () => this.showReadinessDetail());
      on('coachReadinessChip', () => this.showReadinessDetail());
      on('anaReadinessChip', () => this.showReadinessDetail());
      if (window.__APEX_TEST_MODE__) return;
      setTimeout(() => this.pullHealthInbox().catch(() => {}), 1500);
      const id = setInterval(() => this.healthArrived(0), PULL_EVERY_MS);
      this._disposers.push(() => clearInterval(id));
    },

    loadHealthStore() {
      try {
        const s = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
        if (s && s.days && typeof s.days === 'object') return s;
      } catch (e) { /* ignore */ }
      return VeloHealth.emptyStore();
    },

    saveHealthStore() {
      VeloHealth.compact(this.healthStore, localDay());
      // A failed write must stop inbox acknowledgement: retain payloads for the next attempt.
      localStorage.setItem(STORE_KEY, JSON.stringify(this.healthStore));
      return true;
    },

    /** Recomputes the per-day records and everything that shows them. */
    refreshHealthDerived() {
      this.healthDays = VeloHealth.daily(this.healthStore);
      this.renderReadinessChips();
    },

    healthToday() { return localDay(); },

    healthReadiness() { return VeloHealth.readiness(this.healthDays || [], localDay()); },

    /** Adds the Apple Health data from a restored backup (days already here are kept). */
    restoreHealthStore(h) {
      if (!h || !h.days) return 0;
      const added = [];
      for (const [day, rec] of Object.entries(h.days)) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !rec || typeof rec !== 'object') continue;
        if (!this.healthStore.days[day]) { this.healthStore.days[day] = rec; added.push(day); }
      }
      if (added.length) {
        this.saveHealthStore();
        this.syncAppleWellnessToStore(added); // the daily values other devices sync
        this.refreshHealthDerived();
        this.afterHealthChange();
      }
      return added.length;
    },

    /** Applies one Health Auto Export payload. Returns the number of new readings and touched days. */
    ingestHealthPayload(body) {
      const parsed = VeloHealth.parsePayload(body);
      const { store, added } = VeloHealth.merge(this.healthStore, parsed);
      this.healthStore = store;
      const touched = new Set();
      for (const r of parsed.rhr || []) touched.add(r.day);
      for (const r of parsed.hrv || []) touched.add(r.day);
      for (const r of parsed.hr || []) touched.add(r.day);
      for (const r of parsed.sleep || []) touched.add(r.day);
      // If a touched day already had a compacted/icu summary, fold the fresh Apple raw readings into it.
      for (const day of touched) {
        const rec = this.healthStore && this.healthStore.days && this.healthStore.days[day];
        if (!rec || !rec.summary || !(rec.hr || rec.hrv || rec.rhr || rec.sleep)) continue;
        const rawOnly = { hr: rec.hr, hrv: rec.hrv, rhr: rec.rhr, sleep: rec.sleep };
        const s = VeloHealth.summarizeDay(day, rawOnly);
        for (const k of ['rhr', 'rhrSrc', 'hrv', 'hrvSrc', 'sleepH', 'deepH', 'remH', 'coreH', 'awakeH', 'bed', 'wake']) {
          if (s[k] !== null && s[k] !== undefined) rec.summary[k] = s[k];
        }
        if (s.hrv !== null && s.hrv !== undefined) rec.summary.hrvKind = 'sdnn';
      }
      return { added, ignored: parsed.ignored, found: parsed.rhr.length + parsed.hrv.length + parsed.hr.length + parsed.sleep.length, touched: [...touched] };
    },

    async syncAppleWellnessToStore(touchedDays = null) {
      if (!window.VeloStorage?.enabled) return;
      const days = {};
      const list = Array.isArray(touchedDays) && touchedDays.length ? touchedDays : Object.keys((this.healthStore && this.healthStore.days) || {});
      for (const day of list) {
        const rec = this.healthStore && this.healthStore.days && this.healthStore.days[day];
        const hasRaw = !!(rec && (rec.hr || rec.hrv || rec.rhr || rec.sleep));
        if (!rec || (!hasRaw && rec.src && rec.src !== 'apple')) continue;
        const summary = hasRaw
          ? (() => { const s = VeloHealth.summarizeDay(day, { hr: rec.hr, hrv: rec.hrv, rhr: rec.rhr, sleep: rec.sleep }); delete s.day; return s; })()
          : (rec.summary ? { ...VeloHealth.fitSummary(rec.summary, rec.src) } : (() => { const s = VeloHealth.summarizeDay(day, rec); delete s.day; return s; })());
        if (summary.rhr === null && summary.hrv === null && summary.sleepH === null) continue;
        if (summary.rhr !== null && summary.rhr !== undefined && !summary.rhrSrc) summary.rhrSrc = 'apple';
        if (summary.hrv !== null && summary.hrv !== undefined) {
          if (!summary.hrvSrc) summary.hrvSrc = 'apple';
          summary.hrvKind = summary.hrvKind || 'sdnn';
        }
        days[day] = { summary, src: 'apple' };
      }
      if (!Object.keys(days).length) return;
      await VeloStorage.request('/wellness', { source: 'apple', days }).catch(() => {});
    },

    /**
     * An export may be waiting on the PC (the server says so when one arrives, and when this page connects again).
     * Collected once this page has loaded what others saved: a save on top of older data would be refused.
     */
    healthArrived(delay = 600) {
      clearTimeout(this._healthTimer);
      this._healthTimer = setTimeout(async () => {
        const s = window.VeloStorage;
        if (s?.enabled) {
          if (s.conflict) return; // the page asks for a reload
          if (this._liveSyncBusy || s.pending.length || (this._newerRevision || 0) > s.base) return this.healthArrived(1000);
        }
        const r = await this.pullHealthInbox().catch(() => null);
        if (r && r.busy) this.healthArrived(5000);
      }, delay);
    },

    /**
     * Collects the payloads waiting on the server, stores them, then lets the server delete them. `busy`: another page
     * (or an earlier check of this one) is doing that now.
     */
    async pullHealthInbox({ force = false, announce = false } = {}) {
      if (window.__APEX_TEST_MODE__ && !force) return { ok: false };
      // The app also checks by itself. A check the rider asked for waits for that one instead of ending without an answer.
      while (this._healthBusy) { if (!force) return { ok: false, busy: true }; await new Promise(r => setTimeout(r, 50)); }
      this._healthBusy = true;
      let added = 0, files = 0, busy = false;
      const touched = new Set(), tab = window.VeloStorage?.tab;
      try {
        for (let round = 0; round < 50; round++) {
          const r = await fetch('api/health/inbox', { cache: 'no-store', headers: tab ? { 'X-Apex-Tab': tab } : {} });
          if (!r.ok) throw Object.assign(new Error('inbox ' + r.status), { status: r.status });
          const j = await r.json();
          if (j.busy) {
            if (!force) { busy = true; break; }
            await new Promise(wait => setTimeout(wait, 1000)); // the rider asked: wait for the other page to finish
            continue;
          }
          const list = Array.isArray(j.files) ? j.files : [];
          if (!list.length) break;
          const accepted = [];
          for (const f of list) {
            if (!f || !f.body) throw new Error('A health export could not be read. Its server copy has been retained.');
            const result = this.ingestHealthPayload(f.body);
            if (!result.found) throw new Error('An export contains no supported health readings. Its server copy has been retained.');
            added += result.added;
            for (const d of result.touched || []) touched.add(d);
            accepted.push(f.name);
            files++;
          }
          this.saveHealthStore();   // stored before the server deletes anything
          if (window.VeloStorage?.enabled) {
            await VeloStorage.flush(); // SQLite must confirm the save before inbox acknowledgement.
            await this.syncAppleWellnessToStore([...touched]);
          }
          const ack = await fetch('api/health/ack', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ names: accepted }), cache: 'no-store' });
          if (!ack.ok) throw new Error('The server could not acknowledge the saved export. It will be retried.');
          if (!j.remaining) break;
        }
        this._healthError = null;
      } catch (e) {
        this._healthError = e.status === 404 || e.status === 405 ? 'Restart the app server (' + VeloApp.LAUNCHER + ') to enable Apple Health sync.'
          : e.status === 403 ? 'Apple Health data can only be read by the app on this PC.'
          : e.name === 'QuotaExceededError' ? 'Browser storage is full. Health exports are retained on the server; free space or export a backup before retrying.'
          : e.message && e.name !== 'TypeError' && !/^inbox /.test(e.message) ? e.message : 'Local server not reachable.';
      } finally {
        this._healthBusy = false;
      }
      if (added || files) {
        this.refreshHealthDerived();
        this.afterHealthChange();
        if (this.scheduleAutoBackup) this.scheduleAutoBackup();
      }
      if (announce) this.showToast(this._healthError || (files ? `Apple Health: ${files} export${files === 1 ? '' : 's'}, ${added} new reading${added === 1 ? '' : 's'}.` : 'Apple Health: nothing new waiting.'), this._healthError ? 'warning' : 'info');
      return { ok: !this._healthError, added, files, busy };
    },

    /** Redraws the views that show recovery data. */
    afterHealthChange() {
      this._rawHealthCache = null;
      if (this.activeTab === 'calendar' && this.renderCalendarView) this.renderCalendarView();
      if (this.activeTab === 'analytics' && this.refreshAnalytics) this.refreshAnalytics();
      if (this.activeTab === 'ai-coach' && this.updateAiCoachTelemetry) this.updateAiCoachTelemetry();
      if (this.refreshTraining) this.refreshTraining();
      if (this.activeTab === 'history' && this.historyPanel === 'sync') this.renderHealthSyncCard().catch(() => {});
    },

    /**
     * History > Import & Sync > Health & sleep: collects the exports waiting on the server now. The iPhone sends them
     * by itself (nothing here can ask it to), so the card also shows when it last did and how complete the days are.
     */
    async syncHealthFromHistory() {
      if (this._healthSyncBusy) return { ok: false };
      if (window.__APEX_DEMO_MODE__) { this.showToast('Health sync is disabled in Demo mode.', 'info'); return { ok: false }; }
      this._healthSyncBusy = true;
      const btn = document.getElementById('btnHealthSync');
      const progress = document.getElementById('healthSyncProgress');
      const result = document.getElementById('healthSyncResult');
      if (btn) { btn.disabled = true; btn.classList.add('is-loading'); }
      if (progress) { progress.textContent = 'Collecting health and sleep data...'; progress.classList.add('is-busy'); }
      if (result) result.textContent = '';
      try {
        const r = await this.pullHealthInbox({ force: true });
        const n = (v, word) => `${v} ${word}${v === 1 ? '' : 's'}`;
        const msg = !r.ok ? (this._healthError || 'Health sync failed.')
          : r.files ? `Health sync complete: ${n(r.files, 'export')}, ${n(r.added, 'new reading')}.`
            : 'Nothing new waiting from the iPhone.';
        if (result) { result.textContent = msg; result.classList.toggle('sync-error', !r.ok); }
        this.showToast(msg, !r.ok ? 'error' : r.files ? 'success' : 'info');
        await this.renderHealthSyncCard();
        return r;
      } finally {
        this._healthSyncBusy = false;
        if (btn) { btn.disabled = false; btn.classList.remove('is-loading'); }
        if (progress) { progress.textContent = ''; progress.classList.remove('is-busy'); }
      }
    },

    async renderHealthSyncCard() {
      const box = document.getElementById('healthSyncStatus');
      if (!box) return;
      const st = await this.fetchHealthStatus();
      const c = VeloHealth.coverage(this.healthDays || [], localDay());
      const kv = (k, v) => `<div><span>${esc(k)}</span><b>${v}</b></div>`;
      const date = (day) => new Date(day + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
      const l = c.latest;
      const values = l ? [
        Number.isFinite(l.sleepH) ? `${VeloHealth.fmtH(l.sleepH)} sleep` : 'no sleep data',
        Number.isFinite(l.hrv) ? `HRV ${l.hrv} ms` : 'no HRV',
        Number.isFinite(l.rhr) ? `resting HR ${l.rhr} bpm` : 'no resting HR'
      ].join(' &middot; ') : '';
      const when = st && st.lastReceived ? new Date(st.lastReceived) : null;
      const quiet = when && Date.now() - when.getTime() > 2 * 86400000;
      box.innerHTML = [
        kv('Last sent by iPhone', !st ? `<span class="sync-error">${esc(this._healthStatusError || 'Local server not reachable.')}</span>`
          : !when ? 'never'
            : esc(when.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })) + (quiet ? ' <small class="sync-error">(check Health Auto Export on the iPhone)</small>' : '')),
        kv('Latest day', l ? `${esc(date(l.day))} <small class="dim">${values}</small>` : 'none yet'),
        kv(`Last ${c.span / 7} weeks`, `${c.sleep}/${c.span} nights of sleep <small class="dim">HRV ${c.hrv}/${c.span} &middot; resting HR ${c.rhr}/${c.span}</small>`)
      ].join('');
    },

    readinessText(r) {
      if (r.level === 'baseline') return r.label;
      if (r.level === 'none' || r.level === 'stale') return r.label;
      return `${r.label}${r.stale ? ' (yesterday)' : ''}`;
    },

    renderReadinessChips() {
      const r = this.healthReadiness();
      const text = `Readiness: ${this.readinessText(r)}`;
      const title = r.reasons && r.reasons.length ? `${r.advice}\n- ${r.reasons.join('\n- ')}` : (r.advice || (r.level === 'baseline' ? 'Needs 7 nights of HRV from your Apple Watch.' : `${this.settingsLabel('appleHealth')}.`));
      ['cockpitReadinessChip', 'coachReadinessChip', 'anaReadinessChip'].forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        el.textContent = text;
        el.dataset.level = r.level;
        el.title = title;
      });
      const ck = document.getElementById('cockpitReadinessChip');
      // Shown before a ride only, and only once Apple Health data exists.
      if (ck) ck.hidden = r.level === 'none' || !!this.isPlaying || (this.totalElapsedSeconds || 0) > 0;
    },

    showReadinessDetail() {
      const r = this.healthReadiness();
      if (r.level === 'none') { this.openSettings && this.openSettings('health'); return; }
      const lines = [this.readinessText(r)];
      if (r.advice) lines.push(r.advice);
      if (r.reasons && r.reasons.length) lines.push(r.reasons.join('. ') + '.');
      else if (r.level === 'green') lines.push('HRV, resting HR and sleep are all within your normal range.');
      this.showToast(lines.join(' '), r.level === 'red' ? 'warning' : 'info');
    },

    copyText(text, done) {
      if (!text) { this.showToast('Nothing to copy yet - is the local server running?', 'warning'); return; }
      const ok = () => this.showToast(done, 'success');
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(ok, () => window.prompt('Copy this:', text));
      else window.prompt('Copy this:', text);
    },

    async fetchHealthStatus() {
      try {
        const r = await fetch('api/health/status', { cache: 'no-store' });
        if (!r.ok) throw Object.assign(new Error(String(r.status)), { status: r.status });
        this._healthStatus = await r.json();
        this._healthStatusError = null;
      } catch (e) {
        this._healthStatus = null;
        this._healthStatusError = e.status === 404 || e.status === 405 ? 'Restart the app server (' + VeloApp.LAUNCHER + ') - this server version does not have Apple Health sync yet.'
          : e.status === 403 ? 'Open the app on this PC (http://localhost) to set up Apple Health.' : 'The local server is not reachable - open the app with ' + VeloApp.LAUNCHER + '.';
      }
      return this._healthStatus;
    },

    /** Settings > Apple Health: live status and the setup steps with this PC's real address filled in. */
    async renderHealthSettings(status) {
      const st = status || await this.fetchHealthStatus();
      const box = document.getElementById('healthStatus');
      const steps = document.getElementById('healthSetupSteps');
      if (!box || !steps) return;
      const days = this.healthDays || [];
      const last = days[days.length - 1];
      const r = this.healthReadiness();
      if (!st) {
        box.innerHTML = `<span class="backup-warn">${esc(this._healthStatusError)}</span>`;
        steps.innerHTML = '';
        return;
      }
      const url = (st.urls && st.urls[0]) || `http://<this PC's address>:${st.port}/api/health`;
      const when = st.lastReceived ? new Date(st.lastReceived).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'never';
      const kv = (k, v) => `<div><span>${esc(k)}</span><b>${v}</b></div>`;
      box.innerHTML = [
        kv('Last received', esc(when) + (st.received ? ` <small class="dim">(${st.received} exports)</small>` : '')),
        kv('Days stored', `${days.length}${last ? ` <small class="dim">latest ${esc(last.day)}</small>` : ''}`),
        kv('Readiness', esc(this.readinessText(r))),
        kv('Waiting on the server', String(st.inbox || 0)),
        kv('URL', `<code>${esc(url)}</code>`),
        kv('Token', `<code>${esc(st.token)}</code>`)
      ].join('');
      const noLan = !(st.urls && st.urls.length);
      steps.innerHTML = [
        noLan ? `<li class="backup-warn">${VeloApp.ON_WINDOWS ? 'Phone access is off: run <code>Enable-Phone-View.bat</code> once on this PC, then restart the launcher.' : 'No home network address found: connect this computer to your home network, then restart the app server.'}</li>` : '',
        '<li>On the iPhone install <b>Health Auto Export</b> and allow it to read <b>Heart Rate</b>, <b>Resting Heart Rate</b>, <b>Heart Rate Variability</b> and <b>Sleep Analysis</b>. Automations need its Premium tier.</li>',
        `<li>In Health Auto Export: <b>Automations &rsaquo; New automation &rsaquo; REST API</b>. URL: <code>${esc(url)}</code></li>`,
        `<li>Add a header - key <code>Authorization</code>, value <code>Bearer ${esc(st.token)}</code></li>`,
        '<li>Data type <b>Health Metrics</b>; select Heart Rate, Resting Heart Rate, Heart Rate Variability and Sleep Analysis. Export format <b>JSON</b>, version 2. Date range: <b>Since last sync</b> (first time: last 60 days, so readiness has a baseline straight away). Sleep: aggregated is fine.</li>',
        '<li>Sync cadence: <b>every hour</b>, and turn the automation on. If iOS asks to find devices on your local network, tap <b>Allow</b>.</li>',
        '<li>Tap <b>Manual export</b> once, then <b>Check now</b> here - "Last received" should update.</li>'
      ].join('');
    },

    /** Calendar helpers: recovery values and flags for a day, and averages for a period. */
    healthForDay(day) {
      const rec = (this.healthDays || []).find(r => r.day === day);
      if (!rec) return null;
      return { rec, flags: VeloHealth.dayFlags(this.healthDays, day) || {} };
    },

    healthPeriod(from, to) { return VeloHealth.periodAverages(this.healthDays || [], from, to); },

    localDayKey(d) { return localDay(d); }
  });
})();
