/**
 * The landscape behind the top of every page, drawn on a canvas: sky, sun, two ridges behind and one in front, and
 * whoever is out there. Pure drawing, without app state; native-scene.js decides what the front ridge, the sun and the
 * trees stand for on each page.
 */

/**
 * Four skies. `sky`: gradient stops from the top; `ridges`: far, middle, near; `ink`: the page below, the same colour as
 * the near ridge, so the page reads as the inside of the mountain. `glow` tints everything selected.
 */
export const SKIES = {
  dawn: { sky: [[0, '#13203c'], [.3, '#3a3a66'], [.55, '#8d4f74'], [.78, '#e58068'], [1, '#ffd3a0']], sun: ['#fff6df', '#ffc98a'], halo: '#ffb07a', ridges: ['#8a5672', '#4b3a63', '#262845'], ink: '#111528', glow: '#ffb59c', cloud: '#ffd9b8', stars: .25, shade: .46 },
  day: { sky: [[0, '#07304e'], [.42, '#115473'], [.68, '#2f8296'], [.86, '#9accbf'], [1, '#fbe9bd']], sun: ['#fffdf0', '#ffe49a'], halo: '#fff0b8', ridges: ['#4f98a0', '#256575', '#12404f'], ink: '#0a1e29', glow: '#8fe3dc', cloud: '#e9f6ee', stars: 0, shade: .56 },
  dusk: { sky: [[0, '#150d31'], [.3, '#401b5c'], [.55, '#97285f'], [.78, '#ee5f4c'], [1, '#ffb45e']], sun: ['#fff0cf', '#ffb35a'], halo: '#ff8a5a', ridges: ['#8c3060', '#4d2154', '#281a3e'], ink: '#140f24', glow: '#ff9db4', cloud: '#ffab86', stars: .35, shade: .42 },
  night: { sky: [[0, '#040814'], [.38, '#0a1a33'], [.7, '#14405a'], [.9, '#2a7076'], [1, '#59a392']], sun: ['#fbfff6', '#cfe6dc'], halo: '#9fd9cf', ridges: ['#1f5563', '#123646', '#0b2230'], ink: '#07131d', glow: '#8fe0d0', cloud: '#5fa6a4', stars: 1, shade: .34 }
};

/** The sky for an hour of the day. */
export function skyAt(date = new Date()) {
  const h = date.getHours() + date.getMinutes() / 60;
  return h < 5 || h >= 21 ? 'night' : h < 9.5 ? 'dawn' : h < 16.5 ? 'day' : 'dusk';
}

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export function rgba(hex, a = 1) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
}
export function mix(a, b, t) {
  const x = parseInt(a.slice(1), 16), y = parseInt(b.slice(1), 16);
  const c = [16, 8, 0].map((s) => Math.round(((x >> s) & 255) * (1 - t) + ((y >> s) & 255) * t));
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}
/** A small repeatable random source: the same day always has the same stars and hills. */
export function seeded(seed) {
  let s = (Number(seed) || 1) >>> 0;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Smooths a series over +-r points (triangular weights), keeping its length. */
export function smooth(v, r = 3) {
  return v.map((_, i) => {
    let a = 0, w = 0;
    for (let k = -r; k <= r; k++) { const x = v[clamp(i + k, 0, v.length - 1)], g = r + 1 - Math.abs(k); a += x * g; w += g; }
    return a / w;
  });
}

/** Rolling hills for a rider without data yet; a calm shape that claims nothing. */
export function hills(n, seed, rough = 1) {
  const r = seeded(seed), a = Array.from({ length: 4 }, (_, k) => [r() * 6.28, (k + 1) * (1.1 + r() * .5), 1 / (k + 1) ** 1.1]);
  const v = Array.from({ length: n }, (_, i) => a.reduce((s, [p, f, w]) => s + Math.sin(p + (i / n) * f * 6.28 * .7) * w * rough, 0));
  const lo = Math.min(...v), hi = Math.max(...v);
  return v.map((x) => (x - lo) / ((hi - lo) || 1));
}

/** A height function y(x) through values 0..1 spread over the width (cubic, so there are no corners). */
export function ridgeLine(values, { w, base, height, x0 = 0, x1 = w }) {
  const n = values.length;
  return (x) => {
    const t = clamp((x - x0) / Math.max(1, x1 - x0), 0, 1) * (n - 1), i = Math.min(n - 2, Math.floor(t)), f = t - i;
    const p = (k) => values[clamp(k, 0, n - 1)];
    const a = p(i - 1), b = p(i), c = p(i + 1), d = p(i + 2);
    const v = b + .5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)));
    return base - clamp(v, -.05, 1.08) * height;
  };
}

function fillRidge(c, w, h, y, top, bottom, edge) {
  c.beginPath(); c.moveTo(0, h);
  let hi = h;
  for (let x = 0; x <= w + 2; x += 2) { const v = y(Math.min(x, w)); hi = Math.min(hi, v); c.lineTo(x, v); }
  c.lineTo(w + 2, h); c.closePath();
  const g = c.createLinearGradient(0, hi, 0, h); g.addColorStop(0, top); g.addColorStop(1, bottom);
  c.fillStyle = g; c.fill();
  if (edge) {
    c.beginPath(); for (let x = -2; x <= w + 2; x += 2) c.lineTo(x, y(Math.max(0, Math.min(x, w))) + .6);
    c.strokeStyle = edge; c.lineWidth = 1.2; c.stroke();
  }
}

function trees(c, w, y, color, seed, { n = 26, size = 9, avoid = null } = {}) {
  const r = seeded(seed);
  c.fillStyle = color;
  for (let k = 0; k < n; k++) {
    const cx = r() * w;
    if (avoid && [].concat(avoid).some((a) => Math.abs(cx - a) < 34)) { r(); r(); continue; }
    for (let j = 0, m = 1 + Math.floor(r() * 3); j < m; j++) {
      const x = cx + j * size * .55, s = size * (.6 + r() * .7), b = y(x) + 1.5;
      c.beginPath(); c.moveTo(x - s * .28, b); c.lineTo(x, b - s); c.lineTo(x + s * .28, b); c.closePath(); c.fill();
    }
  }
}

const limb = (c, pts, width, color) => { c.beginPath(); pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.strokeStyle = color; c.lineWidth = width; c.lineCap = 'round'; c.lineJoin = 'round'; c.stroke(); };
/** The joint between two limbs of lengths a and b, on the side given by `dir`. */
function joint([x0, y0], [x1, y1], a, b, dir) {
  const dx = x1 - x0, dy = y1 - y0, d = Math.min(Math.hypot(dx, dy), a + b - .01), k = (a * a - b * b + d * d) / (2 * d), h = Math.sqrt(Math.max(0, a * a - k * k)), l = Math.hypot(dx, dy) || 1;
  return [x0 + (dx / l) * k - (dy / l) * h * dir, y0 + (dy / l) * k + (dx / l) * h * dir];
}

/** A cyclist, 36 units wide, standing on (0, 0). `phase` turns the cranks and the wheels. */
export function drawRider(c, { x, y, scale = 1, angle = 0, phase = 0, dark = '#0a0d14', kit = '#ffe9c4' }) {
  c.save(); c.translate(x, y); c.rotate(angle); c.scale(scale, scale); c.translate(0, -7.4);
  const bb = [-1, .6], bar = [9.2, -11.5], seat = [-5.4, -12.4], hip = [-5.2, -15], sh = [5.2, -23.5], hand = [10.6, -12.4];
  const leg = (p, color) => {
    const foot = [bb[0] + Math.cos(p) * 3.6, bb[1] + Math.sin(p) * 3.6 + .6];
    limb(c, [hip, joint(hip, foot, 9.4, 9.2, -1), foot, [foot[0] + 2, foot[1] + .2]], 2.5, color);
  };
  leg(phase + Math.PI, mix(dark, kit, .22));
  for (const wx of [-10.5, 11]) {
    c.beginPath(); c.arc(wx, 0, 7, 0, 6.29); c.strokeStyle = dark; c.lineWidth = 1.5; c.stroke();
    c.lineWidth = .4; for (let k = 0; k < 4; k++) { const a = phase * 2.4 + k * .785; c.beginPath(); c.moveTo(wx - Math.cos(a) * 6.4, -Math.sin(a) * 6.4); c.lineTo(wx + Math.cos(a) * 6.4, Math.sin(a) * 6.4); c.stroke(); }
  }
  limb(c, [[-10.5, 0], bb, [7.6, -9.6], [-3.6, -9.2], [-10.5, 0]], 1.5, dark);
  limb(c, [bb, seat], 1.5, dark); limb(c, [[-7.6, -12.6], [-3.4, -12.6]], 1.7, dark);
  limb(c, [[11, 0], [7.4, -10.4], bar, [11.4, -11.2], [11.2, -8.6]], 1.4, dark);
  leg(phase, dark);
  limb(c, [hip, [0, -20.6], sh], 5, kit);
  limb(c, [sh, joint(sh, hand, 6.6, 6.4, -1), hand], 2, kit);
  c.beginPath(); c.arc(9, -26.8, 2.9, 0, 6.29); c.fillStyle = dark; c.fill();
  c.beginPath(); c.ellipse(8.8, -28.4, 4.1, 2.5, -.16, Math.PI * .98, Math.PI * 2.06); c.fillStyle = kit; c.fill();
  c.restore();
}

/** A runner on (0, 0). */
export function drawRunner(c, { x, y, scale = 1, angle = 0, phase = .8, dark = '#0a0d14', kit = '#ffe9c4' }) {
  c.save(); c.translate(x, y); c.rotate(angle * .5); c.scale(scale, scale);
  const lift = Math.abs(Math.sin(phase)) * 1.6, hip = [0, -14.5 - lift], sh = [2.4, -25 - lift];
  const leg = (p, color) => { const f = [Math.cos(p) * 8.6 - 1, -Math.max(0, -Math.sin(p)) * 7.4 - .8]; limb(c, [hip, joint(hip, f, 7.8, 8.2, -1), f, [f[0] + 2.3, f[1] + .3]], 2.5, color); };
  const arm = (p, color) => { const h = [sh[0] + 1 + Math.cos(p) * 6.4, sh[1] + 6.2 + Math.sin(p) * 2]; limb(c, [sh, joint(sh, h, 5, 4.8, 1), h], 1.9, color); };
  leg(phase + Math.PI, mix(dark, kit, .22)); arm(phase, mix(dark, kit, .3));
  leg(phase, dark);
  limb(c, [hip, sh], 4.6, kit); arm(phase + Math.PI, kit);
  c.beginPath(); c.arc(4.4, -30.4 - lift, 2.9, 0, 6.29); c.fillStyle = dark; c.fill();
  c.restore();
}

/** Someone overhead with a loaded bar, on (0, 0). */
export function drawLifter(c, { x, y, scale = 1, dark = '#0a0d14', kit = '#ffe9c4', plate = '#ff5d5d' }) {
  c.save(); c.translate(x, y); c.scale(scale, scale);
  limb(c, [[0, -14], [-3.8, -7.4], [-4.4, -.8], [-6.2, -.6]], 2.7, dark); limb(c, [[0, -14], [3.8, -7.4], [4.4, -.8], [6.2, -.6]], 2.7, dark);
  limb(c, [[0, -14], [0, -24]], 5.2, kit);
  limb(c, [[-1.4, -24], [-5.6, -28], [-6.4, -35]], 2.1, kit); limb(c, [[1.4, -24], [5.6, -28], [6.4, -35]], 2.1, kit);
  c.beginPath(); c.arc(0, -29.6, 2.9, 0, 6.29); c.fillStyle = dark; c.fill();
  limb(c, [[-19, -36], [19, -36]], 1.3, dark);
  for (const s of [-1, 1]) { limb(c, [[s * 14, -41.5], [s * 14, -30.5]], 2.8, plate); limb(c, [[s * 16.9, -39.4], [s * 16.9, -32.6]], 2, mix(plate, dark, .4)); }
  c.restore();
}

let grain = null;
function drawGrain(c, w, h) {
  if (!grain) {
    const doc = c.canvas.ownerDocument || document;
    grain = doc.createElement('canvas'); grain.width = grain.height = 96;
    const g = grain.getContext('2d'), d = g.createImageData(96, 96), r = seeded(7);
    for (let i = 0; i < d.data.length; i += 4) { const v = r() > .5 ? 255 : 0; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = r() * 13; }
    g.putImageData(d, 0, 0);
  }
  c.fillStyle = c.createPattern(grain, 'repeat'); c.fillRect(0, 0, w, h);
}

/** A pine as tall as `h` on (x, y); two tones, lit from the side the sun is on. */
function pine(c, x, y, h, color, ink, side) {
  const w = h * .3;
  c.fillStyle = mix(color, ink, .72); c.fillRect(x - .8, y - h * .16, 1.6, h * .18);
  for (const [top, bottom, half] of [[1, .52, .62], [.74, .3, .84], [.5, .1, 1]]) {
    c.beginPath(); c.moveTo(x, y - h * top); c.lineTo(x + w * half, y - h * bottom); c.lineTo(x - w * half, y - h * bottom); c.closePath();
    c.fillStyle = mix(color, ink, .34); c.fill();
    c.beginPath(); c.moveTo(x, y - h * top); c.lineTo(x + side * w * half, y - h * bottom); c.lineTo(x, y - h * bottom); c.closePath();
    c.fillStyle = mix(color, '#ffffff', .06); c.fill();
  }
}

function flag(c, x, y, color, ink) {
  limb(c, [[x, y + 1], [x, y - 22]], 1.5, mix(ink, '#000000', .3));
  c.beginPath(); c.moveTo(x + .6, y - 22); c.quadraticCurveTo(x + 7, y - 24, x + 13, y - 18.5); c.quadraticCurveTo(x + 7, y - 16.5, x + .6, y - 13); c.closePath();
  c.fillStyle = color; c.fill();
}

/**
 * Draws one scene in CSS pixels.
 *  sky      key of SKIES
 *  seed     number for the stars, the clouds and the hills without data
 *  horizon  y where the front ridge has reached the ground; under it is only the page's own colour
 *  tall     height of the front ridge
 *  near     0..1 heights of the front ridge between span [x0, x1] (shares of the width); mid: the ridge behind it
 *  sun      { x, y, r } and rise 0..1; null for none
 *  figure   { kind: 'ride' | 'run' | 'strength', at (share of the width), phase, scale }; figures: a list of them
 *  forest   [{ x (share of the width), h (px), color }]: one tree each
 *  flagAt   share of the width: a small flag on the front ridge
 *  shade    [{ x, y, w, h, large }]: small text stands here, so the landscape is softly darker behind it (4.5:1 for white)
 *  headline 0..1: how much of that shade goes behind large text too (3:1), where a page's headline stands low or in the middle;
 *           1 is a headline that can stand on the sun itself, which needs the same dark under every sky
 *  scrim    0..1: how much the sky is darkened behind text on the left
 */
export function drawScene(c, w, h, { sky = 'night', seed = 1, horizon = h, tall = 60, near, mid, span = [0, 1], sun = null, figure = null, figures = null, forest = null, flagAt = null, shade = [], headline = 0, scrim = 0 } = {}) {
  const S = SKIES[sky] || SKIES.night;
  const B = horizon - Math.min(30, tall * .45) - tall * .16;
  const g = c.createLinearGradient(0, 0, 0, B - tall * .2);
  for (const [at, color] of S.sky) g.addColorStop(at, color);
  c.fillStyle = g; c.fillRect(0, 0, w, h + 2);
  const r = seeded(seed * 97 + 13);
  if (S.stars) {
    for (let i = 0; i < 80; i++) {
      const x = r() * w, y = r() ** 1.4 * B * .66, a = (.25 + r() * .75) * S.stars * (1 - y / (B * .74)), s = r() > .9 ? 1.7 : .9;
      c.fillStyle = `rgba(255,255,255,${Math.max(0, a).toFixed(3)})`; c.fillRect(x, y, s, s);
    }
  }
  const sx = sun ? sun.x : w * .8;
  if (sun) {
    const R = sun.r, y = sun.y + (1 - (sun.rise ?? 1)) * B * .4;
    const halo = c.createRadialGradient(sx, y, R * .6, sx, y, R * 5.4);
    halo.addColorStop(0, rgba(S.halo, .62)); halo.addColorStop(.3, rgba(S.halo, .24)); halo.addColorStop(1, rgba(S.halo, 0));
    c.fillStyle = halo; c.fillRect(0, 0, w, h);
    for (const [k, a] of [[2.3, .07], [1.82, .1], [1.4, .16]]) { c.beginPath(); c.arc(sx, y, R * k, 0, 6.29); c.fillStyle = rgba(S.sun[0], a); c.fill(); }
    const disc = c.createLinearGradient(0, y - R, 0, y + R); disc.addColorStop(0, S.sun[0]); disc.addColorStop(1, S.sun[1]);
    c.beginPath(); c.arc(sx, y, R, 0, 6.29); c.fillStyle = disc; c.fill();
  }
  // Long flat clouds low in the sky.
  for (let i = 0; i < 7; i++) {
    const y = B * (.5 + r() * .34), x = r() * w * 1.1 - w * .1, l = w * (.12 + r() * .34), t = 2 + r() * 4.5;
    c.fillStyle = rgba(S.cloud, .07 + r() * .1);
    pill(c, x, y, l, t); pill(c, x + l * .25, y - t * .9, l * .5, t * .9);
  }
  if (scrim) {
    const k = c.createLinearGradient(0, 0, w * .82, 0); k.addColorStop(0, rgba(S.ink, scrim)); k.addColorStop(.55, rgba(S.ink, scrim * .72)); k.addColorStop(1, rgba(S.ink, 0));
    c.fillStyle = k; c.fillRect(0, 0, w, h);
  }
  const bx = w * (.5 + r() * .12), by = B * .34;
  if (S.stars < 1 && B > 150 && !(sun && Math.abs(sx - bx) < sun.r * 2.4)) {
    c.strokeStyle = rgba(S.ink, .55); c.lineWidth = 1.3; c.lineCap = 'round';
    for (const [dx, dy, s] of [[0, 0, 5], [15, 7, 4], [27, -3, 3.4]]) { const x = bx + dx, y = by + dy; c.beginPath(); c.moveTo(x - s, y - s * .35); c.quadraticCurveTo(x - s * .4, y - s * .75, x, y); c.quadraticCurveTo(x + s * .4, y - s * .75, x + s, y - s * .35); c.stroke(); }
  }
  const light = S.sun[1];
  const farY = ridgeLine(hills(26, seed + 3), { w, base: B - tall * .5, height: tall * 1.05 });
  fillRidge(c, w, h, farY, S.ridges[0], mix(S.ridges[0], S.sky[3][1], .45), rgba(light, .3));
  const midY = ridgeLine(mid || hills(20, seed + 11), { w, base: B - tall * .18, height: tall * .92 });
  fillRidge(c, w, h, midY, S.ridges[1], mix(S.ridges[1], S.ridges[0], .4), rgba(light, .16));
  trees(c, w, midY, mix(S.ridges[1], S.ink, .35), seed + 5, { n: Math.round(w / 13), size: Math.min(9, tall * .22) });
  const nearY = ridgeLine(near || hills(16, seed + 23), { w, base: horizon - Math.min(30, tall * .45), height: tall, x0: span[0] * w, x1: span[1] * w });
  const cast = figures || (figure ? [figure] : []);
  if (!forest) trees(c, w, nearY, mix(S.ridges[2], S.ink, .3), seed + 9, { n: Math.round(w / 32), size: Math.min(13, tall * .3), avoid: cast.map((f) => f.at * w) });
  if (forest) for (const t of forest) pine(c, t.x * w, nearY(t.x * w) + 2, t.h, t.color, S.ink, sx > t.x * w ? 1 : -1);
  if (flagAt != null) flag(c, flagAt * w, nearY(flagAt * w), S.sun[1], S.ink);
  fillRidge(c, w, h, nearY, S.ridges[2], S.ink, rgba(light, .55));
  // From the horizon down it is the page's own colour, so nothing shows where the canvas ends.
  const ground = c.createLinearGradient(0, horizon - tall * .3, 0, horizon + 2);
  ground.addColorStop(0, rgba(S.ink, 0)); ground.addColorStop(1, S.ink);
  c.fillStyle = ground; c.fillRect(0, horizon - tall * .3, w, tall * .3 + 2);
  c.fillStyle = S.ink; c.fillRect(0, horizon, w, h - horizon + 2);
  for (const t of shade) {
    const rx = t.w * .74 + 14, ry = t.h * (t.large ? .72 : 1.1) + 16, dim = t.large && headline === 1 ? Math.max(S.shade, .56) : S.shade * (t.large ? headline : 1);
    if (!dim) continue;
    c.save(); c.translate(t.x + t.w / 2, t.y + t.h / 2); c.scale(1, ry / rx);
    const k = c.createRadialGradient(0, 0, 0, 0, 0, rx);
    k.addColorStop(0, rgba(S.ink, dim)); k.addColorStop(.62, rgba(S.ink, dim * .94)); k.addColorStop(.82, rgba(S.ink, dim * .4)); k.addColorStop(1, rgba(S.ink, 0));
    c.fillStyle = k; c.beginPath(); c.arc(0, 0, rx, 0, 6.29); c.fill(); c.restore();
  }
  for (const figure of cast) {
    const fx = figure.at * w, slope = Math.atan2(nearY(fx + 9) - nearY(fx - 9), 18);
    const o = { x: fx, y: nearY(fx) + .6, angle: clamp(slope, -.42, .42), scale: figure.scale || 1, phase: figure.phase || 0, dark: mix(S.ink, '#000000', .35), kit: S.sun[0] };
    (figure.kind === 'run' ? drawRunner : figure.kind === 'strength' ? drawLifter : drawRider)(c, o);
  }
  drawGrain(c, w, horizon - tall * .3);
  return { nearY };
}

function pill(c, x, y, l, t) { c.beginPath(); c.moveTo(x + t / 2, y); c.lineTo(x + l - t / 2, y); c.arc(x + l - t / 2, y + t / 2, t / 2, -1.571, 1.571); c.lineTo(x + t / 2, y + t); c.arc(x + t / 2, y + t / 2, t / 2, 1.571, 4.712); c.closePath(); c.fill(); }
