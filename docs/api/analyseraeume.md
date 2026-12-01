# Gemeinsam analysieren — Analyseräume (1.079.0 Phase 1, 1.084.0 Phase 2)

Mehrere Personen analysieren über einen Link zusammen eine Stellung: ein gemeinsamer Zugbaum, jeder mit eigenem Brett und
eigener Engine. Auch ohne Konto (Gäste geben nur einen Namen ein). Muster wie die geteilten Live-Ansichten
(`live-bretter.md`, „Geteilte, lebende Ansicht“): Token + Bearbeitungsschlüssel, Server-Sent Events, kein SignalR.

## Endpunkte (`AnalysisRoomsController`, Route `api/analysis-rooms`, alle `[AllowAnonymous]`)

| Methode | Pfad | Zweck | Rate-Limit |
|---|---|---|---|
| POST | `/api/analysis-rooms` | Raum anlegen: `{ startFen?, tree?, current?, participantId, name? }`. Antwort = Raum + **einmalig** `editKey`. Jeder Zug des Baums wird geprüft (illegale fallen samt Teilbaum weg), höchstens 3000 Züge / 600 Halbzüge tief. 400 `room_invalid_fen` / `room_bad_request` | `analysis-room-create` (30/min je Konto bzw. Adresse) |
| GET | `/api/analysis-rooms/{token}` | Stand lesen: `{ token, startFen, tree, version, mode, leader, pos, lastMoveBy, canEdit, isOwner }`. `canEdit` = Konto des Erstellers ODER richtiger Schlüssel im Header `X-Analysis-Room-Key`. 404 `room_not_found` (auch abgelaufen) | `directory-read` |
| POST | `/api/analysis-rooms/{token}/ops` | Eine Operation (siehe unten). Antwort = das `op`-Ereignis (wie im Strom). 403 `room_forbidden`, 409 `room_not_leader`, 422 `room_illegal_move`, 404 `room_node_not_found`, 413 `room_too_large`; `cursor` → 204 | `analysis-room-op` (1200/min **je Adresse**, aus dem globalen Topf genommen — Vereins-WLAN) |
| GET | `/api/analysis-rooms/{token}/stream?pid=&name=&since=` | SSE-Strom. `pid` = Teilnehmer-Kennung des Browsers, `name` = Gastname (angemeldet zählt der Kontoname). 429 `room_too_many_streams` (Adresse oder Raum voll) | `directory-read`; Ströme je Adresse: eigener Topf `AnalysisRoomStreamLimiter`, Vorgabe 40 (`AnalysisRooms:MaxStreamsPerIp`), gesamt 2000 (`AnalysisRooms:MaxStreams`); je Raum 60 |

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
| `lead` | — | „Brett übernehmen“: dieser Teilnehmer wird Leiter |
| `cursor` | `path` | eigene Stelle im freien Modus (nur im Speicher, ohne Version, kein Recht nötig; nur wer gerade im Strom ist) |
| `glyph` | `path`, `glyph` | Zug-Symbol `!` `?` `!!` `??` `!?` `?!` setzen, leer = löschen (Phase 2; nicht an der Ausgangsstellung). Steht im Baum (`g`) |
| `comment` | `path`, `text` | Kommentar anlegen (auch an der Ausgangsstellung). Ereignis trägt `comment` `{ id, path, text, by, name, at, edited }` |
| `editComment` / `deleteComment` | `commentId` (+ `text`) | nur Autor (Konto: dasselbe Konto, sonst dieselbe Teilnehmer-Kennung), Leiter oder Besitzer-Konto — sonst 403 `room_not_author`; unbekannt 404 `room_comment_not_found` |
| `shapes` | `path`, `shapes: [{ o, d? }]` | die EIGENEN Pfeile (`o`→`d`)/Kreise (`o`) an diesem Knoten ersetzen, leer = eigene löschen. Ereignis trägt `shapes` + `color` |
| `clearShapes` | `path` | alle Formen an diesem Knoten löschen — nur Leiter oder Besitzer (sonst 409 `room_not_leader`) |

Alle Operationen außer `cursor` brauchen das Bearbeitungsrecht (Zuschauer zeichnen und kommentieren nicht) und zielen nur
auf bestehende Knoten (sonst 404 `room_node_not_found`).

Jede Operation trägt `participantId` und optional `clientOpId` (kommt im Ereignis zurück — der Browser erkennt daran
seine eigene Bestätigung).

## Anmerkungen (Phase 2, 1.084.0)

- **Farben:** jeder Teilnehmer bekommt beim ersten Beitritt (bzw. der Ersteller beim Anlegen) eine feste Farbe — Index
  0–7 in die Palette des Browsers (`ROOM_PALETTE`), der Reihe nach die am seltensten vergebene. Steht dauerhaft im Raum
  (`colors`, höchstens 500 Kennungen), in `presence` (`color` je Teilnehmer) und in `shapes`-Ereignissen.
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
- **Grenzen:** Kommentar ≤ 500 Zeichen (400 `room_comment_too_long`), Zeilenumbrüche/Steuerzeichen werden zu Leerzeichen
  bzw. entfernt; ≤ 50 Kommentare je Knoten, ≤ 2000 je Raum, ≤ 32 Formen je Teilnehmer und Knoten, ≤ 3000 Formsätze je
  Raum (413 `room_too_large`); Felder nur `a1`–`h8`.
- **Export:** PGN herunterladen / In Meine Partien: Kommentare als `{Anna: … | Ben: …}`, Symbole als NAG (`$1` …), Formen
  als `[%csl …]`/`[%cal …]` im Kommentar (PGN kennt nur G/R/Y/B — jede Teilnehmerfarbe nimmt die nächste,
  `ROOM_PGN_COLORS`); Kommentar/Formen der Ausgangsstellung vor dem ersten Zug. „Als Analyse speichern“: dasselbe im
  Kommentarfeld `c` des Verlaufs (`[%cal]` vorn, ≤ 500 Zeichen); Kommentar/Formen der Ausgangsstellung gehen dort verloren
  (der Verlauf hat kein Feld dafür). Der Zugbaum blendet `[%…]` in Kommentaren aus.
- **Rechte im Detail:** Teilnehmer-Kennungen sind für alle im Raum sichtbar — wer den Bearbeitungslink hat, könnte sich
  als ein anderer Gast ausgeben. Kommentare mit Konto gehören darum dem Konto, nicht der Kennung.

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

`retry: 3000`, dann `snapshot` (Id = Version: `{ v, startFen, tree, mode, leader, pos, lastMoveBy }`) — oder, beim
Wiederverbinden mit `Last-Event-ID` (EventSource von selbst) bzw. `?since=` (eigener Neuversuch nach Aufgabe), nur die
fehlenden `op`-Ereignisse, solange der Raum sie im Ring hat (256 je Raum, im Speicher; sonst Vollstand). Danach je
Änderung `op` (Id = Version, `{ v, kind, path, uci, mode, leader, pos, by, byId, clientOpId, lastMoveBy }`), `presence`
(`{ participants: [{ id, name, user, cursor }], leader }`, bei jedem Kommen und Gehen) und `cursor` (`{ id, path }`). Alle
20 s `: ping`. Ein Strom, der 512 Ereignisse zurückliegt, wird getrennt (verbindet mit Last-Event-ID neu).

nginx: eigene `location ^~ /api/analysis-rooms` (ungepuffert, 3600 s, `X-Accel-Buffering` durch — wie Live-Bretter).

## Ablauf im Server (`Services/Engines/AnalysisRooms/`)

- `AnalysisRoomService` (scoped): anlegen, lesen, Operationen. Jede Operation und jeder Beitritt läuft durch die
  **Schleuse** des Raums (`AnalysisRoomHub`, ein `SemaphoreSlim` je Raum): lesen, prüfen, speichern, Version + 1, ins
  Ring, an alle Ströme. Beitritt unter derselben Schleuse → kein Ereignis geht zwischen Vollstand und Abo verloren.
- `AnalysisRoomHub` (Singleton, im Speicher — die API läuft als EINE Instanz): je Raum Schleuse, Ströme, Ring, Anwesende,
  Stellungs-Zwischenspeicher. Ein Raum lebt dort nur, solange ihn jemand benutzt (Zählung).
- `RoomTree` / `RoomChess`: Baum in der flachen Form des Analyse-Verlaufs (`AnalysisTreeDto`: trägt Stern, Symbol,
  Bewertung, Kommentar schon mit), Legalität, Stellung zu einem Weg.

## Datenmodell

Tabelle `AnalysisRooms` (`docs/datenbank-schema.md`), Anmerkungen in `NotesJson` (Migration `AddAnalysisRoomNotes`,
idempotent). Wer im Raum ist, steht NICHT in der Datenbank. Ablauf: 7 Tage ohne
Aktivität (Operation oder Beitritt, höchstens stündlich nachgeführt) — danach 404, der tägliche Aufräumlauf löscht
(`Retention:AnalysisRoomDays` 7, `Retention:AnalysisRoomCap` 50 000). Kontolöschung räumt die Räume des Kontos.

Später ohne Umbau (Phase 3): Chat (eigenes Ereignis), Engine-Linien teilen (Ereignis ohne Version).

## Oberfläche (`features/analysis/room/`, Route `/analysis/room/:token`, ohne Guard)

- Analysebrett: Kopfknopf „Gemeinsam analysieren“ legt den Raum mit Ausgangsstellung, ganzem Baum und aktueller Stelle
  an und zeigt den Dialog mit Link (Mitmachen/Nur zusehen), QR-Code und Kopieren; „Raum öffnen“ führt hinein.
- Raumseite: Brett (`app-analysis-board`), Zugbaum (`app-analysis-move-tree`, ohne Sterne), Engine-Karte
  (`app-analysis-engine-card`, nur Stockfish im Browser), Modus-Karte (Frei/Folgen, Leitung, „Brett übernehmen“, Schalter
  „Gemeinsames Brett für alle“), Anwesende („Zu X springen“), PGN herunterladen / In Meine Partien
  (`app-analysis-game-actions`), „Als Analyse speichern“ (Konto, legt einen Eintrag im Analyse-Verlauf an).
- Zustand rein in `AnalysisRoomState` (Version, Lücken, Folgen-Regel, offene eigene Operationen), Strom in
  `AnalysisRoomService` (EventSource über `core/event-source.ts`, in Specs `testing/fake-event-source.ts`).
- **„Bewertung zeigen“** (`app-eval-peek`, auch auf `/analysis`, außer im Maia-Sparring): nur Zahl/Matt-in-n + Balken der
  aktuellen Stellung, eigene Engine-Instanz mit fester Tiefe 14 (spätestens nach 6 s), gilt nur für diese Stellung, wird
  nie geteilt.

## Tests

Backend `tests/RookHub.Api.Tests/Engines/AnalysisRooms/` (Baum, Rechte, Legalität, Versionen, Modi, Nachschub, Ablauf;
Phase 2 `AnalysisRoomNotesTests`), Integration `AnalysisRoomApiTests` (MariaDB, echter Strom, NotesJson), Frontend-Specs
unter `features/analysis/room/` (auch `room-notes-card`), `analysis-move-tree`/`analysis-board`/`analysis-game-pgn`-Specs
und `eval-peek.component.spec.ts`, Playwright `e2e/analysis-room.spec.ts` (zwei Browser: Zug, Pfeil, Kommentar, Marke).
Der isolierte E2E-Stack (`compose.e2e.yml`) braucht auf dem Entwicklungsrechner ein festes Subnetz (172.16.118.0/24).
