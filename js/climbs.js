// Carnet d'escalade : grimpes notées librement ou cochées dans une séance, et statistiques.
// state.climbs = [{ id, date, kind: 'bloc' | 'voie', grade, gym?, level?, style: 'flash' | 'enchaine' | 'travail',
//   tries?, name?, src? (séance « date#index|exercice »), auto? (coché, pas saisi), project? (croix d'un projet), follow? (projet suivi) }]
import { GRADES, SCALE, gymOf, levelGrade, statGrade } from './program.js';
import { addProject, logTry } from './projects.js';

export const CLIMB_STYLES = { flash: 'Flash', enchaine: 'Enchaîné', travail: 'En travail' };
export const sent = (c) => c.style === 'flash' || c.style === 'enchaine';
const newId = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

// Repère d'un passage prescrit : niveau de la salle du moment (« Rose ») ou cotation (« 6a »).
export function climbAt(settings, kind, target) {
  const gymId = settings.climbGym || settings.gyms?.[0]?.id;
  if (kind === 'bloc' && target && levelGrade(settings, gymId, target)) return { gym: gymId, level: target, grade: statGrade(levelGrade(settings, gymId, target)) };
  if (SCALE.includes(target)) return { grade: statGrade(target) };
  return null;
}

export function addClimb(state, fields) {
  const c = { id: newId(), ...fields };
  Object.keys(c).forEach((k) => { if (c[k] === undefined || c[k] === '' || c[k] === null) delete c[k]; });
  state.climbs = [...(state.climbs || []), c].sort((a, b) => a.date.localeCompare(b.date));
  return c;
}

export function removeClimb(state, id) {
  state.climbs = (state.climbs || []).filter((c) => c.id !== id);
}

// ---------- Passages cochés dans une séance ----------
const srcOf = (id, i) => `${id}|${i}`;

// Passages faits sur un exercice : les grimpes liées au carnet, sinon le compteur de la séance.
export function progressOf(state, id, i, e) {
  if (e.climb?.log) return (state.climbs || []).filter((c) => c.src === srcOf(id, i)).length;
  return state.progress?.[id]?.[i] || 0;
}

// Coche (ou décoche) le passage k : le compteur va à k + 1, ou à k si c'était le dernier coché.
// Pour un exercice noté au carnet, chaque passage coché y ajoute une grimpe enchaînée au niveau prévu.
export function tick(state, id, i, e, k, date) {
  const done = progressOf(state, id, i, e);
  const want = k + 1 === done ? k : k + 1;
  if (e.climb?.log) {
    const mine = (state.climbs || []).filter((c) => c.src === srcOf(id, i));
    if (want > done) {
      for (let n = done; n < want; n++) {
        const target = e.setLabels?.[n] ?? e.climb.target;
        addClimb(state, { date, kind: e.climb.kind, ...(climbAt(state.settings, e.climb.kind, target) || { grade: GRADES[state.adapt?.gradeIdx ?? 3] }), style: 'enchaine', src: srcOf(id, i), auto: true });
      }
    } else {
      // Les grimpes cochées partent d'abord, puis celles saisies à la main.
      const drop = [...mine.filter((c) => c.auto), ...mine.filter((c) => !c.auto)].reverse().slice(0, done - want).map((c) => c.id);
      state.climbs = state.climbs.filter((c) => !drop.includes(c.id));
    }
  } else {
    state.progress = { ...(state.progress || {}), [id]: { ...(state.progress?.[id] || {}), [i]: want } };
    if (!want) delete state.progress[id][i];
  }
  syncCheck(state, id, i, e);
  return want;
}

// Exercice coché quand tous ses passages sont faits.
export function syncCheck(state, id, i, e) {
  const list = new Set(state.checks?.[id] || []);
  if (progressOf(state, id, i, e) >= e.sets) list.add(i); else list.delete(i);
  state.checks = { ...(state.checks || {}), [id]: [...list] };
}

// ---------- Projet suivi depuis une grimpe en travail ----------
export function followClimb(state, climbId, { name, place = '', notes = '' } = {}) {
  const c = (state.climbs || []).find((x) => x.id === climbId);
  if (!c) return null;
  const p = addProject(state, { name: name || c.name || '', kind: c.kind, grade: c.grade, gym: c.gym, level: c.level, place, notes }, c.date);
  if (c.tries) logTry(state, p.id, c.date, { delta: c.tries });
  state.climbs = state.climbs.map((x) => (x.id === climbId ? { ...x, follow: p.id } : x));
  return state.projects.find((x) => x.id === p.id);
}

// ---------- Statistiques ----------
const mondayYmd = (d) => {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
};
const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };

// Grimpes d'une sélection : « voie », ou « bloc » dans une salle (gym) ou toutes salles confondues (gym = null).
export function selectClimbs(climbs, kind, gym = null) {
  return (climbs || []).filter((c) => c.kind === kind && (!gym || c.gym === gym));
}

// Nombre de grimpes par semaine (les plus récentes à droite), enchaînées et en travail.
export function weeklyVolume(climbs, weeks = 8, today = new Date()) {
  const start = parse(mondayYmd(today));
  start.setDate(start.getDate() - (weeks - 1) * 7);
  const out = Array.from({ length: weeks }, (_, w) => {
    const d = new Date(start); d.setDate(d.getDate() + w * 7);
    return { monday: mondayYmd(d), sent: 0, work: 0 };
  });
  climbs.forEach((c) => {
    const row = out.find((r) => r.monday === mondayYmd(parse(c.date)));
    if (row) row[sent(c) ? 'sent' : 'work'] += 1;
  });
  return out;
}

// Pyramide : enchaînés par niveau (niveaux de la salle pour le bloc d'une salle, cotations sinon), du plus dur au plus facile.
export function pyramid(climbs, settings, kind, gym = null, since = null) {
  const list = selectClimbs(climbs, kind, gym).filter((c) => sent(c) && (!since || c.date >= since));
  const labels = kind === 'bloc' && gym ? (gymOf(settings, gym)?.levels || []).map((l) => l.name) : GRADES;
  const key = (c) => (kind === 'bloc' && gym ? c.level : statGrade(c.grade));
  const rows = labels.map((label) => ({ label, sent: list.filter((c) => key(c) === label).length, flash: list.filter((c) => key(c) === label && c.style === 'flash').length }));
  const first = rows.findIndex((r) => r.sent);
  const last = rows.length - 1 - [...rows].reverse().findIndex((r) => r.sent);
  return first < 0 ? [] : rows.slice(first, last + 1).reverse();
}

// Niveau max enchaîné par mois (les 6 derniers mois qui ont des grimpes).
export function monthlyMax(climbs, settings, kind, gym = null, months = 6) {
  const list = selectClimbs(climbs, kind, gym).filter(sent);
  const levels = kind === 'bloc' && gym ? (gymOf(settings, gym)?.levels || []).map((l) => l.name) : null;
  const rank = (c) => (levels ? levels.indexOf(c.level) : GRADES.indexOf(statGrade(c.grade)));
  const byMonth = {};
  list.forEach((c) => {
    const m = c.date.slice(0, 7);
    if (!byMonth[m] || rank(c) > rank(byMonth[m])) byMonth[m] = c;
  });
  return Object.keys(byMonth).sort().slice(-months).map((m) => ({ month: m, label: levels ? byMonth[m].level : statGrade(byMonth[m].grade), rank: rank(byMonth[m]) }));
}

export function climbSummary(climbs, since = null) {
  const list = (climbs || []).filter((c) => !since || c.date >= since);
  const sends = list.filter(sent);
  return {
    total: list.length,
    sends: sends.length,
    work: list.length - sends.length,
    flashRate: sends.length ? Math.round((sends.filter((c) => c.style === 'flash').length / sends.length) * 100) : null,
    days: new Set(list.map((c) => c.date)).size,
  };
}
