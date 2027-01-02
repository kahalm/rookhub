# Kurs-Editor: Linien am Brett, Kopie, Fortschritt von Hand (auth)

Eigene Kurse Linie für Linie schreiben und ändern, importierte Kurse als bearbeitbare Kopie anlegen, bekannte Kapitel und Linien von
Hand als gelöst führen. Endpunkte in `Controllers/Courses/CourseEditorController.cs`; Inhalt einer Linie prüfen und schreiben
`Services/Courses/CourseLineContent.cs` (rein), Speichern und Kopieren `CourseLineEditService`, Fortschritt `CourseManualProgressService`.

| Methode | Endpoint | Recht | Zweck |
|---------|----------|-------|-------|
| GET | `/api/courses/editable` | Auth | Eigene Kurse, in die sich Linien schreiben lassen, samt Kapiteln (Ziel von „In einen Kurs“) |
| GET | `/api/courses/{bookId}/lines/{lineId}/edit` | Besitzer/Admin | Eine Linie mit Zügen, Trainingsstart, Kommentaren, Pfeilen, Alternativen und `version` |
| POST | `/api/courses/{bookId}/lines/authored` | Besitzer/Admin | Neue Linie, hängt hinten an (`Round` fortlaufend) |
| PUT | `/api/courses/{bookId}/lines/{lineId}` | Besitzer/Admin | Linie ändern. `version` passt nicht mehr → 409 `course_line_changed` |
| PUT | `/api/courses/{bookId}/lines/chapter` | Besitzer/Admin | Linien einem Kapitel zuordnen `{ lineIds, chapter }` → `{ moved }`; neuer Name = neues Kapitel, leer = ohne |
| POST | `/api/courses/{bookId}/copy` | Lesezugriff | Eigener Kurs mit denselben Linien `{ name, withProgress }` |
| PUT | `/api/courses/{bookId}/solved` | Lesezugriff | Eigenen Fortschritt setzen `{ solved, lineIds }` oder `{ solved, chapter }` → `{ changed, undoToken }` |
| POST | `/api/courses/{bookId}/solved/undo/{undoId}` | derselbe Nutzer | Stand davor wiederherstellen, 15 Minuten lang (im Speicher, nach einem Neustart weg) |

## Regeln

- **Bearbeitbar** ist ein Kurs ohne Quell-PGN, der kein Kalkulationsbuch ist (`CourseLineEditService.Editable`,
  `CourseDetailDto.CanEditLines`). Importierte Kurse werden aus ihrem PGN neu aufbereitet, das würde Änderungen überschreiben; dort
  antwortet der Server mit `course_not_editable`, die Oberfläche bietet „Kopieren und bearbeiten“. Quizfragen (`QuizJson`) bleiben außen vor.
- **Schlüssel** zählen Halbzüge ab 0 wie in `BookPuzzle.MoveComments`; `-1` = vor dem ersten Zug. `startPly` = letzter vorgespielter
  Halbzug, `-1` = ab dem ersten Zug lösen. Nach dem Start muss ein Zug bleiben. Ohne Züge ist die Linie eine Erklärung (`IsInfoOnly`).
- **Gespeichert wird, was ein Import derselben Linie ergäbe:** Kommentare einzeilig, ohne geschweifte Klammern und `[%…]`-Marken.
  `BookPuzzle.Comment` trägt nur die Einleitung, weil er vor dem Lösen zu sehen ist. Der PGN-Export schreibt Pfeile (`[%cal]`/`[%csl]`)
  und Alternativen (`[%alt]`) mit; Export und erneuter Import ergeben dieselbe Linie (`CourseLineEditServiceTests`).
- **Diagramme, die keine legale Stellung sind:** Texte und Pfeile lassen sich ändern, solange Stellung und Züge gleich bleiben.
- **Geänderte Aufgabe** (Stellung, Züge, Start, Art) verwirft die erzeugten Tipps und die Buchstelle der Linie. Der Fortschritt
  bleibt; wer die Linie gelöst hat und selbst ändert, wird gefragt, ob sie wieder offen sein soll.
- **Kapitel wechseln** (Zuordnen oder Kapitelfeld im Editor) setzt die Linie ans Ende des Zielkapitels, ein neues Kapitel ans Ende des Kurses.
  Dafür werden die vorhandenen `Round`-Werte neu verteilt, sonst spränge ein Kapitel nach vorn, sobald es eine frühere Linie bekommt. `LineId`
  und Fortschritt bleiben.
- **Kopie:** ohne Quell-PGN und ohne Chessable-Kennung, also bearbeitbar und unabhängig vom Original. Fortschritt kommt wahlweise mit
  (Haken ja, Zeiten und Versuche nein). Kalkulationsbücher → 404, sie gäben die Lösung heraus.
- **Fortschritt von Hand:** „gelöst“ schreibt einen `CoursePuzzleResult` mit 0 s und keinen Versuch; Trefferquote, Zeiten und
  Trainingsziele bleiben unberührt. Nichts kennzeichnet ihn als von Hand gesetzt. „Ungelöst“ entfernt den Eintrag und setzt einen
  `CourseLineReset`, damit ältere Versuche die Linie nicht wieder als erledigt zählen; die Versuche selbst bleiben. Erklärlinien
  eines Kapitels gelten mit als gesehen, zählen in `changed` aber nicht. Kalkulationsbücher → 404.
- **Rückgängig** stellt Zeitpunkt und Zeit des alten Eintrags wieder her und lässt Linien in Ruhe, die inzwischen wirklich gelöst wurden.

## Oberfläche

`features/courses/line-editor/`: Regeln des Entwurfs in `line-draft.ts` (rein), Seite `LineEditorComponent` unter
`/courses/:bookId/lines/new` (`?chapter=`) und `/courses/:bookId/lines/:lineId/edit`. Ein abweichender Zug mitten in der Linie fragt
„auch richtig“ oder „ab hier damit weiter“; Zeichnen per Rechtsklick wie an jedem Brett oder im Zeichenmodus mit Finger und Maus
(`BoardDrawLayerComponent`). „In einen Kurs“ am Analysebrett, im ⋮ der Partie und im ⋮ einer Repertoire-Linie geht über
`TakeToCourseService`: Der Dialog zeigt alle Kurse, das Feld darüber sucht darin und gibt zugleich einem neuen Kurs seinen Namen. Gibt es den
Namen schon, wird kein zweiter angeboten. Bei einem bearbeitbaren Kurs steht darunter das Kapitel (`ChapterFieldComponent`).
Auf der Kursseite ordnet „Linien auswählen“ → „Kapitel zuordnen“ mehrere Linien auf einmal zu (`MoveLinesDialogComponent`). Ist der gewählte Kurs nicht bearbeitbar (importiert, geteilt), entsteht vorher die Kopie. Danach
öffnet der Editor mit dem Entwurf; gespeichert wird erst dort.
