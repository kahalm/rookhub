# Schreib-Repertoire (auth)

Eigene Züge in ein Repertoire schreiben: im Gesamtbaum ins gewählte Schreibziel, beim Lernen, Lesen und Analysieren als „Ergänzung“ zum offenen Repertoire. Hochgeladene Dateien und Kursdateien bleiben dabei
unverändert; eigene Züge stehen in genau EINER Datei je Repertoire (`eigene-zuege.pgn`, `RepertoireFiles.IsOwnLines`).

## Endpunkte

| Methode | Pfad | Body → Antwort |
|---------|------|----------------|
| PUT | `/api/repertoires/{id}` | `{ ownEditsLocked, ownLinesAllowed, ownLinesPrivate }` — „Eigene Änderungen sperren“, „Ergänzungen erlauben“, beim Teilen zurückhalten |
| PUT | `/api/repertoires/{id}/write-target` | `{ color: "none" \| "w" \| "b" \| "both" }` → 204 |
| POST | `/api/repertoires/{id}/own-lines` | `{ moves, color: "w" \| "b", supplement?, chapter?, notes?: [{ ply, sign, evaluation, comment }] }` → `{ result: "added" \| "extended" \| "unchanged", lineKey }` |
| DELETE | `/api/repertoires/{id}/own-lines` | `{ moves, color, supplement? }` → `{ removedLines, undo: { pgn, updatedAt, supplement } }`; mit `?whole=true` fällt genau die Linie mit diesen Zügen ganz weg, ohne Rest |
| DELETE | `/api/repertoires/{id}/own-lines?dryRun=true` | `{ moves, color }` → `{ removedLines }` (`undo` null), schreibt nichts |
| GET | `/api/repertoires/{id}/own-lines/note?moves=e4,e5&color=w[&supplement=true]` | → `{ sign, evaluation, comment }` am letzten Zug |
| PUT | `/api/repertoires/{id}/own-lines/note` | `{ moves, color, supplement?, note: { sign, evaluation, comment } }` → die gespeicherte Notiz |
| POST | `/api/repertoires/{id}/own-lines/restore` | `undo` → 204 |
| GET | `/api/repertoires/{id}/pgn?part=course\|own` | nur das Original oder nur die Ergänzung; ohne `part` beides, eigene Linien für den Besitzer mit `[RookHubOwn "1"]` |
| PATCH | `/api/repertoires/{id}/training/decisions` | `{ choices: { Stellung: "UCI UCI" \| "" \| null } }`: nur diese Stellungen ändern, `null` nimmt die Entscheidung zurück |
| GET | `/api/repertoires/training/decisions` | Entscheidungen aller Repertoires des Nutzers |

Alles nur für den Besitzer (fremd oder nur geteilt: 404).

## Sperre

Gesperrt antworten Hochladen und Dateilöschen von Hand, Schreibziel setzen, Speichern, Entfernen und Zurückholen mit
409 `own_edits_locked`. Mit `ownLinesAllowed` schützt die Sperre nur das Original: Schreibziel setzen, Speichern, Entfernen und
Zurückholen gehen weiter. Die Oberfläche schaltet es beim Sperren ein; vorher gesperrte Repertoires bleiben ganz gesperrt. Ganz Sperren nimmt dem Repertoire die Rolle als Schreibziel und ändert `updatedAt` nicht.
Chessable-Import, Live-Append, Kursimport, Neuaufbereitung, Umbenennen, Teilen, Training und Löschen des ganzen
Repertoires laufen weiter.

## Ergänzung

`supplement: true` schreibt in die eigene Datei genau dieses Repertoires, ohne dass es Schreibziel ist. Nicht für „Prep: …“ (400
`write_target_prep`) und nicht für die andere Farbe eines festgelegten Repertoires (409 `repertoire_color`). Steht die Linie schon im Kurs → `unchanged`.

- **Züge übernehmen** (`features/repertoire/take/`): Knopf unter den ausprobierten Zügen (Trainer, Leseansicht) und in der Zugkarte des Analysebretts
  (`?rep=` nennt das Repertoire, aus dem man kommt). Weicht zuerst ein eigener Zug ab und steht dort schon einer (`departure`), fragt das Fenster:
  als Alternative merken, beide lernen, künftig diesen spielen. Das ist eine Entscheidung (`choiceFor`), im PGN steht davon nichts.
- **Linienansicht** (`features/lines/`, `take/supplement-store.ts`): gezogene Züge gehen von selbst als Ergänzung hinaus (gesammelt, nach kurzer Pause `POST own-lines`,
  Notizen per `PUT … /note`, Löschen per `DELETE`). Weicht ein eigener Zug vom Repertoire ab, hält `PATCH … /decisions` den bisherigen Zug als den zu lernenden fest.
  Mit `save: "ask"` in der Ansichtseinstellung erst über „Züge übernehmen“, mit `save: "direct"` direkt in die hochgeladene Datei (siehe unten). Nur geteilte, gesperrte und „Prep: …“-Repertoires sowie Linien aus eigener
  Startstellung schreiben stattdessen in die eigene Analyse (`/api/line-studies`), ebenso Kurse und geteilte Linien.
- **Kommentare** (`take/move-taker.ts`, im Gesamtbaum `merged-tree/move-notes.service.ts`): an bekannten Zügen sofort per `PUT … /note`, an ausprobierten als Entwurf, der als `notes` mit dem Übernehmen mitgeht.
- **Ergänzungen (n)** über der Linienliste der Repertoire-Seite (`features/repertoire/supplements/`): ansehen, einzeln entfernen, Original, Ergänzungen oder
  beides laden. Hinweise, wenn der Kurs eine eigene Linie inzwischen selbst enthält oder ein gewählter Zug nicht mehr im Repertoire steht.
- **Teilen**: `ownLinesPrivate` hält die eigene Datei zurück (PGN, Baum, Suche, Training der Empfänger). Vorgabe: sie geht mit.
- Die eigene Datei steht in PGN und Index immer zuletzt. `[RookHubOwn "1"]` steht nie in der Datenbank und wird beim Herunterladen entfernt (`own-line-tag.ts`).

## Direkt hinein

`POST …/own-lines` mit `supplement: true, direct: true` hängt die Züge als eigene Partie an die hochgeladene Datei an (`DirectLines`), bei mehreren an die mit der ähnlichsten Linie. Das Original
bleibt wörtlich: verlängert, kommentiert und entfernt werden nur Partien mit `[RookHubOwn "direct"]`; Notizen an Zügen des Originals gehen in die Ergänzungen. Nur komplett eigene Repertoires (`directAllowed`
im Detail): keine Kurse (`RepertoireCourse.IsAsync`, ein erneutes Holen ersetzte die Datei), keine „Prep: …“, nicht gesperrt. Sonst wird daraus still eine Ergänzung. `DELETE` und `PUT … /note` mit
`supplement` finden beide Ablagen selbst, `undo` ist für direkt Geschriebenes `null`. Das Kennzeichen sieht nur der Besitzer in der Anzeige, Downloads und Empfänger bekommen es nicht.

## Schreibziel

Je Nutzer und Farbe höchstens eines; das bisherige verliert nur die neu vergebene Farbe. „Prep: …“ → 400
`write_target_prep`. Ändert `updatedAt` nicht. `writeTarget` steht in Liste und Detail, nur bei eigenen.

## Kursdateien

Kein Kursweg ersetzt, ergänzt, bereinigt oder löscht die eigene Datei, und sie allein lässt ein Repertoire nicht als
veraltet gelten.

„Repertoire → Kurs umwandeln“ lässt die eigene Datei weg. Enthält sie Linien, bleibt das ganze Repertoire bestehen und die Antwort
trägt `repertoireKept: true` (sonst fehlt das Feld); ein zweites Umwandeln legt nur einen weiteren Kurs an. Stehen im Repertoire
nur eigene Linien → 400 `course_no_lines`.

## Speichern

`moves` sind 1 bis 200 legale Halbzüge ab der Grundstellung (400 `invalid_moves`), das Repertoire muss Schreibziel der
Farbe sein (409 `not_write_target`). Prüfreihenfolge: Besitz, Sperre, Schreibziel, Züge.

- Schon Hauptlinienanfang einer Linie der Farbe → `unchanged`. Ist das Repertoire ein Kurs (dieselbe Regel wie für `own`,
  „Im Gesamtbaum“), zählen dafür nur Linien der eigenen Datei — sonst bliebe „Auch spielen“ für einen verdrängten Zug
  desselben Kurses ohne Wirkung. Beim Entfernen deckt aus demselben Grund
  nur eine eigene Linie den Rest.
- Die Farbe einer Linie ist dabei die ihres Kapitels samt eigener Festlegung, wie im Gesamtbaum. Ersetzt und entfernt wird
  zusätzlich nach dem Kopf `[ChessableColor]` der eigenen Linie.
- Verlängert die Linie eine eigene → diese wird ersetzt (`extended`).
- Kapitel: das gewünschte, sonst das der ersetzten Linie, sonst „Eigene Züge“; gehört es zur anderen Farbe, mit Zusatz
  „(Weiß)“ oder „(Schwarz)“.
- Lernstand und Flashcard-Markierungen ALLER Nutzer des Repertoires ziehen auf den neuen Schlüssel um: Stufe bleibt,
  sofort fällig. Steht unter dem neuen Schlüssel schon eine Zeile, gewinnt sie nur, wenn eine andere Linie des Repertoires
  genau diese Züge hat (andere Farbe oder Kursdatei); sonst ist sie von früher und wird ersetzt.

## Zeichen und Kommentare

Am letzten Zug von `moves` (bei `POST` je Zug über `ply`, ab 1): Zugzeichen `!! ! !? ?! ? ??`, Bewertung `+− ± ⩲ = ∞ ⩱ ∓ −+`, ein
Kommentar bis 2 000 Zeichen. Leer = entfernen. Anderes Zeichen → 400. Nur Züge der eigenen Datei, mit `supplement: true` auch Züge des Kurses, sonst 409
`not_own_line`; Kurs- und hochgeladene Dateien bleiben unverändert. Prüfreihenfolge wie beim Speichern.

- In der Datei stehen sie als NAG und Kommentar hinter dem Zug (`2. Nf3 $1 $16 {Text}`, `OwnLineNotes`). Umbrüche im Kommentar werden zu
  Leerzeichen, eckige und geschweifte Klammern zu runden. Der Linien-Schlüssel und damit der Lernstand hängen nur an den Zügen.
- Sie gehören zum Zug nach dieser Zugfolge: alle eigenen Linien der Farbe, die ihn so erreichen, tragen dieselben. Eine neue, verlängerte
  oder verkürzte Linie übernimmt sie.
- **Notiz an einem Kurszug** (`supplement: true`): eigene Partie am Ende der eigenen Datei, `[White "Info | …"]` mit `[RookHubNote "1"]`, Kapitel des Kurses, Züge bis
  zu diesem Zug. Sie ist keine Linie: nicht im Training, nicht im Stellungsindex, `gameIndex` der Linien bleibt. Ohne Notiz
  fällt sie weg. Der Gesamtbaum liest sie aus der eigenen Datei, je Stand des Repertoires einmal (`CourseNotes`, zwischengespeichert), und zeigt Zeichen und
  Kommentar, solange eine Linie des Repertoires den Zug hat; private Ergänzungen fehlen bei Empfängern. `places[].own` in `position-comments` = selbst
  geschrieben, nur für den Besitzer. Trainer und Leseansicht zeigen sie an jeder Linie mit derselben Zugfolge (`features/repertoire/take/own-notes.ts`).
- Ändert sich nur eine Notiz, bleibt der Stellungsindex gültig (`SourceUpdatedAt` zieht mit): das Repertoire wird nicht neu eingelesen,
  nur die Zeichen der eigenen Linien werden im Index ersetzt.
- Angezeigt werden sie wie die der Kurse: Zeichen über `marks` von `merged-tree`, Kommentare über `position-comments`. Den Zugpfad einer
  über einen Link geöffneten Stellung liest die Seite über `GET …/own-lines/note`: die Antwort nennt in `path` (`ply` ab 1) auch die
  Notizen aller Züge davor.

## Entfernen

Entfernt den letzten Zug von `moves` und alles dahinter aus allen EIGENEN Linien der Farbe, die so beginnen
(`removedLines` = deren Zahl). Enthält keine eigene Linie den Zug (er steht nur in einer hochgeladenen Datei oder
nirgends) → 409 `not_own_line`. Steht er in beiden, fällt er nur aus der eigenen Datei.

- Der Rest davor bleibt als eine Linie (Kapitel der ersten betroffenen, bevorzugt eines der Farbe), außer er ist leer oder Anfang einer anderen
  Linie des Repertoires in dieser Farbe. Ist das Repertoire ein Kurs, zählt dafür nur eine andere EIGENE Linie: die Kurslinie
  ließe die Züge davor nicht mehr als eigene gelten.
- Die eigene Datei bleibt auch ohne jede Linie bestehen (leerer Text).
- Lernstand und Markierungen der entfernten Linien bleiben ungenutzt liegen und gelten nach „Rückgängig“ wieder. Die
  verkürzte Linie bekommt eine Kopie davon (alle Nutzer; bei mehreren entfernten Linien die höchste Stufe).
  Fällig ist sie wieder so, wie es Stufe und letztes Training ergeben: das „sofort fällig“ vom Verlängern entfällt.
  Hat eine andere Linie des Repertoires genau diese Züge, bleibt deren Lernstand unberührt.

## Zurückholen

Schreibt `undo.pgn` bytegleich in die eigene Datei. Prüfreihenfolge: Besitz, Sperre, Schreibziel (irgendeine Farbe, sonst
409 `not_write_target`), Stand, Inhalt.

- `undo.updatedAt` muss dem Stand des Repertoires entsprechen (verglichen auf Mikrosekunden, wie die Spalte
  `datetime(6)`), sonst 409 `changed_since` — auch beim zweiten Zurückholen.
- `undo.pgn` kommt vom Client und wird wie ein Hochladen geprüft (400): höchstens 10 MB, sieht nach PGN aus, keine
  NUL-Zeichen, Variantentiefe begrenzt. Geschrieben wird ausschließlich die eigene Datei.
- Kopfzeilen sind frei, der Zugtext muss genau die Form haben, die der Server schreibt (`OwnLineNotes.IsOwnForm`): Züge mit Notizen,
  keine Varianten, keine Einleitung, keine anderen NAGs (400). Alles andere verlöre das nächste Speichern oder Entfernen still.

Speichern, Entfernen und Zurückholen laufen in der Execution-Strategy in einer Transaktion mit Zeilensperre auf das
Repertoire und setzen `updatedAt` (daran hängt der Stellungsindex).

## Im Gesamtbaum

`POST /api/repertoires/merged-tree` sagt je Repertoire `writeTarget` (geteilte immer `none`) und je Zug:

- `own` — mindestens eine Linie des Schreibziels der angefragten Farbe hat den Zug. Ist das Ziel ein Kurs
  (`chessableCourseId`, eine Datei mit `[ChessableOid]` oder eine Kursdatei von Chessly, Chessiverse oder chess.com,
  `<quelle>-<kurs-id>.pgn`), zählen nur Linien der eigenen Datei.
- `ownFile` — mindestens eine Linie der eigenen Datei des Schreibziels enthält die Stellung UND die nach dem Zug (Grundstellung:
  die nach dem Zug genügt). Nur dann gibt es „Aus meinem Repertoire
  entfernen“; `own` allein meint im normalen Ziel auch hochgeladene Züge.

Ohne Ziel (auch solange dessen Index noch `pending` ist) sind beide `false`. Das Schreibziel der Farbe ist immer ausgewählt,
egal was `include`/`exclude` sagen; dieselbe Regel gilt bei `position-lookup` mit `color`. Es gilt derselbe Farbfilter und dieselbe Stellungsregel wie im übrigen Baum: auch ein nur
über eine Zugumstellung erreichter Zug zählt für `own`, für `ownFile` nicht. Bleibt ein seltener Fall: erreicht die eigene Linie
beide Stellungen über eine andere Zugfolge als das Brett, ist `ownFile` gesetzt, und das Entfernen antwortet mit 409 `not_own_line`.

`repertoires[].ownLineCount` zählt die Linien aus der eigenen Datei, daran hängt das Zeichen „eigene“. „Spiele ich / Alternative“ (`TreeRolesService`) steht an
jedem eigenen Zug, neben dem im selben Repertoire ein anderer steht, und schreibt die Entscheidung in alle diese Repertoires. Enthält das Schreibziel den Zug,
geht sie dem Verdrängen vor, auch bei „Stellungen üben“.

Die eigene Datei steht immer vollständig im Stellungsindex; der Deckel je Repertoire (3 Mio. Zeilen) trifft nur hochgeladene Linien.
