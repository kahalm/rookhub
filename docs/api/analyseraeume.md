# Gemeinsam analysieren — Analyseräume (1.079.0 Phase 1, 1.084.0 Phase 2, 1.085.0 Phase 3, 1.103.0 Name/Liste/Einstiege, 1.104.0 Privat ausprobieren)

Mehrere Personen analysieren über einen Link zusammen eine Stellung: ein gemeinsamer Zugbaum, jeder mit eigenem Brett und
eigener Engine. Auch ohne Konto (Gäste geben nur einen Namen ein). Muster wie die geteilten Live-Ansichten
(`live-bretter.md`, „Geteilte, lebende Ansicht“): Token + Bearbeitungsschlüssel, Server-Sent Events, kein SignalR.

## Endpunkte (`AnalysisRoomsController`, Route `api/analysis-rooms`, alle `[AllowAnonymous]`)

| Methode | Pfad | Zweck | Rate-Limit |
|---|---|---|---|
| POST | `/api/analysis-rooms` | Raum anlegen: `{ startFen?, tree?, current?, participantId, participantSecret?, name? }` (Phase 3: das Token bindet die Kennung des Erstellers sofort; der Kommentar der Ausgangsstellung `tree.c` wird Raumkommentar). Antwort = Raum + **einmalig** `editKey`. Jeder Zug des Baums wird geprüft (illegale fallen samt Teilbaum weg), höchstens 3000 Züge / 600 Halbzüge tief. 400 `room_invalid_fen` / `room_bad_request`, 413 / 429 / 409 siehe „Größe und Zahl“ | `analysis-room-create` (30/min je Konto bzw. Adresse) |
| GET | `/api/analysis-rooms/{token}` | Stand lesen: `{ token, startFen, tree, version, mode, engine, leader, pos, lastMoveBy, canEdit, isOwner, notes }`. `canEdit` = Konto des Erstellers ODER richtiger Schlüssel im Header `X-Analysis-Room-Key`. 404 `room_not_found` (auch abgelaufen) | `directory-read` |
| POST | `/api/analysis-rooms/{token}/ops` | Eine Operation (siehe unten). Antwort = das `op`-Ereignis (wie im Strom). 403 `room_forbidden`, 409 `room_not_leader`, 422 `room_illegal_move`, 404 `room_node_not_found`, 413 `room_too_large`; `cursor` → 204 | `analysis-room-op` (1200/min **je Adresse**, aus dem globalen Topf genommen — Vereins-WLAN) |
| GET | `/api/analysis-rooms/{token}/stream?pid=&name=&since=&proof=` | SSE-Strom. `pid` = Teilnehmer-Kennung des Browsers, `name` = Gastname (angemeldet zählt der Kontoname), `proof` = Nachweis aus `join` (Phase 3; Pflicht, sobald die Kennung einem Token gehört — sonst 403 `room_participant_mismatch`). 429 `room_too_many_streams` (Adresse oder Raum voll) | `directory-read`; Ströme je Adresse: eigener Topf `AnalysisRoomStreamLimiter`, Vorgabe 40 (`AnalysisRooms:MaxStreamsPerIp`), gesamt 2000 (`AnalysisRooms:MaxStreams`); je Raum 60 (Besitzer und Inhaber des Bearbeitungsschlüssels kommen auch darüber hinaus hinein) |

**Meine Analyseräume (1.103.0, `MyAnalysisRoomsController`, gleiche Route, `[Authorize]`)** — eigener Controller, weil das
`[AllowAnonymous]` am Raum-Controller ein `[Authorize]` an einzelnen Aktionen aushebeln würde:

| Methode | Pfad | Zweck |
|---|---|---|
| GET | `/api/analysis-rooms/mine` | Eigene Räume (Besitzer) + Räume, denen man **mit Konto** beigetreten ist (`AnalysisRoomMembers`, beim `join` eingetragen), neueste Aktivität zuerst, höchstens 200: `{ token, title, startFen, pos, createdAt, lastActivityAt, participants, online, isOwner, moves }` |
| PUT | `/api/analysis-rooms/{token}/title` | Umbenennen `{ title }` (≤ 120, Steuerzeichen raus), nur Besitzer; Ereignis `op` mit `kind: "title"` an alle. 403 `room_not_owner`, 404 `room_not_found` |
| DELETE | `/api/analysis-rooms/{token}` | Besitzer: Raum löschen (samt Mitgliedschaften); offene Ströme bekommen `event: gone` und enden, der Client zeigt dann dieselbe Karte wie bei einem unbekannten Link. Mitglied: nur aus der eigenen Liste nehmen (204). Sonst 403 `room_not_owner` |

`POST /api/analysis-rooms` nimmt zusätzlich `title` (Raumname, ≤ 120); `GET` und der Schnappschuss liefern ihn mit.

Der Bearbeitungsschlüssel steht im Link zum Mitmachen **im Anker** (`/analysis/room/{token}#key=…`) — er geht nie in
Server-Protokolle; der Browser merkt ihn sich (`rookhub_analysis_room_keys`) und schickt ihn als Header. Link ohne
Schlüssel = nur zusehen.

## Operationen

Ein Knoten heißt über seinen **Weg aus UCI-Zügen** (`path`, `[]` = Ausgangsstellung): derselbe Zug unter demselben
Elternknoten ist derselbe Knoten. Der Server prüft Legalität (Gera.Chess, Rochade als König-schlägt-Turm wird zu `e1g1`),
erhöht `Version` um 1 und verteilt das Ereignis an alle.

| `op` | Felder | Wirkung |
|---|---|---|
| `addMove` | `path` (Eltern), `uci` | Zug anhängen (vorhanden = derselbe Knoten). Im gemeinsamen Brett bzw. vom Leiter setzt er die Raumstellung |
| `remove` | `path` | Knoten samt Teilbaum löschen; stand die Raumstellung darin, rückt sie auf den Elternknoten |
| `promote` / `mainline` | `path` | eine Stufe hochstufen / zur Hauptvariante |
| `goto` | `path` | Raumstellung setzen — im freien Modus nur der Leiter (sonst 409), im gemeinsamen Brett jeder Bearbeiter |
| `mode` | `mode` = `free` \| `shared` | Modus des Raums — nur Leiter oder Besitzer-Konto |
| `lead` | — | „Brett übernehmen“: dieser Teilnehmer wird Leiter, soweit die Regeln es erlauben (sonst 409) |
| `giveLead` | `to` | Leitung an einen Anwesenden mit Bearbeitungsrecht geben (sonst 400) — wer die Regeln ändern darf |
| `rules` | `rules` `{ lead?, follow?, write? }`, `mode?`, `engine?` | Regeln, Modus und Engine-Stufe in einem Schritt ändern; Ausgelassenes bleibt. Siehe „Regeln“ |
| `cursor` | `path` | eigene Stelle im freien Modus (nur im Speicher, ohne Version, kein Recht nötig; nur wer gerade im Strom ist) |
| `glyph` | `path`, `glyph` | Zug-Symbol `!` `?` `!!` `??` `!?` `?!` setzen, leer = löschen (Phase 2; nicht an der Ausgangsstellung). Steht im Baum (`g`) |
| `comment` | `path`, `text` | Kommentar anlegen (auch an der Ausgangsstellung). Ereignis trägt `comment` `{ id, path, text, by, name, at, edited }` |
| `editComment` / `deleteComment` | `commentId` (+ `text`) | nur Autor (Konto: dasselbe Konto, sonst dieselbe Teilnehmer-Kennung; bei einem Kommentar ohne Namen niemand mehr, siehe „Kontolöschung“), Leiter oder Besitzer-Konto — sonst 403 `room_not_author`; unbekannt 404 `room_comment_not_found` |
| `shapes` | `path`, `shapes: [{ o, d? }]` | die EIGENEN Pfeile (`o`→`d`)/Kreise (`o`) an diesem Knoten ersetzen, leer = eigene löschen. Ereignis trägt `shapes` + `color` |
| `clearShapes` | `path` | alle Formen an diesem Knoten löschen — nur Leiter oder Besitzer (sonst 409 `room_not_leader`) |
| `engine` | `engine` = `free` \| `eval` \| `off` | Engine-Stufe des Raums (Phase 3) — nur Leiter oder Besitzer (409). Beendet geteilte Linien. Steht in jedem `op`-Ereignis (`engine`), im Vollstand und im GET |
| `join` | — | Teilnehmer-Token anmelden (Phase 3, ohne Version, ohne Bearbeitungsrecht; mit Schlüssel im Header bzw. als Besitzer gilt der Nachweis auch in einem vollen Raum). Antwort `{ proof }` für den Strom; 403 `room_participant_mismatch`, wenn die Kennung einem anderen Token gehört |
| `lines` | `lines: { path, depth, lines: [{ cp?, mate?, pv[] }] }`, ohne = Ende | Engine-Ausgabe des Leiters an alle (Phase 3): nur im Speicher und im Strom, 204. Nur der Leiter, der gerade im Raum ist (sonst 409); ≤ 5 Linien, ≤ 24 Halbzüge (länger wird gekürzt), `cp` ODER `mate`; schneller als alle 900 ms → 429 `room_lines_throttled` |

Alle Operationen außer `cursor` brauchen das Bearbeitungsrecht (Zuschauer zeichnen und kommentieren nicht; Schreiben zusätzlich nach der Regel `write`) und zielen nur
auf bestehende Knoten (sonst 404 `room_node_not_found`).

Jede Operation trägt `participantId` und optional `clientOpId`; seit Phase 3 dazu im Header `X-Analysis-Room-Participant` das
geheime Teilnehmer-Token (siehe unten) (kommt im Ereignis zurück — der Browser erkennt daran
seine eigene Bestätigung).

## Regeln und Beenden

Beim Eröffnen gewählt (`rules`, `mode`, `engine` im `POST`), im Raum mit „Regeln ändern“ umgestellt, in jedem `op`-Ereignis, im Vollstand
und im GET (`rules`). Der Server prüft sie in `RoomRules`; Räume von davor verhalten sich wie `take`/`free`/`link`.

| Regel | Werte |
|---|---|
| `lead` — wer nimmt die Leitung? | `take` jeder; `give` nur wer sie hat gibt sie weiter; `fixed` nur der Besitzer vergibt sie (wer sie bekommt, darf weder weitergeben noch Regeln ändern) |
| `follow` — folgen die anderen? | `free` jeder für sich; `loose` alle folgen und dürfen sich lösen; `fixed` alle folgen |
| `write` — wer ändert Baum, Kommentare, Zeichnungen? | `leader` Leitung und Besitzer; `link` wer den Mitmach-Link hat; `all` alle, auch mit dem Link zum Zusehen |

- Der Besitzer holt sich die Leitung immer zurück. Ein Gast-Raum hat keinen: ist die Leitung weg, darf sie jeder nehmen.
- **`follow` ist nur eine Anzeigeregel** wie die Engine-Sperre: der Browser hält sich daran, der Server erzwingt sie nicht.
- Der Dialog fragt anders, als der Server speichert (`room-rules.ts`): „Alle führen“ + folgen = `mode: shared`, „Alle führen“ + frei =
  `mode: free` mit `lead: take`. Die letzte Wahl merkt sich das Gerät (`rookhub_analysis_room_rules`).
- `participants[].editor` sagt, wer die Leitung bekommen kann.

**Was im Raum neu ist:** `tree.n[].b` = Teilnehmer, der den Zug hinzugefügt hat (nicht von außen setzbar), `comments[].seed` = stand schon beim
Eröffnen da. Der Zugbaum markiert neue Züge mit einem Punkt.

**„Beenden“** (nur Besitzer, `RoomEndService`): neue Varianten und Kommentare zum Abwählen. Ziel ist die eigene Analyse der Partie, wenn der
Raum von einer Seite kam, die eine führt (`study: true` beim Anlegen; der Server merkt sich dann die Hauptlinie in `SourceLine` und zeigt sie
nur dem Besitzer): `POST /api/line-studies/merge` mit den Partiezügen und dem Ausgewählten. Sonst entsteht ein Eintrag im Analyse-Verlauf mit allem von
vorher und dem Ausgewählten. Zug-Symbole und Zeichnungen, die im Raum an Züge **von vorher** kamen, gehen nicht in die Partie zurück.
Danach steht `write` auf `leader`: der Raum bleibt lesbar unter „Meine Räume“. Scheitert das Ablegen, bleibt man im Raum.

## Anmerkungen (Phase 2, 1.084.0)

- **Farben:** jeder Teilnehmer bekommt beim ersten Beitritt (bzw. der Ersteller beim Anlegen) eine feste Farbe — Index
  0–7 in die Palette des Browsers (`ROOM_PALETTE`), der Reihe nach die am seltensten vergebene. Bei Leuten mit
  Bearbeitungsrecht steht sie dauerhaft im Raum (`colors`, siehe „Plätze“), bei Zuschauern nur im Speicher; dazu in `presence` (`color` je Teilnehmer) und in `shapes`-Ereignissen.
- **Wo stehen die anderen:** aus den `cursor`-Daten (Leiter: Raumstellung) zeigt der Zugbaum je Knoten Marken mit
  Kurzzeichen (Initiale, bei Gleichstand zwei Buchstaben) in der Teilnehmerfarbe; Klick springt dorthin. Gleiche Marke in
  der Anwesenheitsliste. Im gemeinsamen Brett keine Marken (alle stehen gleich).
- **Formen:** chessground-Zeichnungen (Rechtsklick ziehen) hängen am Knoten. Im Raum zeichnen alle vier Pinsel in der
  eigenen Farbe, ein Klick aufs Brett löscht sie NICHT (`eraseOnClick` aus — sonst nähme ein Zug die geteilten Pfeile
  weg); denselben Pfeil nochmal ziehen nimmt ihn weg, dazu „Meine Pfeile hier löschen“ und (Leitung/Besitz) „Alle Pfeile
  hier löschen“. Fremde Formen zeigt das Brett als autoShapes in der Farbe des Zeichners; Engine-Pfeile behalten ihre
  Farben (`eng-…`-Pinsel). Jede Zeichnung geht sofort als `shapes` hinaus (im gemeinsamen Brett sehen alle sie sofort).
- **Kommentare:** mehrere je Knoten mit Autor und Zeit (Karte „Anmerkungen“ unter dem Zugbaum), im Zugbaum als eigene
  Zeile unter dem Zug der Hauptlinie bzw. inline in Varianten („Anna: … | Ben: …“).
- **Speicher:** Spalte `AnalysisRooms.NotesJson` (`RoomNotes`: Kommentare, Formen je Teilnehmer und Knoten, Farben).
  Warum nicht im Baum: dessen Kommentarfeld `c` ist EIN Text ohne Autor/Zeit. Beim Anlegen werden die Kommentare des
  Analysebretts zu Kommentaren des Erstellers. Knoten heißen über ihren Weg, Hochstufen ändert ihn nicht; `remove` räumt
  Kommentare und Formen des Teilbaums mit ab.
- **Grenzen:** Kommentar ≤ 500 Zeichen (400 `room_comment_too_long`; kürzer als am Analysebrett, weil auch Gäste schreiben,
  längere aus einem PGN werden beim Anlegen gekürzt), Zeilenumbrüche/Steuerzeichen werden zu Leerzeichen
  bzw. entfernt; ≤ 50 Kommentare je Knoten, ≤ 2000 je Raum, ≤ 32 Formen je Teilnehmer und Knoten, ≤ 3000 Formsätze je
  Raum (413 `room_too_large`); Felder nur `a1`–`h8`. Dazu die Größe des ganzen Raums, siehe „Größe und Zahl“.
- **Export:** PGN herunterladen / In Meine Partien: Kommentare als `{Anna: … | Ben: …}`, Symbole als NAG (`$1` …), Formen
  als `[%csl …]`/`[%cal …]` im Kommentar (PGN kennt nur G/R/Y/B — jede Teilnehmerfarbe nimmt die nächste,
  `ROOM_PGN_COLORS`); Kommentar/Formen der Ausgangsstellung vor dem ersten Zug. „Als Analyse speichern“: dasselbe im
  Kommentarfeld `c` des Verlaufs (`[%cal]` vorn, ≤ 4.000 Zeichen); Kommentar/Formen der Ausgangsstellung seit 1.085.0 im
  Baumfeld `c`. Der Zugbaum blendet `[%…]` in Kommentaren aus, `/analysis` zeichnet sie.
- **Rechte im Detail:** Teilnehmer-Kennungen sind für alle im Raum sichtbar; seit Phase 3 gehört jede Kennung einem
  geheimen Teilnehmer-Token (siehe unten) — als anderer Gast ausgeben geht nicht mehr. Kommentare mit Konto gehören
  zusätzlich dem Konto (dasselbe Konto darf auch von einem anderen Gerät ändern).

## Phase 3 (1.085.0)

### Geheimes Teilnehmer-Token

Bis Phase 2 reichte die öffentliche Kennung (`participantId`, für alle im Raum sichtbar): wer den Bearbeitungslink hatte,
konnte sich als anderer Gast ausgeben (dessen Kommentare ändern, ihn in der Anwesenheitsliste umbenennen). Jetzt erzeugt
jeder Browser zusätzlich ein geheimes Token (`rookhub_analysis_room_secret`, 32 Zeichen, nur in diesem Browser) und
schickt es mit jeder Operation im Header `X-Analysis-Room-Participant` — nie in der Adresse, nie an andere Teilnehmer.

- **Wer eine Kennung zuerst mit einem Token benutzt, dem gehört sie in diesem Raum** (SHA-256, nie im
  Vollstand; mit Bearbeitungsrecht in `NotesJson.secrets`, bei Zuschauern nur im Speicher). Der Ersteller bindet sie beim Anlegen, alle anderen mit `join`, BEVOR sie den Strom öffnen — erst ab dem Strom
  ist die Kennung für andere sichtbar, ein Vorgreifen ist also nicht möglich.
- Jede Operation (auch `cursor`, `lines`) ohne bzw. mit fremdem Token: 403 `room_participant_mismatch` (`cursor` still).
- Der Strom (EventSource kann keine Header schicken) trägt `proof` — aus dem gespeicherten Hash abgeleitet
  (`AnalysisRoomService.Proof`). Er taugt nur zum Beitreten unter der eigenen Kennung, nicht für Operationen; landet er in
  einem Protokoll, kann man damit höchstens in der Anwesenheitsliste unter fremdem Namen stehen.
- **Aufbau des Nachweises:** 32 Zeichen Kennung, bei Bearbeitungsrecht + 32 Zeichen Marke, mit Konto + 40 Zeichen
  (Kontonummer als 8 Hex-Stellen + Marke aus `EditKeyHash`, Kennung und Kontonummer). Nur so weiß der Strom, wer angemeldet
  ist, und zeigt den Kontonamen (Liste, „Leitung“, „hat gezogen“, Kommentare). Eine veränderte Kontonummer zählt als Gast;
  Nachweise ohne Kontoteil gelten weiter.
- Die öffentliche Kennung bleibt die Anzeige-Kennung (Farben, Marken, Leiter, Autor).
- Übergang: Räume aus Phase 2 haben noch keine Tokens — die erste Benutzung nach dem Deploy bindet die Kennung. Ein alter,
  noch geladener Browser (ohne Token) bekommt 403, bis die Seite neu geladen ist.

### Plätze

- **Zuschauer** (ohne Schlüssel, nicht Besitzer) belegen keinen gespeicherten Platz: Token und Farbe stehen nur im
  `AnalysisRoomHub` (höchstens 500 je offenem Raum, danach gehen die Abwesenden; die letzten 200 verlassenen Räume bleiben
  gemerkt, damit ein Verbindungsabbruch Kennung und Farbe nicht kostet). Ein Neustart der API vergisst sie, der Browser meldet
  sich mit `join` neu an.
- **Besitzer und Inhaber des Bearbeitungsschlüssels** werden gespeichert (höchstens 500, `RoomNotes.MaxColors`) und nie wegen
  „voll“ abgewiesen: ist die Liste voll, gehen Kennungen ohne Beitrag (kein Kommentar, keine Formen, nicht Leiter, nicht
  anwesend); haben alle beigetragen oder ist das Tagesmaß des Anschlusses erreicht, steht der Neue nur im Speicher, bis er beiträgt.
  Ihr Nachweis trägt ein Kennzeichen, mit dem der Strom auch über den 60 je Raum aufgeht. Die Grenzen je Adresse und für den
  Server (`AnalysisRoomStreamLimiter`) gelten für alle.
- `participants` in „Meine Analyseräume“ zählt die gespeicherten Beteiligten, mindestens aber die gerade Anwesenden.

### Engine-Sperre (Training: erst selbst denken)

Raumeinstellung `engine` (Spalte `AnalysisRooms.EngineMode`, Migration `AddAnalysisRoomEngineMode`, idempotent), umgestellt über
„Regeln ändern“, wirkt sofort bei allen (jedes Ereignis trägt sie) und nach Neuladen (Vollstand):

| Stufe | Nicht-Leiter sehen |
|---|---|
| `free` (Vorgabe) | alles wie bisher |
| `eval` „Nur Bewertung“ | keine Engine-Karte, keine Engine-Pfeile/Linien, keinen Balken — „Bewertung zeigen“ bleibt |
| `off` „Aus“ | auch kein „Bewertung zeigen“; statt der Engine eine Zeile mit Schloss |

Der Leiter und das Besitzer-Konto behalten ihre Engine. **Die Sperre ist bewusst nur eine Anzeigeregel und kein Schutz
gegen Schummeln**: wer will, öffnet das Analysebrett in einem anderen Tab. Damit niemand die Engine über „Brett
übernehmen“ zurückholt, darf unter Sperre nur das Besitzer-Konto die Leitung übernehmen — oder jeder, wenn der Leiter
gerade nicht im Raum ist (sonst bliebe der Raum ohne Leitung).

### Eigene Engine: wann sie neu rechnet

Nur bei anderer Stellung, geänderter Erlaubnis (an/aus, Engine-Stufe, Leitung) oder geänderter Tiefe/Linienzahl
(`AnalysisRoomComponent.syncEngine`). Kommentare, Formen, Symbole, Züge anderswo im Baum und ein Neuverbinden lassen Suche,
Linien und Balken stehen. Fällt die Erlaubnis weg — auch nur durch einen Leitungswechsel in der Anwesenheit —, hält sie sofort.

Fällt sie aus (startet nicht oder gibt nach Abstürzen auf, `engineFatalError$`), steht über der Karte „Analyse-Engine abgestürzt“ mit
„Erneut versuchen“. Von selbst startet sie nach 10 s (`ROOM_ENGINE_RETRY_MS`) genau einmal je Stellung und Einstellung neu; danach
mit dem Knopf, einer anderen Stellung oder anderen Einstellungen.

### Engine-Linien teilen („Meine Engine zeigen“)

Der Leiter schaltet „Meine Engine zeigen“ ein (eigene Engine muss laufen): sein Browser schickt die Linien als `lines`,
höchstens einmal je Sekunde (`ROOM_LINES_MS`) und nur bei neuer Tiefe, neuem besten Zug oder neuer Stellung; der Server
drosselt zusätzlich (900 ms je Raum und Absender, darüber 429). Die Linien tragen den Weg der Stellung — Empfänger zeigen
sie nur, wenn sie auf genau dieser Stellung stehen („Die Leitung teilt Engine-Linien zu einer anderen Stellung“). Für
E-Reader und schwache Handys: die eigene Engine kann aus bleiben, die Karte „Engine von X“ zeigt Bewertung + SAN, das
Brett die Pfeile.

- **Nie in der Datenbank:** im Speicher des Raums (`AnalysisRoomHub`: letzter Rahmen, Absender, Zeit) und im Strom
  (`event: lines` ohne Id, nicht im Ring). Wer neu kommt, bekommt den letzten Stand direkt nach dem Vollstand.
- **Ende:** `lines` ohne Linien, Leitungswechsel (`lead`), neue Engine-Stufe (`engine`), oder der Leiter verlässt den
  Raum (letzter Strom) → `event: lines` mit `{ by, stopped: true }`, alle nehmen die Karte weg.
- **Vorrang der Sperre:** eine neue Stufe beendet das Teilen; unter `off`/`eval` sehen Nicht-Leiter geteilte Linien nur,
  wenn der Leiter danach ausdrücklich wieder teilt — Teilen IST die Freigabe durch den Leiter.

### Einstiege

**Seit 1.103.0 an (fast) jedem Brett**, über EINEN Weg: `RoomLauncherService.open(launch)` (`features/analysis/room/`)
öffnet den Dialog „Name des Raums“ (`RoomCreateDialogComponent`, vorbelegt mit dem Vorschlag des Einstiegs, änderbar),
legt den Raum an und führt hinein (Teilen-Dialog mit dem Namen). `RoomLaunch` (`room-launch.ts`) beschreibt, was gerade
zu sehen ist: `pgn` (ganzer Baum samt Varianten) + `ply`/`path` (+ `extraUci`), oder `fen` + `moves`/`sanMoves` + `ply`,
oder ein fertiger Baum (`root`/`current`). Knopf für Brett-Leisten: `app-open-room-button` (`stroked`/`text`/`icon`, nur
angemeldet — Gäste treten per Link bei; einzige Ausnahme: der Kopfknopf des Analysebretts bleibt auch für Gäste).
Namensvorschläge: Partie „Weiß – Schwarz, Datum · Turnier, Runde n“ (`gameRoomTitle`/`pgnRoomTitle`), Puzzle wie der
Kopf des Analysebretts (`puzzleAnalysisTitle`), Buchdiagramm „Buch · Kapitel/Seite · Diagramm“ (`ebookBoardTitle`), Kurs
„Kurs · Kapitel · Stellung“, Live-Brett aus dem PGN (Paarung + Turnier), ClubHub „Gruppe · Datum“ (`?title=`), sonst
„Analyse <Datum>“ (`analysisRoom.defaultTitle`).

| Brett | Einstieg | Stelle |
|---|---|---|
| Partieseite `/games/:id` (+ geteilte Partie) | Rahmenknopf im Kopf (breit) + ⋮ „Gemeinsam analysieren“ | ganze Partie samt Varianten, gezeigter Zug + Live-Variante |
| Analysebrett `/analysis` | Kopfknopf (auch Gäste) | ganzer Baum, aktuelle Stelle |
| Puzzle, Endlos, Buch-/Kurs-Puzzle, Woodpecker (gleicher Löser) | Textknopf in der Statuskarte **nach** dem Lösen bzw. Scheitern (nie währenddessen) | Aufgabenstellung, Lösung als Hauptlinie |
| Favoriten, Gemerkte Stellungen | Symbolknopf je Eintrag | Puzzle-Stellung + Lösung bzw. Stellung |
| Vereinspartie-Zusammenfassung | Symbolknopf in der Blätterleiste des Bretts | ganze Partie, Brettstellung (auch Variante) |
| E-Book-Diagramm | ⋮ des Bretts | Baum ab Stellung (Modus Baum), Buchpartie bis zum Zug (Modus Partie), sonst Diagramm + eigene Züge |
| Kalkulation | Rahmenknopf nach dem Bewerten | Stellung + alle notierten Linien als Baum |
| Trainerstunde | Textknopf je Partie | Analysebaum bzw. Partie |
| Live-Bretter (Turnierseite) | Symbolknopf im Kartenkopf, seit 1.103.0 auch außerhalb des Vollbilds (nicht bei hinzugefügten Brettern mit ✕) | `/analysis/room/new?live=…&ply=…` (Namensfeld dort) |
| ClubHub-Anwesenheit | Abschnitt „Gemeinsam analysieren“ | `/analysis/room/new?title=Gruppe · Datum` |

Bewusst (noch) nicht: Repertoire-Editor (eigener Baum mit
Kursbezug; über „Im Analysebrett öffnen“ erreichbar), KidHub (Kinderseite, keine Räume) und LeagueHub (Partien öffnen die
RookHub-Partieseite, die den Knopf hat).

### Eigene Züge in jedem Modus (1.103.0)

Vorher sperrte die Oberfläche: Zuschauer (ohne Schlüssel) bekamen keine Zugziele, im gemeinsamen Brett durften sie nicht
einmal blättern, und wer folgte, zog in den gemeinsamen Baum und verlor das Folgen. Jetzt:
- **Frei** (mit Schlüssel): der Zug geht wie bisher in den gemeinsamen Baum.
- **Folgen / Gemeinsames Brett** ohne selbst zu leiten: ein eigener Zug oder Klick in den Baum **löst** vom Leiter
  (`state.detached`); eigene Züge sind dann lokal (`state.playLocal`, nicht geteilt). Leiste „Nur bei dir …“ mit
  „Zurück zum Leiter“ bzw. „Zurück zum gemeinsamen Brett“ (`rejoin`: lokale Züge weg, wieder folgen). Wer mit Schlüssel auf
  „Frei“ umstellt, ist nicht mehr gelöst: Züge und Baumaktionen gehen wieder in den gemeinsamen Baum, die schon lokal gezogenen
  Linien bleiben lokal, und solange man auf einer steht, bietet die Leiste den Rückweg an.
- **Ohne Schreibrecht**: Züge immer lokal, Leiste „Nur bei dir — die anderen sehen diesen Zug nicht“.

**Baumaktionen** (Löschen, Hochstufen, Hauptlinie im Zugbaum, `onTreeAction`): auf eigenen Zügen gehen sie nur hier
(`state.removeLocal`/`arrangeLocal`). Umgeordnet werden dabei nur eigene Züge, die gemeinsamen behalten untereinander ihre
Reihenfolge; wird ein eigener Zug gemeinsam, steht er wie beim Server hinter den schon gemeinsamen. Wer gelöst ist oder privat
ausprobiert (`state.apart`), bekommt auf gemeinsamen Zügen statt der Aktion einen Hinweis (`analysisRoom.local.treeLocked`), ebenso,
wenn für „Hauptlinie“ ein gemeinsamer Zug mitrücken müsste. Nach „Zurück …“ (oder auf „Frei“) wirken sie wieder für alle.

Lokale Knoten zeigen weder Formen noch Kommentare (die gehören dem Raum); gemeldet wird als eigene Stelle der nächste
gemeinsame Vorgänger. Zieht jemand denselben Zug gemeinsam, wird der lokale Knoten gemeinsam.

### Reihenfolge der eigenen Operationen

Der Client schickt seine Operationen nacheinander (`AnalysisRoomComponent`, `concatMap`): ein Folgezug geht erst hinaus, wenn
sein Vorgänger beantwortet ist. Scheitert eine, holt er den Vollstand; gelingt auch das nicht, beim nächsten Ereignis des Stroms.
Gemeldete Sprünge (`goto`) gehen immer auf einen gemeinsamen Knoten (sonst auf den letzten gemeinsamen Vorgänger). „Leitung
übernehmen“ nimmt die eigene Stellung mit: die Folgenden springen dorthin. Steht der Übernehmende auf einem lokalen Zug, springen
sie auf den letzten gemeinsamen Zug davor; er selbst bleibt auf seiner Linie, die Leiste „Nur bei dir …“ bietet ihm „Zurück zur
geteilten Stellung“ an (`rejoin`), und von dort gehen seine Züge wieder an alle.

### Privat ausprobieren (1.104.0)

Wer fährt (Leiter im freien Modus, im gemeinsamen Brett jeder Bearbeiter), hat in der Modus-Karte den Schalter
„Privat ausprobieren“ (Kürzel **P**). An: Züge und Blättern bleiben lokal (`state.privateTry`, dieselbe Mechanik wie
`playLocal`/`isLocal`), kein `addMove`/`goto`, keine `cursor`-Stelle; die anderen bleiben an der letzten geteilten
Stellung (`roomPos`), im gemeinsamen Brett folgt man ihr selbst nicht (`follows` = false), Züge der anderen kommen trotzdem
in den Baum. Zeichnen und Kommentieren ruhen; Löschen und Umordnen im Zugbaum gilt nur für die eigenen Züge (siehe oben). Leiste oben in der Seitenspalte mit „Diese Linie teilen“ (auf einer
gemeinsamen Stellung „Von hier weiterführen“) und „Zurück zur geteilten Stellung“ (mit privaten Zügen: Rückfrage).
- **Teilen:** `state.privateLine(node)` liefert die lokalen Züge ab dem geteilten Ausgangsknoten; sie gehen nacheinander
  (`concatMap`) als `addMove`, danach `goto` auf den Endknoten; übrige private Seitenwege fallen weg.
- **Engine teilen** pausiert: beim Einschalten geht `lines` ohne Linien an den Server (Ende), `scheduleLines` schickt nichts,
  solange privat; danach läuft das Teilen von selbst weiter. Die Engine-Sperre schickt ohnehin keine Linien.
- **Hinweis für die anderen:** `cursor` trägt optional `private` (bool, ohne = unverändert); der Hub merkt es je
  Teilnehmer (`Participant.Private`, nur im Speicher) und schickt es im `cursor`-Ereignis (`{ id, path, private }`) und in
  der Anwesenheit (`participants[].private`). Folgende sehen „X probiert gerade privat aus …“, die Liste die Pille „privat“.
  Nach Neuladen gleicht der Browser das Flag über die Anwesenheit wieder an.
- Endet die Fahrt (Leitung abgegeben, Modus gewechselt), endet „privat“; die eigenen Züge bleiben als eigene Erkundung
  (`detached`), auch neue bleiben bis zum „Zurück“ örtlich. Ein Vollstand (Neuverbinden) hängt lokale Teilbäume wieder in den neuen Baum (vorher gingen sie verloren).

- **`/analysis/room/new`** (Route vor `:token`, ohne Guard): seit 1.103.0 erst eine Karte „Name des Raums“ (`?title=`,
  sonst aus dem Live-PGN, sonst „Analyse <Datum>“), dann legt „Raum eröffnen“ den Raum auf RookHubs Domain an und öffnet
  ihn mit dem Teilen-Dialog (Link + QR-Code), ersetzt dabei die Adresse (Zurück legt keinen zweiten Raum an). `?live=roundId.gameId&ply=n`
  holt das PGN der Live-Partie (`/api/live-boards/pgn/…`) und nimmt die Hauptlinie bis Halbzug `n` (ohne = bis zum letzten
  gespielten Zug, Varianten der Übertragung fallen weg); `?fen=` bzw. nichts = leeres Brett. Warum hier und nicht auf der
  Turnierseite selbst: Teilnehmer-Kennung, Token und Bearbeitungsschlüssel liegen im Speicher der Domain — auf der
  Turnierseite angelegt, wäre der Ersteller im Raum ein Fremder und nicht Leiter.
- **Live-Bretter** (Turnierseite, alle drei Seiten über `app-live-board-card`): Symbolknopf „Gemeinsam analysieren“
  (`groups`, nur angemeldet) im Kartenkopf (seit 1.103.0 auch in der kleinen Karte, außer bei hinzugefügten Brettern mit ✕ — dort fehlt der Platz; vorher nur im Vollbild) →
  `/analysis/room/new?live=…&ply=<gezeigter Zug>` (neuer Tab bzw. in der App dasselbe Fenster, wie das Mikroskop).
- **ClubHub** (Anwesenheit einer Gruppe): Abschnitt „Gemeinsam analysieren“ → RookHub `/analysis/room/new` in neuem Tab
  über den Einmal-Code (Trainer ist angemeldet = Besitzer: darf Engine sperren, Leitung übernehmen). Siehe `clubhub.md`.

### Speichern als Analyse, `/analysis`

- Der Analyse-Verlauf hat ein Feld für die Ausgangsstellung bekommen: `AnalysisTreeDto.c` (≤ 4.000 Zeichen). „Als Analyse
  speichern“ schreibt dorthin Kommentare und Formen der Ausgangsstellung (vorher gingen sie verloren); ein Raum aus einem
  solchen Baum macht daraus wieder einen Kommentar des Erstellers.
- `/analysis` zeichnet `[%cal]`/`[%csl]` aus dem Kommentar des aktuellen Zugs (gespeicherte Analyse, Raum, geladenes PGN)
  als Pfeile/Kreise unter den Engine-Pfeilen (`parseCalCsl`). Der PGN-Leser des Analysebretts behält sie im Kommentar.

## Modi (Entscheidung 2026-12-01)

- **Frei** (Vorgabe neuer Räume): jeder bewegt sich selbst im gemeinsamen Baum. Baum, Löschen, Hauptvariante sind für
  alle gleich, die angezeigte Stellung gehört jedem selbst. Der Browser meldet seine Stelle gedrosselt (`cursor`, ≤ 1 je
  1,5 s); im Teilnehmerfeld „Zu X springen“.
- **Folgen** — Schalter **je Teilnehmer** (nur im freien Modus): die eigene Stellung folgt der Raumstellung = der des
  Leiters. Wer selbst blättert, hört damit auf zu folgen.
- **Gemeinsames Brett** — **Raumeinstellung** (Leiter oder Besitzer stellt um): jeder Bearbeiter zieht und blättert für
  alle (`goto`, gesammelt 250 ms), alle springen mit; letzter gewinnt (Reihenfolge am Server). Solange eigene Züge/Sprünge
  unbestätigt sind, ignoriert der Browser eingehende Stellungen (kein Flackern), danach gilt der Stand des Servers.
  „X hat gezogen“ steht dezent im Kopf der Karte. Zuschauer ohne Schlüssel fahren nie. Ein Leiter ist hier nicht nötig.

Warum Raum- bzw. Teilnehmereinstellung: „Gemeinsames Brett“ ändert, was ALLE Bretter tun (wer fährt, wohin springen alle)
— das kann nur eine Einstellung des Raums sein, sonst führen zwei Teilnehmer in verschiedenen Modi aneinander vorbei.
„Frei“ vs. „Folgen“ betrifft dagegen nur das eigene Brett und stört niemanden: das wählt jeder für sich.

## SSE-Format

`retry: 3000`, dann `snapshot` (Id = Version: `{ v, startFen, tree, mode, engine, leader, pos, lastMoveBy, notes }`, danach ggf.
der letzte `lines`-Rahmen) — oder, beim
Wiederverbinden mit `Last-Event-ID` (EventSource von selbst) bzw. `?since=` (eigener Neuversuch nach Aufgabe), nur die
fehlenden `op`-Ereignisse, solange der Raum sie im Ring hat (256 je Raum, im Speicher; sonst Vollstand). Danach je
Änderung `op` (Id = Version, `{ v, kind, path, uci, mode, engine, leader, pos, by, byId, clientOpId, lastMoveBy }`), `presence`
(`{ participants: [{ id, name, user, cursor }], leader }`, bei jedem Kommen und Gehen), `cursor` (`{ id, path }`) und
`lines` (ohne Id: `{ by, name, path, depth, lines }` bzw. `{ by, stopped: true }`, Phase 3). Alle
20 s `: ping`. Ein Strom, der 512 Ereignisse zurückliegt, wird getrennt (verbindet mit Last-Event-ID neu).

nginx: eigene `location ^~ /api/analysis-rooms` (ungepuffert, 3600 s, `X-Accel-Buffering` durch — wie Live-Bretter).

## Ablauf im Server (`Services/Engines/AnalysisRooms/`)

- `AnalysisRoomService` (scoped): anlegen, lesen, Operationen. Jede Operation und jeder Beitritt läuft durch die
  **Schleuse** des Raums (`AnalysisRoomHub`, ein `SemaphoreSlim` je Raum): lesen, prüfen, speichern, Version + 1, ins
  Ring, an alle Ströme. Beitritt unter derselben Schleuse → kein Ereignis geht zwischen Vollstand und Abo verloren.
- `AnalysisRoomHub` (Singleton, im Speicher — die API läuft als EINE Instanz): je Raum Schleuse, Ströme, Ring,
  Anwesende. Ein Raum lebt dort nur, solange ihn jemand benutzt (Zählung).
- `RoomTree` / `RoomChess`: Baum in der flachen Form des Analyse-Verlaufs (`AnalysisTreeDto`: trägt Stern, Symbol,
  Bewertung, Kommentar schon mit), Legalität, Stellung zu einem Weg. Geprüft wird jeder Zug einmal, beim Aufnehmen
  (`RoomChess.Play`, Gera.Chess); für den schon vorhandenen Weg davor versetzt `RoomChess.FenAt` nur die Figuren (600 Halbzüge:
  0,2 ms statt rund 120 ms).

## Datenmodell

Tabelle `AnalysisRooms` (`docs/datenbank-schema.md`), Anmerkungen in `NotesJson` (Migration `AddAnalysisRoomNotes`,
idempotent). Wer im Raum ist, steht NICHT in der Datenbank. Raumname `Title` und Tabelle `AnalysisRoomMembers` (wer mit
Konto beigetreten ist) seit 1.103.0 (Migration `AddAnalysisRoomTitleAndMembers`, idempotent).

**Größe und Zahl** (`AnalysisRoomLimits`): Gezählt werden die Bytes von `TreeJson` + `NotesJson` (UTF-8), mitgeführt in der
Spalte `SizeBytes` bei jedem Speichern (Migration `StorageLimits`; Räume von davor trägt der Aufräumlauf nach).

| Grenze | Gast-Raum | Raum mit Konto (auch Gastprofil) | Antwort |
|---|---|---|---|
| je Raum | 512 KB | 2 MB | 413 `room_too_large` |
| neue Räume in 24 h | 100 je Anschluss (IPv6: /64) | 300 je Konto | 429 `room_daily_limit` |
| Zuwachs in 24 h | 50 MB je Anschluss über alle Gast-Räume, alte wie neue (`AnalysisRoomGuard`) | — | 429 `room_daily_growth`, beim Anlegen `room_daily_limit` |
| Räume insgesamt | 50 000 (Aufräumlauf) | 300 je Konto | 409 `room_account_full` |
| Bytes insgesamt | 1 GB für alle Gast-Räume (`Retention:AnalysisRoomGuestMegabytes`) | 100 MB je Konto | 409 `room_storage_full` bzw. `room_account_full` |

Zum Vergleich: ein voller Baum (3000 Züge) sind rund 90 KB, mehrere hundert Kommentare rund 200 KB. 72 KB je Raum sind den
Beteiligten vorbehalten (Farbe und Token-Hash je Kennung, siehe „Plätze“) — beitreten geht auch in einem Raum, den Züge und Kommentare
ausfüllen. Abgelehnt wird nur, was den Raum wachsen lässt: ältere, größere Räume bleiben lesbar, löschen und blättern geht
weiter. Der Gesamtstand wird beim Wachsen nur alle 32 KB geprüft. Der Aufräumlauf räumt ab neun Zehnteln des Platzes auf drei
Viertel; ein Anschluss allein füllt den Platz mit 50 MB am Tag dazwischen nicht. Zuerst gehen die großen Räume (ab 64 KB),
darin die am längsten unbenutzten. Rumpf der Anfrage: Anlegen 1 MB (wie nginx), Operation
64 KB; beim Anlegen werden höchstens die ersten 3000 Einträge des Baums angesehen.

**Speicherdauer (1.103.0):** Räume **mit Besitzer-Konto bleiben** (Baum, Kommentare, Formen, NAGs, Name) — bis der
Besitzer sie löscht oder sein Konto gelöscht wird. Nur **Gast-Räume** (ohne Konto angelegt) verfallen nach 7 Tagen ohne
Aktivität (Operation oder Beitritt, höchstens stündlich nachgeführt) — danach 404, der tägliche Aufräumlauf löscht
(`Retention:AnalysisRoomDays` 7, `Retention:AnalysisRoomCap` 50 000, `Retention:AnalysisRoomGuestMegabytes` 1024, alle nur für Gast-Räume). Kontolöschung räumt die
Räume und Mitgliedschaften des Kontos (`AnalysisDataEraser`), offene Ströme der gelöschten Räume enden mit `gone`.

### Kontolöschung in fremden Räumen (`AnalysisRoomErasure`)

Was jemand in einem fremden Raum geschrieben hat, bleibt; wer es war, geht mit dem Konto:

- **Sicher zugeordnet:** jeder Kommentar mit der Kontonummer (`uid`) verliert Nummer und Name (`name` leer).
- **Ohne Nummer** (als Gast geschrieben): der Name geht nur, wenn der Kommentar von derselben Teilnehmer-Kennung stammt wie
  ein sicher zugeordneter dieses Raums **und** denselben Namen trägt. Sonst bliebe offen, ob er jemand anderem gehört.
- **`LastMoveBy`** trägt nie eine Kontonummer. Es wird geleert, sobald es den Nutzernamen oder einen Namen trägt, unter dem das
  Konto in diesem Raum kommentiert hat. Trifft das einen Namensvetter, fehlt nur eine Angabe, die der nächste Zug ersetzt.
- Text, Züge, Zeichnungen, Farbe und Zufallskennung bleiben; `LastActivityAt` ändert sich nicht. Übernommene Gastkonten
  (`GuestMergedIntoUserId`) werden mit dem Konto bereinigt; die Übernahme selbst fasst keinen Raum an.

**Gleichzeitiges Schreiben:** eine Raum-Operation liest den ganzen Stand, ändert ihn und schreibt ihn zurück. Die Löschung
belegt deshalb VOR ihrer Transaktion die Schleusen aller Räume, in denen das Konto vorkommt (`HoldAsync`, feste Reihenfolge),
bereinigt sie in der Transaktion (`Version` + 1) und bringt nach dem Commit den Speicher nach (`FinishAsync` →
`AnalysisRoomHub.Forget`): Ereignispuffer leer, neuer `snapshot` und `presence` an alle Ströme, geteilte Linien des Kontos
beendet. Der Speicher ALLER offenen Räume ist dabei bereinigt, bevor wieder aus der Datenbank gelesen wird; lässt sich ein
Stand nicht lesen, enden die Ströme dieses Raums, und die Browser holen ihn beim Wiederverbinden. Meldet sich der noch offene Browser unter seinem alten Namen, zeigt der Server ihn nicht mehr. Danach folgt ein
zweiter Durchgang für Räume, die währenddessen dazukamen. Scheitert die Löschung, bleibt alles, wie es war.

**Anzeige:** ein leerer Name erscheint als „Gelöschtes Konto“ (`analysisRoom.deletedAccount`) — in der Anmerkungskarte, im
Zugbaum, im PGN und in der Teilnehmerliste. Solche Kommentare ändern oder löschen nur noch Leiter und Besitzer-Konto.

**Prüfen, ob von früher gelöschten Konten etwas steht** (nur Lesen; `LastMoveBy` ist nach der Anonymisierung keinem Konto mehr
zuzuordnen):

```sql
SELECT r.Id, r.Token, u.Id AS UserId, u.DeletedAt
FROM AnalysisRooms r JOIN AppUsers u ON u.DeletedAt IS NOT NULL
WHERE r.NotesJson LIKE CONCAT('%"uid":', u.Id, ',%');
```

**Seite „Meine Analyseräume“** (`/analysis/rooms`, `MyRoomsPageComponent`, Guard: Konto; im Menü unter „Analyse“ und
auf der Raumseite oben): je Raum Mini-Brett der gemeinsamen Stellung, Name, angelegt/zuletzt aktiv, Teilnehmer/online,
Züge; Öffnen, ⋮ Teilen (Schlüssel nur, wenn dieser Browser ihn kennt), PGN (Baum + Kommentare, ohne Formen),
Umbenennen/Löschen (Besitzer) bzw. „Aus meiner Liste nehmen“ (Mitglied). Der Besitzer benennt auch im Raum um (Stift
neben dem Namen).

Später ohne Umbau: Chat (eigenes Ereignis) — der User will ihn vorerst nicht (2026-12-01).

## Oberfläche (`features/analysis/room/`, Route `/analysis/room/:token`, ohne Guard)

- Analysebrett: Kopfknopf „Gemeinsam analysieren“ legt den Raum mit Ausgangsstellung, ganzem Baum und aktueller Stelle
  an und zeigt den Dialog mit Link (Mitmachen/Nur zusehen), QR-Code und Kopieren; „Raum öffnen“ führt hinein.
- Raumseite: Brett (`app-analysis-board`), Zugbaum (`app-analysis-move-tree`, ohne Sterne), Engine-Karte
  (`app-analysis-engine-card`, nur Stockfish im Browser), Raumleiste (`app-room-bar`: Personen, Regeln, Link, Beenden), Modus-Karte (Frei/Folgen,
  Leitung, „Brett übernehmen“), Anwesende („Zu X springen“), PGN herunterladen / In Meine Partien
  (`app-analysis-game-actions`), „Als Analyse speichern“ (Konto, legt einen Eintrag im Analyse-Verlauf an).
- Zustand rein in `AnalysisRoomState` (Version, Lücken, Folgen-Regel, offene eigene Operationen), Strom in
  `AnalysisRoomService` (EventSource über `core/event-source.ts`, in Specs `testing/fake-event-source.ts`).
- **„Bewertung zeigen“** (`app-eval-peek`; auch auf `/analysis`, dort nur bei ausgeschalteter Engine oder „Ohne Engine“ und nicht im
  Maia-Sparring): nur Zahl/Matt-in-n + Balken der
  aktuellen Stellung, eigene Engine-Instanz mit fester Tiefe 14 (spätestens nach 6 s), gilt nur für diese Stellung, wird
  nie geteilt.

## Tests

Backend `tests/RookHub.Api.Tests/Engines/AnalysisRooms/` (Baum, Rechte, Legalität, Versionen, Modi, Nachschub, Ablauf;
Phase 2 `AnalysisRoomNotesTests`, Phase 3 `AnalysisRoomPhase3Tests` — Token, Nachweis, Stufen, Übernehmen unter Sperre,
geteilte Linien, Drosselung, Ausgangsstellung), Integration `AnalysisRoomApiTests` (MariaDB, echter Strom, NotesJson,
EngineMode, `lines` im Strom), Regeln `AnalysisRoomRulesTests`, Frontend-Specs
unter `features/analysis/room/` (auch `room-notes-card`), `analysis-move-tree`/`analysis-board`/`analysis-game-pgn`-Specs
und `eval-peek.component.spec.ts`, Playwright `e2e/analysis-room.spec.ts` (zwei Browser: Zug, Pfeil, Kommentar, Marke; Phase 3: A sperrt → B ohne Engine,
A teilt → B sieht „Engine of Anna“; `/analysis/room/new` mit Teilen-Dialog). Neu im Frontend: `room-engine-card`,
`room-start-page`, Specs dazu; Turnierseite `live-board-card.component.spec.ts`, ClubHub `attendance-page.component.spec.ts`.
Der isolierte E2E-Stack (`compose.e2e.yml`) braucht auf dem Entwicklungsrechner ein festes Subnetz (Vorgabe
172.16.118.0/24; ist es belegt, `E2E_SUBNET=172.16.119.0/24 bash scripts/e2e.sh`).
