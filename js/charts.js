// Graphiques SVG faits main (aucune dépendance, fonctionne hors ligne).
import { BLOCKS, GRADES, TYPES, mondayOf, ymd, parseYmd } from './program.js';

const ORDER = ['escalade', 'muscu', 'cardio'];
const FEEL = { facile: 3, ok: 2, dur: 1 };
const FEEL_LABEL = { 3: 'Facile', 2: 'OK', 1: 'Dur' };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function legend(types = ORDER) {
  return `<div class="legend">${types.map((t) => `<span><i style="background:${TYPES[t].color}"></i>${TYPES[t].label}</span>`).join('')}</div>`;
}

function frame(w, h, inner) {
  return `<svg viewBox="0 0 ${w} ${h}" class="chart" role="img">${inner}</svg>`;
}

// Séances réalisées par semaine, empilées par type.
export function weeklyBars(logs, weeks = 8) {
  const W = 340, H = 180, L = 26, B = 24, T = 10;
  const start = mondayOf(new Date());
  const cols = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const m = new Date(start);
    m.setDate(m.getDate() - 7 * i);
    const key = ymd(m);
    const counts = Object.fromEntries(ORDER.map((t) => [t, 0]));
    logs.forEach((l) => { if (ymd(mondayOf(parseYmd(l.date))) === key) counts[l.type]++; });
    cols.push({ m, counts, total: ORDER.reduce((s, t) => s + counts[t], 0) });
  }
  const max = Math.max(5, ...cols.map((c) => c.total));
  const step = (W - L) / weeks;
  const bw = Math.min(22, step * 0.6);
  const y = (v) => H - B - (v / max) * (H - B - T);
  let g = '';
  for (let v = 0; v <= max; v++) {
    if (v % (max > 6 ? 2 : 1)) continue;
    g += `<line x1="${L}" x2="${W}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${L - 6}" y="${y(v) + 4}" class="axis" text-anchor="end">${v}</text>`;
  }
  cols.forEach((c, i) => {
    const x = L + i * step + (step - bw) / 2;
    let acc = 0;
    const tip = `Semaine du ${c.m.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })} : ${c.total} séance(s)<br>${ORDER.map((t) => `${TYPES[t].label} : ${c.counts[t]}`).join('<br>')}`;
    const segs = ORDER.filter((t) => c.counts[t]);
    segs.forEach((t, k) => {
      const y0 = y(acc), y1 = y(acc + c.counts[t]);
      const top = k === segs.length - 1;
      const hgt = Math.max(0, y0 - y1 - 2); // 2px d'écart entre segments
      g += top
        ? `<path d="${roundedTop(x, y1, bw, hgt)}" fill="${TYPES[t].color}"/>`
        : `<rect x="${x}" y="${y1 + 2}" width="${bw}" height="${hgt}" fill="${TYPES[t].color}"/>`;
      acc += c.counts[t];
    });
    g += `<rect x="${L + i * step}" y="${T}" width="${step}" height="${H - B - T}" class="hit" data-tip="${esc(tip)}"/>`;
    if (i % 2 === weeks % 2 || weeks <= 6) g += `<text x="${x + bw / 2}" y="${H - 6}" class="axis" text-anchor="middle">${c.m.getDate()}/${c.m.getMonth() + 1}</text>`;
  });
  return legend() + frame(W, H, g);
}

function roundedTop(x, y, w, h) {
  const r = Math.min(4, h, w / 2);
  return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
}

// Ressenti des dernières séances (Dur / OK / Facile).
export function feelingDots(logs, n = 20) {
  const items = logs.slice(-n);
  if (!items.length) return empty('Le ressenti s\'affichera après ta première séance notée.');
  const W = 340, H = 150, L = 50, R = 12, T = 14, B = 22;
  const y = (v) => T + (3 - v) * ((H - T - B) / 2);
  const x = (i) => L + (items.length === 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (items.length - 1));
  let g = '';
  [3, 2, 1].forEach((v) => { g += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${L - 8}" y="${y(v) + 4}" class="axis" text-anchor="end">${FEEL_LABEL[v]}</text>`; });
  g += `<polyline points="${items.map((l, i) => `${x(i)},${y(FEEL[l.feeling])}`).join(' ')}" class="trend"/>`;
  items.forEach((l, i) => {
    const tip = `${parseYmd(l.date).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' })}<br>${esc(l.title)}<br>Ressenti : ${FEEL_LABEL[FEEL[l.feeling]]}${l.completed === false ? '<br>Arrêtée avant la fin' : ''}${l.maxGrade ? `<br>Max : ${l.maxGrade}` : ''}`;
    const cx = x(i), cy = y(FEEL[l.feeling]);
    g += l.completed === false
      ? `<rect x="${cx - 5}" y="${cy - 5}" width="10" height="10" fill="${TYPES[l.type].color}" class="ring"/>`
      : `<circle cx="${cx}" cy="${cy}" r="5" fill="${TYPES[l.type].color}" class="ring"/>`;
    g += `<circle cx="${cx}" cy="${cy}" r="14" class="hit" data-tip="${esc(tip)}"/>`;
  });
  return legend() + frame(W, H, g) + '<p class="hint">Carré : séance arrêtée avant la fin.</p>';
}

// Cotation maximale enchaînée en escalade.
export function gradeLine(logs) {
  const items = logs.filter((l) => l.type === 'escalade' && l.maxGrade);
  if (!items.length) return empty('Note ta cotation max après une séance d\'escalade pour suivre ta progression vers le 7a.');
  const idx = items.map((l) => GRADES.indexOf(l.maxGrade));
  const lo = Math.max(0, Math.min(...idx) - 1), hi = Math.min(GRADES.length - 1, Math.max(...idx, GRADES.indexOf('7a')));
  const W = 340, H = 170, L = 40, R = 12, T = 12, B = 22;
  const y = (v) => H - B - ((v - lo) / Math.max(1, hi - lo)) * (H - T - B);
  const x = (i) => L + (items.length === 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (items.length - 1));
  let g = '';
  for (let v = lo; v <= hi; v++) {
    g += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="grid${GRADES[v] === '7a' ? ' goal' : ''}"/><text x="${L - 8}" y="${y(v) + 4}" class="axis" text-anchor="end">${GRADES[v]}</text>`;
  }
  g += `<polyline points="${idx.map((v, i) => `${x(i)},${y(v)}`).join(' ')}" fill="none" stroke="var(--series-1)" stroke-width="2" stroke-linejoin="round"/>`;
  items.forEach((l, i) => {
    g += `<circle cx="${x(i)}" cy="${y(idx[i])}" r="4.5" fill="var(--series-1)" class="ring"/>`;
    g += `<circle cx="${x(i)}" cy="${y(idx[i])}" r="14" class="hit" data-tip="${esc(`${parseYmd(l.date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })} · ${l.title}<br>Max enchaîné : ${l.maxGrade}`)}"/>`;
  });
  return frame(W, H, g) + '<p class="hint">Ligne pointillée : objectif 7a.</p>';
}

// ---------- Carnet d'escalade ----------
export const CLIMB_STYLES = { flash: 'Flash', enchaine: 'Enchaîné', travail: 'En travail' };
const KINDS = { voie: { label: 'Voie', opacity: 1 }, bloc: { label: 'Bloc', opacity: 0.45 } };
const sent = (c) => c.style !== 'travail';

function climbLegend() {
  return `<div class="legend">${Object.entries(KINDS).map(([, k]) => `<span><i style="background:var(--series-1);opacity:${k.opacity}"></i>${k.label}</span>`).join('')}</div>`;
}

// Cotation max enchaînée chaque semaine, en voie et en bloc.
export function climbChart(climbs, weeks = 12) {
  const sends = climbs.filter(sent);
  if (!sends.length) return empty('Note tes voies et blocs enchaînés pendant tes séances en salle pour suivre ta progression vers le 7a.');
  const start = mondayOf(new Date());
  start.setDate(start.getDate() - 7 * (weeks - 1));
  const first = mondayOf(parseYmd(sends[0].date));
  const from = first > start ? first : start;
  const cols = [];
  for (let m = new Date(from); m <= mondayOf(new Date()); m.setDate(m.getDate() + 7)) {
    const key = ymd(m);
    const max = {};
    sends.forEach((c) => {
      if (ymd(mondayOf(parseYmd(c.date))) !== key) return;
      max[c.kind] = Math.max(max[c.kind] ?? -1, GRADES.indexOf(c.grade));
    });
    cols.push({ m: new Date(m), max });
  }
  const all = cols.flatMap((c) => Object.values(c.max));
  if (!all.length) return empty('Aucune voie ni bloc enchaîné ces dernières semaines.');
  const lo = Math.max(0, Math.min(...all) - 1), hi = Math.min(GRADES.length - 1, Math.max(...all, GRADES.indexOf('7a')));
  const W = 340, H = 180, L = 40, R = 12, T = 12, B = 22;
  const y = (v) => H - B - ((v - lo) / Math.max(1, hi - lo)) * (H - T - B);
  const step = (W - L - R) / Math.max(1, cols.length);
  const x = (i) => L + step * i + step / 2;
  let g = '';
  for (let v = lo; v <= hi; v++) {
    g += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="grid${GRADES[v] === '7a' ? ' goal' : ''}"/><text x="${L - 8}" y="${y(v) + 4}" class="axis" text-anchor="end">${GRADES[v]}</text>`;
  }
  Object.entries(KINDS).forEach(([kind, k]) => {
    // Une ligne par suite de semaines consécutives : pas de trait à travers une semaine sans grimpe.
    let seg = [];
    const flush = () => {
      if (seg.length > 1) g += `<polyline points="${seg.join(' ')}" fill="none" stroke="var(--series-1)" stroke-opacity="${k.opacity}" stroke-width="2" stroke-linejoin="round"/>`;
      seg = [];
    };
    cols.forEach((c, i) => {
      if (c.max[kind] == null) return flush();
      seg.push(`${x(i)},${y(c.max[kind])}`);
    });
    flush();
    cols.forEach((c, i) => {
      if (c.max[kind] == null) return;
      g += kind === 'voie'
        ? `<circle cx="${x(i)}" cy="${y(c.max[kind])}" r="4.5" fill="var(--series-1)" class="ring"/>`
        : `<rect x="${x(i) - 4.5}" y="${y(c.max[kind]) - 4.5}" width="9" height="9" rx="1.5" fill="var(--series-1)" fill-opacity="${k.opacity}" class="ring"/>`;
    });
  });
  cols.forEach((c, i) => {
    const tip = `Semaine du ${c.m.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}<br>${Object.entries(KINDS).map(([kind, k]) => `${k.label} : ${c.max[kind] != null ? GRADES[c.max[kind]] : '–'}`).join('<br>')}`;
    g += `<rect x="${L + step * i}" y="${T}" width="${step}" height="${H - B - T}" class="hit" data-tip="${esc(tip)}"/>`;
    if (cols.length <= 6 || i % 2 === (cols.length - 1) % 2) g += `<text x="${x(i)}" y="${H - 6}" class="axis" text-anchor="middle">${c.m.getDate()}/${c.m.getMonth() + 1}</text>`;
  });
  return climbLegend() + frame(W, H, g) + '<p class="hint">Max enchaîné par semaine. Ligne pointillée : objectif 7a.</p>';
}

// Pyramide : nombre de voies et blocs enchaînés par cotation sur les dernières semaines.
export function climbPyramid(climbs, weeks = 8) {
  const since = new Date();
  since.setDate(since.getDate() - 7 * weeks);
  const list = climbs.filter((c) => sent(c) && c.date >= ymd(since));
  if (!list.length) return '';
  const idx = list.map((c) => GRADES.indexOf(c.grade));
  const rows = [];
  for (let v = Math.max(...idx); v >= Math.min(...idx); v--) {
    const at = list.filter((c) => c.grade === GRADES[v]);
    rows.push({ grade: GRADES[v], voie: at.filter((c) => c.kind === 'voie').length, bloc: at.filter((c) => c.kind === 'bloc').length, flash: at.filter((c) => c.style === 'flash').length });
  }
  const max = Math.max(...rows.map((r) => r.voie + r.bloc));
  const W = 340, L = 40, R = 30, row = 22, H = rows.length * row + 4;
  const w = (n) => (n / max) * (W - L - R);
  let g = '';
  rows.forEach((r, i) => {
    const y0 = 2 + i * row;
    const tip = `${r.grade} : ${r.voie} voie${r.voie > 1 ? 's' : ''}, ${r.bloc} bloc${r.bloc > 1 ? 's' : ''}${r.flash ? ` (dont ${r.flash} flash)` : ''}`;
    g += `<text x="${L - 8}" y="${y0 + 15}" class="axis" text-anchor="end">${r.grade}</text>`;
    if (r.voie) g += `<rect x="${L}" y="${y0 + 3}" width="${Math.max(0, w(r.voie) - (r.bloc ? 2 : 0))}" height="${row - 6}" rx="3" fill="var(--series-1)"/>`;
    if (r.bloc) g += `<rect x="${L + w(r.voie)}" y="${y0 + 3}" width="${w(r.bloc)}" height="${row - 6}" rx="3" fill="var(--series-1)" fill-opacity="${KINDS.bloc.opacity}"/>`;
    g += `<text x="${L + w(r.voie + r.bloc) + 6}" y="${y0 + 15}" class="axis value">${r.voie + r.bloc}</text>`;
    g += `<rect x="0" y="${y0}" width="${W}" height="${row}" class="hit" data-tip="${esc(tip)}"/>`;
  });
  return `<h3>Pyramide des ${weeks} dernières semaines</h3>${frame(W, H, g)}`;
}

// Plan de saison : les blocs le long des semaines, le bloc en cours en couleur, la semaine actuelle et les objectifs marqués.
export function seasonChart(st, startYmd) {
  const { plans, week } = st;
  const W = 340, H = 86, L = 2, R = 2, T = 22, BH = 26;
  const first = plans[0].fromWeek;
  const lastWeek = plans.at(-1).goalWeek;
  const n = lastWeek - first + 1;
  const x = (w) => L + ((w - first) / n) * (W - L - R);
  const monday = (w) => { const d = parseYmd(startYmd); d.setDate(d.getDate() + 7 * (w - 1)); return d; };
  const day = (d) => d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
  const blocks = plans.flatMap((p) => p.blocks);
  let g = '';
  blocks.forEach((b, i) => {
    const x0 = x(b.from) + (i ? 1 : 0);
    const x1 = x(b.to + 1) - (i < blocks.length - 1 ? 1 : 0); // 2px d'écart entre blocs
    const cur = week >= b.from && week <= b.to;
    const name = BLOCKS[b.phase].name;
    const end = monday(b.to); end.setDate(end.getDate() + 6);
    g += `<rect x="${x0}" y="${T}" width="${Math.max(1, x1 - x0)}" height="${BH}" rx="4" class="blk${cur ? ' cur' : week > b.to ? ' past' : ''}"/>`;
    const { short } = BLOCKS[b.phase];
    const fits = (t) => x1 - x0 > t.length * 6.5 + 8;
    const label = fits(name) ? name : fits(short) ? short : x1 - x0 > 14 ? short[0] : '';
    if (label) g += `<text x="${(x0 + x1) / 2}" y="${T + BH / 2 + 4}" text-anchor="middle" class="blk-label${cur ? ' cur' : ''}">${label}</text>`;
    const tip = `<strong>${name}</strong> · ${b.to - b.from + 1} semaine${b.to > b.from ? 's' : ''}<br>du ${day(monday(b.from))} au ${day(end)}<br>${BLOCKS[b.phase].note}`;
    g += `<rect x="${x0}" y="${T - 6}" width="${Math.max(1, x1 - x0)}" height="${BH + 12}" class="hit" data-tip="${esc(tip)}"/>`;
  });
  const xn = week >= first && week <= lastWeek ? x(week + 0.5) : null;
  if (xn != null) {
    g += `<line x1="${xn}" x2="${xn}" y1="${T - 4}" y2="${T + BH + 4}" class="now"/>`;
    g += `<text x="${Math.min(W - 30, Math.max(30, xn))}" y="${T - 9}" text-anchor="middle" class="axis value">Aujourd'hui</text>`;
  }
  // Objectifs au-dessus de la fin de leur plan (sauf s'ils chevauchent « Aujourd'hui »).
  plans.forEach((p) => {
    const xg = x(p.goalWeek + 1);
    const label = `🎯 ${p.goals.map((o) => o.level ?? o.grade).join(' · ')}`;
    if (xn != null && Math.abs(xg - xn) < 90) return;
    g += `<text x="${xg}" y="${T - 9}" text-anchor="end" class="axis value">${esc(label)}</text>`;
  });
  // Mois sous la frise (semaine où le mois commence), espacés d'au moins 30 px.
  const months = [];
  for (let w = first; w <= lastWeek; w++) {
    if (w === first || monday(w).getMonth() !== monday(w - 1).getMonth()) months.push({ xm: x(w), d: monday(w) });
  }
  if (months.length > 1 && months[1].xm - months[0].xm < 30) months.shift(); // mois de départ entamé
  let lastX = -99;
  for (const { xm, d } of months) {
    if (xm - lastX < 30 || xm > W - 16) continue;
    lastX = xm;
    g += `<text x="${xm}" y="${T + BH + 18}" class="axis">${d.toLocaleDateString('fr-FR', { month: 'short' })}</text>`;
  }
  return frame(W, H, g);
}

// Projet : point haut atteint à chaque séance, essais au-dessus de la barre.
export function projectChart(p) {
  const days = Object.keys(p.log || {}).sort().slice(-10);
  const W = 340, H = 120, L = 30, B = 20, T = 18;
  const ph = H - T - B;
  const step = (W - L) / Math.max(days.length, 4);
  const bw = Math.min(28, step - 2);
  const y = (v) => T + ph - (v / 100) * ph;
  let g = '';
  [50, 100].forEach((v) => {
    g += `<line x1="${L}" x2="${W}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${L - 6}" y="${y(v) + 3}" class="axis" text-anchor="end">${v === 100 ? 'Sommet' : '½'}</text>`;
  });
  days.forEach((d, i) => {
    const { tries = 0, high = 0 } = p.log[d];
    const x0 = L + i * step + (step - bw) / 2;
    const h = Math.max(3, (high / 100) * ph);
    const top = T + ph - h;
    const r = Math.min(4, h / 2, bw / 2);
    // Barre arrondie en haut seulement, posée sur la ligne de base.
    g += `<path d="M${x0},${T + ph} V${top + r} Q${x0},${top} ${x0 + r},${top} H${x0 + bw - r} Q${x0 + bw},${top} ${x0 + bw},${top + r} V${T + ph} Z" fill="var(--series-1)"${high ? '' : ' fill-opacity="0.35"'}/>`;
    g += `<text x="${x0 + bw / 2}" y="${top - 5}" text-anchor="middle" class="axis value">${high >= 100 ? '✓' : tries}</text>`;
    g += `<text x="${x0 + bw / 2}" y="${H - 5}" text-anchor="middle" class="axis">${parseYmd(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'numeric' })}</text>`;
    const tip = `<strong>${parseYmd(d).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}</strong><br>${tries} essai${tries > 1 ? 's' : ''}${high >= 100 ? ' · enchaîné 🎉' : high ? ` · point haut ${high} %` : ''}`;
    g += `<rect x="${L + i * step}" y="0" width="${step}" height="${H}" class="hit" data-tip="${esc(tip)}"/>`;
  });
  g += `<line x1="${L}" x2="${W}" y1="${T + ph}" y2="${T + ph}" class="grid"/>`;
  return `<h3>Point haut par séance <span class="muted small">· essais au-dessus</span></h3>${frame(W, H, g)}`;
}

function empty(text) {
  return `<p class="empty">${text}</p>`;
}

// Infobulle partagée : survol à la souris, appui au doigt.
export function bindTooltips(root) {
  let tip = document.getElementById('tooltip');
  root.addEventListener('pointerover', show);
  root.addEventListener('pointerdown', show);
  root.addEventListener('pointerout', (e) => { if (e.pointerType === 'mouse' && e.target.dataset?.tip) tip.hidden = true; });
  document.addEventListener('pointerdown', (e) => { if (!e.target.dataset?.tip) tip.hidden = true; });
  function show(e) {
    const t = e.target.closest?.('[data-tip]');
    if (!t) return;
    tip.innerHTML = t.dataset.tip;
    tip.hidden = false;
    const r = t.getBoundingClientRect();
    const tw = tip.offsetWidth;
    const left = Math.min(window.innerWidth - tw - 8, Math.max(8, r.left + r.width / 2 - tw / 2));
    tip.style.left = `${left}px`;
    tip.style.top = `${Math.max(8, r.top + window.scrollY - tip.offsetHeight - 8)}px`;
  }
}

// ---------- Statistiques d'escalade (données préparées par climbs.js) ----------
// Volume par semaine : enchaînés (plein) et en travail (clair), empilés.
export function volumeBars(rows) {
  if (!rows.some((r) => r.sent + r.work)) return empty('Aucune grimpe notée ces dernières semaines.');
  const W = 340, H = 150, L = 26, B = 22, T = 8;
  const max = Math.max(4, ...rows.map((r) => r.sent + r.work));
  const step = (W - L) / rows.length;
  const bw = Math.min(22, step * 0.6);
  const y = (v) => H - B - (v / max) * (H - B - T);
  let g = '';
  [0, Math.round(max / 2), max].forEach((v) => { g += `<line x1="${L}" x2="${W}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${L - 6}" y="${y(v) + 4}" class="axis" text-anchor="end">${v}</text>`; });
  rows.forEach((r, i) => {
    const x = L + i * step + (step - bw) / 2;
    const m = parseYmd(r.monday);
    if (r.sent) g += `<rect x="${x}" y="${y(r.sent)}" width="${bw}" height="${Math.max(0, y(0) - y(r.sent))}" rx="3" fill="var(--series-1)"/>`;
    if (r.work) g += `<rect x="${x}" y="${y(r.sent + r.work)}" width="${bw}" height="${Math.max(0, y(r.sent) - y(r.sent + r.work) - (r.sent ? 2 : 0))}" rx="3" fill="var(--series-1)" fill-opacity=".35"/>`;
    const tip = `Semaine du ${m.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })} : ${r.sent} enchaîné${r.sent > 1 ? 's' : ''}, ${r.work} en travail`;
    g += `<rect x="${L + i * step}" y="${T}" width="${step}" height="${H - B - T}" class="hit" data-tip="${esc(tip)}"/>`;
    if (i % 2 === (rows.length - 1) % 2) g += `<text x="${x + bw / 2}" y="${H - 6}" class="axis" text-anchor="middle">${m.getDate()}/${m.getMonth() + 1}</text>`;
  });
  return `<div class="legend"><span><i style="background:var(--series-1)"></i>Enchaînés</span><span><i style="background:var(--series-1);opacity:.35"></i>En travail</span></div>${frame(W, H, g)}`;
}

// Pyramide : enchaînés par niveau, dont flash en plus foncé.
export function levelPyramid(rows) {
  if (!rows.length) return empty('Aucune grimpe enchaînée sur cette période.');
  const max = Math.max(...rows.map((r) => r.sent));
  const W = 340, L = 56, R = 30, row = 24, H = rows.length * row + 4;
  const w = (n) => (n / Math.max(1, max)) * (W - L - R);
  let g = '';
  rows.forEach((r, i) => {
    const y0 = 2 + i * row;
    g += `<text x="${L - 8}" y="${y0 + 16}" class="axis" text-anchor="end">${esc(r.label)}</text>`;
    if (r.sent) {
      g += `<rect x="${L}" y="${y0 + 4}" width="${w(r.sent)}" height="${row - 8}" rx="4" fill="var(--series-1)" fill-opacity=".45"/>`;
      if (r.flash) g += `<rect x="${L}" y="${y0 + 4}" width="${w(r.flash)}" height="${row - 8}" rx="4" fill="var(--series-1)"/>`;
    }
    g += `<text x="${L + w(r.sent) + 6}" y="${y0 + 16}" class="axis value">${r.sent}</text>`;
    g += `<rect x="0" y="${y0}" width="${W}" height="${row}" class="hit" data-tip="${esc(`${r.label} : ${r.sent} enchaîné${r.sent > 1 ? 's' : ''}${r.flash ? `, dont ${r.flash} flash` : ''}`)}"/>`;
  });
  return `<div class="legend"><span><i style="background:var(--series-1)"></i>Flash</span><span><i style="background:var(--series-1);opacity:.45"></i>Enchaînés</span></div>${frame(W, H, g)}`;
}

// Niveau max enchaîné chaque mois.
export function monthlyBars(rows) {
  if (!rows.length) return empty('Pas encore de niveau max enchaîné.');
  const lo = Math.min(...rows.map((r) => r.rank)) - 1;
  const hi = Math.max(...rows.map((r) => r.rank));
  const W = 340, H = 140, B = 22, T = 18;
  const step = W / rows.length;
  const bw = Math.min(34, step * 0.6);
  const y = (v) => H - B - ((v - lo) / Math.max(1, hi - lo)) * (H - B - T);
  let g = '';
  rows.forEach((r, i) => {
    const x = i * step + (step - bw) / 2;
    const m = new Date(`${r.month}-01T12:00:00`);
    g += `<rect x="${x}" y="${y(r.rank)}" width="${bw}" height="${Math.max(2, y(lo) - y(r.rank))}" rx="4" fill="var(--series-1)" fill-opacity="${i === rows.length - 1 ? 1 : 0.55}"/>`;
    g += `<text x="${x + bw / 2}" y="${y(r.rank) - 5}" class="axis value" text-anchor="middle">${esc(r.label)}</text>`;
    g += `<text x="${x + bw / 2}" y="${H - 6}" class="axis" text-anchor="middle">${m.toLocaleDateString('fr-FR', { month: 'short' })}</text>`;
  });
  return frame(W, H, g);
}
