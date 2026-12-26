// Feste Testdaten (README „Feste Testdaten“): hält die Quellen fest, die bei unverändertem Code trotzdem andere Bilder
// ergeben — Uhr und Zufall im Browser, die Browser-Engine und einzelne Antworten mit Zufalls- oder Zeitinhalt.
// `--live-data` schaltet alles ab.
//
// Grundsatz: der Server wird IMMER wirklich gefragt. Ein Status ≠ 200 geht unverändert an die Seite (und in den Bericht);
// eine 200-Antwort, deren Form nicht mehr zur Konserve passt, ebenfalls — dazu der Befund „Konserve veraltet“.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const load = name => JSON.parse(fs.readFileSync(path.join(DIR, name), 'utf8'));

/** Stichzeit, Zufallszahl, Knotenziel der Browser-Engine. */
export const STABLE = load('stable.json');

/**
 * Läuft vor der App in jeder Seite (ctx.addInitScript). Muss für sich allein stehen — wird als Text übertragen.
 * - Math.random: feste Folge. `storage`: Gerätekennung im Analyseraum (sonst bekäme jede Aufnahme die nächste Farbe und
 *   gleichzeitige Seiten stünden als weitere Gäste in der Liste).
 * - Date: beginnt bei jedem Laden bei `now` und läuft in echtem Tempo weiter (Zeitgeber, Doppeltipp-Sperren und Stoppuhren
 *   brauchen eine laufende Uhr — eine stehende sperrte z. B. die Umwandlungs-Auswahl für immer).
 * - Stockfish: `go depth N [movetime M]` → `go depth N nodes K`. Einkernig mit Knotenziel rechnet er immer dasselbe, egal
 *   wie belastet der Rechner ist (vor jeder Stellung `ucinewgame`: sonst hinge sie an der Hashtabelle der Suche davor); Zeit und Knoten/s in den info-Zeilen kommen aus der Knotenzahl. Es rechnet weiter die
 *   echte Engine, die die App ausliefert. `window.__sweepEngineBusy` = laufende Suchen (sweep.mjs wartet darauf).
 */
export function stableBrowser({ now, seed, engineNodes, engineNps, storage }) {
  if (window.__sweepStable) return;
  window.__sweepStable = true;

  let s = seed >>> 0;
  Math.random = () => {   // mulberry32
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  try { for (const [k, v] of Object.entries(storage ?? {})) localStorage.setItem(k, v); } catch { /* kein Speicher */ }

  const RealDate = Date;
  const started = performance.now();
  const fakeNow = () => now + Math.floor(performance.now() - started);
  const FakeDate = new Proxy(RealDate, {
    construct: (target, args, newTarget) => Reflect.construct(target, args.length ? args : [fakeNow()], newTarget === FakeDate ? target : newTarget),
    apply: () => new RealDate(fakeNow()).toString(),
    get: (target, key) => key === 'now' ? fakeNow : Reflect.get(target, key),
  });
  RealDate.prototype.constructor = FakeDate;
  window.Date = FakeDate;

  window.__sweepEngineBusy = 0;
  const RealWorker = window.Worker;
  if (!RealWorker) return;
  window.Worker = class extends RealWorker {
    constructor(url, options) {
      super(url, options);
      if (!/\/stockfish\//.test(String(url))) return;
      let searching = false;
      const done = () => { if (searching) { searching = false; window.__sweepEngineBusy--; } };
      const post = super.postMessage.bind(this);
      this.postMessage = (msg, ...rest) => {
        if (typeof msg === 'string' && msg.startsWith('go ')) {
          if (!searching) { searching = true; window.__sweepEngineBusy++; }
          const depth = /\bdepth \d+/.exec(msg)?.[0];
          msg = `go ${depth ? depth + ' ' : ''}nodes ${engineNodes}`;
        } else if (typeof msg === 'string' && msg.startsWith('position ')) post('ucinewgame');   // leere Hashtabelle
        return post(msg, ...rest);
      };
      const terminate = super.terminate.bind(this);
      this.terminate = () => { done(); terminate(); };
      // Als erster angemeldet → läuft vor den Zuhörern der App; die bekommen die umgeschriebene Zeile.
      super.addEventListener('message', e => {
        if (typeof e.data !== 'string') return;
        if (e.data.startsWith('bestmove')) { done(); return; }
        const nodes = /^info .*\bnodes (\d+)/.exec(e.data)?.[1];
        if (!nodes) return;
        const line = e.data.replace(/\bnps \d+/, `nps ${engineNps}`).replace(/\btime \d+/, `time ${Math.round(Number(nodes) * 1000 / engineNps)}`);
        Object.defineProperty(e, 'data', { value: line });
      });
    }
  };
}

// ------------------------------------------------------------------------------------------- Antworten der API

/** Die Form passt nicht mehr zur Konserve — die Seite bekommt die echte Antwort, der Bericht „Konserve veraltet“. */
export class StaleFixture extends Error {}

const kindOf = v => v === null || v === undefined ? 'null' : Array.isArray(v) ? 'array' : typeof v;

/**
 * Legt die Konserve ÜBER die echte Antwort: Felder, die nur der Server kennt, bleiben sichtbar. Jedes Feld der Konserve
 * muss es in der echten Antwort geben, mit gleichem Typ (null passt zu allem) — sonst StaleFixture. So fällt ein
 * umbenanntes oder umgebautes Feld weiterhin auf, statt hinter der Konserve zu verschwinden.
 */
export function overlay(real, fixture, at = '') {
  if (kindOf(real) !== 'object') throw new StaleFixture(`${at || 'Antwort'}: ${kindOf(real)} statt object`);
  const out = { ...real };
  for (const [k, v] of Object.entries(fixture)) {
    const where = at ? `${at}.${k}` : k;
    if (!(k in real)) throw new StaleFixture(`Feld ${where} fehlt in der echten Antwort`);
    const a = kindOf(real[k]); const b = kindOf(v);
    if (a !== 'null' && b !== 'null' && a !== b) throw new StaleFixture(`Feld ${where}: ${a} statt ${b}`);
    out[k] = a === 'object' && b === 'object' ? overlay(real[k], v, where) : v;
  }
  return out;
}

/** Zeitstempel (mit Uhrzeit) nach der Stichzeit → Stichzeit. Was der Sweep selbst eben auslöst („zuletzt gelernt“), sähe
 *  sonst bei jedem Lauf anders aus; ältere bleiben echt. Reine Daten (Mitternacht: Termine, Fristen) bleiben stehen. */
export function clampDates(value, nowMs = Date.parse(STABLE.now)) {
  if (typeof value === 'string') {
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/.test(value) || /T00:00:00/.test(value)) return value;
    const ms = Date.parse(/(Z|[+-]\d\d:\d\d)$/.test(value) ? value : value + 'Z');
    return ms > nowMs ? new Date(nowMs).toISOString() : value;
  }
  if (Array.isArray(value)) return value.map(v => clampDates(v, nowMs));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clampDates(v, nowMs)]));
  return value;
}

const PUZZLES = load('puzzles.json');
const COURSE_NEXT = load('course-next.json');

/** Puzzle aus dem Vorrat, dessen Wertung `target` am nächsten liegt; `used` (Ids dieser Seite) wird gemieden. */
export function pickPuzzle(target, used = new Set()) {
  const free = PUZZLES.filter(p => !used.has(p.id));
  const pool = free.length ? free : PUZZLES;
  const p = pool.reduce((best, x) => Math.abs(x.rating - target) < Math.abs(best.rating - target) ? x : best);
  used.add(p.id);
  return p;
}

const only = (obj, ref) => Object.fromEntries(Object.entries(obj).filter(([k]) => k in ref));
const mid = w => (Number(w?.minRating ?? 1500) + Number(w?.maxRating ?? 1500)) / 2;

/** Puzzle-Liste: gleich viele wie echt geliefert, je Fenster das nächstliegende aus dem Vorrat. `fields` = Feldnamen. */
const batch = fields => (real, { body, used }) => {
  if (!Array.isArray(real)) throw new StaleFixture(`Antwort: ${kindOf(real)} statt array`);
  const ref = Object.fromEntries(fields.map(f => [f, 1]));
  return real.map((r, i) => overlay(r, only(pickPuzzle(mid(body?.windows?.[i]), used), ref), `[${i}]`));
};

const TOURNAMENTS = load('tournaments.json');
const DAY_MS = 86400000;
/** i-tes erfundene Turnier: die Vorlagen reihum, jede Runde eine Woche später. */
function tournament(i) {
  const { day, days, ...t } = TOURNAMENTS[i % TOURNAMENTS.length];
  const start = Date.parse(STABLE.now.slice(0, 10)) + (day + 7 * Math.floor(i / TOURNAMENTS.length)) * DAY_MS;
  const iso = ms => new Date(ms).toISOString().slice(0, 10);
  return { ...t, chessResultsId: String(9990001 + i), startDate: iso(start), endDate: iso(start + days * DAY_MS), distanceKm: null, cancelled: false,
    subscribed: false, ignored: false, ongoing: false, implausible: false, groupSize: 1, groups: [], venues: [], isLeague: false, gender: 'Open',
    roundDates: [], sources: [{ kind: 'ChessResults', externalId: String(9990001 + i), url: 'https://chess-results.com/' }] };
}
const TOURNAMENT_TOTAL = 120;
/** Turnierliste unter `key`: erfundene Turniere über den echten Einträgen (Ids bleiben echt, damit Verweise gehen). */
const tournaments = key => (real, { url }) => {
  if (!Array.isArray(real?.[key])) throw new StaleFixture(`Feld ${key}: ${kindOf(real?.[key])} statt array`);
  const size = Number(url.searchParams.get('pageSize') ?? TOURNAMENT_TOTAL);
  const from = (Number(url.searchParams.get('page') ?? 1) - 1) * size;
  const rows = real[key].slice(0, Math.max(0, Math.min(size, TOURNAMENT_TOTAL - from))).map((r, i) => overlay(r, tournament(from + i), `${key}[${i}]`));
  return { ...real, [key]: rows, ...(real[key].length && 'total' in real ? { total: TOURNAMENT_TOTAL } : {}) };
};
/** Nur die ungefilterte Ansicht — mit Filter (Ort, Land, Suche …) antwortet der Server selbst. */
const UNFILTERED = /^(\?((from|to|page|pageSize|limit|year|month|bbox)=[^&]*&?)*)?$/;

const fixLastMode = c => c?.lastMode ? { ...c, lastMode: 'sequential' } : c;

/**
 * Festgehaltene Antworten. `path` = RegExp auf den Pfad, `query` (optional) auf die Abfrage, `apply(echt, {url, body, used})`
 * liefert den neuen Körper. Nur nachweislich schwankende Quellen aufnehmen und `why` angeben.
 */
export const RULES = [
  { name: 'puzzle-zufall', method: 'GET', path: /^\/api\/puzzles\/random$/, why: 'zufälliges Puzzle',
    apply: (real, { url, used }) => overlay(real, pickPuzzle(mid(Object.fromEntries(url.searchParams)), used)) },
  { name: 'puzzle-vorrat', method: 'POST', path: /^\/api\/puzzles\/random-batch$/, why: 'zufälliger Puzzle-Vorrat (Endlos)',
    apply: batch(Object.keys(PUZZLES[0])) },
  { name: 'kinder-endlos', method: 'POST', path: /^\/api\/kids\/endless\/batch$/, why: 'zufälliger Puzzle-Vorrat (KidHub)',
    apply: batch(['id', 'fen', 'moves', 'rating']) },
  { name: 'kurs-zufall', method: 'GET', path: /^\/api\/courses\/\d+\/next$/, query: /\bmode=random\b/, why: 'zufällige Kurslinie',
    apply: (real, { url }) => overlay(real, url.searchParams.has('chapterIndex') ? only(COURSE_NEXT, { puzzle: 1, solvedCount: 1 }) : COURSE_NEXT) },
  { name: 'kurs-zuletzt', method: 'GET', path: /^\/api\/courses(\/\d+)?$/,
    why: '„zuletzt gelernt“ und die letzte Reihenfolge (Zufällig/Der Reihe nach) — der Sweep verstellt beides selbst, wenn er die Löser öffnet',
    apply: real => clampDates(Array.isArray(real) ? real.map(fixLastMode) : fixLastMode(real)) },
  { name: 'turnier-liste', method: 'GET', path: /^\/api\/tournament-directory$/, query: UNFILTERED, why: 'der Crawler trägt täglich Turniere nach',
    apply: tournaments('items') },
  { name: 'turnier-karte', method: 'GET', path: /^\/api\/tournament-directory\/map$/, query: UNFILTERED, why: 'wie turnier-liste',
    apply: tournaments('items') },
  { name: 'turnier-monat', method: 'GET', path: /^\/api\/tournament-directory\/calendar$/, query: UNFILTERED, why: 'wie turnier-liste',
    apply: (real, ctx) => {
      const out = tournaments('tournaments')(real, ctx);
      if (!Array.isArray(real.days)) throw new StaleFixture(`Feld days: ${kindOf(real.days)} statt array`);
      const idsOn = date => out.tournaments.filter(t => t.startDate <= date && date <= t.endDate).map(t => t.id);
      return { ...out, days: real.days.map((d, i) => overlay(d, { ids: idsOn(d.date) }, `days[${i}]`)) };
    } },
  { name: 'turnier-eintrag', method: 'GET', path: /^\/api\/tournament-directory\/(?!map$|calendar$)[^/]+$/,
    why: 'der Seed nimmt das nächste Turnier ab heute — jeden Tag ein anderes', apply: real => overlay(real, tournament(0)) },
  { name: 'leseposition', method: 'GET', path: /^\/api\/ebooks\/\d+$/, why: 'der Leser öffnet dort, wo der Sweep zuletzt stehen blieb',
    apply: real => overlay(real, { progress: null }) },
  { name: 'server-zeit', method: 'GET', path: /^\/api\/(admin\/(background-jobs\/pause|engines\/overview|ci\/runs)|league\/(sources|club\/report))$/,
    why: 'Zeitpunkt der Antwort bzw. des letzten Laufs („Stand …“)', apply: real => clampDates(real) },
  { name: 'zusammenfassung-wartezeit', method: 'GET', path: /^\/api\/games\/\d+\/summary$/, why: 'zählt seit dem Auftrag in Sekunden hoch',
    apply: real => typeof real?.runningSeconds === 'number' ? { ...real, runningSeconds: 3600 } : real },
];

/** Regel für eine Anfrage, sonst null. */
export function ruleFor(method, url) {
  const u = url instanceof URL ? url : new URL(url);
  return RULES.find(r => r.method === method && r.path.test(u.pathname) && (!r.query || r.query.test(u.search))) ?? null;
}

/** Neuer Körper (Text) zu einer echten 200-Antwort. Wirft StaleFixture, wenn die Form nicht passt. */
export function applyRule(rule, realText, { url, postData = null, used = new Set() }) {
  let real; let body = null;
  try { real = JSON.parse(realText); } catch { throw new StaleFixture('Antwort ist kein JSON'); }
  try { body = postData ? JSON.parse(postData) : null; } catch { /* ohne Fenster */ }
  return JSON.stringify(rule.apply(real, { url: url instanceof URL ? url : new URL(url), body, used }));
}

/**
 * Läuft im Browser, direkt vor dem Foto: die mitlaufende Lösezeit (`8s`, `0:12`) auf null setzen und dort halten — wie viele
 * Sekunden Laden und Bedienschritte brauchen, hängt an der Last. Nur die Anzeige, die Uhr der App läuft weiter.
 */
export function holdStopwatches(selector = '.psc-timer, .ytp-timer') {
  const zero = el => {
    for (const n of el.childNodes) {
      if (n.nodeType === 3 && /^\s*(\d+s|\d+:\d\d)\s*$/.test(n.data) && n.data.trim() !== '0s') n.data = '0s';
    }
  };
  for (const el of document.querySelectorAll(selector)) {
    zero(el);
    if (el.__sweepHeld) continue;
    el.__sweepHeld = true;
    new MutationObserver(() => zero(el)).observe(el, { childList: true, characterData: true, subtree: true });
  }
}
