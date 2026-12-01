# Gemeinsam analysieren — Analyseräume (1.079.0, Phase 1)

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

Jede Operation trägt `participantId` und optional `clientOpId` (kommt im Ereignis zurück — der Browser erkennt daran
seine eigene Bestätigung).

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

Tabelle `AnalysisRooms` (`docs/datenbank-schema.md`). Wer im Raum ist, steht NICHT in der Datenbank. Ablauf: 7 Tage ohne
Aktivität (Operation oder Beitritt, höchstens stündlich nachgeführt) — danach 404, der tägliche Aufräumlauf löscht
(`Retention:AnalysisRoomDays` 7, `Retention:AnalysisRoomCap` 50 000). Kontolöschung räumt die Räume des Kontos.

Später ohne Umbau: Kommentare/Symbole (Felder im Baum vorhanden), Markierungen/Pfeile anderer (weitere `op`-Arten +
Felder im Teilnehmer), Chat (eigenes Ereignis), Engine-Linien teilen (Ereignis ohne Version).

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

Backend `tests/RookHub.Api.Tests/Engines/AnalysisRooms/` (Baum, Rechte, Legalität, Versionen, Modi, Nachschub, Ablauf),
Integration `AnalysisRoomApiTests` (MariaDB, echter Strom), Frontend-Specs unter `features/analysis/room/` und
`eval-peek.component.spec.ts`, Playwright `e2e/analysis-room.spec.ts` (zwei Browser).
