# Aufgabenblätter (auth) — Stellungen sammeln, ordnen, drucken

> Ausgelagert aus `CLAUDE.md` am 2026-10-11 (Abschnitt „REST API → Aufgabenblätter (auth) — Stellungen sammeln, ordnen, drucken“). Neue Doku zu diesem Bereich gehört HIERHER, nicht in die CLAUDE.md.


Ein **Aufgabenblatt** ist eine benannte, sortierte Sammlung von Stellungen, die man ausdruckt (6/4/2
Diagramme je A4-Seite, Platz für die Lösung). Jeder Nutzer hat genau EIN Blatt mit `IsClipboard` — die
**Zwischenablage**: dort landet standardmäßig alles, was man „an ein Aufgabenblatt schickt" (ganzer Kurs,
Kapitel, markierte Linien, auf der Kursseite angekreuzte Linien, eine einzelne Stellung aus dem Durchsehen, das zuletzt gelöste Puzzle). Aus der
Ablage wird per Namen ein festes Blatt — die Stellungen WANDERN mit, die Ablage ist danach wieder leer.

Die Stellung wird beim Senden **ausgeschrieben** (FEN + Ausrichtung), nicht verlinkt: ein Neuimport des
Kurses ändert ein fertiges Blatt nicht mehr. `Source`/`SourceId`/`BookId` sind reiner Herkunftsvermerk
(kein FK). Gerechnet wird die AUFGABEN-Stellung im Frontend (`features/worksheets/worksheet-items.util.ts`
über `buildFlashcard`/`taskItemFromPuzzle`) — dieselbe Rechnung wie bei den Karteikarten, damit Blatt und
Karte nie auseinanderlaufen. Gedruckt wird ohne Lösung und ohne Linientitel (der verriete die Aufgabe);
Überschrift und Begleittext schreibt der Ersteller je Aufgabe selbst dazu.

| Methode | Endpoint | Zweck |
|---------|----------|-------|
| GET | `/api/worksheets` | Übersicht: Zwischenablage zuerst, dann die benannten Blätter (zuletzt geändert zuerst), je mit `itemCount` |
| GET | `/api/worksheets/clipboard` | Zwischenablage samt Stellungen (wird beim ersten Zugriff angelegt) |
| GET | `/api/worksheets/{id:int}` | Ein Blatt samt Stellungen (fremdes Blatt → 404) |
| POST | `/api/worksheets` | Leeres benanntes Blatt `{ name, perPage? }` |
| POST | `/api/worksheets/clipboard/save` | Ablage unter Namen sichern `{ name, perPage? }` — Stellungen wandern mit, Ablage bleibt leer zurück; leere Ablage → 400 |
| PUT | `/api/worksheets/{id:int}` | Umbenennen / Dichte / **Themen** `{ name?, perPage?, themes? }` (die Zwischenablage behält ihren leeren Namen; `themes: null` lässt sie unberührt, `[]` löscht sie — max. 12 à 40 Zeichen, dedupliziert ohne Rücksicht auf Groß-/Kleinschreibung) |
| DELETE | `/api/worksheets/{id:int}` | Blatt löschen; die **Zwischenablage wird nur geleert** |
| DELETE | `/api/worksheets/{id:int}/items` | Alle Stellungen entfernen, Blatt bleibt |
| POST | `/api/worksheets/items` | „An Aufgabenblatt senden" `{ worksheetId?, items[] }` — `worksheetId` leer/0 = Zwischenablage. Antwort `{ worksheetId, name, isClipboard, added, skipped, total, full }`. Schon vorhandene Stellungen (gleiche FEN + Ausrichtung) werden übersprungen, unbrauchbare FENs ebenso; Deckel `WorksheetService.MaxItemsPerSheet` = 240 → `full` |
| PUT | `/api/worksheets/{id:int}/items/{itemId:int}` | Überschrift/Begleittext/Ausrichtung `{ heading?, text?, orientation? }` (nur gesetzte Felder wirken) |
| DELETE | `/api/worksheets/{id:int}/items/{itemId:int}` | Eine Aufgabe vom Blatt nehmen |
| PUT | `/api/worksheets/{id:int}/order` | Reihenfolge `{ itemIds[] }` — unbekannte IDs werden ignoriert, nicht genannte Aufgaben hängen sich hinten an (eine halbe Liste vom Client darf keine Stellung verschwinden lassen) |
| POST | `/api/worksheets/{id:int}/share` | Öffentlichen Link einschalten (**idempotent** — ein vorhandenes Token bleibt, sonst wären gedruckte QR-Codes tot) → `{ shareToken }`. Die Zwischenablage lässt sich NICHT teilen (404): ihr Inhalt wechselt ständig |
| DELETE | `/api/worksheets/{id:int}/share` | Link abschalten = Widerruf; ein erneutes Teilen erzeugt ein **neues** Token, gedruckte QR-Codes laufen danach ins Leere |
| GET | `/api/worksheets/{id:int}/collaborators` | Mitbearbeiter (1.144.0) `[{ userId, username, displayName, sharedAt }]` — sichtbar für Besitzer UND Mitbearbeiter, sonst 404 |
| POST | `/api/worksheets/{id:int}/collaborators` | Mitbearbeiter hinzufügen `{ userIds[] }` (≤ 50) — **nur Besitzer** (Mitbearbeiter → 403), **beliebige Nutzer** (nicht nur Freunde), Zwischenablage → 400, höchstens `MaxCollaborators` = 50 je Blatt. Antwort `{ shared, skipped[{ userId, reason }] }` mit `self`/`not_found`/`duplicate`; jeder neue bekommt eine Glocke `worksheet_shared` |
| DELETE | `/api/worksheets/{id:int}/collaborators/me` | Blatt verlassen (der angemeldete Mitbearbeiter) |
| DELETE | `/api/worksheets/{id:int}/collaborators/{userId:int}` | Mitbearbeiter entfernen — Besitzer jeden, Mitbearbeiter nur sich selbst (sonst 403); idempotent |
| GET | `/api/worksheets/shared/{token}` | **`[AllowAnonymous]`** — das geteilte Blatt hinter dem Link: Name + Aufgaben (FEN, Ausrichtung, Überschrift, Begleittext, **Lösung**), keine Besitzer-Daten |

**Themen**: ein Blatt trägt bis zu 12 frei wählbare Themen (`Worksheet.Themes`, CSV) — wonach man ein
altes Blatt wiederfindet. Vorgeschlagen werden sie aus den AUFGABEN: beim Senden wandern die Themen des
Quell-Puzzles als `WorksheetItem.SourceThemes` mit (aus `BookPuzzles.Tags` bzw. `Puzzles.Themes`, roh wie
überall in der App — für diese Keys gibt es keine Übersetzung), der Editor zählt sie und bietet die
häufigsten zum Anklicken an; eigene Wörter („U12 Mittwoch") sind erlaubt. Die Themen wirken NUR in der
Übersicht (Anzeige + Filterzeile) — nicht im Druck und nicht hinter dem geteilten Link. Einzelne Aufgaben
tragen bewusst KEINE eigenen Tags (Überschrift + Begleittext reichen je Stellung).

**Teilen + durchspielen**: ein Blatt kann einen öffentlichen Link bekommen (`/w/{token}`, ohne Anmeldung
— wie `/g/` und `/l/`), der auf dem Ausdruck in der **Fußzeile jeder Seite als QR-Code** steht (ein
einzelnes Blatt auf dem Tisch soll allein funktionieren). Hinter dem Link wird das Blatt GELÖST: dafür
wandert beim Senden die Lösung der Quelllinie als `WorksheetItem.SolutionMoves` (UCI ab der
Aufgabenstellung, Gegnerzüge eingeschlossen) mit; auf dem Papier steht sie nie. Aufgaben ohne Lösung
(FEN von Hand, Stellung aus einer Kommentar-Variante) bleiben dort ein **Rechenbrett** — Züge frei,
nichts wird bewertet. Die Prüf-Logik steht als eigene Klasse `WorksheetTask` in
`worksheet-solve.component.ts` (ohne Angular/HTTP, damit die Regel einzeln testbar bleibt). **Achtung**:
wer den Link hat, sieht damit auch die Lösungen des Kurses — das ist die bewusste Entscheidung des
Teilenden, und Abschalten ist der Widerruf.

**Mitbearbeiter** (1.144.0, Tabelle `WorksheetCollaborators`, Spalte `Worksheets.Version`): der Besitzer teilt ein
benanntes Blatt mit beliebigen RookHub-Nutzern (Dialog „Mitbearbeiter“ in der Bearbeitung: Freunde ankreuzen oder über
`/api/friends/search` alle Konten suchen). Mitbearbeiter dürfen alles, was das Blatt formt — lesen, Stellungen
hinzufügen (auch über „An Aufgabenblatt senden“; das Blatt steht in ihrer Zielliste), ordnen, entfernen, leeren,
Texte/Name/Themen/Dichte/Brett-Thema ändern, drucken — `WorksheetService.Accessible(userId)` = Besitzer ODER Zeile in
`WorksheetCollaborators`. **Nur der Besitzer**: Blatt löschen, öffentlichen Link schalten, Mitbearbeiter verwalten
(alles 403 für Mitbearbeiter, 404 für Fremde) und die Besitzer-Notiz `description` (Mitbearbeitern nie geliefert, ihre
Änderung wird ignoriert). Die Übersicht liefert eigene Blätter zuerst, danach die geteilten mit `isOwner: false` und
`ownerName`; jedes Blatt trägt `collaboratorCount` und `version`. Ein Mitbearbeiter kann das Blatt verlassen.

**Schutz vor stillem Überschreiben**: jede Änderung am Blatt oder an einer Aufgabe zählt `Worksheets.Version` um eins
hoch. `PUT /{id}`, `PUT /{id}/items/{itemId}`, `PUT /{id}/order` (je `baseVersion` im Rumpf) und `DELETE /{id}/items`
(`?baseVersion=`) prüfen den mitgeschickten Stand; passt er nicht, kommt **409 `worksheet_conflict`** und nichts wird
geschrieben. Ohne `baseVersion` gibt es keine Prüfung (ältere Clients). `Version` ist zugleich das Nebenläufigkeits-Kennzeichen beim
Speichern: ändern zwei gleichzeitig, läuft die zweite Änderung auf dem neuen Stand noch einmal (`WorksheetService.RetryAsync`, bis zu
viermal) — mit `baseVersion` kommt dann 409, ohne bleiben beide Änderungen erhalten. Auch „Als Aufgabenblatt speichern“ nimmt so eine
Stellung mit, die währenddessen in der Zwischenablage ankommt. Die Bearbeitungsseite schickt den Stand bei allem
mit, was fremde Arbeit überschreiben könnte (Texte, Name, Notiz, Themen, Reihenfolge, Leeren), zählt bei JEDER Änderung
schon beim Absenden lokal hoch (zwei schnell verlassene Felder melden sich nicht gegenseitig als Fremdänderung).
`PUT /{id}/items/{itemId}` antwortet mit `sheetVersion`, `POST /items` mit `version`.

**Getippter Text bleibt** (`worksheet-detail.component.ts` `write`/`resync`, reine Regeln in `worksheet-merge.ts`): jede
Änderung geht durch `write`. Scheitert eine, antwortet der Server mit 409 oder springt der Stand in der Antwort, gilt die
Seite als nicht mehr abgeglichen: vor der nächsten Änderung (nach einem 409 sofort) holt sie das Blatt und arbeitet es je
Feld ein. Ungespeicherter eigener Text bleibt stehen und geht danach mit frischem Stand hinaus. Haben beide Seiten dasselbe
Feld geändert, steht die andere Fassung neben dem Feld, und erst „Meine behalten“ bzw. „Andere Fassung nehmen“ entscheidet;
eine inzwischen entfernte Aufgabe mit eigenem Text bleibt sichtbar und kann neu aufs Blatt. Der Hinweis auf einen
Mitbearbeiter kommt nur, wenn der Konflikt nicht die Folge eines eigenen gescheiterten Speicherns ist. Dafür merkt sich die
Seite abgeschickte Texte, zu denen keine Antwort kam: steht einer davon auf dem Server, ist er dort angekommen und gilt als
eigener Stand. Name und Beschreibung laufen genauso (`mergeField`, Wahl in der Leiste unter dem Titel, `fieldConflicts`).
Was auf den Abgleich gewartet hat, setzt auf dem frischen Blatt auf: ein Thema wird einzeln hinzugefügt bzw. entfernt, fremde
Themen bleiben; geleert wird nur, wenn seit der Rückfrage keine Aufgabe und kein fremder Text dazukam (`hasUnseen`) — sonst
bleibt das Blatt stehen, der Hinweis kommt, und „Leeren“ fragt neu.

**„Alle Stellungen: Weiß am Zug“** (1.143.0, Spalte `Worksheets.AllWhiteToMove`, `PUT /api/worksheets/{id}` mit
`allWhiteToMove`, im Übersichts-, Blatt- und geteilten DTO): eine DARSTELLUNG je Blatt. Ist sie an, zeigen Bearbeitung,
Druck und Löseseite jede Stellung mit Schwarz am Zug farbgespiegelt — Reihen 1↔8 getauscht UND Farben getauscht,
Zugrecht Weiß, Rochaderechte KQ↔kq, e.p.-Feld gespiegelt, Lösungszüge Reihe r → 9 − r, Sicht des Lösenden umgedreht
(`shared/chess/color-mirror.ts`, `whiteToMoveView`; reine Zeichenkettenarbeit, hält auch illegale Muster-Diagramme aus).
Hinweise der Löseseite entstehen aus der gespiegelten Lösung. Gespeichert bleiben die Original-FENs; der Server spiegelt
nichts. Die Löseseite übernimmt den Schalter vom Blatt (kein eigener Schalter für den Betrachter), damit Bildschirm und
Ausdruck dieselbe Stellung zeigen. Begleittexte („Schwarz am Zug …“) werden nicht umgeschrieben.

Auf der Löseseite (1.135.0) gibt es je Aufgabe „Stellung zurücksetzen“ (Züge weg, andere Aufgaben bleiben, wie im
Puzzle-Löser zählen die schon geholten Tipps weiter) und „Tipp“ mit denselben drei Stufen wie Puzzle/Endlos/Buch-Puzzle
(`HintLadder` + `buildStagedHints`: Zugart → Figur → Zug, je erwartetem Zug neu verdeckt). Alle drei Tipps zu einem Zug
= „Geschafft (mehr oder weniger)“, die Aufgabe zählt dann nicht als „auf Anhieb gelöst“. Ohne Lösung (Rechenbrett) ist
„Tipp“ gesperrt. Das Brett ist standardmäßig FARBIG (eigene Einstellung „Brett & Figuren“); „Schwarz-weiß“ / „Wie
gedruckt“ zeigt das Thema des Blatts. Die Wahl liegt je Gerät in `localStorage rookhub_worksheet_solve_look`, es wird
nichts an den Server geschickt.

Frontend: `/worksheets` (Übersicht), `/worksheets/:id` (Bearbeiten: ziehen, Überschrift/Begleittext,
FEN von Hand, Teilen-Schalter mit Link + QR), `/worksheets/:id/print?print=1` (Druckansicht, öffnet den
Druckdialog), `/w/:token` (öffentliche Löseseite). Gesendet wird über
`<app-send-to-worksheet>` (Menüzeile mit Ziel-Untermenü bzw. `[asButton]` in Werkzeugleisten, `[asButton]` +
`[labeled]` als beschrifteter Hauptknopf) — eingebaut im Kurs-⋮, im Kapitel-⋮, in der Auswahlleiste der Kursseite
(„Linien auswählen“: Häkchen je Linie bzw. Kapitel, kapitelübergreifend; 1.102.0), in der Steuerleiste des Durchsehens und im ⋮ der Puzzle-Aktionszeile (neben
„♥ Letztes Puzzle"). Die PDF macht der Browser; gezeichnet wird mit `FlashcardBoardComponent` als
Inline-SVG (chessground-Figuren sind CSS-Hintergründe und werden nicht gedruckt).
