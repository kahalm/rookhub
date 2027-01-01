---
name: ui-design-check
description: Design-Durchsicht aller RookHub-Oberflächen — UI-Sweep laufen lassen, Befunde sortieren (Serverfehler zuerst, Werkzeug-Pflege getrennt), geänderte Screenshots mit Sonnet gegen docs/DESIGN.md sichten (inkl. Beschriftung ↔ Funktion), Funde mit Opus bestätigen, selbst entscheiden, umsetzen und nachprüfen. Aufruf „/ui-design-check" (Standard), „/ui-design-check schnell" (--fast, nur Dev-Standardrollen) oder „/ui-design-check voll" (alle Rollen, hell, Tablet, Englisch, Boox/E-Ink/200 %, Chromium 111).
---

# Design-Durchsicht (UI-Sweep → Sonnet → Opus → Umsetzen)

Drei Stufen, jede mit dem passenden Werkzeug:

| Stufe | Wer | Was |
|---|---|---|
| 1 Messen | `tools/ui-sweep` (kein Modell) | Overflow, abgeschnittener Text, Übersetzungsschlüssel, Ladekreis, Konsolen-/API-Fehler, Pixel-Diff zur Basis |
| 1b Sortieren | `triage.py` (kein Modell) | 5xx + API-Exceptions zuerst; Werkzeug-Befunde und knappe Falz-Befunde aussortieren |
| 3 Sichten | Agenten mit `model: 'sonnet'` | jedes NEUE/GEÄNDERTE Bild gegen `docs/DESIGN.md` — Stilbrüche, Abstände, Ausrichtung, Mehrzahl, Notation, Leer-/Fehlerzustände |
| 4 Bestätigen | Agenten mit `model: 'opus'` | jeden Kandidaten gegenprüfen (Artefakt? Absicht? schon bekannt?), Ursache im Code, Behebung beschreiben |
| 5 Entscheiden + Umsetzen | die Sitzung selbst | je Fund „umsetzen“ oder „nicht beheben“ mit Begründung, dann umsetzen und nachprüfen (5b) |

Der User prüft die Funde nicht einzeln, er bekommt nur das Ergebnis. Ausnahme: Geschmacks- und Produktentscheidungen
(neue Designregel, geänderte Funktion) gehen als Frage an ihn.

## Was man dafür braucht

- Claude Code mit Agenten auf `sonnet` und `opus`; Python 3 und Node (Version wie im Repo), Docker nur für das API-Log.
- Eine laufende **Dev-Instanz** von RookHub mit Testdaten und Testkonten. Ziel-Adressen und Zugang des Sweeps:
  `tools/ui-sweep/README.md` und `./sweep.sh --help`. Zugangsdaten gehören nie ins Repo, nie in Funde oder Berichte.
- Einen **Prüfordner** außerhalb der Versionsverwaltung, Umgebungsvariable `UI_REVIEW_DIR` (Vorgabe: `.ui-review/` im
  Repo, steht in `.gitignore`). Darin liegen Basis, Gesichtet-Liste und Funde. Wer mit mehreren Arbeitskopien arbeitet,
  setzt einen gemeinsamen Ordner.
- Freiwillig, NICHT im Repo: ein altes Chromium 111 (Stufe 1, „voll“). Ohne es entfällt nur dieser Schritt.

Pfade:
- Repo: eine FREIE Arbeitskopie (Lock-Protokoll aus `CLAUDE.md`: freie Kopie sperren, fremden Lock honorieren). Unten
  steht `$REPO` für den absoluten Pfad dieser Kopie. Werkzeug `tools/ui-sweep`, Designregeln `docs/DESIGN.md`.
- Prüfordner `$UI_REVIEW_DIR`: `findings.json` (alle bisherigen Funde), `screened.json` (schon gesichtete Aufnahmen),
  `baseline-run`
- Basis-Lauf (zuletzt abgenommener Stand): `$UI_REVIEW_DIR/baseline-run` (ein Ordnername unter `tools/ui-sweep/runs/`)
- Helfer dieses Skills: `$SKILL/triage.py`, `select.py`, `merge.py`, `rebuild-report.mjs`
- Chromium 111 (= WebView älterer E-Ink-Tablets, z. B. Boox): eigener Ordner `$CHROMIUM111_DIR` mit einem kleinen
  Playwright-Skript `check.mjs`, freiwillig

Einmal je Shell setzen (Agenten bekommen die ausgeschriebenen Pfade im Auftrag):

```bash
export REPO=$(git rev-parse --show-toplevel)
export SKILL=$REPO/.claude/skills/ui-design-check
[ -n "$UI_REVIEW_DIR" ] || export UI_REVIEW_DIR=$REPO/.ui-review
mkdir -p "$UI_REVIEW_DIR"
```

## 0. Vorbereitung

- Nur die Dev-Instanz, nie Prod. Der Sweep nimmt auf Dev von selbst 1600 Anfragen/min und
  8 Browser (Dev PermitScale 20) und speichert Rahmen-Anfragen zwischen.
- **Dauer realistisch ansagen** (gemessen 16.10.2026, ≈ 1,6 Aufnahmen/s): Standard (3 Rollen × 3 Breiten × dunkel)
  ≈ 2 500 Aufnahmen ≈ 25–40 min; voll (5 Rollen × 4 Breiten × 2 Designs) ≈ 5 700 Aufnahmen ≈ 1–3,5 h. Dem User vorher
  sagen.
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
# „voll":      ./sweep.sh --viewport mobile,tablet,laptop,wide --theme dark,light --auth anon,user,admin,empty,trainer ${B:+--compare $B} --name design-voll
#              + ./sweep.sh --viewport boox --theme eink --ui-scale 200 --auth anon,user --name design-boox   (E-Ink-Tablet)
#              + ./sweep.sh --lang en --auth anon,user --name design-en
```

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
schreibt die Liste fort.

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

## 5. Entscheiden und umsetzen

Bestätigte Funde in die Liste übernehmen:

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
        F.append(f)
json.dump(F, open('findings.json', 'w'), ensure_ascii=False, indent=1)
PY
```

Dann je Fund entscheiden und in `findings.json` eintragen: `status` = `umsetzen`, `nicht beheben` oder `frage`, dazu
`reason` (ein Satz). `frage` nur bei Geschmacks- und Produktentscheidungen; sie halten die übrigen Funde nicht auf.
Danach umsetzen, thematisch gebündelt, und nach 5b nachprüfen. Getaggt wird nur auf Zuruf.

Stufe 3 mit vielen Paketen als Workflow (Worker-Pool 5, `model: 'sonnet'`, StructuredOutput opened/total/missing), Stufe 4 als
Workflow mit thematischen Gruppen (Duplikate zusammen, `model: 'opus'`).

Dem User melden, in dieser Reihenfolge: Serverfehler/Exceptions (falls welche), Lauf, Dauer, wie viele Bilder
gesichtet, Kandidaten → bestätigt, was umgesetzt wurde (Version), was verworfen wurde und warum, offene Fragen; danach
Pflegeliste Werkzeug und der gebündelte „Falz knapp“-Punkt.

## 5b. Nach dem Umsetzen nachprüfen (vor dem Commit)

Ist die Umsetzung fertig: lokal bauen und NUR die betroffenen Routen gegen die Dev-API prüfen, bevor committet wird —
nicht erst nach dem Deploy:

```bash
cd $REPO/src/frontend/app && for p in app turnier kidhub leaguehub clubhub; do npx ng build $p; done   # nur betroffene
cd $REPO/tools/ui-sweep && ./sweep.sh --local --route <ids,…> --viewport mobile,tablet,laptop,wide --auth anon,user,admin,empty,trainer --name nachpruef-lokal
python3 $SKILL/triage.py runs/<lauf>
```

Erst wenn Block 1–3 leer sind und die umgesetzten Funde verschwunden, committen. Gebrochene Prüfschritte durch den
Umbau (neue Selektoren) im selben Commit in `tools/ui-sweep/states.mjs` nachziehen.

## 6. Basis fortschreiben

Erst wenn alle Funde dieses Laufs entschieden sind (umgesetzt oder „nicht beheben“, keine offene Frage), den Lauf als
neue Basis eintragen: `echo <lauf-ordnername> > "$UI_REVIEW_DIR/baseline-run"`. Nach einer Umsetzung gilt der
NACHPRÜF-Lauf (nach dem Deploy) als Basis, nicht der Lauf, der die Funde gefunden hat.

## Regeln

- Kein Fund ohne Bild und ohne DESIGN.md-Bezug oder klaren Fehler. Geschmack ist kein Fund.
- Neue Designregel nötig (DESIGN.md sagt nichts)? NICHT erfinden — als Frage an den User formulieren; nach der
  Entscheidung in `docs/DESIGN.md` (Änderungsprotokoll) eintragen.
- Kosten im Blick: Stufe 3 nur auf ausgewählte Bilder; Opus nur für Kandidaten. Bei > 300 Bildern in Stufe 3 vorher
  dem User die Zahl nennen.
- Nie `timeout` um einen Sweep; nie zwei Sweeps gleichzeitig; bei Speichermangel nicht neu starten, sondern melden.
- Werkzeug-Pflege (Prüfschritte, Testdaten) ist kein Design-Fund und kommt nicht in `findings.json`.
- Nie echte Personen- oder Vereinsnamen in Funde übernehmen; Bilder zeigen nur Dev-Daten. Prüfordner, Läufe und
  Bilder nicht committen (das Repo ist öffentlich).
