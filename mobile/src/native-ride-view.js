/**
 * The phone ride screen (docs/ANDROID-UX.md 5.6): one screen, ride/live.
 *  - Always there: power against target, the step countdown, elapsed and time left, End / Pause / Next interval.
 *  - Live graph: power, heart rate and cadence over the targets ridden and the ones to come. A tap on it steps the
 *    zoom (whole ride, 10 min, 3 min, 1 min, following the ride) and does nothing else: it never moves the workout.
 *  - Next interval takes two taps, so a stray touch does not skip a step.
 *  - Metrics: a sheet of switches for the panels, the graph's lines and every tile; a tap shows or hides it at once.
 *  - A tap on the power number steps its averaging: now, 3 s, 5 s, 10 s (kept for the next ride).
 *  - Intensity and interval-length buttons can be put on the screen itself (switches in Controls and Metrics).
 *  - Controls: a sheet with the ride controls (intensity, ERG, step length, smoothing, audio, devices, ...).
 * The choices are saved per rider. Nothing here computes ride data or drives the trainer: values are read from the
 * outputs js/app.js keeps up to date (#valInstantPower, #hudIntervalCountdown, ...) and the controls press the
 * app's own buttons.
 */

import { drawRider } from './native-scene-draw.js';

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (id) => `<svg class="ic" aria-hidden="true"><use href="#${id}"/></svg>`;
const mmss = (s) => { s = Math.max(0, Math.round(s || 0)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return `${h ? h + ':' + String(m).padStart(2, '0') : m}:${String(s % 60).padStart(2, '0')}`; };

/**
 * Tiles, in the order they show: a label and where the value comes from (an element js/app.js updates). `sub` is
 * a second line; `only` hides a tile that is on while the ride has nothing for it (gears without a KICKR BIKE). Values that already carry their unit (val3sPower = "263W") have none here. Power, target, the
 * step countdown and elapsed time are always on the screen, so they are not tiles.
 */
export const TILES = {
  hr: { label: 'Heart rate', src: 'valHeartRate', unit: 'bpm', sub: 'valHrZone' },
  cadence: { label: 'Cadence', src: 'valCadence', unit: 'rpm', sub: 'valCadenceSub' },
  p1s: { label: 'Power 1 s', src: 'val1sPower' },
  p3s: { label: 'Power 3 s', src: 'val3sPower' },
  p30s: { label: 'Power 30 s', src: 'val30sPower' },
  avg: { label: 'Avg power', src: 'valAvgPower', unit: 'W' },
  np: { label: 'NP', src: 'valNormPower', unit: 'W' },
  wkg: { label: 'W/kg', src: 'valWkg' },
  wbal: { label: 'W′ balance', src: 'wbalValue', unit: 'kJ', sub: 'wbalPct' },
  lr: { label: 'L / R balance', src: ['valLeftBalance', 'valRightBalance'], sub: 'balanceDataStatus' },
  hrDrift: { label: 'HR drift', fn: (v) => v.hrDrift() },
  if: { label: 'IF', src: 'valIntensityFactor' },
  tss: { label: 'TSS', src: 'valTss', sub: 'valTotalKj' },
  distance: { label: 'Distance', src: 'valDistance', unit: 'km' },
  speed: { label: 'Speed', src: 'valSpeed', unit: 'km/h' },
  gear: { label: 'Gear', src: 'valGear', sub: 'valGearSub', only: (app) => !!(app && app.gearLabel && app.gearLabel()) },
  intensity: { label: 'Intensity', src: 'biasValueDisplay' },
  erg: { label: 'ERG', src: 'hudErgStatusPill' },
  source: { label: 'Power source', src: 'hudPowerSourceBadge' },
  powermatch: { label: 'PowerMatch', src: 'hwPowerMatchTrimBadge' }
};
/** How the Metrics sheet groups the tiles. */
export const TILE_GROUPS = [
  ['Body', ['hr', 'cadence', 'lr', 'hrDrift']],
  ['Power', ['p1s', 'p3s', 'p30s', 'avg', 'np', 'wkg', 'wbal']],
  ['Ride totals', ['if', 'tss', 'distance', 'speed']],
  ['Trainer', ['gear', 'intensity', 'erg', 'source', 'powermatch']]
];
/** Panels that can be switched off (the power hero, the clock and the controls are always there). */
export const PANELS = { graph: 'Live graph', next: 'Next step', coach: 'Coach tips' };
/** The graph's lines. Target is the workout's power target, drawn as zone-coloured blocks. */
export const LINES = { power: 'Power', target: 'Target', hr: 'Heart rate', cadence: 'Cadence' };
/** Graph zoom: the whole ride, or a window of this many seconds that follows the ride. */
export const ZOOMS = [{ id: 'all', label: 'All', secs: 0 }, { id: '10m', label: '10 min', secs: 600 }, { id: '3m', label: '3 min', secs: 180 }, { id: '1m', label: '1 min', secs: 60 }];

/**
 * The ERG part of the target line under the power number: whether the trainer holds the target and
 * the ERG style it uses for this step (Steady on Zone 2, Responsive on HIIT, ...). Shown only with a
 * trainer connected; a free ride says nothing while ERG is off, as that is what a free ride is.
 */
export function ergNote(app, free = false) {
  const ble = app && app.ble;
  if (!ble || !ble.isTrainerConnected || !ble.isTrainerConnected()) return null;
  if (!app.ergModeEnabled) return free ? null : { text: 'ERG off', state: 'off' };
  if (ble.slots && ble.slots.trainer && ble.slots.trainer.controlGranted === false) return { text: 'ERG blocked by another app', state: 'warn' };
  const live = { 'soft-start': 'ERG soft start', stall: 'ERG eased', stand: 'ERG standing' }[app.erg && app.erg.mode];
  if (live) return { text: live, state: 'on' };
  if (free) return { text: 'ERG on', state: 'on' };
  const profile = app.getErgProfile ? app.getErgProfile() : null;
  return { text: profile ? `ERG ${profile.label}` : 'ERG on', state: 'on' };
}

/** Ride controls that can sit on the screen itself (they are always in the Controls sheet). */
export const QUICK = { intensity: 'Intensity − / +', length: 'Interval length − / +' };
/** The hero's power: now (1 s) or a rolling average. A tap on the number steps through them. */
export const POWER_VIEWS = [[1, 'Now'], [3, '3 s'], [5, '5 s'], [10, '10 s']];

export const ALL_ITEMS = [...Object.keys(PANELS).map((k) => 'panel:' + k), ...Object.keys(TILES).map((k) => 'tile:' + k), ...Object.keys(QUICK).map((k) => 'ctl:' + k)];
export const DEFAULTS = { on: ['panel:graph', 'panel:next', 'tile:hr', 'tile:cadence', 'tile:gear'], lines: { power: true, target: true, hr: true, cadence: false }, zoom: 'all' };

/** Items added after riders had saved a layout: on until the rider switches them off, as a saved layout cannot know them. */
const ADDED = ['tile:gear'];

/**
 * Ride-screen layouts, one per rider profile, in localStorage (no secrets in it): which items are on, the graph's
 * lines and its zoom. Items always show in catalog order. A layout saved by the earlier two-view screen keeps its
 * tile choices (its workout profile panel becomes the live graph); items it does not know are off.
 */
export class RideLayouts {
  /** `storage` is a localStorage-like object, or a function returning one (read when used). */
  constructor(storage, key = 'apex_ride_layout_v1') { this._storage = storage; this.key = key; }
  get storage() { return typeof this._storage === 'function' ? this._storage() : this._storage; }
  all() { try { return JSON.parse(this.storage.getItem(this.key) || '{}') || {}; } catch (e) { return {}; } }
  get(profileId) {
    const l = this.all()[profileId] || {};
    const stored = Array.isArray(l.items) ? l.items : Array.isArray(l.simple) ? l.simple : null;
    const on = new Set(stored ? stored.filter((x) => x && x.on).map((x) => (x.id === 'panel:profile' ? 'panel:graph' : x.id)) : DEFAULTS.on);
    if (stored) for (const id of ADDED) if (!stored.some((x) => x && x.id === id)) on.add(id);
    return {
      items: ALL_ITEMS.map((id) => ({ id, on: on.has(id) })),
      lines: { ...DEFAULTS.lines, ...(l.lines || {}) },
      zoom: ZOOMS.some((z) => z.id === l.zoom) ? l.zoom : DEFAULTS.zoom
    };
  }
  set(profileId, layout) {
    const all = this.all();
    all[profileId] = { items: layout.items, lines: layout.lines, zoom: layout.zoom };
    try { this.storage.setItem(this.key, JSON.stringify(all)); } catch (e) { /* storage full: the layout still applies now */ }
  }
  reset(profileId) { const all = this.all(); delete all[profileId]; try { this.storage.setItem(this.key, JSON.stringify(all)); } catch (e) { /* ignore */ } return this.get(profileId); }
}

/**
 * The stretch of ride time the graph shows: everything, or `zoomSecs` that follow the ride, with three quarters
 * behind `now` and a quarter ahead (the next target is in view before it arrives).
 */
export function graphWindow(zoomSecs, now, total) {
  total = Math.max(Number(total) || 0, Number(now) || 0, 1);
  if (!zoomSecs || zoomSecs >= total) return [0, total];
  const a = Math.max(0, Math.min(now - zoomSecs * 0.75, total - zoomSecs));
  return [a, a + zoomSecs];
}

/** Targets already ridden, from the samples (each records the target of its second): [{ t0, t1, watts }]. */
export function pastSegments(samples) {
  const out = [];
  let cur = null;
  (samples || []).forEach((s, k) => {
    const t = Number(s.time) || k + 1, watts = Math.round(Number(s.target) || 0);
    if (cur && cur.watts === watts && t - cur.t1 <= 1.5) { cur.t1 = t; return; }
    cur = watts > 0 ? { t0: t - 1, t1: t, watts } : null;
    if (cur) out.push(cur);
  });
  return out;
}

/** Targets still to come from `now`: the rest of the current step, then the steps after it. */
export function futureSegments({ intervals = [], index = 0, remaining = 0, now = 0, ftp = 0, bias = 1 }) {
  const out = [];
  let t = Number(now) || 0;
  for (let k = Math.max(0, index); k < intervals.length; k++) {
    const iv = intervals[k], d = k === index ? Math.max(0, Number(remaining) || 0) : Number(iv.duration) || 0;
    if (d > 0) out.push({ t0: t, t1: t + d, watts: Math.round(ftp * (Number(iv.pctFtp) || 0) / 100 * bias) });
    t += d;
  }
  return out;
}

export class RideView {
  constructor({ shell, win = window, storage = () => win.localStorage }) {
    this.shell = shell; this.win = win; this.doc = win.document;
    this.layouts = new RideLayouts(storage);
    this.timer = null;
    this.build();
    shell.registerPage('ride/live', {
      el: this.simple, fullscreen: true, parent: 'ride',
      mount: () => this.mount(),
      unmount: () => this.stop(),
      onBack: () => this.onBack()
    });
    this.summary = this.doc.createElement('div');
    this.summary.className = 'av-summary';
    shell.registerPage('ride/summary/:rideId', {
      el: this.summary, fullscreen: true, parent: 'ride',
      mount: (el, { rideId }) => this.mountSummary(rideId)
    });
  }

  get app() { return this.shell.getApp(); }
  $(id) { return this.doc.getElementById(id); }
  text(id) { const n = this.$(id); return n ? n.textContent.trim() : ''; }
  layout() { const app = this.app; return this.layouts.get((app && app.activeProfileId) || 'default'); }
  saveLayout(l) { const app = this.app; this.layouts.set((app && app.activeProfileId) || 'default', l); }

  // ------------------------------------------------------------------------------------------ ride screen --

  build() {
    const el = this.simple = this.doc.createElement('div');
    el.className = 'av-ride';
    el.id = 'avRide';
    el.innerHTML = `
      <div class="av-ride-top">
        <span class="chip av-ride-step" id="avRideStep">Ready</span>
        <button type="button" class="icon-btn av-icon-btn av-labelled-action" id="avRideMetrics" aria-label="Choose the metrics on this screen">${icon('i-grid')}<span>Metrics</span></button>
        <button type="button" class="icon-btn av-icon-btn av-labelled-action" id="avRideControls" aria-label="Controls and settings">${icon('i-gear')}<span>Controls</span></button>
      </div>
      <span class="av-simulation" id="avRideSimulation" hidden>Simulation · no measured power</span>
      <div class="av-ride-time">
        <span class="num" id="avRideClock" aria-label="Elapsed">00:00</span>
        <div class="av-ride-progress" aria-hidden="true"><i id="avRideProgress"></i></div>
        <span class="num" id="avRideRemain" aria-label="Workout time left"></span>
      </div>
      <div class="av-ride-banner" id="avRideBanner" hidden role="status"></div>
      <div class="av-ride-grid" id="avRideGrid">
        <div class="av-ride-hero">
          <div class="av-power-sun">
            <button type="button" class="av-power-view" id="avPowerView" aria-label="Power averaging. Tap to change.">3 s avg</button>
            <b class="av-ride-power num" id="avRidePower" role="button" tabindex="0">--</b>
            <small class="av-ride-unit" id="avRideUnit">W</small>
          </div>
          <small class="av-ride-target"><span id="avRideTarget"></span><span class="av-ride-erg" id="avRideErg" hidden></span> <span class="av-ride-dev" id="avRideDev"></span></small>
          <div class="av-devbar" id="avDevBar" aria-hidden="true"><i class="av-devbar-ok"></i><i class="av-devbar-mark" id="avDevMark"></i></div>
          <div class="av-hrz" id="avHrZones" hidden aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>
          <span class="av-ride-countdown num" id="avRideCountdown">0:00</span>
          <small class="av-ride-left">Interval left</small>
        </div>
        <div class="av-ride-graph" data-av-item="panel:graph">
          <button type="button" class="av-graph-view" id="avGraphZoom">
            <canvas id="avRideGraph" aria-hidden="true"></canvas>
            <canvas class="av-graph-rider" id="avRideFigure" width="150" height="130" aria-hidden="true"></canvas>
            <span class="av-legend" aria-hidden="true"><span data-legend="power"><i class="lg-power"></i>Power</span><span data-legend="hr"><i class="lg-hr"></i>HR</span><span data-legend="cadence"><i class="lg-cad"></i>Cadence</span></span>
            <span class="av-zoom-lbl" id="avGraphZoomLabel" aria-hidden="true"></span>
          </button>
        </div>
        <div class="av-ride-next" data-av-item="panel:next"><span class="av-ride-next-dot"></span><div><b id="avRideNext">--</b><small id="avRideNextSub"></small></div></div>
        <div class="av-ride-coach" data-av-item="panel:coach"><b>Coach</b> <span id="avRideCoach"></span></div>
        ${Object.entries(TILES).map(([id, t]) => `<div class="av-tile" data-av-item="tile:${id}" data-tile="${id}"><span class="av-tile-lbl">${esc(t.label)}</span><span class="av-tile-val num"></span><span class="av-tile-sub"></span></div>`).join('')}
        <div class="av-quick" data-av-item="ctl:intensity" role="group" aria-label="Workout intensity">
          <button type="button" class="btn" data-av-quick="btnBiasMinus5" aria-label="Intensity down 5%">−5%</button>
          <span><small>Intensity</small><b class="num" id="avQuickBias">100%</b></span>
          <button type="button" class="btn" data-av-quick="btnBiasPlus5" aria-label="Intensity up 5%">+5%</button>
        </div>
        <div class="av-quick" data-av-item="ctl:length" role="group" aria-label="Interval length">
          <button type="button" class="btn" data-av-quick="btnShortenInterval" aria-label="Shorten this interval by 30 seconds">−30 s</button>
          <span><small>This interval</small><b class="num" id="avQuickLen">0:00</b></span>
          <button type="button" class="btn" data-av-quick="btnExtendInterval" aria-label="Extend this interval by 30 seconds">+30 s</button>
        </div>
      </div>
      <div class="av-ride-ctrl">
        <button type="button" class="btn btn-stop" id="avRideEnd">End ride</button>
        <button type="button" class="btn btn-pause" id="avRidePause">${icon('i-pause')}<span>Pause</span></button>
        <button type="button" class="btn" id="avRideSkip">${icon('i-skip')}<span>Next interval</span></button>
      </div>`;
    el.querySelector('#avRideMetrics').addEventListener('click', () => this.openMetrics());
    el.querySelector('#avRideControls').addEventListener('click', () => this.openControls());
    el.querySelector('#avRideEnd').addEventListener('click', () => this.confirmEnd());
    el.querySelector('#avRidePause').addEventListener('click', () => { this.$('btnPlayPause')?.click(); this.update(); });
    el.querySelector('#avRideSkip').addEventListener('click', () => this.skip());
    // A tap on the power number (or its label) steps the averaging: now > 3 s > 5 s > 10 s.
    const stepPower = () => { const app = this.app; if (app && app.cyclePowerView && !this.hrOnly(app)) { app.cyclePowerView(); this.update(); } };
    el.querySelector('#avRidePower').addEventListener('click', stepPower);
    el.querySelector('#avRidePower').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); stepPower(); } });
    el.querySelector('#avPowerView').addEventListener('click', stepPower);
    // Intensity and interval length on the screen: each button presses the app's own control.
    for (const b of el.querySelectorAll('[data-av-quick]')) b.addEventListener('click', () => { this.$(b.dataset.avQuick)?.click(); this.update(); });
    // A tap on the graph only steps its zoom (All > 10 min > 3 min > 1 min > All); it never moves the workout.
    el.querySelector('#avGraphZoom').addEventListener('click', () => {
      const l = this.layout();
      l.zoom = ZOOMS[(ZOOMS.findIndex((z) => z.id === l.zoom) + 1) % ZOOMS.length].id;
      this.saveLayout(l);
      this.applyLayout();
    });
  }

  /** Next interval takes two taps: the first arms the button for 3 s ("Tap again to skip"), the second skips. */
  skip() {
    if (this._skipArmed) { this.disarmSkip(); this.$('btnSkipInterval')?.click(); this.update(); return; }
    const b = this.$('avRideSkip');
    b.classList.add('av-armed');
    b.querySelector('span').textContent = 'Tap again to skip';
    this._skipArmed = this.win.setTimeout(() => this.disarmSkip(), 3000);
  }

  disarmSkip() {
    if (!this._skipArmed) return;
    this.win.clearTimeout(this._skipArmed);
    this._skipArmed = null;
    const b = this.$('avRideSkip');
    b.classList.remove('av-armed');
    b.querySelector('span').textContent = 'Next interval';
  }

  mount() { this.applyLayout(); this.start(); }

  /** Shows the rider's items, sizes the screen for how many tiles are on, and marks the zoom. */
  applyLayout() {
    const l = this.layout();
    const app = this.app;
    const shown = (it) => { const t = it.id.startsWith('tile:') && TILES[it.id.slice(5)]; return it.on && !(t && t.only && !t.only(app)); };
    for (const it of l.items) {
      const n = this.simple.querySelector(`[data-av-item="${it.id}"]`);
      if (n) n.hidden = !shown(it);
    }
    this._hasGear = TILES.gear.only(app);
    const tiles = l.items.filter((it) => shown(it) && it.id.startsWith('tile:')).length;
    this.simple.dataset.tiles = String(tiles);
    this.simple.dataset.cols = tiles === 3 || tiles > 4 ? '3' : '2';
    // A row of on-screen controls takes the room of three tiles, so the screen tightens up and still fits.
    const quick = l.items.filter((it) => it.on && it.id.startsWith('ctl:')).length;
    this.simple.dataset.quick = String(quick);
    const load = tiles + 3 * quick;
    this.simple.dataset.density = load > 6 ? 'packed' : load > 3 ? 'dense' : 'roomy';
    const zoom = ZOOMS.find((z) => z.id === l.zoom) || ZOOMS[0];
    const zb = this.$('avGraphZoom');
    if (zb) {
      zb.dataset.zoom = zoom.id;
      zb.setAttribute('aria-label', `Live graph of power, heart rate and cadence over the workout's targets, showing ${zoom.secs ? 'the last ' + zoom.label : 'the whole ride'}. Tap to change the zoom.`);
      this.setText('avGraphZoomLabel', `${zoom.secs ? zoom.label : 'Whole ride'} · tap to zoom`);
    }
    for (const n of this.simple.querySelectorAll('.av-legend [data-legend]')) n.hidden = !l.lines[n.dataset.legend];
    this._layout = l;
    this._graphKey = '';
    this.update();
  }

  /**
   * Everything on one screen, whatever the phone, its system bars, the text size and the metrics chosen: the sun, the
   * clock and the graph step down until the page fits (apex-scene.css, data-fit). With more than fits it scrolls.
   */
  fit() {
    const el = this.simple, { innerWidth: w, innerHeight: h } = this.win;
    const key = [w, h, el.dataset.density, el.dataset.quick, el.className, el.querySelectorAll('[hidden]').length, this.$('avRideBanner')?.textContent.length].join('|');
    if (key === this._fit || !el.offsetHeight) return;
    this._fit = key;
    for (const step of ['0', '1', '2', '3', '4', '5']) {
      el.dataset.fit = step;
      if (el.offsetHeight <= h + 1) return;
    }
    el.dataset.fit = '3';
  }

  start() { this.stop(); this._fit = ''; this.update(); this.timer = this.win.setInterval(() => this.update(), 250); this.pedal(); }
  stop() { if (this.timer) this.win.clearInterval(this.timer); this.timer = null; this.win.cancelAnimationFrame(this._pedal); }

  /** The small rider on the live graph turns the cranks at the rider's own cadence (about 24 pictures a second). */
  pedal() {
    const { win } = this, still = win.matchMedia && win.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let last = 0, phase = 1, drawn = '';
    const tick = (now) => {
      this._pedal = win.requestAnimationFrame(tick);
      if (now - last < 41) return;
      const app = this.app, cv = this.$('avRideFigure'), rpm = app && app.isPlaying && !still ? Number(this.text('valCadence')) || 0 : 0;
      phase += Math.min(200, rpm) / 60 * 6.283 * Math.min(.2, (now - last) / 1000);
      last = now;
      const zone = win.getComputedStyle(this.simple).getPropertyValue('--zone-b').trim(), key = `${phase.toFixed(2)}|${zone}`;
      if (!cv || cv.hidden || key === drawn) return;
      drawn = key;
      const c = cv.getContext('2d');
      c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, cv.width, cv.height); c.setTransform(3, 0, 0, 3, 0, 0);
      drawRider(c, { x: 25, y: 41, phase, dark: '#ffffff', kit: zone || '#8ff0ff' });
    };
    this._pedal = win.requestAnimationFrame(tick);
  }

  /** Reads the app's outputs into the screen. */
  update() {
    const app = this.app;
    if (!app || !app.currentWorkout) return;
    const ivs = app.currentWorkout.intervals || [], i = app.intervalIndex || 0, iv = ivs[i];
    const route = this.shell.current && this.shell.current.route;
    const M = this.win.VeloMetrics;
    const target = app.getCurrentTargetWatts ? app.getCurrentTargetWatts() : 0;
    const free = app.currentWorkout.id === 'free_ride';
    const running = !!app.isPlaying, started = app.totalElapsedSeconds > 0;
    const fresh = app.devicePowerFresh ? app.devicePowerFresh() : {};
    const simulation = this.$('avRideSimulation');
    if (simulation) simulation.hidden = !app.simulator?.enabled || !!fresh.pedals || !!fresh.trainer;
    const finished = app.isWorkoutCompleted || i >= ivs.length;
    const remaining = Number(app.intervalSecondsRemaining) || 0;
    // Pause / Resume / Start, as the app's own button says.
    const label = running ? 'Pause' : finished ? 'Restart' : started ? 'Resume' : 'Start';
    const pause = this.$('avRidePause');
    if (pause && pause.dataset.label !== label) {
      pause.dataset.label = label;
      pause.className = running ? 'btn btn-pause' : 'btn btn-start';
      pause.innerHTML = `${icon(running ? 'i-pause' : 'i-play')}<span>${label}</span>`;
    }
    const step = this.$('avRideStep');
    if (!step) return;
    const z = iv && M ? M.zoneForPct(iv.pctFtp * (app.ergBiasMultiplier || 1)) : null;
    const ramp = app.rampTestConfig && app.rampTestConfig();
    this.setText('avRideStep', !iv ? 'Finished' : !running && started ? 'Paused' : free ? 'Free ride' : `${iv.name} · ${ramp ? `step ${i + 1}` : `${i + 1}/${ivs.length}`}`);
    this.setText('avRideClock', this.text('hudTotalElapsed'));
    const left = ivs.slice(i + 1).reduce((a, x) => a + (Number(x.duration) || 0), 0) + (iv ? remaining : 0);
    const elapsed = Number(app.totalElapsedSeconds) || 0;
    this.setText('avRideRemain', free || ramp || !iv ? '' : `−${mmss(left)}`);
    const bar = this.$('avRideProgress');
    if (bar) bar.style.width = `${free || ramp ? 0 : Math.max(0, Math.min(100, elapsed / Math.max(1, elapsed + left) * 100))}%`;
    // A visual pulse when the step changes (the app plays its own audio cues).
    if (this._lastStep != null && this._lastStep !== i) this.disarmSkip();
    if (running && this._lastStep != null && this._lastStep !== i) this.flash();
    this._lastStep = i;
    if (route !== 'ride/live') { this.updateBanner(app); return; }
    // Hero: power against target, deviation, step countdown (pulses in the last 3 s before a step change).
    const power = Number(this.text('valInstantPower')) || 0;
    const hrOnly = this.hrOnly(app);
    this.simple.classList.toggle('av-hr-only', hrOnly);
    const hrz = this.$('avHrZones');
    hrz.hidden = !hrOnly;
    if (hrOnly) {
      // No power source (mock-up d): heart rate is the hero, with its zone.
      const hr = Number(this.text('valHeartRate')) || 0;
      const zh = M && M.hrZone ? M.hrZone(hr, (app.activeProfile && app.activeProfile.maxHr) || 0) : { idx: 0, label: '--', pct: 0 };
      this.setText('avRideTarget', 'Heart rate');
      this.$('avRideErg').hidden = true;
      this.setText('avRidePower', hr ? String(hr) : '--');
      this.setText('avRideUnit', `bpm${zh.idx ? ` · ${zh.label} · ${zh.pct} % of max` : ''}`);
      this.$('avRideUnit').dataset.short = 'bpm';
      [...hrz.children].forEach((n, k) => n.classList.toggle('on', k + 1 === zh.idx));
    } else {
      this.setText('avRideTarget', free ? 'Free ride · no target' : target ? `Target ${target} W${iv ? ` · ${Math.round(iv.pctFtp * (app.ergBiasMultiplier || 1))}% FTP` : ''}` : '');
      const note = ergNote(app, free), erg = this.$('avRideErg');
      erg.hidden = !note;
      if (note) { this.setText2(erg, note.text); if (erg.dataset.state !== note.state) erg.dataset.state = note.state; }
      this.setText('avRidePower', started || running ? String(power) : '--');
      this.setText('avRideUnit', `W${z && !free ? ' · ' + z.name : ''}`);
      const unit = this.$('avRideUnit'), short = `W${z && !free ? ' · ' + z.short : ''}`;
      if (unit && unit.dataset.short !== short) unit.dataset.short = short; // what a small sun has room for
    }
    // The harder the effort, the further the sun reaches: 0 at rest, 1 at 130 % of FTP.
    const effort = hrOnly ? .5 : started || running ? Math.max(0, Math.min(1, power / (((app.activeProfile && app.activeProfile.ftp) || 200) * 1.3))) : .2;
    this.simple.style.setProperty('--effort', effort.toFixed(2));
    const view = POWER_VIEWS.find(([sec]) => sec === app.smoothingWindow) || POWER_VIEWS[1];
    const pv = this.$('avPowerView');
    pv.hidden = hrOnly;
    this.setText('avPowerView', view[0] === 1 ? 'Now' : `${view[1]} avg`);
    pv.setAttribute('aria-label', `Power shown: ${view[0] === 1 ? 'now' : view[1] + ' average'}. Tap to change.`);
    this.setText('avQuickBias', this.text('biasValueDisplay'));
    this.setText('avQuickLen', this.text('hudIntervalCountdown'));
    // Deviation from target: a chip (+12 W / on target) and a bar with the ±5 % band (TrainerRoad-style).
    const dev = this.$('avRideDev');
    const diff = power - target;
    const band = target ? Math.max(5, target * 0.05) : 0;
    const showDev = !free && !hrOnly && target && running;
    dev.textContent = showDev ? (Math.abs(diff) <= band ? 'on target' : `${diff > 0 ? '+' : '−'}${Math.abs(diff)} W`) : '';
    dev.dataset.dev = !showDev ? '' : diff > band ? 'over' : diff < -band ? 'under' : 'on';
    const devBar = this.$('avDevBar');
    devBar.hidden = !showDev;
    if (showDev) {
      this.$('avDevMark').style.left = `${50 + Math.max(-1, Math.min(1, diff / (target * 0.2))) * 50}%`;
      devBar.dataset.dev = dev.dataset.dev;
    }
    this.setText('avRideCountdown', this.text('hudIntervalCountdown'));
    const hero = this.simple.querySelector('.av-ride-hero');
    hero.classList.toggle('av-pulse', running && remaining > 0 && remaining <= 3 && i < ivs.length - 1);
    hero.dataset.state = !running && started ? 'paused' : running ? 'running' : 'ready';
    // Next step.
    const nx = ivs[i + 1];
    const F = (app.activeProfile && app.activeProfile.ftp) || 0;
    this.setText('avRideNext', nx ? `Next · ${nx.name} ${app.fmtTime(nx.duration)}` : ramp ? 'Next · another ramp step' : 'Last step · bring it home');
    this.setText('avRideNextSub', nx ? `${Math.round(F * nx.pctFtp / 100 * (app.ergBiasMultiplier || 1))} W · ${nx.pctFtp}% FTP` : '');
    this.setText('avRideCoach', this.text('valBiomechFeedback'));
    if (TILES.gear.only(app) !== this._hasGear) this.applyLayout(); // the bike's first gear, or the bike went away
    for (const n of this.simple.querySelectorAll('.av-tile:not([hidden])')) this.fillTile(n);
    for (const n of this.doc.querySelectorAll('#avMetricsSheet [data-tile]')) this.setText2(n.querySelector('.av-mchip-val'), this.tileValue(n.dataset.tile).text);
    this.drawGraph(app, { ivs, i, remaining, elapsed, free, ftp: F });
    this.updateBanner(app);
    this.fit();
  }

  /** Redraws the live graph when the ride, its size, the zoom or the lines changed (about once a second). */
  drawGraph(app, { ivs, i, remaining, elapsed, free, ftp }) {
    const g = this.$('avRideGraph');
    const l = this._layout || this.layout();
    if (!g || !g.clientWidth || g.closest('[hidden]')) return;
    const samples = app.recordedSamples || [], bias = app.ergBiasMultiplier || 1;
    const key = [samples.length, g.clientWidth, g.clientHeight, l.zoom, i, remaining, elapsed, bias, ftp, l.lines.power, l.lines.target, l.lines.hr, l.lines.cadence].join('|');
    if (key === this._graphKey) return;
    this._graphKey = key;
    const at = drawRideGraph(g, {
      samples, now: elapsed, ftp, lines: l.lines,
      future: free ? [] : futureSegments({ intervals: ivs, index: i, remaining, now: elapsed, ftp, bias }),
      zoomSecs: (ZOOMS.find((z) => z.id === l.zoom) || ZOOMS[0]).secs,
      maxHr: (app.activeProfile && app.activeProfile.maxHr) || 190,
      zoneFor: this.win.VeloMetrics && ((p) => this.win.VeloMetrics.zoneForPct(p))
    });
    const rider = this.$('avRideFigure');
    if (rider && at) rider.style.transform = `translate(${(Math.max(20, Math.min(g.clientWidth - 22, at.x)) - 25).toFixed(1)}px, ${(at.y - 41).toFixed(1)}px)`;
  }

  /** True when no power source sends watts (no fresh pedal or trainer reading, simulator off) but heart rate does. */
  hrOnly(app) {
    if (!(app.totalElapsedSeconds > 0) || (app.simulator && app.simulator.enabled)) return false;
    const fresh = app.devicePowerFresh ? app.devicePowerFresh() : { pedals: true };
    return !fresh.pedals && !fresh.trainer && (Number(this.text('valHeartRate')) || 0) > 0;
  }

  /** Live heart-rate drift so far (js/velo-insight.js): 20 steady minutes after the warm-up, or matching efforts of an interval ride. */
  hrDrift() {
    const app = this.app, I = this.win.VeloInsight;
    if (!app || !I || !Array.isArray(app.recordedSamples)) return '--';
    const now = Math.floor(Date.now() / 5000);
    if (this._driftAt === now) return this._drift;
    this._driftAt = now;
    const d = I.hrDrift(app.recordedSamples);
    this._drift = d.status === 'ok' ? `${d.pct > 0 ? '+' : ''}${Number(d.pct).toFixed(1)}%` : d.status === 'no-hr' ? 'no HR' : d.status === 'too-short' ? 'after 20 min' : 'not steady';
    return this._drift;
  }

  flash() {
    const n = this.simple;
    n.classList.remove('av-flash');
    void n.offsetWidth; // restart the animation
    n.classList.add('av-flash');
  }

  /** A tile's value now: { value, unit, sub, text } (text is "62 bpm" for the Metrics sheet). */
  tileValue(id) {
    const t = TILES[id];
    if (!t) return { value: '--', unit: '', sub: '', text: '--' };
    const value = (t.fn ? t.fn(this) : Array.isArray(t.src) ? t.src.map((s) => this.text(s)).join(' / ') : this.text(t.src)) || '--';
    return { value, unit: t.unit || '', sub: t.sub ? this.text(t.sub) : '', text: `${value}${t.unit && value !== '--' ? ' ' + t.unit : ''}` };
  }

  fillTile(n) {
    const v = this.tileValue(n.dataset.tile);
    const html = `${digits(v.value)}${v.unit ? ` <small>${v.unit}</small>` : ''}`;
    const val = n.querySelector('.av-tile-val');
    if (val.dataset.html !== html) { val.dataset.html = html; val.innerHTML = html; }
    this.setText2(n.querySelector('.av-tile-sub'), v.sub);
  }

  setText(id, v) { this.setText2(this.$(id), v); }
  setText2(n, v) {
    if (!n || n.textContent === v) return;
    if (n.classList.contains('num')) n.innerHTML = digits(v); else n.textContent = v;
  }

  /** A device dropping out shows as a banner (mock-up g), with the app's own retry text. */
  updateBanner(app) {
    const banner = this.$('avRideBanner');
    if (!banner || !app.ble || !app.ble.getDiagnostics) return;
    const names = { trainer: 'Trainer', pedals: 'Power meter', hr: 'Heart-rate strap' };
    const lost = Object.keys(names).find((k) => { const d = app.ble.getDiagnostics(k); return d && ['reconnecting', 'failed'].includes(d.state); });
    const hrOnly = !lost && this.shell.current && this.shell.current.route === 'ride/live' && this.hrOnly(app);
    banner.hidden = !lost && !hrOnly;
    const key = lost ? `lost:${lost}:${this.text(`deviceError-${lost}`)}:${app.ble.isConnected && app.ble.isConnected('trainer')}:${app.powerSourcePreference}:${!!app.isPlaying}` : hrOnly ? 'hr-only' : '';
    if (banner.dataset.key === key) return;
    banner.dataset.key = key;
    banner.dataset.kind = lost ? 'lost' : hrOnly ? 'info' : '';
    if (lost) {
      // Pedals gone but the trainer still measures power (mock-up g): carry on with the trainer's power.
      const canSwitch = lost === 'pedals' && app.ble.isConnected && app.ble.isConnected('trainer') && app.powerSourcePreference !== 'trainer' && app.setDeviceSource;
      const paused = !app.isPlaying && app.totalElapsedSeconds > 0 && !app.isWorkoutCompleted;
      banner.innerHTML = `<b>${names[lost]} lost</b><span>${esc(this.text(`deviceError-${lost}`) || 'Reconnecting…')}</span>${canSwitch ? `<button type="button" class="btn av-big" id="avUseTrainerPower">${paused ? 'Use trainer power and resume' : 'Use trainer power instead'}</button>` : ''}`;
      const b = banner.querySelector('#avUseTrainerPower');
      if (b) b.addEventListener('click', () => {
        app.setDeviceSource('power', 'trainer');
        if (!app.isPlaying && app.totalElapsedSeconds > 0 && !app.isWorkoutCompleted) this.$('btnPlayPause')?.click();
        banner.dataset.key = '';
        this.update();
      });
    } else if (hrOnly) {
      banner.innerHTML = '<button type="button" class="av-banner-btn" id="avNoPowerBanner"><span>No power source. Connect pedals or a trainer for watts.</span></button>';
      banner.querySelector('button').addEventListener('click', () => this.today && this.today.openDevices());
    } else banner.innerHTML = '';
  }

  /** End stays away from Pause and asks first, so a stray tap never ends a ride. */
  confirmEnd() {
    const app = this.app;
    if (!app) return;
    if (!(app.totalElapsedSeconds > 0)) { this.shell.go('ride'); return; }
    const box = this.doc.createElement('div');
    box.className = 'av-confirm';
    box.innerHTML = `<p>End this ride and save it?</p>
      <button type="button" class="btn btn-stop av-big" id="avEndConfirm">End and save ride</button>
      <button type="button" class="btn av-big" id="avEndCancel">Keep riding</button>`;
    box.querySelector('#avEndConfirm').addEventListener('click', () => { this.shell.closeSheet(); app.finishWorkout(); });
    box.querySelector('#avEndCancel').addEventListener('click', () => this.shell.closeSheet());
    this.shell.openSheet(box, { title: 'End this ride?' });
  }

  /** Android back on the ride screen: during a ride it asks before ending; otherwise back to Today. */
  onBack() {
    const app = this.app;
    if (app && (app.isPlaying || app.totalElapsedSeconds > 0) && !app.isWorkoutCompleted) { this.confirmEnd(); return true; }
    return false;
  }

  // -------------------------------------------------------------------------------------------- metrics --

  /**
   * The Metrics sheet: one switch per panel, graph line and tile, each with its live value. A tap shows or hides
   * it on the ride screen at once and saves the choice for this rider; the sheet stays open for the next one.
   */
  openMetrics() {
    const box = this.doc.createElement('div');
    box.className = 'av-metrics';
    box.id = 'avMetricsSheet';
    const chip = (attrs, label, on, value = null) => `<button type="button" class="av-mchip" role="switch" aria-checked="${!!on}" ${attrs}><span class="av-mchip-lbl">${esc(label)}</span>${value == null ? '' : `<span class="av-mchip-val num">${esc(value)}</span>`}</button>`;
    const render = () => {
      const l = this.layout();
      const on = (id) => l.items.some((x) => x.id === id && x.on);
      box.innerHTML = `<p class="av-note">Tap to show or hide. Saved for ${esc(this.text('hudRiderProfileName') || 'this rider')}.</p>
        <div class="av-label">On the screen</div>
        <div class="av-mgrid">${Object.entries(PANELS).map(([k, label]) => chip(`data-item="panel:${k}"`, label, on('panel:' + k))).join('')}</div>
        <div class="av-label">Controls on the screen</div>
        <div class="av-mgrid">${Object.entries(QUICK).map(([k, label]) => chip(`data-item="ctl:${k}"`, label, on('ctl:' + k))).join('')}</div>
        <div class="av-label">Graph lines</div>
        <div class="av-mgrid">${Object.entries(LINES).map(([k, label]) => chip(`data-line="${k}"`, label, l.lines[k])).join('')}</div>
        ${TILE_GROUPS.map(([title, ids]) => `<div class="av-label">${esc(title)}</div>
        <div class="av-mgrid">${ids.map((k) => chip(`data-item="tile:${k}" data-tile="${k}"`, TILES[k].label, on('tile:' + k), this.tileValue(k).text)).join('')}</div>`).join('')}
        <button type="button" class="btn btn-ghost av-big" id="avMetricsReset">Restore the default screen</button>`;
    };
    box.addEventListener('click', (e) => {
      const t = e.target.closest('button');
      if (!t) return;
      const l = this.layout();
      if (t.id === 'avMetricsReset') { this.layouts.reset((this.app && this.app.activeProfileId) || 'default'); render(); this.applyLayout(); return; }
      if (t.dataset.line) l.lines[t.dataset.line] = !l.lines[t.dataset.line];
      else if (t.dataset.item) { const it = l.items.find((x) => x.id === t.dataset.item); if (!it) return; it.on = !it.on; }
      else return;
      this.saveLayout(l);
      t.setAttribute('aria-checked', String(t.getAttribute('aria-checked') !== 'true'));
      this.applyLayout();
    });
    render();
    this.shell.openSheet(box, { title: 'Metrics on screen' });
  }

  // ------------------------------------------------------------------------------------------- controls --

  /** Every ride control in one sheet: each row presses the app's own control. */
  openControls() {
    const app = this.app;
    if (!app) return;
    const box = this.doc.createElement('div');
    box.className = 'av-controls';
    box.id = 'avControlsSheet';
    const S = this.shell;
    const sw = (id, on, onToggle) => {
      const b = this.doc.createElement('button');
      b.type = 'button'; b.className = 'av-switch'; b.id = id;
      b.setAttribute('role', 'switch'); b.setAttribute('aria-checked', String(!!on));
      b.setAttribute('aria-label', ({ avErgSwitch: 'ERG mode', avAudioSwitch: 'Audio cues', avSimSwitch: 'Simulator' })[id] || id);
      b.addEventListener('click', (e) => { e.stopPropagation(); onToggle(); b.setAttribute('aria-checked', String(b.getAttribute('aria-checked') !== 'true')); });
      return b;
    };
    const press = (id) => () => { this.$(id)?.click(); refresh(); };
    const group = (title) => { const d = this.doc.createElement('div'); d.className = 'card av-list'; if (title) box.insertAdjacentHTML('beforeend', `<div class="av-label">${esc(title)}</div>`); box.appendChild(d); return d; };
    const steps = (ids) => { const d = this.doc.createElement('span'); d.className = 'av-steps'; for (const [id, t] of ids) { const b = this.doc.createElement('button'); b.type = 'button'; b.className = 'btn'; b.dataset.avPress = id; b.textContent = t; b.addEventListener('click', (e) => { e.stopPropagation(); press(id)(); }); d.appendChild(b); } return d; };

    const onScreen = group('Show on the ride screen');
    const layout = this.layout();
    for (const [k, label] of Object.entries(QUICK)) {
      const id = 'ctl:' + k;
      const toggle = () => { const l = this.layout(); const it = l.items.find((x) => x.id === id); if (!it) return; it.on = !it.on; this.saveLayout(l); this.applyLayout(); };
      const s = sw(k === 'intensity' ? 'avQuickIntensitySwitch' : 'avQuickLengthSwitch', layout.items.some((x) => x.id === id && x.on), toggle);
      s.setAttribute('aria-label', `${label} buttons on the ride screen`);
      onScreen.appendChild(S.row({ icon: k === 'intensity' ? 'i-target' : 'i-skip', title: `${label.replace(' − / +', '')} buttons`, sub: k === 'intensity' ? '−5% and +5% under the metrics' : '−30 s and +30 s under the metrics', end: s }));
    }

    const ride = group('During this ride');
    const intensityRow = S.row({ icon: 'i-target', title: 'Workout intensity', sub: `Workout at ${this.text('biasValueDisplay')}`, end: steps([['btnBiasMinus5', '−5%'], ['btnBiasMinus1', '−1%'], ['btnBiasPlus1', '+1%'], ['btnBiasPlus5', '+5%']]) });
    intensityRow.id = 'avIntensityRow';
    ride.appendChild(intensityRow);
    ride.appendChild(S.row({ icon: 'i-reset', title: 'Reset intensity to 100%', onClick: press('btnBiasReset'), id: 'avBiasReset' }));
    ride.appendChild(S.row({ icon: 'i-bolt', title: 'ERG mode', sub: 'Trainer adjusts resistance to hold your target.', end: sw('avErgSwitch', app.ergModeEnabled, () => app.toggleErgMode()) }));
    ride.appendChild(S.row({ icon: 'i-skip', title: 'Interval length', sub: 'Shorten or extend this interval', end: steps([['btnShortenInterval', '−30 s'], ['btnExtendInterval', '+30 s']]) }));
    ride.appendChild(S.row({ icon: 'i-footsteps', title: this.text('btnStandText') || 'Stand 30s', sub: 'Eases ERG 5% for 30 s out of the saddle; tap again to end early', onClick: press('btnStand'), id: 'avStand' }));
    ride.appendChild(S.row({ icon: 'i-reset', title: 'Restart workout', sub: 'Return to the first interval', onClick: () => { if (this.win.confirm('Restart this workout from the first interval?')) press('btnResetWorkout')(); }, id: 'avResetWorkout' }));

    const show = group('Power and trainer feel');
    const views = this.doc.createElement('span');
    views.className = 'av-steps'; views.id = 'avPowerViews';
    for (const [sec, label] of POWER_VIEWS) {
      const b = this.doc.createElement('button');
      b.type = 'button'; b.className = 'btn'; b.dataset.sec = String(sec); b.textContent = label;
      b.setAttribute('aria-pressed', String(app.smoothingWindow === sec));
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        app.setSmoothingWindow(sec);
        for (const x of views.children) x.setAttribute('aria-pressed', String(x === b));
        this.update();
      });
      views.appendChild(b);
    }
    const smoothRow = S.row({ icon: 'i-activity', title: 'Power shown', sub: 'Or tap the number', end: views });
    smoothRow.id = 'avSmoothingRow';
    show.appendChild(smoothRow);
    const erg = this.doc.querySelector('.erg-response-control');
    if (erg) { const holder = this.doc.createElement('div'); holder.className = 'av-row av-row-sub'; show.appendChild(holder); this._ergHome = this._ergHome || erg.parentNode; this._ergNext = this._ergNext || erg.nextSibling; holder.appendChild(erg); }

    const more = group('Sound, devices and setup');
    const audio = this.$('btnToggleAudio');
    more.appendChild(S.row({ icon: 'i-volume', title: 'Audio cues', sub: 'Step changes, countdowns and the finish', end: sw('avAudioSwitch', app.audio ? !app.audio.muted : audio && audio.classList.contains('active'), () => audio && audio.click()) }));
    more.appendChild(S.row({ icon: 'i-bluetooth', title: 'Devices', sub: this.text('devicesSummary'), id: 'avControlsDevices', onClick: () => { S.closeSheet(); if (this.today) this.today.openDevices(); } }));
    more.appendChild(S.row({ icon: 'i-gear', title: 'Device details', sub: 'Calibrate, PowerMatch, power and cadence source, fan (KICKR HEADWIND)', id: 'avDeviceDetails', onClick: () => { S.closeSheet(); app.openHardwareLab(); } }));
    const sim = this.$('simToggleBtn');
    if (sim) more.appendChild(S.row({ icon: 'i-sparkles', title: 'Simulator', sub: 'Used only when no device sends power', end: sw('avSimSwitch', sim.classList.contains('active'), () => sim.click()) }));
    more.appendChild(S.row({ icon: 'i-user', title: 'Rider', sub: this.text('hudRiderProfileName'), id: 'avRider', onClick: () => { S.closeSheet(); app.openModal('profileManagerModal'); } }));

    const refresh = () => {
      const r = this.$('avIntensityRow');
      if (r) r.querySelector('small').textContent = `Workout at ${this.text('biasValueDisplay')}`;
      const st = this.$('avStand');
      if (st) st.querySelector('b').textContent = this.text('btnStandText') || 'Stand 30s';
      this.update();
    };
    const sheet = S.openSheet(box, { title: 'Controls', onClose: () => this.restoreMoved() });
    sheet.classList.add('av-controls-sheet');
  }

  /** Puts the ERG response control back in the cockpit. */
  restoreMoved() {
    const erg = this.doc.querySelector('.erg-response-control');
    if (erg && this._ergHome && erg.parentNode !== this._ergHome) this._ergHome.insertBefore(erg, this._ergNext && this._ergNext.parentNode === this._ergHome ? this._ergNext : null);
  }
}

/**
 * Draws a ride on a canvas: the power targets as zone-coloured blocks (ridden ones from the samples, coming ones
 * from `future`), the FTP line, then power, heart rate and cadence, and the current position. With `zoomSecs` it
 * shows that window following `now` (graphWindow), with a time grid. Pure drawing: no ride logic, no input.
 */
export function drawRideGraph(canvas, { samples = [], future = [], now = null, ftp = 0, maxHr = 190, lines = {}, zoneFor = null, zoomSecs = 0 }) {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  const dpr = (typeof devicePixelRatio === 'number' && devicePixelRatio) || 1;
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  const g = canvas.getContext('2d');
  g.scale(dpr, dpr);
  g.clearRect(0, 0, w, h);
  const T = (s, k) => Number(s.time) || k + 1;
  const last = samples.length ? T(samples[samples.length - 1], samples.length - 1) : 0;
  const at = now == null ? last : Number(now) || 0;
  const end = future.length ? future[future.length - 1].t1 : 0;
  const [a, b] = graphWindow(zoomSecs, at, Math.max(at, last, end, 60));
  const segs = lines.target === false ? [] : [...pastSegments(samples), ...future].filter((s) => s.t1 > a && s.t0 < b);
  // The samples in view, averaged down to about one point per pixel.
  const seen = [];
  samples.forEach((s, k) => { const t = T(s, k); if (t >= a - 1 && t <= b + 1) seen.push({ t, power: Number(s.power) || 0, hr: Number(s.hr) || 0, cad: Number(s.cadence) || 0 }); });
  const step = Math.max(1, Math.floor(seen.length / w));
  const pts = [];
  for (let k = 0; k < seen.length; k += step) {
    const chunk = seen.slice(k, k + step), n = chunk.length;
    const avg = (f) => chunk.reduce((x, s) => x + s[f], 0) / n;
    pts.push({ t: chunk[n - 1].t, power: avg('power'), hr: avg('hr'), cad: avg('cad') });
  }
  // Headroom above the highest target and power, so the lines stay clear of the legend at the top.
  const peak = Math.max(0, ...segs.map((s) => s.watts * 1.35), ...pts.map((p) => p.power * 1.2), zoomSecs ? 0 : ftp * 1.2);
  const top = Math.max(100, Math.ceil(peak / 50) * 50); // steps of 50 W, so a zoomed graph does not rescale every second
  const X = (t) => ((t - a) / (b - a)) * w, Y = (p) => h - (Math.max(0, p) / top) * h;
  if (zoomSecs && b - a <= zoomSecs) {
    // Time grid for a zoomed window, with the ride time at each line.
    const every = zoomSecs <= 60 ? 15 : zoomSecs <= 180 ? 60 : 120;
    g.font = '10px sans-serif'; g.textBaseline = 'bottom'; g.fillStyle = 'rgba(255,255,255,.5)'; g.strokeStyle = 'rgba(255,255,255,.08)'; g.lineWidth = 1;
    for (let t = Math.ceil(a / every) * every; t < b; t += every) {
      if (t <= a) continue;
      g.beginPath(); g.moveTo(X(t), 0); g.lineTo(X(t), h); g.stroke();
      g.fillText(mmss(t), X(t) + 3, h - 2);
    }
  }
  for (const s of segs) {
    const z = zoneFor && ftp ? zoneFor(s.watts / ftp * 100) : null;
    const x0 = X(Math.max(a, s.t0)), x1 = X(Math.min(b, s.t1)), y = Y(s.watts), color = (z && z.color) || '#7cc8ff', wide = Math.max(1, x1 - x0 - 1);
    const light = g.createLinearGradient(0, y, 0, h);
    light.addColorStop(0, color); light.addColorStop(1, 'rgba(0,0,0,0)');
    g.globalAlpha = s.t0 >= at ? 0.62 : 0.5; g.fillStyle = light; g.fillRect(x0, y, wide, h - y);
    g.globalAlpha = 1; g.fillStyle = color; g.fillRect(x0, y, wide, 2.5);
  }
  g.globalAlpha = 1;
  if (ftp && ftp < top) { g.setLineDash([3, 4]); g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 1; g.beginPath(); g.moveTo(0, Y(ftp)); g.lineTo(w, Y(ftp)); g.stroke(); g.setLineDash([]); }
  const zoneA = getComputedStyle(canvas).getPropertyValue('--zone-a').trim() || '#7cc8ff';
  if (lines.power !== false && pts.length > 1) {
    g.beginPath(); g.moveTo(X(pts[0].t), h);
    for (const p of pts) g.lineTo(X(p.t), Y(p.power));
    g.lineTo(X(pts[pts.length - 1].t), h); g.closePath();
    g.globalAlpha = 0.3; g.fillStyle = zoneA; g.fill(); g.globalAlpha = 1;
    g.beginPath(); pts.forEach((p, k) => (k ? g.lineTo : g.moveTo).call(g, X(p.t), Y(p.power)));
    g.strokeStyle = '#fff'; g.lineWidth = 1.8; g.stroke();
  }
  const line = (key, max, color) => {
    const good = pts.filter((p) => p[key] > 0);
    if (good.length < 2) return;
    g.beginPath(); good.forEach((p, k) => (k ? g.lineTo : g.moveTo).call(g, X(p.t), h - Math.min(1, p[key] / max) * h * 0.8));
    g.strokeStyle = color; g.lineWidth = 1.6; g.stroke();
  };
  if (lines.hr !== false) line('hr', Math.max(maxHr, 100), '#ff6b8a');
  if (lines.cadence !== false) line('cad', 160, '#7cc8ff');
  const here = segs.find((s) => s.t0 <= at && s.t1 > at) || segs[0], ground = here ? Y(here.watts) : Y(pts.length ? pts[pts.length - 1].power : 0);
  if (at > 0 && at >= a && at <= b) { g.strokeStyle = 'rgba(255,255,255,.55)'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(X(at), ground); g.lineTo(X(at), h); g.stroke(); }
  return { x: X(Math.max(a, Math.min(b, at))), y: Math.min(ground, h - 2) }; // where the rider is now
}

/** Figures in boxes of one width (the display font has narrow ones), so a live number does not shake. */
const digits = (v) => String(v).replace(/[&<>"]|\d/g, (ch) => (/\d/.test(ch) ? `<i>${ch}</i>` : esc(ch)));

/** The end-of-ride summary (mock-up h): the ride is already saved; name it, send it, review it or discard it. */
RideView.prototype.mountSummary = function (rideId) {
  const natural = !!(this._finished && this._finished.id === rideId && this._finished.natural);
  const app = this.app, el = this.summary;
  if (!app) { this.shell.whenApp(() => this.mountSummary(rideId)); return; }
  const ride = (app.completedWorkouts || []).find((r) => r.id === rideId);
  if (!ride) { el.innerHTML = '<div class="av-page-body"><p class="av-note">This ride is no longer in your history.</p><button type="button" class="btn av-big" id="avSummaryDone">Done</button></div>'; el.querySelector('#avSummaryDone').addEventListener('click', () => this.shell.go('ride')); return; }
  const planned = (app.currentWorkout && app.currentWorkout.title === ride.title ? app.currentWorkout.intervals : []).reduce((a, iv) => a + (Number(iv.duration) || 0), 0);
  const done = planned ? Math.min(100, Math.round((ride.duration || 0) / planned * 100)) : null;
  const when = new Date(ride.date);
  const kpi = (l, v) => `<div class="av-kpi"><span>${esc(l)}</span><b class="num">${esc(v == null || v === '' ? '--' : v)}</b></div>`;
  // Same rule as the app's own review dialog: a natural end, or a ride saved by the cockpit moments ago.
  const autosaved = natural || (ride.source === 'APEX VELO Cockpit' && ride.completedAt && Date.now() - ride.completedAt < 25000);
  el.innerHTML = `<header class="av-hero-text" data-av-hero="72"><span class="eyebrow" id="avSummaryEyebrow">${natural ? 'Workout completed &amp; autosaved' : 'Ride saved'}</span><b class="av-title" role="heading" aria-level="1">Nice ride!</b></header>
    <div class="av-page-body">
      <p class="av-note">${esc(ride.title || 'Ride')} · ${esc(when.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }))} ${esc(when.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }))}${done != null ? ` · completed ${done} %` : ''}</p>
      <div class="av-kpis">${kpi('Time', app.fmtTime(ride.duration || 0))}${kpi('NP', ride.np ? `${ride.np} W` : '')}${kpi('TSS', ride.tss != null ? Math.round(ride.tss) : '')}${kpi('Avg HR', ride.avgHr || '')}${kpi('kJ', ride.kj != null ? Math.round(ride.kj) : '')}${kpi('IF', ride.if || '')}</div>
      <div class="av-summary-insight" id="avSummaryInsight"></div>
      <div class="card av-summary-graph"><canvas id="avSummaryGraph" aria-label="This ride's power, heart rate and cadence"></canvas></div>
      <label class="av-field"><span>Name</span><input class="input-field" id="avSummaryName" maxlength="120"></label>
      <div class="card av-list" id="avSummarySync"></div>
      <button type="button" class="btn btn-start av-big" id="avSummaryDone">${icon('i-check')}Done</button>
      ${app.canShareCard && app.canShareCard(ride) ? `<button type="button" class="btn btn-share-card av-big" id="avSummaryShare">${icon('i-share')}Share card</button>` : ''}
      <button type="button" class="btn av-big" id="avSummaryAnalysis">${icon('i-activity')}Full analysis</button>
      <button type="button" class="btn btn-ghost av-big av-discard" id="avSummaryDiscard">Discard ride</button>
    </div>`;
  // The ramp-test result and the app's ride insight (FTP suggestion with Accept / Not now, medals, Pw:HR drift).
  const insight = el.querySelector('#avSummaryInsight');
  const renderInsight = () => {
    insight.innerHTML = `${ride.rampTest ? `<p class="av-ramp-result" id="avRampResult">${esc(ride.rampTest.message || 'Ramp test complete.')}</p>` : ''}${app.rideInsightHtml ? app.rideInsightHtml(ride) : ''}`;
  };
  renderInsight();
  if (app.bindInsightActions) app.bindInsightActions(insight);
  // After Accept or Not now the app updates FTP (or the dismissals); show the insight again without the suggestion.
  insight.addEventListener('click', (e) => { if (e.target.closest('[data-ftp]')) this.win.setTimeout(renderInsight, 0); });
  const name = el.querySelector('#avSummaryName');
  name.value = ride.title || '';
  name.addEventListener('change', () => {
    const v = name.value.trim();
    if (!v || v === ride.title) return;
    ride.title = v;
    if (app.saveHistory) app.saveHistory();
    if (app.renderHistoryTable) app.renderHistoryTable();
  });
  const sync = el.querySelector('#avSummarySync');
  const S = this.shell, N = this.win.ApexNative || {};
  let syncToken = 0;
  const renderSync = async () => {
    const token = ++syncToken;
    const st = ride.strava && ride.strava.state;
    const can = app.canSendToStrava ? app.canSendToStrava(ride) : false;
    const hasHc = !!(N.healthConnect && N.uploads);
    const [stravaConnected, hcRow, hcCanWrite] = await Promise.all([
      N.strava && N.strava.status
        ? N.strava.status().then((s) => !!(s && s.connected)).catch(() => !!(app.strava && app.strava.connected))
        : Promise.resolve(!!(app.strava && app.strava.connected)),
      hasHc ? N.uploads.state(ride.id, 'healthconnect').catch(() => null) : Promise.resolve(null),
      hasHc && N.healthConnect.canWrite ? N.healthConnect.canWrite().catch(() => false) : Promise.resolve(false)
    ]);
    if (token !== syncToken) return;
    const rows = [];
    const where = app.settingsLabel('strava', 'You > Connections');
    let end = null, stravaSub = '';
    if (st === 'sent' || st === 'duplicate') stravaSub = 'On Strava';
    else if (st === 'queued' || st === 'sending') stravaSub = 'Sending…';
    else if (!can) stravaSub = ride.source === 'Strava' ? 'Already from Strava' : 'Rides under 60 s cannot be uploaded to Strava';
    else if (!stravaConnected) {
      stravaSub = `Connect Strava in ${where} to send rides`;
      end = this.doc.createElement('button'); end.type = 'button'; end.className = 'btn btn-sm'; end.id = 'avConnectStrava'; end.textContent = 'Connect';
      end.addEventListener('click', () => S.go('you/connections/strava'));
    } else {
      stravaSub = st === 'failed' ? 'Not sent - tap Send to try again' : `Not sent (auto-upload is in ${where})`;
      end = this.doc.createElement('button'); end.type = 'button'; end.className = 'btn btn-sm'; end.id = 'avSendStrava'; end.textContent = 'Send';
      end.addEventListener('click', async () => { end.disabled = true; await app.sendRideToStrava(ride.id); renderSync(); });
    }
    rows.push(S.row({ icon: 'i-upload', title: 'Strava', sub: stravaSub, end }));
    if (hasHc) {
      let hcEnd = null, hcSub = 'Not saved';
      if (hcRow && hcRow.status === 'sent') hcSub = 'Saved as a cycling session';
      else if (!hcCanWrite) {
        hcSub = 'Enable saving rides in You > Connections > Health Connect';
        hcEnd = this.doc.createElement('button'); hcEnd.type = 'button'; hcEnd.className = 'btn btn-sm'; hcEnd.id = 'avSetupHc'; hcEnd.textContent = 'Set up';
        hcEnd.addEventListener('click', () => S.go('you/connections/healthconnect'));
      } else if (hcRow && hcRow.status === 'queued') {
        hcSub = 'Saving…';
      } else {
        hcSub = hcRow && hcRow.status === 'failed' ? 'Not saved - tap Save to try again' : 'Not saved';
        hcEnd = this.doc.createElement('button'); hcEnd.type = 'button'; hcEnd.className = 'btn btn-sm'; hcEnd.id = 'avSaveHc'; hcEnd.textContent = 'Save';
        hcEnd.addEventListener('click', async () => { hcEnd.disabled = true; await N.uploads.enqueue(ride, 'healthconnect', { retry: true }).then(() => N.uploads.run()).catch(() => {}); renderSync(); });
      }
      rows.push(S.row({ icon: 'i-heart', title: 'Health Connect', sub: hcSub, end: hcEnd }));
    }
    sync.innerHTML = '';
    for (const r of rows) sync.appendChild(r);
  };
  renderSync();
  el.querySelector('#avSummaryDone').addEventListener('click', () => this.shell.go('ride'));
  const shareBtn = el.querySelector('#avSummaryShare');
  if (shareBtn) shareBtn.addEventListener('click', () => app.openShareCard && app.openShareCard(ride));
  el.querySelector('#avSummaryAnalysis').addEventListener('click', () => this.shell.go('history/' + encodeURIComponent(ride.id)));
  el.querySelector('#avSummaryDiscard').addEventListener('click', async () => {
    const before = app.completedWorkouts.length;
    await app.deleteCompletedRide(ride.id); // asks first
    if (app.completedWorkouts.length < before) this.shell.go('ride');
  });
  const samples = Array.isArray(ride.samples) ? ride.samples : [];
  el.querySelector('.av-summary-graph').hidden = samples.length < 2; // e.g. a ride imported as totals only
  if (samples.length >= 2) this.win.requestAnimationFrame(() => drawRideGraph(el.querySelector('#avSummaryGraph'), {
    samples, ftp: (app.activeProfile && app.activeProfile.ftp) || 0,
    maxHr: (app.activeProfile && app.activeProfile.maxHr) || 190, lines: this.layout().lines,
    zoneFor: this.win.VeloMetrics && ((p) => this.win.VeloMetrics.zoneForPct(p))
  }));
};
