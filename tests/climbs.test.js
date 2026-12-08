import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_GYMS, buildSession, parseYmd } from '../js/program.js';
import { addClimb, climbAt, climbSummary, followClimb, monthlyMax, progressOf, pyramid, tick, weeklyVolume } from '../js/climbs.js';

const st = () => ({
  settings: { sessionsPerWeek: 4, startDate: '2026-10-26', times: { midi: '12:15', soir: '18:00', weekend: '10:00' }, access: { escalade: true, muscu: true }, gyms: structuredClone(DEFAULT_GYMS), climbGym: 'g1' },
  adapt: { escalade: 1, muscu: 1, cardio: 1, gradeIdx: 3 }, logs: [], moves: {}, climbs: [], projects: [], checks: {}, progress: {},
});

test('repère d\'un passage : niveau de la salle du moment ou cotation', () => {
  const s = st();
  assert.deepEqual(climbAt(s.settings, 'bloc', 'Rose'), { gym: 'g1', level: 'Rose', grade: '6b' });
  assert.deepEqual(climbAt(s.settings, 'voie', '6a+'), { grade: '6a+' });
  assert.equal(climbAt(s.settings, 'bloc', 'Rose à Rouge'), null);
});

test('cocher les blocs d\'un exercice : grimpes au carnet, exercice fait au dernier', () => {
  const s = st();
  const session = buildSession('bloc', parseYmd('2026-11-25'), s);
  const i = session.exercises.findIndex((e) => e.name === 'Blocs au niveau');
  const e = session.exercises[i];
  const id = '2026-11-25#1';
  tick(s, id, i, e, 0, '2026-11-25');
  tick(s, id, i, e, 2, '2026-11-25');
  assert.equal(progressOf(s, id, i, e), 3);
  assert.equal(s.climbs.length, 3);
  assert.ok(s.climbs.every((c) => c.style === 'enchaine' && c.gym === 'g1' && c.level));
  tick(s, id, i, e, 2, '2026-11-25'); // re-toucher le dernier le décoche
  assert.equal(progressOf(s, id, i, e), 2);
  // Une grimpe saisie à la main (« autre ») compte aussi.
  addClimb(s, { date: '2026-11-25', kind: 'bloc', grade: '6a', style: 'travail', src: `${id}|${i}` });
  assert.equal(progressOf(s, id, i, e), 3);
  tick(s, id, i, e, e.sets - 1, '2026-11-25');
  assert.ok(s.checks[id].includes(i));
  // Projet : un compteur d'essais, rien au carnet.
  const j = session.exercises.findIndex((x) => x.info === 'projet');
  tick(s, id, j, session.exercises[j], 1, '2026-11-25');
  assert.equal(progressOf(s, id, j, session.exercises[j]), 2);
  assert.equal(s.climbs.filter((c) => c.src === `${id}|${j}`).length, 0);
});

test('grimpe en travail suivie comme projet, avec ses essais', () => {
  const s = st();
  const c = addClimb(s, { date: '2026-12-08', kind: 'bloc', gym: 'g1', level: 'Rouge', grade: '6c', style: 'travail', tries: 4, name: 'Le dévers' });
  const p = followClimb(s, c.id);
  assert.equal(p.name, 'Le dévers');
  assert.equal(p.level, 'Rouge');
  assert.equal(p.log['2026-12-08'].tries, 4);
  assert.equal(s.climbs[0].follow, p.id);
});

test('statistiques : volume, pyramide par salle, max par mois, taux de flash', () => {
  const s = st();
  const add = (date, kind, extra) => addClimb(s, { date, kind, ...extra });
  add('2026-12-01', 'bloc', { gym: 'g1', level: 'Bleu', grade: '5c', style: 'flash' });
  add('2026-12-02', 'bloc', { gym: 'g1', level: 'Rose', grade: '6b', style: 'enchaine' });
  add('2026-12-02', 'bloc', { gym: 'g1', level: 'Rouge', grade: '6c', style: 'travail' });
  add('2026-12-03', 'bloc', { gym: 'g2', level: '6', grade: '6b', style: 'enchaine' });
  add('2026-11-10', 'voie', { grade: '6a+', style: 'enchaine' });
  const vol = weeklyVolume(s.climbs.filter((c) => c.kind === 'bloc'), 4, parseYmd('2026-12-04'));
  assert.deepEqual(vol.at(-1), { monday: '2026-11-30', sent: 3, work: 1 });
  const pyr = pyramid(s.climbs, s.settings, 'bloc', 'g1');
  assert.deepEqual(pyr.map((r) => [r.label, r.sent]), [['Rose', 1], ['Violet', 0], ['Bleu', 1]]);
  assert.deepEqual(pyramid(s.climbs, s.settings, 'bloc').map((r) => r.label), ['6b', '6a+', '6a', '5c'], 'toutes salles : en cotation');
  assert.deepEqual(monthlyMax(s.climbs, s.settings, 'bloc', 'g1').map((m) => m.label), ['Rose']);
  assert.equal(climbSummary(s.climbs).flashRate, 25);
});
