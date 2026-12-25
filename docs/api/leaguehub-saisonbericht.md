# LeagueHub — Saisonbericht einer Mannschaft (1.048.0)

Wunsch 2026-11-29 (Schwaz, 1. Bundesliga 2026/27 nach Runde 5): „Halbzeit-Bericht + Trainingsmaterial aus eigenen Fehlern,
intern, als Seite in LeagueHub“ — im März (Runden 6–11) mit denselben Mitteln wieder, also generisch je **Verein + Liga +
Mannschaft**. Dazu: alle Partien verlinkt (Analyse ohne Engine, Zusammenfassung), Eröffnungsbilanz und Ausblick auf die
Gegner, zwei Fassungen (intern / öffentlich), fester Reiter in der Navigation.

## Seite

`/bericht` (Reiter „Saisonbericht“ hinter „Übersicht“; Links auch aus der Übersicht und der Prognoseseite mit `?liga=`).
Adresse: `?liga=<tnr>&team=<Mannschaft>&runde=<N>&fassung=oeffentlich`. Vorgabe: die höchste Liga der jüngsten Saison mit
gespielten Runden. Lesen mit `league.view` — **beide Fassungen** bleiben vorerst hinter diesem Recht (kein Teilen-Link).

| Abschnitt | intern | öffentlich |
|---|---|---|
| Tabelle nach Runde N | ✓ | ✓ |
| Runden und Partien: je Brett „Analyse ohne Engine“ (RookHub `/analysis?blind=1&pgn=…&game=/club-games/{id}`) und „Zusammenfassung“ (nur wenn fertig, sonst „noch nicht da“/„angefordert“, grau) | ✓ | ✓ |
| Bilanz je Spieler: Punkte, Bretter, Ø Gegner, Elo-Leistung, Weiß/Schwarz | ✓ + ± Erwartung, Genauigkeit, Text je Spieler | ohne Kritik |
| Schlüsselmomente mit Diagramm | Überschrift benennt (Entscheidender Fehler, Verpasste Chance, Rettung, Chance genutzt), Fakten-Satz mit besserem Zug | erzählend (Wendepunkt, Gehalten, Zugeschlagen), kein „besser war“ |
| Eröffnungen (ECO/Familie aus dem Meister-Explorer, Züge deutsch) | ✓ + je Partie Bewertung nach Zug 15, „n× schlechter“ | nur Bilanz |
| Trainingsaufgaben je Spieler (lösbar, `lh-report-task`) | ✓ | — |
| Ausblick: restliche Runden mit Platz des Gegners | ✓ + je Brett wahrscheinliche Gegner (Prognose) und deren Eröffnungsprofil gegen unsere Farbe | nur Termine/Gegner |
| Lücken in den Daten (Partie fehlt / falsch / nicht zugeordnet) | ✓ | — |
| Texte hochladen/löschen (Admin) | ✓ | ✓ (je Fassung) |

## Endpunkte (`Controllers/League/LeagueSeasonReportController.cs`)

| Weg | Recht | Zweck |
|---|---|---|
| `GET api/league/club/report/options` | `league.view` | `{ leagues[{ tnr, name, season, level, teams, rounds, played }], defaultTnr, defaultTeam }` — Ligen der Region mit eigener Mannschaft, jüngste Saison zuerst |
| `GET api/league/club/report?tnr=&team=&upTo=` | `league.view` | der Bericht (unten); 404 `noTeam` ohne eigene Mannschaft |
| `PUT api/league/club/report/texts?tnr=&team=&edition=internal\|public` | Admin | Rumpf = Text-Dokument (unten), ersetzt die Fassung; 400 `{ message, code }` |
| `DELETE api/league/club/report/texts?tnr=&team=&edition=` | Admin | Fassung löschen → 204/404 |

Alle nehmen `?club=` wie jeder LeagueHub-Weg.

## Was der Server rechnet (`Services/League/LeagueSeasonReport*.cs`)

- **Runde N** = letzte Runde mit Ergebnis der eigenen Mannschaft (`upTo` begrenzt; die Seite bietet „Stand nach“ an, sobald die
  Liga zwei gespielte Runden hat, auch wenn gerade Runde 1 gezeigt wird). Ergebnis eines Bretts: chess-results
  (`official`), sonst das der Vereinspartie (`game`, Begegnung dann `provisional`). Beidseitig kampflos („- -“) gibt keiner Seite
  einen Brettpunkt.
- **Tabelle**: Mannschaftspunkte 2/1/0, dann Brettpunkte, dann Name; gleiche MP+BP = gleicher Platz. Ergebnis je Begegnung aus
  `LeagueMatches`, sonst Summe der Bretter, bei der eigenen Begegnung zuletzt aus den Vereinspartien. (Feinwertung der
  ÖSB-Turnierordnung ist NICHT nachgebaut — bei Gleichstand nach MP+BP stimmt die Reihenfolge evtl. nicht mit chess-results.)
- **Partie je Brett**: die zugeordnete (`LeagueGameId` bzw. Schlüssel), wenn sie den Spielern am Brett nicht widerspricht
  (`LeagueBroadcastPairing.Contradicts`); sonst die Vereinspartie mit BEIDEN FIDE-IDs in ihren Farben (`link: found`). Jede
  Abweichung steht in `gaps` (`mismatch`, `unlinked`, `missing`, `orphan`).
- **Bilanz**: Elo-Leistung = Ø Gegner + dp (FIDE-Tabelle 8.1.2, auf 0,01 gerundet), Erwartung = Σ 1/(1+10^(−d/400)) mit d auf ±400
  gekappt, `diff` = Punkte − Erwartung (nur Partien mit Gegner-Elo); kampflose zählen nicht.
- **Schlüsselmomente** (`LeagueSeasonReportAnalysis.Moments`): aus `GameMistakes.Find` (Klassen wie die Partieseite); je Partie höchstens
  einer, insgesamt 6, eine Rettung immer, wenn es eine gibt (eigene Gewinnchance ≤ 20 % vor einem eigenen Zug ab Zug 10, Partie
  nicht verloren). Arten `error` (Fehler/grober Fehler, Partie nicht gewonnen, danach ≤ 35 %), `missed` (Miss oder ≥ 70 % → ≤ 55 %),
  `save`, `seized` (grober Fehler des Gegners, danach ≥ 75 %, gewonnen — Diagramm NACH dem Patzer). Setzt der Text `moments`, gelten
  genau diese (Art `chosen`).
- **Aufgaben** (`…Analysis.Tasks`): je Spieler bis zu 8 eigene Fehler/grobe Fehler/Misses (die schwersten, dann Partiefolge). Richtig
  = Bestzug und jeder Kandidat ≤ 2 Punkte Gewinnchance dahinter (`GameMistakes.ExcellentLimit`, wie „Eigene Fehler nachspielen“).
- **Eröffnungen** (`…Analysis.OpeningsAsync`): Name/ECO über `IMasterBookSource` (lokaler Explorer, 4 s Budget; englische Namen
  von Lichess), gruppiert nach Familie (Teil vor „:“), ohne Explorer nach den ersten vier Halbzügen. „Schlechter“ = ≤ −0,50 aus
  eigener Sicht in der Stellung nach Zug 15 (bzw. der letzten bewerteten davor).
- **Ausblick** (`LeagueSeasonReportOutlook`): `LeagueViews.Json` → `fixtures[eigene Mannschaft][Runde].boards[].cand` (Gegner je
  Brett, ab 20 %, höchstens 2), Profil aus `LeaguePlayerProfiles.ProfileJson` (`white` bzw. `black_e4`/`black_d4`, je 3 Linien).

## Texte (Fable, Effort xhigh — außerhalb der API)

Die Texte schreibt NICHT die API. Ein Agent (Vorgabe des Users: Modell `claude-fable-5-2`, Effort `xhigh`) liest den Bericht
(`GET …/report`, alle Schlüssel stehen darin), schreibt je Fassung EIN JSON-Dokument und lädt es als Admin hoch (Seite „Texte →
JSON hochladen“ oder `PUT …/report/texts`). Tabelle `LeagueSeasonReportTexts` (ClubId, Tnr, Team, Edition, Json, UpdatedAt,
UpdatedByUserId; eindeutig je Verein/Liga/Mannschaft/Fassung). Ohne Texte ist der Bericht vollständig.

```jsonc
{
  "model": "claude-fable-5-2", "effort": "xhigh",        // nur Anzeige
  "intro": "Markdown",                                     // oben
  "standings": "Markdown", "openings": "Markdown", "outlook": "Markdown", "closing": "Markdown",
  "players": { "<players[].key>": { "text": "Markdown", "maxim": "<Kennung>" } },   // key = FIDE-ID, sonst Namensschlüssel
  "moments": [ { "key": "<Partie>:<Halbzug>", "title": "…", "text": "Markdown", "maxim": "<Kennung>" } ],  // ersetzt die Auswahl, Reihenfolge = Anzeige
  "tasks": { "<Partie>:<Halbzug>": { "hint": "ein Satz", "explanation": "Markdown", "maxim": "<Kennung>" } }
}
```

- Markdown wie die Zusammenfassungen (`summary-markdown.util.ts`): Absätze, Listen, Zitat, `###`, Tabellen, `**fett**`, `*kursiv*`;
  Diagramme/Bücher werden NICHT gezeigt (die Seite zeichnet Momente und Aufgaben selbst). Züge in englischer SAN — die Seite
  stellt auf deutsche Figurenbuchstaben um, und zwar NUR vollständige Zug-Token mit Zielfeld (`localizeSanText`, dieselbe Regel
  wie `PieceLetters.Convert` der API, 1.053.1): „Bauer“, „Remis“, „Nach“, „R4“ bleiben, Züge nach „(“ werden auch umgestellt,
  ebenso `tasks[].hint` und `moments[].title`. Ein U+2060 vor gefährdeten Wörtern (ältere Uploads) schadet nicht.
- Schlüssel „Partie:Halbzug“: Halbzug 0-basiert wie `moments[].ply`/`tasks[].items[].ply` des Berichts (die Stellung steht VOR dem Zug).
- **Merksätze nur per Kennung** aus `Assets/chess-maxims.json` (`GET /api/maxims`); unbekannt → 400 `unknownMaxim`. Nie frei.
- Inhaltliche Vorgabe: Erklärungen nennen den **taktischen Grund** (warum die naheliegende Verteidigung / der naheliegende Zug
  scheitert), keine nacherzählte Engine-Linie. Intern: offene, sachliche Kritik je Spieler. Öffentlich: erzählend, wertschätzend,
  keine Einzelkritik, Momente als Geschichte.
- Prüfung beim Hochladen: unbekannte Felder → `invalidJson`, Text > 20 000 Zeichen → `textTooLong`, Dokument > 400 000 →
  `tooLarge`, Schlüssel kein „Zahl:Zahl“ → `invalidKey`, Partie nicht im Verein oder Halbzug dahinter → `unknownGame`, Moment
  doppelt → `duplicateMoment`, Fassung weder `internal` noch `public` → `invalidEdition`.

## Brettpaarung übertragener Partien (Fix im selben Schritt)

Prod 28.11.2026, Runde 4: 287 (falscher Tag in der Übertragung) und 291 ohne Brett, 288 am Brett 4 statt 6, die anonyme 283
(Absam, andere Liga) an Brett 6. `LeagueBroadcastPairing`: die Übertragung nennt Runde und Brett (`SourceRound "4.6"`) — beim
Einspielen schlägt sie die Suche über den Tag und die Schätzung der vorläufigen Zuordnung (leeres Brett: Farbe passt + Gegner in
der Meldeliste der gegnerischen Mannschaft; besetztes: beide FIDE-IDs am Brett); eine übertragene Partie an „ihrem“ Brett wird
beim Neuverteilen nicht verschoben. Nach jedem Ersetzen einer Liga (`LeagueGameLinks.RelinkAsync`) prüft `RecheckAsync` auch FESTE
Zuordnungen: widerspricht jede bekannte FIDE-ID dem Brett → umhängen an das Brett der Begegnung, an dem die Spieler sitzen, sonst
lösen; übertragene Partien ohne Brett werden über ihre Runde (beide Spieler am Brett) nachgetragen. Tests:
`LeagueBroadcastPairingTests` (genau die vier Prod-Fälle).
