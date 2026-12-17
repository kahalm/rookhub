# Jahresrückblick (`/api/year-review`, 1.158.0)

Rückblick je Nutzer und Jahr als elf Folien zum Blättern, als Bilder und über einen öffentlichen Link. Oberfläche:
`docs/frontend/jahresrueckblick.md`. Code: `Services/Social/YearReviews/`, `Controllers/Social/YearReviewController.cs`.

## Endpunkte

| Methode | Route | Auth | Zweck |
|---|---|---|---|
| GET | `/api/year-review/{year}` | ja | `OwnYearReviewDto`: Rückblick, Einstellungen, `shareToken`, `firstYear`, `externalPending/-Failed/-Missing`. Ohne Nebenwirkung. 404 = Jahr vor der Anmeldung (bzw. vor dem ersten von Hand eingetragenen Training) oder in der Zukunft |
| POST | `/api/year-review/{year}/refresh` | ja | `{timeZone}` merken und fällige Abrufe anfordern → `{pending}` |
| PUT | `/api/year-review/{year}/settings` | ja | eigene Angaben, Partie und Titel des besten Siegs, `hideOpponent` |
| GET | `/api/year-review/{year}/wins` | ja | eigene Siege des Jahres, stärkster Gegner zuerst |
| PUT | `/api/year-review/{year}/share` | ja (nicht als anderer Nutzer) | `{enabled}` → `{token}`; Ausschalten löscht den Token sofort, erneutes Einschalten gibt einen neuen |
| GET | `/api/year-review/shared/{token}` | nein | nur `YearReviewDto` (was auf den Folien steht), `no-store`, `noindex`; 404 = unbekannt oder ausgeschaltet |

## Zählregeln

- **Trainingszeit**: dieselben Quellen wie die Trainingsziele (Puzzles, Kurse, Woodpecker, Chessable, Blitz, Schnellschach, Klassisch, Trainerstunden, Real Chess Training) plus das übrige von Hand
  eingetragene Training als eigener Posten. Tage mit Training sind nur echte Tage; je Tag geht nur eine
  Stufe 1–5 hinaus, keine Minuten.
- **Tagesstunde**: Ortszeit des Browsers (über `refresh`), sonst `Europe/Vienna`. Von Hand Eingetragenes hat keine Uhrzeit.
- **Gelöste Aufgaben** mit Endlos, **Quote** ohne (Endlos speichert nur die gelösten).
- **Wertungen**: FIDE Standard, chess.com Rapid, Lichess Rapid; keine Puzzle-Wertung.
- **Online** = gewertete Rapid-Partien des ganzen Jahres. **Am Brett** = nur klassisch, nur im Kalenderjahr: dieselbe
  Liste, aus der auch ihre Trainingszeit kommt (`docs/api/trainingsziele.md`, Abschnitt „Partien am Brett“), getrennt nach Liga
  und Turnier. Spielfreie Runden und kampflose Partien zählen nicht; jede Partie zählt in dem Jahr, in dem ihr Tag liegt.
- **Nur Karten ab Fassung 5** (`TournamentHistoryService.CurrentCardVersion`) tragen die Partien einzeln mit Rundentag; ältere holt der Abruf des Rückblicks nach (höchstens 20 je
  Lauf). Bis dahin fehlen diese Partien eher, als dass zu viele dastehen.
- **Bester Sieg** = höchste Gegnerwertung unter den gespeicherten Partien, in denen der Nutzer als Spieler erkannt wird.
  Titel aus der Partie oder den Meldelisten der Liga; Nutzer können Partie und Titel selbst setzen.
- **Eigene Angaben** (je Nutzer und Jahr): Offline-Stunden kommen dazu; Chessable-Stunden, -Züge und die längste Serie
  ersetzen den erfassten Wert (die Serie nur, wenn sie länger ist). Sie erzeugen nie Trainingstage. Die Antwort verrät nicht, welche
  Werte von Hand stammen (seit 1.162.2); das steht nur in `settings`.

## Abrufe von außen

`YearReviewExternalWorker` holt Wertungsverlauf und Partienzahl bei chess.com und Lichess (nur Kontoname) und FIDE (nur
FIDE-Id) und legt sie in `YearReviews.ExternalJson` ab. Laufendes Jahr: nach 24 h erneut, Fehlschlag nach 1 h; ein abgeschlossenes
Jahr nach einem Abruf im Folgejahr nie wieder. Nur `refresh` fordert an; `GET` und der öffentliche Link lösen nichts aus.

## Öffentlicher Link

Aus, bis der Nutzer ihn einschaltet. `hideOpponent` nimmt den Gegnernamen serverseitig aus Link, Vorschau und Bildern; Titel und
Wertung bleiben. Link-Vorschau: Art `year`, eigene Karte (`docs/api/link-vorschau.md`). Konto löschen räumt die Zeilen mit (`TrainingDataEraser`).

## Tests

`YearReviewTests` (Zählregeln, Link an/aus, fremde Daten, Abrufe), `YearReviewSqlTests` (MariaDB, Migration zweimal),
`TournamentHistoryLinkFieldsTests` (Kartenfassung), Crawler `PlayerHistoryParserTests` (spielfreie und kampflose Runden).
