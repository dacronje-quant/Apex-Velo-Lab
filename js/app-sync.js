/**
 * APEX VELO // LAB - Desktop Home Server Sync UI + Live Auto-Refresh (mixin on VeloApp).
 *
 * Listens for server-sent sync events (/api/sync/events) when another page (the iPhone app, a second tab) saves
 * something or Android syncs a ride, health day, training plan or AI coach message, and refreshes the open Desktop tab smoothly without 409 reloads
 * (deferring automatically while a ride is actively recording).
 */
(function () {
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  Object.assign(VeloApp.prototype, {
    initHomeSync() {
      if (window.__APEX_TEST_MODE__ || window.__APEX_DEMO_MODE__ || (document.documentElement.classList.contains('apex-native') && !document.documentElement.classList.contains('apex-companion'))) return;
      const on = (id, fn) => this.on(document.getElementById(id), 'click', fn);
      on('btnSyncCopyLink', () => this.copyText && this.copyText(this._syncStatus?.pairingUris?.[0], 'Pairing link copied.'));
      on('btnSyncCopyUrl', () => this.copyText && this.copyText(this._syncStatus?.urls?.[0], 'Server URL copied.'));
      on('btnSyncCopyToken', () => this.copyText && this.copyText(this._syncStatus?.token, 'Sync token copied.'));
      on('btnSyncNewToken', async () => {
        if (!confirm('Rotate the sync token? Paired Android devices will need to re-pair using the new link or QR code.')) return;
        try {
          const r = await fetch('api/sync/token', { method: 'POST', cache: 'no-store' });
          if (!r.ok) throw new Error(r.status);
          this._syncStatus = await r.json();
          this.renderSyncSettings(this._syncStatus);
          this.showToast('New sync token created.', 'success');
        } catch (e) {
          this.showToast('Could not rotate sync token.', 'error');
        }
      });

      if (typeof EventSource === 'function' && window.VeloStorage?.enabled) {
        let es = null;
        const onSync = (ev) => {
          let data = null;
          try { data = JSON.parse(ev.data || 'null'); } catch { /* ignore */ }
          if (!data || data.tab === VeloStorage.tab || (Number.isSafeInteger(data.revision) && data.revision <= VeloStorage.base)) return;
          this._newerRevision = data.revision;
          this.scheduleLiveServerSync();
        };
        // On connecting, the server tells where the data stands, so a page that missed changes loads them then.
        const listen = () => { if (es) es.close(); es = new EventSource('api/sync/events'); es.addEventListener('sync', onSync); es.addEventListener('health', () => this.healthArrived()); };
        listen();
        // A phone cuts the connection of a page in the background without telling it: connect again when it is back.
        let hiddenAt = 0;
        const onVisible = () => {
          if (document.hidden) hiddenAt = Date.now();
          else if (es.readyState === 2 || (hiddenAt && Date.now() - hiddenAt > 20000)) listen();
        };
        document.addEventListener('visibilitychange', onVisible);
        // A save went through, but someone else had changed other data since this tab loaded it.
        VeloStorage.onBehind = () => this.scheduleLiveServerSync();
        this._disposers.push(() => { clearTimeout(this._liveSyncTimer); clearTimeout(this._healthTimer); VeloStorage.onBehind = null; document.removeEventListener('visibilitychange', onVisible); es.close(); });
      }
    },

    scheduleLiveServerSync(delay = 400) {
      clearTimeout(this._liveSyncTimer);
      this._liveSyncTimer = setTimeout(() => {
        if (VeloStorage.conflict) return; // the page asks for a reload
        // Not during a ride: its save is accepted anyway, and nothing on the ride screen may jump.
        if (this.hasUnsavedRide()) return this.scheduleLiveServerSync(5000);
        // Nor while rides are being imported or sent to Strava: those still have to write their result.
        if (this._bulk || this.stravaPolls?.size || this.completedWorkouts.some((r) => this.stravaStateOf(r).state === 'sending')) return this.scheduleLiveServerSync(5000);
        // Nor while a Strava sync compares or changes the rides, or waits for a decision.
        if (this._syncBusy || this._stravaAutoRunning || (this._stravaSyncPreview && document.getElementById('stravaSyncModal')?.classList.contains('open'))) return this.scheduleLiveServerSync(5000);
        if (this._liveSyncBusy || VeloStorage.pending.length) return this.scheduleLiveServerSync();
        this.applyLiveServerSync().catch(() => this.scheduleLiveServerSync(5000));
      }, delay);
    },

    async applyLiveServerSync() {
      if (!window.VeloStorage?.reloadFromServer || this._liveSyncBusy) return;
      this._liveSyncBusy = true;
      try {
        const state = await VeloStorage.reloadFromServer();
        if (!state) return this.scheduleLiveServerSync(5000);
        if (!Array.isArray(state.rides)) return;
        // Known rides are updated in place, so code that still holds one does not write to a copy nobody saves.
        const mine = new Map(this.completedWorkouts.map((r) => [String(r.id), r]));
        const rides = state.rides.map((r) => {
          const old = mine.get(String(r.id));
          if (!old) return r;
          for (const k of Object.keys(old)) delete old[k];
          return Object.assign(old, r);
        });
        this.applyServerState({ ...state, rides });
        // The phone shows them without a word: with the PC open too this happens often.
        if (!document.documentElement.classList.contains('apex-companion')) this.showToast('Loaded the latest changes from your phone or another tab.', 'info');
      } finally {
        this._liveSyncBusy = false;
      }
    },

    /** Shows saved data that changed outside this page (a sync, another tab): also what the Android app calls after a sync. */
    applyServerState(state) {
      this.completedWorkouts = state.rides;
      this.profiles = this.loadProfiles();
      this.setActiveProfile(this.loadActiveProfileId(), false);
      this.workoutLibrary = this.buildWorkoutLibrary();
      this.renderWorkoutCatalog(this.currentCatalogFilter || 'all', this.currentCatalogSearch || '');
      this.healthStore = this.loadHealthStore();
      this.refreshHealthDerived();
      if (this.blockPlanner && window.VeloBlockPlanner) {
        this.blockPlanner.block = VeloBlockPlanner.load();
        this.renderTrainingBlock();
      }
      if (this.refreshTraining) this.refreshTraining();
      if (this._coachReady) {
        try {
          const s = JSON.parse(localStorage.getItem('apex_ask_v1') || 'null');
          if (s && Array.isArray(s.messages)) {
            this.askMessages = s.messages;
            this.askClearedAt = Number(s.clearedAt) || 0;
            if (s.period) this.askPeriod = s.period;
            if (s.from !== undefined) this.askFrom = s.from;
            if (s.to !== undefined) this.askTo = s.to;
            this._coachShown = this.askMessages.length;
            this.renderAskThread();
          }
        } catch { /* an unreadable conversation stays as it is */ }
      }
      this.renderHistoryTable();
      this.recalculatePmc();
      this.refreshAnalytics();
      this.renderCalendarView();
      this.renderRiderSummary();
      this.updateHeroStats();
    },

    async renderSyncSettings(status) {
      const box = document.getElementById('syncStatusBox');
      const qrWrap = document.getElementById('syncQrWrap');
      if (!box) return;
      let st = status;
      if (!st) {
        try {
          const r = await fetch('api/sync/status', { cache: 'no-store' });
          if (!r.ok) throw new Error(r.status);
          st = await r.json();
          this._syncStatus = st;
        } catch (e) {
          box.innerHTML = '<span class="backup-warn">Home server sync status is unavailable on this view.</span>';
          if (qrWrap) qrWrap.innerHTML = '';
          return;
        }
      }
      const when = st.lastSyncAt ? new Date(st.lastSyncAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'never';
      const kv = (k, v) => `<div><span>${esc(k)}</span><b>${v}</b></div>`;
      box.innerHTML = [
        kv('Tailscale mode', st.tailscaleEnabled ? 'Enabled' : 'Local Wi-Fi only (set <code>APEX_ALLOW_TAILSCALE=1</code> in <code>.env</code>)'),
        kv('Primary URL', `<code>${esc((st.urls && st.urls[0]) || '')}</code>`),
        kv('Rides / Wellness', `${st.ridesCount} rides &middot; ${st.wellnessDaysCount} wellness entries`),
        kv('Last sync', `${esc(when)}${st.lastClient ? ` <small class="dim">(${esc(st.lastClient)})</small>` : ''}`),
        kv('Sync token', `<code>${esc(st.token || '')}</code>`)
      ].join('');
      if (qrWrap) {
        const uri = st.pairingUris && st.pairingUris[0];
        if (uri && typeof window.qrcode === 'function') {
          try {
            const q = window.qrcode(0, 'M');
            q.addData(uri);
            q.make();
            qrWrap.innerHTML = `<img class="phone-qr" alt="QR code to pair Android APK" src="${q.createDataURL(4, 2)}"><p class="field-help">Open this link or scan on Android to pair Home Server Sync.</p>`;
          } catch { qrWrap.innerHTML = ''; }
        } else {
          qrWrap.innerHTML = '';
        }
      }
    }
  });
})();
