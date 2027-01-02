// Routen-Katalog aller fünf Oberflächen.
//
// Jede Zeile: { app, url, auth, label?, main?, foldExempt? }
//   url  — Pfad; {name} wird durch einen Parameter aus seed.mjs ersetzt. Fehlt der Parameter, wird die Route
//          übersprungen und im Bericht als „nicht auflösbar" vermerkt (statt eine 404 zu fotografieren).
//   auth — 'any'  = abgemeldet UND angemeldet rendern
//          'user' = nur angemeldet (abgemeldet landet man ohnehin auf der Anmeldung)
//          'anon' = nur abgemeldet (Anmeldemasken schicken Angemeldete weg)
//
// Neue Route in einer App → hier eintragen. Prüfung: `node sweep.mjs --list` zeigt den Katalog samt
// aufgelösten Adressen, ohne einen Browser zu starten.

export const APPS = {
  rookhub: { host: 'rookhub' },
  turnier: { host: 'turnier' },
  kidhub: { host: 'kidhub' },
  leaguehub: { host: 'leaguehub' },
  clubhub: { host: 'clubhub' },
};

// Viertes Feld: { label?, main?, foldExempt? } (ein bloßer Text gilt als label).
//   main       — CSS-Selektor der HAUPTSACHE (DESIGN.md 4.6, Regel 1) oder Liste; der erste mit sichtbarem Treffer gilt.
//                Listen: der erste Eintrag (querySelector liefert den ersten); dahinter Rückfälle für Leer-, Fehler-
//                und Sperrzustand, damit in jedem Zustand etwas trifft. null = bewusst keine Hauptsache.
//                Trifft keiner → Hinweis „Hauptsache nicht gefunden" (Katalog nachziehen, kein Fehler der Seite).
//   foldExempt — Ausnahme von der Falz-Prüfung (Vollbild-Brett, Dialog, Druckansicht); gemessen + fotografiert wird trotzdem.
//   expectedFailures — Fehlantworten der API, die die Seite ABSICHTLICH bekommt (eine Rückfrage „gibt es das schon?",
//                die mit 404 „nein" sagt). Liste von RegExps auf die Berichtszeile `METHODE /pfad?abfrage → STATUS`
//                (wie in `failedRequests`); Treffer zählen nicht als Befund, sie stehen unter `expectedFailed`. Eng
//                fassen (Methode, Pfad UND Status) und im Kommentar sagen, wo im Frontend die Absicht steht.
//                Zustände (states.mjs) erben die Liste ihrer Route. Gilt auch für abgebrochene Anfragen (Zeile
//                `METHODE /pfad — net::ERR_ABORTED`): bricht die Seite nach einer erwarteten Fehlantwort eine zweite,
//                parallele Anfrage ab (forkJoin), steht das abgebrochene Gegenstück ebenfalls hier — eng gefasst.
//   expectedConsole — Konsolenfehler, die eine fremde Bibliothek auf dieser Seite immer auslöst und die für Nutzer folgenlos
//                sind. Liste von RegExps auf den ganzen Text (^…$); nur je Route, nie global — derselbe Text bleibt anderswo
//                ein Befund. Ursache im Kommentar nennen. Zustände erben die Liste.
//   roles      — nur diese Rollen (z. B. ['admin'] für die Admin-Reiter, die ein normales Konto nie sieht); ohne Angabe
//                alle, die `auth` zulässt. Zustände erben die Einschränkung.
//   ready      — Selektor, auf den nach der Netzruhe noch höchstens 15 s gewartet wird (Seiten, deren Inhalt über einen
//                offenen Strom kommt — Server-Sent Events zählen nicht als laufende Anfrage — oder im Browser gerechnet
//                wird, ganz ohne Anfrage). Zustände erben ihn.
const r = (app, url, auth = 'any', o = {}) => {
  const { label, main = null, foldExempt = false, expectedFailures = [], expectedConsole = [], roles = null, ready = null } = typeof o === 'string' ? { label: o } : o;
  return { app, url, auth, label, main, foldExempt, expectedFailures, expectedConsole, roles, ready };
};

/** Angemeldete: „gehört der Teilen-Link mir?“ (core/share-redirect.guard.ts) — 404 heißt nein, die Seite öffnet den Link wie für Gäste. */
const SHARE_TARGET = /^GET \/api\/share-links\/target\?kind=\w+&token=[\w-]+(&id=\d+)? (→ 404|— net::ERR_ABORTED)$/;

/** Ist diese Fehlantwort (Zeile wie in `failedRequests`, „GET /api/x/1 → 404“ bzw. „GET /api/x/1 — net::ERR_ABORTED“) für die Route erwartet? */
export function isExpectedFailure(route, line) {
  return (!!route && SHARE_TARGET.test(line)) || (route?.expectedFailures ?? []).some(re => re.test(line));
}

/** Ist dieser Konsolenfehler für die Route erwartet (`expectedConsole`)? */
export const isExpectedConsole = (route, text) => (route?.expectedConsole ?? []).some(re => re.test(text));

// Wiederkehrende Hauptsachen.
const PUZZLE_BOARD = ['.board-section app-puzzle-board', '.puzzle-page app-puzzle-board', '.revenge-done-card'];
// Partie-Ansicht (/games/:id, /club-games/:id, /g/:token, /r/:token): Brett, sonst „nicht gefunden"-Karte bzw. Ladekreis.
const MASTER_GAME = ['.master-game-page .head-card', '.master-game-page .empty-state', '.master-game-page .load-card', '.master-game-page .center'];
const GAME_BOARD = ['.shared-page .board-wrap app-chess-board', '.shared-page mat-card.empty-state', '.shared-page .center'];
// Anmeldung/Registrierung/Kennwort und Rechtstexte sind in allen fünf Oberflächen dieselben Komponenten
// (src/app/features/auth, …/legal, in den anderen Apps über @rh/*).
// epub.js fragt beim Öffnen eines EPUB als Ordner immer die Apple-Anzeigeoptionen ab; fast kein Buch hat die Datei (404 =
// „gibt es nicht“, epub.js fängt das ab). Gilt für Original und Übersetzung.
const EPUB_PROBE_404 = /^GET \/api\/ebooks\/\d+\/(translations\/[a-z]+\/)?epub\/…\/META-INF\/com\.apple\.ibooks\.display-options\.xml → 404$/;
// epub.js 0.3.93 meldet zum Aufräumen einen `unload`-Zuhörer an (managers/default und continuous), Chromium sperrt das Ereignis.
const EPUB_UNLOAD = /^Permissions policy violation: unload is not allowed in this document\.$/;
const AUTH_FORM = ['form.auth-form', '.auth-container p.auth-info', '.auth-container'];
// Reine Textseiten: Hauptsache = erster Inhaltsblock der Karte (Stand-Zeile, Überschrift „Kontakt" bzw. erster Absatz).
const LEGAL = ['.legal-container mat-card-content > :first-child', '.legal-container h1', '.legal-container mat-card'];
const LH_SCAN = ['.scan-board cg-board', '.scan-board app-chess-board', 'section.club-intro', 'section.gate'];
const LH_UPLOAD = ['section.panel', '.seg.club-kind', 'section.gate'];
const LH_FIXTURE = ['lh-fixture article.fixture', 'lh-fixture .empty', 'section.gate', 'section.empty', 'section.cta'];
const KID_PUZZLE = ['kid-puzzle cg-board', 'kid-puzzle app-puzzle-board', 'p.info', 'kid-error'];
const KID_STARS = ['kid-stars-play cg-board', 'app-puzzle-board', 'p.info'];
const SUMMARY = ['.summary-page .summary-card', '.summary-page .load-card', '.summary-page .empty-state', '.summary-page .center'];
// Ungültiger Teilen-Link der Zusammenfassung: der „gibt es nicht“-Zustand OHNE Wiederholen (UI-Sweep 10.11.2026) — nicht
// die Lade-Fehlerkarte; steht dort „Wiederholen“, ist die Seite rückfällig.
const SUMMARY_INVALID = ['.summary-page app-share-unavailable'];
// Admin-Reiter (`/admin?tab=<key>`, Schlüssel aus admin-tabs.ts): Hauptsache = erstes Kind der Reiter-Komponente.
const ADMIN_TAB = comp => [`.admin-container app-${comp} > *`, `.admin-container app-${comp}`, '.admin-container mat-tab-group'];
const ADMIN_TABS = { books: 'admin-books-tab', daily: 'admin-daily-puzzle', puzzles: 'admin-puzzle-tags', groups: 'admin-groups-tab',
  menu: 'admin-menu-visibility', messages: 'admin-messages', courseDl: 'admin-chessable-download', ci: 'admin-github-actions',
  roles: 'admin-roles', uploads: 'admin-league-uploads', jobs: 'admin-background-jobs', engines: 'admin-engines',
  diagrams: 'admin-diagram-reports', repcheck: 'admin-repcheck-funnel' };
// Reiter der Trainingsziele (`?tab=`, TABS in training-goals.component.ts): der Inhalt des AKTIVEN Reiters.
const TG_TAB = ['.tg-tabs .mat-mdc-tab-body-active .tab-body > *', '.tg-container app-load-error', '.tg-container app-loading-spinner'];
// Live-Bretter der Turnierseite: das Raster, sonst Hinweis (nicht verknüpft / Ansicht weg), Fehler, „keine Partien“.
const LIVE_BOARDS = ['.board-grid app-live-board-card', 'section.live-hint', 'app-share-unavailable', 'app-load-error', 'p.muted'];
// Fertig, sobald der erste Schnappschuss des Stroms gezeichnet ist (oder ein Hinweis/Fehler steht).
const LIVE_READY = ':is(.board-grid app-live-board-card, section.live-hint, app-share-unavailable, app-load-error, .live-page p.muted)';
const COURSE_BROWSE = ['app-line-view app-chess-board', 'app-course-browse .empty-state', 'app-course-browse app-loading-spinner'];

export const ROUTES = [
  // ---------------------------------------------------------------- RookHub
  // Start: angemeldet → /dashboard, abgemeldet die öffentliche Startseite (1.095.0; seit 1.096.0 / englisch, /de deutsch)
  // — Selektoren für beide. Dazu die öffentlichen Detailseiten der Funktionen (je Sprache eine als Stichprobe).
  r('rookhub', '/', 'any', { label: 'start', main: ['.dashboard-grid > mat-card', '.rh-landing-hero h1'] }),
  r('rookhub', '/de', 'anon', { label: 'start-de', main: '.rh-landing-hero h1' }),
  r('rookhub', '/features/woodpecker', 'any', { label: 'feature-woodpecker', main: '.rh-feature h1' }),
  r('rookhub', '/de/features/endless-puzzles', 'any', { label: 'feature-de-endless', main: '.rh-feature h1' }),
  r('rookhub', '/login', 'anon', { main: AUTH_FORM, expectedFailures: [/^POST \/api\/auth\/login → 401$/] }),
  // So landet ein Gast auf der Maske, wenn er eine Seite mit Konto öffnet (authGuard): Hinweis „… um fortzufahren“ samt Bereich.
  r('rookhub', '/login?authRequired=1&returnUrl=%2Fcourses', 'anon', { label: 'login-anmeldung-noetig', main: AUTH_FORM }),
  r('rookhub', '/register', 'anon', { main: AUTH_FORM }),
  r('rookhub', '/forgot-password', 'anon', { main: AUTH_FORM }),
  r('rookhub', '/reset-password?token=ui-sweep', 'anon', { main: AUTH_FORM }),
  r('rookhub', '/dashboard', 'user', { main: ['.dashboard-grid > mat-card', '.dashboard-grid'] }),
  r('rookhub', '/profile', 'user', { main: ['app-theme-card .theme-section', '.profile-form', '.profile-container app-load-error', '.profile-container mat-card'] }),
  // „Konto löschen …“ aus den Rechtsseiten (UX-023): `?section=delete` klappt die Karte auf und scrollt zu ihr — ein Sprungziel
  // weit unten, die Falz-Messung (Seite oben) passt nicht: Ausnahme.
  r('rookhub', '/profile?section=delete', 'user', { label: 'profile-konto-loeschen', main: ['app-delete-account-card mat-card', 'app-delete-account-card'], foldExempt: true }),
  r('rookhub', '/friends', 'user', { main: ['.friends-tabs mat-list-item', '.friends-tabs .empty-state'] }),
  // Dritter Reiter „Herausforderungen“ über den Glocken-Link `?tab=challenges` (der zweite, Anfragen: Zustand `anfragen`).
  r('rookhub', '/friends?tab=challenges', 'user', { label: 'friends-challenges', main: ['.friends-tabs .mat-mdc-tab-body-active mat-list-item', '.friends-tabs .mat-mdc-tab-body-active .empty-state', '.friends-tabs'] }),
  r('rookhub', '/friends/{friendId}/stats', 'user', { main: ['.compare-card .compare-table tbody tr', '.compare-card'] }),
  r('rookhub', '/friends/{friendId}/revenge', 'user', { main: ['.rev-item', '.rev-container .empty-state'] }),
  r('rookhub', '/repertoires', 'user', { main: ['.repertoire-section .rep-card', '.repertoire-container .empty-state'] }),
  r('rookhub', '/repertoires/tree', 'user', { label: 'repertoires-merged-tree', main: ['.merged-tree .viewer app-chess-board', '.merged-tree .empty-state'] }),
  r('rookhub', '/repertoires/tree/train', 'user', { main: ['.merged-train .play app-chess-board', '.merged-train .summary'] }),
  r('rookhub', '/repertoires/holes', 'user', { main: ['.merged-holes .settings'] }),
  r('rookhub', '/repertoires/check', 'user', { main: ['.game-check .settings'] }),
  // „Diese Stellen wiederholen“: ohne Prüfergebnis im Speicher führt die Seite zurück zur Prüfung.
  r('rookhub', '/repertoires/check/train', 'user', { main: ['.merged-train .play app-chess-board', '.merged-train .summary', '.game-check .settings'] }),
  r('rookhub', '/repertoires/{repertoireId}', 'user', { main: ['.viewer-layout .line-item', '.edit-panel app-repertoire-edit', '.detail-header .train-btn'] }),
  r('rookhub', '/repertoires/{repertoireId}/train', 'user', { main: ['.play app-puzzle-board', 'mat-card.msg'] }),
  r('rookhub', '/repertoires/{repertoireId}/plans', 'user', { main: ['.plans app-plan-piece-view app-chess-board', '.plans .empty-state'] }),
  r('rookhub', '/repertoires/{repertoireId}/flashcards', 'user', { main: ['.fc-study-card', '.fc-sheet .fc-card', '.fc-center'] }),
  r('rookhub', '/repertoires/{repertoireId}/decisions', 'user', { main: ['app-repertoire-decisions .header', 'app-repertoire-decisions'] }),
  // Repertoire in allen Ansichten: Baum, Lochfinder, Bearbeiten, Lernmodus — dazu je ein Schwarz- und ein Endspiel-Repertoire.
  r('rookhub', '/repertoires/tree?only={repertoireId}', 'user', { label: 'repertoires-tree', main: ['.merged-tree .viewer app-chess-board', '.merged-tree .empty-state'] }),
  r('rookhub', '/repertoires/{repertoireId}?mode=holes', 'user', { label: 'repertoires-holes', main: ['.viewer-layout app-repertoire-holes', '.viewer-layout app-chess-board'] }),
  r('rookhub', '/repertoires/{repertoireId}?mode=edit', 'user', { label: 'repertoires-edit', main: ['.edit-panel app-repertoire-edit', '.detail-header .train-btn'] }),
  r('rookhub', '/repertoires/{repertoireId}/train?mode=learn', 'user', { label: 'repertoires-train-learn', main: ['.play app-puzzle-board', 'mat-card.msg'] }),
  r('rookhub', '/repertoires/{repertoireBlackId}', 'user', { label: 'repertoires-black', main: ['.viewer-layout .line-item', '.detail-header .train-btn'] }),
  r('rookhub', '/repertoires/{repertoireBlackId}/train', 'user', { label: 'repertoires-black-train', main: ['.play app-puzzle-board', 'mat-card.msg'] }),
  r('rookhub', '/repertoires/{repertoireEndgameId}', 'user', { label: 'repertoires-endgame', main: ['.viewer-layout .line-item', '.detail-header .train-btn'] }),
  r('rookhub', '/repertoires/{repertoireEndgameId}/train', 'user', { label: 'repertoires-endgame-train', main: ['.play app-puzzle-board', 'mat-card.msg'] }),
  // Pläne: die drei übrigen Ansichten (die nackte Route zeigt „Figur anklicken“) und ein Schwarz-Repertoire (Bretter gedreht).
  r('rookhub', '/repertoires/{repertoireId}/plans?view=rules', 'user', { label: 'repertoires-plans-regeln', main: ['.plans app-plan-rules-view', '.plans .empty-state'] }),
  r('rookhub', '/repertoires/{repertoireId}/plans?view=setups', 'user', { label: 'repertoires-plans-aufbau', main: ['.plans app-plan-setups-view', '.plans .empty-state'] }),
  r('rookhub', '/repertoires/{repertoireId}/plans?view=compare', 'user', { label: 'repertoires-plans-vergleich', main: ['.plans app-plan-compare-view', '.plans .empty-state'] }),
  r('rookhub', '/repertoires/{repertoireBlackId}/plans', 'user', { label: 'repertoires-black-plans', main: ['.plans app-plan-piece-view app-chess-board', '.plans .empty-state'] }),
  // Gesamtbaum in einer Stellung statt am Anfang: Zugpfad, Kommentare, „Linien dieser Stellung“, „Ab hier trainieren“.
  r('rookhub', '/repertoires/tree?color=w&moves=e4,e5', 'user', { label: 'repertoires-merged-tree-stellung', main: ['.merged-tree .viewer app-chess-board', '.merged-tree .empty-state'] }),
  r('rookhub', '/repertoires/tree?color=b&moves=e4,c6', 'user', { label: 'repertoires-merged-tree-schwarz', main: ['.merged-tree .viewer app-chess-board', '.merged-tree .empty-state'] }),
  // „Stellungen üben“ ab einer Stellung; „Linien wiederholen“ ab derselben Stellung (Filterzeile im Trainer).
  r('rookhub', '/repertoires/tree/train?color=w&moves=e4,e5', 'user', { label: 'repertoires-tree-train-stellung', main: ['.merged-train .play app-chess-board', '.merged-train .summary'] }),
  r('rookhub', '/repertoires/{repertoireId}/train?position=rnbqkbnr%2Fpppp1ppp%2F8%2F4p3%2F4P3%2F8%2FPPPP1PPP%2FRNBQKBNR%20w%20KQkq%20-%200%202&color=w&moves=e4,e5', 'user', { label: 'repertoires-train-stellung', main: ['.play app-puzzle-board', 'mat-card.msg'] }),
  // Nur markierte Karteikarten: ohne Markierung der Leerzustand mit dem Weg zur Linienliste.
  r('rookhub', '/repertoires/{repertoireId}/flashcards?marked=1', 'user', { label: 'repertoires-flashcards-marked', main: ['.fc-page .empty-state', '.fc-study-card'] }),
  r('rookhub', '/l/{lineToken}', 'any', { main: ['.viewer app-chess-board', '.shared-page .empty-state'] }),
  r('rookhub', '/year-review', 'user', { main: ['app-slide-deck svg', 'app-slide-show .empty'] }),
  r('rookhub', '/year-review/2026', 'user', { label: 'year-review-jahr', main: ['app-slide-deck svg', 'app-slide-show .empty'] }),
  r('rookhub', '/year/ungueltig', 'any', { label: 'year-invalid', main: ['app-share-unavailable'], expectedFailures: [/^GET \/api\/year-review\/shared\/ungueltig → 404$/] }),
  r('rookhub', '/l/ungueltig', 'any', { label: 'l-invalid', main: ['.shared-page .empty-state', '.viewer app-chess-board'], expectedFailures: [/^GET \/api\/[\w/-]*\/ungueltig → 404$/] }),
  r('rookhub', '/puzzles', 'any', { main: PUZZLE_BOARD }),
  r('rookhub', '/puzzles/{puzzleId}', 'any', { main: PUZZLE_BOARD }),
  r('rookhub', '/puzzles/endless', 'any', { main: ['.play-screen app-puzzle-board', '.config-card .start-btn-top', '.config-screen'] }),
  r('rookhub', '/puzzles/endless/history', 'user', { main: ['.history-table tr.mat-mdc-row', '.mobile-only .session-card', '.history-container .empty-state'] }),
  r('rookhub', '/puzzles/book/{bookPuzzleId}', 'any', { main: PUZZLE_BOARD }),
  // Feste Buchaufgabe für die Abweich-Zustände (states.mjs, 1.056.0/1.056.1): „Mate in 2“ #30970 auf Dev, wiedergefunden über
  // die FEN (seed.mjs `bookPuzzleMateId`) — dort gibt es nach 1.Se1 Sxd2 fünf weitere Mattzüge, und ein Abweichen im ersten Zug
  // lässt Weiß klar auf Gewinn.
  r('rookhub', '/puzzles/book/{bookPuzzleMateId}', 'any', { label: 'puzzles-book-matt', main: PUZZLE_BOARD }),
  r('rookhub', '/puzzles/daily/{today}', 'any', { main: PUZZLE_BOARD }),
  r('rookhub', '/favorites', 'user', { main: ['.list mat-card.fav', '.fav-page mat-card.empty-state', '.fav-page app-load-error'] }),
  r('rookhub', '/worksheets', 'user', { main: ['.wl-list .wl-sheet', '.wl-empty', '.wl-clip'] }),
  r('rookhub', '/worksheets/{worksheetId}', 'user', { main: ['.wd-list .wd-item', '.wd-empty', '.wd-page .wd-hint'] }),
  // Druckansicht des Aufgabenblatts: fürs Papier gebaut — Ausnahme (DESIGN.md 4.6).
  r('rookhub', '/worksheets/{worksheetId}/print', 'user', { main: ['.ws-sheet .ws-task', '.ws-sheet', '.ws-empty'], foldExempt: true }),
  // Seit 0.778.0 auch ohne Anmeldung (für alle freigegebene Bücher + eigene Uploads).
  r('rookhub', '/ebooks', 'any', { main: ['.eb-grid .eb-card', '.eb-empty', '.eb-page app-load-error'] }),
  // Merksätze (0.917.0): kuratierte Liste, offen für alle; Buchlinks nur bei Zugriff.
  r('rookhub', '/maxims', 'any', { main: ['.maxims-page mat-expansion-panel', '.maxims-page .center'] }),
  // Leser: Werkzeugleiste + Seiten in der Resthöhe — Sonderlayout wie das Brett (DESIGN.md 4.5).
  // Beide Leser-Routen für alle Rollen: seed.mjs gibt die Bücher für „Everyone" frei (abgemeldet sieht man genau diese).
  r('rookhub', '/ebooks/{ebookId}', 'any', { main: ['.rd-viewer', '.rd-download', '.rd-page app-load-error'], foldExempt: true }),
  // Leser mit erkannten Diagrammen: Buch links, Brett rechts (0.766.0 ff.) — ein Buch, das das Konto sehen darf.
  r('rookhub', '/ebooks/{ebookDiagramId}', 'any', { label: 'ebooks-diagramme', main: ['.rd-panel app-chess-board', '.rd-viewer', '.rd-page app-load-error'], foldExempt: true }),
  // Leser mit fertiger Übersetzung (0.876.0): Knopf „Original / Englisch“ in der Werkzeugleiste (seed.mjs ebookTranslatedId).
  r('rookhub', '/ebooks/{ebookTranslatedId}', 'any', { label: 'ebooks-uebersetzt', main: ['.rd-viewer', '.rd-page app-load-error'], foldExempt: true, expectedFailures: [EPUB_PROBE_404], expectedConsole: [EPUB_UNLOAD] }),
  // Partiensammlung: Brett-Modus „Partie“ als Startmodus (0.831.0) und kompakte Zugtabellen im EPUB (0.875.0) — wie Prod #2250.
  r('rookhub', '/ebooks/{ebookGamesId}', 'any', { label: 'ebooks-partien', main: ['.rd-panel app-chess-board', '.rd-viewer', '.rd-page app-load-error'], foldExempt: true, expectedFailures: [EPUB_PROBE_404], expectedConsole: [EPUB_UNLOAD] }),
  // Buch gelöscht oder nicht freigegeben: Klartext und Weg zurück statt „Laden fehlgeschlagen“.
  r('rookhub', '/ebooks/999999999', 'any', { label: 'ebooks-gibt-es-nicht', main: ['.rd-page .rd-missing'], expectedFailures: [/^GET \/api\/ebooks\/999999999 → 404$/] }),
  // Bibliothek mit Suche ohne Treffer: Leerzustand mit „Filter zurücksetzen“.
  r('rookhub', '/ebooks?q=zzz-ui-sweep-kein-treffer', 'any', { label: 'ebooks-ohne-treffer', main: ['.eb-empty .eb-reset', '.eb-empty'] }),
  // RCT-Anmeldung ohne gültige Parameter: Hinweis statt Bestätigung.
  r('rookhub', '/connect/rct', 'user', { label: 'connect-rct-ungueltig', main: ['.connect-page .notice'] }),
  // Besucherkarte mit gesetzten Admin-Filtern (Handy: Chips neben „Filter“, ab 600 px offene Filterleiste).
  r('rookhub', '/visitors?days=30&surface=leaguehub', 'user', { label: 'visitors-gefiltert', roles: ['admin'], main: ['.vo-page .vo-map svg', '.vo-page .vo-empty', '.vo-page app-load-error'] }),
  r('rookhub', '/weekly', 'user', { main: ['.wp-list .wp-card', '.weekly-container .empty-state', '.upload-card'] }),
  r('rookhub', '/weekly/{weeklyId}', 'user', { main: PUZZLE_BOARD }),
  r('rookhub', '/master-games', 'any', { main: ['.mg-page .game', '.mg-page .empty-state', '.mg-page app-load-error'] }),
  r('rookhub', '/master-games?player=Carlsen&result=white', 'any', { label: 'master-games-filtered', main: ['.mg-page .game', '.mg-page .empty-state'] }),
  r('rookhub', '/guess', 'any', { main: ['.game-row', '.lists .start-card', '.gl-container .start-card'] }),
  r('rookhub', '/endgames', 'any', { main: ['app-endgames .theme'] }),
  r('rookhub', '/endgames/queen', 'any', { main: ['app-endgame-play .board-section app-puzzle-board'] }),
  // Die Tabelle entsteht im Web Worker, keine Netzanfrage (endgame-tables.service.ts) — ohne `ready` stand oft noch der Ladekreis im Bild.
  r('rookhub', '/endgames/duel/queen-rook', 'any', { main: ['app-endgame-duel .board-section app-puzzle-board'],
    ready: ':is(app-endgame-duel .board-section app-puzzle-board, app-endgame-duel app-load-error)' }),
  // Läufer + Springer: als einziges Thema Etappen (Ecke / W-Manöver / frei) und „Tipp" statt „Schwer"; längere Rechenzeit beim Öffnen.
  r('rookhub', '/endgames/bishop-knight', 'any', { main: ['app-endgame-play .board-section app-puzzle-board'], ready: ':is(app-endgame-play .board-section app-puzzle-board, app-endgame-play app-load-error)' }),
  // Turm + Springer gegen Turm: Endspiel-Datenbank statt Browser-Tabelle, dazu „Trotzdem gewinnen" mit Stärkewahl und Maia-Schalter.
  r('rookhub', '/endgames/duel/rook-knight', 'any', { main: ['app-endgame-duel .board-section app-puzzle-board'] }),
  r('rookhub', '/guess/{guessId}', 'any', { main: ['.board-col app-chess-board', '.gb-container mat-card'] }),
  r('rookhub', '/analysis', 'any', { main: ['.board-wrap app-analysis-board', '.board-section app-position-setup.editor-full'] }),
  // „Analysieren“ an einem Live-Brett der Turnierseite (1.026.0): PGN der Live-Partie samt Zügen, Kopf und Uhren.
  r('rookhub', '/analysis?live={liveGameKey}', 'any', { label: 'analysis-live', main: ['.board-wrap app-analysis-board'],
    // „Ohne Engine analysieren“: noch kein eigener Zugbaum zu dieser Partie = 404 (line-study-session.ts fängt es ab).
    expectedFailures: [/^GET \/api\/line-studies\?key=[^ ]+ → 404$/] }),
  // „Ohne Engine analysieren“ (0.855.0/0.895.0): eigene Linien, keine Bewertung — so öffnet `?blind=1` von jeder Partieseite.
  r('rookhub', '/analysis?blind=1&moves=e2e4,e7e5,g1f3,b8c6,f1b5', 'any', { label: 'analysis-ohne-engine', main: ['.board-wrap app-analysis-board', '.board-section app-position-setup.editor-full'] }),
  // „Gemeinsam analysieren“ (1.079.0): Raum über den Link (auch ohne Konto); ungültig → „gibt es nicht (mehr)“-Karte.
  r('rookhub', '/analysis/room/{analysisRoomToken}', 'any', { label: 'analysis-room', main: ['.board-wrap app-analysis-board', '.gone-card'] }),
  // Endspiel-Datenbank unter der Engine (höchstens 7 Steine): Urteil und Zugliste; Antwort kommt über den Server von Lichess.
  r('rookhub', '/analysis?fen=8/8/8/4k3/8/8/4P3/4K3%20w%20-%20-%200%201', 'any', { label: 'analysis-endspiel', main: ['.board-wrap app-analysis-board'] }),
  // Ganze Partie über die Adresse geladen: Kopfzeile mit Spielern, Zugliste mit Nebenvariante; angemeldet als Linien-Baum.
  r('rookhub', '/analysis?pgn=%5BWhite%20%22Testdorf%22%5D%0A%5BBlack%20%22Musterstadt%22%5D%0A%0A1.%20e4%20(1.%20d4%20d5)%20e5%202.%20Nf3%20Nc6%20*', 'any', { label: 'analysis-partie', main: ['.board-wrap app-analysis-board'],
    // angemeldet: noch kein eigener Zugbaum zu dieser Partie = 404 (wie analysis-live)
    // 409: zwei gleichzeitige Aufnahmen desselben Kontos legen denselben Zugbaum an, die zweite verliert (gewollt)
    expectedFailures: [/^GET \/api\/line-studies\?key=[^ ]+ → 404$/, /^PUT \/api\/line-studies → 409$/] }),
  // „Meine Analyseräume“ (1.103.0): eigene und beigetretene Räume; Raum eröffnen mit Namensfeld.
  r('rookhub', '/analysis/rooms', 'user', { main: ['ul.room-list > li', '.rooms-page .empty'] }),
  r('rookhub', '/present', 'any', { label: 'present', main: ['.wait .code', '.stage'] }),
  r('rookhub', '/present/connect', 'user', { label: 'present-connect', main: ['app-present-code-form'] }),
  r('rookhub', '/analysis/room/new', 'any', { label: 'analysis-room-new', main: ['mat-card.name-card'] }),
  r('rookhub', '/analysis/room/ungueltig1', 'any', { label: 'analysis-room-invalid', main: ['.gone-card'],
    expectedFailures: [/^GET \/api\/analysis-rooms\/ungueltig1 → 404$/] }),
  r('rookhub', '/analysis/games', 'user', { main: ['mat-card.ga', '.ga-container .empty-state', '.new-card'] }),
  r('rookhub', '/analysis/games/{analysisId}', 'user', { main: ['.board-col app-chess-board', '.gad-container mat-card'] }),
  r('rookhub', '/analysis/jobs', 'user', { main: ['mat-card.job', '.jobs-container .empty-state'] }),
  r('rookhub', '/analysis/compare/{comparisonId}', 'user', { main: ['.board-col app-chess-board', '.cmp-page mat-card'] }),
  // Recht prep.view (permissionGuard in app.routes.ts), sonst Umleitung aufs Dashboard — nur das Admin-Konto hat es.
  r('rookhub', '/prep', 'user', { roles: ['admin'], main: ['ul.hits > li', '.history-list > li', '.prep-search .hint', '.prep-search .q'] }),
  r('rookhub', '/prep/{prepId}', 'user', { roles: ['admin'], main: ['.prep-card-scope lh-player-card', '.prep-card-scope'] }),
  // Abweichungs-Trainer (0.892.0): ohne Abweichungen bzw. Prep-Recht zeigt er den Leerzustand (mat-card.msg)
  r('rookhub', '/repertoires/deviations?deviations=prep:{prepId}', 'user', { label: 'repertoires-deviations', main: ['.play app-puzzle-board', 'mat-card.msg'],
    // d12: fremde Vorbereitung bzw. Konto ohne prep.view → 403, die Seite zeigt dafür die Sperrkarte (gewollter Zustand).
    expectedFailures: [/^GET \/api\/prep\/player\/\d+\/deviations(\?.*)? → 403$/] }),
  r('rookhub', '/games', 'user', { main: ['.games-page .row.game', '.games-page mat-card.empty-state', '.games-page .center'] }),
  r('rookhub', '/games/mistakes', 'user', { main: ['.page .board-wrap app-chess-board', '.page button.start', '.page .empty-state', '.page > p.hint'] }),
  r('rookhub', '/share-image', 'user', { main: ['.share-page .notice', '.share-page .ways'] }),
  // Anmeldung bei RCT: ohne Konfiguration bzw. Recht die Hinweiskarte, sonst die Bestätigung
  r('rookhub', '/connect/rct?state=ui-sweep-state-0000&challenge=0000000000000000000000000000000000000000000', 'user', { label: 'connect-rct', main: ['.connect-page .confirm', '.connect-page .notice'] }),
  r('rookhub', '/games/scoresheet', 'user', { main: ['.sheet-page mat-card.upload', '.sheet-page mat-card.notice', '.sheet-page .center'] }),
  r('rookhub', '/games/{gameId}', 'user', { main: GAME_BOARD, expectedFailures: [/^GET \/api\/games\/\d+\/mistakes → 404$/] }),
  r('rookhub', '/games/{gameId}/edit', 'user', { main: ['.edit-page .scan-board app-chess-board', '.edit-page mat-card.empty-state', '.edit-page .center'] }),
  r('rookhub', '/games/{analyzedGameId}', 'user', { label: 'games-analyzed', main: GAME_BOARD, expectedFailures: [/^GET \/api\/games\/\d+\/mistakes → 404$/] }),
  // Ohne Vereinszugang: Sperrkarte. Die Zugvergleiche lädt die Seite parallel, ihr Fehler ist still (shared-game.component.ts, loadComparisons).
  r('rookhub', '/club-games/{clubGameId}', 'user', { main: GAME_BOARD, expectedFailures: [/^GET \/api\/league\/club\/games\/\d+(\/comparisons)? → 403$/] }),
  // Zusammenfassung einer Vereinspartie (0.913.0): Text mit Diagrammen, ohne Anforderung der Leersatz
  r('rookhub', '/games/{gameId}/summary', 'user', { main: SUMMARY, expectedFailures: [/^GET \/api\/games\/\d+(\/summary)? → (403|404)$/] }),
  // Zusammenfassung MIT Text + gespeicherter Analyse (1.055.0 Bewertung an jedem Brett): seed-user.mjs liefert für die
  // analysierte Partie des normalen Kontos einen kleinen Text mit Diagramm ab — nur dieses Konto hat ihn.
  r('rookhub', '/games/{analyzedGameId}/summary', 'user', { label: 'games-analyzed-summary', roles: ['user'], main: SUMMARY }),
  // Ohne Vereinszugang 403 = Sperrkarte. Partie und Text kommen per forkJoin (club-game-summary.component.ts, load):
  // scheitert eins, bricht RxJS das andere ab.
  r('rookhub', '/club-games/{clubGameId}/summary', 'user', { main: SUMMARY, expectedFailures: [
    /^GET \/api\/league\/club\/games\/\d+(\/summary(\?lang=[\w-]+)?)? → (403|404)$/, /^GET \/api\/league\/club\/games\/\d+(\/summary(\?lang=[\w-]+)?)? — net::ERR_ABORTED$/] }),
  // Vereinspartie über den LeagueHub-Teilen-Link (0.838.3, „Analyse“ ohne Konto)
  r('rookhub', '/s/{leagueShareGameToken}/club-games/{shareClubGameId}', 'any', { main: GAME_BOARD }),
  r('rookhub', '/g/{gameShareToken}', 'any', { main: GAME_BOARD, expectedFailures: [/^GET \/api\/games\/\d+\/mistakes → 404$/] }),
  r('rookhub', '/g/{gameShareToken}/summary', 'any', { main: SUMMARY }),
  // Anonymer Link der Zusammenfassung einer eigenen Partie (`/ga/{token}/summary`, ohne Spielernamen): den Token legt der Seed
  // an (`gameAnonToken`, `POST /api/games/{id}/summary/anon-share`); die Ungültig-Zeile prüft die Fehlerseite.
  r('rookhub', '/ga/{gameAnonToken}/summary', 'any', { main: SUMMARY }),
  r('rookhub', '/ga/ungueltig/summary', 'any', { label: 'ga-summary-invalid', main: SUMMARY_INVALID, expectedFailures: [
    /^GET \/api\/games\/anon\/ungueltig(\/summary)?(\?lang=\w+)? → 404$/, /^GET \/api\/games\/anon\/ungueltig(\/summary)?(\?lang=\w+)? — net::ERR_ABORTED$/] }),
  // 0.939.0/0.925.0: Vereinspartie über eigenen Link (/cg/…) und Zusammenfassung über den Liga-Teilen-Link. Den /cg/-Token
  // legt der Seed an (`clubGameLinkToken`, als claude-dev); die Ungültig-Zeilen prüfen die Fehlerseite (wie /partie/ungueltig).
  r('rookhub', '/s/{leagueShareGameToken}/club-games/{shareClubGameId}/summary', 'any', { main: SUMMARY }),
  r('rookhub', '/cg/{clubGameLinkToken}', 'any', { main: GAME_BOARD }),
  // 0.980.0: Meisterpartie aus dem lokalen Explorer (Linkziel der Beispielpartien in der Zusammenfassung), ohne Anmeldung.
  // Feste Kennung aus dem Lumbra-Bestand (Caruana – Carlsen, Sinquefield Cup 2019); „XXXXXXXX“ gibt es nicht.
  r('rookhub', '/explorer/game/masters/Hf9GLZwj', 'any', { label: 'master-game', main: MASTER_GAME }),
  r('rookhub', '/explorer/game/masters/XXXXXXXX', 'any', { label: 'master-game-invalid', main: MASTER_GAME,
    expectedFailures: [/^GET \/api\/explorer-games\/masters\/XXXXXXXX → 404$/] }),
  // 1.137.0: Partie von lichess.org mit „Zug raten“ (Linkziel der Explorer-Partien am Analysebrett).
  r('rookhub', '/explorer/game/lichess/NqQzxGhB', 'any', { label: 'lichess-game', main: MASTER_GAME }),
  r('rookhub', '/cg/{clubGameLinkToken}/summary', 'any', { main: SUMMARY }),
  r('rookhub', '/cg/ungueltig', 'any', { label: 'cg-invalid', main: GAME_BOARD, expectedFailures: [/^GET \/api\/league\/s-club-game\/ungueltig(\/\w+)? → 404$/] }),
  // Die Zusammenfassung holt Partie und Text gemeinsam (forkJoin, club-game-summary.component.ts): kommt die erste 404, bricht
  // RxJS die zweite ab — Chromium meldet sie als net::ERR_ABORTED. Welche zuerst antwortet, ist Zufall.
  r('rookhub', '/cg/ungueltig/summary', 'any', { label: 'cg-summary-invalid', main: SUMMARY_INVALID, expectedFailures: [
    /^GET \/api\/league\/s-club-game\/ungueltig(\/summary)?(\?lang=\w+)? → 404$/, /^GET \/api\/league\/s-club-game\/ungueltig(\/summary)?(\?lang=\w+)? — net::ERR_ABORTED$/] }),
  // Ungültige Teilen-Links der übrigen Token-Seiten (2026-11-09): je die Fehlerseite statt einer leeren Seite.
  r('rookhub', '/g/ungueltig', 'any', { label: 'g-invalid', main: GAME_BOARD, expectedFailures: [/^GET \/api\/games\/shared\/ungueltig(\/[\w-]+)? → 404$/] }),
  r('rookhub', '/g/ungueltig/summary', 'any', { label: 'g-summary-invalid', main: SUMMARY_INVALID, expectedFailures: [
    /^GET \/api\/games\/shared\/ungueltig(\/summary)?(\?lang=\w+)? → 404$/, /^GET \/api\/games\/shared\/ungueltig(\/summary)?(\?lang=\w+)? — net::ERR_ABORTED$/] }),
  r('rookhub', '/s/ungueltig/club-games/1', 'any', { label: 's-club-game-invalid', main: GAME_BOARD, expectedFailures: [/^GET \/api\/league\/s\/ungueltig\/club\/games\/1(\/[\w-]+)? → 404$/] }),
  r('rookhub', '/s/ungueltig/club-games/1/summary', 'any', { label: 's-club-game-summary-invalid', main: SUMMARY_INVALID, expectedFailures: [
    /^GET \/api\/league\/s\/ungueltig\/club\/games\/1(\/summary)?(\?lang=\w+)? → 404$/, /^GET \/api\/league\/s\/ungueltig\/club\/games\/1(\/summary)?(\?lang=\w+)? — net::ERR_ABORTED$/] }),
  r('rookhub', '/g/{analyzedShareToken}', 'any', { label: 'g-analyzed', main: GAME_BOARD, expectedFailures: [/^GET \/api\/games\/\d+\/mistakes → 404$/] }),
  r('rookhub', '/reconstruct', 'user', { main: ['.page mat-card.item', '.page .empty-state', '.page mat-card.new-card'] }),
  r('rookhub', '/reconstruct/{reconstructionId}', 'user', { main: ['.parts mat-card.part', '.parts .add-row', '.page > p.muted'] }),
  r('rookhub', '/r/{reconstructionToken}', 'any', { main: GAME_BOARD }),
  r('rookhub', '/r/ungueltig', 'any', { label: 'r-invalid', main: GAME_BOARD, expectedFailures: [/^GET \/api\/reconstructions\/[\w/-]*ungueltig → 404$/, /^GET \/api\/share-links\/target\?kind=(r|tl)&token=ungueltig → 404$/] }),
  r('rookhub', '/w/{worksheetToken}', 'any', { main: ['.wsv-board app-puzzle-board', 'mat-card.wsv-done', 'mat-card.wsv-empty', '.wsv-center'] }),
  r('rookhub', '/w/ungueltig', 'any', { label: 'w-invalid', main: ['mat-card.wsv-empty', '.wsv-center', 'mat-card'], expectedFailures: [/^GET \/api\/worksheets\/[\w/-]*ungueltig → 404$/] }),
  r('rookhub', '/remembered', 'user', { main: ['.remembered-page mat-card.item', '.remembered-page mat-card.empty-state', '.remembered-page .center'] }),
  r('rookhub', '/stats', 'user', { main: ['.stats-container .cards mat-card.stat', '.stats-container app-load-error', '.stats-container app-loading-spinner'] }),
  // Besucher-Herkunft: normale Konten ohne Filterleiste, Admins mit — beide Rollen laufen über auth 'user'.
  r('rookhub', '/visitors', 'user', { main: ['.vo-page .vo-map svg', '.vo-page .vo-empty', '.vo-page app-load-error', '.vo-page app-loading-spinner'] }),
  r('rookhub', '/visitors?continent=eu', 'user', { label: 'visitors-europa', main: ['.vo-page .vo-map svg', '.vo-page .vo-empty', '.vo-page app-load-error', '.vo-page app-loading-spinner'] }),
  r('rookhub', '/leaderboards', 'user', { main: ['.lb-page .lb-row', '.lb-page .lb-card .empty-state', '.lb-page .lb-empty-all', '.lb-page .lb-error', '.lb-page app-loading-spinner'] }),
  r('rookhub', '/training-goals', 'user', { main: ['.tg-container .tg-tabs .tab-body mat-card', '.tg-container app-load-error', '.tg-container app-loading-spinner'] }),
  // Die übrigen Reiter über `?tab=` (Verlauf, Protokoll, Chessable) — je eine eigene Ansicht, sonst nie fotografiert.
  ...['history', 'log', 'chessable'].map(tab =>
    r('rookhub', `/training-goals?tab=${tab}`, 'user', { label: `training-goals-${tab}`, main: TG_TAB })),
  r('rookhub', '/notifications', 'user', { main: ['.notif-container .list button.row', '.notif-container .empty-state', '.notif-container app-load-error'] }),
  r('rookhub', '/messages', 'user', { main: ['.msg-container .thread .bubble-row', '.msg-container .empty-state', '.msg-container mat-card.admin-hint', '.msg-container .reply', '.msg-container app-load-error'] }),
  r('rookhub', '/courses', 'user', { main: ['.courses-container .import-hint', '.courses-container .course-grid mat-card.course-card', '.courses-container .empty-state', '.courses-container app-loading-spinner'] }),
  r('rookhub', '/woodpecker', 'user', { main: ['.plans .plan', '.page .empty-state', '.page app-load-error'] }),
  // Trainerstunden (0.986.0): Menüpunkt standardmäßig nur für Admins, Stunden nur per Admin-Import.
  r('rookhub', '/training-videos', 'user', { roles: ['admin'], main: ['.lessons .lesson', '.page .empty-state', '.page app-load-error'] }),
  r('rookhub', '/training-videos/notebook', 'user', { roles: ['admin'], main: ['.page .block', '.page .empty-state', '.page app-load-error'] }),
  r('rookhub', '/training-videos/questions', 'user', { roles: ['admin'], main: ['app-chess-board', '.page .empty-state', '.page app-load-error'] }),
  r('rookhub', '/training-videos/{trainingLessonId}', 'user', { roles: ['admin'], main: ['.segments', '.page app-load-error'] }),
  r('rookhub', '/training-videos/{trainingLessonId}/drill', 'user', { roles: ['admin'], main: ['app-chess-board', '.page .empty-state', '.page app-load-error'] }),
  // Video-Archiv „Meine Videos“ (1.178.0): /my-videos/{id} leitet auf ?v={id} um, der Player steht oben.
  r('rookhub', '/my-videos', 'user', { main: ['.page .lessons .lesson', '.page .empty-state', '.page app-load-error'] }),
  r('rookhub', '/my-videos/{userVideoId}', 'user', { main: ['.page .player-card', '.page app-load-error'] }),
  // Teilen-Link eines Eintrags (/tl/{token}, ohne Anmeldung, zeitlich begrenzt): die Ungültig-Zeile prüft „Link abgelaufen“.
  // Nachspielen über den Teilen-Link (/tl/{token}/drill): ungültig → „Link abgelaufen“ wie /tl/ungueltig.
  r('rookhub', '/tl/ungueltig/drill', 'any', { label: 'tl-drill-invalid', main: ['app-share-unavailable', '.page app-load-error', '.page .empty-state'], expectedFailures: [
    /^GET \/api\/share-links\/target\?kind=(r|tl)&token=ungueltig → 404$/,
    /^GET \/api\/training-videos\/shared\/ungueltig(\/[\w-]+)? → 404$/, /^GET \/api\/training-videos\/shared\/ungueltig(\/[\w-]+)? — net::ERR_ABORTED$/] }),
  r('rookhub', '/tl/ungueltig', 'any', { label: 'tl-invalid', main: ['app-share-unavailable'], expectedFailures: [
    /^GET \/api\/share-links\/target\?kind=(r|tl)&token=ungueltig → 404$/,
    /^GET \/api\/training-videos\/shared\/ungueltig → 404$/, /^GET \/api\/training-videos\/shared\/ungueltig — net::ERR_ABORTED$/] }),
  // Fremder Plan = 404: „Dieses Training gibt es nicht (mehr).“ (book-woodpecker-mode.ts, missing).
  r('rookhub', '/woodpecker/{woodpeckerPlanId}/solve', 'user', { main: [...PUZZLE_BOARD, '.puzzle-page .empty-state', 'mat-card.done', 'app-load-error'], expectedFailures: [/^GET \/api\/woodpecker\/\d+\/next(\?\S*)? → 404$/] }),
  // Recap (1.127.0): ein Konto mit fertigem Training gibt es im Sweep nicht — die unbekannte Runde zeigt den Fehlerzustand des Lösers.
  r('rookhub', '/woodpecker/{woodpeckerPlanId}/recap/0', 'user', { label: 'woodpecker-recap-unbekannt', main: [...PUZZLE_BOARD, '.puzzle-page .empty-state', 'mat-card.done', 'app-load-error'],
    expectedFailures: [/^GET \/api\/woodpecker\/\d+\/recaps\/0\/next(\?\S*)? → 404$/] }),
  r('rookhub', '/catalog', 'user', { main: ['.catalog .item-list .item-row', '.catalog .catalog-empty', '.catalog mat-card:not(.admin-card) .empty-state', '.catalog mat-card:not(.admin-card) app-load-error', '.catalog mat-card:not(.admin-card) p.empty'] }),
  r('rookhub', '/courses/{bookId}', 'user', { main: ['.detail-page .head-card .actions button', '.detail-page .head-card', '.detail-page .center', '.detail-page > mat-card'] }),
  r('rookhub', '/courses/{bookId}/browse', 'user', { main: COURSE_BROWSE }),
  r('rookhub', '/courses/{bookId}/flashcards', 'user', { main: ['.fc-study .fc-study-card', '.fc-sheets:not(.fc-sheets--screen-hidden) .fc-card', '.fc-page .fc-center'] }),
  r('rookhub', '/courses/{bookId}/sequential', 'user', { main: PUZZLE_BOARD }),
  r('rookhub', '/courses/{bookId}/chapter/{chapterIndex}/browse', 'user', { main: COURSE_BROWSE }),
  r('rookhub', '/courses/{bookId}/chapter/{chapterIndex}/sequential', 'user', { main: PUZZLE_BOARD }),
  // Kurs in allen Modi: Zufall (ganzes Buch + Kapitel), nur markierte Karteikarten, Detailseite des eigenen Kalkulationskurses.
  r('rookhub', '/courses/{bookId}/random', 'user', { label: 'courses-random', main: PUZZLE_BOARD }),
  r('rookhub', '/courses/{bookId}/chapter/{chapterIndex}/random', 'user', { label: 'courses-chapter-random', main: PUZZLE_BOARD }),
  r('rookhub', '/courses/{bookId}/flashcards?marked=1', 'user', { label: 'courses-flashcards-marked', main: ['.fc-study .fc-study-card', '.fc-sheets:not(.fc-sheets--screen-hidden) .fc-card', '.fc-page .fc-center', '.fc-page .empty-state'] }),
  r('rookhub', '/courses/{calcBookId}/calc', 'user', { main: ['.calc-board-wrap app-puzzle-board', '.calc-page .calc-loading', '.calc-page > mat-card'] }),
  r('rookhub', '/courses/{studyBookId}', 'user', { label: 'courses-study', main: ['.detail-page .head-card .actions button', '.detail-page .head-card', '.detail-page .center', '.detail-page > mat-card'] }),
  r('rookhub', '/courses/{studyBookId}/browse', 'user', { label: 'courses-study-browse', main: COURSE_BROWSE }),
  r('rookhub', '/courses/{calcBookId}', 'user', { label: 'courses-calc-detail', main: ['.detail-page .head-card .actions button', '.detail-page .head-card', '.detail-page .center', '.detail-page > mat-card'] }),
  // Kurz-URL öffentlicher Kurse (/{slug}) leitet weiter; ein unbekannter einteiliger Alias zeigt „Seite nicht gefunden" (zweiteilig: not-found unten).
  r('rookhub', '/{courseSlug}', 'any', { label: 'course-slug', main: PUZZLE_BOARD.concat(['.detail-page .head-card', 'app-course-browse app-line-view']) }),
  // Kapitel-Kurzlink /{slug}/{kapitel} (z. B. /noel/KW46): erstes Kapitel mit Aufgaben (Name aus seed.mjs).
  r('rookhub', '/{courseSlug}/{courseSlugChapter}', 'any', { label: 'course-slug-chapter', main: PUZZLE_BOARD.concat(['.detail-page .head-card', 'app-course-browse app-line-view']) }),
  r('rookhub', '/ui-sweep-gibt-es-nicht', 'any', { label: 'slug-not-found', main: ['section.not-found .nf-actions', 'section.not-found'], expectedFailures: [/^GET \/api\/courses\/by-slug\/[^ ]+ → 404$/] }),
  r('rookhub', '/chessable', 'user', { main: ['.extension-note .store-links', '.extension-note'] }),
  r('rookhub', '/admin', 'user', { main: ['.admin-container table.users-table tr.mat-mdc-row', '.admin-container .users-table-wrap', '.admin-container mat-tab-group'] }),
  // Jeder weitere Admin-Reiter über seinen Deep-Link (`?tab=`, so verlinken auch die Glocken). Nur das Admin-Konto: ein normales
  // Konto prallt am adminAreaGuard ab (das zeigt schon `/admin`); der erste Reiter („users“) ist `/admin` selbst.
  ...Object.entries(ADMIN_TABS).map(([tab, comp]) =>
    r('rookhub', `/admin?tab=${tab}`, 'user', { label: `admin-${tab}`, roles: ['admin'], main: ADMIN_TAB(comp) })),
  r('rookhub', '/help', 'any', { main: ['.help-container mat-card.help-section', '.help-container .help-toc'] }),
  r('rookhub', '/install', 'any', { main: ['.install-container mat-card.pwa-section', '.install-container mat-card.install-section'] }),
  // Rechtstexte: Hauptsache = erster Inhaltsblock.
  r('rookhub', '/privacy', 'any', { main: LEGAL }),
  r('rookhub', '/impressum', 'any', { main: LEGAL }),
  r('rookhub', '/account-deletion', 'any', { main: LEGAL }),
  // Abschiedsseite nach der Deinstallation von RepCheck (öffentlich, nicht im Menü); meldet den Besuch per POST.
  r('rookhub', '/repcheck/bye?v=1.80.0&b=chrome&l=de&i=00000000-0000-4000-8000-000000000000', 'any', { label: 'repcheck-bye', main: ['.bye-card .bye-title', '.bye-card'] }),
  r('rookhub', '/tournaments', 'any', { label: 'tournaments-moved', main: ['.moved > p', '.moved'] }),
  // Alte Turnier-Links (vor der eigenen Turnierseite) — dieselbe Umzugsseite, mit Weiterleitung auf turnier.*.
  r('rookhub', '/tournaments/{tournamentId}', 'any', { label: 'tournaments-moved-id', main: ['.moved > p', '.moved'] }),
  r('rookhub', '/t/{tournamentId}', 'any', { label: 'tournaments-moved-t', main: ['.moved > p', '.moved'] }),
  r('rookhub', '/diese-seite-gibt-es-nicht/xyz', 'any', { label: 'not-found', main: ['section.not-found .nf-actions a', 'section.not-found'], expectedFailures: [/^GET \/api\/courses\/by-slug\/[^ ]+ → 404$/] }),

  // ---------------------------------------------------------------- Turnierseite
  r('turnier', '/tournaments/calendar', 'any', { main: ['mat-card.entry-card', 'p.empty-state', 'app-loading-spinner', 'app-tournament-map'] }),
  // 404 auf /api/tournaments/{chessResultsId} = Turnier noch nicht importiert (tournament-directory-detail.component.ts,
  // lookupImported fängt es ab und zeigt dann „Importieren").
  r('turnier', '/tournaments/calendar/{directoryId}', 'any', { main: ['mat-card.detail-card', 'mat-card.load-failed'],
    expectedFailures: [/^GET \/api\/tournaments\/\d+ → 404$/] }),
  r('turnier', '/tournaments/{tournamentId}', 'any', { main: ['app-tournament-tables tr.mat-mdc-row', 'app-tournament-tables .player-card', 'app-tournament-tables p.empty-state', 'mat-card.load-failed', 'app-share-unavailable'] }),
  // Live-Bretter (1.014.0): ohne verknüpfte Übertragung der Hinweis, sonst die Bretter (SSE-Strom bleibt offen).
  r('turnier', '/tournaments/{tournamentId}/live', 'any', { main: ['app-live-board-card', 'section.live-hint', 'app-load-error', 'p.muted'] }),
  // Live-Bretter einer verknüpften Übertragung (1.025.0–1.033.0, seed.mjs `liveTournamentId`: 1. Bundesliga, FERTIGE Runde):
  // alle Begegnungen der Runde; die Mannschaftssicht mit einem hinzugefügten Brett (`add=`), einem fremden Brett (`ext=`, WM)
  // und Engine-Balken. Zustände (states.mjs): Besten Zug, Brett drehen, Dialog „Brett hinzufügen“ (Suche, Link, Fehler).
  r('turnier', '/tournaments/{liveTournamentId}/live?round={liveRound}', 'any', { label: 'live-runde', main: LIVE_BOARDS, ready: LIVE_READY }),
  r('turnier', '/tournaments/{liveTournamentId}/live?round={liveRound}&team={liveTeam}&add={liveAdd}&ext={liveExt}&eval=1', 'any',
    { label: 'live-mannschaft', main: LIVE_BOARDS, ready: LIVE_READY }),
  // Geteilte, lebende Ansicht (1.029.0): das Admin-Konto hat sie angelegt (Besitzer-Hinweis), alle anderen sehen den Zuschauer-Hinweis.
  r('turnier', '/live/{liveViewToken}', 'any', { label: 'live-geteilt', main: LIVE_BOARDS, ready: LIVE_READY }),
  // Live-Bretter verfolgter Spieler (1.066.0): Bretter, sonst der leise Hinweis „Gerade spielt niemand …“.
  r('turnier', '/live/followed', 'user', { label: 'live-verfolgt', main: ['app-live-board-card', '.fl-wait', 'p.fl-empty'] }),
  // Lichess-Übertragung live ohne chess-results-Turnier (1.068.0, aus dem Turnierverlauf): WM 2026, Partie 6 (Gukesh–Sindarov).
  r('turnier', '/live/lichess/b0ACq4LF?fide=14205483', 'any', { label: 'live-lichess', main: ['app-live-board-card', '.ll-wait', 'p.ll-empty', 'app-load-error'],
    ready: 'app-live-board-card, .ll-wait, p.ll-empty, app-load-error' }),
  // „gibt es nicht mehr“ (live-boards.component.ts loadView: 404 → viewMissing).
  r('turnier', '/live/ungueltig', 'any', { label: 'live-geteilt-invalid', main: ['app-share-unavailable'],
    expectedFailures: [/^GET \/api\/live-boards\/views\/ungueltig → 404$/] }),
  r('turnier', '/t/{tournamentId}', 'any', { main: ['app-tournament-tables tr.mat-mdc-row', 'app-tournament-tables .player-card', 'app-tournament-tables p.empty-state', '.detail-container mat-card'] }),
  r('turnier', '/tournaments', 'user', { main: ['.rows mat-card.row', 'mat-card.card.empty-state', 'mat-card.card.failed'] }),
  r('turnier', '/tournaments/history', 'user', { main: ['.rows button.row', 'mat-card.player-card', 'p.empty-state', 'p.hint.warn'] }),
  r('turnier', '/profile', 'user', { main: ['app-theme-card .theme-section', 'app-profile-identity-form', 'mat-card.card'] }),   // Darstellung zuoberst (Nutzerwunsch, wie RookHub)
  r('turnier', '/admin', 'user', { main: ['ul.ta-users > li', 'mat-card.ta-card p.muted', 'mat-card.ta-card'] }),
  r('turnier', '/login', 'anon', { main: AUTH_FORM }),
  r('turnier', '/register', 'anon', { main: AUTH_FORM }),
  r('turnier', '/forgot-password', 'anon', { main: AUTH_FORM }),
  r('turnier', '/reset-password?token=ui-sweep', 'anon', { main: AUTH_FORM }),
  r('turnier', '/privacy', 'any', { main: LEGAL }),
  r('turnier', '/impressum', 'any', { main: LEGAL }),
  r('turnier', '/account-deletion', 'any', { main: LEGAL }),
  r('turnier', '/diese-seite-gibt-es-nicht', 'any', { label: 'not-found', main: ['section.not-found .nf-actions a', 'section.not-found'] }),

  // ---------------------------------------------------------------- KidHub
  r('kidhub', '/', 'any', { label: 'start', main: ['section.hero a.go', 'section.tiles a.tile', 'kid-error'] }),
  r('kidhub', '/levels', 'any', { main: ['ol.grid .level', 'p.info', 'kid-error'] }),
  r('kidhub', '/levels/1', 'any', { main: KID_PUZZLE }),
  r('kidhub', '/endless', 'any', { main: KID_PUZZLE }),
  r('kidhub', '/stars', 'any', { main: ['ol.grid .stage', 'a.free-btn'] }),
  r('kidhub', '/stars/1', 'any', { main: KID_STARS }),
  r('kidhub', '/stars/free', 'any', { main: KID_STARS }),
  // Freischaltlink aus der Kindergruppe (0.758.0): schaltet Stufe 2 frei und leitet auf /stars/2 weiter.
  r('kidhub', '/stars/2/unlock', 'any', { label: 'stars-unlock', main: KID_STARS }),
  // Gesperrte Stufe direkt aufgerufen: Schloss-Hinweis und Link zur Leiter statt Brett (Seed des normalen Kontos endet in Stufe 7).
  r('kidhub', '/levels/9', 'any', { label: 'levels-gesperrt', main: ['p.info'] }),
  // Dasselbe für „Sterne sammeln“ (20 Stufen, ohne Freischalt-Link gesperrt).
  r('kidhub', '/stars/9', 'any', { label: 'stars-gesperrt', main: ['p.info'] }),
  r('kidhub', '/courses', 'any', { main: ['.list a.course', 'section.empty', 'p.info', 'kid-error'] }),
  r('kidhub', '/courses/{kidsBookId}', 'any', { main: KID_PUZZLE }),
  r('kidhub', '/login', 'anon', { main: AUTH_FORM }),
  r('kidhub', '/register', 'anon', { main: AUTH_FORM }),
  r('kidhub', '/forgot-password', 'anon', { main: AUTH_FORM }),
  r('kidhub', '/reset-password?token=ui-sweep', 'anon', { main: AUTH_FORM }),
  r('kidhub', '/privacy', 'any', { main: LEGAL }),
  r('kidhub', '/account-deletion', 'any', { main: LEGAL }),
  r('kidhub', '/diese-seite-gibt-es-nicht', 'any', { label: 'not-found', main: ['section.not-found .nf-actions a', 'section.not-found'] }),

  // ---------------------------------------------------------------- LeagueHub
  r('leaguehub', '/', 'user', { label: 'start', main: LH_FIXTURE }),
  // Gespielte Runde mit Partien (Ergebnisse, „Partie vorhanden“, „+“/„!!“) und alle Aufstellungen dieser Runde (28.10.2026)
  r('leaguehub', '/?liga={playedLiga}&runde={playedRunde}&verein={playedVerein}', 'user', { label: 'start-gespielt', main: LH_FIXTURE }),
  r('leaguehub', '/?liga={playedLiga}&runde={playedRunde}&verein={playedVerein}&sicht=eigene', 'user', { label: 'start-eigene-aufstellung', main: LH_FIXTURE }),
  r('leaguehub', '/?liga={playedLiga}&runde={playedRunde}&verein={playedVerein}&aufstellungen=1', 'user',
    { label: 'start-aufstellungen', main: ['lh-round-lineups article.lu-match', 'lh-round-lineups', ...LH_FIXTURE] }),
  r('leaguehub', '/verein', 'user', { main: ['table.club-table tr.game', 'section.empty', 'section.gate', 'form.club-search'] }),
  // Vereinspartien mit aufgeklappter Bearbeiten-Zeile (Namen, Ergebnis). Nur mit Recht an der Partie; ohne steht dort eine Fehlermeldung.
  r('leaguehub', '/verein?bearbeiten={clubGameId}', 'user', { label: 'verein-bearbeiten', main: ['tr.edit-row .side-edit', 'section.gate', 'table.club-table tr.game'] }),
  r('leaguehub', '/verein/uebersicht', 'user', { main: ['article.lu-match', 'section.ov-league', 'details.ov-league', 'section.gate', 'p.muted'] }),
  r('leaguehub', '/bericht', 'user', { main: ['section.panel', 'section.gate', 'p.muted', 'p.err'] }),   // Saisonbericht (1.048.0)
  r('leaguehub', '/bericht?fassung=oeffentlich', 'user', { label: 'bericht-oeffentlich', main: ['section.panel', 'section.gate', 'p.muted', 'p.err'] }),
  r('leaguehub', '/verein/neu', 'user', { main: LH_UPLOAD }),
  // Die anderen Eingabearten über `?art=` (club-add-page.component.ts): Formularfoto bzw. Züge am RookHub-Brett.
  r('leaguehub', '/verein/neu?art=formular', 'user', { label: 'verein-neu-formular', main: LH_UPLOAD }),
  r('leaguehub', '/verein/neu?art=brett', 'user', { label: 'verein-neu-brett', main: LH_UPLOAD }),
  r('leaguehub', '/verein/formular/{scanId}', 'user', { main: LH_SCAN }),
  // 404 auf …/sheet = kein Formular aufbewahrt → Korrektur am Brett (club-scan-page.component.ts, clubSheet-catch).
  r('leaguehub', '/verein/partie/{clubGameId}/korrigieren', 'user', { main: LH_SCAN,
    expectedFailures: [/^GET \/api\/league\/club\/games\/\d+\/sheet(\?club=\d+)? → 404$/] }),
  r('leaguehub', '/konten', 'user', { main: ['article.sugg-group lh-account-suggestions li', 'article.sugg-group', 'section.sugg-page', 'section.gate'] }),
  r('leaguehub', '/uebertragungen', 'user', { main: ['table.bc-list tbody tr', '.bc-tools', 'section.gate'] }),
  r('leaguehub', '/vereine', 'user', { main: ['table.clubs-tbl tbody tr', 'section.clubs-page', 'section.gate'] }),
  // Unbekannte Adresse (UX-026): Hinweisseite statt Umleitung.
  r('leaguehub', '/diese-seite-gibt-es-nicht', 'any', { label: 'not-found', main: ['section.not-found .nf-actions a', 'section.not-found'] }),
  // Einzelne geteilte Ligapartie: ohne Marke im Seed die Seite „Link ungültig“.
  r('leaguehub', '/partie/ungueltig', 'any', { label: 'shared-game-invalid', main: ['section.gate'], expectedFailures: [/^GET \/api\/league\/s-game\/ungueltig → 404$/] }),
  // Eine gültige geteilte Ligapartie (seed.mjs legt den Link an einer gespielten Runde an, `leagueGameShareToken`).
  r('leaguehub', '/partie/{leagueGameShareToken}', 'any', { label: 'shared-game', main: ['article.fixture lh-game-replay', 'article.fixture', 'section.gate'] }),
  r('leaguehub', '/s/{leagueShareToken}', 'any', { main: LH_FIXTURE }),
  // Alle Aufstellungen der Runde aufgeklappt (`?aufstellungen=1`, share-page.component.ts) und ein ungültiger Link.
  // Hauptsache bleibt die Begegnung — die Aufstellungen stehen auf der Teilen-Seite darunter (am Handy ~2 Bildschirme tiefer).
  r('leaguehub', '/s/{leagueShareToken}?aufstellungen=1', 'any', { label: 's-aufstellungen', main: LH_FIXTURE }),
  // Angemeldet fragt die Seite zusätzlich, wohin der Link zeigt (shareTarget, 0.846.4) — 404 = nie vergeben,
  // 403 = Konto ohne league.view; beides fängt share-page.component.ts (redirectToTarget) ab.
  r('leaguehub', '/s/ungueltig', 'any', { label: 's-invalid', main: ['section.gate', ...LH_FIXTURE], expectedFailures: [
    /^GET \/api\/league\/s\/ungueltig(\/[\w-]+)?(\?[^ ]*)? → 404$/, /^GET \/api\/league\/share\/ungueltig(\?club=\d+)? → (403|404)$/] }),
  r('leaguehub', '/s/{leagueShareToken}/hochladen', 'anon', { main: LH_UPLOAD }),
  r('leaguehub', '/s/{leagueShareToken}/formular/{shareScanKey}', 'anon', { main: LH_SCAN }),
  r('leaguehub', '/s/{leagueShareToken}/formular/ungueltig', 'anon', { label: 's-formular-invalid', main: ['section.gate', ...LH_SCAN], expectedFailures: [/^GET \/api\/league\/s\/[\w-]+\/club\/scans\/ungueltig(\/[\w-]+)?(\?[^ ]*)? → 404$/] }),
  r('leaguehub', '/login', 'anon', { main: AUTH_FORM }),
  r('leaguehub', '/register', 'anon', { main: AUTH_FORM }),
  r('leaguehub', '/forgot-password', 'anon', { main: AUTH_FORM }),
  r('leaguehub', '/reset-password?token=ui-sweep', 'anon', { main: AUTH_FORM }),
  r('leaguehub', '/privacy', 'any', { main: LEGAL }),
  r('leaguehub', '/impressum', 'any', { main: LEGAL }),
  r('leaguehub', '/account-deletion', 'any', { main: LEGAL }),

  // ---------------------------------------------------------------- ClubHub
  r('clubhub', '/', 'user', { label: 'start', main: ['ul.cards > li.kid', '.empty', 'section.gate'] }),
  r('clubhub', '/kind/neu', 'user', { main: ['form.sheet.form', 'section.gate'] }),
  r('clubhub', '/kind/{clubMemberId}', 'user', { main: ['article.sheet', 'form.sheet.form', 'section.gate'] }),
  r('clubhub', '/gruppen', 'user', { main: ['ul.groups > li.group', '.empty', 'form.new-group', 'section.gate'] }),
  r('clubhub', '/gruppen/{clubGroupId}', 'user', { main: ['table.matrix tbody tr', '.empty', 'section.gate'] }),
  r('clubhub', '/gruppen/{clubGroupId}/anwesenheit', 'user', { main: ['ul.roll > li', '.empty', 'section.gate'] }),
  r('clubhub', '/verknuepfen', 'user', { main: ['section.sheet form.form', 'section.sheet section', 'section.sheet'] }),
  r('clubhub', '/login', 'anon', { main: AUTH_FORM }),
  r('clubhub', '/register', 'anon', { main: AUTH_FORM }),
  r('clubhub', '/forgot-password', 'anon', { main: AUTH_FORM }),
  r('clubhub', '/reset-password?token=ui-sweep', 'anon', { main: AUTH_FORM }),
  r('clubhub', '/privacy', 'any', { main: LEGAL }),
  r('clubhub', '/impressum', 'any', { main: LEGAL }),
  r('clubhub', '/account-deletion', 'any', { main: LEGAL }),
  // ClubHub: Hinweisseite für unbekannte Adressen (bei den anderen drei schon im Katalog).
  r('clubhub', '/diese-seite-gibt-es-nicht', 'any', { label: 'not-found', main: ['section.not-found .nf-actions a', 'section.not-found'] }),
];

// Bereiche: `./sweep.sh --area kurse,repertoire` prüft nur diese. Die ERSTE passende Regel gewinnt; eine Route
// ohne Treffer gehört zu „sonstiges". Neue Seite → passt sie nicht in einen Bereich, hier eine Regel ergänzen.
export const AREAS = [
  ['woodpecker', r => r.app === 'rookhub' && /^\/woodpecker/.test(r.url)],
  ['trainerstunden', r => r.app === 'rookhub' && /^\/(training-videos|my-videos|tl\/)/.test(r.url)],
  ['kurse', r => r.app === 'rookhub' && (/^\/(courses|catalog|puzzles\/book|chessable)/.test(r.url) || /slug/.test(r.label ?? ''))],
  ['repertoire', r => r.app === 'rookhub' && /^\/(repertoires|remembered|l\/)/.test(r.url)],
  ['puzzles', r => r.app === 'rookhub' && /^\/(puzzles|favorites|stats|year|leaderboards|visitors)/.test(r.url)],
  ['wochenpost', r => r.app === 'rookhub' && /^\/weekly/.test(r.url)],
  ['partien', r => r.app === 'rookhub' && /^\/(games|g\/|ga\/|club-games|cg\/|s\/|explorer\/|share-image)/.test(r.url)],
  ['analyse', r => r.app === 'rookhub' && /^\/analysis/.test(r.url)],
  ['endspiele', r => r.app === 'rookhub' && /^\/endgames/.test(r.url)],
  ['punktepartie', r => r.app === 'rookhub' && /^\/(guess|master-games)/.test(r.url)],
  ['vorbereitung', r => r.app === 'rookhub' && /^\/prep/.test(r.url)],
  ['aufgabenblaetter', r => r.app === 'rookhub' && /^\/(worksheets|w\/)/.test(r.url)],
  ['ebooks', r => r.app === 'rookhub' && /^\/(ebooks|maxims)/.test(r.url)],
  ['rekonstruktion', r => r.app === 'rookhub' && /^\/(reconstruct|r\/)/.test(r.url)],
  ['anmeldung', r => /^\/(login|register|forgot-password|reset-password)/.test(r.url)],
  ['rechtliches', r => /^\/(privacy|impressum|account-deletion)/.test(r.url)],
  ['konto', r => r.app === 'rookhub' && /^\/(profile|friends|notifications|messages|training-goals|dashboard|admin|help|install)?$|^\/(profile|friends|notifications|messages|training-goals|dashboard|admin|help|install)\b/.test(r.url)],
  ['turnier', r => r.app === 'turnier' || /^\/(tournaments|t\/)/.test(r.url)],
  ['kidhub', r => r.app === 'kidhub'],
  ['leaguehub', r => r.app === 'leaguehub'],
  ['clubhub', r => r.app === 'clubhub'],
];

/** Bereich einer Route (erste passende Regel aus AREAS). */
export function areaOf(route) {
  return AREAS.find(([, test]) => test(route))?.[0] ?? 'sonstiges';
}

/** Stabiler Name einer Route für Dateinamen und Vergleich zwischen Läufen. */
export function routeId(route) {
  if (route.label) return `${route.app}__${route.label}`;
  const slug = route.url.replace(/\?.*$/, '').replace(/[{}]/g, '').replace(/^\/+|\/+$/g, '').replace(/[^a-zA-Z0-9]+/g, '-');
  return `${route.app}__${slug || 'start'}`;
}
