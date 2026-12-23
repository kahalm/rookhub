# Schreib-Repertoire (auth)

Eigene Züge im Gesamtbaum in ein gewähltes Repertoire schreiben. Hochgeladene Dateien und Kursdateien bleiben dabei
unverändert; eigene Züge stehen in genau EINER Datei je Repertoire (`eigene-zuege.pgn`, `RepertoireFiles.IsOwnLines`).

## Endpunkte

| Methode | Pfad | Body → Antwort |
|---------|------|----------------|
| PUT | `/api/repertoires/{id}` | `{ ownEditsLocked }` — „Eigene Änderungen sperren“ |
| PUT | `/api/repertoires/{id}/write-target` | `{ color: "none" \| "w" \| "b" \| "both" }` → 204 |
| POST | `/api/repertoires/{id}/own-lines` | `{ moves, color: "w" \| "b", chapter? }` → `{ result: "added" \| "extended" \| "unchanged", lineKey }` |
| DELETE | `/api/repertoires/{id}/own-lines` | `{ moves, color }` → `{ removedLines, undo: { pgn, updatedAt } }` |
| DELETE | `/api/repertoires/{id}/own-lines?dryRun=true` | `{ moves, color }` → `{ removedLines }` (`undo` null), schreibt nichts |
| POST | `/api/repertoires/{id}/own-lines/restore` | `undo` → 204 |

Alles nur für den Besitzer (fremd oder nur geteilt: 404).

## Sperre

Gesperrt antworten Hochladen und Dateilöschen von Hand, Schreibziel setzen, Speichern, Entfernen und Zurückholen mit
409 `own_edits_locked`. Sperren nimmt dem Repertoire die Rolle als Schreibziel und ändert `updatedAt` nicht.
Chessable-Import, Live-Append, Kursimport, Neuaufbereitung, Umbenennen, Teilen, Training und Löschen des ganzen
Repertoires laufen weiter.

## Schreibziel

Je Nutzer und Farbe höchstens eines; das bisherige verliert nur die neu vergebene Farbe. „Prep: …“ → 400
`write_target_prep`. Ändert `updatedAt` nicht. `writeTarget` steht in Liste und Detail, nur bei eigenen.

## Kursdateien

Kein Kursweg ersetzt, ergänzt, bereinigt oder löscht die eigene Datei, und sie allein lässt ein Repertoire nicht als
veraltet gelten.

## Speichern

`moves` sind 1 bis 200 legale Halbzüge ab der Grundstellung (400 `invalid_moves`), das Repertoire muss Schreibziel der
Farbe sein (409 `not_write_target`). Prüfreihenfolge: Besitz, Sperre, Schreibziel, Züge.

- Schon Hauptlinienanfang einer Linie der Farbe → `unchanged`. Ist das Repertoire ein Kurs (dieselbe Regel wie für `own`,
  „Im Gesamtbaum“), zählen dafür nur Linien der eigenen Datei — sonst bliebe „Auch spielen“ für einen verdrängten Zug
  desselben Kurses ohne Wirkung. Entfernen rechnet weiter mit allen Linien.
- Verlängert die Linie eine eigene → diese wird ersetzt (`extended`).
- Kapitel: das gewünschte, sonst das der ersetzten Linie, sonst „Eigene Züge“; gehört es zur anderen Farbe, mit Zusatz
  „(Weiß)“ oder „(Schwarz)“.
- Lernstand und Flashcard-Markierungen ALLER Nutzer des Repertoires ziehen auf den neuen Schlüssel um: Stufe bleibt,
  sofort fällig; eine vorhandene Zeile unter dem neuen Schlüssel gewinnt.

## Entfernen

Entfernt den letzten Zug von `moves` und alles dahinter aus allen EIGENEN Linien der Farbe, die so beginnen
(`removedLines` = deren Zahl). Enthält keine eigene Linie den Zug (er steht nur in einer hochgeladenen Datei oder
nirgends) → 409 `not_own_line`. Steht er in beiden, fällt er nur aus der eigenen Datei.

- Der Rest davor bleibt als eine Linie (Kapitel der ersten betroffenen), außer er ist leer oder Anfang einer anderen
  Linie des Repertoires in dieser Farbe.
- Die eigene Datei bleibt auch ohne jede Linie bestehen (leerer Text).
- Lernstand und Markierungen werden weder gelöscht noch umgehängt: die der entfernten Linien liegen ungenutzt da und
  gelten nach „Rückgängig“ wieder. Eine verkürzte Linie hat einen eigenen Schlüssel und beginnt ohne Lernstand (außer es
  gibt unter ihm schon einen).

## Zurückholen

Schreibt `undo.pgn` bytegleich in die eigene Datei. Prüfreihenfolge: Besitz, Sperre, Schreibziel (irgendeine Farbe, sonst
409 `not_write_target`), Stand, Inhalt.

- `undo.updatedAt` muss dem Stand des Repertoires entsprechen (verglichen auf Mikrosekunden, wie die Spalte
  `datetime(6)`), sonst 409 `changed_since` — auch beim zweiten Zurückholen.
- `undo.pgn` kommt vom Client und wird wie ein Hochladen geprüft (400): höchstens 10 MB, sieht nach PGN aus, keine
  NUL-Zeichen, Variantentiefe begrenzt. Geschrieben wird ausschließlich die eigene Datei.

Speichern, Entfernen und Zurückholen laufen in der Execution-Strategy in einer Transaktion mit Zeilensperre auf das
Repertoire und setzen `updatedAt` (daran hängt der Stellungsindex).

## Im Gesamtbaum

`POST /api/repertoires/merged-tree` sagt je Repertoire `writeTarget` (geteilte immer `none`) und je Zug:

- `own` — mindestens eine Linie des Schreibziels der angefragten Farbe hat den Zug. Ist das Ziel ein Kurs
  (`chessableCourseId` oder eine Datei mit `[ChessableOid]`), zählen nur Linien der eigenen Datei.
- `ownFile` — mindestens eine Linie der eigenen Datei des Schreibziels hat den Zug. Nur dann gibt es „Aus meinem Repertoire
  entfernen“; `own` allein meint im normalen Ziel auch hochgeladene Züge.

Ohne Ziel (auch solange dessen Index noch `pending` ist) sind beide `false`. Das Schreibziel der Farbe ist immer ausgewählt,
egal was `include`/`exclude` sagen. Es gilt derselbe Farbfilter und dieselbe Stellungsregel wie im übrigen Baum: auch ein nur
über eine Zugumstellung erreichter Zug zählt; liegt er in der eigenen Datei auf einem anderen Weg, antwortet das Entfernen mit
409 `not_own_line`.
