// node --test tools/ui-sweep  — Katalog und Zustände passen zusammen, Brett-Koordinaten stimmen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ROUTES, areaOf, routeId, isExpectedConsole, isExpectedFailure } from './routes.mjs';
import { STATES, withStates, squareCenter, writeDecision, stubBody, mockFor, mockBody } from './states.mjs';

test('jeder Zustand hängt an einer Katalog-Route, Ids sind eindeutig', () => {
  const derived = withStates(ROUTES, routeId);
  assert.equal(derived.length, STATES.length);
  const ids = [...ROUTES, ...derived].map(routeId);
  assert.equal(new Set(ids).size, ids.length, 'doppelte Ids');
  for (const d of derived) {
    assert.match(routeId(d), new RegExp(`^${d.stateOf}--${d.state}$`));
    assert.ok(d.steps.length > 0, `${routeId(d)}: keine Schritte`);
  }
});

test('Zustände: nur Rollen, die die Route überhaupt hat', () => {
  for (const d of withStates(ROUTES, routeId)) {
    if (!d.stateAuth) continue;
    if (d.auth === 'anon') assert.deepEqual(d.stateAuth, ['anon'], routeId(d));
    if (d.auth === 'user') assert.ok(!d.stateAuth.includes('anon'), `${routeId(d)}: Route nur angemeldet`);
  }
});

test('Zustände sind von der Falz-Prüfung ausgenommen, außer sie nennen eine Hauptsache', () => {
  for (const d of withStates(ROUTES, routeId)) assert.equal(d.foldExempt, d.main == null);
});

test('nur Dialog- und Trainings-Zustand starten ohne vorbelegte Spielweise', () => {
  const fresh = withStates(ROUTES, routeId).filter(d => d.fresh).map(routeId);
  assert.deepEqual(fresh.sort(), ['rookhub__puzzles-book-matt--auflage-training', 'rookhub__puzzles-puzzleId--spielweise']);
});

test('jeder Zustand prüft, ob er erreicht ist (expect)', () => {
  for (const d of withStates(ROUTES, routeId)) assert.ok(d.expect, `${routeId(d)}: kein expect`);
});

test('unbekannte Route → Fehler mit Namen', () => {
  assert.throws(() => withStates([], routeId), STATES.length ? /unbekannter Route/ : /^$/);
});

test('Feldmitte: Weiß unten und Schwarz unten', () => {
  const box = { x: 100, y: 0, width: 800, height: 800 };
  assert.deepEqual(squareCenter(box, 'a1'), { x: 150, y: 750 });
  assert.deepEqual(squareCenter(box, 'h8'), { x: 850, y: 50 });
  assert.deepEqual(squareCenter(box, 'e2'), { x: 550, y: 650 });
  assert.deepEqual(squareCenter(box, 'a1', true), { x: 850, y: 50 });
  assert.deepEqual(squareCenter(box, 'e2', true), { x: 450, y: 150 });
  assert.throws(() => squareCenter(box, 'i9'), /kein Feld/);
});

test('Schreibschutz in Zuständen: Lese-POSTs und Anmeldung gehen durch, Fehlanmeldung nur einmal, Rest gestellt', () => {
  const state = { steps: [{ wait: 1 }] };
  assert.equal(writeDecision({}, 'POST', '/api/endless/sessions'), 'pass', 'ohne Zustand nie eingreifen');
  assert.equal(writeDecision(state, 'GET', '/api/menu'), 'pass');
  assert.equal(writeDecision(state, 'POST', '/api/puzzles/random-batch'), 'pass');
  assert.equal(writeDecision(state, 'POST', '/api/kids/endless/batch'), 'pass');
  assert.equal(writeDecision(state, 'POST', '/api/auth/refresh'), 'pass');
  assert.equal(writeDecision(state, 'POST', '/api/endless/sessions'), 'stub');
  assert.equal(writeDecision(state, 'PUT', '/api/kids/progress'), 'stub');
  const login = withStates(ROUTES, routeId).find(d => routeId(d) === 'rookhub__login--falsches-kennwort');
  assert.equal(writeDecision(login, 'POST', '/api/auth/login'), 'once');
});

test('gestellte Antwort gibt den gesendeten JSON-Körper zurück (KidHub-Stand), sonst {}', () => {
  assert.equal(stubBody('{"levels":[],"courses":[]}'), '{"levels":[],"courses":[]}');
  assert.equal(stubBody(null), '{}');
  assert.equal(stubBody('kein json'), '{}');
  assert.equal(stubBody('42'), '{}');
});

test('Design-Achse: eink = helles Design + E-Ink-Schalter im Speicher, unbekannte Namen werfen', async () => {
  const { themeSetup, THEMES } = await import('./themes.mjs');
  assert.deepEqual(Object.keys(THEMES), ['dark', 'light', 'eink']);
  assert.equal(themeSetup('eink').appTheme, 'light');
  assert.equal(themeSetup('eink').colorScheme, 'light');
  assert.equal(themeSetup('eink').storage.rookhub_eink, '1');
  assert.equal(themeSetup('dark').storage.rookhub_eink, '0', 'andere Designs schalten den Modus aus');
  assert.throws(() => themeSetup('sepia'), /Unbekanntes Design/);
});

test('UI-Größe: Speicher-Vorbelegung je Stufe, 100 ohne Schlüssel, unbekannte Stufe wirft', async () => {
  const { storageFor } = await import('./themes.mjs');
  assert.deepEqual(storageFor('eink', 200), { rookhub_eink: '1', rookhub_ui_scale: '200' });
  assert.deepEqual(storageFor('dark'), { rookhub_eink: '0' });
  assert.throws(() => storageFor('light', 180), /Unbekannte UI-Größe/);
});

test('erwartete Fehlantworten: nur Methode + Pfad + Status der Route, Zustände erben sie', () => {
  const dir = ROUTES.find(r => routeId(r) === 'turnier__tournaments-calendar-directoryId');
  assert.ok(isExpectedFailure(dir, 'GET /api/tournaments/1410724 → 404'));
  assert.ok(!isExpectedFailure(dir, 'GET /api/tournaments/1410724 → 500'), 'anderer Status bleibt Befund');
  assert.ok(!isExpectedFailure(dir, 'POST /api/tournaments/1410724 → 404'), 'andere Methode bleibt Befund');
  assert.ok(!isExpectedFailure(dir, 'GET /api/tournaments/1410724/rounds → 404'), 'anderer Pfad bleibt Befund');
  const fix = ROUTES.find(r => routeId(r) === 'leaguehub__verein-partie-clubGameId-korrigieren');
  assert.ok(isExpectedFailure(fix, 'GET /api/league/club/games/174/sheet?club=1 → 404'));
  assert.ok(!isExpectedFailure(fix, 'GET /api/league/club/games/174/sheet/photo?club=1 → 404'));
  // Routen ohne Liste: nichts ist erwartet.
  assert.ok(!isExpectedFailure(ROUTES.find(r => routeId(r) === 'rookhub__ebooks'), 'GET /api/tournaments/1 → 404'));
  assert.ok(!isExpectedFailure(undefined, 'GET /api/x → 404'));
  const shared = ROUTES.find(r => routeId(r) === 'rookhub__g-summary-invalid');
  assert.ok(isExpectedFailure(shared, 'GET /api/games/shared/ungueltig/summary?lang=de → 404'), 'Sprache der Zusammenfassung');
  assert.ok(isExpectedFailure(shared, 'GET /api/share-links/target?kind=g&token=BC61 → 404'), 'Link gehört jemand anderem');
  assert.ok(!isExpectedFailure(shared, 'GET /api/share-links/target?kind=g&token=BC61 → 500'));
  const byId = new Map(ROUTES.map(r => [routeId(r), r]));
  const expects = (id, yes, no) => {
    for (const l of yes) assert.ok(isExpectedFailure(byId.get(id), l), `${id}: ${l} erwartet`);
    for (const l of no) assert.ok(!isExpectedFailure(byId.get(id), l), `${id}: ${l} bleibt Befund`);
  };
  expects('rookhub__woodpecker-woodpeckerPlanId-solve', ['GET /api/woodpecker/4/next?lang=de&utcOffsetMinutes=60 → 404', 'GET /api/woodpecker/4/next → 404'],
    ['GET /api/woodpecker/4/next?lang=de&utcOffsetMinutes=60 → 500']);
  expects('rookhub__club-games-clubGameId', ['GET /api/league/club/games/174 → 403', 'GET /api/league/club/games/174/comparisons → 403'],
    ['GET /api/league/club/games/174/comparisons → 500']);
  expects('rookhub__club-games-clubGameId-summary', ['GET /api/league/club/games/174/summary?lang=de → 403', 'GET /api/league/club/games/174 → 403',
    'GET /api/league/club/games/174 — net::ERR_ABORTED', 'GET /api/league/club/games/174/summary?lang=de — net::ERR_ABORTED'],
    ['GET /api/league/club/games/174/evals → 403', 'GET /api/league/club/games/174/summary?lang=de → 500']);
  // Die eigene Partie gehört dem Konto: ein 404 der Zusammenfassung mit Sprache oder ein Abbruch wäre dort ein echter Fehler.
  expects('rookhub__games-gameId-summary', ['GET /api/games/12/summary → 404'], ['GET /api/games/12/summary?lang=de → 404', 'GET /api/games/12 — net::ERR_ABORTED', 'GET /api/games/12/evals → 404']);
  expects('leaguehub__s-invalid', ['GET /api/league/share/ungueltig → 403', 'GET /api/league/share/ungueltig?club=1 → 404'], ['GET /api/league/share/ungueltig → 500']);
  // Zustände erben die Liste; nur wer einen Ausfall stellt (mock mit status ≥ 400), darf sie erweitern.
  for (const d of withStates(ROUTES, routeId)) {
    const base = byId.get(d.stateOf).expectedFailures;
    if (d.mock.some(m => m.status >= 400)) assert.deepEqual(d.expectedFailures.slice(0, base.length), base);
    else assert.equal(d.expectedFailures, base);
  }
  for (const r of ROUTES) for (const re of r.expectedFailures) assert.ok(re instanceof RegExp, `${routeId(r)}: keine RegExp`);
});

test('erwartete Konsolenfehler: nur der Text von epub.js, nur an den EPUB-Zeilen und ihren Zuständen', () => {
  const all = new Map([...ROUTES, ...withStates(ROUTES, routeId)].map(r => [routeId(r), r]));
  const text = 'Permissions policy violation: unload is not allowed in this document.';
  for (const id of ['rookhub__ebooks-partien', 'rookhub__ebooks-partien--baum', 'rookhub__ebooks-uebersetzt', 'rookhub__ebooks-uebersetzt--sprache'])
    assert.ok(isExpectedConsole(all.get(id), text), id);
  assert.ok(!isExpectedConsole(all.get('rookhub__ebooks'), text), 'andere Seite bleibt Befund');
  assert.ok(!isExpectedConsole(all.get('rookhub__ebooks-partien'), 'TypeError: x is not a function'), 'anderer Text bleibt Befund');
  assert.ok(!isExpectedConsole(undefined, text));
  for (const r of ROUTES) for (const re of r.expectedConsole) assert.ok(re instanceof RegExp, `${routeId(r)}: keine RegExp`);
});

test('im Browser gerechnete Endspieltabellen: der Sweep wartet auf das Brett (ready), Zustände erben es', () => {
  const duel = ROUTES.find(r => routeId(r) === 'rookhub__endgames-duel-queen-rook');
  assert.match(duel.ready, /app-puzzle-board/);
  assert.equal(withStates(ROUTES, routeId).find(d => routeId(d) === 'rookhub__endgames-duel-queen-rook--anleitung').ready, duel.ready);
});

test('Bereich: /share-image gehört zu den Partien', () => {
  assert.equal(areaOf(ROUTES.find(r => routeId(r) === 'rookhub__share-image')), 'partien');
});

test('abgebrochene Schwester-Anfrage (forkJoin) nur dort erwartet, wo die Route sie nennt', () => {
  const sum = ROUTES.find(r => routeId(r) === 'rookhub__cg-summary-invalid');
  assert.ok(isExpectedFailure(sum, 'GET /api/league/s-club-game/ungueltig/summary → 404'));
  assert.ok(isExpectedFailure(sum, 'GET /api/league/s-club-game/ungueltig — net::ERR_ABORTED'));
  assert.ok(isExpectedFailure(sum, 'GET /api/league/s-club-game/ungueltig/summary — net::ERR_ABORTED'));
  assert.ok(!isExpectedFailure(sum, 'GET /api/league/s-club-game/ungueltig/evals — net::ERR_ABORTED'), 'andere Anfrage bleibt Befund');
  assert.ok(!isExpectedFailure(sum, 'GET /api/league/s-club-game/ungueltig — net::ERR_FAILED'), 'anderer Fehler bleibt Befund');
  const cg = ROUTES.find(r => routeId(r) === 'rookhub__cg-invalid');
  assert.ok(!isExpectedFailure(cg, 'GET /api/league/s-club-game/ungueltig — net::ERR_ABORTED'), 'ohne forkJoin kein Abbruch erwartet');
});

test('gestellter Ausfall: Repertoire-Liste offline mit Vorrat im Speicher, der Fehler ist erwartet', () => {
  const d = withStates(ROUTES, routeId).find(x => routeId(x) === 'rookhub__repertoires--offline');
  assert.equal(d.mock[0].status, 504);
  assert.ok(isExpectedFailure(d, 'GET /api/repertoires → 504'));
  assert.ok(!isExpectedFailure(ROUTES.find(r => routeId(r) === 'rookhub__repertoires'), 'GET /api/repertoires → 504'), 'die Route selbst nicht');
  assert.equal(Object.keys(d.storage).length, 2);
  for (const [k, v] of Object.entries(d.storage)) assert.equal(k, `rookhub_repertoire_offline_${JSON.parse(v).meta.id}`);
});

test('Rollen-Einschränkung (roles): Admin-Reiter nur für admin, Zustände erben sie', () => {
  const tabs = ROUTES.filter(r => /^\/admin\?tab=/.test(r.url));
  assert.ok(tabs.length >= 10);
  for (const r of tabs) assert.deepEqual(r.roles, ['admin'], routeId(r));
  // Recht prep.view: die übrigen Konten landeten auf dem Dashboard.
  for (const id of ['rookhub__prep', 'rookhub__prep-prepId']) assert.deepEqual(ROUTES.find(r => routeId(r) === id).roles, ['admin'], id);
  for (const r of ROUTES) if (r.roles) assert.ok(r.roles.every(a => r.auth === 'any' || (r.auth === 'user' ? a !== 'anon' : a === r.auth)), routeId(r));
  for (const d of withStates(ROUTES, routeId)) {
    const base = ROUTES.find(r => routeId(r) === d.stateOf);
    assert.equal(d.roles, base.roles);
    if (base.roles && d.stateAuth) assert.ok(d.stateAuth.every(a => base.roles.includes(a)), `${routeId(d)}: Rolle außerhalb der Route`);
  }
});

test('Lese-POSTs gehen zum Server (kein Echo): same-game liefert sonst ein Objekt statt einer Liste', async () => {
  const { writeDecision } = await import('./states.mjs');
  const st = { steps: [{ click: 'x' }] };
  assert.equal(writeDecision(st, 'POST', '/api/game-analyses/same-game'), 'pass');
  assert.equal(writeDecision(st, 'POST', '/api/game-analyses/123/rerun'), 'stub');
});

test('gestellte Lese-Antworten (mock): nur GET, nur der passende Pfad, fest oder geänderte echte Antwort; mit method auch POST', async () => {
  const { mockFor, mockBody } = await import('./states.mjs');
  const derived = withStates(ROUTES, routeId);
  const run = derived.find(d => routeId(d) === 'rookhub__repertoires--update-laeuft');
  const m = mockFor(run, 'GET', '/api/repertoires/reprocess/status');
  assert.ok(m, 'Status-Antwort gestellt');
  assert.deepEqual(JSON.parse(mockBody(m)).running, true);
  assert.equal(mockFor(run, 'POST', '/api/repertoires/reprocess/status'), null, 'nur GET');
  assert.equal(mockFor(run, 'GET', '/api/repertoires'), null, 'anderer Pfad geht zum Server');
  assert.equal(mockFor({ steps: [{ wait: 1 }] }, 'GET', '/api/repertoires/reprocess/status'), null, 'ohne mock nie');
  const deep = derived.find(d => routeId(d) === 'rookhub__games-analyzed--tiefe-analyse');
  assert.equal(JSON.parse(mockBody(mockFor(deep, 'POST', '/api/deep-analysis'))).stockfishDepth, 40, 'sonst zeigte der Dialog „{{target}}“');
  assert.equal(mockFor(deep, 'GET', '/api/deep-analysis'), null, 'nur die genannte Methode');
  // Endspiel-Abgleich: angemeldete Zustände an /endgames-Seiten bekämen sonst ihr Echo ohne `own` (TypeError in mergeAccount).
  const endgames = derived.filter(d => /^\/endgames/.test(d.url) && !(d.stateAuth?.every(a => a === 'anon')));
  assert.ok(endgames.length >= 2);
  for (const id of ['rookhub__endgames-queen--anleitung', 'rookhub__endgames-duel-queen-rook--anleitung']) assert.ok(endgames.some(d => routeId(d) === id), id);
  for (const d of endgames) {
    const sync = mockFor(d, 'PUT', '/api/endgames/progress');
    assert.ok(sync, `${routeId(d)}: ENDGAME_SYNC fehlt`);
    assert.deepEqual(JSON.parse(mockBody(sync)), { own: {}, others: {}, settings: {}, seq: 0, full: false });
    assert.equal(mockFor(d, 'GET', '/api/endgames/progress'), null);
  }
  const league = derived.find(d => routeId(d) === 'leaguehub__start--verteilung-offen');
  const fill = mockFor(league, 'GET', '/api/league/1479344');
  assert.equal(JSON.parse(mockBody(fill, '{"tnr":1}')).standings.rows.length, 4);
  assert.equal(JSON.parse(mockBody(fill, '{"standings":{"rows":[]}}')).standings.rows.length, 0, 'echte Tabelle gewinnt');
  const stale = derived.find(d => routeId(d) === 'rookhub__repertoires--veraltet');
  const pm = mockFor(stale, 'GET', '/api/repertoires');
  assert.deepEqual(JSON.parse(mockBody(pm, '[{"id":1,"needsReimport":false},{"id":2,"needsReimport":false}]')),
    [{ id: 1, needsReimport: true }, { id: 2, needsReimport: false }]);
  // Zustände ohne mock erben eine leere Liste; jeder Eintrag hat einen Pfad und genau eins von body/patch/status.
  for (const d of derived) for (const x of d.mock) {
    assert.ok(x.path instanceof RegExp, routeId(d));
    assert.equal(['body', 'patch', 'status'].filter(k => k in x).length, 1, `${routeId(d)}: genau eins von body, patch, status (Ausfall)`);
    assert.ok(!x.method || 'body' in x, `${routeId(d)}: schreibend nur mit festem body`);
  }
});

test('Selektoren der umgebauten Seiten: jede Klasse und jedes Element steht im Quelltext der Komponente', () => {
  const app = new URL('../../src/frontend/app/', import.meta.url);
  const read = (...files) => files.map(f => readFileSync(new URL(f, app), 'utf8')).join('\n');
  const derived = new Map(withStates(ROUTES, routeId).map(d => [routeId(d), d]));
  const loadError = 'src/app/shared/load-error/load-error.component.ts';
  for (const [id, src] of [
    ['rookhub__l-lineToken--kapitel', read('src/app/features/repertoire/shared-line.component.ts')],
    ['rookhub__profile--laedt-nicht', read('src/app/features/profile/profile.component.ts', loadError)],
    ['rookhub__admin-uploads--einlesen-menue', read('src/app/features/admin/tabs/admin-league-uploads.component.ts')],
    ['rookhub__guess-guessId--beendet', read('src/app/features/guess/guess-board.component.html')],
  ]) {
    const d = derived.get(id);
    for (const sel of [...d.steps.map(s => s.click ?? s.waitFor ?? s.select), d.expect]) {
      const bare = sel.replace(/"[^"]*"/g, '');
      for (const [, cls] of bare.matchAll(/\.([a-z][\w-]*)/g))
        if (!/^(mat-mdc|cdk)-/.test(cls)) assert.match(src, new RegExp(`class="[^"]*(?<![\\w-])${cls}(?![\\w-])`), `${id}: .${cls} in „${sel}“`);
      for (const [, el] of bare.matchAll(/(?:^|[\s(])([a-z][a-z-]*)(?=[\s.:[)]|$)/g))
        assert.ok(new RegExp(`<${el}[\\s>]|selector: '${el}'`).test(src), `${id}: <${el}> in „${sel}“`);
    }
  }
});

test('Turnier unbekannt (404): beide Seiten warten auf den Zweig notFound, die Route kennt ihn als Hauptsache', () => {
  const derived = new Map(withStates(ROUTES, routeId).map(d => [routeId(d), d]));
  for (const [id, file] of [['turnier__tournaments-tournamentId--nicht-gefunden', 'tournament-detail'], ['turnier__t-tournamentId--nicht-gefunden', 'public-tournament']]) {
    const html = readFileSync(new URL(`../../src/frontend/app/src-turnier/app/features/tournaments/${file}.component.html`, import.meta.url), 'utf8');
    const branch = html.match(/@if \(loadFailure === 'notFound'\) \{([\s\S]*?)\} @else/)[1];
    assert.match(branch, /<app-share-unavailable[\s\S]*routerLink="\/tournaments\/calendar"/, file);
    const d = derived.get(id);
    assert.equal(d.steps[0].waitFor, '.detail-container app-share-unavailable', id);
    assert.equal(d.expect, '.detail-container app-share-unavailable a[href="/tournaments/calendar"]', id);
  }
  assert.ok(ROUTES.find(r => routeId(r) === 'turnier__tournaments-tournamentId').main.includes('app-share-unavailable'));
  assert.ok(ROUTES.find(r => routeId(r) === 'rookhub__profile').main.includes('.profile-container app-load-error'));
});

test('Admin-Uploads: das Menü öffnet auch dort, wo Karten statt der Tabelle stehen', () => {
  const d = withStates(ROUTES, routeId).find(x => routeId(x) === 'rookhub__admin-uploads--einlesen-menue');
  assert.match(d.steps[0].click, /:visible/, 'die ausgeblendete Tabelle bleibt im DOM und wäre der erste Treffer');
  assert.doesNotMatch(d.steps[0].click, /\btd\b/, 'die Karten haben keine Zellen');
});

test('Punktepartie beendet: Verlauf mit Schlussstellung gestellt, sonst fehlt das Brett', () => {
  const d = withStates(ROUTES, routeId).find(x => routeId(x) === 'rookhub__guess-guessId--beendet');
  const s = JSON.parse(mockBody(mockFor(d, 'GET', '/api/guess-sessions/7'), '{"id":7,"status":"running","history":[]}'));
  const last = s.history.at(-1);
  assert.match(last.fen, /^([1-8a-zA-Z]+\/){7}[1-8a-zA-Z]+ b /);
  assert.match(last.uci, /^[a-h][1-8][a-h][1-8]$/);
  const review = JSON.parse(mockBody(mockFor(d, 'GET', '/api/guess-sessions/7/review')));
  for (const r of review) assert.equal(s.history[r.ply].san, r.gameSan, `Halbzug ${r.ply}`);
  assert.match(d.expect, /app-chess-board/);
});
