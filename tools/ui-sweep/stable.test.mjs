// node --test tools/ui-sweep  — feste Testdaten: Konserve über echter Antwort, Uhr, Zufall, Browser-Engine.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { STABLE, RULES, StaleFixture, stableBrowser, overlay, clampDates, holdStopwatches, pickPuzzle, ruleFor, applyRule } from './stable.mjs';

const at = p => new URL(p, 'https://example.test');
const puzzle = { id: 1, lichessId: 'x', fen: 'f', moves: 'm', rating: 1500, themes: 't', gameUrl: null, hintsFlagged: false };

test('overlay: Konserve gewinnt, Felder des Servers bleiben, Verschachteltes wird gemischt', () => {
  assert.deepEqual(overlay({ a: 1, neu: 'x', o: { b: 2, c: 3 } }, { a: 9, o: { b: 8 } }), { a: 9, neu: 'x', o: { b: 8, c: 3 } });
  assert.deepEqual(overlay({ a: null }, { a: 'text' }), { a: 'text' }, 'null passt zu jedem Typ');
});

test('overlay: geändertes Antwortformat fällt auf', () => {
  assert.throws(() => overlay({ position: 'f' }, { fen: 'f' }), StaleFixture);
  assert.throws(() => overlay({ moves: ['e2e4'] }, { moves: 'e2e4' }), /Feld moves: array statt string/);
  assert.throws(() => overlay({ puzzle: { fen: 1 } }, { puzzle: { fen: 'f' } }), /puzzle\.fen/);
  assert.throws(() => overlay([], {}), StaleFixture);
});

test('clampDates: nur Zeitstempel nach der Stichzeit, nie reine Daten', () => {
  const now = Date.parse('2026-12-14T08:00:00Z');
  assert.deepEqual(clampDates({ l: [{ a: '2026-12-20T10:00:00.123Z', b: '2026-12-01T10:00:00Z', c: '2026-12-20T00:00:00', d: '2026-12-20', n: 5 }] }, now),
    { l: [{ a: '2026-12-14T08:00:00.000Z', b: '2026-12-01T10:00:00Z', c: '2026-12-20T00:00:00', d: '2026-12-20', n: 5 }] });
});

test('pickPuzzle: nächste Wertung, auf einer Seite nie zweimal dasselbe', () => {
  const used = new Set();
  const a = pickPuzzle(1500, used); const b = pickPuzzle(1500, used);
  assert.notEqual(a.id, b.id);
  assert.ok(Math.abs(a.rating - 1500) < 60 && Math.abs(b.rating - 1500) < 120);
  assert.equal(pickPuzzle(1500).id, a.id);
});

test('Regeln: treffen genau die Zufallsquellen', () => {
  const name = (m, p) => ruleFor(m, at(p))?.name ?? null;
  assert.equal(name('GET', '/api/puzzles/random?minRating=1400&maxRating=1600'), 'puzzle-zufall');
  assert.equal(name('POST', '/api/puzzles/random-batch'), 'puzzle-vorrat');
  assert.equal(name('GET', '/api/courses/38/next?mode=random&lang=de'), 'kurs-zufall');
  assert.equal(name('GET', '/api/courses/38/next?lang=de'), null, 'der Reihe nach ist nicht zufällig');
  assert.equal(name('GET', '/api/puzzles/123'), null);
  assert.equal(name('POST', '/api/puzzles/random'), null);
  for (const r of RULES) assert.ok(r.why, `${r.name}: kein why`);
});

test('applyRule: zwei verschiedene echte Antworten ergeben dasselbe Bild', () => {
  const url = at('/api/puzzles/random?minRating=1400&maxRating=1600');
  const run = p => applyRule(ruleFor('GET', url), JSON.stringify(p), { url, used: new Set() });
  assert.equal(run(puzzle), run({ ...puzzle, id: 2, fen: 'anders', rating: 1401, gameUrl: 'u' }));
  const batchUrl = at('/api/puzzles/random-batch');
  const postData = JSON.stringify({ windows: [{ minRating: 900, maxRating: 1000 }, { minRating: 900, maxRating: 1000 }] });
  const out = JSON.parse(applyRule(ruleFor('POST', batchUrl), JSON.stringify([puzzle, puzzle]), { url: batchUrl, postData, used: new Set() }));
  assert.equal(new Set(out.map(p => p.id)).size, 2);
  assert.deepEqual(JSON.parse(applyRule(ruleFor('POST', batchUrl), '[]', { url: batchUrl, postData })), [], 'leere Antwort bleibt leer');
});

test('applyRule: kaputte Antwort → StaleFixture statt Konserve', () => {
  const url = at('/api/puzzles/random');
  const { fen, ...ohne } = puzzle;
  assert.throws(() => applyRule(ruleFor('GET', url), JSON.stringify(ohne), { url }), /Feld fen fehlt/);
  assert.throws(() => applyRule(ruleFor('GET', url), '<html>', { url }), /kein JSON/);
});

/** stableBrowser in einer eigenen Welt mit nachgestelltem Worker ausführen. */
function browser() {
  const sent = []; const workers = [];
  class FakeWorker {
    constructor(url) { this.url = url; this.l = []; workers.push(this); }
    postMessage(m) { sent.push(m); }
    addEventListener(_, f) { this.l.push(f); }
    terminate() { this.dead = true; }
    emit(data) { const e = { data }; for (const f of this.l) f(e); }
  }
  const window = { Worker: FakeWorker };
  const context = vm.createContext({ window, performance: { now: () => context.ms } });
  context.ms = 1000;
  vm.runInContext(`(${stableBrowser})(${JSON.stringify({ ...STABLE, now: Date.parse(STABLE.now) })})`, context);
  return { context, window, sent, workers, run: code => vm.runInContext(code, context) };
}

test('Browser: Uhr beginnt bei der Stichzeit und läuft, Zufall ist wiederholbar', () => {
  const a = browser(); const b = browser();
  assert.equal(a.window.Date.now(), Date.parse(STABLE.now));
  a.context.ms += 1500;
  assert.equal(new a.window.Date().getTime(), Date.parse(STABLE.now) + 1500);
  assert.equal(new a.window.Date('2020-01-02T00:00:00Z').toISOString(), '2020-01-02T00:00:00.000Z');
  assert.equal(new a.window.Date(2020, 0, 2).getFullYear(), 2020);
  assert.ok(new a.window.Date() instanceof a.window.Date);
  assert.equal(typeof a.window.Date(), 'string');
  const seq = x => x.run('[Math.random(), Math.random(), Math.random()].join()');
  assert.equal(seq(a), seq(b));
});

test('Browser: Stockfish bekommt ein Knotenziel, Zeitangaben kommen aus den Knoten, busy zählt mit', () => {
  const { window, sent, workers } = browser();
  const w = new window.Worker('/assets/stockfish/stockfish-18-lite-single.js');
  const lines = []; w.addEventListener('message', e => lines.push(e.data));
  w.postMessage('uci'); w.postMessage('go depth 12 movetime 500');
  assert.deepEqual(sent, ['uci', `go depth 12 nodes ${STABLE.engineNodes}`]);
  assert.equal(window.__sweepEngineBusy, 1);
  w.postMessage('position startpos');
  assert.deepEqual(sent.slice(2), ['ucinewgame', 'position startpos']);
  workers[0].emit('info depth 5 score cp 20 nodes 1000 nps 77 hashfull 0 time 13 pv e2e4');
  assert.equal(lines[0], `info depth 5 score cp 20 nodes 1000 nps ${STABLE.engineNps} hashfull 0 time 2 pv e2e4`);
  workers[0].emit('bestmove e2e4');
  assert.equal(window.__sweepEngineBusy, 0);
  w.postMessage('go depth 3'); w.terminate();
  assert.equal(window.__sweepEngineBusy, 0, 'beendeter Worker zählt nicht mehr');
  const other = new window.Worker('/assets/maia/maia-worker.js');
  other.postMessage('go depth 3');
  assert.equal(sent.at(-1), 'go depth 3', 'andere Worker unverändert');
});

test('Turnierkalender: erfundene Turniere in echter Form, gefilterte Abfragen bleiben echt', () => {
  const real = (id, name) => ({ id, ...Object.fromEntries(['name', 'federation', 'state', 'location', 'timeControl', 'speed', 'organizer', 'director', 'chiefArbiter',
    'geoSource', 'geoPlaceName', 'kind', 'gender', 'chessResultsId', 'startDate', 'endDate'].map(k => [k, name])),
  ...Object.fromEntries(['rounds', 'playerCount', 'lat', 'lon', 'distanceKm'].map(k => [k, null])), groupSize: 2,
  ...Object.fromEntries(['cancelled', 'subscribed', 'ignored', 'ongoing', 'implausible', 'isLeague'].map(k => [k, false])),
  ...Object.fromEntries(['groups', 'venues', 'ageGroups', 'roundDates', 'sources'].map(k => [k, []])) });
  const url = at('/api/tournament-directory?from=2026-12-14&to=2027-03-14&page=1&pageSize=50');
  const run = (...items) => JSON.parse(applyRule(ruleFor('GET', url), JSON.stringify({ items, total: items.length }), { url }));
  const a = run(real('1', 'A'), real('2', 'B')); const b = run(real('1', 'C'), real('2', 'D'));
  assert.deepEqual(a, b);
  assert.deepEqual(a.items.map(t => t.id), ['1', '2']);
  assert.equal(a.items[0].startDate, STABLE.now.slice(0, 10));
  assert.equal(run().total, 0, 'leere Liste bleibt leer');
  const name = p => ruleFor('GET', at(p))?.name ?? null;
  assert.equal(name('/api/tournament-directory?from=2026-12-14&federation=AUT'), null);
  assert.equal(name('/api/tournament-directory/calendar?year=2026&month=12'), 'turnier-monat');
  const month = at('/api/tournament-directory/calendar?year=2026&month=12');
  const cal = JSON.parse(applyRule(ruleFor('GET', month), JSON.stringify({ tournaments: [real('1', 'A'), real('2', 'B')], truncated: false,
    days: [{ date: '2026-12-13', ids: ['1'] }, { date: '2026-12-14', ids: [] }, { date: '2026-12-15', ids: ['2'] }] }), { url: month }));
  assert.deepEqual(cal.days.map(d => d.ids), [[], ['1', '2'], ['1']], 'Tage passen zu den erfundenen Terminen');
  assert.equal(name('/api/tournament-directory/1444509'), 'turnier-eintrag');
});

test('eigene Spuren: zuletzt gelernt, letzte Reihenfolge, Wartezeit der Zusammenfassung', () => {
  const run = (p, real) => JSON.parse(applyRule(ruleFor('GET', at(p)), JSON.stringify(real), { url: at(p) }));
  assert.deepEqual(run('/api/courses', [{ id: 1, lastMode: 'random', lastActivityAt: '2099-01-01T10:00:00Z' }, { id: 2, lastMode: null }]),
    [{ id: 1, lastMode: 'sequential', lastActivityAt: new Date(STABLE.now).toISOString() }, { id: 2, lastMode: null }]);
  assert.equal(run('/api/games/18/summary', { runningSeconds: 1197189 }).runningSeconds, 3600);
  assert.equal(run('/api/games/18/summary', { runningSeconds: null }).runningSeconds, null);
});

test('holdStopwatches: Lösezeit auf 0s, auch nach dem nächsten Tick; anderes bleibt stehen', () => {
  let tick;
  const node = data => ({ nodeType: 3, data });
  const el = { childNodes: [{ nodeType: 1 }, node(' 11s '), node('Zug 3')] };
  globalThis.document = { querySelectorAll: sel => { assert.match(sel, /\.psc-timer, \.ytp-timer/); return [el]; } };
  globalThis.MutationObserver = class { constructor(f) { tick = f; } observe() {} };
  try {
    holdStopwatches();
    assert.deepEqual(el.childNodes.slice(1).map(n => n.data), ['0s', 'Zug 3']);
    el.childNodes[1].data = ' 1:05 '; tick();
    assert.equal(el.childNodes[1].data, '0s');
  } finally { delete globalThis.document; delete globalThis.MutationObserver; }
});
