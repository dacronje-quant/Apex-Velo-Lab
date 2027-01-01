/**
 * APEX VELO // LAB - Send to Strava (mixin on VeloApp).
 *
 * One button in the ride summary uploads the ride's FIT file to Strava through the local
 * server (which holds the Strava keys). Each ride remembers its Strava status, shown in the
 * summary and the history table: not sent / sending / processing / sent / already on Strava / failed.
 *
 * Strava's public API does not let personal apps attach photos, so every send also draws the
 * ride's share card, saves it to Downloads and copies it to the clipboard, ready to drop into the
 * Strava activity with one click.
 */
(function () {
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pos = (v) => Number.isFinite(Number(v)) && Number(v) > 0;
  const POLL_MS = 2000;
  const POLL_MAX = 45; // ~90 s; Strava usually needs 5-20 s

  function toBase64(bytes) {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    return btoa(bin);
  }

  Object.assign(VeloApp.prototype, {
    initStravaUi() {
      this.strava = { reachable: false, configured: false, connected: false, athlete: null, canUpload: false };
      this.stravaImages = new Map();   // rideId|style -> promise of the ride's share card
      this.stravaPolls = new Map();    // rideId -> true while polling
      // The Strava sign-in tab tells us when it is done.
      this.on(window, 'message', (e) => {
        if (e.origin === location.origin && e.data && e.data.apexStrava === 'connected') this.refreshStravaStatus(true);
      });
      this.on(window, 'focus', () => { if (this._awaitingStravaConnect) this.refreshStravaStatus(true); });
      const details = document.getElementById('modalRideDetails');
      this.on(details, 'click', (e) => {
        const b = e.target.closest('[data-strava]');
        if (!b) return;
        const id = this._reviewRideId;
        const act = b.dataset.strava;
        if (act === 'send') this.sendRideToStrava(id);
        else if (act === 'connect') this.connectStrava();
        else if (act === 'copy-image') this.copyStravaImage(id);
        else if (act === 'save-image') this.saveStravaImage(id);
        else if (act === 'check') this.pollStravaUpload(id);
        else if (act === 'disconnect') this.disconnectStrava();
      });
      this.on(document.getElementById('btnStravaCheckAll'), 'click', async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true; btn.classList.add('is-loading');
        try { await this.checkRidesOnStrava(this.completedWorkouts, false); }
        finally { btn.disabled = false; btn.classList.remove('is-loading'); }
      });
      this.refreshStravaStatus(false);
    },

    async refreshStravaStatus(rerender) {
      try {
        const r = await fetch('api/strava/status', { cache: 'no-store' });
        const j = r.ok ? await r.json() : null;
        this.strava = j ? { reachable: true, ...j } : { reachable: false, configured: false, connected: false, athlete: null, canUpload: false };
      } catch (e) {
        this.strava = { reachable: false, configured: false, connected: false, athlete: null, canUpload: false };
      }
      if (this.strava.connected) this._awaitingStravaConnect = false;
      if (rerender) {
        const ride = this.completedWorkouts.find(r => r.id === this._reviewRideId);
        if (ride) { this.renderStravaPanel(ride); this.autoCheckRideOnStrava(ride); }
        if (this.strava.connected) this.showToast(`Strava connected${this.strava.athlete ? ` as ${this.strava.athlete}` : ''}.`, 'success');
      }
      return this.strava;
    },

    connectStrava() {
      this._awaitingStravaConnect = true;
      const w = window.open('api/strava/connect', 'apexStravaConnect', 'width=620,height=760');
      if (!w) location.href = 'api/strava/connect';
    },

    async disconnectStrava() {
      if (!confirm('Disconnect Strava? Rides already sent stay on Strava.')) return;
      try { await fetch('api/strava/disconnect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); } catch (e) { /* ignore */ }
      await this.refreshStravaStatus(false);
      const ride = this.completedWorkouts.find(r => r.id === this._reviewRideId);
      if (ride) this.renderStravaPanel(ride);
      this.showToast('Strava disconnected.');
    },

    /** Status of a ride on Strava, normalised. */
    stravaStateOf(ride) {
      const s = ride && ride.strava;
      return s && s.state ? s : { state: 'none' };
    },

    /** Called when a ride summary opens: quietly checks Strava for this ride once per session. */
    async autoCheckRideOnStrava(ride) {
      if (!ride || this.stravaStateOf(ride).state !== 'none') return;
      if (!this.strava || !this.strava.connected || !this.strava.canCheck) return;
      this._stravaAutoChecked = this._stravaAutoChecked || new Set();
      if (this._stravaAutoChecked.has(ride.id)) return;
      this._stravaAutoChecked.add(ride.id);
      this._stravaChecking = ride.id;
      this.renderStravaPanel(ride);
      try { await this.checkRidesOnStrava([ride], true); }
      finally {
        this._stravaChecking = null;
        if (this._reviewRideId === ride.id) this.renderStravaPanel(ride);
      }
    },

    /** Small status chip for the history table. */
    stravaChip(ride) {
      const st = this.stravaStateOf(ride);
      if (st.state === 'imported') return `<a class="chip chip-xs chip-strava chip-strava-imported" href="${this.stravaActivityUrl(st.activityId)}" target="_blank" rel="noopener noreferrer" title="Imported from Strava (activity #${esc(st.activityId)})">from Strava</a>`;
      if (st.state === 'sent' || st.state === 'duplicate' || st.state === 'found') return `<a class="chip chip-xs chip-strava" href="${this.stravaActivityUrl(st.activityId)}" target="_blank" rel="noopener noreferrer" title="On Strava (activity #${esc(st.activityId)})">Strava &#10003;</a>`;
      if (st.state === 'failed') return `<span class="chip chip-xs chip-strava-bad" title="${esc(st.error || 'Upload failed')}">Strava failed</span>`;
      if (st.state === 'processing' || st.state === 'sending') return '<span class="chip chip-xs chip-strava-busy">Strava...</span>';
      return '';
    },

    stravaActivityUrl(id) { return `https://www.strava.com/activities/${encodeURIComponent(id)}`; },

    /** Only rides recorded here can be uploaded; a Strava import (even with power streams) never goes back. */
    canSendToStrava(ride) {
      if (!ride || ride.source === 'Strava') return false;
      return this.storedSampleCount(ride) >= 60;
    },

    renderStravaPanel(ride) {
      const el = document.getElementById('rideStravaPanel');
      if (!el || !ride) return;
      const st = this.stravaStateOf(ride);
      const sv = this.strava || {};
      const when = st.sentAt ? new Date(st.sentAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
      const link = st.activityId ? `<a class="btn btn-strava-link" href="${this.stravaActivityUrl(st.activityId)}" target="_blank" rel="noopener noreferrer">View on Strava<svg class="ic"><use href="#i-right"/></svg></a>` : '';
      const imageRow = (st.state === 'sent' || st.state === 'duplicate' || st.state === 'found') && (this.needsRideDetail(ride) || this.canShareCard(ride)) ? `
        <div class="strava-image-row">
          <span><b>Add the share card:</b> open the activity, choose <i>Add photos</i> and drop in the saved image (or paste it - it is on your clipboard).</span>
          <span class="btn-row btn-row-tight">
            <button type="button" class="btn btn-xs" data-strava="copy-image">Copy image</button>
            <button type="button" class="btn btn-xs" data-strava="save-image">Save image</button>
          </span>
        </div>` : '';
      let state, cls, body, action = '';
      const who = sv.athlete ? ` as ${esc(sv.athlete)}` : '';
      if (st.state === 'imported') {
        cls = 'ok'; state = 'Imported from Strava';
        body = `${ride.streams === 'ok' ? 'Imported with second-by-second power' : 'Summary imported'} by "Sync from Strava" (activity #${esc(st.activityId)}). It is refreshed on the next sync and removed if you delete it on Strava.${ride.tssEstimated ? ` TSS is estimated from ${esc(ride.tssMethod)}.` : ''}`;
        action = link;
      } else if (st.state === 'sent') {
        cls = 'ok'; state = 'Sent to Strava';
        body = `Uploaded ${esc(when)}${who}. Strava activity #${esc(st.activityId)}.`;
        action = link;
      } else if (st.state === 'found') {
        cls = 'ok'; state = 'Already on Strava';
        body = `Found on Strava${st.name ? `: "${esc(st.name)}"` : ''} (#${esc(st.activityId)}), recorded at the same time - no need to send it.`;
        action = link;
      } else if (this._stravaChecking === ride.id) {
        cls = 'busy'; state = 'Checking Strava...'; body = 'Looking for this ride in your Strava activities.';
      } else if (st.state === 'duplicate') {
        cls = 'ok'; state = 'Already on Strava';
        body = `Strava already has an activity at this time (#${esc(st.activityId)}) - probably uploaded by another app. Nothing was duplicated.`;
        action = link;
      } else if (st.state === 'sending') {
        cls = 'busy'; state = 'Sending to Strava...'; body = 'Uploading the ride file.';
      } else if (st.state === 'processing') {
        cls = 'busy'; state = 'Strava is processing the ride...';
        body = 'Uploaded - waiting for Strava to create the activity (usually 5-20 s).';
        action = this.stravaPolls.has(ride.id) ? '' : '<button type="button" class="btn btn-sm" data-strava="check">Check again</button>';
      } else if (st.state === 'failed') {
        cls = 'bad'; state = 'Not sent - upload failed';
        body = esc(st.error || 'Unknown error');
        action = sv.connected || !sv.reachable ? '<button type="button" class="btn btn-strava" data-strava="send">Retry</button>' : '<button type="button" class="btn btn-strava" data-strava="connect">Connect Strava</button>';
      } else {
        cls = 'idle'; state = 'Not sent to Strava';
        if (ride.source === 'Strava') {
          body = 'This activity came from Strava, so it is never sent back.';
        } else if (!this.canSendToStrava(ride)) {
          body = 'Only rides with second-by-second data can be sent (this one is a summary import).';
        } else if (!sv.reachable) {
          body = 'Open the app with ' + VeloApp.LAUNCHER + ' to enable Strava.';
        } else if (!sv.configured) {
          body = 'Strava is not set up yet: add STRAVA_CLIENT_ID and STRAVA_CLIENT_SECRET to .env (see README) and restart the app server (' + VeloApp.LAUNCHER + ').';
        } else if (!sv.connected || !sv.canUpload || !sv.canCheck) {
          body = sv.connected ? 'Reconnect Strava once more to allow checking which rides are already there.' : 'Connect your Strava account once, then send rides with one click.';
          action = '<button type="button" class="btn btn-strava" data-strava="connect">Connect Strava</button>';
        } else {
          body = `Not found on Strava${who}. Ready to upload - the share card is saved and copied for you to add.`;
          action = '<button type="button" class="btn btn-strava" data-strava="send"><svg class="ic"><use href="#i-upload"/></svg>Send to Strava</button>';
        }
      }
      const disconnect = sv.connected ? `<button type="button" class="link-btn" data-strava="disconnect">Disconnect Strava</button>` : '';
      el.className = `strava-panel strava-${cls}`;
      el.innerHTML = `
        <div class="strava-mark" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M15.4 17.9 13.3 13.7h-3.1l5.2 10.3 5.2-10.3h-3.1M10.4 5.1l2.8 5.5h4.2L10.4 0 3.5 13.7h4.2"/></svg></div>
        <div class="strava-body">
          <div class="strava-state" id="rideStravaState">${cls === 'busy' ? '<span class="spinner"></span>' : ''}${state}</div>
          <div class="strava-detail">${body}</div>
          ${imageRow}
        </div>
        <div class="strava-actions">${action}${disconnect}</div>`;
    },

    /** Plain-text description for Strava (only recorded channels). */
    stravaDescription(ride) {
      const lines = [];
      const parts = [];
      if (pos(ride.avgWatts)) parts.push(`Avg ${ride.avgWatts} W`);
      if (pos(ride.np)) parts.push(`NP ${ride.np} W`);
      if (pos(ride.if)) parts.push(`IF ${Number(ride.if).toFixed(2)}`);
      if (pos(ride.tss)) parts.push(`TSS ${ride.tss}`);
      if (parts.length) lines.push(parts.join(' | '));
      const hr = [];
      if (pos(ride.avgHr)) hr.push(`Avg HR ${ride.avgHr} bpm`);
      if (pos(ride.maxHr)) hr.push(`max ${ride.maxHr}`);
      if (hr.length) lines.push(hr.join(', '));
      if (pos(ride.leftBal) && pos(ride.rightBal)) lines.push(`L/R balance ${ride.leftBal}/${ride.rightBal}`);
      if (pos(ride.kj)) lines.push(`Work ${ride.kj} kJ`);
      lines.push('Recorded with Apex Velo Lab');
      return lines.join('\n');
    },

    /**
     * Finds the Strava activity that is the same ride: a ride-type activity (or any trainer activity)
     * starting within 10 min of ours, or overlapping at least half of the shorter of the two.
     */
    matchStravaActivity(ride, activities) {
      const start = new Date(ride.date).getTime();
      if (!Number.isFinite(start)) return null;
      const dur = Math.max(60, Number(ride.duration) || 0) * 1000;
      let best = null, bestScore = 0;
      for (const a of activities || []) {
        const s = Date.parse(a.start);
        if (!Number.isFinite(s)) continue;
        if (!/ride/i.test(a.sport || '') && !a.trainer) continue;
        const e = s + Math.max(60, a.elapsed || a.moving || 0) * 1000;
        const overlap = Math.min(start + dur, e) - Math.max(start, s);
        const shorter = Math.min(dur, e - s);
        const close = Math.abs(s - start) <= 10 * 60000;
        if (!close && overlap < shorter * 0.5) continue;
        const score = Math.max(0, overlap) / shorter + (close ? 1 : 0);
        if (score > bestScore) { best = a; bestScore = score; }
      }
      return best;
    },

    /** Marks rides that already exist on Strava. Returns { checked, found } or null when not possible. */
    async checkRidesOnStrava(rides, silent = false) {
      const sv = this.strava || {};
      if (!sv.connected || !sv.canCheck) {
        if (!silent) this.showToast(sv.connected ? 'Reconnect Strava to allow checking your activities (Disconnect, then Connect Strava).' : 'Connect Strava first (open a ride summary, click Connect Strava).', 'warning');
        return null;
      }
      // Only app-recorded cycling rides; Strava-imported records are managed by "Sync from Strava".
      const todo = rides.filter(r => r && r.source !== 'Strava' && VeloMetrics.isCycling(r) && !['sent', 'duplicate', 'found', 'imported'].includes(this.stravaStateOf(r).state) && Number.isFinite(new Date(r.date).getTime()));
      if (!todo.length) { if (!silent) this.showToast('Every ride is already linked to Strava.', 'success'); return { checked: 0, found: 0 }; }
      const starts = todo.map(r => new Date(r.date).getTime() / 1000);
      const ends = todo.map(r => new Date(r.date).getTime() / 1000 + (Number(r.duration) || 0));
      const after = Math.floor(Math.min(...starts) - 3600), before = Math.ceil(Math.max(...ends) + 3600);
      let j;
      try {
        const r = await fetch(`api/strava/activities?after=${after}&before=${before}`, { cache: 'no-store' });
        j = await r.json().catch(() => ({}));
        if (!r.ok) {
          if (j.needsConnect) { this.strava.canCheck = false; }
          if (!silent) this.showToast(j.error || `Strava check failed (HTTP ${r.status}).`, 'error');
          return null;
        }
      } catch (e) {
        if (!silent) this.showToast('Could not reach the local server. Is the app server (' + VeloApp.LAUNCHER + ') running?', 'error');
        return null;
      }
      let found = 0;
      const now = Date.now();
      for (const ride of todo) {
        const a = this.matchStravaActivity(ride, j.activities);
        if (a) { ride.strava = { state: 'found', activityId: String(a.id), name: a.name, checkedAt: now }; found++; }
        else if (this.stravaStateOf(ride).state === 'none') ride.stravaCheckedAt = now;
      }
      await this.saveHistory();
      this.renderHistoryTable();
      const cur = this.completedWorkouts.find(r => r.id === this._reviewRideId);
      if (cur && todo.includes(cur)) this.renderStravaPanel(cur);
      if (!silent) this.showToast(`Checked ${todo.length} ride${todo.length === 1 ? '' : 's'}: ${found} already on Strava, ${todo.length - found} not on Strava yet.`, 'success');
      return { checked: todo.length, found };
    },

    async sendRideToStrava(rideId) {
      const ride = this.completedWorkouts.find(r => r.id === rideId);
      if (!ride || !this.canSendToStrava(ride)) return;
      if (this.stravaPolls.has(rideId) || this.stravaStateOf(ride).state === 'sending') return;

      // The image is prepared first, while the click still counts as a user action (clipboard needs that).
      this.prepareStravaImage(ride, true);

      ride.strava = { state: 'sending', startedAt: Date.now() };
      this.renderStravaPanel(ride);
      let res, json;
      // Never a file without the recorded data: when it cannot be loaded, nothing is sent.
      if (this.needsRideDetail(ride) && !await this.ensureRideDetail(ride, { quiet: true })) {
        return this.finishStrava(ride, { state: 'failed', error: 'The second-by-second data of this ride could not be loaded, so nothing was sent. Try again.' });
      }
      try {
        const fit = VeloExport.buildFit(ride, ride.samples);
        res = await fetch('api/strava/upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fitBase64: toBase64(fit), name: ride.title || 'Indoor ride', description: this.stravaDescription(ride), externalId: `apexvelo-${ride.id}` })
        });
        json = await res.json().catch(() => ({}));
      } catch (e) {
        json = { error: `Could not reach the local server (${e.message}). Is the app server (${VeloApp.LAUNCHER}) running?` };
      }
      if (!res || !res.ok) {
        if (json && json.needsConnect) { this.strava.connected = false; this.strava.canUpload = false; }
        return this.finishStrava(ride, { state: 'failed', error: (json && json.error) || `HTTP ${res ? res.status : '?'}` });
      }
      if (json.state === 'processing') {
        ride.strava = { state: 'processing', uploadId: json.uploadId, startedAt: ride.strava.startedAt };
        this.saveHistory();
        this.renderStravaPanel(ride);
        return this.pollStravaUpload(rideId);
      }
      return this.finishStrava(ride, json);
    },

    async pollStravaUpload(rideId) {
      const ride = this.completedWorkouts.find(r => r.id === rideId);
      const st = ride && this.stravaStateOf(ride);
      if (!ride || !st.uploadId || this.stravaPolls.has(rideId)) return;
      this.stravaPolls.set(rideId, true);
      this.renderStravaPanel(ride);
      try {
        for (let i = 0; i < POLL_MAX; i++) {
          await new Promise(r => setTimeout(r, i === 0 ? 1200 : POLL_MS));
          let j;
          try {
            const r = await fetch(`api/strava/upload/${encodeURIComponent(st.uploadId)}`, { cache: 'no-store' });
            j = await r.json().catch(() => ({}));
            if (!r.ok) { if (r.status >= 500) continue; return this.finishStrava(ride, { state: 'failed', error: j.error || `HTTP ${r.status}` }); }
          } catch (e) { continue; }
          if (j.state && j.state !== 'processing') return this.finishStrava(ride, j);
        }
        this.showToast('Strava is still processing the ride. Use "Check again" in a moment.', 'warning');
      } finally {
        this.stravaPolls.delete(rideId);
        if (this.stravaStateOf(ride).state === 'processing' && this._reviewRideId === rideId) this.renderStravaPanel(ride);
      }
    },

    finishStrava(ride, result) {
      const ok = result.state === 'sent' || result.state === 'duplicate';
      ride.strava = ok
        ? { state: result.state, activityId: String(result.activityId), uploadId: result.uploadId || (ride.strava && ride.strava.uploadId) || null, sentAt: Date.now() }
        : { state: 'failed', error: String(result.error || 'Upload failed'), failedAt: Date.now() };
      this.saveHistory();
      this.renderHistoryTable();
      if (this._reviewRideId === ride.id) this.renderStravaPanel(ride);
      if (result.state === 'sent') this.showToast(this.canShareCard(ride) ? 'Sent to Strava. The share card is saved and on your clipboard - add it to the activity.' : 'Sent to Strava.', 'success');
      else if (result.state === 'duplicate') this.showToast('Already on Strava - linked to the existing activity.', 'success');
      else this.showToast(/^strava/i.test(ride.strava.error) ? ride.strava.error : `Strava upload failed: ${ride.strava.error}`, 'error');
    },

    // --------------------------------------------------------------- share card --
    /**
     * The ride's share card (js/velo-share-card.js) in the style last picked in the Share card dialog, drawn
     * once per ride and style: { jpg, png, name }, or null for a ride without power. With deliver it is also
     * saved and copied. Clipboards only take PNG; the saved file is the JPEG.
     */
    prepareStravaImage(ride, deliver) {
      const style = this.shareCardStyle(), key = `${ride.id}|${style}`;
      if (!this.stravaImages.has(key)) {
        const draw = async () => {
          if (this.needsRideDetail(ride) && !await this.ensureRideDetail(ride, { quiet: true })) return null;
          if (!this.canShareCard(ride)) return null;
          const canvas = await VeloShareCard.render(ride, { style });
          const encode = (type, quality) => new Promise((resolve) => canvas.toBlob(resolve, type, quality));
          const jpg = await encode(VeloShareCard.MIME, VeloShareCard.QUALITY), png = await encode('image/png');
          return jpg && png ? { jpg, png, name: VeloShareCard.fileName(ride, style) } : null;
        };
        const card = draw().catch(() => null);
        this.stravaImages.set(key, card);
        card.then((c) => { if (!c) this.stravaImages.delete(key); }); // try again next time
      }
      const card = this.stravaImages.get(key);
      if (deliver) {
        this.copyCardPng(card).catch(() => { /* clipboard not available */ });
        card.then((c) => { if (c) this.downloadBlob(c.name, c.jpg); });
      }
      return card;
    },

    /** ClipboardItem accepts a promise, so the copy still counts as part of the click. */
    async copyCardPng(card) {
      const png = card.then((c) => { if (!c) throw new Error('No card for this ride'); return c.png; });
      png.catch(() => {}); // reported through the write below
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    },

    async copyStravaImage(rideId) {
      const ride = this.completedWorkouts.find(r => r.id === rideId);
      if (!ride) return;
      try {
        await this.copyCardPng(this.prepareStravaImage(ride, false));
        this.showToast('Share card copied - paste it into the Strava activity.', 'success');
      } catch (e) {
        this.showToast('Could not copy the card here - use "Save image" instead.', 'warning');
      }
    },

    async saveStravaImage(rideId) {
      const ride = this.completedWorkouts.find(r => r.id === rideId);
      if (!ride) return;
      const card = await this.prepareStravaImage(ride, false);
      if (card) this.downloadBlob(card.name, card.jpg);
      else this.showToast('Could not draw the share card for this ride.', 'warning');
    },

    downloadBlob(filename, blob) {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = filename;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    },

  });
})();
