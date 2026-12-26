/**
 * The heaviest barbell lift of a strength session, drawn the way it stood in the rack: plates in their competition
 * colours. Exercise lines come from js/velo-hevy-sync.js: "Squat (Barbell): 4x5 @ 100 kg" or "...: 80 kg x 5, 90 kg x 3".
 */
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const BAR_KG = 20;
/** kg, colour, height and width of a plate. */
const PLATES = [[25, '#e5484d', 108, 15], [20, '#3b82f6', 108, 13], [15, '#f5c542', 94, 12], [10, '#35b36b', 80, 11], [5, '#f3efe6', 58, 9], [2.5, '#e5484d', 46, 7], [1.25, '#c9ced6', 36, 6]];

/** The plates on one side of a 20 kg bar, heaviest first; what no plate can make up is left off. */
export function platesPerSide(kg, bar = BAR_KG) {
  let side = (Number(kg) - bar) / 2;
  const out = [];
  if (!(side > 0)) return out;
  for (const [p] of PLATES) while (side >= p - 1e-6 && out.length < 12) { out.push(p); side -= p; }
  return out;
}

/** { name, kg, reps } of the heaviest set of one exercise line, or null when it has no weight. */
export function parseLift(line) {
  const m = /^(.*?):\s*(.+)$/.exec(String(line || ''));
  if (!m) return null;
  let best = null;
  const add = (kg, reps) => { kg = Number(kg); reps = Number(reps); if (kg > 0 && (!best || kg > best.kg || (kg === best.kg && reps > best.reps))) best = { name: m[1].trim(), kg, reps }; };
  for (const x of m[2].matchAll(/x\s*(\d+)\s*@\s*([\d.]+)\s*kg/g)) add(x[2], x[1]);
  for (const x of m[2].matchAll(/([\d.]+)\s*kg\s*x\s*(\d+)/g)) add(x[1], x[2]);
  return best;
}

/** The heaviest barbell lift among a session's exercises, or null. */
export function topBarbellLift(exercises) {
  return (exercises || []).filter((l) => /barbell/i.test(l)).map(parseLift).filter((l) => l && l.kg >= BAR_KG)
    .reduce((a, l) => (!a || l.kg > a.kg ? l : a), null);
}

let steels = 0;
export function barbellSvg(kg) {
  // Each drawing has its own gradient: one inside a closed page would paint nothing here.
  const steel = `avSteel${++steels}`;
  const plates = platesPerSide(kg), W = 360, H = 124, mid = H / 2, sleeve = 92;
  const side = (dir) => {
    let x = W / 2 + dir * 84, out = `<rect x="${dir > 0 ? x - 7 : x}" y="${mid - 9}" width="7" height="18" rx="2" fill="#aeb6c2"/>`;
    for (const p of plates) {
      const [, color, h, w] = PLATES.find(([k]) => k === p);
      const left = dir > 0 ? x + 2 : x - 2 - w;
      out += `<rect x="${left}" y="${mid - h / 2}" width="${w}" height="${h}" rx="4" fill="${color}"/><rect x="${left + 2}" y="${mid - h / 2 + 4}" width="2.4" height="${h - 8}" rx="1.2" fill="#fff" opacity=".34"/><rect x="${left + w - 2.6}" y="${mid - h / 2 + 3}" width="2.6" height="${h - 6}" rx="1.3" fill="#000" opacity=".24"/>`;
      x += dir * (w + 2);
    }
    return out + `<rect x="${dir > 0 ? x + 2 : x - 10}" y="${mid - 8}" width="8" height="16" rx="3" fill="#d9dee6"/>`;
  };
  return `<svg class="av-barbell" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`${kg} kg: ${plates.length ? plates.join(', ') + ' kg on each side of a 20 kg bar' : 'the empty bar'}`)}">
    <defs><linearGradient id="${steel}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#f4f6fa"/><stop offset=".5" stop-color="#aab2bf"/><stop offset="1" stop-color="#6b7380"/></linearGradient></defs>
    <rect x="${W / 2 - 84 - sleeve}" y="${mid - 5}" width="${2 * (84 + sleeve)}" height="10" rx="4" fill="url(#${steel})"/><rect x="${W / 2 - 84}" y="${mid - 3}" width="168" height="6" fill="url(#${steel})"/>${side(-1)}${side(1)}</svg>`;
}

/** The card for a session's page, or '' when it has no barbell lift. */
export function barbellCard(exercises) {
  const l = topBarbellLift(exercises);
  if (!l) return '';
  return `<div class="card av-bar-card"><span class="eyebrow">Heaviest barbell set</span>${barbellSvg(l.kg)}
    <div class="av-bar-text"><b class="num">${esc(String(l.kg))}<small>kg</small> × ${esc(l.reps)}</b><span>${esc(l.name.replace(/\s*\(barbell\)/i, ''))}</span></div></div>`;
}
