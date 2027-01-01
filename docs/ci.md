# CI/CD (GitHub Actions)

> Ausgelagert aus `CLAUDE.md` am 2026-10-11 (Abschnitt „Arbeitsweise“).

- **CI/CD**: Docker-Images werden nach Push automatisch gebaut (GitHub Actions). Kein manueller Build nötig.
  Seit 0.434.2 laufen Test- und Build-Jobs **pfadgefiltert** (`.github/filters.yml`, von `test.yml` UND
  `docker.yml` gelesen): ein Push startet nur, was er berührt. Zwei Regeln hängen an Tests
  (`CiWorkflowTests`): ein **Tag-Lauf baut immer alle sechs Images** (`:latest` entsteht nur dort), und der
  `turnier`-, `kidhub`-, `leaguehub`- und `clubhub`-Filter enthalten den GETEILTEN Frontend-Code (alle Angular-Projekte importieren aus `src/app`).
  Ein neuer Job braucht also einen Filter — ein Tippfehler im Namen ist ein leerer Output und damit ein
  Job, der ab da nie mehr läuft.
  **Nur Release-Tags** (Codereview W2, I1-004): `docker.yml` startet nur bei `vX.Y.Z` (vorher `v*`), und der
  `changes`-Job bricht jeden Tag-Lauf ab, dessen Commit nicht auf `origin/master` liegt (`git merge-base
  --is-ancestor`). `:latest` hängt allein an dessen Output `release` — ein Sicherungs-Tag wie `vorher-umbau`
  auf einem Branch baut also nichts mehr und landet nie auf Prod. Also: erst master pushen,
  dann taggen.
  **Handstart** (seit 0.453.3): `gh workflow run docker.yml` baut ALLE Images und lässt vorher ALLE
  Tests laufen — bei `workflow_dispatch` bleibt der Filter-Schritt aus (dorny hielte master gegen master
  und setzte jeden Filter auf `false`), die Job-Bedingungen fangen den Fall über `github.event_name` ab.
  Gebraucht, wenn ein Image ohne Änderung im Repo neu entstehen soll (neues Basis-Image, verlorenes `:dev`). Der Handstart auf
  master schiebt `:dev`, nicht `:latest`.
  **Vergleichsstand des Pfadfilters**: Auf master vergleicht der Filter mit dem Commit des letzten GRÜNEN master-Laufs von
  `docker.yml` (Push oder Handstart) — dort sind die Images wirklich entstanden —, nicht mit dem Vorgänger des Pushes. Nach einem
  roten oder ersetzten Lauf baut der nächste Push also dessen Bereiche mit. `scripts/ci-filter-base.sh` (Schritt `base` im Job
  `changes`, vorhandenes Recht `actions: read`) fragt höchstens dreimal nach; ist kein Stand sicher zu bestimmen (kein grüner Lauf,
  API gestört, Commit nicht holbar), gibt es `all` aus, und der Lauf baut und testet alles. `test.yml` bekommt denselben Stand als
  Eingabe `filter-base`, damit kein Image ohne seine Tests entsteht. Tag und Handstart vergleichen nichts, Pull Requests wie bisher
  mit ihrer Basis. Wächter: `CiFilterBaseTests`, `scripts/tests/test_ci_filter_base.sh`. `diagram-worker.yml` und `board-train.yml`
  filtern mit `on.push.paths` (GitHub vergleicht nur den Push): dort nach einem roten Lauf „Re-run“ oder Handstart.
  **Downloads beim Bauen**: jeder `curl` in Dockerfiles, Workflows und Actions trägt `--retry 5 --retry-delay 5
  --retry-all-errors --connect-timeout … --max-time …`; `git clone`, `gh release download` und die `maia-model/fetch.sh`
  (busybox-`wget` wiederholt nicht selbst) laufen in einer Schleife mit höchstens fünf Versuchen. Prüfsummen bleiben Pflicht. Wächter:
  `CiDownloadTests`, `scripts/tests/test_maia_fetch.sh`. Der Ausroll-Webhook wird bewusst nicht wiederholt.
  **Vorbau + Umhaengen** (seit 0.494.1): `prebuild-api`/`-frontend`/`-turnier`/`-kidhub`/`-leaguehub`/`-clubhub` in `docker.yml` bauen die
  Images schon parallel zu den Tests und pushen sie unter einem Hilfs-Tag `ci-<run_id>`. Die Jobs hinter
  dem Gate bauen GAR NICHT mehr — sie haengen per `docker buildx imagetools create` nur die echten Tags
  (`:dev`/`:latest`/Semver) an dasselbe Image, eine Registry-Operation von Sekunden. Der Zwischenschritt
  ueber einen Schichten-Cache (v0.493.3) war gemessen wirkungslos: der Export der .NET-SDK-Stage nach
  `type=gha,mode=max` kostete mehr als der Build (Vorlauf 4:00 fuer einen 1:44-Build), der Cache war
  1:12 nach dem Start von `build-api` fertig, und der Lauf blieb bei 4:43 statt 5:04.
  Vier Regeln haengen an `CiWorkflowTests`: der Vorbau pusht NUR `ci-*` (niemals `:dev`/`:latest`/Semver —
  sonst zeigten die Tags, die der Deploy liest, auf ungetesteten Code), er wartet NICHT auf
  `tests`, er laeuft bei Tag UND Handstart mit (sonst faellt der Build-Job mangels `needs` aus → kein
  `:latest`, kein Release, obwohl alles gruen ist), und hinter dem Gate steht `imagetools create` statt
  `build-push-action`. Ein uebriggebliebener `ci-*`-Tag ist ein Lauf mit roten Tests; Wegraeumen ist
  Kosmetik und gehoert in einen eigenen zeitgesteuerten Workflow, nicht hierher.
  **Test-Gate parallel** (seit 0.803.5/0.804.0, gemessen 7:10 → 5:44 vor der zweiten Stufe): die Integrations-DB
  (`test-rookhub-integration`) läuft per `--tmpfs` im RAM (InnoDB fsynct bei jedem DDL). Die Migrationen laufen einmal je
  Testprozess in ein Vorlage-Schema, jede Fixture kopiert es (`MariaDbTemplate`; `MariaDbTemplateTests` vergleicht die Kopie
  mit einem migrierten Schema). Die Testjobs übersetzen die API mit `-p:SlimMigrations=true`, die Images nicht; die Migrations-Tests stehen in drei Klassen (xUnit: Tests einer Klasse seriell, Klassen
  parallel). `build-frontend` prüft nur `app` + Linter, `build-frontend-hubs` die vier Hubs. `test-rookhub` ist
  eine Matrix aus zwei Hälften: `scoresheet-accounts` (die langsamsten Klassen, je 30–70 s) und `rest` = deren
  exakte Verneinung. Wächter in `CiWorkflowTests`: jedes Angular-Projekt wird in einem der Frontend-Jobs getestet
  und gebaut, und die zweite Unit-Hälfte ist die Verneinung der ersten (deren Bereiche müssen als Testordner
  existieren). Ein neuer langsamer Bereich → in die erste Hälfte aufnehmen, die zweite wird mitgeändert.
  **Ein Pflicht-Check für Pull Requests**: `tests-ok` in `test.yml` wartet auf alle Test- und Build-Jobs und ist rot,
  sobald einer rot oder abgebrochen ist; übersprungen (Pfadfilter, `already-green`) zählt als gut. Der Branch-Schutz
  verlangt nur ihn. Neuer Job in `test.yml` → auch in dessen `needs` (`CiWorkflowTests.SummaryCheck_…`). In
  `docker.yml` heißt derselbe Job `tests / tests-ok`.
  **GitHub-Release je Tag** (seit 0.804.0): `github-release` in `docker.yml` legt nach allen Image-Jobs einen
  Release an, Text = Changelog-Einträge seit dem vorigen Versions-Tag (`scripts/release-notes.mjs`, Test in
  `scripts/tests/test_release_notes.sh`). APK + AAB wandern vom bisherigen Latest-Release mit — `/install` lädt
  `releases/latest/download/app-release-signed.apk`, ein Latest ohne die Datei wäre ein toter Link.
  **Tag-Lauf spart schon gruene Tests** (seit 0.932.2): Der `changes`-Job (Schritt `green`) sucht den letzten
  erfolgreichen master-push-Lauf desselben Commits und gibt die Test-Jobs weiter, die dort wirklich grün waren;
  `test.yml` lässt genau die aus (`already-green`). Vom Pfadfilter ausgelassene Jobs zählen nicht und laufen im
  Tag — ein früherer roter oder ersetzter Push kann deren Bereich ungetestet geändert haben. Kein fertiger grüner
  Lauf, API-Fehler oder Handstart: alle Tests laufen. Die sechs `build-*`-Jobs haben `timeout-minutes: 10`.
  **Jeder Job hat `timeout-minutes`** (R1-007, `CiWorkflowTests.EveryJob_HasATimeout`; ausgenommen nur `uses:`-Aufrufe
  wiederverwendbarer Workflows): Tests/Frontend-Build 30, Crawler-Vertrag 20, Engine-Provider 15, Vorbau 20, Image-Tags
  10, `changes`/Meldungen 5, Audit 15, Android 30/15/10 — großzügig über den gemessenen Laufzeiten (≤ 6 min), damit ein
  Hänger die Concurrency-Gruppe nicht 6 h hält.
  **Ein Lauf je bewegliches Tag** (Codereview I1-012): `docker.yml` hat `concurrency: { group: docker-${{ github.ref_type }},
  cancel-in-progress: false }`. `:dev` hängt nur ein master-Lauf um, `:latest` nur ein Tag-Lauf; ohne Gruppe gewann der
  zuletzt fertige Lauf, ein älterer Stand konnte einen neueren überschreiben. Gruppe am
  `ref_type`, weil zwei Tags kurz nacheinander verschiedene Refs haben, aber beide `:latest` schreiben. Laufende Läufe
  werden nie abgebrochen; GitHub hält je Gruppe höchstens einen wartenden Lauf und ersetzt ihn durch einen neueren —
  wird so ein master-Lauf ersetzt, baut der neuere dessen Bereiche mit (Vergleichsstand oben).
  `CiWorkflowTests.DockerWorkflow_SerializesRunsPerRefType` hält es fest.
  **Ausrollen per Webhook** (`deploy.yml`): startet per `workflow_run` nach einem GRÜNEN Lauf von `docker.yml` und ruft einen
  Arcane-Webhook auf (Secrets `DEPLOY_WEBHOOK_DEV`/`DEPLOY_WEBHOOK_PROD`, jeweils die ganze Adresse). master → Dev sofort,
  Tag `vX.Y.Z` → Prod sofort, ohne Freigabe: **ein Tag geht nach dem Build live**, nicht erst nachts.
  Eigener Workflow, damit ein hängender Webhook weder die Gruppe `docker-tag` aufhält noch den Build rot färbt.
  Von außen erreichbar ist nur `POST https://deploy.oberschmid.homes/api/webhooks/trigger/<token>` (NPM, alles andere 404).
  Watchtower läuft nicht mehr; ohne Webhook-Lauf rollt nichts aus.
  **Form aller Workflows** (Codereview I1-018, `CiWorkflowTests` hält sie fest): oben `permissions: {}`, Rechte nur je
  Job; jede Action per Commit-SHA mit Versionskommentar, eine Action = ein SHA in allen Dateien (beim Anheben alle
  gemeinsam); `node-version` = Major aus `src/frontend/Dockerfile`.
  **.NET-SDK aus dem Build-Feed** (0.838.1): die Test- und Audit-Jobs holen das SDK über die eigene Composite-Action
  `.github/actions/dotnet-sdk` (Eingabe `channel`, Vorgabe `10.0`) statt über `actions/setup-dotnet`. Dessen Skript löst
  `10.0.x` über den Kurzlink `aka.ms/dotnet/10.0/…` auf, und der zeigte am 25.10.2026 auf `dotnetorigin.blob.core.windows.net`
  mit „409 Public access is not permitted“ — vier Test-Jobs rot, bevor ein Test lief, Tag v0.838.0 ohne Images. Die Action
  nimmt ein vorinstalliertes SDK des Kanals, sonst liest sie `Sdk/<Kanal>/latest.version` von `builds.dotnet.microsoft.com`
  und ruft `dotnet-install.sh --version <genau>` auf — mit genannter Version steht aka.ms nicht mehr in dessen Quellenliste
  (Feed + `ci.dot.net/public`). Framework-Bump = `channel` in `test.yml` (3×) und `audit.yml` heben;
  `DeploymentConfigTests.TestWorkflow_PinsDotnet10_AndRunsFrontendSpecs` hält Action, Kanal und Quelle fest; `.github/actions/**`
  steht in jedem Pfadfilter mit CI-Dateien.
  **Skript-Tests** (Codereview I1-015): Job `test-scripts` in `test.yml` führt jeden Test unter `scripts/tests/` aus
  (bash bzw. python3, ohne Container/Netz, `timeout-minutes: 5`). Ein neuer Skript-Test braucht dort eine eigene
  `- run:`-Zeile — `CiWorkflowTests.EveryScriptTest_RunsInTheTestWorkflow` prüft das.
  Dort läuft auch `.claude/skills/ui-design-check/skripte.test.mjs`: bekommt `build-frontend` oder `build-frontend-hubs`
  einen neuen Befehl, muss ihn auch `pruefkette.sh` (die lokale Kette vor dem Push) kennen, sonst ist der Test rot.
  **Lokal nachspielen**: `.claude/skills/ui-design-check/pruefkette.sh` führt die Frontend-Jobs, die Sweep-Tests und
  die Backend-Tests nacheinander aus und nennt am Ende alle roten Schritte; `--nur … --nach <ordner>` wiederholt
  einzelne, `--pruefe-stand` belegt vor dem Push, dass jeder Schritt zuletzt grün war und seither nichts geändert wurde,
  was ihn betrifft (`--help`). Integrations-, Skript- und Engine-Tests gehören nicht dazu.
  **Werkzeuge mitbauen** (Codereview A6-011, Zerlegung Z17): `test-rookhub` baut in der Hälfte `rest` nach den
  Tests `tools/LibraryImport` und `tools/ScoresheetBench` (`dotnet build`, Sekunden — die API ist dort schon gebaut).
  Beide referenzieren die API, gehen aber in kein Image; vorher fiel ein Bruch erst beim nächsten Lauf von Hand auf.
  Ihre Ordner stehen im `api`-Filter (eine Änderung NUR am Werkzeug startet damit Tests und `prebuild-api` — das Image
  bleibt inhaltlich gleich). `CiWorkflowTests.EveryDotnetTool_IsBuiltInTheTestGate`: jedes `tools/<Name>/*.csproj`
  braucht eine `- run: dotnet build tools/<Name>`-Zeile im Job und `'tools/<Name>/**'` im `api`-Filter.
  **Crawler-Vertrag** (Codereview I2-010): Job `test-crawler-contract` (zuletzt getaggter Crawler,
  `CrawlerContractTests` mit `CRAWLER_REPO`) ersetzt `test-crawler`; der Filter `crawler` = die Leser des Vertrags.
  **Melden statt still** (Codereview I1-014): der nächtliche E2E-Lauf und der Montags-Audit melden sich über
  `.github/scripts/ci_alert.sh` in Discord (Secret `DISCORD_CI_WEBHOOK`). Die Audit-Scans werden bei Befund rot (der
  Job bleibt dank `continue-on-error` grün), der Job `melden` läuft nur beim `schedule`-Lauf. Geprüft wird jede
  `requirements*.txt` im Repo (pip-audit): die aiohttp-Fassung des Engine-Providers steht in
  `engine-provider/requirements.txt` (Image, CI und Audit lesen sie dort, nicht mehr im Dockerfile), die der
  Wartungs-Skripte in `scripts/requirements.txt` (Codereview I1-011).
  **Zufällig ausfallende Tests** (#50, `flaky-tests.yml`, sonntags + von Hand): Oberflächen- und Server-Tests laufen auf master
  mehrmals, die Oberfläche jedes Mal in anderer zufälliger Reihenfolge, LeagueHub und ClubHub zusätzlich mit verzögertem
  Stylesheet und verzögerten Schriften. Blockiert nichts. Der Job `bericht` schreibt eine Liste in die Zusammenfassung des Laufs (Test, wie oft
  rot, Startwert; `scripts/flaky_report.py`) und meldet einen Fund des geplanten Laufs über `ci_alert.sh`. Einen Lauf
  wiederholen: `KARMA_SEED=<Startwert> npx ng test <Projekt> --watch=false`, mit `KARMA_DELAY_MS=300` verzögert (beide in
  `karma.conf.js`). In jedem Lauf rot heißt kaputt, nicht zufällig.
  **Laufende API-Fassung** (Codereview I1-017): das API-Image trägt `BUILD_GIT_SHA`/`BUILD_GIT_REF` (Build-Args aus
  `prebuild-api`); `GithubActionsService` meldet für rookhub `ApiSha`/`ApiRef` getrennt vom Frontend (`RunningSha`).
  **Frontend-Linter** (Codereview F8-004): `npm run lint` in `src/frontend/app` (`eslint.config.mjs`; Regeln mit
  Bestand `'warn'`, Regeln ohne Bestand `'error'`; die CI hält die Zahl je Regel mit der Ratsche unten). Worktrees mit `node_modules`-Symlink auf eine andere
  Kopie brauchen dafür erst `npm ci`.
  **E2E-Abdeckung** (`e2e.yml`, nachts + von Hand, `bash scripts/e2e.sh`; Spec-Dateien in `src/frontend/app/e2e/`):
  Puzzles und Züge am Brett (`puzzles`, `puzzle-moves`, `viz-mobile`), Dashboard, Offline, Analyseraum, „Brett drehen“
  (`board-flip`), Kurse samt Woodpecker und Kalkulations-Modus (`courses`), Repertoire mit Wiederholung und Gesamtbaum
  (`repertoire`), Partien hochladen/korrigieren/löschen/Fehler nachspielen (`games`), Teilen-Links ohne Anmeldung
  (`share-links`), Rechte, fremde Daten und Admin-Bereich (`permissions`), Anmeldung (`auth`). Eine neue Spec-Datei läuft
  erst mit, wenn sie in `playwright.e2e.config.ts` UND `playwright.config.ts` unter `testMatch` steht. Bekannte
  Produktfehler liegen als `test.fixme` in den Dateien.

## ESLint-Ratsche (Frontend, Codereview F8-004 Phase 2 + 3)

`build-frontend` in `test.yml` prüft nach `npm ci` mit `node scripts/eslint-ratchet.mjs` (aus `src/frontend/app`),
dass **keine ESLint-Regel mehr Meldungen hat als in `src/frontend/app/eslint-baseline.json`** steht. Die Regeln selbst
bleiben `'warn'` (`eslint.config.mjs`), der Bestand (Stand 24.10.2026: 1 222 Meldungen, davon 522 `prefer-inject`,
383 `prefer-signals`, 137 `prefer-on-push`) bleibt stehen — er darf nur nicht wachsen. Der Schritt hat bewusst KEIN
`continue-on-error`; die Tabelle Regel | Baseline | jetzt | Δ landet in der Job-Summary. Davor läuft
`node --test scripts/eslint-ratchet.test.mjs` (die Vergleichslogik, Sekunden). `CiWorkflowTests` hält fest: Schritt
ohne `continue-on-error`, Baseline gültig (ganze Zahlen ≥ 0, sortiert, im Skript-Format), Konfiguration, Baseline und
`scripts/**` im `frontend`-Filter, und `'error'` nur für Regeln mit Baseline 0.

- **Rot?** Die Ausgabe nennt Regel, Baseline → jetzt und alle Dateien mit Treffern dieser Regel (die neue Stelle ist
  meist die eigene geänderte Datei). **Die Stelle fixen, nicht die Baseline heben.** Lokal: `npm run lint:ratchet`.
- **Warnungen abgebaut?** `npm run lint:ratchet:update` schreibt die kleineren Zahlen in die Baseline (senkt nur; eine
  gestiegene Regel bleibt stehen, das Skript endet dann mit 1) und gehört in denselben Commit — sonst kann der nächste
  den Abbau unbemerkt wieder auffüllen. Gesunkene Zahlen ohne Update bleiben grün (Hinweis „Baseline kann gesenkt werden").
- **Anheben** nur mit `node scripts/eslint-ratchet.mjs --update --force` und Begründung im Commit (z. B. eine neue
  Regel mit Bestand bewusst aufgenommen). Eine Regel ohne Baseline-Eintrag zählt wie Baseline 0; Meldungen ohne Regel
  (Parse-Fehler) laufen unter `(Parse-Fehler)` und sind damit immer rot.
- **Phase 3 (aktiv seit 26.10.2026):** Regeln mit Baseline 0 stehen in `eslint.config.mjs` auf `'error'` (zweiter
  Block) — `npm run lint` ist dann schon lokal rot, nicht erst die Ratsche. Beim Einführen hatte keine der sieben
  Stilregeln 0 (Stand 26.10.: 509 `prefer-inject`, 382 `prefer-signals`, 136 `prefer-on-push`, 79
  `no-empty-function`, 57 `no-empty`, 21 `no-explicit-any`, 7 `no-console`); auf `'error'` stehen deshalb 15 Regeln,
  die beim Einführen 0 Treffer hatten und den sauberen Stand festhalten: `prefer-standalone`,
  `use-lifecycle-interface`, `contextual-lifecycle`, `no-empty-lifecycle-method`, `no-inputs-/no-outputs-metadata-property`,
  `no-output-on-prefix`, `no-output-rename` (Angular), `no-alert` (Rückfragen nie nativ, F8-005), `no-eval`,
  `no-implied-eval`, `no-new-func`, `no-debugger`, `no-var`, `@typescript-eslint/ban-ts-comment`. Sinkt eine
  `'warn'`-Regel auf 0, meldet die Ratsche „kann in eslint.config.mjs auf 'error'“: dann Baseline senken
  (`npm run lint:ratchet:update`) und die Regel im selben Commit umstellen. Neue `'error'`-Regel = Zeile mit 0 in
  `eslint-baseline.json` (`CiWorkflowTests` verlangt sie).

## Changelog als Daten (Codereview F8-008)

Die Pflege bleibt: Einträge oben in `src/frontend/app/src/environments/changelog-data.ts`, `APP_VERSION` in
`changelog.ts`. Ausgeliefert wird das Changelog aber nicht mehr als Code (früher dynamic `import()` → ~2,2 MB-Lazy-Chunk
unter `/*.js` in der prefetch-Gruppe `app` des Service Workers, nach JEDEM Release auf jedem installierten Gerät neu
geladen), sondern als Daten: `scripts/changelog-json.mjs` schreibt `generated/changelog/changelog.json` (nicht
eingecheckt), `angular.json` kopiert es im Projekt `app` nach `/assets/changelog.json`, `ngsw-config.json` führt es in
der eigenen Gruppe `changelog` (`installMode`/`updateMode` `lazy`), und das Overlay (`shared/app-footer`) holt es per
`HttpClient` erst beim Öffnen. nginx liefert `/assets/` mit `no-cache, must-revalidate` (ETag → 304).

- Erzeugt wird das JSON im **Dockerfile** (`RUN node scripts/changelog-json.mjs` vor `ng build`) und im Gate
  (`build-frontend`, Schritt „Changelog als Daten“: `node --test scripts/changelog-json.test.mjs` + Erzeugen vor
  `ng build app`; danach prüft „Changelog-JSON im Bundle, lazy im Service Worker“ Datei und Gruppe). Lokal erzeugen
  `npm start`/`npm run build` (pre-Skripte) oder `npm run changelog:json`; ein nacktes `npx ng build app`/`ng serve`
  ohne das JSON baut trotzdem, das Overlay bleibt dann nur leer.
- `ng build app` prüft `changelog-data.ts` weiter (die Datei steht in `tsconfig.app.json` unter `files`): ein gerades
  `"` im Prosatext bleibt ein Build-Fehler, die Regel in `.claude/rules/changelog.md` gilt unverändert.
- Niemand importiert `changelog-data.ts` (auch nicht per `import()`): Wache `src/app/changelog-bundle.spec.ts`.
  `CiWorkflowTests.Changelog_ShippedAsDataInALazyServiceWorkerGroup` hält Dockerfile, Gate-Schritte, SW-Gruppe,
  `.gitignore` und `tsconfig.app.json` fest. `scripts/release-notes.mjs` und `.github/scripts/changelog_discord.py`
  lesen unverändert `changelog-data.ts`.

## stylelint-Ratsche (Frontend, Codereview F8-003)

Fest verdrahtete Farbwerte: beim Review ~580 Hex-Werte in Komponenten-Styles, dieselbe Bedeutung in bis zu sechs
Varianten, keine dunkelmodus-fähig. Die semantischen Tokens stehen in `src/frontend/app/src/_tokens.scss`
(`var(--rh-error)` …); die Ratsche verhindert, dass der Bestand wächst — **keine Massenumstellung**.

- `stylelint.config.mjs` (devDependencies `stylelint` + `stylelint-config-standard-scss`, Versionen fest; nur
  `postcss-scss` als Syntax, KEIN Standard-Regelsatz): `color-no-hex` (jeder Hex-Wert, der grobe Zähler) und
  `declaration-property-value-disallowed-list` für `color`/`background*` mit Hex OHNE `var(` im Wert (die scharfe
  Regel: genau die Stellen, die im Dunkelmodus unlesbar werden). `src/_tokens.scss` ist ausgenommen.
- `scripts/stylelint-ratchet.mjs` lintet `src*/**/*.scss|css` UND die Inline-Styles der Komponenten (`styles: [`…`]`
  in `*.ts`, per `extractInlineStyles` herausgezogen, Zeilen auf die `.ts`-Datei bezogen; Literale mit `${…}` werden
  übersprungen). Vergleich/Update/Baseline-Format teilt es mit der ESLint-Ratsche. Nicht erfasst: `style="…"` in
  Templates und `[style.color]`-Bindungen.
- Baseline beim Einführen (26.10.2026, `stylelint-baseline.json`): `color-no-hex` 539,
  `declaration-property-value-disallowed-list` 244 (783 Meldungen in 103 Dateien, 252 Style-Blöcke).
- `build-frontend` in `test.yml`: `node --test scripts/stylelint-ratchet.test.mjs`, dann
  `node scripts/stylelint-ratchet.mjs --summary "$GITHUB_STEP_SUMMARY"` (Tabelle in der Job-Summary, kein
  `continue-on-error`). `CiWorkflowTests.FrontendStylelint_RatchetBlocksTheGate` hält Schritt, feste Versionen,
  Filter und Baseline fest. Lokal: `npm run lint:css:ratchet`; nach Abbau `npm run lint:css:ratchet:update` (senkt
  nur; Anheben `--update --force` mit Begründung). Rot = Farbe aus einem Token nehmen, nicht die Baseline heben.
