/**
 * The phone's home screen and touch feedback (plugin "ApexHome", com.apexvelo.lab.home): the "Today" widget's
 * content, the app's own links (apexvelo://open/...) behind the widget and the icon's shortcuts, and short haptics.
 */
import { workoutName } from './native-ui.js';

/** Places a link can open. `start` also starts today's session; nothing here changes data. */
export const PLACES = { today: 'ride', start: 'ride', train: 'train/plan', coach: 'train/coach', activity: 'history', progress: 'progress' };

/** 'start' of apexvelo://open/start, or null for any other link. */
export function placeOf(url) {
  const m = /^apexvelo:\/\/open\/([a-z]+)\/?$/.exec(String(url || ''));
  return m && Object.prototype.hasOwnProperty.call(PLACES, m[1]) ? m[1] : null;
}

const DAYS_AHEAD = 14;

/**
 * What the widget needs while the app is closed: today's readiness, the plan's session (or rest day) for the next
 * two weeks, and the loaded workout for days without a plan. `today` is the Today screen, which already words it.
 */
export function glanceData({ app, win, today, now = new Date() }) {
  const key = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const day = key(now);
  const out = { day, readiness: null, figures: '', sessions: {}, loaded: null };
  const r = app.healthReadiness ? app.healthReadiness() : null;
  if (r && !['none', 'stale'].includes(r.level)) {
    out.readiness = { level: r.level, label: app.readinessText ? app.readinessText(r) : r.label };
    const figures = r.day === day ? today.recoveryFigures(app, r) : [];
    out.figures = figures.filter((f) => f.value && f.label !== 'Resting HR').map((f) => `${f.label} ${f.value}`).join(' · ');
  }
  const bp = app.blockPlanner, mine = win.ApexNative && win.ApexNative.training;
  if (mine && mine.on) {
    // This week and the next of My Training. Only a ride can be started from the widget, so the others count as `rest` there: no button.
    const plan = mine.byDay(), now_ = mine.now(), list = mine.today(now_);
    for (let i = 0; i <= 13 - (now.getDay() + 6) % 7; i++) {
      const k = key(new Date(now.getFullYear(), now.getMonth(), now.getDate() + i));
      const open = i ? (plan.get(k) || []).filter((s) => s.status === 'planned').map((s) => ({ s, x: s, title: s.title })) : list.open.map((o) => ({ s: o.s, x: o.x, rest: o.rest, title: o.rest ? o.d.title : o.x.title }));
      const next = open.find((o) => o.s.sport === 'ride' && !o.rest) || open[0];
      if (!next) out.sessions[k] = !i && list.done.length ? { title: 'Done for today', meta: 'Session completed', rest: true } : { title: 'Rest day', meta: 'Recovery is part of the plan', rest: true };
      else out.sessions[k] = { title: workoutName(next.title), meta: next.rest ? 'My Training' : `${next.x.min} min${open.length > 1 ? ` · ${open.length} sessions today` : ' · My Training'}`, ...(next.s.sport === 'ride' && !next.rest ? {} : { rest: true }) };
    }
  } else if (bp && bp.block && bp.sessionsByDate) {
    const plan = bp.sessionsByDate();
    const last = [...plan.keys()].sort().pop() || '';
    for (let i = 0; i < DAYS_AHEAD; i++) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i), k = key(d);
      if (k > last) break;
      const list = plan.get(k) || [];
      const next = list.find((s) => s.status === 'planned');
      if (next) out.sessions[k] = { title: workoutName(next.title), meta: `${next.durationMin} min · planned today` };
      else out.sessions[k] = { title: list.length ? 'Done for today' : 'Rest day', meta: list.length ? 'Session completed' : 'No session in your plan', rest: true };
    }
  }
  const w = app.currentWorkout;
  if (w && w.title) out.loaded = { title: workoutName(w.title), meta: today.text('hudWorkoutDuration') || (w.durationMin ? `${w.durationMin} min` : '') };
  return out;
}

export function installHome({ plugin, shell, today, win = window }) {
  const doc = win.document;
  let last = '', timer = null;

  const haptic = (kind) => { if (plugin && plugin.haptic) plugin.haptic({ kind }).catch(() => {}); };

  const update = async () => {
    const app = shell.getApp();
    if (!plugin || !app || win.__APEX_DEMO_MODE__) return; // made-up rides never reach the home screen
    const data = glanceData({ app, win, today });
    const text = JSON.stringify(data);
    if (text === last) return;
    last = text;
    await plugin.glance({ data });
  };
  /** Once things have settled: Today is drawn again for every sync and every visit. */
  const updateSoon = () => { clearTimeout(timer); timer = win.setTimeout(() => update().catch((e) => { last = ''; console.error(e); }), 1200); };

  shell.onRoute(() => updateSoon());
  shell.whenApp(updateSoon);
  doc.addEventListener('visibilitychange', () => { if (doc.visibilityState === 'hidden') { clearTimeout(timer); update().catch(() => { last = ''; }); } });

  // A light tap for navigation and switches, a firmer one for starting and ending something.
  doc.addEventListener('click', (e) => {
    const t = e.target && e.target.closest && e.target.closest('button, [role="button"]');
    if (!t || t.disabled) return;
    if (t.matches('.btn-start, .btn-pause, #avRideEnd, #avRidePause')) haptic('confirm');
    else if (t.matches('.av-tab, .av-switch, .av-day, .av-seg > button, .av-steps .btn, .av-quick .btn')) haptic('tick');
  }, true);

  /**
   * Opens one of the app's links. True when it was one. `launch`: the link that started the app. Capacitor reports
   * that one twice (as an event and as the launch link), and a second "start" would stop the ride's countdown, so
   * whichever comes second within a few seconds is dropped.
   */
  let opened = { url: '', launch: null, at: 0 };
  const open = (url, { launch = false } = {}) => {
    const place = placeOf(url);
    if (!place) return false;
    if (launch) {
      // The page can load again inside one app start (a restore, an update): the link has done its work then.
      try { if (win.sessionStorage.getItem('apex_launch_link') === url) return true; win.sessionStorage.setItem('apex_launch_link', url); } catch (e) { /* private storage off */ }
    }
    if (opened.url === url && opened.launch !== launch && Date.now() - opened.at < 10000) return true;
    opened = { url, launch, at: Date.now() };
    shell.whenApp(() => {
      while (shell.sheets.length) shell.closeSheet();
      if ((shell.current && shell.current.route || '').startsWith('onboarding')) return; // the first setup goes first
      shell.go(PLACES[place]);
      if (place === 'start') today.start();
    });
    return true;
  };
  return { open, haptic, update, updateSoon };
}
