/* Choose workout on the phone view: the workout library and the coach, before a ride and after one.
   The PC keeps the library and runs the coach (js/app-remote.js); this page shows them and sends what the rider picks.
   Nothing starts by itself: the workout is loaded on the PC, and START is the rider's. */
window.PhonePick = (() => {
  const $ = id => document.getElementById(id);
  const TYPES = [['all', 'All'], ['custom', 'Saved'], ['recovery', 'Easy'], ['endurance', 'Endurance'], ['sweetspot', 'SweetSpot'], ['threshold', 'Threshold'], ['vo2', 'VO2 max'], ['hardstart', 'Hard-start'], ['anaerobic', 'Anaerobic'], ['assessment', 'FTP test']];
  const EXAMPLES = [['', "Today's workout from my form"], ['45 min sweet spot', '45 min sweet spot'], ['5x3 min VO2 max with 3 min easy between', '5x3 min VO2 max'], ['Easy 60 min spin, my legs are tired', 'Easy spin, legs tired']];
  const LIGHT = { Z1: '#3d63ff', Z2: '#2a86ff', Z3: '#16c08d', Z4: '#ffb21f', Z5: '#ff5a36', Z6: '#ff2e63', Z7: '#9b4dff' };
  let deps = null, open = false, tab = 'library', type = 'all', query = '', picked = null, list = null, rev = null, loading = false, failedAt = 0;
  let coach = null, coachKey = '', askedUntil = 0, askedAfter = 0, wasPick = false, opener = null;
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const color = pct => { const z = window.VeloMetrics ? VeloMetrics.zoneForPct(pct) : null; return (z && LIGHT[z.short]) || '#2a86ff'; };
  const minutes = m => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`);
  const meta = w => `${minutes(w.min)}${w.tss != null ? ` · TSS ${w.tss}` : ''}`;

  /** The workout's steps as bars in their zone colours. */
  function profile(steps) {
    const total = steps.reduce((a, p) => a + p[0], 0) || 1, top = Math.max(120, ...steps.map(p => p[1])) * 1.05;
    let x = 0;
    const bars = steps.map(([sec, pct]) => {
      const w = sec / total * 300, h = Math.max(2, pct / top * 40), bar = `<rect x="${x.toFixed(1)}" y="${(40 - h).toFixed(1)}" width="${Math.max(.6, w - .8).toFixed(1)}" height="${h.toFixed(1)}" fill="${color(pct)}"/>`;
      x += w;
      return bar;
    }).join('');
    return `<svg class="pk-profile" viewBox="0 0 300 40" preserveAspectRatio="none" aria-hidden="true">${bars}</svg>`;
  }

  function drawList() {
    const box = $('pickList');
    const have = new Set((list || []).map(w => w.category));
    $('pickTypes').innerHTML = TYPES.filter(([k]) => k === 'all' || (k === 'custom' ? (list || []).some(w => w.custom) : have.has(k)))
      .map(([k, label]) => `<button type="button" data-type="${k}" aria-pressed="${k === type}">${label}</button>`).join('');
    if (!list) { box.innerHTML = `<p class="pk-note">${failedAt ? 'Could not read the workouts from the PC. Trying again…' : 'Loading your workouts…'}</p>`; return; }
    const q = query.trim().toLowerCase();
    const shown = list.filter(w => (type === 'all' || (type === 'custom' ? w.custom : w.category === type)) && (!q || `${w.title} ${w.desc}`.toLowerCase().includes(q)));
    box.innerHTML = shown.length ? shown.map(w => {
      const on = w.id === picked;
      return `<div class="pk-item${on ? ' on' : ''}"><button type="button" class="pk-row" data-id="${esc(w.id)}" aria-expanded="${on}"><span class="pk-name">${esc(w.title)}</span><span class="pk-meta num">${esc(meta(w))}</span>${profile(w.profile)}</button>
        ${on ? `<p class="pk-desc">${esc(w.desc)}</p><button type="button" class="primary pk-use" data-use="${esc(w.id)}">Use this workout</button>` : ''}</div>`;
    }).join('') : '<p class="pk-note">No workout matches. Try another type, or ask the coach for one.</p>';
  }

  async function readList(want) {
    if (loading || (list && rev === want) || Date.now() - failedAt < 2000) return;
    loading = true;
    try {
      const r = await fetch('api/live/workouts', { cache: 'no-store', headers: deps.headers() });
      if (!r.ok) throw new Error(String(r.status));
      const d = await r.json();
      list = d.list; rev = d.rev; failedAt = 0;
    } catch (e) { failedAt = Date.now(); } finally { loading = false; }
    if (open) drawList();
  }

  function drawCoach() {
    const waiting = Date.now() < askedUntil, busy = waiting || !!(coach && coach.phase === 'busy');
    $('pickAsk').disabled = busy;
    $('pickAsk').textContent = busy ? 'The coach is building…' : 'Create workout';
    document.querySelectorAll('#pickExamples button').forEach(b => { b.disabled = busy; });
    const sec = $('pickSec');
    if (sec && coach) sec.textContent = `${coach.sec} s`;
    // Drawn only when something changed: it comes in every second, and a button must not be replaced under a finger.
    const key = busy ? 'busy' : coach ? `${coach.phase} ${coach.workout ? coach.workout.id : coach.error}` : '';
    if (key === coachKey) return;
    coachKey = key;
    const box = $('pickResult');
    if (busy) box.innerHTML = '<p class="pk-note" role="status">The coach is reading your training and building a workout. <span class="num" id="pickSec"></span></p>';
    else if (coach && coach.phase === 'error') box.innerHTML = `<p class="pk-note bad" role="alert">${esc(coach.error)}</p>`;
    else if (coach && coach.workout) {
      const w = coach.workout;
      box.innerHTML = `<div class="pk-item on"><div class="pk-row"><span class="pk-name">${esc(w.title)}</span><span class="pk-meta num">${esc(meta(w))}</span>${profile(w.profile)}</div>
        <p class="pk-desc">${esc(w.desc)}</p>${coach.note ? `<p class="pk-note">${esc(coach.note)}</p>` : ''}
        <button type="button" class="primary pk-use" data-coach="${esc(w.id)}">Use this workout</button>
        <p class="pk-note">${esc(coach.by || '')}. To change it, say how above, like "shorter" or "more recovery".</p></div>`;
      box.scrollIntoView({ block: 'nearest' });
    } else box.innerHTML = '';
    $('pickText').placeholder = coach && coach.workout ? 'How should it change? Or ask for another one' : 'What do you want to ride? Leave it empty and the coach decides';
  }

  function show(next) {
    tab = next;
    document.querySelectorAll('[data-pick-tab]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.pickTab === tab)));
    $('pickLibrary').hidden = tab !== 'library';
    $('pickCoach').hidden = tab !== 'coach';
    if (tab === 'library') drawList(); else drawCoach();
  }
  function openSheet() {
    opener = document.activeElement;
    open = true; picked = null;
    $('pickSheet').hidden = false;
    show(tab);
    $('btnClosePick').focus();
  }
  function close() {
    if (!open) return;
    open = false;
    $('pickSheet').hidden = true;
    if (opener && opener.focus) opener.focus();
  }
  async function use(cmd, id) { if (await deps.send(cmd, 'Loading it on the PC…', id)) close(); }
  async function ask(text) {
    if (Date.now() < askedUntil) return;
    askedUntil = Date.now() + 6000; // until the PC says it is at work on this one
    askedAfter = coach ? coach.n : 0;
    coach = null;
    drawCoach();
    if (await deps.send('coach-workout', null, text)) $('pickText').value = '';
    else askedUntil = 0;
    drawCoach();
  }

  function init(d) {
    deps = d;
    $('pickExamples').innerHTML = EXAMPLES.map(([text, label]) => `<button type="button" data-text="${esc(text)}">${esc(label)}</button>`).join('');
    $('btnPick').addEventListener('click', openSheet);
    $('btnClosePick').addEventListener('click', close);
    document.querySelectorAll('[data-pick-tab]').forEach(b => b.addEventListener('click', () => show(b.dataset.pickTab)));
    $('pickTypes').addEventListener('click', e => { const b = e.target.closest('[data-type]'); if (b) { type = b.dataset.type; picked = null; drawList(); } });
    $('pickSearch').addEventListener('input', e => { query = e.target.value; drawList(); });
    $('pickList').addEventListener('click', e => {
      const go = e.target.closest('[data-use]'), row = e.target.closest('[data-id]');
      if (go) use('load-workout', go.dataset.use);
      else if (row) {
        picked = picked === row.dataset.id ? null : row.dataset.id;
        drawList();
        const again = [...document.querySelectorAll('#pickList [data-id]')].find(b => b.dataset.id === row.dataset.id);
        if (again) { again.focus({ preventScroll: true }); again.parentElement.scrollIntoView({ block: 'nearest' }); }
      }
    });
    $('pickResult').addEventListener('click', e => { const b = e.target.closest('[data-coach]'); if (b) use('load-coach', b.dataset.coach); });
    $('pickForm').addEventListener('submit', e => { e.preventDefault(); $('pickText').blur(); ask($('pickText').value.trim()); });
    $('pickExamples').addEventListener('click', e => { const b = e.target.closest('[data-text]'); if (b) ask(b.dataset.text); });
    document.addEventListener('keydown', e => { if (open && e.key === 'Escape') { e.preventDefault(); close(); } });
  }

  /** Every snapshot from the PC (null: the PC is not there). */
  function update(s, workoutsRev) {
    const can = !!(s && s.canPick);
    document.body.classList.toggle('can-pick', can);
    $('btnPick').textContent = s && s.state === 'finished' ? 'Choose next workout' : 'Choose workout';
    if (!can) { if (wasPick || !s) close(); wasPick = false; return; }
    wasPick = true;
    coach = s.coach || null;
    if (coach && coach.n !== askedAfter) askedUntil = 0;
    if (!open) return;
    if (workoutsRev && (workoutsRev !== rev || !list)) readList(workoutsRev);
    if (tab === 'coach') drawCoach();
  }
  return { init, update, get active() { return open; } };
})();
