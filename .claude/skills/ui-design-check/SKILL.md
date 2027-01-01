---
name: ui-design-check
description: Design-Durchsicht aller RookHub-Oberflächen — UI-Sweep laufen lassen, Befunde sortieren (Serverfehler zuerst, Werkzeug-Pflege getrennt), geänderte Screenshots mit Sonnet gegen docs/DESIGN.md sichten (inkl. Beschriftung ↔ Funktion), Funde mit Opus bestätigen, Geschmacksfragen sofort stellen, den Rest selbst entscheiden, umsetzen, nachprüfen, pushen und die neue Basis im Hintergrund aufnehmen. Aufruf „/ui-design-check" (Standard), „/ui-design-check schnell" (--fast, nur Dev-Standardrollen) oder „/ui-design-check voll" (alle Rollen, hell, Tablet, Englisch, Boox/E-Ink/200 %, Chromium 111).
---

# Design-Durchsicht (UI-Sweep → Sonnet → Opus → Umsetzen)

Die Stufen in der Reihenfolge, in der sie laufen, jede mit dem passenden Werkzeug:

| Stufe | Wer | Was |
|---|---|---|
| 0 Vorbereiten | die Sitzung | Ergebnis des letzten Basislaufs lesen und klären, Arbeitskopie, Vorab-Checks |
| 1 Messen | `tools/ui-sweep` (kein Modell) | Overflow, abgeschnittener Text, Übersetzungsschlüssel, Ladekreis, Konsolen-/API-Fehler, Pixel-Diff zur Basis |
| 1b Sortieren | `triage.py` (kein Modell) | 5xx + API-Exceptions zuerst; Werkzeug-Befunde und knappe Falz-Befunde aussortieren |
| 2 Auswählen | `select.py` (kein Modell) | neue, geänderte, auffällige und nie gesichtete Aufnahmen in Pakete teilen |
| 3 Sichten | Agenten mit `model: 'sonnet'` | jedes NEUE/GEÄNDERTE Bild gegen `docs/DESIGN.md` — Stilbrüche, Abstände, Ausrichtung, Mehrzahl, Notation, Leer-/Fehlerzustände |
| 3b Konsistenz | Agenten mit `model: 'sonnet'` | gleichartige Seiten nebeneinander, in jedem Lauf |
| 4 Bestätigen | Agenten mit `model: 'opus'` | jeden Kandidaten gegenprüfen (Artefakt? Absicht? schon bekannt?), Ursache im Code, Behebung beschreiben |
| 4b Fragen | die Sitzung | Geschmacks- und Produktfragen sofort als eine Sammelfrage stellen, nicht auf die Antwort warten |
| 5 Entscheiden + Umsetzen | die Sitzung entscheidet, Agenten mit `model: 'opus'` setzen um | je Fund „umsetzen“ oder „nicht beheben“ mit Begründung; geteilte Dateien zuerst und einzeln; jeder Umsetzer prüft seine Routen selbst (`selbstpruefung.sh`) |
| 5b Nachprüfen | frische Agenten | EINE Runde über alle geänderten Bilder des fertigen Stands |
| 5c Prüfkette + Push | `pruefkette.sh`, dann Skill `/rh-commit` | Frontend-Jobs der CI, Sweep- und API-Tests einmal auf dem Endstand, Version, Commit, Push, Start von Dev |
| 6 Basis | `basislauf.sh` im Hintergrund | neue Basis in vollem Umfang; der Durchgang ist da schon fertig und gemeldet |

Der User prüft die Funde nicht einzeln, er bekommt nur das Ergebnis. Ausnahme: Geschmacks- und Produktentscheidungen
(neue Designregel, geänderte Funktion) gehen als Frage an ihn, gleich nach Stufe 4 (4b).

## Was man dafür braucht

- Claude Code mit Agenten auf `sonnet` und `opus`; Python 3 und Node (Version wie im Repo), Docker nur für das API-Log.
- Eine laufende **Dev-Instanz** von RookHub mit Testdaten und Testkonten. Ziel-Adressen und Zugang des Sweeps:
  `tools/ui-sweep/README.md` und `./sweep.sh --help`. Zugangsdaten gehören nie ins Repo, nie in Funde oder Berichte.
- Einen **Prüfordner** außerhalb der Versionsverwaltung, Umgebungsvariable `UI_REVIEW_DIR` (Vorgabe: `.ui-review/` im
  Repo, steht in `.gitignore`). Darin liegen Basis, Gesichtet-Liste und Funde. Wer mit mehreren Arbeitskopien arbeitet,
  setzt einen gemeinsamen Ordner.
- Freiwillig, als Umgebungsvariable: `UI_SWEEP_API_CONTAINER` (Name des API-Containers der Dev-Instanz; ohne ihn fehlen
  im Basislauf die API-Exceptions) und `CHROME_BIN_CI` (ausführbare Datei der Chrome-Fassung, mit der die CI testet; ohne
  sie überspringt die Prüfkette den zweiten Testdurchgang und vermerkt das).
- Freiwillig, NICHT im Repo: ein altes Chromium 111 (Stufe 1, „voll“). Ohne es entfällt nur dieser Schritt.

Pfade:
- Repo: eine FREIE Arbeitskopie (Lock-Protokoll aus `CLAUDE.md`: freie Kopie sperren, fremden Lock honorieren). Unten
  steht `$REPO` für den absoluten Pfad dieser Kopie. Werkzeug `tools/ui-sweep`, Designregeln `docs/DESIGN.md`.
- Prüfordner `$UI_REVIEW_DIR`: `findings.json` (alle bisherigen Funde), `screened.json` (schon gesichtete Aufnahmen),
  `baseline-run`, `basislauf-status.json` (Ergebnis des letzten Basislaufs), `letzter-durchgang` (Version, mit der der letzte
  Durchgang endete), `durchgang-optionen` (Fundläufe und Nachprüfläufe dieses Durchgangs als Optionen für `basislauf.sh`),
  `screened.json.vorher` (Stand vor dem letzten Vormerken), `pruefkette/` und `protokolle/` (Protokolle der Skripte; die der Sweeps können Zugriffs-Token enthalten, nie ausgeben oder zitieren)
- Basis-Lauf (zuletzt abgenommener Stand): `$UI_REVIEW_DIR/baseline-run` (ein Ordnername unter `tools/ui-sweep/runs/`)
- Helfer dieses Skills: `$SKILL/triage.py`, `select.py`, `merge.py`, `rebuild-report.mjs`; Abläufe:
  `$SKILL/selbstpruefung.sh` (Stufe 5 und 5b), `pruefkette.sh` (5c), `basislauf.sh` (6), je mit `--help`. Alle drei im
  Hintergrund starten (`run_in_background`), nie mit `timeout`: sie warten bei Bedarf aufeinander und auf fremde Sweeps
- Chromium 111 (= WebView älterer E-Ink-Tablets, z. B. Boox): eigener Ordner `$CHROMIUM111_DIR` mit einem kleinen
  Playwright-Skript `check.mjs`, freiwillig

Einmal je Shell setzen (Agenten bekommen die ausgeschriebenen Pfade im Auftrag). Beginnt jeder Werkzeugaufruf eine neue
Shell, den Block jedem Aufruf voranstellen, auch den Hintergrundläufen: ohne `UI_REVIEW_DIR` nähmen die Skripte `.ui-review/`:

```bash
export REPO=$(git rev-parse --show-toplevel)
export SKILL=$REPO/.claude/skills/ui-design-check
[ -n "$UI_REVIEW_DIR" ] || export UI_REVIEW_DIR=$REPO/.ui-review
mkdir -p "$UI_REVIEW_DIR"
```

## 0. Vorbereitung

- Nur die Dev-Instanz, nie Prod. Der Sweep nimmt auf Dev von selbst 1600 Anfragen/min und
  8 Browser (Dev PermitScale 20) und speichert Rahmen-Anfragen zwischen.
- **Zuerst der letzte Basislauf** (er lief nach dem vorigen Durchgang unbeaufsichtigt):

  ```bash
  python3 $SKILL/laufwerte.py kurz "$UI_REVIEW_DIR/basislauf-status.json"; pgrep -fa basislauf.sh
  ```

  - Die Zeilen „Bildvergleich mit …“ nennen je Lauf, wie viele Aufnahmen für diesen Durchgang **vorgemerkt** sind: gegenüber
    dem letzten Fundlauf neu oder geändert und von niemandem angesehen. Zusammengezählt dem User nennen, um so viele Bilder
    wächst Stufe 2 (soweit dieser Durchgang sie aufnimmt). Steht dort statt dessen ein Hinweis „ohne Bildvergleich“ oder
    „nicht vollständig“, ist für diesen Lauf nichts vorgemerkt: ebenfalls nennen, ein Bildfehler kann dann unbemerkt in der Basis stehen.
    „Vormerken gescheitert“: `screened.json` in Ordnung bringen (sonst bricht auch `select.py` ab), dann derselbe Aufruf wie in
    Stufe 6, mit dem noch alten `durchgang-optionen`; er nimmt nichts neu auf, solange Dev dieselbe Version zeigt.
  - Basis NICHT eingetragen, Punkte in Block 1 bis 3 eines der Läufe, ein gescheiterter Lauf, ein Hinweis auf fehlende
    API-Exceptions oder eine Zeile `ACHTUNG`: dem User als ERSTES melden und vor dem neuen Sweep klären
    (Bedeutung der Blöcke und was je Block zu tun ist: Stufe 1b). Ohne Eintrag gilt die alte Basis weiter: es werden mehr Bilder
    gesichtet, verloren geht nichts.
  - `beendet` leer („None“): läuft noch ein `basislauf.sh`, abwarten (zwei Sweeps zugleich gehen nicht). Läuft keines, wurde er
    abgebrochen: derselbe Aufruf wie in Stufe 6 (Version, Umfang und Name stehen in der Datei; `durchgang-optionen` erst danach, in
    Stufe 1, leeren) setzt ihn fort, solange Dev noch
    dieselbe Version zeigt. Zeigt Dev eine andere, nicht wiederholen, sondern mit der eingetragenen Basis weiterarbeiten.
  - `ACHTUNG` heißt: für die Version des letzten Durchgangs gibt es keinen Basislauf, er lief nie an oder endete beim Warten
    auf Dev; was darunter steht, ist der Lauf davor. Ist ein Lauf gescheitert (`Gescheitert: …`), holt derselbe Aufruf nur ihn
    nach. Für beides gilt: nur, solange Dev noch diese Version zeigt, sonst mit der eingetragenen Basis weiter.
  - „Kein Basislauf verzeichnet“ ohne `ACHTUNG`: es gab noch keinen, weiter.
- Offene Fragen früherer Durchgänge ansehen (`findings.json`, `status` = `frage`). Inzwischen beantwortete kommen in die
  Umsetzung dieses Durchgangs, offene noch einmal in die Sammelfrage (4b).
- **Dauer realistisch ansagen** und dem User vorher sagen (gemessen 01.01.2027, ≈ 1,3 Aufnahmen/s):

  | Lauf | Aufnahmen | Dauer |
  |---|---|---|
  | voll (5 Rollen × 4 Breiten × 2 Designs) | 14 424 | 3 h 07 min, dazu etwa 50 min Bildvergleich |
  | Boox (Teil von „voll“) | 706 | 10 min |
  | Englisch (Teil von „voll“) | 2 118 | 30 min |
  | Standard (3 Rollen × 3 Breiten × dunkel) | ≈ 3 200 (hochgerechnet) | ≈ 45 min plus Bildvergleich (hochgerechnet) |

  Ganzer Durchgang bis zum Push, geschätzt (noch nicht gemessen): voll etwa 13 h, Standard etwa 3 bis 4 h. Der Basislauf
  danach (voll etwa 3 h 50 min Aufnahme plus etwa 50 min Bildvergleich, zusammen knapp 5 h) läuft im Hintergrund und zählt
  nicht dazu, belegt aber so lange den Sweep.
- Arbeitskopie wählen und sperren (siehe Pfade), `git pull`.
- `docs/DESIGN.md` LESEN (ganz). Ohne Dokument keine Stufe 3.
- **Vorab-Checks** (jeder Punkt hat schon einmal einen Lauf gekostet):
  - `cd $REPO/tools/ui-sweep && node --test *.test.mjs` — u. a. `routes-coverage.test.mjs`: jede Angular-Route aller
    fünf Apps hat eine Katalogzeile. Rot = neue Seite fehlt im Katalog → erst in `routes.mjs` nachtragen.
  - `free -h` — unter ~8 GB verfügbar: dem User melden statt starten (16.10.: Lauf wegen Speichermangel abgebrochen).
    `docker stats --no-stream <api-container>` — liegt die Dev-API nahe an ihrem Speicherlimit, vorher fragen.
  - Läuft ein anderer Sweep (`pgrep -fa sweep.mjs`)? Dann warten — zwei Läufe teilen sich Rate-Limit und Speicher.
  - Laufbeginn merken (`date -u +%FT%TZ`) — für die API-Exceptions in Stufe 1b.
- Basis prüfen: `cat "$UI_REVIEW_DIR/baseline-run"`. Fehlt sie, gilt der jüngste Volllauf und der User wird
  darauf hingewiesen, dass beim ersten Mal ALLE Bilder gesichtet werden (teurer).

## 1. Sweep

```bash
cd $REPO/tools/ui-sweep
B=$(cat "$UI_REVIEW_DIR/baseline-run" 2>/dev/null)
# Standard:
./sweep.sh --auth anon,user,admin ${B:+--compare $B} --name design
# „schnell":   ./sweep.sh --auth anon,user,admin --fast ${B:+--compare $B} --name design-fast
# „voll", nacheinander; Boox und Englisch haben eigene Basisläufe (gleicher Name mit -boox und -en):
#              BB=$(ls -d runs/*_"${B#*_*_}"-boox/report.json 2>/dev/null | xargs -r dirname | tail -1); BB=${BB##*/}
#              BE=$(ls -d runs/*_"${B#*_*_}"-en/report.json 2>/dev/null | xargs -r dirname | tail -1); BE=${BE##*/}
#              ./sweep.sh --viewport mobile,tablet,laptop,wide --theme dark,light --auth anon,user,admin,empty,trainer ${B:+--compare $B} --name design-voll
#              ./sweep.sh --viewport boox --theme eink --ui-scale 200 --auth anon,user ${BB:+--compare $BB} --name design-voll-boox   (E-Ink-Tablet)
#              ./sweep.sh --lang en --auth anon,user ${BE:+--compare $BE} --name design-voll-en
```

**Fundläufe festhalten**: `basislauf.sh` (Stufe 6) vergleicht die neue Basis mit ihnen. Einmal, wenn alle Läufe dieser Stufe fertig
sind (B, BB und BE wie oben, vor Stufe 6 ausgewertet; je Art nur eine Zeile):

```bash
# Umfang des Basislaufs (Stufe 6) = Umfang dieses Durchgangs: die eigenen Läufe, bei „voll“ alle drei
printf -- '--fundlauf %s\n' <lauf-ordnername> [<boox-lauf> <en-lauf>] > "$UI_REVIEW_DIR/durchgang-optionen"
# nach „schnell“, oder wenn die Basis ein voller Lauf ist und dieser Durchgang kleiner: die Läufe der bisherigen Basis
printf -- '--fundlauf %s\n' $B $BB $BE > "$UI_REVIEW_DIR/durchgang-optionen"
```

Der zweite Fall, weil im kleineren Lauf die meisten Aufnahmen des Basislaufs fehlen: sie gälten alle als neu. Gegen die bisherige Basis
wird nur vorgemerkt, was sich seither geändert hat (auch in Stufe 3 schon Gesichtetes, das ist gewollt: lieber zweimal). Gibt es
nach „schnell“ noch keine Basis, den eigenen Lauf nehmen.

Bei „voll“ gelten die Stufen 1b bis 4 für JEDEN der drei Läufe (`<lauf>` = sein absoluter Ordner,
Laufbeginn je Lauf merken). Fehlt BB oder BE (nie gelaufen oder abgebrochen, also ohne `report.json`), gelten
alle Bilder dieses Laufs als neu und werden gesichtet. Nie einen abgebrochenen Lauf von Hand einsetzen: an ihm wurde nichts
vorgemerkt, seine Bildfehler wären dann `same`.

Im Hintergrund starten (`run_in_background`), **NIE mit `timeout` o. ä.** — der Bericht (report.json, index.html)
entsteht erst ganz am Ende; ein Abbruch kostet alle Einzelheiten (16.10.2026: 3,5 h Lauf, Bericht weg). Ergebnis aus der
letzten Zeile („Fertig in …s: N Aufnahmen …"). Unauflösbare Routen (fehlende Testdaten) im Bericht nennen, nicht als Fund.

**Abbruch WÄHREND der Aufnahmen** (kein `report.json`, aber `shots.jsonl` im Laufordner; 31.12.2026: Claude Code hat den
Volllauf nach 5 598 von 14 424 Aufnahmen beendet, weil andere Sitzungen den Speicher brauchten): NICHT neu beginnen,
sondern mit denselben Optionen und `--resume <lauf-ordnername>` fortsetzen (statt `--name`) — fertige Aufnahmen samt Befunden
kommen aus dem Protokoll, nur der Rest wird aufgenommen (`tools/ui-sweep/README.md`, „Abgebrochener Lauf“). Vorher
`free -h` prüfen wie beim Start. Liegt zwischen Abbruch und Fortsetzung ein Deploy auf Dev, neu beginnen: sonst zeigt
der Lauf zwei Stände. Dasselbe gilt, wenn der Lauf erst im Bildvergleich abbricht: dessen Ergebnisse stehen in
`diff.jsonl`, `--resume` rechnet nur den Rest. Der Vergleich läuft seit 1.246.1 in Kindprozessen zu je 200 Bildern, vier
nebeneinander (`tools/ui-sweep/compare.mjs`); in einem Prozess wuchs er am 01.01.2027 nach einem Drittel von 14 424
Bildern auf 23 GB.

**Abbruch NACH den Aufnahmen bei einem Lauf OHNE `shots.jsonl`** (älter als 1.245.2; shots/ vollständig — Zahl der Bilder stimmt mit `--list` überein —, `diff/` angefangen,
kein `report.json`; 10.11.2026: Claude Code hat den Sweep bei Speicherknappheit des Rechners in der Vergleichsphase
beendet, die Vergleichsphase selbst hält alle Bilder eines 7 000er-Laufs im Speicher): NICHT neu laufen lassen, sondern
`node $SKILL/rebuild-report.mjs <lauf> <alt-lauf> [<alt-lauf> …]` — baut den Pixelvergleich
und `report.json` aus den Dateien nach (speicherschonend in Teilstücken, fortsetzbar). Als alte Läufe alle Nachprüf-Läufe
der Basis angeben, die zusammen die Matrix abdecken (z. B. `nachpruef-dunkel nachpruef-hell nachpruef-leer-trainer`). Der Bericht trägt
`reconstructed: true`: automatische Befunde (Overflow, Schlüssel, Konsole, 4xx je Seite, Falz) FEHLEN — Block 1 kommt
aus dem API-Log, Blöcke 2–4 gibt es nur mit einem neuen Lauf (dem User so sagen); Stufe 2–4 laufen normal weiter. Geprüft 10.11.2026 (7 352 Bilder, 17 Kindprozesse à 250, ≈ 25 min). Zustandsbilder (`--zustand` im
Namen) werden der Basisroute zugeordnet (`state`, `routeId`). Fortschrittsdatei `<lauf>/review/vergleich.jsonl`, Schlüssel
= Dateiname; bleibt die Zahl in „Teil fertig (n/N)“ stehen, sofort stoppen (10.11.: falscher Schlüssel, 7 h dieselben
150 Bilder). Der Pixelvergleich schlägt überwiegend auf DATEN an (anderes Puzzle, Buchliste, Engine-Linien, Buchtitel)
— bei vielen `changed` die Verdichtung anbieten (siehe 2.).

**„voll“ zusätzlich: Chromium 111** (Boox-WebView — die Emulation mit aktuellem Chromium hat zweimal etwas „bewiesen“,
das am Gerät nicht stimmte: PDF-Worker 0.799.0, UI-Größe 0.802.2). Nur mit eigenem `$CHROMIUM111_DIR`, sonst
weglassen und im Bericht nennen. Die wichtigsten Seiten, angemeldet, E-Ink + 200 %; Konto und Adresse der Dev-Instanz
kommen aus der Umgebung (`ROOKHUB_USER`, `ROOKHUB_PASSWORD`, `ROOKHUB_URL`), nie in den Befehl schreiben:

```bash
cd "$CHROMIUM111_DIR"
EINK=1 UI_SCALE=200 PLAYWRIGHT_BROWSERS_PATH=$PWD/browsers node check.mjs "$ROOKHUB_URL" <lauf>/chromium111 \
  /dashboard /ebooks /ebooks/<pdf-id> /ebooks/<epub-id> /puzzles /courses /woodpecker /profile
```

Jeder Seitenfehler (`pageErrors`) dort ist ein Fund mit Vorrang (Stufe 1b, Block „server/client“).

## 1b. Sortieren (vor jedem Modell)

```bash
mkdir -p <lauf>/review
docker logs --since <laufbeginn> <api-container> > <lauf>/review/api.log 2>&1
python3 $SKILL/triage.py <lauf> --api-log <lauf>/review/api.log
```

Reihenfolge der Meldung an den User — und der Arbeit:
1. **Server (5xx) + API-Exceptions** — echte Backend-Fehler, IMMER zuerst, mit Stelle im Code (Stacktrace). Kein
   Design-Thema; sofort dem User nennen (ein OutOfMemory in einem Listen-Endpunkt kam einmal nur nebenbei heraus).
2. **Client/4xx, Seitenfehler** — je Punkt prüfen: gewollt (dann `expectedFailures` in `routes.mjs` eintragen, siehe
   tools/ui-sweep/README) oder Fehler (Fund).
3. **Werkzeug** (`state-step`, `state-missed`, `fold-main-missing`) — veraltete Prüfschritte/Selektoren bzw.
   Testdaten. KEIN Design-Fund, geht NICHT an Sonnet/Opus; als Pflegeliste „Prüfschritte veraltet“ melden und auf
   Wunsch in `tools/ui-sweep` (states.mjs, routes.mjs, seed.mjs) reparieren.
4. **Falz knapp** (fold-lead ≤ 2 %-Punkte über der Grenze) — EIN gebündelter Punkt, keine Einzelfunde.
5. **Design-Kandidaten** — weiter mit Stufe 2.
   `board-overlay` („Auflage neben dem Brett/Feld“) ist gemessen und auf dem Bild oft nicht zu sehen (Versatz ab 1 px): nicht
   vom Modell verwerfen lassen, sondern als bestätigten Fehler übernehmen (README „Was geprüft wird“).

## 2. Auswahl

Neben new/changed nimmt `select.py` jede Aufnahme, die laut `$UI_REVIEW_DIR/screened.json` noch nie
gesichtet wurde (neue Routen, Rollen, Achsen) — eine Basis allein beweist nicht, dass jemand hingesehen hat. `merge.py`
schreibt die Liste fort. „Noch nie gesichtet“ heißt seit dem letzten Basislauf auch: er hat die Aufnahme vorgemerkt, weil sie sich
nach dem Fundlauf geändert hat und niemand sie nachgesehen hat; sie ist dann gegenüber der Basis `same` und trotzdem dabei.

```bash
python3 $SKILL/select.py $REPO/tools/ui-sweep/runs/<lauf> --size 12
```

Nur `new`/`changed` gegenüber der Basis und Bilder mit automatischen Befunden (ohne Werkzeug- und knappe
Falz-Befunde, siehe 1b). `--all` nur, wenn sich `DESIGN.md`
wesentlich geändert hat oder keine Basis existiert. Ergebnis: `<lauf>/review/batches.json`.

`--verdichtet`: je Route+Zustand nur mobile+laptop × dunkel+hell mit EINER Rolle (user > admin > anon > trainer > empty),
bei ganz neuen Routen alle Rollen dieser vier Zellen; Bilder mit automatischen Befunden bleiben immer drin (10.11.2026:
2 882 → 640). `--dry` zeigt nur die Zahlen. Die Verdichtung ENTSCHEIDET DER USER — sie opfert Tablet/Wide und die
übrigen Rollen bei schon gesichteten Routen; Pixel-„changed“ heißt oft nur andere Daten, nicht anderes Design.
Dem User dazu sagen:
- Sie kürzt auch die vorgemerkten und nie gesichteten Aufnahmen. Was sie davon weglässt, bleibt ungesichtet und kommt im
  nächsten Durchgang ohne `--verdichtet` wieder.
- Was sie an schon früher gesichteten, jetzt nur geänderten Aufnahmen weglässt, kommt NICHT wieder: es geht so in die neue Basis ein.
- Nie für den Boox-Lauf: sie kennt nur mobile und laptop und ließe dort alles ohne automatischen Befund weg.

## 3. Sichten mit Sonnet

Je Paket EIN Agent (`subagent_type: general-purpose`, `model: 'sonnet'`, im Hintergrund), höchstens 5 gleichzeitig.
Auftrag (sinngemäß, je Paket die Oberfläche einsetzen):

> Nur lesen, nichts ändern. Lies `$REPO/docs/DESIGN.md` (allgemein + Abschnitt
> „<Oberfläche>"). Sieh dir jede Aufnahme aus Paket <n> in `<lauf>/review/batches.json` mit dem Read-Werkzeug an
> (`abs`; stehen unter `more` weitere Bilder, auch diese: bei Läufen mit `--ui-scale` — Boox — zeigen erst sie die
> Seite in voller Auflösung und unterhalb der ersten Fensterhöhe, das Ganzseiten-Bild ist dort teils unten leer).
> Melde nur echte Abweichungen von DESIGN.md oder klare UI-Fehler. KEINE Funde für: klebende Leisten, die in
> Ganzseiten-Aufnahmen mitten im Bild stehen; Emoji als leere Kästchen (fehlende Schrift im Server-Chromium); laufende
> Uhren/Zeitstempel; Testdaten-Inhalte („ui-sweep"-Namen). **Prüfe außerdem bei jedem Knopf, Menüpunkt und Titel, ob
> die Beschriftung zu dem passt, was die Seite erkennbar tut** (Beispiel 14.10.: „Partien importieren“ legte in
> Wahrheit einen Kurs an — kein Durchgang fand es); Verdacht als Fund mit `rule: "Beschriftung ↔ Funktion"`, Opus prüft
> im Code. Automatische Befunde (`findings`, `failedRequests`) im Paket
> bestätigen oder als Artefakt markieren. Schreibe `<lauf>/review/screen-<n>.json` als Liste von
> `{ "key": kurz-kebab-problem (gleiches Problem auf anderer Seite = gleicher key), "app", "file" (= abs),
> "route" (= path), "severity": hoch|mittel|niedrig, "title", "problem" (was man sieht, konkret),
> "rule" (welcher DESIGN.md-Abschnitt), "crop": [x,y,w,h] in Pixeln des Originalbilds }` — leere Liste, wenn nichts.

Wenn alle fertig: `python3 $SKILL/merge.py <lauf>` → `<lauf>/review/candidates.json`.

## 3b. Konsistenz gleichartiger Seiten (in JEDEM Lauf)

Prüfpunkt **„Konsistenz gleichartiger Seiten: Banner, Karten-Icons, Aktionsknöpfe von `/courses` und `/repertoires`
vergleichen“** (Regel `docs/DESIGN.md` 8.1 „Gleichartige Übersichten“, 30.11.2026 — Banner und Karten-Symbole der Kurse
wichen von den Repertoires ab, kein Vorher/Nachher-Vergleich konnte das finden). Unabhängig vom Pixel-Diff:

- Gruppen aus `$REPO/tools/ui-sweep/similar-pages.mjs` (`SIMILAR_PAGES`: Katalog-Ids + `compare`-Prüfpunkte).
- Je Gruppe und je (Breite, Rolle, Thema) die Aufnahmen aller Seiten aus `<lauf>/shots/` heraussuchen (Dateiname
  beginnt mit der Id, z. B. `rookhub__courses__user__wide__dark.png` neben `rookhub__repertoires__user__wide__dark.png`).
- EIN Sonnet-Agent je Gruppe (wie Stufe 3, nur lesen): alle Bilder der Gruppe nebeneinander ansehen und JEDEN
  `compare`-Punkt abhaken; jede Abweichung zwischen den Seiten ist ein Fund mit `rule: "8.1 Gleichartige Übersichten"`,
  `key: "konsistenz-<gruppe>-<punkt>"`, beide Bilder in `problem` nennen. Ausgabe `<lauf>/review/screen-konsistenz.json`
  (gleiches Format wie Stufe 3, `merge.py` nimmt sie mit).
- Opus prüft in Stufe 4 im Code, ob beide Seiten dieselben Bausteine nutzen (`app-reprocess-banner` ohne Zusatz,
  `app-stale-badge`, `core/user-list-snapshot.ts`) — Wache: `features/overview-consistency.spec.ts`.
- Neue gleichartige Übersicht gefunden, die noch in keiner Gruppe steht → als Fund melden UND Gruppe in
  `similar-pages.mjs` vorschlagen.

## 4. Bestätigen mit Opus

Kandidaten in Gruppen zu ~10 (je Oberfläche) an Agenten mit `model: 'opus'` geben, höchstens 5 gleichzeitig:

> Nur lesen, nichts ändern. Prüfe jeden Kandidaten aus `<lauf>/review/candidates.json` (Ids …): Bild ansehen,
> DESIGN.md-Regel nachlesen, im Quellcode die Ursache finden (Datei:Zeile). Bei „Beschriftung ↔ Funktion“: im Code
> nachsehen, was die Aktion wirklich auslöst (Handler, Service, Endpunkt), und nur bestätigen, wenn Text und Wirkung
> auseinanderfallen. Verwirf Artefakte, beabsichtigtes
> Verhalten und alles, was in `$UI_REVIEW_DIR/findings.json` schon steht (gleiches Problem, gleiche Stelle).
> Für bestätigte Funde: `fix` (konkret, mit Dateien). Braucht die Behebung eine neue Designregel oder ändert sie eine
> Funktion, `ask: true` setzen. Schreibe `<lauf>/review/verified-<gruppe>.json` = Liste der bestätigten Funde im Format
> von findings.json: `{ id, app, route, file, alsoIn, crop, severity, title, problem, fix, ask }`.

Ids: Präfix je Durchgang, z. B. `d1-<app-kürzel>-<key>` (d1 = erste Design-Durchsicht; vorhandene Präfixe in
findings.json ansehen und hochzählen). Kürzel: rk/rg/rp (RookHub), t, k, l, c.

Viele Pakete als Workflow: Stufe 3 mit Worker-Pool 5 (`model: 'sonnet'`, StructuredOutput opened/total/missing), Stufe 4 mit
thematischen Gruppen (Duplikate zusammen, `model: 'opus'`).

## 4b. Fragen sofort stellen

Direkt nach Stufe 4, VOR der Umsetzung: sonst brauchen die Antworten später einen zweiten Commit mit eigener Prüfkette und
eigenem Ausrollen.

Zuerst die bestätigten Funde in die Liste übernehmen (bei mehreren Läufen je Lauf einmal). `ask: true` bekommt dabei
`status: frage`:

```bash
cd "$UI_REVIEW_DIR"
[ -f findings.json ] || echo '[]' > findings.json
python3 - <<'PY'
import json, glob
run = '<absoluter lauf-ordner>'
F = json.load(open('findings.json'))
known = {f['id'] for f in F}
for p in sorted(glob.glob(run + '/review/verified-*.json')):
    for f in json.load(open(p)):
        if f['id'] in known: continue
        f['shotsDir'] = run + '/shots'; f['round'] = '<präfix>'
        if f.get('ask'): f['status'] = 'frage'
        F.append(f)
json.dump(F, open('findings.json', 'w'), ensure_ascii=False, indent=1)
PY
```

Dann:

1. Die `frage`-Funde durchsehen: nur Geschmacks- und Produktentscheidungen (neue Designregel, geänderte Funktion) bleiben
   Fragen, alles andere entscheidet die Sitzung in Stufe 5 selbst.
2. Die Fragen zu Themen bündeln (mehrere Funde mit derselben Entscheidung = ein Thema) und SOFORT als EINE nummerierte
   Sammelfrage stellen: je Thema ein Satz zum Befund, die Möglichkeiten und **eine Empfehlung**. Als gewöhnliche Nachricht im
   Chat, nicht über ein Werkzeug, das die Sitzung bis zur Antwort anhält.
3. Ohne zu warten mit Stufe 5 beginnen.

Was mit den Antworten geschieht:
- Kommt eine Antwort, bevor die Nachprüfung (5b) beginnt: `status` auf `umsetzen` oder `nicht beheben` setzen, `reason`
  eintragen, neue Designregel in `docs/DESIGN.md` (samt Änderungsprotokoll), als weiteres Bündel umsetzen, mit derselben
  Selbstprüfung wie alle. Alles kommt in denselben Commit.
- Fehlt sie, wenn alles andere umgesetzt und geprüft ist: nicht warten, committen. Der Fund bleibt mit `status: frage` offen
  und steht im Bericht. Die spätere Antwort wird gezielt umgesetzt (Selbstprüfung, 5c), ohne neuen Durchgang.

## 5. Entscheiden und umsetzen

Vor der ERSTEN Änderung im Repo, auch an `docs/DESIGN.md` (4b): seit Stufe 0 sind Stunden vergangen. Eigenen Lock prüfen, dann
`cd $REPO && git fetch -q && git pull --rebase --autostash` (hat der Pull `src/frontend/app/package-lock.json` geändert: dort
`npm ci`). Danach den Commit merken (`git rev-parse HEAD`, für den Bericht in Stufe 6), erst dann Umsetzer starten, und während
sie arbeiten nicht noch einmal ziehen.

Je Fund entscheiden und in `findings.json` eintragen: `status` = `umsetzen`, `nicht beheben` oder `frage` (4b), dazu
`reason` (ein Satz). Fragen halten die übrigen Funde nicht auf. Dann thematisch bündeln und in dieser Reihenfolge umsetzen:

1. **Geteilte Dateien ZUERST und EINZELN nacheinander**: globale Stile (`styles.scss`, `_eink.scss`, `_tokens.scss` und die
   übrigen `src/_*.scss`, `src-leaguehub/leaguehub.scss`), Grundstile von Dialogen, alles unter `shared/` und `core/`. Jedes
   Bündel endet mit einer breiten Selbstprüfung (`--global`), erst dann beginnt das nächste. Grund: fast alle 25 Rückschritte
   des Durchgangs vom 01.01.2027 kamen aus globalen Regeln (E-Ink-Stile, Dialoge) und fielen erst in drei Nachprüfrunden auf.
2. **Danach die seitenlokalen Bündel**, höchstens 5 gleichzeitig, keine zwei an derselben Datei. Stellt sich heraus, dass ein
   lokales Bündel doch eine geteilte Datei braucht, gibt der Umsetzer diesen Teil zurück. Er wird ein eigenes Bündel nach
   Punkt 1, sobald kein lokales mehr läuft.

Je Bündel EIN Agent (`subagent_type: general-purpose`, `model: 'opus'`, im Hintergrund). Auftrag, Pfade und Laufordner
ausgeschrieben einsetzen:

> Setze in `$REPO` diese Funde um: <Ids aus `$UI_REVIEW_DIR/findings.json`>. Lies vorher `$REPO/docs/DESIGN.md` und
> `$REPO/src/frontend/CLAUDE.md`. Andere Umsetzer arbeiten in derselben Kopie: ändere nur <Dateien/Ordner>, keine geteilten
> Dateien (globale Stile, `shared/`, `core/`; brauchst du eine, melde es, statt sie zu ändern). [Globales Bündel, stattdessen:
> Du arbeitest allein, geändert werden <geteilte Dateien>.] Nicht committen, keine Version, kein Changelog, `findings.json`
> nicht ändern. Jede Änderung bekommt einen Test. Während der Umsetzung nur gezielte Tests, Frontend immer so (die Sperre
> verhindert zwei Karma-Läufe zugleich):
> `mkdir -p $UI_REVIEW_DIR/sperren; cd $REPO/src/frontend/app && flock $UI_REVIEW_DIR/sperren/bau bash -c 'CI=1 npx ng test <projekt> --watch=false --include="<spec-pfad>"; rc=$?; rm -rf .angular/cache; exit $rc'`,
> Backend in `$REPO/tests/RookHub.Api.Tests` mit `dotnet test --filter "FullyQualifiedName~<Klasse>"`. Brechen Prüfschritte des
> Sweeps durch den Umbau, zieh sie in `$REPO/tools/ui-sweep/states.mjs` nach.
> **Selbstprüfung am Ende, Pflicht** (im Hintergrund starten und auf das Ende warten, nie mit `timeout`; sie wartet, bis
> andere fertig sind): `UI_REVIEW_DIR=$UI_REVIEW_DIR $SKILL/selbstpruefung.sh --route <ids der Routen> --vorher <lauf> --name <bündel>`
> [`--global` dazu beim globalen Bündel, oder wenn ein Fund Tablet, die breite Ansicht, das leere oder das Trainer-Konto oder
> E-Ink betrifft; gibt es einen Boox-Lauf, dann auch `--vorher <boox-lauf>`].
> Die ganze Tabelle steht in `<lauf>/review/selbstpruefung.tsv` (je Lauf; die Konsole zeigt höchstens 200 Zeilen). Sieh dir mit
> dem Read-Werkzeug JEDES Nachher-Bild an, dessen Vergleich nicht `same` ist (also `changed`, `new` und `-`), daneben das
> Vorher-Bild und die Bilder der Spalte „Erster Blick und Streifen“, dazu immer die Bilder deiner Funde. Pixelgleiche (`same`)
> nur zählen. Sind es mehr als 150, sieh zuerst die Bilder deiner Funde und je Route eines pro Breite und Design an und melde die
> Zeilen, die offen bleiben, die Sitzung verteilt sie. Bestätige je Fund „verschwunden“ und prüfe, dass nichts Neues kaputt ist (Überlappung,
> abgeschnittener Text, verschobene Knöpfe, Lesbarkeit in Hell, Dunkel und E-Ink). Die Zeile `SELBSTPRUEFUNG OK` heißt nur
> „keine automatischen Befunde“, sie ersetzt das Ansehen nicht. Bei `ROT`: eigene Ursache beheben und wiederholen; fremde,
> halbfertige Datei im Bau (Exitcode 3): 2 min warten, einmal wiederholen, sonst melden; `grund=route-fehlt`: Id mit
> `./sweep.sh --list` prüfen und wiederholen; zu wenig Speicher, fremder Sweep, Sweep oder Sortieren gescheitert (4, 5, 6) oder
> `grund=keine-aufnahme`: melden. Dateien unter `$UI_REVIEW_DIR/protokolle/` nie ausgeben oder zitieren, sie können
> Zugriffs-Token enthalten (Ausnahme: `bau-….log`). War ein Befund schon im Vorher-Lauf da und ist er nicht dein Auftrag, nenne ihn.
> Gib zurück: geänderte Dateien, Tests, je Fund „verschwunden“ ja/nein, die letzte Zeile der Selbstprüfung, Zahl der
> angesehenen und der pixelgleichen Bilder, offen gebliebene Zeilen, Routen, die deine Änderung sonst noch trifft, offene Punkte.

Für ein globales Bündel `--route` breit wählen: die Routen der Funde, alle Seiten, die den geänderten Selektor oder Baustein
verwenden (im Code suchen), und je betroffener Oberfläche mindestens eine Übersicht, eine Detailseite, eine Seite mit Dialog und
eine mit Formular. Ids zeigt `cd $REPO/tools/ui-sweep && ./sweep.sh --list`; eine Id nimmt ihre Zustände (Menüs, Dialoge) mit.
Ganze Bereiche: `--area <bereiche> --projekt <projekte>` statt `--route`.

Meldet ein Umsetzer offen gebliebene Zeilen (bei globalen Bündeln sind es oft Hunderte Bilder), teilt die Sitzung sie in Pakete
zu rund 50 Bildpaaren auf Agenten mit `model: 'sonnet'` auf, höchstens 5 gleichzeitig, mit demselben Auftrag zum Ansehen.

**Ein Bündel ohne Selbstprüfung gilt nicht als fertig.** Fehlt die letzte Zeile, ist ein geändertes oder neues Bild nicht
angesehen oder steht ein Fund nicht auf „verschwunden“, geht das Bündel an seinen Umsetzer zurück. Funde, die nur in Englisch sichtbar sind, prüft 5b.

Getaggt wird nur auf Zuruf.

## 5b. Nachprüfen: EINE Runde (vor Prüfkette und Commit)

Erst wenn alle Bündel umgesetzt und selbst geprüft sind. Der fertige Stand wird lokal gebaut, gegen die Dev-API noch einmal als
Ganzes aufgenommen und von frischen Agenten angesehen, die nichts umgesetzt haben: einzelne Bündel können zusammen etwas
brechen, das keines allein zeigt.

```bash
# <ids,…> = die Routen ALLER Bündel, auch die breite Auswahl der globalen. Baut, vier Breiten, beide Designs, fünf Rollen, dazu Boox
$SKILL/selbstpruefung.sh --global --route <ids,…> --vorher <lauf> --name nachpruef   # gibt es einen Boox-Lauf: --vorher <boox-lauf> dazu
# nach „voll“ oder bei geänderten Texten danach Englisch (mit dem Bau von eben; <en-lauf> = Ordnername unter runs/, sonst none):
cd $REPO/tools/ui-sweep && ./sweep.sh --local --route <ids,…> --lang en --auth anon,user --compare <en-lauf> --name nachpruef-en
python3 $SKILL/triage.py <nachpruef-en-lauf>
```

Dann je Nachprüflauf (Haupt, Boox, Englisch):
- `python3 $SKILL/select.py <nachprüflauf> --size 12`; lief er mit `--compare none`, mit `--all` dazu (sonst fehlen geänderte
  Bilder in der Auswahl).
- Sichten wie in Stufe 3, mit dem Zusatz im Auftrag: „Vergleiche mit dem Vorher-Bild (Spalte in
  `<nachprüflauf>/review/selbstpruefung.tsv`; beim Englisch-Lauf derselbe Dateiname unter `shots/` des Vorher-Laufs). Melde vor
  allem, was vorher in Ordnung war.“
- `python3 $SKILL/merge.py <nachprüflauf>`, und gleich danach als gesichtet festhalten:
  `echo "--nachgeprueft <nachprüflauf-ordnername>" >> "$UI_REVIEW_DIR/durchgang-optionen"`. Nur Läufe, deren Bilder frische Sichter
  gesehen haben, nie die Selbstprüfung eines Umsetzers. Dann Kandidaten bestätigen wie in Stufe 4.

Ein weiterer frischer Agent geht alle Funde mit `status: umsetzen` durch und bestätigt am Bild „verschwunden“.

Rückschritte korrigieren. Wer korrigiert, macht danach die Selbstprüfung der betroffenen Routen (geteilte Datei: `--global`) und
sieht sich die Bilder an. Eine zweite Runde mit frischen Agenten gibt es nicht. Weiter erst, wenn Block 1 bis 3 leer sind
(Punkte, die schon im Vorher-Lauf standen und nichts mit der Umsetzung zu tun haben, nur melden) und die umgesetzten Funde
verschwunden sind. Gebrochene Prüfschritte durch den Umbau (neue Selektoren) kommen im selben Commit in
`tools/ui-sweep/states.mjs`.

## 5c. Prüfkette einmal, dann Version, Commit, Push

Bis hierher liefen nur gezielte Tests. Jetzt läuft die ganze Kette genau EINMAL, auf dem Endstand. Die Schritte von
`/rh-commit` gelten weiter; hier steht, wo die Kette dazwischen gehört. (Im Fork, ohne Version, Changelog und Push auf
`master`: Punkte 1 bis 3, dann Branch und Pull Request.)

1. **Frischer Stand**: Lock prüfen, `cd $REPO && git fetch -q && git pull --rebase --autostash`. Hat der Pull
   `src/frontend/app/package-lock.json` geändert: dort `npm ci`. Ab jetzt ändert niemand mehr Dateien, kein Umsetzer läuft.
2. **Ganze Kette**, im Hintergrund, nie mit `timeout`, der Ordner für `--log` je Aufruf neu:

   ```bash
   $SKILL/pruefkette.sh --log "$UI_REVIEW_DIR/pruefkette/<präfix>-ganz"
   ```

   Sie bricht beim ersten Rot nicht ab. `status` im Ordner hat je Schritt eine Zeile, die letzte ist `GRUEN` oder
   `ROT: <schritte>`, Einzelheiten stehen in `<schritt>.log`. Übersprungene Schritte (kein `CHROME_BIN_CI`) im
   Bericht nennen. Nicht in der Kette sind die CI-Jobs für die Integrationstests gegen MariaDB, `scripts/tests`,
   `tools/dev-seed`, den Bau der .NET-Werkzeuge und die Engine-Provider: hat der Durchgang dort oder in `src/api` etwas geändert,
   die passenden Befehle aus `.github/workflows/test.yml` dazu laufen lassen oder im Bericht als nicht geprüft nennen.
3. **Rot**: ALLE roten Schritte zusammen beheben, dann nur sie wiederholen, dazu Schritte, deren Quellen die Korrektur
   geändert hat (Tabelle unten): `$SKILL/pruefkette.sh --nur <schritt,…> --nach <ordner des vorigen Laufs> --log "$UI_REVIEW_DIR/pruefkette/<präfix>-nur1"`.
   `--nach` nie weglassen: es übernimmt die Ergebnisse der übrigen Schritte, sonst belegt der Teillauf in Punkt 4 und 7 nichts.
   Hat die Korrektur die Oberfläche geändert, auch die Selbstprüfung ihrer Routen.
4. **Noch einmal frischer Stand**, unmittelbar vor der Version: `git fetch -q && git pull --rebase --autostash`, dann
   `$SKILL/pruefkette.sh --pruefe-stand <ordner des letzten Laufs>`. Exitcode 0: weiter. Sonst nennt die Ausgabe je Schritt, was
   fehlt (rot, nicht gelaufen, oder seither geänderte Dateien, die ihn betreffen), und den fertigen Aufruf zum Nachholen. Nur
   diese Schritte laufen lassen, nicht noch einmal die ganze Kette. `changelog.ts` und `changelog-data.ts` zählen beim Vergleich nicht.
5. **Version und Changelog** (`/rh-commit`, Schritt 4), danach nur, was davon abhängt:

   ```bash
   $SKILL/pruefkette.sh --nur node-tests,changelog-json,build-app --nach <ordner des letzten Laufs> --log "$UI_REVIEW_DIR/pruefkette/<präfix>-version"
   cd $REPO/src/frontend/app && flock "$UI_REVIEW_DIR/sperren/bau" bash -c 'CI=1 npx ng test app --watch=false --include="src/app/changelog-bundle.spec.ts"; rc=$?; rm -rf .angular/cache; exit $rc'
   ```

   Das ist zugleich der Build aus `/rh-commit`, Schritt 5.
6. **Commit** (`/rh-commit`, Schritte 6 und 7): nur eigene Dateien. Danach `git status -s` lesen: eine vergessene eigene Datei
   fällt sonst niemandem auf, denn die Kette hat sie im Arbeitsbaum gesehen.
7. **Push** (`/rh-commit`, Schritt 8): `git pull --rebase --autostash`, dann
   `$SKILL/pruefkette.sh --pruefe-stand <ordner des letzten Laufs>` (nach Punkt 5 der mit `-version`). Exitcode 0 belegt, dass
   jeder Schritt der Kette in seinem letzten Lauf grün war und alles gesehen hat, was ihn betrifft: `git push`. Exitcode 1:
   fehlende Schritte nachholen wie in Punkt 4, eigene Version über die fremde
   heben, falls nötig (dann Punkt 5), und wieder Punkt 7.
8. **Melden, Start von Dev prüfen** (`/rh-commit`, Schritte 9 bis 11), aber den **Lock behalten**: der Basislauf (Stufe 6) läuft
   aus dieser Kopie. Lock-Text auf „Basislauf <X.Y.Z>“ ändern und die Version merken:
   `echo <X.Y.Z> > "$UI_REVIEW_DIR/letzter-durchgang"`.

Welche Schritte eine Änderung betrifft (maßgeblich ist `betrifft()` in `pruefkette.sh`, `--pruefe-stand` rechnet damit):

| Geändert | Schritte für `--nur` |
|---|---|
| `src/frontend/app/src` (auch geteilter Code) | `node-tests,ratschen,changelog-json,build-app,build-hubs,test-app,test-turnier,test-kidhub,test-leaguehub,test-clubhub,sweep-tests,backend` |
| anderes in `src/frontend/app` (Konfiguration, Pakete, `public`, `scripts`) | wie die erste Zeile |
| nur `src-<projekt>` oder `public-<projekt>` | `node-tests,ratschen,changelog-json,build-hubs,test-app,test-<projekt>,sweep-tests,backend` (`test-app` liest die Quelltexte aller Oberflächen) |
| `tools/ui-sweep` | `node-tests,sweep-tests,backend` |
| `.claude/skills/ui-design-check` | `node-tests,sweep-tests` |
| alles übrige (`src/api`, `tests`, `docs`, `.github`, Compose, nginx …) | `node-tests,backend` (bei `.github/workflows/test.yml` auch `sweep-tests`) |

`backend` hängt an fast allem: die API-Tests lesen auch Schriften, Manifeste, `index.html`, i18n-Dateien, einzelne `.ts`,
`nginx.conf`, Compose-Dateien und `docs`.

Ist `CHROME_BIN_CI` gesetzt, zu jedem `test-<projekt>` auch `test-<projekt>-ci` nennen.

## 6. Abschluss melden, Basis im Hintergrund

**Der Durchgang ist fertig, sobald gepusht ist und Dev gesund mit der neuen Version läuft.** Dann den Basislauf starten und dem
User berichten, ohne auf ihn zu warten.

**Basislauf**, im Hintergrund (`run_in_background`), nie mit `timeout`; er nimmt den Stand NACH dem Ausrollen auf, nicht den, der
die Funde gezeigt hat:

```bash
cat "$UI_REVIEW_DIR/durchgang-optionen"   # je Art ein --fundlauf (Stufe 1), je Nachprüflauf ein --nachgeprueft (5b)
$SKILL/basislauf.sh --version <X.Y.Z> --umfang <standard oder voll> $(cat "$UI_REVIEW_DIR/durchgang-optionen")
```

- Umfang: der des Durchgangs („schnell“ zählt als standard). War die bisherige Basis ein voller Lauf, auch nach Standard oder
  „schnell“ `voll`: eine kleinere Basis hätte beim nächsten vollen Durchgang Lücken im Bildvergleich. Das
  Skript lehnt `standard` dann ab und trägt auch keinen Lauf ein, dem Breiten, Designs oder Rollen der bisherigen Basis fehlen.
- Das Skript wartet selbst auf die Version, auf fremde Sweeps und auf Speicher, nimmt auf, vergleicht mit dem Fundlauf, sortiert und trägt
  `baseline-run` nur ein, wenn die Blöcke 1 und 2 des Hauptlaufs leer sind (alter Wert in `baseline-run.vorher`). Nichts von Hand
  eintragen. Ergebnis: `basislauf-status.json`, gelesen in Stufe 0 des nächsten Durchgangs.
- Solange er läuft, keinen anderen Sweep starten. Ist die Sitzung am Ende noch offen, das Ergebnis in einem Satz nachmelden.
  Wird er abgebrochen oder scheitert ein Teil, holt derselbe Aufruf nur das Fehlende nach.
- **Die Arbeitskopie bleibt bis zu seinem Ende gesperrt** und unverändert (kein Pull, keine Edits in `tools/ui-sweep`, auch nicht
  von dieser Sitzung): jeder der bis zu drei Läufe liest Katalog und Prüfschritte neu, ein Pull dazwischen ergäbe eine Basis aus
  zwei Fassungen. Lock freigeben, sobald `beendet` in der Statusdatei steht. Endet die Sitzung vorher, dem User sagen, dass der
  Lock noch liegt und warum.
- **Was niemand gesehen hat, kommt beim nächsten Mal dran**: über das Eintragen entscheiden nur Block 1 und 2, ein reiner
  Bildfehler hält die Basis nicht auf. Dafür merkt der Basislauf jede Aufnahme vor, die gegenüber dem Fundlauf neu oder geändert
  ist und in keinem Nachprüflauf aus 5b gesichtet wurde (Folge einer globalen Regel, fremde Commits zwischen Sweep und
  Ausrollen): er nimmt sie aus `screened.json`, und Stufe 2 des nächsten Durchgangs legt sie vor. Nur, wenn die Basis
  eingetragen wird, und nur mit Bildvergleich; sonst steht ein Hinweis im Status.
  - Der Preis: geänderte Pixel sind oft nur andere Daten, der nächste Durchgang sichtet also entsprechend mehr (Stichprobe
    vom 01.01.2027 nach einem vollen Durchgang mit vielen Korrekturen: 286 von 498 Aufnahmen geändert). Und bis dahin ist
    ein solcher Fehler auf Dev: die Routen globaler Bündel in Stufe 5 und 5b trotzdem breit wählen.
  - Der Rest: gesichtet zählt je Aufnahme, nicht je Stand. Ändert sich ein in 5b angesehenes Bild danach noch einmal (Korrektur
    eines Rückschritts, fremder Commit beim Pull in 5c), wird es NICHT vorgemerkt. Korrekturen sieht ihr Umsetzer an; fremde
    Commits an Oberflächen seit Stufe 5 im Bericht nennen (`git log --oneline <commit aus Stufe 5>.. -- src/frontend/app`).
- Offene Fragen (`status: frage`) halten die neue Basis nicht auf: der Fund steht samt Bild in `findings.json`, und seine spätere
  Umsetzung erscheint im nächsten Lauf als Änderung.
- Wurde nichts umgesetzt, also auch nichts gepusht, ist der Durchgang nach Stufe 5 fertig (`letzter-durchgang` bleibt, wie es
  ist). Ein Standard- oder voller Lauf, der nicht kleiner ist als die bisherige Basis, wird dann selbst die Basis, nach derselben Regel:
  `python3 $SKILL/laufwerte.py basis <lauf> "$UI_REVIEW_DIR"`. Nach „schnell“ oder bei kleinerem Umfang stattdessen
  `basislauf.sh` mit der Version, die Dev gerade zeigt, und mit `durchgang-optionen` wie oben.

**Dem User melden**, in dieser Reihenfolge: Serverfehler/Exceptions (falls welche), Lauf, Dauer, wie viele Bilder gesichtet,
Kandidaten → bestätigt, was umgesetzt wurde (Version), was verworfen wurde und warum, offene Fragen; danach Pflegeliste
Werkzeug, der gebündelte „Falz knapp“-Punkt, in der Prüfkette Übersprungenes und der Satz, dass der Basislauf im Hintergrund
läuft (Umfang, voraussichtliche Dauer).

## Regeln

- Kein Fund ohne Bild und ohne DESIGN.md-Bezug oder klaren Fehler. Geschmack ist kein Fund.
- Neue Designregel nötig (DESIGN.md sagt nichts)? NICHT erfinden — als Frage an den User formulieren; nach der
  Entscheidung in `docs/DESIGN.md` (Änderungsprotokoll) eintragen.
- Kosten im Blick: Stufe 3 nur auf ausgewählte Bilder; Opus nur für Kandidaten. Bei > 300 Bildern in Stufe 3 vorher
  dem User die Zahl nennen.
- Nie `timeout` um einen Sweep; nie zwei Sweeps gleichzeitig; bei Speichermangel nicht neu starten, sondern melden.
- Fragen gehen sofort nach Stufe 4 an den User, gebündelt und mit Empfehlung; keine Stufe wartet auf die Antwort.
- Geteilte Dateien zuerst und einzeln, dann höchstens 5 seitenlokale Bündel gleichzeitig. Kein Bündel ist ohne Selbstprüfung
  mit angesehenen Bildern fertig. Sie ersetzt die Nachprüfung (5b) nicht.
- Die ganze Prüfkette läuft einmal auf dem Endstand; wiederholt werden nur rote und betroffene Schritte. Teilläufe immer
  mit `--nach`, kein Push ohne `--pruefe-stand` mit Exitcode 0.
- Der Basislauf hat nie weniger Umfang als der Durchgang und die bisherige Basis. Zeit sparen die Reihenfolge und weniger
  Wiederholung, nie weniger Aufnahmen, weniger Sichtung oder eine ausgelassene Abschlussprüfung.
- Nie zwei Karma-Läufe oder Bauten gleichzeitig; `.angular/cache` danach leeren (die Skripte tun es selbst).
- Sweep-Protokolle nie auf die Konsole geben: sie können Zugriffs-Token enthalten.
- Werkzeug-Pflege (Prüfschritte, Testdaten) ist kein Design-Fund und kommt nicht in `findings.json`.
- Nie echte Personen- oder Vereinsnamen in Funde übernehmen; Bilder zeigen nur Dev-Daten. Prüfordner, Läufe und
  Bilder nicht committen (das Repo ist öffentlich).
