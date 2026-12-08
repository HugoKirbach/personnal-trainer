import test from 'node:test';
import assert from 'node:assert/strict';
import { benchDue, latestBench, prescriptions, referenceSession, vmaFromCooper, durationLabel, fmtDuration, resolveKey, SCHEDULES, TEMPLATE_KEYS, adapt, buildSession, mondayOf, weekInfo, weekSessions, ymd, parseYmd, activePains, addPains, healPain, strainOf, ZONES, absSession, recordBench, formLevel, setForm, routineSession, setSlot, setSwap, swapChoices, SWAP_INFOS, DURATION_CHOICES, allocateBlocks, seasonPlans, blockAt, seasonStatus, withLevels, nearestLevel, DEFAULT_GYMS, goalGrade, statGrade, planningMonday, moveSession, setGymDay, repriseWeek, setClimbChoice, adaptFromClimbs, GRADES } from '../js/program.js';

const baseState = () => ({
  settings: { sessionsPerWeek: 4, startDate: '2026-10-26', times: { midi: '12:15', soir: '18:00', weekend: '10:00' }, access: { escalade: true, muscu: true } },
  adapt: { escalade: 1, muscu: 1, cardio: 1, gradeIdx: 3 },
  logs: [],
  moves: {},
});

test('mondayOf renvoie le lundi de la semaine', () => {
  assert.equal(ymd(mondayOf(parseYmd('2026-11-01'))), '2026-10-26'); // dimanche
  assert.equal(ymd(mondayOf(parseYmd('2026-10-26'))), '2026-10-26');
});

test('cycle de 4 semaines avec décharge en semaine 4', () => {
  const s = '2026-10-26';
  assert.equal(weekInfo(parseYmd('2026-10-27'), s).week, 1);
  assert.equal(weekInfo(parseYmd('2026-11-16'), s).phase.name, 'Décharge');
  assert.equal(weekInfo(parseYmd('2026-11-23'), s).cycle, 2);
  assert.ok(weekInfo(parseYmd('2026-11-16'), s).mult < weekInfo(parseYmd('2026-11-09'), s).mult);
});

test('chaque répartition donne le bon nombre de séances, sans escalade deux jours de suite', () => {
  for (const n of [3, 4, 5]) {
    const st = { ...baseState(), settings: { ...baseState().settings, sessionsPerWeek: n } };
    const list = weekSessions(parseYmd('2026-10-26'), st);
    assert.equal(list.length, n);
    const climbDays = list.filter((x) => x.type === 'escalade').map((x) => x.day).sort();
    for (let i = 1; i < climbDays.length; i++) assert.ok(climbDays[i] - climbDays[i - 1] > 1);
  }
});

test('tous les modèles produisent des exercices valides', () => {
  const st = baseState();
  for (const key of TEMPLATE_KEYS) {
    for (const d of ['2026-10-27', '2026-11-30', '2026-12-14']) {
      const s = buildSession(key, parseYmd(d), st);
      assert.ok(s.exercises.length >= 3, key);
      s.exercises.forEach((e) => {
        assert.ok(e.name && e.detail, key);
        assert.ok(!/undefined|NaN/.test(e.detail), `${key} : ${e.detail}`);
      });
    }
  }
});

test('pas de poutre avant la semaine 5', () => {
  const st = baseState();
  const early = buildSession('bloc', parseYmd('2026-11-04'), st);
  const later = buildSession('bloc', parseYmd('2026-11-25'), st);
  assert.ok(!early.exercises.some((e) => e.info === 'poutre'));
  assert.ok(later.exercises.some((e) => e.info === 'poutre'));
  assert.ok(early.notes.some((n) => n.includes('poutre')));
});

test('un déplacement ne touche que la semaine concernée', () => {
  const st = baseState();
  st.moves['2026-10-26'] = { 0: 1 };
  assert.equal(weekSessions(parseYmd('2026-10-26'), st)[0].day, 1);
  assert.equal(weekSessions(parseYmd('2026-11-02'), st)[0].day, 0);
});

test('adaptation : facile augmente, dur et douleur allègent', () => {
  const st = baseState();
  const push = (l) => { st.logs.push(l); return adapt(st, l); };
  push({ type: 'muscu', feeling: 'facile', completed: true });
  assert.equal(st.adapt.muscu, 1.05);
  push({ type: 'cardio', feeling: 'ok', completed: false });
  assert.equal(st.adapt.cardio, 0.93);
  push({ type: 'escalade', feeling: 'facile', completed: true });
  push({ type: 'escalade', feeling: 'facile', completed: true });
  assert.equal(st.adapt.gradeIdx, 4);
  const msgs = push({ type: 'escalade', feeling: 'ok', completed: true, pain: true });
  assert.equal(st.adapt.gradeIdx, 3);
  assert.ok(msgs.some((m) => m.includes('Douleur')));
});

test('le volume reste dans les bornes', () => {
  const st = baseState();
  for (let i = 0; i < 30; i++) { const l = { type: 'muscu', feeling: 'dur', completed: false }; st.logs.push(l); adapt(st, l); }
  assert.equal(st.adapt.muscu, 0.7);
});

test('la séance de 5 jours comprend du fractionné', () => {
  assert.ok(SCHEDULES[5].some((s) => s.key === 'fractionne'));
});

const homeState = () => ({ ...baseState(), settings: { ...baseState().settings, access: { escalade: false, muscu: false } } });

test('sans abonnement, toutes les séances passent à la maison', () => {
  for (const n of [3, 4, 5]) {
    const st = homeState();
    st.settings.sessionsPerWeek = n;
    weekSessions(parseYmd('2026-10-26'), st).forEach((s) => {
      if (s.type !== 'cardio') assert.ok(s.home, `${s.key} devrait être à la maison`);
    });
  }
  const mixed = baseState();
  mixed.settings.access = { escalade: true, muscu: false };
  assert.equal(resolveKey('bloc', mixed), 'bloc');
  assert.equal(resolveKey('haut', mixed), 'hautMaison');
});

test('aucun dips dans les séances maison et express', () => {
  const st = homeState();
  for (const key of TEMPLATE_KEYS) {
    for (const express of [false, true]) {
      const s = buildSession(key, parseYmd('2026-12-02'), st, express);
      if (!s.home) continue;
      s.exercises.forEach((e) => assert.ok(!/dips/i.test(e.name), `${s.variant} : ${e.name}`));
    }
  }
});

test('la version express dure entre 20 et 30 minutes', () => {
  const st = baseState();
  for (const key of TEMPLATE_KEYS.filter((k) => !k.startsWith('express'))) {
    const s = buildSession(key, parseYmd('2026-10-28'), st, true);
    assert.ok(s.express && s.variant.startsWith('express'));
    const min = Number(s.duration.match(/\d+/)[0]);
    assert.ok(min >= 20 && min <= 30, `${key} : ${s.duration}`);
  }
});

test('le mode express est mémorisé par séance', () => {
  const st = baseState();
  st.express = { '2026-10-28#1': true };
  const list = weekSessions(parseYmd('2026-10-26'), st);
  assert.ok(list[1].express);
  assert.ok(!list[0].express);
});

test('une séance d\'escalade maison ne change pas le niveau cible', () => {
  const st = baseState();
  for (let i = 0; i < 3; i++) { const l = { type: 'escalade', feeling: 'facile', completed: true, home: true }; st.logs.push(l); adapt(st, l); }
  assert.equal(st.adapt.gradeIdx, 3);
});

test('chaque exercice a une durée, un repos avant le suivant et une fiche tuto valide', async () => {
  const { GUIDES } = await import('../js/guides.js');
  const st = baseState();
  for (const key of TEMPLATE_KEYS) {
    for (const d of ['2026-10-27', '2026-11-25']) {
      const s = buildSession(key, parseYmd(d), st);
      assert.ok(s.totalSeconds > 0 && s.duration, key);
      s.exercises.forEach((e, i) => {
        assert.ok(e.seconds > 0, `${key} : ${e.name}`);
        if (i === s.exercises.length - 1) assert.equal(e.restAfter, 0);
        [].concat(e.info || []).forEach((id) => assert.ok(GUIDES[id], `fiche manquante : ${id}`));
        (e.circuit || []).forEach((c) => [].concat(c.info || []).forEach((id) => assert.ok(GUIDES[id], `fiche manquante : ${id}`)));
      });
      const total = s.exercises.reduce((t, e) => t + e.seconds + e.restAfter, 0);
      assert.equal(total, s.totalSeconds);
    }
  }
});

test('format des durées', () => {
  assert.equal(fmtDuration(45), '45 s');
  assert.equal(fmtDuration(90), '1 min 30');
  assert.equal(fmtDuration(120), '2 min');
  assert.equal(durationLabel(65 * 60), '1h05');
  assert.equal(durationLabel(60 * 60), '1h');
  assert.equal(durationLabel(47 * 60), '45 min');
});

test('les séances maison n\'utilisent qu\'un seul haltère de 10 kg max et un gilet de 8 kg max', () => {
  const st = homeState();
  st.benchmarks = [{ date: '2026-10-25', pullups: 25, pushups: 60, gripper: 60 }];
  for (const key of TEMPLATE_KEYS) {
    for (const express of [false, true]) {
      const s = buildSession(key, parseYmd('2026-12-02'), st, express);
      if (!s.home) continue;
      s.exercises.forEach((e) => {
        const text = `${e.name} ${e.detail}`.replace(/pince à \d+\skg/g, '');
        assert.ok(!/haltères/i.test(text), `${s.variant} : ${text}`);
        for (const m of text.matchAll(/(\d+)\skg/g)) assert.ok(Number(m[1]) <= 10, `${s.variant} : ${text}`);
        for (const m of text.matchAll(/gilet à (\d+)\skg/g)) assert.ok(Number(m[1]) >= 4 && Number(m[1]) <= 8, text);
      });
    }
  }
});

test('la prise de référence adapte répétitions, charges et allures', () => {
  const st = homeState();
  const before = buildSession('blocMaison', parseYmd('2026-10-28'), st);
  assert.ok(before.exercises.some((e) => e.name === 'Tractions' && e.reps === '5 à 8'));
  st.benchmarks = [{ date: '2026-10-25', pullups: 8, hang: 50, gripper: 40, plank: 100, squat: 30, pushups: 20, cooper: 2600 }];
  const after = buildSession('blocMaison', parseYmd('2026-10-28'), st);
  assert.ok(after.exercises.some((e) => e.name === 'Tractions' && e.reps === '4 à 6'));
  assert.equal(after.exercises.find((e) => e.name === 'Suspensions actives').work, 25);
  assert.match(after.exercises.find((e) => e.info === 'pince').detail, /28\skg/);
  const p = prescriptions(latestBench(st));
  assert.equal(p.plank, 60);
  assert.equal(p.squatReps, 18);
  assert.equal(vmaFromCooper(2600), 13.4);
  assert.match(buildSession('fractionne', parseYmd('2026-10-28'), st).exercises[1].detail, /13,4 km\/h/);
  st.benchmarks.push({ date: '2026-11-22', pullups: 12 });
  const strong = buildSession('blocMaison', parseYmd('2026-11-25'), st);
  assert.ok(strong.exercises.some((e) => e.name === 'Tractions lestées'));
  assert.equal(latestBench(st).hang, 50, 'un test sauté garde l\'ancienne valeur');
});

test('rappel de prise de référence toutes les 4 semaines', () => {
  const st = homeState();
  assert.equal(benchDue(st, parseYmd('2026-10-25')).due, true);
  st.benchmarks = [{ date: '2026-10-25', pullups: 8 }];
  assert.equal(benchDue(st, parseYmd('2026-11-10')).due, false);
  assert.equal(benchDue(st, parseYmd('2026-11-10')).inDays, 12);
  assert.equal(benchDue(st, parseYmd('2026-11-22')).due, true);
});

test('la séance de référence contient tous les tests', () => {
  const r = referenceSession(parseYmd('2026-10-25'), homeState());
  const tests = r.exercises.map((e) => e.test).filter(Boolean);
  assert.deepEqual(tests, ['pushups', 'pullups', 'hang', 'gripper', 'plank', 'squat', 'cooper']);
  assert.equal(r.index, 'ref');
});

// ---------- Carnet de charges ----------
const withLifts = (lifts) => ({ ...homeState(), lifts });

test('le carnet de charges fait progresser la charge de l\'haltère, sans dépasser 10 kg', () => {
  const full = (kg) => [{ reps: 15, kg }, { reps: 15, kg }, { reps: 15, kg }];
  let s = buildSession('hautMaison', parseYmd('2026-11-04'), withLifts({ 'Oiseau un bras': [{ date: '2026-10-28', sets: full(3) }] }));
  let e = s.exercises.find((x) => x.name === 'Oiseau un bras');
  assert.equal(e.lift.target.kg, 4);
  assert.equal(e.lift.target.reps, 12);
  assert.match(e.detail, /haltère à 4\skg/);
  s = buildSession('hautMaison', parseYmd('2026-11-04'), withLifts({ 'Rowing haltère un bras': [{ date: '2026-10-28', sets: full(10) }] }));
  e = s.exercises.find((x) => x.name === 'Rowing haltère un bras');
  assert.equal(e.lift.target.kg, 10);
  assert.match(e.lift.target.reason, /charge max/);
});

test('le carnet propose une répétition de plus quand la fourchette n\'est pas atteinte', () => {
  const s = buildSession('hautMaison', parseYmd('2026-11-04'), withLifts({ 'Curl un bras': [{ date: '2026-10-28', sets: [{ reps: 9, kg: 7 }, { reps: 8, kg: 7 }] }] }));
  const e = s.exercises.find((x) => x.name === 'Curl un bras');
  assert.deepEqual([e.lift.target.reps, e.lift.target.kg], [9, 7]);
});

test('en semaine de décharge, la charge ne monte pas', () => {
  const lifts = { 'Oiseau un bras': [{ date: '2026-11-09', sets: [{ reps: 15, kg: 3 }, { reps: 15, kg: 3 }] }] };
  const s = buildSession('hautMaison', parseYmd('2026-11-18'), withLifts(lifts));
  assert.equal(s.phase.name, 'Décharge');
  assert.equal(s.exercises.find((x) => x.name === 'Oiseau un bras').lift.target.kg, 3);
});

test('une nouvelle prise de référence recale le gilet des tractions lestées', () => {
  const st = withLifts({ 'Tractions lestées': [{ date: '2026-11-25', sets: [{ reps: 5, kg: 7 }, { reps: 5, kg: 7 }] }] });
  st.benchmarks = [{ date: '2026-11-22', pullups: 12 }];
  const pick = () => buildSession('blocMaison', parseYmd('2026-12-02'), st).exercises.find((x) => x.name === 'Tractions lestées');
  assert.equal(pick().lift.target.kg, 8, 'progression depuis la dernière séance');
  st.benchmarks.push({ date: '2026-11-30', pullups: 13 });
  assert.equal(pick().lift.target.kg, 6, 'recalé sur la référence (13 tractions → 6 kg)');
});

test('pas de carnet de charges pour la grimpe en salle ni la prise de référence', () => {
  const st = baseState();
  ['bloc', 'voie'].forEach((k) => buildSession(k, parseYmd('2026-11-25'), st).exercises.forEach((e) => assert.equal(e.lift, null, `${k} : ${e.name}`)));
  referenceSession(parseYmd('2026-11-25'), st).exercises.forEach((e) => assert.equal(e.lift, null));
  assert.ok(buildSession('haut', parseYmd('2026-11-25'), st).exercises.some((e) => e.lift && e.load?.tool === 'charge'));
});

test('les charges maison restent dans le matériel d\'Hugo', () => {
  const st = homeState();
  st.benchmarks = [{ date: '2026-10-25', pullups: 30, pushups: 60, gripper: 90 }];
  for (const key of TEMPLATE_KEYS) {
    const s = buildSession(key, parseYmd('2026-12-02'), st);
    if (!s.home) continue;
    s.exercises.filter((e) => e.load).forEach((e) => {
      const { kg, min, max, tool } = e.load;
      assert.ok(kg == null || (kg >= min && kg <= max), `${s.variant} : ${e.name} ${kg}`);
      assert.ok({ haltère: [2, 10], gilet: [4, 8], pince: [5, 60] }[tool].join() === [min, max].join(), `${e.name} : ${tool}`);
    });
  }
});

// ---------- Douleurs ----------
test('une douleur aux doigts retire poutre, suspensions et pince pendant 7 jours', () => {
  const st = homeState();
  addPains(st, ['doigts'], '2026-11-25');
  assert.deepEqual(activePains(st, '2026-12-01'), { doigts: '2026-12-01' });
  assert.deepEqual(activePains(st, '2026-12-02'), {});
  const s = buildSession('blocMaison', parseYmd('2026-11-25'), st);
  const infos = s.exercises.flatMap((e) => [].concat(e.info || []));
  ['suspensions', 'pince', 'poutre'].forEach((i) => assert.ok(!infos.includes(i), i));
  assert.ok(s.exercises.some((e) => e.name === 'Tractions lestées'), 'les tractions restent');
  assert.ok(s.notes[0].includes('Douleur signalée (doigts)'));
  const gym = buildSession('bloc', parseYmd('2026-11-25'), { ...st, settings: baseState().settings });
  assert.ok(!gym.exercises.some((e) => ['projet', 'poutre', 'bloc-niveau'].includes(e.info)));
  assert.ok(gym.notes.some((n) => n.includes('grimpe facile')));
  assert.ok(buildSession('blocMaison', parseYmd('2026-12-02'), st).exercises.some((e) => e.info === 'suspensions'), 'de retour après 7 jours');
});

test('dans un circuit, seuls les exercices douloureux sont retirés', () => {
  const st = homeState();
  addPains(st, ['doigts'], '2026-10-28');
  const s = buildSession('voieMaison', parseYmd('2026-10-28'), st);
  const circuit = s.exercises.find((e) => e.name === 'Circuit endurance');
  assert.deepEqual(circuit.circuit.map((c) => c.name), ['Tractions', 'Pompes', 'Planche']);
  assert.ok(!circuit.detail.includes('suspendu'));
});

test('si tout est retiré, la séance devient de la mobilité douce', () => {
  const st = baseState();
  addPains(st, ['genou'], '2026-10-27');
  const s = buildSession('fractionne', parseYmd('2026-10-27'), st);
  assert.equal(s.exercises.length, 1);
  assert.match(s.exercises[0].name, /Mobilité douce/);
});

test('« ça va mieux » rend la zone disponible dès le jour même', () => {
  const st = homeState();
  addPains(st, ['epaule', 'nuque'], '2026-11-20');
  healPain(st, 'epaule', '2026-11-23');
  assert.deepEqual(Object.keys(activePains(st, '2026-11-22')).sort(), ['epaule', 'nuque']);
  assert.deepEqual(Object.keys(activePains(st, '2026-11-23')), ['nuque']);
  healPain(st, 'nuque', '2026-11-20');
  assert.equal(st.pains.length, 1);
});

test('les zones de douleur sont reconnues pour chaque fiche concernée', async () => {
  const { GUIDES } = await import('../js/guides.js');
  ['poutre', 'tractions', 'goblet-squat', 'course-endurance'].forEach((i) => assert.ok(strainOf(i).length, i));
  assert.deepEqual(strainOf(['mobilite', 'etirements-grimpe', 'face-pull']), []);
  strainOf(Object.keys(GUIDES)).forEach((z) => assert.ok(ZONES[z], z));
});

// ---------- Parcours abdos ----------
test('le parcours abdos passe en version maison sans abonnement de muscu', () => {
  const home = absSession(parseYmd('2026-11-11'), homeState());
  const gym = absSession(parseYmd('2026-11-11'), baseState());
  assert.ok(home.home && home.bonus && home.index === 'abs');
  assert.ok(!gym.home && gym.bonus);
  const names = (s) => s.exercises.flatMap((e) => [e.name, ...(e.circuit || []).map((c) => c.name)]).join(' ');
  assert.ok(!/poulie|chaise romaine|banc|roue/i.test(names(home)), names(home));
  assert.match(names(gym), /poulie/);
  const min = Number(home.duration.match(/\d+/)[0]);
  assert.ok(min >= 20 && min <= 40, home.duration);
});

test('le parcours abdos maison ménage la nuque : pas de crunch classique', () => {
  const s = absSession(parseYmd('2026-11-11'), homeState());
  const comps = s.exercises.flatMap((e) => e.circuit || [e]);
  assert.ok(comps.some((c) => c.info === 'crunch-inverse'));
  assert.ok(!comps.some((c) => /^crunch$/i.test(c.name)));
});

test('un résultat de test saisi en séance complète la prise de référence du jour', () => {
  const st = homeState();
  st.benchmarks = [{ date: '2026-10-25', pullups: 8 }];
  recordBench(st, '2026-11-22', 'pushups', 30);
  recordBench(st, '2026-11-22', 'hang', 42);
  recordBench(st, '2026-11-22', 'hang', 45);
  assert.deepEqual(st.benchmarks.at(-1), { date: '2026-11-22', pushups: 30, hang: 45 });
  assert.equal(st.benchmarks.length, 2);
  assert.equal(latestBench(st).pullups, 8);
});

// ---------- Course décochée ----------
const noRun = (muscu) => ({ ...baseState(), settings: { ...baseState().settings, access: { escalade: false, muscu, course: false } } });
const RUN_INFO = ['course-endurance', 'fractionne-30-30', 'test-cooper'];

test('sans course, aucune séance ne fait courir', () => {
  for (const muscu of [false, true]) {
    for (const n of [3, 4, 5]) {
      const st = noRun(muscu);
      st.settings.sessionsPerWeek = n;
      for (const express of [false, true]) {
        if (express) st.express = Object.fromEntries(weekSessions(parseYmd('2026-11-09'), st).map((s) => [`${s.date}#${s.index}`, true]));
        weekSessions(parseYmd('2026-11-09'), st).forEach((s) => {
          s.exercises.forEach((e) => assert.ok(![].concat(e.info).some((i) => RUN_INFO.includes(i)), `${s.variant} : ${e.name}`));
          assert.ok(!/course/i.test(s.title), s.title);
        });
      }
    }
    assert.ok(!referenceSession(parseYmd('2026-11-09'), noRun(muscu)).exercises.some((e) => e.test === 'cooper'));
  }
});

test('sans course : vélo ou rameur en salle, circuit cardio à la maison', () => {
  assert.equal(resolveKey('fractionne', noRun(true)), 'fractionneVelo');
  assert.equal(resolveKey('fractionne', noRun(false)), 'cardioMaison');
  assert.equal(resolveKey('fractionne', baseState()), 'fractionne');
  const bas = buildSession('bas', parseYmd('2026-11-11'), noRun(true));
  assert.ok(bas.exercises.some((e) => e.info === 'cardio-machine'));
  const home = buildSession('basMaison', parseYmd('2026-11-11'), noRun(false));
  const cardio = home.exercises.at(-1);
  assert.equal(cardio.innerLabels.length, cardio.inner.rounds);
  assert.equal(home.title, 'Bas du corps à la maison et cardio');
});

test('la version express sans course dure entre 20 et 30 minutes', () => {
  const s = buildSession('fractionne', parseYmd('2026-10-28'), noRun(false), true);
  assert.equal(s.variant, 'expressCardio');
  const min = Number(s.duration.match(/\d+/)[0]);
  assert.ok(min >= 20 && min <= 30, s.duration);
});

test('état de forme : petite forme allège, grande forme ajoute une série bonus', () => {
  const st = { ...baseState(), access: undefined };
  st.settings.access = { escalade: false, muscu: false };
  const day = parseYmd('2026-10-26'); // semaine 1, haut du corps à la maison
  const base = buildSession('haut', day, st);
  setForm(st, '2026-10-26', { sleep: 0, energy: 1, sore: 1 });
  assert.equal(formLevel(st, '2026-10-26'), 'low');
  const low = buildSession('haut', day, st);
  assert.equal(low.form, 'low');
  base.exercises.forEach((e, i) => {
    if (e.sets >= 2 && !e.setLabels) assert.equal(low.exercises[i].sets, e.sets - 1, e.name);
  });
  assert.ok(low.totalSeconds < base.totalSeconds);
  assert.ok(low.notes.some((n) => n.startsWith('Petite forme')));
  setForm(st, '2026-10-26', { sleep: 2, energy: 2, sore: 2 });
  const high = buildSession('haut', day, st);
  const bonus = high.exercises.filter((e, i) => e.sets === base.exercises[i].sets + 1);
  assert.equal(bonus.length, 2);
  assert.ok(high.notes.some((n) => n.includes('série bonus')));
  // Grimpe en salle : pas de série bonus sur ce qui charge les doigts.
  const gym = { ...baseState() };
  setForm(gym, '2026-10-28', { sleep: 2, energy: 2, sore: 2 });
  const bloc = buildSession('bloc', parseYmd('2026-10-28'), gym);
  const blocBase = buildSession('bloc', parseYmd('2026-10-28'), baseState());
  assert.deepEqual(bloc.exercises.map((e) => e.sets), blocBase.exercises.map((e) => e.sets));
  assert.ok(bloc.notes.some((n) => n.includes('projets')));
  // Semaine de décharge : pas de série bonus.
  setForm(st, '2026-11-16', { sleep: 2, energy: 2, sore: 2 });
  const deload = buildSession('haut', parseYmd('2026-11-16'), st);
  setForm(st, '2026-11-16', { sleep: 1, energy: 1, sore: 2 });
  assert.equal(formLevel(st, '2026-11-16'), 'normal');
  const normal = buildSession('haut', parseYmd('2026-11-16'), st);
  assert.deepEqual(deload.exercises.map((e) => e.sets), normal.exercises.map((e) => e.sets));
});

test('routine nuque et dos : courte, hors programme, sans effet sur l\'adaptation', () => {
  const st = baseState();
  const r = routineSession(parseYmd('2026-10-28'), st);
  assert.ok(r.mobility && r.bonus && r.index === 'nuque');
  assert.ok(r.totalSeconds >= 5 * 60 && r.totalSeconds <= 9 * 60, `${r.totalSeconds} s`);
  assert.ok(r.exercises.some((e) => e.info === 'menton-rentre'));
  const before = { ...st.adapt };
  const msgs = adapt(st, { type: 'muscu', feeling: 'facile', mobility: true, completed: true });
  assert.deepEqual(st.adapt, before);
  assert.equal(msgs.length, 0);
});

test('une séance de semaine passe du midi au soir pour ce jour-là seulement', () => {
  const st = baseState();
  const monday = parseYmd('2026-10-26');
  const first = weekSessions(monday, st)[0];
  assert.equal(first.slot, 'midi');
  setSlot(st, `${first.date}#0`, 'soir');
  const moved = weekSessions(monday, st)[0];
  assert.equal(moved.slot, 'soir');
  assert.equal(moved.time, '18:00');
  assert.equal(weekSessions(parseYmd('2026-11-02'), st)[0].slot, 'midi');
  setSlot(st, `${first.date}#0`, 'midi');
  assert.deepEqual(st.slots, {});
});

test('une séance déplacée garde son créneau, son mode express et son temps dispo', () => {
  const st = baseState();
  setSlot(st, '2026-10-26#0', 'soir');
  st.express = { '2026-10-26#0': true };
  st.durations = { '2026-10-26#0': 30 };
  moveSession(st, '2026-10-26', 0, 1);
  const s = weekSessions(parseYmd('2026-10-26'), st)[0];
  assert.equal(s.date, '2026-10-27');
  assert.equal(s.slot, 'soir');
  assert.equal(s.time, '18:00');
  assert.deepEqual(st.slots, { '2026-10-27#0': 'soir' });
  assert.deepEqual(st.express, { '2026-10-27#0': true });
  assert.deepEqual(st.durations, { '2026-10-27#0': 30 });
  moveSession(st, '2026-10-26', 0, 0);
  assert.equal(weekSessions(parseYmd('2026-10-26'), st)[0].slot, 'soir');
  assert.deepEqual(st.slots, { '2026-10-26#0': 'soir' });
});

test('séance ponctuelle en salle : version salle pour ce jour-là, sans toucher aux accès', () => {
  const st = baseState();
  st.settings.access = { escalade: false, muscu: false };
  const monday = parseYmd('2026-10-26');
  const week = weekSessions(monday, st);
  const bloc = week.find((s) => s.key === 'bloc');
  assert.equal(bloc.variant, 'blocMaison');
  assert.ok(bloc.gymable);
  const id = `${bloc.date}#${bloc.index}`;
  st.express = { [id]: true };
  assert.equal(weekSessions(monday, st).find((s) => s.key === 'bloc').gymable, false);
  setGymDay(st, id, true);
  assert.deepEqual(st.express, {}); // la salle remplace l'express
  const gym = weekSessions(monday, st).find((s) => s.key === 'bloc');
  assert.equal(gym.variant, 'bloc');
  assert.equal(gym.home, false);
  assert.ok(gym.gym);
  assert.deepEqual(st.settings.access, { escalade: false, muscu: false });
  // les autres séances restent à la maison
  assert.ok(weekSessions(monday, st).filter((s) => s.key !== 'bloc').every((s) => s.home));
  assert.equal(weekSessions(parseYmd('2026-11-02'), st).find((s) => s.key === 'bloc').variant, 'blocMaison');
  // déplacée, la séance reste en salle
  moveSession(st, '2026-10-26', bloc.index, 3);
  assert.equal(weekSessions(monday, st).find((s) => s.key === 'bloc').variant, 'bloc');
  // avec l'abonnement, rien à proposer
  const full = baseState();
  assert.ok(weekSessions(monday, full).every((s) => !s.gymable));
  setGymDay(st, `2026-10-29#${bloc.index}`, false);
  assert.deepEqual(st.gymDays, {});
});

test('charge max : le dernier palier de technique ajoute une série', () => {
  const st = baseState();
  st.settings.access = { escalade: false, muscu: false };
  const day = parseYmd('2026-11-09'); // semaine 3, pas de décharge
  const find = (s) => s.exercises.find((e) => e.name === 'Rowing haltère un bras');
  const base = find(buildSession('haut', day, st));
  assert.ok(base, 'rowing dans le haut du corps maison');
  st.lifts = { 'Rowing haltère un bras': [{ date: '2026-11-02', sets: Array.from({ length: base.sets }, () => ({ reps: 15, kg: 10 })), tech: 'demi' }] };
  const next = find(buildSession('haut', day, st));
  assert.equal(next.lift.target.tech, 'serie');
  assert.equal(next.sets, base.sets + 1);
  assert.equal(next.load.kg, 10);
});

test('le planning s\'ouvre sur la semaine suivante quand toutes les séances sont passées', () => {
  const st = baseState();
  // 4 séances : lundi, mercredi, vendredi, samedi
  assert.equal(ymd(planningMonday(parseYmd('2026-10-28'), st)), '2026-10-26');
  assert.equal(ymd(planningMonday(parseYmd('2026-10-31'), st)), '2026-10-26');
  assert.equal(ymd(planningMonday(parseYmd('2026-11-01'), st)), '2026-11-02');
  // la séance du samedi déplacée au dimanche : on reste sur la semaine en cours
  st.moves = { '2026-10-26': { 3: 6 } };
  assert.equal(ymd(planningMonday(parseYmd('2026-11-01'), st)), '2026-10-26');
});

test('remplacer un exercice : alternatives du lieu, pour un jour ou pour toujours', async () => {
  const { GUIDES } = await import('../js/guides.js');
  SWAP_INFOS.forEach((id) => assert.ok(GUIDES[id], `fiche manquante : ${id}`));
  const st = baseState();
  st.settings.access = { escalade: false, muscu: false };
  const day = parseYmd('2026-10-26');
  const s = buildSession('haut', day, st); // haut du corps à la maison
  const i = s.exercises.findIndex((e) => e.name === 'Rowing haltère un bras');
  const row = s.exercises[i];
  const choices = swapChoices(row, { ...s, date: '2026-10-26' }, st).map((c) => c.name);
  assert.ok(choices.includes('Rowing inversé sous une table'));
  assert.ok(!choices.includes('Rowing assis poulie, prise neutre'), 'pas de machine à la maison');
  // Pour aujourd'hui seulement.
  setSwap(st, '2026-10-26', row.name, 'Rowing inversé sous une table');
  const today = buildSession('haut', day, st).exercises[i];
  assert.equal(today.name, 'Rowing inversé sous une table');
  assert.equal(today.sets, row.sets);
  assert.ok(!today.load && today.swap.once);
  assert.equal(buildSession('haut', parseYmd('2026-11-02'), st).exercises[i].name, 'Rowing haltère un bras');
  // Pour toujours, puis retour à l'original.
  setSwap(st, '2026-10-26', 'Élévations latérales un bras', 'Y-T-W au sol', true);
  const later = buildSession('haut', parseYmd('2026-11-09'), st);
  assert.ok(later.exercises.some((e) => e.name === 'Y-T-W au sol' && !e.swap.once));
  setSwap(st, '2026-11-09', 'Élévations latérales un bras', 'Élévations latérales un bras');
  assert.ok(buildSession('haut', parseYmd('2026-11-09'), st).exercises.some((e) => e.name === 'Élévations latérales un bras'));
  // Les charges restent dans le matériel, les tractions gardent leur prescription.
  for (const e of later.exercises) if (e.load?.tool === 'haltère') assert.ok(e.load.kg <= 10 && e.load.kg >= 2);
  const bloc = buildSession('bloc', day, st);
  const pull = bloc.exercises.find((e) => e.info === 'tractions');
  setSwap(st, '2026-10-26', pull.name, 'Tractions supination');
  const chin = buildSession('bloc', day, st).exercises.find((e) => e.name === 'Tractions supination');
  assert.equal(chin.reps, pull.reps);
  // Une zone douloureuse écarte les alternatives qui la sollicitent.
  addPains(st, ['coude'], '2026-10-26');
  const safe = swapChoices({ ...row, swap: { from: row.name, group: row.swap.group } }, { ...s, date: '2026-10-26' }, st).map((c) => c.name);
  assert.ok(!safe.includes('Rowing inversé sous une table'));
});

test('séance à la durée choisie : plus courte, mobilité et exercice principal gardés', () => {
  const st = baseState();
  const day = parseYmd('2026-11-04');
  for (const key of ['haut', 'bas', 'bloc', 'blocMaison', 'hautMaison', 'basMaison', 'voieMaison', 'fractionneVelo']) {
    const full = buildSession(key, day, st);
    for (const min of DURATION_CHOICES) {
      if (min * 60 >= full.fullSeconds - 240) continue;
      const s = buildSession(key, day, st, false, min);
      assert.equal(s.fullSeconds, full.fullSeconds);
      assert.ok(s.totalSeconds < full.totalSeconds, `${key} ${min}`);
      if (min >= 30) assert.ok(s.totalSeconds <= min * 60 + 150, `${key} ${min} : ${s.duration}`);
      assert.ok(s.notes[0].startsWith('Séance ramenée'), key);
      assert.equal(s.exercises[0].name, full.exercises[0].name, `${key} : échauffement gardé`);
      const firstMain = full.exercises.find((e, i) => i > 0 && !/echauffement|mobilite/.test([].concat(e.info)[0]));
      assert.ok(s.exercises.some((e) => e.name === firstMain.name), `${key} ${min} : ${firstMain.name} gardé`);
      if (full.type === 'escalade') assert.ok(s.exercises.some((e) => e.info === 'mobilite'), `${key} : mobilité nuque et dos gardée`);
      s.exercises.forEach((e) => assert.ok(!/undefined|NaN/.test(e.detail), e.detail));
      assert.equal(s.exercises.at(-1).restAfter, 0);
    }
  }
  // Prise de référence, routine et express ne sont pas raccourcies.
  assert.equal(buildSession('reference', day, st, false, 20).minutes, null);
  assert.equal(buildSession('bloc', day, st, true, 20).minutes, null);
  // La durée choisie suit la séance du jour dans la semaine.
  st.durations = { '2026-11-04#1': 30 };
  const week = weekSessions(parseYmd('2026-11-02'), st);
  assert.equal(week[1].minutes, 30);
  assert.equal(week[0].minutes, null);
});

test('plan de saison : blocs enchaînés jusqu\'à la date, affûtage à la fin', () => {
  for (let k = 1; k <= 12; k++) {
    const list = allocateBlocks(k);
    assert.equal(list.length, k);
    assert.equal(list.at(-1), 'performance');
    if (k >= 3) assert.ok(list.includes('force') && list.includes('endurance'), `${k}`);
  }
  const st = baseState();
  st.settings.goals = { voie: { grade: '7a', kind: 'voie', date: '2027-06-12', from: '2026-10-26', fromGrade: '6b' } };
  const [plan] = seasonPlans(st);
  assert.equal(plan.fromWeek, 1);
  assert.equal(plan.blocks[0].phase, 'base');
  assert.equal(plan.blocks.at(-1).phase, 'affutage');
  assert.equal(plan.blocks.at(-1).to, plan.goalWeek);
  assert.equal(plan.blocks.at(-1).from, plan.goalWeek - 1);
  for (let i = 1; i < plan.blocks.length; i++) {
    assert.equal(plan.blocks[i].from, plan.blocks[i - 1].to + 1, 'blocs contigus');
    assert.notEqual(plan.blocks[i].phase, plan.blocks[i - 1].phase, 'cycles de même phase regroupés');
  }
  assert.ok(blockAt(plan, plan.goalWeek).goalWeek);
  assert.equal(blockAt(plan, plan.goalWeek + 1), null);
  // Contenu selon le bloc, et séances valides dans chaque bloc.
  const mondayOfWeek = (w) => { const d = parseYmd('2026-10-26'); d.setDate(d.getDate() + 7 * (w - 1) + 2); return d; };
  for (const b of plan.blocks) {
    const day = mondayOfWeek(b.from);
    for (const key of TEMPLATE_KEYS) {
      const s = buildSession(key, day, st);
      s.exercises.forEach((e) => assert.ok(!/undefined|NaN/.test(e.detail), `${b.phase} ${key} : ${e.detail}`));
      assert.equal(s.block.phase, b.phase);
    }
  }
  const at = (phase) => mondayOfWeek(plan.blocks.find((b) => b.phase === phase).from + 1);
  assert.ok(buildSession('bloc', at('endurance'), st).exercises.some((e) => e.name === '4 × 4 en bloc'));
  assert.ok(buildSession('voie', at('endurance'), st).exercises.some((e) => e.info === '4x4'));
  assert.ok(buildSession('voie', at('force'), st).exercises.some((e) => e.name === 'Voie projet'));
  const home = { ...st, settings: { ...st.settings, access: { escalade: false, muscu: false } } };
  assert.ok(buildSession('bloc', at('endurance'), home).exercises.some((e) => e.name === 'Suspensions répétées'));
  const taper = mondayOfWeek(plan.goalWeek);
  const taperBloc = buildSession('bloc', taper, st);
  assert.ok(!taperBloc.exercises.some((e) => e.info === 'poutre' || e.info === 'projet'), 'affûtage : ni poutre ni projet');
  assert.ok(buildSession('voie', taper, st).notes.some((n) => n.includes('tenter ton 7a')));
  const noPlan = baseState();
  assert.ok(taperBloc.totalSeconds < buildSession('bloc', taper, noPlan).totalSeconds);
});

test('plan de saison : en avance ou en retard sur la cotation attendue', () => {
  const st = baseState();
  st.settings.goals = { voie: { grade: '7a', kind: 'voie', date: '2027-06-12', from: '2026-10-26', fromGrade: '6b' } };
  const today = parseYmd('2027-02-10');
  const pace = (x) => x.goals[0].pace;
  assert.equal(pace(seasonStatus(st, today)), 'unknown');
  st.climbs = [{ id: '1', date: '2027-02-06', kind: 'voie', grade: '6b', style: 'enchaine' }];
  const behind = seasonStatus(st, today).goals[0];
  assert.equal(behind.pace, 'behind');
  assert.ok(behind.gap >= 1);
  st.climbs.push({ id: '2', date: '2027-02-08', kind: 'voie', grade: '7a', style: 'flash' });
  assert.equal(pace(seasonStatus(st, today)), 'reached');
  st.climbs = [{ id: '3', date: '2027-02-08', kind: 'voie', grade: '7a', style: 'travail' }];
  assert.equal(pace(seasonStatus(st, today)), 'unknown', 'une voie en travail ne compte pas');
  st.benchmarks = [{ date: '2026-10-26', pullups: 8, hang: 40 }, { date: '2027-01-25', pullups: 12, hang: 55 }];
  assert.deepEqual(seasonStatus(st, today).gains, [{ key: 'pullups', delta: 4 }, { key: 'hang', delta: 15 }]);
});

test('salles d\'escalade : niveaux maison et équivalence approximative', () => {
  const settings = { gyms: structuredClone(DEFAULT_GYMS) };
  assert.equal(nearestLevel(settings.gyms[0], '6b').name, 'Rose');
  assert.equal(nearestLevel(settings.gyms[0], '6a+').name, 'Violet', 'à égalité, le niveau le plus facile');
  assert.equal(nearestLevel(settings.gyms[1], '6c').name, '7');
  assert.equal(withLevels(settings, '6b'), '6b · Rose / 6');
  assert.equal(withLevels({ gyms: [] }, '6b'), '6b');
  assert.equal(statGrade('7b+'), '7b');
  assert.equal(statGrade('5a'), '5a');
  // Les séances de bloc en salle donnent les niveaux de la salle du moment.
  const st = baseState();
  st.settings.access = { escalade: true, muscu: true };
  st.settings.gyms = settings.gyms;
  const bloc = buildSession('bloc', parseYmd('2026-11-04'), st);
  assert.ok(bloc.exercises.some((e) => /niveau Rose/.test(e.detail)), bloc.exercises.map((e) => e.detail).join(' | '));
  st.settings.climbGym = settings.gyms[1].id;
  assert.ok(buildSession('bloc', parseYmd('2026-11-04'), st).exercises.some((e) => /niveau 6\b/.test(e.detail)), 'seconde salle : ses niveaux');
});

test('objectifs voie et bloc : le plan suit le plus proche puis repart vers le suivant', () => {
  const st = baseState();
  st.settings.gyms = structuredClone(DEFAULT_GYMS);
  st.settings.goals = {
    voie: { kind: 'voie', grade: '7a', date: '2027-06-12', from: '2026-10-26', fromGrade: '6b' },
    bloc: { kind: 'bloc', gym: 'g1', level: 'Rouge', grade: '6c', date: '2027-03-06', from: '2026-10-26', fromGrade: '6a' },
  };
  const plans = seasonPlans(st);
  assert.equal(plans.length, 2);
  assert.equal(plans[0].kind, 'bloc', 'l\'objectif le plus proche passe en premier');
  assert.equal(plans[1].fromWeek, plans[0].goalWeek + 1, 'le plan voie repart après l\'objectif bloc');
  assert.equal(plans[1].blocks.at(-1).phase, 'affutage');
  assert.ok(plans[1].blocks[0].to > plans[1].blocks[0].from, 'pas de bloc d\'une semaine au départ');
  const goalWeek = plans[0].goalWeek;
  const d = parseYmd('2026-10-28'); d.setDate(d.getDate() + 7 * (goalWeek - 1));
  st.settings.access = { escalade: true, muscu: true };
  assert.ok(buildSession('bloc', d, st).notes.some((n) => n.includes('ton Rouge en bloc')));
  // Le niveau visé suit l'équivalence réglée pour la salle.
  assert.equal(goalGrade(st.settings.goals.bloc, st.settings), '6c');
  st.settings.gyms[0].levels.find((l) => l.name === 'Rouge').grade = '6c+';
  assert.equal(goalGrade(st.settings.goals.bloc, st.settings), '6c+');
  // Un bloc Rose (≈ 6b) noté dans la salle compte pour l'objectif bloc, pas pour la voie.
  st.climbs = [{ id: '1', date: '2027-01-20', kind: 'bloc', gym: 'g1', level: 'Rose', grade: '6b', style: 'enchaine' }];
  const status = seasonStatus(st, parseYmd('2027-01-25'));
  const bloc = status.goals.find((x) => x.goal.kind === 'bloc');
  assert.equal(bloc.current, '6b');
  assert.notEqual(bloc.pace, 'unknown');
  assert.equal(status.goals.find((x) => x.goal.kind === 'voie').pace, 'unknown');
  // Objectif fixé sans cotation connue : le départ est le max des deux premières semaines.
  const fresh = { ...st, settings: { ...st.settings, goals: { bloc: { ...st.settings.goals.bloc, fromGrade: null } } }, climbs: [{ id: '2', date: '2026-10-29', kind: 'bloc', gym: 'g1', level: 'Violet', grade: '6a', style: 'flash' }] };
  assert.equal(seasonStatus(fresh, parseYmd('2026-10-31')).goals[0].pace, 'on-track');
  assert.ok(plans.every((p) => p.blocks.slice(0, -1).at(-1).to > p.blocks.slice(0, -1).at(-1).from), 'au moins deux semaines avant l\'affûtage');
  // Deux objectifs la même semaine : un seul pic.
  st.settings.goals.bloc.date = '2027-06-10';
  assert.equal(seasonPlans(st).length, 1);
  assert.equal(seasonPlans(st)[0].goals.length, 2);
});

test('parcours détente : zones proposées selon les dernières séances, puis choisies', async () => {
  const { detenteSession, suggestSore, soreZones, setSore, SORE_ZONES } = await import('../js/program.js');
  const st = baseState();
  assert.deepEqual(suggestSore(st, '2026-10-28'), ['nuque', 'dos', 'hanches'], 'sans séance récente : nuque, dos et hanches');
  st.logs.push({ date: '2026-10-26', type: 'escalade', key: 'bloc' }, { date: '2026-10-27', type: 'muscu', key: 'bas', variant: 'basMaison' });
  st.logs.push({ date: '2026-10-20', type: 'muscu', key: 'haut' }, { date: '2026-10-27', type: 'muscu', key: 'nuque', mobility: true });
  assert.deepEqual(suggestSore(st, '2026-10-28'), ['epaules', 'avantbras', 'dos', 'hanches', 'cuisses', 'mollets'], 'escalade et bas du corps des 2 derniers jours, sans les routines');
  setSore(st, '2026-10-28', ['mollets', 'nuque', 'inconnu']);
  assert.deepEqual(soreZones(st, '2026-10-28'), ['nuque', 'mollets'], 'zones choisies, dans l\'ordre du corps');
  const s = detenteSession(parseYmd('2026-10-28'), st);
  assert.ok(s.mobility && s.bonus && s.key === 'detente');
  assert.equal(s.exercises[0].name, 'Mise en route');
  assert.equal(s.exercises.at(-1).name, 'Respiration lente au sol');
  assert.ok(s.exercises.some((e) => e.name.includes('trapèze')) && s.exercises.some((e) => e.name.includes('mollets')));
  assert.ok(!s.exercises.some((e) => e.name.includes('quadriceps')), 'pas de zone non cochée');
  assert.ok(s.exercises.every((e) => !e.lift), 'pas de carnet de charges');
  // Chaque zone a ses étirements, et une séance par zone reste courte.
  Object.keys(SORE_ZONES).forEach((z) => {
    setSore(st, '2026-10-29', [z]);
    const one = detenteSession(parseYmd('2026-10-29'), st);
    assert.ok(one.exercises.length >= 4 && one.totalSeconds <= 9 * 60, `${z} : ${one.totalSeconds} s`);
  });
  // Noter le parcours ne change pas le programme.
  const before = JSON.stringify(st.adapt);
  adapt(st, { type: 'muscu', key: 'detente', mobility: true, feeling: 'facile', completed: true });
  assert.equal(JSON.stringify(st.adapt), before);
});

// ---------- Reprise de l'escalade et programme sans séances à la maison ----------
const ALL_EQUIP = ['pan', 'echelle', 'smartboard', 'poutre', 'barre'];
const ROOM_GYMS = [{ ...DEFAULT_GYMS[0], room: { equip: ALL_EQUIP } }, DEFAULT_GYMS[1]];
const climbState = (over = {}) => ({
  ...baseState(),
  settings: { ...baseState().settings, climbRestart: '2026-12-07', access: { escalade: true, muscu: false, course: true, maison: false }, ...over },
});

test('reprise : 6 semaines progressives, ni poutre ni projet au début, poutre sous-max en semaine 5', () => {
  const st = climbState();
  assert.equal(repriseWeek(st, parseYmd('2026-12-09')), 1);
  assert.equal(repriseWeek(st, parseYmd('2027-01-11')), 6);
  assert.equal(repriseWeek(st, parseYmd('2027-01-18')), null);
  const w1 = buildSession('bloc', parseYmd('2026-12-07'), climbState({ access: { escalade: true, muscu: true } }));
  assert.equal(w1.variant, 'blocReprise');
  assert.ok(!w1.exercises.some((e) => ['poutre', 'projet'].includes(e.info)), 'semaine 1 : ni poutre ni projet');
  assert.ok(w1.notes.some((n) => n.includes('semaine 1/6')));
  const roomy = climbState({ access: { escalade: true, muscu: true }, gyms: ROOM_GYMS });
  const warm = buildSession('bloc', parseYmd('2026-12-07'), roomy).exercises.find((e) => e.innerLabels && e.info === 'echauffement-salle');
  assert.ok(warm && !warm.innerLabels.some((l) => /réglette|Smart Board/.test(l)), 'semaine 1 : échauffement sur grosses prises');
  const w3 = buildSession('bloc', parseYmd('2026-12-21'), climbState({ access: { escalade: true, muscu: true } }));
  assert.ok(w3.exercises.some((e) => e.info === 'projet') && !w3.exercises.some((e) => e.info === 'poutre'));
  const w5 = buildSession('bloc', parseYmd('2027-01-04'), climbState({ access: { escalade: true, muscu: true } }));
  const board = w5.exercises.find((e) => e.info === 'poutre');
  assert.ok(board && board.inner.work === 10, 'semaine 5 : suspensions sous-max');
  assert.equal(buildSession('bloc', parseYmd('2027-01-18'), st).variant, 'bloc', 'après 6 semaines : programme normal');
  // Sans abonnement escalade, pas de reprise.
  assert.equal(repriseWeek(climbState({ access: { escalade: false } }), parseYmd('2026-12-09')), null);
});

test('sans séances à la maison : tout le programme se fait à la salle d\'escalade', () => {
  for (const n of [3, 4, 5]) {
    const st = climbState({ sessionsPerWeek: n });
    st.express = {};
    const list = weekSessions(parseYmd('2027-01-18'), st);
    assert.equal(list.length, n);
    assert.ok(list.every((x) => x.type === 'escalade' && !x.home), `${n} séances en salle`);
    st.express[`${list[0].date}#0`] = true;
    assert.ok(!weekSessions(parseYmd('2027-01-18'), st)[0].express, 'pas d\'express maison');
    // Escalade deux jours de suite seulement autour de la séance technique, très légère.
    const days = list.filter((x) => x.key !== 'technique').map((x) => x.day).sort();
    for (let i = 1; i < days.length; i++) assert.ok(days[i] - days[i - 1] > 1);
    // Une seule séance avec poutre par semaine.
    assert.ok(list.filter((x) => x.exercises.some((e) => e.info === 'poutre')).length <= 1);
  }
  // Avec la salle de muscu : répartition habituelle, aucune version maison.
  const gym = climbState({ access: { escalade: true, muscu: true, course: false, maison: false }, sessionsPerWeek: 5 });
  assert.ok(weekSessions(parseYmd('2027-01-18'), gym).every((x) => !x.home));
  // Sans abonnement escalade, le réglage ne vide pas le programme.
  const none = climbState({ access: { escalade: false, muscu: false, maison: false } });
  assert.ok(weekSessions(parseYmd('2027-01-18'), none).every((x) => x.home));
});

// ---------- Séances d'escalade : choix du jour, salle d'entraînement, temps dispo, référence ----------
const gymState = (over = {}) => ({
  ...baseState(),
  settings: { ...baseState().settings, gyms: structuredClone(ROOM_GYMS), climbGym: 'g1', ...over },
  climbs: [],
});

test('escalade : grimper x blocs se coche sans chrono, le chrono garde les repos', () => {
  const s = buildSession('bloc', parseYmd('2026-11-25'), gymState());
  const climb = s.exercises.filter((e) => e.climb);
  assert.ok(climb.length >= 3);
  climb.forEach((e) => {
    assert.ok(!e.timed, e.name);
    assert.ok(!e.timer || e.timer.mode === 'countdown', `${e.name} : seulement un minuteur de repos`);
  });
  assert.ok(s.climbing);
  assert.ok(s.exercises.find((e) => e.info === 'poutre').timer.mode === 'interval', 'la poutre garde son chrono');
});

test('bloc, voie ou les deux : le choix du jour change la séance', () => {
  const st = gymState();
  const day = weekSessions(parseYmd('2026-11-23'), st).find((x) => x.key === 'bloc');
  const id = `${day.date}#${day.index}`;
  assert.equal(day.choice, 'bloc');
  assert.ok(day.choosable);
  setClimbChoice(st, id, 'mix', 'bloc');
  const mix = weekSessions(parseYmd('2026-11-23'), st).find((x) => x.index === day.index);
  assert.equal(mix.key, 'mixte');
  assert.ok(mix.exercises.some((e) => e.climb?.kind === 'voie') && mix.exercises.some((e) => e.climb?.kind === 'bloc'));
  setClimbChoice(st, id, 'voie', 'bloc');
  assert.equal(weekSessions(parseYmd('2026-11-23'), st).find((x) => x.index === day.index).key, 'voie');
  setClimbChoice(st, id, 'bloc', 'bloc');
  assert.deepEqual(st.climbChoice, {});
});

test('salle d\'entraînement : équipements du jour, Smart Board désactivable, aucune salle possible', () => {
  const st = gymState();
  const names = (s) => s.exercises.map((e) => e.name);
  const full = buildSession('bloc', parseYmd('2026-11-25'), st);
  assert.ok(names(full).includes('Traversées du pan bois'));
  assert.ok(full.exercises.find((e) => e.info === 'poutre').name.includes('Smart Board'));
  st.settings.gyms[0].room.use = ['pan', 'echelle', 'poutre', 'barre'];
  const noSmart = buildSession('bloc', parseYmd('2026-11-25'), st);
  assert.ok(noSmart.exercises.find((e) => e.info === 'poutre').name.includes('Clevo'));
  assert.ok(!noSmart.exercises.some((e) => e.innerLabels?.some((l) => l.includes('Smart Board'))));
  st.settings.gyms[0].room.use = ['pan', 'barre'];
  const noBoard = buildSession('bloc', parseYmd('2026-11-25'), st);
  assert.ok(!noBoard.exercises.some((e) => e.info === 'poutre'));
  const off = buildSession('bloc', parseYmd('2026-11-25'), st, false, null, { noRoom: true });
  assert.ok(!off.exercises.some((e) => e.info === 'echauffement-salle'));
  st.settings.climbGym = 'g2';
  assert.ok(!buildSession('bloc', parseYmd('2026-11-25'), st).exercises.some((e) => e.info === 'echauffement-salle'), 'seconde salle : pas de salle d\'entraînement');
});

test('temps dispo en escalade : pas de limite ou séance allongée', () => {
  const st = gymState();
  const base = buildSession('bloc', parseYmd('2026-11-25'), st);
  const free = buildSession('bloc', parseYmd('2026-11-25'), st, false, 'free');
  assert.ok(free.free);
  assert.equal(free.totalSeconds, base.totalSeconds);
  assert.ok(free.notes[0].startsWith('Pas de limite'));
  const long = buildSession('bloc', parseYmd('2026-11-25'), st, false, 120);
  assert.ok(long.totalSeconds > base.totalSeconds && long.totalSeconds <= 120 * 60 + 300);
  assert.ok(long.notes[0].startsWith('Séance allongée'));
  const short = buildSession('bloc', parseYmd('2026-11-25'), st, false, 45);
  assert.ok(short.totalSeconds < base.totalSeconds);
});

test('prise de référence escalade : d\'office avec la salle d\'escalade, niveau recalé', () => {
  const st = gymState();
  st.benchmarks = [];
  const ref = referenceSession(parseYmd('2026-11-25'), st);
  assert.equal(ref.mode, 'grimpe');
  assert.deepEqual(ref.exercises.filter((e) => e.test).map((e) => e.test), ['board', 'blocMax', 'voieMax', 'pullups']);
  st.settings.benchMode = 'maison';
  assert.equal(referenceSession(parseYmd('2026-11-25'), st).mode, 'maison');
  delete st.settings.benchMode;
  // Semaine 1 : pas de test à la poutre.
  assert.ok(!referenceSession(parseYmd('2026-10-27'), st).exercises.some((e) => e.test === 'board'));
  recordBench(st, '2026-11-25', 'board', 62);
  recordBench(st, '2026-11-25', 'blocMax', '6c');
  recordBench(st, '2026-11-25', 'voieMax', '6b+');
  assert.equal(st.adapt.gradeIdx, GRADES.indexOf('6c'));
  const b = latestBench(st);
  assert.equal(b.blocMax, '6c');
  assert.equal(prescriptions(b).boardKg, 62);
  st.settings.gyms[0].room.use = ['pan', 'barre'];
  assert.ok(!referenceSession(parseYmd('2026-11-25'), st).exercises.some((e) => e.test === 'board'), 'Smart Board inactive : test sauté');
});

test('grimpes libres : niveau relevé à partir de 3 dans la journée, note le lendemain', () => {
  const st = gymState();
  st.climbs = [{ id: '1', date: '2026-11-24', kind: 'bloc', grade: '6c', style: 'enchaine' }, { id: '2', date: '2026-11-24', kind: 'bloc', grade: '6a', style: 'travail' }];
  assert.equal(adaptFromClimbs(st, '2026-11-24'), null, 'moins de 3 grimpes');
  st.climbs.push({ id: '3', date: '2026-11-24', kind: 'voie', grade: '6a', style: 'flash' });
  assert.ok(adaptFromClimbs(st, '2026-11-24'));
  assert.equal(st.adapt.gradeIdx, 4, 'un cran au plus');
  const next = buildSession('bloc', parseYmd('2026-11-25'), st);
  assert.ok(next.notes.some((n) => n.startsWith('Tu as grimpé hier')));
});
