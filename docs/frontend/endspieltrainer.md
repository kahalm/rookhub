# Endspieltrainer (`/endgames`, `features/endgames/`, 1.215.0)

Wunsch: Issue #37 (Übersicht), Stufe 1 = #30 „Grundmatts“ (1.215.0), Stufe 2 = #31 Läuferpaar (1.216.0),
Stufe 3 = #32 Läufer + Springer (1.217.0),
Stufe 4 = #33 Dame gegen Turm und Turm + Läufer gegen Turm, je von beiden Seiten (1.218.0),
Stufe 5 = #34 Remis-Endspiele halten oder trotzdem gewinnen (1.219.0),
Stufe 6 = #35 kritische Stellungen, trickreicher und menschlicher Bot (1.220.0). Anleitungen „So geht’s“ in jeder Übung (1.223.0). Zwei Teile: Grundmatts (der Nutzer hat die Figuren und
beginnt, ein Bot spielt den blanken König) und Endspiele mit Figuren auf beiden Seiten. Ohne Konto nutzbar. Grundmatts und Dame gegen
Turm rechnet der Browser selbst; Endspiele mit fünf Steinen fragen `GET /api/tablebase`. Am Server liegen sonst der Menü-Schlüssel
`endgames` (Vorgabe „alle“), der reservierte Kurs-Alias und seit 1.221.0 Fortschritt und Einstellungen des Kontos (`docs/api/endspieltrainer.md`).

## Aufbau

| Datei | Aufgabe |
|---|---|
| `endgame-themes.ts` | Liste der Themen (`/endgames/:theme`); ein weiteres Grundmatt = ein Eintrag + Texte `endgames.themes.<id>` |
| `endgame-tables.ts` | Rückwärtsanalyse: Züge bis Matt für jede Stellung (rein, ohne chess.js) |
| `endgame-tables.worker.ts` / `.service.ts` | rechnet im Web Worker, je Thema einmal je Seitenbesuch; ohne Worker im Hauptthread |
| `endgame-start.ts` | zufällige Startstellung |
| `endgame-bot.ts` | Zugwahl des Bots |
| `endgame-game.ts` | eine Partie: Züge, Spielende, Zurücknehmen (ohne Angular) |
| `endgame-progress.ts` | Fortschritt und Einstellungen im `localStorage`; was ans Konto geht und wie dessen Antwort eingearbeitet wird |
| `endgame-sync.service.ts` | Abgleich mit dem Konto (`EndgameSync`) |
| `endgame-guide.ts`, `endgame-guide.service.ts`, `endgame-guide-*.component.ts` | Anleitungen: Typen und Zuordnung, Laden, Knopf, Dialog, Diagramm, Beispiel |
| `public-app/assets/endgames/guide.{de,en}.json` | Inhalt der Anleitungen |
| `endgames.component.ts`, `endgame-play.component.*` | Übersicht und Übung |

## Tabelle: im Browser gerechnet statt mitgeliefert

* **Verfahren** (seit 1.216.0): je Stellung mit Schwarz am Zug ein Zähler der Königszüge, die noch nicht verlieren; bekommt eine
  Stellung ihren Wert, sinken die Zähler ihrer Vorgänger. Jede Stellung wird so einmal angefasst statt je Stufe neu geprüft. Für
  Dame, Turm und zwei Türme bitgleich mit der ersten Fassung.
* **Darstellung**: je Seite am Zug ein `Uint8Array`. Der weiße König steht durch Spiegeln im Dreieck a1–d1–d4 (10 statt 64
  Felder), zwei gleiche Türme sind sortiert. Speicher: Dame und Turm je 2 × 41 KB, zwei Türme, Läuferpaar und Läufer + Springer je 2 × 2,6 MB.
* **Rechenzeit** (gemessen 26.12.2026, Server unter Last ~35): Dame 145 ms, Turm 106 ms, zwei Türme 1,0–1,5 s, Läuferpaar 1,0 s, Läufer + Springer 2,8–4,1 s. Im Chromium mit
  gedrosselter CPU, vom Tipp auf die Karte bis zum Brett: zwei Türme 1,4 s ungedrosselt, 4,9 s bei Faktor 4, 7,3 s bei Faktor 6;
  Dame und Turm um 1 s bei Faktor 4; Läufer + Springer 1,5 s, 7,6 s (Faktor 4), 11 s (Faktor 6), deshalb steht dort ein Hinweis. Solange steht der Ladekreis mit „Endspiel wird durchgerechnet“.
* **Warum nicht mitliefern**: eine Tabelle für zwei Türme wäre ein Download von mehreren MB, müsste gebaut, versioniert und im
  Service Worker gehalten werden. Gerechnet wird offline, ohne Server und ohne Lichess.
* **Werte**: Weiß am Zug n = Matt in n; Schwarz am Zug 0 = matt, `DRAW` = Patt oder eine Figur geht verloren und der Rest reicht
  nicht. Schlägt der König einen von zwei Türmen, geht es mit der Turmtabelle weiter (`rr` braucht `r`).
* **Geprüft**: Höchstwerte Weiß am Zug Dame 10, Turm 16, zwei Türme 7, Läuferpaar 19, Läufer + Springer 33 (dazu vier
  Läuferpaar-Stellungen mit 19, 19, 10 und 5 und vier mit Läufer + Springer mit 33, 33, 17 und 5 Zügen über `/api/tablebase`,
  dtm stimmt). Für zwei Türme außerdem 24 000 Zufallsstellungen (alle
  Themen, beide Seiten) gegen den Zuggenerator von chess.js ohne Abweichung und drei Stellungen mit Matt in 7 gegen die
  Lichess-Endspieldatenbank (dtm 13 Halbzüge). Die Höchstwerte, Stichproben und die drei Stellungen stehen im Spec.

## Regeln

* **Startstellung**: Weiß am Zug, legal, kürzestes Matt mindestens 3 Züge, keine Figur ungedeckt neben dem schwarzen König.
  „Schwer“ stellt ihn auf d4, e4, d5 oder e5. Der Schalter gilt sofort, solange noch nicht gezogen wurde, sonst ab der nächsten.
  Beim Läuferpaar stehen die Läufer immer auf verschiedenen Feldfarben, und „schwer“ stellt zusätzlich den eigenen König mindestens
  drei Felder weg und die Läufer mindestens vier auseinander.
* **Rückmeldung je Zug**: verlängert ein eigener Zug das kürzeste Matt um mindestens 3 Züge (`ESCAPE_LOSS`), steht das unter der
  Lage („König entwischt: Matt in 12 statt in 9“, der Zug selbst zählt mit). Nach dem Matt steht der erste Zug mit Zeitverlust.
* **Vergebenes Matt** (Läufer + Springer, etwa eine Gabel): Lässt sich nach einem Zug kein Matt mehr erzwingen, steht das sofort da und bleibt
  stehen (`EndgameGame.lostMate`). „Ab dem Fehler noch einmal“ führt bis vor genau diesen Zug zurück; ist es der letzte, reicht „Zug
  zurücknehmen“. Bei den anderen Grundmatts fällt die Figur immer im Zug danach (je Thema 400 Startstellungen, alle ersten Züge gezählt).
* **„Gesperrte Felder zeigen“**: Kreuze auf allen Feldern, die Weiß dem König gerade nimmt (auch hinter ihm auf der Linie), solange
  die Partie läuft. Form statt Farbe, damit es auf E-Ink lesbar ist.
* **Etappen** (Läufer + Springer, statt „schwer“), je mit eigenem Fortschritt (`bishop-knight-corner`, `-w`, `-free`): „Ecke“ = König
  am Rand in oder neben einer Ecke der Läuferfarbe, Matt in 3 bis 10; „W-Manöver“ = dasselbe in der falschen Ecke mit dem Springer
  höchstens drei Felder entfernt, Matt in 17 bis 24 (die Lehrbuchstellung Kf6, Le4, Sf7 gegen Kg8 ist laut Tabelle Matt in 19);
  „Freie Stellung“ = beliebig. Der Bot läuft von selbst in die falsche Ecke, weil das am längsten dauert.
* **Tipp** (nur mit Etappen): Kreise auf den zwei Ecken der Läuferfarbe und ein Pfeil für den jetzt schnellsten Zug laut Tabelle (`tipMove`), unter
  gleich schnellen der des Springers. Bis 1.220.6 zeigte er den nächsten Springerzug, auch wenn der erst später dran war: sofort gespielt war das in etwa
  der Hälfte der Stellungen langsamer, unmöglich oder remis.
* **50-Züge-Regel**: die verbleibenden Züge stehen bei Läufer + Springer immer da, sonst ab 25.
* **Bot**: ein sofortiges Remis (letzte Figur schlagen, dreifache Wiederholung, 50 Züge) geht vor, sonst das längste Matt; unter
  gleich guten Zügen Zufall.
* **Ende**: Matt vor allem anderen, dann Patt, ungenügendes Material, dreifache Wiederholung, 50-Züge-Regel. Bei Remis ist
  „Zug zurücknehmen“ der Primärknopf (nach einem früher vergebenen Matt „Ab dem Fehler noch einmal“), nur bei der 50-Züge-Regel „Dieselbe
  Stellung noch einmal“, denn dort hilft ein einzelner Zug nicht; beim Patt sind die dem König verwehrten Felder eingekreist (Text sagt dasselbe).
* **Zurücknehmen** geht samt Antwort des Bots zurück, nicht nach dem Matt, und wird gezählt und nach der Partie genannt. Eine
  solche Partie gilt als gelöst, zählt aber nicht als bestes Ergebnis (sonst wäre der Bestwert geschenkt).
* **Fortschritt**: `rookhub_endgames_<Konto-Id|0>`, bleibt beim Abmelden. Scheitert das Speichern,
  steht das unter dem Ergebnis.

## Abgleich mit dem Konto (1.221.0)

Fortschritt, Schalter und Auswahlen (Schwer, Gesperrte Felder, Tipp, Etappe, Seite, Art, Stärke, Trickreich, Menschlich) gelten mit Konto auf
allen Geräten. Ohne Konto bleibt alles im Browser und geht auch später in kein Konto.

* **Erst lokal, dann Server**: jede Änderung steht sofort im Eintrag des Geräts, die Seite wartet nie. Der Eintrag ist zugleich die Warteschlange:
  `themes` = Zähler dieses Geräts, `others` = letzter Stand der übrigen, `pending` = hier geänderte Einstellungen ohne Bestätigung samt Nummer der Änderung (`seq` zählt hoch), `device` = Kennung.
  Jeder Abgleich schickt den ganzen Stand, deshalb läuft hier nichts über `OfflineQueueService`. Ein Stand von vor 1.221.0 geht so von selbst mit.
* **Wann**: beim Öffnen einer Seite des Trainers, 0,5 s nach einer Änderung, bei der Rückkehr in den Tab, beim Verlassen des Tabs und beim Abmelden (nur
  Offenes, mit dem Token der endenden Sitzung), wenn die Verbindung zurück ist. Nach Netz-, 5xx- und 429-Fehlern wieder nach 5, 15, dann alle 60 s.
  Offenes eines Geräts erfährt das Konto also spätestens, wenn dort der Trainer wieder geöffnet wird.
* **Einstellungen**: eine hier geänderte, noch nicht bestätigte gewinnt, auch wenn sie während der Anfrage geändert wurde; sonst gilt das Konto. Bestätigt ist alles bis zur `seq` der Antwort.
  Ein neuer Schalter mit eigenem Feld gehört in `FLAGS`; ihn vorher als Auswahl empfangene Geräte übernehmen ihn beim nächsten Abgleich.
* **Laufende Übung**: Eintreffendes ändert sofort nur die Anzeige des Fortschritts (`EndgameSync.revision`). Einstellungen gelten ab „Neue Stellung“ und nur
  die, die das Konto geändert hat (`takeArrived`): was ein zweiter Tab wählt, springt nicht herein.
* **Richtiges Konto**: Anfragen tragen `SEND_AS_USER`, Antworten gehen in den Eintrag des Kontos, das gefragt hat. Läuft die Anmeldung mitten in der Übung ab,
  zählt das Ergebnis weiter für dieses Konto und geht nach der nächsten Anmeldung hinaus. Meldet sich in einem anderen Tab ein anderes Konto an, zählt nur
  die laufende Übung noch fürs alte (`played`); jede neue Stellung, „Dieselbe Stellung noch einmal“ und jeder Schalter gehen ans neue (`account()`).
* **„Als Nutzer ansehen“**: nur `GET`, der Stand lebt im Speicher der Seite. Gelöste Übungen zählen nicht, die Seite sagt „nicht gespeichert“.

## Anleitungen „So geht’s“ (1.223.0)

Knopf im Kopf jeder Übung, auch während die Tabelle noch rechnet. Der Dialog zeigt Ziel, Schritte mit Diagramm, ein Beispiel zum Durchspielen und
typische Fehler.

* **Zuordnung** (`themeGuide`, `duelGuide`): Grundmatt = eine Einheit, bei Etappen je Etappe; Duelle = eine Einheit je Seite, „Trotzdem gewinnen“ hat eine eigene
  (`…-anyway`), weil dort das Ziel ein anderes ist. `kinds` = Zusatz der gewählten Startstellung (Philidor, Kritisch …), steht vor den Grundlagen;
  „Zufällig“ und „Schwer“ haben keinen.
* **Inhalt** je Sprache in einer Datei außerhalb der i18n-Dateien, geladen beim ersten Öffnen. Deutsch bekommt Deutsch, alle anderen Sprachen Englisch. Der
  Service Worker holt sie wie die Sprachdateien (`lazy`, nach einem Update von selbst neu): offline da, sobald sie auf dem Gerät einmal geöffnet war.
* **Diagramme** zeigen immer die mitgelieferte Stellung aus der Sicht des Lernenden, nie die gespiegelte der Übung, denn die Texte nennen Felder. Bei Etappen und Duellen
  sagt ein Satz, dass die eigene Stellung gespiegelt oder gedreht sein kann.
* **Laufende Übung**: bleibt unverändert, Lesen zählt nichts. Der Dialog legt einen Verlaufseintrag an, damit die Zurück-Taste nur ihn schließt und nicht die
  Übung verlässt. Pfeiltasten blättern im Beispiel mit dem Fokus, sonst im ersten sichtbaren; Pos1/Ende nur mit Fokus darin, sonst rollen sie den Text.
* **Bretter** sind reine Anzeige (`pointer-events: none`), sonst hielte chessground jedes Wischen fest, das auf einer Figur beginnt. Kein Vollbild am Beispiel, dort
  fehlten Blätterknöpfe und Kommentar. Rahmen des Dialogs: `.endgame-guide-panel` in `styles.scss`, der Inhalt ist im Vollbild ein Größen-Container (`cqh`).
* **Inhalt ändern**: Züge in SAN mit englischen Buchstaben, `mistake` = der Zug kippt das Ergebnis, `circles` = gemeinte Felder, `circlesBad` = Felder, auf denen
  es schiefgeht (rotes Kreuz), beide Sprachen zusammen. Aussagen über Gewinn, Remis und Zugzahlen
  gegen die Tabellen oder die Endspiel-Datenbank prüfen. `endgame-guide.spec.ts` prüft nur die Form: Jede wählbare Übung hat ihre Einheit, Stellungen sind gültig, Züge spielbar,
  das Ende stimmt, beide Sprachen sind gleich vollständig. Eine neue Übung oder Startstellung ohne Anleitung macht ihn rot.

## Prüfen

`npx ng test app --watch=false --include='src/app/features/endgames/**/*.spec.ts'`; Ansicht: `tools/ui-sweep`, Bereich `endspiele`.

## Figuren auf beiden Seiten (`/endgames/duel/:duel`, 1.218.0)

Eigene Seite (`endgame-duel.component`), eigene Partie-Logik (`endgame-duel.ts`), Einträge in `endgame-duels.ts`. Weiß hat immer die
stärkere Seite; wer die Verteidigung wählt, spielt Schwarz und sieht das Brett von dort. Der Nutzer beginnt.

* **Quelle** (`EndgameOracle`): sagt zu jeder Stellung den Ausgang und zu jedem Zug, was er daraus macht. Dame gegen Turm rechnet der
  Browser selbst (`endgame-queen-rook.ts`, im selben Worker; höchstens Matt in 35, Philidor Matt in 10, im Zugzwang 7; 6000 Stichproben gegen die
  Züge von chess.js ohne Abweichung). Gemessen: 1,6–2,1 s in Node, 2,4 s bis zum Brett im Chromium. Fünf Steine kommen von `GET /api/tablebase` (`docs/api/endspiel-datenbank.md`): zwei Anfragen je
  Zugpaar, gefragt mit Zugzähler 0, damit der Zwischenspeicher trifft. „cursed“/„blessed“ zählt als remis. Weil der Zähler fehlt, kann ein
  solches Remis einen Zug später als Gewinn erscheinen; ändert sich das Urteil, ohne dass jemand einen Fehler machte, gilt das alte weiter (`pin`,
  1.222.2). Ein Zug, der sofort schlägt oder mattsetzt, wird dabei nie umgewertet, und ein verlierender bleibt verlierend, wenn der Weg zum Schlagen (`dtz`)
  samt Zähler unter 100 Halbzügen bleibt. Mindestens ein Zug hält immer. Das alte Urteil gilt nur auf dem Weg, auf dem es entstand, sonst wird neu gefragt.
* **50-Züge-Regel**: Das Urteil kennt ihren Zähler nicht. Dauert das Matt bei bestem Spiel länger, als sie noch zulässt, sagt die Seite das dazu und
  spricht beim Fehler nur vom „theoretischen“ Remis oder Gewinn (`DuelMove.beforeLate`/`afterLate`, `DuelGame.late`). Eine Näherung, ein Schlagzug
  setzt den Zähler zurück. Bei „Trotzdem gewinnen“ bleibt der Hinweis aus, sonst verriete er die Chance.
* **Ausfall oder Drosselung**: Hinweis in der Karte, die Partie bleibt stehen. Die Seite fragt von selbst noch fünfmal (alle 15 s, gebremst
  alle 60 s; auch HTTP 429 der eigenen API zählt als gebremst), danach nur auf Knopfdruck, und der Text sagt das (`given-up`). Jede eigene Aktion
  zählt die Versuche neu. Hinweis und „Wiederholen“ bleiben während der Nachfrage stehen, erst die Antwort ändert sie; bei `given-up` entfällt „Stellung wird
  geprüft“ (1.223.2). Der Knopf räumt den Hinweis sofort weg; läuft gerade eine Nachfrage, fragt er nicht noch einmal (`retry`). `DuelGame.advance()` setzt an derselben Stelle fort. Nur `OracleUnavailable` gilt als Ausfall.
* **Zurücknehmen, während der Bot rechnet**: Er bekommt eine eigene Kopie des Bretts samt Zugfolge; Antwort und Fehler einer überholten `generation`
  verfallen.
* **Fehler** = ein Zug verschlechtert den theoretischen Ausgang. Der Bot wartet dann, „Noch einmal versuchen“ ist der Hauptknopf,
  „Weiterspielen“ der zweite. Am Ende stehen alle Fehler mit den richtigen Zügen da und „Ab dem Fehler noch einmal“.
  Ein Zug, der sofort remis macht (dritte Wiederholung, 50 Züge, Patt), zählt als Remis (1.222.2): Er ist kein Fehler und keine Chance, außer er
  verschenkt einen Gewinn, den ein anderer Zug hielt.
* **Ziel** (`goal`, für die Wertung) folgt aus der Startstellung: gewinnen, Remis halten oder (verloren) durchhalten. Der Satz „Du bist am Zug …“
  kommt aus dem aktuellen Urteil (`task`), nach „Weiterspielen“ also mit dem neuen Ziel.
* **Aufbau** (1.223.2, beide Seiten teilen `endgame-play.component.scss`): Im Dokument stehen Brett, Karte mit Meldung und Knöpfen, Umschalter, Züge, und so
  geht auch die Tab-Taste. Nur ab 900 × 600 px rücken die Umschalter per `order` über die Karte. Nebeneinander ab 900 px, quer schon ab 560 px; unter
  600 px Höhe richtet sich das Brett nur nach der Höhe, damit es ganz im Bild steht. Einspaltig bleiben 400 px der Fensterhöhe für Kopf und Karte frei,
  unter 360 px Breite 440 px (das Brett dort mindestens 200 px, 1.224.1). Die Lagezeile hält den Platz für den Text des eigenen Zugs frei (`data-reserve`,
  `nextTask`), sonst sprängen die Knöpfe bei jedem Zug des Bots.
* **Fokus**: Hatte ein Knopf den Fokus und verschwindet er, geht der Fokus auf die Lage (`endgame-focus.ts`, vor der Änderung aufrufen), nicht auf die
  Zug-Eingabe, sonst öffnete sich am Handy die Tastatur. Lag er auf der Seite, bleibt er dort (1.223.2).
* **Ende**: Matt, Remis oder das erste Schlagen, denn danach steht das Ergebnis fest. Gezählt wird bis zum Matt: gespielte
  Züge der Gewinnerseite plus die, die laut Tabelle noch fehlen. Beim Durchhalten steht das neben der besten Verteidigung; der Bestwert ist
  der kleinste Rückstand darauf.
* **Bot**: verschenkt nie etwas. Gewonnen = schnellstes Matt, verloren = ein sofortiges Remis (dritte Wiederholung, 50 Züge), sonst längster Widerstand (Gleichstand: König und Turm beisammen), remis mit
  der Mehrfigur = König heran und den gegnerischen an den Rand, ohne Tausch und ohne Wiederholung.
* **Startstellungen**: Dame gegen Turm wird ausgewürfelt (zufällig Matt in 12–27, schwer 28–35, dritte Reihe = Turm auf der sechsten Reihe,
  König dahinter, Matt in 18 oder mehr). Für fünf Steine gibt es eine feste Liste `DUEL_POSITIONS`, jede Stellung über die Endspiel-Datenbank
  geprüft, gezeigt in acht Spiegelungen: Philidor, Cochrane (Turm fesselt den Läufer), zweite Reihe und weitere. Neue nur mit derselben Prüfung.
* **Fortschritt** je Art und Seite (`queen-rook-strong-philidor` …); die Übersicht zählt je Seite zusammen.

### Remis halten oder trotzdem gewinnen (1.219.0)

* Turm + Springer gegen Turm (`rook-knight`) kommt dazu; Turm + Läufer hat die Art „Trotzdem gewinnen“ (`anyway`). Das sind dieselben geprüften
  Remisstellungen wie für die Verteidigung, von der anderen Seite; der Bot macht den ersten Zug. Ziel `try`: nur ein Sieg zählt.
* **Stärke** des Bots (`leicht`, `mittel`, `stark`; gemerkt, gilt ab dem nächsten Zug) nur in diesen Remis-Endspielen (`isDrawn`), gesperrt, solange der
  trickreiche Bot spielt (er kennt keine Stufen):
  * verteidigt der Bot, greift er mit Wahrscheinlichkeit „Anteil der falschen Züge × 0,8 / 0,4 / 0,15“ daneben: enge Stellungen kosten Fehler,
    bequeme nicht. Er wählt den falschen Zug, der am spätesten verliert, und nie einen, nach dem sofort etwas geschlagen werden kann;
  * hat der Bot die Mehrfigur, zieht er in 60 / 25 / 0 % der Fälle irgendeinen Remiszug statt den mit dem meisten Druck. Das Remis verschenkt er nie.
* **Am Ende**: gefundene „einzige Züge“ (Stellungen, in denen genau ein Zug das Ergebnis hielt), jede Chance, die der Bot gab, und jeder eigene
  Fehler mit den richtigen Zügen. Während der Partie verrät die Seite eine Chance nicht, erst ihr Verpassen.
* **Quelle der Stellungen**: durch zufälliges Aufstellen gesucht und über die Endspiel-Datenbank geprüft, nicht aus Büchern übernommen.
  Aus der Literatur sind nur die Namen und Aufstellungen Philidor, Cochrane und zweite Reihe.

### Kritische Stellungen und trickreicher Bot (1.220.0)

* **Kritisch** (Art `critical`) heißt messbar: genau EIN Zug hält das Ergebnis, er schlägt nichts, und es gibt mindestens neun legale Züge.
  Danach geht die Übung normal weiter.
  * Dame gegen Turm, Damenseite: die Tabelle ist vollständig durchgezählt. Es gibt bis auf Spiegelungen nur vier solche Stellungen ohne
    Schlagmöglichkeit (Matt in 31 und 32), alle stehen in der Liste.
  * Turmseite: Tausende, sie werden gewürfelt (Remis, ein einziger Zug hält es); im Browser unter einer Sekunde.
  * Fünf Steine: feste Liste, zufällig aufgestellt und über die Endspiel-Datenbank geprüft (rund 280 Anfragen, eine je Sekunde).
* **Was trickreich heißt** (offene Frage aus #35): der Anteil falscher Antworten. Der Bot nimmt unter den Zügen, die sein Ergebnis halten, den,
  nach dem der größte Teil der legalen Züge des Nutzers das Ergebnis verschlechtert (`chooseTrickyMove`). Der Anteil statt der bloßen Zahl, weil
  ein erzwungener Zug (einer von einem) keine Falle ist. Verworfen: Tiefe der Kette einziger Züge und Wahrscheinlichkeit menschlicher Fehler, beides
  bräuchte ein Vielfaches an Anfragen.
  * **Kosten**: nur die besten Kandidaten werden vorausgeprüft, zwölf mit der Tabelle im Browser, zwei über die API (`TRICK_CANDIDATES`; also höchstens
    vier Anfragen je Zugpaar, meist drei, weil das Ergebnis des gewählten danach im Zwischenspeicher liegt; das Limit je Besucher ist 60 in der Minute). Bremst die Datenbank, zieht er ohne Tricks.
  * In verlorener Stellung nur Züge, die mindestens halb so lange halten wie der beste und nichts einstellen.
  * Schalter „Trickreicher Bot“, Vorgabe aus: überall, wo der Bot nicht gewonnen steht. Partien, in denen wirklich ein trickreicher Zug
    fiel (`DuelGame.tricked`; seit 1.222.2 nur, wenn er vom längsten Widerstand bzw. vom meisten Druck abweicht), zählen als gelöst, aber nicht für den Bestwert, denn der vergleicht mit dem längsten Widerstand. Der Schalter allein ändert nichts.
  * Nach einem Fehler steht dabei, wie viele Züge richtig waren, wenn es weniger als die Hälfte waren.
* **Menschlicher Gegner (Maia)**: Schalter bei „Trotzdem gewinnen“. Der Verteidiger zieht dann mit dem Netz des Maia-Sparrings
  (`docs/api/maia-sparring-im-analysebrett.md`), Leicht / Mittel / Stark = 1000 / 1600 / 2200 Punkte auf Lichess, solange die Stellung remis ist; danach wehrt er sich
  mit dem längsten Widerstand. Das Modell (46 MB) lädt erst auf Knopfdruck; ohne es spielt der eingebaute fehlbare Bot. Beim Verlassen der Seite wird es freigegeben.
* **Offen gelassen**: Stellungen aus echten Partien (bräuchte eine Auswertung des Partiebestands) und Gewinne nahe der 50-Züge-Grenze.
