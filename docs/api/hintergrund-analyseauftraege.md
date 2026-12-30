# Hintergrund-Analyseaufträge (auth) — „diese Stellung rechnen, sobald die Hintergrund-Engine frei ist"

> Ausgelagert aus `CLAUDE.md` am 2026-10-11 (Abschnitt „REST API → Hintergrund-Analyseaufträge (auth) — „diese Stellung rechnen, sobald die Hintergrund-Engine frei ist"“). Neue Doku zu diesem Bereich gehört HIERHER, nicht in die CLAUDE.md.

**Aufbau (seit Zerlegung Z11, 2026-10-24):** `AnalysisJobWorker` = Schleife, Takt und die Schritte eines Laufs
(`RunJobAsync`: Engine auflösen → Broker anfragen → Stream → einordnen); der Stream-Lauf selbst (Stand, Sichern,
Stillstands-Wächter, Knotenziel) ist `JobStreamRun`; WELCHER Status am Ende gilt, entscheiden reine Funktionen —
`AnalysisJobRunEnd.ClassifyRunEnd(RunFacts)` / `ClassifyStall` und `BrokerFailurePolicy.OnStatus` (Golden-Tabelle
`AnalysisJobRunEndTests`); geschrieben wird er über `AnalysisJobTransitions`, der Engine-Wechsel reihum ist
`BackgroundEngineRotation`. Zeilen-Bausteine: `AnalysisJobStream`, `StreamTally` (je eigene Datei).
Seit der zweiten Zerlegungsrunde (W7b, 2026-10-26): Engine des Besitzers auflösen, Freigabe der Haus-Engine und die
Arbeit für den Broker (`WorkOf`) stehen in `AnalysisJobEngineResolver`, die `AnalysisJobs:*`-Einstellungen (geklemmt)
in `AnalysisJobWorkerSettings`.

`AnalysisJobs`: eine Stellung mit Zieltiefe + Linienzahl, abgearbeitet vom `AnalysisJobWorker` (Hosted
Service, Singleton) über denselben Broker-Pfad wie live — **je ENGINE ein laufender Auftrag** (`_running`
ist nach `EngineId` verschlüsselt: ein Stockfish-Prozess kann nur EINE Suche; Aufträge auf verschiedenen
Engines laufen deshalb parallel), ohne den 10-Minuten-Deckel des Live-Proxys. **Vorrang der Live-Analyse**:
der `EngineActivityTracker` (Singleton; zählt Live-Streams je Nutzer FÜR DEN DECKEL und je Engine FÜR DEN
VORRANG, ersetzt das frühere statische `ActiveStreams`) feuert `LiveStarted(engineId)` beim Übergang 0→1
auf einer Engine → der Worker bricht genau den Auftrag auf DIESER Engine ab (Status `Paused`; der Provider
stoppt Stockfish, die Hashtabelle bleibt warm) und setzt erst nach `AnalysisJobs:IdleGraceSeconds` (20 s)
Ruhe dort fort; andere Engines bleiben unberührt. **Laufender Stand**: `CurrentDepth`/`CurrentNps` werden
bei JEDER empfangenen Zeile fortgeschrieben — auch bei den flacheren, die das Ergebnis nicht ersetzen.
Ohne das stand die Anzeige nach einer Fortsetzung minutenlang still (die Engine rechnet erst von Tiefe 1
wieder hoch, und ohne Persist lief nicht einmal die Zeit weiter). Für die SEKÜNDLICHE Anzeige kommt
`Services/Engines/AnalysisJobLive.cs` (Singleton) dazu: derselbe Stand ohne Datenbank, `Seconds` wächst aus der
Startzeit des Laufs (läuft also auch, während die Engine schweigt), abrufbar über `GET
/api/analysis-jobs/live`. Bewusst NICHT über häufigeres Persistieren gelöst — das hieße, für eine reine
Anzeige jede Sekunde eine Zeile zu schreiben. **Fortsetzungs-Regel**: der Broker liefert nach
jedem Neustart die flachen Iterationen erneut — übernommen wird nur eine Zeile mit `depth ≥ ReachedDepth`
(`AnalysisJobStream.ShouldPersist`); dieselbe Regel lässt bei „mehr Linien" das alte Ergebnis stehen, bis
die neue Suche es überholt. **Sticky hash**: `PickNextAsync` bevorzugt den zuletzt gelaufenen Auftrag
(typisch „weiter bis Tiefe 50" direkt nach Abschluss), sonst FIFO; `NextAttemptAt` = Backoff nach
Broker-Fehlern. Beim Beenden bricht der Worker laufende Aufträge ab und wartet bis zu 2 s, bis sie ihren
Stand geschrieben haben (`Paused`); was dann noch auf `Running` steht, setzt der nächste API-Start auf `Paused`. Anpassungs-Regeln im
`AnalysisJobService.UpdateAsync`: Tiefe ↑ über das Erreichte → fertiger Auftrag zurück in die Queue;
Tiefe ↓ auf/unter das Erreichte → `Done`; Linien ↓ → gespeicherte `pvs` kürzen, kein Neustart; Linien ↑ →
laufende Suche abbrechen (`IAnalysisJobControl.Interrupt`), zurück in die Queue, Ergebnis bleibt Anzeige.
Ergebnis = letzte Broker-Zeile als opakes JSON (`ResultJson`), das Frontend mappt es wie den Live-Stream; die
Bewertung der Hauptvariante steht zusätzlich als `EvalText` in der Zeile, damit Listen die (großen) Roh-Zeilen
nicht laden müssen. **Eine gescheiterte Stellung ist nicht verloren** (0.460.0): ein gescheiterter Auftrag heißt fast
immer „die Engine war gerade nicht zu gebrauchen" und nicht „diese Stellung geht nicht" — eine
Stellung der Partie hat immer einen legalen Zug, Matt oder Patt kann sie gar nicht sein. Früher
schloss `IngestFinishedAsync` sie sofort mit LEERER Kandidatenliste ab; eine tote Engine löschte
damit stillschweigend Stellungen aus der Partie, die nie wieder gerechnet wurden (am 2026-09-10 an
25 Stück passiert, alle von Hand zurückgesetzt). Jetzt zählt `GameAnalysisPosition.FailedAttempts`
mit und die Stellung wird erneut eingereiht; erst nach `GameAnalysisDefaults.MaxPositionAttempts`
(3) ist Schluss, damit eine wirklich unlösbare Stellung nicht ewig im Kreis läuft.

**Grenzen und Terminalzustände (0.383.0, aus dem Review)**: `MultiPv` ist auf **1..5**
gedeckelt — das Protokoll-Maximum von `work.multiPv`, im Worker ein zweites Mal geklemmt (ein größerer Wert
wird vom Broker abgewiesen und der Auftrag liefe endlos in die Wiederholung). Der Worker bricht **nicht mehr
selbst** ab, wenn die Hauptvariante die Zieltiefe erreicht: die Engine bekommt `depth` als Limit und beendet den
Stream selbst — sonst blieben die Linien 2..K eine Iteration flacher (jede `pv` traegt ihre eigene Tiefe). Ein KURZER Lauf
ohne Tiefenfortschritt (< `AnalysisJobs:FruitlessMinRuntimeSeconds`, 60 s) erhoeht `FruitlessAttempts`; ab
`MaxFruitlessAttempts` (3) gilt der Auftrag als `Failed` (Matt-/Pattstellungen liefen sonst ewig im 30-s-Takt).
Ein LANGER Lauf ohne Fortschritt zaehlt bewusst NICHT: das ist eine gekappte Verbindung, kein Sackgassen-Beweis.
**Live aufgetreten**: der Wachhund des offiziellen Providers setzt seinen „zuletzt benutzt"-Stempel erst am
Stream-ENDE und terminiert jede Suche, die laenger als `--keep-alive` (Vorgabe 300 s) dauert — ab Tiefe 29 mit
5 Linien jede Iteration. Der Auftrag kam nie tiefer und galt nach drei Runden als gescheitert; Abhilfe beidseitig:
`KEEP_ALIVE` im Provider hoch (siehe `engine-provider/README.md`) UND diese Laufzeit-Unterscheidung hier. (Das betraf den bis
0.478.10 gepinnten Provider; der heutige erneuert den Stempel waehrend der Suche — die Unterscheidung bleibt fuer fremde
Provider.) Bleibt die erste Datenzeile binnen
`AnalysisJobs:FirstLineTimeoutSeconds` (300) aus, wird pausiert statt den Slot des Users unbegrenzt zu halten.
**Ein 503/504 des Brokers wechselt die ENGINE, statt zu warten** (0.475.6). Diese Antwort heisst
beim Broker: fuer diese Engine ist gerade kein Provider verbunden — eine Aussage ueber die Engine
und nicht ueber den Auftrag. Vorher stellte `BackoffAsync` den Auftrag zwei Minuten zurueck und
klopfte dann an dieselbe Tuer; am 2026-09-12 auf Prod pendelten damit 24 von 32 Auftraegen gegen
die zwoelf Engines der zweiten Maschine (309 solcher Antworten in 25 Minuten Log), waehrend die
vier der ersten die ganze Arbeit trugen. Gewechselt wird REIHUM (`NextEngineAfter`, dieselbe Regel
wie beim Stillstand) mit `AnalysisJobs:EngineSwitchBackoffSeconds` (5..600, Vorgabe 15) statt der
120 s. Die kurze Frist ist unbedenklich, weil der Worker je ENGINE nur einen Auftrag rechnet: es
sind hoechstens so viele Versuche gleichzeitig unterwegs wie Engines hinterlegt sind, nicht so
viele wie Auftraege offen sind — bei einem Totalausfall des Brokers also rund ein Abruf je
Sekunde. Steht die Engine nicht in der Hintergrund-Liste (von Hand gewaehlt), bleibt sie und es
gilt weiter der lange Backoff.

**Eine WIEDERHOLTE Bewertungszeile ist ein Lebenszeichen, kein Fortschritt** (0.475.1). Das
Lebenszeichen des RookHub-Providers bis 0.478.10 war die erneut gesendete letzte `info`-Zeile —
fuer den Worker war sie damit von echter Arbeit nicht zu unterscheiden. Der Waechter der ersten Zeile
war nach ihr entschaerft, einen zweiten gab es nicht: eine Engine, die NACH der ersten Zeile stehen
blieb, hielt ihren Auftrag unbegrenzt auf `Running`. Am 2026-09-12 auf Prod: Auftrag 14240 stand VIER
STUNDEN auf Tiefe 11, die wiederholte Zeile bis auf das Byte dieselbe (`time` 27 ms, `nodes` 24006,
Tempo eingefroren auf 889 111 Knoten/s), Rechenzeit lief weiter mit. Weil die Pumpe je Nutzer nur EINE
Partie fuettert (`IsOwnersTurnAsync`), standen dahinter 434 Partien und elf freie Engines — seit 01:51
keine einzige gerechnete Stellung.

`StreamTally` zaehlt eine zeichengleiche Wiederholung deshalb als Lebenszeichen (eine rechnende Engine
KANN sich nicht wiederholen, `time` und `nodes` wandern mit jeder Zeile), und der Waechter laeuft
weiter: er wird bei jeder FRISCHEN Zeile neu gestellt, mit `AnalysisJobs:StallTimeoutSeconds`
(300..86400, Vorgabe 1800). Die Frist ist bewusst weit — sie faengt nicht die langsame, sondern die
haengende Engine; eine tiefe Iteration mit fuenf Linien darf Minuten dauern. Faellt sie, wandert der
Auftrag REIHUM auf die naechste hinterlegte Hintergrund-Engine (`BackgroundEngineRotation.NextEngineAfter`):
ueber die kuerzeste Schlange gewaenne ausgerechnet die haengende, sie hat ja gerade nichts zu tun. Eine
Engine, die NICHT in der Hintergrund-Liste steht, wurde von Hand gewaehlt und bleibt. Ein Stillstand
zaehlt als Fehlversuch — anders als ein abgerissener Stream ist er eine Aussage ueber die Engine; der
Zaehler faellt bei jedem Lauf mit Tiefenfortschritt auf 0 zurueck, eine bloss langsame tiefe Suche kann
also nicht daran scheitern.

**Seit 0.478.11 kommt das Lebenszeichen als EIGENE Zeile** (`{"keepalive":true}`, vom offiziellen
Provider alle 15 s geschickt, vom Broker durchgereicht). `StreamTally.IsKeepalive` zaehlt es als
Lebenszeichen; es traegt keine Tiefe und stellt den Waechter deshalb nicht neu. Die
Wiederholungs-Regel bleibt stehen: auf fremden Rechnern laeuft der alte Provider weiter.

**Zeitdeckel je Stellung (1.147.0, `SoftTimeCap`)**: Prod-Auftrag 3823998 (Ligapartie, Tiefe 20, fünf Linien, zwei
Threads) brauchte 1 321 s — Stockfishs Tiefe 15 explodierte (916 Mio. Knoten, Seltiefe 65), 16–20 kamen danach sofort.
Der Stillstands-Wächter griff zu Recht nicht, aber eine Tiefe über 30 min hätte den Auftrag pausiert, neu gestartet und
nach drei Runden scheitern lassen; die Partie-Analyse stand so bis zu 1,5 h auf ihrem letzten Halbzug. Das
Provider-Protokoll trägt nur EIN Limit je Auftrag (`WorkSanitizer`), deshalb deckelt der Worker selbst: Tiefenaufträge im
Hintergrund, die eine Partie-Analyse angefordert hat (erster Durchgang der Stapel — Liga, Verein, Bibliothek — und jede
Vertiefung; NICHT interaktiv/live, Zugvergleiche, Taktik-Ernte, Linien, Knotenaufträge, Einzelaufträge), werden nach
`AnalysisJobs:SoftTimeCapSeconds` (0 = aus, sonst 60..86400, Vorgabe 300) Laufzeit beendet, sobald die gespeicherte
Tiefe mindestens max(`SoftCapMinDepth` 14, Ziel − `SoftCapDepthGap` 6) beträgt. Geprüft bei jeder Zeile UND alle 5 s per
Zeitgeber (die explodierende Tiefe schweigt). Der Auftrag gilt dann als fertig (`AnalysisJobRunEnd.SoftCapMet`, Teil von
`GoalMet`), Log „Zeitdeckel — nach … s bei Tiefe x/y selbst beendet“; die Stellung trägt die erreichte Tiefe. Ist die
Mindesttiefe noch nicht da, rechnet er weiter (der Stillstands-Wächter bleibt die Notbremse). Eine am Deckel fertige
Vertiefung, die flacher ist als der erste Durchgang, ersetzt ihn nicht (`GameAnalysisIngest.TakeRefinement`).

**Zugvergleiche und Stillstand (1.148.0)**: der Zeitdeckel gilt auch für JEDEN Tiefenauftrag eines Zugvergleichs (erkannt am
Titel `MoveComparisonService.JobTitle`, ohne Abfrage; Vordergrund auf „RookHub Gross“ wie Hintergrund) mit der Mindesttiefe
`AnalysisJobs:SoftCapComparisonMinDepth` (Vorgabe 24, nie über dem Ziel). Anlass Auftrag 3823454 (Vereinspartie 738, Tiefe 30):
stand nach 30 min bei 26, wurde auf einer anderen Engine von vorn begonnen, stand bei 25, dritter Lauf 1 821 s — 1 h 50 der 2 h 35
der Zusammenfassung. Der Stillstands-Wächter beginnt deshalb nicht mehr blind von vorn (`ClassifyStall` mit erreichter Tiefe):
erst sichern, dann — Mindesttiefe des Deckels steht → fertig; dieser Lauf kam tiefer als beim Start → pausiert (60 s), KEIN
Fehlversuch und KEIN Engine-Wechsel (warme Engine); sonst wie bisher.

**Lebendigkeit in der Anzeige (1.147.0)**: `/live` trägt zusätzlich `topDepth` (höchste Tiefe des Laufs),
`topDepthSeconds` (seit wann sie steht), `heartbeats` (Lebenszeichen des Laufs) und `signalAgeSeconds` (Alter des letzten
Bytes, aus `StreamTally`); die Admin-Seite „Engines“ dieselben Felder am laufenden Auftrag. Auftragsliste,
Auftragsfenster und Admin-Seite zeigen ab 60 s an einer Tiefe „rechnet seit X min an Tiefe N · Lebenszeichen vor Y s“
statt einer eingefrorenen Tiefe (`job-liveness.util.ts`).

Unerwartete Ausnahmen setzen den Auftrag in einem EIGENEN Scope auf `Paused` zurueck (sonst stuende er bis zum
naechsten API-Start auf `Running` und wuerde nie wieder aufgegriffen). `TryCancel` faengt `ObjectDisposedException`
— zwischen Dictionary-Griff und `Cancel()` kann der Lauf selbst geendet haben, und der Wurf lief bis in den
Request-Thread des Live-Streams (dessen Zaehler waere fuer immer stehen geblieben). `EngineActivityTracker.Begin`
kapselt den `LiveStarted`-Aufruf entsprechend. `MaxJobsPerUser` (200) trimmt die aeltesten fertigen Auftraege — nach dem Speichern der neuen, per `ExecuteDelete` ueber die Ids; scheitert das (zwei Dienste raeumen dasselbe Konto gleichzeitig auf), bleibt es bei einer Warnung, der neue Auftrag steht.
**Frontend (0.380.0)**: Hintergrund-Engine in der Profil-Engine-Karte wählen (`PUT /api/engine/background`);
das Analysebrett filtert sie aus Live- und Vergleichs-Picker (`backgroundEngineId` aus `GET /api/engine/external`)
und bietet ein Uhr-Symbol „Im Hintergrund analysieren" (`AnalysisJobDialogComponent`: Tiefe/Linien vorbelegt aus
den Live-Einstellungen, legt den Auftrag direkt an) sowie den Sprung zur Seite `/analysis/jobs`
(`AnalysisJobsComponent`: Liste, 10-s-Poll solange Aufträge offen, aufklappen = Brett + gespeicherte Linien
ohne laufende Engine, Tiefe/Linien nachträglich ändern). Die Abbildung Broker-Zeile → Anzeige teilt sich der
Live-Pfad mit der Auftragsseite über `features/analysis/engine-lines.util.ts` (`mapBrokerLine`, `uciLineToSan`,
`toDisplayLines`, `formatElapsed`).
**Verbindung zu „Gemerkte Stellungen" (0.381.0)**: `AnalysisJobService.CreateAsync` legt je Stellung EINMAL eine
`RememberedPosition` an (Match über die ersten 4 FEN-Felder; ein Chessable-Eintrag bleibt unangetastet;
`SourceUrl = "/analysis/jobs"`, `CourseName = Titel`), und `RememberedPositionService.ListAsync` hängt jeder
gemerkten Stellung den jüngsten passenden Auftrag als `Analysis` an (Status, Tiefen, Linien, `EvalText` der
Hauptvariante via `AnalysisJobService.EvalTextOf`). Die Remembered-Seite rendert interne `sourceUrl`s (führender
`/`) als `routerLink`, zeigt die Analyse-Info als Chip-Zeile und bietet ohne Auftrag das Uhr-Symbol (gleicher Dialog);
sie frischt sich alle 10 s auf, SOLANGE ein Auftrag offen ist (`hasOpenJob`) — sonst ruht der Poll ganz.
**„Brett + aktueller Stand" (0.599.0, Wunsch 2026-09-29: „zeige Brett und aktuellen Stand der Analyse, und lass Job
weiterlaufen")**: auf der Remembered-Seite öffnen der Name „Analyse-Auftrag" und die Analyse-Zeile
`AnalysisJobViewDialogComponent` (statt auf `/analysis/jobs` zu springen) — Brett mit Pfeil je Linie (bester Zug grün),
Linien, erreichte/laufende Tiefe, Tempo, Zeit; fertig die endgültigen Linien. Er fragt `GET /api/analysis-jobs/{id}`
alle 5 s und, solange der Auftrag rechnet, `/live` im Sekundentakt; fertig/gescheitert ruht beides. **Bewusst ohne
Engine**: „Im Analysebrett öffnen" mit der Auftrags-Engine würde den Auftrag über den Live-Vorrang pausieren.
**„Im Analysebrett öffnen" (0.384.0)** hängt `engine`/`depth`/`lines` des Auftrags an die URL: das Brett wählt genau
diese Engine (auch die sonst ausgeblendete Hintergrund-Engine, einmalig und NICHT als Dauerwahl gespeichert) und
setzt die Suche fort, statt bei Tiefe 0 zu beginnen — der Provider hat die Stellung noch im Hash. Zahlen im
Engine-Kontext laufen einheitlich über `formatKiloNps`/`formatKiloNodes` (kN, Tausendertrennung, keine
Nachkommastellen) — vorher sprang die Einheit je nach Tempo zwischen N/s, kN/s und MN/s.

| Methode | Endpoint | Zweck |
|---------|----------|-------|
| GET | `/api/analysis-jobs/live` | NUR der laufende Stand der gerade rechnenden Aufträge (`{ id, depth, nps, seconds, nodes, topDepth, topDepthSeconds, heartbeats, signalAgeSeconds }`) — aus dem Arbeitsspeicher, ohne DB; die Auftragsliste holt ihn im Sekundentakt (Literal-Route vor `{id:int}`) |
| GET | `/api/analysis-jobs/{id}` | EIN eigener Auftrag (gleiche Form wie in der Liste; 404 fremd/unbekannt) — für „Brett + aktueller Stand" auf den gemerkten Stellungen (0.599.0) |
| GET | `/api/analysis-jobs[?includeHidden=true \| ?analysis=<GameAnalysisId>]` | Eigene Aufträge (neueste zuerst) inkl. Status (`queued/running/paused/done/failed`), `reachedDepth`, `resultJson`, `secondsSpent`, `lastError`, `houseEngine` (rechnet auf fremder Rechenzeit — Tiefe/Linien/Engine nur für Admins änderbar) |
| POST | `/api/analysis-jobs` | Anlegen `{ fen, targetDepth (1–60), multiPv (1–5), engineId?, title? }` — `engineId` fehlend = Hintergrund-Engine aus dem Profil (keine → 400); ein GENANNTES `engineId` muss eine Engine des Engine-Besitzers sein (Hintergrund-Liste, eigene `rhe_`-Registrierung oder Lichess-Engine des Tokens), sonst 400 — erst danach verdrängt der Auftrag einen Hintergrund-Lauf auf dieser Engine (Codereview 2026-09-29, A4-003; ist Lichess gerade nicht erreichbar, wird angelegt, aber nichts verdrängt); FEN muss legal sein; max. 150 offene je User (`MaxOpenJobsPerUser`; Admins ohne Grenze, entscheidend ist `IsAdmin` des Auftrags-Besitzers — auch bei Aufträgen, die Hintergrunddienste auf sein Konto einreihen, 2026-11-10) |
| POST | `/api/analysis-jobs/batch` | Mehrfachauswahl `{ fens[] (1–200), targetDepth, multiPv, engineId? }` → `{ created[], skipped[{fen, reason}] }` mit `invalid` (keine legale FEN) / `duplicate` (nicht gescheiterter Auftrag zur Stellung existiert — auch innerhalb des Batches) / `limit` (Deckel offener Aufträge, nicht für Admins); nie 4xx wegen einzelner Stellungen — ein genanntes `engineId`, das nicht dem Nutzer gehört, ist dagegen ein 400 für den ganzen Batch (A4-003) |
| PUT | `/api/analysis-jobs/{id}` | Anpassen `{ targetDepth?, multiPv?, title?, engineId? }` nach den Regeln oben; ein Engine-Wechsel bricht den Lauf ab und reiht neu ein (Ergebnis bleibt, neue Engine startet mit kaltem Hash bei `ReachedDepth`); 404 wenn nicht eigener. **Auftrag auf der Haus-Engine** (`EngineOwnerUserId` gesetzt: Punktepartie, „Partie analysieren“, Vertiefung): Tiefe/Linien/Engine ändert nur ein Admin, sonst 400 — derselbe Riegel wie `POST /api/game-analyses` (Codereview 2026-09-29, A4-001); Titel, Neustart, Löschen bleiben erlaubt, unveränderte Werte zählen nicht als Änderung. Ein Engine-Wechsel nur auf eine Engine des Engine-Besitzers (sonst 400, A4-003) |
| POST | `/api/game-analyses/{id}/restart` | Die ganze Partie neu anstossen: alles Ungerechnete kommt frisch in die Warteschlange, aufgegebene Stellungen (`CandidatesJson = "[]"`) kommen zurueck. Die alten Auftraege werden GELOESCHT und neu angelegt — erst dadurch waehlt `PickBackgroundEngineAsync` erneut. Der Ausweg aus „Auftrag haengt an einer Engine, die aus ist": ein Auftrag wechselt von sich aus nie die Engine (am 2026-09-11 hingen fuenf Partien an ihren letzten Halbzuegen fest, waehrend fuenf freie Engines danebenstanden). Eine gepinnte `EngineId` bleibt |
| POST | `/api/analysis-jobs/{id}/restart` | Wieder einreihen (Fehlversuchs-Zähler + Backoff gelöscht, laufender Lauf abgebrochen); das ERGEBNIS bleibt — die Suche setzt bei `ReachedDepth` an. Ein Auftrag mit erreichtem Ziel bleibt `Done` |
| DELETE | `/api/analysis-jobs/{id}` | Löschen (laufende Suche wird abgebrochen) |

**Nur eine Partie-Analyse (1.138.0, `GET /api/analysis-jobs?analysis=<GameAnalysisId>`)** — Link „Fehleranalyse läuft“
der Partieseite: nur die NICHT fertigen eigenen Aufträge dieser Analyse (Zeilen ihrer Zugvergleiche und ihre Stellungen),
versteckte inklusive und wie unten gekennzeichnet, normale (Stellungen einer selbst angestoßenen Analyse) ohne `hidden`
(`AnalysisJobService.ListForAnalysisAsync`). Gefiltert wird am Server, weil die eingeblendeten versteckten am Deckel
`MaxHiddenListed` abreißen. Die Seite zeigt dann statt des Hakens „Nur die Aufträge einer Partie-Analyse.“ + „Alle Aufträge“.

**Versteckte Aufträge einblenden (1.108.0, `GET /api/analysis-jobs?includeHidden=true`)** — Wunsch 05.12.2026: ein
Zugvergleich rechnete auf einer langsamen 2-Thread-Engine, umhängen ging nur über die Browser-Konsole. Die Liste verbirgt
sonst: Teilrechnungen eines Zugvergleichs (`MoveComparisonLines.AnalysisJobId`), Stellungen der Stapel-Analysen DIESES
Kontos (Meister-, Vereins-, Ligapartien; erster Durchgang wie Vertiefung), Taktik-Ernte (`TacticCandidates.AnalysisJobId`/
`SecondJobId`) und Vorausanalysen (`Prep`). Vertiefung und Analyse EIGENER Partien waren nie versteckt. Mit dem Parameter
kommen die NICHT fertigen davon dazu (fertige holt die Pumpe gleich ab bzw. sind Cache-Quelle — auf Prod ~700 Vorausanalysen),
höchstens `AnalysisJobService.MaxHiddenListed` (200), jeweils mit `hidden { kind, comparisonId, gameAnalysisId, ply, origin,
lineKind, move }`; `kind` = `comparison`/`analysis`/`refine` (Stellung mit `CandidatesJson` = Vertiefung)/`tactic`/`prep`.
Ohne Parameter exakt wie vorher. Ändern, Engine-Wechsel und Neustart laufen über dieselben Endpunkte und Rechte-Regeln
(Haus-Engine nur Admin). Ein Engine-Wechsel ändert den Auftrag an Ort und Stelle — die Id bleibt, die Zeile des Vergleichs
verweist weiter auf ihn, die Pumpe sammelt danach normal ein (`MoveComparisonServiceTests.VersteckteAuftraege_…`).
**Löschen bietet die Seite dafür nicht an**: ein verschwundener Auftrag macht die Vergleichszeile `Failed` bzw. zählt bei
der Partie-Analyse als Fehlversuch. Frontend: Häkchen auf `/analysis/jobs`, je Gerät in `localStorage
rookhub_analysis_jobs_show_hidden`.

**Reihenfolge je Engine (0.817.1)**: `PickNextForEngineAsync` zieht in drei Stufen — erst normale Aufträge, dann die
Hintergrundarbeit eigener Partien (Vertiefung), zuletzt die Hintergrundarbeit des Stapels (Meister-, Vereins- und
Liga-Partien, `AnalysisJob.Batch`); innerhalb einer Stufe der zuletzt gelaufene (warme Hashtabelle), sonst der älteste.
`Batch` setzt die Pumpe beim Anlegen (`GameAnalysisOrigins.IsBatch`), die Migration `AnalysisJobBatch` hat die offenen
Aufträge einmal nachgetragen. Anlass 21.10.2026: die Vertiefung von Partie 117 stand hinter früher angelegten Liga-Stellungen.

**Strenge Rangfolge (0.918.0, `AnalysisJob.Priority` / `JobPriority`)** — Wunsch 2026-11-09 „mach ihn ruhig streng". Vor
allen anderen Kriterien sortiert `PickNextForEngineAsync` nach der Stufe; eine niedrigere kommt erst, wenn in den höheren
auf dieser Engine nichts mehr wartet (die warme Hashtabelle zählt nur innerhalb derselben Stufe):

| Stufe | Wert | Wer |
|---|---|---|
| `Interactive` | 0 | jeder nicht-Hintergrund-Auftrag („Analysieren", erster Durchgang eigener Partien) — NIE ein vorgezogener Stapel-Auftrag |
| `Waiting` | 1 | Vertiefung eigener Partien; Fehler-Vergleiche einer Vereinspartie mit angeforderter Zusammenfassung; vorgezogene Vereinspartie (`GameAnalysis.Expedited`: Zusammenfassung wartet oder „Partie analysieren" an einem Verweis) — erster Durchgang, Vertiefung, übernommene Vorausanalyse |
| `ClubNew` | 2 | Vereinspartie, Analyse jünger als 14 Tage (`JobPriorities.ClubNewDays`): Analyse, Vertiefung, Vergleiche |
| `ClubBackfill` | 3 | ältere Vereinspartien (Nachtrag der Vergleiche) |
| `League` | 4 | Liga-Partien |
| `Master` | 5 | Meisterpartien der Bibliothek |
| `LivePrep` | 6 | Vorausanalyse laufender Ligapartien der eigenen Mannschaft (1.034.0, siehe unten) |

**Vorziehen ist nie Stufe 0 (1.051.5)**: Befund 29.11.2026 — ein Nutzer lud 2854 Partien hoch, 166 Kopien wurden mit neuen
Vereinspartien verknüpft, und `MasterAnalysisScheduler.ExpediteWantedAsync` zog für jede ~100 Analysen mit ~400 Aufträgen auf
`Interactive` vor (vorgezogen hieß `background: false`). Die Vereinspartie, auf deren Zusammenfassung der Admin wartete, stand
stundenlang hinten. Seitdem: eine vorgezogene Stapel-Analyse rechnet ohne Sperrzeiten (`Batch = false`), aber als
Hintergrundarbeit auf `Waiting` (`GameAnalysisPump.IsExpeditedBatch`/`PriorityOf`, auch `Adopt` und das Umstellen offener
Stapel-Aufträge) — sie verdrängt also auch keinen laufenden Auftrag. Ein bloßer Eintrag in „Meine Partien" zieht gar nicht mehr
vor (Stufe `ClubNew` über den normalen Stapel, siehe `docs/api/meisterpartien-im-hintergrund-analysieren.md`).

Gesetzt beim Anlegen (`GameAnalysisPump.PriorityOf`, `MoveComparisonService.CreateJobAsync`), nie verschoben; die
Migration `AnalysisJobPriority` stuft die offenen Aufträge einmal ein. Ein höher eingestufter Auftrag verdrängt einen
laufenden Hintergrundauftrag NICHT (nur interaktive tun das) — er kommt an die Reihe, sobald dieser fertig ist.

**Live-Bretter auf den Hintergrund-Engines (1.027.0, `LiveEngineLane`)**: Warten Engine-Balken der Live-Bretter, startet der
Worker auf den beanspruchten Engines keinen NEUEN Auftrag (Vorrang vor allen Stufen oben); ein laufender rechnet zu Ende, und
sein Ende weckt die Live-Schlange. Die Live-Rechnung (bis Tiefe 30) belegt die Engine wie eine Analyse am Brett, aber ohne
Ruhephase danach. Einzelheiten: `docs/api/live-bretter.md`.

**Umverteilen (0.920.0, `AnalysisJobRebalancer`)**: Die Engine wird beim Anlegen fest zugeteilt. Jeder Tick des
`AnalysisJobWorker` hängt deshalb zuerst wartende Aufträge (Queued/Paused, fällig) auf freie Engines um: Geber ist ein
Auftrag, dessen Engine gerade rechnet, aus ist oder für diese Art Arbeit Sperrzeit hat; Nehmer eine Engine derselben
Hintergrund-Liste des Besitzers, die frei ist, nichts Eigenes wartend hat und die Arbeit jetzt nehmen darf
(`EngineAvailability.UsableAsync`). Reihenfolge wie `PickNextForEngineAsync`. Nie angefasst: von Hand gewählte Aufträge auf
Engines außerhalb der Liste (`EngineChosen`, unten) und Nur-auf-Anforderung-Engines (Lc0). Anlass 09.11.2026: vier neue Server-Engines saßen leer,
während 67 Aufträge auf drei Gross-Engines warteten.

**Engine fällt aus der Hintergrund-Liste (1.226.0)**: Ihre wartenden Aufträge blieben bisher liegen, bei einer gelöschten Engine
scheiterten sie. Jetzt gehen sie im nächsten Takt (5 s) auf die übrigen Engines der Liste, je auf die kürzeste Schlange, bevorzugt auf
Engines, die diese Arbeit gerade nehmen (`AnalysisJobRebalancer.RehomeAsync`).
- **Welche**: nur AUTOMATISCH zugeteilte. `AnalysisJob.EngineChosen` = die Engine wurde ausdrücklich genannt (Auswahl im Dialog, Engine einer
  Partie-Analyse, Lc0, „RookHub Gross“, Wechsel auf der Auftragsseite); solche Aufträge bleiben auf ihr. Hängt RookHub einen Auftrag um
  (Umverteilen, Reihum-Wechsel), gilt er danach als automatisch zugeteilt.
- **Nicht**: laufende (sie rechnen zu Ende; pausieren sie, ziehen sie danach um), zurückgestellte vor ihrer Frist (`NextAttemptAt`) und
  Aufträge auf Nur-auf-Anforderung-Engines; diese nehmen auch keine auf. Tiefe, Knotenziel, Rang und bisheriges Ergebnis bleiben, die neue
  Engine setzt dort an.
- **Jeder Weg aus der Liste** zählt, weil der Takt den Zustand prüft und nicht das Ereignis: Admin-Schalter, Profil, Engine gelöscht oder
  aufgeräumt, Lichess-Token entfernt.
- **Keine übrige Engine**: die Aufträge bleiben liegen und ziehen um, sobald wieder eine in der Liste steht. Eine noch angemeldete Engine
  rechnet sie weiter; ist die Engine gelöscht, scheitern sie wie bisher mit „Engine nicht (mehr) registriert“.
- **Gleichzeitig mit dem Worker**: Übernehmen, Umhängen und das Einstellen vor dem Start (Lichess antwortet nicht, Live hat Vorrang, Engine
  weg; `SettleWaitingAsync`) sind je ein bedingtes UPDATE (`AnalysisJobClaim`: wartet noch UND steht noch auf der
  erwarteten Engine). Genau eines gewinnt: zieht ein Auftrag um, während das Auflösen
  der alten Engine am Netz hängt, lässt der alte Lauf ihn danach in Ruhe. Vorher konnte ein eben umgehängter Auftrag auf zwei Engines zugleich laufen.
- Migration `AnalysisJobEngineChosen` stuft offene Aufträge vorsichtig ein: normale Aufträge, Knotenziele und Partien mit genannter Engine
  gelten als gewählt, nur die übrige Hintergrundarbeit als automatisch.
- Tests: `AnalysisJobRebalancerTests`, `AnalysisJobServiceTests.EngineChosen_*`, gegen MariaDB `AnalysisJobEngineListSqlTests`.

**Abfragelast je Tick (R1-012/R4-008, 09.11.2026)**: `PickNextForEngineAsync` holt nur die Spitze der Rangfolge
(Id + Sortierschlüssel), prüft den zuletzt gelaufenen gezielt per Id und lädt dann genau einen Auftrag; der Rebalancer
liest die wartenden als ungetrackte Projektion (Id, Besitzer, Engine, Stapel) und lädt nur die umzuhängenden. Indizes
dazu: (EngineId, Status, Priority, Background, Batch, CreatedAt), (EngineId, LastRunAt), (Status, EngineId) —
Migration `AnalysisJobWorkerIndexes`.

**Stellungs-Cache (0.921.0, `GameAnalysisPositionCache`)**: Vor jedem Auftrag für eine Partie-Analyse (erster Durchgang und
Vertiefung) sucht die Pumpe dieselbe Stellung in fertigen Analysen anderer Partien: gleich bis auf die Zugzähler, mindestens
so tief, mindestens so viele Linien. Treffer werden kopiert, ohne Engine. Lc0-Analysen und Knotenziele bleiben außen vor.
Index `(Fen, Depth)`; die Spalte vergleicht ohne Groß-/Kleinschreibung, der genaue Vergleich läuft danach im Speicher.

**Vorausanalyse laufender Ligapartien (1.034.0, `AnalysisJob.Prep`, Stufe `LivePrep`)** — Wunsch 2026-11-26: „die Analyse
mit Tiefe 30 + 5 Linien schon während der Bundesliga, wenn Hintergrund-Engines frei sind, nur für Schwaz“.
`Services/League/ClubBroadcastPreAnalysis.cs` legt für jede Stellung einer laufenden Partie der eigenen Mannschaft einen
gewöhnlichen Auftrag an (Herkunft und Auswahl: `leaguehub-vereins-datenbank.md`), mit `Prep = true`:
- **Tiefe/Linien** = Vertiefung der Vereinspartie (`GameAnalysisDefaults.ClubRefineDepth` 30, `GameAnalysisDefaults.MultiPv` 5) —
  deckt den ersten Durchgang (Tiefe 20) mit. Konto wie `MasterAnalysisScheduler` (`MasterAnalysis:OwnerUserId`, sonst Haus-Engine,
  `MasterAnalysisScheduler.OwnerAsync`), Engine wie jeder Hintergrundauftrag (kürzeste Schlange, dann `AnalysisJobRebalancer`). Nur
  Stockfish (Hintergrund-Liste ohne Nur-auf-Anforderung-Engines).
- **Vorrang**: `Background`, `Batch`, Stufe `LivePrep` (6) unter allen anderen; verdrängt nichts, wird von interaktiven Aufträgen
  verdrängt, die Live-Bretter (`LiveEngineLane`) gehen ohnehin vor. Sperrzeiten wie jeder Stapel. Innerhalb der Stufe FIFO.
- **Unsichtbar**: nicht in `GET /api/analysis-jobs`, nicht an gemerkten Stellungen, zählt nicht gegen `MaxOpenJobsPerUser`, der
  Trimmer (`MaxJobsPerUser`) lässt sie stehen, `PickBackgroundEngineAsync` zählt sie nur für andere Vorausanalysen mit.
- **Als Cache-Quelle**: `GameAnalysisPositionCache.FindAsync` sucht nach den Stellungen anderer Analysen auch in FERTIGEN
  Vorausanalysen (gleicher Schlüssel ohne Zugzähler, `ReachedDepth` ≥, `MultiPv` ≥, kein Knotenziel; Ergebnis über
  `BrokerCandidates.Parse`, fremde Engine-Ausgabe zählt nicht; Linien ≥ min(verlangt, legale Züge)). Index `(Prep, Fen)`,
  Migration `AnalysisJobPrep`.
- **Übernahme statt doppelt**: findet die Pumpe für eine Stellung einer Stapel-Analyse (Verein/Liga/Bestand, auch eilig) desselben
  Kontos keinen Treffer, aber einen OFFENEN Vorausanalyse-Auftrag (`FindOpenPrepAsync`, mindestens so tief, so viele Linien,
  noch an keiner Stellung), hängt sie ihn an die Stellung und gibt ihm Stufe und Art, die ein eigener Auftrag hätte
  (`GameAnalysisPump.Adopt`; Vereinspartie = `ClubNew`). Gilt für ersten Durchgang und Vertiefung.
- **Gleich vertieft**: ein Cache-Treffer oder übernommener Auftrag, der schon `RefineDepth`/`RefineMultiPv` erreicht
  (`GameAnalysisTurnRules.MeetsRefinement`), setzt `Refined` — die Vertiefung rechnet diese Stellung nicht noch einmal und
  hängt nicht davon ab, dass die Vorausanalyse dann noch da ist.
- **Aufräumen**: `CleanupAsync` (im 10-Minuten-Takt `LeagueBroadcastLiveScheduler`) löscht Vorausanalysen älter als
  `LiveBoards:PreAnalysis:RetentionHours` (Vorgabe 168, 6..1440), außer sie hängen an einer Stellung.
- **Admin-Seite „Engines“**: eigene Art `livePrep` („Vorausanalyse Liga“) mit Zahl; übernommene zählen unter der neuen Stufe.
- Schalter `LiveBoards:PreAnalysis:Enabled` (Vorgabe `true`; mit `MasterAnalysis:Enabled=false` ohnehin aus).
- Tests: `ClubBroadcastPreAnalysisTests`.

**Fremde Engine-Ausgabe (Provider-Versatz, 0.989.2)**: Nacht 16./17.11.2026: einzelne Provider-Prozesse (lichess
`example-provider.py`, ein Prozess je Engine) blieben nach einem abgerissenen Upload (z. B. API-Neustart) dauerhaft eine
Suche hinter den Aufträgen — die Ausgabe der vorigen Suche lag ungelesen in der Pipe, jeder Auftrag bekam die Zeilen der
VORIGEN Stellung samt deren `bestmove`. 11 Stunden auf zwei Engines: 865 leere und mindestens 257 still falsche Stellungen in
432 Partieanalysen. Jetzt:
- **Erkennen** (`BrokerCandidates.MismatchOf`, im Stream des Workers `JobStreamRun.OnLineAsync` VOR jedem Sichern): eine
  Linie, deren erster Zug in der Auftragsstellung illegal ist — auch die LEERE Linie, denn beide Broker spielen jede Variante
  nach und schneiden beim ersten illegalen Zug ab (`"moves":[]`) — oder ein illegales `bestmove`. Rochade in beiden
  Schreibweisen. Kein Merkmal: `bestmove (none)`, fehlendes `bestmove`, keine Linien (Matt/Patt). „Ganze Variante legal“ ist
  hier nicht prüfbar (der Broker hat schon gekürzt). Prod-Stichprobe 17.11.: 84 von 84 Ergebnissen mit fremder Ausgabe
  erkannt, 0 Fehlalarme in 2 472 guten (Zugvergleich-Linien + fertige Aufträge).
- **Verwerfen**: der Stream wird abgebrochen, der Auftrag auf den Stand vom Laufbeginn zurückgesetzt (Ergebnis, Tiefe,
  Bewertungstext, Knoten-Zwischenstände, Rechenzeit — `JobStreamRun.DiscardAsync`) und pausiert 10 s mit Meldung, OHNE
  Fehlversuch und nie fertig (`AnalysisJobRunEnd.ForeignRun`, erster Zweig von `ClassifyRunEnd`).
- **Neu synchronisieren**: die Sitzungs-Epoche der Engine rückt weiter (`EngineSessionEpochs`, siehe
  `eigener-engine-broker.md`), der nächste Auftrag auf ihr kommt mit neuer `sessionId` → `ucinewgame` + `isready` beim
  Provider verwirft die liegengebliebene Ausgabe.
- **Wiederholungstäter**: dreimal in Folge ohne sauberen Lauf dazwischen → `LogError` (höchstens stündlich je Engine,
  „Provider-Prozess neu starten“) und die Engine bekommt 5 min keine Hintergrund-Aufträge (Tick überspringt sie, der
  Rebalancer behandelt sie als belegt und gibt ihre wartenden Aufträge ab). Jede Erkennung davor ist eine `LogWarning`.
- **Übernahme**: `BrokerCandidates.Parse` liefert für ein solches Ergebnis `null` (ganz verworfen statt gefiltert); alle
  Aufrufer behandeln `null` als „kein Ergebnis“. Partieanalyse, erster Durchgang (`GameAnalysisIngest.TakeFirstPass`):
  „fertig, aber unbrauchbar“ zählt wie ein gescheiterter Auftrag (`FailedAttempts`, erst ab
  `GameAnalysisDefaults.MaxPositionAttempts` endgültig `[]`), der Auftrag wird gelöscht, die Stellung bekommt einen neuen.
  Vertiefung: unbrauchbar lässt wie bisher den ersten Durchgang stehen.
- **Deckel je Auftrag (0.989.9)**: ist nicht die Engine, sondern der AUFTRAG schuld (FEN, die `ChessBoard` lädt, bei der die
  Engine aber einen Wurzelzug liefert, den die Bibliothek nicht kennt), schlüge die Erkennung bei jedem Lauf an — der Auftrag
  liefe endlos, setzte jede Engine aus und wanderte über den Rebalancer durch die Flotte. `EngineSessionEpochs.ReportForeignRun`
  zählt deshalb je Auftrag (im Speicher) Läufe und Engines: ab `AnalysisJobRunEnd.ForeignGiveUpRuns` (4) Läufen auf
  `ForeignGiveUpEngines` (2) Engines scheitert er („Engine-Ausgabe passte in N Läufen auf M Engines nicht zur Stellung —
  Stellung oder Prüfung fehlerhaft“, Warnung mit FEN). War er schon auf einer ANDEREN Engine fremd, zählt sein Lauf nicht
  gegen die Engine (kein Aussetzen, kein Error), neu synchronisiert wird trotzdem. Nur auf EINER Engine fremd (echter
  Versatz) scheitert er nie. Ein sauberer Lauf, Done oder Failed vergisst den Auftrag. Partieanalyse: der gescheiterte
  Auftrag ist ein Fehlversuch der Stellung, nach `MaxPositionAttempts` steht `[]`.
- Offen: das Analysebrett (Live) prüft die Ausgabe nicht selbst — es profitiert nur von der neuen Sitzung.

**Reparatur der Altdaten (0.990.0, Admin, `GameAnalysisRepair`)**: `GET /api/admin/game-analysis-repair?after=0&maxAnalyses=50&maxScan=5000`
(Trockenlauf, ändert nichts) und `POST /api/admin/game-analysis-repair/apply?after=…&maxAnalyses=50&maxScan=5000[&dropMistakeComparisons=true]`.
Nur Admin-Recht, nie aus einer Impersonation, jede Ausführung eine Audit-Warnung (Admin, Modus, Zahlen, Cursor). Antwort:
`scanned`, `foundEmpty`, `foundMissingLines`, `skippedTerminal`, `positionsReopened`, `analysesReopened`, `explanationsDeleted`,
`mistakeComparisonsDeleted`, `nextCursor` (für `after`, `null` = Ende), `samples[]`.
- **Lesen**: am Primärschlüssel entlang (`Id > after`, höchstens `maxScan` Zeilen, Grenzen 20 000 bzw. 500 Analysen), nur
  gerechnete Stellungen ohne offenen Auftrag in nicht gescheiterten Analysen. Bei `maxAnalyses` Analysen mit Funden endet der
  Aufruf VOR der nächsten, der Cursor zeigt dorthin.
- **Fund** (`GameAnalysisRepair.Classify`): `[]` bei mindestens einem legalen Zug, oder weniger Kandidaten als
  min(verlangte Linien, legale Züge); verlangt = `MultiPv`, bei vertieften Stellungen min(`MultiPv`, `RefineMultiPv`).
  Kein Fund: Matt/Patt, nicht ladbare FEN, unlesbares JSON; die Zähl-Regel gilt nicht für Lc0-/Knotenanalysen (`EngineId`/
  `TargetNodes`), `[]` dort schon. Prod-Stichprobe 17.11.: 40 Analysen der gestörten Nacht → 51 leer + 20 zu wenige Linien in
  30 Analysen; 40 Analysen vom 12./13.11. (3 145 Stellungen) → 0.
- **Öffnen** wie `GameAnalysisPump.RestartAsync`, nur die Funde: Kandidaten, Tiefe, Bewertung, Knotenstufen leer, Fehlversuche 0,
  nicht vertieft; Analyse Done → Pending, `FinishedAt`, Genauigkeit, `MoveClasses` leer, `RefinedAt` leer (wenn vertieft wird).
  Fehler-Erklärungen der Halbzüge p und p−1 werden gelöscht. Nichts wird angestoßen: die Pumpe nimmt Pending-Analysen in ihrem
  Takt und mit ihren Deckeln; beim Abschluss rechnet sie Genauigkeit und Zugklassen neu und stößt die Texte an.
- **Positions-Cache**: `GameAnalysisPositionCache.FindAsync` nimmt keine Quelle mehr, die selbst zu wenige Linien trägt.
- **Bleibt stehen** (bewusst): Taktik-Ernte (`TacticCandidates`, ggf. schon in Kursen; Ligapartien werden ohnehin nicht geerntet),
  Nacherzählung und Roasts der Partie, Zugvergleiche zu den Fehlern (nur mit `dropMistakeComparisons=true` gelöscht — sie
  entstehen dann neu, Tiefe 30 und ggf. Fable-Kosten), schon verschickte Benachrichtigungen und Punktepartie-Stände.
