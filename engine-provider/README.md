# Eigene Engine für die RookHub-Analyse

Damit rechnet im RookHub-Analysebrett **Stockfish auf deinem eigenen Rechner** statt der
abgespeckten Browser-Engine — deutlich stärker, und du kannst es auch vom Handy aus nutzen.

Dieser Ordner enthält ein fertiges Docker-Setup dafür. Es läuft auf **deinem Rechner**, nicht
auf dem RookHub-Server.

## Wie das zusammenhängt

Zwei Wege, dieselbe Software auf deinem Rechner:

```
Direkt (empfohlen):   RookHub-Analysebrett  ──►  RookHub  ◄──  dieser Container  ──►  Stockfish
                         (Browser/Handy)                        (dein Rechner)

Über Lichess:         RookHub-Analysebrett  ──►  Lichess-Broker  ◄──  dieser Container  ──►  Stockfish
                                                (engine.lichess.ovh)
```

In beiden Fällen läuft der **offizielle Provider von Lichess** — RookHub spricht auf der direkten
Strecke dasselbe Protokoll wie Lichess (Engine anmelden, Arbeit holen, Suche hochladen). Der
Unterschied ist nur, wohin er sich verbindet. Praktische Folgen, für beide Wege:

- **Kein Port muss offen sein.** Der Container baut die Verbindung von sich aus nach außen
  auf — keine Freigabe im Router, kein DynDNS, kein Zertifikat.
- Dein Rechner muss laufen, wenn du analysieren willst. Ist er aus, rechnet RookHub still
  wieder mit der Browser-Engine weiter (und sagt es dir). Die Profil-Karte zeigt bei direkt
  angemeldeten Engines einen **Online-Punkt**.

**Warum direkt?** Über Lichess hängt alles an Lichess: dessen DDoS-Schutz drosselt je IP (acht
Provider auf einer Maschine gehen, zwölf nicht — und eine Überschreitung endete am 2026-09-11 in einer
IP-Sperre), Protokolländerungen kommen ohne Vorwarnung, und ohne Lichess-Konto geht es gar nicht.
Direkt mit RookHub gibt es nichts davon. Den Lichess-Weg brauchst du noch für **Cloud-Anbieter**
(stockfishcloud, Chessify), die selbst als Lichess-Provider auftreten — und wenn deine Engine **auch im
Analysebrett von lichess.org** stehen soll. Beides geht nebeneinander: ein zweiter Container aus
demselben Abbild (siehe „Beides gleichzeitig"). In RookHub stehen Engines beider Quellen in derselben
Liste und derselben Auswahl.

## Direkt mit RookHub (ohne Lichess) — empfohlen

**1. API-Token in RookHub anlegen** — Profil → *API-Tokens* → Name z. B. „Engine-Provider",
Bereich **„Engine"** wählen, anlegen, den angezeigten Token (`rkh_…`) kopieren. Er wird nur
EINMAL angezeigt. Ein Token mit Bereich „Extension" (für RepCheck) gilt hier nicht — und
umgekehrt: der Engine-Token öffnet nur die Engine-Anmeldung, nicht deine Repertoires.

**2. Container starten:**

```bash
cd engine-provider
cp .env.example .env
# .env öffnen: ROOKHUB_URL und ROOKHUB_API_TOKEN eintragen (bei Bedarf ENGINE_NAME/MAX_THREADS anpassen)
docker compose up -d --build
```

Die zwei Zeilen in der `.env`:

```bash
ROOKHUB_URL=https://rookhub.org
ROOKHUB_API_TOKEN=rkh_…
```

`ROOKHUB_URL` ist EINE Adresse für beides — Anmeldung und Arbeit (der Entrypoint gibt sie dem
Provider als `--lichess` und `--broker`). Beim Start prüft `preflight.py` den Token gegen
`{ROOKHUB_URL}/api/token/test`; läuft alles, steht im Log `Registering new engine` bzw.
`Updating engine`.

**3. In RookHub auswählen** — nichts weiter einzutragen: die Engine steht sofort im Profil unter
*Externe Engine* (mit Online-Punkt) und im Analysebrett in der Auswahl **Browser / \<dein
Engine-Name\>**. Für Hintergrund-Analysen dort die Hintergrund-Engines wählen.

Windows ohne Docker: in `windows/run_provider.ps1` `$rookhubUrl` setzen und den Token als
Umgebungsvariable `LICHESS_API_TOKEN` hinterlegen (der Provider kennt nur diesen Namen) — siehe
„Auf Windows" unten.

## Über Lichess (für Cloud-Anbieter und das Analysebrett von lichess.org)

**1. Lichess-Token anlegen** — mit den Scopes `engine:read` **und** `engine:write`:

<https://lichess.org/account/oauth/token/create?scopes[]=engine:read&scopes[]=engine:write&description=RookHub%20Engine%20Provider>

`engine:write` ist nötig, weil dein Rechner die Engine bei Lichess *anmeldet*. (Der Token,
den du später in RookHub hinterlegst, braucht nur `engine:read` — siehe Schritt 3.)

**2. Zweiten Container starten** — der Lichess-Weg hat seine eigene Datei `.env.lichess` (ohne
`ROOKHUB_URL`) und hängt am Compose-Profil `lichess`:

```bash
cd engine-provider
cp .env.lichess.example .env.lichess
# .env.lichess öffnen und LICHESS_API_TOKEN eintragen
docker compose --profile lichess up -d --build
```

Läuft alles, steht im Log `Registering new engine` bzw. `Updating engine`:

```bash
docker compose --profile lichess logs -f engine-provider-lichess
```

**3. In RookHub hinterlegen** — Profil → *Externe Engine*: dort einen Lichess-Token
eintragen (dafür genügt `engine:read`, du kannst aber denselben nehmen). Die Karte listet
danach die gefundenen Engines auf. Im Analysebrett erscheint über den Varianten eine
Auswahl **Browser / \<dein Engine-Name\>**. Über Lichess steht die Engine zusätzlich auch in
Lichess' eigenem Analysebrett zur Verfügung.

## Beides gleichzeitig: ein Container direkt, einer über Lichess

Ein Provider-Prozess bedient genau EINEN Broker. Direkt mit RookHub *und* über Lichess heißt deshalb
**zwei Container aus demselben Abbild**: `engine-provider` liest die `.env` (direkt), der zweite
Dienst `engine-provider-lichess` liest die `.env.lichess` und hängt am Profil `lichess`. Ohne Profil
läuft nur der direkte; mit Profil beide:

```bash
docker compose --profile lichess up -d --build   # beide Container
docker compose --profile lichess down            # beide stoppen — ohne Profil bleibt der Lichess-Container stehen
```

Sollen dauerhaft beide laufen, gehört `COMPOSE_PROFILES=lichess` in die `.env`; dann gilt jedes
`docker compose up`/`down` für beide. Fehlt die `.env.lichess` bei aktivem Profil, bricht Compose
mit einer klaren Meldung ab; ohne Profil wird sie nicht gebraucht. Rechenlast entsteht nur dort, wo
gerade gerechnet wird — ein wartender Provider kostet nichts.

Zwei Dinge dabei: **Hintergrund-Engines gehören in den direkten Container** (jede Lichess-Registrierung
zählt gegen die Drosselung je IP; über Lichess genügt meist die eine Live-Engine), und liegt der
Lichess-Token zusätzlich im RookHub-Profil, steht dieselbe Engine in RookHub zweimal — einmal unter
„Direkt mit RookHub", einmal in der Lichess-Liste mit Lichess-Markierung; ein Namenszusatz wie
„(Lichess)" hält das auseinander. Für Hintergrund-Analysen die direkte wählen. Derselbe Rechner kann
so auch während eines Umstiegs eine RookHub-Instanz über Lichess und eine direkt versorgen.

## Einstellungen

Alles über die `.env` (Details stehen als Kommentar an jeder Variable):

| Variable | Wofür |
|---|---|
| `ROOKHUB_URL` | **Direkt mit RookHub:** Adresse von RookHub, z. B. `https://rookhub.org`. Setzt Anmeldung (`--lichess`) und Arbeit (`--broker`) darauf; ausdrücklich gesetzte `LICHESS_URL`/`BROKER_URL` gewinnen. Leer = über Lichess |
| `ROOKHUB_API_TOKEN` | **Direkt mit RookHub: Pflicht.** API-Token (`rkh_…`) mit Bereich „Engine" aus dem RookHub-Profil. Mit `ROOKHUB_URL` hat er Vorrang vor einem daneben stehenden `LICHESS_API_TOKEN`; ohne `ROOKHUB_URL` ist er ein Fehler (bei Lichess gilt er nicht) |
| `LICHESS_API_TOKEN` | **Über Lichess (`.env.lichess`): Pflicht.** Token mit `engine:read` + `engine:write` |
| `COMPOSE_PROFILES` | In der `.env`: `lichess` startet den zweiten Container dauerhaft mit (statt `--profile lichess` bei jedem Aufruf) |
| `LICHESS_URL` / `BROKER_URL` | Nur für Sonderfälle: Anmeldung bzw. Arbeit an eine andere Adresse als `ROOKHUB_URL` |
| `ENGINE_NAME` | Anzeigename in der RookHub-Auswahl |
| `MAX_THREADS` | Rechenkerne (leer = alle Kerne des Rechners) |
| `MAX_HASH` | Hash-Tabelle in MiB (leer = 512) |
| `KEEP_ALIVE` | Sekunden, die ein unbenutzter Stockfish-Prozess im Speicher bleibt (leer = 300). Für Hintergrund-Analysen hochsetzen — siehe unten |
| `ENGINE_PATH` | Andere UCI-Binärdatei statt des mitgelieferten Stockfish 18 |
| `LOG_LEVEL` | `debug` hilft bei der Fehlersuche |
| `ENGINE_PRIMARY_NAME` / `ENGINE_PRIMARY_MAX_THREADS` / `ENGINE_PRIMARY_MAX_HASH` | Die EINE Haupt-Engine für die Live-Analyse — siehe unten |
| `ENGINE_BACKGROUND_NAME` / `ENGINE_BACKGROUND_MAX_THREADS` / `ENGINE_BACKGROUND_MAX_HASH` | Die Hintergrund-Engines, alle gleich |
| `ENGINE_BACKGROUND_COUNT` | Wie viele Hintergrund-Engines (leer = nur eine einzelne Engine wie früher; max. 15) |
| `ENGINE_COUNT` | Älteres Schema: Engines von Hand durchnummerieren (max. 16) |
| `ENGINE_<i>_NAME` / `_MAX_THREADS` / `_MAX_HASH` | Einstellungen der i-ten Engine; schlagen die Werte oben |
| `PROVIDER_START_DELAY` | Sekunden Pause zwischen den Provider-Starts bei mehreren Engines (leer = 3, 0 = aus) — siehe unten |
| `ENGINE_SCHEDULE` | Zeitplan: wann wie viel gerechnet wird (leer = immer alles) — siehe unten |
| `ENGINE_SCHEDULE_SCOPE` | Worauf der Prozentsatz zielt: `background` (Vorgabe, Live-Engine bleibt an) oder `all` |
| `TZ` | Zeitzone des Zeitplans (Vorgabe `Europe/Vienna`; der Container selbst liefe sonst in UTC) |
| `SCHEDULE_TICK` | Sekunden zwischen zwei Blicken auf die Uhr (leer = 20; mit CPU-Druck das halbe Messintervall, also 15) |
| `ENGINE_CPU_PRESSURE` | `auto` (Vorgabe): bei anhaltendem CPU-Druck selbst weniger Hintergrund-Engines; `off` = wie früher — siehe unten |
| `ENGINE_CPU_PRESSURE_MIN` | So viele Hintergrund-Engines bleiben auch unter Druck (Vorgabe 0 = nur die Live-Engine) |
| `ENGINE_CPU_PRESSURE_*` | Schwellen, Zähler, Messintervall, Abkühlzeit — Tabelle unter „CPU-Druck" |

Nach einer Änderung an der `.env` den Container neu starten, sonst gilt weiter der alte Stand:

```bash
docker compose up -d     # übernimmt die geänderte .env
docker compose down      # Provider stoppen (Engine verschwindet dann aus der RookHub-Auswahl)
```

### `KEEP_ALIVE`

Ein Stockfish-Prozess, der länger als `KEEP_ALIVE` Sekunden keine Suche hatte, wird beendet und beim
nächsten Auftrag neu gestartet. Für Hintergrund-Aufträge lohnt ein hoher Wert:

```dotenv
KEEP_ALIVE=86400      # 24 h
```

Der Prozess bleibt dann länger im RAM — was hier erwünscht ist, weil die warme Hashtabelle ein
Fortsetzen nach einer Pause fast kostenlos macht.

Bis 0.478.10 stand hier eine Warnung: der damals gepinnte Provider erneuerte seinen „zuletzt
benutzt"-Stempel erst am ENDE einer Suche, und sein Wachhund schoss jede Suche ab, die länger als
`KEEP_ALIVE` lief (ab Tiefe ~29 mit 5 Linien schon eine einzige Iteration). Der heutige Stand erneuert
den Stempel während der Suche und beendet nur Prozesse, die wirklich untätig sind.

### Provider-Stand: Suchende und Lebenszeichen

Der gepinnte Provider (`PROVIDER_SHA` im `Dockerfile`, Stand `d0eeb242` vom 2026-09-06) erfüllt zwei
Regeln des Brokers, an denen RookHub hängt. Das frühere Lebenszeichen patcht dieses Image nicht mehr hinein; ein anderer, kleinerer Eingriff kam mit
0.535.1 dazu (siehe unten).

**Jede Suche endet mit `bestmove`.** Der Broker verlangt das seit 2026-09-06 (lila-engine `0e1223b`)
und weist einen Upload ohne mit `400 uci protocol error: expected bestmove before end of stream` ab.
Der bis 0.478.10 gepinnte Stand (`a6ef15a8`) schickte nie ein `bestmove`, bekam die 400 also bei
JEDER Suche, schlief danach 5 s und holte erst dann den nächsten Auftrag. Am Brett hieß das: **ein Zug
kurz nach einer beendeten Suche wartete rund vier Sekunden**, bis die Engine anlief.

**Lebenszeichen alle 15 s** (`{"keepalive":true}`, vom Broker an den Empfänger durchgereicht). Der
Provider gibt nur `info`-Zeilen **mit `score`** weiter; zwischen zwei tiefen MultiPV-Iterationen
vergehen Minuten, und der Broker schließt eine Verbindung nach 60 s Stille. Ohne Lebenszeichen kam ein
Hintergrund-Auftrag nie über die Tiefe hinaus, die zwischen zwei Abrissen erreichbar ist (beobachtet:
Tiefe 20/22 bei 23 Aufträgen, Tiefe 29 bei tiefen Aufträgen). Bis 0.478.10 hat dieses Image dafür einen
eigenen Eingriff in den Provider gepatcht (`patch_provider.py`, eine Wiederholung der letzten
`info`-Zeile); der heutige Stand macht es selbst. Die Variable `HEARTBEAT_SECONDS` ist damit
wirkungslos und kann aus einer bestehenden `.env` gestrichen werden.

`python3 test/provider.test.py <provider.py>` prüft beides gegen einen nachgebauten Broker — dazu,
dass score-lose Zeilen beim Provider bleiben und dass auch ein Zug WÄHREND einer Suche sofort startet.
Gegen den alten Stand schlägt der Test mit genau den vier bis fünf Sekunden Wartezeit fehl. **Beim
Aktualisieren des Pins** läuft er in der CI mit: die Regeln des Brokers ändern sich, ohne dass ein
bereits laufender Provider davon erfährt.

**Ein Eingriff bleibt: eine frische Verbindung je Upload** (`patch_force_close.py`, seit 0.535.1). Der
asynchrone Provider schickt den Upload einer Suche über eine aiohttp-Sitzung mit Verbindungs-Pool: die
Verbindung zum Broker bleibt nach einer Antwort offen und wird für den nächsten Upload wiederverwendet.
Schließt die Gegenseite sie inzwischen (nginx nach dem Ende eines Streams, oder weil der Anfragende weg
ist), merkt aiohttp das erst beim nächsten Schreiben — der Auftrag ist da schon abgeholt, die Engine hat
`go`, der Upload stirbt im ersten Byte („Connection closed while streaming analysis"), und der Anfragende
wartet 15 s ins Leere (Broker-503). Gemeldet als [external-engine #45](https://github.com/lichess-org/external-engine/issues/45)
mit A/B-Nachweis: `TCPConnector(force_close=True)` für die Upload-Sitzung behebt es — so machte es der alte
Provider mit `requests.post` ohnehin. Die Poll-Sitzung bleibt im Pool (die Abfrage alle 10 s soll keinen
TLS-Handshake kosten). Der Patch wird NACH der Prüfsummen-Kontrolle angewandt und bricht den Build ab, wenn
die Textstelle fehlt; `test/provider.test.py` prüft, dass drei Uploads auf drei Verbindungen kommen. Behebt
upstream das Problem, fliegen Skript und Dockerfile-Zeilen wieder raus.

**Zweiter Eingriff: Abgerissener Upload — „um eine Suche versetzt"** (`patch_search_owner.py`, seit 0.989.3).
*Fehlerbild* (Prod 16./17.11.2026, auf allen Rechnern): ab einem API-Neustart liefert JEDER Auftrag eines
Provider-Prozesses die Zeilen der VORIGEN Stellung samt deren `bestmove` (in der eigenen FEN illegal) und endet
sofort, erreichte Tiefe 16–19 statt 20 — bis der Provider-Prozess endet. *Ursache*: der Upload einer Suche ist
ein Async-Generator, das Aufräumen einer abgebrochenen Suche (`stop`, dann bis zu ihrem `bestmove` lesen) stand
in dessen `finally`. Merkt aiohttp den Abriss beim SCHREIBEN einer Zeile (Stockfish liefert die ersten Tiefen im
Schwall), bleibt der Generator am `yield` liegen und räumt nie oder viel später auf. Der nächste Auftrag liest
dann die Reste der alten Suche bis zu deren `bestmove`, endet damit „regulär" und lässt die eigene Suche
ungelesen stehen — ab da liest jeder Auftrag die Ausgabe seines Vorgängers. Läuft das `finally` später doch
noch, schickt es `stop` an die gerade laufende, fremde Suche (sie endet zu flach) und liest als zweiter Leser
mit. Nachgestellt mit echtem Stockfish und der Schein-Engine (`test/provider_offset.test.py`: Verbindung
gekappt, Broker kurz weg, späte Finalisierung; `test/search_owner.test.py` Schritt für Schritt); ein 502 mitten
im Upload löst es nicht aus. Ein Auftrag mit neuer `sessionId` (`ucinewgame` + `isready`) heilt den Versatz
(nachgeprüft mit beiden Engines). *Behebung*: die Engine führt selbst, ob eine Suche aussteht und wem sie
gehört; gelesen wird nur über EINEN Lese-Task. Vor `position`/`go` räumt jeder neue Auftrag eine ausstehende
Suche ab (`stop`, bis `bestmove` lesen und verwerfen; ohne Antwort binnen 30 s wird die Engine neu gestartet),
und das `finally` eines verlassenen Generators tut nichts mehr, sobald ein neuerer Auftrag die Engine hat.
**Ältere Clients behalten den Fehler, bis sie neu gebaut bzw. aktualisiert sind**: Docker-Abbilder (Stockfish
und Lc0) neu bauen, unter Windows und ohne Docker `patch_search_owner.py` neben das Provider-Skript legen
(Schritt 3 unten) und den Provider neu starten — `run_provider.ps1` wendet ihn beim Start selbst an.

**Dritter Eingriff: Token widerrufen** (`patch_token_revoked.py`). Wird der Engine-Token im RookHub-Profil widerrufen,
beantwortet RookHub die Abfragen der damit angemeldeten Engine mit `410` (`engine_token_revoked`). Der Provider schreibt
dann, was zu tun ist (neuen Token mit Bereich „Engine“ anlegen, eintragen, neu starten), beendet die Engine und fragt nur
noch alle fünf Minuten nach. Ein Provider ohne den Eingriff bekommt ebenfalls keine Arbeit; er schreibt die Antwort von
RookHub als Fehler ins Protokoll und fragt etwa alle 20 Sekunden wieder (RookHub hält jede Abfrage zehn Sekunden, der
Provider wartet danach bis zu zehn). In den Docker-Abbildern ist der Eingriff nach dem nächsten Neubau enthalten; unter
Windows und ohne Docker liegt die Datei im geklonten Repo in diesem Ordner — neben das Provider-Skript kopieren und
`python patch_token_revoked.py example-provider.py` ausführen (`run_provider.ps1` wendet sie beim Start selbst an, wenn sie
dort liegt). `test/token_revoked.test.py` prüft ihn gegen einen nachgebauten Broker.

### Zeitplan (`ENGINE_SCHEDULE`)

Ohne Zeitplan rechnen alle Engines rund um die Uhr. Oft soll das nicht sein: tagsüber gehört der
Rechner jemand anderem, abends darf er voll laufen, und an Tagen dazwischen reicht die halbe Kraft.
Dafür gibt es Regeln, mit `;` getrennt, je Regel **`<Tage> <von>-<bis> <Prozent>`**:

```dotenv
ENGINE_SCHEDULE=Mo-Do 08:00-17:00 0%; Fr 08:00-14:00 25%; Sa,So 100%
```

- **Tage**: `mo di mi do fr sa so` (auch `mon tue wed thu fri sat sun`), Bereiche (`mo-do`, auch über
  das Wochenende: `fr-mo`), Listen (`sa,so`) oder `*` für jeden Tag.
- **Zeiten**: `HH:MM-HH:MM`. Das Ende zählt nicht mehr dazu, `08:00-17:00` und `17:00-22:00`
  überschneiden sich also nicht. Die Spanne darf über Mitternacht gehen (`22:00-06:00`) und gehört
  dann zu dem Tag, an dem sie beginnt: `Fr 22:00-06:00 0%` gilt von Freitag 22:00 bis Samstag 06:00
  (nicht am Freitagmorgen). Ohne Uhrzeit gilt die Regel den ganzen Tag (`Sa,So 100%`).
- **Prozent**: 0 bis 100. Die **erste passende** Regel gilt; passt keine, wird mit 100 % gerechnet.

Was der Prozentsatz bedeutet:

| Wert | Was läuft |
|---|---|
| `0%` | **Nichts.** Alle Provider werden beendet, die Engines verschwinden aus RookHub wie bei einem ausgeschalteten Rechner |
| `100%` | Alle Engines |
| dazwischen | Siehe `ENGINE_SCHEDULE_SCOPE` |

**Worauf der Anteil zielt** (`ENGINE_SCHEDULE_SCOPE`, Vorgabe `background`):

| Scope | Bei 25 % und 1 + 15 Engines | Wofür |
|---|---|---|
| `background` | Live-Engine **plus vier** Hintergrund-Engines (5 Prozesse) | Der Rechner soll jederzeit auf eine Stellung antworten können, gedrosselt wird nur die Dauerlast |
| `all` | **Vier** Engines insgesamt, die Live-Engine zählt mit | Der Rechner gehört nebenbei jemand anderem — auch die Live-Engine soll zurückstecken |

Gerundet wird kaufmännisch, und solange überhaupt gerechnet wird, läuft mindestens eine Engine.
`0%` hält in beiden Fällen alles an.

Eine frisch geschriebene Regel lässt sich nachrechnen, ohne sie eine Nacht lang zu beobachten:

```bash
docker compose run --rm -e ENGINE_SCHEDULE_AT="Mo 09:00" engine-provider
# ZEITPLAN Mo 09:00: 0% — 0 von 16 Engine(s)
```

Eine kaputte Regel beendet den Container beim Start mit einem Satz, der sagt, welches Stück nicht
stimmt — lieber das als ein Zeitplan, der stillschweigend immer 100 % fährt.

**Zeitzone.** Ein Container läuft ab Werk in UTC — „08:00" läge dort im Sommer zwei Stunden daneben.
Gerechnet wird deshalb in `TZ` aus der `.env`, ohne Angabe in `Europe/Vienna` (dieselbe Vorgabe wie die
Sperrzeiten von RookHub). Unter Windows gilt die Uhr des Rechners.

**RookHub erfährt den Zeitplan.** Auf dem direkten Weg (`ROOKHUB_URL`) meldet der Client seinen Zeitplan
beim Start und danach alle sechs Stunden an RookHub, samt Platz jeder Engine. RookHub rechnet damit für
jede Engine dasselbe nach wie der Client und schickt einer abgeschalteten keine Arbeit mehr, statt sie
anzuschreiben und erst nach 15 Sekunden auszuweichen. Die Regel dahinter:

| Client | RookHub richtet sich nach |
|---|---|
| meldet einen Zeitplan | **diesem Zeitplan** — auch in RookHubs eigenen Sperrzeiten, wenn der Client dann rechnet |
| meldet keinen (kein `ENGINE_SCHEDULE`, über Lichess, ältere Fassung) | **RookHubs Sperrzeiten** für den Stapel (Meister-, Vereins-, Ligapartien); normale Aufträge jederzeit |

Wird `ENGINE_SCHEDULE` wieder geleert, meldet der Client beim nächsten Start eine leere Regel, und RookHub
fällt für diese Engines auf seine Sperrzeiten zurück.

> **Was beim Abschalten mit laufenden Aufträgen passiert:** Der Provider wird beendet, RookHub
> bekommt für diese Engine nach 15 Sekunden einen 503 und gibt den Auftrag einer anderen Engine aus
> der Hintergrund-Liste. Die bis dahin erreichte Tiefe bleibt erhalten, die Suche setzt dort wieder
> an. Steht die abgeschaltete Engine als EINZIGE in der Liste, wartet der Auftrag, bis sie
> wiederkommt.

### CPU-Druck (`ENGINE_CPU_PRESSURE`)

Mehr Engines als freie Kerne bringen keinen Durchsatz, nur Wartezeit für alle. Anlass war der 09.11.2026:
auf dem Server liefen fünf Engines neben Builds und anderen Lasten, die Load stieg bis 200 — jede Engine
bekam rund anderthalb Kerne, ein Auftrag auf Tiefe 30 kam kaum voran, und der Rest der Maschine wurde
mit ausgebremst. Seitdem misst der Container selbst, ob die CPU unter Druck steht, und **beendet bei
anhaltendem Druck eine Hintergrund-Engine nach der anderen**; wird es wieder ruhig, startet er sie
nacheinander wieder. Die **Live-Engine bleibt immer** — dort wartet ein Mensch auf eine Stellung.

**Was gemessen wird** (alle `ENGINE_CPU_PRESSURE_INTERVAL` Sekunden, Vorgabe 30):

| Quelle | Bedeutung |
|---|---|
| PSI `some avg60` des eigenen cgroups (`/sys/fs/cgroup/cpu.pressure`) | Anteil der letzten Minute, in dem mindestens eine **unserer** Engines auf die CPU warten musste |
| PSI `some avg60` systemweit (`/proc/pressure/cpu`) | dasselbe für **alle** Prozesse der Maschine |
| Rückfall ohne PSI: 1-min-Load (`/proc/loadavg`) je Kern | Kerne = Quota aus `cpu.max` (`cpus:` in der compose.yml), sonst die erlaubten Kerne (`nproc`) |

Von den beiden PSI-Werten zählt der **höhere**: verhungern die eigenen Engines, rechnen sie ohnehin kaum;
verhungern die anderen, bremsen wir sie. Gibt es PSI, entscheidet PSI allein — die Load zählt auch
Prozesse, die auf die Platte warten (Swap, Builds), und `/proc/loadavg` gilt im Container für den ganzen
Host. Sie springt nur ein, wenn der Kernel kein PSI liefert. **Die eigene Last der Engines zählt mit**,
das ist gewollt: 17 Engines auf 16 Kernen SIND Druck. Füllen die Engines die Kerne genau (z. B. 4 × 2
Threads bei `cpus: 8`), wartet niemand, PSI bleibt niedrig, und es läuft alles.

**Wie entschieden wird** — mit Hysterese, damit nichts flattert:

| Regel | Vorgabe |
|---|---|
| **Senken** um 1, wenn `HIGH_COUNT` Messungen in Folge über der oberen Schwelle liegen | 2 Messungen (1 min): PSI ≥ 25 % (ohne PSI: Load/Kern ≥ 1,5) |
| … frühestens `COOLDOWN` Sekunden nach der letzten Senkung | 60 s |
| **Anheben** um 1, wenn `LOW_COUNT` Messungen in Folge unter der unteren Schwelle liegen | 10 Messungen (5 min): PSI < 10 % (ohne PSI: Load/Kern < 0,9) |
| dazwischen | nichts — es bleibt, wie es ist |
| Untergrenze `ENGINE_CPU_PRESSURE_MIN` (Hintergrund-Engines) | 0: unter Druck darf es bis auf die Live-Engine allein hinuntergehen |

Nach jeder Änderung beginnt die Zählung von vorn: zurück von 0 auf 1 Hintergrund-Engine geht es also
genauso erst nach 10 ruhigen Messungen wie von 3 auf 4. Abgeschaltet wird **von hinten** — die Engine mit
der höchsten Nummer zuerst („…Hintergrund 4", dann „…Hintergrund 3" …), wieder angeworfen in umgekehrter
Reihenfolge. So bleiben die Namen und damit die Registrierungen stabil: eine Engine kommt mit derselben
Kennung zurück, die Hintergrund-Auswahl im Profil bleibt gültig.

| Variable | Vorgabe | Wofür |
|---|---|---|
| `ENGINE_CPU_PRESSURE` | `auto` | `off` = keine Messung, alle Engines laufen (wie vor dieser Fassung) |
| `ENGINE_CPU_PRESSURE_MIN` | `0` | Mindestzahl Hintergrund-Engines unter Druck (z. B. `1`, wenn immer eine weiterrechnen soll) |
| `ENGINE_CPU_PRESSURE_INTERVAL` | `30` | Sekunden zwischen zwei Messungen |
| `ENGINE_CPU_PRESSURE_HIGH_PSI` / `_LOW_PSI` | `25` / `10` | PSI-Schwellen in Prozent |
| `ENGINE_CPU_PRESSURE_HIGH_LOAD` / `_LOW_LOAD` | `1.5` / `0.9` | Load je Kern (nur ohne PSI) |
| `ENGINE_CPU_PRESSURE_HIGH_COUNT` / `_LOW_COUNT` | `2` / `10` | Messungen in Folge zum Senken / Anheben |
| `ENGINE_CPU_PRESSURE_COOLDOWN` | `60` | Sekunden zwischen zwei Senkungen |

Eine unsinnige Angabe (Buchstaben, untere über oberer Schwelle, negative Mindestzahl) beendet den
Container beim Start mit einem `FEHLER:`-Satz. Bei einer einzelnen Engine (ohne Hintergrund) gibt es
nichts abzuschalten — dort ändert sich nichts.

**Im Log** steht beim Start eine Zeile mit den Schwellen und der ersten Messung, danach je Änderung eine
Zeile mit beiden Messwerten:

```text
CPU-Druck aktiv: weniger Hintergrund-Engines ab PSI 25 % (ohne PSI: Load/Kern 1.5), mindestens 0 Hintergrund-Engine(s) — jetzt: PSI some avg60 3.0 % (cgroup 0.0, System 3.0), Load 10.17 / 8.0 Kerne = 1.27 → low
CPU-Druck: PSI some avg60 41.2 % (cgroup 38.0, System 41.2), Load 23.50 / 8.0 Kerne = 2.94 — senke auf 4 von 5 Engine(s) (vorher 5; 2 Messungen in Folge über der Schwelle).
CPU-Druck: beende 'RookHub Server 19 Hintergrund 4'
```

Nachsehen, was der Container gerade misst: `docker compose exec engine-provider python /opt/cpu_pressure.py measure`.

**Was mit dem laufenden Auftrag passiert:** dasselbe wie beim Zeitplan und bei `docker stop`. Der Provider
wird mit SIGTERM beendet (die Engine darunter gleich mit), seine Verbindung reißt, RookHub sieht das sofort,
stellt den Auftrag mit der erreichten Tiefe zurück und vergibt ihn an eine andere Engine der
Hintergrund-Liste. Bekommt eine eben abgeschaltete Engine noch einen neuen Auftrag, geht er nach 15 s (503)
an die nächste — wie bei einem ausgeschalteten Rechner.

**Zusammenspiel:**

- **Zeitplan**: es läuft nie mehr, als der Zeitplan erlaubt — die Zahl ist `min(Zeitplan, CPU-Druck)`.
  Die Meldung an RookHub (siehe „RookHub erfährt den Zeitplan") enthält nur den Zeitplan, nicht den Druck.
- **`cpu_shares`/`cpu.weight`** (z. B. `cpu_shares: 128` auf einem Server, der vor allem anderes tun soll):
  die niedrige Gewichtung lässt den Kernel die Engines zuerst warten lassen. Genau das zeigt der PSI-Wert
  des eigenen cgroups — mit `cpu_shares` stecken die Engines also nicht nur je Zeitscheibe zurück, sondern
  der Container gibt bei anhaltender Konkurrenz ganze Engines ab, deren Hashtabellen sonst im Speicher lägen.
- **`cpus:`** (Quota): mehr Threads als Quota warten ebenfalls (PSI des cgroups) — passt `MAX_THREADS` nicht
  zur Quota, wird das sichtbar.
- **Neustart**: der Zustand liegt nur im Speicher. Nach einem Neustart des Containers laufen erst wieder alle
  Engines, unter Druck geht es dann binnen weniger Minuten wieder hinunter.
- Mit `ENGINE_CPU_PRESSURE=auto` (oder einem Zeitplan) arbeitet der Container mit der Aufsicht, die im Takt
  nachsieht: stirbt ein Provider, endet der Container wie bisher mit dessen Exit-Code — nur bis zu einem
  Takt (15 s) später als ohne.

### Gestaffelte Starts (`PROVIDER_START_DELAY`)

Jeder Provider registriert sich beim Start bei lichess.org (Engine-Liste holen, Eintrag aktualisieren).
Bei mehreren Engines im Container passierte das bisher **gleichzeitig** — und dreizehn Registrierungen
im selben Augenblick hielt der DDoS-Schutz von Lichess für einen Angriff: am 2026-09-11 erst `429`,
dann eine Sperre der ganzen IP, null registrierte Engines, und jeder Neustart des Containers wiederholte
genau das. Der Entrypoint wartet deshalb `PROVIDER_START_DELAY` Sekunden zwischen zwei Starts (Vorgabe 3;
13 Engines sind damit nach gut einer halben Minute alle da). `0` schaltet die Pause ab; bei einer einzelnen
Engine hat sie keine Wirkung. Beim Start steht je Engine eine Zeile „Warte 3 s vor Engine 2/13" im Log.

### Für Analyse-Aufträge: VIELE Engines mit WENIGEN Threads

Stockfish skaliert über Kerne schlecht, und für Analyse-Aufträge zählt ohnehin nicht die Zeit einer
Suche, sondern der **Durchsatz** — n Stellungen auf feste Tiefe, und die zerfallen in unabhängige
Teile. Gemessen am 2026-09-10 in einem Container mit 8 Kernen (Stockfish 19, Tiefe 20, 5 Linien,
8 echte Stellungen aus einer laufenden Warteschlange; gemessen wurde die WANDUHR für dieselbe
Menge Arbeit, die Engines liefen also wirklich gleichzeitig):

| Aufteilung | Wanduhr | Stellungen/Min | Gewinn |
|---|---|---|---|
| 1 Engine × 8 Threads | 66,2 s | 7,2 | 1,00× |
| 2 × 4 | 43,4 s | 11,1 | 1,53× |
| **4 × 2** | **22,4 s** | **21,4** | **2,95×** |
| 8 × 1 | 21,4 s | 22,4 | 3,10× |

Eine EINZELNE Suche wurde von 1 auf 8 Threads nur um den Faktor 1,13 schneller (6,2 s → 5,5 s) —
bei MultiPV 5 und dieser Tiefe bringen zusätzliche Threads fast nichts. Vier Instanzen holen fast
den ganzen Gewinn; acht bringen nur noch 5 % mehr und kosten vier weitere Registrierungen samt
eigener Hashtabelle.

```dotenv
# Die HAUPT-Engine für die Live-Analyse (immer genau eine)
ENGINE_PRIMARY_NAME=RookHub Server 19
ENGINE_PRIMARY_MAX_THREADS=8              # dort wartet ein Mensch auf EINE Stellung
ENGINE_PRIMARY_MAX_HASH=4096

# Die HINTERGRUND-Engines (alle gleich eingestellt)
ENGINE_BACKGROUND_NAME=RookHub Server 19 Hintergrund
ENGINE_BACKGROUND_MAX_THREADS=2
ENGINE_BACKGROUND_MAX_HASH=1024

# Wie viele davon
ENGINE_BACKGROUND_COUNT=4
```

Die Namen entstehen daraus als „…Hintergrund", „…Hintergrund 2", „…Hintergrund 3", …: die ERSTE
ohne Ziffer. Das ist keine Kosmetik — der Name IST die Identität der Lichess-Registrierung, und
eine Ziffer an der ersten machte aus jeder bestehenden Engine eine neue mit neuer Kennung.

Die früheren Namen dieser sieben Zeilen (`LIVE_NAME`, `LIVE_MAX_THREADS`, `LIVE_MAX_HASH`,
`BACKGROUND_NAME`, `BACKGROUND_MAX_THREADS`, `BACKGROUND_MAX_HASH`, `BACKGROUND_COUNT`) gelten
weiterhin als Rückfall: eine bestehende `.env` läuft unverändert weiter. Stehen beide da, gewinnt
die Schreibweise mit `ENGINE_`-Präfix.

Das ältere Schema (`ENGINE_COUNT` + `ENGINE_<i>_NAME/_MAX_THREADS/_MAX_HASH`) gilt weiter und
schlägt diese Werte — gebraucht nur noch für eine Engine, die aus der Reihe fallen soll.

Die **Live**-Engine behält alle Kerne: dort zählt die Zeit bis zum Ergebnis, nicht der Durchsatz.
Läuft sie, teilt sie sich die Kerne mit den Hintergrund-Engines — die werden dann eben langsamer.

In RookHub müssen die Hintergrund-Engines im Profil ALLE ausgewählt sein (Mehrfachauswahl, seit
0.460.0): der Server rechnet je Engine genau einen Auftrag, es laufen also so viele nebeneinander,
wie dort stehen. Live gemessen stieg der Durchsatz einer echten Warteschlange dabei von gut 4 auf
21 Stellungen je Minute.

### Zwei Engines: Live + Hintergrund

Ein Stockfish-Prozess rechnet immer nur **eine** Suche; ein neuer Auftrag an dieselbe Engine
ersetzt den laufenden. Wer neben der Live-Analyse Stellungen im Hintergrund abarbeiten lassen
will, braucht deshalb eine **zweite registrierte Engine** — und die kommt aus demselben Container:

```dotenv
ENGINE_COUNT=2
ENGINE_1_NAME=RookHub Server Live
ENGINE_2_NAME=RookHub Server Hintergrund
MAX_HASH=1024
ENGINE_2_MAX_HASH=8192      # große Hashtabelle: warme Stellungen überleben Pausen länger
```

Beide Engines dürfen **alle Kerne** behalten (`MAX_THREADS` leer): RookHub pausiert die
Hintergrund-Engine, sobald auf der Live-Engine gerechnet wird, und lässt sie erst nach einer
Ruhephase weiterlaufen — die beiden laufen also praktisch nie gleichzeitig, nur der RAM für zwei
Hashtabellen fällt doppelt an. In RookHub erscheinen beide Namen in der Engine-Auswahl; welche
davon die Hintergrund-Engine ist, legst du im Profil fest.

Stirbt einer der Provider, endet der ganze Container mit dessen Exit-Code und `restart:` zieht
alle Engines gemeinsam neu hoch (kein halb lebender Pool). Die Logzeilen beider Provider laufen
in einem Strom zusammen; jeder meldet beim Start seinen Namen.

**Auf dem Arbeitsrechner** lohnt sich `MAX_THREADS` ein bis zwei Kerne unter der Kernzahl —
sonst zieht eine tiefe Analyse den Rechner spürbar zu. Ein zusätzliches `cpus:`-Limit in der
`compose.yml` (auskommentiert vorhanden) begrenzt es hart; der Provider selbst kennt dieses
Limit nicht, deshalb beide Werte zueinander passend setzen.

## Eigene Engine statt des mitgelieferten Stockfish

Der Container bringt **Stockfish 19** mit — die offizielle Binärdatei. Bewusst nicht das
Debian-Paket: das ist ein generischer Build ohne AVX2/BMI2-Nutzung und rechnet auf derselben CPU
rund ein Drittel langsamer (auf dem Testserver gemessen: 4,98 vs. 8,39 Mio Knoten/s).

Seit Stockfish 19 gibt es **keine Varianten-Dateien** mehr: eine universelle Binärdatei erkennt
die CPU-Merkmale zur Laufzeit selbst (auf dem Testserver meldet sie `x86-64-bmi2`). Eine andere
Plattform (arm64, riscv64) wählt man über `SF_ASSET` samt passender `SF_SHA256`; den alten
`SF_VARIANT` gibt es nicht mehr.

⚠️ Stockfish 19 prüft Stellungen streng und **beendet sich bei einer ungültigen** (etwa einer
königlosen Diagramm-Stellung aus einer Chessable-Info-Linie) mit
`info string CRITICAL ERROR … Incorrect number of kings`. Der Provider stirbt mit der Engine,
`restart: unless-stopped` zieht den Container neu hoch — die Analyse ist also nicht dauerhaft
kaputt, aber eine krumme Stellung kostet den ganzen Pool einen Neustart.

Wer einen anderen Build (oder das UCI-Tunnel-Binary eines Cloud-Anbieters wie Chessify)
nutzen will, hängt ihn ein:

```yaml
# compose.yml
    volumes:
      - /pfad/zu/deiner/engine:/engine:ro
```

```ini
# .env
ENGINE_PATH=/engine/stockfish
```

Alles, was UCI spricht, funktioniert — der Provider startet es einfach als Unterprozess.

## Ohne Docker (Linux/macOS)

Es geht auch direkt, wenn Python 3.10–3.14 und eine Engine vorhanden sind:

```bash
python3 -m venv .venv && .venv/bin/pip install "aiohttp==3.14.3"
curl -O https://raw.githubusercontent.com/lichess-org/external-engine/d0eeb24229bae3cf5eb1e6696c0487ea05ef09ad/example-provider.py
echo "aea0bb0258c7afbb4177eba91d1beaed5a9d102d1d46122aae7f6f00433c44a1  example-provider.py" | sha256sum -c - || rm -f example-provider.py
curl -O https://raw.githubusercontent.com/kahalm/rookhub/fa7c72261e6620016ed824f83e8a9d03b6bac359/engine-provider/patch_force_close.py
echo "f6e589e3b2fa12fc0e2141698e92fe72dca18cc31862da4b435f6dfaaefa33f5  patch_force_close.py" | sha256sum -c - || rm -f example-provider.py patch_force_close.py
.venv/bin/python patch_force_close.py example-provider.py
curl -O https://raw.githubusercontent.com/kahalm/rookhub/d5a1e841aa32e53b29b2128bca8b5691f9376ce5/engine-provider/patch_search_owner.py
echo "a71632d9682afddacf59c7e677eb5105e6ba8c8e56624cfb1c9af09926d6fa85  patch_search_owner.py" | sha256sum -c - || rm -f example-provider.py patch_search_owner.py
.venv/bin/python patch_search_owner.py example-provider.py
LICHESS_API_TOKEN=lip_dein_token .venv/bin/python example-provider.py \
  --engine /usr/games/stockfish --name "RookHub Heim-Engine" --max-threads 6
```

Das sind dieselben drei Sicherungen wie im Image: die aiohttp-Fassung aus `requirements.txt`, die
Prüfsumme des gepinnten Skripts und die frische Verbindung je Upload (`patch_force_close.py`,
Abschnitt „Ein Eingriff bleibt" oben — ohne sie endet ein Teil der Suchen nach 15 s mit 503); dazu
`patch_search_owner.py` gegen den Versatz nach einem abgerissenen Upload (Abschnitt „Abgerissener Upload").
Stimmt die Prüfsumme nicht, wird die Datei verworfen (`|| rm -f example-provider.py`): Patch und
Start scheitern dann an der fehlenden Datei, statt einem veränderten Skript den Token zu zeigen —
auch wenn der ganze Block auf einmal eingefügt wird. Auf macOS lautet die Zeile
`shasum -a 256 -c - || rm -f example-provider.py` statt `sha256sum -c - || rm -f example-provider.py`.
`patch_force_close.py` liegt im geklonten Repo schon in diesem Ordner. Auch der Patch ist auf einen Commit gepinnt
und wird vor dem Ausführen per Prüfsumme geprüft (R1-014): er schreibt das Provider-Skript um, ein beweglicher
Stand von `master` hebelte sonst die Prüfsumme des Providers aus. Stimmt sie nicht, gehen Patch UND Provider-Skript
weg — der Start scheitert, statt ungeprüften Code mit dem Token laufen zu lassen.

Die virtuelle Umgebung ist kein Zierrat: aktuelle Linux-Distributionen (Debian 12+, Ubuntu 23.04+)
und Homebrew lehnen ein direktes `pip install` in die System-Python ab
(`error: externally-managed-environment`).

## Auf Windows

Der Provider ist plattformneutral und läuft unter Windows unverändert; Docker Desktop wird nicht
gebraucht. Auf einem Einzelrechner ist der direkte Weg der einfachere.

> **Vergib einen anderen Namen, wenn schon anderswo ein Provider läuft.** Der Provider erkennt
> seine Registrierung am NAMEN: gleicher Name heißt *aktualisieren*, nicht *hinzufügen*. Startet
> der PC unter dem Namen des Servers, übernimmt er dessen Eintrag — die Server-Engine
> verschwindet dann aus der Auswahl. Mit zwei verschiedenen Namen stehen beide nebeneinander.

**1. Python** von [python.org](https://www.python.org/downloads/windows/) installieren, dabei
„Add python.exe to PATH" ankreuzen — Python 3.10 bis 3.14: nur dafür gibt es die gepinnte
aiohttp-Fassung als fertiges Paket, mit einer neueren Python müsste pip sie erst selbst bauen.
Dann in der PowerShell:

```powershell
pip install "aiohttp==3.14.3"
```

(Das `externally-managed-environment` aus dem Abschnitt oben betrifft nur Linux/macOS.)

**2. Stockfish** von [stockfishchess.org/download/windows](https://stockfishchess.org/download/windows/)
holen — aktuell Stockfish 18. Passende Variante:

| CPU | Datei |
|---|---|
| Ryzen 3000+ / Intel ab Haswell | `stockfish-windows-x86-64-bmi2.zip` |
| ältere oder unsicher | `stockfish-windows-x86-64-avx2.zip` |
| läuft garantiert überall | `stockfish-windows-x86-64.zip` |

Das NNUE-Netz steckt in der `.exe`, es wird also nur diese eine Datei gebraucht.
**Nach `C:\stockfish\` entpacken — bewusst ein Pfad OHNE Leerzeichen**: der Provider startet die
Engine über die Kommandozeile, ein Pfad wie `C:\Program Files\…` würde dort zerlegt.

**3. Provider holen** (dieselbe gepinnte Fassung wie im Container — mit Prüfsumme und demselben Patch):

```powershell
cd C:\stockfish
curl.exe -O https://raw.githubusercontent.com/lichess-org/external-engine/d0eeb24229bae3cf5eb1e6696c0487ea05ef09ad/example-provider.py
if ((Get-FileHash .\example-provider.py -Algorithm SHA256).Hash -ne "aea0bb0258c7afbb4177eba91d1beaed5a9d102d1d46122aae7f6f00433c44a1") { Remove-Item .\example-provider.py; throw "Pruefsumme stimmt nicht - Datei verworfen" }
curl.exe -O https://raw.githubusercontent.com/kahalm/rookhub/fa7c72261e6620016ed824f83e8a9d03b6bac359/engine-provider/patch_force_close.py
if ((Get-FileHash .\patch_force_close.py -Algorithm SHA256).Hash -ne "F6E589E3B2FA12FC0E2141698E92FE72DCA18CC31862DA4B435F6DFAAEFA33F5") { Remove-Item .\patch_force_close.py, .\example-provider.py; throw "Pruefsumme des Patches stimmt nicht - Dateien verworfen" }
python patch_force_close.py example-provider.py
curl.exe -O https://raw.githubusercontent.com/kahalm/rookhub/d5a1e841aa32e53b29b2128bca8b5691f9376ce5/engine-provider/patch_search_owner.py
if ((Get-FileHash .\patch_search_owner.py -Algorithm SHA256).Hash -ne "A71632D9682AFDDACF59C7E677EB5105E6BA8C8E56624CFB1C9AF09926D6FA85") { Remove-Item .\patch_search_owner.py, .\example-provider.py; throw "Pruefsumme des zweiten Patches stimmt nicht - Dateien verworfen" }
python patch_search_owner.py example-provider.py
```

Die Prüfsumme schützt den Token (ein verändertes Skript bekäme ihn zu sehen), der Patch die
Uploads: ohne ihn stirbt ein Teil davon im ersten Byte, und RookHub bekommt nach 15 s einen 503
(Abschnitt „Ein Eingriff bleibt" oben). `run_provider.ps1` (unten) prüft beim Start, ob der Patch
drin ist, und holt ihn mit dem daneben liegenden `patch_force_close.py` nach — nur, wenn dessen Prüfsumme die
gepinnte ist (sonst eine Warnzeile im Wrapper-Log und kein Patch). Genauso mit dem zweiten Patch
`patch_search_owner.py` (Abschnitt „Abgerissener Upload" oben): wer den Provider schon eingerichtet hat, holt
nur die beiden `patch_search_owner.py`-Zeilen samt Prüfung nach und startet den Wrapper neu.

**4. Starten** — direkt mit RookHub (der Token ist der rkh_-Token aus dem Profil, Bereich
„Engine"; die Umgebungsvariable heisst trotzdem `LICHESS_API_TOKEN`, weil der Provider nur diesen
Namen kennt):

```powershell
$env:LICHESS_API_TOKEN = "rkh_dein_token"
python example-provider.py --engine "C:\stockfish\stockfish-windows-x86-64-bmi2.exe" --name "RookHub PC" --max-threads 6 --max-hash 2048 --keep-alive 86400 --lichess https://rookhub.org --broker https://rookhub.org
```

Über Lichess statt direkt: dieselbe Zeile ohne `--lichess`/`--broker`, mit einem `lip_`-Token.

(Bewusst eine lange Zeile: PowerShell bricht Zeilen mit einem Backtick um, der beim Kopieren
kaputtgeht, sobald ein Leerzeichen dahinter steht.)

Im Fenster muss `Registering new engine` erscheinen; danach steht „RookHub PC" in der
Engine-Auswahl des Analysebretts. Beenden mit Strg+C — solange das Fenster offen ist, läuft die
Engine. Bei `--max-threads` ein bis zwei Kerne unter der Kernzahl lassen, sonst wird der Rechner
beim Analysieren zäh.

**Dauerhaft, ohne offenes Fenster:** Aufgabenplanung → Aufgabe erstellen → Trigger „Bei
Anmeldung", Aktion `python` mit denselben Argumenten, „Starten in" `C:\stockfish`. Den Token dann
dauerhaft setzen statt pro Sitzung:

```powershell
setx LICHESS_API_TOKEN "lip_dein_token"
```

Das reicht für den Alltag. Zwei Lücken hat dieser einfache Weg trotzdem: Stirbt der Provider
(Absturz, `terminate()`-Timeout), startet ihn niemand neu, bis du dich wieder anmeldest — und
Windows hinterlässt bei jedem Idle-Timeout einen Zombie-Prozess (Details unten). Für einen
Rechner, der wirklich dauerhaft laufen soll, siehe den nächsten Abschnitt.

### Robuster Dauerbetrieb (Auto-Restart + Aufräumen)

Fertige Skripte dafür liegen unter [`windows/`](windows/) — `run_provider.ps1` (startet die
Engines und hält sie am Leben) und `reap_orphans.ps1` (Zombie-Reaper). Beide Variablen am Kopf der
Datei vor dem ersten Start anpassen.

Auch unter Windows gibt es den **Zeitplan**: `$schedule` und `$scheduleScope` am Kopf von
`run_provider.ps1` nehmen dieselben Regeln und Werte wie `ENGINE_SCHEDULE`/`ENGINE_SCHEDULE_SCOPE` oben (`"Mo-Do 08:00-17:00 0%; Fr 08:00-14:00 25%; Sa,So 100%"`).
Nachrechnen ohne Start:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File C:\stockfish\run_provider.ps1 -At "Mo 09:00"
```

Auch den **CPU-Druck** gibt es dort (`$cpuPressure` und die `$cpu…`-Zeilen am Kopf), mit denselben Regeln wie
oben. Gemessen wird die mittlere Prozessorauslastung je Takt (`\Processor(_Total)\% Processor Time` über
`Get-Counter`, auf deutschem Windows mit seinen übersetzten Zählernamen über WMI), Schwellen 85 % / 60 %,
2 Messungen zum Senken, 15 (= 5 min bei `$scheduleTick = 20`) zum Anheben. **Vorgabe dort `off`**: eine
Auslastung in Prozent kann volle Kerne nicht von Überlast unterscheiden — ist der Rechner wie empfohlen mit
Hintergrund-Engines gefüllt, steht sie bei jeder Analyse nahe 100 %, und `auto` schaltete Engine um Engine
ab, obwohl niemand anderes wartet. `auto` passt auf einen Rechner, auf dem die Engines nur einen Teil der
Kerne belegen und der nebenbei für anderes gebraucht wird.

`run_provider.ps1` startet **eine Live-Engine und mehrere Hintergrund-Engines** aus einem Skript:
je Engine ein eigener Provider-Prozess mit eigenen Log-Dateien unter `C:\stockfish\logs\`, jeder
einzeln überwacht. Stirbt eine von siebzehn, startet genau diese neu und nicht der ganze Verband.
Das Ziel steht in `$rookhubUrl` (gesetzt = direkt mit RookHub, leer = über Lichess).

#### Wie viele Engines, wie viele Threads

Dieselbe Aufteilung wie im Container, und aus demselben Grund: vorne EINE Live-Engine mit vielen
Threads, weil dort ein Mensch auf eine Stellung wartet, dahinter viele Hintergrund-Engines mit
wenigen, weil dort der Durchsatz zählt und in unabhängige Stellungen zerfällt. Die Hintergrund-
Engines pausieren, solange live gerechnet wird — die Threadzahlen dürfen sich also überlappen.

| Kerne | `$liveThreads` | `$bgCount` | `$bgThreads` | Hash-Bedarf (`$bgCount × $bgHash + $liveHash`) |
|---|---|---|---|---|
| 8 | 8 | 4 | 2 | 4 × 1024 + 4096 = 8 GiB |
| 16 | 12 | 8 | 2 | 8 × 1024 + 4096 = 12 GiB |
| 32 | 16 | 8 | 4 | 8 × 1024 + 4096 = 12 GiB |
| 64 | 24 | 16 | 4 | 16 × 1024 + 4096 = 20 GiB |

**Die Hintergrund-Liste fasst höchstens 64 Engines je Konto** (Profil → *Externe Engine*; bis
0.951.x waren es 32, davor 16) — für ALLE Rechner zusammen. Stehen dort auch die Engines eines
Servers oder eines zweiten Rechners, bleiben entsprechend weniger Plätze für den PC. Und bleib beim Arbeitsspeicher unter dem, was der Rechner wirklich hat:
eine Hashtabelle, die Windows auslagert, macht die Engine langsamer als eine kleine.

Nach dem ersten Start die neuen Engines im Profil unter *Externe Engine* als Hintergrund-Engines
anhaken. Das bleibt über Neustarts hinweg gültig: die Registrierung hängt am NAMEN, eine Engine
behält damit ihre Kennung — anders als bei einem umbenannten Namen, der eine neue Engine anlegt
und die Auswahl ins Leere zeigen lässt.

> **In einer VM zuerst die CPU-Features prüfen, nicht die des Hosts.** Ein virtueller Rechner
> gibt AVX2/BMI2 des physischen Hosts nicht zwangsläufig an den Gast durch — je nach
> Hypervisor-Konfiguration (z. B. generisches QEMU-CPU-Modell statt `-cpu host`) sieht der Gast
> nur bis SSE4.2. Der falsche Build stürzt dann beim Start lautlos ab (Illegal Instruction, keine
> Fehlermeldung, `EOFError` im Provider). Prüfen:
> ```powershell
> Add-Type -TypeDefinition @"
> using System.Runtime.InteropServices;
> public class CpuFeat {
>     [DllImport("kernel32.dll")]
>     public static extern bool IsProcessorFeaturePresent(uint feature);
> }
> "@
> "AVX2: " + [CpuFeat]::IsProcessorFeaturePresent(40)
> ```
> `False` → `stockfish-windows-x86-64-sse41-popcnt.zip` von der
> [Stockfish-Release-Seite](https://github.com/official-stockfish/Stockfish/releases) nehmen statt
> AVX2/BMI2, auch wenn die physische CPU eigentlich mehr kann.

**Auto-Restart:** Task Scheduler mit „Bei Anmeldung"-Trigger, der `run_provider.ps1` startet statt
`python` direkt — das Skript läuft in einer Endlosschleife und startet den Provider automatisch neu,
falls er beendet wird:

```powershell
$action  = New-ScheduledTaskAction -Execute "powershell.exe" -Argument '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "C:\stockfish\run_provider.ps1"'
$trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName "RookHub Engine Provider" -Action $action -Trigger $trigger -Settings $settings
```

`-ExecutionTimeLimit ([TimeSpan]::Zero)` ist Pflicht — Task Scheduler killt Aufgaben sonst
standardmäßig nach 72 Stunden, egal wie die Aufgabe selbst konfiguriert ist.

> **Auch ein „Bei Anmeldung"-Task kann trotz offener Sitzung sterben** — beobachtet mit
> `LastTaskResult 0xC000013A` (`STATUS_CONTROL_C_EXIT`), obwohl niemand Strg+C gedrückt hat.
> Reproduzierbar per `AttachConsole` + `GenerateConsoleCtrlEvent`: ein solcher Broadcast erreicht
> offenbar auch versteckte (`-WindowStyle Hidden`) Konsolen, wenn mehrere Prozesse dieselbe
> Konsolensitzung teilen. `run_provider.ps1` registriert deshalb bereits am Anfang einen
> `SetConsoleCtrlHandler(NULL, true)` — die dokumentierte Win32-Standardtechnik, um genau das zu
> ignorieren. Ohne diesen Fix bleibt der Provider bis zur nächsten Anmeldung tot, mit Fix
> übernimmt der `while`-Loop nach spätestens 10 Sekunden von selbst wieder.

> **Fällt der Task-Prozess extern weg** (z. B. `Stop-ScheduledTask`, Absturz), **überlebt der
> bereits gestartete Python-Prozess als Waise** — `Start-Process` koppelt die Lebensdauer des
> Kindes nicht an den Elternprozess. Zum sauberen Stoppen daher immer beides:
> ```powershell
> Stop-ScheduledTask -TaskName "RookHub Engine Provider"
> # NICHT `Get-Process python | Stop-Process`: das trifft JEDEN python.exe auf dem Rechner
> # (Jupyter-Kernel, laufende Skripte, andere Dienste) und schiesst ihn ohne Rueckfrage ab.
> Get-CimInstance Win32_Process -Filter "Name='python.exe'" |
>   Where-Object { $_.CommandLine -like '*example-provider.py*' } |
>   ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
> Get-Process stockfish-windows-x86-64-* -ErrorAction SilentlyContinue | Stop-Process -Force
> ```

**Der Zombie-Leak:** `example-provider.py` startet die Engine über eine Shell
(`asyncio.create_subprocess_shell`, bis 0.478.10 `subprocess.Popen(…, shell=True)`) und beendet sie
bei Idle-Timeout per `process.terminate()`. Unter Windows tötet das nur die Shell-Hülle (`cmd.exe`), die Stockfish
gestartet hat — der eigentliche Engine-Prozess bleibt als Waise zurück (0 % CPU, aber dauerhaft
belegter Arbeitsspeicher). Das passiert bei **jedem** Timeout, unabhängig vom `KEEP_ALIVE`-Wert;
ein höherer Wert (z. B. `3600` statt der Default-`300`) verlangsamt nur, wie oft das Leck
ausgelöst wird — `run_provider.ps1` setzt ihn deshalb bereits hoch. Behoben wird es durch
`reap_orphans.ps1`, alle 15 Minuten laufen lassen:

```powershell
$action  = New-ScheduledTaskAction -Execute "powershell.exe" -Argument '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "C:\stockfish\reap_orphans.ps1"'
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(15) -RepetitionInterval (New-TimeSpan -Minutes 15) -RepetitionDuration (New-TimeSpan -Days 7300)
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Minutes 5) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName "RookHub Orphan Reaper" -Action $action -Trigger $trigger -Settings $settings
```

(`-RepetitionDuration ([TimeSpan]::MaxValue)` scheitert an Task Schedulers XML-Schema — ein
großer, aber gültiger Wert wie 7300 Tage tut's genauso.)

**Was auf einem Arbeitsrechner anders ist als auf einem Server:** Geht der PC in den Ruhezustand
oder schläft der Netzwerkadapter ein, ist die Engine weg — RookHub fällt still auf die
Browser-Engine zurück und blendet den Hinweis ein. Ein PC lohnt sich, wenn er mehr Kerne hat als
der Server; ein Server-Provider lohnt sich, weil er immer erreichbar ist. Beides parallel (mit
zwei Namen) ist der bequemste Fall: Du wählst im Analysebrett, was gerade läuft.

## Wenn etwas nicht klappt

| Symptom | Ursache |
|---|---|
| `RookHub kennt diesen Token nicht` | Token vertippt, widerrufen, abgelaufen — oder mit Bereich „Extension" statt „Engine" angelegt. Im RookHub-Profil einen Token mit Bereich „Engine" anlegen |
| `The API token of this engine was revoked in RookHub` bzw. `engine_token_revoked` im Protokoll | Der Token dieser Engine wurde im RookHub-Profil widerrufen; sie bekommt keine Arbeit mehr. Neuen Token mit Bereich „Engine" anlegen, in die `.env` eintragen und den Provider neu starten — die Engine behält ihre Registrierung |
| `ROOKHUB_API_TOKEN ist nicht gesetzt` | `ROOKHUB_URL` steht in der `.env`, der Token fehlt |
| `ROOKHUB_API_TOKEN ist gesetzt, aber ROOKHUB_URL fehlt` | Ein RookHub-Token in einer Lichess-Konfiguration (`.env.lichess`) — dort gehört `LICHESS_API_TOKEN` hin; oder in der `.env` fehlt die Zeile `ROOKHUB_URL` |
| `env file …/.env.lichess not found` | Profil `lichess` aktiv (Aufruf oder `COMPOSE_PROFILES`), aber die Datei fehlt: `cp .env.lichess.example .env.lichess` |
| Lichess-Container läuft nach `docker compose down` weiter | Er hängt am Profil: `docker compose --profile lichess down` — oder `COMPOSE_PROFILES=lichess` in die `.env` |
| Direkt: Engine erscheint, rechnet aber nie (Analysebrett fällt nach 12 s auf „Browser" zurück) | Ein Proxy vor RookHub puffert den Upload der Suche. Auf dem Server braucht `/api/external-engine/` `proxy_request_buffering off` (der Frontend-nginx hat es; ein davor stehender Nginx Proxy Manager braucht eine eigene Location) |
| `Lichess kennt diesen Token nicht` | Token vertippt, widerrufen oder abgelaufen — neu anlegen |
| Container startet immer wieder neu | Genau das ist bei einem Token-Fehler erwartet (`restart: unless-stopped`). `.env` korrigieren, dann `docker compose up -d` |
| `Keine ausführbare Engine-DATEI` | `ENGINE_PATH` zeigt auf einen Ordner statt auf die Binärdatei, das Volume fehlt, oder die Datei ist nicht ausführbar (`chmod +x`) |
| `Dem Token fehlt der Scope engine:write` | Token nur mit `engine:read` erzeugt; der Link oben setzt beide |
| Container startet, aber RookHub zeigt keine Auswahl | In RookHub den Token im Profil hinterlegt? Seite neu laden — die Liste wird beim Öffnen des Analysebretts geholt |
| Analyse fällt auf „Browser" zurück | Container läuft nicht / Rechner aus / kein Netz. RookHub blendet dann den Hinweis „Externe Engine nicht erreichbar" ein |
| Zwei Einträge in der Auswahl | Der Provider erkennt seine Registrierung am **Namen**. Gleicher Name = Aktualisierung, anderer Name = zusätzlicher Eintrag. Auf zwei Rechnern bewusst zwei Namen vergeben — sonst überschreiben sie sich gegenseitig |
| Eine Engine ist aus der Auswahl verschwunden | Zwei Provider liefen unter demselben Namen — der zuletzt gestartete hat den Eintrag übernommen. Einen umbenennen und neu starten |
| Windows: `'python' is not recognized` | Beim Python-Setup war „Add python.exe to PATH" nicht angekreuzt — Setup erneut ausführen (Modify → Repair) oder `py` statt `python` verwenden |
| Windows: `/bin/sh: … not found` bzw. Engine startet nicht | Der Pfad zur `.exe` enthält Leerzeichen. Stockfish nach `C:\stockfish\` entpacken |
| Nach dem Start `429` von lichess.org, danach gar keine Antwort mehr | **Betrifft nur den Lichess-Weg.** Zu viele Registrierungen auf einmal — der DDoS-Schutz von Lichess sperrt die IP zeitweise. Container stoppen, die Sperre abwarten, `PROVIDER_START_DELAY` nicht auf 0 setzen — oder gleich direkt mit RookHub verbinden (`ROOKHUB_URL`), dort gibt es diese Drosselung nicht |

Alte Registrierungen aufräumen kannst du auf <https://lichess.org/account/oauth/token> (Token
widerrufen) bzw. über die Engine-Verwaltung im Lichess-Analysebrett.

## Was hier läuft

Der Container startet den **offiziellen Provider von Lichess**
([lichess-org/external-engine](https://github.com/lichess-org/external-engine), GPL-3.0 wie
RookHub). Er wird beim Bauen auf einen festen Commit gepinnt und per Prüfsumme verifiziert,
statt ins Repo kopiert zu werden — so ist die Herkunft eindeutig, und ein Update ist ein
Zeilenwechsel im `Dockerfile`. Ergänzt haben wir nur `entrypoint.sh` (baut den Aufruf aus den
`.env`-Variablen und startet bei `ENGINE_COUNT`>1 mehrere Provider; ein Container bedient EINEN Broker, der
zweite Dienst in der `compose.yml` — Profil `lichess`, `.env.lichess` — ist derselbe Entrypoint ohne `ROOKHUB_URL`; `bash test/entrypoint.test.sh`
prüft den Argument-Aufbau im Trockenlauf, `bash test/supervisor.test.sh` den echten Fehlerpfad bei
mehreren Engines: stirbt einer, muss der Container mit DESSEN Code enden — sonst greift
`restart: unless-stopped` nicht) und `preflight.py` (prüft den Token vorab — gegen RookHub oder Lichess —, damit ein fehlender Scope als
Klartext-Satz erscheint und nicht als endlos wiederholter Stacktrace; `python3 test/preflight.test.py`). Den Provider selbst prüft
`python3 test/provider.test.py <provider.py>` gegen einen nachgebauten Broker (siehe „Provider-Stand"
oben). Gegen RookHubs EIGENEN Broker läuft das echte Image in `test/rookhub-broker.e2e.sh` (kein CI-Test,
rund zehn Minuten): E2E-Stack bauen, Konto und Engine-Token anlegen, 1 Live- und 12 Hintergrund-Engines
starten — Lichess ist im Container dabei gesperrt —, erste Zeile, zweiten Auftrag direkt danach und drei
Minuten Auftrag an Auftrag messen, Logs auf 503 und Lichess-Aufrufe prüfen.

Serverseitig ist die Gegenstelle in `rookhub/CLAUDE.md` unter „Externe Engine" beschrieben.
