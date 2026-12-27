# Eigener Engine-Broker (0.537.0) — der Provider spricht direkt mit RookHub

> Ausgelagert aus `CLAUDE.md` am 2026-10-11 (Abschnitt „REST API → Eigener Engine-Broker (0.537.0) — der Provider spricht direkt mit RookHub“). Neue Doku zu diesem Bereich gehört HIERHER, nicht in die CLAUDE.md.


**Was**: RookHub bietet die PROVIDER-Seite des Lichess-External-Engine-Protokolls selbst an
(`Controllers/EngineBroker/ExternalEngineController.cs`, `Controllers/Accounts/TokenController.cs`, `Services/EngineBroker/`). Der
offizielle Provider (`example-provider.py`, Pin `d0eeb242`) läuft UNVERÄNDERT — nur `--lichess`/`--broker` zeigen
auf RookHub (`ROOKHUB_URL`), und der Token ist ein RookHub-API-Token mit Scope `engine` (`ROOKHUB_API_TOKEN`,
im Profil unter „API-Tokens“ anzulegen). Plan, Protokoll und Begründung: `docs/eigener-engine-broker.md`.

**Warum**: jede Suche lief über lichess.org/engine.lichess.ovh. Dreizehn Engines einer Maschine liefen in 429 und
IP-Sperren (2026-09-11), der Lichess-Broker antwortete 503, sobald gerade kein Provider pollte, und ohne
Lichess-Konto ging gar nichts. Direkt gibt es keine fremde Drossel, keinen Lichess-Token und keinen Hop übers Internet.

**Aufbau**:
* **Registrierung** `ExternalEngineRegistrations`: Kennung `rhe_` + 12 Zeichen, `ClientSecret` (32 Byte base64url,
  verlässt den Server nie Richtung Browser), `ProviderSelector` = sha256(`"providerSecret:" + secret`) hex — das
  Geheimnis des Providers selbst wird NIE gespeichert. Identität = der NAME je Konto: der Provider fragt `GET`, dann
  `PUT` auf den gleichnamigen Eintrag bzw. `POST`; ein `POST` mit exakt vorhandenem Namen aktualisiert ebenfalls
  (zwei Provider, die gleichzeitig starten). Ein Name, der sich nur in Groß/Klein unterscheidet → 409; höchstens 64
  je Konto (`MaxEnginesPerUser`, seit 0.937.0). Anlegen/Ändern NUR mit Engine-Token (der Provider registriert, der Browser nicht → 403), Löschen auch
  aus dem Profil.
* **`EngineHub`** (Singleton, Arbeitsspeicher): Schlange je Selector, Übergabe direkt an einen wartenden Poll.
  `POST /api/external-engine/work` wartet `AcquireWaitSeconds` (10) → 200 `{ id, work, engine }` oder 204. Der
  Upload `POST /api/external-engine/work/{id}` wird ZEILENWEISE gelesen (`EngineUploadPump`), über `UciLineParser` +
  `EmitBuilder` (Port von lila-engine `emit.rs`, Commit 60ea115c) in genau die ndjson-Zeilen verwandelt, die der
  Lichess-Broker schickt, und sofort an den Anfragenden gereicht. `{"keepalive":true}` geht unverändert durch.
* **`EngineRegistry`** löst eine Kennung auf (lokal/Lichess), **`IEngineBroker`** (`EngineBrokerRouter` →
  `LocalEngineBroker` bzw. `LichessEngineBroker`) liefert beiden Aufrufern denselben Strom. `EngineController`
  (live) und `AnalysisJobWorker` (Hintergrund, damit auch `GameAnalysisService`) kennen nur noch diese zwei.
* **CPU-Druck im Client** (`ENGINE_CPU_PRESSURE`, Vorgabe `auto`): der Docker-Provider beendet bei anhaltendem
  CPU-Druck (PSI, sonst Load je Kern) selbst Hintergrund-Engines, höchste Nummer zuerst, und startet sie bei Ruhe
  wieder; für den Broker sieht das aus wie ein abgeschalteter Provider (Upload reißt → `ProviderGone`, danach offline)
  — Regeln und Variablen in `engine-provider/README.md`, Abschnitt „CPU-Druck".
* Nimmt kein Provider einen Auftrag binnen `ProviderTimeoutSeconds` (15) an, ist das ein **503** wie beim
  Lichess-Broker (der Worker wechselt dann die Engine); ebenso eine Schlange über `MaxQueuedPerEngine` (64).
  **Drei Gründe** hinter dem 503 (`LocalEngineBroker.Reason…`, im Log der Zeile „abgewiesen“): „engine not reachable“
  — letzter Abruf länger als `OnlineWindow` her und kein Kontakt (`EngineHub.HasProviderContact`: wartender Poll,
  Auftrag in den letzten 5 min abgeholt (`EngineStartGrace`; die Engine lädt vielleicht noch, auch wenn der Anfragende
  schon aufgegeben hat), laufender Upload) → SOFORT, ohne Warten; „picked up work but … did not start in time“ — abgeholt,
  aber kein Upload (Kaltstart, bei Lc0 `KEEP_ALIVE` in `engine-provider/lc0/README.md`); „did not pick up work“ —
  Provider da, holt aber nicht ab. Nach einem API-Neustart ist der letzte Abruf unbekannt, dann wird gewartet.
  „online“ = gepollt in den letzten `OnlineWindowSeconds` (30) (`EngineSelectorDirectory`; `LastSeenAt` schreibt
  `EngineBrokerMaintenanceService` alle 60 s, dazu alle 10 min eine Statistikzeile). Schalter
  `Engine:LocalBroker:Enabled` (Vorgabe an; aus = `/api/external-engine/*` 404).
* **Aufräumen (0.919.0)**: `EngineBrokerMaintenanceService` entfernt stündlich Registrierungen, deren Provider sich seit
  `Engine:LocalBroker:PruneAfterDays` (7; 0 = aus) nicht gemeldet hat (`LastSeenAt`, sonst `CreatedAt`) —
  `ExternalEngineRegistrationService.PruneStaleAsync`. Stand eine in der Hintergrund-Liste, merkt sich
  `LichessEngineCredentials.PrunedBackgroundNames` ihren Namen; meldet sich ein Provider mit diesem Namen neu an (neue
  Kennung), kommt sie von selbst zurück in die Liste. Anlass 09.11.2026: 17 tote PC-Einträge füllten den Deckel von
  32 Engines je Konto, neue Engines wurden abgewiesen (seit 0.937.0 sind es 64 je Konto, `MaxEnginesPerUser`). Die Engine-Liste (`GET /api/engine/external`) trägt je
  `rookhub`-Engine `lastSeenAt`; das Profil blendet Offline-Engines standardmäßig aus (Knopf zum Einblenden) und zeigt
  „zuletzt da“.

| Methode | Endpoint | Auth | Zweck |
|---------|----------|------|-------|
| GET | `/api/external-engine` | JWT oder Token `engine` | Registrierte Engines im Lichess-Format; `clientSecret` NUR für den Engine-Token |
| POST | `/api/external-engine` | Token `engine` | Registrieren `{ name, maxThreads, maxHash, variants, providerSecret, providerData? }` (gleicher Name = Aktualisierung) |
| PUT | `/api/external-engine/{id}` | Token `engine` | Registrierung ändern (neues `providerSecret` = neuer Selector) |
| DELETE | `/api/external-engine/{id}` | JWT oder Token `engine` | Engine entfernen (auch aus der Hintergrund-Liste); ein laufender Provider meldet sie beim nächsten Start neu an |
| POST | `/api/external-engine/work` | **anonym** (Selector ist der Nachweis) | Long-Poll `{ providerSecret }` → 200/204. Unbekannter Selector = 204 nach der Wartezeit, je Client-Adresse höchstens 30 je Minute (`UnknownSelectorThrottle`), darüber sofort 429 ohne Halten; Engine-Token widerrufen = 410 `engine_token_revoked` nach der Wartezeit; Rumpf ≤ 4 KB (`[RequestSizeLimit]`, sonst 413) |
| POST | `/api/external-engine/work/{id}` | **anonym** (Auftragskennung) | Chunked-Upload der UCI-Ausgabe bis `bestmove`; 404 = Auftrag weg/abgelaufen |
| POST | `/api/token/test` | **anonym** + RL | Lichess-kompatible Token-Prüfung (Rumpf `text/plain`, Tokens mit Komma, max. 20) → `{ token: { userId, scopes, expires } \| null }`; Scopes `engine:read,engine:write` NUR für Scope `engine`. Der Provider fragt hier vor dem Start (`preflight.py`) |

**Abweichungen von lila-engine — alle bewusst, alle mit Test:**
* `EmitBuilder` ist ein TREUER Port. `tools/emit-reference/run.sh` baut das Original (Rust, im Container) und lässt es
  gegen dieselben Fälle laufen; `EmitBuilderVectorTests` enthält dessen Ausgaben LITERAL. Wer am Emit dreht, lässt das
  Skript laufen und übernimmt die neuen Ausgaben nicht ungeprüft.
* Eine unlesbare `info`-Zeile, eine Zeile über 16 KiB und eine unbekannte JSON-Steuerzeile werden ÜBERSPRUNGEN (lila:
  400), ein Upload-Ende ohne `bestmove` beendet den Strom regulär (lila: 400 — genau diese 400 kostete bis d0eeb242
  fünf Sekunden je Suche). Warnungen je Upload auf drei gedeckelt. `bestmove (none)` erscheint nicht als Zug.
* Der `WorkSanitizer` weist VOR der Schlange ab, was keine legale Standardstellung ist (Gegner im Schach, Bauer auf der
  Grundreihe, Rochaderechte ohne König/Turm, Chess960-Rochaderechte, falsches e.p.-Feld) → **400**. Stockfish 19
  BEENDET sich bei so einer Stellung samt Provider (siehe Dockerfile); eine krumme Stellung kostete sonst den ganzen
  Engine-Pool einen Neustart. Der Worker setzt so einen Auftrag bei einer `rhe_`-Engine sofort auf `Failed`
  („Stellung abgewiesen: …“) statt ihn zwei Minuten zurückzustellen — Warten ändert daran nichts.
  **Dieselbe Prüfung auf den übrigen Wegen** (`WorkSanitizer.PositionError`, neben `PermissiveSan`, nicht darin):
  der Lichess-Broker (`eei_`) sendet eine ungültige Stellung gar nicht erst (400 mit `InvalidWork` → der Auftrag
  scheitert ebenso sofort), die Live-Analyse lehnt sie vor der Engine-Auflösung mit 400 `Invalid position: …` ab, und
  die Stockfish-CLI der Tipp-Generierung (`StockfishAnalyzer`) startet dafür keinen Prozess (Tipp ohne Engine-Signal).

**Fallen, an denen es STILL scheitert** (alle mit Test festgenagelt):
1. **Kestrels Mindest-Datenrate**: ein Upload schweigt zwischen zwei tiefen Iterationen minutenlang (nur das Keepalive
   alle 15 s); Kestrel bricht Rümpfe unter 240 B/s ab („Reading the request body timed out due to data arriving too
   slowly“). `Submit` setzt `IHttpMinRequestBodyDataRateFeature.MinDataRate = null` und `[DisableRequestSizeLimit]` —
   `EngineBrokerTests` (Integration, echter Kestrel) fällt ohne beides um.
2. **Rate-Limiter**: 13 Provider sind 78 Polls je Minute plus Uploads, der globale Deckel (damals 100/min, heute 300/min) je IP →
   `[DisableRateLimiting]` an Poll UND Upload (schaltet auch den globalen Limiter ab — per Test belegt: ohne es 429).
   Registrierung und `token/test` bleiben limitiert.
3. **Puffernde Proxys**: der Frontend-nginx hat `location ^~ /api/external-engine/` mit `proxy_request_buffering off`
   (sonst sammelt nginx den Chunked-Upload bis zum ENDE der Suche und die erste Zeile käme mit der letzten),
   `proxy_buffering off`, `client_max_body_size 0` und 3600-s-Timeouts (`DeploymentConfigTests`); nur der Poll
   `= /api/external-engine/work` hat eine eigene exakte location mit `client_max_body_size 8k`. **Der Nginx Proxy
   Manager davor puffert Anfragen per Vorgabe genauso** — Dev und Prod brauchen je eine Custom Location
   `/api/external-engine/` mit denselben Direktiven, sonst läuft der direkte Weg nur in Zeitlupe. Deploy-Schritt
   außerhalb des Repos, nur auf Zuruf (docs/todo-archiv.md). **Und die Registrierung heißt `/api/external-engine` OHNE
   Schrägstrich**: für genau diese URI antwortet nginx bei einer Präfix-location mit Schrägstrich und `proxy_pass`
   SELBST mit 301 auf „…/“ (an den Container-Port). Die exakte `location = /api/external-engine` nimmt ihr die URI
   weg (`DeploymentConfigTests`). Gefunden erst mit dem echten Provider — der Kestrel-Integrationstest geht an nginx
   vorbei.
4. **Die frühe Antwort**: ist der Anfragende weg (Browser zu, Worker bricht ab), antwortet der Broker dem Upload
   SOFORT 200 — so stoppt der Provider die Engine und holt den nächsten Auftrag. Kestrel meldet den dabei
   abgebrochenen Rumpf als `BadHttpRequestException` („Unexpected end of request content“), nicht als Abbruch: ob der
   Anfragende oder der Provider weg ist, entscheidet deshalb der Zustand des Auftrags, nicht der Ausnahmetyp.
5. **Unbekannter Selector = 204 nach der Wartezeit**, nicht 401/404: ein veralteter Provider pollte sonst im
   Sekundentakt Fehler (log-watcher `api_scan`), und ein fremder Selector verrät nichts. Polls loggen auf Debug,
   `/api/external-engine/work` zählt als Systemaufruf (`SystemCallClassifier`). **Das Halten ist je Client-Adresse
   gedeckelt** (Codereview 2026-09-29, A4-005, `UnknownSelectorThrottle`, 30 je Minute × `RateLimitScale`): darüber
   sofort 429 ohne Halten — der Provider wartet nach einer 4xx-Antwort selbst (Backoff bis 10 s), nach einem 204 dagegen
   nicht, deshalb bleibt das Halten innerhalb des Fensters. Bekannte Selectors laufen ungedrosselt. Der Poll-Rumpf ist
   auf 4 KB gedeckelt (`ExternalEngineController.MaxAcquireBodyBytes`), vorher band MVC bis zu 30 MB in einen String.
6. **Scope-Zaun je Scope** (`PatScopeFenceMiddleware.AllowedPrefixesByScope`): ein Token `engine` erreicht NUR
   `/api/external-engine/*`, einer `extension` nur `/api/extension/*`. Ein neuer Scope braucht dort einen Eintrag,
   sonst erreicht er gar nichts.
7. **Die Selector-Menge liegt im Speicher** (`EngineSelectorDirectory`, alle 60 s bzw. bei Registrierung neu geladen):
   ein Poll kostet keine Datenbankabfrage. Ein Neustart der API verliert die Schlangen — laufende Uploads enden, der
   Browser setzt fort (Abriss-Regel des Live-Pfads), der Worker pausiert und startet neu.
8. `LichessEngineCredentials` trägt die Hintergrund-Liste auch OHNE Lichess-Token (`EncryptedToken` leer):
   `DELETE /api/engine/credentials` löscht dann nur den Token, die Zeile mit `rhe_`-Hintergrund-Engines bleibt.

**Widerruf des Engine-Tokens** (`EngineTokenRevocation`, aufgerufen von `ApiTokenService.RevokeAsync`, also vom Profil und von
der Browser-Erweiterung):

- Betroffen sind die Registrierungen des Kontos, deren Provider zuletzt mit diesem Token abgefragt hat (Speicher), sonst die mit
  diesem `ApiTokenId`. Ist zu einer Registrierung kein Token bekannt, läuft sie weiter.
- **Maßgeblich ist nur der ausdrückliche Widerruf.** Token-Zeilen verschwinden auch bei Passwortwechsel, Zurücksetzen und
  Übernahme eines Gastkontos, oder sie laufen ab — dort arbeiten die Engines weiter. Geprüft wird deshalb nicht, ob es den Token
  noch gibt; der Widerruf steht an der Registrierung: `ProviderSelector` wird `revoked:` + die ersten 56 Zeichen (im selben
  Speichern wie das Löschen des Tokens, keine Migration, übersteht einen Neustart). Name, Kennung, `ApiTokenId`, `LastSeenAt`
  und die Hintergrund-Liste bleiben; aufgeräumt wird die Registrierung wie jede andere, die sich lange nicht meldet.
- **Aufträge:** wartende und abgeholte enden sofort mit 503 `engine not reachable`, ein laufender Upload endet mit dem letzten
  Stand — der Auftrags-Dienst gibt sie an eine andere Engine weiter, das Analysebrett fällt auf den Browser zurück. Die Engine
  gilt überall als aus.
- **Provider:** sein Poll wird wie ohne Arbeit gehalten und dann mit `410 { message, code: "engine_token_revoked" }` beantwortet
  (aus derselben Selector-Liste im Speicher, keine Datenbankabfrage). Der gepinnte Provider schreibt die Meldung ins Protokoll und
  fragt etwa alle 20 s wieder; mit `patch_token_revoked.py` beendet er die Engine und fragt alle fünf Minuten nach
  (`engine-provider/README.md`).
- **Neuanmeldung** (Start des Providers mit gültigem Token) schreibt den Selector neu — die Engine arbeitet sofort wieder, unter
  derselben Kennung.
- **Gemeinsames `PROVIDER_SECRET`:** tragen mehrere Registrierungen eines Kontos denselben Selector, sagt eine Abfrage nicht, zu
  welcher sie gehört. Dann zählt allein der Token, mit dem sich die Registrierung angemeldet hat (`ApiTokenId`), und der beim
  Abfragen gesehene wird auch nicht nachgetragen. Stillgelegt wird nur die Registrierung des widerrufenen Tokens; das Secret
  selbst bleibt gültig, solange eine andere es trägt. Wer Rechner einzeln abschalten will, gibt jedem ein eigenes.

**Vertragstest mit dem echten Provider**: `engine-provider/test/rookhub-broker.e2e.sh` (kein CI-Test — baut den
E2E-Stack und das Provider-Image, läuft rund zehn Minuten). Provider gegen `http://host.docker.internal:18099`
(Frontend-nginx-Hop), lichess.org/engine.lichess.ovh im Container auf 127.0.0.1 gesperrt; misst erste Zeile,
`pvs`, `bestmove`, zweiten Auftrag direkt danach und drei Minuten Last mit 12 Hintergrund-Engines; prüft die Logs
auf 503/ProviderTimeout, abgerissene Uploads und Lichess-Aufrufe. **Gemessen 2026-09-26** (Provider auf
`--cpus 6`, Live 2 Threads, Hintergrund je 1 Thread/64 MB): Live-Analyse Tiefe 18 × 3 Linien erste Zeile nach
0,55 s (kalte Engine), der zweite Auftrag direkt danach nach 0,05 s; drei Minuten Last mit 12 Hintergrund-Engines
(Tiefe 20, 2 Linien): 206 Aufträge angelegt, 182 fertig, 0 gescheitert, 11–18 je Engine; 22 Live-Proben daneben
erste Zeile im Mittel 0,11 s, höchstens 0,18 s; **0 × 503**, 0 abgerissene Uploads, keine Lichess-Erwähnung.

**Rollout** (nur auf Zuruf): Merge → NPM-Custom-Location auf Dev → Provider mit `ROOKHUB_URL` gegen Dev, Messung
wiederholen → Tag → NPM-Custom-Location auf Prod → in den Provider-Stacks einen ZWEITEN Dienst für den direkten Weg
DAZU (`.env` mit `ROOKHUB_URL`/`ROOKHUB_API_TOKEN`, 1 Live + Hintergrund-Engines) und den bestehenden Lichess-Dienst
auf die eine Live-Engine zurückfahren (0.538.0: beide Wege = zwei Container) und die Hintergrund-Liste im Profil auf
die `rhe_`-Engines. Die Lichess-Registrierungen bleiben liegen und stören nicht; der Lichess-Token bleibt für
Cloud-Engines und für das Analysebrett von lichess.org.

**Sitzungs-Epoche je Engine (0.989.2, `EngineSessionEpochs`)**: `EngineBrokerRouter` hängt an JEDE `sessionId` (Hintergrund
und Live, eigener Broker und Lichess) `-e<Prozessanteil><Zähler>` an, gekürzt auf 64 Zeichen (die Epoche bleibt ganz). Der
Prozessanteil (5 Zeichen, zufällig beim Start) sorgt dafür, dass nach JEDEM API-Neustart der erste Auftrag jeder Engine in
einer neuen Sitzung beginnt; den Zähler je Engine zählt der Auftrags-Worker bei erkannter fremder Ausgabe hoch. Grund: der
Provider schickt `ucinewgame` + `isready` nur bei neuer Sitzung, und sein `isready()` verwirft dabei alles bis `readyok` —
auch die Ausgabe einer Suche, die ihn „um eine Suche versetzt“ hat (siehe `hintergrund-analyseauftraege.md`, „Fremde
Engine-Ausgabe“). Sonst bleibt die Kennung gleich: Hash warm wie bisher, flache Aufträge behalten ihre eigene Sitzung (0.974.0).
