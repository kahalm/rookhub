# Lernplan (auth)

Seite `/repertoires/plan` (#88): Ziele über ein oder mehrere Repertoires, was heute und diese Woche dran ist, Verlauf mit Plan und Vorhersage.
Formular `/repertoires/plan/goal` (`?id=` ändern, `?due=` vorgeschlagenes Datum, `?repertoire=` schon angekreuzt).

| Methode | Route | Beschreibung |
|---|---|---|
| GET | `/api/learning-goals` | Eigene Ziele, älteste zuerst. Repertoires ohne Lesezugriff fehlen, ein Ziel kann so leer sein |
| POST | `/api/learning-goals` | Anlegen: `{ repertoireIds, startDay, dueDay \| linesPerDay, weekdays }` |
| PUT | `/api/learning-goals/{id}` | Ändern, gleicher Rumpf |
| DELETE | `/api/learning-goals/{id}` | Löschen; der Lernstand bleibt |

- Genau eines von `dueDay` und `linesPerDay` (1 bis 200). `weekdays` = Bits ab Montag (1) bis Sonntag (64). Tage sind Kalendertage des Nutzers.
- 400 ungültig oder mehr als 50 Ziele, 404 fremdes Ziel oder Repertoire ohne Lesezugriff, 409 wenn ein Repertoire schon zu einem anderen Ziel gehört.
- **Der Server rechnet nichts.** Welche Linien zählen, weiß nur der Trainer (Kapitelauswahl, Entscheidungen, Farbe, Pausen): `planLines`
  (`learning-goal.service.ts`) nimmt dieselben Bausteine. Pensum, Plan und Vorhersage stehen in `learning-plan.ts`.
- **Gelernt** heißt ab Stufe 5 (`RepertoireCardState.LearnedLevel`, `LEARNED_LEVEL`). Die Linienzustände (`GET …/training/lines`) tragen dafür
  `startedAt` (erstes Lernen; bei Bestand das Anlagedatum) und `learnedAt` (seit wann ununterbrochen gelernt). Ohne `learnedAt` war eine gelernte
  Linie schon vor dem Lernplan so weit und zählt nicht zum Ziel.
- **Pensum**: was am Morgen neu war, verteilt auf die Lerntage bis sechs Tage vor dem Datum; so lange dauern die Wiederholungen bis Stufe 5.
  Versäumtes verteilt sich dadurch von selbst auf die übrigen Tage.
- **Vorhersage**: Tempo der letzten 14 Tage; in den ersten drei Lerntagen gilt das Pensum. Ohne Neues in dieser Zeit gibt es keine.
- Grenze: fällt eine Linie unter Stufe 5 zurück, verschwindet ihr Tag auch aus dem vergangenen Verlauf. Zeiten sind geschätzt
  (20 s je neuem, 5 s je wiederholtem Zug).
