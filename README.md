# RookHub

Zentrales Webportal fuer Schachspieler: PGN-Repertoire-Verwaltung, Live-Turnierdaten von chess-results.com, Benutzerprofile mit FIDE/ChessResults-Verlinkung und Freundeslisten.

💬 **Community / Fragen?** Komm in unseren Discord: https://discord.gg/wczc4BJtMf

🤝 **Mitmachen?** Fork, Branch, Pull Request: Einrichten, Tests und Regeln stehen in [CONTRIBUTING.md](CONTRIBUTING.md).

## Architektur

```
                         ┌──────────────────┐
                         │   Frontend        │
                         │   Angular :8085   │
                         │   (nginx)         │
                         └───────┬──────────┘
                                 │ /api/*
                         ┌───────▼──────────┐
                         │   RookHub API     │
                         │   .NET :5001      │
                         └──┬────────────┬──┘
                            │            │ Crawler__BaseUrl
                    ┌───────▼───┐  ┌─────▼──────────┐
                    │  MariaDB  │  │  Crawler API    │
                    │  :3306    │  │  .NET :8080     │
                    │           │  │  (± Gluetun VPN)│
                    └───────────┘  └─────┬──────────┘
                     chessresults         │
                     + rookhub            │ HTTP + AngleSharp
                                   ┌─────▼──────────┐
                                   │ chess-results   │
                                   │     .com        │
                                   └────────────────┘
```

| Komponente | Beschreibung | Repository |
|-----------|-------------|------------|
| **RookHub Frontend** | Angular-22-SPA mit Angular Material (dazu Turnierseite, KidHub, LeagueHub, ClubHub) | `src/frontend/` |
| **RookHub API** | .NET-10-REST-API, JWT-Auth, Proxy zum Crawler | `src/api/` |
| **ChessResults Crawler** | .NET-10-Crawler fuer chess-results.com | [`chessresults_crawler`](https://github.com/kahalm/chessresults_crawler) |
| **MariaDB** | Shared DB-Server mit zwei Datenbanken (`rookhub` + `chessresults`) | via Docker |

Weitere Nachbar-Repos, zum Entwickeln nicht noetig: [`piratechess_docker`](https://github.com/kahalm/piratechess_docker) (Chessable-Import), [`schach-bot`](https://github.com/kahalm/schach-bot) (Discord-Bot), [`repcheck`](https://github.com/kahalm/repcheck) (Browser-Erweiterung).

## Tech Stack

| Schicht | Technologie | Version |
|---------|-------------|---------|
| Frontend | Angular + Angular Material | 22.1 |
| Backend | ASP.NET Core Web API | 10.0 |
| ORM | EF Core + Microting-Fork von Pomelo (MySQL/MariaDB) | 10.0 |
| Auth | JWT Bearer + BCrypt | - |
| Datenbank | MariaDB | 11.8 |
| Crawler | AngleSharp (HTML-Parsing) | 1.7 |
| VPN (optional) | Gluetun (WireGuard) | - |
| API Docs | Swagger / Swashbuckle | 10.2 |

## Voraussetzungen

- [Docker](https://docs.docker.com/get-docker/) + Docker Compose
- Nur fuer den vollen Stack mit Turnierdaten: das Repository [chessresults_crawler](https://github.com/kahalm/chessresults_crawler) als Nachbar-Verzeichnis:
  ```
  git/
    rookhub/              # dieses Repo
    chessresults_crawler/ # Crawler-Repo
  ```
- Nur fuer die Entwicklung ohne Docker: .NET SDK 10 und Node.js 24

## Schnellstart

Zum Entwickeln genuegen Datenbank, API und Frontend.

### 1. Klonen und einrichten

```bash
git clone https://github.com/kahalm/rookhub.git
cd rookhub
cp .env.dev.example .env.dev    # Platzhalter, nur fuer den eigenen Rechner
```

In `.env.dev` ein eigenes `ADMIN_PASSWORD` eintragen (mindestens 8 Zeichen). Mit dem Platzhalter legt die API keinen Admin an, und die Testdaten brauchen ihn. Sind die Ports 8085, 5001 oder 3307 schon belegt, dort auch `FRONTEND_PORT`, `API_PORT` oder `DB_EXTERNAL_PORT` aendern.

### 2. Starten

```bash
docker compose -f compose.dev.yml --env-file .env.dev up -d --build --wait
```

Der Befehl kehrt zurueck, sobald alles bereit ist. Beim ersten Mal dauert das einige Minuten: Er baut die Images und legt die Datenbank an.

**Wenig Arbeitsspeicher:** Der Bau der API braucht mehrere GB. Hat Docker nur etwa 8 GB (haeufig bei Docker Desktop oder Rancher Desktop auf einem 16-GB-Rechner), kann die Docker-VM haengen bleiben, wenn API und Frontend gleichzeitig bauen. Dann die Images nacheinander bauen und erst danach starten:

```bash
docker compose -f compose.dev.yml --env-file .env.dev build api
docker compose -f compose.dev.yml --env-file .env.dev build frontend
docker compose -f compose.dev.yml --env-file .env.dev up -d --wait
```

### 3. Testdaten (empfohlen)

```bash
docker compose -f compose.dev.yml --env-file .env.dev run --rm seed
```

Legt zwei Konten (`demo_anna`, `demo_bernd`; das Passwort steht am Ende der Ausgabe), drei historische Partien, ein Repertoire, Puzzles und einen kleinen Kurs an. Mehrfach ausfuehren schadet nicht. Das Skript laeuft nur gegen localhost.

### 4. Zugriff

| Dienst | URL |
|--------|-----|
| Frontend | http://localhost:8085 |
| RookHub API + Swagger | http://localhost:5001/swagger |
| MariaDB | `localhost:3307` (User/Passwoerter siehe `.env.dev`) |

Anhalten: `docker compose -f compose.dev.yml --env-file .env.dev down`, mit `-v` samt Datenbank. Wer mit Profil gestartet hat, gibt es auch hier an.

### Voller Stack

Alles Weitere haengt an Profilen. `--profile` steht vor `up`, mehrere sind moeglich; dauerhaft geht es mit `COMPOSE_PROFILES=full` in `.env.dev`.

```bash
docker compose -f compose.dev.yml --env-file .env.dev --profile full up -d --build --wait
```

| Profil | Startet zusaetzlich | URL |
|--------|---------------------|-----|
| `crawler` | Crawler fuer Turnierdaten; vorher `git clone https://github.com/kahalm/chessresults_crawler.git` neben `rookhub/` | nur im Docker-Netz |
| `logs` | Elasticsearch und Kibana | http://localhost:9200, http://localhost:5601 |
| `apps` | Turnierseite, KidHub, LeagueHub, ClubHub | http://localhost:8093, :8096, :8100, :8102 |
| `full` | alles zusammen | |

### Produktion (mit VPN)

```bash
cp .env.vpn.example .env.vpn
# WICHTIG: In .env.vpn echte Passwoerter, JWT_KEY, ENCRYPTION_KEY und VPN-Schluessel eintragen!
docker compose -f compose.vpn.yml --env-file .env.vpn up --build
```

## Compose-Konfiguration

Es gibt zwei eigenstaendige Compose-Dateien — kein Overlay, jeweils vollstaendig:

| Datei | Zweck | VPN |
|-------|-------|-----|
| `compose.dev.yml` | Lokale Entwicklung | Nein |
| `compose.vpn.yml` | Produktion / VPN-Betrieb | Ja (Gluetun/WireGuard) |

### Unterschiede

| Aspekt | `compose.dev.yml` | `compose.vpn.yml` |
|--------|--------------------|--------------------|
| Crawler-Netzwerk | Direkt im Docker-Netzwerk | Via `network_mode: service:gluetun` |
| Crawler-Adresse | `http://crawler:8080` | `http://gluetun:8080` |
| `ASPNETCORE_ENVIRONMENT` | `Development` | `Production` |
| Umfang | Datenbank, API, Frontend; Rest ueber Profile | alles |
| Zusaetzliche Services | — | Gluetun (WireGuard VPN) |

### Environment-Dateien

| Datei | Git | Zweck |
|-------|-----|-------|
| `.env.dev.example` | Committed | Vorlage fuer die Entwicklung, nur Platzhalter |
| `.env.dev` | Gitignored | Eigene Dev-Werte (Kopie der Vorlage) |
| `.env.vpn.example` | Committed | Template fuer Production |
| `.env.vpn` | Gitignored | Echte Production-Secrets |

Alle Werte (DB-Credentials, JWT-Keys, Ports, VPN-Config) werden ausschliesslich ueber die `.env`-Dateien gesteuert — Pflichtwerte haben in den Compose-Files keine Vorgabe, optionale Features sind ohne Wert aus.

## VPN-Betrieb (Gluetun)

Im VPN-Modus wird der Crawler-Traffic durch einen WireGuard-Tunnel geroutet:

```
Internet  <--WireGuard-->  Gluetun  <--shared network-->  Crawler  -->  chess-results.com
                              ^
                     RookHub API (http://gluetun:8080)
```

**Voraussetzungen:**
- WireGuard-Config vom VPN-Provider (z.B. AirVPN)
- Private Key und Adresse in `.env.vpn` eintragen

**VPN pruefen:**
```bash
# Zeigt die oeffentliche IP des Crawlers (sollte VPN-IP sein, nicht eigene)
curl http://localhost:5001/api/health/ip
```

## Logging & Monitoring (Elasticsearch + Kibana)

Beide Backends loggen ueber **Serilog** strukturiert nach **Elasticsearch**:

| App | Index-Muster |
|-----|--------------|
| RookHub API | `rookhub-logs-YYYY.MM` |
| ChessResults Crawler | `crawler-logs-YYYY.MM` |

Visualisierung in **Kibana** (Dashboard *"RookHub Logging Dashboard"*; Data Views `RookHub Logs`, `Crawler Logs`, `Alle Logs`).

| Dienst | URL | Auth |
|--------|-----|------|
| Kibana | http://localhost:5601 | keine (`xpack.security` deaktiviert) |
| Elasticsearch | http://localhost:9200 | keine |

**Log-Zugriff ohne Docker:** Da ES/Kibana auf die Host-Ports `9200`/`5601` gemappt sind, lassen sich die Logs direkt per HTTP abfragen — kein `docker logs` / Docker-Socket noetig:

```bash
# Welche Log-Indizes gibt es (inkl. Doc-Count)?
curl -s 'http://localhost:9200/_cat/indices/*-logs-*?v'
# Letzte Fehler/Warnungen
curl -s 'http://localhost:9200/rookhub-logs-*/_search?q=level:Error&size=5&sort=@timestamp:desc'
# Kibana Data Views
curl -s 'http://localhost:5601/api/data_views' -H 'kbn-xsrf: true'
```

**Kibana-Init (`init-kibana.sh`):** Ein One-Shot-Container (`kibana-init`) legt beim `up` die Data Views + das Dashboard an. Seit v0.23.3 mit `allowNoIndex:true` — die Data Views entstehen auch dann, wenn beim init-Lauf noch kein Log-Index existiert (frischer Stack). Falls Kibana doch leer ist, init manuell nachziehen:

```bash
docker start -a rookhub-kibana-init    # Name = CONTAINER_PREFIX aus .env.dev + -kibana-init
# oder ohne Docker-Zugriff, direkt gegen den Host-Port:
sed 's#http://kibana:5601#http://localhost:5601#g' init-kibana.sh | sh
```

## API-Uebersicht

### Oeffentlich (kein JWT)
| Methode | Endpoint | Zweck |
|---------|----------|-------|
| POST | `/api/auth/register` | Registrierung |
| POST | `/api/auth/login` | Login (gibt JWT zurueck) |

### Authentifiziert (JWT Bearer)
| Bereich | Endpoints |
|---------|-----------|
| Profil | `GET/PUT /api/profile` |
| Freunde | `/api/friends/*` (Liste, Requests, Suche, Accept/Decline) |
| Repertoires | `/api/repertoires/*` (CRUD, PGN-Upload bis 10 MB) |
| Turniere | `/api/tournaments/*` (Proxy zum Crawler) |
| Abos | `/api/subscriptions/*` (Turnier-Benachrichtigungen) |

Vollstaendige API-Dokumentation: http://localhost:5001/swagger

## Entwicklung

### Angular Frontend (standalone)

```bash
cd src/frontend/app
npm ci
npm start -- app --proxy-config proxy.conf.json    # http://localhost:4200, /api geht an die API auf :5001 (z. B. aus dem Dev-Stack)
```

### .NET API (standalone, braucht MariaDB auf :3307)

```bash
# im Repo-Root: nur die Datenbank aus dem Dev-Stack starten, dann die Werte aus .env.dev uebernehmen
docker compose -f compose.dev.yml --env-file .env.dev up -d mariadb
set -a; . ./.env.dev; set +a
export ConnectionStrings__DefaultConnection="Server=127.0.0.1;Port=$DB_EXTERNAL_PORT;Database=$ROOKHUB_DB_NAME;User=$ROOKHUB_DB_USER;Password=$ROOKHUB_DB_PASSWORD;"
export Jwt__Key="$JWT_KEY" Encryption__Key="$ENCRYPTION_KEY" Chessable__Enabled=false
export TournamentDirectory__Enabled=false PlayerHistory__Enabled=false
cd src/api/RookHub.Api
ASPNETCORE_URLS=http://localhost:5001 dotnet run --no-launch-profile
```

### Tests

```bash
cd tests/RookHub.Api.Tests
dotnet test
```

Frontend-Tests, gezielte Laeufe und Integrationstests: [CONTRIBUTING.md](CONTRIBUTING.md#tests).

### EF Core Migrations

```bash
cd src/api/RookHub.Api
dotnet ef migrations add <MigrationName>
dotnet ef database update
```

Auto-Migration ist aktiv — beim Container-Start werden Migrations automatisch angewendet.

## Projektstruktur

```
rookhub/
  compose.dev.yml           Dev-Stack (MariaDB + API + Frontend; Crawler, Logs, Nebenseiten ueber Profile)
  compose.vpn.yml           Prod-Stack mit Gluetun VPN
  .env.dev.example          Dev-Environment-Template (nach .env.dev kopieren)
  .env.vpn.example          Prod-Environment-Template
  init-db.sh                Erstellt beide DBs + User beim ersten MariaDB-Start
  src/
    api/RookHub.Api/
      Controllers/          Auth, Profile, Friends, Repertoire, TournamentProxy, Subscriptions
      Services/             Auth (JWT+BCrypt), CrawlerProxy (HttpClient), Profile, Friends, Repertoire
      Models/               AppUser, UserProfile, Friendship, Repertoire, RepertoireFile, ...
      Data/                 AppDbContext, Migrations
      Program.cs            Startup: DB, JWT, CORS, Swagger, Auto-Migration
      Dockerfile
    frontend/
      app/                  Angular-22-Workspace mit fuenf Oberflaechen (standalone components, lazy loading)
      nginx.conf            Proxy /api/ -> api:8080, SPA-Fallback
      Dockerfile            Multi-stage Build (Node -> nginx)
  tests/
    RookHub.Api.Tests/      xUnit-Tests (Auth, Profile, Friends, Repertoire)
```

## Zusammenspiel mit dem Crawler

Die RookHub API leitet Turnier-Anfragen als Proxy an den ChessResults Crawler weiter:

- `Services/Tournaments/CrawlerProxyService.cs` — HTTP-Client zum Crawler
- `Controllers/Tournaments/TournamentProxyController.cs` — Mappt RookHub-Routen auf Crawler-Routen

Crawler-Responses werden als `JsonElement` durchgereicht (kein festes DTO-Mapping). Bei Aenderungen an Crawler-Endpoints muessen diese beiden Dateien angepasst werden.

## Lizenz

Freie Software unter der GNU General Public License v3.0 (GPL-3.0) — der vollständige Text steht in [LICENSE](LICENSE).
Das Repository ist öffentlich auf GitHub.
