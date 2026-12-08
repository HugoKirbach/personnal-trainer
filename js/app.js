import {
  BENCH_TESTS, BLOCKS, DAYS, DURATION_CHOICES, EQUIPMENT, FORM_LABELS, FORM_QUESTIONS, GRADES, TYPES, REPRISE_WEEKS, ZONES, homeOff, scheduleOf, repriseWeek,
  adaptFromClimbs, applyClimbBench, benchMode, benchTests, setClimbChoice, absSession, activePains, adapt, addPains, benchDue, benchSummary,
  SORE_ZONES, buildSession, detenteSession, durationLabel, fmtDuration, formLevel, healPain, mondayOf, moveSession, parseYmd, planningMonday, recordBench, referenceSession, routineSession, sessionsOn, setForm, setGymDay, setSlot, setSore, setSwap, soreZones, swapChoices, tipFor,
  SCALE, blockAt, goalGrade, goalLabel, gradeTag, gymOf, levelGrade, nearestLevel, recentMax, seasonPlans, seasonStatus, statGrade, weekInfo, weekSessions, withLevels, ymd,
} from './program.js';
import {
  load, save, defaults, normalize, onSave,
} from './store.js';
import {
  cloudStatus, initCloud, listBackups, onCloud, resetPassword, restoreBackup, signInEmail, signInGoogle, signOutCloud, signUpEmail,
  startCloud, stateSaved, sync,
} from './cloud.js';
import { Timer, PRESETS, fmt, unlockAudio } from './timer.js';
import {
  weeklyBars, feelingDots, levelPyramid, monthlyBars, projectChart, seasonChart, volumeBars, bindTooltips,
} from './charts.js';
import {
  CLIMB_STYLES, addClimb, climbAt, climbSummary, followClimb, monthlyMax, progressOf, pyramid, selectClimbs, syncCheck, tick, weeklyVolume,
} from './climbs.js';
import { icon } from './icons.js';
import {
  HIGHS, MAX_ACTIVE, PROJECT_STATUS, TRIES_PER_SESSION, activeProjects, addProject, logTry, projectStats, removeProject, sendProject, setProjectStatus, suggestGrade,
} from './projects.js';
import { deletePhoto, fillPhotos, savePhoto } from './photos.js';
import {
  FILTERS, MEALS, OUTSIDE, PHOTOS, RECIPES, SLOTS, TOOLS, cartFromPlan, cartPicks, dayTotals, fillDinners, filterRecipes, formatMinutes, formatQty, kcalTarget, planPicks, proteinTarget,
  photoPage, photoSrc, scaleIngredients, shoppingList, stepMinutes, stepText, suggestMeals, totalTime,
} from './recipes.js';
import { downloadIcs, googleLink } from './calendar.js';
import { GuidedRunner } from './guided.js';
import { GUIDES, videoUrl } from './guides.js';
import { fmtKg, formatSets, liftProgress, recordSet, saveLift, setsOn, stageOf, suggestLift } from './lifts.js';
import { speak, stopSpeaking } from './voice.js';

let state = load();
let view = 'today';
let weekOffset = 0;
let openSession = null; // { date, index } affiché en détail depuis la semaine
// Menus dépliables (details[data-keep]) : ouverts ou fermés au doigt, ou par l'appli (séance lancée, notée…).
// Sans choix, chaque menu suit son état par défaut ; un choix reste valable d'un rendu à l'autre.
const userOpen = {};
const opened = (key, byDefault) => userOpen[key] ?? byDefault;
let formEdit = false; // questionnaire d'état de forme rouvert pour modification
let editBench = null; // date des résultats de référence en cours de modification
let lastClimb = { kind: 'bloc', grade: null, level: null, gym: null };
let climbSel = null; // statistiques d'escalade : « voie », « bloc » (toutes salles) ou « bloc|g1 » // dernier type, cotation et niveau saisis dans le carnet d'escalade
let openRecipe = null; // recette affichée dans l'onglet Alimentation
let foodFilter = 'all'; // filtre de la liste des recettes
let foodTab = 'recipes'; // recettes, semaine ou courses
let foodWeek = 0; // décalage en semaines du planning des repas
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const persist = () => { save(state); writePlan(); };
const shortDate = (d) => parseYmd(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });

// ---------- Chrono ----------
let timerView = { mode: 'stopwatch', display: 0, label: 'Chrono', laps: [], running: false, progress: null };
let wakeLock = null;
let timerReady = false; // le minuteur rappelle paintRestBar dès sa création
const timer = new Timer((v) => { timerView = v; if (view === 'timer') paintTimer(); updateTimerBadge(v.running); paintRestBar(); }, {
  sound: () => state.settings.sound,
  vibrate: () => state.settings.vibrate,
  onDone: (label) => {
    releaseWake();
    notify(`${label} : terminé`, 'On repart !', 'timer');
  },
});
timerReady = true;
let customCfg = { countdown: 90, work: 30, rest: 30, rounds: 8, sets: 1, setRest: 120 };

async function requestWake() {
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* non supporté */ }
}
function releaseWake() {
  try { wakeLock?.release(); } catch { /* déjà relâché */ }
  wakeLock = null;
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  if (timer.running) { requestWake(); timer.tick(); }
  if (guided?.running) { requestWake(); guided.tick(); }
});

// Repos entre deux passages d'escalade : le minuteur tourne sans quitter la séance, dans une barre en bas.
function startRest(cfg) {
  timer.reset(cfg);
  timer.start();
  requestWake();
  paintRestBar();
}

function paintRestBar() {
  const bar = $('#restbar');
  if (!bar || !timerReady) return;
  const v = timerView;
  const show = view !== 'timer' && timer.cfg?.mode === 'countdown' && String(timer.cfg.label || '').startsWith('Repos') && (v.running || v.kind === 'done');
  bar.hidden = !show;
  if (!show) return;
  bar.innerHTML = `<button class="rest-main" data-go="timer">${icon('timer')}<span class="rest-label">${esc(String(timer.cfg.label).replace(/^Repos · /, 'Repos · '))}</span><strong>${v.kind === 'done' ? 'C\'est reparti' : fmt(v.display)}</strong></button>
    <button class="icon-btn" data-rest-stop aria-label="Arrêter le repos">✕</button>`;
}

function loadTimer(cfg) {
  timer.reset(cfg);
  releaseWake();
  go('timer');
}

// ---------- Séance guidée ----------
let guided = null;
let guidedId = null;
let guidedView = null;
let liftStep = null; // étape dont les compteurs répétitions / charge sont affichés

function findSession(id) {
  const [date, idx] = id.split('#');
  if (idx === 'ref') return referenceSession(parseYmd(date), state);
  if (idx === 'abs') return absSession(parseYmd(date), state);
  if (idx === 'nuque') return routineSession(parseYmd(date), state);
  if (idx === 'detente') return detenteSession(parseYmd(date), state);
  return weekSessions(mondayOf(parseYmd(date)), state).find((x) => x.index === Number(idx));
}

function startGuided(id) {
  guided?.stop();
  const s = findSession(id);
  guidedId = id;
  guidedView = null;
  if (s.reference) userOpen.ref = true;
  if (s.key === 'detente') userOpen.detente = true;
  else if (s.mobility) userOpen.routine = true;
  else if (s.bonus) userOpen.abs = true;
  guided = new GuidedRunner(s, (v) => { guidedView = v; if (view === 'guided') paintGuided(); }, {
    sound: () => state.settings.sound,
    vibrate: () => state.settings.vibrate,
    onExerciseDone: (i, elapsedMs) => {
      const list = new Set(state.checks[id] || []);
      list.add(i);
      state.checks[id] = [...list];
      save(state);
      if (s.exercises[i].test) promptBench(s.exercises[i].test, s.date, elapsedMs);
    },
    onFinish: () => {
      releaseWake();
      notify('Séance terminée 💪', 'Pense à noter ton ressenti.', 'timer');
    },
    onSpeak: (text) => { if (state.settings.voice) speak(text); },
  });
  go('guided');
  guided.start();
  requestWake();
}

// Retour à la séance (Aujourd'hui ou Semaine), à la place de la séance guidée dans l'historique.
function quitGuided(fromBack = false) {
  guided?.stop();
  stopSpeaking();
  releaseWake();
  const id = guidedId;
  guided = null;
  guidedId = null;
  const [date, idx] = id.split('#');
  const target = date === ymd(new Date()) || Number.isNaN(Number(idx)) ? { view: 'today', openSession: null } : { view: 'week', openSession: { date, index: Number(idx) } };
  replaceNav = true;
  if (!fromBack) return backTo(target);
  ({ view, openSession } = target);
  render();
  window.scrollTo(0, 0);
}

// ---------- Fiches tuto ----------
function openGuide(ids) {
  const list = ids.split(',').map((k) => GUIDES[k]).filter(Boolean);
  if (!list.length) return;
  openSheet(list.map((g) => `<section class="guide">
      <h2>${esc(g.title)}</h2>
      <h3>Comment faire</h3>
      <ol>${g.steps.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>
      <h3>Erreurs à éviter</h3>
      <ul>${g.errors.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      ${g.tip ? `<p class="tip">${icon('bulb')} ${esc(g.tip)}</p>` : ''}
      <a class="btn video" href="${videoUrl(g)}" target="_blank" rel="noopener">${icon('play')} Voir des vidéos de démonstration</a>
    </section>`).join(''));
}

// Une fiche ouverte a son entrée dans l'historique : le geste retour la ferme.
function openSheet(html) {
  $('#sheet-body').innerHTML = html;
  if ($('#sheet').hidden) history.pushState({ nav: navState(), prev: history.state?.prev || null, sheet: true }, '');
  $('#sheet').hidden = false;
  $('#sheet .sheet-card').scrollTop = 0;
}

// ---------- Carnet de charges ----------
const targetText = (t) => `${t.reps} rép.${t.kg != null ? ` à ${fmtKg(t.kg)}` : ''}`;

function liftLine(e, date) {
  const l = e.lift;
  const today = setsOn(state, l.key, date);
  if (today.some(Boolean)) return `<span class="ex-lift done">✓ Noté : ${formatSets({ sets: today })}</span>`;
  if (!l.last) return `<span class="ex-lift">${icon('book')} Première fois : note tes séries pour suivre ta progression</span>`;
  return `<span class="ex-lift">${icon('book')} Dernière fois : ${formatSets(l.last)} → objectif <strong>${targetText(l.target)}${l.target.tech ? ` · ${stageOf(l.target.tech).short}` : ''}</strong>${l.target.harder ? `<br>💪 Prêt pour plus dur : ${esc(l.target.harder)} (bouton ⇄)` : ''}</span>`;
}

function closeSheet() {
  $('#sheet').hidden = true;
  if (history.state?.sheet && !skipPop) { skipPop = true; history.back(); }
}

function openLiftSheet(id, i) {
  const s = findSession(id);
  const e = s.exercises[i];
  const l = e.lift;
  const today = setsOn(state, l.key, s.date);
  const kg = today.find(Boolean)?.kg ?? l.target.kg ?? '';
  openSheet(`<form data-form="lift" data-id="${id}" data-ex="${i}" class="stack lift-form">
      <h2>${esc(e.name)}</h2>
      <p class="small muted">${esc(e.detail)}</p>
      ${l.last ? `<p class="small">Dernière fois (${shortDate(l.last.date)}) : <strong>${formatSets(l.last)}</strong></p>` : ''}
      ${l.reset ? '<p class="small muted">Charge recalée sur ta dernière prise de référence.</p>' : ''}
      <p class="tip">🎯 Objectif : ${targetText(l.target)} par série${l.target.reason ? ` (${esc(l.target.reason)})` : ''}</p>
      ${l.target.tech ? `<p class="small">🐢 ${esc(stageOf(l.target.tech).help)}</p>` : ''}
      ${l.target.harder ? `<p class="small">💪 Prêt pour plus dur : essaie ${esc(l.target.harder)} avec le bouton ⇄ de l'exercice.</p>` : ''}
      <div class="grid3">${Array.from({ length: e.sets }, (_, k) => `<label>Série ${k + 1}
        <span class="unit-input"><input type="number" inputmode="numeric" min="0" max="300" name="reps${k}" value="${today[k]?.reps ?? l.target.reps}"><span>rép.</span></span></label>`).join('')}</div>
      ${e.load ? `<label>Charge (${e.load.tool})
        <span class="unit-input"><input type="number" inputmode="decimal" step="${e.load.step}" min="${e.load.min}" max="${e.load.max}" name="kg" value="${kg}"><span>kg</span></span></label>` : ''}
      <p class="small muted">Vide une série que tu n'as pas faite.</p>
      <button class="primary">Enregistrer</button>
    </form>`);
}

// ---------- Remplacer un exercice ----------
function openSwapSheet(id, i) {
  const s = findSession(id);
  const e = s.exercises[i];
  const choices = swapChoices(e, s, state);
  const hurt = Object.keys(activePains(state, s.date)).length > 0;
  openSheet(`<div class="stack swap-sheet">
      <h2>Remplacer : ${esc(e.name)}</h2>
      <p class="small muted">Même mouvement, avec le matériel ${s.home ? 'de la maison' : 'de la salle'}${hurt ? ', sans solliciter ta zone douloureuse' : ''}. Séries et repos ne changent pas.</p>
      ${e.swap.to ? `<div class="tip">⇄ Remplace « ${esc(e.swap.from)} » ${e.swap.once ? 'aujourd\'hui' : 'dans toutes tes séances'}.
        <button class="link" data-swap-pick="${id}|${i}" data-to="${esc(e.swap.from)}">Revenir à ${esc(e.swap.from)}</button></div>` : ''}
      ${choices.length ? `<ul class="swap-list">${choices.map((c) => `<li>
        <div class="swap-head"><strong>${esc(c.name)}</strong><button class="icon-btn info-btn" data-info="${c.info}" aria-label="Tuto : ${esc(c.name)}">i</button></div>
        <span class="small">${esc(c.detail)}</span>
        <div class="row-btns"><button data-swap-pick="${id}|${i}" data-to="${esc(c.name)}">Aujourd'hui</button><button class="primary" data-swap-pick="${id}|${i}" data-to="${esc(c.name)}" data-always="1">Toujours</button></div>
      </li>`).join('')}</ul>` : '<p class="small">Aucune autre variante possible ici.</p>'}
    </div>`);
}

// Compteurs répétitions / charge de la séance guidée, sur les séries comptées.
function guidedLiftEx(st) {
  if (!guided || st.kind !== 'work' || st.timed || st.countUp || st.set == null) return null;
  const e = guided.session.exercises[st.ex];
  return e.lift ? e : null;
}

function paintLift(v) {
  const box = $('#g-lift');
  const e = guidedLiftEx(v.step);
  box.hidden = !e;
  if (!e || liftStep === v.index) return;
  liftStep = v.index;
  const today = setsOn(state, e.lift.key, guided.session.date);
  const done = today[v.step.set];
  $('#g-reps').value = done?.reps ?? e.lift.target.reps;
  $('#g-kgwrap').hidden = !e.load;
  $('#g-kg').value = done?.kg ?? today[v.step.set - 1]?.kg ?? e.lift.target.kg ?? '';
  $('#g-kg').step = e.load?.step ?? 1;
}

function recordGuidedLift() {
  const st = guidedView?.step;
  const e = st && !guidedView.done && guidedLiftEx(st);
  if (!e) return;
  const reps = Number($('#g-reps').value);
  if (!(reps > 0)) return;
  const kg = e.load && $('#g-kg').value !== '' ? Number($('#g-kg').value) : null;
  recordSet(state, e.lift.key, guided.session.date, st.set, { reps, kg }, e.lift.target.tech);
  save(state);
}

function stepLift(field, dir) {
  const st = guidedView?.step;
  const e = st && guidedLiftEx(st);
  if (!e) return;
  const input = field === 'reps' ? $('#g-reps') : $('#g-kg');
  if (field === 'reps') input.value = Math.max(0, (Number(input.value) || 0) + dir);
  else {
    const { step, min, max } = e.load;
    const cur = input.value === '' ? min - (dir > 0 ? step : 0) : Number(input.value);
    input.value = Math.round(Math.min(max, Math.max(min, cur + dir * step)) * 10) / 10;
  }
}

// ---------- Résultat d'un test de la prise de référence ----------
const BENCH_HINT = { gripper: 'Charge max fermée proprement.', cooper: 'Distance parcourue en 12 minutes.' };
const BENCH_STEP = { gripper: 5, cooper: 50 };

function promptBench(key, date, elapsedMs) {
  const t = BENCH_TESTS.find((b) => b.key === key);
  const current = (state.benchmarks || []).find((b) => b.date === date)?.[key];
  // Tests au temps : le chrono a tourné jusqu'au ✓, on propose ce temps à confirmer.
  const measured = t.unit === 'secondes' && elapsedMs > 0 ? Math.round(elapsedMs / 1000) : null;
  const value = measured ?? current ?? '';
  const step = BENCH_STEP[key] || 1;
  openSheet(`<form data-form="bench-one" data-date="${date}" data-key="${key}" class="stack bench-prompt">
      <h2>${esc(t.label)}</h2>
      ${measured != null
    ? `<p>Temps mesuré : <strong>${fmtDuration(measured)}</strong></p><p class="small muted">Confirme, ou corrige si tu as lâché avant d'appuyer sur ✓.</p>`
    : `<p class="small muted">${BENCH_HINT[key] || 'Nombre de répétitions propres, sans pause.'}</p>`}
      <div class="stepper bench-stepper">
        <div><button type="button" data-bstep="${-step}" aria-label="Moins">−</button><input name="value" type="number" inputmode="numeric" min="0" step="1" value="${value}" aria-label="${esc(t.label)}"><button type="button" data-bstep="${step}" aria-label="Plus">+</button></div>
        <span class="g-caption">${t.unit}</span>
      </div>
      <div class="row-btns">
        <button type="button" data-action="close-sheet">Plus tard</button>
        <button class="primary">${measured != null ? 'Confirmer' : 'Valider'}</button>
      </div>
    </form>`);
}

// ---------- Notifications ----------
async function notify(title, body, tag) {
  if (!state.settings.notifications || !('Notification' in window) || Notification.permission !== 'granted') return;
  if (!document.hidden && tag === 'timer') return; // l'appli est à l'écran : le son et la vibration suffisent
  try {
    const reg = await navigator.serviceWorker?.ready;
    reg?.showNotification(title, { body, tag, icon: 'icons/icon-192.png', badge: 'icons/badge.png', vibrate: [200, 100, 200] });
  } catch { /* notification impossible */ }
}

async function enableNotifications() {
  if (!('Notification' in window)) return toast('Ce navigateur ne gère pas les notifications.');
  const perm = await Notification.requestPermission();
  state.settings.notifications = perm === 'granted';
  persist();
  if (perm !== 'granted') return toast('Notifications refusées. Tu peux les réactiver dans les réglages Android du site.');
  try {
    const reg = await navigator.serviceWorker.ready;
    if ('periodicSync' in reg) {
      await reg.periodicSync.register('rappel-seance', { minInterval: 6 * 3600 * 1000 });
    }
  } catch { /* synchronisation périodique indisponible */ }
  toast('Notifications activées.');
  render();
}

// Écrit le planning des 14 prochains jours pour que le service worker puisse
// envoyer le rappel du jour même quand l'appli est fermée.
async function writePlan() {
  if (!('caches' in window)) return;
  const items = [];
  const today = new Date();
  for (let i = 0; i < 14; i++) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i);
    sessionsOn(d, state).forEach((s) => items.push({ date: s.date, time: s.time, title: s.title, tip: tipFor(s.type, d.getTime()) }));
  }
  try {
    const c = await caches.open('pt-data');
    await c.put('plan.json', new Response(JSON.stringify({ enabled: state.settings.notifications, items })));
  } catch { /* cache indisponible */ }
}

// ---------- Navigation ----------
function go(v) {
  view = v;
  if (v !== 'week') openSession = null;
  render();
  window.scrollTo(0, 0);
}

function toast(msg, ms = 3500) {
  const t = $('#toast');
  t.innerHTML = msg;
  t.hidden = false;
  clearTimeout(toast.h);
  toast.h = setTimeout(() => { t.hidden = true; }, ms);
}

function render() {
  const theme = state.settings.theme || 'dark';
  if (theme === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = theme;
  document.body.classList.toggle('guided-mode', view === 'guided');
  document.querySelectorAll('nav button, .top-settings').forEach((b) => b.classList.toggle('active', b.dataset.go === view));
  const info = weekInfo(new Date(), state.settings.startDate);
  const block = blockAt(seasonPlans(state), info.week);
  $('#week-badge').textContent = `Semaine ${info.week} · ${block ? block.name : info.phase.name}`;
  const main = $('#main');
  main.innerHTML = {
    today: renderToday, week: renderWeek, timer: renderTimer, food: renderFood, stats: renderStats, settings: renderSettings, guided: renderGuided,
  }[view]();
  if (view === 'timer') paintTimer();
  if (view === 'settings') cloudDrawn = cloudShape(cloudStatus());
  liftStep = null;
  if (view === 'guided') paintGuided();
  if (view === 'today' || view === 'stats') fillPhotos(main);
  main.querySelectorAll('details[data-keep]').forEach((el) => { const v = userOpen[el.dataset.keep]; if (v !== undefined) el.open = v; });
  paintRestBar();
  syncHistory();
}

// ---------- Historique : le geste retour du téléphone revient à l'écran précédent ----------
// Chaque écran (onglet, recette, onglet de l'alimentation, séance ouverte) est une entrée de l'historique,
// avec la position de défilement pour y revenir au même endroit.
let replaceNav = false; // vrai pour passer d'une recette à l'autre sans empiler l'historique
let backArmed = false;
let skipPop = false; // retour en cours après la fermeture d'une fiche
const navState = () => ({ view, foodTab, openRecipe, openSession });
const sameNav = (a, b) => !!a && !!b && JSON.stringify(a) === JSON.stringify(b);
if ('scrollRestoration' in history) history.scrollRestoration = 'manual';

function syncHistory() {
  if (skipPop) return; // repris une fois le retour de la fiche traité
  const nav = navState();
  const cur = history.state;
  const replace = replaceNav || !cur?.nav;
  replaceNav = false;
  if (sameNav(cur?.nav, nav)) return;
  if (replace) return history.replaceState({ nav, prev: cur?.prev || null }, '');
  history.replaceState({ ...cur, y: window.scrollY }, '');
  history.pushState({ nav, prev: cur.nav }, '');
}

// Retour vers un écran : par l'historique quand c'est l'écran précédent, pour que le geste retour reste cohérent.
function backTo(patch) {
  const target = { ...navState(), ...patch };
  if (sameNav(history.state?.prev, target)) return history.back();
  ({ view, foodTab, openRecipe, openSession } = target);
  render();
  window.scrollTo(0, 0);
}

window.addEventListener('popstate', (e) => {
  // Retour lancé par la fermeture d'une fiche : rien à changer.
  if (skipPop) { skipPop = false; return syncHistory(); }
  // Une fiche ouverte : le geste retour la ferme et on reste sur l'écran.
  if (!$('#sheet').hidden) {
    $('#sheet').hidden = true;
    return;
  }
  // Séance guidée en cours : un second geste retour, dans les 3 s, pour la quitter.
  if (view === 'guided' && guided && !guided.done && !backArmed) {
    backArmed = true;
    setTimeout(() => { backArmed = false; }, 3000);
    history.pushState({ nav: navState(), prev: e.state?.nav || null }, '');
    return toast('Refais le geste retour pour quitter la séance guidée.', 3000);
  }
  if (view === 'guided' && guided) { backArmed = false; return quitGuided(true); }
  const nav = e.state?.nav;
  if (!nav) return;
  ({ view, foodTab, openRecipe, openSession } = nav);
  if (view === 'guided' && !guided) view = 'today';
  replaceNav = true;
  render();
  window.scrollTo(0, e.state.y || 0);
});

// ---------- Aujourd'hui ----------
function renderToday() {
  const now = new Date();
  const list = sessionsOn(now, state);
  const dateLabel = now.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  const today = ymd(now);
  const hurting = Object.keys(activePains(state, today)).length > 0;
  let html = `<h1 class="cap today-title">${dateLabel}</h1>`;
  if (!list.length) {
    const next = nextSession(now);
    html += `<section class="card rest"><h2>${icon('rest')} Jour de repos</h2><p class="small">Récupère : marche, mobilité douce, hydratation.</p>
      ${next ? `<p class="next-session">Prochaine séance <strong>${nextDayLabel(next.date, today)} à ${next.time}</strong> : ${esc(next.title)}.</p>` : ''}</section>`;
  }
  html += mealLine(today);
  if (hurting) html += painCard(today);
  // Prise de référence : en haut quand elle est à faire dans 3 jours ou moins, sinon en bas de la page.
  const due = benchDue(state, now);
  const soon = due.due || due.inDays <= 3;
  const ref = referenceSession(now, state);
  const refBlock = `<details class="card ref-wrap bench-wrap" data-keep="ref" ${opened('ref', false) ? 'open' : ''}>
      <summary>${icon('ruler')} Prise de référence${ref.mode === 'grimpe' ? ' escalade' : ''} ${due.due ? '<span class="pill due">À faire</span>' : `<span class="muted small">· ${due.inDays <= 1 ? 'demain' : `dans ${due.inDays} j`}</span>`}</summary>
      <p class="small muted">Toutes les 4 semaines : tes résultats recalculent niveaux, répétitions, charges et allures.</p>
      ${sessionCard(ref)}
    </details>`;
  if (soon) html += refBlock;
  if (list.length) html += formCard(today);
  list.forEach((s) => { html += sessionCard(s); });
  // Raccourcis : chaque tuile ouvre sa section repliée plus bas (ou la fiche pour noter une grimpe).
  const routine = routineSession(now, state);
  const relax = detenteSession(now, state);
  const tiles = [
    `<button class="tile-btn" data-climb-new="${today}">${icon('climb')}<span>Noter une grimpe</span></button>`,
    `<button class="tile-btn${logFor(routine) ? ' done' : ''}" data-today="routine">${icon('neck')}<span>Nuque et dos</span></button>`,
    `<button class="tile-btn" data-today="abs">${icon('flame')}<span>Abdos</span></button>`,
    `<button class="tile-btn${logFor(relax) ? ' done' : ''}" data-today="detente">${icon('leaf')}<span>Détente</span></button>`,
  ];
  html += `<div class="tiles-row">${tiles.join('')}</div>`;
  const climbedToday = (state.climbs || []).some((c) => c.date === today);
  if (!list.some((s) => s.climbing) && (climbedToday || activeProjects(state).length)) html += `<section class="card">${dayClimbs(today)}${projectPanel(today)}</section>`;
  const routineLogged = !!logFor(routine);
  const abs = absSession(now, state);
  html += `<div class="more-list">
    <details class="card ref-wrap routine-wrap" data-keep="routine" ${opened('routine', false) ? 'open' : ''}>
      <summary>${icon('neck')} Routine nuque et dos <span class="muted small">· ${routine.duration}${routineLogged ? ' · faite' : ''}</span></summary>
      <p class="small muted">Prévention du grimpeur : nuque, haut du dos, épaules et avant-bras.</p>
      ${sessionCard(routine)}
    </details>
    <details class="card ref-wrap abs-wrap" data-keep="abs" ${opened('abs', false) ? 'open' : ''}>
      <summary>${icon('flame')} Parcours abdos <span class="muted small">· ${abs.duration}, ${abs.home ? 'à la maison' : 'en salle'}</span></summary>
      ${sessionCard(abs)}
    </details>
    ${detenteCard(now)}
    ${hurting ? '' : painCard(today)}
    <details class="card" data-keep="extra"><summary>${icon('plus')} Noter une séance hors programme</summary>
      <form data-form="extra" class="stack">
        <label>Type <select name="type">${Object.entries(TYPES).map(([k, t]) => `<option value="${k}">${t.label}</option>`).join('')}</select></label>
        <label>Intitulé <input name="title" placeholder="Ex. grimpe avec des potes" required></label>
        ${feedbackFields('extra', true)}
        <button class="primary">Enregistrer</button>
      </form></details>
  </div>`;
  if (!soon) html += refBlock;
  return html;
}

// Repas du jour en une ligne (le détail est dans Alimentation).
function mealLine(today) {
  const day = foodState().plan[today] || {};
  const planned = Object.entries(SLOTS).map(([slot, label]) => [label, day[slot]]).filter(([, v]) => v);
  const item = (v) => (recipeById(v) ? `<button class="link strong" data-recipe="${v}" data-go-food>${esc(recipeById(v).name.split(',')[0])}</button>` : `<span>${OUTSIDE[v]}</span>`);
  if (planned.length) return `<p class="meal-line">${icon('food')} ${planned.map(([label, v]) => `<span class="muted">${label}</span> ${item(v)}`).join(' · ')}</p>`;
  const { dinners } = suggestMeals(trainingOn(new Date()).length > 0, new Date());
  return `<p class="meal-line">${icon('food')} <span class="muted">Idée pour ce soir</span> ${item(dinners[0].id)}</p>`;
}

// Parcours détente : zones de courbatures à cocher (proposées selon les dernières séances), séance guidée.
function detenteCard(now) {
  const today = ymd(now);
  const relax = detenteSession(now, state);
  const done = !!logFor(relax);
  const zones = soreZones(state, today);
  const strong = state.forms?.[today]?.sore === 0;
  return `<details class="card ref-wrap relax-wrap" data-keep="detente" ${opened('detente', strong && !done) ? 'open' : ''}>
      <summary>${icon('leaf')} Parcours détente <span class="muted small">· ${relax.duration}${done ? ' · fait' : ''}</span></summary>
      <p class="small muted">Étirements doux, mobilité et respiration pour récupérer. ${state.recovery?.[today] ? 'Où as-tu des courbatures ?' : 'Zones proposées selon tes dernières séances, change-les si besoin :'}</p>
      <div class="chips zone-chips">${Object.entries(SORE_ZONES).map(([k, l]) => `<label class="chip-check"><input type="checkbox" data-sore="${k}" ${zones.includes(k) ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div>
      ${sessionCard(relax)}
    </details>`;
}

// ---------- État de forme ----------
const FORM_EFFECT = { low: 'séance allégée d\'une série par exercice', normal: 'séance prévue, sans changement', high: 'série bonus proposée' };

function formCard(day) {
  const level = formLevel(state, day);
  if (level && !formEdit) {
    return `<section class="card form-card ${level}"><p><i class="form-dot"></i><span><strong>${FORM_LABELS[level]}</strong> aujourd'hui : ${FORM_EFFECT[level]}.</span>
      <button class="link" data-form-edit="1">Modifier</button></p></section>`;
  }
  const cur = state.forms?.[day] || {};
  return `<details class="card form-card" data-keep="form" ${opened('form', formEdit) ? 'open' : ''}>
      <summary>${icon('mood')} Comment tu te sens ? <span class="muted small">· ajuste ta séance</span></summary>
      <form data-form="form" data-date="${day}" class="stack">
        ${FORM_QUESTIONS.map((q) => `<fieldset class="form-q"><legend>${q.label}</legend><div class="seg">${q.options.map((o, v) => `<label><input type="radio" name="${q.key}" value="${v}" required ${cur[q.key] === v ? 'checked' : ''}><span>${o}</span></label>`).join('')}</div></fieldset>`).join('')}
        <button class="primary">Adapter ma séance</button>
        <p class="small muted">Une vraie douleur ? Signale-la plus bas : les exercices concernés seront retirés.</p>
      </form>
    </details>`;
}

// ---------- Douleurs ----------
function zoneChips(name, exclude = []) {
  return `<div class="chips zone-chips">${Object.entries(ZONES).filter(([k]) => !exclude.includes(k)).map(([k, l]) => `<label class="chip-check"><input type="checkbox" name="${name}" value="${k}"><span>${l}</span></label>`).join('')}</div>`;
}

function painCard(day) {
  const active = activePains(state, day);
  const zones = Object.keys(active);
  const form = `<form data-form="pain" data-date="${day}" class="stack">
      ${zoneChips('zone', zones)}
      <p class="small muted">Pendant 7 jours, les exercices qui sollicitent ces zones sont retirés de tes séances. Douleur vive, gonflement ou douleur qui dure : consulte.</p>
      <button class="primary">Adapter mes séances</button>
    </form>`;
  if (!zones.length) return `<details class="card pain-card" data-keep="pain"><summary>${icon('pain')} Signaler une douleur</summary>${form}</details>`;
  return `<section class="card pain-card active">
      <h2>${icon('pain')} Douleur en cours</h2>
      <p class="small muted">Les exercices qui sollicitent ces zones sont retirés de tes séances.</p>
      <ul class="pain-list">${zones.map((z) => `<li><span><strong>${ZONES[z]}</strong> <span class="muted small">jusqu'au ${shortDate(active[z])}</span></span>
        <button data-heal="${z}">Ça va mieux</button></li>`).join('')}</ul>
      ${zones.length < Object.keys(ZONES).length ? `<details data-keep="pain-more"><summary class="small">Signaler une autre douleur</summary>${form}</details>` : ''}
    </section>`;
}

// ---------- Carnet d'escalade ----------
const sentClimb = (c) => c.style !== 'travail';

function bestClimb(date) {
  const sends = (state.climbs || []).filter((c) => c.date === date && sentClimb(c));
  const pick = sends.some((c) => c.kind === 'voie') ? sends.filter((c) => c.kind === 'voie') : sends;
  return pick.reduce((best, c) => (GRADES.indexOf(c.grade) > GRADES.indexOf(best ?? '') ? c.grade : best), null);
}

// Voie en cotation, bloc dans le niveau d'une de tes salles (ou en cotation) : le bon menu s'affiche selon le type.
function kindPicker(kind, grade, level) {
  return `<div class="climb-row">
      <div class="seg">${['bloc', 'voie'].map((k) => `<label><input type="radio" name="kind" value="${k}" ${kind === k ? 'checked' : ''}><span>${k === 'voie' ? 'Voie' : 'Bloc'}</span></label>`).join('')}</div>
      <span class="kind-bloc">${levelSelect('level', level)}</span>
      <span class="kind-voie"><select name="grade" aria-label="Cotation">${GRADES.map((g) => `<option ${g === grade ? 'selected' : ''}>${g}</option>`).join('')}</select></span>
    </div>`;
}

function levelSelect(name, selected, label = 'Niveau', blank = false) {
  const opt = (value, text) => `<option value="${esc(value)}" ${value === selected ? 'selected' : ''}>${esc(text)}</option>`;
  return `<select name="${name}" aria-label="${label}">${blank ? '<option value="">—</option>' : ''}
      ${(state.settings.gyms || []).map((g) => `<optgroup label="${esc(g.name)}">${g.levels.map((l) => opt(`${g.id}|${l.name}`, l.name)).join('')}</optgroup>`).join('')}
      <optgroup label="Cotation">${GRADES.map((x) => opt(`|${x}`, x)).join('')}</optgroup>
    </select>`;
}

// « g1|Rose » → { gym, level, grade (équivalence) } ; « |6b » → { grade }.
function parseLevel(v) {
  const [gym, level] = String(v || '').split('|');
  if (!gym) return { grade: level || GRADES[state.adapt.gradeIdx] };
  return { gym, level, grade: statGrade(levelGrade(state.settings, gym, level) ?? GRADES[state.adapt.gradeIdx]) };
}

// Niveau proposé pour une cotation : le plus proche dans la dernière salle utilisée.
function levelValue(grade, gymId = lastClimb.gym) {
  const gym = gymOf(state.settings, gymId) || state.settings.gyms?.[0];
  const l = gym && nearestLevel(gym, grade);
  return l ? `${gym.id}|${l.name}` : `|${grade}`;
}

// Cotation affichée dans le repère d'une salle : « Rose (≈ 6b) ».
function inGym(gymId, grade) {
  const l = nearestLevel(gymOf(state.settings, gymId), grade);
  return l ? `${esc(l.name)} (≈ ${grade})` : grade;
}

// ---------- Projets ----------
const kindLabel = (k) => (k === 'voie' ? 'Voie' : 'Bloc');
const highLabel = (v) => (v >= 100 ? 'sommet' : (HIGHS.find((h) => h.value === v)?.label ?? `${v} %`).toLowerCase());
const plural = (n, w) => `${n} ${w}${n > 1 ? 's' : ''}`;

function projectProgress(p, st = projectStats(p)) {
  if (p.status === 'enchaine') return `enchaîné le ${shortDate(p.sent)}, ${plural(st.tries, 'essai')} sur ${plural(st.sessions, 'séance')}`;
  if (!st.sessions) return 'pas encore essayé';
  return `${plural(st.sessions, 'séance')}, ${plural(st.tries, 'essai')}${st.best ? `, point haut : ${highLabel(st.best)}` : ''}`;
}

const projectWhere = (p) => [kindLabel(p.kind), p.gym && esc(gymOf(state.settings, p.gym)?.name ?? ''), p.level && `≈ ${p.grade}`, p.place && esc(p.place)].filter(Boolean);
const projectSummary = (p) => [...projectWhere(p), projectProgress(p)].join(' · ');

function projectHead(p) {
  return `<button class="project-head" data-project="${p.id}">
      <span class="photo thumb" hidden><img data-photo="${p.id}" alt=""></span>
      <span class="grade-tag${p.kind === 'bloc' ? ' bloc' : ''}">${esc(gradeTag(p))}</span>
      <span class="project-name"><strong>${esc(p.name)}</strong><span class="small muted">${projectSummary(p)}</span></span>
    </button>`;
}

// Dans la séance : essais du jour, point haut, enchaînement.
function projectPanel(date, kind = null) {
  const active = activeProjects(state).sort((a, b) => (b.kind === kind) - (a.kind === kind));
  const sentToday = (state.projects || []).filter((p) => p.sent === date);
  return `<details class="projects" data-keep="projects" ${active.length || sentToday.length ? 'open' : ''}>
      <summary>${icon('target')} Projets${active.length ? ` <span class="muted small">· ${active.length} en cours</span>` : ''}</summary>
      ${sentToday.map((p) => `<p class="small sent-line">🎉 ${esc(p.name)} (${esc(gradeTag(p))}) enchaîné aujourd'hui !</p>`).join('')}
      ${active.length ? `<ul class="project-list">${active.map((p) => {
        const day = p.log?.[date] || {};
        const tries = day.tries || 0;
        return `<li>${projectHead(p)}
          <div class="project-today">
            <div class="try-count"><button data-ptry="${p.id}|${date}|-1" aria-label="Un essai de moins" ${tries ? '' : 'disabled'}>−</button><span><strong>${tries}</strong> essai${tries > 1 ? 's' : ''}</span><button data-ptry="${p.id}|${date}|1" aria-label="Un essai de plus">+1</button></div>
            <select data-phigh="${p.id}|${date}" aria-label="Point haut aujourd'hui"><option value="">Point haut…</option>${HIGHS.map((h) => `<option value="${h.value}" ${day.high === h.value ? 'selected' : ''}>${h.label}</option>`).join('')}</select>
            <button class="primary" data-psend="${p.id}|${date}">Enchaîné !</button>
          </div>
          ${tries >= TRIES_PER_SESSION ? `<p class="small muted">${tries} essais : garde de la fraîcheur pour la prochaine séance, la qualité des essais compte plus que leur nombre.</p>` : ''}
        </li>`;
      }).join('')}</ul>` : `<p class="small muted">Une ${kind === 'voie' ? 'voie' : 'voie ou un bloc'} à ta limite, travaillé${kind === 'voie' ? 'e' : ''} sur plusieurs séances : note tes essais et ton point haut jusqu'à l'enchaînement.</p>`}
      ${active.length > MAX_ACTIVE ? `<p class="small muted">Plus de ${MAX_ACTIVE} projets en cours : concentre-toi sur deux ou trois et mets les autres de côté.</p>` : ''}
      <button data-project-new="${kind || 'bloc'}">+ Nouveau projet</button>
    </details>`;
}

// Dans Suivi : en cours, enchaînés, mis de côté.
function projectsCard() {
  const all = state.projects || [];
  const active = activeProjects(state);
  const sent = all.filter((p) => p.status === 'enchaine').sort((a, b) => b.sent.localeCompare(a.sent));
  const parked = all.filter((p) => p.status === 'abandonne');
  const list = (ps) => `<ul class="project-list">${ps.map((p) => `<li>${projectHead(p)}</li>`).join('')}</ul>`;
  return `<section class="card projects-card"><h2>${icon('target')} Projets</h2>
      ${active.length ? list(active) : '<p class="small muted">Aucun projet en cours. Choisis une voie ou un bloc une cotation au-dessus de ton max, et note tes essais séance après séance.</p>'}
      ${sent.length ? `<h3>Enchaînés</h3>${list(sent)}` : ''}
      ${parked.length ? `<details data-keep="parked"><summary class="small">Mis de côté (${parked.length})</summary>${list(parked)}</details>` : ''}
      <button data-project-new="bloc">+ Nouveau projet</button>
    </section>`;
}

function openProjectSheet(id) {
  const p = (state.projects || []).find((x) => x.id === id);
  if (!p) return;
  const st = projectStats(p);
  const status = {
    actif: `<button data-pstatus="${p.id}|abandonne">Mettre de côté</button>`,
    abandonne: `<button data-pstatus="${p.id}|actif">Reprendre</button>`,
    enchaine: `<button data-pstatus="${p.id}|actif">Annuler l'enchaînement</button>`,
  }[p.status];
  openSheet(`<div class="stack project-sheet">
      <figure class="photo big" hidden><img data-photo="${p.id}" alt="Photo du projet"></figure>
      <h2><span class="grade-tag${p.kind === 'bloc' ? ' bloc' : ''}">${esc(gradeTag(p))}</span> ${esc(p.name)}</h2>
      <p class="small muted">${[...projectWhere(p), `depuis le ${shortDate(p.created)}`, PROJECT_STATUS[p.status].toLowerCase()].join(' · ')}</p>
      ${p.notes ? `<p class="small project-notes">${esc(p.notes)}</p>` : ''}
      <p class="small">${projectProgress(p, st)[0].toUpperCase()}${projectProgress(p, st).slice(1)}.</p>
      ${st.sessions ? projectChart(p) : ''}
      <div class="row-btns"><button data-project-edit="${p.id}">Modifier</button>${status}</div>
      <button class="link danger-link" data-pdel="${p.id}">Supprimer le projet</button>
    </div>`);
  fillPhotos($('#sheet-body'));
}

function openProjectForm(id, kind = 'bloc') {
  const p = id ? (state.projects || []).find((x) => x.id === id) : null;
  const k = p?.kind || kind;
  const grade = p?.kind === 'voie' ? p.grade : suggestGrade(state, 'voie');
  const level = p?.kind === 'bloc' ? (p.gym ? `${p.gym}|${p.level}` : `|${p.grade}`) : levelValue(suggestGrade(state, 'bloc'));
  openSheet(`<form data-form="project" data-id="${p?.id || ''}" class="stack project-form">
      <h2>${p ? 'Modifier le projet' : 'Nouveau projet'}</h2>
      ${kindPicker(k, grade, level)}
      <label>Nom <input name="name" maxlength="40" placeholder="Ex. le dévers jaune" value="${esc(p?.name || '')}"></label>
      <label>Secteur, couleur des prises <input name="place" maxlength="60" placeholder="Ex. mur du fond, prises vertes" value="${esc(p?.place || '')}"></label>
      <label>Notes <textarea name="notes" rows="3" maxlength="400" placeholder="Méthode, mouvement clé, pied à ne pas oublier…">${esc(p?.notes || '')}</textarea></label>
      <label>Photo <input type="file" name="photo" accept="image/*"></label>
      <p class="small muted">La photo reste sur ce téléphone, elle n'est pas sauvegardée en ligne.</p>
      <button class="primary">${p ? 'Enregistrer' : 'Ajouter le projet'}</button>
    </form>`);
}

async function submitProject(f, fd) {
  const kind = fd.get('kind');
  const at = kind === 'bloc' ? parseLevel(fd.get('level')) : { grade: fd.get('grade') };
  const fields = { name: fd.get('name') || '', kind, gym: undefined, level: undefined, ...at, place: fd.get('place') || '', notes: fd.get('notes') || '' };
  let p;
  if (f.dataset.id) {
    state.projects = (state.projects || []).map((x) => (x.id === f.dataset.id ? { ...x, ...fields, name: fields.name.trim() || x.name, place: fields.place.trim(), notes: fields.notes.trim() } : x));
    p = state.projects.find((x) => x.id === f.dataset.id);
    // Le projet enchaîné garde sa croix à jour dans le carnet d'escalade.
    state.climbs = (state.climbs || []).map((c) => (c.project === p.id ? { ...c, kind: p.kind, grade: p.grade, gym: p.gym, level: p.level } : c));
  } else {
    p = addProject(state, fields, ymd(new Date()));
  }
  persist();
  const photo = fd.get('photo');
  if (photo?.size) {
    try { await savePhoto(p.id, photo); } catch { toast('Photo non enregistrée sur ce téléphone.'); }
  }
  closeSheet();
  render();
  toast(f.dataset.id ? 'Projet modifié.' : `Projet ajouté : ${p.name}. Bonne chasse ! 🎯`, 2500);
}

// Suivre une grimpe en travail comme projet, avec une photo pour la retrouver.
function openFollowSheet(id) {
  const c = (state.climbs || []).find((x) => x.id === id);
  if (!c) return;
  openSheet(`<form data-form="follow" data-id="${c.id}" class="stack">
      <h2>Suivre comme projet</h2>
      <p class="small muted">${c.kind === 'voie' ? 'Voie' : 'Bloc'} ${esc(gradeTag(c))}, noté le ${shortDate(c.date)}. Tes essais seront suivis séance après séance.</p>
      <label>Nom <input name="name" maxlength="40" value="${esc(c.name || '')}" placeholder="Ex. le dévers jaune"></label>
      <label>Photo pour le retrouver <input type="file" name="photo" accept="image/*"></label>
      <button class="primary">Suivre ce projet</button>
    </form>`);
}

// « lundi 26 octobre (demain) » : jour et date de la prochaine séance du planning.
function nextDayLabel(date, today) {
  const d = parseYmd(date);
  const label = d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  const t = parseYmd(today);
  return ymd(new Date(t.getFullYear(), t.getMonth(), t.getDate() + 1)) === date ? `${label} (demain)` : label;
}

function nextSession(from) {
  for (let i = 1; i <= 14; i++) {
    const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i);
    const s = sessionsOn(d, state)[0];
    if (s) return s;
  }
  return null;
}

function logFor(s) {
  return state.logs.find((l) => l.date === s.date && l.sessionIndex === s.index && !l.extra);
}

function sessionCard(s) {
  const id = `${s.date}#${s.index}`;
  const done = state.checks[id] || [];
  const log = logFor(s);
  const hasRun = s.run;
  const pill = s.reference ? `${icon('ruler')} Référence` : s.mobility ? (s.key === 'detente' ? `${icon('leaf')} Détente` : `${icon('neck')} Routine`) : s.bonus ? `${icon('flame')} Abdos` : TYPES[s.type].label;
  const tags = [
    s.home && !s.reference && !s.mobility ? `${icon('home')} Maison` : '',
    s.express ? `${icon('bolt')} Express` : '',
    s.gym ? `${icon('ticket')} Salle ce jour-là` : '',
  ].filter(Boolean).map((x) => `<span class="pill ghost">${x}</span>`).join(' ');
  const infos = [
    s.reference ? (s.climbing ? 'Fais les tests reposé, dans l\'ordre. Note chaque résultat en bas.' : 'Fais les tests reposé, dans l\'ordre, avec les repos indiqués. Note chaque résultat en bas.') : s.mobility ? '' : `Semaine ${s.week} · ${s.phase.name} : ${s.phase.note}`,
    s.block && !s.reference && !s.bonus ? `Bloc ${s.block.name} (semaine ${s.block.weekIn} sur ${s.block.weeks}) : ${s.block.note}` : '',
    ...s.notes,
    s.reference || s.mobility ? '' : `Conseil : ${tipFor(s.type === 'cardio' && state.settings.access.course === false ? 'cardioSansCourse' : s.type, parseYmd(s.date).getTime())}`,
  ].filter(Boolean);
  // Les consignes importantes de la séance (douleur, reprise, temps) restent visibles, le reste est replié.
  const key = (n) => /^(Douleur|Doigts douloureux|Séance ramenée|Séance allongée|Pas de limite|Tu as grimpé hier)/.test(n);
  const shown = s.notes.filter(key);
  const folded = infos.filter((n) => !shown.includes(n));
  const guidedOk = !s.climbing;
  return `<section class="card session${s.reference ? ' ref-session' : ''}${s.bonus ? ' bonus-session' : ''}${s.climbing ? ' climb-session' : ''}" style="--accent:${s.mobility ? 'var(--rest)' : TYPES[s.type].color}">
    <div class="session-head">
      <span class="pills"><span class="pill">${pill}</span> ${tags}</span>
      <span class="muted small">${s.reference || s.bonus ? 'Quand tu veux' : `${slotLabel(s.slot)} · ${s.time}`}</span>
    </div>
    <h2 class="session-title">${esc(s.title)}</h2>
    <p class="total"><strong>${s.free ? 'Sans limite' : s.duration}</strong> <span class="muted small">${s.free ? 'grimpe à ton rythme' : 'repos compris'}</span></p>
    ${slotSwitch(s, id, log)}
    ${s.choosable && !log ? `<div class="seg choice-seg" role="group" aria-label="Au programme">${[['bloc', 'Bloc'], ['voie', 'Voie'], ['mix', 'Les deux']].map(([k, l]) => `<button type="button" data-choice="${id}|${k}|${s.planned}" class="${s.choice === k ? 'active' : ''}">${l}</button>`).join('')}</div>` : ''}
    ${log || s.reference || s.mobility || s.express ? '' : durationPick(s, id)}
    ${s.climbing && !log ? roomLine(s, id) : ''}
    ${s.slot === 'midi' && !s.minutes && !s.free && s.totalSeconds > 80 * 60 ? `<p class="small note">${icon('clock')} Le midi, tu as 1h20 au plus : choisis un temps dispo plus court si besoin.</p>` : ''}
    ${shown.map((n) => `<p class="small note">${icon('info')} ${esc(n)}</p>`).join('')}
    ${folded.length ? `<details class="infos" data-keep="infos-${id}"><summary class="small">${icon('info')} Infos de la séance <span class="muted">· ${folded.length}</span></summary>${folded.map((n) => `<p class="small">${esc(n)}</p>`).join('')}</details>` : ''}
    ${guidedOk ? `<button class="primary guided-btn" data-guided="${id}">${icon('play')} Lancer la séance guidée</button>` : ''}
    <div class="alt-links">
      ${log || s.reference || s.bonus || homeOff(state) ? '' : `<button class="link" data-express="${id}">${s.express ? 'Revenir à la séance prévue' : `${icon('bolt')} Pas le temps ? Version express (25 min, maison)`}</button>`}
      ${log || !s.gymable ? '' : `<button class="link" data-gymday="${id}">${s.gym ? `${icon('home')} Revenir à la séance maison` : `${icon('ticket')} Je vais ${s.type === 'escalade' ? 'à la salle d\'escalade' : 'à la salle de sport'} ce jour-là`}</button>`}
    </div>
    <ol class="exercises">
      ${s.exercises.map((e, i) => exerciseRow(s, id, e, i, done.includes(i), log)).join('')}
    </ol>
    ${s.type === 'escalade' && !s.home && !s.reference ? dayClimbs(s.date) + projectPanel(s.date, s.key === 'voie' ? 'voie' : 'bloc') : ''}
    ${s.reference ? benchForm(s.date, s.mode) : s.mobility ? routineDone(id, log) : log ? `<div class="logged">${icon('check')} Séance notée : <strong>${feelLabel(log.feeling)}</strong>${log.completed === false ? ', arrêtée avant la fin' : ''}${log.maxGrade ? `, max ${log.maxGrade}` : ''}${log.zones?.length ? `, douleur ${log.zones.map((z) => ZONES[z].toLowerCase()).join(', ')}` : ''}
        <button class="link" data-unlog="${log.id}">Modifier</button></div>`
    : `<form data-form="log" data-date="${s.date}" data-index="${s.index}" class="stack feedback">
        <h3>Comment ça s'est passé ?</h3>
        ${feedbackFields(id, false, s.home ? 'maison' : s.type, hasRun, bestClimb(s.date), s.key === 'bloc')}
        <button class="primary">Terminer la séance</button>
      </form>`}
  </section>`;
}

// Un exercice : grimper x blocs ou voies se coche passage par passage, le reste garde son chrono.
function exerciseRow(s, id, e, i, done, log) {
  const climb = e.climb && !s.home;
  const n = climb ? progressOf(state, id, i, e) : 0;
  const restCfg = e.rest ? { mode: 'countdown', seconds: e.rest, label: `Repos · ${e.name}` } : null;
  const timerBtn = climb
    ? (restCfg ? `<button class="icon-btn" data-rest='${esc(JSON.stringify(restCfg))}' aria-label="Lancer le repos">${icon('timer')}</button>` : '')
    : (e.timer ? `<button class="icon-btn" data-timer='${esc(JSON.stringify(e.timer))}' aria-label="Lancer le chrono">${icon('timer')}</button>` : '');
  const pips = climb ? `<div class="pips" role="group" aria-label="Passages faits">${Array.from({ length: Math.max(e.sets, n) }, (_, k) => `<button type="button" class="pip${k < n ? ' on' : ''}" data-tick="${id}|${i}|${k}" aria-label="${esc(e.setLabels?.[k] ?? `${k + 1}`)}">${esc(e.setLabels?.[k] ?? k + 1)}</button>`).join('')}
      ${e.climb.log && !log ? `<button type="button" class="pip other" data-climb-other="${id}|${i}">${icon('plus')} Autre</button>` : ''}</div>` : '';
  return `<li class="${done ? 'done' : ''}${climb ? ' climb-ex' : ''}">
      ${climb ? `<span class="check"><span class="ex-num">${n}/${e.sets}</span>` : `<label class="check"><input type="checkbox" data-check="${id}" data-i="${i}" ${done ? 'checked' : ''}>`}
        <span><strong>${esc(e.name)}</strong>${e.swap?.to ? `<br><span class="ex-swap">À la place de ${esc(e.swap.from)}${e.swap.once ? ', aujourd\'hui' : ''}</span>` : ''}<br><span class="small">${esc(e.detail)}</span>
        ${climb ? '' : `<span class="ex-meta">≈ ${fmtDuration(e.seconds)}${e.restAfter ? ` · puis ${fmtDuration(e.restAfter)} de repos` : ''}</span>`}
        ${e.lift ? liftLine(e, s.date) : ''}</span>${climb ? '</span>' : '</label>'}
      <span class="ex-actions">
        ${e.info ? `<button class="icon-btn info-btn" data-info="${[].concat(e.info).join(',')}" aria-label="Tuto : ${esc(e.name)}">i</button>` : ''}
        ${e.lift ? `<button class="icon-btn" data-lift="${id}|${i}" aria-label="Noter mes séries">${icon('book')}</button>` : ''}
        ${e.swap && !log ? `<button class="icon-btn" data-swap="${id}|${i}" aria-label="Remplacer : ${esc(e.name)}">${icon('swap')}</button>` : ''}
        ${timerBtn}
      </span>
      ${pips}
    </li>`;
}

// Salle d'escalade du jour et équipements de sa salle d'entraînement (mémorisés, modifiables).
function roomLine(s, id) {
  const gyms = state.settings.gyms || [];
  const gym = gymOf(state.settings, state.settings.climbGym) || gyms[0];
  const equip = gym?.room?.equip || [];
  const use = gym?.room?.use ?? equip;
  const off = !!state.roomOff?.[id];
  return `<div class="room-line">
      ${gyms.length > 1 ? `<label class="inline-select">Salle <select data-climbgym="1">${gyms.map((g) => `<option value="${g.id}" ${g.id === gym?.id ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}</select></label>` : ''}
      ${equip.length ? `<details class="room" data-keep="room-${id}"><summary class="small">Salle d'entraînement · ${off ? 'pas aujourd\'hui' : `${use.filter((k) => equip.includes(k)).length} équipement${use.length > 1 ? 's' : ''}`}</summary>
        <div class="chips">${equip.map((k) => `<button type="button" class="chip${use.includes(k) && !off ? ' on' : ''}" data-equip="${k}" ${off ? 'disabled' : ''}>${esc(EQUIPMENT[k])}</button>`).join('')}</div>
        <label class="row small"><input type="checkbox" data-roomoff="${id}" ${off ? 'checked' : ''}> Pas de salle d'entraînement aujourd'hui</label>
      </details>` : ''}
    </div>`;
}

// Grimpes notées ce jour-là, et le bouton pour en noter une.
function dayClimbs(date) {
  const list = (state.climbs || []).filter((c) => c.date === date);
  return `<div class="day-climbs">
      <div class="row-head"><h3>${icon('climb')} Grimpes du jour${list.length ? ` <span class="muted small">· ${list.filter(sentClimb).length} enchaînée${list.filter(sentClimb).length > 1 ? 's' : ''} sur ${list.length}</span>` : ''}</h3>
        <button class="chip" data-climb-new="${date}">${icon('plus')} Noter</button></div>
      ${list.length ? climbList(list) : ''}
    </div>`;
}

function climbList(list, withDate = false) {
  return `<ul class="climb-list">${list.map((c) => `<li><span class="grade-tag${c.kind === 'bloc' ? ' bloc' : ''}">${esc(gradeTag(c))}</span>
      <span class="climb-text">${[withDate ? shortDate(c.date) : '', c.name ? esc(c.name) : (c.kind === 'voie' ? 'Voie' : 'Bloc'), c.style ? CLIMB_STYLES[c.style] : '', c.tries ? plural(c.tries, 'essai') : '', c.level ? `<span class="muted">≈ ${c.grade}</span>` : '', c.project ? 'projet enchaîné' : c.follow ? 'suivi en projet' : ''].filter(Boolean).join(' · ')}</span>
      ${c.style === 'travail' && !c.follow && !c.project ? `<button class="chip small-chip" data-climb-follow="${c.id}">Suivre</button>` : ''}
      <button class="link" data-climb-del="${c.id}" aria-label="Retirer">✕</button></li>`).join('')}</ul>`;
}

// Noter une grimpe : librement (date au choix) ou depuis un exercice de séance (« Autre »).
function openClimbSheet({ date = ymd(new Date()), kind = lastClimb.kind, target = null, src = null } = {}) {
  const at = target ? climbAt(state.settings, kind, target) : null;
  const grade = kind === 'voie' && at ? at.grade : lastClimb.grade ?? GRADES[state.adapt.gradeIdx];
  const level = kind === 'bloc' && at?.level ? `${at.gym}|${at.level}` : lastClimb.level ?? levelValue(GRADES[state.adapt.gradeIdx], state.settings.climbGym);
  openSheet(`<form data-form="climb" data-src="${esc(src || '')}" class="stack climb-form">
      <h2>Noter une grimpe</h2>
      <label>Date <input type="date" name="date" value="${date}" max="${ymd(new Date())}" ${src ? 'readonly' : ''}></label>
      ${kindPicker(kind, grade, level)}
      <fieldset class="form-q"><legend>Résultat</legend><div class="seg">${Object.entries(CLIMB_STYLES).map(([k, l]) => `<label><input type="radio" name="style" value="${k}" required><span>${l}</span></label>`).join('')}</div></fieldset>
      <div class="grid2">
        <label>Essais <input type="number" name="tries" min="1" max="50" inputmode="numeric" placeholder="1"></label>
        <label>Nom (facultatif) <input name="name" maxlength="40" placeholder="Ex. le dévers jaune"></label>
      </div>
      <div class="follow-box stack">
        <label class="row"><input type="checkbox" name="follow"> Suivre comme projet</label>
        <label>Photo pour le retrouver <input type="file" name="photo" accept="image/*"></label>
        <p class="small muted">La photo reste sur ce téléphone.</p>
      </div>
      <button class="primary">Enregistrer</button>
    </form>`);
}

// Temps disponible : la séance est raccourcie en gardant l'essentiel.
const CLIMB_DURATIONS = [30, 45, 60, 75, 90, 120];
function durationPick(s, id) {
  // Escalade : plus court, plus long ou sans limite ; ailleurs, seulement plus court.
  const opts = s.climbing ? CLIMB_DURATIONS.filter((m) => Math.abs(m * 60 - s.fullSeconds) > 240) : DURATION_CHOICES.filter((m) => m * 60 < s.fullSeconds - 240);
  if (!opts.length && !s.climbing) return '';
  return `<label class="duration-pick">${icon('clock')} Temps dispo
      <select data-duration="${id}">
        <option value="">Séance prévue (${durationLabel(s.fullSeconds)})</option>
        ${opts.map((m) => `<option value="${m}" ${s.minutes === m ? 'selected' : ''}>${durationLabel(m * 60)}</option>`).join('')}
        ${s.climbing ? `<option value="free" ${s.free ? 'selected' : ''}>Pas de limite</option>` : ''}
      </select></label>`;
}

// Midi ou soir, pour les séances de semaine pas encore notées.
function slotSwitch(s, id, log) {
  if (s.reference || s.bonus || s.slot === 'weekend' || log) return '';
  const t = state.settings.times;
  return `<div class="seg slot-seg" role="group" aria-label="Créneau">${['midi', 'soir'].map((k) => `<button type="button" data-slot="${id}|${k}" class="${s.slot === k ? 'active' : ''}">${slotLabel(k)} · ${t[k]}</button>`).join('')}</div>`;
}

function routineDone(id, log) {
  const what = id.endsWith('#detente') ? 'Parcours fait' : 'Routine faite';
  if (log) return `<div class="logged">✓ ${what} <button class="link" data-unlog="${log.id}">Annuler</button></div>`;
  return `<button class="primary routine-done" data-routine-done="${id}">✓ ${what}</button>`;
}

const UNIT_SHORT = { répétitions: 'rép.', secondes: 's', kg: 'kg', mètres: 'm', niveau: '', cotation: '' };

function benchForm(date, mode = benchMode(state)) {
  const bench = (state.benchmarks || []).find((b) => b.date === date);
  const summary = benchSummary(state);
  const summaryHtml = summary.length ? `<h3>Ce que ça change dans tes séances</h3><ul class="small bench-summary">${summary.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '';
  const other = mode === 'grimpe' ? 'maison' : 'grimpe';
  const switcher = `<button class="link small" data-bench-mode="${other}">Passer à la référence ${other === 'grimpe' ? 'escalade' : 'à la maison'}</button>`;
  if (bench && editBench !== date) {
    return `<div class="logged">${icon('check')} Résultats du ${parseYmd(date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })} enregistrés
        <button class="link" data-bench-edit="${date}">Modifier</button></div>${summaryHtml}${switcher}`;
  }
  const field = (t) => {
    if (t.unit === 'niveau') return levelSelect(t.key, bench?.[`${t.key}Level`] || (bench?.[t.key] ? `|${bench[t.key]}` : ''), t.label, true);
    if (t.unit === 'cotation') return `<select name="${t.key}" aria-label="${t.label}"><option value="">—</option>${GRADES.map((g) => `<option ${g === bench?.[t.key] ? 'selected' : ''}>${g}</option>`).join('')}</select>`;
    return `<span class="unit-input"><input type="number" inputmode="numeric" min="0" step="1" name="${t.key}" value="${bench?.[t.key] ?? ''}"><span>${UNIT_SHORT[t.unit]}</span></span>`;
  };
  return `<form data-form="bench" data-date="${date}" data-mode="${mode}" class="stack feedback">
      <h3>Tes résultats</h3>
      <div class="grid2">
        ${benchTests(mode).map((t) => `<label>${t.label}${t.optional ? ' (optionnel)' : ''} ${field(t)}</label>`).join('')}
      </div>
      <p class="small muted">Laisse vide un test que tu n'as pas fait : l'ancienne valeur est gardée.</p>
      <button class="primary">Enregistrer et adapter mes séances</button>
      ${switcher}
    </form>`;
}

function feedbackFields(id, free, type, hasRun, maxGrade = null, levels = false) {
  return `<div class="seg" role="radiogroup" aria-label="Ressenti">
      ${['facile', 'ok', 'dur'].map((f) => `<label><input type="radio" name="feeling" value="${f}" required><span>${feelLabel(f)}</span></label>`).join('')}
    </div>
    ${free || hasRun ? `<label class="row"><input type="checkbox" name="stopped"> J'ai arrêté ${free ? 'la séance' : state.settings.access.course === false ? 'le cardio' : 'la course'} avant la fin</label>` : ''}
    ${free || type === 'escalade' ? `<label>Cotation max enchaînée (escalade) <select name="maxGrade"><option value="">—</option>${GRADES.map((g) => `<option value="${g}" ${g === maxGrade ? 'selected' : ''}>${levels ? withLevels(state.settings, g) : g}</option>`).join('')}</select></label>` : ''}
    <fieldset class="zones"><legend>Une douleur ? <span class="muted small">Les exercices concernés seront retirés 7 jours</span></legend>${zoneChips('zone')}</fieldset>
    <label>Note <textarea name="note" rows="2" placeholder="Charges, sensations…"></textarea></label>`;
}

const feelLabel = (f) => ({ facile: 'Facile', ok: 'OK', dur: 'Dur' }[f]);
const slotLabel = (s) => ({ midi: 'Midi', soir: 'Soir', weekend: 'Week-end' }[s]);

function submitLog(form) {
  const fd = new FormData(form);
  const extra = form.dataset.form === 'extra';
  let base;
  if (extra) {
    base = { type: fd.get('type'), title: fd.get('title'), date: ymd(new Date()), extra: true };
  } else {
    const s = findSession(`${form.dataset.date}#${form.dataset.index}`);
    base = { type: s.type, title: s.title, date: s.date, sessionIndex: s.index, key: s.key, variant: s.variant, home: s.home, bonus: s.bonus };
  }
  const log = {
    ...base,
    id: `${Date.now()}`,
    feeling: fd.get('feeling'),
    completed: !fd.get('stopped'),
    maxGrade: fd.get('maxGrade') || null,
    zones: fd.getAll('zone'),
    note: fd.get('note') || '',
  };
  log.pain = log.zones.length > 0;
  state.logs.push(log);
  state.logs.sort((a, b) => a.date.localeCompare(b.date));
  const msgs = adapt(state, log);
  if (log.pain) {
    addPains(state, log.zones, log.date);
    msgs.push(`Douleur notée (${log.zones.map((z) => ZONES[z].toLowerCase()).join(', ')}) : les exercices concernés sont retirés pendant 7 jours.`);
  }
  persist();
  render();
  toast(['Séance enregistrée 💪', ...msgs].join('<br>'), msgs.length ? 6000 : 2500);
}

// ---------- Semaine ----------
function renderWeek() {
  const monday = planningMonday(new Date(), state);
  monday.setDate(monday.getDate() + weekOffset * 7);
  if (openSession) {
    const s = weekSessions(mondayOf(parseYmd(openSession.date)), state).find((x) => x.index === openSession.index);
    return `<button class="link back" data-action="close-session">← Retour à la semaine</button>${sessionCard(s)}`;
  }
  const info = weekInfo(monday, state.settings.startDate);
  const block = blockAt(seasonPlans(state), info.week);
  const sessions = weekSessions(monday, state);
  const end = new Date(monday); end.setDate(end.getDate() + 6);
  const f = (d) => d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
  return `<div class="week-nav">
      <button class="icon-btn" data-week="-1" aria-label="Semaine précédente">‹</button>
      <div><strong>${f(monday)} – ${f(end)}</strong><br><span class="muted small">Semaine ${info.week} · ${info.phase.name}${block ? ` · bloc ${block.name}` : ''}</span></div>
      <button class="icon-btn" data-week="1" aria-label="Semaine suivante">›</button>
    </div>
    <p class="muted small center">${info.phase.note}</p>
    <ul class="days">
      ${DAYS.map((name, d) => {
        const date = new Date(monday); date.setDate(date.getDate() + d);
        const items = sessions.filter((s) => s.day === d);
        const isToday = ymd(date) === ymd(new Date());
        return `<li class="${isToday ? 'today' : ''}"><div class="day-name">${name.slice(0, 3)}<br><span>${date.getDate()}</span></div>
          <div class="day-items">${items.length ? items.map((s) => {
            const log = logFor(s);
            return `<div class="day-session" style="--accent:${TYPES[s.type].color}">
              <button class="link strong" data-open="${s.date}#${s.index}">${esc(s.title)}</button>
              <span class="muted small">${slotLabel(s.slot)} ${s.time} · ${s.duration}${log ? ` · ✓ ${feelLabel(log.feeling)}` : ''}</span>
              <label class="small move">Déplacer au <select data-move="${s.index}" data-monday="${ymd(monday)}">
                ${DAYS.map((n, k) => `<option value="${k}" ${k === d ? 'selected' : ''}>${n.toLowerCase()}</option>`).join('')}
              </select>${s.slot === 'weekend' || s.date < ymd(new Date()) ? '' : ` <select data-slotsel="${s.date}#${s.index}" aria-label="Créneau">${['midi', 'soir'].map((k) => `<option value="${k}" ${s.slot === k ? 'selected' : ''}>${k === 'midi' ? 'le midi' : 'le soir'}</option>`).join('')}</select>`}</label></div>`;
          }).join('') : '<span class="muted small">Repos</span>'}</div></li>`;
      }).join('')}
    </ul>
    <p class="hint">Un déplacement ou un changement de créneau ne concerne que cette semaine. Évite deux séances d'escalade deux jours de suite pour tes doigts.</p>`;
}

// ---------- Chrono ----------
function renderTimer() {
  const mode = timer.cfg.mode;
  const todays = sessionsOn(new Date(), state);
  return `${guided && !guided.done ? `<button class="primary guided-btn" data-action="resume-guided">${icon('play')} Reprendre la séance guidée</button>`
    : todays.filter((s) => !s.climbing).map((s) => `<button class="primary guided-btn" data-guided="${s.date}#${s.index}">${icon('play')} Séance guidée : ${esc(s.title)} (${s.duration})</button>`).join('')}
    <div class="seg tabs" role="tablist">
      ${[['stopwatch', 'Chrono'], ['countdown', 'Minuteur'], ['interval', 'Intervalles']].map(([m, l]) => `<button data-tmode="${m}" class="${mode === m ? 'active' : ''}">${l}</button>`).join('')}
    </div>
    <div class="timer-face" id="tface">
      <svg viewBox="0 0 200 200" class="ring-svg"><circle cx="100" cy="100" r="90" class="ring-bg"/><circle cx="100" cy="100" r="90" class="ring-fg" id="tring" pathLength="100"/></svg>
      <div class="timer-text"><div id="tlabel" class="tlabel"></div><div id="tdisplay" class="tdisplay"></div><div id="tnext" class="tnext"></div></div>
    </div>
    <div class="controls">
      <button class="ctrl" data-t="reset">Réinitialiser</button>
      <button class="ctrl primary big" data-t="toggle" id="ttoggle">Démarrer</button>
      <button class="ctrl" data-t="${mode === 'stopwatch' ? 'lap' : 'skip'}">${mode === 'stopwatch' ? 'Tour' : 'Passer'}</button>
    </div>
    ${mode === 'stopwatch' ? '<ol id="laps" class="laps"></ol>' : ''}
    ${mode === 'countdown' ? `<form class="card stack" data-form="countdown">
        <label>Durée (secondes) <input type="number" name="countdown" min="5" step="5" value="${timer.cfg.seconds || customCfg.countdown}"></label>
        <button>Appliquer</button></form>` : ''}
    ${mode === 'interval' ? `<form class="card grid2" data-form="interval">
        <label>Effort (s) <input type="number" name="work" min="1" value="${timer.cfg.work ?? customCfg.work}"></label>
        <label>Repos (s) <input type="number" name="rest" min="0" value="${timer.cfg.rest ?? customCfg.rest}"></label>
        <label>Répétitions <input type="number" name="rounds" min="1" value="${timer.cfg.rounds ?? customCfg.rounds}"></label>
        <label>Séries <input type="number" name="sets" min="1" value="${timer.cfg.sets ?? customCfg.sets}"></label>
        <label>Repos entre séries (s) <input type="number" name="setRest" min="0" value="${timer.cfg.setRest ?? customCfg.setRest}"></label>
        <button>Appliquer</button></form>` : ''}
    <h3>Préréglages</h3>
    <div class="chips">${PRESETS.map((p, i) => `<button class="chip" data-preset="${i}">${p.label}</button>`).join('')}</div>
    <p class="hint">L'écran reste allumé pendant le chrono. Son : ${state.settings.sound ? 'activé' : 'coupé'} · Vibration : ${state.settings.vibrate ? 'activée' : 'coupée'} (modifiable dans Réglages).</p>`;
}

function paintTimer() {
  const v = timerView;
  const d = $('#tdisplay');
  if (!d) return;
  d.textContent = fmt(v.display, v.mode === 'stopwatch');
  $('#tlabel').textContent = v.label;
  $('#tnext').textContent = v.next ? `Ensuite : ${v.next}` : '';
  $('#tface').dataset.kind = v.kind || 'idle';
  const pct = v.progress == null ? (v.running ? 100 : 0) : v.progress * 100;
  $('#tring').style.strokeDasharray = `${pct} 100`;
  $('#tface').toggleAttribute('data-empty', pct < 0.5);
  $('#ttoggle').textContent = v.running ? 'Pause' : v.kind === 'done' ? 'Terminé' : timer.elapsed() > 0 ? 'Reprendre' : 'Démarrer';
  const laps = $('#laps');
  if (laps) laps.innerHTML = (v.laps || []).map((l, i, a) => `<li><span>Tour ${a.length - i}</span><span>${fmt(l, true)}</span></li>`).join('');
}

function updateTimerBadge(running) {
  $('nav [data-go="timer"]')?.classList.toggle('running', running);
}

function renderGuided() {
  return `<div class="guided" id="guided">
      <div class="g-top">
        <div><span class="g-caption">Temps restant</span><strong id="g-total" class="g-total"></strong></div>
        <span class="g-tools">
          <button class="icon-btn" data-g="voice" id="g-voice" aria-label="Annonces vocales">${state.settings.voice ? '🔊' : '🔇'}</button>
          <button class="icon-btn" data-g="quit" id="g-quit" aria-label="Quitter la séance">✕</button>
        </span>
      </div>
      <div class="g-progress"><i id="g-bar"></i></div>
      <div class="g-main">
        <div id="g-kind" class="g-kind"></div>
        <h1 id="g-title" class="g-title"></h1>
        <div id="g-sub" class="g-sub"></div>
        <div id="g-time" class="g-time"></div>
        <div id="g-hint" class="g-hint"></div>
        <div id="g-lift" class="g-lift" hidden>
          <div class="stepper"><span class="g-caption">Répétitions</span>
            <div><button data-lstep="reps:-1" aria-label="Une répétition de moins">−</button><input id="g-reps" type="number" inputmode="numeric" min="0" aria-label="Répétitions faites"><button data-lstep="reps:1" aria-label="Une répétition de plus">+</button></div></div>
          <div class="stepper" id="g-kgwrap"><span class="g-caption">Charge (kg)</span>
            <div><button data-lstep="kg:-1" aria-label="Moins lourd">−</button><input id="g-kg" type="number" inputmode="decimal" min="0" aria-label="Charge en kg"><button data-lstep="kg:1" aria-label="Plus lourd">+</button></div></div>
        </div>
        <button class="link" id="g-info" data-info="">ⓘ Comment faire cet exercice</button>
      </div>
      <div class="g-next"><span class="g-caption">Ensuite</span><div id="g-next"></div></div>
      <div class="g-controls">
        <button data-g="prev" aria-label="Étape précédente">⏮</button>
        <button data-g="toggle" id="g-toggle" class="primary big">Pause</button>
        <button data-g="next" id="g-nextbtn">⏭</button>
      </div>
    </div>`;
}

function paintGuided() {
  const v = guidedView;
  const root = $('#guided');
  if (!root || !v) return;
  if (v.done) {
    root.dataset.kind = 'done';
    const ref = guided?.session.reference;
    const bench = ref && (state.benchmarks || []).find((b) => b.date === guided.session.date);
    const results = bench ? BENCH_TESTS.filter((t) => bench[t.key]).map((t) => `<li>${esc(t.label)} : <strong>${bench[t.key]} ${UNIT_SHORT[t.unit]}</strong></li>`).join('') : '';
    root.innerHTML = `<div class="g-main g-end">
        <div class="g-kind">Bravo</div>
        <h1 class="g-title">Séance terminée 💪</h1>
        ${ref ? `${results ? `<ul class="g-results">${results}</ul>` : ''}<p class="g-sub">Tes séances sont recalculées avec ces résultats.</p>`
    : '<p class="g-sub">Note ton ressenti pour que le programme s\'adapte.</p>'}
        <button class="primary big" data-g="quit">${ref ? 'Voir mes résultats' : 'Noter la séance'}</button>
      </div>`;
    return;
  }
  const st = v.step;
  root.dataset.kind = st.kind;
  $('#g-total').textContent = fmt(v.remainingTotal);
  $('#g-bar').style.width = `${Math.max(0, Math.min(1, v.progress)) * 100}%`;
  $('#g-kind').textContent = st.kind === 'prep' ? 'Prépare-toi' : st.kind === 'rest' ? 'Repos' : 'C\'est parti';
  $('#g-title').textContent = st.title;
  $('#g-sub').textContent = st.sub || '';
  const over = v.remaining < 0 && !st.countUp;
  $('#g-time').textContent = st.countUp ? fmt(st.dur * 1000 - v.remaining) : over ? `+${fmt(-v.remaining)}` : fmt(v.remaining);
  $('#g-time').classList.toggle('over', over);
  const lift = guidedLiftEx(st);
  const timeTest = st.countUp && BENCH_TESTS.find((b) => b.key === guided.session.exercises[st.ex].test)?.unit === 'secondes';
  $('#g-hint').textContent = timeTest ? 'Le chrono tourne : appuie sur ✓ dès que tu lâches.'
    : st.countUp ? 'Effort maximal : appuie sur ✓ quand tu t\'arrêtes, puis note ton résultat.' : st.timed ? ''
    : lift ? 'Ajuste ce que tu as fait, puis appuie sur ✓.' : over ? 'Temps estimé dépassé : appuie sur ✓ quand c\'est fait.' : 'Temps estimé. Appuie sur ✓ quand la série est faite.';
  paintLift(v);
  const info = st.info ? [].concat(st.info).join(',') : '';
  $('#g-info').hidden = !info;
  $('#g-info').dataset.info = info;
  $('#g-next').textContent = v.next;
  $('#g-toggle').textContent = v.running ? 'Pause' : 'Reprendre';
  $('#g-nextbtn').textContent = st.timed ? '⏭' : '✓ Fait';
}

// ---------- Suivi ----------
function renderStats() {
  const logs = state.logs;
  const training = logs.filter((l) => !l.mobility);
  const now = new Date();
  const week = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
  const routines = logs.filter((l) => l.mobility && l.key !== 'detente' && l.date >= ymd(week)).length;
  const relax = logs.filter((l) => l.key === 'detente' && l.date >= ymd(week)).length;
  const month = training.filter((l) => l.date.slice(0, 7) === ymd(now).slice(0, 7)).length;
  const planned = weekSessions(mondayOf(now), state).filter((s) => s.date <= ymd(now)).length;
  const doneWeek = logs.filter((l) => !l.extra && !l.bonus && ymd(mondayOf(parseYmd(l.date))) === ymd(mondayOf(now))).length;
  const a = state.adapt;
  const pct = (v) => `${Math.round(v * 100)} %`;
  return `<h1>Suivi</h1>
    <div class="tiles">
      <div class="tile"><span class="big-num">${month}</span><span>séances ce mois</span></div>
      <div class="tile"><span class="big-num">${doneWeek}/${planned || 0}</span><span>prévues réalisées cette semaine</span></div>
      <div class="tile"><span class="big-num">${GRADES[a.gradeIdx]}</span><span>niveau cible escalade</span></div>
    </div>
    ${routines || relax ? `<p class="small muted center">${[routines ? `Routine nuque et dos : ${routines} fois` : '', relax ? `Parcours détente : ${relax} fois` : ''].filter(Boolean).join(' · ')} ces 7 derniers jours.</p>` : ''}
    <section class="card climb-stats">${climbStats()}</section>
    ${projectsCard()}
    ${seasonCard()}
    <section class="card"><h2>Séances par semaine</h2>${weeklyBars(training)}</section>
    <section class="card"><h2>Ressenti</h2>${feelingDots(training)}</section>
    <section class="card"><h2>Carnet de charges</h2>${liftTable()}</section>
    <section class="card"><h2>Intensité du programme</h2>
      <p class="muted small">100 % = programme de base. L'appli ajuste selon ton ressenti.</p>
      <table class="table"><tbody>
        ${Object.keys(TYPES).map((t) => `<tr><td><i class="dot" style="background:${TYPES[t].color}"></i>${TYPES[t].label}</td><td class="num">${pct(a[t])}</td></tr>`).join('')}
      </tbody></table></section>
    <section class="card"><h2>Prises de référence</h2>${benchTable()}</section>
    <section class="card"><h2>Historique</h2>
      ${logs.length ? `<table class="table"><thead><tr><th>Date</th><th>Séance</th><th>Ressenti</th><th></th></tr></thead><tbody>
        ${[...logs].reverse().map((l) => `<tr><td>${parseYmd(l.date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}</td>
          <td><i class="dot" style="background:${TYPES[l.type].color}"></i>${esc(l.title)}${l.maxGrade ? ` · ${l.maxGrade}` : ''}${l.completed === false ? ' · arrêtée' : ''}${l.pain ? ` · douleur${l.zones?.length ? ` (${l.zones.map((z) => ZONES[z].toLowerCase()).join(', ')})` : ''}` : ''}${l.note ? `<br><span class="muted small">${esc(l.note)}</span>` : ''}</td>
          <td>${feelLabel(l.feeling)}</td><td><button class="link" data-del="${l.id}" aria-label="Supprimer">✕</button></td></tr>`).join('')}
      </tbody></table>` : '<p class="empty">Aucune séance notée pour l\'instant.</p>'}
    </section>`;
}

// ---------- Alimentation ----------
const foodState = () => {
  state.food = { favorites: {}, servings: {}, plan: {}, cart: {}, checked: {}, ...state.food };
  return state.food;
};
const recipeById = (id) => RECIPES.find((r) => r.id === id);
const recipeMeta = (r) => `${formatMinutes(totalTime(r))}${r.marinate ? ` (+ ${formatMinutes(r.marinate)} de marinade)` : ''} · ${r.kcal} kcal · ${r.protein} g de protéines`;
const FOOD_TABS = { recipes: 'Recettes', week: 'Semaine', shop: 'Courses' };

// Jour d'entraînement : une séance du programme est prévue ce jour-là.
function trainingOn(date) {
  return sessionsOn(date, state).filter((s) => !s.bonus);
}

function foodMonday() {
  const m = mondayOf(new Date());
  m.setDate(m.getDate() + 7 * foodWeek);
  return m;
}
const weekDates = (monday) => Array.from({ length: 7 }, (_, i) => ymd(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i)));

function renderFood() {
  if (openRecipe) {
    const r = recipeById(openRecipe);
    if (r) return recipeView(r);
    openRecipe = null;
  }
  return `<h1>Alimentation</h1>
    <div class="seg food-tabs">${Object.entries(FOOD_TABS).map(([k, l]) => `<button class="${foodTab === k ? 'active' : ''}" data-food-tab="${k}">${l}</button>`).join('')}</div>
    ${{ recipes: foodRecipes, week: foodPlan, shop: foodShop }[foodTab]()}`;
}

function suggestCard() {
  const now = new Date();
  const sessions = trainingOn(now);
  const { dinners, snack } = suggestMeals(sessions.length > 0, now);
  const why = sessions.length
    ? `${sessions.map((s) => `${s.title} ${SLOT_WHEN[s.slot] || ''}`.trim()).join(', ')} : des plats riches en glucides pour avoir de l'énergie et récupérer.`
    : 'Jour de repos : des protéines et des légumes, un peu moins de féculents.';
  return `<section class="card suggest-card"><h2>Idées pour aujourd'hui</h2>
      <p class="small muted">${esc(why)}</p>
      <div class="chips">${[...dinners, snack].filter(Boolean).map((r) => `<button class="chip" data-recipe="${r.id}">${esc(r.name.split(',')[0])}</button>`).join('')}</div>
    </section>`;
}
const SLOT_WHEN = { midi: 'ce midi', soir: 'ce soir', weekend: 'aujourd\'hui' };

function foodRecipes() {
  const { favorites: fav, cart } = foodState();
  const list = filterRecipes(RECIPES, foodFilter, null, fav);
  const ticked = Object.keys(cart).filter(recipeById).length;
  const chips = [...Object.entries(FILTERS).map(([k, f]) => [k, f.label]), ['fav', '★ Favoris']];
  return `${suggestCard()}
    <div class="chips food-filters">${chips.map(([k, l]) => `<button class="chip${foodFilter === k ? ' active' : ''}" data-food-filter="${k}">${l}</button>`).join('')}</div>
    ${!list.length ? `<p class="empty">${foodFilter === 'fav' ? 'Aucun favori pour l\'instant : touche ☆ sur une recette pour la garder ici.' : 'Aucune recette pour ce filtre.'}</p>` : ''}
    ${Object.entries(MEALS).map(([meal, label]) => {
      const rs = list.filter((r) => r.meal === meal);
      return rs.length ? `<section class="card"><h2>${label}</h2><ul class="recipe-list">${rs.map((r) => `<li>
        <label class="cart-check"><input type="checkbox" data-cart="${r.id}" ${cart[r.id] ? 'checked' : ''} aria-label="Cocher ${esc(r.name.split(',')[0])} pour les courses"></label>
        <button class="recipe-item" data-recipe="${r.id}">
          <span class="recipe-name"><strong>${esc(r.name)}</strong><span class="small muted">${esc(r.cuisine)} · ${recipeMeta(r)}${r.freezer ? ' · se congèle' : ''}</span></span>
        </button>
        <button class="fav-star${fav[r.id] ? ' on' : ''}" data-fav="${r.id}" aria-pressed="${!!fav[r.id]}" aria-label="${fav[r.id] ? 'Retirer des favoris' : 'Ajouter aux favoris'}">${fav[r.id] ? '★' : '☆'}</button></li>`).join('')}</ul></section>` : '';
    }).join('')}
    ${ticked ? `<button class="cart-bar primary" data-food-tab="shop">🛒 ${ticked} recette${ticked > 1 ? 's cochées' : ' cochée'} · voir la liste</button>`
      : '<p class="small muted center">Coche les recettes que tu veux cuisiner : la liste de courses se fait toute seule.</p>'}`;
}

function planOptions(slot, value) {
  const opt = (v, l) => `<option value="${v}" ${v === value ? 'selected' : ''}>${esc(l)}</option>`;
  const outside = slot === 'collation' ? [] : Object.entries(OUTSIDE).filter(([k]) => slot === 'midi' || k === 'dehors');
  const meals = slot === 'collation' ? ['collation'] : ['plat'];
  return `${opt('', '—')}${outside.map(([k, l]) => opt(k, l)).join('')}
    ${meals.map((m) => `<optgroup label="${MEALS[m]}">${RECIPES.filter((r) => r.meal === m).map((r) => opt(r.id, r.name)).join('')}</optgroup>`).join('')}`;
}

function foodPlan() {
  const fs = foodState();
  const monday = foodMonday();
  const dates = weekDates(monday);
  const today = ymd(new Date());
  const kg = state.settings.weight || 62;
  const cook = planPicks(fs.plan, dates).map(({ id, servings }) => `${esc(recipeById(id).name.split(',')[0])} (${plural(servings, 'portion')})`);
  return `<div class="week-nav"><button data-food-week="-1" aria-label="Semaine précédente" ${foodWeek > -1 ? '' : 'disabled'}>‹</button>
      <strong>Semaine du ${shortDate(dates[0])}</strong>
      <button data-food-week="1" aria-label="Semaine suivante" ${foodWeek < 3 ? '' : 'disabled'}>›</button></div>
    <p class="small muted">Repère pour ${String(kg).replace('.', ',')} kg : environ ${proteinTarget(kg)} g de protéines et ${kcalTarget(kg).toLocaleString('fr-FR')} kcal par jour, à répartir sur tes repas (poids à régler dans Réglages). Prévois ce que tu veux, rien n'est obligatoire.</p>
    ${cook.length ? `<p class="tip">🍳 <strong>À cuisiner :</strong> ${cook.join(', ')}.</p>` : ''}
    <div class="plan-days">${dates.map((d) => {
      const day = fs.plan[d] || {};
      const t = dayTotals(day);
      const sessions = trainingOn(parseYmd(d));
      return `<section class="card plan-day${d === today ? ' today' : ''}">
        <div class="plan-head"><strong class="cap">${parseYmd(d).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric' })}</strong>
          <span class="small muted">${sessions.length ? sessions.map((s) => `${TYPES[s.type]?.label || s.title} (${s.slot === 'weekend' ? 'journée' : s.slot})`).join(', ') : 'repos'}</span></div>
        <div class="plan-slots">${Object.entries(SLOTS).map(([slot, label]) => `<label>${label}<select data-plan="${d}|${slot}">${planOptions(slot, day[slot] || '')}</select></label>`).join('')}</div>
        ${t.protein ? `<p class="small muted">≈ ${t.protein} g de protéines prévues${t.outside ? ', plus le repas dehors' : ''} sur ${proteinTarget(kg)} g.</p>` : ''}
      </section>`;
    }).join('')}</div>
    <div class="row-btns"><button data-plan-fill>✨ Remplir les soirs vides</button><button class="primary" data-plan-cart>🛒 Courses de la semaine</button></div>`;
}

function foodShop() {
  const fs = foodState();
  const picks = cartPicks(fs);
  if (!picks.length) {
    const planned = planPicks(fs.plan, weekDates(foodMonday()).filter((d) => d >= ymd(new Date()))).length;
    return `<p class="empty">Aucune recette cochée. Coche celles que tu veux cuisiner dans Recettes : la liste de courses se fait toute seule, pour le nombre de portions choisi.</p>
      <div class="row-btns"><button data-food-tab="recipes">Choisir des recettes</button>${planned ? '<button data-plan-cart>Cocher les recettes de ma semaine</button>' : ''}</div>`;
  }
  const groups = shoppingList(picks);
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  const done = groups.reduce((n, g) => n + g.items.filter((i) => fs.checked[i.key]).length, 0);
  return `<section class="card"><h2>Recettes cochées</h2>
      <ul class="cart-list">${picks.map(({ id, servings }) => `<li>
        <button class="link strong" data-recipe="${id}">${esc(recipeById(id).name.split(',')[0])}</button>
        <div class="try-count"><button data-servings="${id}|-1" aria-label="Une portion de moins" ${servings > 1 ? '' : 'disabled'}>−</button><span><strong>${servings}</strong> port.</span><button data-servings="${id}|1" aria-label="Une portion de plus" ${servings < 12 ? '' : 'disabled'}>+</button></div>
        <button class="icon-btn" data-cart-remove="${id}" aria-label="Retirer de la liste">✕</button></li>`).join('')}</ul>
    </section>
    <p class="small muted">${done} article${done > 1 ? 's' : ''} sur ${total} dans le panier.</p>
    ${groups.map((g) => `<section class="card"><h2>${g.label}</h2><ul class="ingredients shop-list">${g.items.map((i) => `<li><label class="check"><input type="checkbox" data-shop="${esc(i.key)}" ${fs.checked[i.key] ? 'checked' : ''}><span>${i.qty != null ? `<strong>${formatQty(i.qty, i.unit)}</strong> ` : ''}${esc(i.name)}${i.from.length > 1 ? ` <span class="muted small">· ${i.from.length} recettes</span>` : ''}</span></label></li>`).join('')}</ul></section>`).join('')}
    <div class="row-btns"><button data-shop-clear>Tout décocher</button><button data-shop-reset>Vider la liste</button></div>`;
}

// Plats (ou collations) voisins dans la liste affichée, avec son filtre ; toute la liste si la recette n'y est pas.
function recipeNeighbors(r) {
  const shown = filterRecipes(RECIPES, foodFilter, r.meal, foodState().favorites);
  const list = shown.some((x) => x.id === r.id) ? shown : RECIPES.filter((x) => x.meal === r.meal);
  return { list, i: list.findIndex((x) => x.id === r.id) };
}

// Photo libre de Wikimedia Commons, avec le crédit demandé par sa licence.
function recipePhoto(r) {
  const ph = PHOTOS[r.id];
  if (!ph) return '';
  return `<figure class="recipe-photo">
      <img src="${photoSrc(r.id)}" alt="${esc(r.name.split(',')[0])}" width="800" height="600" loading="lazy">
      <figcaption>Photo : ${esc(ph.author)} · ${ph.licenseUrl ? `<a href="${esc(ph.licenseUrl)}" target="_blank" rel="noopener">${esc(ph.license)}</a>` : esc(ph.license)} · <a href="${photoPage(ph)}" target="_blank" rel="noopener">Wikimedia Commons</a></figcaption>
    </figure>`;
}

function recipeView(r) {
  const fs = foodState();
  const servings = fs.servings[r.id] || r.servings;
  const ings = scaleIngredients(r, servings);
  const fav = !!fs.favorites[r.id];
  const keeps = [r.fridge ? `${plural(r.fridge, 'jour')} au frigo` : '', r.freezer ? 'se congèle (2 mois)' : ''].filter(Boolean).join(', ');
  const tonight = fs.plan[ymd(new Date())]?.soir === r.id;
  const inCart = !!fs.cart[r.id];
  const { list, i } = recipeNeighbors(r);
  const at = (k) => list[(i + k + list.length) % list.length];
  return `<div class="recipe-nav">
      <button class="icon-btn" data-recipe-step="${at(-1).id}" aria-label="${r.meal === 'plat' ? 'Plat' : 'Collation'} précédent${r.meal === 'plat' ? '' : 'e'} : ${esc(at(-1).name.split(',')[0])}">‹</button>
      <div><button class="link" data-recipe-close>← Toutes les recettes</button><span class="small muted">${r.meal === 'plat' ? 'Plat' : 'Collation'} ${i + 1} sur ${list.length}</span></div>
      <button class="icon-btn" data-recipe-step="${at(1).id}" aria-label="${r.meal === 'plat' ? 'Plat' : 'Collation'} suivant${r.meal === 'plat' ? '' : 'e'} : ${esc(at(1).name.split(',')[0])}">›</button>
    </div>
    ${recipePhoto(r)}
    <h1>${esc(r.name)}</h1>
    <p class="small muted">${esc(r.cuisine)} · ${formatMinutes(r.prep)} de préparation${r.cook ? ` · ${formatMinutes(r.cook)} de cuisson` : ''}${r.marinate ? ` · ${formatMinutes(r.marinate)} de marinade` : ''} · ${r.tools.length ? r.tools.map((t) => TOOLS[t]).join(', ') : 'sans cuisson'}</p>
    <div class="tiles macro-tiles">
      ${[[r.kcal, 'kcal'], [`${r.protein} g`, 'protéines'], [`${r.carbs} g`, 'glucides'], [`${r.fat} g`, 'lipides']].map(([v, l]) => `<div class="tile"><span class="big-num">${v}</span><span>${l}</span></div>`).join('')}
    </div>
    <p class="small muted center">Par portion, valeurs approximatives.</p>
    <section class="card">
      <div class="recipe-head"><h2>Ingrédients</h2>
        <div class="try-count"><button data-servings="${r.id}|-1" aria-label="Une portion de moins" ${servings > 1 ? '' : 'disabled'}>−</button><span><strong>${servings}</strong> portion${servings > 1 ? 's' : ''}</span><button data-servings="${r.id}|1" aria-label="Une portion de plus" ${servings < 12 ? '' : 'disabled'}>+</button></div>
      </div>
      <ul class="ingredients">${ings.map((i) => `<li><label class="check"><input type="checkbox"><span>${i.qty != null ? `<strong>${formatQty(i.qty, i.unit)}</strong> ` : ''}${esc(i.name)}</span></label></li>`).join('')}</ul>
      <div class="row-btns"><button class="${inCart ? 'on' : ''}" data-cart-toggle="${r.id}">${inCart ? '✓ Dans la liste de courses' : '🛒 Cocher pour les courses'}</button><button data-plan-tonight="${r.id}" ${tonight ? 'disabled' : ''}>${tonight ? '✓ Au menu ce soir' : '📅 Au menu ce soir'}</button></div>
    </section>
    <section class="card">
      <h2>Préparation</h2>
      <ol class="steps">${r.steps.map((st) => `<li><span>${esc(stepText(st))}</span>${stepMinutes(st) ? `<button class="chip step-timer" data-step-timer="${stepMinutes(st)}" data-label="${esc(r.name.split(',')[0])}">⏱ ${stepMinutes(st)} min</button>` : ''}</li>`).join('')}</ol>
    </section>
    ${keeps ? `<p class="tip">🧊 <strong>Conservation :</strong> ${keeps}.</p>` : ''}
    ${r.tip ? `<p class="tip">💡 ${esc(r.tip)}</p>` : ''}
    <button class="fav-btn${fav ? ' on' : ''}" data-fav="${r.id}">${fav ? '★ Dans tes favoris' : '☆ Ajouter aux favoris'}</button>`;
}

// Sur Aujourd'hui : le repas prévu ce soir, ou une idée selon la séance du jour.

// ---------- Objectif de saison ----------
const KIND_LABEL = { voie: 'voie', bloc: 'bloc' };
const GAIN_LABEL = { pullups: ['tractions', ''], hang: ['suspension', ' s'], gripper: ['pince', ' kg'] };

function seasonCard() {
  const st = seasonStatus(state);
  if (!st) {
    return `<section class="card season-card"><h2>${icon('target')} Objectifs de saison</h2>
      <p class="small muted">Fixe une cotation en voie (7a en juin, par exemple) et un niveau en bloc dans ta salle : tes cycles s'enchaînent en blocs base, force, force-endurance et performance, puis deux semaines d'affûtage avant chaque date.</p>
      <button data-go="settings">Fixer un objectif</button></section>`;
  }
  const { block } = st;
  const show = (g, grade) => (g.gym ? inGym(g.gym, grade) : grade);
  const goalLine = (x) => {
    const g = x.goal;
    const date = parseYmd(g.date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
    const when = x.over ? 'date passée' : x.daysLeft <= 0 ? 'c\'est aujourd\'hui' : x.daysLeft < 14 ? `dans ${x.daysLeft} jours` : `dans ${Math.ceil(x.daysLeft / 7)} semaines`;
    const kind = KIND_LABEL[g.kind];
    const pace = x.over ? 'La date est passée : fixe un nouvel objectif dans Réglages.' : {
      unknown: `Pas de ${kind} notée ces 8 dernières semaines : note-les au carnet d'escalade pour suivre ta progression.`,
      behind: `Attendu cette semaine : <strong>${show(g, x.expected)}</strong>. Ton max récent : <strong>${show(g, x.current)}</strong>, ${x.gap} cotation${x.gap > 1 ? 's' : ''} de retard. Garde le cap : les séances d'escalade et les blocs de force font la différence.`,
      'on-track': `Dans les temps : <strong>${show(g, x.current)}</strong> pour ${show(g, x.expected)} attendu cette semaine.`,
      ahead: `En avance : <strong>${show(g, x.current)}</strong> pour ${show(g, x.expected)} attendu cette semaine. 🎉`,
      reached: `Objectif atteint : <strong>${show(g, x.current)}</strong> enchaîné ! Fixe-toi le suivant dans Réglages.`,
    }[x.pace];
    return `<div class="goal-line"><h3>${esc(goalLabel(g))}${g.gym && gymOf(state.settings, g.gym) ? ` <span class="muted small">· ${esc(gymOf(state.settings, g.gym).name)}</span>` : ''}</h3>
      <p class="small muted">Le ${date}, ${when}.</p><p class="small">${pace}</p></div>`;
  };
  const gains = st.gains.map((g) => `${GAIN_LABEL[g.key][0]} ${g.delta > 0 ? '+' : ''}${g.delta}${GAIN_LABEL[g.key][1]}`);
  const monday = (w) => { const d = parseYmd(state.settings.startDate); d.setDate(d.getDate() + 7 * (w - 1)); return d; };
  return `<section class="card season-card">
      <h2>${icon('target')} ${st.goals.length > 1 ? 'Objectifs de saison' : esc(goalLabel(st.goals[0].goal))}</h2>
      ${seasonChart(st, state.settings.startDate)}
      ${block ? `<p class="small">Bloc en cours : <strong>${block.name}</strong>, semaine ${block.weekIn} sur ${block.weeks}. ${block.note}</p>` : ''}
      ${st.goals.map(goalLine).join('')}
      ${gains.length ? `<p class="small muted">Depuis le début du plan : ${gains.join(', ')}.</p>` : ''}
      <details data-keep="blocks"><summary class="small">Tous les blocs</summary>
        <table class="table"><tbody>${st.plans.map((plan) => `${plan.blocks.map((b) => `<tr class="${block && week(b) ? 'cur' : ''}"><td>${BLOCKS[b.phase].name}</td>
          <td class="num">${b.to - b.from + 1} sem.</td><td class="num">${shortDate(ymd(monday(b.from)))}</td></tr>`).join('')}
          <tr class="goal-row"><td colspan="2">${plan.goals.map((g) => esc(goalLabel(g))).join(' et ')}</td><td class="num">${shortDate(plan.date)}</td></tr>`).join('')}</tbody></table>
      </details>
    </section>`;
  function week(b) { return st.week >= b.from && st.week <= b.to; }
}

// Escalade dans Suivi : un sélecteur (bloc d'une salle, bloc toutes salles, voie), puis volume, pyramide, max par mois, carnet.
function climbStats() {
  const climbs = state.climbs || [];
  const gyms = state.settings.gyms || [];
  const sel = climbSel || `bloc|${state.settings.climbGym || gyms[0]?.id || ''}`;
  const [kind, gym] = sel.split('|');
  const list = selectClimbs(climbs, kind, gym || null);
  const since = new Date(); since.setDate(since.getDate() - 56);
  const sum = climbSummary(list, ymd(since));
  const opts = [...gyms.map((g) => [`bloc|${g.id}`, `Bloc · ${g.name}`]), ['bloc', 'Bloc · toutes salles'], ['voie', 'Voie']];
  const recent = [...climbs].sort((x, y) => y.date.localeCompare(x.date)).slice(0, 12);
  return `<div class="row-head"><h2>${icon('climb')} Escalade</h2><button class="chip" data-climb-new="">${icon('plus')} Noter une grimpe</button></div>
    <div class="chips sel-chips">${opts.map(([v, l]) => `<button class="chip${v === sel ? ' on' : ''}" data-climb-sel="${v}">${esc(l)}</button>`).join('')}</div>
    <div class="tiles">
      <div class="tile"><span class="big-num">${sum.total}</span><span>grimpes en 8 semaines</span></div>
      <div class="tile"><span class="big-num">${sum.sends}</span><span>enchaînées</span></div>
      <div class="tile"><span class="big-num">${sum.flashRate == null ? '–' : `${sum.flashRate} %`}</span><span>en flash</span></div>
    </div>
    <h3>Volume par semaine</h3>${volumeBars(weeklyVolume(list, 8))}
    <h3>Pyramide (8 semaines)</h3>${levelPyramid(pyramid(climbs, state.settings, kind, gym || null, ymd(since)))}
    <h3>Niveau max par mois</h3>${monthlyBars(monthlyMax(climbs, state.settings, kind, gym || null))}
    ${climbs.length ? `<details data-keep="climb-log"><summary class="small">Dernières grimpes</summary>${climbList(recent, true)}</details>` : ''}`;
}

function liftTable() {
  const list = Object.entries(state.lifts || {}).filter(([, l]) => l.length)
    .sort((a, b) => b[1].at(-1).date.localeCompare(a[1].at(-1).date));
  if (!list.length) return '<p class="empty">Note tes séries pendant la séance guidée, ou avec le bouton 📒 d\'un exercice.</p>';
  const delta = (p) => {
    if (!p || !p.delta) return p ? '=' : '';
    const v = `${p.delta > 0 ? '+' : ''}${String(p.delta).replace('.', ',')} ${p.kind === 'kg' ? 'kg' : 'rép.'}`;
    return p.delta > 0 ? `<span class="up">▲ ${v}</span>` : `<span class="down">▼ ${v}</span>`;
  };
  return `<div class="table-scroll"><table class="table lifts"><thead><tr><th>Exercice</th><th>Dernière fois</th><th class="num">Évol.</th></tr></thead><tbody>
    ${list.map(([name, l]) => `<tr><td>${esc(name)}<br><span class="muted small">${l.length} séance${l.length > 1 ? 's' : ''}</span></td>
      <td>${formatSets(l.at(-1))}<br><span class="muted small">${shortDate(l.at(-1).date)}</span></td><td class="num">${delta(liftProgress(l))}</td></tr>`).join('')}
    </tbody></table></div>`;
}

function benchTable() {
  const list = (state.benchmarks || []).slice(-3);
  const due = benchDue(state);
  if (!list.length) return '<p class="empty">Aucune prise de référence. Lance-la depuis l\'onglet Aujourd\'hui.</p>';
  const d = (b) => parseYmd(b.date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
  const rows = BENCH_TESTS.filter((t) => list.some((b) => b[t.key])).map((t) => {
    const vals = list.map((b) => b[t.key]);
    const known = vals.filter((v) => typeof v === 'number');
    const delta = known.length > 1 ? known.at(-1) - known.at(-2) : null;
    const shown = (b, v) => (b[`${t.key}Level`] ? esc(b[`${t.key}Level`].split('|')[1] || v) : v ?? '–');
    return `<tr><td>${t.label}</td>${list.map((b, k) => `<td class="num">${shown(b, vals[k])}</td>`).join('')}
      <td class="num">${delta == null ? '' : delta > 0 ? `<span class="up">▲ +${delta}</span>` : delta < 0 ? `<span class="down">▼ ${delta}</span>` : '='}</td></tr>`;
  }).join('');
  return `<p class="small muted">${due.due ? 'Une nouvelle prise de référence est conseillée.' : `Prochaine dans ${due.inDays} jours.`}</p>
    <div class="table-scroll"><table class="table"><thead><tr><th>Test</th>${list.map((b) => `<th class="num">${d(b)}</th>`).join('')}<th class="num">Évol.</th></tr></thead>
    <tbody>${rows}</tbody></table></div>`;
}

// ---------- Réglages ----------
function renderSettings() {
  const s = state.settings;
  const perm = 'Notification' in window ? Notification.permission : 'unsupported';
  const sched = scheduleOf(state);
  const rw = repriseWeek(state, new Date());
  return `<h1>Réglages</h1>
    <form class="card stack" data-form="settings">
      <h2>Programme</h2>
      <label>Séances par semaine <select name="sessionsPerWeek">${[3, 4, 5].map((n) => `<option ${n === s.sessionsPerWeek ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      <label>Début du programme (lundi) <input type="date" name="startDate" value="${s.startDate}"></label>
      <label>Poids (kg) <input type="number" name="weight" min="35" max="150" step="0.5" inputmode="decimal" value="${s.weight || 62}">
        <span class="small muted">Pour tes repères de protéines et de calories dans Alimentation.</span></label>
      <div class="grid3">
        <label>Midi <input type="time" name="midi" value="${s.times.midi}"></label>
        <label>Soir <input type="time" name="soir" value="${s.times.soir}"></label>
        <label>Week-end <input type="time" name="weekend" value="${s.times.weekend}"></label>
      </div>
      <h2>Objectifs de saison</h2>
      <p class="small muted">Une date par objectif. Tes cycles s'enchaînent en blocs (base, force, force-endurance, performance) jusqu'à deux semaines d'affûtage avant l'objectif le plus proche, puis repartent vers le suivant. Laisse la date vide pour ne pas en fixer.</p>
      <div class="goal-set">
        <span class="goal-kind">Voie</span>
        <select name="goal-voie" aria-label="Cotation visée en voie">${GRADES.slice(1).map((g) => `<option ${g === (s.goals?.voie?.grade || '7a') ? 'selected' : ''}>${g}</option>`).join('')}</select>
        <input type="date" name="goal-voie-date" aria-label="Date de l'objectif voie" value="${s.goals?.voie?.date || ''}">
        <span class="goal-kind">Bloc</span>
        ${levelSelect('goal-bloc', s.goals?.bloc ? (s.goals.bloc.gym ? `${s.goals.bloc.gym}|${s.goals.bloc.level}` : `|${s.goals.bloc.grade}`) : levelValue(GRADES[Math.min(GRADES.length - 1, state.adapt.gradeIdx + 2)]), 'Niveau visé en bloc')}
        <input type="date" name="goal-bloc-date" aria-label="Date de l'objectif bloc" value="${s.goals?.bloc?.date || ''}">
      </div>
      <h2>Mes accès</h2>
      <p class="small muted">Sans abonnement, les séances sont remplacées par des versions à la maison (barre de traction, haltère, gilet lesté, pompes). Sans course, le cardio passe sur vélo ou rameur en salle, ou en circuit à la maison.</p>
      <label class="row"><input type="checkbox" name="accessEscalade" ${s.access.escalade ? 'checked' : ''}> Salle d'escalade</label>
      <label class="row"><input type="checkbox" name="accessMuscu" ${s.access.muscu ? 'checked' : ''}> Salle de muscu</label>
      <label class="row"><input type="checkbox" name="accessCourse" ${s.access.course !== false ? 'checked' : ''}> Je peux courir</label>
      <label class="row"><input type="checkbox" name="accessMaison" ${s.access.maison !== false ? 'checked' : ''}> Séances à la maison</label>
      <p class="small muted">Décoché (avec la salle d'escalade) : plus aucune séance à la maison ni de version express. Sans salle de muscu, tout le programme se fait à la salle d'escalade : bloc, voie et une séance de force en salle d'entraînement (pan bois, échelle, Smart Board, barre).</p>
      <h2>Reprise de l'escalade</h2>
      <p class="small muted">${REPRISE_WEEKS} semaines progressives après une pause : grimpe facile sur grosses prises, puis premiers essais à ta limite, puis projets et suspensions sous-max à la Smart Board (pas de poutre avant la semaine 5, jamais de campus). Laisse vide pour le programme normal.</p>
      <label>Reprise le (lundi) <input type="date" name="climbRestart" value="${s.climbRestart || ''}"></label>
      ${rw ? `<p class="small">En cours : semaine ${rw} sur ${REPRISE_WEEKS}.</p>` : ''}
      <h2>Affichage</h2>
      <label>Thème <select name="theme">${[['dark', 'Sombre'], ['light', 'Clair'], ['auto', 'Selon le téléphone']].map(([v, l]) => `<option value="${v}" ${(s.theme || 'dark') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label>Prise de référence <select name="benchMode">${[['', 'Selon mes accès'], ['grimpe', 'À la salle d\'escalade'], ['maison', 'À la maison']].map(([v, l]) => `<option value="${v}" ${(s.benchMode || '') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <h2>Chrono</h2>
      <label class="row"><input type="checkbox" name="sound" ${s.sound ? 'checked' : ''}> Signal sonore</label>
      <label class="row"><input type="checkbox" name="vibrate" ${s.vibrate ? 'checked' : ''}> Vibration</label>
      <label class="row"><input type="checkbox" name="voice" ${s.voice ? 'checked' : ''}> Annonces vocales pendant la séance guidée</label>
      <button class="primary">Enregistrer</button>
    </form>
    ${gymsForm()}
    <section class="card stack">
      <h2>Notifications</h2>
      <p class="small muted">Fin de chrono et conseil du jour. Le rappel automatique appli fermée dépend d'Android : installe l'appli sur l'écran d'accueil et ouvre-la de temps en temps pour qu'il reste actif.</p>
      <p class="small">État : <strong>${perm === 'granted' && s.notifications ? 'activées' : perm === 'denied' ? 'bloquées dans le navigateur' : perm === 'unsupported' ? 'non disponibles' : 'désactivées'}</strong></p>
      <div class="row-btns">
        <button data-action="notif-on" class="primary">Activer</button>
        <button data-action="notif-test">Tester</button>
      </div>
    </section>
    <section class="card stack">
      <h2>Rappels dans Google Agenda</h2>
      <p class="small muted">Le plus fiable pour être prévenu avant chaque séance : un événement récurrent par créneau, avec le rappel de ton agenda.</p>
      ${sched.map((x) => { const b = buildSession(x.key, new Date(), state); return `<a class="btn" target="_blank" rel="noopener" href="${googleLink(x, state)}">+ ${esc(b.title)} · ${DAYS[x.day].toLowerCase()} ${s.times[x.day >= 5 ? 'weekend' : x.slot]}</a>`; }).join('')}
      <button data-action="ics">Télécharger les 4 prochaines semaines (.ics)</button>
    </section>
    <section class="card stack" id="cloud-card">${cloudCard()}</section>
    <section class="card stack">
      <h2>Sauvegarde dans un fichier</h2>
      <p class="small muted">Une copie de secours de tes données, à garder où tu veux.</p>
      <div class="row-btns">
        <button data-action="export">Exporter</button>
        <label class="btn">Importer<input type="file" accept="application/json" data-action="import" hidden></label>
      </div>
      <button class="danger" data-action="reset">Tout réinitialiser</button>
      ${cloudStatus().user ? '<p class="small muted">Avec un compte connecté, la réinitialisation est aussi envoyée en ligne. Les sauvegardes des 7 derniers jours restent disponibles.</p>' : ''}
    </section>
    <p class="hint center">Installe l'appli : menu ⋮ de Chrome, puis « Ajouter à l'écran d'accueil ».</p>`;
}

// ---------- Compte et sauvegarde en ligne ----------
const CLOUD_ICON = { synced: '✓', pending: '⏳', syncing: '⏳', loading: '…', offline: '📴', error: '⚠️' };

function cloudLine(c) {
  if (c.state === 'error') return `⚠️ ${esc(c.error)}`;
  if (c.state === 'offline') return '📴 Hors ligne : envoi à la prochaine connexion.';
  if (c.state === 'loading') return 'Connexion…';
  if (c.state === 'syncing') return 'Synchronisation…';
  if (c.state === 'pending' || c.pending) return '⏳ Modifications en attente d\'envoi.';
  if (c.state === 'synced') return `✓ Tout est sauvegardé${c.lastSync ? ` (${new Date(c.lastSync).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })})` : ''}.`;
  return '';
}

const cloudShape = (c) => `${c.user?.uid || ''}|${c.known?.email || ''}|${c.state === 'off'}`;

function cloudCard() {
  const c = cloudStatus();
  const intro = '<h2>Compte et sauvegarde en ligne</h2>';
  if (c.user) {
    return `${intro}
      <p>Connecté : <strong>${esc(c.user.email || c.user.name)}</strong></p>
      <p class="small" id="cloud-status">${cloudLine(c)}</p>
      <p class="small muted">Chaque changement est envoyé quelques secondes après. Une copie par jour est gardée 7 jours.</p>
      <div class="row-btns">
        <button data-action="cloud-sync">Synchroniser maintenant</button>
        <button data-action="cloud-backups">Sauvegardes en ligne</button>
      </div>
      <div id="cloud-backups"></div>
      <button class="danger" data-action="cloud-out">Se déconnecter</button>`;
  }
  if (c.known && c.state !== 'off') {
    return `${intro}
      <p>Compte : <strong>${esc(c.known.email || c.known.name)}</strong></p>
      <p class="small" id="cloud-status">${cloudLine(c)}</p>
      <button data-action="cloud-retry">Réessayer</button>`;
  }
  return `${intro}
    <p class="small muted">Connecte-toi avec le même compte que BeatForge : séances, charges, références, carnets et réglages sont sauvegardés en ligne quelques secondes après chaque changement, et retrouvés sur un autre téléphone. Sans compte, tout reste sur ce téléphone.</p>
    <button class="primary" data-action="cloud-google">Continuer avec Google</button>
    <details class="cloud-email">
      <summary class="small">Avec un e-mail et un mot de passe</summary>
      <form data-form="cloud-email" class="stack">
        <label>E-mail <input type="email" name="email" autocomplete="email" required></label>
        <label>Mot de passe <input type="password" name="password" autocomplete="current-password" minlength="6" required></label>
        <div class="row-btns">
          <button class="primary" name="mode" value="in">Se connecter</button>
          <button name="mode" value="up">Créer un compte</button>
        </div>
        <button type="button" class="link small" data-action="cloud-reset">Mot de passe oublié</button>
      </form>
    </details>
    <p class="small" id="cloud-status">${cloudLine(c)}</p>`;
}

let cloudDrawn = '';
function paintCloud() {
  const c = cloudStatus();
  const badge = $('#cloud-badge');
  badge.hidden = !(c.user || c.known);
  badge.textContent = `☁️ ${CLOUD_ICON[c.pending && c.state === 'synced' ? 'pending' : c.state] || ''}`;
  badge.title = cloudLine(c).replace(/<[^>]+>/g, '');
  const card = $('#cloud-card');
  if (!card) return;
  if (cloudShape(c) !== cloudDrawn) { cloudDrawn = cloudShape(c); card.innerHTML = cloudCard(); return; }
  const line = $('#cloud-status');
  if (line) line.innerHTML = cloudLine(c);
}

async function cloudAction(fn, okMsg) {
  try {
    await fn();
    if (okMsg) toast(okMsg);
  } catch (err) {
    toast(esc(err.message || 'Erreur.'), 5000);
    $('#cloud-card')?.querySelectorAll('button').forEach((b) => { b.disabled = false; });
    const g = $('[data-action="cloud-google"]');
    if (g) g.textContent = 'Continuer avec Google';
  }
  paintCloud();
}

async function showBackups(box) {
  box.innerHTML = '<p class="small muted">Chargement…</p>';
  try {
    const list = await listBackups();
    box.innerHTML = list.length ? `<ul class="backup-list">${list.map((b) => `<li>
        <span>${parseYmd(b.id).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' })}<br><span class="muted small">${b.logs} séance${b.logs > 1 ? 's' : ''} notée${b.logs > 1 ? 's' : ''}</span></span>
        <button data-restore="${b.id}">Restaurer</button></li>`).join('')}</ul>
      <p class="small muted">Restaurer remplace tes données actuelles, ici et en ligne.</p>` : '<p class="small muted">Aucune sauvegarde pour l\'instant.</p>';
  } catch (err) {
    box.innerHTML = `<p class="small">⚠️ ${esc(err.message)}</p>`;
  }
}

// ---------- Événements ----------
// Un menu ouvert ou fermé au doigt le reste quand la page se redessine.
document.addEventListener('click', (e) => {
  const sum = e.target.closest('summary');
  const el = sum?.parentElement;
  if (el?.matches('details[data-keep]') && el.querySelector(':scope > summary') === sum) userOpen[el.dataset.keep] = !el.open;
});

document.addEventListener('click', async (e) => {
  const t = e.target.closest('button, a');
  if (!t) return;
  unlockAudio();
  const d = t.dataset;
  if (d.go) return go(d.go);
  if (d.timer) return loadTimer(JSON.parse(d.timer));
  if (d.rest) return startRest(JSON.parse(d.rest));
  if (d.restStop !== undefined) { timer.reset({ mode: 'stopwatch' }); releaseWake(); return paintRestBar(); }
  if (d.tick) {
    const [id, i, k] = d.tick.split('|');
    const s = findSession(id);
    const e = s.exercises[Number(i)];
    tick(state, id, Number(i), e, Number(k), s.date);
    persist(); render();
    // Après un passage, le repos se lance tout seul tant que l'exercice n'est pas fini.
    const n = progressOf(state, id, Number(i), e);
    if (n > Number(k) && n < e.sets && e.rest) startRest({ mode: 'countdown', seconds: e.rest, label: `Repos · ${e.name}` }, true);
    return;
  }
  if (d.climbOther) {
    const [id, i] = d.climbOther.split('|');
    const s = findSession(id);
    const e = s.exercises[Number(i)];
    const k = progressOf(state, id, Number(i), e);
    return openClimbSheet({ date: s.date, kind: e.climb.kind, target: e.setLabels?.[k] ?? e.climb.target, src: `${id}|${i}` });
  }
  if (d.climbNew !== undefined) return openClimbSheet({ date: d.climbNew || ymd(new Date()) });
  if (d.climbFollow) return openFollowSheet(d.climbFollow);
  if (d.choice) {
    const [date, idx, choice, planned] = d.choice.split(/[#|]/);
    setClimbChoice(state, `${date}#${idx}`, choice, planned);
    persist(); return render();
  }
  if (d.equip) {
    const gym = gymOf(state.settings, state.settings.climbGym) || state.settings.gyms[0];
    const use = new Set(gym.room.use ?? gym.room.equip);
    if (use.has(d.equip)) use.delete(d.equip); else use.add(d.equip);
    gym.room = { ...gym.room, use: gym.room.equip.filter((k) => use.has(k)) };
    persist(); return render();
  }
  if (d.benchMode) { state.settings.benchMode = d.benchMode; editBench = null; userOpen.ref = true; persist(); return render(); }
  if (d.climbSel) { climbSel = d.climbSel; return render(); }
  if (d.today) {
    userOpen[d.today] = true;
    render();
    return document.querySelector(`[data-keep="${d.today}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  if (d.info !== undefined && d.info) return openGuide(d.info);
  if (d.action === 'close-sheet') { closeSheet(); return; }
  if (d.guided) return startGuided(d.guided);
  if (d.benchEdit) { editBench = d.benchEdit; userOpen.ref = true; return render(); }
  if (d.action === 'resume-guided') return go('guided');
  if (d.g === 'toggle') {
    if (guided.running) { guided.pause(); stopSpeaking(); releaseWake(); } else { guided.start(); requestWake(); }
    return;
  }
  if (d.g === 'next') { recordGuidedLift(); return guided.next(); }
  if (d.bstep) {
    const input = t.closest('form').querySelector('input[name=value]');
    input.value = Math.max(0, (Number(input.value) || 0) + Number(d.bstep));
    return;
  }
  if (d.lstep) { const [field, dir] = d.lstep.split(':'); return stepLift(field, Number(dir)); }
  if (d.g === 'voice') {
    state.settings.voice = !state.settings.voice;
    save(state);
    t.textContent = state.settings.voice ? '🔊' : '🔇';
    if (!state.settings.voice) stopSpeaking();
    return toast(state.settings.voice ? 'Annonces vocales activées.' : 'Annonces vocales coupées.', 1500);
  }
  if (d.g === 'prev') return guided.prev();
  if (d.g === 'quit') {
    if (guided.done || t.dataset.confirm) return quitGuided();
    t.dataset.confirm = '1';
    t.textContent = 'Quitter ?';
    t.classList.add('confirm');
    setTimeout(() => { delete t.dataset.confirm; t.textContent = '✕'; t.classList.remove('confirm'); }, 3000);
    return;
  }
  if (d.preset) return loadTimer(PRESETS[d.preset].cfg);
  if (d.tmode) {
    const m = d.tmode;
    timer.reset(m === 'stopwatch' ? { mode: m } : m === 'countdown' ? { mode: m, seconds: customCfg.countdown, label: 'Minuteur' } : { mode: m, ...customCfg, label: 'Intervalles' });
    releaseWake();
    return render();
  }
  if (d.t === 'toggle') {
    if (timer.running) { timer.pause(); releaseWake(); } else { timer.start(); requestWake(); }
    return paintTimer();
  }
  if (d.t === 'reset') { timer.reset(timer.cfg); releaseWake(); return paintTimer(); }
  if (d.t === 'lap') return timer.lap();
  if (d.t === 'skip') return timer.skip();
  if (d.express) {
    state.express ||= {};
    if (state.express[d.express]) delete state.express[d.express]; else state.express[d.express] = true;
    if (state.gymDays?.[d.express]) setGymDay(state, d.express, false);
    delete state.checks[d.express];
    persist(); return render();
  }
  if (d.gymday) {
    const on = !state.gymDays?.[d.gymday];
    setGymDay(state, d.gymday, on);
    delete state.checks[d.gymday];
    persist(); render();
    return toast(on ? 'Séance en salle pour ce jour-là. Bonne séance ! 🎟️' : 'Retour à la séance maison.', 2500);
  }
  if (d.lift) { const [id, i] = d.lift.split('|'); return openLiftSheet(id, Number(i)); }
  if (d.formEdit) { formEdit = true; return render(); }
  if (d.swap) { const [id, i] = d.swap.split('|'); return openSwapSheet(id, Number(i)); }
  if (d.swapPick) {
    const [id, i] = d.swapPick.split('|');
    const s = findSession(id);
    const from = s.exercises[Number(i)].swap.from;
    setSwap(state, s.date, from, d.to, !!d.always);
    closeSheet();
    persist(); render();
    return toast(d.to === from ? `Retour à ${esc(from)}.` : `${esc(d.to)} à la place de ${esc(from)}${d.always ? ', dans toutes tes séances' : ', aujourd\'hui'}.`, 3000);
  }
  if (d.slot) {
    const [id, slot] = d.slot.split('|');
    setSlot(state, id, slot);
    persist(); render();
    return toast(`Séance passée ${slot === 'midi' ? 'au midi' : 'au soir'} (${state.settings.times[slot]}), pour ce jour-là.`, 2500);
  }
  if (d.routineDone) {
    const r = findSession(d.routineDone);
    state.logs.push({ id: `${Date.now()}`, type: r.type, title: r.title, date: r.date, sessionIndex: r.index, key: r.key, variant: r.variant, home: true, bonus: true, mobility: true, feeling: 'ok', completed: true, zones: [], note: '' });
    state.logs.sort((a, b) => a.date.localeCompare(b.date));
    persist();
    if (r.key === 'detente') { userOpen.detente = false; render(); return toast('Parcours détente noté 🌿 Bonne récupération.', 2500); }
    userOpen.routine = false;
    render();
    return toast('Routine notée 🧘 Ta nuque te remercie.', 2500);
  }
  if (d.heal) {
    healPain(state, d.heal, ymd(new Date()));
    persist(); render();
    return toast(`${ZONES[d.heal]} : exercices de nouveau proposés. Reprends en douceur.`);
  }
  if (d.gymAdd !== undefined || d.gymDel !== undefined) {
    applyGyms(new FormData(t.closest('form')));
    const gyms = state.settings.gyms;
    if (d.gymDel !== undefined) gyms.splice(Number(d.gymDel), 1);
    else gyms.push({ id: `g${Date.now().toString(36)}`, name: `Salle ${gyms.length + 1}`, levels: ['Facile', 'Moyen', 'Difficile', 'Très difficile'].map((name, i) => ({ name, grade: SCALE[2 + i * 2] })) });
    persist(); return render();
  }
  if (d.foodFilter) { foodFilter = d.foodFilter; return render(); }
  if (d.foodTab) { foodTab = d.foodTab; openRecipe = null; render(); return window.scrollTo(0, 0); }
  if (d.foodWeek) { foodWeek += Number(d.foodWeek); return render(); }
  if (d.recipe) { openRecipe = d.recipe; if (d.goFood !== undefined) view = 'food'; render(); return window.scrollTo(0, 0); }
  if (d.recipeClose !== undefined) return backTo({ openRecipe: null });
  if (d.recipeStep) { openRecipe = d.recipeStep; replaceNav = true; render(); return window.scrollTo(0, 0); }
  if (d.servings) {
    const [id, delta] = d.servings.split('|');
    const fs = foodState();
    fs.servings = { ...fs.servings, [id]: Math.min(12, Math.max(1, (fs.servings[id] || recipeById(id).servings) + Number(delta))) };
    persist(); return render();
  }
  if (d.fav) {
    const fs = foodState();
    fs.favorites = { ...fs.favorites };
    if (fs.favorites[d.fav]) delete fs.favorites[d.fav]; else fs.favorites[d.fav] = true;
    persist(); render();
    return toast(fs.favorites[d.fav] ? 'Recette ajoutée aux favoris.' : 'Recette retirée des favoris.', 1800);
  }
  if (d.cartToggle || d.cartRemove) {
    const id = d.cartToggle || d.cartRemove;
    const fs = foodState();
    fs.cart = { ...fs.cart };
    if (fs.cart[id]) delete fs.cart[id]; else fs.cart[id] = true;
    persist(); render();
    if (d.cartRemove) return;
    return toast(fs.cart[id] ? `${recipeById(id).name.split(',')[0]} : ajouté à ta liste de courses.` : 'Recette retirée de ta liste de courses.', 2000);
  }
  if (d.planCart !== undefined) {
    const fs = foodState();
    const dates = weekDates(foodMonday()).filter((d) => d >= ymd(new Date()));
    const n = planPicks(fs.plan, dates).length;
    Object.assign(fs, cartFromPlan(fs, dates));
    foodTab = 'shop';
    persist(); render(); window.scrollTo(0, 0);
    return toast(n ? `${n} recette${n > 1 ? 's' : ''} de ta semaine cochée${n > 1 ? 's' : ''} pour les courses.` : 'Aucune recette prévue cette semaine : coche-les dans Recettes.', 2500);
  }
  if (d.planTonight) {
    const fs = foodState();
    const today = ymd(new Date());
    fs.plan = { ...fs.plan, [today]: { ...fs.plan[today], soir: d.planTonight } };
    persist(); render();
    return toast('Au menu ce soir. Retrouve-le sur Aujourd\'hui.', 2000);
  }
  if (d.planFill !== undefined) {
    const fs = foodState();
    const today = ymd(new Date());
    const days = weekDates(foodMonday()).filter((date) => date >= today).map((date) => ({ date, training: trainingOn(parseYmd(date)).length > 0 }));
    const before = days.filter(({ date }) => fs.plan[date]?.soir).length;
    fs.plan = fillDinners(fs.plan, days);
    const added = days.filter(({ date }) => fs.plan[date]?.soir).length - before;
    persist(); render();
    return toast(added ? `${plural(added, 'soir')} rempli${added > 1 ? 's' : ''} selon tes séances. Change ce que tu veux.` : 'Tous les soirs sont déjà prévus.', 2500);
  }
  if (d.shopClear !== undefined) { foodState().checked = {}; persist(); return render(); }
  if (d.shopReset !== undefined) { Object.assign(foodState(), { cart: {}, checked: {} }); persist(); return render(); }
  if (d.stepTimer) {
    const min = Number(d.stepTimer);
    timer.reset({ mode: 'countdown', seconds: min * 60, label: d.label || 'Cuisson' });
    timer.start(); requestWake();
    return toast(`Minuteur de ${min} min lancé. Il sonne même si tu changes d'onglet (⏱ Chrono pour le voir).`, 3500);
  }
  if (d.project) return openProjectSheet(d.project);
  if (d.projectNew) return openProjectForm(null, d.projectNew);
  if (d.projectEdit) return openProjectForm(d.projectEdit);
  if (d.ptry) {
    const [id, date, delta] = d.ptry.split('|');
    logTry(state, id, date, { delta: Number(delta) });
    persist(); return render();
  }
  if (d.psend) {
    const [id, date] = d.psend.split('|');
    const p = sendProject(state, id, date);
    persist(); render();
    const st = projectStats(p);
    return toast(`🎉 ${p.name} (${gradeTag(p)}) enchaîné en ${plural(st.tries, 'essai')} sur ${plural(st.sessions, 'séance')} ! Ajouté au carnet d'escalade.`, 5000);
  }
  if (d.pstatus) {
    const [id, status] = d.pstatus.split('|');
    setProjectStatus(state, id, status);
    persist(); render(); openProjectSheet(id);
    return toast(status === 'abandonne' ? 'Projet mis de côté.' : 'Projet repris.', 2000);
  }
  if (d.pdel) {
    if (!t.dataset.confirm) {
      t.dataset.confirm = '1';
      t.textContent = 'Appuie encore pour supprimer';
      return setTimeout(() => { delete t.dataset.confirm; t.textContent = 'Supprimer le projet'; }, 4000);
    }
    removeProject(state, d.pdel);
    deletePhoto(d.pdel);
    closeSheet();
    persist(); render();
    return toast('Projet supprimé.', 2000);
  }
  if (d.climbDel) {
    const linked = (state.climbs || []).find((c) => c.id === d.climbDel)?.project;
    if (linked) setProjectStatus(state, linked, 'actif'); // la croix retirée rouvre le projet
    state.climbs = (state.climbs || []).filter((c) => c.id !== d.climbDel);
    persist(); return render();
  }
  if (d.week) { weekOffset += Number(d.week); return render(); }
  if (d.open) { const [date, idx] = d.open.split('#'); openSession = { date, index: Number(idx) }; render(); return window.scrollTo(0, 0); }
  if (d.action === 'close-session') return backTo({ openSession: null });
  if (d.unlog) {
    const log = state.logs.find((l) => l.id === d.unlog);
    state.logs = state.logs.filter((l) => l.id !== d.unlog);
    persist(); render();
    return toast(`Note retirée (${esc(log?.title)}). Tu peux la refaire.`);
  }
  if (d.del) {
    state.logs = state.logs.filter((l) => l.id !== d.del);
    persist(); return render();
  }
  if (d.action === 'notif-on') return enableNotifications();
  if (d.action === 'notif-test') {
    if (window.Notification?.permission !== 'granted') return toast('Active d\'abord les notifications.');
    const reg = await navigator.serviceWorker.ready;
    return reg.showNotification('Personal Trainer', { body: `Test réussi ! ${tipFor('escalade')}`, icon: 'icons/icon-192.png', badge: 'icons/badge.png', vibrate: [200, 100, 200] });
  }
  if (d.action === 'ics') return downloadIcs(state);
  if (d.action === 'cloud-google') { t.disabled = true; t.textContent = 'Connexion…'; return cloudAction(signInGoogle); }
  if (d.action === 'cloud-reset') {
    const email = t.closest('form').querySelector('[name=email]').value;
    if (!email) return toast('Entre ton e-mail, puis appuie sur « Mot de passe oublié ».');
    return cloudAction(() => resetPassword(email), 'E-mail de réinitialisation envoyé.');
  }
  if (d.action === 'cloud-sync') return cloudAction(() => sync());
  if (d.action === 'cloud-retry') return cloudAction(startCloud);
  if (d.action === 'cloud-backups') return showBackups($('#cloud-backups'));
  if (d.action === 'cloud-out') {
    if (!t.dataset.confirm) {
      t.dataset.confirm = '1';
      t.textContent = 'Appuie encore : tes données restent sur ce téléphone';
      setTimeout(() => { delete t.dataset.confirm; t.textContent = 'Se déconnecter'; }, 4000);
      return;
    }
    return cloudAction(signOutCloud, 'Déconnecté. Tes données restent sur ce téléphone.');
  }
  if (d.restore) {
    if (!t.dataset.confirm) {
      t.dataset.confirm = '1';
      t.textContent = 'Confirmer ?';
      setTimeout(() => { delete t.dataset.confirm; t.textContent = 'Restaurer'; }, 4000);
      return;
    }
    return cloudAction(() => restoreBackup(d.restore), 'Sauvegarde restaurée.');
  }
  if (d.action === 'export') {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `personnal-trainer-${ymd(new Date())}.json` });
    a.click();
    return;
  }
  if (d.action === 'reset') {
    if (t.dataset.confirm) { state = { ...defaults(), updatedAt: state.updatedAt }; persist(); go('today'); return toast('Données réinitialisées.'); }
    t.dataset.confirm = '1';
    t.textContent = 'Appuie encore pour confirmer';
    setTimeout(() => { delete t.dataset.confirm; t.textContent = 'Tout réinitialiser'; }, 4000);
  }
});

document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.dataset.check) {
    const list = new Set(state.checks[t.dataset.check] || []);
    t.checked ? list.add(Number(t.dataset.i)) : list.delete(Number(t.dataset.i));
    state.checks[t.dataset.check] = [...list];
    t.closest('li').classList.toggle('done', t.checked);
    return save(state);
  }
  if (t.dataset.climbgym) {
    state.settings.climbGym = t.value;
    persist(); return render();
  }
  if (t.dataset.roomoff) {
    state.roomOff = { ...(state.roomOff || {}) };
    if (t.checked) state.roomOff[t.dataset.roomoff] = true; else delete state.roomOff[t.dataset.roomoff];
    persist(); return render();
  }
  if (t.dataset.duration) {
    state.durations = { ...(state.durations || {}) };
    if (t.value) state.durations[t.dataset.duration] = t.value === 'free' ? 'free' : Number(t.value); else delete state.durations[t.dataset.duration];
    delete state.checks[t.dataset.duration];
    persist(); render();
    return toast(t.value === 'free' ? 'Pas de limite : grimpe à ton rythme.' : t.value ? `Séance ajustée à ${durationLabel(Number(t.value) * 60)} environ.` : 'Séance prévue rétablie.', 2500);
  }
  if (t.dataset.plan) {
    const [date, slot] = t.dataset.plan.split('|');
    const fs = foodState();
    const day = { ...fs.plan[date], [slot]: t.value };
    if (!t.value) delete day[slot];
    fs.plan = { ...fs.plan, [date]: day };
    if (!Object.keys(day).length) delete fs.plan[date];
    persist(); return render();
  }
  if (t.dataset.sore) {
    const day = ymd(new Date());
    const zones = new Set(soreZones(state, day));
    if (t.checked) zones.add(t.dataset.sore); else zones.delete(t.dataset.sore);
    setSore(state, day, [...zones]);
    userOpen.detente = true;
    persist(); return render();
  }
  if (t.dataset.cart) {
    const fs = foodState();
    fs.cart = { ...fs.cart };
    if (t.checked) fs.cart[t.dataset.cart] = true; else delete fs.cart[t.dataset.cart];
    persist(); return render();
  }
  if (t.dataset.shop) {
    const fs = foodState();
    fs.checked = { ...fs.checked };
    if (t.checked) fs.checked[t.dataset.shop] = true; else delete fs.checked[t.dataset.shop];
    persist(); return render();
  }
  if (t.dataset.phigh) {
    const [id, date] = t.dataset.phigh.split('|');
    logTry(state, id, date, { delta: 0, high: t.value });
    persist(); return render();
  }
  if (t.dataset.slotsel) {
    setSlot(state, t.dataset.slotsel, t.value);
    persist(); return render();
  }
  if (t.dataset.move) {
    moveSession(state, t.dataset.monday, Number(t.dataset.move), Number(t.value));
    persist(); return render();
  }
  if (t.dataset.action === 'import' && t.files[0]) {
    t.files[0].text().then((txt) => {
      try {
        const data = JSON.parse(txt);
        if (!data.settings || !Array.isArray(data.logs)) throw new Error();
        state = normalize({ ...data, updatedAt: Math.max(data.updatedAt || 0, state.updatedAt || 0) });
        persist(); render(); toast('Données importées.');
      } catch { toast('Fichier invalide.'); }
    });
  }
});

document.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const fd = new FormData(f);
  const kind = f.dataset.form;
  if (kind === 'log' || kind === 'extra') return submitLog(f);
  if (kind === 'project') return submitProject(f, fd);
  if (kind === 'form') {
    setForm(state, f.dataset.date, Object.fromEntries(FORM_QUESTIONS.map((q) => [q.key, Number(fd.get(q.key))])));
    formEdit = false;
    persist(); render();
    const level = formLevel(state, f.dataset.date);
    return toast(`${FORM_LABELS[level]} : ${FORM_EFFECT[level]}.`, 3000);
  }
  if (kind === 'lift') {
    const s = findSession(f.dataset.id);
    const i = Number(f.dataset.ex);
    const e = s.exercises[i];
    const kg = e.load && fd.get('kg') !== '' ? Number(fd.get('kg')) : null;
    const done = Array.from({ length: e.sets }, (_, k) => Number(fd.get(`reps${k}`))).filter((r) => r > 0).map((reps) => ({ reps, kg }));
    saveLift(state, e.lift.key, s.date, done, e.lift.target.tech);
    if (done.length) {
      const list = new Set(state.checks[f.dataset.id] || []);
      list.add(i);
      state.checks[f.dataset.id] = [...list];
    }
    closeSheet();
    persist(); render();
    if (!done.length) return toast('Séries effacées.');
    const next = suggestLift(e.lift.range, e.load && { ...e.load, kg }, { sets: done, tech: e.lift.target.tech });
    return toast(`Séries enregistrées 📒<br>Prochaine fois : ${targetText(next)}${next.reason ? ` (${esc(next.reason)})` : ''}`, 5000);
  }
  if (kind === 'cloud-email') {
    const up = e.submitter?.value === 'up';
    f.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    return cloudAction(() => (up ? signUpEmail : signInEmail)(fd.get('email'), fd.get('password')), up ? 'Compte créé.' : null);
  }
  if (kind === 'bench-one') {
    const value = Number(fd.get('value'));
    if (!(value > 0)) return toast('Note un résultat, ou appuie sur « Plus tard ».');
    const t = BENCH_TESTS.find((b) => b.key === f.dataset.key);
    recordBench(state, f.dataset.date, t.key, value);
    closeSheet();
    persist();
    if (view !== 'guided' || guided?.done) render();
    return toast(`${t.label} : ${value} ${UNIT_SHORT[t.unit]} enregistré 📏`, 2500);
  }
  if (kind === 'pain') {
    const zones = fd.getAll('zone');
    if (!zones.length) return toast('Choisis au moins une zone.');
    addPains(state, zones, f.dataset.date);
    userOpen.pain = false;
    userOpen['pain-more'] = false;
    persist(); render();
    return toast(`Séances adaptées pour 7 jours (${zones.map((z) => ZONES[z].toLowerCase()).join(', ')}). Reprends dès que ça va mieux.`, 5000);
  }
  if (kind === 'climb') {
    const kindV = fd.get('kind');
    const at = kindV === 'bloc' ? parseLevel(fd.get('level')) : { grade: fd.get('grade') };
    const date = fd.get('date') || ymd(new Date());
    const src = f.dataset.src || undefined;
    const c = addClimb(state, { date, kind: kindV, ...at, style: fd.get('style'), tries: Number(fd.get('tries')) || undefined, name: String(fd.get('name') || '').trim() || undefined, src });
    if (src) {
      const [id, i] = src.split('|');
      const e = findSession(id)?.exercises[Number(i)];
      if (e) syncCheck(state, id, Number(i), e);
    }
    lastClimb = kindV === 'bloc' ? { ...lastClimb, kind: 'bloc', level: fd.get('level'), gym: at.gym ?? lastClimb.gym } : { ...lastClimb, kind: 'voie', grade: c.grade };
    const msgs = [`${kindV === 'voie' ? 'Voie' : 'Bloc'} ${esc(gradeTag(c))} noté${kindV === 'voie' ? 'e' : ''} (${CLIMB_STYLES[c.style].toLowerCase()}).`];
    if (!src) { const m = adaptFromClimbs(state, date); if (m) msgs.push(m); }
    if (fd.get('follow')) {
      const p = followClimb(state, c.id);
      msgs.push(`Suivi comme projet : ${esc(p.name)}.`);
      const photo = fd.get('photo');
      if (photo?.size) savePhoto(p.id, photo).catch(() => toast('Photo non enregistrée sur ce téléphone.'));
    }
    closeSheet();
    persist(); render();
    return toast(msgs.join('<br>'), msgs.length > 1 ? 4500 : 2200);
  }
  if (kind === 'follow') {
    const p = followClimb(state, f.dataset.id, { name: String(fd.get('name') || '').trim() });
    const photo = fd.get('photo');
    if (photo?.size) await savePhoto(p.id, photo).catch(() => toast('Photo non enregistrée sur ce téléphone.'));
    closeSheet();
    persist(); render();
    return toast(`Projet ajouté : ${esc(p.name)}. Retrouve-le dans tes séances et dans Suivi.`, 3000);
  }

  if (kind === 'bench') {
    const entry = { date: f.dataset.date };
    benchTests(f.dataset.mode).forEach(({ key, unit }) => {
      const raw = fd.get(key);
      if (unit === 'niveau') { if (raw) { const at = parseLevel(raw); entry[key] = at.grade; if (at.level) entry[`${key}Level`] = raw; } } else if (unit === 'cotation') { if (raw) entry[key] = raw; } else if (Number(raw) > 0) entry[key] = Number(raw);
    });
    if (Object.keys(entry).length === 1) return toast('Note au moins un résultat.');
    const before = (state.benchmarks || []).find((b) => b.date === entry.date) || {};
    const merged = { ...before, ...entry };
    state.benchmarks = [...(state.benchmarks || []).filter((b) => b.date !== entry.date), merged].sort((a, b) => a.date.localeCompare(b.date));
    applyClimbBench(state, merged);
    editBench = null;
    userOpen.ref = true;
    persist(); render();
    return toast(['Références enregistrées 📏', ...benchSummary(state)].join('<br>'), 8000);
  }
  if (kind === 'countdown') {
    customCfg.countdown = Math.max(5, Number(fd.get('countdown')) || 90);
    timer.reset({ mode: 'countdown', seconds: customCfg.countdown, label: 'Minuteur' });
    return render();
  }
  if (kind === 'interval') {
    ['work', 'rest', 'rounds', 'sets', 'setRest'].forEach((k) => { customCfg[k] = Math.max(k === 'rest' || k === 'setRest' ? 0 : 1, Number(fd.get(k)) || 0); });
    timer.reset({ mode: 'interval', ...customCfg, label: 'Intervalles' });
    return render();
  }
  if (kind === 'settings') {
    const s = state.settings;
    s.sessionsPerWeek = Number(fd.get('sessionsPerWeek'));
    const start = fd.get('startDate');
    if (start) s.startDate = ymd(mondayOf(parseYmd(start)));
    const kg = Number(fd.get('weight'));
    if (kg >= 35 && kg <= 150) s.weight = kg;
    s.times = { midi: fd.get('midi'), soir: fd.get('soir'), weekend: fd.get('weekend') };
    const climbBefore = s.access.escalade;
    s.access = { escalade: !!fd.get('accessEscalade'), muscu: !!fd.get('accessMuscu'), course: !!fd.get('accessCourse'), maison: !!fd.get('accessMaison') };
    const restart = fd.get('climbRestart');
    s.climbRestart = restart ? ymd(mondayOf(parseYmd(restart))) : '';
    // Abonnement escalade repris : la reprise démarre cette semaine si aucune date n'est choisie.
    if (s.access.escalade && !climbBefore && !restart) s.climbRestart = ymd(mondayOf(new Date()));
    s.theme = fd.get('theme') || 'dark';
    if (fd.get('benchMode')) s.benchMode = fd.get('benchMode'); else delete s.benchMode;
    s.sound = !!fd.get('sound');
    s.vibrate = !!fd.get('vibrate');
    s.voice = !!fd.get('voice');
    const msg = saveGoals(fd);
    persist(); render(); toast(msg || 'Réglages enregistrés.', msg ? 6000 : 3500);
  }
  if (kind === 'gyms') {
    applyGyms(fd);
    persist(); render();
    toast('Salles enregistrées.', 2000);
  }
});

// Objectifs de saison : chaque plan démarre la semaine où l'objectif est fixé, depuis ta meilleure cotation récente.
function saveGoals(fd) {
  const s = state.settings;
  const now = new Date();
  const soon = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 21));
  const goals = { ...(s.goals || {}) };
  const notes = [];
  for (const kind of ['voie', 'bloc']) {
    const date = fd.get(`goal-${kind}-date`);
    const prev = goals[kind];
    if (!date) {
      if (prev) { delete goals[kind]; notes.push(`objectif ${kind} retiré`); }
      continue;
    }
    const at = kind === 'voie' ? { grade: fd.get('goal-voie') } : parseLevel(fd.get('goal-bloc'));
    if (prev && prev.date === date && (prev.level ?? prev.grade) === (at.level ?? at.grade) && prev.gym === at.gym) continue;
    if (date < soon) { notes.push(`date ${kind} trop proche, choisis-la dans au moins 3 semaines`); continue; }
    goals[kind] = {
      kind, date, ...at,
      from: prev?.from || ymd(mondayOf(now)),
      fromGrade: prev?.fromGrade || recentMax(state, kind) || null,
    };
    notes.push(`objectif ${goalLabel(goals[kind])} fixé`);
  }
  s.goals = goals;
  if (!notes.length) return '';
  const plans = seasonPlans(state).map((plan) => `${plan.goals.map(goalLabel).join(' et ')} : ${plan.blocks.map((b) => `${BLOCKS[b.phase].name.toLowerCase()} (${b.to - b.from + 1} sem.)`).join(', ')}`);
  const msg = notes.join(', ');
  return `${msg[0].toUpperCase()}${msg.slice(1)}.${plans.length ? ` ${plans.join('. ')}.` : ' Retour aux cycles de 4 semaines.'}`;
}

// ---------- Salles d'escalade ----------
function gymsForm() {
  const gyms = state.settings.gyms || [];
  return `<form class="card stack" data-form="gyms">
      <h2>Mes salles d'escalade</h2>
      <p class="small muted">Les niveaux de bloc de chaque salle, du plus facile au plus dur. L'équivalence en cotation est approximative : elle sert à comparer tes salles et à suivre ta progression, ajuste-la à l'ouverture de ta salle.</p>
      ${gyms.map((g, gi) => `<fieldset class="gym">
        <label>Nom <input name="name-${gi}" maxlength="40" value="${esc(g.name)}"></label>
        <label>Niveaux, séparés par des virgules <input name="levels-${gi}" value="${esc(g.levels.map((l) => l.name).join(', '))}"></label>
        <fieldset class="room-equip"><legend class="small">Salle d'entraînement</legend>
          <div class="chips">${Object.entries(EQUIPMENT).map(([k, l]) => `<label class="chip-check"><input type="checkbox" name="equip-${gi}" value="${k}" ${g.room?.equip?.includes(k) ? 'checked' : ''}><span>${esc(l)}</span></label>`).join('')}</div>
          <p class="small muted">Aucun coché : pas de salle d'entraînement, l'échauffement se fait en grimpant.</p>
        </fieldset>
        <details data-keep="eq-${gi}"><summary class="small">Équivalences en cotation</summary>
          <div class="eq-grid">${g.levels.map((l, li) => `<label>${esc(l.name)} <select name="eq-${gi}-${li}">${SCALE.map((x) => `<option ${x === l.grade ? 'selected' : ''}>${x}</option>`).join('')}</select></label>`).join('')}</div>
        </details>
        ${gyms.length > 1 ? `<button type="button" class="link danger-link" data-gym-del="${gi}">Retirer cette salle</button>` : ''}
      </fieldset>`).join('')}
      <button type="button" data-gym-add>+ Ajouter une salle</button>
      <button class="primary">Enregistrer mes salles</button>
    </form>`;
}

// Relit le formulaire : un niveau gardé conserve son équivalence, un nouveau est placé entre 5a et 7a selon son rang.
function applyGyms(fd) {
  const old = state.settings.gyms || [];
  state.settings.gyms = old.map((g, gi) => {
    const names = String(fd.get(`levels-${gi}`) ?? '').split(',').map((x) => x.replace(/\|/g, '').trim()).filter(Boolean);
    if (!names.length) return g;
    const levels = names.map((name, li) => {
      const before = g.levels.findIndex((l) => l.name === name);
      const picked = before >= 0 ? fd.get(`eq-${gi}-${before}`) : null;
      const spread = SCALE[Math.round(1 + (names.length > 1 ? li / (names.length - 1) : 0.5) * 9)];
      return { name, grade: SCALE.includes(picked) ? picked : spread };
    });
    const equip = fd.getAll(`equip-${gi}`).filter((k) => EQUIPMENT[k]);
    const use = (g.room?.use ?? g.room?.equip ?? equip).filter((k) => equip.includes(k));
    const added = equip.filter((k) => !(g.room?.equip || []).includes(k));
    const room = equip.length ? { equip, use: [...use, ...added] } : null;
    return { ...g, name: String(fd.get(`name-${gi}`) || g.name).trim() || g.name, levels, room };
  });
  // Les blocs et projets notés dans un niveau suivent sa nouvelle équivalence.
  const regrade = (x) => {
    const g = x.gym && levelGrade(state.settings, x.gym, x.level);
    return g ? { ...x, grade: statGrade(g) } : x;
  };
  state.climbs = (state.climbs || []).map(regrade);
  state.projects = (state.projects || []).map(regrade);
}

$('#sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet') closeSheet(); });

// ---------- Démarrage ----------
const NAV_ICONS = { today: 'today', week: 'week', timer: 'timer', food: 'food', stats: 'stats' };
document.querySelectorAll('nav [data-go]').forEach((b) => { b.querySelector('span').innerHTML = icon(NAV_ICONS[b.dataset.go]); });
$('.top-settings').innerHTML = icon('settings');
$('.brand-mark').innerHTML = icon('climb');
bindTooltips(document.body);
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
render();
writePlan();
onSave(stateSaved);
onCloud(paintCloud);
initCloud({
  getState: () => state,
  // Données venues du compte (autre téléphone, fusion ou restauration).
  setState: (s) => {
    state = normalize(s);
    save(state, { touch: false });
    writePlan();
    render();
  },
});
paintCloud();
