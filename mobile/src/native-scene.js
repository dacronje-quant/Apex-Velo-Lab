/**
 * The landscape at the top of every page, and the colours the whole app takes from it (docs/ANDROID-UX.md 6.4).
 *
 *  sky         the time of day: dawn, day, dusk or night (You > App settings can fix one)
 *  Today       front ridge = the training load of the last six weeks (and what is planned for the next seven days),
 *              with the rider on today; the sun is readiness: its number, and higher when readier
 *  Train       one peak for each day of this week, as high as the day is long
 *  Activity    one tree for every activity of the last 30 days, in its sport's colour
 *  My Training the plan as a climb: a summit for every week, a flag on the last, today's athlete on this week's
 *  Progress    front ridge = fitness (CTL) over six months, with a flag on the highest day
 *  an activity the sky at the hour it started; for a ride the ridge is its own power
 *  other pages a low strip of the same landscape under the title
 *
 * A page marks its text block with [data-av-hero]: the ridge stands in that block's lower padding. [data-av-sun] marks
 * where the sun goes. Without data the ridge is plain hills and nothing claims otherwise.
 */
import { SKIES, drawScene, hills, mix, rgba, skyAt, smooth } from './native-scene-draw.js';
import { SPORTS, sportKey } from './native-sport.js';

export const SKY_KEY = 'apex_sky';
export const SKY_CHOICES = [['auto', 'Follows the time of day'], ['dawn', 'Dawn'], ['day', 'Day'], ['dusk', 'Dusk'], ['night', 'Night']];
const DAY = 86400000;

/** Values as 0..1 of their own range, which is never read as narrower than `floor` of the highest: steady looks steady. */
export function normalise(values, floor = .45) {
  const v = values.map((x) => Number(x) || 0), hi = Math.max(...v), lo = Math.min(...v);
  if (!(hi > 0)) return null;
  const range = Math.max(hi - lo, hi * floor), mid = (hi + lo) / 2;
  return v.map((x) => Math.max(0, Math.min(1, (x - mid) / range + .5)));
}

/** Today's ridge: six weeks of daily load, then the planned load of the next seven days (or the last level, fading). */
export function loadRidge(tss = [], ahead = [], days = 42) {
  const past = tss.slice(-days).map((x) => Number(x) || 0);
  while (past.length < days) past.unshift(0);
  if (past.filter((x) => x > 0).length < 3) return null;
  const next = Array.from({ length: 7 }, (_, i) => Number(ahead[i]) || 0);
  const planned = next.some((x) => x > 0), level = past.slice(-14).reduce((a, x) => a + x, 0) / 14;
  const v = smooth(smooth([...past, ...(planned ? next : next.map((_, i) => level * (1 - i * .06)))], 3), 1);
  return { values: normalise(v), today: (days - 1) / (v.length - 1), planned };
}

/** Train's ridge: a peak over each of the seven columns, as high as that day's minutes. `x0`..`x1`: the outer columns' centres. */
export function weekRidge(minutes, { x0 = 1 / 14, x1 = 13 / 14, n = 99 } = {}) {
  const hi = Math.max(0, ...minutes);
  if (!hi) return null;
  const at = minutes.map((_, i) => x0 + (x1 - x0) * i / 6), wide = (x1 - x0) / 6 * .46;
  return Array.from({ length: n }, (_, k) => {
    const x = k / (n - 1);
    return .05 + Math.max(...minutes.map((m, i) => (m > 0 ? (.28 + .67 * m / hi) * Math.exp(-(((x - at[i]) / wide) ** 2)) : 0)));
  });
}

/** Activity's forest: one tree per activity of the last `days`, by day from left to right, taller for longer. */
export function forestOf(activities, now = Date.now(), days = 30) {
  const from = now - days * DAY, seen = {};
  return (activities || []).filter((r) => { const t = new Date(r.date).getTime(); return t > from && t <= now + DAY; })
    .sort((a, b) => new Date(a.date) - new Date(b.date)).map((r) => {
      const day = Math.max(0, Math.min(days - 1, Math.floor((new Date(r.date).getTime() - from) / DAY))), k = seen[day] = (seen[day] || 0) + 1;
      const min = (Number(r.duration) || 0) / 60;
      return { x: .035 + (day + .5) / days * .93 + (k - 1) * .021, h: 20 + Math.min(1, min / 120) * 32, color: SPORTS[sportKey(r)].color };
    });
}

/** The profile of one ride's (or run's) own effort, for its page: up to 48 averaged values, or null. */
export function effortRidge(samples, key = 'power', n = 48) {
  const v = (samples || []).map((s) => Number(s && s[key]) || 0);
  if (v.length < n * 2 || !(Math.max(...v) > 0)) return null;
  const size = v.length / n;
  const out = Array.from({ length: n }, (_, i) => { const part = v.slice(Math.floor(i * size), Math.floor((i + 1) * size)); return part.reduce((a, x) => a + x, 0) / part.length; });
  return normalise(smooth(out, 1), .5);
}

/** The app's colours for a sky, as CSS variables: page, cards and lines are the ground's own colour, lit by that sky. */
export function skyTokens(key) {
  const S = SKIES[key] || SKIES.night, ink = S.ink, lift = mix(S.ridges[1], S.cloud, .14), up = (t) => mix(ink, lift, t);
  return {
    '--bg-0': mix(ink, '#000000', .3), '--bg-1': ink, '--bg-2': up(.13), '--bg-3': up(.17), '--av-card-top': up(.27), '--av-field': mix(ink, '#000000', .22),
    '--surface': up(.17), '--surface-2': up(.33), '--text-1': '#fffaf4', '--text-2': mix('#ffffff', lift, .34), '--text-3': mix('#ffffff', lift, .48),
    '--av-accent': S.glow, '--av-accent-press': mix(S.glow, '#ffffff', .3), '--av-on-accent': mix(ink, '#000000', .2),
    '--av-tonal': mix(ink, S.glow, .24), '--av-on-tonal': mix(S.glow, '#ffffff', .52),
    '--cyan-soft': rgba(S.glow, .16), '--line-glow': rgba(S.glow, .4),
    '--av-sun-1': S.sun[0], '--av-sun-2': S.sun[1], '--av-ink': ink, '--av-sky-1': S.sky[0][1], '--av-sky-2': S.sky[2][1], '--av-halo': S.halo
  };
}

export class Scene {
  constructor({ shell, win = window }) {
    this.shell = shell; this.win = win; this.doc = win.document;
    this.el = this.doc.createElement('div');
    this.el.className = 'av-scene';
    this.el.setAttribute('aria-hidden', 'true');
    this.canvas = this.el.appendChild(this.doc.createElement('canvas'));
    this.sky = null; this.opened = false; this.spec = null; this.t = 1;
    this.applySky(); // before the first paint
  }

  // --------------------------------------------------------------------------------------------------- sky --

  get choice() { try { return this.win.localStorage.getItem(SKY_KEY) || 'auto'; } catch (e) { return 'auto'; } }
  set choice(v) { try { this.win.localStorage.setItem(SKY_KEY, v); } catch (e) { /* storage is full or blocked: for this session only */ } this.applySky(); this.refresh(); }

  applySky(key = null) {
    const now = SKIES[key] ? key : SKIES[this.choice] ? this.choice : skyAt();
    if (now === this.sky) return;
    this.sky = now;
    const root = this.doc.documentElement;
    root.dataset.avSky = now;
    for (const [k, v] of Object.entries(skyTokens(now))) root.style.setProperty(k, v);
  }

  get still() { return !!(this.win.matchMedia && this.win.matchMedia('(prefers-reduced-motion: reduce)').matches); }

  // ------------------------------------------------------------------------------------------------- wiring --

  install() {
    const { win, doc } = this;
    doc.body.insertBefore(this.el, doc.body.firstChild);
    this.watch = win.ResizeObserver ? new win.ResizeObserver(() => this.refresh()) : null;
    this.shell.onRoute(() => this.enter());
    win.addEventListener('resize', () => this.refresh());
    win.addEventListener('scroll', () => this.onScroll(), { passive: true });
    // Back in the app hours later: another time of day, and maybe new data.
    doc.addEventListener('visibilitychange', () => { if (!doc.hidden && !doc.body.classList.contains('av-fullscreen')) this.enter(); });
    this.shell.whenApp(() => this.enter());
    this.enter();
  }

  onScroll() {
    const y = this.win.scrollY;
    this.doc.body.classList.toggle('av-scrolled', y > 6);
  }

  /**
   * A page opened: what its landscape shows, then a short entrance. Drawing takes a slow phone several frames, so the
   * picture is drawn once and only moved; drawn frame by frame is the sunrise when the app opens on Today.
   */
  enter() {
    this.refresh(true);
    if (!this.spec) { this.applySky(); return; }
    if (this.t < 1 && this.shell.current.route === 'ride') return; // the sunrise goes on, with the new data
    const first = !this.opened && this.shell.current.route === 'ride' && !!this.shell.getApp();
    if (first) this.opened = true;
    this.win.cancelAnimationFrame(this._run);
    if (this.t < 1) { this.t = 1; this.paint(); }
    if (this.still) return;
    if (first) this.sunrise(2100);
    else if (this.canvas.animate) this.canvas.animate([{ transform: 'translateY(14px)', opacity: .5 }, { transform: 'none', opacity: 1 }], { duration: 420, easing: 'cubic-bezier(.2, .8, .3, 1)' });
  }

  sunrise(ms) {
    const { win } = this;
    const start = win.performance.now();
    const tick = (now) => {
      this.t = Math.max(0, Math.min(1, (now - start) / ms));
      this.paint();
      if (this.t < 1) this._run = win.requestAnimationFrame(tick);
    };
    this.t = 0;
    this._run = win.requestAnimationFrame(tick);
  }

  /** Measures the page's hero again and redraws; called by pages after they changed their text or data. */
  refresh(remake = false) {
    const cur = this.shell.current;
    if (!cur || !this.el.isConnected) return;
    const hero = this.heroOf();
    if (cur.page.fullscreen && !hero) { this.spec = null; this.el.hidden = true; return; } // the ride screen has its own light
    this.el.hidden = false;
    if (this.watch && hero !== this._hero) { this.watch.disconnect(); if (hero) this.watch.observe(hero); this._hero = hero; }
    if (remake || !this.spec) { this.spec = this.specFor(cur); this.applySky(this.spec.sky); } // an activity's page takes the colours of its own hour
    this.measure(hero);
    this.paint();
  }

  /** New data on the page that is open (a sync, a finished import): the same page, drawn again. */
  update() { this.refresh(true); }

  /** The open page's text block. Only inside <main>: a closed desktop dialog keeps its size while it is invisible. */
  heroOf() { return [...this.doc.querySelectorAll('main [data-av-hero]')].find((n) => n.getClientRects().length) || null; }

  measure(hero) {
    const { win, doc } = this;
    // A page that just opened is still sliding into place; what counts is where its text will stand.
    let slide = 0;
    for (let n = hero; n && n !== doc.body; n = n.parentElement) {
      const t = win.getComputedStyle(n).transform;
      if (t && t !== 'none') slide += new win.DOMMatrixReadOnly(t).m42;
    }
    const y = win.scrollY - slide, w = doc.documentElement.clientWidth;
    const { topbar, seg } = this.shell, bar = topbar.offsetHeight + (seg && !seg.hidden ? seg.offsetHeight + 8 : 0); // the strip also stands behind a page's own parts
    let horizon = bar + 26, tall = 26, sun = null, shade = [];
    const spot = (n) => {
      const range = doc.createRange(); range.selectNodeContents(n);
      const t = range.getBoundingClientRect();
      return { x: t.left, y: t.top + y, w: t.width, h: t.height };
    };
    if (hero) {
      const box = hero.getBoundingClientRect();
      horizon = Math.round(box.bottom + y);
      tall = Number(hero.dataset.avHero) || 62;
      shade = [...hero.querySelectorAll('small, p, .modal-sub')].filter((n) => !n.closest('b')).map(spot).filter((t) => t.w > 0);
      const title = hero.querySelector('b, h2, h3');
      if (title) shade.push({ ...spot(title), large: true });
      const mark = hero.querySelector('[data-av-sun]');
      if (mark) { const m = mark.getBoundingClientRect(); sun = { x: m.left + m.width / 2, y: m.top + y + m.height / 2, r: Math.min(m.width, m.height) / 2 }; }
    } else {
      const title = this.shell.topbar.querySelector('.av-title'); // the bar stays while the page scrolls, the strip does not
      if (title) { const t = spot(title); shade = [{ ...t, y: t.y - y }]; }
    }
    this.geo = { w, h: horizon + 4, horizon, tall, sun, shade };
  }

  paint() {
    const { geo, spec, canvas, win } = this;
    if (!geo || !spec || !geo.w) return;
    const dpr = Math.min(this.t < 1 ? 1.5 : 2.5, win.devicePixelRatio || 1), W = Math.round(geo.w * dpr), H = Math.round(geo.h * dpr);
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; canvas.style.width = `${geo.w}px`; canvas.style.height = `${geo.h}px`; }
    const c = canvas.getContext('2d');
    if (!c) return;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const { t } = this, ease = 1 - (1 - t) ** 3;
    const figure = spec.figure ? { ...spec.figure } : null;
    if (figure && t < 1) { figure.phase = (figure.phase || 0) - (1 - ease) * 26; figure.at = -.06 + (figure.at + .06) * ease; }
    const sunAt = geo.sun || (geo.tall > 40 ? { x: geo.w * .8, y: geo.horizon * .46, r: 26 } : null);
    drawScene(c, geo.w, geo.h, {
      ...spec, sky: spec.sky || this.sky, horizon: geo.horizon, tall: geo.tall * (.35 + .65 * Math.min(1, ease * 1.4)),
      sun: sunAt && { ...sunAt, rise: Math.min(1, ease * 1.15) }, figure, shade: geo.shade
    });
  }

  // ------------------------------------------------------------------------------------- what a page shows --

  /** Days as a number, so each day has its own stars and hills. */
  seed() { return Math.floor((Date.now() - new Date().getTimezoneOffset() * 60000) / DAY); }

  specFor(cur) {
    const app = this.shell.getApp(), base = { seed: this.seed() % 9973, scrim: .3 };
    if (!app) return base;
    try {
      const make = { ride: 'today', 'train/plan': 'week', 'train/my': 'plan', 'train/my/settings': 'plan', 'train/coach': 'coach', history: 'activity', 'history/:rideId': 'one', 'ride/summary/:rideId': 'one', progress: 'progress', 'onboarding/:step': 'start' }[cur.page.pattern];
      return make ? { ...base, ...this[make](app, cur.params) } : { ...base, seed: base.seed + cur.route.length * 7, scrim: .5 };
    } catch (e) { console.error(e); return base; } // the landscape is never a reason for a page to fail
  }

  pmc(app, days) {
    if (!app.analytics || !(app.completedWorkouts || []).length) return null;
    return app.analytics.calculatePmcHistory(app.completedWorkouts, days, app.pmcOpts ? app.pmcOpts() : {});
  }

  today(app) {
    const pmc = this.pmc(app, 90), at = .86;
    const ahead = Array(7).fill(0), bp = app.blockPlanner;
    if (bp && bp.block && bp.sessionsByDate) {
      const now = new Date(); now.setHours(0, 0, 0, 0);
      for (const [day, list] of bp.sessionsByDate()) { const k = Math.round((new Date(`${day}T00:00:00`) - now) / DAY) - 1; if (k >= 0 && k < 7) ahead[k] = list.reduce((a, s) => a + (s.status === 'planned' ? Number(s.tss) || 0 : 0), 0); }
    }
    const ridge = pmc ? loadRidge(pmc.tssData, ahead) : null;
    for (const [day, list] of this.plans()) { const k = Math.round((new Date(`${day}T00:00:00`) - new Date().setHours(0, 0, 0, 0)) / DAY) - 1; if (k >= 0 && k < 7) ahead[k] += list.reduce((a, s) => a + (s.block ? 0 : s.min * .7), 0); } // about what an hour of each sport adds
    const kind = this.athlete(app);
    return { near: ridge ? ridge.values : null, figure: { kind, at: ridge ? ridge.today : at, phase: .9, scale: 1.12 }, scrim: .42, headline: .3 }; // "Good afternoon" reaches the brighter sky by the sun
  }

  /** My Training's sessions by day (native-training.js), empty without a plan. */
  plans() { const t = this.win.ApexNative && this.win.ApexNative.training; return t && t.on ? t.byDay() : new Map(); }

  /** Who stands on the ridge: the sport done today, else the one My Training has for today, else a rider. */
  athlete(app) {
    const last = (app.completedWorkouts || []).filter((r) => new Date(r.date).toDateString() === new Date().toDateString()).sort((a, b) => new Date(b.date) - new Date(a.date))[0];
    if (last) return ['run', 'strength'].includes(sportKey(last)) ? sportKey(last) : 'ride';
    const t = this.win.ApexNative && this.win.ApexNative.training, today = t && t.on ? t.today() : null, open = today && today.open[0];
    return open ? { lift: 'strength', run: 'run' }[open.s.sport] || 'ride' : 'ride';
  }

  plan() { const t = this.win.ApexNative && this.win.ApexNative.training; return t ? t.scene() : {}; }

  week(app) {
    const tab = this.win.ApexNative && this.win.ApexNative.trainTab, minutes = tab && tab.weekMinutes ? tab.weekMinutes() : [];
    const pad = 16 / Math.max(320, this.doc.documentElement.clientWidth), col = (1 - 2 * pad) / 7, x0 = pad + col / 2;
    const near = minutes.length === 7 ? weekRidge(minutes, { x0, x1: 1 - x0 }) : null;
    const kind = this.athlete(app);
    return { near, figure: { kind, at: x0 + col * ((new Date().getDay() + 6) % 7), phase: 2.2, scale: kind === 'strength' ? .84 : .92 } }; // the bar overhead stays below the text
  }

  coach() { return { scrim: .1, headline: .3 }; }

  start(app, { step }) { return { figure: { kind: 'ride', at: { profile: .62, devices: .75 }[step] || .88, phase: 1, scale: 1.12 } }; }

  activity(app) { return { near: hills(12, 41, .6).map((v) => .18 + v * .5), forest: forestOf(app.completedWorkouts) }; }

  progress(app) {
    const pmc = this.pmc(app, 180), ctl = pmc && pmc.ctlData ? pmc.ctlData.map(Number) : [];
    if (ctl.filter((x) => x > 0).length < 14) return {};
    const every = Math.max(1, Math.floor(ctl.length / 60)), v = smooth(ctl.filter((_, i) => (ctl.length - 1 - i) % every === 0), 1), top = v.indexOf(Math.max(...v)), at = .86;
    return { near: normalise(v, .55), span: [0, at], flagAt: top >= v.length - 3 ? null : top / (v.length - 1) * at, figure: { kind: 'ride', at, phase: .4, scale: 1.05 } };
  }

  one(app, { rideId }) {
    const ride = (app.completedWorkouts || []).find((r) => String(r.id) === String(rideId));
    if (!ride) return {};
    const kind = sportKey(ride), when = new Date(ride.date);
    const near = kind === 'ride' ? effortRidge(ride.samples) : kind === 'run' ? effortRidge(ride.samples, 'hr') : null;
    return { sky: Number.isNaN(when.getTime()) ? null : skyAt(when), seed: Math.abs([...String(ride.id)].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) | 0, 7)) % 9973, near,
      figure: ['ride', 'run', 'strength'].includes(kind) ? { kind, at: .84, phase: 1.1, scale: kind === 'strength' ? 1.2 : 1.12 } : null, scrim: .42 };
  }
}

export function installScene({ shell, win = window }) {
  const scene = new Scene({ shell, win });
  win.addEventListener('DOMContentLoaded', () => scene.install());
  return scene;
}
