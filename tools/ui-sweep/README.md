# UI-Sweep — alle Seiten rendern, prüfen, vergleichen

Rendert jede Seite aller fünf Oberflächen (RookHub, Turnierseite, KidHub, LeagueHub, ClubHub) in einem echten
Chromium, prüft jede automatisch und vergleicht sie mit dem vorigen Lauf. Gedacht für „wir haben etwas umgebaut —
was sieht jetzt anders aus, und ist irgendwo etwas kaputt?". Kein Teil der CI und keines Images.

```bash
cd tools/ui-sweep
./sweep.sh                                    # Vorgabe: Dev, alle Oberflächen, Handy + Laptop + breit, dunkel, ab- und angemeldet
./sweep.sh --app rookhub --route games        # nur Routen mit „games" im Pfad
./sweep.sh --viewport mobile,laptop,wide --theme dark,light
./sweep.sh --theme light --lang en --viewport tablet   # Zusatzachsen: Design, Sprache, Tablet-Breite
./sweep.sh --area clubhub --auth trainer,empty         # Sonderkonten: ClubHub-Trainer, leeres Konto
./sweep.sh --local --app rookhub              # den lokalen Build (dist/) gegen die Dev-API — vor dem Deploy ansehen
UI_SWEEP_PORT=18400 ./sweep.sh --local …        # zweiter --local-Lauf parallel (Vorgabe-Port 18300 belegt)
./sweep.sh --fast --viewport mobile,tablet,laptop,wide # jede Seite einmal laden, Breiten durch Umstellen (schneller, ohne Touch)
./sweep.sh --compare 20261010_2215_stufe1     # gegen einen bestimmten Lauf vergleichen (Vorgabe: der vorige)
./sweep.sh --no-strips                        # ohne „Gescrollt"-Streifen (schneller; Falz-Messung + Erster Blick bleiben)
./sweep.sh --live-data                        # ohne feste Testdaten (echte Uhr, echter Zufall) — siehe „Feste Testdaten“
./sweep.sh --list                             # Katalog + aufgelöste Adressen, kein Browser
./sweep.sh --base-url                         # nur die Adresse von RookHub in der gewählten Umgebung (für Skripte)
./sweep.sh <dieselben Optionen> --resume <lauf>   # abgebrochenen Lauf fortsetzen — siehe „Abgebrochener Lauf“
./sweep.sh --help
```

Zwei fertige Abläufe darum herum liegen im Skill `/ui-design-check` (`.claude/skills/ui-design-check/`, je mit `--help`):
`selbstpruefung.sh` baut, nimmt einzelne Routen mit `--local` auf und stellt Vorher- und Nachher-Bild nebeneinander;
`basislauf.sh` nimmt nach dem Ausrollen auf Dev unbeaufsichtigt die neue Vergleichsbasis auf.

Ergebnis in `runs/<Zeitpunkt>[_name]/`: **`index.html`** (Übersicht, Filter „nur Auffällige" / „nur Veränderte" /
„nur Falz-Befunde"), `report.json`, `fold-summary.json`, `shots/*.png`, `diff/*.png`. `runs/` ist nicht im Repo.

**Abgebrochener Lauf.** Der Bericht entsteht erst am Ende. Damit ein Abbruch (Speichermangel, Absturz des Rechners)
nicht alles kostet, schreibt der Sweep jede fertige Aufnahme samt ihren Befunden sofort als Zeile nach
`runs/<lauf>/shots.jsonl` (`journal.mjs`). `--resume <lauf>` mit denselben übrigen Optionen übernimmt diese Aufnahmen und
macht nur den Rest; Aufnahmen mit Fehler und solche ohne Bild werden neu versucht, der Bericht trägt `resumed: true`.
Grenzen: `api-calls.json` enthält nur die Anfragen ab der Fortsetzung, `seconds` nur deren Dauer; ein Lauf mit
`report.json` gilt als fertig und lässt sich nicht fortsetzen. Läufe ohne `shots.jsonl` (vor 1.245.2): Skill
`/ui-design-check`, „Abbruch nach den Aufnahmen“.

**Bildvergleich.** Der Vergleich mit dem alten Lauf (`compare.mjs`) läuft in Kindprozessen zu je 200 Bildern, vier
nebeneinander: in einem einzigen Prozess wuchs er bei einem Volllauf auf 23 GB (01.01.2027, nach einem Drittel von
14 424 Bildern). Jedes Ergebnis steht sofort in `runs/<lauf>/diff.jsonl`; bricht der Lauf im Vergleich ab, rechnet
`--resume` nur den Rest. Bilder, die bei der Fortsetzung neu aufgenommen wurden, werden neu verglichen.
Bei Läufen mit `--ui-scale` zählen auch „Erster Blick“ und Streifen: ist nur dort etwas anders, gilt die Aufnahme als
`changed` (`note` nennt das Bild), denn die Ganzseite ist da halb so groß und teils unten leer.

Je Aufnahme entstehen bis zu drei Arten Bilder (alle in `shots/`):

| Bild | Datei | Wofür |
|------|-------|-------|
| Ganzseite | `<route>__<konto>__<ansicht>__<design>.png` (≤ 4000 px hoch) | Pixel-Vergleich mit dem vorigen Lauf |
| Erster Blick | `…__first.png` — genau ein Fenster, oben | Regeln 1–8 (DESIGN.md 4.6); Vorschau in `index.html` |
| Gescrollt | `…__s1.png`, `…__s2.png` … — fensterhoch, 10 % Überlappung, Originalgröße | Regeln 9–13; nur bei Seiten über 2 Bildschirmen, höchstens 8 Streifen + einer am Seitenende; klebende Leisten bleiben sichtbar (gehören zur Prüfung). `--no-strips` lässt sie weg. **Mit `--ui-scale` ≠ 100 schon ab gut einem Bildschirm** (`stripYs`): dort vergrößert die App über den Meta-Viewport, und das Ganzseiten-Bild kommt in halber Auflösung und bei etwa jeder fünften Seite unterhalb der ersten Fensterhöhe leer (01.01.2027: 137 von 706 Boox-Aufnahmen). Gesichtet werden dann „Erster Blick“ und die Streifen (`select.py`, Feld `more`) |

## Tempo: Vorgaben je Umgebung und `--fast`

| Umgebung | Drossel der API je Adresse | `--rate` (Vorgabe) | `--concurrency` (Vorgabe) |
|----------|----------------------------|--------------------|---------------------------|
| `--env dev` | 6000/min (`RateLimiting__PermitScale=20`, bis 1.036.0 2000/min) | 1600/min | 8 |
| `--env prod` | 300/min (bis 1.036.0 100/min; Vorgabe bewusst gelassen) | 70/min | 2 |

Ausdrückliche `--rate`/`--concurrency` gehen immer vor. Die Vorgabe bleibt mit Abstand unter der Drossel, weil die
Server-Minute auch Anfragen von vorher mitzählt (Poller, Nachzügler). Steht Dev (noch) auf `PermitScale=5` (500/min),
ausdrücklich `--rate 400 --concurrency 4` geben — die 429-Pause fängt sonst ab, kostet aber je Treffer eine Minute.

### Zwischenspeicher für wiederkehrende Antworten (`--no-cache` schaltet ab)

Jede Seite fragt beim Start dieselben Dinge (Profil/Rechte, Menü-Sichtbarkeit, Zähler der Glocke …), und jede Aufnahme
ist ein frischer Browser-Kontext. Der Sweep merkt sich deshalb die erste **200-Antwort** einer **GET**-Anfrage, deren
Pfad auf der Erlaubt-Liste `CACHEABLE` (oben in `sweep.mjs`) steht — je **Konto + Sprache + volle Adresse** (mit
Abfrage) — und beantwortet jede weitere gleiche Anfrage, auf allen Seiten des Laufs, direkt aus dem Speicher
(`route.fetch` → `route.fulfill`). Treffer gehen weder an die API noch durch die eigene Bremse; gleichzeitige erste
Anfragen warten auf die eine, die holt. Fehlantworten (≠ 200) werden nie gemerkt.

Auf die Liste gehört nur, was sich innerhalb eines Laufs nicht ändert und nicht die fotografierte Seite selbst
ausmacht — keine Seiteninhalte, nichts, was sich durch das Ansehen ändert (Ansichtszustand, Fortschritt). Je Aufnahme
stehen im Bericht `apiCalls` (echte Anfragen an die API) und `cacheHits` (aus dem Speicher); die Schlusszeile nennt die
Summen. `api-calls.json` im Laufordner listet jede API-Antwort (Seite, Konto, Adresse, Status, `cached`) — Grundlage, um
die Liste zu erweitern.

**`--fast`** (nicht Vorgabe): jede Seite (Route × Konto × Design × Sprache) wird nur EINMAL geladen; alle gewünschten
Breiten entstehen danach auf derselben Seite durch `page.setViewportSize` — kurz warten (400 ms), dann dieselbe
Netzruhe-Regel wie nach dem Laden (höchstens 15 s, keine neue Navigation), nach oben scrollen, die Prüfungen JE BREITE
neu rechnen. Bilder heißen genau wie ohne `--fast`, der Vergleich mit normalen Läufen greift also. Grenzen:

- **Handy-Ansicht nur über die Breite, ohne Touch.** `isMobile`/`hasTouch` lassen sich an einem offenen Kontext nicht
  umschalten; mit `--fast` wird der Kontext deshalb OHNE Handy-Emulation angelegt — kein `(pointer: coarse)`/`(hover: none)`,
  keine Touch-Ereignisse. Der Lauf trägt das im Kopf der Übersicht und im Ordnernamen (`_fast`).
- **Reihenfolge: schmalste Breite zuerst.** Geladen wird in der Handy-Breite, so wie ein Telefon die Seite aufbaut, danach
  wird nur breiter. Gemessen am Bereich `kurse` (mobile + wide gegen einen normalen Lauf): schmal zuerst → alle Handy-Bilder
  pixelgleich, 3 breite Bilder anders; breit zuerst → 6 Bilder anders, und die Handy-Bilder bekamen falsche Funde
  („Seite zu breit", „ragt raus") aus Breiten, die die Desktop-Ansicht beim Laden gesetzt hatte. Fehlalarme auf dem Handy
  wiegen schwerer als ein abweichendes Breitbild.
- **Was beim Laden aufgeht, behält seine Handy-Form**: ein Dialog/Bottom-Sheet, das die Seite beim Öffnen zeigt (z. B.
  „Wie möchtest du Kurse spielen?" im Kurs-Solver), bleibt auch in der breiten Aufnahme ein Bottom-Sheet. Solche Seiten
  sind im Vergleich mit einem normalen Lauf „verändert", ohne dass sich etwas geändert hat.
- Konsole/Anfragen einer Aufnahme enthalten alles seit dem Laden der Seite (auch das der schmaleren Breiten davor).

Voller Lauf `--fast` gegen den normalen (568 Bilder): 514 pixelgleich, 0 Funde nur in einem der beiden; die 54 übrigen
sind Zufallsinhalt (KidHub-Endlos/Sternenjagd, Analyse) und die Puzzle-/Kurs-Löser (Modus-Dialog beim Laden, Handy-Bilder
wenige Pixel kürzer ohne Touch-Emulation).

`--fast` ist für den schnellen Überblick gedacht; für die Abnahme eines Umbaus (Touch, Handy-Emulation) ohne `--fast`.

## Feste Testdaten (`stable.mjs`, `fixtures/`, seit 14.12.2026)

Gleicher Code soll gleiche Bilder geben. Festgehalten ist nur, was nachweislich schwankte (zwei Läufe hintereinander bzw.
Läufe an verschiedenen Tagen); alles andere kommt wie bisher vom Server:

| Quelle | Wie festgehalten |
|--------|------------------|
| Uhr im Browser („heute“, „vor 3 Tagen“, Kalender ab heute) | `Date` beginnt bei jedem Laden bei der Stichzeit (`fixtures/stable.json` → `now`) und läuft normal weiter |
| Zufall im Browser (Sternenjagd, Karten mischen) | `Math.random` mit fester Folge (`seed`) |
| Browser-Stockfish (Linien, Pfeile, Bewertung) | dieselbe echte Engine, aber `go … nodes N` statt Zeit/Tiefe allein (`engineNodes`); Knoten/s und Zeit aus der Knotenzahl; der Sweep wartet auf ihr Ende |
| Zufallspuzzle, Endlos-Vorrat (RookHub, KidHub) | `fixtures/puzzles.json` (Lichess-Puzzles, CC0), das nächstliegende zur verlangten Wertung |
| Kurs „Zufällig“ | `fixtures/course-next.json` (erfundene Linie) |
| Turnierkalender (Liste, Karte, Monat, Eintrag; nur ungefiltert) | `fixtures/tournaments.json` (erfundene Turniere) |
| Spuren des Sweeps selbst („zuletzt gelernt“, letzte Reihenfolge) und „Stand“-Zeiten des Servers | Zeitstempel nach der Stichzeit werden auf sie gesetzt, Reihenfolge fest |
| Leseposition der E-Books | Leser öffnet am Anfang (`progress: null`) |
| Lösezeit neben dem Brett | Anzeige beim Foto auf 0 gehalten (`holdStopwatches`) |
| Gastkennung im Analyseraum | feste Kennung im Gerätespeicher (`storage`) |

**Der Server wird immer wirklich gefragt.** Nur eine 200-Antwort wird ersetzt, und die Konserve liegt ÜBER der echten
Antwort: jeder andere Status geht unverändert an Seite und Bericht; fehlt ein Feld der Konserve in der echten Antwort oder
hat es einen anderen Typ, bekommt die Seite die echte Antwort und der Bericht den Befund „Konserve veraltet“
(`fixture-stale`) — dann hat sich das Antwortformat geändert: Konserve in `fixtures/` nachziehen. `api-calls.json` nennt bei
ersetzten Antworten die Regel (`fixed`). Neue Regel: `RULES` in `stable.mjs`, mit `why`; keine Namen, Tokens oder
Buchtexte in `fixtures/`.

**Nicht mehr zu sehen** sind dadurch Fehler, die am INHALT dieser Antworten hängen (ein kaputtes Zufallspuzzle, ein falsches
Datum im echten Turnierkalender, überlange echte Turniernamen) und alles, was nur an einem anderen Tag auffällt.
Dafür ab und zu ein Lauf mit **`--live-data`** (Ordner `…_livedata`, wird nur mit seinesgleichen verglichen).

**Erneuern** (z. B. halbjährlich, oder wenn die Stichzeit zu weit zurückliegt — Testdaten, die nach ihr entstanden sind,
gelten als „gerade eben“):

1. `fixtures/stable.json`: `now` auf den heutigen Tag, 08:00 UTC; `engineNodes` nur ändern, wenn die Linien zu flach sind.
2. Puzzles nur bei geändertem Format: `POST /api/puzzles/random-batch` mit Fenstern von 600 bis 2800, Antwort nach
   `fixtures/puzzles.json` (eine Zeile je Puzzle, nach Wertung sortiert).
3. `node --test`, dann ein Lauf — er ist einmalig überall dort „verändert“, wo ein Datum steht, und ab da die neue Basis.

Gegen Zufall beim Fotografieren selbst (gilt auch mit `--live-data`): nach jedem Bedienschritt zählt die Netzruhe neu,
Bilder mit `loading="lazy"` im Bild werden fertig geladen, und eine Kurzmeldung, die beim Laden aufging, darf ablaufen
(`pictureReady`, höchstens 8 s). Wechselt während des Ladens das Netz des Rechners (`ERR_NETWORK_CHANGED`, z. B. weil ein
Docker-Netz neu entsteht), wird die Seite einmal neu aufgenommen.

## Vorgabe-Lauf und Vollständiger Lauf

Die **Vorgabe** (`./sweep.sh` ohne Achsen-Optionen) ist der tägliche Blick: Handy + Laptop + breit (seit der
Falz-Prüfung, vorher Handy + breit — die Zeiten unten sind noch mit zwei Ansichten gemessen), dunkel, Deutsch, abgemeldet +
normales Konto. Gemessen 11.10.2026 auf Dev (400/min, 4 gleichzeitig): `--auth anon,user,admin` = 568 Aufnahmen in
10½ min (Bildteil 631 s, 0 Pausen wegen 429; 33 Bilder von der eigenen Bremse bis 43 s gehalten — die 400/min sind die Grenze),
mit `--fast` 284 Seitenladungen in 6¼ min (371 s). Vorher (80/min, 2 gleichzeitig) ~35 min für ≈ 300 Aufnahmen. Alles Weitere sind Zusatzachsen, die nur auf Zuruf mitlaufen:

| Achse | Werte | Vorgabe |
|-------|-------|---------|
| `--viewport` | `mobile` (390 × 844), `tablet` (820, Touch), `laptop` (1366 × 768), `wide` (1920 × 1080), `ultrawide` (3440 × 1440, 21:9 — nur auf Anforderung), `boox` (960 × 1280, E-Ink-Tablet Boox Tab X C — mit `--theme eink`) | `mobile,laptop,wide` (die drei Falz-Ansichten aus DESIGN.md 4.6) |
| `--ui-scale` | UI-Größe je Gerät (`rookhub_ui_scale`): `100`, `125`, `150`, `175`, `200` — mit `--viewport boox` zeigt `200` das Boox wie beim User; Aufnahmen tragen `__s200` | `100` |
| `--theme` | `dark`, `light`, `eink` (E-Ink-Modus: hell + `rookhub_eink`=1, `themes.mjs`) — RookHub/Turnier/LeagueHub/ClubHub über `rookhub_app_theme` + Cookie `rookhub_theme`; KidHub hat nur sein helles Design | `dark` |
| `--lang` | `de`, `en`, `hr`, `hu` … — Cookie + localStorage `rookhub_lang` (so wählt `LocaleService`), Browser-Sprache passend. LeagueHub und ClubHub sind fest deutsch, KidHub zeigt nur seine Kindersprachen | `de` |
| `--auth` | `anon`, `user`, `admin`, `empty`, `trainer` | `anon,user` |

Bilder mit `--lang` ≠ `de` tragen die Sprache im Dateinamen (`…__light__en.png`); deutsche heißen wie vor der
Sprach-Achse, damit der Vergleich mit älteren Läufen weiter greift.

**Vollständiger Lauf** (vor einem großen Umbau-Tag, ≈ 1 700 Aufnahmen, mehrere Stunden — am besten in Teilen nach
`--app` oder `--area`, sonst bremst die Drossel alles):

```bash
./sweep.sh --auth anon,user,admin,empty,trainer --viewport mobile,tablet,laptop,wide --name voll-dunkel
./sweep.sh --auth anon,user --viewport mobile,wide --theme light --name voll-hell
./sweep.sh --auth anon,user --viewport mobile --lang en --name voll-en
```

## Was geprüft wird (`checks.mjs`)

- **Seite zu breit** — das Dokument scrollt waagerecht.
- **ragt raus** — sichtbare Elemente reichen über den Fensterrand, ohne dass ein Vorfahre sie einfängt; der Text nennt die
  überstehende Kante („beginnt bei -4px“ links, „reicht bis 420px“ rechts).
- **Text abgeschnitten** — ein Element schneidet ab (`overflow: hidden`), sein Text ist breiter, keine Auslassungspunkte.
- **Text buchstabenweise gestapelt** — eine gequetschte Spalte: ab vier Zeilen mit im Schnitt höchstens drei Zeichen.
- **Dialog/Menü ragt hinaus** — offene Overlays: Fläche außerhalb des Fensters, waagrecht scrollender Inhalt, Bedienelemente
  außerhalb, zu denen man nicht scrollen kann.
- **Schlüssel statt Text** — sichtbarer Text wie `games.review.title` (Namensräume aus `public/i18n/en.json`), auch in
  `placeholder`, `title`, `aria-label` und `alt` (das Attribut steht dann in Klammern dahinter).
- **lädt noch** — nach dem Laden steht noch ein Ladekreis.
- **noch geladen** (`not-ready`, Werkzeug-Befund) — vor dem Foto (nach dem Laden UND nach jedem Breitenwechsel) wartet
  der Sweep zusätzlich zur Netzruhe höchstens 10 s, bis die Hülle übersetzt ist (kein Text wie `nav.help` außerhalb von
  `<main>` — dieselbe Erkennung wie „Schlüssel statt Text“) und hinter dem ersten `router-outlet` die Seiten-Komponente
  steht (alle fünf Hüllen tragen genau eines direkt in `<main>`). Fehlt die Seite danach noch, steht statt „Schlüssel
  statt Text“ dieser Befund — das Bild ist zu früh, nicht die App kaputt (Fehlbefund 29.10.2026: 4 von 2 232 Seiten
  unter Last leer mit `nav.help`, `legal.privacy.link` … in der Fußzeile). Steht die Seite und nur die Hülle zeigt nach
  10 s Schlüssel, bleibt es ein echter i18n-Befund. `shellWaitMs` im Bericht = so lange wurde gewartet (ab 300 ms).
- **Konserve veraltet** (`fixture-stale`) — das Antwortformat passt nicht mehr zu den festen Testdaten, siehe dort.
- **Konsole / Anfrage** — Konsolenfehler, Ausnahmen, API-Antworten ab 400, abgebrochene Anfragen.
  **Erwartete Fehlantworten** je Route (`expectedFailures` in `routes.mjs`, RegExps auf die Berichtszeile
  `GET /api/… → 404`) zählen nicht: z. B. der Turnierkalender fragt mit `GET /api/tournaments/{chessResultsId}`, ob ein
  Turnier schon importiert ist (404 = nein), die Partiekorrektur in LeagueHub mit `…/games/{id}/sheet`, ob ein Formular
  aufbewahrt ist. Treffer stehen im Bericht unter `expectedFailed`; Zustände erben die Liste ihrer Route. Eng fassen
  (Methode, Pfad, Status) und im Katalog die Stelle im Frontend nennen, die den Fehler absichtlich abfängt. Dieselbe Liste
  gilt für abgebrochene Anfragen (`GET /api/… — net::ERR_ABORTED`): holt eine Seite zwei Dinge gemeinsam (`forkJoin`) und
  das erste kommt mit 404, bricht RxJS das zweite ab — z. B. `/cg/ungueltig/summary`. Auch dann nur das Paar nennen.
  **Erwartete Konsolenfehler** je Route (`expectedConsole`, RegExps auf den ganzen Text) nur für Meldungen einer fremden
  Bibliothek, die Nutzer nicht trifft: `unload is not allowed` von epub.js an den beiden EPUB-Zeilen. Nie global — ein
  eigener `unload`-Aufruf anderswo soll auffallen.
- **Auflage neben dem Brett/Feld** (`board-overlay`, `board-checks.mjs`, 08.12.2026) — jedes sichtbare chessground-Brett
  (höchstens 12 je Seite) wird vermessen: Figuren, Feldmarkierungen und Pfeilebene, Feldrahmen (Ein-Klick, Auswahl, Vorzug),
  Umwandlungs-Auswahl, Ergebnis-Schleier und Bewertungsleisten müssen auf 1 px genau zum GEZEICHNETEN Brett passen. Gemessen
  wird nach den ersten beiden Bildern zweimal: wie die Seite steht und mit einer um höchstens 8 px verengten Brettkomponente
  (Breite ≡ 7 mod 8, dort ist die Rundung von chessground am größten); danach steht alles wie zuvor. `board` im Bericht =
  Zahl der Bretter und Messungen. Auflagen, die erst nach einer Bedienung da sind, kommen über die Zustände `--auflage-*`.
  Gezielt: `./sweep.sh --route auflage- --no-strips`, dazu einmal mit `--ui-scale 150`. NICHT abgedeckt: Vollbild,
  Pixeldichte ≠ 1, das eigene Brett des LeagueHub-Editors (kein chessground), Flashcard-SVGs, Diagrammzonen im PDF-Leser.
- **Kachel nicht ganz klickbar** (`tile-hit`, `tileChecks` in `checks.mjs`, 24.12.2026) — je sichtbarer `.rh-tile` mit
  freigegebenem Hauptziel (höchstens 24 je Seite) prüft `elementFromPoint` die Mitte und ein 5×5-Raster: jeder Punkt muss
  das Hauptziel (`rh-tile-target`), ein Nebenelement oder eine Kachel darin treffen (DESIGN 5.2). Nicht gezählt werden
  Punkte unter festen und klebenden Leisten, außerhalb des Fensters oder eines abschneidenden Kastens. Schlanke Fassung
  von `src/app/testing/tile-hit.ts`: Ecken, Textstellen und die Mitte der Nebenelemente prüfen nur die Specs. Seltene
  Zustände dazu in `states.mjs`: `dashboard--woodpecker-bereit`/`-pause`, `repertoires--offline` (gestellter Ausfall mit
  Vorrat im Speicher), `ebooks--sammlungskarte`, `weekly--bestenliste` — diese sind gestellt (`mock`), es liegen dafür keine Daten auf Dev. Dazu ohne `mock`, mit
  den festen Orten aus `stable.mjs`: `tournaments-calendar--karte-popup`, `--karte-popup-turnier`, `--karte-popup-zurueck` (zurück zur Liste)
  und `--kalender-karte`. `tiles` im Bericht = geprüfte Kacheln.
- **weitergeleitet** — die Seite landete woanders (z. B. auf der Anmeldung).

### Erster Blick und Scrollen (DESIGN.md 4.6, ohne Modell gemessen)

Je Aufnahme (in jeder Ansicht) misst der Sweep im Browser (`foldTop`/`foldScroll`) und bewertet in Node (`foldFindings`).
Schwellen stehen als `FOLD` oben in `checks.mjs`, Messwerte im Bericht unter `fold`:

| Art | Klartext | Regel | Messung |
|-----|----------|-------|---------|
| `fold-below` | Hauptsache unter der Falz | 2 | Oberkante der Hauptsache ≥ Fensterhöhe (Knopf: Unterkante > Fensterhöhe), Seite oben |
| `fold-lead` | Vorlauf zu hoch | 3 | Oberkante der Hauptsache > 40 % der Fensterhöhe (`leadPct`) |
| `fold-banners` | mehrere Banner über der Hauptsache | 6 | > 1 sichtbares Element über ihr mit Klasse `banner/notice/hint/alert/warn/gate` (als Wortteil) oder `role=alert/status`, mind. 20 px hoch und mit eigener Fläche (Hintergrund oder Rahmen — bloßer Erklärtext wie `p.hint` zählt nicht); Formularfeld-Hinweise und `app-help-hint` zählen nicht |
| `fold-sticky` | klebende Leisten zu hoch | 9 | nach Scrollen um einen Bildschirm: zusammenhängendes Band fixer/klebender Elemente ab oben (≥ halbe Fensterbreite) > 64 px Handy/Tablet, > 72 px Laptop/breit (`stickyTop`) |
| `fold-covered` | unten verdeckt | 10 | am Seitenende: ein fixes/klebendes Element in der unteren Fensterhälfte überdeckt Inhalt (Text, Knopf, Feld, Bild, Brett) |
| `fold-long` | Seite lang | 11 | ≥ 6 Bildschirme (`screens` = scrollHeight / Fensterhöhe) — **Hinweis**, zählt nicht als Auffälligkeit |
| `fold-too-long` | Seite zu lang | 11 | ≥ 12 Bildschirme |
| `fold-main-missing` | Hauptsache nicht gefunden | 1 | kein `main`-Selektor trifft — **Katalog-Hinweis**, kein Fehler der Seite (Selektor in `routes.mjs` nachziehen); entfällt bei Weiterleitung (Anmeldung, fehlendes Recht) — dort steht „weitergeleitet" |

Die **Hauptsache** je Route steht in `routes.mjs` als `main` (Selektor oder Liste, der erste mit sichtbarem Treffer gilt;
Listen: der erste Eintrag, mit Rückfall auf Leer-/Fehlerzustand). `main: null` = bewusst ohne (reine Textseite) — dann
nur Banner-unabhängige Messungen. `foldExempt: true` (Vollbild-Brett, Dialoge, Druckansicht Aufgabenblatt) misst und
fotografiert, meldet aber nur die Seitenlänge. Gemessen wird nur das Scrollen des Dokuments; Seiten, die in einem eigenen
Kasten scrollen, wirken „1 Bildschirm" lang.

`fold-summary.json` zählt die Falz-Befunde je Art × Ansicht × Oberfläche, listet jede Aufnahme mit Falz-Befund (Route,
Ansicht, Konto, Messwerte, Erster-Blick-Bild) und die Zahl der Bilder (Ganzseite, Erster Blick, Streifen).

Die Prüfungen ersetzen das Hinsehen nicht — Gestaltung („wirkt das gut?") sieht nur ein Mensch bzw. Claude.

## Routen und Testdaten

- **`routes.mjs`** ist der Katalog. Neue Seite in einer App → dort eintragen (`auth`: `any` = ab- und angemeldet,
  `user` = nur angemeldet, `anon` = nur abgemeldet; `roles: ['admin']` engt weiter ein — die Admin-Reiter
  `/admin?tab=<key>` sieht nur das Admin-Konto, Zustände erben das). Platzhalter `{name}` kommen aus `seed.mjs`.
  Eigene Zeilen bekommen auch Ansichten, die nur eine Abfrage öffnet (`?tab=`, `?art=`, `?aufstellungen=1`, `?blind=1`,
  `?section=delete`, `?authRequired=1`) und die Fehlerseite jeder Teilen-Route (`…/ungueltig`).
- **`routes-coverage.test.mjs`** hält den Katalog vollständig: jede Angular-Route aller fünf Oberflächen braucht eine
  Zeile (eine Route reicht im Quelltext bis zum nächsten `path:`, reine Weiterleitungen zählen nicht, Funktionsziele schon);
  Kind-Routen (`children`/`loadChildren`) oder weitere `*.routes.ts` lassen den Test scheitern, bis der Abgleich sie
  versteht; und jeder `?tab=`-Reiter aus dem Quelltext (`TAB_PAGES`: Admin, Trainingsziele, Freunde, Turnier) braucht eine
  Zeile mit genau diesem `tab` oder einen Zustand, der ihn anklickt.
- **`stable.mjs`** + `fixtures/` halten schwankende Daten fest („Feste Testdaten“ oben).
- **`seed.mjs`** sucht die Parameter über die API des Kontos `claude-dev` und legt fehlende an (eine Partie, ein
  Aufgabenblatt mit Teilen-Link, eine Rekonstruktion, eine geteilte Repertoire-Linie, ein
  „Prep: …“-Repertoire für „Frühere Vorbereitungen“ auf `/prep` (nur Admin-Konto), für das normale
  Konto einen eigenen Kalkulationskurs „Kalkulation (ui-sweep)", eine offene LeagueHub-Einlesung — alle mit „ui-sweep" im Namen, beim nächsten Lauf
  wiedergefunden; Ausnahme ist die Vorbereitung: der Server erkennt sie am Namen „Prep: …“, „ui-sweep" steht dort in der Beschreibung; einmalig wird die Partie zur Analyse eingeworfen). `repertoireId` ist nie eine Vorbereitung (`pickRepertoire`). Gefundene Werte merkt sich `runs/params-dev.json`;
  das Zufallspuzzle und der LeagueHub-Teilen-Link werden von dort weiterbenutzt. Den Teilen-Link EINER Vereinspartie
  (`clubGameLinkToken` für `/cg/…`, 0.939.0) legt der Seed per `POST /api/league/club/games/{id}/share` an — bevorzugt an
  einer Partie mit fertiger Zusammenfassung — und benutzt ihn weiter, solange er gilt. Ebenso den Link auf EINE Ligapartie
  (`leagueGameShareToken` für LeagueHub `/partie/…`, `POST /api/league/game-share` an der gespielten Runde, erstes Brett mit Partie). Fehlt ein Parameter (kein Freund,
  keine Kinderkurse auf Dev), wird die Route übersprungen und in der Übersicht unter „nicht auflösbar" genannt.
- **Rollen** (`--auth`): `admin` = das Admin-Konto `claude-dev` (`ROOKHUB_DEV_USER`/`_PASSWORD`),
  `user` = ein normales Konto ohne Sonderrechte (`ROOKHUB_DEV_PLAIN_USER`/`_PASSWORD`), `empty` = ein frisch registriertes
  Konto ganz ohne Daten für die Leerzustände (`ROOKHUB_DEV_EMPTY_USER`, `claude-dev-empty`), `trainer` = ClubHub-Trainer
  (`ROOKHUB_DEV_TRAINER_USER`, `claude-dev-trainer`: Rolle „ClubHub-Trainer (ui-sweep)" mit `club.trainer` über die
  gleichnamige Gruppe, als Konto mit Zugriff der ersten ClubHub-Gruppe zugeteilt — `ensureTrainer` in `seed.mjs`, bei
  jedem Lauf mit `trainer` nachgezogen). Die drei Konten werden beim ersten Gebrauch auf Dev registriert und an
  `~/.config/rookhub/dev-claude.env` angehängt (`ACCOUNTS` in `sweep.mjs`). Konto-eigene Parameter (Partie, Repertoire,
  Kurs, Einlesung … — `OWNED_PARAMS`) kommen für `user` aus den eigenen Daten (`runs/params-dev-user.json`); `empty` und
  `trainer` haben keine, ihre Routen damit entfallen still („ohne eigene Daten"); der Trainer bekommt Kind und Gruppe aus
  SEINER Sicht (`TRAINER_PARAMS`). `anon` überspringt Routen, die ein Konto voraussetzen (`ANON_SKIP`).
- **E-Books** (`ebookId`, `ebookDiagramId`): beide Leser-Routen laufen in allen Rollen, auch abgemeldet. Der Seed nimmt
  das Sweep-PDF „ui-sweep" bzw. ein PDF-Buch mit fertig erkannten Diagrammen, dessen Datei auf Dev lädt (das vom
  letzten Lauf, sonst ein schon für alle freigegebenes, sonst das kürzeste), gibt es über das Admin-Konto
  ZUSÄTZLICH für die Gruppe „Everyone" frei und prüft mit den Ausweisen aller Rollen des Laufs (plus abgemeldet), dass
  `GET /api/ebooks/{id}` 200 liefert — sonst „nicht auflösbar". Folge: auch das leere Konto sieht in `/ebooks` diese
  Bücher statt des Leerzustands. Für diese beiden werden EPUB-Bücher nicht genommen (früher fehlten auf Dev Kapiteldateien).
  Seit 0.878.1 zwei EPUB-Leser, ebenso für alle freigegeben: `ebookTranslatedId` (EPUB mit fertiger Übersetzung ins
  Englische, Original und Übersetzung öffnen sich als Ordner — Route `ebooks-uebersetzt`) und `ebookGamesId`
  (Partiensammlung „My 60 Memorable Games“, sonst ein EPUB mit Diagrammen — Route `ebooks-partien`). Dev hat keine
  verknüpften Partien: fehlen sie, hängt der Seed EINE Sweep-Partie („ui-sweep“) an die ersten drei Diagramme
  (`PUT /api/admin/ebooks/{id}/games`) und setzt den Startmodus des Bretts auf „Partie“ wie Prod #2250. Erwartet:
  epub.js fragt `META-INF/com.apple.ibooks.display-options.xml` ab (404, `EPUB_PROBE_404`). Lange Zugangs-Token im Pfad
  stehen im Bericht als `…`.
- **Engine-abhängige Parameter** (`analysisId`, `analyzedGameId`, `analyzedShareToken`, `comparisonId`): der Seed stößt
  „Partie analysieren" an der Sweep-Partie bzw. einen Zugvergleich an, sobald Dev eine Engine hat
  (`/api/game-analyses/guess/status`), und nimmt nur FERTIGE — fertig ist eine Analyse erst nach Minuten, also beim
  nächsten Lauf. Ohne Engine (Stand 11.10.: keine Registrierung auf Dev) sagt `--list` das als Grund an.
- **LeagueHub-Einlesungen**: Dev liest Formulare nicht selbst (`Scoresheet:Reader=external`, der Watcher schaut nur auf
  Prod) — ein hochgeladenes Testbild (`ui-sweep-formular.png`, ein gezeichnetes Blatt) bleibt „wartet aufs Einlesen"
  stehen, ohne Schlüssel. Je Konto eine (`scanId`, wird wiedergefunden), dazu eine anonyme über den Teilen-Link
  (`shareScanKey`, gemerkt in `runs/params-dev.json`). Die Seite zeigt eine laufende Uhr.
  Ohne Konto sind je Adresse höchstens drei offen (`tooManyOpen`), und auf Dev bleibt jede offen: eine neue legt der Seed
  nur an, wenn die Nachfrage (`…/scans/lookup`) sicher „gibt es nicht mehr“ sagt; meldet das Hochladen `tooManyOpen`,
  verwirft das Admin-Konto die Sweep-eigenen anonymen Einlesungen des Vereins (`ui-sweep-formular.png` über den
  Teilen-Link — deren Schlüssel sind verloren) und lädt einmal neu hoch. Verworfene zählen erst ab API 0.941.6 nicht mehr mit.
  `--env prod` rendert nur abgemeldet und legt nichts an.
- **Bestand des normalen Kontos**: `node seed-user.mjs` gibt ihm, was ein Nutzer auf Prod typischerweise hat — Kurse über
  eine Gruppe (drei angepinnt, drei angefangen), vier Repertoires, eigene Partien, ein Aufgabenblatt, Trainingsziel,
  Puzzle-Versuche, einen Endlos-Lauf, eine Freundschaft; LeagueHub als Mitglied Schwaz (Rolle „Verein Schwaz"),
  KidHub-Fortschritt und ein verknüpftes ClubHub-Karteiblatt; für die analysierte Partie eine Zusammenfassung (fordert
  an und liefert `SUMMARY_MD` aus states.mjs ab, sobald Dev die Analyse samt Fehler-Vergleichen für bereit hält — bis
  dahin bleibt sie „angefordert“). Wiederholbar, nur Dev.
- **Live-Bretter** (`liveTournamentId`, `liveRound`, `liveTeam`, `liveAdd`, `liveExt`, `liveGameKey`, `liveViewToken`, 1.033.0):
  die 1. Bundesliga (chess-results 1404438), auf Dev mit ihrer Lichess-Übertragung verknüpft, in der ersten FERTIGEN Runde —
  stabile Bilder, Lichess nur einmal (der Hub merkt sich fertige Runden). Der Seed liest den ersten Schnappschuss des
  Runden-Stroms (Mannschaft mit „Schwaz“, ein Brett einer anderen Begegnung für `add=`, die erste Partie für
  `/analysis?live=`), nimmt als fremdes Brett die WM-Partie `fnmEB1kH.RD8sbYw1` und legt mit dem Admin-Konto EINE geteilte
  Ansicht `/live/{token}` an (wird weiterbenutzt, solange es sie gibt — Admin = Besitzer, die übrigen Rollen Zuschauer).
  Nicht verknüpft → „nicht auflösbar“ (verknüpfen: `PUT /api/live-boards/1404438/link`). „Nur ein Zug“ und der Pfeil von
  „Besten Zug zeigen“ erscheinen nur an LAUFENDEN Partien — in der fertigen Runde nur am fremden Brett, wenn es gerade läuft.
- **Offene Ströme** (Server-Sent Events, Live-Bretter): sie zählen nicht als laufende Anfrage (sonst wartete jede Seite die
  vollen 60 s); stattdessen wartet der Sweep auf `ready` der Route (höchstens 15 s, erster gezeichneter Stand). Höchstens
  1 Seite mit Strom gleichzeitig (`STREAM_PAGES` in `sweep.mjs`): die API erlaubt je Adresse 6 Ströme
  (`LiveBoards:MaxStreamsPerIp`) — mit 8 Browsern gab es am 26.11.2026 54 Pausen wegen 429 und Bilder mit Ladekreis.
  Dasselbe `ready` brauchen Seiten, die ihren Inhalt im Browser rechnen (Endspieltabelle im Web Worker, z. B.
  `/endgames/duel/queen-rook`): ohne Netzanfrage hielte der Sweep sie sofort für fertig und fotografierte den Ladekreis.
- **Platzhalter in Bedienschritten**: `{name}` im `text` eines `fill`-Schritts (states.mjs) wird wie in der Adresse ersetzt —
  z. B. `{clubDupPgn}`, das PGN einer vorhandenen Vereinspartie für den Dubletten-Zustand der LeagueHub-Übersicht.
- **Browser**: das von Playwright gecachte Chromium (`~/.cache/ms-playwright/chromium-*`) oder `CHROME_BIN`.

## Zustände nach einer Bedienung (`states.mjs`)

Der Katalog fotografiert jede Seite so, wie sie nach dem Laden aussieht. `states.mjs` ergänzt Zustände, die erst durch
Bedienen entstehen — offene Menüs und Dialoge, andere Reiter, Formularfehler, das Brett nach einem Zug. Jeder Zustand
hängt an einer Katalog-Route (`of`), lädt dieselbe Adresse, führt seine Schritte aus (`click`, `fill`, `press`, `hover`,
`blur`, `waitFor`, `wait`, `move: 'e2e4'`) und wird als eigene Aufnahme `<Route>--<name>` fotografiert; `expect` prüft,
dass er erreicht ist (sonst Befund „Zustand nicht erreicht“, ein gescheiterter Schritt „Bedienschritt gescheitert“).
Zustände laufen im normalen Lauf mit (auch bei Breitenprüfungen mit `--ui-scale` nötig: die Stockfish-Zeile im laufenden Endlos-Lauf fehlte sonst); `--no-states` lässt sie weg, `--states-only` nimmt nur sie. Sie schreiben nichts:
Dialoge werden geöffnet, nie bestätigt; Formulare scheitern höchstens absichtlich. Mit `--fast` lädt jeder Zustand
seine Seite selbst (Umstellen der Breite würde Menüs schließen).
Sicherheitsnetz: während eines Zustands beantwortet das Werkzeug jede schreibende API-Anfrage (außer `/api/auth/*`)
selbst mit 200 und dem gesendeten JSON-Körper (sonst `{}`) — „Aufgeben“, ein Zug angemeldet oder der Endlos-Start
erreichen den Server nicht. Ausnahmen (`writeDecision` in `states.mjs`): POSTs, die nur lesen (`READ_POSTS`, Puzzle-Vorrat
für Endlos), gehen durch; Adressen in `once` eines Zustands gehen einmal je Rolle/Sprache zum Server, danach wird die
Antwort wiedergegeben (Fehlanmeldung — sonst Anmelde-Drossel 429).
Gestellte LESE-Antworten (`mock` eines Zustands, 30.11.2026): für Zustände, die Dev-Daten nicht hergeben, beantwortet
das Werkzeug passende GETs selbst — `{ path, body }` fest, `{ path, patch }` als geänderte Kopie der echten Antwort
(Kopfzeile `x-ui-sweep: mock`, nie zwischengespeichert, nicht im API-Protokoll). Genutzt für die Laufanzeige
„Update läuft – noch N von M“ (`repertoires--update-laeuft`, `courses--update-laeuft`: Status mit `running`), die
(!)-Markierung „braucht neuen Import“ (`…--veraltet`: erste Karte der Liste gestellt) und die Zusammenfassung mit Text
an der analysierten Partie (`games-analyzed-summary--mit-text`, Bewertungsleisten aus der echten Analyse).
Mit `method: 'POST'` (nur mit festem `body`) auch eine schreibende Anfrage, deren Antwort die Seite auswertet
(`games-analyzed--tiefe-analyse`), ebenso `method: 'PUT'`: Zustände an `/endgames`-Seiten, die angemeldete Konten sehen, brauchen
`ENDGAME_SYNC` (Fortschritts-Abgleich — das Echo des Rumpfs hat kein `own`, die App bräche ab); die Ligatabelle mit Endplatz-Prognose kommt gestellt, solange die Dev-Ansichten keine haben.
Buch-Löser (1.056.0/1.056.1) an der festen Aufgabe `puzzles-book-matt` („Mate in 2“, seed.mjs `bookPuzzleMateId` über die
FEN): abseits, aber auf Gewinn → Tipp + „Zurück zur Lösung“ (`--abseits-gewinn`, wartet auf den Browser-Stockfish) und
anderer Mattzug (`--auch-matt`). Woodpecker nutzt denselben Löser, seine nächste Aufgabe ist aber nicht planbar — kein
eigener Zustand. Buchbrett-Modus „Baum“: `ebooks-partien--baum` (seed.mjs legt dem Buch einen kleinen Baum an).
E-Books (Stand 29.10.2026, 0.878.1): Filter-Komponente offen (`filter-offen`, mit Sprach- und „Übersetzung: Englisch“-Chip),
Schlagwort + Sprache gesetzt und zugeklappt (`filter-aktiv`: Chips, Zähler am Knopf, Gesamtzeile), Übersetzungsfilter an
(`filter-uebersetzung`), Admin: „Buch-Übersetzungen“ (`uebersetzungen`) und ⋮ einer Karte mit „Als Nächstes ins Englische
übersetzen“ (`karte-uebersetzen`, nach Sprache „Unbekannt“ gefiltert); Leser: Sprachmenü „Original / Englisch“
(`ebooks-uebersetzt--sprache`, `--englisch`), kompakte Zugtabellen im Kapitel-iframe (`ebooks-partien--zugtabellen`,
`expect` mit `internal:control=enter-frame`) und Brett-Modus „Partie“ (`ebooks-partien--partie`). Filter setzen schreibt
nur Adresse + Sitzungsspeicher.
Dialoge (Stand 28.10.2026, 91 Zustände, davon 40 Dialoge aus der Runde „Dialoge“): je Dialog ein Zustand, `expect` auf
den Titel IN der Dialog-Komponente (`dlg('app-…-dialog')`), nicht nur auf `mat-dialog-container`. Abgedeckt u. a. PGN
hochladen, Roast, Analyse-Verlauf, Züge vergleichen, Tiefe Analyse, Markieren-Notizen, Lc0-Knoten (admin), Repertoire
anlegen/bearbeiten/teilen/Teilauswahl, Übungszyklen, Kurs anlegen/importieren/verknüpfen/Themen, Kapitel anlegen,
Wochenpost aus Kapitel, Kalkulation (Ausgabe, Verteiler, Einstellungen, Zeit, Ergebnis), Puzzle teilen/Einstellungen,
Endlos-Hilfe, API-Token, Konto sperren (admin), E-Book bearbeiten/Sichtbarkeit/Sammlung/Stellung korrigieren, Turnier
teilen/Mannschaft/Kalenderkarte/fehlt melden/Suchprofil/Eintrag melden/Spieler verfolgen. Bewusst NICHT: Dialoge, die
erst nach einer schreibenden Aktion mit Serverantwort aufgehen (Linie teilen, Reset-Link — gestellt käme ein leerer
Link), oder für die Dev-Testdaten fehlen (Kurs teilen: kein eigener Kurs; Wochenpost-Aufschlüsselung: keine
Teilnehmer; gemerkte Stellungen/Analyseauftrag; Formularfoto; markierte Stellungen in LeagueHub; Hintergrund-Engine;
Mit/ohne Engine-Wahl braucht eine freie Engine oder `?ask=1`; langer Kurs-Kommentar; Langlöser; laufende Stoppuhr;
Doppelklick auf eine diagrammfreie Buchstelle).
Spielweise: jeder Lauf legt „Einfachmodus“ in `rookhub_solve_modes` — ohne die Wahl verdeckte der Spielweise-Dialog JEDE
Aufnahme von Puzzle- und Kursseiten (frischer Speicher = erster Besuch). Den Dialog selbst zeigt der Zustand
`rookhub__puzzles-puzzleId--spielweise` (`fresh: true`).

## Andere Browser (`--browser webkit|firefox`)

WebKit (die Engine von Safari) und Firefox laufen im offiziellen Image `mcr.microsoft.com/playwright:v<Version>-noble`
(Version = `playwright-core` aus `node_modules`): lokal fehlen dafür GTK-/GStreamer-Bibliotheken, die nur root
installieren kann. Das Werkzeug startet dort `playwright run-server` (`--network host`, damit Dev und `--local`
erreichbar sind), verbindet sich per WebSocket und räumt den Container am Ende weg. Firefox kennt keine Handy-Emulation
(`isMobile`) — dort nur Breite und Touch. Bilder heißen gleich, der Ordner trägt `_webkit`/`_firefox`.
Emoji: `sweep.sh` kopiert beim ersten Mal „Noto Color Emoji“ aus demselben Image nach `~/.local/share/fonts` — ohne
Emoji-Schrift zeigte das lokale Chromium Medaillen und Sterne als leere Kästchen.

## Vergleich

Je Bild ein Pixel-Vergleich (`pixelmatch`) mit dem vorigen Lauf derselben Art (dev/prod, lokal/deployt).
Unter 0,05 % abweichende Pixel gilt als gleich. Zufalls- und Zeitinhalte sind festgehalten („Feste Testdaten“);
was sich auf Dev wirklich ändert (Analysen, CI-Läufe, neue Testdaten), ist weiterhin „verändert“.

## Gleichartige Seiten (`similar-pages.mjs`)

Der Pixel-Vergleich sieht nur EINE Seite vorher/nachher — dass zwei gleichartige Seiten auseinanderlaufen (30.11.2026:
Aktualisieren-Banner und Karten-Symbole von `/courses` anders als bei `/repertoires`), fällt dort nie auf.
`similar-pages.mjs` listet deshalb Gruppen von Katalog-Ids samt Prüfpunkten (Banner, Karten-Symbole, Aktionsknöpfe,
Kopfzeile, Abschnittsköpfe, Unterzeile der Karte; Gruppe `uebersichten-seitenkopf`: nur der Seitenkopf, Vorbild `model`,
`onlyRole` = Seite gibt es nur in dieser Rolle); der Design-Check (Skill `ui-design-check`, Stufe 3b) legt je Gruppe die Aufnahmen derselben Breite, Rolle
und Thema nebeneinander und vergleicht genau diese Punkte — in JEDEM Lauf, auch ohne Pixel-Änderung. Regel dahinter:
`docs/DESIGN.md` 8.1 „Gleichartige Übersichten“; im Code wacht `src/frontend/app/src/app/features/overview-consistency.spec.ts`.
`node --test similar-pages.test.mjs` prüft, dass jede Id im Katalog steht.

## Fallen

- Jede Aufnahme (mit `--fast`: jede Seite) bekommt einen frischen Browser-Kontext: angemeldet = `rookhub_user` im localStorage
  (die Antwort von `POST /api/auth/login`), Sprache `de`, Design über `rookhub_app_theme` + Cookie, Service Worker aus,
  Animationen aus.
- **Drossel**: die API begrenzt je Adresse (Prod 300 Anfragen/min global, anonyme Wege teils 60/min; Dev das Zwanzigfache), und alle Aufnahmen
  kommen von einer Adresse. Ohne Bremse lief der erste Lauf in hunderte 429 und fotografierte Fehlerzustände (und
  füllt nebenbei das Log). Deshalb laufen alle API-Aufrufe durch ein gemeinsames Fenster von `--rate` je Minute
  (Vorgabe dev 1600, prod 70 — Dev läuft mit 6000/min, siehe „Tempo"; Antworten aus dem Zwischenspeicher zählen nicht); `POST /api/client-log` wird gar nicht erst
  geschickt. Antwortet der Server trotzdem 429, pausieren alle eine Minute und die Seite wird neu aufgenommen; die Zahl
  der Pausen steht am Ende der Ausgabe und im Kopf der Übersicht.
- Gewartet wird, bis 0,8 s keine Anfrage mehr läuft, höchstens 60 s (Poller halten das Netz nie ganz still), danach
  bis die Hülle übersetzt und die Seite gerendert ist, höchstens 10 s (`waitShellReady`, „noch geladen“).
- Ganzseitige Bilder sind auf 4000 px Höhe begrenzt (`truncated` im Bericht).
