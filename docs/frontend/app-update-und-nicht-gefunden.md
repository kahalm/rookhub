# Neue Fassung erkennen: `AppUpdateService` + „Seite nicht gefunden“

`core/app-update.service.ts` ist der geteilte Umgang mit dem Service Worker (RookHub, Turnierseite, KidHub):
Hinweis „Neue Version verfügbar“ mit „Neu laden“, Telemetrie bei gescheiterter Installation, Selbstheilung bei
`UNRECOVERABLE_STATE` und die aktive Prüfung beim Start, alle 15 Minuten (`CheckIntervalMs`) und bei Rückkehr des Tabs.
`SwUpdate` wird OPTIONAL injiziert — LeagueHub und ClubHub registrieren keinen Service Worker, nutzen aber die geteilte
Nicht-gefunden-Seite.

## Nicht-gefunden-Seite: sofort Update anbieten, von selbst neu laden (0.940.0 + U1, umgebaut 1.167.1)

Eine alte, im Service Worker gehaltene Fassung kennt neue Routen nicht (Beispiele `/games/:id/summary` aus 0.913.0,
`/g/:token/summary` auf 0.932.1) und landet auf „Seite nicht gefunden“, obwohl es die Seite am Server gibt.
`shared/not-found/not-found.component.ts` (`'**'` aller fünf Oberflächen, dazu RookHubs Kurz-URL-Auflöser) zeigt den Ladekreis
(`mat-spinner`, `aria-label` = `common.loading`) und startet zwei Prüfungen **nebeneinander**:

- **Server** (`AppUpdateService.checkServer()`): `fetchServerVersion()` (`core/app-version-check.ts`) holt
  `/assets/version.json?ngsw-bypass=1` mit `cache: 'no-store'` (von `scripts/changelog-json.mjs` erzeugt, `{ version }`) und
  vergleicht mit `APP_VERSION` (`isNewerVersion`). Neuer → sofort „Neue Version verfügbar (x.y.z). …“ mit „Aktualisieren“.
  Zeitlimit 5 s; jeder Fehler (offline, 404, SPA-Rückfall) zählt als „nichts“.
- **Service Worker, einmal automatisch** (`core/stale-route-reload.service.ts`): nur mit steuerndem Service Worker und
  solange die Adresse in diesem Tab nicht gesperrt ist (`canTry()`, Sperrliste `rookhub_stale_route_reload` im
  `sessionStorage`): `checkForUpdate()`, Sperre setzen, `activateUpdate()`; liefert das `true`, wird dieselbe Adresse neu
  geladen. Nach 4 s (`STALE_ROUTE_CHECK_TIMEOUT_MS`) wartet die Seite nicht mehr darauf, der Versuch läuft aber weiter und
  lädt auch später noch neu, solange die Seite offen ist. Ist die Adresse gesperrt, fragt `checkServiceWorker()` nur, ob es
  eine Fassung gibt (Hinweis ohne Nummer).

Melden beide nichts, spätestens nach `NOT_FOUND_CHECK_CAP_MS` = 6 s, steht die normale Meldung; ein späteres Ergebnis
schaltet sie noch auf das Angebot um. Nach dem Verlassen der Seite geschieht nichts mehr.

**Warum nebeneinander:** `checkForUpdate()` antwortet erst, wenn der Service Worker die neue Fassung KOMPLETT geladen hat.
Bis 1.167.0 kam die Server-Version erst nach Neuladen (4 s) und `checkForUpdate` (3 s) dran, die 6 s waren vorher um: Bei
langsamem Netz kam das Angebot nie. Nachgestellt mit echtem Service Worker in Chromium (alte Fassung im Cache, neue am Server).

### „Aktualisieren“ (`updateAndReload`)

Liegt die neue Fassung noch nicht bereit, tut `activateUpdate()` nichts, und ein Neuladen bekommt vom Service Worker wieder
die alte Fassung (nachgestellt: dieselbe Meldung nach jedem Klick). Deshalb:

1. `activateUpdate()` (höchstens 3 s); umgestellt → neu laden.
2. Sonst höchstens 15 s (`UPDATE_INSTALL_WAIT_MS`) auf die Installation warten, mit „Neue Version wird geladen …“ und Balken.
3. Sonst **einmal am Service Worker vorbei** (`core/sw-bypass.ts`): dieselbe Adresse mit `?ngsw-bypass=1` kommt vom Server.
   Der Parameter verschwindet beim Start wieder aus der Adresse; die Sprachdateien holt dieser Tab ebenfalls vorbei
   (`LOADED_PAST_SW` in `app.config.ts`), weil ihr Name keinen Hash trägt. Wird der Service Worker später fertig, stellt
   `start()` den Tab still um, ohne „Neue Version verfügbar“ zu melden. Bewusst kein Abmelden des Service Workers: das
   kostete die Push-Anmeldung und die Offline-Fähigkeit.
4. Server nicht erreichbar → nichts laden, Meldung `app.notFound.updateFailed`, Knopf wieder frei.

Keine Schleife: von selbst lädt nur der gesperrte Versuch oben, sonst nur ein Klick, je Klick höchstens einmal.
`activateAndReload()` (ohne Warten) bleibt für das Neuladen nach einem Server-Neustart (siehe unten).

Ohne Service Worker (LeagueHub): `SwUpdate` ist in beiden Diensten optional injiziert, `canTry()` ist `false`, es zählt nur
die Server-Version, „Aktualisieren“ ist ein einfacher Reload. Spec `src-leaguehub/app/not-found-ohne-service-worker.spec.ts`.

`version.json` wird in die Projekte `app` und `leaguehub` kopiert (angular.json; `changelog.json` nur nach `app`), die Server-Prüfung
greift also auch in LeagueHub. Turnierseite und KidHub (Nicht-gefunden-Seite seit 1.192.0, KidHub mit `KID_NOT_FOUND_STYLES`) haben kein
`version.json`, aber einen Service Worker: Dort greifen das einmalige Neuladen und der Hinweis ohne Versionsnummer. ClubHub hat beides
nicht und zeigt nur die normale Seite.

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
  unverändert an Angulars Standard-Handler. Kam der Fehler aus einer Navigation, steht vor dem Neuladen deren Ziel samt
  Query und Fragment in der Adresszeile (sonst landete ein Teilen-Link beim ersten Laden auf `/`). Beim ersten
  Laden kommt das Ziel auch dann hinein, wenn die Sperre das Neuladen verhindert: F5 öffnet dann den Link. Den Reload kapselt das Token `PAGE_RELOADER` (Specs ersetzen ihn).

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
