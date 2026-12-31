# Pläne im Repertoire (auth)

Die Seite „Pläne“ stellt die Stellungen eines Kapitels nebeneinander und schlägt Merkregeln vor: wann das Repertoire
einen Zug spielt, nicht warum. Alles entsteht durch Zählen in den Linien — kein Sprachmodell, keine Engine; dasselbe
Repertoire ergibt dieselben Vorschläge. Gerechnet wird bei jedem Aufruf aus der PGN (`RepertoirePlanAnalysis`), es gibt
keinen Index und nichts neu einzulesen.

## Endpunkte

| Methode | Pfad | Antwort |
|---------|------|---------|
| GET | `/api/repertoires/{id}/plans/chapters` | `{ repertoireName, chapters: [{ name, lines, color }], orphans: [{ chapter, rules }] }` in der Reihenfolge der PGN; `orphans` siehe „Umbenannte Kapitel“ |
| GET | `/api/repertoires/{id}/plans?chapter=<Name>` | Auswertung des Kapitels, siehe unten |
| GET | `/api/repertoires/{id}/plans/compare?chapter=<Name>&moves=<SAN>&moves=<SAN>` | zwei bis vier eigene Züge gegenübergestellt, siehe „Züge vergleichen“; sonst 400 |
| GET | `/api/repertoires/{id}/plans/rule?chapter=<Name>&key=<Kennung>` | eine Regel mit den Zahlen von heute, auch mit mehreren Bedingungen; unlesbare Kennung 400 |
| GET | `/api/repertoires/{id}/plans/rules?chapter=<Name>` | festgehaltene Merkregeln des Kapitels, siehe „Merkregeln festhalten“ |
| PUT | `/api/repertoires/{id}/plans/rules` | Rumpf `{ chapter, key, dismissed, text, note, positions, variations }`: legt an oder ändert, Antwort die Regel |
| DELETE | `/api/repertoires/{id}/plans/rules/{ruleId}` | löst eine festgehaltene Regel (204) |
| POST | `/api/repertoires/{id}/plans/rules/move` | Rumpf `{ from, to }`: Regeln eines verschwundenen Kapitels übernehmen, Antwort `orphans` |
| DELETE | `/api/repertoires/{id}/plans/rules?chapter=<Name>` | alle Regeln eines verschwundenen Kapitels löschen, Antwort `orphans` |

Die GET-Aufrufe lesen jedes Mal die ganze PGN und teilen sich je Konto eine Bremse (`RateLimitPartitions.RepertoirePlansPolicy`): 120 je
Minute, zwei zugleich, sechs warten. PUT und DELETE bremst nur der globale Deckel, damit kein Speichern verloren geht.

Alle GET-Aufrufe außer `chapters` nehmen `variations=true` (Nebenvarianten mitzählen, siehe unten).

Lesen darf, wer das Repertoire lesen darf (Besitzer oder Empfänger einer Freigabe); sonst 404, ebenso bei unbekanntem
Kapitel. Festgehaltene Regeln gehören dem Konto: Besitzer und Empfänger haben je ihre eigenen, keiner sieht die des anderen.

## Was gelesen wird

- Hauptlinien ab der Grundstellung, je Linie höchstens 60 Halbzüge, je Kapitel höchstens 400 Linien (`truncated`).
- Erklär-Abschnitte („Info | …“, `[%info]`) sind keine Linien. Linien mit eigener Startstellung (`[FEN]`) und Linien ohne
  lesbaren Zug zählt `skippedLines`. Steht im `[FEN]` die Grundstellung (so in Kurs-Exporten), ist es eine gewöhnliche Linie.
- Trainierte Farbe wie im Trainer: eigene Festlegung je Kapitel, sonst die des Repertoires, sonst die erkannte.
- Die PGN wird ausschließlich über `PgnMoveTree` gelesen; Kommentare bleiben draußen.
- **Nebenvarianten** zählen nur mit `variations=true`: jede wird eine eigene Linie aus den Zügen bis zur Abzweigung und der
  Variante (`lines[].variation`), höchstens 100 je Hauptlinie. Vorgabe ist aus, weil Klammern in Kursen oft erklären, was man
  NICHT spielt. `hasVariations` sagt, ob es welche gibt, auch wenn sie nicht mitzählen.

## Antwort eines Kapitels

- `lines[]`: `gameIndex`, `number` (Platz im Kapitel ab 1 wie in der Linienliste, Erklär-Abschnitte zählen mit; Nebenvarianten
  tragen die Nummer ihrer Linie), `name`, `moves[]` mit `san` (englisch), `from`, `to`, `fen` (Figurenstellung NACH dem Zug).
- `commonPlies`: Halbzüge, die alle Linien gemeinsam haben. Regeln zählen erst danach.
- `events[]`: jeder Zug der trainierten Seite, je Stellung davor EINMAL: `origin` (Ausgangsfeld der Figur in der
  Grundstellung, „der Springer von g8“), `piece`, `san`, `ply`, `first` (erster Zug dieser Figur), `lines[]`.
- **Ein Name je Zug** (`RepertoirePlanAnalysis.Names.cs`): `san` in `events`, `rules`, `setups` und `compare` ist nicht die Schreibweise
  der Linie, sondern steht für Figur und Zielfeld. „Tc1“ und „Tac1“ des Turms von a1 sind derselbe Zug.
  Genommen wird die kürzeste Schreibweise. Gehen im Kapitel beide Türme (Springer …) auf das Feld, behält jeder seine genaue
  (`Rac1`, `Rfc1`). `lines[].moves[].san` bleibt wie geschrieben.
- `rules[]`: die Vorschläge, siehe „Regelarten“.

## Regelarten

| `kind` | Aussage | gezählt | Zahlen |
|--------|---------|---------|--------|
| `where` | `san`, wenn `feature` (bzw. nicht, `negated`) | Stellungen | `hits`/`total` = mit Merkmal und Zug / mit Merkmal; `missed` = Zug ohne Merkmal |
| `order` | `san` erst nach `other` | Linien | `hits`/`total` = mit Reihenfolge / mit `san`; `base` = Linien mit `other` |
| `reply` | auf `other` (Zug des Gegners) folgt `san` | Stellungen | `hits`/`total` |
| `pair` | nach `other` kommt `san`, sofort oder einen Zug später | Linien | `hits`/`total` = mit Paar / mit `other`; `base` = Linien mit `san` |

- Jede Regel trägt `key` (stabile Kennung, z. B. `w|c7|c5|o:Bf4|+`, `o|a6|b5`), `evidence[]`, `exceptions[]` und bei
  `where` die Gegenprobe `counter[]` als Stellen `{ line, ply, lines }` (höchstens 24; wie viele es sind, sagen `evidenceCount`,
  `exceptionsCount`, `counterCount`) sowie `otherwise[]` (was sonst
  gespielt wird). `group` bündelt bei `where` verschiedene Bedingungen für denselben Zug (höchstens vier, jede teilt
  die Stellungen anders auf).
- **Merkmale** (`feature`): Seite `m` (eigene) oder `o` (Gegner), dann `:O-O`, `:O-O-O`, `:K` (König noch auf dem
  Ausgangsfeld) oder Figur und Feld einer Figur, die nicht mehr auf einem Ausgangsfeld ihrer Art steht (`o:Pf4`);
  `z:<san>` = der Gegner hat gerade diesen Zug gespielt.
- **Rochade und letzter Zug kommen aus dem Zugverlauf**, nicht vom Brett: Nach 0-0-0 und Kb1 ist die Seite rochiert, ein von Hand nach
  g1 gelaufener König ist es nicht. Führen mehrere Wege in dieselbe Stellung, gilt ein solches Merkmal, sobald EINE Linie sie so
  erreicht; die Stellung zählt weiter einmal. Bei `reply` steht sie unter jedem Gegnerzug, der in sie führt, je Gegnerzug einmal. Belege
  zu einem Gegnerzug zeigen und zählen nur Linien, in denen er wirklich der letzte war.
- **Nie das Merkmal, das der Zug selbst erzeugt:** Merkmale der ziehenden Figur auf einem ihrer Zielfelder (beim
  König auch die Rochade) scheiden als Bedingung aus.
- **Zuerst, was die Figur sieht** (`RepertoirePlanAnalysis.Sight.cs`): Trennen mehrere Bedingungen die Stellungen gleich, steht eine
  vorn. Vorrang hat die, auf deren Feld die Figur vom Zielfeld aus wirkt („Lb2, wenn kein Bauer auf d4 steht“, nicht „auf g6“);
  sie darf dafür bis zu 10 Prozentpunkte Trefferquote schlechter sein. Danach zählt die Quote, dann, was man am schnellsten sieht.
- **Andere Begründungen:** `same[]` (nur `where`) nennt bis zu vier weitere Merkmale, die genauso trennen, je mit `key`, `feature`,
  `negated`; Zahlen und Belege sind die der Regel. Im Client wird jede eine eigene Regel (`withReasons`), unter „Begründungen“
  anzukreuzen.
- **Mehrere Bedingungen zugleich:** `w|c1|Bb2|m:Pd4|-|m:Pb3|+` (höchstens vier) zählt die Stellungen, in denen alle zutreffen; die erste steht
  in `feature`/`negated`, die weiteren in `and[]`. Vorgeschlagen werden solche Regeln nicht, der Nutzer kreuzt sie zusammen. Die
  Zahlen liefert `GET …/plans/rule`, gespeichert wird die Kennung wie jede andere.
- Schlagzüge und der Normalfall (ein Zielfeld in mindestens 80 % der Stellungen) bekommen keine `where`-Regel;
  Zurückschlagen auf demselben Feld keine `reply`-Regel; eine Voraussetzung, die in mindestens 90 % der Linien steht,
  keine `order`-Regel.
- `obvious` (nur `where`, je Entscheidung für alle Formulierungen gleich): In mindestens 80 % der Stellungen, in denen die Figur
  woanders hinzieht, ginge dieser Zug nicht oder verlöre auf dem Zielfeld mindestens zwei Bauerneinheiten (Figur gegen Bauer). „…Sc6,
  wenn kein weißer Bauer auf d5 steht“ ist so ein Fall, „…Sa6, wenn einer dort steht“ nicht. Ein bloßer Bauer zählt nicht als
  Verlust. Geprüft wird nur die Schlagfolge auf dem Zielfeld (`TacticsBoard`), keine Engine. Die Seite zeigt sie eingeklappt.
- `weak`: stimmt, sagt aber wenig (knapp über der Schwelle, mit Ausnahmen, oder der Zug steht ohnehin in fast jeder
  Linie).

## Schwellen und Regler

`level` nennt die strengste Stufe, die eine Regel erfüllt (−2 … 2). Die Seite zeigt Regeln bis zur Stufe des Reglers
„mehr / weniger Vorschläge“; gefiltert wird im Client, der Server rechnet immer alle Stufen.

| Stufe | `where`: Trefferquote · Anteil am Merkmal · Anteil der Fälle · Belege | `order`: Linien · Anteil | `reply`: Stellungen · Anteil | `pair`: Linien · Anteil nah · Anteil der Linien mit dem Gegnerzug |
|---|---|---|---|---|
| −2 | 95 % · 90 % · 75 % · 4 | 6 · 100 % | 5 · 95 % | 8 · 90 % · 90 % |
| −1 | 85 % · 80 % · 60 % · 3 | 4 · 100 % | 4 · 85 % | 6 · 85 % · 80 % |
| **0** (Vorgabe) | 75 % · 70 % · 50 % · 2 | 3 · 100 % | 3 · 75 % | 5 · 80 % · 75 % |
| 1 | 66 % · 60 % · 40 % · 2 | 3 · 90 % | 3 · 66 % | 4 · 70 % · 65 % |
| 2 | 60 % · 55 % · 30 % · 2 | 2 · 80 % | 2 · 60 % | 3 · 60 % · 50 % |

## Aufbau-Karten (`setups[]`)

Die Linien nach den Zügen des Gegners hinter dem gemeinsamen Anfang gebündelt. Spielt er überall dasselbe, entscheidet sein
nächster Zug; ein Bündel mit mehr als sechs Linien teilt sich weiter auf, höchstens zweimal. Verglichen wird 15 Halbzüge nach dem
gemeinsamen Anfang (oder am Ende der Linie), höchstens 30 Karten.

- `steps[]` (Züge des Gegners, leer = alle Linien), `lines`, `spot` (typischste Stellung: ihre eigenen Figuren stehen in den
  meisten anderen Linien des Bündels genauso).
- `marks[]`: Felder eigener Figuren, die in mindestens 60 % des Bündels und in unter 30 % der übrigen Linien so stehen; Figuren
  auf ihrem Ausgangsfeld nie.
- `always[]` (eigene Züge in mindestens 80 % der Linien) und `sometimes[]` (35 bis 80 %), `distinct` = in den übrigen selten.

## Züge vergleichen (`compare`)

- `columns[]` je Zug: `positions`, `lines`, `spots[]` und `rule` (beste `where`-Regel bis Stufe 0, nur wenn der Zug immer der
  erste derselben Figur ist). Ein Zug, den es im Kapitel nicht gibt, bekommt eine leere Spalte.
- `rows[]`: Merkmale, deren Anteil sich zwischen den Spalten um mindestens 20 Prozentpunkte unterscheidet, größter Abstand
  zuerst, höchstens 24; `strong` ab 50. `counts[]` je Spalte, `null` = der Zug stellt das Merkmal selbst her. Der letzte Zug des
  Gegners (`z:`) zählt hier nicht.

## Merkregeln festhalten

Tabelle `RepertoirePlanRules`, eine Zeile je Konto, Repertoire, Kapitel und Kennung (`RepertoirePlanRuleService`).

- **Übernehmen:** `dismissed: false`. **Verwerfen:** `dismissed: true`, der Vorschlag erscheint nicht mehr.
  **Umformulieren:** `text` (eigener Wortlaut, höchstens 300 Zeichen, leer = der vorgeschlagene Satz). **Notiz:** `note`
  (höchstens 2 000 Zeichen). `text` und `note` weggelassen (oder `null`) = unverändert, leerer Text = löschen. **Lösen** (DELETE): die Regel ist wieder ein bloßer Vorschlag.
- Gespeichert wird nur die Kennung. Jede Antwort trägt unter `rule` die Regel mit den Zahlen, Belegen und Ausnahmen von
  **heute** (`RepertoirePlanAnalysis.Evaluate`): ändert sich das Repertoire, ändern sich die Zahlen mit. Kommt die Regel im
  Kapitel nicht mehr vor, sind alle Zahlen 0; liegt sie unter allen Schwellen, ist `level` 99.
- Ändert sich der Name eines Zugs (`Rc1` → `Rac1`, weil ein zweiter Turm dazukam), gehört die Regel weiter zu ihrem Vorschlag
  (`CurrentKey`); die Antwort trägt die heutige Kennung.
- Neu angelegt wird nur eine lesbare Kennung (sonst 400); je Kapitel höchstens 300 Zeilen. Kapitelname und Kennung
  unterscheiden Groß- und Kleinschreibung (Spalten in `utf8mb4_bin`).
- **Eigene Regel ohne Vorschlag:** `key` = `x|` + bis zu 40 Zeichen (Buchstaben, Ziffern, `-`), vom Client vergeben. `text` ist
  beim Anlegen Pflicht und nie leer, verwerfen geht nicht. `positions[]`: bis zu 12 Belege als Figurenstellungen (erstes FEN-Feld), die im Kapitel vorkommen
  müssen; weggelassen = unverändert. `rule` hat `kind: "own"`, `hits`/`total` = Belege, die in den gelesenen Linien heute noch
  stehen / angehängte. Ein Beleg, dessen Stellung verschwindet, bleibt gespeichert.
- Die Zeilen gehen mit dem Repertoire und mit dem Konto (Fremdschlüssel mit Cascade, dazu `RepertoireDataEraser` für die
  Regeln zu geteilten fremden Repertoires).
- Legen zwei Geräte dieselbe Regel zugleich an, ändert das zweite die Zeile des ersten.
- In der Oberfläche: Bis die Regeln des Kapitels geladen sind, sind die Knöpfe gesperrt (`PlanSavedStore.ready`); offene Formulare
  („Eigene Merkregel“, „Umformulieren“) gehören zu ihrem Kapitel und überstehen den Wechsel der Ansicht (`PlanOwnDrafts`), nicht das Verlassen der Seite.
- **Umbenannte Kapitel:** Regeln hängen am Kapitelnamen, und umbenannt wird nur in der PGN; der Server erfährt den neuen Namen nicht.
  `orphans` nennt deshalb Kapitelnamen mit Regeln, die nicht mehr in der Kapitelwahl stehen, und die Ansicht „Merkregeln“ bietet an, sie ins
  gezeigte Kapitel zu übernehmen oder zu löschen (`app-plan-orphans`). Gibt es das Kapitel noch: 400. Steht dieselbe Regel schon im Ziel,
  werden beide eine: übernommen schlägt verworfen, der Wortlaut des Ziels gilt, der andere und beide Notizen kommen in die Notiz.
  Passt das nicht in 2 000 Zeichen, bleibt die alte Zeile stehen.
- In der Oberfläche: eine übernommene Regel nimmt ihre ganze Entscheidung (`group`) aus den Vorschlägen, eine verworfene
  nur sich selbst; die anderen Formulierungen derselben Entscheidung bleiben.
