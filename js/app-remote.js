/**
 * APEX VELO // LAB - Phone view publisher (mixin on VeloApp).
 *
 * The PC keeps the Bluetooth sensors and runs the ride. Right after every 1 Hz ride tick (and
 * every device-preview update) this posts a small live snapshot to the local server (api/live);
 * live.html on a phone on the same Wi-Fi holds a long-poll open and gets it within a few ms.
 * Commands tapped on the phone (pause/resume, skip, ERG bias) reach the PC through a request it
 * keeps open (api/live/cmds), and also ride back in the reply to each publish as a fallback.
 * They are applied here exactly as if the button on the PC had been clicked.
 *
 * Only the copy of the app opened on the PC itself (localhost) publishes, so opening the full
 * app on another device can never overwrite the live ride.
 *
 * Devices from the phone: the snapshot carries each sensor's link state, battery and live reading
 * (hw), and the phone can connect / disconnect / zero-offset them. Bluetooth itself stays on the
 * PC. A device chosen before reconnects without the browser's chooser (after a short scan when
 * Chrome has forgotten it); a brand-new one needs a single click on the PC (browsers only open the
 * chooser after a real click), so the phone asks for it and the PC shows a "Pair now" banner.
 *
 * Workouts from the phone: before a ride and after one, the phone can choose a workout from the library (sent once to
 * api/live/workouts, again when it changes) or ask the coach for one, and load it into the cockpit here.
 */
(function () {
  const HEARTBEAT_MS = 1000; // fallback publish when no tick has published recently
  const BACKOFF_MS = 5000;
  const DISPLACED_MS = 1000; // an empty answer this soon means another open copy of the app took the line
  const TRACE_LEN = 120; // seconds of power trace shown on the phone
  const PHONE_POWER_SEC = 5; // the phone's big power number is a 5 s average
  const PAIR_REQUEST_MS = 120000; // a "pair on the PC" request from the phone waits this long
  const KINDS = ['trainer', 'pedals', 'hr', 'fan'];
  const LIBRARY_CHECK_MS = 3000; // how often the library is compared with what the phone has
  const byId = (id) => (typeof document === 'undefined' ? null : document.getElementById(id));
  const profileOf = (w) => (w.intervals || []).map((x) => [Number(x.duration) || 0, Number(x.pctFtp) || 0]);
  /** What the phone shows of a workout. */
  const phoneWorkout = (w, id = w.id) => ({
    id: String(id), title: String(w.title || 'Workout').replace(/^AI Coach:\s*/i, '').slice(0, 160), desc: String(w.desc || '').slice(0, 400),
    min: Math.round(Number(w.durationMin) || profileOf(w).reduce((a, p) => a + p[0], 0) / 60), tss: Number.isFinite(Number(w.tss)) ? Math.round(Number(w.tss)) : null, profile: profileOf(w),
  });

  Object.assign(VeloApp.prototype, {
    initRemoteView() {
      this.remoteTrace = [];
      this.remoteLastTraceSecond = -1;
      const onPc = /^(localhost|127\.0\.0\.1|\[::1\])$/i.test(location.hostname);
      if (!onPc || !/^https?:$/.test(location.protocol) || window.__APEX_TEST_MODE__) return;
      this._remoteEnabled = true;
      this._remoteBusy = false;
      this._remoteDirty = false;
      this._remoteFailUntil = 0;
      this._remoteLastAt = 0;
      this._remoteCmdUntil = 0;
      this._remoteCmdSeen = 0; // id of the last phone command applied (confirmed to the server in each publish)
      if (this.ble && this.ble.refreshPermitted) this.ble.refreshPermitted().then(() => this.publishSoon()); // which devices the phone can reconnect
      // Heartbeat from a tiny Worker: Chrome throttles main-thread timers in a minimised window
      // to once a minute, which would freeze the phone view mid-ride. Normal updates are pushed
      // by the ride tick itself (see publishSoon); this only covers idle moments.
      const beat = () => {
        if (Date.now() - this._remoteLastAt >= HEARTBEAT_MS - 100) this.publishSoon();
        if (!this._remoteCmdLoop && Date.now() >= this._remoteCmdUntil) this.remoteCmdLoop();
      };
      try {
        const src = `setInterval(() => postMessage(0), ${HEARTBEAT_MS});`;
        this.remoteWorkerUrl = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
        this.remoteWorker = new Worker(this.remoteWorkerUrl);
        this.remoteWorker.onmessage = beat;
      } catch (e) {
        this.remoteTimer = setInterval(beat, HEARTBEAT_MS);
      }
      this.remoteCmdLoop();
    },

    /**
     * The ride so far for the phone's full-workout graph: power / HR / cadence averaged over bins
     * sized so a whole workout is about 360 points (5-10 KB). Finished bins are cached; only the
     * last, partial bin is recomputed each second. Gaps stay null (never filled).
     */
    remoteRideHist(totalDur) {
      const rs = this.recordedSamples || [];
      const bin = Math.max(2, Math.ceil(Math.max(totalDur || 0, rs.length) / 360));
      let hh = this._remoteHist;
      if (!hh || hh.bin !== bin || rs.length < hh.n) hh = this._remoteHist = { bin, n: 0, p: [], h: [], c: [] };
      const avg = (from, to, key, positiveOnly) => {
        let sum = 0, cnt = 0;
        for (let i = from; i < to; i++) {
          const v = Number(rs[i] && rs[i][key]);
          if (Number.isFinite(v) && (!positiveOnly || v > 0)) { sum += v; cnt++; }
        }
        return cnt ? Math.round(sum / cnt) : null;
      };
      while (hh.n + bin <= rs.length) {
        hh.p.push(avg(hh.n, hh.n + bin, 'power', false));
        hh.h.push(avg(hh.n, hh.n + bin, 'hr', true));
        hh.c.push(avg(hh.n, hh.n + bin, 'cadence', true));
        hh.n += bin;
      }
      const tail = hh.n < rs.length;
      const offsets = [];
      let offset = 0;
      for (const iv of (this.currentWorkout?.intervals || [])) { offsets.push(offset); offset += iv.duration || 0; }
      const timeOf = (sample, fallback) => sample && Number.isInteger(sample.workoutStep) && offsets[sample.workoutStep] != null && Number.isFinite(sample.stepTime)
        ? offsets[sample.workoutStep] + sample.stepTime
        : sample?.time != null && Number.isFinite(Number(sample.time)) ? Number(sample.time) : fallback;
      const count = hh.p.length + (tail ? 1 : 0);
      const times = Array.from({ length: count }, (_, i) => {
        const mid = Math.min(rs.length - 1, i * bin + Math.floor(bin / 2));
        return timeOf(rs[mid], mid + 1);
      });
      // The following view gets real one-second readings; the full ride stays compact.
      const recent = { t: [], p: [], h: [], c: [], breaks: [] };
      for (let i = Math.max(0, rs.length - 480); i < rs.length; i++) {
        const sample = rs[i] || {};
        recent.t.push(timeOf(sample, i + 1));
        recent.p.push(sample.src !== 'NONE' && sample.power != null && Number.isFinite(Number(sample.power)) ? Number(sample.power) : null);
        recent.h.push(Number(sample.hr) > 0 ? Number(sample.hr) : null);
        recent.c.push(Number(sample.cadence) > 0 ? Number(sample.cadence) : null);
        recent.breaks.push(sample.segmentStart ? 1 : 0);
      }
      return {
        bin,
        t: times,
        recent,
        p: tail ? hh.p.concat(avg(hh.n, rs.length, 'power', false)) : hh.p.slice(),
        h: tail ? hh.h.concat(avg(hh.n, rs.length, 'hr', true)) : hh.h.slice(),
        c: tail ? hh.c.concat(avg(hh.n, rs.length, 'cadence', true)) : hh.c.slice(),
        seconds: rs.length
      };
    },

    stopRemoteView() {
      this._remoteEnabled = false;
      clearInterval(this.remoteTimer);
      if (this._remoteCmdAbort) { try { this._remoteCmdAbort.abort(); } catch (e) { /* ignore */ } }
      if (this.remoteWorker) { this.remoteWorker.terminate(); this.remoteWorker = null; }
      if (this.remoteWorkerUrl) { URL.revokeObjectURL(this.remoteWorkerUrl); this.remoteWorkerUrl = null; }
    },

    /**
     * Commands from the phone arrive the moment they are tapped: this request stays open on the
     * server until a command comes in (or ~20 s pass), then it is re-opened straight away.
     * On an error (server restarting, older server without it) the heartbeat retries later.
     */
    async remoteCmdLoop() {
      if (!this._remoteEnabled || this._remoteCmdLoop) return;
      this._remoteCmdLoop = true;
      try {
        while (this._remoteEnabled) {
          const ctl = new AbortController();
          this._remoteCmdAbort = ctl;
          const asked = Date.now();
          const res = await fetch('api/live/cmds?after=' + (this._remoteCmdSeen || 0), { cache: 'no-store', signal: ctl.signal });
          if (!res.ok) throw new Error('cmds ' + res.status);
          const reply = await res.json();
          this.takeRemoteCommands(reply);
          // The server keeps one line open. Two copies re-opening it at once would push each other off it hundreds of
          // times a second, so the one that was pushed off waits; commands also ride on the publish replies meanwhile.
          if (!(reply && reply.cmds && reply.cmds.length) && Date.now() - asked < DISPLACED_MS) { this._remoteCmdUntil = Date.now() + BACKOFF_MS; break; }
        }
      } catch (e) {
        this._remoteCmdUntil = Date.now() + BACKOFF_MS;
      } finally {
        this._remoteCmdLoop = false;
      }
    },

    buildRemoteSnapshot() {
      const w = this.currentWorkout || { intervals: [] };
      const ivs = w.intervals || [];
      const iv = ivs[this.intervalIndex] || null;
      const next = ivs[this.intervalIndex + 1] || null;
      const finished = this.isWorkoutCompleted || this.intervalIndex >= ivs.length;
      const state = this.isPlaying ? 'running' : finished ? 'finished' : this.totalElapsedSeconds > 0 ? 'paused' : 'ready';
      const p = this.activeProfile || {};
      const power = Number(this.lastInstantPower) || 0;
      // 5 s average while riding (one buffer entry per ride second); before Start / while paused the
      // buffer is not fed, so the live device reading is shown as is.
      const power5 = this.isPlaying && this.powerBuffer && this.powerBuffer.length ? this.getSmoothedPower(PHONE_POWER_SEC) : power;
      const zone5 = VeloMetrics.zoneForPct(p.ftp ? (power5 / p.ftp) * 100 : 0);
      const hr = Number(this.lastHr) || 0;
      const target = iv ? this.getCurrentTargetWatts() : 0;
      const zone = VeloMetrics.zoneForPct(p.ftp ? (power / p.ftp) * 100 : 0);
      const tZone = iv ? VeloMetrics.zoneForPct(iv.pctFtp * this.ergBiasMultiplier) : null;
      const hrz = hr > 0 ? VeloMetrics.hrZone(hr, p.maxHr) : null;
      const a = this.analytics || {};
      const lBal = Number.isFinite(this.currentLeftBal) ? Math.round(this.currentLeftBal * 10) / 10 : null;

      // Power trace: one point per ride second while riding.
      const sec = this.totalElapsedSeconds || 0;
      if (this.isPlaying && sec !== this.remoteLastTraceSecond) {
        this.remoteLastTraceSecond = sec;
        this.remoteTrace.push(power);
        if (this.remoteTrace.length > TRACE_LEN) this.remoteTrace.shift();
      }
      if (state === 'ready') { this.remoteTrace = []; this.remoteLastTraceSecond = -1; }

      let totalDur = 0, doneDur = 0;
      ivs.forEach((x, i) => {
        totalDur += x.duration || 0;
        if (i < this.intervalIndex) doneDur += x.duration || 0;
      });
      if (iv) doneDur += Math.max(0, (iv.duration || 0) - (this.intervalSecondsRemaining || 0));

      return {
        v: 1,
        sentAt: Date.now(),
        cmdAck: this._remoteCmdSeen || 0,
        state,
        completedRide: state === 'finished' ? this._remoteFinishedRide || null : null,
        title: w.title || 'Workout',
        canPick: this.remoteCanPick(),
        coach: this.buildRemoteCoach(),
        rampTest: this.rampTestConfig?.() ? { openEnded: true, underSeconds: this.erg?.testMonitor?.under || 0,
          finishAfter: this.erg?.o?.testUnderPowerSec || 10 } : null,
        ftp: p.ftp || null,
        rider: p.name || null,
        step: iv ? { index: this.intervalIndex + 1, count: ivs.length, name: iv.name, remaining: this.intervalSecondsRemaining, duration: iv.duration } : null,
        next: next ? { name: next.name, duration: next.duration, watts: Math.round((p.ftp || 0) * (next.pctFtp / 100) * this.ergBiasMultiplier), cadence: this.getCurrentTargetCadence(this.intervalIndex + 1) } : null,
        elapsed: sec,
        progress: totalDur ? Math.min(1, doneDur / totalDur) : 0,
        totalDuration: totalDur,
        profile: ivs.map((x) => [x.duration || 0, x.pctFtp || 0]),
        power,
        target,
        targetPct: iv ? Math.round(iv.pctFtp * this.ergBiasMultiplier) : null,
        zone: { name: zone.name, short: zone.short, color: zone.color },
        power5,
        controls: this._rideControls || (this.rideControls ? this.rideControls() : null),
        powerAverages: Object.fromEntries([3, 5, 7, 10].map(seconds => [seconds,
          this.isPlaying && this.powerBuffer && this.powerBuffer.length ? this.getSmoothedPower(seconds) : power])),
        powerAvgSec: PHONE_POWER_SEC,
        wbal: this.liveWbalState ? this.liveWbalState() : null,
        zone5: { name: zone5.name, short: zone5.short, color: zone5.color },
        targetZone: tZone ? { name: tZone.name, short: tZone.short, color: tZone.color } : null,
        cadence: Number(this.lastCadence) || 0,
        targetCadence: iv ? this.getCurrentTargetCadence() : null,
        hr: hr > 0 ? hr : null,
        hrZone: hrz ? hrz.label : null,
        balanceLeft: lBal,
        avgPower: a.totalSeconds ? Math.round(a.totalJoules / a.totalSeconds) : 0,
        np: a.normalizedPower || 0,
        tss: a.tss || 0,
        kj: a.totalJoules ? Math.round(a.totalJoules / 1000) : 0,
        distanceKm: Number(this.totalDistanceKm) || 0,
        gear: this.gearLabel ? this.gearLabel() : null,
        bias: Math.round((this.ergBiasMultiplier || 1) * 100),
        baseTarget: iv ? Math.round((p.ftp || 0) * (iv.pctFtp / 100)) : null,
        standLeft: this.erg ? this.erg.standLeft : 0,
        easySpinOffer: this._easySpinOffer ? Math.max(0, Math.ceil((this._easySpinOffer.until - Date.now()) / 1000)) : null,
        ergMode: this.erg ? this.erg.mode : 'normal',
        erg: !!this.ergModeEnabled,
        source: this.activePowerSource || null,
        devices: {
          trainer: !!(this.ble && this.ble.isTrainerConnected()),
          pedals: !!(this.ble && this.ble.isPedalsConnected()),
          hr: !!(this.ble && this.ble.isHrConnected()),
          fan: !!(this.ble && this.ble.isFanConnected()),
        },
        trace: this.remoteTrace.slice(),
        hist: this.remoteRideHist(totalDur),
        hw: this.buildRemoteHardware(),
      };
    },

    /** Per-device link state for the phone's Devices screen. */
    buildRemoteHardware() {
      if (!this.ble || !this.ble.getDiagnostics) return null;
      const now = performance.now();
      const round1 = (v) => Math.round(v * 10) / 10;
      const src = { trainer: this.bleTrainer, pedals: this.blePedal, hr: this.bleHr };
      const list = KINDS.map((kind) => {
        const d = this.ble.getDiagnostics(kind);
        const s = src[kind] || {};
        const fresh = !!s.lastTime && now - s.lastTime < 3500;
        const reading = kind === 'fan' ? { speed: d.fanSpeed, requestedSpeed: d.requestedSpeed, mode: this.fanMode || 'manual', status: this.fanStatus, busy: !!this._fanWriteBusy } : !fresh ? null
          : kind === 'hr' ? { hr: s.hr != null ? s.hr : null, contact: s.contact != null ? s.contact : null }
          : kind === 'pedals' ? { watts: s.watts, cadence: s.cadence, left: s.leftPct != null ? s.leftPct : null }
          : { watts: s.watts, cadence: s.cadence, speed: s.speed != null ? round1(s.speed) : null };
        const slot = this.ble.slots && this.ble.slots[kind];
        return {
          kind,
          label: this.deviceLabel(kind),
          name: d.name,
          alias: d.alias,
          capabilities: d.capabilities,
          controlGranted: d.controlGranted,
          canCalibrate: kind === 'pedals' && this.ble.canCalibrate(),
          state: d.state,
          known: !!(this.ble.canReconnect && this.ble.canReconnect(kind)),
          battery: this.bleBattery ? this.bleBattery[kind] : null,
          attempt: d.attempt,
          maxAttempts: VeloBle.RECONNECT_MAX_ATTEMPTS,
          retryInSec: d.nextRetryMs ? round1(d.nextRetryMs / 1000) : 0,
          connectedSec: Math.round((d.connectedForMs || 0) / 1000),
          packetRate: round1(d.packetRate || 0),
          lastPacketMs: d.lastPacketAgeMs == null ? null : Math.round(d.lastPacketAgeMs),
          reading,
          error: slot && slot.lastError && slot.lastError.message ? String(slot.lastError.message).slice(0, 140) : null,
          notFound: !!(slot && slot.lastError && slot.lastError.name === 'NotFoundError'), // the last try's scan never saw it
        };
      });
      const pr = this._pairRequest && Date.now() < this._pairRequest.until ? this._pairRequest : null;
      const cv = this.calibrationView;
      return {
        bluetooth: typeof navigator !== 'undefined' && !!navigator.bluetooth,
        connectingAll: !!this._devicesConnectingAll,
        list,
        pairRequest: pr ? pr.kind : null,
        calibration: {
          phase: this.calibration ? this.calibration.phase : 'idle',
          // the last result stays on the phone for a minute
          view: cv && (cv.phase === 'countdown' || cv.phase === 'sending' || Date.now() - cv.at < 60000) ? { phase: cv.phase, title: cv.title, status: cv.status, count: cv.count } : null,
        },
      };
    },

    /** Connect from the phone: reconnects a known device, or asks for one click on the PC. */
    async remoteConnectDevice(kind) {
      if (!this.ble || typeof navigator === 'undefined' || !navigator.bluetooth) {
        this.showToast('Web Bluetooth is not available in this browser.', 'error');
        return false;
      }
      const slot = this.ble.slots[kind];
      const state = this.ble.getState(kind);
      if (state === 'connected' || state === 'connecting' || (slot && slot.connecting)) return true;
      this.updateDeviceBadge(kind, 'connecting');
      this.publishSoon();
      let ok;
      try { ok = await this.ble.reconnect(kind); } catch (e) { ok = false; }
      // No known device - or Chrome forgot it and this browser cannot scan for it: one click on the PC.
      if (ok === null || (ok === false && slot && slot.lastError && slot.lastError.needsChooser)) {
        this.updateDeviceBadge(kind, 'disconnected');
        this.requestPairOnPc(kind);
        return null;
      }
      this.onConnectResult(kind, ok);
      if (ok && this._pairRequest && this._pairRequest.kind === kind) this.clearPairRequest();
      this.updatePowerSourceBadge();
      this.publishSoon();
      return ok;
    },

    /** One tap before a ride: every known device that is not connected, one after another (Windows BLE dislikes parallel connects). New ones keep their own Pair button. */
    async remoteConnectAll() {
      if (this.connectSavedDevices) return this.connectSavedDevices({ fromPhone: true });
      if (this._remoteConnectingAll) return;
      this._remoteConnectingAll = true;
      try {
        const known = KINDS.filter((k) => this.ble && this.ble.getState(k) !== 'connected' && this.ble.canReconnect(k));
        for (const k of known) await this.remoteConnectDevice(k);
      } finally {
        this._remoteConnectingAll = false;
      }
    },

    /**
     * The phone asked for a device that has never been chosen on this PC. The browser only opens
     * its Bluetooth chooser after a click here, so show a banner with one big "Pair now" button.
     */
    requestPairOnPc(kind) {
      this._pairRequest = { kind, until: Date.now() + PAIR_REQUEST_MS };
      clearTimeout(this._pairTimer);
      this._pairTimer = setTimeout(() => this.clearPairRequest(), PAIR_REQUEST_MS);
      let el = document.getElementById('pairBanner');
      if (!el) {
        el = document.createElement('div');
        el.id = 'pairBanner';
        el.className = 'pair-banner';
        el.setAttribute('role', 'alertdialog');
        el.setAttribute('aria-labelledby', 'pairBannerTitle');
        el.innerHTML = `
          <div class="pair-banner-icon"><svg class="ic ic-lg"><use href="#i-bluetooth"/></svg></div>
          <div class="pair-banner-text">
            <b id="pairBannerTitle"></b>
            <span>Browsers only open the Bluetooth list after a click on this PC. One click, once - after that the phone can connect it by itself.</span>
          </div>
          <button type="button" class="btn btn-primary" data-act="pair">Pair now</button>
          <button type="button" class="btn btn-ghost" data-act="dismiss" aria-label="Not now"><svg class="ic"><use href="#i-x"/></svg></button>`;
        el.addEventListener('click', (e) => {
          const b = e.target.closest('button');
          if (!b) return;
          const k = this._pairRequest ? this._pairRequest.kind : null;
          this.clearPairRequest();
          if (b.dataset.act === 'pair' && k) this.connectDevice(k); // this click opens the chooser
        });
        document.body.appendChild(el);
      }
      el.querySelector('#pairBannerTitle').textContent = `Your phone wants to connect the ${this.deviceLabel(kind)}`;
      el.classList.add('show');
      try { el.querySelector('[data-act="pair"]').focus({ preventScroll: true }); } catch (e) { /* ignore */ }
      try { this.audio.playTone(740, 0.1, 'sine', 0.12); setTimeout(() => this.audio.playTone(988, 0.16, 'sine', 0.12), 120); } catch (e) { /* audio optional */ }
      this.publishSoon();
    },

    clearPairRequest() {
      this._pairRequest = null;
      clearTimeout(this._pairTimer);
      const el = document.getElementById('pairBanner');
      if (el) el.classList.remove('show');
      this.publishSoon();
    },

    /** Encode the saved ride once; the server holds only the latest file in memory. */
    preparePhoneFit(record) {
      if (!this._remoteEnabled) return;
      this._remoteFinishedRide = { id: record.id, title: record.title, duration: record.duration, fitError: null,
        ...(record.rampTest ? { rampTest: record.rampTest } : {}) };
      try {
        this._remoteFitUpload = {
          id: record.id, filename: VeloExport.fileStem(record) + '.fit',
          bytes: VeloExport.buildFit(record, record.samples), ready: false, busy: false, retryAt: 0,
        };
      } catch (e) {
        this._remoteFitUpload = null;
        this._remoteFinishedRide.fitError = 'Could not create the FIT file. Export it from History on the PC.';
      }
      this.preparePhoneCards(record);
      this.publishSoon();
    },

    /** Draws the ride's share cards (both styles) for the phone to save or share. */
    async preparePhoneCards(record) {
      this._remoteCardUploads = null;
      const Card = window.VeloShareCard;
      if (!Card || !Card.canRender?.(record)) return;
      const uploads = { id: record.id, items: [] };
      this._remoteCardUploads = uploads;
      for (const style of Card.STYLES) {
        try {
          const blob = await Card.toBlob(record, { style });
          if (this._remoteCardUploads !== uploads) return; // a newer ride replaced this one
          uploads.items.push({ style, filename: Card.fileName(record, style), bytes: await blob.arrayBuffer(), ready: false, busy: false, retryAt: 0 });
        } catch (e) { /* the FIT download still works without a card */ }
      }
      this.publishSoon();
    },

    async publishPhoneCards() {
      const up = this._remoteCardUploads;
      if (!up) return;
      for (const item of up.items) {
        if (item.ready || item.busy || Date.now() < item.retryAt) continue;
        item.busy = true;
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), 15000);
        try {
          const res = await fetch(`api/live/card?id=${encodeURIComponent(up.id)}&style=${item.style}&filename=${encodeURIComponent(item.filename)}`, {
            method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: item.bytes, cache: 'no-store', signal: ctl.signal,
          });
          if (!res.ok) throw new Error('card ' + res.status);
          item.ready = true;
        } catch (e) {
          item.retryAt = Date.now() + BACKOFF_MS;
        } finally {
          clearTimeout(timer);
          item.busy = false;
        }
      }
    },

    async publishPhoneFit() {
      const file = this._remoteFitUpload;
      if (!file || file.ready || file.busy || Date.now() < file.retryAt) return;
      file.busy = true;
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 10000);
      try {
        const res = await fetch('api/live/fit?id=' + encodeURIComponent(file.id) + '&filename=' + encodeURIComponent(file.filename), {
          method: 'POST', headers: { 'Content-Type': 'application/octet-stream' },
          body: file.bytes, cache: 'no-store', signal: ctl.signal,
        });
        if (!res.ok) throw new Error('FIT ' + res.status);
        file.ready = true;
        if (this._remoteFitUpload === file) this._remoteFinishedRide.fitError = null;
      } catch (e) {
        file.retryAt = Date.now() + BACKOFF_MS;
        if (this._remoteFitUpload === file) this._remoteFinishedRide.fitError = 'FIT download unavailable. Retrying automatically; keep the PC app open.';
      } finally {
        clearTimeout(timer);
        file.busy = false;
        if (this._remoteFitUpload === file) this.publishSoon();
      }
    },

    // ---------------------------------------------------------------------------- workouts from the phone --

    /** A workout may be swapped from the phone when no ride is under way that it would throw away. */
    remoteCanPick() {
      return !this._easySpinOffer && !(this.isPlaying || (!this.isWorkoutCompleted && this.totalElapsedSeconds > 0));
    },

    /** Sends the library to the server for the phone: once, when it changed, and when the server restarted. */
    async publishPhoneWorkouts() {
      if (!this.workoutLibrary || !this.workoutLibrary.length || this.isPlaying) return;
      let lib = this._remoteLibrary;
      if (!lib || Date.now() >= lib.checkAt) {
        const body = JSON.stringify(this.workoutLibrary.filter((w) => w && w.id && w.intervals && w.intervals.length)
          .map((w) => ({ ...phoneWorkout(w), category: w.category || '', custom: !!VeloApp.isCustomWorkout(w) })));
        if (!lib || lib.body !== body) lib = this._remoteLibrary = { body, rev: Date.now().toString(36), ready: false, busy: false, retryAt: 0 };
        lib.checkAt = Date.now() + LIBRARY_CHECK_MS;
      }
      if (lib.ready || lib.busy || Date.now() < lib.retryAt) return;
      lib.busy = true;
      try {
        const res = await fetch('api/live/workouts?rev=' + lib.rev, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: lib.body, cache: 'no-store' });
        if (!res.ok) throw new Error('workouts ' + res.status);
        lib.ready = true;
        this.publishSoon(); // the phone sees the new list at once
      } catch (e) {
        lib.retryAt = Date.now() + BACKOFF_MS;
      } finally {
        lib.busy = false;
      }
    },

    /** Loads a workout chosen on the phone, ready to start. No question here: nobody may be at the PC to answer it. */
    remoteLoadWorkout(workout) {
      if (!workout || !workout.intervals || !workout.intervals.length || !this.remoteCanPick()) return false;
      this.selectWorkout(workout);
      this.resetWorkout(false);
      this._cockpitLoadedWorkout = true;
      this.switchTab('cockpit');
      this._remoteCoach = null;
      this.showToast('Workout loaded from phone', 'success');
      return true;
    },

    /** The phone asks the coach for a workout. It is made in the coach chat, like one asked for here, so "make it shorter" works. */
    async remoteCoachWorkout(text) {
      if (!this.remoteCanPick() || (this._remoteCoach && this._remoteCoach.phase === 'busy')) return;
      const job = this._remoteCoach = { phase: 'busy', text, at: Date.now() };
      const fail = (error) => { job.phase = 'error'; job.error = error; };
      if (this._askBusy) fail('The coach is busy with another request. Try again in a moment.');
      else if (window.VeloLiftCoach && VeloLiftCoach.wantsLift(text, 'workout')) fail('That sounds like a gym session. Ask for it in the Coach tab of the app; this page is for rides.');
      if (job.phase === 'busy') {
        const input = byId('askInput'), draft = input ? input.value : '';
        const before = new Set((this.askMessages || []).map((m) => m.id));
        this.publishSoon();
        try { await this.coachBuildWorkout(text); } catch (e) { fail(`Could not build the workout: ${e.message}`); }
        if (input) input.value = draft; // what was being typed on the PC stays
        const fresh = (this.askMessages || []).filter((m) => !m.id || !before.has(m.id)).reverse();
        const made = fresh.find((m) => m.role === 'workout'), error = fresh.find((m) => m.role === 'error');
        if (made) { job.phase = 'ready'; job.id = made.id; }
        else if (job.phase === 'busy') fail(error ? String(error.content) : 'The coach was stopped. Try again.');
      }
      this.publishSoon();
    },

    remoteCoachMessage(id) { return (this.askMessages || []).find((m) => m.role === 'workout' && m.id === id) || null; },

    /** The phone's request to the coach and what came of it; only while a workout can be chosen. */
    buildRemoteCoach() {
      const job = this._remoteCoach;
      if (!job || !this.remoteCanPick()) return null;
      const out = { n: job.at, phase: job.phase, text: job.text, sec: Math.round((Date.now() - job.at) / 1000) };
      if (job.phase === 'error') out.error = String(job.error).slice(0, 300);
      if (job.phase === 'ready') {
        const m = this.remoteCoachMessage(job.id);
        if (!m) return null; // the chat was cleared
        out.workout = phoneWorkout(m.workout, m.id);
        const own = m.source === 'offline_heuristic';
        out.by = own ? 'Built-in coach' : m.modelLabel || 'AI coach';
        if (m.apiError) out.note = 'The AI did not answer, so the built-in coach made this one from your form. It did not read your words.';
        else if (m.wordsUnread) out.note = 'Without an AI key the built-in coach works from your form and cannot read your words.';
      }
      return out;
    },

    async publishRemoteSnapshot() {
      this.publishPhoneFit(); // binary transfers never delay the live controls
      this.publishPhoneCards();
      this.publishPhoneWorkouts();
      const res = await fetch('api/live', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(this.buildRemoteSnapshot()),
        cache: 'no-store',
      });
      if (!res.ok) throw new Error('live ' + res.status);
      const data = await res.json();
      // A restarted server lost its in-memory file. Send it again without re-encoding.
      if (this._remoteFitUpload?.ready && data.fitId !== this._remoteFitUpload.id) this._remoteFitUpload.ready = false;
      if (this._remoteLibrary?.ready && data.workouts !== undefined && data.workouts !== this._remoteLibrary.rev) this._remoteLibrary.ready = false;
      const cards = this._remoteCardUploads;
      if (cards && data.cards !== undefined) {
        const held = data.cards && data.cards.id === cards.id ? data.cards.styles || [] : [];
        cards.items.forEach((it) => { if (it.ready && !held.includes(it.style)) it.ready = false; });
      }
      this.takeRemoteCommands(data);
    },

    /** Applies each phone command once: ids already applied (repeated until confirmed) are skipped. */
    takeRemoteCommands(data) {
      (data && data.cmds || []).forEach((c) => {
        if (!c) return;
        if (typeof c.id === 'number') {
          if (c.id <= (this._remoteCmdSeen || 0)) return;
          this._remoteCmdSeen = c.id;
        }
        this.applyRemoteCommand(c.cmd, c.arg);
      });
    },

    applyRemoteCommand(cmd, arg = '') {
      const dev = /^(connect|disconnect)-(trainer|pedals|hr|fan)$/.exec(cmd || '');
      if (dev) {
        const kind = dev[2];
        if (dev[1] === 'connect') { this.remoteConnectDevice(kind); return; }
        if (this.ble && this.ble.getState(kind) !== 'disconnected') {
          this.disconnectDeviceKind(kind);
          this.showToast(`${this.deviceLabel(kind)} disconnected from phone`, 'info');
        }
        this.publishSoon();
        return;
      }
      const airflow = /^fan-(0|25|50|75|100)$/.exec(cmd || '');
      if (airflow) { this.setFanAirflow(Number(airflow[1])); return; }
      const fanMode = /^fan-mode-(manual|hr|power)$/.exec(cmd || '');
      if (fanMode && this.ble?.isFanConnected()) {
        this.fanMode = fanMode[1];
        this.fanStatus = this.fanMode === 'manual' ? 'Manual control. Choose an airflow level.' : 'Automatic cooling holds the last airflow when data is unavailable or riding is paused.';
        this.renderDevicesPanel(); this.publishSoon(); return;
      }
      const ivs = (this.currentWorkout && this.currentWorkout.intervals) || [];
      const finished = this.isWorkoutCompleted || this.intervalIndex >= ivs.length;
      switch (cmd) {
        case 'toggle':
          if (finished) return; // never restart a finished ride from the phone
          this.togglePlayPause();
          this.showToast(this.isPlaying ? 'Resumed from phone' : 'Paused from phone', 'info');
          break;
        case 'skip':
          if (!this.isPlaying) return;
          this.skipInterval();
          this.showToast('Skipped step from phone', 'info');
          break;
        case 'interval-plus': if (this.isPlaying) this.adjustIntervalDuration(30); break;
        case 'interval-minus': if (this.isPlaying) this.adjustIntervalDuration(-30); break;
        case 'bias-up': this.setErgBias(0.01); break;
        case 'bias-down': this.setErgBias(-0.01); break;
        case 'watts-up': this.setErgBiasWatts(5); break;
        case 'watts-down': this.setErgBiasWatts(-5); break;
        case 'spin-more': this.acceptEasySpin(); break;
        case 'spin-finish': this.declineEasySpin(); break;
        case 'stand':
          if (!this.isPlaying) return;
          this.toggleStand();
          break;
        case 'load-workout': this.remoteLoadWorkout((this.workoutLibrary || []).find((w) => String(w.id) === arg)); break;
        case 'load-coach': this.remoteLoadWorkout((this.remoteCoachMessage(arg) || {}).workout); break;
        case 'coach-workout': this.remoteCoachWorkout(String(arg).trim()); break;
        case 'connect-all': this.remoteConnectAll(); return;
        case 'connect-stop': this.stopDeviceConnections(); return;
        case 'pair-cancel': this.clearPairRequest(); return;
        case 'calibrate-pedals':
          if (this.isPlaying || !this.ble?.canCalibrate()) return; // zero-offset needs the cranks still and unloaded
          this.calibrateAssiomaPedals();
          break;
        case 'bias-reset':
          this.ergBiasMultiplier = 1.0; this.updateBiasUi(); this.updateHudTitles();
          this.ergApplyNow(false);
          break;
        default: return;
      }
      this.publishSoon();
    },

    /**
     * Publish now: runs as soon as the current tick / command handler has finished (a microtask,
     * so it is never delayed by background-tab timer throttling). Calls that arrive while a
     * publish is in flight are folded into one follow-up publish with the newest state.
     */
    publishSoon() {
      if (!this._remoteEnabled || this._remoteQueued) return;
      this._remoteQueued = true;
      Promise.resolve().then(() => { this._remoteQueued = false; this._remotePublish(); });
    },

    async _remotePublish() {
      if (!this._remoteEnabled || Date.now() < this._remoteFailUntil) return;
      if (this._remoteBusy) { this._remoteDirty = true; return; }
      this._remoteBusy = true;
      this._remoteLastAt = Date.now();
      try { await this.publishRemoteSnapshot(); } catch (e) { this._remoteFailUntil = Date.now() + BACKOFF_MS; }
      this._remoteBusy = false;
      if (this._remoteDirty) { this._remoteDirty = false; this._remotePublish(); }
    },
  });
})();
