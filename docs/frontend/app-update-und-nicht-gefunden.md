# Neue Fassung erkennen: `AppUpdateService` + „Seite nicht gefunden“

`core/app-update.service.ts` ist der geteilte Umgang mit dem Service Worker (RookHub, Turnierseite, KidHub):
Hinweis „Neue Version verfügbar“ mit „Neu laden“, Telemetrie bei gescheiterter Installation, Selbstheilung bei
`UNRECOVERABLE_STATE` und die aktive Prüfung beim Start, alle 15 Minuten (`CheckIntervalMs`) und bei Rückkehr des Tabs.
`SwUpdate` wird OPTIONAL injiziert — LeagueHub und ClubHub registrieren keinen Service Worker, nutzen aber die geteilte
Nicht-gefunden-Seite.

## Nicht-gefunden-Seite: erst einmal neu laden, dann Hinweis (0.940.0 + U1)

Eine alte, im Service Worker gehaltene Fassung kennt neue Routen nicht (Beispiele `/games/:id/summary` aus 0.913.0,
`/g/:token/summary` auf 0.932.1) und landet auf „Seite nicht gefunden“, obwohl es die Seite am Server gibt.
`shared/not-found/not-found.component.ts` (RookHub `'**'`, Kurz-URL-Auflöser, LeagueHub `'**'`) zeigt deshalb zuerst
den Ladekreis (`mat-spinner`, `aria-label` = `common.loading`) und geht zwei Stufen durch:

1. **Automatisch, einmal** (`core/stale-route-reload.service.ts`, 0.940.0): Nur mit aktivem Service Worker und solange
   die Adresse in diesem Tab noch nicht gesperrt ist (`canTry()`, Sperrliste im `sessionStorage` unter
   `rookhub_stale_route_reload`): `checkForUpdate()`, Sperre setzen, `activateUpdate()`; liefert das `true`, wird
   dieselbe Adresse neu geladen und die Seite bleibt beim Ladekreis. Sonst wird die Sperre wieder gelöst. Zeitgrenze
   4 s (`STALE_ROUTE_CHECK_TIMEOUT_MS`; bis 0.947 10 s). Ohne steuernden Service Worker (`navigator.serviceWorker.controller`)
   wird gar nicht erst geprüft — `checkForUpdate()` löst sich dann nie auf (UI-Sweep 2026-11-10, d10-rk-404-ladekreis-haengt-ohne-sw-steuerung).
   `AppUpdateService.checkNow()` deckelt den Aufruf zusätzlich mit `SW_CHECK_TIMEOUT_MS` = 3 s, die Nicht-gefunden-Seite
   insgesamt mit `NOT_FOUND_CHECK_CAP_MS` = 6 s; danach zeigt sie die Meldung ohne Versionshinweis.
2. **Fallback-Hinweis** (U1) — nur wenn Stufe 1 NICHT neu lädt (kein Service Worker, Adresse schon einmal neu geladen,
   nichts zu aktivieren, Zeitgrenze, Fehler): `AppUpdateService.checkNow()`:
   - `SwUpdate.checkForUpdate()`, wenn ein Service Worker läuft;
   - immer zusätzlich `fetchServerVersion()` (`core/app-version-check.ts`): `GET /assets/version.json?ngsw-bypass=1`
     mit `cache: 'no-store'` (die von `scripts/changelog-json.mjs` neben dem Changelog erzeugte Datei `{ version }` —
     wenige Byte statt des 2-MB-Changelogs, Gegenlesung GF-R2; `ngsw-bypass`, damit nicht der SW den alten Stand
     liefert), Version gegen `APP_VERSION` per `isNewerVersion` (dreiteilig numerisch). Zeitlimit 5 s; jeder Fehler
     (offline, 404, SPA-Rückfall statt JSON) zählt als „nichts“.

   Neuere Fassung → „Neue Version verfügbar (x.y.z). Diese Seite gibt es vielleicht erst dort.“ (meldet nur der SW eine,
   ohne Klammer) mit dem Hauptknopf „Aktualisieren“ (`activateAndReload`: mit SW `activateUpdate()` und
   `location.replace(<dieselbe Adresse>)`, ohne SW ein einfaches `document.location.reload()`); sonst und bei Fehlern
   die normale Meldung. Während Stufe 2 läuft, steht weiter derselbe Ladekreis (kein eigener Text mehr, früher
   `app.notFound.checking`).

Ohne Service Worker (LeagueHub): `SwUpdate` ist in beiden Diensten optional injiziert, Stufe 1 entfällt (`canTry()` ist
`false`), Stufe 2 läuft. Spec `src-leaguehub/app/not-found-ohne-service-worker.spec.ts` erzeugt die Seite ohne
`SwUpdate`-Anbieter.

`version.json` wird in die Projekte `app` und `leaguehub` kopiert (angular.json; `changelog.json` nur nach `app`), Stufe 2
greift also auch in LeagueHub. Grenzen: Turnierseite, KidHub und ClubHub haben
keine Nicht-gefunden-Seite (`'**'` leitet auf die Startseite um).

## Alter Tab nach einem Deploy: fehlendes Lazy-Bündel (`core/chunk-reload.ts`)

Ein Tab, der vor einem Deploy geöffnet wurde, läuft mit dem alten Hauptbündel weiter und lädt beim nächsten Seitenwechsel
Lazy-Chunks mit den **alten** Hashes nach (`/chunk-XXXX.js`) — die gibt es im neuen Image nicht mehr. Bis 2026-11-09
beantwortete nginx das per SPA-Fallback mit 200 und der `index.html`; der Modul-Lader scheiterte an `text/html`
(„error loading dynamically imported module“, LeagueHub nach 0.940.1) und die Seite blieb kaputt. Jetzt:

- **nginx** (`src/frontend/nginx.conf`, alle fünf Oberflächen): gehashte Bündel im Wurzelpfad
  (`^/(main|polyfills|chunk|styles|scripts|worker)-[A-Za-z0-9_-]{6,}\.(js|mjs|css)$`, dasselbe Muster wie in der
  Cache-Control-map) laufen nie in den Fallback: `try_files $uri /__missing-bundle` → 404 mit `Cache-Control: no-store`.
  `DeploymentConfigTests.MissingHashedBundles_Get404_InsteadOfSpaFallback` prüft Muster und Reihenfolge.
- **Frontend** (`provideChunkReload()` in jedem `app.config.ts`): ein globaler `ErrorHandler` plus Beobachter auf
  `NavigationError` erkennt Chunk-Ladefehler (Firefox „error loading dynamically imported module“, Chrome „Failed to
  fetch dynamically imported module“, Safari „Importing a module script failed“, `ChunkLoadError`, auch in Zone-/Router-
  Hüllen) und lädt die Seite **einmal** neu. Sperre im `sessionStorage` (`rookhub_chunk_reload`): je Bündelname der
  Zeitpunkt; scheitert dasselbe Bündel innerhalb von 60 s erneut, bleibt es beim normalen Fehler im Log (ohne nutzbaren
  Speicher wird gar nicht neu geladen). Mit aktivem Service Worker (RookHub, Turnierseite, KidHub) vorher höchstens 2 s
  `checkForUpdate()` + `activateUpdate()`, ohne (LeagueHub, ClubHub) sofort `location.reload()`. Alle anderen Fehler gehen
  unverändert an Angulars Standard-Handler. Den Reload kapselt das Token `PAGE_RELOADER` (Specs ersetzen ihn).

Beides wirkt erst ab dem Frontend-Image, das es enthält: Tabs, die schon vorher offen waren, haben den Handler nicht.

## Server startet neu: „Update wird eingespielt“ statt Ladefehler (1.063.0)

Gemeldet 30.11.: während eines Redeploys zeigte der Woodpecker-Löser beim Laden der nächsten Aufgabe
(`GET /api/woodpecker/{id}/next`) und die Woodpecker-Statistik „Could not load. Check your connection and try again.
The server reported an error (HTTP 502).“ Vorhanden waren bis dahin nur Bausteine: `retryInterceptor` (GET bei
0/502/503/504 dreimal, 500 ms + 1 s + 2 s — ein Neustart dauert länger), das Verbindungs-Banner „Server nicht
erreichbar“ (nur RookHub, nur Status 0/504), die Offline-Warteschlange für Ergebnisse und `AppUpdateService` (neue
Fassung → Hinweis). Ein 502 landete deshalb nach 3,5 s als normaler Ladefehler in der Karte.

Jetzt gilt zentral `core/server-restart.service.ts` (`ServerRestartService`) für alle fünf Oberflächen:

- **Erkennen** (`isServerRestartError`): 502/503/504 oder Status 0 bei laut Browser vorhandenem Netz, aber nur ohne
  JSON-Rumpf — gewollte 502/503 der API („Lichess nicht erreichbar“, `notConfigured`) tragen `{ message | reason }` und
  bleiben normale Fehler; ebenso 500, 4xx und „Gerät offline“. Gemeldet vom `connectivityInterceptor` (äußerster der
  Kette, sieht den Fehler nach den Retries); jeder erfolgreiche `/api`-Aufruf beendet das Warten.
- **Neustart oder Host weg?** (1.069.0) — bis dahin hieß JEDER solche Fehler „Update wird eingespielt“, auch bei echtem
  Ausfall (VPN/DNS/Internet weg): bis zu 5 min die falsche Meldung. Jetzt prüft der Dienst zuerst EINMAL
  `/assets/version.json?ngsw-bypass=1` (Frontend-nginx, nicht die API; `cache: 'no-store'`, 4 s Zeitlimit,
  `isHostReachable` in `core/app-version-check.ts`). Solange die Probe läuft (`checking`), zeigen die Karten nur den
  Balken, ohne Text; weitere Fehler lösen keine zweite Probe aus.
  - **Keine Antwort** (Netzfehler/Status 0, Zeitlimit) → ganzer Host weg → kein Neustart, sofort
    `ConnectivityService.reportHostUnreachable()`: RookHub zeigt „Server nicht erreichbar“ mit den VPN/DNS-Hinweisen
    ohne die übliche 5-s-Frist (die Probe IST die Gegenprobe); die übrigen Oberflächen zeigen den normalen Ladefehler
    mit Ursache und „Erneut versuchen“ (wie vor 1.063.0). 15 s lang (`SERVER_RESTART_HOST_RECHECK_MS`) startet kein
    neuer Verdacht.
  - **Irgendeine HTTP-Antwort** (auch 502 des Proxys, falls der Frontend-Container beim Deploy selbst kurz weg ist) →
    Backend startet neu → `restarting`, „Update wird eingespielt“.
  - Turnierseite, KidHub und ClubHub liefern kein eigenes `version.json` (nur `app`/`leaguehub`, s. o.) — ihr nginx
    antwortet trotzdem (404 bzw. SPA-Rückfall), und jede Antwort zählt als „Host da“; die Probe funktioniert dort also
    genauso.
- **Warten**: nachgefragt wird nur, solange jemand den Zustand zeigt (`watch()`: wartende `app-load-error`, Banner) —
  `fetch('/api/menu?ngsw-bypass=1', no-store)` im Takt 3/3/4/5/6/8/10 s, danach alle 10 s, höchstens 2 min
  (`SERVER_RESTART_MAX_WAIT_MS`, bis 1.068.x 5 min). Jede Antwort < 500 heißt „zurück“.
- **Zurück**: erst `OfflineQueueService.flushAndWait()` (höchstens 8 s) — ein im Ausfall vorgemerktes Woodpecker-/
  Lösungs-Ergebnis ist dann beim Server, bevor „nächste Aufgabe“ wiederholt wird (sonst käme dieselbe Aufgabe; gezählt
  wird ohnehin nur der erste Versuch). Dann `version.json` gegen `APP_VERSION`: neuer → `activateAndReload()`, sonst
  zählt `recoveries` hoch und jede wartende `app-load-error` meldet von selbst `retry` (derselbe Ladevorgang, einmal).
- **Zeit um** (Sicherheitsnetz): `waiting` endet ohne Erholung → „Server nicht erreichbar“ (RookHub-Banner, sofort) und
  in den Karten der normale Fehler mit „Erneut versuchen“; weitere Fehler starten kein
  neues Warten, bis wieder etwas durchkommt. Gelingt schon die ERSTE Nachfrage, war es wohl kein Neustart: 30 s lang
  gilt derselbe Fehler dann als normaler Fehler (keine Schleife bei einem Endpunkt, der selbst rumpflos 503 sagt).
- **Anzeige** (`shared/load-error`): wartend `role="status"` mit Symbol `update`, „Update wird eingespielt – der Server
  startet neu.“ + „Bitte kurz warten, lädt gleich automatisch neu.“ und unbestimmtem `mat-progress-bar` (E-Ink:
  gestrichelt, ohne Animation, `_eink.scss`), kein Knopf. Mit `[error]` wartet die Karte nur bei einem Neustart-Fehler;
  ohne Fehlerobjekt folgt sie dem globalen Zustand. RookHub zeigt den Text EINMAL oben
  (`shared/server-restart-banner`, nur bei bestätigtem Neustart `restarting`, getönt `--rh-info`, klebt wie das
  Verbindungs-Banner, das solange — auch während der Host-Probe — zurücktritt);
  die Karten dann nur mit Balken. Turnierseite, KidHub, LeagueHub, ClubHub haben kein Banner — dort trägt die Karte den
  Text.
- Der Buch-/Kurs-/Woodpecker-Löser zeigt seinen Ladefehler seither über `app-load-error`
  (`messageKey="book.status.loadError"`, `[error]="loadErrorCause"`; die Modi reichen den HTTP-Fehler durch, lokale
  Gründe wie „offline ohne Kopie“ als `'local'`).
