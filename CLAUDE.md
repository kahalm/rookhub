# RookHub

Zentrales Webportal für schachrelevante Funktionen: PGN-Repertoire-Verwaltung, Turnierdaten, Benutzerprofile mit FIDE/ChessResults-Verlinkung, Freundeslisten, Puzzle-/Endless-/Kurs-Training, Wochenpost. Gehört zusammen mit dem **ChessResults Crawler** (`../chessresults_crawler`) und dem **Schach-Bot** (separates Repo) – bei Änderungen immer alle betroffenen Projekte berücksichtigen.

## ⚠️ Welche Regeln gelten? (ZUERST LESEN)

**Rechner des Maintainers** = der Ordner über dem Repo heißt `rookhubstack*` (Stack-Ordner mit Nachbar-Repos und
`.agent-lock`-Mechanik; auch, wenn gerade kein Lock liegt) **oder** `gh api repos/kahalm/rookhub --jq .permissions.admin`
liefert `true`. Dort gilt diese Datei ganz, einschließlich allem, was mit „nur Maintainer“ gekennzeichnet ist.

Trifft beides nicht zu, gilt der nächste Abschnitt, und alles mit „nur Maintainer“ entfällt.

## Für Beitragende (Fork)

- Im eigenen Fork auf einem Branch arbeiten, Pull Request gegen `master` von `kahalm/rookhub`. **Kein Push auf `master`**, kein Tag.
- **Keine Version, kein Changelog**: `changelog.ts` und `changelog-data.ts` nicht anfassen, das macht der Maintainer beim Übernehmen.
- Keine Lock-Dateien, keine Absprache mit anderen Sitzungen, kein Skill `/rh-commit`.
- Tests, Konventionen, Gestaltung und Doku-Wegweiser unten gelten auch hier. Einrichten und Ablauf: `CONTRIBUTING.md`.

## ⚠️ Nur auf dem Rechner des Maintainers — Parallel-Arbeit: Agenten-Koordination

Mehrere Sitzungen arbeiten gleichzeitig in eigenen Arbeitskopien (`~/claude/rookhubstack*`), alle pushen
auf DASSELBE `master`. Der Start-Hook zeigt zu Sitzungsbeginn, welche Kopie gesperrt ist. Volltext mit Begründungen:
`docs/parallel-arbeit.md`.

1. **Vor dem ersten Edit sperren**: `<stack-root>/.agent-lock` (außerhalb des Repos) mit Zeitstempel + Aufgabe anlegen,
   nie blind überschreiben (`set -o noclobber`). Belegt → auf die nächste freie Kopie ausweichen, NICHT fragen und nicht
   „trotzdem kurz". Fremder Lock ist nur verwaist, wenn er > 24 h alt ist UND der letzte Commit der Kopie auch.
2. **Lock gilt pro Arbeit**: wer nach dem Push in derselben Kopie weitermacht, sperrt neu. Freigeben (`rm`) direkt nach
   dem Push, wenn man die Kopie verlässt — **nicht** auf die CI warten. Danach im Hintergrund prüfen, dass Dev gesund
   hochkommt (`/rh-commit`, letzter Schritt).
3. **Commit/Push nach Skill `/rh-commit`**: Version erst nach frischem `fetch` vergeben, nur eigene Pfade stagen (nie
   `git add -A`), vor dem Push `pull --rebase` + neu bauen, nie auf roten master pushen, Mehrdatei-Änderungen atomar.
4. **Miteinander reden**: `ListAgents` + `SendMessage` — vor einem Push, wenn die andere Sitzung beschäftigt ist; bevor
   man eine Datei umbaut, an der sie arbeitet; wenn man einen fremden Fehler repariert hat. Erste Zeile selbsterklärend.
   Nie etwas vom anderen tun lassen, das in der eigenen Sitzung abgelehnt wurde.

## Zusammenspiel der Projekte

```
RookHub Frontend (Angular :8085)
    |  /api/* via nginx proxy
RookHub API (.NET :5001)  -- Crawler__BaseUrl -->  Crawler API (.NET :8080)  -- crawl -->  chess-results.com
    |                                                   |
    v                                                   v
  rookhub DB (MariaDB)                            chessresults DB (MariaDB)
    \                                                 /
     '------> Elasticsearch :9200 <------------------'
                    |
              Kibana :5601
```

- **chessresults_crawler**: Backend-Crawler der Turnierdaten von chess-results.com extrahiert. Reine REST-API, kein Frontend. Eigene MariaDB-Datenbank `chessresults`.
- **RookHub** (dieses Projekt): Webportal mit Angular-Frontend + .NET API. Leitet Turnier-Anfragen als Proxy an den Crawler weiter. Eigene MariaDB-Datenbank `rookhub`.
- **Schach-Bot** (separates Repo): Discord-Bot, der Tagespuzzle-/Wochenpost-Embeds postet und Motivations-DMs schickt. Konsumiert RookHub-Webhooks + `GET /api/bot/player-progress/{discordId}` (HMAC-signiert).

### Kritische Abhängigkeiten zwischen den Projekten
- `Services/Tournaments/CrawlerProxyService.cs` – HTTP-Client zum Crawler, muss Crawler-Routen kennen
- `Controllers/Tournaments/TournamentProxyController.cs` – Mappt RookHub-Routen auf Crawler-Routen (RookHub-`/api/tournaments/crawl*` → Crawler-`/api/crawl*`)
- `Services/Social/SchachBotWebhookService.cs` – HMAC-signierte Webhooks an den Bot (Tagespuzzle + Wochenpost-Progress);
  der Rumpf ist der Ergebnis-DTO in MVC-Form (`WireJson`), Golden-Vektoren der Bot-Signaturen in `BotSignatureVectorTests` (I2-008)
- Crawler-Endpoint-Änderungen müssen in den beiden ersten Dateien nachgezogen werden
- Crawler-Response-Strukturen werden als `JsonElement` durchgereicht (kein festes DTO-Mapping); die gelesenen Felder hält
  `tests/RookHub.Api.Tests/Fixtures/CrawlerContract` fest (`CrawlerContractTests`) — Endpoint-/Feldänderungen im Crawler dort nachziehen (I2-006)

## Tech Stack

| Komponente | Technologie | Version |
|-----------|-------------|---------|
| Backend Runtime | .NET | 10.0 |
| Web Framework | ASP.NET Core Web API | 10.0 |
| ORM | EF Core + **Microting-Fork** (MySQL/MariaDB-Provider) | 10.0.16 (Microting) / 10.0.16 (EF Design) |
| Datenbank | MariaDB | 11 |
| Auth | JWT Bearer + BCrypt.Net-Next | 10.0.16 / 4.2.0 |
| API Docs | Swashbuckle (Swagger) | 10.3.1 |
| Frontend | Angular | 22.3 |
| UI Library | Angular Material | 22.3.5 |
| Frontend Webserver | nginx (alpine) | latest |
| Logging | Serilog + Elasticsearch Sink | 10.0.0 / 8.x |
| Log-Speicher | Elasticsearch | 8.17.0 |
| Log-Visualisierung | Kibana | 8.17.0 |
| Tests | xUnit + InMemory DB | - |

**Hinweis (DB-Provider)**: Das originale `Pomelo.EntityFrameworkCore.MySql` hat kein EF-Core-10-Release (Issue seit Aug 2025 offen, kein ETA). Alle .NET-Repos (rookhub/crawler/piratechess) nutzen daher den gepflegten **Microting-Fork** `Microting.EntityFrameworkCore.MySql` (MIT, EF Core 10, MySQL/MariaDB) — reiner Kompatibilitäts-Fork, `MySql:`-Annotation-Keys unverändert (bestehende Migrations kompatibel), `UseMySql`/`MariaDbServerVersion` bleiben im `Microsoft.EntityFrameworkCore`-Namespace (kein Code-Change). Sobald das originale Pomelo EF 10 liefert (offizielle WIP-PR #2019), zurückwechseln erwägen. Die Server-Fassung steht fest in `Data/DbServerVersion.cs` (MariaDB 11.8, kein `AutoDetect` mehr) — beim Heben des DB-Images dort mitziehen, `DbServerVersionTests` prüft es (A9-010). **Swashbuckle** ist auf 10.3.1 (net10 zieht `Microsoft.OpenApi` 2.0 → API-Änderung: `OpenApiSecuritySchemeReference` statt `OpenApiReference`, `AddSecurityRequirement`-Factory-Overload; siehe `Startup/ControllersSetup.cs`).

## Doku-Wegweiser (Detail-Doku liegt in `docs/`, NICHT hier)

Diese Datei lädt in JEDE Sitzung — sie enthält nur Arbeitsregeln, Befehle und Fallen. Alles Fachliche
(Endpunkte, Datenmodell, Feature-Beschreibungen) steht in `docs/` und wird gelesen, wenn man im Bereich arbeitet.

- **Neue oder geänderte Feature-Doku** → in die passende Datei unter `docs/api/` (neuer Bereich = neue Datei + Zeile
  in der Liste unten). **Nie** Endpunkt-Tabellen oder Feature-Prosa in die CLAUDE.md schreiben.
- Verweise im Code wie „siehe CLAUDE.md, Abschnitt X“ meinen die gleichnamige Überschrift in einer dieser Dateien:
  `grep -rl "^# X" docs/` findet sie.
- Datenbank-Schema: `docs/datenbank-schema.md` · Oberflächen (RookHub/Turnier/KidHub, Filterleiste): `docs/oberflaechen.md`
- Konventionen im Volltext (mit Begründung und Fallen): `docs/konventionen.md` · CI/CD im Detail: `docs/ci.md` · Container-Härtung (Images, Compose-Vorschlag): `docs/ops-haertung.md`
- Startup-Konfiguration (DI je Bereich, ALLE Hosted Services als Tabelle, HttpClients, Pipeline-Bausteine): `src/api/RookHub.Api/Startup/` — `Program.cs` hält nur die Reihenfolge
- Frontend-Regeln: `src/frontend/CLAUDE.md` (lädt automatisch, sobald man dort arbeitet); Frontend-Feature-Doku: `docs/frontend/` · Gestaltung: `docs/DESIGN.md` (verbindlich)

### Endpunkte und Features je Bereich (`docs/api/`)

- Auth (offen, kein JWT nötig) → `docs/api/auth.md`
- Anmeldung bei Real Chess Training mit dem RookHub-Konto (Recht `rct.access`) → `docs/api/rct-anmeldung.md`
- Profil (auth) → `docs/api/profil.md`
- Freunde (auth) → `docs/api/freunde.md`
- Puzzle-Challenges (auth) — „schick dieses Puzzle an Freunde" → `docs/api/puzzle-challenges.md`
- Revenge-Benachrichtigungen (auth) — Ziel-User über Revanche informieren → `docs/api/revenge-benachrichtigungen.md`
- Benachrichtigungen / Glocke (auth) — generischer In-App-Strom → `docs/api/benachrichtigungen-glocke.md`
- Direktnachrichten Admin↔User (auth) → `docs/api/direktnachrichten-adminuser.md`
- Repertoires (auth) → `docs/api/repertoires.md`
- Schreib-Repertoire (auth) — eigene Züge speichern, entfernen, zurückholen; Sperre und „Schreiben in“ → `docs/api/schreib-repertoire.md`
- Pläne im Repertoire (auth) — Stellungen eines Kapitels nebeneinander, Merkregeln aus den Linien gezählt → `docs/api/plaene.md`
- Lochfinder + „Häufigste zuerst" (Lichess-Explorer, 0.502.0) → `docs/api/lochfinder-haeufigste-zuerst.md`
- Extension API (auth, CORS für chess.com) → `docs/api/extension-api.md`
- RepCheck-Nutzungstrichter + Abschiedsseite nach Deinstallation (Admin, 1.181.0) → `docs/api/repcheck-trichter.md`
- Gespeicherte Partien (auth + öffentlicher Teilen-Link) → `docs/api/gespeicherte-partien.md`
- Markierte Stellungen („+“, auch ohne Anmeldung, 0.847.0) → `docs/api/markierte-stellungen.md`
- Link-Vorschau (Open Graph) — Vorschaubilder je geteilter Route aller Oberflächen, OG-Weiche im nginx → `docs/api/link-vorschau.md`
- Turnier-Proxy (leitet an Crawler weiter; lesen und Turnier holen ohne Anmeldung) → `docs/api/turnier-proxy.md`
- Chessable-Integration (auth, leitet an piratechess-API weiter) → `docs/api/chessable-integration.md`
- Live-Bretter der Turnierseite (lesen/zuschauen ohne Anmeldung, verknüpfen mit Konto, 1.014.0) — Lichess-Übertragung je Turnier, EIN Strom je Runde, Server-Sent Events → `docs/api/live-bretter.md`
- Turnierverlauf (auth) → `docs/api/turnierverlauf.md`
- Turnier-Abos + Favoriten + Monitor (auth) → `docs/api/turnier-abos-favoriten-monitor.md`
- Turnierverzeichnis / Turnierkalender (lesen ohne Anmeldung, schreiben mit Konto) → `docs/api/turnierverzeichnis-turnierkalender.md`
- Anzeige-Zustand einer Seite je NUTZER (auth) → `docs/api/anzeige-zustand-einer-seite-je-nutzer.md`
- Book-Puzzles (offen + Admin) → `docs/api/book-puzzles.md`
- KidHub — Kinderseite (offen, 0.554.0) → `docs/api/kidhub.md`
- ClubHub — Kartei der Kinder und Jugendlichen des Vereins (0.613.0) → `docs/api/clubhub.md`
- LeagueHub — Tiroler Ligen, Aufstellungs-Prognosen (Admin + öffentliche Teilen-Links, 0.569.0) → `docs/api/leaguehub-tiroler-ligen-aufstellungs-prognosen.md`
- LeagueHub — Vereine als Mandanten (0.698.0) → `docs/api/leaguehub-vereine-als-mandanten.md`
- LeagueHub — Aufstellungen je Runde + erste Züge (0.721.0) → `docs/api/leaguehub-aufstellungen-je-runde-erste-zuege.md`
- LeagueHub — Vereins-Datenbank (0.573.0, Übersicht/Teilen-Link/Megabase 0.574.0) → `docs/api/leaguehub-vereins-datenbank.md`
- LeagueHub — Saisonbericht einer Mannschaft (`/bericht`, intern/öffentlich, Texte als Admin-JSON, 1.048.0) → `docs/api/leaguehub-saisonbericht.md`
- Spielervorbereitung (Prep) — jeder Spieler des Partiebestands (0.631.0–0.639.0) → `docs/api/spielervorbereitung.md`
- Gruppen (Admin + auth) → `docs/api/gruppen.md`
- Menü-Sichtbarkeit (Admin konfiguriert, je Nutzer aufgelöst) → `docs/api/menue-sichtbarkeit.md`
- Endless Puzzle Sync (auth + anon) → `docs/api/endless-puzzle-sync.md`
- Kurse (auth, gruppen-/admin-gated) → `docs/api/kurse.md`
- Kurs-Detailseite + Inhaltspflege (auth) → `docs/api/kurs-detailseite-inhaltspflege.md`
- Woodpecker-Training über Kurse (auth, 0.773.0) — feste Zyklen wie im Buch → `docs/api/woodpecker.md`
- Trainerstunden / Trainingsvideos (privat je Konto, Admin-Import, 0.986.0) — Video, Trainerkommentare an eigenen Partien, Stellungs-/Volltextsuche, Nachspielen → `docs/api/trainingsvideos.md`
- Video-Archiv (privat je Konto, 1.178.0) — RepCheck lädt Kursvideos (chessly/Chessable) im Browser, RookHub muxt per ffmpeg, „Meine Videos“ → `docs/api/video-archiv.md`
- Aufgabenblätter (auth) — Stellungen sammeln, ordnen, drucken → `docs/api/aufgabenblaetter.md`
- E-Book-Bibliothek (auth, 0.764.0) — Bücher lesen (PDF im Browser), hochladen, je Buch für Gruppen freigeben → `docs/api/ebooks.md`
- Kalkulations-Modus (auth) — Stellungen ohne Lösung → `docs/api/kalkulations-modus.md`
- Wochenpost (öffentlich lesbar, durchspielbar mit Login, Admin verwaltet) → `docs/api/wochenpost.md`
- Bot-Stats (Bot-intern, HMAC-signiert) → `docs/api/bot-stats.md`
- Endspiel-Datenbank (Tablebase, offen, 0.729.0) → `docs/api/endspiel-datenbank.md`
- Externe Engine (auth) — eigener Broker ODER Lichess-External-Engine-Protokoll als CLIENT → `docs/api/externe-engine.md`
- Schwierigkeit einer Stellung (auth) — Engine-Linien × Maia, Zeile in der Engine-Ansicht des Gesamtbaums → `docs/api/stellungsschwierigkeit.md`
- Eigener Engine-Broker (0.537.0) — der Provider spricht direkt mit RookHub → `docs/api/eigener-engine-broker.md`
- Hintergrund-Analyseaufträge (auth) — „diese Stellung rechnen, sobald die Hintergrund-Engine frei ist" → `docs/api/hintergrund-analyseauftraege.md`
- Engines-Übersicht (Admin, 0.946.0) — alle Engines, Hintergrund-Zuordnung, Warteschlange, wer rechnet was, Durchsatz → `docs/api/admin-engines.md`
- Hintergrundjobs pausieren (Admin) — ein Schalter für alle pausierbaren Hintergrunddienste, ohne Neustart → `docs/api/hintergrundjobs-pause.md`
- „RookHub weltweit“ (Besucher-Herkunft) — Weltkarte „eindeutige Benutzer je Land“, Tageszähler ohne IP (`VisitorDays`), Filter nur für Admins → `docs/api/besucher-herkunft.md`
- Speicherdauer — alle Aufbewahrungsfristen je Datenart, Aufräumlauf und `Retention:*`-Schlüssel → `docs/api/speicherdauer.md`
- Analyse-Verlauf + Sterne (0.603.0, auth) → `docs/api/analyse-verlauf-sterne.md`
- „Ohne Engine analysieren" — eigene Linien, Bewertung erst auf Zuruf (0.855.0, auth) → `docs/api/ohne-engine-analysieren.md`
- „Gemeinsam analysieren" — Analyseräume über einen Link, auch Gäste, SSE, Modi Frei/Folgen/Gemeinsames Brett (1.079.0) → `docs/api/analyseraeume.md`
- Präsentation (`/present`) — Brett auf einem zweiten Fenster oder einem Beamer, Kopplung über Code/QR, Aufgaben ohne Lösung und ungewertet → `docs/api/praesentation.md`
- Maia-Sparring im Analysebrett (0.632.0) → `docs/api/maia-sparring-im-analysebrett.md`
- Züge vergleichen (0.602.0, auth) — „warum ist Zug 1 besser als Zug 2?" → `docs/api/zuege-vergleichen.md`
- Merksätze — kuratierte, literaturbelegte Liste, Fable wählt per Kennung, Seite `/maxims` (0.917.0) → `docs/api/merksaetze.md`
- Knotenziel + „nur auf Anforderung"-Engines (2026-10-05, Phase 1 der Lc0-Zweitprüfung, UNGETAGGT) → `docs/api/knotenziel-nur-auf-anforderung-engines.md`
- Endstellung in Partie-Analysen (0.689.0) → `docs/api/endstellung-in-partie-analysen.md`
- „Tiefe Analyse" einer Stellung (0.686.0) — `DeepAnalysisService`, `POST /api/deep-analysis` → `docs/api/tiefe-analyse-einer-stellung.md`
- Vereinspartien zusätzlich auf Lc0 (0.685.0) — `ClubSecondEngineScheduler` → `docs/api/vereinspartien-zusaetzlich-auf-lc0.md`
- Meisterpartien im Hintergrund analysieren (2026-09-28) — `MasterAnalysisScheduler` → `docs/api/meisterpartien-im-hintergrund-analysieren.md`
- Punktepartie (`/guess`) — eine Meisterpartie Zug fuer Zug erraten → `docs/api/punktepartie.md`
- Rohbestand (`LibraryGames`) — der Vorrat, aus dem die Punktepartie ausgewaehlt wird → `docs/api/rohbestand.md`
- Partie anfordern (`/api/library-games`) — der Rohbestand als Nachschlagewerk → `docs/api/partie-anfordern.md`
- „Frag die Kommentare" — semantische Suche im Rohbestand (0.536.0) → `docs/api/frag-die-kommentare.md`
- Meisterpartien-Suche (`/master-games`, offen, Züge mit Konto, 1.038.0) — Spieler/Turnier/Jahr/Ergebnis/ECO über den Rohbestand → `docs/api/meisterpartien-suche.md`
- Stellungsfilter (`/api/guess-tree`) — der Eroeffnungsbaum der Punktepartie; dazu „In welchen Partien/Büchern?“ am Analysebrett (`/api/position-search`) → `docs/api/stellungsfilter.md`
- Anmerkungen in mehreren Sprachen (`CommentSets`) → `docs/api/anmerkungen-in-mehreren-sprachen.md`
- Stellung aus Bild (Foto eines echten Bretts → Analysebrett, Brettsuche im Browser, auth, 1.152.0) → `docs/api/stellung-aus-bild.md`
- Partieformular einlesen (auth, 0.529.0) → `docs/api/partieformular-einlesen.md`
- Partie-Zusammenfassung durch Claude (Admin fordert an, Watcher schreibt, 0.913.0; je Sprache, Leser fordern ihre an, 1.150.0) → `docs/api/partie-zusammenfassung.md`
- Partie rekonstruieren (auth) → `docs/api/partie-rekonstruieren.md`
- Client-Diagnostik (offen) → `docs/api/client-diagnostik.md`
- Bestenlisten (auth) → `docs/api/bestenlisten.md`
- Endspieltrainer (`/endgames`, offen, meist ganz im Browser, 1.215.0) → `docs/frontend/endspieltrainer.md`; Fortschritt und Einstellungen im Konto (auth, 1.221.0) → `docs/api/endspieltrainer.md`
- Trainingsziele (auth) → `docs/api/trainingsziele.md`
- Jahresrückblick (auth + öffentlicher Link `/year/{token}`, 1.158.0) → `docs/api/jahresrueckblick.md`

## Projektstruktur

```
compose.dev.yml             Dev-Stack ohne VPN (MariaDB + API + Frontend; Rest über Profile crawler/logs/apps/full)
tools/dev-seed/             Testdaten für den lokalen Stack (Compose-Dienst `seed`, nur gegen localhost)
compose.vpn.yml             Prod-Stack mit Gluetun VPN (WireGuard)
init-db.sh                  Erstellt beide DBs + User beim ersten MariaDB-Start
.env.dev.example            Umgebungsvariablen-Template (Development)
.env.vpn.example            Umgebungsvariablen-Template (VPN/Production)
twa/                        Android-TWA-Build-Gerüst (Bubblewrap, GH-Action — prod + dev-Variante)
engine-provider/            Docker-Setup für den RECHNER DES NUTZERS: verbindet lokales Stockfish
                            direkt mit RookHub (eigener Broker) oder über den Lichess-Broker mit dem
                            Analysebrett (läuft NICHT im Stack)
src/
  api/RookHub.Api/
    Controllers/            <Bereich>/ wie Services/; direkt darin BaseApiController + Infrastruktur (ClientLog, Ci, BotHeartbeat)
    Services/               <Bereich>/ je Fachbereich (siehe „Arbeitsweise“ → Dienste nach Fachbereich),
                            direkt darin nur gemeinsame Bausteine (PGN/FEN, PeriodicWorker, Rate-Limiter, LLM-Clients)
    Models/                 EF-Entities (1:1 zum Schema oben)
    DTOs/                   <Bereich>/ Request/Response-Typen je Endpoint-Familie
    Data/                   AppDbContext, DesignTimeDbContextFactory, Migrations/
    Program.cs              Startup: nur die Reihenfolge der Aufrufe (Registrierungen + Middleware-Pipeline)
    Startup/                je Belang eine Datei: Logging, Database (+ Auto-Migration), Auth, StartupChecks,
                            DomainServices.<Bereich> (Fachdienste), BackgroundServicesSetup (ALLE Hosted
                            Services als Tabelle), HttpClients, DataProtection, Cors, RateLimiting,
                            Controllers/Swagger, HealthEndpoints; ForwardedHeaders → Middleware/ForwardedHeadersSetup
    Dockerfile              Multi-stage .NET Build
  frontend/
    app/                    Angular-Workspace mit ZWEI Projekten (siehe src/frontend/CLAUDE.md):
                            src/ = RookHub, src-turnier/ = Turnierseite (Alias @rh/* teilt den Code)
    nginx.conf              Proxy /api/ → api:8080, OSM-Kachel-Cache, OG-Weiche, Scanner-404, SPA-Fallback
                            (dieselbe Datei in BEIDEN Images)
    Dockerfile              Multi-stage Node Build + nginx; `--build-arg APP_PROJECT=turnier`
                            baut daraus das Turnier-Image
tests/
  RookHub.Api.Tests/        xUnit, eine Testklasse je Controller/Service
                            (Helpers: CapturingLogger, TestLogger, NoOpTaskQueue,
                             DiscordTokenTestHelper)
```

## Lokales Development

### Kompletter Stack via Docker
```bash
# Development (ohne VPN); .env.dev einmalig aus .env.dev.example anlegen. Ohne --profile nur MariaDB + API + Frontend
docker compose -f compose.dev.yml --env-file .env.dev --profile full up -d --build --wait
docker compose -f compose.dev.yml --env-file .env.dev run --rm seed    # Testdaten

# Production (mit Gluetun VPN):
docker compose -f compose.vpn.yml --env-file .env.vpn up --build
```

| Port | Dienst | URL |
|------|--------|-----|
| 8085 | Frontend (nginx) | http://localhost:8085 |
| 5001 | RookHub API | http://localhost:5001/swagger |
| 8080 | Crawler API | http://localhost:8080/swagger/ui/index.html |
| 3306 | MariaDB | Host: localhost, DBs: `chessresults` + `rookhub` |
| 9200 | Elasticsearch | http://localhost:9200 |
| 5601 | Kibana | http://localhost:5601 |

### Angular standalone (ohne Docker)
```bash
cd src/frontend/app
npm install
npm start -- app --proxy-config proxy.conf.json    # http://localhost:4200, /api geht an die API auf :5001
```

### API standalone (ohne Docker, braucht MariaDB)
Verbindung, `Jwt__Key` und `Encryption__Key` kommen aus der Umgebung — vollständiger Aufruf in `README.md`, Abschnitt „.NET API“.

### Tests

**Pflicht**: Jedes neue Feature, jeder neue Endpoint und jeder Bugfix MUSS mit mindestens einem Test abgedeckt werden. Kein PR/Commit ohne passenden Test.

> **`dotnet` ist installiert, aber NICHT im PATH** (nur Rechner des Maintainers) — liegt unter `/home/kahalm/.dotnet/dotnet`.
> Vor `dotnet`-Befehlen daher: `export PATH="$HOME/.dotnet:$PATH"` (ggf. `DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1`).
> **Achtung Test-Lücke:** Tests laufen gegen die EF **InMemory-DB** (LINQ-to-Objects) und stellen die
> **MySQL/Pomelo-SQL-Übersetzung NICHT nach**. Übersetzungsfehler (z. B. `EF.Functions.Like` in
> handgebauten Expression-Trees, raw SQL, provider-spezifische Funktionen) fallen erst gegen echtes
> MariaDB auf — solche Änderungen zusätzlich auf Dev verifizieren.

```bash
export PATH="$HOME/.dotnet:$PATH"
cd tests/RookHub.Api.Tests
dotnet test
```

**Tests gezielt** (schnelle Rückmeldung — erst den Bereich, die ganze Suite nur vor dem Push größerer Änderungen):
```bash
dotnet test --filter "FullyQualifiedName~GameAccuracy"              # eine Klasse / ein Namensteil
dotnet test --filter "FullyQualifiedName~RookHub.Api.Tests.Courses"  # ein ganzer Bereich (Ordner)
cd src/frontend/app && npx ng test app --watch=false --include='src/app/features/games/**/*.spec.ts'
```

### Test-Pattern
- **InMemory DB** pro Testklasse via `UseInMemoryDatabase(Guid.NewGuid().ToString())`
- **IDisposable** für DB-Cleanup
- **xUnit `[Fact]`** Attribute
- **Namenskonvention**: `MethodName_Scenario_ExpectedResult`
- **Service-Tests** testen direkt gegen InMemory-DB
- **Controller-Tests** instanziieren den Controller direkt; `BaseApiController.GetUserId()` wird via `ControllerContext` mit `ClaimsPrincipal` + `ClaimTypes.NameIdentifier` gemockt
- **Helper-Methode** `CreateUserAsync()` pro Testklasse für Test-Daten
- **InMemory cascaded nicht** — Admin-Delete-Pfade räumen abhängige Daten explizit ab; Tests entsprechend prüfen
- **`ROOKHUB_TEST_MYSQL` zeigt auf einen Wegwerf-Container** (Codereview N11-005): ein Server mit Schema
  `rookhub`/`piratechess`/`chessresults` wird abgelehnt (Ausnahme `ROOKHUB_TEST_MYSQL_ALLOW_SHARED=1`); verwaiste
  `rh_it_*`-Schemata älter als 6 h räumt der Lauf selbst weg
- **Integrationstests: Aufbau je KLASSE, nicht je Test** (seit 0.496.1) — xUnit legt je Testmethode eine neue Instanz der Testklasse an. Stand `MariaDbSchema.CreateAsync` + `MigrateAsync` + `new ApiFactory` direkt in deren `InitializeAsync`, lief das je TEST: gemessen 21 vollständige Durchläufe aller 139 Migrationen und 13 Anwendungsstarts für 22 Tests, von denen 18 zwischen 14 ms und 945 ms dauern. Der Aufbau gehört deshalb in eine `MariaDbClassFixture` (`IClassFixture<…>`); sie migriert nicht selbst, sondern kopiert ein einmal je Testprozess migriertes Vorlage-Schema (`MariaDbTemplate`) — wer die Migrationen selbst prüft, legt sein Schema mit `MariaDbSchema.CreateAsync` an und migriert dort; je Test ruft die Klasse nur `fixture.ResetAsync()` (leert jede Tabelle, Fremdschlüssel währenddessen aus) und holt sich einen frischen DI-Scope. **Die Isolation bleibt** — jeder Test beginnt auf einer leeren Datenbank —, aber die AUTO_INCREMENT-Zähler laufen über die Tests hinweg weiter: ein Test, der sich auf „die erste Id ist 1" verlässt, fällt damit sofort auf. Eine neue Testklasse braucht eine eigene Fixture-Unterklasse (`IClassFixture<T>` unterscheidet nach TYP); wer die Anwendung hochfährt, gehört zusätzlich in `ApiFactoryCollection`. Lokal gemessen: 9:45 → 1:54

## EF Core Migrations

```bash
cd src/api/RookHub.Api
dotnet ef migrations add <MigrationName>    # Nutzt DesignTimeDbContextFactory
dotnet ef database update                   # Braucht laufende MariaDB
```
Auto-Migration ist aktiv (`Startup/DatabaseSetup.cs`, aus `Program.cs` aufgerufen) – beim Start werden Migrations automatisch angewendet.

## UI-Sweep (Screenshots aller Seiten, `tools/ui-sweep`)

(Nur Maintainer: braucht die Dev-Umgebung und deren Konten.)

Rendert jede Seite aller fünf Oberflächen in Chromium, prüft sie automatisch (Seite zu breit, Elemente ragen raus, Text
abgeschnitten, Übersetzungsschlüssel statt Text, Ladekreis steht, Konsolen-/API-Fehler) und vergleicht mit dem vorigen
Lauf (Pixel-Diff). `cd tools/ui-sweep && ./sweep.sh` (Dev, Handy + breit, dunkel, ab- und angemeldet), `--area kurse,repertoire`
für einzelne Bereiche (`--areas` listet sie), `--local` für den lokalen Build gegen die Dev-API, `--help`. Ergebnis in
`runs/<Zeitpunkt>/index.html` (nicht im Repo). Anleitung und Fallen: `tools/ui-sweep/README.md`. Zwei Dinge, die dabei
nicht kippen dürfen: (1) Die API drosselt je Adresse (Prod 300/min, bis 1.036.0 100/min; Dev seit 12.10.2026 ×20 = 6000/min über
`RateLimiting__PermitScale` in der Dev-compose) — das Werkzeug bremst sich selbst (`--rate`, Vorgabe Dev 1600/min + 8 Browser, Prod 70/min + 2) und beantwortet wiederkehrende Rahmen-Anfragen (Menü, Rechte, Zähler …) je Konto aus einem Zwischenspeicher (`--no-cache` schaltet ab; ~⅔ weniger Serveranfragen). Volllauf Dev (3 Rollen) ~9 min, jetzt durch Seitenaufbau begrenzt, nicht mehr durch die API; `--fast` = Seite einmal laden, alle Breiten darauf,
schaltet die Offline-Vorräte der App ab und pausiert nach einem 429 eine Minute; ein Bild mit gebremsten Anfragen trägt
`toolDelayMs` und zeigt evtl. einen Ladezustand, der NICHT von der App kommt. (2) Testdaten legt `seed.mjs` für `claude-dev`
an, `seed-user.mjs` für das normale Konto; Rollen `--auth anon,user,admin` (Standard) sowie `empty`/`trainer` (alles mit „ui-sweep" im Namen, wird wiedergefunden). Schwankende Daten (Uhr, Zufall, Zufallspuzzle, Turnierkalender, Browser-Engine) hält `stable.mjs` mit `fixtures/` fest; `--live-data` schaltet das ab, „Konserve veraltet“ im Bericht = Antwortformat geändert. Neue Route → in `routes.mjs` eintragen und einem Bereich zuordnen. Design-Durchsicht gegen `docs/DESIGN.md`: Skill `/ui-design-check`; Bereiche im echten Chrome durchklicken: Skill `/ui-design-clicker`.

## Offene Aufgaben

Nicht direkt angegangene Bugs, geparkte Features, Refactoring-Ideen und periodische Aufgaben (Code Review, Security Review etc.) werden in **`rookhub/TODO.md`** geführt. Neue Punkte dort eintragen, nicht separat als Markdown-Datei anlegen.

## Arbeitsweise

- **PFLICHT: `git pull` vor jedem Edit** (nur Maintainer) — sobald du anfängst, Dateien auf der Platte zu ändern, MUSS unmittelbar davor ein `git pull` (bzw. `git pull --rebase`) laufen. Mehrere Arbeitskopien pushen parallel auf dasselbe Remote; ein Edit auf einem alten Stand führt zu Merge-Konflikten und verlorener Arbeit. Lesen/Recherchieren ohne Pull ist OK; sobald du `Edit`/`Write` greifst → vorher pullen.
- **Commit early, commit often** – nach jedem abgeschlossenen Feature, Fix oder logischen Schritt committen. Kleine, atomare Commits sind besser als ein großer Sammel-Commit.
- **Tags NUR auf Zuruf** (nur Maintainer) – NIEMALS automatisch Git-Tags erstellen. Der User muss vorher testen und explizit nach einem Tag fragen.
- **IMMER erst `git fetch`/`pull` vor jedem Tag** (nur Maintainer) – ein Tag zeigt auf einen konkreten Commit; wegen der parallelen Arbeitskopien am selben Remote ist der lokale HEAD oft veraltet. Vor dem Taggen `git fetch` und den AKTUELLEN `origin/master`-HEAD taggen (dessen `APP_VERSION` aus `changelog.ts` = Tag-Name), sonst zeigt der Tag auf einen alten Stand OHNE die zwischenzeitlich von der anderen Kopie gepushten Features → das `:latest`-Prod-Image ist dann unvollständig.
- **CI/CD**: Docker-Images baut GitHub Actions nach jedem Push (kein manueller Build). Jobs sind **pfadgefiltert**
  (`.github/filters.yml`, neuer Job braucht einen Filter); nur `vX.Y.Z`-Tags auf einem master-Commit bauen `:latest`;
  `gh workflow run docker.yml` baut alles von Hand (schiebt `:dev`). Regeln dazu hängen an `CiWorkflowTests` —
  Details, Vorbau/Umhängen und Begründungen: `docs/ci.md`.
- **Große Dateien beim Anfassen verkleinern** – berührt eine Aufgabe eine Datei mit über 1 000 Zeilen, ZUERST einen in
  sich geschlossenen Teil herausziehen (Angular: Unterbereich als Kind-Komponente, Zustand/Logik in einen Dienst; C#:
  ein abgegrenzter Schritt als eigene Klasse) — eigener Commit, kein Verhalten geändert, Tests grün; erst danach die
  eigentliche Änderung. Kein eigener Zerlege-Durchgang, nur dort, wo ohnehin gearbeitet wird. Aufrufer über das
  LSP-Werkzeug (`findReferences`) suchen, nicht per grep.
- **Tests spiegeln die Bereiche**: `tests/RookHub.Api.Tests/<Bereich>/`, Namespace `RookHub.Api.Tests.<Bereich>`; geteilte
  Hilfen (`TestServices`, `TestLogger`, Fakes …) und Infrastruktur-Tests liegen direkt im Testordner.
- **Dienste, Controller, DTOs und Tests liegen nach Fachbereich in Unterordnern** (`Services/<Bereich>/`,
  `Controllers/<Bereich>/`, `DTOs/<Bereich>/`, `tests/…/<Bereich>/`; Namespace jeweils `….<Bereich>`, z. B. `RookHub.Api.Services.<Bereich>`,
  Nutzer binden ihn per `using` ein — kein `global using`). Bereiche: Accounts, Chessable, ChessBase, Club, Courses,
  Ebooks, EngineBroker, Engines, Games, Kids, League, Library, Og, Prep, Puzzles, Repertoires, Scoresheet, Social, Tactics,
  Tournaments, TournamentDirectory. **Gemeinsame Bausteine bleiben direkt in `Services/`** (PGN/FEN-Werkzeuge,
  `PeriodicWorker`, Rate-Limiter, `Paging`, LLM-Clients …): der Eltern-Namespace ist aus jedem Bereich ohne `using`
  sichtbar. Abgesichert durch `ArchitectureGuardTests` (Ort, Namespace = Ordner,
  keine Dienst→Controller-/Model→Dienst-Abhängigkeit, DTO→Dienst nur per Erlaubt-Liste). Neue Dienste in den Ordner ihres Bereichs; ein neuer Bereich = eigener Commit, nur `git mv` + Namespace +
  `using`s, vorher der anderen Sitzung ankündigen (nur Maintainer).
- **Nie von Hand deployen, außer der User sagt es ausdrücklich.** Ausgerollt wird per Webhook (`deploy.yml`): ein Push auf
  `master` geht nach dem Build auf Dev, ein Tag sofort auf Prod. Deshalb nie ohne Zustimmung taggen (nur Maintainer).

## Versionierung

> **Nur Maintainer**, samt Checkliste. Beitragende lassen Version und Changelog weg; von der Checkliste gilt für sie nur Punkt 1.

- **Aktuelle Version**: siehe `APP_VERSION` in `src/frontend/app/src/environments/changelog.ts` (Single Source; Footer zeigt sie). Vollständiger Verlauf ausschließlich dort — NICHT in CLAUDE.md duplizieren.
- `environment.ts` (dev) UND `environment.prod.ts` (prod-Build via fileReplacements) importieren beide aus `changelog.ts` — Footer zeigt in jedem Build dieselbe Version. **Nur `changelog.ts` editieren**, nie die Environment-Dateien
- Angezeigt im Footer der Desktop-Version (Klick öffnet Changelog-Overlay)
- **Jeder Fix/jedes Feature MUSS die Version erhöhen**: Patch für Fixes (0.0.x), Minor für Features (0.x.0)
- **Nach 0.999.x folgt 1.000.0** (nicht 1.0.0): die Minor-Stelle bleibt dreistellig, danach 1.001.0, 1.002.0 … (Nutzerentscheidung 2026-11-09)
- **Changelog pflegen**: Jeden Eintrag im `CHANGELOG`-Array in `changelog-data.ts` vermerken (`changelog.ts` trägt nur `APP_VERSION` und reicht das Array durch) (Version, Datum, Liste der Änderungen). **Jeder Änderungstext gehört ZWEISPRACHIG hin** — pro Eintrag `changes: { en, de }[]` (Englisch = Default/Fallback, Deutsch). Der Footer zeigt die Variante der aktiven UI-Sprache (`changeText()` in `app.component`; `hr` fällt auf `en` zurück). Neue Einträge also IMMER mit `en` UND `de` anlegen, nicht nur eine Sprache
- **Gilt auch für Änderungen im Crawler-Repo** (`../chessresults_crawler`): Features/Fixes dort müssen ebenfalls hier Version + Changelog erhöhen und committet werden
- **Parallel-Arbeit**: Wegen der parallelen Arbeitskopien (siehe „Parallel-Arbeit“ oben) können Versionssprünge nicht-monoton wirken — beim Commit immer den **aktuellen** `APP_VERSION`-Wert aus `changelog.ts` als Basis nehmen, nicht den Commit-Subject-Wert

### Checkliste vor JEDEM Commit (beide Projekte)
1. [ ] Tests vorhanden für die Änderung?
2. [ ] `APP_VERSION` (`changelog.ts`) + `CHANGELOG`-Eintrag (`changelog-data.ts`, beide in `src/frontend/app/src/environments/`) aktualisiert? (gilt automatisch für dev + prod-Build)
3. [ ] Versionsänderung committet?
4. [ ] **Nach jedem Commit dem User die aktuelle Version mitteilen** (z.B. "Version: 0.95.2")

**NIEMALS committen ohne diese Checkliste abzuarbeiten.** Auch reine Test- oder Doku-Änderungen erhöhen die Patch-Version.

## Wichtige Konventionen (Kurzfassung — Volltext mit Begründung: `docs/konventionen.md`)

- **Gestaltung folgt `docs/DESIGN.md` — PFLICHT** (seit 2026-10-11): neue/geänderte UI aller fünf Oberflächen hält sich an
  die allgemeinen Regeln (Abschnitte 2–7) und die Bereichsregeln (Abschnitt 8); vorher lesen. Jede neue
  Gestaltungsentscheidung kommt im selben Commit in den passenden Abschnitt UND ins Änderungsprotokoll. Bestand
  weicht ab → „Regel ab jetzt“ (Abschnitt 10). Nicht geregelt → User fragen, dann eintragen. Prüfen: Skill `/ui-design-check`.

Vor Arbeit an einem dieser Punkte den Volltext lesen.

- 401 ist nicht gleich Rauswurf
- Eine selbst geoeffnete Transaktion MUSS in der Execution-Strategy laufen
- Kurs ⇄ Repertoire liegt in `Services/Courses/CourseRepertoireConversionService.cs`
- Handgespiegelte Listen bekommen auf BEIDEN Seiten einen Test mit LITERALEN Werten
- Versuchs-Werte kommen aus `Services/Puzzles/AttemptRecording.cs`
- PGN wird mit `Services/PgnWriter.cs` geschrieben
- DER PGN-Baumparser ist `Services/PgnMoveTree.cs`
- Statistik-Kennzahlen kommen aus `Services/Puzzles/AttemptStats.cs`
- Import-/Aufbereitungs-Pipeline versionieren
- Kalkulations-Modus ist KEIN Solver
- Vollbild-Brett gehört in die BRETT-Komponenten
- UI-Dichte-Regel (seit UI-Welle 2/3, v0.334.0)
- Puzzle-Modi konsistent halten
- Buch-/Kurs-FENs sind nicht immer legal
- Platzhalter-Geheimnisse gelten nirgends als Schlüssel
- Erwartete Fehler als Domänen-Ausnahme, nicht als BCL-catch im Controller
- Fehlerrumpf `{ message }` + optional `code`
- „Wer ist am Zug“ und UCI je an EINER Stelle
- Hintergrund-Lesezugriffe auf den Crawler über `DirectoryCrawlerClient.GetCrawlerJsonAsync`
- Periodische Hintergrunddienste erben von `PeriodicWorker`
- Serilog-Stufen je Quelle stehen in `Logging/SerilogLevels.cs`
- Fluent-Konfiguration neuer Entitäten gehört in `Data/Configurations/`
- Literal-Routen vor Parameter-Routen
- Scanner-Pfade bekommen 404, nicht die Startseite

**Regeln, die automatisch laden**, sobald eine passende Datei gelesen/bearbeitet wird (`.claude/rules/`, Pfade im Kopf
der Datei): `migrations.md` (EF-Migrationen, leere `Up()`), `changelog.md` (Anführungszeichen, Versionsvergabe),
`i18n.md`, `compose.md`, `book-source.md` (`SourcePgn`), `llm-text-clients.md` (Schlüssel, Spark, Tipp-Queue),
`turnierverzeichnis.md` (Ortsnamen, Quellen). Neue bereichsspezifische Fallen gehören dorthin, nicht hierher.
