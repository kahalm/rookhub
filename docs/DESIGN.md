# RookHub-Frontends — Gestaltungsregeln

Stand: 2026-11-10 (v0.950.0). Gilt für alle fünf Oberflächen im Angular-Workspace `src/frontend/app`.
Pfade unten sind relativ zu `src/frontend/app/`, sofern nicht anders angegeben.

---

## 1 Zweck & Geltung

Diese Datei legt fest, **wie Seiten gestaltet sind und was wo verwendet wird** — zuerst allgemein (alle
Oberflächen), dann die Eigenheiten der einzelnen Bereiche (Abschnitt 8). Sie beschreibt den **Ist-Stand des
Codes** (abgeleitet aus den Quellen, mit Dateiverweisen). Wo der Bestand uneinheitlich ist, steht die
**„Regel ab jetzt“** dabei — im Zweifel das Muster, das die UI-Sweep-Runden vom 10./11.10.2026 eingeführt haben.

| Projekt | Quelle | Wurzel-Selektor | Grundstil |
|---|---|---|---|
| `app` (RookHub) | `src/` | `app-root` | Angular Material 22 (M3), hell/dunkel |
| `turnier` (Turnierseite) | `src-turnier/` | `trn-root` | wie RookHub (Material, gleiches Thema) |
| `kidhub` (Kinderseite) | `src-kidhub/` | `kid-root` | eigene Kinder-Optik, nur hell, kaum Material |
| `leaguehub` (Ligen) | `src-leaguehub/` + `leaguehub.scss` | `lh-root` | eigene Gestaltung (Barlow, Tiroler Rot), hell/dunkel |
| `clubhub` (Kartei) | `src-clubhub/` + `clubhub.scss` | `ch-root` | eigene Gestaltung (Karteikasten), hell/dunkel |

Alle Projekte laden zuerst `src/styles.scss` (Material-Thema, Brett-Stile, globale Helfer); LeagueHub und
ClubHub legen ihre eigene globale Datei darüber (`angular.json` → `styles`).

**Rangfolge:** Bereichsregeln (Abschnitt 8) gehen den allgemeinen Regeln (2–7) vor, wenn sie ausdrücklich
abweichen. Ergänzende Quellen: `rookhub/CLAUDE.md` → „Wichtige Konventionen“ (UI-Dichte-Regel),
`src/frontend/CLAUDE.md` (Architektur, Lokalisierung, Vollbild, Fehlerbehandlung, kein Seiten-Scroll),
`tools/ui-sweep/README.md` (Prüfwerkzeug).

**Neue Entscheidungen hier eintragen.** Wer eine Gestaltungsentscheidung trifft (neues Muster, neue Ausnahme,
geänderte Regel), trägt sie (1) im passenden Abschnitt ein und (2) als Zeile im
[Änderungsprotokoll](#änderungsprotokoll) am Ende — Datum, Version, Entscheidung, Grund, Quelle (Fund-ID).
Im Code steht der Grund wie bisher als Kommentar: `UI-Sweep 2026-10-11 (r2-k-counter): …`.

---

## 2 Grundsätze

1. **Eine primäre Aktion je Ansicht**, höchstens drei sekundäre sichtbar, alles Weitere ins ⋮-Menü
   (UI-Dichte-Regel seit v0.334.0, `rookhub/CLAUDE.md`).
2. **Höchstens ein Satz Fließtext je Karte** — mehr gehört hinter das ?-Symbol (`app-help-hint`), nie als
   gestapelte `<p class="muted">`.
3. **Farben aus Tokens**, nicht als Hex-Wert (Abschnitt 3.1). Jede Farbe muss hell **und** dunkel tragen.
4. **Dunkel ist die Vorgabe** (RookHub, Turnierseite, LeagueHub, ClubHub folgen dem geteilten Design-Modus);
   KidHub ist bewusst nur hell.
5. **Handy zuerst prüfen** (390 px): die Seite scrollt nie waagerecht, breite Tabellen werden unter 600 px zu
   Karten, Tippziele sind mindestens 44 px groß.
6. **Laden, leer und Fehler sind drei verschiedene Zustände** — ein gescheitertes Laden sieht nie aus wie
   „es gibt nichts“.
7. **Nichts Internes zeigen:** keine Rechte-Schlüssel, Dateinamen, i18n-Schlüssel, PGN-Platzhalter („?“),
   rohe FEN-Zeilen oder Fachjargon (Engine-Karte, r2-rk-engine-jargon).
8. **Nichts ist ohne sichtbaren Grund gesperrt:** ein deaktivierter Knopf nennt den Grund darunter, Reiter
   werden nicht `[disabled]`, sondern erklären sich im Inhalt.
9. **Gleiche Sache, gleiche Form:** ein geteilter Baustein statt Varianten (Spielweise-Dialog, Zähler-Pille,
   Sperrkarte, Turnierkarte, Rückfrage-Dialog).
10. **Immer ein Weg zurück** (Rechtsseiten, Sperrkarten, Anmeldemasken der Kinderseite).
11. **Was nach HTTP angezeigt wird, liegt in Signalen** (Abschnitt 5.14).

---

## 3 Tokens

### 3.1 Farben

**RookHub und Turnierseite — Material-Thema** (`src/_tokens.scss`, eingebunden aus `src/styles.scss`):

```scss
html { @include mat.theme((color: (theme-type: light, primary: mat.$azure-palette, tertiary: mat.$blue-palette),
                          typography: Roboto, density: 0)); }
html.dark-theme { color-scheme: dark; @include mat.theme((color: (theme-type: dark, …))); }
```

- **Modus:** `ThemeService` (`src/app/core/theme.service.ts`) setzt `html.dark-theme`. Vorgabe `dark`; Wahl
  `system → light → dark` (`toggle()`), gespeichert in `localStorage rookhub_app_theme` und im geteilten Cookie
  `rookhub_theme` (gilt dadurch über RookHub, Turnierseite, LeagueHub und ClubHub hinweg). KidHub injiziert den
  Dienst nicht und bleibt hell.
- **Flächen:** `body { background-color: var(--mat-sys-surface) }` (`styles.scss`, UX-055). Die Textfarbe bleibt
  die des Browsers, weil die vielen `color-mix(var(--rh-ink) …)`-Töne davon ausgehen.
- **Material-Rollen** direkt nutzen, wo es sie gibt: `--mat-sys-primary`, `--mat-sys-on-primary`,
  `--mat-sys-error`, `--mat-sys-surface`, `--mat-sys-surface-container-*`, `--mat-sys-on-surface(-variant)`,
  `--mat-sys-outline(-variant)` (214 Verwendungen in `src/`, 68 in `src-turnier/`).

**Semantische Zustandsfarben** (`src/_tokens.scss`, Codereview F8-003) — **Vordergrund**-Tokens (Text, Symbol,
Rahmen), je Modus ≥ 4,5:1 auf Seite, Karte und Dialog, geprüft in `src/app/core/design-tokens.spec.ts`:

| Token | hell | dunkel | Bedeutung |
|---|---|---|---|
| `--rh-error` | `var(--mat-sys-error)` (#ba1a1a) | `var(--mat-sys-error)` (#ffb4ab) | Fehler, Löschen |
| `--rh-accent` | `var(--mat-sys-primary)` (#005cbb) | `var(--mat-sys-primary)` (#abc7ff) | Akzent, „aktiv“ |
| `--rh-success` | #1b5e20 | #81c784 | Erfolg, gelöst |
| `--rh-warn` | #bf360c | #ffb74d | Warnung, unsicher |
| `--rh-info` | #1565c0 | #90caf9 | Information |
| `--rh-hint` | #8a5300 | #ffb74d | „mit Hilfe/Tipp“ (Glühbirne im Kursfortschritt) — hell Bernstein-Braun, klar weg vom Fehler-Rot (`--rh-warn` hell #bf360c lag im Ton fast auf `--rh-error`); E-Ink #4d4d4d (0.808.x, d4) |
| `--rh-theme-bar` | #6a1b9a | #ba68c8 | nur Fläche: Balken „Nach Thema“ der Trainingsziele („Nach Quelle“ nutzt `--rh-info`). Balkenfüllungen haben hell und dunkel ≥ 3:1 gegen ihre Bahn (`design-tokens.spec.ts`, d15) |
| `--rh-photo-line`/`-edge`/`-blank`/`-check`/`-selected`, `--rh-square-check`/`-selected` | fest | = hell | Zeichnung über Foto bzw. Brett in „Stellung aus Bild“ (5.12), nicht für Text |

- **Getönte Flächen** nie mit dem Token direkt, sondern gemischt:
  `background: color-mix(in srgb, var(--rh-success) 18%, transparent)`.
- **Sekundärtext:** `color: color-mix(in srgb, var(--rh-ink) 60%, transparent)` (häufigster Wert). `--rh-ink` ist
  currentColor; **nie `currentColor` selbst in eine gemischte `color`** — Chrome/WebView 111–118 (Boox) zeigt die Schrift
  dann gar nicht. Nur `color` ist betroffen, Flächen/Rahmen/`fill`/`outline` bleiben bei `currentColor`. Eine Fläche mit
  eigener Schriftfarbe setzt `--rh-ink` mit. Wache: `app/ink-token.spec.ts`.
  Regel ab jetzt: **nicht unter 55 %** für lesbaren Text (60 % ergibt auf Weiß ≈ 5,7:1, 47 % nur ≈ 3,6:1).
  Trennlinien/Rahmen: `currentColor` 8–14 %.
- **Stufen-Raster** (Aktivität in /stats): hell läuft die Treppe von hellem zu dunklem Grün, dunkel umgekehrt (viel = hell) als
  Mischung aus `--rh-success` mit 35/55/77/100 %. Die schwächste Stufe liegt klar über der leeren Zelle, die stärkste erreicht
  ≥ 3:1 zur Karte. E-Ink behält seine Graustufen (3.6). (d15)
- **Brettfarben** (Brettthemen, Koordinaten in `styles.scss`) sind feste Werte und von der Token-Regel
  ausgenommen.
- **Ist-Stand / Regel:** In `src/` stehen noch ~830 Hex-Werte (häufigste: `#1976d2` 72×, `#2e7d32` 55×,
  `#3f51b5` 41×, `#c62828` 40×) gegen 43 Token-Verwendungen. **Regel ab jetzt:** neue Farben nur über Tokens;
  wer eine Komponente ohnehin anfasst, stellt ihre Zustandsfarben auf `var(--rh-…)` um.

Die Farbtabellen von KidHub, LeagueHub und ClubHub stehen in Abschnitt 8.

### 3.2 Abstände

Keine Abstands-Tokens; gemessen in `src/` (`gap`): 8px (135×), 6px (93×), 4px (87×), 0.5rem (82×), 12px (77×).
**Regel ab jetzt:** Raster 4 / 8 / 12 / 16 / 24 px (rem-Entsprechungen erlaubt); Seitenpolster 16 px;
Knopfreihen `gap: 8px` (eng: 0.5rem), Abschnitte 16–24 px.

### 3.3 Radien

| Oberfläche | häufigste Werte | Verwendung |
|---|---|---|
| RookHub | 4px (67×), 6px (52×), 8px (49×), 10px (36×), 999px (23×) | klein 4–6, Kästen/Banner 8, Pillen 999 |
| Turnierseite | 8px (12×), 4px, 999px | Karten 8, Abzeichen 999; Kartenaktionen am Handy 12 |
| KidHub | 999px, 18px, 16px, 24px, 20px | Pillen, große Knöpfe 18, Karten 16–24 |
| LeagueHub | 6px (21×), 4px, 10px | Knöpfe/Felder 6, Karten/Panels 10 |
| ClubHub | 10px, 8px, 50 % | Karten 10, Knöpfe 8, Reiter `8px 8px 0 0` |

Dialoge: Material-Vorgabe; der Spielweise-Dialog 20 px, als Blatt am Handy `20px 20px 0 0`.

### 3.4 Schatten / Höhe

- **RookHub/Turnierseite:** praktisch keine eigenen Schatten — Höhe kommt aus Material (`mat-card`, Dialog,
  Menü). Eigene Rahmen statt Schatten: `1px solid color-mix(in srgb, currentColor 14%, transparent)`.
- **KidHub:** „Knopf-Schatten“ ohne Unschärfe, `box-shadow: 0 Npx 0 var(--kid-shadow)` (N = 1…6), beim Drücken
  `transform: translateY(2–3px)` und kleinerer Schatten.
- **LeagueHub/ClubHub:** flach — 1 px Rahmen in `var(--line)`, keine Schatten (außer Abdunklung hinter Dialogen).

### 3.5 Typografie

| Oberfläche | Schrift | Grundgröße | Überschriften |
|---|---|---|---|
| RookHub, Turnierseite | Roboto (Material-Typo, `public/fonts/fonts.css`, selbst ausgeliefert) | Material body | Material; Seitentitel `h1` |
| KidHub | Roboto, kräftige Schnitte 700–900 | 1.05–1.3rem | 1.35–1.5rem, 800/900 |
| LeagueHub | Barlow (Text), Barlow Semi Condensed (`--cond`, Köpfe/Zahlen) | 17px/1.5 | 22–40px `--cond` 600–700 |
| ClubHub | Atkinson Hyperlegible (Text, eindeutige 0/O, 1/l/I), Zilla Slab (`--slab`) | 17px/1.5 | h1 32 / h2 23 / h3 19px |

- Symbole: **Material Icons** (Ligaturen, `<mat-icon>`), ebenfalls selbst ausgeliefert. KidHub nutzt Emoji
  (🦉, 🌐, ★, ✓). LeagueHub (Kontoknopf, Dateiwahl, Spielort) nimmt einfarbige Inline-SVG mit `currentColor` und `aria-hidden`, keine
  Emoji. (d16)
- **Goldene Schmuck-Symbole** (`app-gold-icon`, `shared/gold-icon/`, 1.241.0): nur RookHub, nur **groß** — Startseiten-Kacheln
  (40 px) und Leerzustände (56 px). In Menüs, Knöpfen und Listen bleiben Material Icons (die Linien laufen unter 40 px zu).
  Verlauf aus `--rh-gold-light/-mid/-deep` (hell dunkleres Gold, E-Ink schwarz), kein Leuchten, rein dekorativ
  (`aria-hidden`). Fehler- und Sperrzustände (`link_off`, `lock`, `cloud_off`) behalten Material. Neues Motiv: Raster 128,
  Strich 6, Punkte 13, als Pfad in `gold-icons.ts`; auf der Startseite hat jede Kachel ein eigenes. Suche ohne Treffer:
  `search-empty`; markierte Linien (Flashcards „Nur markierte“): `bookmark`, `pin` bleibt den gemerkten Linien vorbehalten (d16). Ebenso Schlussbilder (Training fertig: `trophy`, alles richtig: `verified`) und Buch ohne Titelbild (`book`).
  Ergebnis der Aufgabe (richtig/falsch/aufgegeben) behält Material in der Zustandsfarbe.
- **Tab- und App-Symbol** (RookHub, 1.242.0): goldener, gefüllter Turm auf `#17130a`. `icons/icon.svg` + `favicon.ico` = nur der
  Turm (muss bei 16 px drei getrennte Zinnen zeigen); `icons/app-icon.svg` und die PNGs = kleinerer Turm mit Verlauf und
  Leiterbahnen, alles im Kreis mit Radius 200 von 512 (runder Zuschnitt). `-maskable` und Apple ohne runde Ecken.
- Kleintext in RookHub: 0.85rem / 0.8rem / 0.9rem am häufigsten; Abzeichen 0.72rem.
- Zahlen in Tabellen: `font-variant-numeric: tabular-nums` (LeagueHub/ClubHub global auf `body`).
- Codes, FEN, Formular-Rohtext: `ui-monospace, SFMono-Regular, Menlo, monospace`.
- Eingabefelder auf Touch mindestens **16 px** Schrift (sonst zoomt iOS beim Antippen).
- Native Knöpfe und Felder (button, input, select, textarea) erben die Schrift über `:where(…) { font-family: inherit
  }` in styles.scss; keine Komponente setzt dafür eine eigene Schrift. (d14)

### 3.6 E-Ink-Modus

Für E-Ink-Tablets (Ziel: Boox Tab X C, 13,3", Kaleido 3, Android-Chrome, CSS-Viewport ≈ 960 × 1280 hoch). Gilt in
RookHub und der Turnierseite (beide laden `src/styles.scss` und starten über `applyEinkEarly()` in `main.ts`).

- **Schalter:** Profil → Darstellung (erste Karte), „E-Ink-Modus (dieses Gerät)“. **Je Gerät** in
  `localStorage rookhub_eink` = `'1'` (an) / `'0'` (aus), sofort wirksam. Ohne gespeicherte Wahl: an, wenn
  `matchMedia('(update: slow), (monochrome)')` passt (Boox meldet das meist nicht — darum der Schalter).
- **Mechanik:** `core/eink.ts` (Zustand, früh gesetzt, Klasse `eink` an `<html>` und `<body>`), `core/eink.service.ts`
  (Signal `enabled`, `set()`, `provideEinkMaterial()` in beiden `app.config.ts`), Stile zentral in `src/_eink.scss`
  (am Ende von `styles.scss`). Tests: `core/eink.service.spec.ts`, `core/eink-styles.spec.ts`,
  `core/eink-components.spec.ts` (Regeln gegen die echten gekapselten Stile der Seiten; neue Kästen, Chips und Nebentexte dort in
  die Tabellen eintragen, d16).
- **Was er tut:** alle `animation`/`transition` aus, `scroll-behavior: auto`; ausdrückliches
  `scrollTo/scrollBy/scrollIntoView({ behavior: 'smooth' })` wird zu `auto` (Wächter in `eink.ts`); Material-Ripples und
  -Animationen aus (`MAT_RIPPLE_GLOBAL_OPTIONS`, `MATERIAL_ANIMATIONS`); **immer hell** (ThemeService ignoriert „dunkel“,
  die Wahl bleibt gespeichert); Text #000 auf #fff, `--mat-sys-on-surface-variant` #333 (≥ 7:1), `--mat-sys-outline`
  schwarz, Karten/Dialoge/Menüs mit 2-px-Rahmen statt Schatten; Fokus 3 px schwarz, aktiv/gewählt
  (`aria-pressed`, `aria-selected`, `aria-current`, gewählter Umschalter) zusätzlich als 3-px-Innenrahmen + fett;
  unbestimmter Ladekreis = stehender gepunkteter Ring, unbestimmte Leiste = volle gestrichelte Leiste,
  bestimmte Leiste auf weißer Bahn mit 1-px-Umriss schwarz, damit auch 0 % zu sehen ist (d15); am Titelbild der E-Books 6 px hoch, Umriss vor den Balken (d16). Snackbar-Aktion
  („Schließen“) schwarz, fett, unterstrichen (Material färbt sie sonst blass für eine dunkle Fläche); Wahlkacheln
  (`.sm-choice` Spielweise, `.option` in „Als Baum herunterladen“ und Partie analysieren, `.cg-option` in „Dein Ergebnis“,
  `.cs-chip` in den Brett-Einstellungen) mit 2-px-Rahmen schwarz auf Weiß, auch beim Überfahren; Wahl-Pillen (Züge vergleichen,
  Quellen der Partiensuche; weitere unten) mit demselben Rahmen; gewählte Chips im Explorer und im Dialog „Interessante Stellung“ weiß mit
  3-px-Innenrahmen statt gefüllt, Polster größer als der Innenrahmen (d15, d16); Zugrecht-Zeile unter dem Puzzle-Brett (`.board-hint`) in
  #333 statt doppelt abgeblasst (weitere Nebentexte unten). Diagramme mit Stufen (Aktivitäts-Raster in /stats) als Helligkeitstreppe Weiß →
  #a3a3a3 → #6b6b6b → #333 → Schwarz mit 1-px-Rahmen je Zelle statt Farbtönen; Kurvenlinien schwarz, Fläche weiß mit
  Rahmen; Punkte der Bewertungskurve als weiße 16-px-Schilder mit schwarzem Rand und dem Zeichen der Zug-Klasse (`?`, `??`, `✗` …);
  in jedem Modus liegen sie ganz in der Kurve, auch an deren Rändern (d15); mehrere Kurven (Elo „Level: Alle“) schwarz mit je eigener Strichart, die Legende zeigt dasselbe Muster;
  Balken/Säulen #333 auf weißer, schwarz umrandeter Bahn, „schwach“ zusätzlich schraffiert (d4). Ebenso der Ziele-Tracker
  in /training-goals (d13): keins Weiß, teilweise #a3a3a3, erreicht Schwarz, je Zelle 1-px-Rahmen; „manuell“ als
  weiß-schwarzer Doppelrahmen innen, auch in der Legende; Trainingszeit-Balken #333. Gewählte End-Segmente
  einer Umschaltergruppe übernehmen die Rundung der Gruppe — der 3-px-Innenrahmen folgt der Pille (d4); bricht die
  Gruppe in zwei Zeilen um (Brett-Auswahl am Aufgabenblatt unter 900 px), entfällt die Rundung an der Zeilennaht, und die Trennlinie
  der Zeilen ist schwarz (d15). **Gesperrte
  Knöpfe** bleiben lesbar: Beschriftung #333 statt Material-Grau 38 %, „gesperrt“ zeigt die **Strichart**, nicht ein Grauton (d12).
  Rahmenknopf: gestrichelter 2-px-Rahmen. Gefüllter und erhöhter Knopf: weiße Fläche, gestrichelter 2-px-Umriss in #333 nach innen.
  Symbolknopf: gestrichelter 2-px-Ring in #333, 4 px nach innen. Umriss (`outline` mit negativem Versatz) statt Rahmen, damit sich die
  Maße beim Sperren nicht ändern. Eigene Knöpfe (`.mn-add`, `.mv` im Dialog „Züge vergleichen“, Pfeile der Jahresrückblick-Bühne in
  ihrer Schriftfarbe) folgen derselben Regel, Deckkraft 1 (d15). Auch sonst gedämpfte Knöpfe („Zum Anfang“/„Zum Ende“ der Partieseite)
  haben im Modus Deckkraft 1: Ring und Symbol so kräftig wie daneben (d15), ebenso Herz und Teilen in der Linienliste beim Durchsehen
  (d16). Eigene Overlays wie Changelog/Schnellstart
  (`.changelog-content`) sehen aus wie Dialoge: weiß, 2-px-Rahmen schwarz (d12). **Design-Wahl** (☰-Menü auf RookHub und Turnierseite, Untermenü System/Hell/Dunkel, 5.5) ist im Modus wirkungslos — das Menü zeigt
  statt ihrer den Hinweis „bleibt immer hell“ (wie die Profilkarte).
- **Eigene Kästen**, die sich sonst nur über `--mat-sys-surface-container` oder einen Schatten abheben, bekommen im Modus denselben
  2-px-Rahmen wie Karten (Pläne: Aufbau, Angepinntes, Belegkarten, Hinweise; Einstieg „Dein Jahr“; Lernkarte ohne Schatten, Nebentexte
  #333). Neue Kästen dieser Art in `_eink.scss` eintragen. (d15)
  Dazu gehören auch (d16): Karten der öffentlichen Startseite und ihrer Detailseiten (`.rh-landing-card`, `.rh-feature-cta`, Bild in
  `.rh-feature-shot`), „Deine Linien mit Engine“, Katalogzeilen, Blöcke neben der Partie samt Zugliste, Linienlisten, Formular-Werkbank (bis 720 px die Brettkarte ohne),
  Kästen des Gesamtbaums (Entwurf in der Knopfzeile und Zugliste am Handy bleiben rahmenlos), Live-Brettkarten (`.lb-card`, im
  Vollbild randlos) mit `.ls-moves` und der Engine-Kasten (`app-live-engine-panel .live`, Symbol schwarz). Getönte oder schwebende
  Kästen werden zusätzlich weiß und verlieren den Schatten: Kurzbericht, Update-Banner, Auswahlleisten (Kursseite, gemerkte
  Stellungen), Steuerleiste der Dashboard-Kacheln, Inhaltsleiste der Hilfe, Kommentarkasten der Löser, „Unbeendeter Lauf“ und „Auf
  Zeit“ im Endlos-Start, Statusleiste im Endlos-Lauf, Ladefehler und Warnhinweise des Turnierkalenders,
  Regelkästen der Pläne (links 4 px, auch schwach, verworfen und eigene), Sperrhinweis beim Bearbeiten eines Repertoires, Rückmeldekasten
  des Repertoire-Trainers (der Lernkasten in der Aufgabenzeile bleibt rahmenlos), Fehlertrainer, Puzzle-Liste im Endlos-Ergebnis, Zugliste
  und Lücken-Kasten der geteilten Rekonstruktion. Darf der Kasten nicht wachsen (Kopfleiste der
  Kalkulation, 40 px), steht der 2-px-Rahmen als Innenschatten.
  Trennlinien zwischen Listeneinträgen und unter Tabellenköpfen behalten ihre Breite und werden schwarz (Linienliste des Repertoires,
  Lochfinder, „Züge vergleichen“ der Pläne, Partienliste, Endlos-Ergebnis, Bestenliste der Wochenpost, „Benutzer je Land“, Karten und Tabellen der
  Trainingsziele). Die Linie unter jeder Material-Reiterleiste ist wie jede Trennlinie 2 px schwarz. Raumkarten der Analyseräume und die
  Konto-Hinweise der Anmeldemasken tragen den 2-px-Rahmen; neue Revanche-Meldung und angesprungene Anfrage bekommen ihn als Innenschatten.
  Tooltips sind hell wie Menüs: weiß, schwarze Schrift, 2-px-Rahmen.
- **Wahl-Pillen und Chips:** 2 px schwarz, **immer durchgezogen**, auch wo der Chip sonst gestrichelt ist („von anderen“, „mehr
  Schlagwörter“, `.wd-chip--add` am Aufgabenblatt) — gestrichelt heißt im Modus „gesperrt“. Gilt auch für Chips und Felder im Dialog
  „Interessante Stellung“, nicht gewählte Explorer-Chips, Zeichen-Knöpfe und Kommentarfeld der „Anmerkungen“, Filter der E-Books,
  entfernbare Filter-Chips (`.filter-chip`, `.hidden-chip`, auf Weiß), die Schnellauswahl im Endlos-Start und den Augen-Knopf unter dem
  Löser-Brett. Die unsichtbare Trefferfläche bleibt dabei 44 px. Kapitel-Farbpillen 2 px, Ergebnis-Pillen der Meisterpartien
  1 px; Zug-Pillen der Pläne weiß mit 2-px-Umriss statt Akzentfläche, ebenso anklickbare Züge in Kommentaren (`.cmt-move`, der aktive
  bleibt gefüllt) und „Brett eingefroren“ der Kalkulation, dort als Umriss nach innen, damit Umbruch und Höhe bleiben. Abzeichen der
  Kursseite und Status der Woodpecker-Karten 1 px in Schriftfarbe, Abzeichen der Turnierkarte 1 px, Warnungen darauf 2 px. „Tipps melden“ unter dem Löser-Brett wie der Tipp-Knopf.
  „Spätere Züge dieser Figur“ (Pläne) wie die übrigen Zug-Pillen; Seiten-Schild des Lochfinders und Status-Abzeichen der Linienliste weiß mit
  1-px-Umriss. Native Kästchen (`input type="checkbox"`) mit 2-px-Umriss in unveränderter Größe. (d16)
- **Regler** (`input type="range"`, „Rechentiefe des Computers“): Bahn weiß mit 2-px-Umriss schwarz, Griff schwarz; Lage und Zahl zeigen
  den Wert. (d16)
- **Gewählt: der 3-px-Innenrahmen liegt an der sichtbaren Fläche**, nicht am inneren Knopf (Ergebnis-Reiter am Analysebrett samt ×, ganze
  Zeile der Linienliste beim Durchsehen, Treffer im Lochfinder, aktueller Zug und aktuelle Stellung der geteilten Rekonstruktion). `aria-current="true"` hat bewusst keine allgemeine Regel (träfe auch Züge in Zuglisten und
  Fließtext): solche Stellen einzeln eintragen. (d16)
- **Weitere bedienbare und gesperrte Elemente:** „Zug zurück“/„Zug vor“ der Partieseite weiß, bedienbar mit durchgezogenem 2-px-Umriss nach
  innen, gesperrt gestrichelt; `.btn-sec` der Formular-Werkbank gesperrt ebenso. Gesperrte Menüeinträge: Deckkraft 1, Text und Symbol
  #333, gestrichelter 2-px-Umriss 4 px nach innen. Gesperrte Schalter: weiße Bahn mit gestricheltem Umriss, Griff #333 und deckend,
  seine Lage zeigt an/aus. Datei-Ablage: frei durchgezogen schwarz (auch wenn sie sonst gestrichelt ist), gesperrt gestrichelt #333
  ohne Deckkraft. (d16)
- **Nebentexte in #333 mit Deckkraft 1:** Leerzustände (`.empty-state`), Unterzeile der Übersichtskarten, Nebentexte von Kurskarte,
  Kursseite und Katalog, Trefferzahlen der E-Book-Filter, Nebenzeilen der Freunde- und Revanche-Seite, Endlos-Start und -Lauf, Ergebniskarte der
  Kalkulation, Symbole im Kommentarkasten und an der Uhr der Löser, Zugnummern beim Durchsehen, Repertoire-Seite, Linienliste, Lochfinder, Pläne, Fehlertrainer, geteilte Rekonstruktion,
  Endlos-Ergebnis, Wochenpost, Partienliste, Bestenlisten, Trainingsziele, Fußzeile sowie Kalender, Listen, Karte, Turnierverlauf und Profil der
  Turnierseite. Mischungen aus `--rh-ink`
  folgen dem E-Ink-Wert nicht von selbst: neue Nebentexte in `_eink.scss` eintragen oder gleich `--mat-sys-on-surface-variant`
  nehmen. (d16)
- **Weiterscroll-Hinweis:** statt des weichen Schattens (5.3, 5.6) eine harte, durchgezogene 4-px-Kante in Schwarz an der Seite, auf der
  noch etwas kommt; am Ende verschwindet sie. In Kästen mit Fließtext (Dialoginhalt, Kommentar), im Karten-Popup und in
  „Bretter hinzufügen“ liegt sie mit mindestens 2 px Weiß VOR der angeschnittenen Zeile, nie dahinter, in Dialogen von Rahmen zu Rahmen; der Inhalt verschiebt
  sich dadurch nicht (Dialoginhalt als Spalte mit `gap`: Abstand als `--rh-scroll-gap` in `_eink.scss` eintragen); der gekürzte Buchkommentar zeigt genau fünf ganze Zeilen. Scrollende Kästen nutzen `rh-scroll-hint`, `-y` oder `-x` mit `--rh-scroll-bg`; eine
  Komponente, die den Schatten nachbaut oder den Rand per Maske ausblendet, muss in die Liste in `_eink.scss`. Rollende Menüs zeigen die
  Kante ebenso, kurze nicht. Dialoge mit rollendem Inhalt haben über der Knopfzeile eine durchgehende 1-px-Linie in Schwarz von Rahmen zu
  Rahmen; solange noch etwas kommt, ist sie Teil der 4-px-Kante. (d16)
- **Fehlerhafte Felder:** Feldrahmen 3 px (im Fokus 5 px) und ein ⚠ mit leerem Alternativtext vor dem fetten Fehlertext, zentral für alle
  Material-Formularfelder — das Dunkelrot allein ist in Graustufen fast schwarz. (d16)
- **Monatsraster und Folienleiste:** im Turnierkalender Tage des Monats mit 1-px-Linie, Nachbarmonate ohne, heute 3 px. Im
  Jahresrückblick außerhalb der schwarzen Bühne gesehene Abschnitte schwarz gefüllt, offene weiß mit 1-px-Umriss, 8 px hoch. (d16)
- **Dialogbehälter ohne Fokusrahmen:** er ist kein Bedienelement, seine Fläche hat schon den 2-px-Rahmen; Knöpfe und Felder darin
  behalten 3 px schwarz. (d15) Menüeinträge tragen den 3-px-Fokusrahmen innen (`outline-offset: -3px`), weil das rollende Menü alles
  außerhalb abschneidet. (d16)
- **Turnierkarte (Leaflet):** Zoomknöpfe samt Trennlinie 2 px schwarz, an der Zoomgrenze gestrichelt; Popup weiß mit 2-px-Rahmen als
  Innenschatten (es darf nicht höher werden), auch an der Spitze; Kurzhinweis am Pin weiß mit 2-px-Rahmen. (d16)
- **Kartenpins** der Turnierkarte zeigen statt Farben **Muster** (8.2 „Karten-Pins“); die Legende mit denselben Mustern ist dort anfangs
  offen und steht unter der Karte statt darüber (1.155.0). Weitere Farb-Einteilungen ebenso: Muster statt Grautöne, Legende sichtbar.
- **Brett:** keine Zuganimation (`boardAnimation()` aus `eink.ts` in allen drei Brett-Komponenten); helle Felder weiß,
  dunkle #a3a3a3 **ohne Feldkanten** (das Kachelmuster ist 2 × 2 Felder groß — Kanten wurden am Kachelrand halbiert,
  jede zweite Linie war dicker); Kreise auf den Brettern der Pläne schwarz (Orange hat auf #a3a3a3 dieselbe Helligkeit),
  ebenso orange Pfeile auf allen Brettern (dritter Engine-Zug, sein Rang steht als Ziffer daran) und die Pfeile in „Figur anklicken“, spätere Züge gestrichelt; der Satz darunter nennt dann Stricharten statt Farben (d16);
  Umwandlungs-Auswahl ohne Schleier, dafür mit 2-px-Rahmen nach innen (d16); letzter Zug / Auswahl als Innenrahmen statt Farbfläche; **Schach** als scharfer
  Doppelrahmen (3 px schwarz · 3 px weiß · 3 px schwarz, d12 — der weiche Verlauf rasterte zu einem grauen Fleck);
  **aktuelle Figur** (Ein-Klick) 3 px schwarz gestrichelt, **vorgemerkter Zug** 4 px schwarz gepunktet statt Blauton (d13), **Auswahlring** des Trainingsmodus schwarz statt grün (d16);
  Zielpunkte schwarz; Pfeile
  volle Deckkraft; Koordinaten schwarz mit weißem Hof, auf chessground-Brettern unter 340 px gezeichneter Breite keine (außerhalb des Modus bleibt die Grenze
  bei 300 px, 5.12; Entscheidung des Betreibers 01.01.2027, d16). Die Farben, Felder und der Rahmen gelten auch fürs SVG-Brett `app-flashcard-board` (Lernkarten,
  Aufgabenblatt, Rekonstruktion: Felder per Klasse `fb-l`/`fb-d`, 2-px-Rahmen; mit Koordinaten am Brett statt um die Zeichnung, nur am Schirm, d16);
  die 340-px-Grenze gilt dort nicht: Die Koordinaten der Druckvorschau stehen neben dem Brett, nicht auf den Figuren, und bleiben. **Nachbild-Löscher:** bei einer ganz anderen Stellung (> 4
  Felder anders, `isBoardSwitch`) oder beim Drehen legt `flashEinkRefresh()` je 160 ms Schwarz, dann Weiß über das
  Brett — eine Webseite kann am Gerät keine Vollauffrischung anfordern, das Durchfahren beider Extreme ersetzt sie fürs
  Brett. Ein normaler Zug blitzt nicht.
- **Brettrahmen:** Die 2 px hängen am gezeichneten Brett (`cg-container`), nicht an der bis zu 7 px größeren Hülle `.cg-wrap` (5.12);
  Breite mal `--rh-ui-zoom`, weil `cg-container` den UI-Zoom aufhebt. Auch die Brett-Vorschau in den Einstellungen zeigt weiße und
  graue Felder mit 2-px-Rahmen, also das Brett, wie es im Modus aussieht; über ihr bleiben 2 px frei, damit der rollende Dialoginhalt
  den Rahmen oben nicht abschneidet. (d15) Die Wahl des Brett-Designs bleibt bedienbar (sie hängt am Konto und wirkt auf anderen
  Geräten); darunter steht „Im E-Ink-Modus bleibt das Brett weiß und grau.“ (d16)
- **E-Book-Leser:** Diagrammzonen ohne Dauerrahmen (auch nicht auf Touch), nur das aktive Diagramm 2 px schwarz
  (PDF `.pv-zone` in `_eink.scss`, EPUB per Klasse `eink` im Kapitel-Dokument); Mausrad/Scrollen bleiben; Pfeil hoch/runter blättert eine Bildschirmhöhe (PDF, `pageBy`), Tippzonen
  am linken/rechten Buchrand (12 %, ≥ 44 px) blättern zurück/vor (EPUB: Seite, PDF: Bildschirmhöhe).
- **Regel für neue UI:** keine Pflicht-Animationen — jeder Zustand muss ohne Übergang verständlich sein (kein Inhalt,
  der erst „einfährt“, keine Rückmeldung nur als Animation/Ripple: Ergebnis als Text oder Zustand). Bedeutung **nie nur
  über Farbe** (zusätzlich Symbol, Text oder Rahmen). Keine Bedeutung in Haarlinien oder hellen Grautönen. Eigene
  JS-Animationen (Zähler, Fortschritt, Bewegung) fragen `isEinkActive()` bzw. `EinkService.enabled()` und springen.

### 3.7 UI-Skalierung (je Gerät)

Für große Tablets (Boox Tab X C: 13,3", CSS-Viewport ≈ 960 px, dort ist alles winzig). Gilt in RookHub und der
Turnierseite (`applyUiScaleEarly()` in beiden `main.ts`, vor dem ersten Bild).

- **Auswahl:** Profil → Darstellung (erste Karte), unter dem E-Ink-Schalter: „UI-Größe (dieses Gerät)“ als
  Segmentgruppe 100 / 125 / 150 / 175 / 200 %. **Je Gerät** in `localStorage rookhub_ui_scale` (Ganzzahl Prozent;
  100 = Schlüssel entfernt), sofort wirksam; scheitert das Speichern → Snackbar „gilt nur bis zum Neuladen“.
- **Mechanik** (`core/ui-scale.ts`, `core/ui-scale.service.ts`, Tests `core/ui-scale.spec.ts`): auf Touch-/Mobilbrowsern
  (`(hover: none) and (pointer: coarse)` oder Android/iOS-UA) Meta-Viewport `width=<Bildschirmbreite ÷ S>,
  initial-scale=S` — der Browser rechnet ein schmaleres Layout und vergrößert es wie beim Aufziehen, alle Treffer und
  Koordinaten bleiben stimmig; nach Drehen neu berechnet. Greift der Meta-Viewport nicht (Desktop, Windows-Tablet),
  CSS `zoom` auf `<html>`; `cg-container` hebt den Zoom dort auf, weil Chessground Figurenlagen aus
  `getBoundingClientRect` als px-`translate()` setzt (sonst doppelt skaliert).
- **Fenstermaße unter `zoom`** (`core/ui-zoom-viewport.ts`): Media-Queries, `vw`/`vh` und `matchMedia` kennen den Zoom nicht
  (1 366 px Fenster bei 150 % = 910 CSS-px). Sie werden zentral in den geladenen Stylesheets umgerechnet, nur bei zoom ≠ 1 —
  Seiten schreiben ihre Grenzen und Fensterlängen ganz normal. In TypeScript `layoutViewport()` statt `innerWidth`/`innerHeight`.
- **Schmalste Fenster:** 390-px-Handy bei 150 % = 260 CSS-px, bei 200 % = 195. Feste Mindestbreiten als `min(280px, 100%)`,
  Rasterspuren als `minmax(min(100%, 280px), 1fr)`, einzeilige Leisten brechen unter 320 px um (`features/narrow-window.spec.ts`).
- **Unter 300 px** (Handy ab 150 %): gemeinsame Regeln in `src/_narrow.scss` (Wörter trennen, Knopftexte umbrechen, Felder schmaler,
  Dialoge ohne Materials 280-px-Mindestbreite). Dialoge scrollen unter 320 px (ab 125 %) als Ganzes, damit Titel + Inhalt + Knöpfe nie höher als das Fenster
  sind (UI-Sweep `overlay`). Lange Lesetexte im bildschirmfüllenden Dialog (Anleitung im Endspieltrainer) rollen dagegen innen, damit „Schließen“ stehen bleibt.
  In Zeilen aus Text + Knöpfen nimmt der Text die ganze Breite, die Knöpfe stehen darunter — nie Text in einer Spalte aus einzelnen
  Buchstaben (UI-Sweep `stacked-text`). Kopfleiste: Vollbild steht unter 260 px, „Anmelden“ unter 320 px oben im ☰.
- **Regel für neue UI:** Lagen/Größen aus `getBoundingClientRect` nie als px-Werte zurück in ein Element INNERHALB der
  Seite schreiben — Verhältnisse rechnen (`(clientX − left) / width`) oder `offsetWidth` nehmen. Canvas-Auflösung
  zusätzlich mit `currentUiScale() / 100` multiplizieren, sonst wird gezeichneter Inhalt (PDF-Seiten) unscharf
  hochgezogen — `devicePixelRatio` bleibt bei beiden Wegen gleich.

---

## 4 Layout & Breakpoints

### 4.1 Seitenbreite

- `:root { --page-max-width: 1240px; }` (`styles.scss`, UI-Welle 3). Inhaltsseiten:
  `max-width: min(var(--page-max-width), 96vw); margin: 0 auto;` (16 Stellen). Ausnahme: Admin-Tabellen
  1400 px (`features/admin/admin.component.scss`). Seiten ohne eigenes Innenpolster nehmen
  `min(var(--page-max-width), calc(100% - 32px))`, damit am Handy 16 px Rand je Seite bleiben (Pläne); `96vw` allein ergibt dort nur
  rund 8 px. Der Repertoire-Trainer hat unter 600 px ebenfalls 16 px Seitenrand. (d16)
- Eigene Spalten: KidHub `KID_PAGE_WIDTH = { home: 1160, map: 980, list: 820, legal: 840 }`
  (`src-kidhub/app/shared/kids-layout.ts`); LeagueHub `.wrap` 780 / `.wrap.mid` 1240 / `.wrap.wide` 1440;
  ClubHub `.wrap` 860.
- **Ist:** viele RookHub-Seiten haben noch feste Werte (768 px 18×, 760 px 12×, 600 px 9×). **Regel ab jetzt:**
  neue Inhaltsseiten nur über `--page-max-width`; schmaler nur für Formular-/Leseseiten (Anmeldekarte 400 px,
  Rechtstexte), dann begründet.
- **Breitbild-Stufe ≥ 2400 px** (UI-Sweep u1, 0.762.0): Token `--page-max-width-wide` (`styles.scss`; unter 2400 px
  = `--page-max-width`, ab 2400 px **1880 px**). **Nur** Raster-, Tabellen- und Brettseiten nehmen es — opt-in je Seite
  und ausschließlich innerhalb `@media (min-width: 2400px)`: `max-width: min(var(--page-max-width-wide, 1880px), 96vw)`.
  Bisher: Dashboard (5 Kachelspalten), Kurse (6 Spalten), Linien durchsehen (Brett bis Fensterhöhe), Repertoires, Aufgabenblätter, Punktepartie-Liste, Admin,
  Statistik (zweispaltig), Turnier-Verlauf, Gespeicherte Partien, Punktepartie-Brett, Spielervorbereitung (Statistik-Blöcke
  nebeneinander), geteilte Linie `/l` und Rekonstruktion `/r` (Brett bis Fensterhöhe, ≤ 1 080 px), Puzzle-Löser (Standard, Endlos-Spielbrett, Buch/Kurs/Tagespuzzle/Wochenpost: Brett bis Fensterhöhe, daneben ≥ 360 px Seitenspalte), Rekonstruktion (Liste + Bearbeiten: Brett-Editor bis 900 px, Brett bis Fensterhöhe), Woodpecker (Kartenraster; Löser wie die Puzzle-Löser), Trainerstunden-Liste (d13), E-Book-Bibliothek (Regal; der Leser deckelt „Breite füllen“ auf 1 400 px, Brett-Leiste bis zur Fensterhöhe, höchstens 46vw — eigene Breite per Ziehgriff gewinnt). Listen in der breiten Seite dürfen die Zeile nicht auseinanderziehen: Zahlenspalten wachsen mit, schmale Zeilen laufen zweispaltig (Punktepartie-Liste), Datum/Gegner auf Inhaltsbreite (b1). Sperr-/Fehlerkarten einer breiten Seite bleiben bei `--page-max-width`; in LeagueHub stehen bei der Formular-Korrektur (`.wrap.wide`) dann auch Kopf, Inhalt und Fuß in der Breite von `.wrap.mid`, damit der Kopf nicht springt (d16). **Lese- und Formularseiten bleiben** bei `--page-max-width` bzw. ihrer
  schmaleren Breite. Unter 2400 px ändert sich dadurch nichts (Laptop/Handy/1920 pixelgleich). Bretter wachsen dort
  höchstens bis zur Fensterhöhe (`min(…, calc(100vh - Kopf/Leisten))`). Die Kopfleiste (RookHub + Turnier) bleibt
  randlos, ihr Inhalt rückt ab 2400 px auf die Inhaltskante **der jeweiligen Seite** (Logo-Kante = Inhalt-Kante + 16 px, ☰ ebenso
  rechts; b1): `padding-inline: max(16px, calc((100% - var(--nav-edge, var(--page-max-width-wide, 1880px))) / 2 + 16px))`.
  `--nav-edge` misst die Kopfleiste selbst (`shared/navbar/nav-edge.ts`, RookHub + Turnier): vom Seiten-Host in `<main>`
  abwärts der erste Kasten, der schmaler als `<main>` ist (Seitencontainer mit `max-width`/`fit-content`); nach Navigation,
  Größen- und Inhaltswechsel neu. **Keine Liste je Seite** — neue Seiten fluchten von selbst. Randloser Inhalt oder ein
  Kasten unter 560 px (Ladekreis) → Rückfall `--page-max-width-wide`. Unter 2400 px wird nichts gemessen.
  Randlose Seiten mit eigener Werkzeugleiste (4.5, z. B. E-Book-Leser) tragen `data-nav-edge="full"` am Seitenkasten:
  die Suche endet dort, der Kopfinhalt steht wie die Leiste bei 16 px (c2).
  Kalkulations-Modus ausgenommen. Prüfung: `features/page-width.spec.ts`, `shared/navbar/nav-edge.spec.ts` (iframe 2 560 px).

### 4.2 Breakpoints (gemessen: 157 `@media`-Regeln)

| Grenze | Anzahl | Bedeutung |
|---|---|---|
| `max-width: 768px` | 37 | Navigation → Hamburger, PGN-Dialog randlos, Fußzeile, Tablet hochkant |
| `max-width: 600px` / `599.98px` | 15 / 5 | **Handy**: Tabellen → Karten, Dialog → Blatt, Beschriftungen unter Symbolen |
| `min-width: 900px` / `max-width: 899.98px` | 12 / 3 | zweispaltig (Brett + Seitenleiste), Kalkulations-Modus |
| `max-width: 640px` (+ `min-width: 641px`) | 9 | LeagueHub/ClubHub-Handy |
| `max-width: 520px`, `480px`/`479.98px` | 6, 7 | Feinschliff (Navbar abgemeldet, Kandidatenzeilen) |
| Einzelwerte 280–1400 px | je 1–3 | Sonderfälle |

**Regel ab jetzt:** drei Stufen — **< 600 px** (Handy), **≤ 768 px** (Navigation/Tablet), **≥ 900 px**
(mehrspaltig). Obergrenzen als `599.98px` / `899.98px` oder Bereichsschreibweise (`(width < 600px)`, wie
`KID_STACKED`) — nie `599px`, sonst entstehen 1-px-Lücken. 480/380 px nur für Feinschliff einzelner
Komponenten. LeagueHub/ClubHub behalten ihre 640-px-Stufe.
Vierte Stufe nach oben: **≥ 2400 px** (`min-width: 2400px`, Breitbild 21:9/4K) — nur für die Breitbild-Regeln aus 4.1
(Raster-, Tabellen- und Brettseiten, Kopfleiste); Lese- und Formularseiten bekommen dort keine eigenen Regeln.

Weitere Medienabfragen: `(pointer: coarse)` für Touch-Vergrößerungen (8×), `(hover: hover) and (pointer: fine)`,
`(prefers-reduced-motion: reduce)` für jede Animation (7×), `print` blendet Navbar/Fußzeile aus.

### 4.3 Containerabfragen

Komponenten, die in verschiedenen Breiten leben, fragen den Container statt des Fensters:
LeagueHub `.club-scroll` / `.scan-wrap` (`container-type: inline-size`, Karten unter 640 px Containerbreite).
Für neue Listen in Karten/Seitenleisten bevorzugt.

### 4.4 Kein waagerechter Seiten-Scroll

Breite Inhalte bekommen ein **eigenes** `overflow-x: auto` (Tabellen: `min-width` auf die Tabelle, Wrapper
scrollt; Streifen: `flex: 1 0 <Mindestbreite>`). Der scrollende Wrapper zeigt, dass rechts noch etwas kommt:
`rh-scroll-hint-x` (global in `styles.scss`, Weiterscroll-Schatten wie `rh-scroll-hint`, um 90° gedreht; `--rh-scroll-bg`
= Fläche des Behälters), die erste Spalte (Datum, Name) bleibt `position: sticky; left: 0` stehen (Trainingsziele →
Verlauf, d12; nicht, wo sie das meiste verdecken würde: Endlos-Verlauf, Datum samt Zeit-Abzeichen ≈ 280 px, d13). Die klebende Zelle ist deckend
(gedämpfte Zeilen: `opacity` auf ihren Inhalt, nicht auf die Zelle), am Handy höchstens `min(176px, 45vw)` breit; eine `mat-table` wird dafür
durchsichtig, Zellen mit Brett oder Schaltern bekommen `isolation: isolate` (Admin Bücher, Engines, Diagramm-Meldungen, d13). Begründung und Test-Muster (`scrollWidth <= clientWidth` bei
390 px) in `src/frontend/CLAUDE.md` → „Kein horizontaler Seiten-Scroll“. Der UI-Sweep prüft „Seite zu breit“
und „ragt raus“ automatisch.
- **Der Platz der senkrechten Rollleiste ist immer reserviert** (`scrollbar-gutter: stable` an `html`, außer im Vollbild): Kopfzeile
  und Inhalt springen nicht, wenn eine Seite kürzer wird oder ein Dialog aufgeht. Eine Liste, deren Inhalt passt, zeigt keine
  Rollleiste, auch wenn Tippflächen über die letzte Zeile ragen (Polster unten). (1.245.3)

### 4.5 Sonderlayouts

- **Vollbild-Brett / App-Vollbild:** `shared/fullscreen/` (Details `src/frontend/CLAUDE.md`). Ins Vollbild
  projizierte Elemente tragen `data-fs-only`.
  **App-Vollbild ab 900 px:** quer Brett an der Fensterhöhe, Infos daneben; **hochkant einspaltig** — Brett über die
  volle Breite (mindestens 14 rem bleiben darunter frei), Infos darunter, oben 42 px für die beiden Vollbild-Knöpfe
  (1.150.4 Kurs-Löser, Durchblättern, Kalkulation; 1.153.2 Standard-Puzzle, Endlos, Repertoire-Trainer).
- **Angedockte Kopfleiste** (`body.nav-docked`, alle Breiten, 0.785.x): Seiten mit eigener Werkzeugleiste (E-Book-Leser)
  bekommen EINE Leiste — die Kopfleiste liegt 48 px hoch oben rechts darauf (Regeln in `navbar.component`, Breite als
  `--rh-nav-w`); Vorbild ist der Kalkulations-Modus.
- **Kalkulations-Modus** (`body.calc-mode`, ab 900 px): Navbar schwebt oben rechts, Fußzeile unten rechts
  (`styles.scss`).
- **KidHub-Aufgabenseiten:** Brettgröße als Variable `--kid-board`/`--kid-row` in der App-Hülle, drei Ansichten
  (`KID_STACKED`, `KID_SHORT`, PC).

### 4.6 Erster Blick und Scrollen

**Falz** = was beim Öffnen ohne Scrollen sichtbar ist. Geprüft in **drei Ansichten**: Handy 390 × 844, Laptop
1366 × 768, großer Bildschirm 1920 × 1080.

*Erster Blick*
1. Jede Seite hat eine **Hauptsache** — der Inhalt oder die Aktion, für die man kommt (Brett, Liste/Tabelle,
   Hauptknopf, Formular). Sie steht im Routen-Katalog des UI-Sweeps (`main`).
2. Die Hauptsache **beginnt über der Falz**, in allen drei Ansichten (Listen: mindestens der erste Eintrag;
   Hauptknopf: ganz).
3. **Vorlauf** (App-Kopf, Seitenkopf, Banner, Erklärtext, Filter über der Hauptsache) höchstens **40 %** der Höhe
   (Handy ≈ 340 px, Laptop ≈ 300 px, groß ≈ 430 px).
4. **Großer Bildschirm nutzt den Platz:** keine schmale Spalte mit leerem Rest, wenn der Inhalt Breite brauchen könnte
   (z. B. Brett und Zugliste nebeneinander statt untereinander); Fließtext bleibt bei ≤ ~75 Zeichen je Zeile. Die
   Hauptsache steht nicht verloren in einer Ecke.
5. **Erklärtexte** über der Hauptsache höchstens 3 Zeilen; Längeres hinter „Mehr“/ⓘ oder unter die Hauptsache.
6. **Höchstens ein Banner** über der Hauptsache; weitere Hinweise darunter oder in die Glocke.
7. **Filter/Einstellungen** mit mehr als einer Zeile am Handy zugeklappt („Filter ▾“, aktive Filter als Chips); in den
   Benachrichtigungen bleiben nur ausgeblendete Kategorien als Chips stehen, ein Klick blendet sie wieder ein (d15).
8. Gilt auch für **Leer- und Fehlerzustände**: Hinweis samt Weg zum Weiterkommen über der Falz.

*Nach dem Scrollen*

9. **Klebende Leisten** zusammen höchstens 64 px (Handy) bzw. 72 px (Laptop/groß); sie verdecken keine Fokus- und
   Ankerziele (`scroll-padding-top`).
10. Unter **schwebenden/klebenden Elementen unten** (FAB, Speichern-Leiste) bleibt der letzte Inhalt frei.
11. **Seitenlänge** je Ansicht: ab **6 Bildschirmen** braucht die Seite Gliederung (Abschnittsköpfe mit Sprung,
    geteilte Listen mit „Mehr“/Seiten); ab **12 Bildschirmen** ist es ein Befund.
12. **Abschnitte bleiben einordenbar:** eigener Kopf je Abschnitt; lange Tabellen behalten ihren Kopf.
13. **Unten gelten dieselben Regeln wie oben:** keine engeren Abstände, keine abgeschnittenen Texte, letzte Karte mit
    Abstand zum Fuß.

*Prüfung (UI-Sweep):* gemessen ohne Modell in allen drei Ansichten — Lage der Hauptsache (2), Vorlauf (3),
Bannerzahl (6), klebende Leisten (9), Verdeckung unten (10), Seitenlänge (11). Bilder fürs Modell: „Erster Blick“
(ein Bildschirm je Ansicht, Regeln 1–8) und „Gescrollt“ (bildschirmhohe Streifen, 10 % Überlappung, Originalgröße,
nur bei Seiten über 2 Bildschirmen, Regeln 9–13).

**Ausnahmen:** Vollbild-Brett, Dialoge, Druckansicht des Aufgabenblatts.

**Fester Rahmen statt Seiten-Scroll** (Gesamtbaum und „Stellungen üben“ unter 600 px, 8.1): die Seite ist fensterhoch, das
Brett ein fester Bereich, nur der Inhalt darunter scrollt. Eine Ausnahme nur für diese beiden Seiten.

*Muster zum Straffen* (Falz-Runde 16.10., 0.806.x):
- **Gleichartige Hinweise zusammenfassen:** trainieren heute mehrere Gruppen, steht EIN Streifen mit einem Knopf je
  Ziel (ClubHub-Kartei), nie ein Streifen je Gruppe.
- **Titel, die den aktiven Reiter wiederholen**, stehen am Handy nur für Vorleser (ClubHub „Kartei“); ihre Zeile nimmt
  Suche + Anlege-Knöpfe auf. **Rücklinks** am Handy als „←“ vor der Überschrift (Ziel im Text für Vorleser, LeagueHub
  Formular-Korrektur), „Speichern ↓“ in die Zeile darunter.
- **Erklärsatz zur Aktion steht bei der Aktion:** unter dem Startknopf (Fehler nachspielen), in der Formularkarte
  (Partie-Analysen), sonst im ⓘ am Titel; der Leerhinweis steht vor dem Formular, nicht darunter.
- **Abstände vor der Hauptsache** 8–12 px statt 16–24 px (Seitenrand oben, Suchzeile, Zählerzeile); Tippziele bleiben
  ≥ 44 px (Nebenknöpfe in Bannern dürfen wie `.btn.slim` 36 px sein).
- **Lange Listen am Handy:** Regal-Karten werden zu kompakten Zeilen (Titelbild 64 px | Angaben | Symbolknöpfe,
  E-Books); Turnierliste lädt am Handy 25 statt 50 je Abruf; Kurs-Linien einspaltig mit Kapiteln als Aufklapper
  (offen ist das Kapitel der Auswahl, Springen öffnet das Zielkapitel).
- **Brett + schmale Liste nebeneinander ab 600 px** (Repertoire-Baum), statt 640-px-Brett darüber.
- **Profil:** die Darstellungs-Karte (Theme/E-Ink/UI-Größe) steht auf Nutzerwunsch ganz oben und ist dort die
  Hauptsache; sie bleibt knapp (Hinweise 0,8125 rem, Gerätebefund 0,75 rem, UI-Größe ohne Häkchen in einer Zeile).

*Niedrige Fenster* (0.808.x · Boox 200 % Falz): Boox Tab X C mit UI-Größe 200 % (3.7) rechnet **480 × 640** CSS-px,
kleine Handys ≈ 375 × 667 — die Handy-Anordnung ist auf 844 px Höhe ausgelegt. Regeln 2–3 gelten dort genauso
(Vorlauf ≤ 40 % ≈ 256 px). Abfrage überall gleich: **`@media (max-width: 768px) and (max-height: 720px)`** (Handy
hochkant, Tablet und Laptop greifen nicht).
- **Eine gemeinsame Regel** in `styles.scss` (nur RookHub + Turnierseite, Seiten hinter `app-navbar`/`trn-navbar`):
  App-Kopf 48 statt 56 px (Abzeichen an Glocke/Post rücken mit `top: 4px` in die Leiste), Material-Suchfelder 44 statt
  56 px, Reiter 40 statt 48 px, Seitentitel `h1` 1,5 rem, Abschnittstitel `h2` 1,125 rem mit knappen Rändern.
  Komponenten, die `h1`/`h2` selbst setzen, behalten ihre Werte. Tippziele bleiben ≥ 44 px.
- **Je Seite nur, wo das nicht reicht**, in derselben Abfrage und NACH der Grundregel: Seitenrand oben und Abstände vor
  der Hauptsache 4–8 px (Gespeicherte Partien, Aufgabenblätter, Punktepartie, Rekonstruktion, Kurse, Turnier-Kopf);
  Nebenknöpfe mit langem Namen als Symbolknopf, der Name bleibt im `aria-label`/`title` (Aufgabenblatt: „Drucken / als
  PDF speichern“ in die Titelzeile, „Link kopieren“, seit d13 auch am Handy; Gespeicherte Partien: beide Kopfknöpfe; Kursseite: „Zurück“ als „←“ vor dem Titel); Banner/„Kurz erzählt“
  in 0,875 rem mit 6 px Polster (E-Books ohne Anmeldung, Partieseite); Turnier-Kopf Titel 1,125 rem, Sortierknopf so hoch
  wie das 40-px-Suchfeld; Lernkarte richtet sich nach der Fensterhöhe (`min(92vw, 100vh − 230px)`), damit sie ganz über
  die Falz passt; Repertoire-Brett (Baum/Lochfinder) `min(100%, max(300px, 100vh − 300px))` — Höhenabzüge ohne
  Untergrenze ergaben dort 160 px (d4). Aktualisieren-Banner: der Knopf wird zum 44-px-Symbolknopf in der Satzzeile (die Zahl
  steht im Satz, der Name bleibt für Vorleser; d13). Partieseite: der Zusammenfassungs-Status zeigt nur Sanduhr, Uhr und ⓘ, der Text
  ist sichtbar verborgen (bleibt für Vorleser; d12). Verborgen werden darf ein Statustext nur, wenn daneben in jedem Zustand ein ⓘ steht,
  das ihn beim Antippen nennt; im Leerzustand der Zusammenfassungsseite bleibt er immer stehen (d15).
- **Pläne:** kein Seitenrand oben, Zeilenabstand der Leiste und Zählerzeile 4 px; Regler und Ankreuzfeld liegen hinter einem Aufklappknopf
  rechts in der Zählerzeile (8.1), dieser auch an jedem Handy unter 600 px (d16). Zugeklappt beginnt das Brett bei 480 × 640 px in jeder Ansicht bei höchstens 256 px. (d15)
- Prüfung: UI-Sweep `--viewport boox --theme eink --ui-scale 200`; Regeltexte in `features/low-window-fold.spec.ts`
  (samt Wirkung im 480 × 640-iframe), Turnier-Kopf in `tournament-detail.component.spec.ts`/`tournament-tables…spec.ts`.
- Auch Filterkästen im Adminbereich sind auf jeder Breite zugeklappt (Bücherverwaltung wie Meisterpartien): Suche und
  „Filter“ mit Anzahl in einer Zeile, gesetzte Filter als Chips. Ein Von-bis-Paar zählt als ein Filter. (d14)
  Gleichartige Ja/Nein-Spalten haben alle ihren Filter „Alle/Ja/Nein“, in der Reihenfolge der Spalten (Bücher: auch „Kinder“, d15).
- **„Zurück“ landet an derselben Stelle der Liste** (Browser und Zurück-Pfeil der App, `core/scroll-memory.ts`), auch wenn die Liste
  erst nachlädt; rollt der Nutzer inzwischen selbst, gilt das. (1.245.3) Der Pfeil der App führt dafür auf genau die verlassene Adresse
  samt Teil, „alle“ und Suche (Trainerstunden, d16).
- Öffnet ein Knopf etwas außerhalb des Bilds (Stellungseditor, Ergebnis eines Dialogs), rollt die Seite dorthin. (1.245.3)
- Klappt eine Zeile in einem Rollbereich auf und endet ihr Inhalt unter dem sichtbaren Rand, rollt die Zeile nach oben, auch noch
  einmal nach dem Nachladen; passt alles ins Bild oder wird zugeklappt, rollt nichts (Woodpecker, Kapitel im festen Satz). (d16)

---

## 5 Komponenten-Muster

### 5.1 Seitenkopf

```html
<div class="header">
  <h1>{{ 'courses.title' | translate }}</h1>
  <div class="header-actions"> <!-- sekundär zuerst, primär zuletzt (rechts) --> </div>
</div>
<p class="intro">Ein Satz.</p>   <!-- mehr → app-help-hint; bei Übersichten entfällt die Zeile, siehe unten -->
```

**Übersichten: Erklärsatz nur im Symbol am Titel** (`app-help-hint icon="info_outline"` im `h1`, auf jeder Breite); im
Leerzustand darf er sichtbar sein. Gilt für Repertoires, Kurse, Partien, Aufgabenblätter, E-Books, Trainerstunden (d15) und Merksätze (`/maxims`, d16).

`.header { display: flex; justify-content: space-between; align-items: center; gap: 12px }`,
`.header h1 { margin: 0 }`, `.header-actions { display: flex; gap: .5rem; flex-wrap: wrap }`; am Handy bricht
die Aktionszeile unter den Titel (`flex-basis: 100%`) (Vorbild `features/courses/course-list.component.ts`).
Ist: Klassen `.head` (15×) und `.header` (11×) — **Regel ab jetzt:** `.header` / `.header-actions`.

**Zurück-Weg auf Unterseiten** (seit 1.047.0): Eine Unterseite führt über einen Zurück-Pfeil (`arrow_back`) vorn im Kopf
**eine Stufe hoch**, nicht zur Startseite des Bereichs — Linie → Linienübersicht → Liste. Der Pfeil ist ein Link auf eine
**feste Route** (`routerLink`, kein `history.back()`), damit er auch nach Direktaufruf oder Deep-Link trägt; Mittelklick
öffnet die Stufe in neuem Tab. Wo der Kontext eine Stelle der Oberseite meint, trägt er sie als Abfrage mit (Kurs-Kapitel:
`/courses/:id?chapter=<Index>` klappt das Kapitel auf und holt es ins Bild). Platzsparend als Symbolknopf mit Namen im
`aria-label`/Tooltip (`appIconLabel`, „Zurück zum Kurs“, „Zurück zu den Repertoires“); wo der Kopf Platz hat, als
Rahmenknopf „← Zurück“. Kurse: Durchsehen, Löser (Kontextkarte) und Kalkulieren → Kursseite → `/courses`; Repertoire:
gewählte Linie → „Alle Linien“ (in der Seite, nimmt `?line`/`?ply` aus der Adresse) → Kopfpfeil `/repertoires`; Trainer
und Flashcards → Repertoireseite. Partie-Analyse → `/analysis/games`, Analyse-Aufträge → `/analysis`; rechts im Kopf stehen nur
Aktionen und Querverweise, nie der Rückweg (d16). Gäste (öffentlicher Kurs über Kurz-URL) gehen zur Startseite (UX-024).
- Aktionen eines Abschnittskopfs stehen in einer Gruppe (`.section-actions`). Passen zwei Knöpfe am Handy nicht neben
  den Titel, brechen sie gemeinsam in eine Zeile darunter und tragen dort Kurztexte (voller Name im aria-label); ein
  einzelner Knopf bleibt neben dem Titel. (d14)

### 5.2 Karten

- RookHub/Turnierseite: `mat-card`. **Karten einer Liste sind gleich hoch, Titel einzeilig mit „…“, die
  Aktionszeile sitzt unten bündig** (r2-rg-rep-cards); die Art als kleines Abzeichen neben dem Titel.
- Aktionszeile: primäre Aktion (`mat-flat-button color="primary"`), ggf. eine sekundäre, rechts das ⋮
  (Vorbild `features/courses/course-card.component.ts`).
- Turnierkarte (`src-turnier/.../tournament-card.component.ts`): **eine** Kurzansicht für Liste, Karten-Popup und
  Kalender; Aktionen an **festen Plätzen** (Abschnitt 8.2).
- Bearbeiten in Listen-Karten: Stift-Symbol, Inhalt nur lesend (Wochenpost, 0.740.0).
- **Kopfzeile einer Listen-Karte mit Symbolknöpfen:** zwei Teile ohne Umbruch — links Titel/Status/Meta
  (`flex: 1 1 auto; min-width: 0`, bricht in sich um), rechts die Knöpfe (`flex: none`) oben in der ersten Zeile; nie
  ein Knopf allein in einer eigenen Zeile (Partie-Analysen, 0.759.2).
- **Polster sichtbar gleich:** endet eine Karte mit einer Zeile Textknöpfe (`mat-button`, ≈ 8 px unsichtbarer Rand unter der
  Schrift), ist das untere Polster um diese 8 px kleiner (Zeitkarte der Löser, `calc(1rem - 8px)`, d8-rk-zeitkarte-polster-unten).
- **Outline-Feld direkt unter dem Kartentitel:** `mat-card-content` bekommt oben 20 px, damit die schwebende Beschriftung
  nicht an der Überschrift klebt — global in `styles.scss` (`.mat-mdc-card-header + .mat-mdc-card-content:has(> :first-child
  .mat-form-field-appearance-outline)`), keine Ausgleiche je Karte (Wochenpost hochladen, d9-rk-wochenpost-karte-titel-eng).
  Steht das Feld unter einem Erklärsatz, gelten dieselben 20 px (Offline-Karte im Profil, d15).
- **Zeilen mit Trennlinie** (`border-bottom`) haben keinen `border-radius`: die Linie biegt sich sonst an den Enden hoch
  (Meisterpartien, Bestenlisten). (d15)
- **Ganze Kachel klickbar** (0.997.0, alle fünf Oberflächen): Eine Kachel, Karte oder umrandete Zeile, die für EIN Ziel
  steht, ist als Ganzes klickbar — nie nur ihr Titel oder ihr Knopf. Baustein: Klasse `rh-tile` an der Kachel,
  `rh-tile-target` an ihrem Hauptziel (`src/_tile.scss`, Anleitung `docs/frontend/ganze-kachel-klickbar.md`).
  - **Hauptaktion:** ein Klick irgendwo auf die Fläche ist ein Klick auf das Hauptziel — den Titel-Link der Kachel,
    sonst ihren Haupt- bzw. ersten Knopf. Das Hauptziel ist das vorhandene, echte `<a routerLink>` bzw. `<button>`
    (Router-Ziele als `<a>`: Mittelklick und „in neuem Tab öffnen“ gehen); es bleibt sichtbar und sagt, was der Klick
    tut. Kein `(click)` an der Kachel, kein Bedienelement in einem anderen, kein zweiter Tab-Stopp.
  - **Eigene Ziele bleiben eigene Ziele:** zweite Knöpfe, ⋮, Schalter, Häkchen, Links im Text und Elemente mit Tooltip
    liegen über der Fläche und lösen die Hauptaktion nie aus (auch gesperrt nicht). Inhalt, der unberührt bleiben soll
    (aufgeklappte Tabelle, Kapitelliste), trägt `rh-tile-above`.
  - **Nicht klickbar** ist die Fläche, wenn das Hauptziel gesperrt ist, und im **Bearbeiten-Modus** — dort nimmt die
    Komponente `rh-tile` weg (Dashboard „Anpassen“: Griff, Auf/Ab, Auge; Mehrfachauswahl; Formular in der Karte).
  - **Die Fläche ändert nichts:** löst die Hauptaktion etwas aus, das Daten ohne Rückfrage ändert (Woodpecker „Zyklus N
    starten“), bleibt das dem Knopf vorbehalten; die Fläche gehört dann dem Titel-Link. Gibt es keinen, ist die Kachel
    nicht als Ganzes klickbar.
  - **Kein eindeutiges Hauptziel → keine Kachel:** mehrere gleichrangige Ziele oder Titel-Link und Hauptknopf mit
    verschiedenen Zielen ohne klare Hauptsache werden nicht geraten. In einer **Sammel-Kachel** ist die Zeile die
    Einheit (angepinnte Kurse: je Kurs-Zeile, Ziel = der Name), die Sammel-Kachel selbst nicht. Reine Tabellen und
    Textlisten gehören nicht dazu; eine Tabellenzeile, deren Klick EIN Ziel öffnet (Endlos-Verlauf), schon.
  - **Rückmeldung an der GANZEN Kachel:** Zeiger; Tönung beim Überfahren (`--rh-tile-hover`, 6 % der Textfarbe, nur mit
    Maus) und beim Drücken (`--rh-tile-pressed`, 10 %) — nur solange der Zeiger über der Fläche steht, nicht über einem
    Nebenelement; hat das Hauptziel den Tastaturfokus, ein **Fokusring um die Kachel** (2 px `--mat-sys-primary`, 2 px
    Abstand; LeagueHub/ClubHub 3 px `--focus`; E-Ink 3 px schwarz und keine Tönung, 3.6), das Hauptziel selbst zeigt
    dann keinen zweiten Ring.
  - **Tooltip am Hauptziel:** der Zeiger über der Kachel gilt als „über dem Hauptziel“ — ein `matTooltip` dort
    erscheint deshalb verzögert (600 ms, `TILE_TOOLTIP_DELAY_MS`; `appIconLabel` macht das an `rh-tile-target` von
    selbst) und an Text-Links über dem Titel (`matTooltipPosition="above"`), damit er nicht bei jeder Mausbewegung
    aufblitzt und die Angaben darunter verdeckt.
  - **In Kauf genommen:** Text unter der Fläche lässt sich nicht markieren; ein `title` an bloßem Text darunter
    erscheint nicht mehr (Elemente mit `matTooltip` bleiben oben).
  - **Prüfung:** je Kachel ein Treffertest am gerenderten Element — `expectWholeTileClickable(kachel, hauptziel)` aus
    `src/app/testing/tile-hit.ts` (`elementFromPoint` an Ecken, Raster und Textstellen; jedes Nebenelement trifft sich
    selbst); Wache für die Verwendung in `testing/tile-hit.spec.ts`.
  - **Verwendet:** RookHub — Dashboard-Kacheln, Kurs-Zeilen der angepinnten Kurse und Woodpecker-Kachel (8.1),
    Repertoire-Karten („Öffnen“), Kurskarten (Titel-Link → Detailseite; der aufgeklappte
    Kapitelblock liegt über der Fläche), E-Book-Regal (Titel; nicht bei Mehrfachauswahl), Trainerstunden (Karte und
    Trefferzeile → „Ansehen“), Wochenpost („Spielen“; nicht im Bearbeiten-Formular, die aufgeklappte Bestenliste liegt
    darüber), Punktepartie-Durchläufe, Partie-Analysen und Rekonstruktionen (Titel-Link), Favoriten („Nochmal lösen“),
    Aufgabenblätter („Öffnen“), frühere Vorbereitungen (5.3). Turnierseite — Turnierkarte in Liste, Karten-Popup und
    Kalenderfenster (Name → Detailseite, 8.2) und die Zeilen der Merkliste. ClubHub — Karteizeilen (Name → Karteiblatt,
    die Telefonnummer bleibt eigenes Ziel) und Gruppenkarten (Name → Gruppenseite, 8.5). KidHubs Kacheln sind selbst
    Links; LeagueHub hat keine Kachel mit einem einzelnen Hauptziel.
- **Aufklappen in einer Karte** ändert nur diese Karte: Solange in einem Kartenraster etwas offen ist, richtet es sich mit
  `align-items: start` aus (Kurskarten: `.overview-grid:has(> .chapters-open)`), sonst wächst die Nachbarkarte leer mit und
  ihre Knöpfe rutschen weg. (1.245.1)
- **Name neben einem Aufklapp-Pfeil** klappt mit auf: als `<label for>` des Pfeil-Knopfs, der Knopf bleibt das eine Ziel für
  Tastatur und Vorleser (Kapitelzeile im Kurs, 1.245.4).
- **✕ einer Karte** steht immer rechts in der Titelzeile. Wird die Karte schmal, rutscht ein Feld der Kopfzeile darunter, nicht das ✕;
  maßgeblich ist die Breite der Karte (Containerabfrage), nicht die des Fensters (Maia-Sparring unter 440 px). (d16)
- Gemerkte Stellungen und Rekonstruktionen: Löschen steht nicht offen auf der Karte, sondern als letzter Eintrag im ⋮ (`.delete-item`,
  5.5). (d16)
- **Aufklapptafeln direkt auf der Seite** (`mat-expansion-panel`, Merksätze) bekommen die Kartenfläche
  (`--mat-expansion-container-background-color: var(--mat-sys-surface-container-low)`) und zwischen zwei Tafeln eine 1-px-Linie;
  Materials Vorgabe ist der Seitengrund und im dunklen Design unsichtbar. (d16)

### 5.3 Listen und Tabellen

- Tabelle: `<table>` (RookHub 21, LeagueHub 14) oder `mat-table` (RookHub 5, Turnierseite 8).
- **Unter 600 px werden breite Tabellen zu Karten**: beide Fassungen im Markup, CSS schaltet
  (`features/admin/admin.component.scss`: `.users-table-wrap` / `.user-cards`, `@media (max-width: 599.98px)`;
  LeagueHub `.club-table` → `.gc-*` per Containerabfrage < 640 px). Wo eine Tabelle bleiben darf: `min-width` +
  scrollender Wrapper mit `rh-scroll-hint-x`, die Namensspalte bleibt links stehen (`position: sticky`, deckend, höchstens
  `min(176px, 45vw)`, gekürzt mit vollem Namen im `title`; 4.4, d15).
- Spalten ohne Inhalt weglassen (Titelspalte nur, wenn jemand einen Titel hat, r2-t-title-empty / t-title-col).
- Zellentext einzeilig mit `text-overflow: ellipsis`, voller Text im Tooltip (l-club-table).
- Zahlen rechtsbündig, `tabular-nums`; Anteil und Anzahl als **getrennte** Spalten (r2-rg-explorer-cols). Gehören sie zu mehreren
  Personen, steht je Person ein gemeinsamer Kopf über beiden Spalten (Themen-Vergleich im Freundesvergleich). Ausnahme am Handy:
  Unter 600 px dürfen beide in einer Zelle stehen („71 % (7)“), wenn die Breite nicht reicht; eine leise Zeile unter dem Kartentitel
  sagt dann, was die Klammer zählt („In Klammern: Versuche“). (d15)
- Meta-Zeilen am Handy: „Wert · Wert“ kompakt unter dem Namen (l-names-mobile, r2-t-meta-dot).
- Blätterleisten übersetzt (`core/translated-paginator-intl.ts`).
- **Liste neben dem Brett** (Repertoire-Linien, a1-rk-linienliste-scrollkasten): zweispaltig darf sie in einem Kasten
  scrollen, der mindestens so hoch ist wie Brett + Leiste darunter, mit Weiterscroll-Schatten am unteren Rand (nur
  sichtbar, solange noch etwas kommt); einspaltig läuft sie mit der Seite — kein Kasten im Kasten.
- **Zuglisten** stehen als eine Zeile je Vollzug: Nr. | Weiß + Bewertung | Schwarz + Bewertung
- **Uhr an den Zügen** (1.015.0, seit 1.078.0 Zeit FÜR den Zug): trägt die Partie `[%clk]`, steht die verbrauchte Zeit
  des Zugs klein rechts im Zug (`.clk`, 11 px, Schriftfarbe 62 %, `m:ss` wie `0:45`/`12:30`, ab einer Stunde `h:mm:ss`),
  die Restzeit danach im Tooltip; aus notierten Minuten geglättet (`shared/pgn-viewer/move-time.util.ts`), Tooltip sagt
  dann „etwa“. Gilt auch im Zugbaum des Analysebretts für die geladene Partie. Die Karte „Zeitverbrauch“ bleibt bei der
  Restzeit. Ab vier Uhrenständen zeigt die Partieseite in der Auswertungsspalte
  unter dem Rückblick die Karte „Zeitverbrauch“ (`app-clock-chart`): 90 px hoch, Weiß volle Linie in `--rh-accent`,
  Schwarz gestrichelt in der Schriftfarbe (auch ohne Farbe unterscheidbar), Legende mit demselben Muster, größte Restzeit
  oben links als Achsenwert, Cursor-Linie am aktuellen Zug, Punkte mit Tooltip „12. 1:12“, Klick springt zum Zug.
  (`2.6em 1fr 1fr`, Bewertung rechtsbündig mit ≥ 5ch), nie als Raster aus Halbzügen, das Weiß und Schwarz in wechselnde
  Spalten wirft (Zugbaum im Analysebrett, Partie-Analyse; b1-rk-analyse-zugliste-halbzuege).
  **Zug-Klassen** der Engine-Auswertung stehen als kleines Schild direkt hinter dem Zug (Radius 8 px, 11 px fett,
  Fläche = Klassenfarbe, Schrift Schwarz oder Weiß nach Kontrast über `contrastText`, ohne Schriftschatten, auch im
  Fehler-Trainer und in der Auswertung, d15) — nur die Notationszeichen `!! ! ?! ? ??` und `✗`,
  nie ★/👍/✓/📖 an jedem Zug; ein- und ausblendbar mit dem Schalter der Brett-Symbole (Partieseite, 0.836.0).
  In der Auswertung (Legende, Genauigkeit, Vergleich) stehen alle Klassen über `app-move-class-symbol`: Stern, Daumen, Haken, Kreuz und
  Buch gezeichnet in der Schriftfarbe des Schilds, die übrigen als Satzzeichen. Nie Emoji: sie ignorieren die Schriftfarbe und sehen je
  System anders aus. (d16)
- **Schließbare Ergebnis-Reiter** (Analysebrett „In welchen Repertoires / Partien / Büchern?“, 1.139.0): oben je Frage ein
  `mat-stroked-button` mit Symbol; ein Klick öffnet einen Reiter (offen = Knopf mit 12 % `--mat-sys-primary` getönt, auf E-Ink weiß mit 2-px-Innenrahmen, d16), ein zweiter wählt
  ihn nur aus. Reiter als `role="tab"`-Knöpfe mit Symbol + Name, daneben ein 32-px-× (`appIconLabel` „Reiter „…“
  schließen“), gewählter Reiter fett in `--rh-accent` mit getöntem Grund, oben runde Ecken `8px 8px 0 0`. Schließt man den
  gewählten, rückt der zuletzt geöffnete nach; ohne Reiter verschwindet die Leiste. Nur der gewählte Inhalt wird gezeichnet.
  Unter 600 px steht nur der Name ohne Symbol; die Reiter bleiben immer in einer Zeile auf der gemeinsamen Grundlinie, passt sie nicht,
  rollt sie waagrecht und ist mindestens 44 px hoch, der Fokusrahmen liegt innen (sonst schneidet der Rollkasten beides ab; d15).
  Quellen innerhalb eines Reiters als Pillen-Auswahl (`role="radio"`, gewählt gefüllt in `--mat-sys-primary`), Filter
  darunter, darunter EIN Satz, was die Quelle ist; Grundstellung = erklärender Satz statt Liste.
  Trefferzeilen im Reiter „Partien“ sind Kacheln (`rh-tile`, 5.2) und am Touchgerät mindestens 44 px hoch; das Lichess-Symbol steht dort
  als eigenes 44-px-Ziel rechts neben beiden Textzeilen. (d16)
- **Große Trefferlisten nie ganz zeichnen** („In welchen Repertoires?“, 1.138.3): der Server liefert je Gruppe nur die
  ersten Einträge plus Gesamtzahl; ab vier Gruppen stehen alle zugeklappt da (Kopfzeile mit Name + Zähler-Pille, darüber
  eine leise Zeile „Zum Ansehen … aufklappen“), darunter je Gruppe ein Textknopf „Weitere … zeigen (20 von 1 678)“, der
  seitenweise nachlädt (Spinner im Knopf). Steht der Treffer in JEDER Gruppe (Grundstellung), sagt der Kopf fett
  „In allen N …“ statt einer Aufzählung, sonst „N von M …“. Grund: 63 000 Zeilen legten den Tab 16 s lahm.
  Unter der Zählzeile steht der Textknopf „Alle durchgehen“ (`auto_stories`): ein Fenster zeigt die Linien nacheinander in der
  Leseansicht, jede ab der gesuchten Stellung; oben ‹ „Linie 2 von 14“ ›, Name und Herkunft, Trainieren, Ansehen, Schließen.
  In der Sicht „Baum“ steht dort „Im Gesamtbaum öffnen“ (`account_tree`); gibt es die Stellung in beiden Farben, je Farbe ein Knopf.
- **Treffer aus zwei Quellen je Eintrag** („In welchen Büchern?“, 1.142.0: Diagramme + Buchpartien): EINE Zähler-Pille
  mit der Summe (danach sortiert), darunter eine leise Zeile „2 Diagramme · 74 Partien“ (fehlende Quelle weggelassen),
  dann je Quelle die ersten fünf: Fundstellen als Linkzeile („S. 12 (Nr. 3)“), Partien als Liste „Weiß – Schwarz“ +
  Jahr + „· S. 13“, einzeilig mit Auslassung, fehlender Name = „?“, danach „und N weitere Partien“. Ein Treffer ohne
  Fundstelle ist trotzdem ein Link (auf das Ganze, hier das Buch) mit Tooltip, was passiert. Wird der Index noch
  aufgebaut, steht darüber leise „N … werden noch eingelesen, die Liste kann unvollständig sein.“
- `matListItemMeta` nie direkt auf einen Text-Knopf (`mat-flat-button`/`mat-stroked-button`), sondern auf ein
  umschließendes `<div>` — sonst übernimmt der Knopf Schrift, Farbe und Ausrichtung des Listen-Endbereichs
  (Beschriftung winzig und fast unsichtbar, d1-rk-revenge-loesen-knopf-kaputt).
- **Listenzeile mit zweitem Ziel** (Spielervorbereitung „Frühere Vorbereitungen“, 0.995.0): die Zeile selbst ist das
  Hauptziel (ein `<a>` bzw. `<button>` über Name + Meta-Zeile, `flex: 1 1 auto; min-width: 0`, bricht in sich um); das
  Nebenziel steht als `mat-icon-button` mit `[appIconLabel]` (Name nennt die Zeile: „Trainings-Repertoire zu … öffnen“)
  rechts DANEBEN als Geschwister im `<li>` (`flex: none`) — nie ein Link im Link. Das ist die Zeilen-Form von „Ganze
  Kachel klickbar“ (5.2): die Zeile trägt `rh-tile`, ihr Hauptziel `rh-tile-target` — so trifft auch der Rand um den
  Symbolknopf das Hauptziel, und Tönung und Fokusring gelten der ganzen Zeile. Führt eine Zeile ausnahmsweise nicht
  zum Ziel, sondern löst etwas auf der Seite aus (Suche füllen), ist sie ein `<button>` und sagt es in der Meta-Zeile mit
  Symbol + Text (Lupe + „Spieler suchen“), nicht nur durch anderes Aussehen.
- Steht eine Tabelle in einer Karte, die auf keiner Breite genug Platz für alle Spalten hat, wird sie auf allen
  Breiten zur Liste; die Zeilenaktion bleibt immer im Bild (Beispiel: API-Tokens im Profil). (d14)
- Zuglisten: eine Zeile je Vollzug, nie mehrspaltig im Rollkasten. Neben dem Brett rollt die Liste im eigenen Kasten
  und trägt den Weiterscroll-Schatten unten (Klasse `rh-scroll-hint-y`, `--rh-scroll-bg` = Fläche des Behälters). Auf
  einspaltigen Seiten läuft sie ohne eigenen Kasten mit der Seite (Seitenbrett: `flow`). (d14)
  - Einspaltig heißt: Partieseite bis 768 px, Zugbaum (Analysebrett, Analyseraum) und geteilte Rekonstruktion bis 899,98 px (die geteilte Linie folgt der Linienansicht, 8.1), Seitenbrett der Zusammenfassung unter
    900 px; nur in deren Blatt am Handy rollt die Liste im eigenen Kasten. (d15)
  - Zweispaltig ist der Zugbaum höchstens 420 px hoch. Zugnummern, Lücken und Variantenklammern stehen in `on-surface-variant`
    (≥ 4,5:1). Auch andere rollende Seitenspalten und Listen neben dem Brett tragen `rh-scroll-hint-y`. (d15)
  - Nachspielen in LeagueHub und Spielervorbereitung (`lh-game-replay`): ab 600 px gibt die Brettspalte die Höhe der Zugliste vor
    (`align-self: stretch; contain: size; min-height: 320px`), keine feste `max-height` (d15); die Liste ist dort höchstens 20em breit,
    damit der Weiterscroll-Schatten mit den Zügen endet (d16).
  - Partieseite ab 769 px ebenso: Die Brettspalte gibt die Höhe vor (`min-height: var(--board-size)`), die Liste endet an der Unterkante
    der Knopfleiste. Von 769 bis 1279 px nimmt sie bis zu 24 px Restbreite auf und endet an der Kante der Kästen darunter. (d16)
  - Beim ersten Aufbau springt die Zugliste ohne Animation zum aktiven Zug (ein weicher Lauf geht beim gleichzeitigen Wechsel ins Vollbild
    verloren), beim Blättern läuft sie weich. Ändert am Live-Brett der Kasten seine Höhe (Fenster, Drehen, Engine-Linien), bleibt der
    gezeigte Zug im Bild, außer man hat weggescrollt. (d16)
  - Rollt eine Seitenspalte am Kartenrand, liegt ihr Rollbalken im Kartenpolster (negativer `margin-right`, Kästen mit fester
    Spaltenbreite): Die Kästen enden an der Inhaltskante, auch wo der Rollbalken keinen Platz belegt. (d16)
  - Einspaltige Partieseiten ab 900 px: Das Brett ist höchstens Fensterhöhe − 336 px breit (mindestens 240 px), damit die Knopfleiste
    im Bild bleibt. (d15, d16)
- Rahmen des gewählten Zugs in einem Rollkasten liegen im Knopf (`outline-offset` negativ), sonst schneidet der Kasten
  sie ab. (d14)
- Aktionen, die der Server am eigenen Konto immer ablehnt (Löschen, Einsteigen, Sperren), entfallen in der eigenen
  Zeile der Nutzertabelle. Ein leerer Platzhalter in Knopfbreite hält die Spalten, damit kein anderer Knopf an ihre
  Stelle rückt. (d14)
- Tabelle UND Blätterleiste in einer Karte haben keinen eigenen Grund (--mat-paginator-container-background-color:
  transparent). (d14)
- Archivierte Zeilen und Zeilen zu nicht mehr vorhandenen Diagrammen werden nicht per opacity verblasst: Text gedämpft
  (`--mat-sys-on-surface-variant`) mit mindestens 4,5:1, dazu das Abzeichen „Archiviert“ bzw. der Hinweis „Diagramm gibt es nicht mehr“.
  Nur das Brett selbst darf mit `opacity .6` zurücktreten; Links und Knöpfe bleiben voll sichtbar. (d14, d15)
- Ein Zeichen am besseren Wert (▲ im Freundesvergleich) steht nicht im Textfluss: Alle Wertezellen und ihre Köpfe halten rechts
  denselben Platz frei, das Zeichen wird absolut hineingesetzt; so enden markierte und unmarkierte Zahlen an derselben Kante. (d15)
- Zeilen einer Material-Liste mit Sätzen (Duelle, Revanche-Meldungen, Konten im Suchtreffer) brechen um und wachsen mit
  (`height: auto`, 8 px Polster), statt mit „…“ zu enden; am Touchgerät gibt es sonst keinen Weg zum vollen Text. (d15)
- Bestenliste am Handy: Der Name steht einzeilig mit „…“, Nebenwerte (Genauigkeit, Zeit) stehen als Unterzeile unter
  dem Namen statt in eigenen Spalten. (d14)

**Listen-Seiten** (Repertoires, Linien eines Repertoires, Partien; Issue #71): eine Seite, auf der man eigene Dinge wiederfindet und gleich etwas damit tut.
- Zeilen statt Karten (`_row-list.scss`: `.row-item`), alle gleich hoch, Kennzahlen in festen Spalten mit Spaltenkopf. Keine
  Brettbilder. Die Spalten setzt die Seite.
- Die ganze Zeile öffnet (`rh-tile`), deshalb gibt es kein „Öffnen“ und kein ▶. Rechts stehen EIN Knopf mit dem nächsten sinnvollen
  Schritt (`.row-action`) und das ⋮ mit allem Übrigen. Getönt (`matButton="tonal"`) = hier wartet etwas („14 fällig“, „Fehler“),
  umrandet = geht jederzeit („Üben“, „Analysieren“). Ist nichts anzubieten, bleibt die Stelle leer.
- Kopf: Titel, höchstens ein umrandeter und ein gefüllter Knopf. Darunter Reiter mit Zahl ohne Klammern (`.row-tabs`), darunter Suche und,
  wenn es Filter gibt, „Filter“ (`.row-bar`). Passen alle Filterfelder neben die Suche, stehen sie dort offen, ohne Knopf und
  Chips (Repertoires ab 1200 px); sonst klappen sie erst auf Knopfdruck auf und gesetzte Filter stehen als Chips mit ✕ neben dem Knopf.
- Unter 768 px: kein Spaltenkopf, zwei bzw. drei Textzeilen (Name, darunter die Kennzahlen mit „ · “ in einer Zeile), Knopf und ⋮ rechts;
  der umrandete Kopfknopf wandert ins ⋮ des Kopfs, der gefüllte zeigt nur sein Symbol.

### 5.4 Aktionen und Knöpfe

| Rolle | RookHub/Turnierseite | Bestand (src) |
|---|---|---|
| **Primär** (genau eine je Ansicht) | `mat-flat-button color="primary"` | 70× flat, 88× `mat-raised-button color="primary"` |
| Sekundär | `mat-stroked-button` | 188× |
| Tertiär / Text | `mat-button` | — |
| Nur Symbol | `mat-icon-button` + `[appIconLabel]` | 251× |
| Gefährlich | im ⋮-Menü zuletzt, `class="delete-item"` (rotes Symbol) | — |

- `styles.scss` (UX-052) füllt `mat-raised-button color="primary"` wie einen Flat-Knopf, `color="warn"` mit der
  Fehlerfarbe — beide Schreibweisen sehen gleich aus. **Regel ab jetzt:** neu nur `mat-flat-button color="primary"`.
- **Gefahrknopf gefüllt:** `mat-flat-button color="warn"` (Konto löschen, Bestätigen im Rückfrage-Dialog) bekommt global
  `--mat-sys-error` / `--mat-sys-on-error` (`styles.scss`, d1-x-account-delete-warn-ignored) — im M3-Thema wirkt `color`
  sonst nicht. Hubs setzen die beiden Rollen auf ihrer Karte (LeagueHub `--red`/`--on-red`, ClubHub `--bad`/`--bad-ink`,
  KidHub `--kid-bad-fg`). Link-Regeln in Karten treffen Knöpfe nicht: `a:not(.mat-mdc-button-base)`.
- Knopf = Symbol + kurze Beschriftung; ganz schmal (≤ 380 px) darf die Beschriftung wegfallen (r2-rg-rep-toolbar).
  Steht ein Hauptknopf neben einer Moduswahl im Seitenkopf, wird er unter 600 px zum Symbolknopf (Name im `aria-label`
  + `title`), damit beide in **einer** Zeile bleiben und der Kopf in allen Modi gleich hoch ist (0.759.2).
  Kommen so viele Symbolknöpfe dazu, dass sie am Handy nicht in die Zeile passen, bricht sie um
  (`flex-wrap: wrap`), statt die Seite zu verbreitern (d15).
  Neben einem Textknopf brechen die Symbolknöpfe einer Karte nur gemeinsam um, nie eines allein (Gemerkte Stellungen, d15).
  Eine Moduswahl aus Symbolen zeigt kein Häkchen am gewählten Eintrag (`hideSingleSelectionIndicator`), sonst springt ihre Breite (d15).
  Symbole **in** Knöpfen behalten die Material-Größe (r2-rg-trainer-icons).
- **Gesperrter Knopf → Grund sichtbar darunter** (leise Zeile), nicht nur im Tooltip (r2-rg-analyze-disabled) —
  am Handy gibt es keinen Hover. In einer Knopfzeile stehen Knopf und Grund in einer eigenen schmalen Spalte
  (≤ 280 px), nie als 100-%-Zeile im Aktionsblock — sonst rutscht das ⋮ allein in eine Zeile (a1-rk-shared-kopf-grund).
  Der Grund steht direkt unter SEINEM Knopf (gemeinsame Hülle, Partiekopf `.analyze-wrap`). Ebenso „Gemeinsam analysieren“ („Erst die
  Stellung übernehmen.“), „Übernehmen“ am Analyse-Auftrag („Ändere zuerst eine Einstellung.“) und „Passwort ändern“ im Profil (Felder
  fehlen, zu kurz, ungleich); dort steht die Mindestlänge als Hinweis unter dem neuen Passwort (d15).
  Knopf und Grund haben dieselbe linke Kante, der Grund steht nie unter der ganzen Feldzeile. Ist die Hülle breiter als der Knopf, füllt der
  Knopf sie; zu den Nachbarknöpfen bleiben 8 px (d16).
- **„Senden“ ohne Text** bleibt aktiv und nennt den Grund unter dem Feld, auch im Admin-Reiter „Nachrichten“. (d16)
- **Aktion mit Arten** (Admin-Tab „Uploads“ → „Einlesen“, 0.901.0): ein `mat-stroked-button` mit Symbol öffnet ein
  `mat-menu` mit den Arten als ganze Sätze („Alle Bilder = eine Partie …“, „Jedes Bild einzeln (n …)“); eine gerade
  nicht mögliche Art bleibt sichtbar, gesperrt, mit dem Grund als zweite leise Zeile im Eintrag (`.why`;
  der Eintrag behält volle Deckkraft, nur Symbol und Haupttext sind gedämpft, der Grund steht in `on-surface-variant`, 0,8 rem, global
  in `styles.scss`, d15). Nach der Wahl
  fragt `ConfirmService.ask` mit dem Handlungsnamen als Knopf nach; das Ergebnis steht danach als leiser Vermerk in der Zeile
  (Zeit → verlinkte Ids), nicht nur in der Snackbar.
- **Erledigt markieren** (Admin „Uploads“, 0.903.0): `mat-stroked-button` „Erledigt“ (`task_alt`) ohne Rückfrage, weil
  umkehrbar; die Zeile wird über die Textfarbe gedämpft (`color-mix(in srgb, var(--rh-ink) 65%, transparent)`, alles außer den
  Knöpfen und den Links in Akzentfarbe, auch Verein und Vermerke, ≥ 4,5:1), nicht per `opacity`, mit leisem Vermerk „✓ erledigt …“; der Knopf heißt dann „Wieder öffnen“ (`undo`). Erledigtes
  bleibt in der Liste — Löschen ist der eigene, endgültige Schritt und steht im ⋮ der Zeile (d15). Wo ein Brett in der Zeile steht
  („Korrigierte Stellungen“), liegt die Deckkraft (`.55`) nur auf dem Brett; Bildunterschrift und Angaben werden wie überall über die
  Textfarbe gedämpft. Die Farbe gehört auf das Element, das sonst `on-surface-variant` setzt (`figcaption`), nicht auf ein Kind darin:
  `--rh-ink` ist `currentColor` und würde dort doppelt dämpfen. Kopierknopf und Buchlink bleiben voll sichtbar (d16).
- **Änderungen nachprüfen** (Admin „Diagramm-Meldungen“ → „Korrigierte Stellungen“, 1.151.0): Vorher/Nachher als zwei Mini-Bretter
  (≤ 200 px, beide mit Weiß unten) mit Zugrecht und Kopierknopf, daneben Buch-Link, Seite, wer und wann; Knöpfe „Geprüft“ (wie „Erledigt
  markieren“) und „Zurücksetzen“ (`restore`, mit Rückfrage, weil es für alle Leser gilt; fehlt, wenn nicht mehr möglich).
  Umschalter „Offen (n)“ / „Alle“ als `mat-button-toggle-group`, Vorgabe offen; Zeilen brechen am Handy um statt Tabelle.
  Die Unterschriften beider Bretter beginnen auf gleicher Höhe (`align-items: flex-start`), die erste Zeile auf Höhe der Symbolmitte des
  Kopierknopfs, auch wenn eine mehrzeilig ist (d16).
- **Zuordnung je Konto umschalten** (Admin „Engines“, 0.950.0): je Konto eine Zeile mit dem Zustand als Satz + Symbol
  („In der Hintergrund-Liste von X“ / „Nicht in der Hintergrund-Liste von X (nur live)“) und daneben ein
  `mat-stroked-button`, dessen Beschriftung Handlung UND Konto nennt („Aus Hintergrund-Liste von X nehmen“ / „In
  Hintergrund-Liste von X aufnehmen“) — kein Schalter ohne Text, weil sonst offen bliebe, wessen Liste sich ändert. Ohne
  Rückfrage (umkehrbar); während des Speicherns alle Knöpfe der Gruppe gesperrt, Ergebnis als `quick`-Snackbar.
- Kein zweiter gleicher Hauptknopf auf einer Seite (Punktepartie: nur ein „Zur Aufgabe“, 0.750.1). Hat ein Modus
  seine eigene Hauptaktion im Panel (Lochfinder „Löcher suchen“), tritt der Kopfknopf dort als `mat-stroked-button`
  zurück (a1-rk-holes-zwei-hauptknoepfe). Ebenso ein Kopfknopf, der ein Formular mit eigenem Hauptknopf aufklappt, solange es offen ist
  (Wochenpost „Neuer Wochenpost“, d16).
- **`open_in_new`** steht nur bei Zielen in einem neuen Tab, auf einer anderen Oberfläche oder fremden Seite. Ein Sprung innerhalb der
  App im selben Tab trägt `chevron_right` (Zeile einer Tabelle oder Liste) oder `visibility` (Puzzle ansehen, Revanche); der Name kommt
  aus `common.openPuzzle` bzw. dem Text der Aktion. **Regel ab jetzt**, Bestand beim Anfassen umstellen. (d15)
- LeagueHub: `.btn-pri` (gefüllt in `--ink`), `.btn-sec` (1.5 px Rahmen), `.btn-link`, `.icon-btn` (30 px);
  ClubHub: `.btn` (min. 44 px), `.btn.primary` (eine je Seite), `.btn.danger`, `.btn.slim`; KidHub: Pillen und
  `.big` (Abschnitt 8.3).
- Kleine Knöpfe mit Symbol (Seitenpolster 10–12 px) setzen den Material-Symbolversatz zurück
  (`--mat-button-filled-icon-offset`/`--mat-button-outlined-icon-offset` 0 px, bei 12 px Polster −2 px), damit das
  Symbol so weit vom Rand steht wie der Text. (d14)

### 5.5 ⋮-Menüs

- `mat-menu` hinter `mat-icon-button` mit `more_vert`; Beschriftung `common.moreActions` (Tooltip + `aria-label`,
  bevorzugt per `appIconLabel`).
- Reihenfolge: Öffnen/Navigieren → Einstellungen/Umschalten → Teilen/Export → **Löschen zuletzt, rot**
  (`.delete-item mat-icon` in Fehlerfarbe; Vorbilder `course-card`, `repertoire-list`, `reconstruct-detail`).
  Repertoire-Karte: Reihenfolge im Training, Bearbeiten, Sperre, In Kurs umwandeln → Export (Linien, Zugbaum) → Teilen → Löschen (d15).
- Dieselbe Sache, dieselbe Reihenfolge: das ⋮ einer Partie (Partieseite und Zeile der Partienliste) läuft „In Analyse
  öffnen → Original → Korrigieren → (Engine) → Roast/Vereins-Datenbank → Teilen/PGN/Foto → Löschen“ (0.807.x,
  d3-rk-spielmenue-reihenfolge-uneinheitlich) — und hat denselben Inhalt: „PGN kopieren/herunterladen“ auch in der
  Liste, „Löschen“ (eigene Partie, Rückfrage, danach zur Liste) auch auf der Partieseite (0.808.x, d4).
- Ins ⋮ wandert, was in der Kopfzeile nicht mehr passt (Rekonstruktion: in der Kopfzeile nur ✓ und ⋮,
  r2-rg-recon-actions; Turnierseite am Handy, 0.746.0).
- Am Handy bleibt das ⋮ **in derselben Zeile** wie die Knöpfe (0.751.2, Kursseite). Am Ende einer umbrechenden Knopfreihe liegt es mit dem
  letzten Knopf in einer nicht umbrechenden Hülle und rutscht nie allein in eine Zeile (Analyseraum, `.with-more`). Zusätzliche Knöpfe einer
  Seite kommen über `gameAction` in die Reihe von `app-analysis-game-actions`, nicht als Geschwister daneben (d16).
- **Symbole für Partie-Aktionen:** „In die Vereins-Datenbank“ trägt überall `storage` (Menüeintrag und Knopf), `groups` steht für
  „Gemeinsam analysieren“. Nie dasselbe Symbol an zwei Einträgen eines Menüs. (d16)
- **Partiekopf (0.948.0, d10):** „Originalpartie öffnen“ und die Teilen-Einträge stehen auf ALLEN Breiten nur im ⋮; im Kopf
  bleiben „Partie analysieren“ bzw. „Zusammenfassung“ und die Symbole der Ansicht; nie fünf gleichrangige Knöpfe
  (d10-rk-partiekopf-fuenf-sekundaerknoepfe). „Fehler nachspielen“ steht im Reiter „Auswertung“, bei fremden Partien mit dem Spielernamen.
  „In Analyse öffnen“ steht als Symbol im Kopf der Zugliste; der Eintrag im ⋮ bleibt. Die Varianten der eigenen Analyse stehen in der Zugliste (Aufbau wie in der Lesepartie), eigene
  Symbole direkt hinter dem Zug; ein Klick zeigt die Variante auf dem Brett mit der Zeile „Eigene Analyse“ darunter.
  Von 769 bis 1439 px stehen die Knöpfe in eigener Zeile unter dem Titel, das ⋮ fest oben rechts auf Titelhöhe; „Zusammenfassung
  anfordern“ ist bis 768 px ein 44-px-Symbolknopf mit Namen für Vorleser und als Tooltip (d15).
- Brett-Stellungen haben ein eigenes ⋮ (`features/analysis/position-menu.component.ts`).
- **Untermenüs am Handy** (☰ → Konto usw., `class="nav-submenu"`): unter 600 px liegen sie deckungsgleich über dem
  Hauptmenü (8 px vom rechten Rand, mindestens 232 px breit), statt an den linken Rand geschoben das Hauptmenü
  anzuschneiden (b1-rk-nav-konto-untermenue-handy). Solange ein Untermenü offen ist, sind die Menüs darunter (☰, bei
  Konto → Sprache auch Konto) ausgeblendet — eine Fläche statt zweier versetzter Rahmen (`class="nav-main-menu"` am ☰,
  d8-rk-konto-menue-doppelt). Auf RookHub trägt jedes ⋮ mit Untermenü dieselben zwei Klassen (Inhalt im E-Book-Leser, Engine-Wahl
  der Partieseite, „An Aufgabenblatt senden“, „Übersetzung anfordern“); öffnet ein eigener Knopf das Menü, bleibt `nav-submenu` weg. (d15)
- **Höhe:** Menüs sind höchstens so hoch wie das Fenster minus 16 px (`calc(100dvh - 16px)`, global in
  `styles.scss`; die UI-Größe rechnet `core/ui-zoom-viewport.ts` ein, nie selbst durch `--rh-ui-zoom` teilen) und scrollen innen; keine eigene Höhenregel je Menü. (d15)
- **Auswahlmenüs** (Sprache, Design): Einträge mit `role="menuitemradio"` und `aria-checked`, das Häkchen steht nur an der aktiven Wahl.
  Ein Symbol, das an jedem Eintrag gleich wäre, entfällt, die Symbolspalte bleibt für die Flucht frei. Sprachnamen mit Prozentwert
  stehen in `<bdi>`, damit der Wert auch bei Schriften von rechts nach links dahinter steht. Zwischenüberschriften und reine Angaben
  (Benutzername) in `--mat-sys-on-surface-variant`, nie als gesperrter Menüeintrag. (d15)
- **Design-Wahl:** auf RookHub und Turnierseite dasselbe Untermenü „Design“ (System, Hell, Dunkel), kein Umschalter, der den Zustand
  nennt. Im E-Ink-Modus steht im ☰ stattdessen der Grund (`profile.theme.einkForcesLight`), der Design-Knopf in der Leiste entfällt. (d15)
- **☰-Menüs (Gast und angemeldet): Symbole nur bei externen Zielen** (Discord, Ko-fi, Turnierseite) — alle anderen
  Einträge ohne Symbol, damit die Textkante fluchtet; Untermenüs zeigt der Pfeil ▸. Im Gast-Menü stehen die
  Rechtslinks (Datenschutz, Impressum) zuletzt (d9-rk-gastmenue-icons-uneinheitlich). Gilt auch für die Turnierseite: dort trägt nur
  „Zu RookHub“ ein Symbol (`open_in_new`, d16).
- Selten gebrauchte Werkzeugkarten stehen nicht von vornherein auf der Seite: ein ⋮-Eintrag blendet sie ein (und
  scrollt sie in Sicht), ein ✕ in ihrer Kopfzeile wieder aus; solange sie arbeiten, bleiben sie ohne ✕ stehen
  (Analysebrett: „Sparring gegen Maia“ im ⋮ der Stellung, sichtbar während eines Sparrings, 0.760.0).

### 5.6 Dialoge und Blätter

- **Tasten** (RookHub, #89): Jede Taste hat EINE Bedeutung, sie steht in `shared/shortcuts/shortcuts.ts`; Seiten fragen `shortcutOf(event)` nach der Aktion und
  nennen in `shortcuts()`, was gerade geht. `?` öffnet die Übersicht (720 px): oben „Hier wirksam“, darunter alle nach Gruppen, Tasten als Schild mit 1-px-Rahmen.
  „Tastenkürzel“ steht nur an Geräten mit Maus oder Touchpad: im Menü und über 768 px als Tastatur-Symbol links vom Vollbild-Knopf (nicht in der angedockten Leiste).
  Das Symbol ist nur zu sehen, solange auf der Seite wirklich eine Taste wirkt (Puzzle: erst nach dem Lösen); auf Seiten mit Tasten bleibt sein Platz frei, damit die Leiste nicht springt. Menüeintrag und `?` gehen überall.
  Wirkt gerade nichts, nennt die Übersicht über `laterShortcuts()`, was später geht („Nach dem Lösen:“). Bausteine, die selbst auf Tasten hören, melden sie mit `offerShortcuts(…)`. Gleiche Tasten in allen Sprachen, übersetzt wird die Beschreibung.
- **Tasten einstellen** (RookHub, #89): Unter „Alle Tasten“ ist das Tastenschild der Knopf: antippen, neue Taste drücken, sie gilt sofort (gestrichelter Rahmen in Primär, solange
  gewartet wird; Esc bricht ab). Ist sie belegt, steht die Rückfrage in der Zeile selbst, mit „Tauschen“ oder „Übernehmen“; ohne Antwort ändert sich nichts. Geänderte Zeilen
  tragen einen Rückgängig-Pfeil, „Alle zurücksetzen“ steht unten links. Hinweise an Knöpfen nennen immer die geltende Taste (`shortcutKey`, `keyHint`), nie eine feste.
- **Rückfragen** nur über `ConfirmService.ask(…)` (`shared/confirm-dialog/confirm-dialog.component.ts`, 47 Dateien),
  Texteingabe über `PromptService` (`shared/prompt-dialog/`). **Nie `window.confirm`** (unsichtbar im Vollbild,
  abschaltbar, Browsersprache; festgehalten durch `NativeConfirmGuardTests`). Oberflächen ohne Sprachwahl geben
  Knopftexte über `CONFIRM_LABELS` vor.
- **Bestätigen benennt die Handlung** (b1-rk-games-loeschen-ok): der rote Knopf heißt nicht „OK“, sondern sagt, was
  passiert. Lösch-Rückfragen mit einem Schlüssel `….delete…Confirm` (`isDeleteConfirmKey`) bekommen „Löschen“
  (`common.delete`) von selbst; andere Gefahraktionen geben `labels.confirm` mit („Ersetzen“, „Verwerfen“ …),
  Rückfragen zum Zurücksetzen `common.reset` (d15). Am besten dasselbe Wort wie am auslösenden Knopf (1.245.6).
- **Lösch-Rückfragen nennen, was gelöscht wird** (Name von Kurs, Raum, Repertoire, Partie, Linie), und sagen, was mitgeht.
- **Einheit im Eingabefeld** („Min“, „%“) ist ein `matTextSuffix`; `matSuffix` ist für Symbole und klebt am Rand. (1.245.6)
- **Breiten** (Ist: 360–760 px, häufig 440 / 400 / 560). **Regel ab jetzt:** einfache Frage/kurzes Formular
  400–440 px, Auswahl-Dialog 560 px, Inhalts-Dialog bis 760 px, immer `maxWidth: '94vw'`;
  auch eigene Kästen und Overlays lassen am Handy einen Seitenrand (höchstens 94 % der Breite, Innenabstand eingerechnet, d15).
  Mehr als 94vw gibt es nicht, auch kein `maxWidth` nur in rem oder px; randlos (`100vw`) bleibt die eigene, bewusste Form (Wache `core/dialog-max-width.spec.ts`, d16).
  Rückfragen (`ConfirmService.ask`) öffnen mit `width: '440px', maxWidth: '94vw'`, der Eingabe-Dialog (`PromptService`) mit
  `maxWidth: 'min(32rem, 94vw)'`; ohne Breite fielen kurze Fragen auf Materials 280 px zurück (d16).
- **Blatt am Handy:** kein `MatBottomSheet`, sondern derselbe `MatDialog` mit
  `{ width: '100vw', maxWidth: '100vw', position: { bottom: '0' }, panelClass: ['solve-mode-panel', 'solve-mode-sheet'] }`
  unter 600 px, sonst `{ width: '560px', maxWidth: '94vw' }`; Hintergrund `.solve-mode-backdrop` (rgba(0,0,0,.6)),
  Ecken 20 px bzw. `20px 20px 0 0` + `env(safe-area-inset-bottom)` (`core/solve-mode.service.ts`, `styles.scss`).
  Bisher nur der Spielweise-Dialog; **Regel ab jetzt:** neue Auswahl-Dialoge, die beim Einstieg erscheinen,
  folgen diesem Muster.
- **Blockierend** (`disableClose: true`) nur, wenn die Wahl nicht rückgängig zu machen ist; Auswahl-Dialoge mit
  `autoFocus: 'dialog'` (sonst wirkt die erste Kachel vorausgewählt).
- **Titel kurz**; lange Namen (Buchtitel) als kleine Zeile darunter (`subtitle`, r2-rp-mode-title). Teilen-Dialoge haben einen festen
  Titel; der Name des geteilten Objekts steht als einzeilige Unterzeile in Sekundärfarbe darunter (gekürzt, voller Name im `title`, d15).
- Gleiche Frage = gleicher Dialog (Wochenpost nutzt `SolveModeService.openDialog`, r2-rk-weekly-mode-dialog).
- Im Vollbild hängt `FullscreenOverlayService` die Overlays ins Vollbild-Element (`usePopover: false`). Jede Oberfläche mit
  Brett-Vollbild bindet dafür `provideFullscreenSafeOverlays()` ein; ohne ihn sind Dialoge dort zu sehen, aber nicht anklickbar.
- PGN-Viewer-Dialog: ohne Polster, ≤ 768 px randlos (`.pgn-viewer-dialog`, `styles.scss`); am Handy fester Rahmen mit Reitern (8.1 „Partiefenster“).
- **Erstes Feld unter dem Titel:** 8 px Luft für die schwebende Beschriftung — global in `styles.scss`
  (`.mat-mdc-dialog-title + .mat-mdc-dialog-content:has(.mat-mdc-form-field) { padding-top: 8px }`); Material setzt dort
  0 und der Inhalt scrollt, das Label des ersten Outline-Felds wurde halb abgeschnitten. Reine Text-Dialoge bleiben
  ohne. Keine eigenen `padding-top`-Ausgleiche je Dialog (gegen Materials Regel wirkungslos) (d7).
- **Dialogfläche dunkel** = `--mat-sys-surface-container-high` (über `mat.dialog-overrides`) + 1 px
  `--mat-sys-outline-variant` (`styles.scss`, `html.dark-theme`); hell Material-Vorgabe ohne Rahmen, E-Ink 2 px schwarz
  (3.6). Vorher war sie `surface` = Seitenfarbe, eine abgedunkelte Karte dahinter verschmolz mit ihr (d7).
- **Hinweistext im Dialog** im Ton von `mat-hint` (`var(--mat-sys-on-surface-variant)`), nicht `currentColor 60 %` —
  im Dialog ist currentColor schon on-surface-variant, 60 % davon lag bei ≈ 3,1:1 (d7-rk-dialog-hint-kontrast; Wache
  `dialog-hint-contrast.spec` in allen Dialog-Dateien, d8). Auch nicht über `opacity` weiter abblassen; die Wache meldet beides (d15).
  `mat-hint` selbst steht überall in dieser Farbe, auch außerhalb von Dialogen (global in `styles.scss`, d16).
- **Feld mit Hinweis (`mat-hint`) im Dialog:** 12 px Abstand darunter, sonst klebt der Hinweis an der schwebenden
  Beschriftung des nächsten Felds — global in `styles.scss` (`.mat-mdc-dialog-content .mat-mdc-form-field:has(.mat-mdc-form-field-hint)`),
  Wache `dialog-field-spacing.spec` (≥ 12 px Hinweis → nächstes Label). Ein Grund steht **einmal**: nennt ihn die Knopfleiste
  (`.why`), kein zweiter `mat-hint` am Feld (d9-rk-dialog-hinweis-eng, d9-rk-weekly-dialog-hinweis-abstand).
- **Mehrzeiliger Hinweis** (ab 1.167.2): `subscriptSizing="dynamic"` am Feld — sonst hält Material nur eine Zeile frei, und der Rest liegt auf dem
  nächsten Feld (Jahresrückblick „Eigene Angaben“). Feld mit langem Hinweis über die ganze Breite.
- **„Optional“ nicht ins Label**, sondern als Hinweis unter das Feld (ein Pflichtfeld trägt das Sternchen); bei
  `app-date-time-fields` über `hint` — ein langes Label stieß sonst ans Kalender-Symbol (d9-rk-datepicker-label-eng).
  Dieser Hinweis steht unter dem ganzen Paar aus Datum und Uhrzeit und hängt per `aria-describedby` am Datum. Passt das Paar nicht in eine
  Zeile (Dialog am Handy), stehen beide Felder gleich breit untereinander, im Paar mit 8 px Abstand, zum nächsten Feld mit mehr. (d16)
- **Kein Dialog als Sackgasse:** fehlt eine Voraussetzung, die die App selbst schaffen kann (Roast ohne Analyse), bietet der
  Dialog sie als Hauptknopf an („Partie analysieren“, „Schließen“ wird „Abbrechen“; d9-rk-roast-dialog-sackgasse). Ebenso der Weg zur
  Voraussetzung: „Zum Profil“ ist der Hauptknopf in der Knopfleiste (Lc0-Dialoge ohne Engine, d16).
- **QR-Code** (`app-qr-code`) mit 4 Modulen weißer Ruhezone (`QR_QUIET_ZONE`), auch auf dunkler Dialogfläche
  (d9-rk-qr-ruhezone-zu-klein).
- **Gesperrter Dialogknopf:** der Grund steht links in der Knopfleiste (`<span class="why" role="status">` als direktes
  Kind von `mat-dialog-actions`) — Pflichtfeld mit `required` (Sternchen). Die Gestaltung kommt **global aus `styles.scss`**
  (`.mat-mdc-dialog-actions > .why`, keine Kopien je Dialog): ≤ 280 px, 0,85 rem, on-surface-variant; der **Grund schrumpft**
  (`flex: 1 1 0; min-width: 0`) und bricht in sich um, die Knöpfe (`flex: none`) bleiben zusammen in einer Zeile — nie der
  Hauptknopf allein in Zeile 2 (d8-rk-dialog-aktionen-umbruch). Steht ein Knopf **vor** dem Grund (Löschen links),
  folgen **drei oder mehr Knöpfe** (d13) oder ist das Fenster höchstens 480 px breit (d16), bekommt der Grund eine eigene Zeile über den Knöpfen. Kein `.spacer` vor dem Grund.
- **Titel** immer `<h2 mat-dialog-title>` in Standardschrift, der Text direkt dahinter ohne Zeilenumbruch (Material setzt ein `::before`
  als inline-block davor, ein führendes Leerzeichen rückt die erste Zeile sonst rund 6 px ein, d15); ✕ nur bei Dialogen ohne Knopfzeile (Kopfzeile mit ✕:
  Inhalt darunter oben ohne Polster wie beim schlichten Titel, mit Formfeld 8 px — global in `styles.scss`).
- **Kein Dialog ist höher als das Fenster:** höchstens Fensterhöhe minus 32 px (global in `styles.scss`, ein `maxHeight` beim Öffnen gewinnt,
  der PGN-Viewer ist ausgenommen); nur der Inhalt rollt, Titel und Knöpfe bleiben ganz sichtbar, auch wenn der Dialog am Wirt `display: block` setzt oder ein
  Formular Inhalt und Knöpfe umschließt. Unter 320 px rollt der Dialog als Ganzes. (d16)
- Ein scrollender Dialoginhalt bekommt den Weiterscroll-Schatten (`rh-scroll-hint`, global in `styles.scss`:
  `<mat-dialog-content class="rh-scroll-hint">`). Eine Liste, die im Dialog selbst scrollt, trägt `rh-scroll-hint-y` mit `--rh-scroll-bg` =
  Dialogfläche (Stellungsfilter). LeagueHubs natives `dialog.card` rollt selbst und trägt den Schatten direkt an `.card`; eingebettet
  (`.card.inline`) ohne Schatten. (d15)
- **Tabellen im Dialog ohne eigenen Grund** (`--mat-table-background-color: transparent`) — sonst stand `mat-table` im Dunkeln
  als Kasten in Seitenfarbe auf der helleren Dialogfläche (Turnier-Mannschaftsfenster, d8).
- Felder mit Kopiertext (Teilen-Link): Fläche/Schrift/Rahmen aus Tokens ohne hellen Festwert, `text-overflow: ellipsis`; Dialog
  mit `autoFocus: 'dialog'`, damit das Feld nicht fokussiert ans Ende springt (d8). Rahmen `1px solid var(--mat-sys-outline)` (auf E-Ink
  schwarz), kein `color-mix` mit 20 %; gilt für alle schreibgeschützten Linkfelder (Teilen, Zurücksetzen-Link, Aufgabenblatt, d16).
- **Lange Optionstexte im `mat-select`:** geschlossen per `<mat-select-trigger>` nur der Kurzname, die Liste zeigt den
  vollen Text (Token-Bereich, d7). Ist das Feld schmaler als der volle Text, bekommt die Liste `panelWidth=""` (wächst mit dem
  längsten Eintrag statt auf Feldbreite abzuschneiden; Offline-Aktivität „Art“, 1.245.4).
- **Zahlenfeld mit Grenzen:** ein Wert außerhalb wird beim Speichern NICHT still ersetzt; der Fehlersatz am Feld nennt den
  Bereich („1 bis 600“), der Knopf bleibt aktiv (Offline-Aktivität, 1.245.4).
- **Eingabefeld, das ein Knopf aufklappt,** bekommt sofort den Cursor (FEN-Zeile im Stellungsfilter, 1.245.4).
- **Entscheidungsfrage beim Einstieg** (Woodpecker „Zeit ist um“, 1.007.0, `woodpecker-deadline-dialog.component.ts`):
  560 px (d15: so passen die drei Knöpfe ab Tablet in eine Zeile), Titel nennt den Anlass, darunter der Stand in einem Satz und je Weg ein Abschnitt (`h3`) mit höchstens einem
  Feld und einem leisen Folgensatz; Knöpfe „Später“ (Text) · Nebenweg (stroked) · häufigerer Weg (Hauptknopf, nennt die
  Wahl: „Um 8 Tage verlängern“). Nicht blockierend; „Später“ fragt in der Sitzung nicht noch einmal von selbst, die Stelle,
  an der die Frage hängt, bietet sie als stroked-Knopf an. Gespeichert wird erst per Knopf, scheitert es (auch offline),
  bleibt das Fenster offen (`warn`-Snackbar).
- **Einstellung mit wenigen, sich ausschließenden Werten** (Reihenfolge im Repertoire-Training, 0.996.0,
  `features/repertoire/train-order-dialog.component.ts`): schmaler Dialog (440 px, `maxWidth: '94vw'`,
  `autoFocus: 'dialog'`), langer Name (Repertoire) als leise Zeile unter dem Titel; `mat-radio-group` mit `aria-label` =
  Titel, je Wert der Name und EIN leiser Erklärsatz darunter (`.hint`, `--mat-sys-on-surface-variant`), Zeile mind. 44 px;
  ein Wert, der für diesen Gegenstand nicht gilt, steht gar nicht in der Liste (statt gesperrt — „Nach dem Gegner“ nur
  für ein Repertoire mit gespeichertem Gegner, 0.999.3); der Inhalt trägt `rh-scroll-hint` (sechs Werte am kleinen Handy);
  der GELTENDE Wert ist vorgewählt; Nebenwahlen („Bei Gleichstand“, „Beim Lernen“) stehen als Umschalter darunter und nur, wo sie wirken; dann ein Satz zur Geltung. Knöpfe „Abbrechen“ + „Speichern“ (Hauptknopf):
  gespeichert wird erst mit „Speichern“, Erfolg als `success`-Snackbar; scheitert es, bleibt der Dialog mit der Wahl offen
  (`warn`-Snackbar) — nie ein vorgetäuschtes „gespeichert“. Holt der Dialog den Stand selbst und scheitert das, steht
  `app-load-error` (Erneut versuchen) STATT der Auswahl und es gibt keinen Speichern-Knopf — eine Vorgabe sähe sonst wie
  die gespeicherte Wahl aus. Jede Stelle, die die Einstellung anbietet, öffnet DENSELBEN Dialog (Grundsatz 9).
- Der Weiterscroll-Schatten (rh-scroll-hint) gilt auch für eigene Overlays außerhalb von MatDialog
  (.changelog-content). Ihre Flächenfarbe setzen sie mit background-color, nie mit der Kurzform background, sonst
  verschwindet der Schatten. (d14)
- Brechen die Knöpfe eines Dialogs in eine zweite Zeile um, stehen mindestens 8 px zwischen den Zeilen (`html
  .mat-mdc-dialog-actions { row-gap }` in styles.scss, gilt für alle Dialoge). (d14)
- **Drei oder mehr Knöpfe bis 480 px Fensterbreite** (einschließlich: das Boox rechnet bei UI-Größe 200 % genau 480 px, d16) stehen untereinander in voller Breite (global in styles.scss, Material-Knöpfe,
  ohne Symbolknöpfe): der gefüllte Hauptknopf oben, dann der umrandete Nebenweg, dann die Textknöpfe in umgekehrter HTML-Reihenfolge, „Abbrechen“ also unten; ein Grund
  (`.why`) steht über allen. Im HTML bleibt es bei Abbrechen · Nebenweg · Hauptknopf. Der Tabulator folgt der sichtbaren Reihenfolge, wo
  der Browser `reading-flow` kennt, sonst läuft er von unten nach oben. Ein oder zwei Knöpfe stehen wie bisher nebeneinander. (d15)
  „Interessante Stellung“ im Bearbeiten: Speichern oben, „Markierung entfernen“ in der Mitte, „Abbrechen“ unten; im Lesezustand bleiben
  „Markierung entfernen“ und „Schließen“ nebeneinander. (d16)
- Der Dialoginhalt hat 4 px Polster unten, damit ein Knopf am Ende keine Rollleiste erzeugt. Die Breite legt der Dialog fest
  (`width`/`maxWidth` beim Öffnen), nie eine `min-width` am Inhalt. (1.245.3)
- Ein Dialog mit Eingaben sperrt Escape und den Klick daneben erst ab der ersten Eingabe. (1.245.3)
- Nach dem Absenden steht das Ergebnis im Bild; Zeilen, die nicht übernommen wurden, bleiben zum Korrigieren im Feld. Nach einer
  Korrektur ist ein neuer Versuch möglich (PGN hochladen, Stellungen einfügen). (1.245.3)

### 5.7 Snackbars

Nur über `SnackbarService` (`core/snackbar.service.ts`, 82 Dateien; roh `MatSnackBar` nur noch 1×). Text kommt
fertig übersetzt; Dauer nach Methode:

| Methode | Dauer | Wofür |
|---|---|---|
| `show` / `info` | 3000 ms | Hinweis, Fehler einer Aktion |
| `success` | 2000 ms | Bestätigung |
| `quick` | 1500 ms | Umschalter-Rückmeldung |
| `warn` | 5000 ms | wichtig / offline |
| `copy` | 2000 ms, ohne Knopf | „kopiert“ |

Fehler einer **Nutzeraktion** werden immer gemeldet; still nur bei Hintergrund-Abfragen
(`src/frontend/CLAUDE.md` → „Fehlerbehandlung“).

### 5.8 Formulare

- RookHub/Turnierseite: `mat-form-field appearance="outline"` (171 von 172 bzw. 22 von 22) — **immer outline**.
- Ein `mat-hint`, der am Handy umbrechen kann, braucht `subscriptSizing="dynamic"` und Abstand zum nächsten Feld (≥ 8 px) —
  die feste Hinweiszeile reserviert nur eine Zeile, die zweite lag sonst auf dem Rahmen darunter (d3-rk-ebook-upload-hint-ueberlappt-feld).
- Passwortfelder haben überall das Auge zum Einblenden: `<app-password-toggle matSuffix #pwEye />` +
  `[type]="pwEye.type()"` (`shared/password-toggle/`, `aria-pressed`, Schlüssel `auth.passwordToggle.*`) — Anmeldung,
  Registrierung und Zurücksetzen gleich (d3-rk-login-passwort-ohne-auge).
- LeagueHub/ClubHub: native Felder, Beschriftung über dem Feld (`.field { display: grid; gap: 4px }`), Zustand in
  Signalen, kein FormsModule.
- Feldbreite nach Inhalt (ClubHub-Code-Feld so breit wie „ABCDE-FGHJK“, r2-c-code-field); Feldgruppen per
  `grid-template-columns: repeat(auto-fit, …)` statt `auto-fill` (r2-rg-edit-fields).
- Speichern-Leiste klebt unten → `scroll-padding-bottom`, damit fokussierte Felder nicht dahinter liegen
  (ClubHub `html:has(.form-save, .save-bar)`).
- Ungespeicherte Änderungen: `LeaveConfirm.canLeave()` + `unsavedChangesGuard`.
- Dateiauswahl in deutschsprachigen Oberflächen nicht mit dem Browser-Text („Choose File“): `FilePickDirective`
  (LeagueHub, l-filepicker).
- `mat-select` mit leerem Wert zeigt einen sichtbaren Eintrag („Überall“), nicht nichts (r2-t-radius-empty).
- Ein mat-select, dessen Eintrag „Alle“ oder „Keine“ den Wert null hat, braucht canSelectNullableOptions, sonst bleibt
  das Feld leer. Ausnahme: Der Eintrag löscht nur eine Zuordnung. (d14)
- Filter mit getipptem Datum laden erst mit Enter oder beim Verlassen des Felds, bei Wahl im Kalender sofort. (d14)
- **Eine Auswahl zeigt immer den geltenden Wert**, auch wenn er nicht zu den Stufen gehört (Umkreis 205 km aus einem Suchprofil). (1.245.3)
- Hängen zwei Filter zusammen, bietet der zweite nur Werte, die zum ersten passen (Notizbuch: Art, dann Partie). (1.245.3)

### 5.9 Chips, Pillen, Abzeichen

- **Auswählbare Filter:** `mat-chip-listbox`/`mat-chip-option` (RookHub/Turnier); LeagueHub `.fchip`, ClubHub
  `.chip-btn` jeweils mit `aria-pressed`.
- **Anzeige-Abzeichen:** eigene `.chip` (65×) / `.badge` (30×): ~0.72rem, `padding: 1px 7px`,
  `border-radius: 999px`, Fläche `color-mix(in srgb, currentColor 10%, transparent)`; Warnung
  `color-mix(in srgb, var(--mat-sys-error) 22%, transparent)` (`tournament-card.component.ts`).
- **Nur gesetzte Werte** bekommen ein Abzeichen (keine Vorgabe-Themen wie „Taktik“, r2-rp-taktik-chip) — Kurskarte und
  Kursdetail über dieselbe Regel (`features/courses/course-themes.util.ts`, d3).
- **Hinweis-Chips nennen einen Zustand, keine Aktion** („Import veraltet“ statt „Neu holen“, wenn der Tipp nur eine
  Erklärung aufklappt, d3).
- Ein erklärungsbedürftiges Abzeichen klappt seine Erklärung **per Tipp** auf (am Handy kein Tooltip,
  r2-rp-course-warn).
- **Status** (z. B. „Angefragt“ im Katalog) ist ein Anzeige-Abzeichen (`inline-flex`, Symbol 16 px, Schrift `on-surface-variant`, Fläche
  `currentColor` 10 %, auf E-Ink mit Rahmen), nie ein `mat-chip disabled`: Material blendet gesperrte Chips unter 4,5:1 ab. (d15)
- **Partie-Analysen und Analyse-Aufträge** tragen dasselbe Status-Abzeichen: Fläche ohne Rahmen, Großbuchstaben, fertig = Info, läuft =
  Erfolg, fehlgeschlagen = Fehler, wartend = neutral. Nebenangaben mit `.rh-dots` statt getippter Trennpunkte. (d15)
- Zähler im Seitenkopf: KidHub `.kid-counter` (Abschnitt 8.3).

### 5.10 Lade-, Leer- und Fehlerzustände

| Zustand | Baustein | Form |
|---|---|---|
| Seite lädt | `app-loading-spinner` (`shared/loading-spinner/`) | Material-Spinner 40 px, zentriert, `padding: 2rem` |
| Auftrag läuft | `mat-progress-bar` | über/unter dem betroffenen Bereich |
| Knopf arbeitet | `mat-spinner diameter="16"` im Knopf | Knopf gesperrt, Text „läuft …“ |
| Laden gescheitert | `app-load-error` (`shared/load-error/`) | `cloud_off` + Meldung + „Erneut versuchen“, `role="alert"`, **an der Stelle des Leerzustands** |
| Server startet neu (Deploy: 502/503/504/Abbruch) | `app-load-error` (wartend, `ServerRestartService`) | `update` + „Update wird eingespielt – der Server startet neu.“ + Nachsatz „lädt gleich automatisch neu“, unbestimmter `mat-progress-bar`, `role="status"`, **kein Knopf**; lädt von selbst neu; antwortet auch `version.json` nicht (Host weg) sofort normaler Ladefehler bzw. „Server nicht erreichbar“ (1.069.0); nach 2 min ohne Rückkehr ebenso |
| Ungültiger Teilen-Link (`/l/`, `/r/`, `/w/`, `/tl/…`, `/tl/…/drill`, `/analysis/room/…`, Turnierseite `/live/<token>`) und Zusammenfassung ohne Zugang/Link (`/g/`, `/ga/`, `/cg/`, `/s/…/summary`, `/club-games/:id/summary`, `/games/:id/summary`; gesperrt mit `lock`, d13) | `app-share-unavailable` (`shared/share-unavailable/`) | Karte: `link_off` (40 px), optional Titel (`h1`), **ein Satz**, Knopfreihe mit Weg zurück (eigene Ziele per Inhalt vor „Zur Startseite“, z. B. „Meine Repertoires“ für Angemeldete); 4xx = dieser Zustand **ohne** „Erneut versuchen“, Netz/5xx = `app-load-error`; am Handy behält die Karte 16 px Seitenrand (randlos nur der Betrachter: `.shared-page:has(> .viewer)`), d12. Ebenso `/t/:id` und `/tournaments/:id` der Turnierseite bei 404, dort mit dem Knopf „Turnierkalender“ statt „Zur Startseite“; jeder andere Fehler zeigt `app-load-error` und darunter denselben Knopf (d15) |
| Leer | (kein geteilter Baustein) | zentriert, optional Symbol, **ein Satz**, höchstens **eine** Aktion |

- **Wartezeit auf den Formular-Leser** (0.817.0): zwei Schritte mit Uhr statt einer Zeile — „Wartet auf den Leser“ (Uhr ab
  dem Hochladen, Nachsatz „schaut jede Minute nach“), nach dem Abholen ✓ dahinter samt Wartezeit und darunter „Wird gelesen“
  mit eigener Uhr; ab 15 min Warten ein Hinweis in Warnfarbe. EIN Bauteil für RookHub und LeagueHub
  (`app-sheet-reading-status`); Uhr h:mm:ss ab einer Stunde. Stehen andere davor (`queueAhead`, 0.902.0), ersetzt
  „Platz N in der Warteschlange“ den Nachsatz, und der 15-min-Hinweis entfällt (Warten in der Schlange ist kein Ausfall).

- Leer heißt „erklären, warum“: leerer Kurs vs. reiner Partien-Kurs (r2-rp-empty-course), freundlicher
  Leerzustand der KidHub-Kursseite (k-courses-empty).
- Kein Fortschritt über nichts: ein Kurs ohne Aufgaben (Studienbuch) zeigt weder im Kopf noch je Kapitel „0/0“ samt
  leerem Balken, sondern den Satz der Kurskarte; „Linien durchsehen“ wird dann der Hauptknopf (b1-rk-studienbuch-fortschritt-0-0).
- Ist: Klassen `.empty` (75×), `.empty-hint`, `.empty-state`, `.empty-text`. **Regel ab jetzt:** `.empty-state`
  mit `text-align: center; padding: 2rem 1rem`; ein geteilter Baustein ist offen (Abschnitt 10).
- Leerzustand **in Dialogen** ohne das Seitenpolster von `.empty-state`: linksbündig direkt unter dem Titel wie
  Fließtext (`margin: 0; padding: 8px 0 4px`) — sonst steht ein Satz zentriert in ≈ 90 px Leere oben und unten
  (Analysebrett „Letzte Analysen“, d8-rk-verlauf-leerzustand-luftig).
- Steht die eine Aktion als eigene Zeile unter dem Leersatz, ist sie ebenfalls zentriert und rückt in dessen unteres Polster
  (Turnierkalender). (d16)
- Der Knopf nach einem Lade- oder Verbindungsfehler heißt überall „Erneut versuchen“ (`common.retry`). „Nochmal“
  (`solver.actions.retry`) gehört nur dem Knopf, der eine Aufgabe noch einmal stellt. (d16)
- Ein Ladekreis, der nach dem Laden stehen bleibt, ist ein Fehler (UI-Sweep-Prüfung „lädt noch“).
- **Unbekannte Adresse** (alle fünf Oberflächen, 1.192.0): `app-not-found` statt stiller Umleitung, ohne Anmeldung, die Adresse
  bleibt stehen. KidHub kleidet sie in der Hülle ein (`KID_NOT_FOUND_STYLES`, 8.3).
- **„Seite nicht gefunden“ auf alter Fassung** (1.167.1): Das Update-Angebot steht, sobald der Server eine neuere Version meldet.
  Nach „Aktualisieren“ bleibt die Seite stehen: Knopf gesperrt, Satz „Neue Version wird geladen …“ mit unbestimmtem Balken.
- **Neustart-Warten nur einmal sagen** (1.063.0): zeigt die App-Hülle den Hinweis oben (RookHub,
  `app-server-restart-banner`, getönt `--rh-info` wie Aktualisierungs-Banner 5.11; das Verbindungs-Banner „Server
  nicht erreichbar“ tritt solange zurück), tragen die wartenden Karten nur den Balken. Ohne solchen Hinweis
  (Turnierseite, KidHub, LeagueHub, ClubHub) steht der Text in der Karte. Echte Fehler (500, 4xx, gewollte API-502/503 mit
  JSON-Rumpf) zeigen sofort den Ladefehler.
- **Neustart nur behaupten, wenn der Host antwortet** (1.069.0): vor „Update wird eingespielt“ eine Probe auf
  `/assets/version.json`; währenddessen (≤ 4 s) nur der Balken, kein Text. Antwortet der Host nicht, gilt der Ausfall
  als „Server nicht erreichbar“ (RookHub-Banner mit VPN/DNS-Hinweisen, sofort; sonst normaler Ladefehler) — nie die
  Update-Meldung bei VPN/DNS/Internet weg. Nach 2 min ohne Rückkehr der API ebenso.
- Hinweiszeilen **im** Leerzustand (`.muted`, `.empty-hint`) erben dessen 60 % und werden nicht ein zweites Mal
  abgeblasst (sonst 36 %, hell ≈ 2,5:1) — Unterschied nur über die Größe (≈ .85–.9em) (a1-rk-leer-hinweis-blass).
- Ungültiger Teilen-Link: auch die Partieseiten (/g/, /cg/, /s/…/club-games/:id, /club-games/:id, /games/:id) und ihre
  Zusammenfassungen zeigen „app-share-unavailable“ in der Seitenbreite 1240 px, keine eigene Karte. (d14)

### 5.11 Hinweise, Banner, Sperrkarten

- **Hilfe:** `app-help-hint` (`shared/help-hint/`): 22-px-Knopf, Deckkraft .55 (Fokus/Hover 1; auf E-Ink immer 1 in `--mat-sys-on-surface-variant`, d16), Touch-Trefferfläche
  34 px, Tooltip per Klick fest (`.hh-tooltip`: max. 320 px, `pre-line`, Absätze mit `\n\n`, max. 60vh scrollbar).
  **Ab 280 Zeichen ein Dialog statt des Tooltips** (1.192.0, `HELP_DIALOG_MIN_CHARS`; einem Tooltip sieht man nicht an, dass er
  scrollt): 440 px, Titel „Hilfe“, der Text mit Absätzen, „Schließen“; Weiterscroll-Schatten, Fokus auf dem Dialog, Inhalt per
  Tab erreichbar, Esc schließt und der Fokus geht zurück auf das ?. Der Knopf heißt dann für Vorleser „Hilfe: <erster Satz>“
  (`aria-haspopup="dialog"`), sonst trägt er den ganzen Text. Das entscheidet der Baustein, die Seite gibt nur `text`.
  Symbol **innerhalb** einer Seite (Karten, Felder, Schalter) das Standard-? (`help_outline`) — kein ⓘ (`info_outline`) neben ? in
  derselben Karte (Lochfinder, d8-rk-lochfinder-hilfe-symbole-uneinheitlich). Seiten- und Abschnittskopf der sechs in 8.1 „Gleichartige
  Übersichten“ genannten Seiten und der Merksätze (d16) tragen dagegen das ⓘ (d15); andere Listenseiten (z. B. Meisterpartien, Woodpecker) behalten das ?.
  Am Satzende steht davor **U+00A0** (`}}&nbsp;<app-help-hint …/>`, kein Zeilenumbruch im Markup) — sonst bricht das ?
  allein in die nächste Zeile (0.808.x, d4-rk-hilfe-symbol-umbruch). U+00A0 und Symbol stehen **gemeinsam** in
  `<span class="rh-nowrap">&nbsp;<app-help-hint …/></span>` (`styles.scss`): `app-help-hint` ist inline-flex, Chrome
  bricht vor so einem atomaren Element trotz U+00A0 (d7-rk-install-hilfesymbol-allein-in-zeile).
- **Banner** (Seitenhinweise): Fläche getönt, Symbol links, Text `flex: 1 1 220px`, ein Knopf rechts, Radius 8 px
  (Vorbild `shared/reprocess-banner/`); Offline-Banner, Impersonation-Banner (`shared/impersonation-banner/`, auf
  allen fünf Oberflächen; bei einer Impersonation aus einem Sprung zwei Knöpfe gleicher Art: „Zurück zu RookHub“ vor
  „Impersonation hier beenden“, 1.074.0).
  Umzugshinweis der alten Adresse (`app-moved-banner`, 1.244.0): `--rh-info`, klebt nicht, ein gefüllter Knopf + ✕ (14 Tage Ruhe),
  tritt hinter jedes andere Banner der App-Hülle zurück; am Handy der Knopf in der zweiten Zeile. Turnierseite: dasselbe Banner;
  LeagueHub, KidHub und ClubHub: `app-moved-strip` ohne Material und Symbol, in den Farben und der Knopfform der Oberfläche
  (`--moved-*`), Tippziele 44 px. Nicht im Druck, nicht auf geteilten Seiten und Live-Brettern der Schwesterseiten, auf KidHub
  nicht mitten im Spiel. Nach dem Wechsel sagt KidHub mit `kid-move-notice`, ob die Sterne mitgekommen sind: Karte unter der
  Kopfzeile in den Kinderfarben (Erfolg grün, geht nach 12 s; sonst gelb bis zum ✕, mit „↻ Nochmal“, wo es hilft), `role="status"`.
  Ist jemand angemeldet, fragt dieselbe Karte vorher „Gehören diese Sterne zu …?“ mit zwei gleich großen Knöpfen Ja/Nein; ✕ zählt als Nein.
  Anderes Konto nach einem Sprung, misslungene Impersonation und „auf der alten Adresse noch angemeldet“ sind Snackbars (20 s).
  Aktualisierungs- und Angebots-Banner tönen mit `--rh-info`, `--rh-warn` nur für echte Warnungen — hell liegt
  `--rh-warn` (#bf360c) im Ton fast auf `--rh-error` und wirkt als Fehler (d3-rk-update-banner-rot-hell).
  Läuft eine Aktualisierung, ersetzt die Laufanzeige Text UND Knopf: Kreisel statt Symbol, „Update läuft – noch N
  von M“ (`role="status"`, Zahl sinkt, Status alle 3 s), auch nach einem Neuladen; danach Knopf zurück und Liste neu
  (1.057.0).
- **Einstiegshinweis in einer Übersicht** (`/courses`, `app-course-import-hint`, 1.117.0): Wer noch nichts Eigenes hat, sieht
  zwischen Kopf und Liste eine `--rh-info`-Karte mit Titel, höchstens drei kurzen Schritten, **einem** Hauptknopf und den
  Nebenwegen als Textknöpfen; nur Wege, die dem Konto offenstehen, erledigte Schritte fallen weg. Für diese Nutzer ist die
  Karte die Hauptsache (4.6), sie darf den ersten Eintrag also unter 40 % schieben, er beginnt aber weiter über der Falz.
  Der Kopfknopf tritt solange umrandet zurück (5.4), der Leersatz (5.10) entfällt. × blendet sie je Konto und Gerät aus.
- **„Mehr“ steht im Satz:** als Textknopf am Satzende (`aria-expanded`), nicht als eigener Flex-Eintrag — sonst
  steht er am Handy allein in einer Zeile (0.751.2).
  Zugeklappter Text wird **gemessen** auf höchstens 3 Zeilen gekürzt (`shared/clamp-more/clamp-more.directive.ts`:
  Wortende + „…“, Knopf in der letzten Zeile, nur wenn der Text nicht ganz passt) — keine feste Zeichenzahl (passt
  nur für eine Breite) und kein CSS-`line-clamp` (schneidet den Knopf mit ab bzw. lässt ihn ganz weg). Beschriftung
  `common.showMore`/`common.showLess` (0.759.2).
- **Lange Texte** werden nicht in einen eigenen Scrollkasten gesperrt, sondern mit „Weiterlesen“ aufgeklappt
  (r2-k-course-scroll).
- **Tastaturhinweise** („Leertaste/Enter“, „←/→“) nur mit feiner Zeigesteuerung: Klasse + `@media (pointer: coarse)
  { display: none }` — am Touch-Gerät verlängern sie nur den Vorlauf (a1-rk-flashcards-tastaturhinweis-handy).
  Ebenso Hinweise auf die rechte Maustaste (`.draw-hint` im Analyseraum). Erklärt ein Hinweis Tasten und Tippen zugleich, gibt es zwei
  Fassungen: `.keys-hint` für Maus und Tastatur, `.touch-hint` ohne Tasten unter `(pointer: coarse)` (d15).
- **Sperrkarte** (Seite ohne Recht/Konto): **eine** Karte für alle betroffenen Seiten, Klartext statt
  Rechte-Schlüssel, **Weg zurück** (Startseite / Verknüpfen) als Knopfreihe mit Abstand
  (ClubHub `.gate` + `.gate-actions { gap: 8px }`, r2-c-gate-deadend; LeagueHub `.gate .actions`, r2-l-gate-text).
  LeagueHub nutzt dafür überall `lh-access-gate`, auch auf den Verwalterseiten (Übertragungen, Konten, Vereine). Ein Rückweg führt nur auf
  eine Seite, die das Konto sehen darf, nie in die nächste Sperre (d16).
  Ein 403/404 beim Laden ist **kein Ladefehler**: kein „Erneut versuchen“ und kein „HTTP 403“, sondern Sperrkarte
  (`lock`, Grund im Klartext) bzw. „gibt es nicht (mehr)“ (`link_off`) mit „Zurück“ + „Zur Startseite“
  (`loadErrorKind`, Abweichungs-Trainer d12).

### 5.12 Brett-Komponenten

- Drei Bretter: `PuzzleBoardComponent` (Löser), `AnalysisBoardComponent`, `shared/pgn-viewer/chess-board.component.ts`;
  alle mit Vollbild-Knopf **im** Brett. Neue Brett-Ansichten benutzen eines davon.
  Braucht eine Seite eine eigene Vollbild-Ansicht (Brett + Zugliste + Engine, Live-Bretter 1.036.0), bleibt es DERSELBE
  Knopf an derselben Stelle: `app-chess-board [fullscreenMode]="'custom'"` meldet den Klick, in der Ansicht selbst `'none'`.
- Koordinaten global 11 px (≥ 900 px: 12 px), halbfett, Ränge links oben, Linien unten rechts, Farbe je Feld
  (UX-060, `styles.scss`); KidHub ≈ 2,2 % der Brettbreite (`KID_COORDS`). Lesbar heißt ≥ 4,5:1 zum eigenen Feld:
  im Thema brown ist auch das dunkle Feld (#c0ae91) zu hell für helle Schrift — dort dunkle Schrift mit hellem Hof
  auf beiden Feldfarben (a1-rk-brett-koordinaten-dunkle-felder). **Bretter unter 200 px Breite ohne Koordinaten**
  (`.cg-mini`, setzt `app-chess-board` selbst; Ausnahme `--rh-mini-coords: flex`, wo der Text daneben Felder nennt); ist so ein Brett gedreht, steht „Weiß/Schwarz am Zug“ darunter
  (d13-rk-minibrett-koordinaten). **Kleine Bretter** (`.cg-small`, ab 200 px Platz und gezeichnet unter 300 px; alle chessground-Bretter samt Stellungs-Editor über `markSmallBoard`): es zählt die
  gezeichnete Breite (`snappedBoardWidth`), nicht der Platz (300 bis 303 px zeichnen 296 px und gelten als klein); der Stellungs-Editor setzt unter 200 px ebenfalls `.cg-mini` (d16). 9 px
  und dichter in der Ecke (Linien unten 0, rechts 1 px; Ränge links 1 px), damit sie nicht auf den Figuren liegen.
  Im E-Ink-Modus entfallen die Koordinaten auf allen chessground-Brettern unter 340 px gezeichneter Breite (`.cg-eink-bare`, setzt ebenfalls
  `markSmallBoard`, wertet nur `_eink.scss` aus), außer mit `--rh-mini-coords: flex`; bei 100 % UI-Größe zeichnen 340 bis 343 px Platz
  336 px und bleiben deshalb ohne. Gilt auf allen Oberflächen, auch in KidHub. (d16) KidHub behält seine Schriftgröße. (d15)
- Brettthemen (`board-theme-*`) und Figurensätze (`piece-set-*`) nur über `styles.scss`.
- **Auflagen decken das gezeichnete Brett** (1.122.1): Rahmen, Umwandlungs-Auswahl und Schleier liegen auf ≤ 1 px genau auf
  Brett bzw. Feld, Bewertungsleisten daneben haben dessen Ober- und Unterkante — bei jeder Breite und UI-Größe. Auflagen
  gehören in `app-board-overlay`; der UI-Sweep meldet Abweichungen als „Auflage neben dem Brett/Feld“.
- **Brett rastet ein:** Jedes chessground-Brett stellt seine Hülle mit `snappedBoardWidth` (`shared/chess/board-overlay.component.ts`) auf
  die Breite, die chessground wirklich zeichnet (Vielfache von 8 Gerätepixeln), und sitzt mittig in seinem Platz; der Rest von bis zu 7 px
  verteilt sich links und rechts gleich. Rahmen und Auflagen liegen am gezeichneten Brett. (d15)
- **Umwandlungs-Auswahl:** Felder deckend; solange sie am Analysebrett offen ist, zeigt das Brett keine Engine-Pfeile. (d15)
- **Zugwahl über dem Brett** (`.next-choice`) beginnt unter der Knopfzeile (28 px, im App-Vollbild 8 px) und bekommt auf E-Ink einen
  schwarzen Rahmen statt Schatten. (d15)
- **Drehen und „FEN kopieren“ an jedem großen Brett:** links neben „Brett & Figuren“ stehen `content_copy` und `cached`
  (gleiche Größe/Blässe, `shared/board-tools/`). Drehen ändert nur die Ansicht, nie die Seite am Zug oder die Lösung;
  die nächste Aufgabe oder Linie beginnt auf jeder Übungsseite wieder ungedreht (`[taskKey]`), ebenso die nächste Stellung im LeagueHub-Fenster „Interessante Stellung“. Kopiert wird die Stellung, die das Brett zeigt. Hat die Seite
  schon einen eigenen Knopf dafür, entfällt der in der Zeile (`[flipTool]`/`[fenTool]="false"`); auch der eigene Drehknopf
  trägt `cached` (Ausnahme: Live-Bretter der Turnierseite mit `swap_vert`, 8.2; Wache `board-flip-everywhere.spec.ts`, d15). Nicht unter 200 px
  Brettbreite, nicht im Brett- und App-Vollbild, nicht auf KidHub. **Kleine Bretter in Texten und Berichten** (LeagueHub
  Schlüsselmomente und Bericht-Aufgabe, `fullscreenMode="flip"`): Zeile nur mit „Brett drehen“, nicht im Druck; hat das Brett
  schon eine eigene Leiste darunter (Fließtext der Zusammenfassung), steht der Knopf dort. Reine Vorschauen (`"none"`:
  Admin-Diagramme, Analyseräume, Trainingsheft; d15) bleiben ohne. **Karteikarten:** Knopf in der Zeile über der Lernkarte, nur auf der Brettseite;
  „Brett drehen“ (`cached`) dreht Brett und Hinweis „aus Weiß-/Schwarz-Sicht“, „Karte umdrehen“ (`flip`) bleibt davon getrennt
  (ein Mausklick auf den Knopf nimmt keinen Fokus, die Leertaste deckt danach weiter die Karte auf);
  jede Karte beginnt in ihrer eigenen Ausrichtung, die Druckblätter zeigen immer diese. Steht eine Bewertungsleiste
  daneben, dreht sie mit; ein neu gebautes Brett derselben Aufgabe bleibt gedreht. Analysebrett und Analyseraum drehen ebenfalls hier; im App-Vollbild steht ihr
  Drehknopf bei den Blätter-Pfeilen. Das Analysebrett behält „FEN kopieren“ im ⋮-Menü der Stellung; wo es dieses Menü nicht gibt („Ohne
  Engine“, Analyseraum), steht der Knopf in der Brettzeile (`app-analysis-board [fenTool]`, d16). Auch das große Brett der Pläne trägt die volle
  Knopfzeile (FEN kopieren, drehen, „Brett & Figuren“, Vollbild; d16).
- **Engine an einem Brett**: Schalter `app-engine-toggle` (`memory`, gefüllt = an) und Fenster `app-board-engine-panel` (Linien, Fehlergefahr)
  sind EIN Baustein, der Schalter gilt überall gemeinsam; am Handy steht nur die beste Linie
  und bei der Fehlergefahr nur die Stufe. Gesamtbaum und Leseansicht nutzen ihn; neue Bretter bauen keine eigene Fassung.
- **Ergebnisbalken** `app-result-bar` (Weiß/Remis/Schwarz; Gesamtbaum, Eröffnungs-Explorer): jeder Teil zeigt seine Zahl, sobald sie
  hineinpasst (ab 16 px), mit Prozentzeichen ab 32 px. Es zählt die gezeichnete Breite, nicht der Anteil.
- **Brett & Figuren an jedem Brett** (1.090.0): Brett-Design und Figurensatz sind EINE Nutzer-Einstellung
  (`PreferencesService.boardLook`, Gerät + Konto) für alle Bretter aller Oberflächen. Jedes Brett mit Knopfzeile über dem
  Brett trägt links neben dem Vollbild-Knopf den Knopf „Brett & Figuren“ (`palette`, gleiche Größe/Blässe, Abstand 4 px,
  grober Zeiger 24 px) — er öffnet den Dialog mit derselben Vorschau (2 × 4 Felder) und denselben zwei Auswahlen wie die
  Puzzle-Einstellungen auf /puzzles (`shared/board-look/`, `app-board-look-fields`); Bretter folgen der Wahl sofort.
  Nicht im Brett-Vollbild und nicht im App-Vollbild. Kein Knopf, wo die Seite die Optik selbst regelt: Puzzle-Löser
  (/puzzles, Endlos, Buch-Puzzles — Zahnrad mit „Optik je Puzzle“), Kalkulation (eigene Einstellungen), Aufgabenblätter
  (Bearbeiten/Druck; die Löseseite `/w/…` zeigt den Knopf nur bei „Farbig“, s. u.),
  Karteikarten (druckfestes SVG-Brett), KidHub (festes blaues Kinderbrett); ebenso keine Knopfzeile bei Mini-Brettern
  (`fullscreenMode="none"`: Bretter im Fließtext) und kein „Brett & Figuren“ im Saisonbericht (`"flip"`) — die folgen der
  Einstellung trotzdem.
  Neue Bretter setzen KEIN `boardTheme`/`pieceSet`, außer sie haben bewusst eine feste Optik.
- **Geteiltes Aufgabenblatt `/w/…` — Brettfarbe wählt der Betrachter** (1.135.0): rechts über der Aufgabe eine kleine
  `mat-button-toggle-group` „Farbig“ (`palette`, Standard) / „Schwarz-weiß“ (`print`; heißt „Wie gedruckt“, wenn das Blatt
  farbig gedruckt wird), 36 px, grober Zeiger 44 px. Farbig = eigene Einstellung „Brett & Figuren“ samt deren Knopf am Brett,
  „Schwarz-weiß“ = Thema des Blatts wie auf dem Ausdruck. Je Gerät in `localStorage rookhub_worksheet_solve_look`.
  Knopfzeile der Löseseite: Zurück · Nochmal versuchen · „Stellung zurücksetzen“ (sobald ein Zug auf dem Brett steht) ·
  „Tipp“ (`tips_and_updates`, `mat-button`, gestufte Tipps wie in den Puzzle-Lösern, Zähler n/3; beim Rechenbrett
  gesperrt mit Grund darunter) · „Lösung zeigen“ · Weiter; aufgedeckte Tipps als nummerierte Liste unter der Knopfzeile.
- **Aufgabenblatt-Einstellungen** (d13): Beschreibung, Diagramme je Seite, Brett und „Weiß am Zug“ liegen in der
  Bearbeitung auf jeder Breite zugeklappt hinter EINEM Knopf „Blatt-Einstellungen ▾“; daneben einzeilig mit „…“, was gilt
  (`.rh-dots`: „6 je Seite · Schwarzweiß (Schraffur)“, bei eingeschaltetem Schalter „· Weiß am Zug“). Neue Einstellungen
  des Blatts kommen dort hinein, nicht als weitere Zeile vor die Stellungen. Die Brett-Auswahl bricht um (Segmente füllen
  ihre Zeile, Radius 12 px unter 1200 px), statt abgeschnitten zu werden (4.4). Meta-Zeile = drei `.rh-dots`-Gruppen
  (Themen, Mitbearbeiter, Teilen); QR-Knopf und ? brechen nie auseinander.
- **Aufgabenblatt „Alle Stellungen: Weiß am Zug“** (1.143.0): `mat-slide-toggle` als eigene Zeile unter „Brett-Thema“ in
  den Blatt-Einstellungen, Erklärung hinter `?` (`app-help-hint`). An = Stellungen mit Schwarz am Zug FARBGESPIEGELT (Brett
  senkrecht gespiegelt + Farben getauscht, Lösung mitgespiegelt; `shared/chess/color-mirror.ts`) in Ansicht, Druck und auf
  der Löseseite `/w/…` (dort vom Blatt übernommen, kein eigener Schalter — der Bildschirm zeigt, was auf dem Papier steht).
- **Aufgabenblatt-Mitbearbeiter** (1.144.0): Besitzer sieht in der Meta-Zeile vor „Teilen“ den Knopf
  „Mitbearbeiter (n)“ (`mat-stroked-button`, `group_add`), der den gemeinsamen Teilen-Dialog öffnet
  (`ShareWithFriendsDialogBase`, mit `searchUsers` zusätzlich ein Suchfeld „Alle Nutzer durchsuchen“ unter den Freunden;
  Gefundene landen angehakt in derselben Auswahl). Mitbearbeiter sehen statt Notiz eine Zeile „Mit dir geteilt von …“
  (`group`), keinen Teilen-Schalter und keinen Mitbearbeiter-Knopf; „Blatt verlassen“ steht rot als letzter ⋮-Eintrag statt
  „Löschen“. Übersicht: eigener Abschnitt „Mit mir geteilt“ unter den eigenen Blättern, Karte mit Besitzer-Zeile; eigene
  Karten mit Mitbearbeitern zeigen „n Mitbearbeiter“. Hat jemand dazwischen geändert: Warn-Snackbar + Neuladen.
- **Eine Zugleiste für alle Bretter** (`app-move-nav`, `shared/move-nav/`): `first_page`, `chevron_left`, `chevron_right`, `last_page`
  in dieser Reihenfolge, Namen und Tooltips aus `pgnViewer.nav.*`, Tippziel ≥ 44 px (Finger 48 px; am
  Analysebrett nach den Regeln der Partieseite). Reicht die Breite nicht, bricht die
  Zeile um, statt aus Fenster oder Spalte zu ragen. Am Anfang sind die ersten zwei gesperrt, am
  Ende die letzten zwei. **Die Knöpfe ganz an den Anfang und ganz ans Ende fragen vorher nach** (`appConfirmJump`, 1.243.4; Bestätigen in der
  normalen Farbe, nicht rot), auch in eigenen Leisten mit diesen beiden Knöpfen; Tasten springen ohne Frage. Was nur diese Seite braucht, steht in derselben Zeile dahinter; „Brett drehen“ gehört in die Brettzeile, nicht
  hierher. Eine Seite weicht nur mit fachlichem Grund ab, der in `move-nav-everywhere.spec.ts` steht.
  Auch ein Brett mit nur „zurück“ und „vor“ nimmt sie (Ausnahmen dort unter `CHEVRONS`). Eigene Leisten (Nachspielbrett, Formular-Korrektur)
  zeigen dieselben vier Material-Symbole, nie Unicode-Zeichen wie ⏮ ◀. (d16)
  Auch die Lösungsdurchsicht aller Puzzle-Modi und die Info-Linie im Buch-Löser nutzen sie (`app-review-nav` mit `app-move-nav` darin):
  Anfang, zurück, Zähler, vor, Ende (d15).
- Tippzonen **auf** einem Brett zum Ansehen: `app-board-tap` (bis 768 px, linke und rechte 40 %, nur über dem Brett, nie über der Brettzeile).
  Sie gehören auf jedes Brett mit Zugleiste, auf dem man nicht zieht; Ausnahmen stehen mit Grund in `move-nav-everywhere.spec.ts`.
- Tippzonen neben dem Brett: `.board-tap` (kein Markieren, kein Doppeltipp-Zoom); kein Tipp-Aufblinken.
- Hinweiszeile unter dem Löser: bei `(pointer: coarse)` ≥ 44×44 px.
- **Formular-Korrektur = EIN Bauteil** (0.816.0): `features/games/sheet-workbench/` (`app-sheet-workbench`) für RookHub
  `/games/:id/edit` UND LeagueHub (Formular prüfen, Vereinspartie korrigieren). Aufteilung Foto | Brett | Prüfen + Zugliste
  (≤ 1 100 px Brett | Prüfen, Foto darunter; ≤ 720 px Prüfen, Brett, Züge, Foto eingeklappt); Seite und „Foto 1 / Foto 2“
  über dem Foto, die Zeile des Zugs im ganzen Foto markiert, Ausschnitt oben im Prüfteil — bei zwei Fotos derselben Seite
  steht derselbe Segmentschalter „Foto 1 / Foto 2“ auch über dem Ausschnitt (1.146.0; gemeinsame Wahl mit dem Foto, bleibt beim
  Blättern, Taste F, Tooltip nennt sie); übertragene Markierung gestrichelt mit leisem Hinweis daneben, ohne Kasten die
  ungefähre Gegend ohne Markierung und mit Hinweis, „Stimmt so“ + rote Links „Partie
  hier beenden“ (streicht diesen und alle folgenden Züge, Rückfrage mit Zug und Anzahl Halbzüge, Bestätigen-Knopf „n
  Halbzüge löschen“, nicht am ersten Zug) und „Zug löschen“ rechts in der Zeile des Zugs (`.danger-links`), beide bis
  zum Speichern rückgängig (Zeile über dem Zug nennt, was gestrichen wurde); am Ende der Zugliste steht derselbe rote Link
  unter dem Ende-Hinweis, solange auf dem Formular noch Einträge übrig sind (Rückfrage nennt die Zahl, Knopf „Rest
  verwerfen“); nach dem Beenden sagt der Ende-Hinweis, dass ein Zug am Brett ohne Formular-Eintrag angehängt wird. Kurve + Engine unter dem Brett. Gestaltung im LeagueHub-Stil mit Token-Rückfall auf
  RookHub (`--sw-*`). Seiten ergänzen nur über Inhaltsplätze (`sheetPhotoTools`, `sheetPlyExtra`, `sheetEnd`) — nie eine
  zweite Fassung der Korrektur bauen. **Uhr nach dem Zug** (1.015.0): unter der Zeile des Zugs ein kurzes Textfeld
  (`.clock-row`, natives Feld, 6,5 em, Rahmen `--sw-line`, ungültig `--sw-red`) mit Hinweis rechts („Restzeit, z. B. 1:12
  oder 72'“), bei unlesbarer Eingabe ersetzt die Fehlerzeile den Hinweis; in der Zugliste steht die Zeit klein unter dem
  Zug (`.ply .clk`, 11 px, `--sw-muted`). **Schmal** (Werkbank ≤ 720 px) steht das Feld hinter dem leisen Textknopf „Uhr …“ in der Zeile
  des Zugs (`.clock-toggle`, `aria-expanded`), solange kein Zug eine Uhrzeit hat **und** kein Foto da ist — sonst bleibt es offen (1.155.0).
  Das leere Kommentarfeld auf `/games/:id/edit` ist dort eine Zeile hoch und wächst mit dem Text. Vorlauf bis zum Brett ≤ 40 % (4.6).
  Blätterknöpfe und Umschalter unter dem Brett (`.board-nav`) sind auf Touch und bis 640 px ≥ 44 px hoch; das Brett zieht am Handy dafür
  182 px von der Bildschirmhöhe ab (d15).
- **Gemeinsam analysieren** (1.079.0, `/analysis/room/:token`): Symbolknopf „Gemeinsam analysieren“
  (`groups`) im Kopf des Analysebretts; Teilen-Dialog mit Umschaltgruppe „Mitmachen | Nur zusehen“, ein Satz
  darunter, QR-Code, Linkfeld + „Kopieren“ (nach dem Anlegen „Raum öffnen“ als Hauptknopf, Kopieren sekundär).
  Darf jemand den Raum bearbeiten, kennt dieses Gerät den Schlüssel aber nicht, steht statt der Wahl unter dem Hinweis der leise Satz „Den
  Link zum Mitmachen kennt nur das Gerät, auf dem du den Raum eröffnet hast.“; Zuschauer sehen ihn nicht (d15). Raumseite
  im Rahmen der Partieseite (8.1) mit den Reitern „Züge | Raum“: Raumleiste zwischen Kopf und Brett, Anmerkungen aller unter dem
  Brett, Engine und Hinweise über den Reitern. Verbindung steht mit Symbol + Text unter dem Titel (nie nur Farbe). Im Reiter „Raum“ die
  Art mitzumachen, Anwesende und das Sichern. Modus-Karte:
  Umschaltgruppe „Frei | Folgen“ + ?, Zeile „Leitung: X“ mit Fahne, „Brett übernehmen“ (`mat-stroked-button`), für
  Leiter/Besitzer der Schalter „Gemeinsames Brett für alle“; im gemeinsamen Brett stattdessen „Gemeinsames Brett“ fett +
  ? und darunter leise „X hat gezogen“. Anwesende als Liste (≥ 44 px je Zeile, Symbol Konto/Gast mit Namen im
  `aria-label`, Pille „Leitung“, Textknopf „Zu X springen“). Gäste geben vor dem Beitritt nur einen Namen ein (Karte oben
  in der Seitenspalte). Zuschauer ziehen seit 1.103.0 nur bei sich (Hinweisleiste, siehe unten).
  **Phase 2 (1.084.0):** jeder Teilnehmer hat eine feste Farbe aus einer eigenen Palette (`ROOM_PALETTE`, acht Töne, die
  weiße Schrift mit ≥ 4,5:1 tragen; wie Brettfarben von der Token-Regel 3.1 ausgenommen, weil sie als Pfeil und Marke
  gleich aussehen müssen). Im Zugbaum stehen die anderen als runde Marke (20 px, am Touch-Gerät 28 px) mit Initiale
  weiß auf der Farbe hinter dem Zug, an der Ausgangsstellung in einer Zeile „Ausgangsstellung“ über der Tabelle; Klick =
  dorthin springen (`aria-label` „Zu X springen“). Dieselbe Marke steht in der Anwesenheitsliste vor dem Namen.
  **E-Ink:** Marke weiß mit 2-px-Rahmen schwarz und schwarzer Initiale — die Initiale (bei gleichem Anfangsbuchstaben
  zwei Buchstaben) unterscheidet, nicht die Farbe. Pfeile/Kreise der anderen in ihrer Farbe auf dem Brett, eigene in der
  eigenen; Engine-Pfeile behalten ihre Farben und Ziffern. Karte „Anmerkungen“ unter dem Zugbaum: Titel + Zug als Pille
  (wie die Anmerkungskarte des Analysebretts), sechs Symbolknöpfe (gewählt = Akzentfläche, `aria-pressed`, Touch 44 px),
  Kommentarliste (Farbpunkt, Name fett, Zeit `short` + „bearbeitet“, Text darunter; Stift/Papierkorb nur für Autor,
  Leitung, Besitz), Eingabezeile + „Kommentieren“ (`mat-stroked-button`), Textknöpfe „Meine Pfeile hier löschen“ / „Alle
  Pfeile hier löschen“, ein Satz zum Zeichnen. Kommentare der Hauptlinie im Raum als eigene Zeile (0,85 rem, kursiv, Zug
  aufrecht fett) unter der Zugzeile statt nur als Sprechblase; am Analysebrett ebenso. Das Kommentarfeld der Anmerkungskarte
  ist eine Zeile, die mit dem Text wächst (höchstens 9em, dann rollt sie); Enter speichert.
  **Phase 3 (1.085.0):** Karte „Engine im Raum“ über der Engine-Karte (`app-room-engine-card`), nur wenn es etwas zu zeigen
  gibt: Leitung/Besitz wählt „Engine für die anderen“ als `mat-button-toggle-group` Frei / Nur Bewertung / Aus (+ ?-Hilfe
  mit dem Satz „Anzeigeregel, kein Schutz gegen Schummeln“); die Leitung hat darunter den Schalter „Meine Engine zeigen“
  (`mat-slide-toggle`, gesperrt ohne eigene Engine, Hinweiszeile darunter). Nicht-Leiter unter Sperre sehen statt
  Engine-Karte, Bewertungsbalken und „Bewertung zeigen“ eine Zeile mit Schloss (`lock`) und Satz; bei „Nur Bewertung“
  bleibt „Bewertung zeigen“. Geteilte Linien: Titel „Engine von X“ + „Tiefe n“ (klein, gedämpft), Zeilen wie die
  Engine-Karte (Nummer statt Farbpunkt, Bewertung in Zustandsfarbe, SAN einzeilig mit „…“), Satz „Gerechnet auf dem Gerät
  der Leitung“; dazu die Pfeile auf dem Brett, wenn die eigene Engine nicht zeichnet. Teilt die Leitung zu einer anderen
  Stellung, sagt das eine Zeile statt einer leeren Karte. „Brett übernehmen“ ist unter Sperre gesperrt (mit Satz), solange
  die Leitung da ist. Einstieg `/analysis/room/new` (Live-Bretter, ClubHub): Titel + Ladekreis „Raum wird angelegt …“,
  bei Fehler Karte mit „Erneut versuchen“ (Hauptknopf) und „Zum Analysebrett“; danach der Raum mit offenem Teilen-Dialog.
  **Züge sichern** (d15): höchstens drei Rahmenknöpfe in einer umbrechenden Reihe („Als Analyse speichern“, „PGN herunterladen“, „In „Meine
  Partien““), „In die Vereins-Datenbank“ liegt im ⋮. Zuschauer sehen in der Modus-Karte einen Satz, der Weg zum Mitmachen steht hinter dem ?.
- **„Gemeinsam analysieren“ an jedem Brett** (1.103.0): EIN Baustein — `app-open-room-button` (Rahmenknopf, Textknopf
  oder Symbolknopf `groups`, Name im Tooltip) bzw. ein `mat-menu-item` „Gemeinsam analysieren“ im ⋮ des Bretts, das
  `RoomLauncherService.open` ruft. Nur angemeldet (Gäste treten per Link bei). Platz: Partieseite Rahmenknopf im Kopf
  (breit) + ⋮; Puzzle-Löser Textknopf in der Statuskarte nach „Analysieren“, NUR nach dem Lösen/Scheitern; Listen
  (Favoriten, Gemerkte Stellungen) Symbolknopf nach „Analysieren“; Blätterleisten Symbolknopf am Ende; E-Book im ⋮ nach
  „Analysieren“; Kalkulation Rahmenknopf neben „Analysieren“ nach dem Bewerten; Live-Brett Symbolknopf im Kartenkopf
  (jetzt auch klein). Klick → Dialog „Name des Raums“: ein Feld (vorbelegt mit dem Vorschlag des Bretts, Zähler „n / 120“),
  ein Satz darunter, „Abbrechen“ + Hauptknopf „Raum eröffnen“; Fehler bleiben im Dialog. Danach Raum + Teilen-Dialog mit
  dem Namen fett über dem Link. Der Name steht im Raum als Überschrift (Besitzer: Stift-Symbolknopf daneben), darunter
  leise „Gemeinsam analysieren · …“.
  **Eigene Züge** (1.103.0): Zuschauer und Folgende ziehen frei; dann oben in der Seitenspalte die Hinweisleiste (5.11,
  `--rh-info` getönt, `visibility_off`) „Nur bei dir …“ mit Rahmenknopf „Zurück zum Leiter“/„Zurück zum gemeinsamen Brett“.
  **Privat ausprobieren** (1.104.0): wer fährt, hat in der Modus-Karte unter den Modus-Schaltern einen `mat-slide-toggle`
  „Privat ausprobieren“ + ? (Kürzel P nur in der Hilfe). An: dieselbe Hinweisleiste „Privat – nur du siehst diese Züge …“
  mit zwei Rahmenknöpfen „Diese Linie teilen“ (`publish`; auf einer gemeinsamen Stellung „Von hier weiterführen“) und
  „Zurück zur geteilten Stellung“ (`undo`; mit privaten Zügen Rückfrage „Verwerfen“). Löschen, Hochstufen und Hauptlinie im
  Zugbaum gehen dann nur auf eigenen Zügen; auf gemeinsamen sagt eine Snackbar, dass man erst zurückgehen muss (Menüeinträge
  bleiben sichtbar), ebenso für Folgende, die sich gelöst haben. Die anderen sehen eine leise Zeile
  „X probiert gerade privat aus …“ in der Modus-Karte und in der Anwesenheitsliste die Pille „privat“ (wie „Leitung“).
  **Meine Analyseräume** (`/analysis/rooms`): Liste wie die Analyse-Verläufe — Mini-Brett links (Link), Name als Link,
  zwei leise `rh-dots`-Zeilen (angelegt · zuletzt aktiv; Teilnehmer · **online** · Züge), rechts Hauptknopf „Öffnen“ +
  ⋮ (Teilen, PGN, Umbenennen, Löschen bzw. „Aus meiner Liste nehmen“), unter 600 px darunter, eingerückt auf die Textspalte (d15). Im Menü unter „Analyse“, im Raumkopf Textknopf
  „Meine Räume“.
- **„Bewertung zeigen“** (1.079.0, `app-eval-peek`, Raum und Analysebrett; am Analysebrett nur, wenn die Engine aus ist oder „Ohne Engine“
  gilt, sonst steht der Wert schon da, d15): `mat-stroked-button` (`balance`) in eigener Zeile
  unter den Zugliste-Knöpfen; während der Suche Ladekreis + „Rechnet …“ (E-Ink: stehender Ring), danach statt des Knopfs
  die Zahl (600, `tabular-nums`) und eine quere Leiste 120 × 10 px (Farben wie die Leiste des Analysebretts, Rahmen
  `--mat-sys-outline`). Keine Linien, kein Bestzug, keine Pfeile; eine andere Stellung blendet sie aus.
- **„Stellung aus Bild“** (Analysebrett, 1.152.0, `features/analysis/board-photo/`): umrandeter Knopf `photo_camera` direkt hinter
  „Stellung aufbauen“, nur angemeldet und nur, wenn der Server es anbietet (ein erreichtes Limit versteckt ihn nicht, der
  Dialog nennt den Grund). Ein Dialog (Bildauswahl 560 px, danach 1080 px, Handy ganzes Fenster; `disableClose` erst mit
  einem Bild, weil die Lesung Geld kostet, 1.245.3) mit drei
  Schritten; je Schritt ein Satz oben, Aktionen in der Knopfleiste. **Ecken:** ganzes Foto mit Rand (auch abgeschnittene Ecken
  sind setzbar), vier Tipps in beliebiger Reihenfolge, runde Lupe in der Gegenecke, solange der Finger liegt; danach Gitter über
  den Feldern, Zoom aufs Brett, a1 mit dickem orangem Ring UND Beschriftung, „Weiß“ neben der 1. Reihe, „Drehen“.
  **Vorschlag** (1.156.0): Nach dem Öffnen sucht die App das Brett selbst (Ladekreis + Satz oben, das Foto bleibt bedienbar; wer
  tippt, bricht die Suche ab) und zeigt dasselbe Gitter samt Zoom; der Satz oben sagt, dass es ein Vorschlag ist. Gelesen wird
  nie von selbst. „Von vorn“ löscht den Vorschlag, ohne neu zu suchen. Unsicher: kein Gitter, sondern **„Das Brett war nicht
  sicher zu erkennen.“** vor dem gewohnten Antipp-Satz.
  **Ergebnis:** Foto | Stellung nebeneinander, unter 720 px untereinander, beide in `app-zoom-pane` (Knöpfe, Mausrad, zwei
  Finger). Zu prüfende Felder auf beiden Seiten gestrichelt umrandet, das gewählte durchgezogen (`square.ps-check`,
  `.ps-selected`; Rahmen statt Fläche, E-Ink schwarz); darüber die Felder als Knöpfe, beim gewählten der Grund, die
  anderen Möglichkeiten als Figurenknöpfe und „Stimmt“. Linien auf dem Foto immer mit dunklem Saum, denn der Grund ist beliebig.
- **Auswahl nach „Teilen → RookHub“** (`/share-image`, 1.153.0): Frage als Titel, Vorschau des Bilds, darunter zwei gleichrangige
  Karten (je Titel, ein Satz, gefüllter Knopf) — keine ist vorausgewählt, denn die App weiß nicht, was auf dem Foto ist. Mehrere
  Bilder: Auswahl per Rahmen UND Radio-Symbol, gilt nur für die Stellung. Gesperrter Weg nennt den Grund unter dem Knopf.
  Ohne Bild (nicht angekommen, abgelaufen, abgelehnt; d13): Titel „Kein Bild übernommen“, Karte mit Symbol und Grund, darunter
  umrandete Knöpfe „Partieformular einlesen“ und „Zum Analysebrett“ (je nur mit Menürecht) und „Zur Startseite“.
- **Anmeldung bei Real Chess Training** (`/connect/rct`): schmale Seite (520 px), Titel, EIN Satz mit dem Kontonamen und dem, was
  übergeben wird, darunter „Weiter“ (gefüllt) und „Abbrechen“ (Text). Ohne Recht, während einer Impersonation oder bei einem
  unvollständigen Link: Karte mit Symbol und Grund, darunter umrandet „Zurück zu Real Chess Training“.
- Analysebrett: der Eröffnungs-Explorer steht im Reiter „Nachschlagen“ und fragt erst, wenn der Reiter offen ist.
- **„Zug raten“ an der Stellung** (1.136.0, `app-guess-position-link`): unter der Kopfzeile des Eröffnungs-Explorers, auch
  zugeklappt, ein `mat-stroked-button` mit `track_changes` (Symbol der Punktepartie) „Zug raten“ → `/guess?fen=…`, daneben
  leise (12 px, on-surface-variant, `.rh-dots`) „N spielbar · N im Bestand“. Geht keine Partie durch die Stellung, steht
  statt des Knopfs ein leiser Satz mit demselben Symbol (kein gesperrter Knopf); in der Grundstellung nichts.
- **„Zug raten“ auf der Partieseite des Explorers** (1.137.0, `/explorer/game/masters|lichess/:id`): dieselbe Partieansicht wie überall (8.1),
  im Kopf EINE Aktion je Stand statt „Partie analysieren“ — gerechnet: `mat-flat-button` primary „Zug raten“ (`track_changes`) → `/guess/<id>`;
  angefordert: `mat-stroked-button` mit `hourglass_top` zur Liste; nicht gerechnet: `mat-stroked-button` „Zum Raten anfordern“; abgemeldet:
  „Zum Anfordern anmelden“. Der leise Satz, was danach passiert, steht im Reiter „Auswertung“; das Lichess-Original im ⋮. Explorer-Partien am
  Analysebrett öffnen diese Seite; das Lichess-Symbol (`open_in_new`, 14 px) steht daneben.
- **„Auch auf Lichess suchen“** (1.137.0, `/guess`, nur angemeldet): `mat-slide-toggle` unter der Filterzeile, Vorgabe aus, im niedrigen Fenster erst mit Suchtext sichtbar (d13);
  eingeschaltet zuerst der leise Hinweis, was Lichess kann (nur Kontonamen), mit Link zur Meisterpartien-Suche, darunter
  die Treffer als einfache Linkliste — getrennt von der eigenen Liste.
- **FEN im Stellungsfilter** (1.136.0, Dialog „Nach Stellung filtern“): Symbolknopf `input` in der Knopfzeile unter dem
  Brett klappt über dem Brett eine Zeile auf — Outline-Feld „FEN“ (Monospace) + `mat-stroked-button` „Übernehmen“;
  ungültig = Satz in `--rh-error` unter dem Feld (`role="alert"`), kein Snackbar. Mit FEN zeigt die Zugzeile „Stellung aus
  FEN“, ein zweiter Symbolknopf `restart_alt` führt zur Grundstellung zurück. Nur das FEN-Feld steht in Monospace, die Zugzeile in der
  Dialogschrift; unter 600 px steht sie in voller Breite unter den Knöpfen statt daneben (d15). Das Brett ist bespielbar: ein
  Zug per Ziehen oder Antippen wirkt wie ein Klick in der Zugliste, auch wenn er dort nicht steht (1.247.0).
- **Analysebrett** (`/analysis`): derselbe Rahmen wie die Partieseite (8.1, `shared/board-view/`), Reiter „Züge | Stellung | Nachschlagen“
  (Nachschlagen nur mit Konto). „Stellung“ hält FEN, PGN, Brett-Editor, Foto, Partie-Aktionen und „Zurücksetzen“. Im Kopf nur Symbole
  (Raum, Präsentieren, Ansicht, Verlauf), am Handy im ⋮. Engine, Bewertungen und zweites Brett schaltet die Knopfreihe unter dem
  Brett; ohne Bewertungen trägt die Adresse `?blind=1`. Über den Reitern stehen Engine, Tablebase, Fortschritt der Linien und das
  Sparring; kommt die Partie aus LeagueHub, auch das Übernehmen. Eigenes Einstellungsbündel „freie Stellungen“. Partien (`?game=`)
  öffnen die Partieseite. Partietitel und Unterzeile brechen auf höchstens zwei Zeilen um (nie einzeilig mit „…“, am Touch fehlt
  der Tooltip; d13-rk-analyse-partietitel-gekappt).
- **Vorzug im Trainingsmodus** (1.059.0, `PuzzleBoardComponent`, Viz-Brett mit `premovable`): ein Zug, der während der
  Gegnerantwort angetippt/gezogen wird, tönt Start- und Zielfeld flächig in `--rh-info` (Deckkraft 0,45, wie chessgrounds
  Premove-Feld) und wird gespielt, sobald der Löser am Zug ist; Antippen, Rechtsklick oder Escape heben ihn auf.
- **Weiterziehen per Klick** (`PuzzleBoardComponent` mit `premoveChain`, nur Löser-Bretter: Puzzles, Endless, Buch-Puzzles,
  E-Book-Lösen): nach einem per Klick eingegebenen Zug bleibt die Figur in der Vorzug-Phase ausgewählt (gewohnte Auswahl:
  chessground-Feld bzw. grüner Viz-Ring, Vorzug-Ziele wie beim Premove); ein erreichbares Feld wird ihr Vorzug, eine eigene
  Figur wird stattdessen ausgewählt, sonst wie ohne Auswahl. Ist man wieder am Zug, ist die Auswahl weg. Ziehen/Tastatur
  unverändert; Analysebrett und Repertoire-Trainer ohne `premoveChain`.
  Ein Tipp auf die gehaltene Figur selbst wählt sie (statt sie abzuwählen) — gewohntes Figur → Ziel geht also auch hier
  (1.075.0).
- **Ein-Klick mit der aktuellen Figur** (1.076.0, `PuzzleBoardComponent` mit `premoveChain`): die zuletzt gezogene eigene
  Figur trägt, solange der Löser am Zug ist, einen dünnen Rahmen in `--rh-info` (max(0,35 vmin, 2 px), Deckkraft 0,7,
  eckig — bewusst leiser als die grüne runde Viz-Auswahl). Ein Tipp auf ein Feld, das sie legal erreicht, zieht sie;
  eigene Figur angetippt = normale Auswahl (Vorrang), bewusst gewählte andere Figur = normales Ziehen, geschlagene Figur
  = kein Rahmen. Ziehen per Drag unverändert. Keine Einstellung.
- **Vorzug schon beim Eröffnungszug** (1.075.0, Puzzles, Endless, Buch-Puzzles): auch während der Gegner den ersten Zug
  der Aufgabe spielt (`SETUP`), nimmt das Löser-Brett Vorzüge an (`boardPremovable`/`boardLocked` aus `SolverBoardBase`);
  gespielt wird er, sobald der Löser am Zug ist, ein dann illegaler Vorzug fällt wortlos weg.
- Stellung markieren: `app-mark-position-button` („+“, markiert grün gefüllt, `aria-pressed`): gezeichneter 20-px-Kreis im 24-px-Kasten (Balken
  10 × 2 px, Rahmen 2 px), so groß wie die Material-Symbole daneben, immer mit Deckkraft 1. (d16)
- **Kandidatenpfeile** (Analysebrett, „Züge vergleichen“, Dialog eines Analyseauftrags): Mehrere Pfeile tragen den Rang als Ziffer (`label`,
  dieselbe Zahl wie in der Liste; ohne fertige Rangfolge keine) und sind gleich breit (`lineWidth: 10`, auch `paleBlue`). Die Farbe allein
  unterscheidet auf E-Ink nichts. (d15)
- **Pfeile mit Zahl, Kreis, Feldwahl** (`app-chess-board`, Seite „Pläne“): ein Pfeil des Aufrufers kann einen kurzen Text
  an der Spitze tragen (`label`, eine Zahl: wie oft), gleiches Start- und Zielfeld zeichnet einen Kreis ums Feld, und auch
  ein reines Anzeige-Brett meldet das angetippte Feld (`squareSelect`), damit man darauf eine Figur wählen kann. Die Wahl
  gibt es immer auch ohne Brett (Chip-Liste), weil ein Feld kein Tastaturziel ist.
- Analysebrett: Die Bewertungsleiste steht im Rand der Karte links vom Brett und kostet keine Brettbreite, am Handy neben dem Brett; mit 1-px-Rahmen
  `--mat-sys-outline` (Weißanteil sonst im hellen Design unsichtbar). Ohne Bewertung (Engine aus oder noch kein Wert, keine
  Tablebase, kein Partie-Ende) ist sie ein leerer, gestrichelter Rahmen in gleicher Größe wie an den Live-Brettern (8.2), Tooltip
  und Name „Keine Bewertung“ — nie halb gefüllt mit „0.00“; „Ohne Engine“ blendet sie ganz aus. Im Analyseraum ebenso, solange die Engine keine Zeile liefert oder ausgefallen ist. (d15) Pfeile (autoShapes) erst auf ein gemessenes Brett
  (Breite > 0), sonst NaN-Koordinaten (a1-rk-analyse-tablet-brett, a1-rk-evalbar-hell, a1-rk-svg-nan-pfeile).
- **Knopfleiste unter dem Brett nie breiter als das Brett** (`max-width: 100%`, ◀ ▶ schrumpfen bis 44 px, Abstände
  wachsen mit dem Brett); am Handy (≤ 480 px) Nebenknöpfe 36 px, damit ◀ ▶ je ≥ 56 px bleiben (Partieseite,
  a1-rk-brettleiste-plus; die 36 px auch im Analysebrett). Die Blätterknöpfe von `lh-game-replay` rasten mit dem Brett ein
  (`max-width: round(down, 100%, 8px)`) und sitzen mittig wie es; Browser ohne `round()` (Chromium unter 125, Boox) behalten bis zu 7 px Überstand (d15).
- **Linienansicht (Repertoire, Kurs, geteilte Linie): das Kommentarfeld unter dem Brett wächst mit dem Text** bis zum Fensterende und rollt dann in sich; am Handy
  steht es unter den Zeichen-Knöpfen. Beim Schreiben verrutscht so kein Knopf unter dem Zeiger.
- **Eigene Partie (`/games/:id`): zwei Spalten** (statt Brett | Zugliste | Auswertung). Links Brett, eine Knopfreihe und die Kommentarzeile, zusammen ohne
  Scrollen sichtbar. Knopfreihe: ⏮ ◀ ▶ ⏭ | „Zurück zur Partie“, Live-Engine (`memory`), Bewertungen (`visibility`/`visibility_off`), zweites Brett, „+“, ⋮;
  unter 447 px Brettbreite zwei Reihen. Kommentarzeile: die sechs Zugzeichen, „mehr“ für die Einschätzungen, daneben das Feld mit dem Zug im Platzhalter
  („Kommentar zu 3…Sf6“; Enter = neue Zeile, gesichert beim Verlassen); in einer eigenen Variante dazu Hochstufen und Löschen. Rechts, so hoch wie die linke
  Spalte: eingeschaltet die Live-Leiste (Bewertung und Tiefe im Kopf, je Linie eine Zeile, auf die beste einklappbar); die Reiter „Züge | Auswertung |
  Nachschlagen“; der gewählte Inhalt, der in sich scrollt. Kopf der Zugliste: „Züge · Eigene Analyse“, Speicherstand, „In Analyse öffnen“.
  Reiter: immer rechts, `role="tab"`, Symbol + Name, am Handy und in schmaler Spalte (≤ 380 px) Name unter dem Symbol, gewählt fett in `--rh-accent` mit Grund und Unterstrich; anfangs
  „Züge“, der letzte wird je Gerät gemerkt. Die Zugliste bekommt den Platz neben dem Brett bis 760 px. Handy: Brett → Knöpfe → Reiter → Kommentarzeile (Teil von „Züge“) → Zugliste;
  „Partie analysieren“ steht dort im Reiter „Auswertung“.
  Der Aufbau gilt für jede Partie: eigene, geteilte, Vereins-, Meister- und Lichess-Partie. Bewertungen sind von Anfang an da (außer mit der
  Profilvorgabe „Ohne Engine“), eigene Partien öffnen danach wie zuletzt an diesem Gerät; ohne Konto bleiben eigene Züge vorläufig und die Ansicht am Gerät.
- **Wo bin ich:** über dem Brett steht der Zug („3…Sf6“). Steht das Brett in einer Variante, ist ihr Zug kräftig markiert und der Partiezug am Abzweig nur blass.
- **Zweites Brett** (`shared/board-view/second-board`): neben dem ersten, gleich groß. „Variante“: links die Partie am Abzweig, rechts die Variante; wer links
  zieht, beginnt eine neue. „Festgehalten“: rechts bleibt die mit der Nadel gemerkte Stellung stehen. Über jedem Brett steht, was es zeigt. Bis 1150 px stehen
  die Züge unter den Brettern, am Handy sind beide Bretter halb so breit.
- **Brettgröße ziehen** (`board-grip`): Griff zwischen Brett und Zügen, nur Maus und Tastatur (←/→), Doppelklick = Vorgabe. Mit einem und mit zwei Brettern getrennt gemerkt.
- **Analyseraum** (`features/analysis/room/`): Leiste über dem Brett wie bei der Präsentation: „Raum offen · n Personen“, die Regeln als Text, Symbole für Link und
  Regeln, „Raum beenden“ nur für den Besitzer. Regeln stehen in EINEM Formular (`app-room-rules-form`) beim Eröffnen und im Raum; keine zweite Stelle für Modus oder
  Engine-Stufe. Im Raum neue Züge tragen einen Punkt. Beenden zeigt das Neue mit Häkchen, alles vorausgewählt.
- **Präsentation** (`shared/present/`, `features/present/`): `present_to_all` im Kopf der Partie (am Handy im ⋮), sonst „Präsentieren“ im ☰-Menü, Taste `d`. Solange sie läuft,
  steht über jeder Seite eine Leiste: kleines Brett mit dem Bild des Publikums (nicht am Handy), Stand in Worten, Symbolschalter „Publikum sieht“, Einfrieren (`i`), „Präsentation beenden“. Farbkante links in
  Akzentfarbe, eingefroren in `--rh-warn`. An einer Aufgabe kommen „Lösung zeigen“ (Hauptknopf) und der Schalter „Aufgaben werten“ dazu.
  „Bewertung und Engine-Pfeile“ (`leaderboard`) und „Engine-Linien“ (`memory`) sind zwei Schalter: wer nur die Zahl zeigen will, kann das weiter.
  Die Seite fürs Publikum (`/present`) ist immer schwarz, ohne Kopf- und Fußzeile und ohne Bedienung außer Vollbild; Schrift in Anteilen der Fensterhöhe, damit sie aus der letzten Reihe lesbar ist.
- **„Ansicht anpassen“** (`tune` im Kopf, am Handy im ⋮): Bewertungen, zweites Brett und Reiter beim Öffnen, je Bereich und Gerät (PC/Handy) am Konto. Abweichungen
  tragen „Geändert“, „Auf Vorgabe zurücksetzen“ steht im Fuß. Die Knöpfe unter dem Brett gelten nur für die offene Partie.
- **Symbole statt Text an der Partie:** Nebenaktionen und Schalter als Symbolknopf mit `appIconLabel`, Zustand über `aria-pressed` und Akzentgrund,
  44 px; Text behält nur die Hauptaktion „Partie analysieren“. „Zurück zur Partie“ steht immer in der Knopfleiste und ist in der Partie gesperrt, damit nichts springt.
- **Speicherstand** (`cloud_sync`/`cloud_done`): Symbol mit Text („Gespeichert“) im Kopf der Zugliste; gescheitert ein Knopf
  „Nicht gespeichert – erneut versuchen“ in `--rh-error`.
  Am Seitenbrett der Zusammenfassung stehen alle Knöpfe auf einer Mittellinie (◀ ▶ 44 px, Nebenknöpfe bis 480 px 36 px); von 320 bis 359 px
  Breite ohne Abstand, und die Leiste darf 8 px ins Polster der Karte, damit auch sieben Knöpfe einzeilig bleiben (d16).
- **Partie-Zusammenfassung:** ab 900 px zweispaltig, Text | klebendes Brett mit ⏮ ◀ ▶ ⏭, Engine-Knopf (`memory`, an = Akzentfarbe, drei Linien darunter), „+“ (Stellung markieren, als letzter Knopf der Zeile wie auf der Partieseite; ≤ 480 px Nebenknöpfe ⏮ ⏭ Engine „+“ 36 px, die Zeile bleibt bis 320 px Seitenbreite so breit wie das Brett) und Zugliste (Spalte `clamp(320px, 40vw, 520px)`, Seite `--page-max-width`, Text ≤ 75ch, nie höher als das Fenster: Brett gibt nach, Zugliste scrollt); darunter steht das Brett unter dem Text, ein Zug-Klick öffnet es aber als Blatt über dem Text (DESIGN 5.6, Griff + Titel + X, Engine an, Zugliste darunter) statt zu scrollen. „Die Partie“ hinter dem Abschnitt „Zusammenfassung“: `h2` + Zugfolge als Fließtext, Zugpaare brechen nicht in sich um (`inline-block`, `nowrap`), Nummer in on-surface-variant, Züge als Textknöpfe wie `.mv`, der Zug am Brett mit Akzentfläche, Ergebnis fett am Ende — diese Zugliste nur noch bei Texten OHNE eigenen Abschnitt „Die Partie“. **Verschmolzener Text** (ab 0.963.0, neue Zusammenfassungen): „Die Partie“ ist ein Fließtext in Absätzen nach Partiephasen (Zeilenhöhe 1,75), der Abschnitt „Zusammenfassung“ entfällt; Partiezüge als Textknöpfe in Textfarbe, fett (700), ohne Unterstreichung, kein Umbruch im Zug; Untervarianten in runden Klammern kleiner (0,9 em), kursiv, in on-surface-variant, ihre Züge aufrecht und dünner (500); Zugzeichen färben den ganzen Zug: `!`/`!!` `--rh-success`, `?`/`??`/`?!` `--rh-error` (die Bedeutung trägt das Zeichen, E-Ink: Textfarbe); Hover Akzentfläche 16 %, der Partiezug am Brett Akzentfläche mit on-primary (E-Ink: Rahmen); Ergebnis fett hinter dem letzten Partiezug. **Empfohlene Übungen** (0.960.0) als letzter Abschnitt: `h2`, ein Satz Einleitung, je Stelle `h3` (Zugnummer als Textknopf wie `.mv` + Grund), Karten im Raster `auto-fill` ≥ 140 px (umrandet, Radius 8, Brett ohne eigene Bedienung, darunter Übereinstimmung + „Lichess · Wertung“ in on-surface-variant, Häkchen/Kreuz in Erfolg/Fehler); höchstens drei Stellen offen, Rest hinter umrandetem Knopf „Weitere Stellen (N)“; Lösen ab 900 px in einem umrandeten Kasten über den Karten, darunter als Blatt (5.6); ohne Stellen kein Abschnitt und kein Leersatz. **Buchbeispiele** (0.962.0) stehen vorn in derselben Kartenreihe (gleiche Karte, Brett = Diagrammstellung ohne Zugmarke): unter der Übereinstimmung eine Quellzeile in on-surface-variant, 0,75 rem — Symbol `menu_book`, Titel kursiv, „· Autor · Kapitel“ (ohne Kapitel „S. N“ bzw. „Abschnitt N“ im EPUB), als Link in den Leser an das Diagramm, umbricht statt abzuschneiden; ohne bestätigte Buchlösung ist die ganze Karte ein Link in den Leser mit „Beispiel im Buch“ statt der Wertung (kein Löser). **Bewertung an jedem Brett** (1.055.0): Seitenbrett/Blatt, Bretter im Fließtext und Diagramme tragen rechts eine senkrechte Bewertungsleiste (12 px, im Fließtext 8 px; Farben wie die Leiste des Analysebretts: Weiß- und Schwarzanteil als Figurenfarben, Rahmen `--mat-sys-outline`; aus Schwarz-Sicht wächst Weiß von oben; beginnt unter der Vollbild-Knopfzeile auf Höhe der Brettkante) und darunter mittig unter dem Brett die Zahl aus Weiß-Sicht (600, `tabular-nums`, 0,875 rem, Form wie `formatEval`: „+1.25“, „#3“, Matt/Patt auf dem Brett „1-0“/„0-1“/„½-½“). Das Brett gibt die Leistenbreite ab, nie die Seite. Ohne Bewertung (Nebenlinie, nicht gerechnet) weder Leiste noch Zahl; blätternde Bretter halten den Platz unsichtbar frei, damit das Brett nicht springt.
- **Zusammenfassung → Bretter im Fließtext** (1.045.0): unter 900 px (das Seitenbrett steht dort erst hinter dem Text) steht
  hinter jedem Absatz mit mindestens einem Partiezug (auch im verschmolzenen „Die Partie“) ein kleines Brett, höchstens 280 px
  breit, mittig, ohne Rahmen und ohne Vollbild-Knopf; darunter eine Zeile ◀ · Zug · ▶ · `cached` („Brett drehen“) · `open_in_full`
  („Am Brett zeigen“, öffnet das Blatt an dieser Stellung und in der gedrehten Ansicht); ◀ ▶ mit 48 px Trefferfläche, die beiden Nebenknöpfe 36 px. Der Zug steht fett mit Nummer („25…Kd7“), in einer Variante darüber als eigene kleine Zeile leise
  kursiv „Variante“ (0,75 rem, die Leiste bleibt gleich hoch), bei Halbzug 0 „Ausgangsstellung“. **Brett und Text passen zusammen** (1.138.1): Anker ist der erste Partiezug
  mit Zugzeichen, sonst der letzte Partiezug des Absatzes; das Brett steht hinter der Besprechung des Ankers (letzte
  Satzgrenze bzw. Variantenklammer vor dem nächsten Partiezug, sonst die nächste Satzgrenze, sonst Absatzende) — der Absatz
  wird dort in zwei `p` geteilt — und zeigt IMMER den letzten Partiezug davor (vorher: Brett 5.b3 hinter einem Absatz, der bei
  7…De7 endete). ◀ ▶ blättern durch die ganze Partie. Ein Zug-Klick in diesem Absatz (beide Hälften) stellt sein Brett
  um (kein Blatt), sonst öffnet er wie bisher das Blatt. Kein Brett direkt vor einem Diagramm, keins direkt hinter
  einem Diagramm derselben Stellung und keins zweimal hintereinander mit derselben Stellung; Absätze nur mit Varianten, Listen,
  Tabellen und Überschriften bekommen keins. Ab 900 px unverändert.
- **Zusammenfassung → roter Faden** (1.021.0): der Absatz mit dem roten Faden steht ganz oben im Text, direkt unter dessen Titel
  (`# Weiß – Schwarz`; ohne Titel als Erstes), und an seiner alten Stelle am Ende von „Die Partie“ nicht mehr. Abgesetzt als
  Kernsatz (`aside.red-thread`): Akzentleiste links 4 px `--rh-accent`, Fläche `--rh-accent` 10 % getönt, Radius rechts 8 px,
  Polster 10/16 px (≤ 600 px 8/12), Schrift 1,05 rem, Zeilenhöhe 1,6, höchstens 75ch. Keine eigene Überschrift und kein Symbol —
  der Text beginnt selbst mit „Der rote Faden …“; die Bedeutung trägt Lage und Leiste, nicht die Farbe (E-Ink: dunkle Akzentleiste `#17386b` auf kaum getönter Fläche). Fett im
  Absatz bleibt fett. Ohne roten Faden keine Box, kein Platzhalter.
- **Zusammenfassung → Sprachzeile** (1.150.0): steht der Text in einer anderen Sprache als der gewünschten (Profil „Sprache der
  Partie-Zusammenfassung“, sonst Oberfläche), unter dem Kopf (nach dem Hinweis „veraltet“) eine leise Zeile: Symbol `translate`
  18 px, Text in on-surface-variant 0,875 rem („Diese Zusammenfassung ist auf Deutsch – die Fassung auf Englisch gibt es noch
  nicht.“), rechts daneben bzw. darunter umbrechend der umrandete Knopf „Auf Englisch anfordern“ (`mat-stroked-button`, kein
  Hauptknopf — der Text ist ja lesbar). Unterwegs statt des Knopfs „wird geschrieben …“ mit Uhr (`tabular-nums`); gescheitert:
  Satz + Knopf wieder da; Kontingent aus: der Satz „Tageskontingent verbraucht“. Sprachnamen über `Intl.DisplayNames` in der
  Oberflächensprache. Gleiche Sprache oder ohne Text: keine Zeile. Über Teilen-Links nur der Hinweis, nie ein Knopf.
- **Profil → Sprache der Partie-Zusammenfassung** (1.150.0): eigener Abschnitt nach „Partie analysieren“ — `h4` in Akzentfarbe,
  Auswahlfeld (outline, ≤ 320 px) mit „Wie Oberflächensprache“ zuerst, dann die 25 Sprachen in Eigenbezeichnung (wie das
  Sprachmenü), darunter ein Hinweissatz (13 px, on-surface-variant). Speichert sofort, ohne Knopf.
- **Zusammenfassung → ⋮ im Kopf** (0.984.0): hinter „Zur Partie“ und „Neu schreiben“ ein ⋮ (5.5) mit „Zur Partie“ (`sports_esports`),
  „Link teilen“ (`share`), bei eigenen Partien „Anonym teilen“ (`visibility_off`) und zuletzt „Teilen-Link widerrufen“ (`link_off`).
  Nur angemeldet auf der eigenen Seite bzw. der Vereinspartie und nur mit fertigem Text; über einen Link geöffnet gibt es kein ⋮.
  Unter 600 px steht das ⋮ oben rechts neben den Namen (die Knöpfe bekommen die Zeile darunter — bei 320 px rutschte es sonst
  allein unter „Neu schreiben“), und der Kopfknopf „Zur Partie“ entfällt, sobald es das ⋮ gibt (Eintrag im Menü, dazu der
  Zurück-Pfeil). Teilen am Handy über das Teilen-Blatt, sonst Zwischenablage mit Snackbar. Anonymer Link
  (`/ga/:token/summary`): Kopf „Weiß – Schwarz“ ohne Zurück-Pfeil und ohne Wege zur Partie.
- **Zusammenfassung → Links und Seite „Meisterpartie“** (0.980.0): ein Link im Text steht in Akzentfarbe, durchgezogen
  unterstrichen (klickbare Züge gepunktet), fett/kursiv nur als Ganzes; Meisterpartie des Explorers im selben Tab,
  lichess.org in neuem Tab. Die Seite „Meisterpartie“ ist einspaltig (≤ 720 px): Kopfkarte mit Spielern (Elo in
  on-surface-variant), Ergebnis und der Zeile „Meisterpartie · Turnier · Ort · Jahr“, darunter dasselbe Brett wie neben der
  Zusammenfassung (Leiste, Engine, „+“, Zugliste). Unbekannte Partie: Leerzustand (5.10) mit `link_off` und Weg zur
  Startseite; Explorer nicht erreichbar: Ladefehler mit „Erneut versuchen“.
- **Zusammenfassung → „Taktiken trainieren“** (0.968.0, für sich seit 0.973.0): am Ende des Texts, vor dem Modellvermerk, ein
  `mat-stroked-button` mit Symbol `school` und darunter eine leise Zeile, was der Klick tut (Kapitel im Kurs „Persönliche Taktiken“,
  öffnet den Kurs-Löser) — Sekundärknopf, weil die Seite ihre Hauptaktion schon hat; während des Anlegens gesperrt. Die Übersicht
  „Empfohlene Übungen“ darüber (Stellen, Karten mit Brett, Löser) gibt es nicht mehr; der Block ist ein einzelner Aktionsblock ohne
  eigene Überschrift, vom Text abgesetzt durch eine Trennlinie (`--mat-sys-outline-variant`, 1 px) mit 24 px Abstand darüber und 16 px
  darunter, höchstens so breit wie die Textspalte (75ch). Nur angemeldet und mit Zugang zu den Kursen; ohne Anmeldung (Teilen-Links)
  fehlt er ganz, wie die übrigen Konto-Aktionen der Seite. Ohne lösbare Aufgabe kein Knopf.
- **FEN nie roh anzeigen:** Mini-Brett + „Weiß am Zug · Zug 5“ + Kopierknopf (r2-rg-recon-fen).
- **Kurs-Löser, Seitenspalte (2026-10-20, Nutzerwunsch):** Reihenfolge Kontext-Karte (Titel, Sprachwahl + ⓘ) →
  Kommentar → Status-Card (Uhr; „Eval“, „Überspringen“, „Aufgeben“) → Aktionszeile (Teilen + ⋮). Der Kurs-Fortschritt
  (ganzes Buch + Kapitel) liegt hinter einem ⓘ neben der Sprachwahl (zu beim Öffnen); „Überspringen“ steht neben
  „Aufgeben“; die Spielweise wechselt man nur im ⋮ (der Wochenpost behält seinen Knopf). Lange Kommentare sind auf
  ~5 Zeilen gekürzt und scrollen dort (ganzer Text zusätzlich im Dialog), damit die Bedienung über der Falz bleibt
  und die Züge der unteren Zeilen anklickbar sind (0.881.2). Solange unten noch Text kommt, zeigt der Kasten (ein- und
  zweispaltig) den Weiterscroll-Schatten wie `rh-scroll-hint`; er verschwindet am Textende, kein Verlauf über dem Text (d13).
  **Zweispaltig (ab 900 px, 2026-12-01):** die Seitenspalte darf so hoch werden wie die Brett-Spalte — der Kommentar
  wächst in den freien Platz (ganz sichtbar), Kontext- und Status-Karte behalten ihre Höhe; erst wenn er dann nicht
  hineinpasst, scrollt er im Kasten und „Im Fenster lesen“ erscheint (`BookCommentFit`, mindestens ~5 Zeilen, dann
  darf die Spalte höher werden). Die feste ~5-Zeilen-Kürzung gilt nur einspaltig. **Einspaltig (< 900 px, 1.075.1):**
  Kommentar direkt unter dem Brett (unter der Am-Zug-Leiste), vor der Kontext-Karte. Nach dem Ergebnis
  (gelöst, Rest nach dem „✔“, nicht gelöst, aufgegeben) folgt dort mittig „Nächstes Puzzle“ (Touch ≥ 44 px), mit oder
  ohne Kommentar — die Status-Karte zeigt ihn dann nicht, ihre übrigen Knöpfe bleiben (1.150.1, 1.150.2).
- **„Warum diese Aufgabe:“** (1.001.0, persönliche Taktik-Kurse): `app-line-why` als leise Zeile in der Textspalte der Kontext-Karte
  unter Titel/Kapitel/„Zur Partie“ (0,85 rem, on-surface-variant, nur das Etikett halbfett, umbricht statt abzuschneiden), in
  „Linien durchsehen“ über dem Kommentar in Kommentarbreite. Ohne Vermerk keine Zeile, kein Platzhalter. Kein Kasten, kein Symbol —
  Begründung, nicht Bedienung.
- **Puzzle-Löser** (alle drei Modi): zweispaltig erst ab 900 px; 769–899 px einspaltig, Brett mittig bis Fensterhöhe
  (`min(100%, 100vh - 180px)`), Seitenkarten volle Breite darunter. In der Seitenspalte zuerst die Bedienung
  (Kontext-Card mit Fortschritt/„Überspringen“, Status-Card, Aktionsleiste), der ungekürzte Kurs-Kommentar als eigener
  Block danach. Teilen + ⋮ der Aktionsleiste sind eine Einheit (`.pab-actions`); wird die Leiste schmal (Container
  `pab` < 500 px, d16), zeigt „An Freund schicken“ nur sein Symbol, damit Teilen + ⋮ in der Zeile bleiben (b1).
  Kennzahlen nach Inhaltsbreite in einer Zeile (`flex-wrap`, Beschriftung ungekürzt), erst eine Karte < 330 px bekommt
  drei Spalten (3 + 2) (b1); leise Knöpfe („Überspringen“, „Tipps melden“) über `--mat-sys-on-surface-variant`, Rahmen
  `--mat-sys-outline`, nie über Deckkraft (a1, b1). Aufgedeckte Tipp-Texte stehen ab 900 px in der Seitenspalte unter
  der Status-Karte, darunter unter dem Brett (b1).
  **Aktionszeile der Status-Karte:** Kein Knopf steht allein in einer Zeile: vier Knöpfe in einer Zeile oder 2 + 2, fünf (mit „Überspringen“)
  ab 480 px Kartenbreite 3 + 2. Es zählt die Breite der Karte (`.ytp-center`, Containerabfrage), nicht die des Fensters. Unter 640 px trägt der
  Bewertungsknopf den Kurztext „Bewertung an“/„Bewertung aus“, sein Name für Vorleser bleibt die Langform; im Endlos-Modus
  gilt der Kurztext auf jeder Breite, auch für Vorleser und in der Hilfe (d16).
  **„Auch gut“:** Mattangaben im Satz zählen ab der Stellung vor dem eigenen Zug, der Zug selbst zählt mit; setzt er matt, heißt es „Matt in 1“ (d16).
  „Nächstes Puzzle“ nach Lösen/Aufgeben steht nur in der Status-Card (Buch-Löser einspaltig: stattdessen
  hinter dem Kommentar, s. o.), die Kontext-Card behält nur Tages-/Buch-Navigation;
  Abzeichen und „Themen anzeigen“ (d16) stehen in der Textspalte neben dem Zurück-Pfeil (b1).
- **Rest der Buchlinie nach dem „✔“** (1.113.0, Buch-Löser): die Status-Karte zeigt statt der Lösen-Knöpfe `check_circle`
  + „Gelöst“, die stehende Lösezeit, EINEN leisen Satz („Schon gewertet …“) und zwei Textknöpfe: „Rest zeigen“
  (`visibility`, spielt die Züge vor wie „Aufgeben“, 1.123.0) und „Nächstes Puzzle“ (`skip_next`) — kein gefüllter Knopf, die Hauptsache ist das Brett. Die Karte bleibt
  gleich, egal wer am Zug ist. „Gelöst“ steht einspaltig (< 900 px) zusätzlich vorn in der Zeile unter dem Brett; im
  Brett-Vollbild im Balken, dort nur das Symbol `skip_next` „Rest überspringen“ (neben dem Tipp). Das Brett ist im Rest immer normal (keine
  Visualisierung, kein Auge, keine Zugliste).
- **„Ab hier gelöst“** (1.114.0, nur Woodpecker): EINE leise Zeile unter der Status-Karte, erst nach der Wertung in der
  Durchsicht: „Gelöst ab: **4.Dxf6** (Standard des Buchs)“ + Textknopf „Ab hier gelöst“ bzw. am letzten eigenen Zug „Ganze
  Linie“ (nur, wenn die gezeigte Stelle etwas ändert) + „Auf Buch-Standard zurücksetzen“ (nur bei eigener Angabe).
- **Linien durchsehen** wie der Löser: zweispaltig erst ab 900 px; darunter Brett mittig bis Fensterhöhe
  (`min(100%, max(320px, 100vh - 300px))`), die Linienliste läuft mit der Seite, Kapitelköpfe kleben oben (b1).
- **Lernkarte (Flashcards):** die verdeckte Seite ist zusätzlich `visibility: hidden` (Wechsel nach halber Drehzeit) —
  WebKit malte sonst die gespiegelte Rückseite über das Brett; Vollbild-Knopfzeile so breit wie die Karte (b1).
- **Lösezeit** in der Status-Karte mit Uhr-Symbol `timer` und Namen „Lösezeit“ (Tooltip, `role="timer"` + `aria-label`),
  nie als nackte Zahl; „Tipps melden“ trägt den Daumen (`thumb_down_off_alt`/`thumb_down`), die Flagge gehört
  „Aufgeben“ (alle drei Modi, d3). Endlos: Rating, Level und Leben nur in den Quick-Stats, die Statistik-Karte zeigt
  „Gelöst“ und „Sitzung“ (d3); die Stufe steht einmal als „Stufe n (min–max)“, ab 1 gezählt, mit Treppen-Symbol in den Quick-Stats
  (nicht noch in der Aktionszeile, kein Fähnchen), der Tiefen-Regler trägt die sichtbare Beschriftung „Rechentiefe des Computers“
  (d4). Endlos am Handy mit demselben 1-rem-Seitenrand wie Standard/Buch.
- **„Uhr auf 0 setzen“** (1.129.0): neben JEDER sichtbaren hochzählenden Löse-Uhr derselbe Baustein
  `app-clock-reset-button` (`autorenew`, 44 px, ohne eigene Zeilenhöhe; die Uhr bleibt mittig), ein Klick ohne Rückfrage, der
  Fokus bleibt beim Löser. Nur solange die Zeit noch gewertet wird (`canResetClock`). NIE bei Countdown (Endlos auf Zeit),
  Tagespuzzle, Freundes-Challenge und im Zyklus einer Woodpecker-Herausforderung. Kalkulation: „Laufende Zeit dieser
  Stellung verwerfen“ (Ergebniskarte und Vollbild-Uhr), weil schon gebuchte Zeit bleibt.
- **Endlos auf Zeit** (1.049.0, Nutzerwunsch 29.11.: Puzzle-Sprint gegen die Uhr): im Start-Bildschirm direkt unter dem
  Startknopf ein umrandeter Block (Rahmen 12 px Radius, eingeschaltet in `--mat-sys-primary`) mit Schalter „Auf Zeit
  (Zeitrennen)“; an: `mat-button-toggle-group` „3 min“ / „5 min“ / „Eigene Zeit“ (≥ 44 px, bricht um), bei „Eigene Zeit“
  ein Zahlenfeld „Minuten“ 1–30, darunter EIN Satz mit den Regeln (Schritt je Puzzle, drei Fehler oder Zeit um) und —
  falls vorhanden — der Bestwert zur gewählten Zeit mit Pokal. Das Feld „Start-Rating“ zeigt dann die Start-Elo auf Zeit
  (eigener Wert), die Feineinstellungen statt Schwellen die lineare Vorschau (Puzzle 1/10/20/30). Im Lauf steht die
  Restzeit als ERSTE Pille der Quick-Stats: 1,2 rem fett, `tabular-nums`, Rahmen, `role="timer"`, ab 30 s in
  `--rh-error` (E-Ink: 2-px-Rahmen statt Farbe). Gelöst/verfehlt bleibt das Brett 0,45 s bzw. 0,9 s stehen, dann kommt
  das nächste Puzzle ohne Durchsicht. Ergebnis: Titel „Zeit abgelaufen“ (bzw. „Lauf vorbei“ nach drei Fehlern),
  Untertitel „Lauf auf Zeit · 3 min“, statt „Neuer Highscore!“ „Neuer Bestwert für 3 min!“ bzw. leise der bisherige
  Bestwert. Verlauf: Abzeichen „⏱ 3 min auf Zeit“ neben dem Datum.
  **Zeitgutschrift** (1.065.0): unter der Zeitwahl die Beschriftung „Zeitgutschrift je gelöstem Puzzle“ und eine zweite
  `mat-button-toggle-group` „Aus“ / „+2 s“ / „+5 s“ / „+10 s“ / „Eigene“ (gleiche Höhe, bricht um; „Eigene“ = Zahlenfeld
  0–60 s), Vorgabe +5 s; der Regelsatz bekommt bei Gutschrift > 0 den Halbsatz „Jedes gelöste Puzzle bringt +5 s …“.
  Im Lauf steht nach einem gelösten Puzzle zwei Sekunden lang „+5 s“ klein in `--rh-success` IN der Uhr-Pille (ohne
  Animation; E-Ink in Textfarbe). Zeitangaben überall „3 min + 5 s“ (Bestwert, Untertitel, Verlauf), ohne Gutschrift wie
  bisher „3 min“.
- **Endlos-Rückblick** (1.060.0, Nutzerwunsch 30.11.): im Ergebnis „Lauf vorbei“/„Zeit abgelaufen“ (auch aus dem
  Verlauf) listet „Puzzle-Rückblick“ ALLE Puzzles des Laufs als `<ul>`: Nummer, Rating fett, bis zu zwei übersetzte Themen
  in on-surface-variant, Status-Symbol (✓ `--rh-success`, ✗ `--rh-error`, ein durch Zeitablauf offenes Puzzle `schedule`
  in on-surface-variant, nie als Fehler); falsche Zeilen mit `--rh-error` 8 % hinterlegt, die letzte trägt das umrandete
  Abzeichen „Letztes“. Je Zeile zwei benannte Symbolknöpfe: `replay` „Puzzle #n nochmal spielen“ (Übung `?practice=1` im
  Standard-Löser, dort ein umrandeter Hinweis „Übung: zählt nicht …“ mit „Zurück zum Lauf“) und `biotech` „Puzzle #n
  analysieren“ (Analysebrett, Rückweg zum Rückblick). Ein Satz über der Liste sagt, dass beides nicht zählt.
- **Bronstein-Delay im Block „Auf Zeit“** (1.092.0, Nutzerwunsch 02.12.): bei Gutschrift > 0 unter der Gutschrift-Gruppe
  eine kleine Beschriftung „Art der Zeitgutschrift“ und eine zweite `mat-button-toggle-group` „Fester Bonus |
  Bronstein-Delay“ (≥ 44 px, ohne Häkchen); der Regel-Satz darunter erklärt die gewählte Art in EINEM Satz. Zeitangabe in
  Bestwert/Ergebnis/Verlauf „3 min mit Bronstein 5 s“, „+N s“ an der Uhr zeigt die tatsächliche Rückgabe.
- **Endlos-Lauf teilen** (1.087.0, Nutzerwunsch 02.12.): Textknopf `mat-button` `share` „Lauf teilen“ im Start-Bildschirm
  rechts in der Zeile „Feineinstellungen“ vor dem Zahnrad (kein zweiter gefüllter Knopf neben „Start“), am Lauf-Ende
  `mat-stroked-button` zwischen „Nochmal spielen“ und „Zurück“ (Reihenfolge 5.5: Hauptaktion → Teilen → Navigation), nicht in
  der History-Ansicht. Am Handy Teilen-Blatt, sonst Zwischenablage + Snackbar. Wer über so einen Link kommt, sieht über dem
  Start eine leise Zeile mit `link`-Symbol „Einstellungen aus einem geteilten Link …“.
- **Fehler nachspielen im Endlos-Rückblick** (1.081.0, Nutzerwunsch 01.12.): gab es Fehler, steht direkt unter
  „Puzzle-Rückblick“ ein `mat-stroked-button` in voller Kartenbreite `replay` „Fehler nachspielen (n)“ (sekundär, weil
  „Nochmal spielen“ bzw. „Zurück zum Verlauf“ der Hauptknopf bleibt); ohne Fehler fehlt er ganz. Er öffnet den
  Standard-Löser als Übungsrunde (`?practice=1&queue=…`): im Übungs-Hinweis vorn fett „Fehler 2 von 3“. Nach dem letzten
  Puzzle ersetzt eine mittige Karte (max. 500 px, wie das Lauf-Ergebnis) das Brett: Symbol (`check_circle` alles gelöst,
  sonst `school`), Titel „Fehler-Runde beendet“, „x von n gelöst“, darunter in einer Spalte „Verbliebene Fehler
  nachspielen (k)“ (`mat-flat-button`, nur bei k > 0), „Zurück zum Lauf“ (`mat-stroked-button`) und „Neuen Lauf
  starten“ (`mat-button`).
- **Tipp-Knopf** zählt die Stufe, die der Klick aufdeckt: „Tipp (1/3)“, danach „Nächster Tipp (2/3)“ (alle Löser und
  „Eigene Fehler“); das Vollbild-Abzeichen zählt die gezeigten Tipps und sagt es im `title` (d4).
- **Browser-Wert neben Server-Werten** (1.000.0, „Eigene Fehler“): eine Zahl der Browser-Engine steht nie unbenannt
  neben Werten der Server-Analyse — sie trägt den Zusatz „Schwache Analyse im Browser“ und ihre Tiefe („+1.20 (Tiefe 14)“),
  im selben Format und in derselben Weiß-Sicht wie die übrigen Werte, als eigene Zeile in der Hinweisfarbe (`.cost`);
  während der Suche „… rechnet …“, ohne Engine (kein Worker/WASM, Startfehler, auch E-Ink-Geräte) entfällt die Zeile ganz.
- **Hinweiszeile unter dem Brett** (`.board-hint`, Zugrecht/Tipp): EINE Grundregel in `styles.scss`, 0,875 rem in allen
  Modi (vorher Standard 1em, Buch/Endlos 0,88em, d4). Das Zugrecht darin steht deckend in `--mat-sys-on-surface-variant`, nicht als weitere
  Abschwächung der schon gedämpften Zeile; der weiße Kreis trägt einen Rand in `--mat-sys-outline` (≥ 3:1, d15).
- **Woodpecker mit vertauschten Farben** (1.225.0, Issue 36): „Farben vertauscht“ als Angabe in der Zyklus-Zeile der Kontext-Karte,
  solange die gespiegelte Fassung auf dem Brett steht. Kommentare stehen nie neben dem gespiegelten Brett: Nach der Wertung führt der
  Rahmenknopf „Kommentar zur Originalstellung“ (`app-book-swap-note`, am Platz des Kommentars, nur wenn es einen gibt) zum Original an derselben
  Stelle der Lösung; darüber steht dann „Das ist die Originalstellung aus dem Kurs.“, der Knopf heißt „Zurück zu den vertauschten Farben“.
  Hat irgendein Lösungszug einen lehrreichen Kommentar, läuft kein Auto-Weiter; Einleitung, Floskeln und Partieangaben halten nicht an.
- **Woodpecker-Statistik = Fenster über dem Löser** (0.992.0, Nutzerwunsch 18.11.2026: „mach die Statistik als
  modales Overlay und pausiere das aktuelle Puzzle währenddessen“; löst den aufklappbaren Block in der Kontext-Card ab,
  0.956.0–0.958.1). In der Kontext-Card bleibt nur der Knopf: eigene kleine Aktionszeile direkt unter der Zyklus-Zeile,
  linksbündig, nicht volle Breite — `mat-stroked-button` kompakt (32 px, mit `(pointer: coarse)` 44 px hoch, 7) mit
  Symbol `bar_chart` und der Beschriftung „Statistik“ (`aria-haspopup="dialog"`; ein Textlink am Zeilenende wurde 0.958.1
  nicht gefunden). Kein gemerkter Auf/Zu-Zustand mehr.
  **Fenster** (`WoodpeckerStatsDialogComponent`): Inhalts-Dialog nach 5.6 — 760 px / `94vw`, ein Scrollbereich mit
  Weiterscroll-Schatten, Titel „Statistik“, darunter leise Trainingsname · „Zyklus n von 7“, EINE Knopfzeile (kein ✕),
  `autoFocus: 'dialog'`; Esc und Klick daneben schließen, der Fokus kehrt zum Knopf zurück. **Die Aufgabe steht, solange
  es offen ist:** die Lösezeit zählt nicht (angezeigte Uhr und gemeldete Zeit), das Brett dahinter ist unkenntlich
  (`filter: blur(18px)`, ohne Übergang — Pausieren ist keine Gratis-Denkzeit). Läuft gerade eine Aufgabe, sagt eine leise
  Zeile mit `pause_circle` „Die Uhr der Aufgabe steht, solange dieses Fenster offen ist.“ und der Hauptknopf heißt
  „Weiter lösen“, sonst „Schließen“.
  **Übersicht ganz oben** (`.wps-top`, durch eine Haarlinie vom Rest getrennt) — das, wofür man das Fenster öffnet,
  deshalb in Lesegröße (1 rem) und Textfarbe statt leise: kleine Tabelle mit den Spalten „Bisher“ (halbfett) und je
  früherem Zyklus „Zyklus k“ (jüngster zuerst), Zeilen „Zeit“ (`formatSecondsClock`) und „Richtig“ (`| pct`); die
  früheren Zyklen zeigen DIESELBEN Aufgaben wie jetzt (ein leiser Satz sagt es). Ist die Schnittmenge kleiner als die
  jetzt bearbeiteten Aufgaben, steht je betroffenem Zyklus ein Satz mit Anzahl und den Jetzt-Werten auf genau diesen
  Aufgaben — nie Gesamtzeit gegen Teilmenge. Darunter eine `.rh-dots`-Zeile mit dem **Tagesziel** (seit 0.993.0, der
  geteilte Baustein unten): „Heute: 23 von 45“ in Textfarbe bzw. grüner Haken + „Tagesziel erreicht“, dahinter klein in
  Klammern die Herleitung „(247 offen + 23 heute, verteilt auf 6 Tage)“. Frist vorbei → „Frist überschritten“
  (`--rh-warn`) + „n offen“ + „Heute: n“ statt des Ziels; Zyklus 1 hat kein Soll (der Satz wächst) → „bisher n pro Tag“
  + „Heute“. Ohne Versuch „–“ statt 0:00 / 0 %, das Tagesziel steht trotzdem. Direkt darunter als eigene Zeile der
  **Zeitplan** (seit 0.994.0, ausführliche Form des zweiten geteilten Bausteins unten): „Zeitplan (Tag 8 von 14): noch
  12 Aufgaben bis 57 %“ bzw. „Zeitplan (Tag 8 von 14): ✓ 57 % erreicht (aktuell 61 %)“; gleiche Größe und Textfarbe wie
  das Tagesziel, ab Zyklus 2, auch nach der Frist (dann ohne Tagesangabe: „Zeitplan: noch 40 Aufgaben bis 100 %“). Die
  Tabelle hat ihren eigenen `overflow-x: auto`-Kasten (viele Zyklen, 4.4).
- **Woodpecker-Tagesziel = EIN Baustein an drei Stellen** (0.993.0, Nutzerwunsch 18.11.2026: „oben auch ohne Statistik
  visualisieren, wenn ich heute das notwendige Minimum erledigt habe (sowohl im Dashboard als auch wenn ich drinnen
  bin)“, „grüne Checkmark oder so vielleicht“): `app-woodpecker-daily-goal` (`features/woodpecker/`) steht im Löser-Kopf
  am ENDE der Zyklus-Zeile (`.wp-meta.rh-dots`, bricht als Ganzes um; dahinter seit 0.994.0 nur noch der Zeitplan), auf der Dashboard-Kachel als eigene
  Zeile unter der Frist (8.1) und im Statistik-Fenster in der Je-Tag-Zeile. **Noch offen:** leise „Heute: 23 von 45“
  (Farbe der Zeile, `tabular-nums`), kein Symbol. **Erreicht:** Symbol `check_circle` (1,3 em) und „Tagesziel erreicht“
  halbfett in `--rh-success`, die Zahl „45 von 45“ klein dahinter — das Hauptzeichen ist der grüne Haken, die Bedeutung
  steht aber immer auch als Klartext daneben (nie nur Farbe/Symbol: 7, E-Ink 3.6; das Symbol ist `aria-hidden`, kein
  Tooltip nötig). **Zyklus 1** (kein Soll): nur „Heute: n“. Kein Ziel (Pause, bereit, abgeschlossen, archiviert, Frist
  überschritten, Server ohne `todayAttempted`) → der Baustein wird gar nicht gerendert, damit in der `.rh-dots`-Zeile
  kein Trennpunkt ohne Angabe steht. Kein zweiter Fortschrittsbalken (der Zyklus-Balken bleibt der einzige). Das Soll
  ist über den Tag fest (`⌈(offen + heute) / Kalendertage bis zur Frist⌉`, `docs/api/woodpecker.md`), damit „erreicht“
  auch erreichbar ist und alle drei Stellen dieselbe Zahl zeigen.
  **Darunter** leise (0,85 rem, `--mat-sys-on-surface-variant`, `tabular-nums`) in Abschnitten mit kleiner h3 (0,85 rem,
  halbfett, `--mat-sys-on-surface`), feste Reihenfolge, und nichts doppelt zur Übersicht: Dieser Zyklus („127 von 141
  gelöst“ halbfett ohne Quote, „121 ohne Tipp“, „9 mit Tipp“ in `--rh-hint`, „Ø 0:51 je Aufgabe“; Hochrechnung „Rest ≈ …
  Lösezeit · bisher 47 pro Tag · fertig ≈ 23.11.2026, rechtzeitig“ in `--rh-success` bzw. „…, Frist …“ in `--rh-warn`;
  Zyklus 1 ein Satz „Bei diesem Tempo (10 pro Tag) ≈ 290 Aufgaben im Satz bis zur Frist“) → Dieselben Aufgaben (gemeinsam
  · Anteil der Zeit, ≤ 50 % in `--rh-success` · Faktor „1,5× schneller“ über `DecimalPipe` `1.1-1` · „127 statt 131 von
  141“; ältere Zyklen je eine Zeile mit Anteil) → Wechsel je Aufgabe (verbessert in `--rh-success`, verschlechtert in
  `--rh-warn`; schneller/langsamer, gespart/verloren; Zeitstufen-Tabelle jetzt/damals) → Hochrechnung (gesamt, Vorzyklus,
  Rest; Ziel „halbe Zeit“ erreicht/nicht) → Tipps (Tabelle Anzahl + Anteil je Stufe; vor dem Stichtag ein Satz „Tipps
  werden erst seit … gezählt“, nie eine vorgetäuschte 0) → Verlauf (Tabelle je ganzem Zyklus, laufender halbfett, „–“
  wo nichts belastbar ist) bzw. in Zyklus 1 „Je Tag“ (jüngste 14) → Sorgenkinder (Bezeichnung · Zeiten · Link „ansehen“,
  nie Stellung/Lösung, 2.7). Jede Angabe als eigenes `.rh-dots`-Kind ohne Umbruch in sich (die Tageszeile der Übersicht
  darf umbrechen); Tabellen rechtsbündig + `tabular-nums` in eigenem `overflow-x: auto`-Kasten (Verlaufstabelle
  `min-width: 420px`), damit bei 390 px weder Seite noch Fenster waagerecht scrollen (4.4, 5.3). Laden = schmaler
  `mat-progress-bar` statt Seiten-Spinner, Fehler = `app-load-error` mit „Erneut versuchen“, leer = ein Satz (5.10).
  Gelöst mit Tipp zählt als gelöst. Datum `mediumDate`, Tempo `number:'1.0-1'`.
- **Woodpecker-Zeitplan = Geschwister des Tagesziels an denselben drei Stellen** (0.994.0, Nutzerwunsch 18.11.2026:
  „neben x pro Tag für fertig auch noch ein Checkmark, wenn ich % der Gesamtpuzzles passend zum aktuellen Tag hab (und in
  Statistik oben ausgewiesen: noch x Puzzle bis z. B. 55 % erfüllt)“): `app-woodpecker-schedule` (`features/woodpecker/`)
  steht im Löser-Kopf direkt HINTER dem Tagesziel als letzte Angabe der Zyklus-Zeile (`.wp-meta.rh-dots`, bricht als
  Ganzes um — am Handy eine dritte Zeile, nie breiter als die Karte), auf der Dashboard-Kachel als eigene Zeile UNTER
  dem Tagesziel (zwei erreichte Ziele = zwei Haken untereinander) und im Statistik-Fenster als eigene Zeile der
  Übersicht. Beantwortet eine zweite Frage als das Tagesziel: liegt der bearbeitete Anteil des Satzes dort, wo er am
  heutigen Tag des Zyklus liegen soll (`⌈Satz × Tag / Tage⌉`, `docs/api/woodpecker.md`)? **Im Zeitplan:** Symbol
  `check_circle` (1,3 em) + „Im Zeitplan“ halbfett in `--rh-success`, der Soll-Anteil („57 %“, `| pct`) klein dahinter —
  gleiche Gestalt wie „Tagesziel erreicht 45 von 45“, Symbol `aria-hidden`, Bedeutung immer auch als Klartext (7, E-Ink
  3.6). **Dahinter:** leise „Zeitplan: noch 12 bis 57 %“ in der Farbe der Zeile — bewusst NEUTRAL, keine Warnfarbe und
  kein Symbol: am Vormittag hinter dem Soll von heute Abend zu liegen ist der Normalfall, kein Fehler. **Ausführlich**
  (nur im Fenster): Beschriftung mit dem Tag „Zeitplan (Tag 8 von 14):“, die Anzahl mit Hauptwort („noch 12 Aufgaben
  bis 57 %“), erreicht „57 % erreicht“ und klein in Klammern der Stand „(aktuell 61 %)“ (0,85 em,
  `--mat-sys-on-surface-variant`, wie die Herleitung des Tagesziels). Haken und sein Text sind EIN nicht umbrechendes
  Teil (der Haken stünde sonst bei 360 px allein hinter der Beschriftung). Kein Zeitplan (Zyklus 1 — der Satz wächst
  noch —, Pause, bereit, abgeschlossen, archiviert) → der Baustein wird gar nicht gerendert. Anders als das Tagesziel
  bleibt er nach der Frist stehen („Zeitplan: noch 40 bis 100 %“) und braucht `todayAttempted` nicht. Kein zweiter
  Fortschrittsbalken und keine Markierung im Zyklus-Balken.
- **Tagespuzzle** nennt sich: Chip „Tagespuzzle“ + Datum (`mediumDate`, UTC) in der Kontext-Card wie der Wochenpost-Chip (d4).
- **Tagespuzzle hat kein „nächstes“**: nach Lösen/Fehlversuch bleibt die Lösung stehen, kein Countdown (auch nicht im
  Brett-Vollbild). Der Hauptknopf „Nächstes Puzzle“ (ohne Zahl) bleibt und startet auf Klick die Zufallspuzzles
  (`/puzzles`, wie „Puzzles lösen“ auf der Startseite); Tage blättert weiter die Datumsleiste (1.013.1).
- Gleiche Erweiterung in allen drei Puzzle-Modi prüfen (Standard, Endless, Buch/Kurs; `rookhub/CLAUDE.md`).
- Endlos: Die Stufe wird überall ab 1 gezählt („Stufe n (min–max)“), im Lauf, auf der Startkarte und im Ergebnis;
  gespeichert bleibt sie ab 0. (d14)
- Der Tiefen-Regler heißt in allen Puzzle-Modi „Rechentiefe des Computers“ (en “Computer search depth”), nicht
  „Stockfish-Tiefe“; auch ins Glossar (Abschnitt 6). Interne Begriffe wie „Fasttrack“ stehen nicht in Hilfetexten.
  (d14)
- Endlos auf Zeit: Die Segmente der Umschaltgruppen füllen die Zeile (flex: 1 1 auto) und sind 44 px hoch über
  --mat-button-toggle-height, nicht über min-height. (d14)
- Eine Matt-Bewertung in einem Satz wird ausgeschrieben („Matt in 4“), nie als „#4“; bei einem Matt gegen den Spieler
  entfällt die Klammer mit den Bewertungen. (d14)
- Tippzone „Zug zurück“ am Handy liegt über der Bewertungsleiste; fehlt die Leiste („Ohne Engine“), bekommt sie eine
  eigene Spalte neben dem Brett und liegt nie auf der a-Linie. (d14)
- **Stellungs-Editor** am Analysebrett: volle Breite bis 560 px, mittig; ab 769 px richtet sich das Brett nach der Fensterhöhe,
  damit „Übernehmen“ bei 768 px Höhe über der Falz bleibt; Werkzeugzeile und Knöpfe stehen an denselben Kanten wie das Brett
  (`--ps-tools-size`). Die Figurenleiste liegt hell wie dunkel auf demselben festen Mittelton
  (`--rh-board-gray-d`, ≥ 3:1 zu schwarzen und weißen Figuren), die gewählte Figur auf `--rh-board-gray-l` mit schwarzem Innenrahmen. (d15)
  Auch dieses Brett rastet ein: `--ps-rest` ist der Platz, den chessground nicht bemalt; Brett, Figurenleisten, Werkzeugzeile und Knöpfe
  ziehen ihn ab und enden an den Kanten des gezeichneten Bretts, der Rest verteilt sich links und rechts gleich. (d16)
- **Bewertungszeichen**, die Roboto nicht enthält (⩲ ⩱ ∓ ⯹ → ↑ ⇆ ⨀), kommen aus der mitgelieferten Schrift „RookHub Symbols“
  (`scripts/symbols-font.py`). Stellen, die solche Zeichen zeigen, nennen sie in `font-family` vor der Ersatzschrift; ein neues Zeichen dort
  ergänzen. (d15)
- **Umschaltergruppen, die umbrechen:** Die Segmente füllen ihre Zeile, die Gruppe hat 12 px Radius statt der Pille (d15). Folgesegmente
  bekommen `margin-inline-start: -1px`, damit die Trennlinie am Zeilenanfang unter dem Gruppenrand liegt (d16).
- Die Anmerkungskarte (Zugzeichen, Stellungssymbole, Kommentar) heißt überall „Anmerkungen“, englisch „Annotations“, auch im Analyseraum (d16); „Bewertung“ bleibt der Zahl der Engine
  vorbehalten. Der Knopf, der nur Zeichen löscht, heißt „Symbole entfernen“. (d15)
- **Züge übernehmen** am Analysebrett: Der Knopf nennt immer das Verb, „Bis 5…d5 ins Repertoire übernehmen“, englisch „Add moves up to 5…d5 to
  repertoire“ (Fenstertitel „Züge übernehmen“ / „Add moves“). (d16)
- **Foto oder Bild wählen** (Stellung aus Bild, Partieformular): „Foto aufnehmen“ gibt es nur mit `(pointer: coarse)`; mit Maus öffneten beide
  Knöpfe denselben Dateidialog, dort steht nur die Bildauswahl als Hauptknopf. Im Partieformular wird sie zum Rahmenknopf, sobald ein Foto da
  ist, dann ist „Einlesen“ der Hauptknopf. (d16)

### 5.13 Zahlen, Mehrzahl, Datum

- **Einzahl/Mehrzahl** über ein Schlüsselpaar `…` / `…One`, gewählt im Template:
  `{{ (n === 1 ? 'reconstruct.gapsOne' : 'reconstruct.gaps') | translate:{ count: n } }}`. Keine Klammerform
  („Linie(n)“, „partita/e“) in keiner Sprache (seit 1.192.0 keine mehr, Wache `i18n-plural-forms.spec`). Den
  `…One`-Schlüssel in jede Sprachdatei, die den anderen hat — sonst käme die Einzahl dort auf Englisch.
- **Zahlen über 999** mit Tausendertrenner in der App-Sprache (RookHub, d13): `formatCount` (`shared/format/count.ts`) —
  de „130.544“, en „130,544“; nie die rohe Zahl in den Text geben. Die Spielerkarte (LeagueHub und Spielervorbereitung) nutzt
  `cardCount` (`shared/player-card/card-lang.ts`) in der Kartensprache für alle Partiezahlen, auch Quellen, Eröffnungsbaum und
  Trainingslinien; Jahre und Elo nicht (d15).
- **Änderung einer Wertung** mit Vorzeichen über `eloDeltaText` (`shared/elo-delta.util.ts`): „+12“, „−8“ (echtes Minuszeichen),
  unverändert „±0“ statt „0“ oder „+0“. (1.245.1)
- **Datum/Uhrzeit** in der App-Sprache (Locale-Daten für `en/de/hr/hu` registriert, `core/locale-data.ts`):
  deutsch „16.07.2026, 21:00“ — Komma zwischen Datum und Uhrzeit, auch in fertig formatierten Zeitangaben vom Server („Stand der
  Daten“, d16); Zeiträume „… – …“ (Halbgeviertstrich, r2-t-date-format); ClubHub TT.MM.JJJJ.
  **Datumsfelder** nie als `<input type="date">` (formatiert nach der Browsersprache: „10/10/2026“ in der deutschen
  Oberfläche), sondern `app-iso-date-field` (`shared/date-field/`, Material-Datepicker mit `LocaleNativeDateAdapter`,
  Wert nach außen "YYYY-MM-DD"; b1-rk-edit-datum-us-format). **Zeitpunkte** ebenso nie als `datetime-local`
  („mm/dd/yyyy, --:-- --“, 12-h-Uhr), sondern als Paar Datum + Uhrzeit `app-date-time-fields` (`shared/date-field/`,
  Datepicker + Timepicker 15 min, Wert "YYYY-MM-DDTHH:mm" in Lokalzeit; Datum ohne Uhrzeit → 00:00 sichtbar;
  `date-format-usage.spec`, d8-rk-ausgabe-datetime-us-format).
  **Keine festen Muster** (`dd.MM.yyyy`, `HH:mm` …) in der DatePipe, nur Locale-Formate (`date-format-usage.spec`,
  0.761.0): Datum mit Wochentag `EEE` + `, ` + `mediumDate` (+ ` · ` `shortTime`) — de „Do., 09.07.2026 · 21:00“,
  en „Thu, Jul 9, 2026 · 9:00 PM“; knappe Zeitpunkte in Listen/Tabellen `short` — de „11.10.26, 00:20“, en
  „10/11/26, 12:20 AM“; Uhrzeit allein `shortTime`/`mediumTime`. Das Format `medium` nie, weil es Sekunden zeigt (die Wache meldet es):
  im Satz `mediumDate` + „, “ + `shortTime` (d15).
- **Trenner** zwischen Angaben: „ · “; als `::before` des folgenden Elements, damit er beim Umbruch nie allein am
  Zeilenende steht (r2-t-meta-dot); in Flex-Zeilen mit Lücke (ClubHub `.kid-meta`) absolut in der Lücke, am
  Zeilenanfang per `overflow-x: clip` abgeschnitten (8.5). **Regel ab jetzt (RookHub/Turnierseite):** das gemeinsame
  Muster `.rh-dots` (`styles.scss`) — jede Angabe ein eigenes Kind, kein Text-„ · “ im Markup; für zentrierte Zeilen
  `.rh-dots--center` (Kinder wachsen, allein in einer Zeile füllen sie die Box, ihr Punkt fällt damit weg). Nutzer:
  Aufgabenblatt-Liste, Brett-Kopf des E-Book-Lesers (0.808.x, d4-rk-brett-kopf-punkt-umbruch). Leerzeichen zwischen Interpolation und `@if` fest ins Markup schreiben —
  Angular entfernt sie sonst („Spielennoch offen“, 0.751.2). Wird ein Kind einer `.rh-dots`-Zeile gekürzt, sitzt `overflow: hidden` auf einem
  inneren Element, nicht auf dem Kind selbst: Der Trennpunkt hängt links außerhalb und würde sonst abgeschnitten (d15).
  Ein Hilfe-? in einer Angabe darf die Zeile nicht höher machen, sonst sitzt ihr Trennpunkt zu hoch: `align-items: baseline` und
  `app-help-hint { margin-block: -4px; }` (Admin „Engines“ und „CI“). Trennpunkte stehen auch nie in der Übersetzung, und ein ganzer Satz mit
  Punkt am Ende bekommt eine eigene Zeile darüber statt einer Angabe in der Reihe (d16).
- **Spielertitel** (RookHub, 1.009.0): FIDE-Titel (GM, IM, WGM, FM, WIM, CM, WFM, WCM) stehen VOR dem Namen, mit U+00A0
  daran gebunden, als eigenes Element `.ptitle`: 0,85 em, fett (700), Laufweite 0,03 em, `--rh-accent` — abgehoben vom
  Namen, ohne Pille oder Rahmen (Partieseite/Teilen-Link `/games/:id`, `/g/:token`, Partienliste `/games`). In Text ohne
  Auszeichnung (Link-Vorschau) einfach „IM Grötz, Harald“. Nationale Titel (MK, NM …) erscheinen nicht. LeagueHub zeigt
  Titel bisher als reinen Text vor dem Namen (8.4).
- Ländernamen ausgeschrieben, nicht als Code (LeagueHub, 0.751.0).
- **Ergänzungsstrich** („Fortschritt und -Statistiken“) nie allein am Zeilenende: vor dem Strich U+00A0, danach
  Wortverbinder U+2060 („und -⁠Statistiken“, 0.763.0, `i18n-parity.spec`). Vor einem Schrägstrich ebenso:
  „Chess.com-⁠/Lichess“ mit U+2060 zwischen Strich und „/“ — WebKit bricht sonst dort, die Zeile beginnt mit „/“ (0.765.0).
- **Gedankenstrich** („bereit – versuch es …“, Form siehe 6) nie am Zeilenanfang: davor U+00A0 statt Leerzeichen — mit
  `text-wrap: balance` brach der kurze Grund unter „Partie analysieren“ genau davor um (0.807.x, `*NoEngine` in
  `i18n-parity.spec`, d3-rk-partie-grund-strich-zeilenanfang); ebenso kurze Feld- und Listenhinweise, die am Handy umbrechen (d15). Ein Nachsatz mit Strich als `::before` (`"\00a0–\00a0"`)
  steht nicht in einer Flex-Zeile (dort rutscht er als Ganzes mit „–“ vorn um), sondern im Fließtext
  (`app-sheet-reading-status`, d6-l-wartet-leser-gedankenstrich). Laufende Uhren ab einem Tag in Tagen und Stunden
  („seit 12 Tagen 10 Std.“, `clockDays` + `sheetEdit.status.sinceDays…`), nie „298:59:11“.
- **Zahl und Einheit/%** mit geschütztem Leerzeichen (U+00A0) zusammenhalten, auch in Übersetzungen hinter einem
  Platzhalter („{{percent}} %“) — sonst steht „%)“ allein in der nächsten Zeile (0.759.0, `i18n-parity.spec`).
  Ebenso in Abkürzungen wie „z. B.“ und um das Gleichheitszeichen in Kurzerklärungen wie „0 = nie“ (d15).
  **Sprachausnahme Prozent** (0.761.0): Englisch und Ungarisch schreiben „46%“ ohne Leerzeichen (en/hu-JSON
  „{{percent}}%“), Deutsch und Kroatisch „46 %“ mit U+00A0. Prozent im Code immer über **`formatPct`/`| pct`**
  (`shared/format/pct.ts`, `Intl.NumberFormat` `style: 'percent'` in der Oberflächensprache) — nie „ %“ oder „%“
  anhängen, nie `toLocaleString(undefined)` (Browser- statt App-Sprache).
  Die Gesamt-Trefferquote (Puzzles) steht überall mit höchstens einer Nachkommastelle (`pct:1`: Startseite, Statistik,
  Freundesvergleich, Puzzle-Löser); Themen- und Bandwerte ganzzahlig (0.808.x, d4-rk-dashboard-prozent-rundung).
- Ein Ergänzungsstrich nach Schrägstrich („Abos/-Favoriten“) bekommt U+2060 hinter dem Strich, damit er nicht vom Wort
  abbricht (Wache in i18n-parity.spec.ts für de und hu). (d14)
- Das Verbot nativer Datumsfelder (type="date") und von toLocaleDateString() ohne Sprache gilt auch für die
  Turnierseite; date-format-usage.spec prüft beides. Dauern in Sekunden laufen über `durationText()`
  (`shared/format/duration.ts`): unter einer Minute `common.durationSec`, darüber `common.durationMinSec`, ab einer Stunde `common.durationHourMin`; 0 ergibt „0 s“, ob 0 „keine
  Angabe“ heißt, entscheidet der Aufrufer (d15). Ab einer Stunde „1 h 5 min“. Auch Blätterleiste und Trefferzahlen laufen über formatCount. (d14)
- Partieergebnis in der RookHub-Oberfläche immer „1–0“, „0–1“, „½–½“ (Halbgeviertstrich) über formatResult
  (shared/format/result.ts); offen („*“) bleibt leer. PGN-Daten und Formularwerte behalten die PGN-Schreibweise. Die
  Bewertungsanzeige der Engine ist davon nicht berührt. (d14) LeagueHub schreibt Brettergebnisse genauso, dort über
  `boardResult` samt kampflosen Ergebnissen (8.4, d15).
- Eine Dauer über 0, aber unter einer Minute heißt „< 1 Min“, nie „0 Min“; „0 Min“ steht nur bei wirklich null. (d14)
- Der Ergebnis-Bildschirm des Endlos-Modus schreibt die Dauer wie der Verlauf („21 min 0 s“, `durationText`), Beschriftung „Dauer“. Das höchste
  Rating eines unbeendeten Laufs steht erst ab dem ersten gelösten Puzzle. (d16)
- Eine Quote ohne einen einzigen Versuch ist „–“, nicht „0 %“; Zähler bleiben 0. Zwei Zeiten oder Quoten im Vergleich trennt ein Wort („50:00
  gegen 55:00“, `woodpecker.share.pair`), nie ein Doppelpunkt. (d16)
- Eine Einheit in einer Auswahl neben einem Zahlenfeld passt geschlossen zur Zahl („1 Woche“, `mat-select-trigger`), die aufgeklappte Liste
  steht in der Mehrzahl. (d16)
- Dateigrößen immer über `formatBytes(bytes, sprache)` aus shared/format/bytes.ts (÷ 1024, B/kB/MB/GB, Komma nach
  App-Sprache, geschütztes Leerzeichen); Anzahlen im Template über die Pipe `count` (Tausendertrenner der
  App-Sprache). (d14)
- Personennamen im Format „Nachname, Vorname“ bekommen das Leerzeichen nach dem Komma über `personName`. Zahlen nie
  mit `toLocaleString()` ohne Sprache (Wache date-format-usage.spec). (d14)
- Dezimalzahlen mit dem Zeichen der App-Sprache über `formatDecimal` (shared/format/count.ts); eine Wertungsänderung mit
  Nachkommastelle heißt „+3,4“, null heißt „±0,0“. Engine-Bewertungen bleiben „+0.23“. (1.245.3)
- „Züge“ zählt ganze Züge, nie Halbzüge. LeagueHub nennt Partielängen über `moveCountText` (`core/club-format.ts`: „1 Zug“, „31 Züge“, mit
  U+00A0), Halbzüge dort nur der Zug-Editor bei seinen Grenzen. Zählt eine Angabe alle Züge eines Baums samt Varianten (Analyseräume), heißt
  sie „Halbzüge“ (d16). Einzahl hat einen eigenen Text oder eine Form ohne Mehrzahl („erkannte Diagramme: 1“). (1.245.3)
- Ein Balken für 0 ist leer; ein sehr kleiner Anteil über 0 behält 2 px. (1.245.3)
- Kalender (Monate, Knöpfe) in der App-Sprache über `LOCALE_DATE_PROVIDERS`. Einzelergebnis der Turnierseite mit Halbgeviertstrich
  („1–0“, `localScore`). (1.245.3)

### 5.14 Notation

- Angezeigte Züge laufen durch **`SanPipe`** (`shared/chess/san.pipe.ts`): `{{ san | san }}` für einen Zug,
  `{{ line | san:'text' }}` für eine Zugfolge.
- **Zugschreibweise** (Einstellung in „Brett & Figuren“ und im Profil, `app-move-notation-select` mit Beispiel je Wert):
  „Wie die Sprache“ (Vorgabe: Figurenbuchstaben der Oberflächensprache, deutsch/kroatisch „Sf3“, ungarisch „Hf3“),
  Figurensymbole („♘f3“, für Weiß und Schwarz dieselben Zeichen) oder Englisch („Nf3“). Zustand ist das Signal
  `sanNotation` (`shared/chess/san-notation.ts`); Pipe, `localizeSan` und `localizeSanText` folgen ihm von selbst.
- **Vorleser** hören bei Figurensymbolen Buchstaben: `aria-label` und Live-Bereiche nehmen `san:'spoken'` /
  `san:'spokenText'` bzw. `spokenNotation()` (ein sichtbarer Live-Bereich zeigt dann auch Buchstaben). Knöpfe und
  Links mit einem Zug bekommen nur in diesem Modus ein `aria-label` mit allem, was sie zeigen; sonst keines. Das macht
  `appSpokenMoves` (`shared/chess/spoken-moves.directive.ts`) am Knopf.
- **Fließtext mit Zügen** (Partie-Zusammenfassung) trägt schon die Buchstaben seiner Sprache: ein erkannter Zug wird aus dem
  Zug selbst angezeigt (`summaryMoveText`), nie durch die Pipe über den Text (ungarisch „Bb8“ ist der Turm).
- **Nie** für Speicherung, PGN-Export oder Schlüssel — dort bleibt Englisch.
- **Eingabefelder für Züge** nehmen die Figurenbuchstaben der Oberflächensprache und zeigen sie auch (Platzhalter, geladene und
  am Brett gespielte Züge in EINER Schreibweise, nie Figurensymbole); englische Buchstaben gelten weiter, wo die Sprache sie
  nicht selbst belegt. Vor Brett und Server übersetzt `englishMoves` (`shared/chess/keyboard-move.util.ts`). (1.245.1)
  Zug- und PGN-Felder tragen `spellcheck="false"`, sonst unterstreicht der Browser jeden Zug rot. (1.245.3)
- **Aufträge der Analyse**: der Zug im Titel steht als „15…Se5“ / „17.Sf6+“ (`jobTitleParts`), nie „15s Ne5“; eine Partie ohne
  Namen heißt „Ohne Titel“ bzw. „ohne Namen“, nie „? – ?“.
- **Zugnummern ohne Leerzeichen**, in allen fünf Oberflächen: „1.e4 e5 2.Sf3“; beginnt die Folge mit Schwarz oder steht ein
  schwarzer Zug allein, „1…e5 2.Sf3“ (ein Zeichen „…“, nicht drei Punkte, ebenfalls ohne Leerzeichen). Gebaut wird das nur mit
  `shared/chess/move-number.ts` (`moveNumber`, `numberedMove`, `numberedFrom`, `numberedLine`), auch in `aria-label` und
  Platzhaltern; Anzeigetexte vom Server (Link-Vorschau, ähnliche Partien, Kommentare zur Stellung, Auszüge der Kommentarsuche, Kurs-EPUB) halten sich ebenso
  daran. Listen mit eigener Nummernspalte behalten ihren Abstand aus dem Layout. **PGN bleibt beim PGN-Standard** „1. e4“ /
  „1... e5“: Export, „PGN kopieren“, Speicherung, Text an API und Engine, Platzhalter mit PGN-Kopf. Wache:
  `move-number-display.spec.ts` (Dateien, die PGN schreiben, stehen dort mit Grund in der Liste `PGN`). (d16)
- Gilt für Zuglisten, Explorer, Repertoires, Punktepartie, Engine-Linien, Zugbaum, Analyse-Aufträge, Korrektur
  (0.750.0/0.750.1).
- Züge in Texten von Trainer und Trainerstunde (Zusammenfassung, Kommentare, Suchtreffer, Notizen, Fragen) laufen über
  die SAN-Pipe (Figurenbuchstaben der Oberflächensprache); wörtliche Zitate bleiben unverändert. (d14) Auch
  anklickbare Zug-Schilder in Kommentaren, bei Figurensymbolen mit vorgelesenem Text. (d15)

### 5.15 Daten nach HTTP

Angular 22 zeichnet unmarkierte Views nach einer Antwort nicht zuverlässig neu. Abgesichert ist das zentral durch
`renderAfterHttpInterceptor` (`core/render-after-http.interceptor.ts`, Teil von `rhInterceptors()` in
`core/http-chain.ts`, in allen fünf Oberflächen). **Regel trotzdem:** alles, was aus einer Antwort angezeigt wird,
liegt in Signalen (`signal()`, `toSignal`, `computed`); Objekte nicht in einem Signal mutieren, sondern ersetzen.
Neue Komponenten `ChangeDetectionStrategy.OnPush`.

---

## 6 Text und Sprache

- **Jeder sichtbare Text über i18n** (ngx-translate 18, `TranslatePipe`, Dateien `public/i18n/<code>.json`).
  Vollständig gepflegt: **en, de, hr, hu** (`FORMAT_LOCALES`, `core/locale.service.ts`; `i18n-parity.spec.ts`
  verlangt gleiche Schlüssel und Platzhalter); 21 weitere Sprachen fallen schlüsselweise auf `en` zurück. Nach
  jeder Änderung alle 25 Dateien mit `JSON.parse` prüfen.
- LeagueHub und ClubHub sind deutsch ohne Sprachwahl; KidHub bietet de/en/hr/hu (`KIDS_LANGUAGES`).
- Geteilte Spielerkarte (`shared/player-card/`): Texte unter `playerCard.*`, Züge/Datum/Prozent über `card-lang.ts` —
  in RookHub (Spielervorbereitung) in der Oberflächensprache, in LeagueHub deutsch (die App stellt `de` ein: S/L/T/D,
  „24.05.2026“, „39 %“). Neue Texte der Karte nie als Klartext ins Template.
- Nicht übersetzt: FEN/PGN, Eigennamen, „RookHub“, „Stockfish“, gecrawlte Daten (Züge siehe 5.14).
- **Anrede „du“**, kurze Beschriftungen, keine Fachbegriffe ohne Not; KidHub in einfacher Sprache.
- **Entwickler-Diagnosen nur für Admins** (Messwerte, Wege, Tabellen- oder Jobnamen): normale Nutzer sehen höchstens
  einen verständlichen Satz, wenn etwas nicht greift (Profil „Gerätebefund“, d12). Admin-Erklärungen ebenso ohne
  Tabellennamen und Betriebsbegriffe — ein Satz, der Rest hinter dem ? (Admin Puzzles, d12).
- **Ein Begriff je Sache:** heißt der Reiter „Duelle“, sagt auch der Inhalt (Leerzustand, Meldungen, Glocke) „Duell“ (d12).
- **Deutsche Anführungszeichen typografisch „…“** (in `de.json` 145 Werte, 5 noch mit geraden), keine »…«
  (`i18n-parity.spec`, 0.763.0). Im deutschen
  Changelog-Text Pflicht: ein gerades `"` beendet den JS-String und bricht den Build.
- **Gedankenstrich ist überall „ – “** (Halbgeviertstrich mit Leerzeichen davor und danach), in allen 25 Sprachen, allen fünf
  Oberflächen und den Texten vom Server, nie „—“; auch im Englischen und Chinesischen. Das Leerzeichen davor ist geschützt, wo 5.13 es
  verlangt. Zwischen einer Ortsangabe und einer Paarung mit „–“ steht „ · “ („Runde 2 · Brett 5 · Weiß – Schwarz“). Nicht betroffen:
  Zeiträume, Ergebnisse und Paarungen, ein allein stehender Strich als „kein Wert“, PGN und die Marke „sheet: —“, Prompts an
  Sprachmodelle, Log-Zeilen und die gespeicherten Gründe der Analyse-Aufträge (das Frontend übersetzt sie am Wortlaut). Neue
  Changelog-Einträge ebenso, alte bleiben unverändert. Wachen: `em-dash.spec.ts`, `EmDashGuardTests` (auch `Assets/*.json`),
  `scripts/manifest-texts.test.mjs` (App-Manifeste),
  `scripts/changelog-json.test.mjs`. (Entscheidung des Betreibers 01.01.2027, d16)
- **Englische Knöpfe und Beschriftungen in Satzschreibung** („Give up“, „Next puzzle“, „Show eval“); Überschriften
  dürfen Title Case behalten (d3-rk-puzzle-button-case-inconsistent). Gilt auch für Menüeinträge, Links und
  Kacheltitel der Startseite („Puzzle history“, „Solve puzzles“, „Training goals“); ein Seitentitel, der zugleich als
  Link dient, bekommt einen eigenen Link-Schlüssel („Privacy policy“ = `legal.privacy.link`, Titel „Privacy Policy“).
  `features/d4-partien-texte.spec.ts` prüft `nav.*`, `dashboard.*` und `*.actions/button/menu/label/link.*` (0.808.x).
- **Englisch britisch:** „analyse/analysed/Analyse game“, „favourite(s)/favourited“, „colour“, „customise“, „visualisation“, „organiser“,
  „catalogue“ — nie die amerikanische Form (Schlüsselnamen und Platzhalter ausgenommen; `d4-partien-texte.spec.ts` prüft alle Werte in
  `en.json`). (0.808.x, d15)
- **Englische Anführungszeichen typografisch “…”** (innen ‘…’) in `en.json` — keine »…«, „…“ oder geraden `"`
  (ausgenommen Syntax: HTML-Attribute, PGN-Tags in Platzhaltern); `i18n-parity.spec` prüft es (0.761.0).
- Ein deutsches Wort im englischen Text nur als erkennbarer Befehl/Name mit Erklärung („/motivation, option “aus”
  (off)“); Sprachnamen im Satz in der Oberflächensprache (`Intl.DisplayNames`: „Original language: German“), die
  Eigenbezeichnung („Deutsch“) nur in Sprachauswahlen (0.761.0).
- Changelog-Einträge zweisprachig (`en`/`de`) in `src/environments/changelog-data.ts`.
- Platzhalter aus Fremddaten nicht anzeigen: PGN-„?“ heißt „ohne Name/Kapitel“ (r2-rg-rep-question),
  chess-results-„various“ heißt „verschiedene Spielorte“ (kursiv, r2-t-various), keine internen Dateinamen
  (r2-rp-sourcefile).
- Partiequellen stehen überall gleich und beim Namen: „ChessBase-Megabase“ und „Lumbras GigaBase“, in der Spielerkarte (dort auch „in
  beiden“) wie in der Quellentabelle „Partien im Bestand“, nie als internes Kürzel (d16). Spielerkarte: Ein unbekanntes
  Turnier („?“) wird weggelassen; Partien mit unbekanntem Datum stehen hinter den datierten. (d15)
- **Glossar (eine Form je Begriff):** „Schlagwörter“ (nie „Schlagworte“; d7-rk-schlagworte-schlagwoerter-uneinheitlich,
  `ebook-edit-dialog.component.spec`); „Anmelden“ / „Abmelden“ / „Konto anlegen“, englisch „Log in“ / „Log out“ / „Create account“ (nie
  „Registrieren“, „Register“ oder „Login“ als Beschriftung; d13-rk-konto-anlegen-registrieren-zwei-namen), der Zustand „logged in“, das
  Hauptwort „login“; nie „Sign in“, „signed in“, „Sign out“ oder „Logout“, auch nicht in Hilfe- und Rechtstexten
  (`d4-partien-texte.spec.ts`, d15); „Lc0“ mit großem L (d7-rk-lc0-dialog-info-icon-abgeschnitten);
  „Lichess“ in allen Sprachen groß, klein nur in der Adresse lichess.org (`i18n-parity.spec.ts`, Specs der Startseite und Detailseiten, d16).
- Die Browser-Erweiterung heißt in deutschen Texten „RepCheck“ (im Satz auch „RepCheck-Erweiterung“), nie „Extension“.
  (d14)
- Englisch eine Form je Begriff: Wochenpost = „Weekly post“ (Menü, Seitentitel, Kachel, Menü-Verwaltung); Spieler verfolgen = „follow“
  (nie „track“); Teilnehmer eines Turniers = „players“ (nie „entries“ oder „entrants“); Zugzeichen (!, ?) = „symbol“ (nie „sign“); Gesamtbaum = „Merged
  tree“ (nie „Combined tree“ oder „Full repertoire tree“); Startseite = „home page“ (nie „start page“); Fenster = „dialog“ (nie
  „dialogue“); Favoriten = „favourites“ (nie „loved“). (d15, d16)
- „chess-results“ immer klein, auch als Knopftext und am Satzanfang, in allen Sprachen (`d4-partien-texte.spec.ts`). (d16)
- Engine-Linien heißen „Linien“ (hr „linije“, hu „vonalak“), „Variante“ ist nur die Nebenvariante einer Partie. Der erste Eintrag
  der Zugwahl beim Blättern heißt „Hauptlinie“, nicht „Partie“. Der Titel der Favoriten-Seite ist gleich dem Menüeintrag.
  (`d4-partien-texte.spec.ts`, d16)
- Puzzle-Themen heißen überall „Themen“ / „Themes“, auch im Umschalter unter der Aufgabe („Themen anzeigen“ / „Themen ausblenden“);
  „Tags“ heißen im Deutschen nur die frei vergebenen Tags an Partien. (d16)
- Blitz/Schnellschach/Klassisch ist „Bedenkzeit“ / „time control“ / „időbeosztás“, nie „Tempo“ / „speed“ (Kroatisch bleibt
  „tempo“); „Tempo“ steht nur für Rechen- und Lerntempo. Der Explorer auf unserem Server heißt „RookHub-Server“, nie „lokale
  Datenbank“. (`d4-partien-texte.spec.ts`, d16)
- „Angemeldet bleiben“, nie „eingeloggt bleiben“. (d14)
- Die Systemgruppe aller Konten erscheint überall übersetzt als „Alle Angemeldeten“ (Schlüssel
  ebooks.visibility.everyone), nie mit dem gespeicherten Namen „Everyone“; auch ihre Beschreibung kommt aus der
  Übersetzung. (d14)

---

## 7 Barrierefreiheit

- **Kontrast ≥ 4,5:1** für Text in beiden Modi: Tokens (`design-tokens.spec.ts`), Löser
  (`features/puzzles/puzzle-contrast.spec.ts`), KidHub (`src-kidhub/app/kids-contrast.spec.ts`). Gesperrte
  Elemente nicht pauschal auf 55 % Deckkraft setzen (k-locked-contrast).
- **Rahmen von Eingabefeldern ≥ 3:1** gegen ihre Fläche in ClubHub und LeagueHub: eigene Farbe `--field-line`, Trennlinien
  und Kartenränder bleiben zart in `--line` (8.4, 8.5; `clubhub-styles.spec.ts`, LeagueHub `ui-sweep-layout.spec.ts`;
  d14-c-feldrahmen-kontrast, d16-l-feldrahmen-kontrast).
- **Reine Symbolknöpfe:** `[appIconLabel]="'…' | translate"` (`shared/icon-label/icon-label.directive.ts`) setzt
  Tooltip **und** `aria-label` — statt `matTooltip` (nicht zusätzlich, NG0309). Ist: 18× `appIconLabel` gegen
  262× `matTooltip` (oft mit Hand-`aria-label`). **Regel ab jetzt:** bei neuen und angefassten Symbolknöpfen
  `appIconLabel`.
- **Tippziele ≥ 44 px** (KidHub-Test `kids-targets.spec.ts`, `MIN_TARGET = 44`; Turnierkarten-Aktionen am Handy
  64×48; LeagueHub- und ClubHub-Fußlinks am Handy und bei grobem Zeiger in jeder Breite,
  `@media (pointer: coarse), (max-width: 640px)`, d16; ClubHub `.btn`). Kleinere Symbole vergrößern ihre Trefferfläche unsichtbar
  (`::after { inset: -6px }`, `@media (pointer: coarse)`); ClubHubs Textknöpfe `.btn-link` immer per `::after` auf ≥ 44 px
  Höhe, ohne die Zeile zu strecken.
- Ausnahme Genauigkeitstabelle (`game-review`): Unter grobem Zeiger sind Klassen-Symbole und Zähler 44 px hoch und reagieren auf der
  ganzen Zelle; die Breite bleibt die der Spalte, weil zehn Klassen nebeneinander stehen. (d16)
- Filter-Chips im Eröffnungs-Explorer unter grobem Zeiger: sichtbar 36 px, Trefferfläche 44 px über `::after`, 8 px Zeilenabstand.
  Datenbank-Umschalter und zugehöriger Filterknopf brechen nur gemeinsam um (`.db-group`). (d15)
- **Fokus sichtbar:** `:focus-visible` — LeagueHub/ClubHub global `outline: 3px solid var(--focus); outline-offset: 2px`;
  KidHub-Pillen `:focus-within`. `outline: none` nur mit Ersatz.
- **Zustände benennen:** Umschalter mit `aria-pressed`, Aufklapper mit `aria-expanded`, Zustandszeichen mit
  Klartext im `aria-label` (ClubHub-Anwesenheit ✓/✗, r2-c-attendance-da), Fehler mit `role="alert"`,
  versteckte Beschriftungen per `.sr-only`. Ein Umschalter trägt entweder einen festen Namen mit `aria-pressed` oder eine
  wechselnde Beschriftung, die die Handlung nennt, nie beides. (d16)
- **Reiter nicht `[disabled]`** (dort feuert kein Tooltip): wählbar lassen, Grund im Inhalt (r2-t-history-disabled-tab).
- Animationen respektieren `prefers-reduced-motion` und den E-Ink-Modus (3.6: keine Pflicht-Animationen, Bedeutung nie nur über Farbe).

---

## 8 Bereiche

### 8.1 RookHub (`src/`)

- **Endspieltrainer** (`/endgames`, 1.215.0): Übersicht als Kacheln (5.2) mit Figurenzeichen, Titel, einem Satz und einer leisen
  Fortschrittszeile. Übung = Brett links, EINE Karte rechts (am Handy darunter): Lage, Zugzahl, Knöpfe, Schalter, Fortschritt; die
  Zugliste steht darunter. Während der Partie kein Primärknopf; am Ende genau einer: nach dem Matt „Neue Stellung“, nach
  Remis „Zug zurücknehmen“ (weiterlernen vor neu anfangen), wurde das Matt schon früher vergeben „Ab dem Fehler noch einmal“ (1.220.4). Ausnahme
  50-Züge-Regel (1.220.4): „Dieselbe Stellung noch einmal“, denn ein einzelner Zug rettet dort nichts. Hauptknopf und Text raten immer dasselbe. Beim Patt sind die dem König verwehrten Felder eingekreist, der Text
  sagt dasselbe. Zurückgenommene Züge werden immer genannt. Viele markierte Felder auf einmal (gesperrte Felder, 1.216.0) = kleine
  Kreuze statt Kreise oder Flächen; Kreise bleiben für wenige, gemeinte Felder. Etappen einer Übung (1.217.0) = Umschalter über
  der Karte mit einem erklärenden Satz darunter, kein Untermenü. Kippt ein Zug das Ergebnis (1.218.0), hält die Übung an: Meldung als
  Kartenkopf mit Warnsymbol, Hauptknopf „Noch einmal versuchen“, daneben „Weiterspielen“. Meldung und
  Hauptknopf müssen ohne Scrollen zu sehen sein: Am Handy steht die Karte direkt unter dem Brett, die Umschalter darunter (1.220.4), das Brett lässt 400 px der
  Höhe frei; quer (ab 560 px Breite) steht sie daneben, unter 600 px Höhe wird das Brett so klein, dass es ganz im Bild steht (1.223.2). Unter 360 px Breite lässt es 440 px frei
  (320 × 640: 200 px, kleiner als dort nie, außer das Fenster ist schmaler; 1.224.1). Die Knöpfe stehen still, während der Bot zieht: Die Lagezeile hält den Platz ihres längeren Texts frei (1.224.1). Umschalter über der Karte nur ab 900 × 600 px;
  im Dokument steht die Karte immer davor. Wartet die Seite von selbst auf eine Datenquelle, bleiben Hinweis und „Erneut versuchen“ bis zur Antwort stehen, und der Fokus bewegt sich nicht. Schwarze
  Züge immer „1…Ke6“ (5.14). Umschaltergruppen brechen am Handy um; wirkt eine nicht, ist sie gesperrt und eine Hinweiszeile sagt warum.
  Anleitung (1.223.0): `mat-stroked-button` „So geht’s“ (`menu_book`) im Kopf neben dem Titel, immer mit Text, nie im ⋮. Unter 360 px steht er
  unter dem Titel. Dialog 760 px, am Handy und bei weniger als 600 px Höhe das ganze Fenster, die Zurück-Taste schließt nur ihn: Ziel, nummerierte Schritte (Diagramm 232 px links
  vom Text, am Handy darunter), Beispielbrett mit Kommentar und Zugliste, typische Fehler. Nur der Text rollt, „Schließen“ bleibt immer zu sehen (unter 600 px Höhe oben neben dem Titel).
  Das Beispielbrett passt samt Knöpfen in die sichtbare Höhe, quer stehen die Knöpfe daneben; Bretter mit Koordinaten auch unter 200 px, ohne Bedienung (Wischen rollt den Text) und
  ohne Vollbild. Markierungen grün, im Fehlerteil rot; schlechte Felder tragen überall ein rotes Kreuz statt eines Kreises. Ein Zug, der das Ergebnis kippt, trägt Symbol, „?“ und das Wort „Fehler“.
  Verschwindet ein Knopf, der den Fokus hatte, geht der Fokus auf die Lage in der Karte (1.220.4).
  Figurenzeichen beider Seiten sind Umrisse („♕ : ♖“): gefüllte sehen im dunklen Design wie weiße Figuren aus. Die Kacheln eines Abschnitts
  haben eine gemeinsame Textkante, ihre Fortschrittszeilen (`app-endgame-progress`) fluchten, Teile trennt „ · “ statt mehrerer Doppelpunkte.
  Das ? steht in der letzten Titelzeile direkt hinter dem Text, Umschalter sind am Touchgerät 44 px hoch (d15). Eigenschaften des Bots (1.220.0) sind Schalter unten in der Karte mit einer Hinweiszeile, solange sie an sind.
- **Gleichartige Übersichten** (`/repertoires`, `/courses`, künftig jede weitere Liste derselben Art; 1.058.0): EIN
  Aktualisieren-Banner (`app-reprocess-banner`, ohne hineingereichten Zusatz) samt Laufanzeige, EINE Markierung
  „braucht neuen Import“ an der Karte (`app-stale-badge`: (!) `error_outline` in `--rh-warn`, 18 px, 8 px neben dem
  Titel, Erklärung im Tooltip, Tipp schaltet ihn um; der Rat folgt der Herkunft: Chessable-Kurs mit RepCheck neu holen, Kurs aus einer
  PGN-Datei neu hochladen, d15; an einem Kurs, den man nicht verwaltet, rät er zu nichts, sondern sagt, dass ihn nur erneuern kann,
  wer ihn verwaltet, und dass man ihn weiter nutzen kann, d16), dieselben Karten-Symbole für dieselbe Bedeutung (geteilt
  `group`, Offline `cloud_download`/`cloud_done`, ⋮ `more_vert`) und dieselbe Ladeweise (Zwischenstand sofort,
  still nachladen: `core/user-list-snapshot.ts`). Dazu (d12) EIN Kopf, EIN Raster, EIN Kartentitel aus
  `src/_overview.scss`: `.overview-head` = Titel ⓘ | Suche | Knöpfe (ab 1 024 px eine Zeile, darunter die Suche als
  eigene volle Zeile), danach das Banner, dann die Liste; `.overview-grid` = 16 px Abstand, Spalten
  `minmax(300px, 1fr)`, ab 2 400 px `minmax(360px, 1fr)`; `.overview-card-title` = 1 rem, 600, Zeilenhöhe 1,35 (ab 2 400 px
  zweizeilig vor „…“); Seitenrand oben 16 px, `h1` am Handy 1,6 rem, im niedrigen Fenster 8 px bzw. 1,5 rem (d13); Übersichten mit eigenem Kopf
  (Aufgabenblätter, E-Books, Partien, Trainerstunden) nehmen dafür die Klasse `.overview-title`, vor dem Titel steht nirgends ein Symbol, und eine
  leere Knopfgruppe im Kopf hält keinen Platz frei: die Suche schließt bündig ab (d15); die Hilfe im Kopf von
  Repertoires, Kursen, Partien, Aufgabenblättern, E-Books und Trainerstunden, am Titel oder am Abschnittskopf,
  trägt das ⓘ (`icon="info_outline"`), Hilfe weiter unten auf der Seite das ? (5.11, d15); das ⓘ am Seitentitel steht auf allen Übersichten mit 4 px Abstand (sichtbar rund 8 px) auf Höhe
  der Großbuchstaben, Seiten mit eigenem Kopf nutzen dafür `.rh-nowrap` mit geschütztem Leerzeichen, der Ausgleich steht einmal in
  `src/_overview.scss` (d16); der Erklärsatz
  der Übersicht steht nur in diesem Symbol, sichtbar allenfalls im Leerzustand (Partienliste; 5.1, d15); „Leeres Blatt“ der
  Aufgabenblätter ist der gefüllte Hauptknopf rechts in der Titelzeile, auch am Handy (bis 380 px nur das Symbol), und fragt den Namen
  im Dialog ab, die Zwischenablage-Karte trägt nur Zwischenablage-Aktionen (d15);
  `.overview-section-head` = (Symbol) `h2` 1,05 rem/600 ⓘ, 10 px vor den Karten — die Erklärung eines Abschnitts steht im ⓘ,
  nie als Zeile darunter (d13); `.overview-card-meta` = Unterzeile der Karte, 0,8 rem, 400, 60 % der Textfarbe (d13);
  `.overview-card-primary` = gefüllte Hauptaktion, 32 px hoch, 0,82 rem, bündig mit dem Titel (d13); Kartensymbole immer in
  Materials Maß 40/24 px, keine eigene Größe je Karte (d13). Offline-Schalter als **Kartensymbol** neben ⋮ (nicht im Menü); der Titel wächst nicht über
  seinen Text, das (!) steht 8 px dahinter. Kein Kopieren und kein Eigenbau je Seite; abweichende Sonderfälle
  stehen als Satz an der Karte, nicht als zweite Zeile im Banner. Wache: `features/overview-consistency.spec.ts`;
  der Design-Check vergleicht beide Seiten nebeneinander (Skill `ui-design-check`, Prüfpunkt „Konsistenz
  gleichartiger Seiten“).
- Material 22 (M3, Azure), dunkel als Vorgabe, `ThemeService` (3.1). Navbar (`shell/navbar.component.ts`, Messung in `shared/navbar/nav-edge.ts`): ≤ 768 px
  Hamburger; abgemeldet ≤ 480 px nur „Anmelden“ (gefüllt) und ☰ (0.740.0), breiter „Anmelden“ als Textknopf und
  „Konto anlegen“ gefüllt. Ausnahme öffentliche Startseite (`/`, `/de`): dort tritt die Leiste zurück, siehe „Öffentliche Startseite“ (d16). Fußzeile (`shared/app-footer/`) bleibt auf
  kurzen Seiten unten; Links ≥ 44 px.
- **Katalog** `/catalog` (1.228.0): eine Zeile je Kurs bzw. Repertoire: Symbol, Name, Videolänge (Symbol `smart_display` +
  „45 min“ / „3 h 20 min“, leise, nur wenn es Videos gibt; Tooltip und Vorleser nennen die Zahl der Videos), Besitzer, Knopf.
  Unter 600 px steht der Name in einer eigenen Zeile und bricht um; darunter links Videolänge und Besitzer untereinander, rechts
  der Knopf. Unter 360 px bekommt der Knopf eine eigene Zeile (1.228.1).
  Der Name bricht auf jeder Breite um, nie „…“ und kein Tooltip. Ab 600 px sind einzeilige Zeilen gleich hoch (58 px, E-Ink 60 px); Videolänge,
  Besitzer und Knopf bzw. Abzeichen stehen in gemeinsamen Spalten (`subgrid`; ohne `subgrid`, z. B. Chromium 111, je Zeile ein eigener
  Flex-Kasten). **Freigabenverwaltung:** Klappknopf in einer `h2` in der Größe des Kartentitels, Abschnitte `h3` (1,1 rem), Unterabschnitt `h4`
  (1 rem). Gefüllt ist nur eine Art Hauptaktion: bei offenen Anforderungen „Genehmigen“, sonst „Speichern“; „Zu meinen Kursen“ ist umrandet,
  solange die Verwaltung offen ist. (d16)
- **Jahresrückblick** `/year-review`, `/year/:token` (1.158.0, Doku `docs/frontend/jahresrueckblick.md`): **Ausnahme** von 3.1/3.2 nur für die
  Folien selbst — schwarzer Grund, feste Farben (Orange `#f58a1f`, Rot, Grün, Blau, Creme), Barlow Condensed, Noto Serif mit
  japanischen Überschriften als Zierde, in hell und dunkel gleich. Alles drumherum (Kopf, Knöpfe, Dialog, Link) ist normales RookHub.
  Segmentleiste (24 px Trefferfläche), Wischen, Pfeiltasten, Zurück/Weiter mit „n / 11“. Format (16:9, quadratisch, hochkant) = das, das die Bühne
  am besten füllt; beim Ändern der Größe wird umgeschaltet, die Folie bleibt (1.163.0).
  Aufbau-Bewegung nur an der Grafik, 0,9 s, nie bei `prefers-reduced-motion` oder E-Ink. Folien ohne Daten entfallen; eigene
  Angaben werden dort nicht gekennzeichnet (1.162.2), erkennbar sind sie nur im Dialog „Eigene Angaben“.
  Einstieg: Link-Karte auf `/stats` immer, auf dem Dashboard nur Dezember und Januar.
  Ausschalten des Links fragt nach (der alte Link ist danach tot).
  Gesperrte Knöpfe der schwarzen Bühne: durchsichtige Fläche, Schrift und gestrichelter Rahmen in `color-mix(in srgb, var(--yr-accent) 72%, black)`
  (mindestens 4,5:1), nie per Deckkraft; in E-Ink volle Akzentfarbe mit gestricheltem Umriss. Zeiten je Quelle stehen mit Stunden und Minuten ohne führende Null, nur
  die Kachel im Überblick rundet auf Stunden. Die stärkste Stunde folgt der Sprache („20:00“, englisch „8:00 PM“). Passt der Text neben der großen Zahl nicht, werden beide kleiner, gekürzt wird er nicht. (d16)
  **GIF** (1.166.0): über den einzelnen Bildern ein Eintrag „Folien als GIF“ mit Teilen/Speichern, folgt dem Umschalter Story/Quadrat; während des
  Rechnens Balken und „n von 11 Folien“, Knöpfe gesperrt. Darunter je Folie ein Auswahl-Chip (5.9, am Touchgerät 44 px hoch), „n von 11 Folien gewählt“ und „Alle wählen“,
  sobald eine fehlt (1.167.0). „Teilen“ steht bei GIF und Bildern immer als Hauptknopf vor „Speichern“; ohne Teilen-Menü kopiert es das Bild bzw. speichert die Datei und sagt es. Harte Wechsel, 3 s je Folie, Titelblatt 2 s.
  **Öffentlicher Link** (1.162.3): nur die Folien als schwarze Bühne zwischen Kopf- und Fußzeile, genau fensterhoch, ohne Seiten-Scroll,
  ohne „Bilder zum Teilen“. Startet auf der ersten Folie, blättert nur von Hand: Punkte unten in der Mitte (aktiver Punkt breit,
  44 px hoch), ab 800 px „Zurück“/„Weiter“ rechts unten und Pfeile am Rand, darunter Pfeile neben den Punkten. Nach der letzten Folie kommt nichts; Gäste sehen dort
  „Konto anlegen“.
  **Titelblatt** (1.165.0): EVA-Einhorn als Bild, groß am rechten Rand, daneben ein schwaches dunkles Wabenraster. Violett gibt es nur dort und am
  kleinen Neon-Springer der Vorschaukarte. Es überdeckt samt Horn nie Titel, Name oder Adresse und wird nie angeschnitten. App-Symbol und Logo von RookHub bleiben davon getrennt.
  **Link-Vorschau** (1.163.0): eigene Karte 1200 × 630 im Stil der Folien statt Brett und Textzeilen, Trainingsstunden als rote Uhr, höchstens
  fünf Angaben, kleinste Schrift 40 px, 60 px Rand; was fehlt, entfällt ohne Lücke.
- **RepCheck-Abschiedsseite** `/repcheck/bye` (1.181.0, öffentlich, nicht im Menü; Doku `docs/frontend/repcheck-trichter.md`):
  EINE ruhige Karte ≤ 560 px mittig, `h1` „Danke …“, ein Satz, Gründe als `mat-radio-group` untereinander (je ≥ 44 px), Freitext
  `outline` mit Zähler „n / 500“ rechts im `mat-hint`, „Absenden“ als einziger Primärknopf rechts; Absenden ohne Grund und Text
  sperrt nicht, sondern sagt den Grund als leise Zeile (5.4). Senden gescheitert → rote Zeile über dem Knopf (`--rh-error`,
  `role="alert"`), Eingabe bleibt. Danach Dank-Zustand mit goldenem Herz (`app-gold-icon`, 56 px, 3.5) mittig über dem Text (d16) an derselben Stelle; Datenschutz-Satz
  mit Schloss klein darunter, Link „Zu RookHub“. Sprache aus `?l=` nur angezeigt, nicht gespeichert.
- **Admin „RepCheck-Trichter“** (Reiter `?tab=repcheck`, 1.181.0): Filter auf jeder Breite zugeklappt hinter
  „Filter ▾“ mit Anzahl, abweichende Werte als Chips daneben (4.6 Nr. 7; von/bis zählt als ein Filter, die letzten 90 Tage sind die
  Vorgabe und kein Filter; d15). Im Kasten Datum von/bis `app-iso-date-field`, Konto/Gast als `mat-button-toggle-group`, Browser als
  `mat-select`; jede Änderung lädt sofort, Daten bleiben stehen, ein Balken zeigt das Nachladen. Trichter als Raster Beschriftung | Balken | Zahl | Prozent (Prozent von
  „verbunden“, `formatPct`), Balken Primärfarbe, „deinstalliert“ in `--rh-warn`; unter 600 px Containerbreite (4.3)
  Balken in eigener Zeile. Nutzertabelle im Scrollkasten (`rh-scroll-hint-x`, `min-width`, erste Spalte klebt, 4.4),
  erreichte Stufe = `check_circle` in `--rh-success` mit Zeitpunkt im Tooltip, sonst „–“; Gäste als `.chip` in
  `--rh-info`, Sortierung „Verbunden“ über einen Kopf-Knopf mit Pfeil und `aria-sort`. Gründe als umrandete Pillen mit
  Zähler, Freitexte als Liste mit `.rh-dots`-Kopfzeile.
- **Trainerstunden** `/training-videos` (0.986.0, privat, Menüpunkt Admin-Stufe; Doku `docs/frontend/trainerstunden.md`):
  Über der Liste ein Umschalter (`mat-button-toggle-group`, ≥ 44 px) „Private Partien (n)“ / „Allgemeine Partien (n)“
  mit einem Satz darunter, was die Gruppe enthält (0.988.0); leere Gruppe = eigener Leersatz, nie gesperrt.
  Einleitung nur im ⓘ am Titel; unter 600 px stehen „Notizbuch“/„Fragen-Satz“ als Symbolknöpfe (44 px, Name im
  `aria-label`) in der Titelzeile, „Suchen“/„Brett aufbauen“ ebenso neben dem Suchfeld (d13-rk-trainerstunden-liste-vorlauf).
  Liste als gleich hohe Karten (5.2) — Datum `mediumDate` als Titel mit „· Teil“ in normaler Stärke, Meta `.rh-dots` (Dauer h:mm:ss `tabular-nums`,
  „18 Stellungen“, „ohne Video“), Zusammenfassung über `appClampMore` auf 3 Zeilen, Partien „Weiß – Schwarz“ + Art als
  `.chip`; genau eine Primäraktion „Ansehen“, daneben „Nachspielen“ umrandet. Zuerst 12 Karten, der Rest über den
  umrandeten Knopf „Alle n zeigen“; der Zustand steht in der Adresse (`?all=1`), ein Wechsel des Teils klappt wieder ein (d16). Suche über der Liste: EIN Feld „Wort oder
  FEN“ (FEN wird erkannt) + „Suchen“ + „Brett aufbauen“ (Stellungs-Editor im Dialog, Muster E-Book); gesuchte Stellung
  als Mini-Brett 160 px + Zugrecht, nie als rohe FEN (5.12). Treffer als umrandete Zeilen: Datum · ▶ Zeit · Partie,
  Ausschnitt, Textknöpfe „Ansehen“ / „Nachspielen ab hier“ (≥ 44 px); „anderes Zugrecht“ als Zustands-Chip.
  **Teilen** (Wunsch 2026-11-17): unter der Stunde ein Abschnitt „Teilen“ mit Trennlinie oben — ein Satz, was der Gast
  sieht und was privat bleibt; Frist als `mat-button-toggle-group` (1 / 7 / 30 Tage, Vorgabe 7) + „Link erstellen“ als
  einzige Primäraktion (kopiert gleich); aktive Links als umrandete Zeilen: „Gültig bis …“ (`medium`, `tabular-nums`),
  der Link als umbrechender `code`, „Kopieren“ umrandet + „Widerrufen“ als Textknopf (Rückfrage, ≥ 44 px). Gast-Ansicht
  `/tl/:token`: dieselbe Seite ohne Zurück-Pfeil, Teil-Wechsel, „Partie öffnen“ und Teilen, dafür ein grauer Satz „nur zum
  Ansehen“; abgelaufen/widerrufen = zentrierte Leerseite mit `link_off`-Symbol, Titel „Link abgelaufen“ und einem Satz.
  **Video + Segmentliste** (Stundenseite): natives `<video controls preload="metadata">` (volle Breite, ≤ 70vh), darunter
  das Brett (≤ 420 px) mit der Stellung des gewählten bzw. gerade laufenden Segments, darunter Zug/Kommentar/Zitat;
  die Segmentliste als Knöpfe (Zeit, Zug über `| san`, Schlagwörter als `.chip`, Kommentar), gewählt = 2-px-Akzentrahmen
  + Fläche + `aria-current` (E-Ink: Innenrahmen + fett, nie nur Farbe). Ab 900 px zwei Spalten (Video/Brett | Liste),
  die Liste scrollt dort in ihrem Kasten (Weiterscroll-Schatten unten, d13) und folgt dem Video nur in sich (nie die Seite, 5.3); der Kasten reicht
  mindestens bis zur Unterkante der Spalte mit Video und Brett (gemessen, `--media-height`), am hohen Fenster bis zu dessen Unterkante (d16); darunter
  einspaltig ohne eigenen Kasten.
  Ohne Video ein Satz statt des Players. **Sprecher** (Wunsch 2026-11-17, nur wenn Sprecherwechsel da sind): direkt
  unter dem Video eine 8-px-Leiste (Touch 12 px, Klick springt, `aria-hidden`) mit den Beiträgen in zwei Tönen —
  Akzent voll / Akzent 35 % (in Graustufen unterscheidbar); darunter links die Legende (Farbfeld + Name, der gerade
  Sprechende fett), rechts ⏮ als Symbolknopf „Zum Anfang des Redebeitrags“ und „Nächster Sprecher“ (`skip_next`,
  umrandet, Tooltip „Nächster Sprecher: Name ab Zeit“). Keine Tastenkürzel (die Seite hat keine). **Nachspielen**: Kopf mit Zurück-Pfeil, Titel, Schalter „Nur Falsche
  wiederholen“; „Stellung 4 / 18“ und Partie-Kopf beim Partiewechsel; Brett (≤ 480 px, zur Seite am Zug gedreht) |
  Seitenspalte ab 900 px. Aufgabe: Satz (Frage bzw. „Welcher Zug …?“), Meldung als umrandete Zeile mit Text (richtig
  `--rh-success`, falsch `--rh-error`, Bedeutung im Text), „Hinweis“ (Kreis um die Figur + Satz mit Feld), „Auflösen“
  (Pfeil, zählt falsch), „Überspringen“ als Textknopf; danach „Weiter“ als einzige Primäraktion. **Ausschnitt-Player
  „Erklärung hören“**: ein umrandeter Knopf (Text wechselt zu „Anhalten“, `aria-pressed`), Zeitspanne daneben,
  Schalter „Nur Ton“ (Bild aus, Ton läuft; Vorgabe AN im E-Ink-Modus), kompaktes Video ≤ 360 px nur bei „nur Ton“ aus;
  hält am Ende des Ausschnitts selbst an. Endbild: ✓/✗-Zähler als Text, „Falsche wiederholen“ primär.
  **Trainerkommentar an der Partie** (`/games/:id`, nur eigene Partie): eigene Karte im Reiter „Nachschlagen“, früher in der Seitenspalte VOR den
  Repertoires, sichtbar getrennt von der Engine-Erklärung („Warum war das ein Fehler?“, 💬) — Rahmen `--mat-sys-outline`,
  4-px-Kante + 6-%-Fläche `--rh-info`, Überschrift „🎓 Trainerkommentar · Datum“; Nebenvariante mit eigenem Mini-Brett
  (120 px); Links „▶ im Video ab 0:12:10“ (nur mit Video) und „Nachspielen“. Darüber eine leise Sprungzeile
  „Trainerkommentare zu 1.e4 4…Ld7 …“ (Textknöpfe, Zug am Brett fett + durchgezogen unterstrichen, `pointer: coarse`
  44 px). Ohne Kommentar zur Partie: gar nichts (kein Leersatz).
  **Trainer-Notizbuch** (`/training-videos/notebook`, 0.987.0; Kopf mit Zurück-Pfeil, Link „Notizbuch“ umrandet im
  Kopf der Liste vor „Fragen-Satz“): drei Abschnitte mit `h2` — „Sagt er immer wieder“ (umrandete Zeilen: „in 4
  Stunden“ fett + Kategorie als `.chip`, stellvertretender Satz halbfett, Textknopf „Alle n zeigen“ klappt die Stellen
  darunter auf), „Eröffnungsempfehlungen“ (Zeile mit Mini-Brett 160 px, zur Seite am Zug gedreht, daneben Notiz und
  Repertoire-Satz mit 📖-Symbol „Im Repertoire „X“: **Sd2, Sc3**“ bzw. leise „Kommt in deinem Repertoire nicht vor.“ —
  ohne eigenes Repertoire keine Zeile; Textknöpfe „Im Repertoire öffnen“ / „Im Analysebrett öffnen“; erst 6, dann „Alle
  n zeigen“ umrandet) und „Alle Notizen“: Suchfeld + „Suchen“ umrandet + zwei Auswahlfelder (Art, Partie) in einer
  umbrechenden Zeile, Kategorien als `mat-chip-listbox` mit „(Anzahl)“ als Reiter (nie leere Reiter), darunter je Stunde
  ein `h3` (Datum, Link zur Stunde) und die Notizen als Zeilen mit Trennlinie: Satz, `.rh-dots`-Meta (Partie als Link +
  Art-`.chip`), Textknöpfe „▶ Anhören“ (≥ 44 px, wird zu „Schließen“) und „Rohzitat“ — beide klappen nur unter IHRER
  Notiz auf (Ausschnitt-Player wie im Nachspielen, startet sofort; Zitat als `<blockquote>` mit 3-px-Kante, `<q>` setzt
  die Anführungszeichen der Sprache). Keine Primäraktion auf der Seite (reines Nachschlagen).
  Lange Listen gekürzt (d13-rk-notizbuch-zu-lang): zuerst 6 Themen, 6 Eröffnungen, 15 Notizen je Kategorie, darunter „Alle
  n zeigen“ umrandet; ein Wechsel von Kategorie, Filter oder Suche kürzt die Notizen wieder, die Reiter nennen die volle Zahl.
- „RookHub weltweit“ `/visitors` (0.982.0, anfangs „Besucher-Herkunft“): Seitenkopf + ein Satz; Kennzahlen als Zahlenreihe (`dl`, Zahl 1.75rem
  halbfett `tabular-nums`, Beschriftung darunter 0.85rem/60 %) — die Hauptzahl heißt „Eindeutige Benutzer“, ohne
  Zeitraum-Zusatz. **Flächenkarte in fünf Stufen** aus dem Akzent: `color-mix(--mat-sys-primary 30/46/62/80/100 %,
  --mat-sys-surface)`, „kein Wert“ = 12 % `--mat-sys-on-surface`; Stufe logarithmisch gegen den größten Wert des
  Ausschnitts (`visitorStep`). Farbe ist nie alleiniger Träger: die Zahl steht in der Rangliste (echte `<table>` mit
  Balken unter dem Namen), am Mauszeiger und nach Antippen in der Zeile unter der Karte (`aria-live`); Skala
  „wenige … viele“ unter der Karte. Karte `role="img"` mit `aria-label` — sie ist Zeiger-Ergänzung, die Bedienung per
  Tastatur läuft über die Chips und die Tabelle. Kontinent-Wahl und Admin-Filter als `mat-chip-listbox` (einfach,
  `required`), Zustand in der URL (`?continent=`, Admin `?days=&surface=`); die Admin-Filter unter 600 px zugeklappt hinter
  „Filter ▾“ mit Zahl rechts in der Titelzeile, abweichende Werte als Chips unter dem Satz (4.6 Nr. 7, d13, d15); in der
  Kontinent-Ansicht ab 600 px zusätzlich ein Knopf „Zurück zur Welt“ vor den Chips, darunter genügt der Chip „Welt“; Länder anderer
  Kontinente blass (5 %). Unter 600 px stehen die Erdteil-Chips in EINER seitlich wischbaren Zeile (eigener Rollkasten mit
  `rh-scroll-hint-x`, der gewählte Chip rollt in die Mitte); ab 860 px Seitenbreite teilen sich Chips und Kennzahlen eine umbrechende
  Zeile. Die Karte beginnt damit am Handy und am Laptop bei höchstens 40 % der Höhe (4.6 Nr. 3, d15); in niedrigen Fenstern (bis 768 px breit und 720 px hoch) schrumpfen dafür die Abstände davor (d16). Karte neben Rangliste per
  **Containerabfrage** ab 860 px Seitenbreite (4.3), darunter untereinander; Kartenhöhe ≤ min(70vh, 560 px). Die
  Filterleiste sieht nur der Admin (der Server verwirft die Parameter anderer Konten). Leer: eine Leerkarte mit einem
  Satz (5.10). E-Ink: dieselben Stufen als Helligkeitstreppe Weiß → 22 → 36 → 58 → 80 % → Schwarz aus den
  Flächen-Tokens, Ländergrenzen als Linien, Auswahl gestrichelt umrandet, Balken dunkel auf umrandeter Bahn.
- Partienliste, Weg zurück (1.244.1): Der Zurück-Pfeil einer Partie führt in die Lasche, aus der man kam, samt „Nur meine Partien“.
- Partienliste `/games`: Listen-Seite nach 5.3. Reiter „Alle | Online | Am Brett“ (`?kind=`, Zahl des ganzen Kontos), nur wenn das Konto Partien
  hat. Leerer Reiter: ein Satz mit dem Weg dorthin (`.kind-empty`), nicht die Leerkarte des Kontos (5.10). Erklärsatz bei gefüllter Liste im
  ⓘ am Titel (leer: sichtbar).
  Zeile: beide Spieler untereinander, das Ergebnis je Seite davor, der eigene Name fett; Quelle = Turnier, sonst Plattform und Modus, darunter
  gedämpft Liga/Jahrgang (soweit das Turnier sie nicht nennt) und eigene Tags; Zeit, Genauigkeit „81 · 76 %“, Züge, Datum, Zusammenfassung
  (`article` als Link, `hourglass_top` ohne Knopf).
  Knopf der Zeile: „Analysieren“ (umrandet) → Prozent → „Fehler“ (umrandet, solange nie nachgespielt; getönt bei offenen Fehlern; startet
  das Nachspielen der eigenen Seite) → „✓ Fehler nachgespielt“. Ohne freie Engine und ohne bekannte eigene Seite kein Knopf; der Hinweis
  „keine Engine frei“ steht einmal über der Liste, am Handy darunter.
  Unter 1100 px entfallen Zeit und Züge, der Knopf zeigt nur sein Symbol (voller Name im aria-label). Am Handy steht unter den Namen
  „Datum · Quelle · Genauigkeit“, ohne Analyse statt ihrer die Zugzahl; die Zusammenfassung ist dort ein Eintrag im ⋮.
  Filter: „Nur meine Partien“ (`?mine=1`, gilt in allen Reitern), „Nur Partien mit offenen Fehlern“, Plattform/Liga, Modus/Jahrgang, Tags.
  Hat die Partie eine eigene Analyse, steht „Eigene Analyse“ vorn in der gedämpften Zeile (am Handy hinten in der Metazeile); das ⋮ bietet dann
  zusätzlich „PGN mit Analyse herunterladen“ (`account_tree`) direkt unter „PGN herunterladen“, auch auf der Partieseite.
- Analyse-Aufträge `/analysis/jobs` (1.108.0): „Versteckte Aufträge einblenden“ (ohne Klammer, am Handy einzeilig) als `mat-checkbox` unter dem
  Einleitungssatz, das ? direkt dahinter (U+00A0); welche Aufträge gemeint sind, steht nur dort (d16). Vorgabe aus, je Gerät gemerkt (`localStorage rookhub_analysis_jobs_show_hidden`).
  Eingeblendete Aufträge tragen ihre Art als umrandete Pille hinter dem Status (nicht farbig — der Status behält die
  Farbe) und darunter eine gedämpfte `.rh-dots`-Zeile mit Herkunft, Zug und Link zum Vergleich bzw. zur Partie-Analyse.
  Kein Löschknopf (leerer 40-px-Platz, die Knöpfe springen nicht), aufgeklappt ein Satz, warum.
- Dashboard: neue Kacheln nicht in `DEFAULT_VISIBLE`; angepinnte Kurse in eigener breiter Zeile (r2-rk-dash-stretch).
  **Jede Kachel ist als Ganzes klickbar** (5.2, 0.997.0): die Fläche gehört der ersten Aktion der Kachel (Puzzles: „Puzzles
  lösen“; „Tagespuzzle“ und „Endlos“ bleiben eigene Ziele), die Aktionen sind echte Links. Bei den angepinnten Kursen
  ist jede Kurs-Zeile die Einheit (Ziel = Kursname → Kurs-Detailseite; „Der Reihe nach“/„Zufällig“ eigene Ziele), die
  Sammel-Kachel selbst führt nirgends hin; die Uhr-Kachel (Bedienfeld) ist keine klickbare Kachel. Woodpecker: Zyklus
  läuft → „Weiter lösen“, Pause → „Zur Übersicht“, bereit → die Fläche führt wie der Name zur Übersicht („Zyklus N
  starten“ ändert Daten und bleibt dem Knopf vorbehalten). Im Anpassen-Modus ist keine Kachel klickbar; die Steuerleiste
  (`.tile-controls`: Griff, Auf/Ab, Auge) steht dort in einer eigenen Zeile über dem Kachelkopf, nie über dem Text. Ausgeblendete Kacheln
  (`.tile-off`) erkennt man an gestricheltem Rahmen, flacher Fläche und `visibility_off`, nicht an Deckkraft: Text (`--mat-sys-on-surface-variant`)
  und Knöpfe bleiben lesbar; auch gedämpfter Text im Inhalt hält 4,5:1 (d15).
  **LeagueHub-Kachel** (0.983.0): dritte Ausnahme in `DEFAULT_VISIBLE` (am Ende) — es gibt sie nur für Konten mit
  `league.view` und nur, wo sich die LeagueHub-Adresse bilden lässt; Symbol `shield`, Titel „LeagueHub“, ein Satz, genau
  ein Knopf „LeagueHub öffnen“ mit `open_in_new` (verlässt RookHub, Sprung mit Anmelde-Übergabe). Im Menü steht
  „LeagueHub“ unter „Community“ direkt nach „Turniere“, ebenfalls mit `open_in_new`; darunter „ClubHub“ (nur mit
  `club.manage` oder `club.trainer`, ohne Kachel). Kacheln, die auf eine andere
  Oberfläche führen, tragen dieses Symbol im Knopf; Kacheln mit Router-Ziel bleiben ohne.
  Ausnahme sind Kacheln, die nur mit eigenen Daten erscheinen (angepinnte Kurse, Woodpecker): sie stehen in
  `DEFAULT_VISIBLE`, sind ohne Daten aber unsichtbar und zeigen sich nur im Anpassen-Modus (dort mit einem Leer-Satz),
  damit man sie vorab einordnen kann. **Woodpecker-Kachel** (0.955.0, `features/dashboard/woodpecker-tile.component.ts`):
  das laufende Training (nicht abgeschlossen; bei mehreren das zuletzt bewegte), Untertitel „Zyklus N von 7 · Status“
  (`.sub-part`), darunter der Name (bis zwei Zeilen), in Zyklus 1 „Satz: n Aufgaben von N“, ab Zyklus 2 „n von N
  erledigt“ mit 6-px-Balken, dann „noch N Tage“ bzw. „Frist überschritten“ (`--rh-warn`), darunter seit 0.993.0 das
  Tagesziel als eigene leise Zeile (0,85 rem; „Heute: 23 von 45“ bzw. grüner Haken + „Tagesziel erreicht“, Baustein
  aus 5.12; nur solange der Zyklus läuft und die Frist nicht vorbei ist) und direkt darunter seit 0.994.0 der
  Zeitplan als weitere leise Zeile („Zeitplan: noch 12 bis 57 %“ bzw. grüner Haken + „Im Zeitplan“ + „57 %“, Baustein
  aus 5.12; ab Zyklus 2, auch nach der Frist); genau eine Aktion: „Weiter
  lösen“ (Kurs-Löser, gefüllt), bereit → „Zyklus N starten“ (gefüllt, startet den Zyklus direkt und springt in den Löser;
  während des Aufrufs gesperrt mit 16-px-Spinner statt Symbol, Fehler als Snackbar mit dem API-Grund; seit 0.958.0,
  vorher „Zur Übersicht“), Pause → Pause-Satz + Textknopf „Zur Übersicht“. Daneben seit 1.125.0 der Rahmenknopf
  „Statistik“ (`bar_chart`, ab dem ersten Versuch; bricht schmal in die nächste Zeile um). Kein Prozent-Text; nur mit Menüpunkt
  `woodpecker`. Archivierte Trainings erscheinen nie; einen Hinweis „+N weitere“ gibt es nicht (es gibt nur ein aktives
  Training, Nutzerentscheidung 10.11.).
- Löser: Aktionen über `PuzzleActionBarComponent`; Spielweise per `SolveModeService` (einmal je Bereich, für
  Kurse je Kurs; „für alle Puzzle-Bereiche übernehmen“).
- Admin-Seiten: 1400 px, Tabellen mit Karten-Fassung am Handy; Admins werden zu ihren Konversationen geführt.
- Spielervorbereitung: die Spielerkarte stammt aus LeagueHub (`features/prep/prep-card.scss`, eigenes Style-Bündel
  `prep-card`), ihre Variablen werden auf Material-Rollen abgebildet (`--ink: var(--mat-sys-on-surface)` …);
  Bedienelemente sprechen in RookHub Material (r2-rg-prep-style).
  Ihre Texte, Notation, Datum und Prozent folgen der Oberflächensprache (Abschnitt 6, e1-rk-prep-card-german).
- Spielervorbereitung, Ladestand (1.050.0): geladen wird in der Vorgabe alles bis zur Obergrenze. Sind alle Partien da,
  bleibt es die leise Zeile (z1-rk-prep-vorlauf). Fehlen ältere, wird die Zeile deutlich, aber kein Kasten: Symbol `warning`
  und Text in `--rh-warn`, Schrift 500, „Nur die jüngsten X von Y Partien … (seit Datum) — ältere fehlen in Karte,
  Eröffnungsbaum und Trainingslinien“; derselbe Hinweis steht in den Trainingslinien direkt über „Trainings-Repertoire
  anlegen“ (Randstrich + Text in Warnfarbe). „Alle laden“ gibt es nur noch, wenn die Vorgabe-Grenze kleiner eingestellt ist
  als die Obergrenze.
- Spielervorbereitung, Partie nachspielen (1.241.1): „Zurück“ (Knopf „Zurück zur Karte“ und Browser) führt zur Karte an dieselbe
  Stelle der Partienliste, Fokus auf der angeklickten Zeile.
- Spielervorbereitung, Suchseite `/prep` (0.995.0): unter dem Suchfeld steht — nur solange NICHT gesucht wird (Feld leer
  oder unter zwei Zeichen) — der Abschnitt „Frühere Vorbereitungen“ (`h2` 1,1 rem): die eigenen „Prep: …“-Repertoires,
  jüngste zuerst, je Gegner eine Zeile im Stil der Trefferliste. Zeile = Name, darunter die Meta-Zeile als `.rh-dots`
  (5.13): „Vorbereitet am <mediumDate>“, eigene Farbe („ich mit Weiß“), dann Partien · Jahre · „Elo bis …“ wie beim
  Treffer. Zugeordneter Gegner → Link auf `/prep/<id>`; nicht eindeutig zugeordnet → `<button>`, der das Suchfeld mit dem
  Namen füllt und sofort sucht, Meta-Zeile endet dann mit Lupe + „Spieler suchen“ statt der Kennzahlen. Rechts je Zeile
  der Symbolknopf `library_books` zum Trainings-Repertoire (5.3 „Listenzeile mit zweitem Ziel“). Sobald gesucht wird,
  weicht der Abschnitt den Treffern. Ohne Vorbereitungen gibt es ihn gar nicht (kein Leerzustand-Satz — die Hauptsache
  der Seite ist die Suche); scheitert das Laden, stehen Überschrift + `app-load-error` mit „Erneut versuchen“ (5.10), nie
  nichts. Kein Ladekreis — die Liste erscheint, wenn sie da ist. Der Hinweis unter dem Suchfeld läuft mit
  `subscriptSizing="dynamic"` (5.8), damit seine zweite Zeile am Handy nicht auf der Überschrift liegt.
- E-Book-Bibliothek (`features/ebooks/`, 0.764.0): Karten als **Regal** — Titelbild im Verhältnis 2:3 oben (ohne Bild:
  Symbol + Titel auf getönter Fläche), Lesestand als dünner Balken an der Bildunterkante, Titel zweizeilig mit „…“,
  Formate/Seitenzahl/Sichtbarkeit als `.chip`-Abzeichen, Aktionszeile unten (Hauptaktion links, ⋮ rechts); Raster
  `repeat(auto-fill, minmax(170px, 1fr))`, am Handy 150 px. Titelbild **nie beschneiden** (`object-fit: contain` auf der
  getönten Fläche, d9). Gast-Banner: ein Satz, am Handy einzeilig gebaut („Anmelden“ rechts in derselben Zeile, d9). Filter-Chips (`.eb-chip`, `aria-pressed`) wie 5.9. Der Leser
  ist ein Sonderlayout (4.5): Werkzeugleiste + Seiten in der Resthöhe, eigener Scrollkasten, Seiten auf dunklem Grund.
  Mit erkannten Diagrammen zweispaltig: Buch links, Brett rechts (`clamp(300px, 32vw, 460px)`); unter 900 px Brett als
  Vollbild über dem Buch (0.780.2; vorher Leiste unten, 0.766.0), erst nach dem ersten Doppelklick, Kopf mit ‹ › und Schließen
  klebt oben, Escape schließt. Der Trenner dazwischen ist ziehbar (8-px-Griff, 44-px-Trefferfläche,
  ←/→, Doppelklick = Standard; 0.770.0). Diagrammzonen zeigen sich erst beim Überfahren/Fokus — an Touchgeräten
  (`hover: none`) dauerhaft gestrichelt; unter 900 px steht in der Leiste ein Knopf „▦ N“, der das Brett aufklappt (c1).
  Regal: Hauptknopf füllt die Aktionszeile bis ans ⋮ (d15), einzeilig („Weiter“, Seite im Namen; Download am Handy nur Symbol);
  Filter (Schlagwörter, Sprache, Elo-Spanne) auf JEDER Breite in einer Filter-Komponente hinter „Filter ▾“ mit Zahl der
  aktiven Filter, zugeklappt aktive Filter als Chips (0.877.0); darin Schlagwörter zugeklappt die 8 häufigsten + „Alle
  Schlagwörter (n)“, aufgeklappt nach angezeigter Beschriftung sortiert; Sortierung und „Meine Uploads“ ebenfalls hinter
  „Filter ▾“, auf jeder Breite (0.877.2); über dem Regal eine leise Gesamtzeile „N Bücher · M Dateien (Formate)“; ohne Bücher keine
  Filterzeile; gefiltert leer → „Filter zurücksetzen“. In der Autorenzeile
  wird nur der Autor gekürzt (mit „…“, das Jahr schließt direkt an), nie das Jahr; der Platzhalter „Unknown“ gilt wie ein leeres Feld (`ebookAuthor`),
  ohne Autor steht nur das Jahr da, ohne Trennpunkt und ohne Autor-Filter (d16); Zahlen tragen den Tausendertrenner (5.13). Gibt es nur eine lesbare Sprache, heißt der
  Vorgabe-Chip „<Sprache> + übersetzte“ (d15). Leser: 404/403 = „gibt es nicht“ + „Zurück zur Bibliothek“, keine
  App-Fußzeile (Seite genau fensterhoch).
  **EINE Leiste oben (0.785.x):** ist das Buch geladen, setzt der Leser `body.nav-docked` — die App-Kopfleiste verliert Logo
  und Hintergrund und dockt als 48 px hoher Block oben rechts auf der Leser-Leiste an (dieselbe Instanz, Glocke/☰/Vollbild
  unverändert, Gast ohne die Text-Links Puzzles/Analyse); die Leser-Leiste ist 48 px hoch und hält rechts die gemessene
  Breite der Kopfleiste frei (`--rh-nav-w`), am Handy in ihrer Titelzeile. Unter 1100 px stehen „Inhalt“ und Schrift/Zoom im ⋮
  des Lesers (oben, `.rd-more-narrow`), der Titel behält ab 600 px `min(11rem, 28vw)`, Gäste sehen angedockt nur „Anmelden“
  („Konto anlegen“ im ☰; d9). Lade-/Fehlerzustände behalten die normale
  Kopfleiste. Andere Seiten mit eigener Werkzeugleiste dürfen `nav-docked` genauso nutzen.
  Brett-Leiste (`app-ebook-board`, 0.777.0, kompakt 0.785.x): **eine** Zeile über dem Brett — fünf Modi als Symbolknöpfe
  (Name + Erklärung als Tooltip/`aria-label`, gewählter Modus in Primärfarbe getönt, `aria-pressed`): Ansehen, Ziehen,
  Kalkulieren, Lösen, Maia; rechts ⚙ für die Optionen des Modus (Lösen: Art Einfach/Training und Quelle als Auswahl im
  Menü; Maia: Stärke) und ⋮ (Analysieren, Engine an/aus, Brett drehen, FEN kopieren, „Diagramm falsch“). Ab 600 px
  40-px-, am Handy 44-px-Knöpfe, nie umbrechend. Zugrecht, Bewertung und Herkunft der Lösung (Symbol, Text im Tooltip)
  stehen als zweite Zeile im Brett-Kopf; nur „Lösung fraglich“ bleibt eine sichtbare Warnzeile. Unter dem Brett EINE
  Statuszeile (Zustand, „Nochmal“, Lösung zeigen als Symbol; „jeder Zug, der das Ergebnis hält“ als Tooltip). Lösen startet
  in „Training“, die eigene Wahl ist auf dem Gerät gemerkt. Brett ab 900 px bis `100dvh − 220px` (vorher − 394 px).
  Bewertungen stehen dort in jeder Sprache in der Form „+3.20“ (`formatEval`, d16). **EPUB:** Die Prozentzahl erscheint erst, wenn das Buch
  vermessen ist oder ein gespeicherter Stand vorliegt; bis zum Vermessen gilt der gespeicherte Wert, nie 0 % (d16).
  **Wer löst (0.975.0):** gehört der erste Zug der Linie dem Gegner, führt „Lösen“ ihn nach 450 ms selbst aus, das Brett
  steht aus Sicht des Lösers, und die Statuszeile nennt die Farbe („Du spielst Weiß und bist am Zug“; davor „Der Gegner
  zieht zuerst …“). Ist ein Diagramm keine Aufgabe (Löser hätte die Verliererseite, Linie unspielbar), fehlt der
  Modus-Knopf „Lösen“ ganz (5.4: kein grauer Knopf ohne Grund); unter „Ansehen“ steht dann EINE leise Zeile (`info`,
  on-surface-variant) mit dem Grund und der Glühbirne für die Buchlinie.
  Engine-Linien wie auf der Partieseite (`app-live-engine-panel`).
  **Baum (0.881.0, Eröffnungsbücher):** Modus-Symbol `park`, nur bei Büchern mit Eröffnungsbaum. Unter dem Brett eine
  Schrittleiste (Grundstellung, ◀, ▶ = Hauptfortsetzung) mit „Als Repertoire speichern“ (`bookmark_add`, Textknopf rechts,
  nur mit Konto); darunter der Weg ab der Grundstellung als fließende Zugfolge (Zugnummern leise, aktueller Zug getönt wie
  in der Partie-Zugliste, Klick springt), darunter „Fortsetzungen im Buch“ als Liste ganzer Zeilen (Zug halbfett links,
  „n Linien“ leise rechts, meiste Linien zuerst, 36 px bzw. 44 px bei Touch). Kein eigener Scrollkasten. Stellung nicht im
  Baum → leiser Hinweissatz über der Leiste. Speichern-Dialog 440 px: Name, Umfang und Farbe als `mat-button-toggle`-Paare
  (Umfang mit Zugzahl), Abbrechen + Speichern.
  **Übersetzung (0.876.0):** gibt es eine fertige Übersetzung, steht in der Leser-Leiste vor dem ⋮ ein Symbolknopf
  `translate` („Sprache des Buchs“) mit Menü „Original“ / „Englisch“ (Häkchen am gewählten, `menuitemradio`); liest man
  die Übersetzung, ist das Symbol in Primärfarbe getönt. Die Wahl gilt je Gerät für alle Bücher. Regal-Karte: Abzeichen
  mit `translate`-Symbol + Sprachkürzel („EN“), Erklärung im Tooltip. Verwalter-Übersicht als Inhalts-Dialog 560 px aus
  dem ⋮ der Bibliothek.

- Woodpecker (`features/woodpecker/`, 0.773.0): Übersicht als Karten-Raster (`minmax(min(100%, 360px), 1fr)`) — je
  Training eine Karte mit Status-Abzeichen, Frist und Fortschrittsbalken, die Zyklen als kleine Zahlentabelle (erst
  nach dem ersten beendeten Zyklus) und genau einer Hauptaktion („Weiter lösen“ / „Zyklus N starten“); in der Pause ist
  der Knopf gesperrt, der Grund steht darunter. Der Löser benutzt Brett und Status-Karte der Puzzle-Modi.
  Zyklus 1: der Balken misst die verstrichene Frist und steht deshalb beschriftet (`aria-label` „3 von 28 Tagen
  vorbei“) direkt unter der Fristzeile, nicht unter „Satz: n Aufgaben von N“; der Löser nennt den Satz im selben
  Wortlaut. Ohne lösbaren Kurs zeigt die leere Übersicht gleich „Zu den Kursen“; im Dialog sind Kurszeilen ganzzeilig
  ≥ 44 px, gleichnamige Kurse tragen eine Meta-Zeile (Herkunft, zuletzt geübt) (d3). Kartentitel (Kursname) bis zwei
  Zeilen, erst dann „…“; das ⋮ bleibt oben (d6).
  **Fester Satz** (1.126.0): der Dialog beginnt mit der Art als Optionsgruppe (je Wert Name + ein Erklärsatz, 5.6). Beim festen
  Satz hat jede Kurszeile rechts einen Pfeil, der die Kapitel eingerückt mit Linie links aufklappt (eigene 44-px-Zeilen, kein
  eigener Scrollkasten); teilweise gewählte Kurse zeigen das halbe Häkchen, die Summe steht links in der Knopfleiste. Zyklus 1
  zeigt „x von y“ mit Balken und statt der Frist „ohne Frist“ bzw. „Bei deinem Tempo fertig etwa am …“; „Zyklus beenden“
  (`flag`, Rahmenknopf) steht sichtbar auf der Karte und im Löser neben „Statistik“, die Rückfrage nennt „140 von 500“.
  **Gemeinsam** (1.128.0): unter den Trainings Einladungen als Karte (Annehmen gefüllt, „Nur Sammlung speichern“ gerahmt, Ablehnen
  als Textknopf), dann „Herausforderungen“ als Aufklappzeilen mit Vergleichstabelle und zugeklappt „Sammlungen (N)“. Ohne Inhalt
  fehlt der Bereich.
  **Vertauschte Farben** (1.225.0): im Zustand „bereit“ steht über dem Startknopf der Schalter „Mit vertauschten Farben“
  (`mat-slide-toggle`), vorbelegt aus dem ankreuzbaren ⋮-Eintrag „Jeden zweiten Zyklus mit vertauschten Farben“. Ein laufender
  getauschter Zyklus sagt es in der Zeile unter dem Titel, die Tabelle zeigt `swap_vert` mit Text für Vorleser neben der Nummer. Die
  Dashboard-Kachel nennt nur die Vorbelegung als leise Zeile, gewählt wird in der Übersicht.
  **Recaps** (1.127.0): die Karte eines fertigen Trainings hat als Hauptaktion „Recap starten“ bzw. „R3 fortsetzen“ (`replay`), im
  Archiv als Rahmenknopf; darunter eine leise Zeile zur letzten Runde. Der Löser-Kopf zeigt „R3“ statt des Zyklus und „Recap
  beenden“; die Tabelle mit den Vergleichen steht oben im Statistik-Fenster.
  **Ein Training + Archiv** (0.958.0, Nutzerentscheidung 10.11.: „soll nur ein Woodpecker geben – für einen neuen muss
  ein alter archiviert werden“): oben steht das eine aktive Training wie bisher; sein ⋮ hat „Archivieren“ (`archive`,
  vor „Löschen“) mit Rückfrage über `ConfirmService` („… archivieren? Es bleibt im Archiv lesbar, und du kannst ein
  neues Training beginnen.“, Knopf „Archivieren“). „Neues Training“ bleibt immer bedienbar (kein gesperrter Knopf ohne
  Ausweg, 2.8): gibt es ein aktives, zeigt der Dialog vorn — vor dem Datum — einen Hinweis mit Archiv-Symbol in
  Warnton-Fläche (`color-mix(--rh-warn 12 %)`, 3-px-Rand links, Text in on-surface) „Dein bisheriges Training ‚…‘ wird
  archiviert – es bleibt lesbar.“, und der Bestätigen-Knopf heißt „Archivieren und starten“. Darunter ein zugeklappter
  Abschnitt `details.archive` „Archiv (N)“ (Zusammenfassung ≥ 44 px), darin kompakte Karten im selben Raster (Name als
  h3 bis zwei Zeilen, „Archiviert am …“ · Zyklus N von 7, Abzeichen „Abgeschlossen“ falls fertig, Zyklen-Tabelle sobald
  es Versuche gibt, keine Hauptaktion); ⋮ mit „Wiederherstellen“ (`unarchive`) und „Löschen“ (zuletzt, rot).
  Wiederherstellen ist neben einem aktiven Training gesperrt und nennt den Grund als zweite leise Zeile im Eintrag
  („Erst das aktive Training archivieren.“, Muster 5.4 „Aktion mit Arten“). Ohne archivierte kein Abschnitt; ohne
  aktives, aber mit Archiv sagt der Leerzustand „Kein aktives Training. …“.
- **Teilen in den Repertoire-Ansichten** (1.105.0, Wunsch 05.12.): ein Baustein `app-repertoire-share-button`
  (`features/repertoire/share/`) nach 5.4 „Aktion mit Arten“ — Knopf `share` „Teilen“ öffnet ein `mat-menu` mit
  „Gemeinsam analysieren“ (`groups`), „Link kopieren“ (`link`, leise zweite Zeile „Nur ansehen, ohne Konto“) und „PGN
  kopieren“ (`content_copy`). Platz: Detailseite im Kopf links neben „Lernen“, sichtbar mit gewählter Linie und im
  Baum (Rahmenknopf, unter 600 px nur das Symbol wie „Abfragen“); Trainer als Textknopf in der Nachbetrachtung „Linie
  fertig“ hinter „Im Analysebrett öffnen“ (nicht während der Abfrage). Offline: Raum gesperrt mit Grund als zweite Zeile,
  Link wird Analysebrett-Link. Ein Link, den erst der Server liefert, geht am Handy ins Teilen-Blatt, am PC in den
  Link-Dialog mit QR-Code (Besitzer) bzw. als Snackbar mit „Kopieren“ (5.7, kein ungefragtes Schreiben).
- Gesamtbaum, **Ab hier trainieren**: Primärknopf (`fitness_center`, ≥ 44 px) rechts in der Zeile unter dem Brett;
  er öffnet ein `mat-menu` mit „Stellungen üben“ (`quiz`) und „Linien wiederholen“ (`replay`), die zuletzt
  benutzte Art zuerst. Was an der Stellung nicht geht, steht nicht im Menü; ohne beides und während eine Stellung lädt, fehlt
  der Knopf. „Linien wiederholen“ fragt bei mehreren Repertoires in einem Auswahlfenster (560 px): je Repertoire ein
  Rahmenknopf über die volle Breite (≥ 44 px) mit Name links und „bis zu N Linien“ leise rechts; ein Klick startet.
- **Stellungen üben** (`/repertoires/tree/train`): Kopf mit Zurück-Pfeil zum Gesamtbaum (gleiche Züge und Farbe), darunter leise
  „Hier wird kein Lernstand gespeichert.“, bei noch eingelesenen Repertoires eine zweite Hinweiszeile. Brett links, rechts eine
  Zustandszeile (richtig grün, falsch rot, nur-Variante in Warnfarbe, stets mit Text) und darunter die Knöpfe (≥ 44 px);
  unter 900 px untereinander. Am Ende Zahl der Fragen und Fehler, je falscher Stellung eine Zeile mit den richtigen Zügen und
  „Ansehen“ (Analysebrett im neuen Tab), „Nochmal üben“ als Primärknopf. Gibt es schon an der Startstellung nichts zu üben, steht statt
  „Ende des Wegs“ ein Leerzustand mit dem Grund (kein Repertoire, keins ausgewählt, keine Linien für die Farbe, kein Zug an dieser Stellung) und
  genau einem Weg weiter; „Weiter“ und „Beenden“ fehlen. Werden Repertoires noch eingelesen, steht nur dieser Hinweis, keine Behauptung (d15).
- Repertoire-Trainer, **Linien wiederholen** (`?position=`): unter der Kopfleiste eine Filterzeile „Linien mit dieser
  Stellung · N“ mit ✕ (Symbolknopf) und rechts, nur wenn Linien fällig sind, der Schalter „nur fällige“ (Rahmenknopf mit
  `aria-pressed` wie „Kommentare zeigen“). Ende und Leerzustand: ein Primärknopf „Weiter mit „<Repertoire>““, nach dem
  letzten „Zurück zum Gesamtbaum“; am Ende zusätzlich „Erneut trainieren“ als Rahmenknopf.
- **Repertoire-Trainer, Aufbau wie die Brettansicht** (Lernen, Lesen und Abfragen gleich): ab 900 px eine Karte so breit wie ihr Inhalt. Links ein
  oder zwei gleich große Bretter mit Namenszeile, darunter ◀ ▶ groß in der Mitte, dahinter die Schalter, darunter die Kommentarzeile
  (`app-note-line`). Rechts von oben nach unten: Aufgabe (`.side-task`), Engine, Variante, Reiter „Züge“ / „Nachschlagen“, Text. Nur der Text
  (`.text-box`) und der Inhalt von „Nachschlagen“ rollen. Die Brettgröße ändern NUR der Schalter für das zweite Brett und der Griff
  (`app-board-grip`, Bereich `repertoires`), nie Inhalt, Zug oder Modus. Name und Zähler (Kapitel, Linie x von y, ✓, ✗, Tipps, Serie) stehen im Kopf,
  im App-Vollbild über der Aufgabe.
- **Repertoire-Trainer, nichts verrät die Lösung**: Solange man löst, sind „Nachschlagen“ (`lock`, Tooltip mit dem Grund) und die Engine gesperrt, aber
  am PC sichtbar; am Handy erscheinen sie erst nach der Linie. Die Zugliste zeigt nur Gespieltes, beim Abfragen Kommentare nur mit „Kommentare
  zeigen“, was vor dem ersten Zug steht erst nach der Linie. Beim Halt nach einem Gegnerzug sind Zug und Kommentar des nächsten eigenen Zugs
  verdeckt; dort, nach einem Fehlzug und bei „Linie fertig“ steht keine Zugaufforderung. Der Hauptknopf steht immer zuerst, rechts daneben die
  Nebenaktionen als Symbole.
- **Repertoire-Trainer am Handy** (< 600 px): genau das Fenster (`learn-frame-mode`), Brett, Leiste, Aufgabe, Reiter und Text untereinander, nur der Text rollt.
  Der Kapitelname steht über dem ersten Zug statt im Kopf, die Reihenfolge im ⋮. Solange die Engine läuft, fehlt die Zeile mit den Alternativen.
- **Repertoire-Trainer, Kopf**: „Zurück“ ist ein Rahmenknopf, bis 768 px nur der Pfeil mit dem Namen im `aria-label`. Nach einem Fehlzug nennt die
  Zugliste den gesuchten Zug erst nach „Lösung zeigen“. (d16)
- **Repertoire-Trainer, Lernen einstellen** (#88): Dialog mit Plus/Minus-Zeilen (Züge je Portion, So oft selbst spielen) und Schaltern, mit
  Beispielen zur Aufteilung. Geöffnet mit `tune` rechts in der Kopfzeile des Lernens oder im ⋮.
- **Repertoire-Trainer, Züge und Kommentare sind EIN Lesetext** (#88): Beim Lesen („Jetzt selbst spielen“), Spielen und Abfragen steht alles an
  derselben Stelle, der Text wächst beim Spielen mit. Züge laufen in der Zeile, ein Kommentar steht als Absatz unter seinem Zug
  (`app-reading-moves` mit `flow`), Bekanntes ist blass, der gezeigte Zug in Primär hinterlegt. Der angetippte Zug im Kommentar ist ebenso
  markiert, eine Leiste darüber entfällt, weil sie den Text verschöbe. Der Linienname steht klein über dem ersten Zug.
- **Repertoire-Trainer, Verzweigungen in der Kopfzeile** (#88): `app-line-branches` zeigt die echten Züge, nicht Kapitelnamen: erst den Weg
  („2…Sc6 ›“, blass; am PC die letzten drei, am Handy einer), dann die Züge der letzten Verzweigung in der Reihenfolge des
  Repertoires, in der sie auch gelernt werden. Der Kreis davor füllt sich mit dem gelernten
  Anteil, grün mit Haken = alles; Zahlen stehen nur im Tooltip („5 von 43 gelernt“).
  Eigene Alternativen, die gerade nicht gelernt werden (Kapitel ausgelassen, Linie ruht), stehen blasser mit gestricheltem Kreis dahinter. Mehr als sechs Züge (Handy vier) sind hinter „+5“
  eingeklappt, der eigene ist immer dabei. Ohne Verzweigung steht dort der Linienname.
- **Repertoire-Trainer, kurz woanders hinsehen** (#88): Jeder Zug der Zugliste und jede Alternative ist anklickbar und zeigt ihre Stellung; das
  Lernen ruht so lange. Hauptknopf „Weiter lernen“ (Leertaste, Tipp aufs Brett), bei einer Alternative daneben „Diese Linie lernen“. In der
  laufenden Linie geht es nie über die Zugliste hinaus, sonst stünde die Lösung da. Auch Züge in Kommentaren sind anklickbar
  (`app-comment-parts`, wie in der Leseansicht): nur das Brett wechselt, der Kommentar bleibt stehen, der gezeigte Zug ist in Primär
  hinterlegt; ←/→ gehen durch die Züge des Kommentars.
- **Repertoire-Trainer, Leseansicht** (#88): Nach einer gelernten Linie geht `app-reading-view` von selbst auf, beim Lernen jederzeit über den Schalter unter
  dem Brett, beim Abfragen erst bei fertiger Linie (sonst stünde die Lösung da). Bekannte Züge sind wie in der Zugliste des Trainers blass (`known`).
  Der Trainer gibt Kopf, Fuß und Schalter hinein (`head`, `foot`, `switches`); „Im Analysebrett öffnen“ und „Teilen“ sind dort Symbole, am Handy unter Extras.
- **Kapitel zum Lernen** (Repertoire-Trainer): beim Lernen links neben der Reihenfolge ein Rahmenknopf (`bookmark`) mit der geltenden Auswahl
  („Alle Kapitel“, „31 von 40 Kapiteln“), unter 1120 px im ⋮; nur bei mehreren Kapiteln. Ist die Auswahl gelernt und anderswo etwas offen, führt der
  Leerzustand zur Kapitelwahl.
- **Entscheidungen** (Repertoire, `decisions/`): Liste der Stellungen mit mehreren eigenen Zügen (Mini-Brett, Züge mit Zahl der Linien, abgewählte durchgestrichen),
  gruppiert in offen, entschieden, erledigt. „Durchgehen“ ist der Hauptknopf, daneben „Empfehlungen übernehmen (n)“. Der Vergleich füllt das Fenster: je Zug eine Karte mit
  Brett, Kommentar, Zahlen und Linien, unten fest „Das spiele ich“; der empfohlene Zug hat vor der Wahl den gefüllten Knopf. Am Handy stehen alle Bretter als Reiter
  nebeneinander, darunter der Text des gewählten. Nichts ruht ohne Klick. Beim Lernen führt ein gestrichelter Link im Text direkt hinter dem Zug hierher („Alternative: 13.Dd3“, ohne Wahl „Auch im Lernen: …“), dazu `alt_route` in der Kopfzeile.
  Einstieg vor dem Training: „Entscheidungen“ im ⋮ im Kopf der Repertoire-Seite. In der Fußzeile steht immer
  „Nächste Entscheidung“, nach der Wahl gefüllt; aus dem Lernen zusätzlich „Weiter lernen“ (am Handy nur der Pfeil im Kopf).
- **Zweites Brett für Varianten** (Repertoire-Trainer, #88; `app-variation-board`): gleich groß neben dem ersten und immer da, auch beim Lösen. Das erste
  bleibt bei der Linie, Varianten aus dem Kommentar laufen rechts, geblättert wird mit der einen Leiste. Über den Brettern steht, was sie zeigen („Hauptvariante: 2.Sf3“,
  „Variante: 1…c5“, „Hier ausprobieren“). Ziehen kann man dort beim Lernen jederzeit, beim Abfragen erst nach der Linie oder beim Zurückblättern; vorher zeigt es
  die Aufgabe („Hier laufen Varianten aus dem Kommentar“). „Variante 2 von 2“, eigene Züge und Übernehmen stehen in der Spalte über den Reitern. Unter 1100 px stehen beide
  Bretter nur nebeneinander, solange man in einer Variante ist. Einstellung in „Lernen einstellen“: aus oder ab einer Fensterbreite (Vorgabe 1100 px), weil sie am Konto
  hängt und jedes Gerät sie für sich auslegt; der Knopf `splitscreen` unter dem Brett (Taste Z, ab 600 px) schaltet dieselbe.
- **Eigene Züge** (`app-own-moves`, #88): Züge, die man aus der Engine-Linie antippt, laufen wie eine Variante auf dem zweiten Brett und stehen darunter als Folge
  antippbarer Züge („Eigene Züge“), der gezeigte in Primär. ← geht Zug für Zug zurück und erst vor dem ersten in die Linie. Ohne zweites Brett stehen sie unter der Engine.
- **Kommentare schreiben** (#88): Symbolknopf `add_comment` (Taste N) in der Leiste unter dem Brett für den Zug der Linie und unter dem zweiten Brett für den dort
  gezeigten. An einem Zug, der schon im Repertoire steht, wird sofort gespeichert; an einem ausprobierten steht der Kommentar als eine Zeile unter den eigenen Zügen
  und geht mit „Bis … übernehmen“ mit. Im Text steht er nach dem Kommentar des Kurses in einem eigenen Feld, nie statt seiner. Bei einem mit einem
  geteilten Repertoire ist der Knopf gesperrt. Unter 360 px sind die Schalter der Leiste 36 px und die Zugknöpfe 40 px breit, damit sie in eine Zeile passt.
- **Eigener Kommentar** (`.rh-own-comment`, #88): getönte Fläche (12 % Primär) mit 3-px-Randlinie links in Primär und `edit_note` davor, in Lesetext, Trainer,
  „Kommentare zur Stellung“ und „Ergänzungen“ gleich. Randlinie und Symbol tragen die Bedeutung auch ohne Farbe.
- **Züge übernehmen** (#88): unter den eigenen Zügen Rahmenknopf „Bis 5…d5 übernehmen“ (`playlist_add`), am Analysebrett unter dem Zugbaum; danach steht dort
  „✓ In „…“ gespeichert“. Das Fenster (480 px) nennt das Ziel. Steht der neue Zug neben einem eigenen, drei Möglichkeiten mit je einer
  Unterzeile, was dann gelernt wird; „Als Alternative merken“ ist vorausgewählt. Sonst ein Satz statt einer Frage.
- **Zeichen „eigene“** (#88): Rahmenetikett für Linien und Züge aus den Ergänzungen, in Linienliste, Lerntext und Gesamtbaum; im Baum mit `edit_note`, ebenso vor eigenen Kommentaren in „Kommentare zur Stellung“. Nie bei
  Empfängern einer Freigabe. Ist die Zugliste des Baums schmaler als 360 px, steht nur das Symbol; das Wort bleibt für Vorleser und im Tooltip (d16).
- **Ergänzungen (n)** (#88): Textknopf in voller Breite über der Linienliste, nur wenn es welche gibt (eigene Linien und Kommentare an Zügen des Kurses); Hinweise als getöntes Etikett. Alles Weitere im Fenster (560 px).
- **Gesamtbaum: „Spiele ich / Alternative“** (#88): zweigeteilter Schalter rechts in der Herkunftszeile, nur an eigenen Zügen mit einer Wahl. Alternativen sind blass und
  ohne Pfeil. Ein Zug bleibt immer „Spiele ich“.
- **Ruhezone im Lesetext** (`calm-scroll.ts`, #88): Zug und Kommentar sind ein Block. Der Text steht still, solange der Block ganz zu sehen ist; sonst rückt er einmal,
  bis er etwa in der Mitte steht (höher als das Feld: er beginnt oben). Nie bei jedem Schritt scrollen, nie einen Kommentar unten abschneiden.
- **Tasten in Varianten** (überall, wo ein Lesetext steht: Trainer, Leseansicht, Vergleich unter „Entscheidungen“, geteilte Linien; `reading-keys.ts`; ebenso Kursansicht und Puzzle-Kommentare, `comment-keys.ts`): Umschalt+↓/↑ wechselt die Linie (Kursansicht, geteilte Linien; nicht nur Bild↓/Bild↑, die fehlen auf vielen Tastaturen), Umschalt+←/→ geht wie Pos1/Ende an Anfang und Ende; ↓ in die erste und zur nächsten Variante, ↑ zur vorigen und hinaus, ←/→ bleiben in der Variante, Esc zurück.
- **Repertoire-Trainer, Stellung im Baum** (#88): `account_tree` in der Leiste unter dem Brett (Taste B) öffnet die gezeigte Stellung in einem neuen Tab im
  Gesamtbaum, nur mit diesem Repertoire; das Lernen bleibt stehen. Beim Abfragen erst bei fertiger Linie. Bei Zügen aus einem Kommentar und eigenen ist es die
  Stellung, von der sie abgehen: Der Baum kennt nur Züge und Varianten des Repertoires und bliebe sonst leer.
- **Tastenkürzel im Repertoire-Trainer**: Jeder Knopf mit Taste nennt sie im Tooltip („Mausrutscher (Taste M)“) und in `aria-keyshortcuts`;
  beim Lernen ist → dasselbe wie „Weiter“ (Gegenstück zu ← „Zug zurück“), gezogen wird trotzdem selbst.
  `app-move-nav` mit `keys`, wenn die Seite auch mit den Pfeiltasten blättert.
- Repertoire-Trainer (d3): Kopf = Name des Repertoires, „Repertoire-Trainer“ leise daneben; **Reihenfolge der Linien**
  (0.996.0, löst den Umschalter „Häufigste Linien zuerst“ ab) als beschrifteter Rahmenknopf `.order-btn` (`sort` + die
  GELTENDE Reihenfolge als Text, `aria-label` „Reihenfolge im Training: <Wert>“, Tooltip sagt, was der Knopf tut) — er
  öffnet den Einstellungs-Dialog (5.6); derselbe Dialog steht als „Reihenfolge im Training“ (`sort`) im ⋮ der
  Linienleiste der Detailseite und als erster Eintrag im ⋮ der Repertoire-Karte (auch bei geteilten Repertoires).
  Darin auch „Abgefragt wird: Ganze Linie / Nur die Stellung“ (Issue #7); beim Abfragen zusätzlich als Häkchen „Nur die fällige Stellung abfragen“ im ⋮ des Trainers. Ein Zug aus einem anderen eigenen Repertoire ist kein Fehler: Kasten wie
  beim geduldeten Zug, mit dem Namen des Repertoires, danach wird weiter gefragt.
  Übungszyklen und „Fortschritt zurücksetzen“ (zuletzt, rot) im ⋮; Leerzustand mit genau einer Aktion — dort weder der
  Reihenfolge-Knopf noch „Fortschritt zurücksetzen“ (nur Übungszyklen im ⋮, d4); offline und in der Gegner-Sitzung
  (dort bestimmt der Gegner die Reihenfolge) ebenfalls kein Reihenfolge-Knopf — in der Gegner-Sitzung rückt das ⋮ am
  Handy wie im Leerzustand in die Titelzeile (`.more-solo`), nie ein Knopf allein in einer Zeile. **Kopfleiste bei
  600–768 px** (0.999.1): Zurück, Name und Moduswahl in der ersten Zeile, Reihenfolge-Knopf (links) und ⋮ (rechts)
  GEMEINSAM in einer zweiten, 8 px darunter — in einer Zeile blieben dem Namen dort nur 28–190 px („S…“);
  ab 769 px eine Zeile, der Name kürzt sich mit „…“. Ohne Knopf (Leerzustand, Gegner-Sitzung) bleibt es bei einer Zeile.
  **Gegen den gespeicherten Gegner eines „Prep: …“-Repertoires** (0.999.3) gilt die Reihenfolge-Einstellung: dort steht der
  Reihenfolge-Knopf (und das ⋮ ohne `.more-solo`), der Dialog hat sechs Werte; „kein Knopf, ⋮ in der Titelzeile“ gilt nur
  noch für die AUSDRÜCKLICHE Gegner-Sitzung (`?opponent=` von der Spielerkarte). Der Hinweis unter der Leiste nennt, was
  wirklich gilt („Reihenfolge nach Gegner“ nur, wenn nach ihm gereiht wird). Leerzustand dort (nichts fällig, nichts neu):
  Uhr-Symbol, „Gerade nichts fällig. Nächste Wiederholung in …“ und EINE Aktion „Alle Linien üben“ (`replay`,
  Hauptknopf) — sie startet nur die Sitzung und macht am Server nichts fällig; fehlt, wenn es keine Linie gäbe. Abschluss
  der aufs Fällige beschränkten Sitzung: „Alle n fälligen und neuen Linien …“ mit Hauptknopf „Alle Linien üben“; nach
  einem Durchgang über alle wie bisher „Von vorn“ (ein Knopf sagt, was er bringt, 5.4). Unter 900 px steht nur der Name (Zusatz visuell versteckt, für Bildschirmleser da), darüber
  schrumpft der Zusatz zuerst (d4). Lernen: solange der Trainer den Zug vorspielt (Brett gesperrt), ohne Imperativ —
  „Schwarz am Zug – das ist dein Repertoirezug.“ (d4). Abfragen (0.886.0): ein falscher Zug bleibt mit ROTEM Pfeil
  stehen (Brett gesperrt), „Nochmal“ (Rahmenknopf, `undo`) bzw. Tippen/Leertaste/Enter nimmt ihn zurück; darunter in einer
  Zeile, wie oft dort schon falsch (Chessable je Zug, RookHub je Linie) — nur mit Daten. Unter der Anweisung eine
  Aktionszeile `.trainer-actions` aus Rahmenknöpfen: „Tipp“ (`lightbulb`, beschriftet mit der nächsten Stufe: Tipp → Pfeil
  zeigen → Zug ausspielen; Tipp-Markierung GRÜN, Startfeld bzw. Pfeil), „Linie überspringen“ (`skip_next`) und „Linie
  pausieren“ (`pause_circle`, 0.889.0; Snackbar mit „Rückgängig“), Tasten H/S/P im Tooltip; zuletzt der Schalter „Kommentare zeigen“ (0.893.0, Rahmenknopf mit Häkchen + `aria-pressed`, sonst `chat_bubble_outline`, Taste K, gemerkt je Gerät): an = die Kommentare der zuletzt gespielten Züge (eigener Zug + Antwort) während des Spiels als `.ctx-comment.played-comment` unter der Zugliste, ohne Halt; Pfeile/Felder aus `[%cal]`/`[%csl]` NIE während des Spiels, nur in der Schlussstellung und in der Nachbetrachtung je Stellung (Tipp grün und Fehlzug rot bleiben); eine ausdrücklich gewählte
  pausierte Linie zeigt unter dem Label `.paused-note` (`pause_circle`, `--rh-warn`); im Gegner-Modus (0.892.0) unter dem
  Label `.opponent-note` (Randlinie links `--rh-info`, `person_search`; ab dem ersten Zug ohne Partien des Gegners `--rh-warn`,
  fett, `call_split`, bleibt bis Linienende) — derselbe Baustein im Abweichungs-Trainer (`/repertoires/deviations`: Aufbau wie der
  Trainer, Schwelle als kleines `mat-select` in der Kopfzeile, in Bauern mit einer Nachkommastelle („0,3 Bauern“), nie in „cp“ (d15), Frage `.ask` in `--rh-info`, gut/nicht optimal in
  `--rh-success`/`--rh-error`, am Ende ein Primärknopf „Gegen Maia weiterspielen (Elo)“ als Link in neuem Tab); bei „Linie fertig“ stehen neben „Nächste Linie“
  „Im Analysebrett öffnen“ (`open_in_new`) und „Teilen“ als Symbole, geblättert wird mit der Leiste unter dem Brett, die Engine ist die der Brettansicht;
  benutzte Tipps als `lightbulb`-Zähler in `--rh-hint` neben ✓/✗. Chessable-Link als kleiner Textlink hinter dem
  Linienlabel (neuer Tab). Woodpecker-Löser: seit 0.882.0 der Kurs-Löser (gleiche Oberfläche
  wie im Kurs), Plan-Kopf (Plan-Chip, Zyklus · Satz/Fortschritt · Resttage mit `.rh-dots`, ab Zyklus 2 Balken) in der
  Kontext-Karte; kein „Überspringen“ (der Server gäbe dieselbe Aufgabe wieder). Kalkulieren im E-Book-Brett: ein Satz, Rest hinter ? (d4). Statistik: Elo-Kopf `flex-wrap` mit
  8/12-px-Lücke, Level-Feld am Handy volle Breite unter dem Titel (d4). Repertoire-Ansicht: Brett aus Sicht der Kapitelfarbe (gewählte Linie,
  sonst gedreht, wenn alle Kapitel Schwarz sind). **Varianten in der Linienansicht** (1.051.1, `app-move-list` mit
  `[variations]`): unter dem Zug, den sie ersetzen, je Variante ein Absatz (0,8125 rem, Zeilenhöhe 1,6); Untervarianten
  als eigener Absatz darunter, eingerückt mit 2-px-Linie links (`currentColor` 18 %), danach läuft die Variante mit
  Zugnummer weiter; ab Ebene 5 keine weitere Einrückung (Handy). Jeder Zug ein Textknopf in Textfarbe (500, gepunktet
  unterstrichen, Hover Akzentfläche 16 %, angeklickter Zug Akzentfläche) → Vorschau auf dem Brett samt `[%cal]`-Pfeilen;
  Kommentare kursiv in on-surface-variant an ihrer Stelle, `[%…]`-Marker nie als Text; umbricht, nie waagrecht scrollen.
  **Farbe:** im Dialog „Neues/Bearbeiten“ Auswahl Automatisch/Weiß/Schwarz; widerspricht sie erkannten Kapiteln, steht ein
  ruhiger Hinweis darunter (kein Fehler, Speichern bleibt möglich). Je Kapitel stehen Automatisch, Weiß und Schwarz
  im ⋮-Menü, die Marke zeigt die geltende Farbe; eine eigene Wahl am Kapitel geht der Farbe des Repertoires vor.
  Ihr Tooltip nennt die Herkunft (selbst gewählt, vom Repertoire vorgegeben, automatisch erkannt). Fällt durch die Farbe des
  Repertoires ein Schreibziel weg oder lässt sich eine Wahl am Kapitel nicht speichern, sagt es eine Snackbar.
  **Gesamtbaum** (`/repertoires/tree`): Maße und Aufteilung wie die Baum-Ansicht der Repertoire-Seite; im Kopf Farbe als
  Umschalter und „Repertoires (n von m)“ (`checklist`, am Handy nur „n von m“) → Auswahlfenster (560 px, Kontrollkästchen je
  Gruppe Eigene/Geteilte/Vorbereitungen mit „Alle“/„Keine“, wirkt erst mit „Übernehmen“; das feste Kästchen des Schreibziels behält lesbare Schrift
  (`--mat-sys-on-surface-variant`), der Hinweis nennt den Grund: „Das Schreibziel ist immer dabei.“, d15). Je Zug darunter die Herkunft als
  leise Zeile, bei mehreren Repertoires aufklappbar; „Zugumstellung“ und „nur Variante“ als Pille mit Tooltip. Linienzahlen
  stehen ohne Prozent: sie zählen Linien, nicht Häufigkeit. Hinweise und Leerzustände stehen im Kasten unter dem Zugpfad,
  damit „Zurück“ immer erreichbar bleibt; beim Laden bleibt der alte Baum stehen und nimmt keine Züge an. „Datenbankzüge“
  ergänzt häufige Züge außerhalb der Auswahl: Zug in normaler Stärke und leiser, rechts kursiv
  „nicht in deiner Auswahl“ statt der Linienzahl. ⚙ am Handy am Ende der Statistikzeile wie im Lochfinder, Elo und Bedenkzeit als zweite Zeile.
  „Siege und Remis“ (Vorgabe an) zeigt zwischen Zug und Anteil einen Balken Weiß/Remis/Schwarz (16 px,
  Farben wie im Eröffnungs-Explorer, Prozentzahl ab 22 %, Anteile als `aria-label`); ohne Zahlen kein Balken.
  **Zugzeile in zwei Zeilen**: oben Zug, Balken, Anteil, darunter links Linienzahl und Herkunft (langer Name mit Auslassung), rechts
  der **Trend** „↑ 19 % → 28 %“ (12 px, halbfett, ohne Farbe; Vorlesetext „Trend: von 19 auf 28 Prozent“): Anteil über alle Jahre und
  zuletzt (Meister fünf Jahrgänge, Lichess zwölf Monate), nur ab 3 Prozentpunkten und 100 Partien im Zeitraum, sonst dort die Zahl der
  Partien. Er kommt nach, ohne dass sich Zeilen verschieben; klappt die Abfrage nicht, fehlt er ohne Hinweis. Schalter „Trend“,
  Vorgabe an. Die ganze Zeile führt den Zug aus, Knöpfe darin ausgenommen.
  **Bewertung** (Vorgabe aus): hinter dem Zug ein Feld (48 × 20 px, 12 px), immer aus Sicht von Weiß,
  „+0,34“ bzw. „#3“; ab +0,70 hell, dazwischen grau, ab −0,70 dunkel (die drei Farben des Ergebnisbalkens), „…“ mit gestricheltem Rand, solange gerechnet wird.
  Antippen (44 px hoch) zeigt darunter Herkunft und Tiefe, ohne den Zug zu spielen. Züge ohne Wert haben kein Feld, die Spalte bleibt.
  **Zeichen aus den Repertoires**: das Zugzeichen direkt am Zug („Dc2!“), die Bewertung („±“) halbfett vorn in der zweiten Zeile.
  Schreiben die Repertoires Verschiedenes, steht keins davon; „Verschieden beurteilt“ (Knopf in der zweiten Zeile) klappt auf, wer was
  schreibt. Ohne eigene Farbe, ohne Schalter; sie stehen zugleich mit der Liste da, auch in der Grundstellung.
  **Breit (ab 600 px) steht jeder Schalter dort, wo er wirkt**, immer als Symbolknopf (Name als Tooltip und `aria-label`, `aria-pressed`,
  an = `secondary-container`). *Seitenkopf*: was für die ganze Seite gilt (Farbe, Repertoires, Schreiben in, Statistik von). *Unter dem
  Brett*: Pfeile (`north_east`) und rechts „Ab hier trainieren“. *Zugzeile* rechts oben (dieselbe wie am Handy, einzeilig wischbar, Zurück als
  Pfeil am Anfang), an ihrem Ende: Kommentare (`chat_bubble_outline`) und Engine (`memory`). *Leiste über der Zugliste*: Umschalter
  Linien/Beliebtheit/Bewertung (bester Zug für die Seite am Zug oben; schaltet die Bewertungen mit ein), Datenbankzüge (`storage`), Siege und Remis (`stacked_bar_chart`), Trend (`trending_up`), Bewertung (`exposure`), ⚙. Das
  Zahnrad öffnet ein Menü mit einem Eintrag, der Quelle, Datenbank, Zahl der Partien, Elo und Bedenkzeit nennt; eine eigene Quellenzeile gibt es
  breit nicht. Rechts reicht die Spalte so weit wie Brett und Leiste darunter; die Zugliste nimmt den Rest und scrollt; die
  mindestens 220 px gehören der Zug- bzw. Partienliste selbst (mit Engine 160 px, bei selbst gezogener Höhe 120 px, wie der Kasten), der Kasten wächst mit Schalterleiste und Spielerzeile (d15). Der Ziehhinweis unter dem
  Brett steht nur, wenn ein Repertoire gewählt ist (d15).
  Am Handy stehen die Schalter mit Text im Reiter „Optionen“.
  **Schreiben in**: Rahmenknopf (`edit_note`, „Schreiben in: <Name>“, langer Name mit Auslassung, Tooltip) hinter der
  Repertoire-Auswahl → Auswahlfenster (560 px): je Repertoire ein Rahmenknopf (≥ 44 px), das geltende mit Haken, unten
  „Neues anlegen“; geteilte, Vorbereitungen und gesperrte fehlen. **Entwurf** (unbekannte Züge): im Zugpfad kursiv und
  leiser; in der Fußzeile des Kommentarkastens (am Handy ein umrandeter Kasten) „N neue Züge“ (ggf. zweite Zeile „Deine Antwort fehlt noch“), Textknopf „Verwerfen“ und dahinter
  der Primärknopf „Speichern“ (Tooltip „In „<Name>“ speichern“; ohne Ziel „Ziel wählen und speichern“; ≥ 44 px). Ohne Trainings- und
  Linienangebote, solange die Stellung im Entwurf liegt. Gespeichert, aber noch nicht im Baum: derselbe Kasten mit „Gespeichert, der
  Baum wird aktualisiert …“, ohne Knöpfe, Züge im Pfad normal; Verlassen fragt nicht. Fehlt der Zug danach im Baum, sagt es eine Snackbar.
  Hört das Nachfragen auf: „Gespeichert. Der Baum zeigt die Züge noch nicht.“ mit Textknopf „Neu laden“. Solange gespeichert wird, ist
  „Verwerfen“ gesperrt.
  Lochfinder (1.061.0): oben eine Zeile mit Farbe (Umschalter, bei einfarbigen Repertoires der Seiten-Chip) und „Löcher
  suchen“, darunter die geltende Explorer-Auswahl als leise Zusammenfassung (12 px, Teile mit „ · “, ein Teil bricht nicht
  in sich um) mit ? und ⚙ (`mat-icon-button` `settings`, `appIconLabel`) am Ende. ⚙ öffnet den Einstellungs-Dialog
  (440 px, `autoFocus: 'dialog'`): Quelle und Datenbank als Umschalter mit Zeilenbeschriftung, Elo als zwei
  outline-`mat-select` „von – bis“ nebeneinander (je `flex: 1`, „beliebig“ für offene Grenzen), darunter ein leiser Satz
  zu den Stufen, Bedenkzeit als `mat-chip-listbox` (mehrfach), bei Meisterpartien statt Elo/Bedenkzeit ein Satz zur festen Grenze;
  Grenzwert als outline-Zahlenfeld mit %-Suffix + ?; unten ein Satz, wo die Auswahl noch gilt. Knöpfe „Abbrechen“ +
  „Speichern“, ohne Bedenkzeit gesperrt mit Grund in der Knopfleiste (`.why`). (Begriff: 6; d16)

- `index.html` theme-color `#3f51b5`.
- Kurs-Detailseite, aufgeklapptes Kapitel (1.089.0): Linien als Raster kleiner Diagramme statt FEN-Text (5.12 „FEN nie roh
  anzeigen“) — statisches SVG (`app-flashcard-board`, Brett-Design des Nutzers als flaches Thema, Figurensatz), Seite am Zug
  unten; `auto-fill` ≥ 132 px, am Handy zwei Spalten ohne Einzug; Kachel umrandet (Radius 8) und als Ganzes Link zur Linie
  (5.2; Kalkulationsbuch → Kalkulations-Modus), darunter Nummer + Halbzüge-Pille, Kommentar auf zwei Zeilen gekürzt,
  Nebenknöpfe 36 px (FEN kopieren, PGN, Löschen). FEN als Tooltip. Diagramme erst beim Hineinscrollen (`@defer (on viewport)`).
- Kursfortschritt im Löser dreigeteilt (`app-course-progress-split`, 2026-10-15): Leiste 6 px mit Abschnitten `--rh-success` (ohne Hilfe) / `--rh-hint` (mit Tipp/Neustart; bis 0.807 `--rh-warn`, hell fast rot) / `--rh-error` (aufgegeben), Rest = offen; darunter die drei Zahlen mit Symbol (✓ / Glühbirne / ✗) und „von N“, Bedeutung im Tooltip.

- Klickbare Engine-Linien (1.107.0): jeder Zug einer Engine-Linie ist ein Textknopf — in den Computer-Linien der Auswertung
  (auch Lc0-Block und tiefe Analyse), in der Live-Engine-Leiste, in der Fehler-Erklärung (wie `.mv` im Zugvergleich) und an den
  Engine-Linien des Seitenbretts der Zusammenfassung. Form in den Linien: Zugtext unverändert (Nummer + SAN-Pipe), leise
  gepunktet unterstrichen (`currentColor` 35 %), Hover-Fläche 12 %, Fokusring 2 px `--rh-accent`; der Zug auf dem Brett fett
  mit Akzentfläche 22 % und `aria-current="step"` (E-Ink: 2-px-Innenrahmen statt Fläche). Die Zeile bleibt einzeilig mit
  Auslassung, → erreicht die abgeschnittenen Züge. Klick zeigt die Stellung nach dem Zug auf dem Hauptbrett; die Linien
  der Auswertung bleiben dabei stehen (anders als bei eigenen Zügen). Unter dem Brett, über der Brettleiste, steht dann die
  Zeile „Variante: Engine-Linie“ (Muster der Variantenzeile der Zusammenfassung: Akzentfläche 8 %, Radius 6, Symbol
  `alt_route` + Etikett in on-surface-variant, alle Züge als Textknöpfe, der gezeigte fett in `--rh-accent`, rechts
  Textknopf „Zurück zur Partie“ mit `undo`). ◀ ▶ ⏮ ⏭, ← →, Tipp aufs Brett laufen durch die Linie, Esc und „Zurück zur
  Partie“ führen an den Partiezug. Ist die Live-Engine aus, startet ein Klick sie NICHT (Boox/Handy); erst ein eigener
  Zug auf dem Brett oder der Live-Knopf schaltet sie zu, die Linie bleibt. Bei laufender Live-Engine zeigt ihre Leiste die
  Variante nicht ein zweites Mal.
- Partieseite im Training „Fehler nachspielen“ (0.969.0): solange es läuft, zeigt die Seite nur Brett + Trainer — Zugliste,
  Auswertung, „In welchen Repertoires?“ und „Ähnliche Meisterpartien“ sind ausgeblendet (alle Breiten), nach dem Beenden
  steht alles wieder da. Ab 1280 px steht der Trainer (darunter ggf. die „Analysieren“-Leiste) als zweite Spalte RECHTS
  neben dem Brett, so breit wie Zugliste + Auswertung zusammen (die Karte springt nicht), der Kasten höchstens 680 px,
  höchstens so hoch wie das Brett und in sich scrollend; 769–1279 px ebenfalls rechts, solange ≥ 260 px frei sind; am
  Handy direkt unter dem Brett in voller Breite. Leertaste = „Nochmal“ nach einem Fehlversuch (nach der Lösung weiter
  „nächste Aufgabe“); der Tastenname steht nur im Tooltip des Knopfs (5.11), nicht als Dauertext.
  **Kopfzeilen** (d15): zweiteilig, links der umbrechende Text, rechts die Knöpfe; ✕ und „+“ stehen nie allein in einer Zeile. Nicht gewählte
  Farbe und „Nicht mehr zeigen“ treten über `--mat-sys-on-surface-variant` zurück, nie über Deckkraft. In der Sammlung `/games/mistakes` steht
  der Trainer ab 900 px rechts neben dem Brett (höchstens 560 px und nie höher als das Fenster); der Seitentitel wird nicht wiederholt, ohne
  Farbwahl steht das ✕ in der Zeile „Fehler 1 von n“.
  **Bis 768 px** (d16): Im Training ist auch „Zusammenfassung anfordern“ samt Wartestatus ausgeblendet, nach dem Beenden wieder da. Der Trainer steht
  mit 16 px Abstand zu den Kartenrändern. Der Titel ist auf jeder Breite so hoch wie das ✕ daneben (40 px).
- **Partieseite bis 768 px** (d16): Kästen stehen mit 16 px Seitenpolster wie Kopf und Hauptknopf, nur Brett und Zugliste laufen über die volle
  Breite; unter dem letzten Element bleiben 16 px plus `safe-area-inset-bottom`. Steht von 320 bis 768 px außer dem ⋮ nur der Symbolknopf
  „Zusammenfassung anfordern“ im Kopf, sitzt er links neben dem ⋮ statt in einer eigenen Zeile (4.6 Regel 3); mit „Partie analysieren“, „Fehler
  nachspielen“ oder „wieder einblenden“ bleibt er in der Knopfzeile unter dem Titel.
- **Leiste unter dem Brett der Partieseite**, auf jeder Breite: Anfang ‖ ◀ ▶ ‖ Ende · Engine · „+“ (Stellung markieren) · ⋮. (d16)
- Zugvergleich am Fehler (0.908.0, Vereinspartien): im Trainer „Fehler nachspielen“ erst NACH dem Urteil (gefunden oder
  gezeigt) — vorher verriete er die Lösung. Unter der Kosten-Zeile, durch eine feine Linie abgesetzt: Kopf „Partiezug gegen
  besten Zug (Tiefe N)“ (0,8 rem, halbfett), zwei Zeilen Beschriftung · Zug (Mono) · ggf. Pille „bester Zug“ · Bewertung
  rechts (Mono, Bester grün, der andere rot), darunter je die Engine-Linie (6 Halbzüge, Mono, leise, eingerückt; am Handy
  ohne Einzug), dann die Begründung als normaler Text und ein Textknopf „Ganzen Vergleich öffnen“ (`compare_arrows`) auf
  die Vergleichsseite (`?clubGame=` → Rücklink „Zur Partie“, keine „Früheren Vergleiche“, keine „geht nicht“-Zeilen).
  Läuft der Vergleich noch: EINE leise Zeile, kein Ladebalken; keiner da oder gescheitert: nichts (kein Leerzustand).
- Vergleichsseite, „Was, wenn …?“ (1.224.0): unter der Tabelle ein Aufklapper (Pfeil links, halbfett, 44 px hoch), ab Werk zu,
  ohne Zusatzlinien gar nicht da. Darin bis zu zwei Gruppen mit leisem Kopf („Andere Züge nach …“, „Andere Antworten auf …“), je Linie
  eine Zeile: Züge einzeln anklickbar (Mono, leise), der andere Zug fett, die Bewertung rechts wie überall auf der Seite.
- Meisterpartien-Suche `/master-games` (1.038.0): Seitenkopf nach 5.1, ein Satz + ? (am Handy und in
  niedrigen Fenstern steht der Satz im ? am Titel). Eine Zeile aus Freitext, „Filter (n) ▾“ und — ab 600 px — Sortierung;
  die übrigen Felder auf jeder Breite zugeklappt (d13, wie E-Books), gesetzte Filter dann als Chips mit ✕, am Ende der
  Chipzeile „Filter zurücksetzen“ (unter 600 px nur das Symbol). Offenes Raster ab 600 px mit festen Spalten, jede Zeile
  bündig (6 Spalten; ab 1200 px 12), „Jahr von/bis“ als Paar in EINER Zelle; die Eröffnungsliste schreibt den ECO-Bereich ins ECO-Feld (ein
  eigener Code steht dann als „ECO-Code …“ in der Liste). Treffer als Zeilen (`li.rh-tile`, Hauptziel = Knopf über
  Namen + Meta-Zeile, ≥ 44 px): „Weiß – Schwarz“ einzeilig mit „…“, Ergebnis als Pille, darunter „Turnier Jahr · ECO ·
  kommentiert von … · Quelle: …“ (nur gesetzte Angaben). Ohne Anmeldung ein leiser Satz mit Schloss + „Anmelden“ als Link im Satzfluss über
  der Liste (der Klick auf eine Zeile führt zur Anmeldung). Nicht berücksichtigte Wörter und der Blätter-Deckel als
  leise Hinweiszeile, Blättern über `mat-paginator` ohne Seitengröße.

- **Öffentliche Startseite** (`/` Englisch, `/de` Deutsch seit 1.097.0, vorher `/` Deutsch und `/en`; `features/landing/`):
  zusammen mit den Detailseiten (unten) die einzigen für Suchmaschinen offenen Seiten. Gäste sehen sie auf „/“, Angemeldete landen wie bisher auf dem Dashboard (`landingGuard`). Aufbau: Kopf
  mitten (Turm-Symbol 88 px, `h1` mit „RookHub – …“, ein Satz Einleitung, **eine** Primäraktion „Konto anlegen“ + sekundär
  „Anmelden“, darunter „Ohne Konto ausprobieren:“ mit Links in offene Bereiche (Trennpunkte über `.rh-dots`, 5.13) und der Link zur anderen Sprachfassung),
  dann ein Kartenraster `auto-fill, minmax(260px, 1fr)` mit je **einem Satz** pro Funktion (keine ganze Kachel klickbar —
  Inhaltskarten, höchstens ein Textlink wie „Zur Turnierseite“). Breite `--page-max-width`. **Sonderregeln, weil die Seite
  vorgerendert wird** (`scripts/prerender-landing.mjs`, dasselbe Markup in der App per `[innerHTML]`): Texte stehen in
  `landing-content.ts`, nicht in `i18n/*.json`, und die **Sprache folgt der Adresse**, nicht der Oberflächensprache;
  Gestaltung global in `landing.scss` (nur Projekt `app`), Knöpfe/Karten sind Material-Nachbauten mit denselben Tokens
  (Pille, ≥ 44 px, Rahmen `currentColor` 14 %, Radius 12). Inhalt nur echte Funktionen, keine Nutzernamen, keine Partien
  von Privatpersonen, keine E-Book-Bibliothek (seit 1.097.0). Vorschaubild `public-app/og-image.png` (1200 × 630,
  Grundstellung nach 3.Lb5, Turm-Symbol, dunkel). Karten mit eigener Detailseite tragen genau einen Textlink
  „Mehr zu …“ / „More about …“ (eindeutiger Linktext, kein „Mehr“ allein). **Die Kopfleiste tritt zurück** (d16): gefüllt ist nur „Konto anlegen“ im
  Seitenkopf; in der Leiste steht „Konto anlegen“ umrandet (Schrift `primary`) und „Anmelden“ bis 480 px ohne Füllung, Tippziele
  weiter ≥ 44 px (`onLandingPage` in `shell/navbar.component.ts`). Die Detailseiten behalten die normale Gast-Leiste: ihr Seitenkopf
  hat keinen Knopf, die Primäraktion steht erst im Abschlusskasten.
- **Detailseiten der Funktionen** (`/features/<slug>`, `/de/features/<slug>`, 1.097.0, `feature-pages.ts`): eine
  Lesespalte (max. 48rem) statt Raster — oben Textlink zur Startseite, `h1` + ein Satz Einleitung (`rh-landing-lead`),
  Absätze „was es ist“, erstes Bildschirmfoto, `h2` „So funktioniert es“ als nummerierte Liste, weitere Fotos, `h2`
  „Für wen?“, `h2` „Häufige Fragen“ (Frage als `h3`, Antwort als Absatz, nicht zugeklappt), am Ende ein umrandeter
  Abschlusskasten mit genau EINER Primäraktion (Pille wie im Kopf der Startseite: „Ohne Konto ausprobieren“ nur, wo es
  ohne Konto geht, sonst „Konto anlegen“; Live-Bretter „Zur Turnierseite“) und einer sekundären. **Angemeldete** (d13) sehen
  dort genau einen Knopf zur Funktion („Woodpecker-Training öffnen“ …), keine Konto-Aufforderung. Darunter „Weitere
  Funktionen“ als Linkzeile und der Link zur anderen Sprache. Fotos in voller Spaltenbreite, Radius 12, Rahmen
  `currentColor` 14 %, Bildunterschrift 0,9rem gedämpft, `width`/`height` gesetzt (kein Springen). Fotos zeigen nur
  Demo-Daten (keine Nutzernamen, keine Kopfleiste mit Konto, keine Verlagsbücher).
- **Sprachhinweis** (1.097.0, `lang-hint.component.ts`): statt automatischer Umleitung eine schmale Leiste über Start-
  und Detailseite, wenn die erste Browsersprache nicht zur Seite passt — Fläche `primary` 10 %, Rahmen `primary` 30 %,
  Radius 12, Satz + Textlink (≥ 44 px) + Symbolknopf `close` rechts (48 px, `aria-label`). Text in der Zielsprache
  (`lang`), `role="region"`. Nur der Link bricht unter den Satz um, nie das ×; im niedrigen Fenster 0,875 rem in einer Zeile
  (d13). Nur per JavaScript, nie im vorgerenderten HTML; einmal gewählt oder geschlossen, kommt er
  auf diesem Gerät nicht wieder.
- **Video-Archiv „Meine Videos“** (1.180.0, `features/user-videos/`): Player-Karte über der Liste; ab 760 px
  Containerbreite stehen Sprungmarken und Transkript als Seitenspalte rechts neben dem Video, darunter sonst. Transkript
  zugeklappt (`aria-expanded`), laufende Marke hervorgehoben (`aria-current`), kein Autoplay. Liste nach Quelle → Kurs →
  Kapitel, Zeilen als `rh-tile` mit eigenem Löschknopf (Rückfrage). Das Panel „Videos zu diesem Kurs“ auf Kurs- und
  Repertoire-Seite erscheint nur, wenn es Videos gibt, und bleibt bei einem Ladefehler still weg (Nebeninfo). Der
  Menüeintrag im Trainings-Menü erscheint nur, wenn das Konto Videos hat (kein MenuRegistry-Eintrag).
  **Videos aus geteilten Kursen:** gleiche Zeilen, leise als geteilt erkennbar — auf der Seite „Geteilt“ mit Symbol `group` in der Metazeile
  (statt des Datums), im Panel nur das Symbol mit `aria-label` vor der Dauer. Kein Lösch- und kein Download-Knopf (weglassen, nicht
  sperren); die Summenzeile nennt sie getrennt („Aus geteilten Kursen: 3“).
  **Abspielstand (1.187.0):** unter dem Video eine leise Zeile (0,9 rem, Ton `on-surface-variant`) „⟲ Weiter ab 12:34“ +
  Textknopf „Von vorne“, sobald an einer gemerkten Stelle weitergespielt wird; bei gesehenen Videos stattdessen „✓ Gesehen“
  in `--rh-success` (fett, Symbol + Wort, nie nur Farbe) + Textknopf „Als ungesehen markieren“. In den Listen: gesehen =
  `check_circle` in `--rh-success` (Seite: statt des Abspielsymbols + Wort „Gesehen“ in der Metazeile; Panel: Symbol mit
  `aria-label` vor der Dauer); angefangen = 4-px-Balken unter dem Titel (≤ 240/280 px, Fläche + 1-px-Umriss für E-Ink,
  `role="progressbar"`). Kein Balken bei gesehenen Videos.
- **Partie → Trainingszeit** (1.159.0): bei eigenen Partien am Brett, nicht bei Online-Partien, als Textknopf in der Kopfzeile (Uhr-Symbol,
  gepunktet unterstrichen): Dauer und Herkunft („von der Uhr“, „pauschal“, „von dir gesetzt“) oder der Grund, warum sie nicht
  zählt. Klick öffnet einen Dialog (420 px): ein Satz Erklärung, Stunden und Minuten, „Nicht mitzählen“; fehlt Datum oder
  Seite, steht dort der Link zum Korrigieren statt der Felder. Trainingsziele → Verlauf nennt Partien ohne Datum als kurze
  Liste mit Links, nur wenn es welche gibt.
- **Pläne (`/repertoires/:id/plans`, Issue #72):** Einstieg ist der Rahmenknopf „Pläne“ (`lightbulb`) im Kopf der
  Repertoire-Seite, unter 600 px wie „Abfragen“ nur das Symbol. Ohne Datei fehlen „Abfragen“ und „Pläne“: Es gibt nichts abzufragen,
  die Hauptaktion ist das Hochladen (d15). Seitenkopf nach 5.1 (Zurück-Pfeil, Titel, darunter leise der
  Name des Repertoires, Hilfe-Fragezeichen). Darunter EINE Leiste: Kapitelwahl (`mat-select`, Linienzahl in Klammern),
  Ansichtswahl als `mat-button-toggle-group` mit Text („Figur anklicken“ | „Merkregeln“ | „Aufbau“ | „Züge vergleichen“; unter
  600 px volle Breite, 13 px, ohne Häkchen), nur bei Bedarf das Ankreuzfeld „Nebenvarianten mitzählen“ und, nur in den ersten beiden Ansichten, der Regler „Vorschläge“
  (`mat-slider`, fünf Stufen, „weniger“ links, „mehr“ rechts, Vorgabe die Mitte, am Gerät gemerkt; die Stellung steht
  in Worten mittig unter dem Regler, nicht unter der ganzen Zeile (d15) und nicht in der Blase, die nur kurze Zahlen fasst). Kapitel und Ansicht
  stehen in der Adresse. An jedem Handy unter 600 px und im niedrigen Fenster (4.6) bleiben zwischen Repertoirename, Kapitelfeld, Zeile „3 Linien · …“ und dem Kasten
  oder Feld darunter 8 px sichtbar; über einem Feld sind das 16 px, weil seine Beschriftung über den Rahmen ragt (d15).
  Regler und Ankreuzfeld stehen dort hinter einem Textknopf (≥ 40 px, `expand_more`/`expand_less`, `aria-expanded`) rechts in der Zeile
  „3 Linien · …“. Er zeigt den geltenden Wert: „Vorschläge: üblich“, in Ansichten ohne Regler „Nebenvarianten: an/aus“; gibt es nichts
  einzustellen, fehlt er. Aufgeklappt stehen beide unter der Zeile. Daneben bleibt der gemeinsame Anfang einzeilig („…“), aufgeklappt steht er ganz da (d15);
  gekürzt wird im Inneren des Eintrags, damit der Trennpunkt davor bleibt (5.13). Der Vorlauf samt Kopfleiste nimmt höchstens 40 % der Höhe ein. (d16)
  Ein Kapitel ohne Namen heißt auf der ganzen Seite „Ohne Kapitel“, ohne Klammern (d15). Züge stehen in der gewählten Zugschreibweise (5.14), schwarze mit „…“ davor.
  - **Figur anklicken:** links die Grundstellung (höchstens 420 px, bleibt beim Scrollen stehen; unter 900 px oben), eine
    eigene Figur wählt man am Brett. Eine Chip-Liste darunter gibt es nur für Tastatur und Vorleser, sichtbar erst mit Fokus. Blaue Pfeile zeigen die ersten Züge der Figur mit der
    Zahl der Stellungen an der Spitze, die Strichstärke folgt dem Anteil; gelbe Pfeile sind ihre späteren Züge, ein Kreis
    markiert die gewählte Figur. Rechts je Zielfeld: Zug als Überschrift, leise Zahlenzeile (`.rh-dots`), Regelkasten,
    Belegkarten (vier, dann „Alle n zeigen“).
  - **Regelkasten:** 4 px Kante links und getönte Fläche (12 %) in `--rh-success`, bei einer schwachen Regel in
    `--rh-warn`; der Satz in 1 rem mit fetten Zügen, darunter leise die Zahlen. Die Warnfarbe allein genügt nicht: Bei einer schwachen
    Regel beginnt die Zahlenzeile mit „nicht ganz sicher“ (Zugpaare nennen dort ihren eigenen Grund; d15). Gibt es zu einem Zielfeld keine Regel, steht
    an derselben Stelle ein neutraler Kasten mit dem Grund. Werkzeuge als Textknöpfe unter den Zahlen: „Belege (n)“,
    „Ausnahmen (n)“, „Andere Fälle (n)“ klappen Belegkarten auf (immer nur eine Liste) und tragen wie „Begründungen“ den Pfeil `expand_more`/`expand_less` (d15), „Begründungen (n)“ klappt
    alle Bedingungen, die denselben Zug erklären, als `mat-checkbox`-Liste mit ihren Zahlen auf (auch in „Figur anklicken“): Welche der
    Grund sind, entscheidet der Nutzer. Mehrere gelten zusammen und stehen mit „und“ im Satz, die Zahlen werden neu gezählt; eine
    bleibt immer angekreuzt, höchstens vier; der Hinweis darüber nennt beide Grenzen, eine gesperrte Begründung behält die volle Textfarbe (d15). „Übernehmen“ (`bookmark_add`) und „Verwerfen“ (`close`) halten fest,
    „Umformulieren“ (`edit`) öffnet den Satz als Textfeld und übernimmt ihn in eigenen Worten; solange es offen ist, gibt es nur
    das „Übernehmen“ im Formular (d15); das in der Knopfzeile fällt weg. Es steht deshalb hinter „Umformulieren“: das bleibt stehen, und „Verwerfen“ rückt nicht unter den Zeiger (d16). Ohne Rückfrage, weil umkehrbar. Eine Knopfzeile am Kastenende zieht 8 px vom unteren Polster ab (d15).
  - **Selbstverständliches:** Regeln, bei denen der Zug sonst unmöglich wäre oder eine Figur kostete, stehen nicht unter den Vorschlägen,
    sondern eingeklappt am Ende des Abschnitts unter „Selbstverständlich (n)“ (Textknopf, `expand_more`), mit dem Grund als leise Zeile an der Regel;
    der Satz über dem aufgeklappten Abschnitt wiederholt ihn nicht (d15).
  - **Belegkarte:** kleines Brett (160–199 px auf jeder Breite, unter 600 px zwei Spalten mit höchstens 199 px (d15), ohne Brettknöpfe und Koordinaten: groß und drehbar wird es angepinnt) aus Sicht der trainierten Seite,
    darunter die Zugfolge ab dem gemeinsamen Anfang mit dem gemeinten Zug als Pille in `--rh-accent` 22 %, dann leise
    Linienzahl und Linienname (gekürzt, nie „?“) als `.rh-dots`, unten bündig, auf gleicher Höhe rechts der Symbolknopf „Brett anpinnen“
    (`push_pin`). Linien ohne Namen heißen hier und am angepinnten Brett wie in der Linienliste „Linie n“ (Platz im Kapitel, Erklär-Abschnitte zählen mit; d15).
  - **Nebeneinander:** bis zu drei angepinnte Bretter stehen als Kasten über der Ansicht, je Linie eines; jedes blättert mit
    ‹ › in seiner Linie. Ab dem zweiten Brett sind die Felder gelb eingekreist, die anders besetzt sind als im ersten.
    Unter 600 px bleiben die Bretter groß (78 % der Kastenbreite) und werden im Kasten seitlich gewischt.
    Beim vierten Versuch ist der Knopf gesperrt, sein Name nennt den Grund.
  - **Meine Merkregeln:** übernommene Regeln stehen oben in der Ansicht „Merkregeln“ mit den Zahlen von heute; eigener
    Wortlaut steht groß, der vorgeschlagene Satz klein darunter, die Notiz als Absatz. „Umformulieren oder Notiz“ öffnet
    zwei Felder an Ort und Stelle („Speichern“ ist dort der Primärknopf), „Wieder lösen“ macht die Regel zum Vorschlag.
    Verworfenes liegt eingeklappt unter „Verworfen (n)“ mit „Zurückholen“, im neutralen Kasten (`--mat-sys-surface-container`, Kante
    `--mat-sys-outline-variant`), nie per `opacity` abgeblendet. Ohne übernommene Regel sagt ein leiser Satz, wie eine hierher kommt (d15).
  - **Eigene Merkregel:** Textknopf `add` neben der Überschrift „Meine Merkregeln“ öffnet das Formular an Ort und Stelle (Satz als
    Pflichtfeld, Notiz). Belege sind die angepinnten Bretter der Seite, angehängt mit einem Rahmenknopf. Ist er oder „Speichern“ gesperrt, steht der
    zutreffende Grund daneben (nichts angepinnt, alles schon angehängt, Obergrenze erreicht; kein Text; d15). Löschen fragt nach,
    weil der eigene Text danach weg ist.
  - **Aufbau:** Karten (ab 260 px) mit den Zügen des Gegners als Überschrift und einem Brett ohne Knöpfe; gelbe Kreise um eigene
    Figuren, die nur hier so stehen, Züge nur dieses Aufbaus als Pille wie auf der Belegkarte. Anpinnen oben rechts.
  - **Züge vergleichen:** EIN Auswahlfeld (mehrfach, je Figur gruppiert, höchstens vier) oder der Textknopf bei einer Figur. Darunter
    die Tabelle der Unterschiede („3 / 5“, ab 80 % fett, bis 20 % leise, „–“ = stellt der Zug selbst her), zuerst nur die deutlichen,
    dann je Zug eine Spalte mit Merkregel und Belegkarten. Unter 900 px werden die Spalten im Kasten seitlich gewischt.
- **Repertoire gesperrt** („Eigene Änderungen sperren“): an der Karte das Symbol `lock` (18 px, leise) neben dem Titel, Erklärung im
  Tooltip; umgeschaltet im ⋮-Menü als Ankreuzpunkt (`menuitemcheckbox`) und im Bearbeiten-Dialog als Schalter mit Hinweiszeile. In der
  Dateiverwaltung steht oben ein Hinweiskasten mit `lock`; Ablage, Zerlegen-Schalter und Löschen sind gesperrt, Herunterladen bleibt.
  „Chessable-Aktualisierungen kommen weiter an.“ nur bei Chessable-Repertoires. Verliert das Repertoire dabei die Rolle als
  Schreibziel, sagt es eine Snackbar.
- **Gesamtbaum: eigene Züge entfernen und Entwurf sichern**: führt der letzte Zug der Stellung in die eigene Datei des Schreibziels, steht in der
  Fußzeile des Kommentarkastens der Rahmenknopf „Entfernen“ (≥ 44 px, `aria-label` „Aus meinem Repertoire entfernen“; am Handy mit diesem Text über der Zugliste); liegt er nur in einer hochgeladenen Datei oder im Kurs,
  steht stattdessen eine leise Hinweiszeile, ebenso (mit eigenem Text), wenn das Ziel ihn nur über eine andere Zugfolge erreicht. Vor dem Löschen eine Rückfrage mit der Zahl der Linien (Knopf „Entfernen“), danach eine
  Snackbar mit „Rückgängig“ (10 s); das Brett geht eine Stellung zurück. Verlassen mit offenem Entwurf fragt nach (Knopf „Verwerfen“).
- **Gesamtbaum: eigener Zug verdrängt Kurszüge**: steht an einer eigenen Stellung ein Zug des Schreibziels, stehen die übrigen Züge darunter
  (in beiden Sortierungen, sonst bleibt die gewählte Reihenfolge), mit normaler Stärke statt fett und leiser, die Herkunft wie gewohnt und
  dahinter rechts der Textknopf „Auch spielen“ (`add`, ≥ 44 px, in der Herkunftszeile, nie im Zug-Knopf; gesperrt, solange gespeichert
  wird; scheitert das, Snackbar und der Zug bleibt). Brettpfeile zeigen verdrängte Züge **nicht**: sie zeigen, was man selbst spielt. In
  „Stellungen üben“ ist so ein Zug kein Fehler: eigener Hinweis mit den eigenen Zügen, der Zug geht zurück.
- **Gesamtbaum: Statistik von einem Spieler** (nur mit `prep.view`): Rahmenknopf „Statistik von: …“ im Kopf (`person_search`), am Handy eine
  Zeile im Reiter Optionen. Das Fenster hat ein Suchfeld und ohne Eingabe die Gegner früherer Vorbereitungen. Ist ein Spieler gewählt,
  steht über der Zugliste eine getönte Zeile mit Name, „Letzte 10 Jahre“/„Alle Jahre“, Umschalter „Gegner | Vorbild“ (als Vorbild hat er
  meine Farbe) und ✕ (≥ 44 px). **Am Handy** ist sie eine Statuszeile: Name, darunter leise „als Gegner · letzte 10 Jahre“, dazu ✕; Antippen
  führt zum Umschalter „Spieler als“ in den Optionen, dort steht auch der Zeitraum. Unter der Zeile steht „Züge von …“ bzw. „Züge gegen …“, je
  nach Rolle und Seite am Zug. In der zweiten Zeile jedes Zugs steht rechts leise (12 px) „510 Partien · zuletzt 2026“, ohne
  Spieler der Trend oder die Zahl der Partien. Elo und Bedenkzeit gelten dann nicht: ⚙ fehlt, die Zeile in den Optionen ist gesperrt.
  Fehlen ältere Partien (Obergrenze beim Laden), steht direkt unter der Spielerzeile ein Satz in Warnfarbe mit Symbol, wie auf `/prep`; die
  Partienliste sagt es am Ende noch einmal leise.
- **Gesamtbaum: Partien des Spielers**: die Zeile „Züge von … · 240 Partien ansehen“ ist ein Knopf (≥ 44 px, Pfeil rechts), sobald es Partien gibt. Die
  Liste ersetzt die Zugliste, Brett, Zugzeile und Spielerzeile bleiben: oben „← Züge“ und „240 Partien, neueste zuerst“, je Zeile Gegner mit Elo,
  darunter leise „Jahr · Turnier“, rechts Ergebnis und Pfeil, am Ende „20 weitere“. Eine Teilpartie hat keinen Pfeil und sagt „nur die ersten Züge“.
  Eine Partie ersetzt die ganze Seite, steht in der Leseansicht und beginnt an der Stellung; „← Zurück“ und die Zurück-Geste führen zu derselben Zeile der Liste.
- **Gesamtbaum: Zeichen und Kommentar an eigenen Zügen**: `rate_review`, „Zeichen und Kommentar“, am Entwurf als Textknopf in der Entwurfszeile (am
  Handy eine Zeile wie „Schreiben in“), an einem gespeicherten eigenen Zug als Rahmenknopf vor „Entfernen“, davor leise „Dein Zug“. Das Fenster
  (440 px) hat die sechs Zugzeichen in einer Reihe (unter 380 px in zwei), darunter acht Bewertungen in zwei, je ≥ 44 px mit `aria-pressed` und Namen im Tooltip; ein
  zweiter Tipp nimmt das Zeichen zurück. Darunter das Kommentarfeld. Am Entwurf steht die Notiz im Kasten (zwei Zeilen); Zugzeichen und Bewertung
  stehen am Zug des Zugpfads („h4!? ±“) und bleiben dort nach dem Speichern. **Überall gleich:** Liste, Zugpfad und die Überschrift
  eines Kommentars zeigen am selben Zug dieselben Zeichen. Gespeichert wird die Notiz mit der Linie.
- **Gesamtbaum: Kommentar an einem Kurszug** (#88): derselbe Knopf, am Handy unter den Kommentaren im Reiter „Linien“; er schreibt in die Ergänzungen. Steht der Zug in
  mehreren eigenen Repertoires, nennt ein Menü ihre Namen. Mit ausgeblendeten Kommentaren hält er den Kasten nicht offen.
- **Gesamtbaum: Fehlergefahr der Stellung**: eine Zeile unter den Engine-Linien, „Fehlergefahr für Weiß: **hoch** kostet im Schnitt 9 %
  Gewinnchance“, dahinter `app-help-hint` mit `info_outline`; der Dialog sagt, was der Wert bedeutet, wie er entsteht und was er nicht sagt.
  Dahinter oder darunter der Textknopf `compare_arrows` „Beide Seiten vergleichen“, nur in der kompakten Handy-Zeile (`compact`) das Symbol allein mit
  `appIconLabel` (d16); darunter steht sein Symbol bündig mit der Zeile. Das Ergebnis ersetzt ihn („Nächste drei Züge: Weiß **gering** · Schwarz
  **hoch**“), eigenes „i“, kein Urteil „X hat es schwerer“ (sagt echte Partien kaum voraus). Keine Farbe je Stufe: hoch ist nicht schlecht.
  Das Wort ist „Fehlergefahr“ mit gering/mittel/hoch, nicht „Schwierigkeit“ mit leicht/schwer: gemessen ist, wie oft ein Fehler folgt, nicht, wie
  schwer ein guter Plan zu finden ist (eine ruhige Stellung mit vielen gleich guten Zügen hat geringe Fehlergefahr). Solange gerechnet wird „…“, ohne Wert keine Zeile.
- **Gesamtbaum: Engine-Ansicht**: Symbolknopf `memory` am Ende der Zugzeile, am Handy der Schalter „Engine“ in den Optionen, Vorgabe
  aus. Eingeschaltet steht die Leiste der Partieseite über der Zugliste (am Handy im Reiter „Züge“, das Brett bleibt stehen), der beste Zug
  als blauer Pfeil. ✕ schaltet sie aus. Ein Zug der Linie führt im Baum bis dorthin, eine eigene Nebenvariante gibt es hier nicht.
- **Gesamtbaum und Leseansicht breit**: Brett samt Leiste darunter passt immer ganz ins
  Fenster und bleibt stehen, wenn die Spalte daneben länger ist. Kommentar und Engine stehen über die ganze Breite untereinander.
  Der Griff darunter (`app-height-handle`, wie der Trenner im E-Book-Leser: ziehen, ↑/↓, Doppelklick = Vorgabe) verteilt die Höhe zwischen
  ihnen und den Zügen; gemerkt je Gerät und für beide Ansichten gemeinsam, mit und ohne Engine getrennt. Unter 900 px gibt es ihn nicht.
  Knopf „Aufteilung“ (`app-board-layout-menu`, `view_quilt`) neben den Schaltern für Kommentar und Engine: alles neben dem Brett (Vorgabe),
  Kommentar unter dem Brett (ab 900 px) oder drei Spalten Brett | Kommentar und Engine | Züge (ab 1 180 px, die Seite wird dafür bis 1 720 px breit,
  `--page-max-width-columns`); je Gerät gemerkt. Passt die Wahl
  nicht ins Fenster, gilt die Vorgabe. Den Griff gibt es nur in der Vorgabe, im Dialog keine Auswahl.
- **Gesamtbaum: Kommentare zur Stellung**: breit ein leicht getönter Kasten zwischen Zugzeile und Zugliste, fest 32 % der Brettbreite hoch (mindestens
  168 px, mit Engine 24 % und 124 px), damit die Liste beim Durchklicken nicht springt; der Text scrollt darin mit
  Weiterscroll-Schatten (`rh-scroll-hint-y`), ohne Kommentar sagt er das, immer leise (0,85 rem, 65 %; d15). Schalter `chat_bubble_outline`, Vorgabe
  an, je Gerät gemerkt. Unten steht fest, was den letzten Zug betrifft: Entwurf oder „Dein Zug“ mit seinen Knöpfen; sind die Kommentare
  ausgeblendet, bleibt nur diese Zeile. Unter 440 px Kastenbreite zeigen „Zeichen und Kommentar“ und „Entfernen“ nur ihr Symbol. In der
  Entwurfszeile zeigt die Notiz schon unter 640 px nur ihr Symbol; unter 440 px füllen Entwurfstext und Notiz-Symbol Zeile 1, „Verwerfen“ und der
  Hauptknopf stehen zusammen in Zeile 2, der Hauptknopf nie allein (d16). In der Grundstellung kommen sie erst auf Knopfdruck. Am Handy
  oben im Reiter „Linien“, dort immer offen. Je Kommentar der Text (nach vier Zeilen gekürzt, „mehr“/„weniger“), darunter die einzige
  Linie oder, bei mehreren, was allen gemeinsam ist (Repertoire, Kapitel) mit der Zahl der Linien. Unter 480 px Kastenbreite bricht die einzige Fundstelle um: erst die Linie,
  darunter Repertoire und Kapitel, nichts wird gekürzt (d16). Aufgeklappt (gilt für alle Kommentare, je Gerät
  gemerkt) je Fundstelle eine Zeile zum Antippen (≥ 44 px): der Name der Linie unterstrichen, dahinter „und N weitere“ aus demselben Kapitel, darunter leise
  „Repertoire · Kapitel“, Nebenvarianten mit kleinem Rahmen-Etikett. Sie öffnet die Linie im Repertoire an dieser Stelle. Drei Kommentare stehen da, „Alle N Kommentare
  anzeigen“ bringt den Rest. Reihenfolge: Kapitel, Einleitung, Nebenvariante. Beginnt oder endet ein Text mitten im Satz, steht der Zug
  davor bzw. danach halbfett mit dabei („**4.Sc3**, und das zählt, wenn Schwarz **4...d5**“).
- **Linienansicht** (`app-line-view`, `features/lines/`; Repertoire-Linie, geteilte Linie, Kurslinie): Rahmen, Knopfreihe, Reiter und Tasten der Partieansicht
  (oben, `shared/board-view/`), je ein eigenes Einstellungsbündel für Repertoires und Kurse. Ein gezogener Zug wird sofort Variante und startet nie die Engine; Zeichen und Kommentar
  stehen unter dem Brett, Löschen (`Entf`) gibt es nur an eigenen Zügen, mit „Rückgängig“. Wohin gespeichert wird, steht im Kopf der Zugliste:
  im eigenen Repertoire „Ergänzungen“, sonst „Eigene Analyse“; ohne Konto bleibt es vorläufig. „Ansicht anpassen“ stellt für Repertoires auf „Erst speichern,
  wenn ich sie übernehme“ oder „Direkt ins Repertoire“ um; direkt geht nur bei komplett eigenen, bei Kursen bleibt es bei den Ergänzungen. Ein eigener Zug neben dem des Repertoires ist nur Alternative, das Training fragt weiter den bisherigen.
  Bewertungen und Kurve gibt es hier nicht. Am Handy sitzt eine einzelne Symbolaktion neben dem ⋮ (`.beside-menu`). Im App-Vollbild hochkant nimmt das Brett die ganze Breite.
- **Leseansicht** (`app-reading-view`, `shared/reading/`; Trainer, „In welchen Repertoires?“, Gesamtbaum und Partiefenster): eine Partie oder Linie mit
  Kommentaren und Varianten lesen. Breit steht rechts neben dem Brett oben der **Kommentar zum Zug auf
  dem Brett** an festem Platz (40 % der Höhe, mit Engine 28 %) und darunter die Notation; die Spalte ist so hoch wie Brett und Zugleiste, beide Kästen
  scrollen innen mit Weiterscroll-Schatten (`rh-scroll-hint-y`, d15). In der Notation zeigt ein Punkt „hat Kommentar“, Varianten sind zugeklappt (erste Züge, Kommentaranfang) und öffnen
  unter ihrem Zug. Der Symbolschalter `chat_bubble_outline` links unter dem Brett („Kommentar neben dem Brett“, je Gerät gemerkt) holt die Kommentare in
  den Text der Notation, der Kasten entfällt. Handy (bis 768 px Breite, ab 560 px Höhe): fester Rahmen, Reiter Kommentar / Züge, immer
  nur EINE Linie; unter dem Kommentar „Statt 3.Lc4“ mit einer Zeile je Variante, antippen öffnet sie. In einer Variante führt die farbige
  Leiste (`secondary-container`) eine Ebene zurück, Pfeile und Pfeiltasten bleiben in der Variante. Ein Zug im Kommentar zeigt nur seine
  Stellung, dieselbe Leiste führt zurück. Daneben schaltet `app-engine-toggle` die Engine zu (5.12): breit über der Notation, am Handy
  im Reiter Züge; ein Zug ihrer Linie zeigt ebenfalls nur seine Stellung. Hat eine Partie keinen einzigen Kommentar, entfallen Kasten
  und Schalter, am Handy ohne Varianten auch die Reiter. Über einer offenen Linie steht nur „Alle Linien“, nicht der Seitenkopf (`reading-hide`); das Brett
  füllt das Fenster. Die farbige Leiste steht breit direkt über der Notation, damit Kommentar und Engine nicht springen. Ein einzelner Umbruch um
  einen Zug mitten im Satz eines Kommentars gilt nicht als Absatz; Leerzeilen und Zugfolgen behalten ihre Zeilen. Die Schalter unter dem Brett haben
  4 px Abstand, unter 376 px keinen, im Lernbildschirm des Trainers genauso. (d16)
- **Partiefenster** (Nachspiel-Dialog der Meisterpartien und „Ähnliche Partien“): Kopf mit Spielern und Schließen, darunter die
  Leseansicht. „In welchen Repertoires?“ und die Bewertungskurve stehen breit unter dem Brett, am Handy im dritten Reiter **Extras**
  (`more_horiz`); dort ist der Dialog der feste Rahmen, das Brett nie unter 200 px, der Inhalt darunter nie unter 90 px. In einer Variante
  bleibt die Kurve bei dem Zug, den sie ersetzt. Meisterpartien bringen ihre Varianten mit; ist der Kommentar übersetzt, stehen die
  Varianten, die er schon als Text enthält, nur dort. Bis 768 px füllt das Fenster den ganzen Bildschirm, ohne Rahmen und Rundung. Auf jeder
  Breite nennt der Kopf „Weiß – Schwarz“ und das Datum in der App-Sprache (unbekannt: entfällt; d15).
- **Baum eines einzelnen Repertoires** ist der Gesamtbaum mit nur diesem, keine zweite Ansicht: „Baum“ auf der Repertoire-Seite öffnet ihn.
  Überschrift „Nur „Name““, mit dazugenommenen „„Name“ + 2“, 24 px, einzeilig mit Auslassung; der Zurück-Pfeil führt zum
  Repertoire. Im Auswahlfenster ist dieses fest angehakt, darunter steht, dass die Wahl nur für diesen Aufruf gilt. „Teilen“
  steht als Symbol im Kopf rechts, am Handy in der Brettzeile der Optionen, nur bei genau einem Repertoire und ohne Entwurf.
- **Gesamtbaum am Handy** (unter 600 px): fester Rahmen (4.6), Fußzeile aus. Von oben: Kopf (Zurück, Titel, Weiß/Schwarz),
  Brett (so breit wie möglich, höchstens `100dvh − 375px`, nie unter 240 px), Zugzeile („Einen Zug zurück“, Start und Züge
  einzeilig, waagrecht wischbar, das Ende sichtbar, Entwurfszüge kursiv), Inhaltsbereich (nie unter 96 px, scrollt allein),
  Leiste mit sicherem Rand unten. **Vier Reiter** mit Symbol und Beschriftung, `aria-pressed`: Züge (`account_tree`), Linien
  (`filter_list`), Trainieren (`fitness_center`), Optionen (`tune`). Der Inhalt ersetzt die Zugliste, kein Fenster über dem
  Brett; ein Zug, „Zurück“ und die Zugzeile führen zu „Züge“. Linien ohne Auskunft und Trainieren ohne Angebot sagen es in
  einem Satz, aber erst, wenn die Antwort zur Stellung vollständig da ist: vorher steht dort der Zustand (Ladekreis, Ladefehler mit
  „Erneut versuchen“, Index im Aufbau, „Gespeichert …“), auch in der Linienliste selbst; je Trainingsart ein großer Knopf mit Erklärung. **Optionen** sammelt Brettwerkzeuge (44 px; die Knopfzeile
  über dem Brett entfällt, im Brett-Vollbild bleibt der Ausgang; Vollbild fehlt, wo der Browser keins kann), Repertoires,
  Schreiben in, Reihenfolge, Elo und Bedenkzeit, Datenbankzüge, Siege und Remis, Trend, Bewertung, Engine, Pfeile. **Entwurfsleiste:** bei offenem Entwurf stehen
  statt der Reiter „Zurück“, „Verwerfen“, „Speichern“; der Inhalt zeigt die Züge samt Zahl der neuen und Ziel;
  die Zeile „Schreiben in“ (`edit_note`, ≥ 44 px) öffnet die Wahl des Ziels.
  „Gespeichert …“ bzw. „Neu laden“ steht oben im Inhalt, die Reiter sind dann wieder da.
  **Stellungen üben** im selben Rahmen: Zustand und Hinweise im Inhaltsbereich, Nochmal bzw. Weiter | Lösung zeigen | Beenden in der
  Leiste unten (≥ 44 px, nur Text) auf drei festen Plätzen, ein fehlender bleibt leer; die Zusammenfassung scrollt im Inhaltsbereich.
  Auf beiden Seiten stehen Meldungen (5.7) über der Leiste; ihre Höhe wird gemessen, und die Leiste bleibt antippbar. Kopf und Entwurfsleiste brechen bei großer Schrift
  oder 320 px um. Ab 600 px gilt die breite Ansicht.
- **Linien-Seite eines Repertoires** (`/repertoires/:id`): Listen-Seite nach 5.3. Kopf: Zurück, Name, „Lernen“ umrandet, „Abfragen“ gefüllt (im
  Lochfinder umrandet, dort ist „Löcher suchen“ die Hauptaktion), alles Übrige im ⋮: Flashcards, Entscheidungen, Pläne, Reihenfolge, Teilauswahl,
  Sammelaktionen. Über den Sammelaktionen steht, für wie viele Linien sie gelten: „Alle Linien (n)“, mit Suche oder Stellung „Gefundene Linien (n)“.
  Reiter „Linien n | Baum | Lochfinder | Bearbeiten“ mit Beschriftung statt Symbolen. Suche über Kapitel, Namen, Eröffnung und Züge, zusammen mit der
  Stellung auf dem Brett. Kapitel = getönter Balken (Pfeil, Name, „n Linien“, ⋮); die Farbe steht nur da, wenn sich die Kapitel darin unterscheiden.
  Zeile: Name (Eröffnung leise dahinter), Züge, Stand als Symbol und Wort (`schedule` fällig `--rh-warn`, `check_circle` gelernt `--rh-success`,
  `add_circle_outline` neu, `pause_circle` pausiert, `info` Info) mit der Stufe dahinter, Knopf „Üben“ (getönt, wenn fällig) bzw. „Lernen“ (neu, getönt).
  Die Zeile richtet sich nach der Breite der LISTE (Container-Abfrage, unter 520 px): Stand als dritte Zeile, Knopf nur mit Symbol. Kästchen zum
  Markieren für Flashcards nur nach „Linien für Flashcards auswählen“, sonst einzeln im ⋮ der Zeile. Ab 768 px Brett und Liste nebeneinander; darunter
  beginnt die Liste sofort, „Brett“ neben der Suche klappt das Brett auf (gemerkt je Gerät).
- **Repertoire-Übersicht**: Listen-Seite nach 5.3 mit den Reitern Alle | Weiß | Schwarz (nur wenn es verschiedene Farben gibt; „beide“ zählt zu
  jeder). Eine Tabelle ohne Abschnitte: Klick auf einen Spaltenkopf sortiert, der zweite dreht um, der dritte stellt die Vorgabe her (zuletzt
  Geübtes oder Angelegtes oben); Zeilen ohne Wert stehen immer unten. „Filter“: Art als Kästchen (Eigenes, Kurs, Prep, Geteilt), Verwendung als
  Auswahl, am Handy dazu „Sortieren nach“. „Ausblenden“ im ⋮ nimmt eine Zeile heraus; neben den Chips steht dann „3 ausgeblendet“ als Schalter, der
  sie blass wieder zeigt. Sortierung, Filter und Ausgeblendetes gelten je Konto.
  Zeile: Name (darunter Kategorie, Freigabe, Beschreibung), Art (ab 900 px), Farbe, Verwendung und Merkmale als Symbole (ab 1100 px; `event_repeat`
  Wiederholen, `extension` RepCheck, `person_search` Gegnervorbereitung, `public`, `lock`, `cloud_done` offline), „Zuletzt geübt“, Knopf „14 fällig“ (getönt) oder „Üben“ (umrandet). Offline speichern steht im ⋮.
- **Lochfinder über mehrere Repertoires** (`/repertoires/holes`): links Brett, rechts dasselbe Werkzeug wie im einzelnen Repertoire; darüber eine graue Zeile,
  dass die Auswahl des Gesamtbaums gilt, mit Link „Auswahl ändern“. „Im Gesamtbaum“ steht als Rahmenknopf unter dem Brett, erst mit gewähltem Loch.
  Unter 900 px untereinander, das Brett bis zum ersten gewählten Loch unten. Einstieg: ☰, Symbol `travel_explore` im Gesamtbaum (am Handy im Reiter „Optionen“)
  und ein Link vor der Suche im einzelnen Repertoire.
  Solange kein Zug da ist (keine Linien, nichts gewählt, keine Repertoires), entfallen Statistikzeile und Zahnrad, damit Satz und Knopf über den
  Reitern sichtbar sind. (d16)
- **Partien prüfen** (`/repertoires/check`): Kopf mit Zurück-Pfeil, darunter Datum, Bedenkzeiten als Chips (Mehrfachauswahl) und der
  Primärknopf „Prüfen“ (gesperrt mit Grund darunter). Der Schalter „Auch Partien von Lichess und chess.com“ (Vorgabe aus) steht davor; was dabei
  herauskam, steht je Plattform als graue Zeile unter der Zusammenfassung, ohne Namen im Profil ein Hinweis mit Link dorthin. Partien auf einer
  Plattform öffnen in neuem Tab mit `open_in_new`. Das Ergebnis steht in bis zu drei Abschnitten untereinander: „Du bist abgewichen“,
  „Der Gegner ist abgewichen“, „Dein Repertoire endet hier“, je mit Zahl und einem Satz, was es heißt; nur der erste ist ein Fehler, keiner
  in Fehlerfarbe. Je Stelle ein kleines Brett (200 px, am Handy 128 px) aus eigener Sicht mit rotem Pfeil für den gespielten und grünem für
  den Zug des Repertoires; beide Züge stehen auch als Text daneben. Zehn je Abschnitt, dann „… weitere zeigen“. „Diese Stellen
  wiederholen“ ist Rahmenknopf im Kopf des ersten Abschnitts. Einstieg: Rahmenknopf im Kopf der Repertoire-Liste, unter 600 px nur im ☰. Ausgeblendetes erscheint auf Wunsch gedämpft, seine Knöpfe nicht (5.4).
- Partieformular-Werkbank (RookHub und LeagueHub): neben dem Brett endet die Zuglisten-Karte auf Höhe der Brettkarte
  (mindestens 320 px), die Liste rollt darin; einspaltig ohne eigenen Rollkasten. (d14)
  Kursiv in der Zugliste heißt „von Hand statt vom Formular“ und erscheint nur, wenn Formular-Einträge vorliegen; ohne aufbewahrtes
  Formular ist kein Zug kursiv. (d16)
- **Farbzeichen für Weiß und Schwarz** neben Wort, Namen oder Zahl: gezeichnete Form mit festen Farben (`#fff` bzw. `#333`) und Rand, in der
  Partienliste als Quadrat an Spielernamen und Genauigkeit, in der Punktepartie-Liste als Kreis. Nie Schriftzeichen wie ●, ○, ♔ oder ♚: Sie
  nehmen die Textfarbe an und wirken in einem der beiden Designs umgekehrt. (d16)
- Benachrichtigungen unter 600 px: Der Zeitpunkt steht als Meta-Zeile unter dem Text, an dessen linker Kante. (d16)
- Punktepartie: „Auch auf Lichess suchen“ erscheint auch im niedrigen Laptop-Fenster (Höhe bis 800 px) erst mit
  Suchtext, wie schon am Handy. (d14)
- Punktepartie, beendeter Lauf: Das Brett zeigt die Schlussstellung mit letztem Zug, nie die Grundstellung; ohne Verlauf (gelöschte
  Partie) kein Brett. Direkt nach dem Schlusszug steht noch der eigene Zug; „vor“ und „Ende“ führen von dort zur Schlussstellung. Der Rückblick hat einen klebenden Spaltenkopf Zug · Partie · Du · Punkte. (d15)
- „Wer löst“: Ist das Zugrecht eines Diagramms unbekannt (sideKnown = false), nennt der Satz über dem Brett die
  angenommene Farbe („Du bist am Zug mit Weiß/Schwarz“) statt nur „Du bist am Zug“. (d14)
- Ziele-Tracker: Stufen unterscheiden sich durch die Form, nicht durch zwei ähnliche Töne: „teilweise“ = halb gefüllte
  Zelle, „alle Ziele“ = ganz gefüllt, in der Legende genauso. Der Tracker beginnt am Handy bei der laufenden Woche
  (appScrollEnd) und zeigt mit rh-scroll-hint-x, dass er scrollt. (d14)
- `.overview-card-meta` gilt für alle leisen Zeilen der Karte: Angaben, Herkunft, Beschreibung (höchstens zwei Zeilen,
  voller Text im title) und Leer-Satz. (d14)
- Abzeichen der Karte (Thema des Kurses, Art des Repertoires) nutzen `.overview-card-chip` (getönte Primärfarbe);
  keine eigene Farbe je Art. (d14) Sie stehen an Kurs- und Repertoire-Karte vorn in der Unterzeile, vor der Anzahl (etwa 6 px Abstand,
  kein Trennpunkt danach), nie in einer eigenen Zeile über dem Fortschrittsbalken. (d15)
- Kopfknöpfe am Handy bekommen ihr Maß aus `.overview-head` (12 px Polster, Kurztext `.overview-short` mit 4 px
  Abstand). Steht ein zweiter Knopf mit langem Titel daneben (Repertoires), zeigt der Hauptknopf bis 420 px nur „+“
  (Name in aria-label und title). (d14) Das gilt nur, solange der zweite Knopf wirklich da ist; in der leeren Liste trägt der Hauptknopf seinen Kurztext. (d15)
- Offline-Liste (Server nicht erreichbar oder Offline-Modus): nur Aktionen, die ohne Server gehen; Anlegen, Hochladen und das
  Aktualisieren-Banner fehlen. (d14)
- **Offline-Modus der Repertoires** (#76, `docs/frontend/repertoire-offline.md`): `mat-slide-toggle` als eigene Zeile unter dem
  Kopf der Liste, erst wenn es eine Kopie gibt, und auch während des Ladens bedienbar. Im Repertoire mit Netz ein Symbolknopf
  (`cloud_off`) im Kopf, in der Kopie ein Banner mit Datum und einem Knopf („Offline-Modus beenden“ bzw. „Erneut versuchen“). Was den
  Server braucht, fehlt ganz, statt gesperrt dazustehen. Lädt eine Seite mit Kopie über 3 s, bietet sie die Kopie an.
- Woodpecker im Zustand „bereit“: Zyklusnummer und Zieldauer gehören zu dem Zyklus, den der Startknopf beginnt, nicht
  zum beendeten. (d14)
- Karteikarten: Druckblätter (`.fc-sheet`) sind wie `.ws-sheet` immer weiß mit schwarzer Schrift (`color-scheme: light`), auch in der
  Vorschau im dunklen Design. Titel und Kapitel brechen dort um, statt mit „…“ zu enden; die digitale Lernkarte bleibt einzeilig mit
  vollem Text im `title`. (d15) Die Druckvorschau zeigt das Raster des Ausdrucks: ab 900 px zwei feste Zeilen zu 135 mm je Blatt, darunter jede
  Zeile mindestens im Seitenverhältnis der gedruckten Karte; dort wächst nur die Zeile mit dem langen Text, statt ihn abzuschneiden. Bretter einer Reihe
  stehen auf einer Linie direkt unter dem höchsten Kartenkopf der Reihe (ohne `subgrid`, z. B. Chromium 111, unten bündig). (d16)
- Linien durchsehen: Linienansicht (oben) mit dem zusätzlichen Reiter „Linien“ (Kapitel, Stand, Häkchen, Herz, Teilen; darüber Kommentarsprache und
  Flashcards). Im Kopf „‹ Linie 3 von 41 ›“, Abspielen und Aufgabenblatt. Der Kommentar des Kurses steht unter seinem Zug und läuft nicht mit.
  Diagramme ohne Könige sind nur zum Ansehen: keine eigenen Züge, keine Kommentarzeile, kein Raum.
- Endlos-Modus: Ein Durchgang heißt immer „Lauf“ (englisch „run“, kroatisch „niz“, ungarisch „futam“), nie „Spiel“, „Kette“ / „gauntlet“ /
  „lanac“ / „lánc“ (`d4-partien-texte.spec.ts`, d16): „Neuer Lauf“, „Archivieren & neuer Lauf“,
  „Lauf vorbei“. Einstellungen, die gerade nicht wirken, werden nicht gezeigt: Im ersten Lauf steht statt der Schwellenfelder ein Satz,
  die Vorschau der Wertungen bleibt. (d15)
- Einzeln geöffnete Buchaufgabe: „Nächstes Puzzle“, „Zufällig“ und das automatische Weiter gibt es nur, wenn man das Buch
  durchlaufen darf (`canBrowseBook`). (d15)
- Rekonstruktion: Der Editor trägt eine Überschrift, die sagt, was bearbeitet wird („Teil 2 bearbeiten“ bzw. die Art des neuen Teils).
  Zähler über Züge heißen „Halbzug n von m“, über Züge und Stellungen gemischt „Schritt n von m“. (d15)
- Geteilte Linie `/l`: Name, Datum und Gültigkeit als `.rh-dots`; der Name wird nie gekürzt, die Zeile bricht zwischen den Angaben um. Die
  Linienauswahl ist ein `mat-select` mit Umriss, 44 px hoch. (d15)
- Stellungssuche im Repertoire: PGN-Platzhalter („?“, „-“) erscheinen nie als Kapitel- oder Linienname. Die Anzeige läuft über
  `pgnHeaderText`, ohne Namen steht „(unbenannte Linie)“. (d15)
- Wochenpost, Liste: Breit stehen Titel, Aktionen und zuletzt Stift und ⋮ in einer Zeile; unter 600 px stehen Stift und ⋮ neben dem Titel
  und die Aktionen rechtsbündig darunter. (d15)
- **Lesetexte sind höchstens 75 Zeichen breit** (Notizbuch, Nachspielen); das Fenster für lange Kurs-Kommentare ist so breit wie
  seine Textspalte. Das Rohzitat ist zugeklappt. Weiter und Überspringen stehen beim Trainieren immer rechts. (1.245.3)
- Endlos-Ergebnis: Kopf mittig. Hilfe: Zeichen vor den Titeln in fester Breite. (1.245.3)
- Kurse: der Kopf verweist nie auf die Seite, auf der man schon ist; der Kommentar einer eingefügten Stellung steht unter dem Brett. (1.245.3)
- Der Stellungseditor nennt den Grund, wenn eine Stellung unmöglich ist (auch: die falsche Seite steht im Schach). (1.245.3)

### 8.2 Turnierseite (`src-turnier/`)

- Gleiches Material-Thema und gleicher Design-Modus wie RookHub (Cookie geteilt); theme-color `#172345`.
  Navbar `shell/turnier-navbar.component.ts`: ≤ 768 px Kopfknöpfe + ⋮; 769–1023 px „Zu RookHub“ nur als Symbol
  in den Maßen der Symbolknöpfe daneben (48 px, Symbol 24 px, d16);
  auf `/login`, `/register`, `/forgot-password`, `/reset-password` kein „Anmelden“. Der aktive Weg trägt in der Zeile
  Primärfarbe, 600 und einen 2-px-Unterstrich (Innenschatten), im ☰ Primärfarbe + 600; beide mit
  `aria-current="page"` (E-Ink-Rahmen 3.6), „Gemerkt“ nur exakt auf `/tournaments` (d4-t-navbar-aktiv-marker-fehlt).
- **Turnierkarte** (`features/tournament-directory/tournament-card.component.ts`): vier feste Plätze
  Merken | Kalender | Ausblenden | Melden (40 px); fehlt eine Aktion, hält `.tc-slot` den Platz. ≤ 600 px:
  Kurzwort unter jedem Symbol, Fläche ≥ 64×48, Radius 12, `justify-content: space-between`. Gemerkt =
  gefülltes Symbol + `color-mix(var(--mat-sys-primary) 16%)`. Gedrängte Fassung `.tc-overview` für Karten-Popup
  und Kalenderfenster. Die Karte ist **als Ganzes klickbar** (5.2): die Fläche gehört dem Namen (Detailseite), die vier
  Aktionen und Angaben mit Tooltip bleiben eigene Ziele; in der Liste ist die umgebende `mat-card` die Kachel (samt
  Polster), als Kurzansicht die Karte selbst. Ebenso die Zeilen der Merkliste (Fläche = Titel, „Merken aufheben“ eigenes
  Ziel; solange ein Turnier geöffnet wird, ist die Zeile gesperrt).
- **Karten-Pins** (`pin-palette.ts`, `map-pin-marker.ts`, Leaflet): eingefärbt nach **genau einem** Merkmal
  (Bedenkzeit | Turnierart | Nachwuchs | Geschlecht), Rand je Füllung von Hand, Zahl auf hellen Füllungen dunkel
  (`darkLabel`). **E-Ink** (`pin-eink.ts`, 1.155.0): Schwarz/Weiß-Muster statt Farben — voll, offen (weiß mit dickem Rand), schraffiert,
  gepunktet (gemischt), hellgrau mit gestricheltem Rand (nicht eingeordnet); die Zahl steht auf weißem Feld, gemerkt = Doppelring,
  nur ungefähr verortet = Oval um die Spitze. Köpfe etwas größer (Radius 9). Die Legende zeichnet dieselben Pins, ist anfangs offen und steht
  in Reihen unter der Karte; Karte (dort ≤ 42 % der Höhe) und Legende passen am Boox (960 × 1280, 200 %) in den ersten Bildschirm.
- Gleichnamiges Turnier am selben Tag: eigene Karte mit Hinweis (r2-t-dup-cards). Titel nur echte (GM, IM …).
- Geteilter Turnier-Link: dieselbe Knopfreihe wie die Detailseite — Merken (primär), Beobachten, Volle Ansicht,
  Teilen (r2-t-public-actions).
- **Merken ist auf allen Breiten der gefüllte Hauptknopf** (`mat-flat-button color="primary"`, Klasse `bookmark-primary`) —
  die Entscheidung vom 27.09. (Rahmenknopf am Laptop) ist mit d10 aufgehoben; „Merken aufheben“ bleibt ein Rahmenknopf
  (d10-t-merken-kein-hauptknopf-ab-tablet). Mannschaftsergebnisse über `LocalScorePipe` (de „1,5 : 6,5“, d10-t-ergebnis-dezimalpunkt).
- **Link-Vorschau** (1.226.0): eigene Karte 1200 × 630 ohne Brett in den Farben des Vorschaubilds (`#14213f`, Akzent `#f9a51a`), Name groß,
  darunter Termin, Ort und Bedenkzeit mit Bezeichnung; was fehlt, entfällt. Nicht mehr ausgeschrieben = rote Marke mit
  diesem Wortlaut neben „Turnier“ (nie „Abgesagt“: das weiß die Vorschau nicht), nicht bei zusammengeführten Einträgen. Kleinste Schrift 30 px.
- Datenschutz mit eigener Einleitung (`LegalSiteKind 'turnier'`).
- **Kalender am Handy** (Agenda, d7): 3 Turniere je Tag („+n weitere“ klappt auf, 44-px-Ziel in der Akzentfarbe, d16), nach Kalenderwochen gegliedert
  (Kopf „KW 41 · 5.–11. Okt.“) mit Wochen-Sprungleiste darüber (nicht klebend — die Reiter-Hülle ist ein
  Scroll-Container). Mannschaftsfenster filtert Titel wie die Tabellen (`chessTitle`), ohne echten Titel keine Spalte,
  öffnet mit `autoFocus: 'dialog'` (sonst trägt „Schließen“ die Fokus-Tonfläche, d9). Brettnummer und Elo stehen dort
  rechtsbündig mit `tabular-nums`, Kopf und Zellen gleich (d15).
- Monatsraster: Tage der Nachbarmonate zeigt die Fläche (durchsichtig mit feiner Innenlinie), nie eine Deckkraft: Ihre
  Einträge sind bedienbar. (d16)
- Verzeichnis-Einträge (d9): Region über `regionText()` — Platzhalter („-“, „?“) zählen nicht, dann nur der Verband;
  Namen über die Pipe `directoryName` — von chess-results genau auf 50 Zeichen gekappte enden mit „…“. Im Melden-Dialog
  heißt der Zustand „Liga“ (`tournamentDirectory.report.league`), nie die Filter-Beschriftung.
  E-Ink: Umkreis-Regler mit schwarz umrandeter weißer Spur, schwarzem Füllteil, weißem Griff mit Rahmen
  (komponentenlokal per `:host-context(html.eink)`).
- **Kalender-Filterfeld** (b1): Zeilen nach Sinn statt Fließblock — Zeitraum/Umkreis (Handy; sonst nur eigener
  Zeitraum), Suche allein, Art/Alter/Geschlecht, Schalter, Bedenkzeit + Wochenende + „Mind. Teilnehmer“ (14rem) +
  Zurücksetzen. Am Handy stehen Zeitraum und Umkreis nur nebeneinander, wenn beide ganz hineinpassen. Wertechips unter
  der Leiste nur bei zugeklapptem Filter.
- **Turnier-Tabellen** (b1): Team-Spalte „Punkte“ nur, wenn ein Team Punkte hat; Teamname am Handy mit „…“; Rang und
  Punkte 4rem, der Teamname nimmt den Rest (d4). Spieler-
  tabelle 769–1023 px ohne FIDE-ID, Verein ≤ 12rem mit „…“. Leere Paarungen: ohne Runden keine Rundenauswahl; EINE
  Aktion im Leerzustand — „Aktualisieren“ (Detailseite) bzw. „Volle Ansicht“ (`/t/:id`).
- **Breitbild ≥ 2400 px** (u1): Turnierkalender zeigt Liste (Karten zweispaltig) und Karte nebeneinander unter EINEM
  Reiter „Liste & Karte“ (Kartenspalte klebt als Flex-Säule `100vh - 17rem`: Hinweise und Trefferzeile fest, die Karte
  füllt den Rest — b1), Kalender bleibt Reiter; Turnier-Detail und `/t/:id`: Spieler/Teams
  als Reiter links, Paarungen der gewählten Runde rechts in eigenem klebendem Scroll-Kasten. Abfrage im Code über
  `wideScreen()` (`src-turnier/app/core/wide-screen.ts`, mit Rückruf zum Nachladen). Darunter unverändert Reiter.
- Turnier-Detail und `/t/:id` in `min(--page-max-width, 96vw)` (Tabellenseite, 4.1; vorher fest 1 100 px). Niedrige
  Fenster (`max-width: 768px and max-height: 720px`, Boox 200 %): Kalender-Titel nur für Vorleser; jede Ansicht trägt genau
  ein Seiten-ⓘ (`.low-help`) — Liste und Karte hinter der Trefferzahl (steht dort schon „Anmelden ⓘ“, trägt dieses den
  Seitentext mit), Kalender hinter dem Monatsnamen; Filterknopf 44 px hoch wie die Felder daneben (d15). Detail-Kopfkarte mit 4-px-Polstern, 40-px-Knöpfen, Suchzeile kompakt wie am Laptop.
- Turnier-Detailseite: Rückpfeil zum Kalender (`.detail-back`, 5.1) als Symbolknopf links vom Titel, auf Höhe der ersten
  Titelzeile. In niedrigen Fenstern stehen Pfeil, Titel und ⋮ ohne Zwischenraum, damit der Kopf nicht höher wird. Der geteilte
  Link `/t/:id` bleibt ohne Pfeil. (d16)
- **Spielernamen sind Knöpfe** (1.006.0): in der Startliste (Tabelle und Handy-Karte), in den Einzelpaarungen und im
  Mannschaftsfenster öffnet der Name die **Begegnungen** des Spielers (`player-encounters-dialog.component.ts`,
  Inhalts-Dialog 560 px, `autoFocus: 'dialog'`). Aussehen: Akzentfarbe ohne Unterstreichung (erst bei Hover) — in der
  Startliste stünde sonst neben dem unterstrichenen Verein ein zweiter Unterstrich je Zeile. In der Handy-Karte gehört
  der Name dem Dialog, die übrige Karte schaltet weiter den Stern. Im Dialog je Runde eine Zeile Runde | Farbkästchen,
  Brett, Gegner (klickbar, wechselt auf ihn), Wertung | Ergebnis rechts; die erste offene Runde ist getönt und trägt
  den Chip „Nächste Runde“, weitere offene „geplant“.
- **Startliste:** Die Startnummer der Spielerkarten steht in `on-surface-variant`, nicht blasser. Findet die Suche
  niemanden, verschwindet auch der Tabellenkopf; es bleibt nur der Satz (`.search-none`). (d15)
- **Turnierverlauf** (`/tournaments/history`, 2026-11-28): neben dem Spielernamen ein Textknopf „FIDE-Profil“
  (`mat-button`, `open_in_new` hinten, neuer Tab) nur mit bekannter FIDE-Kennung; je Zeile als Nebenziel (5.3) ein
  `mat-icon-button` `open_in_new` RECHTS neben dem Zeilenknopf (Geschwister in `.row-line`, Trennlinie an der ganzen
  Zeile, 44 × 44 px auch am Handy) auf die chess-results-Spielerkarte mit Elo-Berechnung, ohne Startnummer auf die
  Turnierseite. Im Seitenkopf rechts `mat-stroked-button` „Elo-Rechner“ (`calculate`) in `.head-actions`, daneben
  (1.109.0) als Link `mat-stroked-button` „ÖSB-Elo-Vorschau“ (`trending_up`, `open_in_new` hinten, neuer Tab) nur mit
  bekannter ÖSB-Personennummer des offenen Reiters — ohne Nummer kein Knopf; die Leiste bricht um (`flex-wrap`); am Handy
  (< 600 px) steht „Spieler verfolgen“ in derselben Leiste (Elo-Rechner links, Verfolgen rechts, EINE Zeile unter dem
  Titel), darüber neben den Reitern (d12-t-verlauf-mobile-kopfknoepfe-zweizeilig); bis 768 px sind alle Kopfknöpfe mindestens 44 px hoch (d16). Der Elo-Rechner öffnet einen Dialog 760 px: je Spieler
  Umschalter „Spieler wählen / Selbst eintragen“, vier Outline-Felder (Elo FIDE, K FIDE, Elo national, K national) im
  2er-Raster, Ergebnis als Tabelle Sieg/Remis/Niederlage × (A FIDE, A national, B FIDE, B national) im eigenen
  Scrollkasten, Plus in Primär-, Minus in Fehlerfarbe, fehlende Wertung „–“. In der Spielerauswahl steht der eigene Name,
  nicht die Reiterbeschriftung „Nur ich“; die Ergebnistabelle behält ihre Höhe (`flex: none`), in niedrigen Fenstern rollt
  der Dialoginhalt (d15). Unter den Feldern je Seite (Modus „Spieler“,
  bekannte ÖSB-Nr.) ein Textknopf „ÖSB-Elo-Vorschau“ (`mat-button`, `open_in_new`, neuer Tab).
- **Lichess-Übertragungen im Turnierverlauf** (1.068.0): laufende Übertragungen ganz oben im Spielerblatt unter einer `h3` in
  `--rh-error` mit Punkt („Läuft gerade auf Lichess“), fertige unter „Lichess-Übertragungen“ nach den gespielten. Zeile im Raster
  der chess-results-Zeilen, aber als Link (`a.row`) auf die eigenen Live-Bretter; laufende mit umrandetem Schild „LIVE“ (0,7 rem,
  600, `--rh-error`) vor dem Namen und 8 % `--rh-error`-Tönung der ganzen `.row-line`; die Quelle klein „Lichess“ (0,75 rem,
  leise) hinter dem Namen, „Game 6 läuft“ als `row-meta`. Nebenziel `open_in_new` zur Lichess-Seite. Gibt es dasselbe Turnier
  auf chess-results, bleibt nur dessen Zeile und bekommt ein zweites Nebenziel `live_tv` (in `--rh-error`, solange es läuft).
- **Lichess-Übertragung live** (`/live/lichess/:roundId`, 1.068.0): Breite und Raster wie die Live-Bretter; links vor der `h1`
  der Zurück-Pfeil (5.1) mit festem Ziel: Angemeldete zum Turnierverlauf, Gäste zum Turnierkalender (d15); `h1` = Turnier, darunter
  eine Zeile Rundenwahl (`mat-select`, ≤ 16 rem) · roter Punkt „Live“ · Schalter „Engine-Balken“ · Rahmenknopf „Zur laufenden
  Runde“ (`live_tv`, nur wenn eine andere Runde läuft); darunter der Akzent-Link „Übertragung bei Lichess“ wie „Übertragungen“.
  Unbekannte Runde (404): `h1` „Lichess-Übertragung“, leiser Hinweis, Rahmenknopf „Turnierkalender“; bremst Lichess (503) → `app-load-error`,
  die Seite fragt weiter nach (d13).
- **Live: Spieler, denen du folgst** (1.066.0, `followed-live.component.ts`): Abschnitt oben im Kalender (unter dem Seitenkopf, vor
  der Filterleiste), nur angemeldet und nur mit Treffern — sonst steht dort nichts. Kopfzeile: `h2` (1,15 rem, 500) mit Symbol
  `live_tv` in `--rh-success`, Schalter „Engine-Balken“ (Gerätevorliebe der Live-Bretter) und Rahmenknopf „Große Ansicht“
  (`open_in_full`) zur eigenen Seite `/live/followed` (Breite wie die Live-Bretter, vor der `h1`
  der Zurück-Pfeil immer zum Turnierkalender, d15; ohne Treffer leiser Hinweis mit `live_tv` und
  Rahmenknopf „Spieler verfolgen“, `person_add`, zum Turnierverlauf, d13).
  Darunter je Runde ein Akzent-Link „Turnier · Runde“ mit `open_in_new` (0,85 rem, wie „Übertragungen“), dann dasselbe Raster und
  dieselbe Brettkarte wie die Live-Bretter (fertige hinten, verfolgte Person unten); vor dem ersten Stand eine gestrichelte
  Platzhalterkarte „Weiß – Schwarz“ + „Turnier · Runde · verbinde …“. Mehr als 12 Treffer: leise Zeile „Gerade laufen noch n …“.
- Seitentitel der Live-Seiten (Live-Bretter, Lichess-Übertragung, verfolgte Spieler) einheitlich 1,4 rem / 500. (d16)
- **Live-Bretter** (1.014.0, `/tournaments/:id/live`, `features/tournaments/live/`): Seite als **Bretterwand** bis 1880 px
  breit (seit 1.028.0, Ausnahme von `--page-max-width`: die Seite ist zum Zuschauen, nicht zum Lesen), Kopf mit Zurück-Pfeil, Titel und Quelle („Name · lichess.org“ mit `open_in_new`), darunter
  EINE umbrechende Werkzeugzeile: Runde (`mat-select`, laufende mit „· läuft“), Mannschaft (nur Mannschaftsturnier), „Brett hinzufügen“,
  „Großes Brett“, „Einstellungen“ und der Zustand. **Die Geräte-Schalter liegen hinter dem Rahmenknopf „Einstellungen“** (`tune`,
  `aria-expanded`, Standard zu, eigene Zeile darunter; ab 1840 px ohne Knopf immer offen in derselben Zeile; d13). **Handy (< 600 px) und
  niedrige Fenster** (≤ 768 × 720 px): Runde (8 rem) und Mannschaft in einer Zeile, darunter „+“ und `tune` nur als Symbol (44 px), „Großes
  Brett“ und Zustand; „Übertragungen (n)“ zugeklappt (`expand_more`, Fehler einer Runde als `error_outline` in `--rh-error`), der Hinweis
  der geteilten Ansicht hinter dem ? am Titel — Vorlauf ≤ 40 % (4.6). Schalter: „Engine-Balken“, daneben „Besten Zug zeigen“ (1.030.0, je Gerät, ohne Balken gesperrt) und „Vibrieren“ (1.035.0, je Gerät, Standard aus, Erklärung als Tooltip; fehlt ganz, wo der Browser nicht vibrieren kann — iOS), „Aufblitzen“ und „Benachrichtigung“ (1.042.0, ebenso; „Benachrichtigung“ fehlt ohne Notification API; Blitz der Karte: Ergebnis `--rh-accent`, Sprung `--rh-warn`, 3 × 0,6 s Rahmen 3 px + 16 % Fläche, ohne Bewegung/E-Ink ruhiger Rahmen 3 s; im Hintergrund Tab-Titel „● …“ im Wechsel + Favicon mit Punkt), Zustand als Symbol + Text (live in `--rh-success`, sonst on-surface-variant — nie nur Farbe).
  **Alle Bretter in EINEM Raster** (1.028.0, Wunsch 2026-11-26 „in einer Wurscht, damit ich 8 auf einmal sehe“):
  Begegnung(en) bzw. Runde, hinzugefügte, fremde und weitere übertragene Partien ohne Abschnittsgrenzen, Raster
  `auto-fill, minmax(min(100%, 240px), 1fr)`, Abstand 12 px — 1920 px: 7 Spalten (Brett ≈ 216 px, zwei Reihen ≈ 700 px),
  1280 px: 4–5, Handy 390 px: 1 (ab ~520 px zwei). Die Herkunft steht als Zusatz in eigener leiser Zeile unter dem
  Kartenkopf (`.lb-sub`, 0,75 rem, Zeilenhöhe 1,1, einzeilig mit „…“, voller Text als Tooltip; trägt ein Brett im Raster einen, halten alle
  Karten die Zeile frei — die Bretter stehen auf einer Höhe; im Vollbild, am großen und am kleinen Brett „· …“ neben „Brett n“; d13): bei mehreren
  Begegnungen „Heim – Gast“, hinzugefügte ihre Begegnung (sonst „Hinzugefügte Bretter“), fremde „Turnier · Runde“, übrige
  „Weitere übertragene Partien“. **Ausnahme Handy und niedrige Fenster** (dieselbe Grenze wie die zwei Werkzeugzeilen, 1.155.0): bei mehreren
  Begegnungen je Begegnung ein Aufklapper (`h2 > button.ms-head`, `aria-expanded`, Pfeil links, Heim/Gast mit Ø und Stand fett, ≥ 44 px),
  nur die erste offen, hinzugefügte und fremde Bretter danach offen; die Wahl gilt je Runde und übersteht jede Live-Aktualisierung,
  eine zugeklappte Begegnung blitzt am Kopf. Die Begegnungszeilen unter „Übertragungen“ entfallen, der Link folgt nach den Brettern. „Großes
  Brett“ bleibt ein Raster. Darüber seit 1.032.0 die Liste **„Übertragungen“** (`ul.sources`, 0,85 rem, eine Quelle je Zeile,
  untereinander, Umbruch statt „…“, kleine Beschriftung 0,75 rem on-surface-variant): das eigene Turnier „Name · lichess.org“
  (Akzent-Link mit `open_in_new`, vorher im Seitenkopf; das Symbol
  läuft als `.inline-icon` im Text mit und steht direkt hinter dem letzten Wort, auch nach einem Umbruch, d15), je Begegnung „Heim Ø 2315  2,5 : 3,5  Gast Ø 2290“ (Stand fett, Link zur
  Lichess-Runde, Unterstreichen beim Überfahren) und je fremde Runde „Turnier · Runde“ als Akzent-Link (dort auch „Warte auf …“ bzw.
  der Fehler mit „Brett entfernen“); ab 900 px mehr als drei Begegnungen in zwei Spalten (d13). Je Brett eine umrandete Karte (Radius 8)
  mit „Brett n“ (behält mind. 3,5 em; Kopf-Abstand 4 px), rechts die **Zugnummer** „Zug 34“ (`tabular-nums`, laufend `floor(plies/2)+1`, fertig der letzte Zug;
  Tooltip „Weiß/Schwarz am Zug“ bzw. „Letzter Zug der Partie“) und Ergebnis-Chip oben, Spielerzeile oben (Gegenseite) und unten (eigene Seite): Titel in `--rh-accent`,
  Name mit „…“, die Elo seit 1.035.2 in eigener Zeile darunter (0,75 rem, Zeilenhöhe 1,1, on-surface-variant, nie gekürzt — acht Bretter bleiben bei 1920 × 1080 zwei Reihen), Uhr `tabular-nums` senkrecht mittig — die Seite am Zug fett mit Akzentrahmen (E-Ink: Rahmen schwarz). Das Brett ist
  `app-chess-board` (5.12) ohne eigene Bedienung; Engine-Balken 10 px links am Brett, Weißanteil weiß auf dunkel, ohne
  Bewertung gestrichelter leerer Rahmen, Wert als leise Zeile darunter; mit „Besten Zug zeigen“ ein blauer Pfeil (Chessground
  `blue`, wie die Live-Engine im Analysebrett) und das SAN fett (600, on-surface) am Ende der Wertzeile — nur zur Bewertung der
  aktuellen Stellung, nie zum gehaltenen alten Wert. **„Nur ein Zug“** (1.033.0): kleiner Akzent-Chip (0,72 rem, 600, Pille mit
  1-px-Rahmen `--rh-accent`, Fläche 12 % Akzent; E-Ink schwarz auf weiß) in der Spielerzeile der Seite am Zug direkt vor der Uhr,
  Text „Nur ein Zug“, Tooltip „… – bester +0.3, nächstbester −1.2“ (Weiß-Sicht wie die Wertzeile). Niedriger als die Zeile
  (`align-self: center`), also kein Sprung; der Name kürzt mit „…“. Nur mit Balken, nur zur Bewertung der aktuellen Stellung,
  verrät den Zug nicht (Pfeil weiter nur mit „Besten Zug zeigen“). **Fertige Partie** (1.043.0, Wunsch 2026-11-28): die
  Karte rückt im Raster ans Ende (in der Übersicht mehrerer Begegnungen innerhalb ihrer Begegnung), das Brett liegt unter
  einem Schleier aus `--mat-sys-scrim` (hell 45 %, dunkel 60 %) mit dem Ergebnis groß in Weiß (800, `tabular-nums`,
  `clamp(1.5rem, 26cqmin, 8rem)` — wächst mit dem Brett), Namen/Elo/Kopf bleiben außerhalb und lesbar, Klicks gehen durch
  (`pointer-events: none`), nicht im Vollbild; E-Ink ohne Schleier: weißes Schild, 3 px schwarzer Rahmen, schwarze Schrift.
  Der Umzug gleitet 450 ms (FLIP), nicht beim Laden, nicht mit „Bewegung reduzieren“ oder E-Ink. Mannschaft: Stand fett (`localScore`) in der Kopfleiste, Bretter aus Sicht der gewählten Mannschaft (sonst der Heimmannschaft)
  unten. Ohne Übertragung kein Leerraster, sondern ein leiser Hinweis (5.11, Symbol `live_tv`) mit Feld + Knopf
  „Übertragung verknüpfen“ (Gast: „Anmelden, um …“); bei leerem Feld steht unter dem gesperrten Knopf der Grund (5.4):
  „Erst den Link der Übertragung eintragen.“ (d15). Die laufende Uhr tickt nicht im E-Ink-Modus (3.6). Auf der Detailseite
  ist „Live-Bretter“ ein Rahmenknopf mit `live_tv` (`.keep-label`), nur wenn verknüpft; sonst ⋮-Eintrag.
  **Feste Engine** (1.119.0): Symbolknopf `memory` (20 px, Tippziel 40 px) unten rechts an der Karte — in der Wertzeile, ohne Balken neben
  der Uhr (die Karte wird nicht höher); mit Engine in `--rh-accent`. Menü mit Radio-Zeilen: „Keine Engine“, „Browser“, eigene Engines (offline
  gesperrt, Zusatz „· teilt sich mit anderem Brett“), Gäste „Anmelden für eigene Engines“. Gewählt ersetzt sie die Wertzeile: Name · Tiefe,
  darunter immer zwei Linienzeilen (0,8 rem, Wert als Schild, Züge mit „…“) bzw. an ihrer Stelle ein leiser Hinweissatz gleicher Höhe.
  **Großes Brett** (1.120.0): Rahmenknopf „Großes Brett“ (`featured_video`) bzw. „Übersicht“ (`grid_view`) in der Werkzeugzeile. Das Hauptbrett steht
  als volle Rasterzeile oben: ab 900 px Brett links (320–760 px, nach Fensterhöhe), rechts das Seitenteil des Vollbilds in Bretthöhe, so breit wie der
  restliche Platz bis zum Kartenrand (mind. 280 px, keine Obergrenze, d15); der Engine-Kasten zeigt darin alle Linien ganz, die Zugliste nimmt
  den Rest und rollt in sich (d15); schmal untereinander. Darunter kleine Karten (ab 150 px, Abstand 8 px, Handy zwei je Reihe) ohne Knöpfe und Elo — die ganze Karte ist ein Knopf,
  Überfahren = 2-px-Akzentrahmen.
  **Link teilen** (1.024.0): rechts im Kopf ein Rahmenknopf `share` + „Link teilen“ (unter 480 px nur das Symbol, 48 px
  breit, Name per `aria-label`), für Gäste wie Angemeldete. Am Handy (`pointer: coarse` + Web Share API) das Teilen-Blatt,
  sonst Zwischenablage mit Snackbar „Link zu dieser Ansicht kopiert.“ — wie „Link teilen“ der Partien (8.1). Der Link trägt
  die ganze Ansicht (`?round=` immer, `team`/`player`, `add`/`ext`, `eval=1` wenn der Balken an ist). Seit 1.029.0 teilt der Knopf
  den kurzen, lebenden Link `/live/<token>` (die Seite wechselt beim ersten Teilen dorthin); auf `/live/…` steht unter der
  Werkzeugzeile eine leise Hinweiszeile (0,85 rem, on-surface-variant, Symbol 18 px): Besitzer `group` „Geteilte Ansicht —
  Änderungen sehen alle mit dem Link.“, Zuschauer `visibility` „… Änderst du etwas, wird daraus deine eigene Ansicht.“ Unbekannter
  Link: `app-share-unavailable` (5.10), ohne „Link teilen“, der Zurück-Pfeil führt zum Turnierkalender (d13). „Link teilen“ steht nur, wenn
  Bretter da sind (verknüpft, geladen).
  **Brett hinzufügen** (1.025.0): Rahmenknopf `add` + „Brett hinzufügen“ in der Werkzeugzeile (immer, auch für Gäste) → Auswahl-
  Dialog 560 px (5.6, `autoFocus: 'dialog'`): Abschnitt „Aus dieser Runde“ (nur mit Mannschafts-/Spielerfilter) mit Suchfeld und
  Zeilen ≥ 44 px (☑/☐ in `--rh-accent`, Spieler „Weiß – Schwarz“, lange Namen brechen um statt „…“ (d15), darunter leise „Brett n · Begegnung“), Abschnitt „Aus einer
  anderen Lichess-Übertragung“ mit Link-Feld + Rahmenknopf „Laden“, Fehler als Zeile in `--rh-error`; „Abbrechen“ / „Fertig“
  (gefüllt). Weiterscroll-Schatten am Dialog und an der Liste „Aus dieser Runde“ (≤ 15 rem, nur sie scrollt für sich); „Laden“ immer neben dem
  Feld, bei leerem Feld steht der Grund für das gesperrte „Laden“ rechtsbündig unter der Zeile (`.why`, `role="status"`,
  `tournaments.live.linkFirst`); „Brett n · Begegnung“ und „Turnier · Runde“ als `.rh-dots` (d16); Ergebnis überall in einer Form („½–½“, „1–0“, `resultLabel`, auch Tab-Titel und Benachrichtigung; d13). Hinzugefügte Bretter: seit 1.028.0 im selben Raster hinter den gefilterten Brettern (vorher eigener Abschnitt), dieselbe Karte mit der Begegnung als Zusatzzeile und einem ✕ (`close`,
  40 px, `aria-label` „Brett entfernen“) rechts im Kartenkopf. Seit 1.031.0 an jeder Karte davor „Brett drehen“ (`swap_vert`,
  40 px, `aria-pressed`), Reihenfolge Drehen | Analyse | ✕; bei 240 px Karte passen alle drei ohne Abschneiden. Elo-Schnitt der Begegnung: „Ø 2315“ leise (0,8 rem,
  `tabular-nums`) hinter dem Mannschaftsnamen (seit 1.028.0 in derselben Zeile), Tooltip „Schnitt über n Bretter“.
  **Analysieren** (1.026.0): im Kartenkopf vor dem ✕ ein Symbolknopf `biotech` (40 px, `aria-label`/`title` „Auf dem
  Analysebrett öffnen (neuer Tab)“) wie „In Analyse öffnen“ der Partienliste; öffnet RookHubs Analysebrett in einem neuen Tab. Verbindungsabriss: Zustand „Live“ bleibt 10 s
  stehen, erst danach „Verbindung unterbrochen“ (kein Blinken, Bretter bleiben stehen, kein Spinner).
  **Vollbild** (1.036.0): der Vollbild-Knopf über dem Brett öffnet die GANZE Karte als Vollbild-Ansicht (Element-Vollbild,
  ohne — iOS — fest über dem Fenster, Fläche `--mat-sys-surface`), Kopf wie die Karte plus `close_fullscreen` als letzter
  Knopf (Esc schließt auch). Hochformat: Brett volle Breite, darunter das Seitenteil; quer ab 600 px: Brett so groß, wie die Höhe
  erlaubt, rechts das Seitenteil (mind. 280 px, scrollt allein, Abstand 16 px). Seitenteil von oben: Zeile ⏮ ◀ ▶ ⏭
  (Symbolknöpfe) | rechts Zustand „Live“ (`sensors` + Text in `--rh-success`, Tooltip „folgt der Partie“) bzw. abseits davon der
  Hauptknopf „Zur Live-Stellung“ (`mat-flat-button`, `sensors`); bei beendeter Partie „Endstellung“ (`flag`, `on-surface-variant`) bzw.
  „Zur Endstellung“ (`last_page`), nie „Live“ (d15); Zeile Schalterknöpfe `mat-stroked-button` „Engine“ (`memory`) und
  „Selbst ziehen“ (`pan_tool_alt`) — an = Akzent-Rahmen/-Schrift + 10 % Akzentfläche und `aria-pressed` (E-Ink: schwarz, fett) —,
  bei Engine an dazwischen „Linien“ mit nativem `<select>` 1–5 (keine CDK-Overlays im Vollbild-Element); eigene Variante als
  Zeile `alt_route` + Züge (SAN-Pipe) + Textknopf „Zug zurück“, ohne Variante bei „Selbst ziehen“ ein leiser Hinweissatz; dann die
  Zugliste (`app-move-list`, Uhren, Kasten mit Rahmen 1 px/Radius 8, Hochformat höchstens 40 dvh, quer die restliche Höhe; hier wie am großen Brett
  mit Weiterscroll-Schatten, `--rh-scroll-bg` = `surface` bzw. Kartenfläche, d16) und
  bei Engine an die Linienleiste der Partieseite (`app-live-engine-panel`, ohne eigene Variantenzeile). Balken/Pfeil/„Nur ein
  Zug“ gelten nur an der Live-Stellung bzw. kommen bei Engine an aus der Browser-Engine; die Wertzeile unter dem Brett entfällt
  dann.
- Profil: erste Karte „Darstellung“ = RookHubs `app-theme-card` (`@rh/features/profile/theme-card.component`), auch
  beim Ladefehler. Spieltermine einer Liga mit „·“-Trenner in der Lücke (`overflow-x: clip`, wie ClubHub `.kid-meta`).
- Karten-Pins: Solange ein Popup offen ist, blendet die Karte den Kasten „Einfärben nach“ aus (er liegt über Leaflets
  Karten-Ebene und verdeckte am Handy die Turnierliste). Im E-Ink-Modus steht er unter der Karte und bleibt. Die
  Turnierliste im Popup trägt den Weiterscroll-Schatten (Deckfarbe surface-container-high, d14) und bleibt niedriger als die Karte: höchstens
  38vh und höchstens Kartenhöhe − 110 px (`--map-h`). Der Legendenpunkt „gemerkt“ (`.legend i.marked`) ist weiß gefüllt mit
  dunklem Ring und feiner Außenlinie, damit er hell und dunkel erkennbar ist. (d15)
- Live-Bretter und Lichess-Übertragung: Steht genau ein Brett im Raster (ohne großes Brett), wächst die Karte ab 600
  px Fensterbreite bis 640 px, begrenzt durch die Fensterhöhe (100dvh − 380 px), linksbündig. Ab zwei Brettern gilt
  das normale Raster. (d14)
- Live-Bretter: Alle Karten einer Reihe enden gleich hoch. Mit Engine-Balken steht die Wertzeile immer da, ohne Wert
  mit „Keine Bewertung“ (auch bei fertigen Partien). (d14)
- Live-Bretter: Matt auf dem Brett zeigt in der Wertzeile das Ergebnis („1–0“ / „0–1“) ohne Tiefe, der Balken steht
  ganz auf der Seite des Siegers. Eine gerundete Null trägt kein Vorzeichen („0.0“). (d14)
- Live-Bretter: Scheitert der Strom vor dem ersten Stand oder kennt der Server keine Runde, steht statt des
  Ladekreises der Ladefehler mit „Erneut versuchen“ (lädt Rundenliste und Strom neu). Eine gescheiterte fremde
  Übertragung ohne Namen heißt „Übertragung“, nie „wird geladen …“. (d14)
- Brettnummer der Lichess-Bretter: nur der Teil nach dem Punkt im Round-Kopf („6.1“ ergibt Brett 1). Ohne Punkt ist
  die Zahl die Runde, dann zählt die Lage der Partie in der Liste. (d14)
- Mannschaftsfenster ohne Übertragung: der Satz „Keine Live-Übertragung verknüpft“ steht als leiser Hinweis (.why)
  links, daneben der Textknopf „Übertragung verknüpfen“. (d14)
- Umkreis-Regler: leere Spur in on-surface-variant mit 65 % Deckkraft, mindestens 3:1 gegen die Dialogfläche, hell und
  dunkel (E-Ink unverändert). (d14)
- Karten-Popups (Leaflet) tragen die Dialogfläche: surface-container-high mit on-surface, auch im dunklen Design;
  Zeilen erben die Textfarbe. Ein Tipp im Popup schließt es nie von selbst, auch wenn der Inhalt ausgetauscht wird.
  (d14) Das Popup sitzt am Ort der Marke, nicht am Klickpunkt, und trägt die Schrift der Seite. Solange es offen ist,
  verschwinden unter 600 px auch die Zoomknöpfe. Am Touchgerät sind Schließkreuz, Zoomknöpfe, „Zurück zur Liste“, „Einfärben
  nach“ und „Legende“ mindestens 44 px groß; der Popup-Inhalt hält rechts 44 px Abstand zum Kreuz. (d16)

### 8.3 KidHub (`src-kidhub/`)

- **Nur hell**, kein `ThemeService`; die Hülle malt ihren Grund selbst (Verlauf + `--kid-bg`). Keine
  Material-Formularfelder, -Dialoge oder -Menüs.
- **Farben** (`app/app.component.ts`, `:host`):

| Token | Wert | Zweck |
|---|---|---|
| `--kid-bg` / `--kid-card` | #eaf6ff / #ffffff | Grund / Karten |
| `--kid-title` | #1d4f91 | Titel, Rahmen, Fokus |
| `--kid-shadow` | rgba(30,70,120,.22) | Knopf-Schatten |
| `--kid-green` / `--kid-green-strong` | #2fb35f / #1a7f3e | Flächen ohne Schrift / Knöpfe mit Schrift (5,1:1) |
| `--kid-good-bg` / `--kid-good-fg` | #d6f5de / #11632f | gelöst, Zähler |
| `--kid-bad-bg` / `--kid-bad-fg` | #ffe0e0 / #9b1c1c | falsch |
| `--kid-yellow`, `--kid-sky`, `--kid-peach`, `--kid-info-bg` | #ffcc33, #cfe9ff, #ffe1cc, #fff3c4 | Akzente |

- **Bausteine** in `app/shared/kids-layout.ts`: `KID_STACKED`, `KID_SHORT` (Ansichten), `KID_BACK`
  („← Start“-Pille, ≥ 44 px), `KID_COORDS`, `KID_PAGE_WIDTH` + `kidPageWidth()`, `KID_COUNTER`; dazu
  `KID_AUTH_STYLES` (`kids-auth.ts`), `KID_PRIVACY_STYLES` (`kids-privacy.ts`), `KID_HOME_WIDE`. Neue Seiten
  binden diese ein statt zu kopieren.
- **Knöpfe:** Pillen (`border-radius: 999px`, 2 px Rahmen, Schatten `0 3px 0`), Hauptknöpfe `.big`
  (Radius 18, 1.3rem/800, Schatten `0 5px 0`, `:active` 3 px tiefer); Mindesthöhe 44 px, Hauptknöpfe 52 px.
- **Eule** 🦉 sagt den Stand der Aufgabe (`kids-puzzle.component.ts`), Sterne ★ zeigen Fortschritt, fehlende stehen
  als Umriss ☆ in `#5f6b7a`, nie nur blasser gefüllt (auf E-Ink und bei Farbschwäche nicht zu unterscheiden); die Sternzahl steht
  auch im `aria-label` (d16). Aufgabe „x von 6“ neben dem Brett.
- **Zähler:** EINE grüne Pille `.kid-counter` mit Zeichen + Zahl (★ 14, ✓ 3, ✓ 0/20), ohne Schatten und Zeiger —
  sieht nicht wie ein Knopf aus (r2-k-counter).
- Zahleneingaben als großer Zähler − / + (gedrückt halten zählt schneller) und Umschalter statt vieler
  Zahlknöpfe (0.747.0).
- Stufen- und Sternenkarte am Handy dreispaltig; gesperrte Stufen lesbar; angefangene Stufen zeigen den
  Zwischenstand; Kurskachel mit Stand „8 von 287“ + dünnem Balken.
- Breitbild ≥ 2400 px (4.1): die Hülle setzt `--kid-board-max` bis zur Fensterhöhe (≤ 1240 px; Aufgabenseiten wachsen mit
  `--kid-row`) und `--kid-wide-max: 1880px` für Startseite und Karten — dort größere Kacheln statt mehr Spalten.
  Die Spalte neben dem Brett wächst mit (`--kid-side: 480px`, Schrift größer über `KID_SIDE_WIDE`), Kopf + Fuß
  200 px (b1-k-ultrawide-seitenspalte). Der Brettrahmen ist ein Vielfaches von 8 px breit, weil chessground
  das Brett darauf abrundet: Jede Ansicht setzt nur `--kid-board-max`, die Hülle rundet daraus einmal `--kid-board`
  (`round(down, …, 8px)` in `@supports`, ohne `round()` der ungerundete Wert; 1920 × 1080 ergibt 816 px, d15). Brett-Koordinaten mit deckendem Hof in der Gegenfarbe (lesbar auch auf
  Auswahl-/Zugfeldern, b1-k-koordinate-auf-auswahlfeld). Texte vom Server (Kursnamen) folgen der Sprachpille.
  Am Handy (< 600 px, nicht jedes Hochformat) zeigt die Zurück-Pille der Kursaufgabe nur „←", der Stand kurz „8/287“,
  der Titel bricht auf ≤ 2 Zeilen um (5.1); Pfeil und Wort der Pille trennt `gap: .3em` (`KID_BACK`), kein Leerzeichen.
  Markierungen (Sterne, Tipp-Pfeile) gehen erst an ein vermessenes Brett (`KidBoardSizeDirective`, `shared/kid-board-size.directive.ts`,
  wie `applyArrows` in RookHub — sonst NaN-Koordinaten); die Direktive misst nach jedem Neubau von `cg-board` neu, und
  `PuzzleBoardComponent` baut ein Brett unter 8 Gerätepixeln (chessground rundet es auf 0 × 0 ab) nicht neu auf, sondern
  hält die Markierungen zurück und setzt sie nach jedem Neuaufbau mit frischen Maßen wieder (d6-k-sternenjagd-sterne-fehlen).
  Kurs-Fortschrittsbalken über die Textspalte (≤ 520 px), Spur
  `rgba(120,60,0,.22)`, Füllung `#b45f06`, angefangen ≥ 8 px. Anmeldemasken: Feldunterzeile nur mit Hinweis 14 px Luft,
  ohne Hinweis 8 px flach. Kopf für Gäste am Handy: Logo, „Anmelden“, „Konto anlegen“ in EINER Zeile, unter 380 px nur das Bild
  ohne Schriftzug (1.155.0). Konto anlegen: genau ein Hinweis „Für Eltern“, der Zweck des Kontos steht hinter dem ?
  (keine zweite Einleitung aus `AUTH_INTRO.register`, d6-k-register-doppelter-hinweis).
  Tablet (600–899 px, mit vier Kacheln bis 1079 px): Startkacheln 2 × 2, eine allein übrige nimmt die ganze Zeile; drei
  Kacheln stehen ab 900 px in einer Reihe (d15). Kurs-Zähler ist die `.kid-counter`-Pille.
- Kopfzeile von Stufen-, Sternenjagd- und Kursliste: Raster `1fr auto 1fr`, der Titel steht in der Seitenmitte, egal wie
  breit Zurück-Pille und Zähler sind. Unter 480 px auf Stufen- und Sternenkarte Titel 1,4rem mit Worttrennung, der
  Zähler bleibt immer im Bild. (d15)
- Gesperrte Stufe (Stufen, Sternenjagd): Sperrsatz und grüner Hauptknopf zur Übersicht in einer weißen Karte
  (`KID_LOCKED_CARD`, Radius 28), nie ein nackter Link. (d15)
- „Seite nicht gefunden“ (1.192.0): weiße Karte (≤ 480 px, Radius 28) mit 🦉, „Zur Startseite“ als grüner Hauptknopf (52 px); bei
  neuerer Fassung ist „Aktualisieren“ grün und „Zur Startseite“ eine Pille (`shared/kids-not-found.ts`).
- Sprachwahl als Pille mit 🌐 über einem nativen `select`; Anmeldemasken mit „← Start“ über der Karte;
  Datenschutz kindgerecht, kein Impressum.
- KidHub-Texte (`kids.*`) tragen vor „–“ ein geschütztes Leerzeichen, in allen Sprachen. (d14)

### 8.4 LeagueHub (`src-leaguehub/`, `leaguehub.scss`)

- Vorschaubild `public-leaguehub/og-image.png` (1200 × 630, 1.220.2): dunkler Grund, links eine Brettliste mit Balken ohne
  Namen, rechts Symbol, Name, zwei Zeilen. Vorlage `design/og-leaguehub.html`.
- **Gescheiterter Widerruf eines Teilen-Links** (1.220.4): Der Link gilt weiter. Ist seine Begegnung noch zu sehen, bleibt der Link-Kasten mit der
  Meldung stehen; sonst steht über jeder Seite ein Hinweis (`role="alert"`, `.err`) mit Begegnung, Liga und Runde, „Noch einmal widerrufen“
  und „Hinweis schließen“.
- Hell/dunkel über `ThemeService`; Schriften Barlow / Barlow Semi Condensed (`public-leaguehub/fonts`, Inhalts-Hash
  im Dateinamen, `HubFontHashTests`).
- **Farben:**

| Variable | hell | dunkel | Zweck |
|---|---|---|---|
| `--paper` / `--surface` | #f3f5f8 / #ffffff | #0f141b / #161d26 | Grund / Karten |
| `--ink` / `--muted` / `--line` | #17202b / #5a6878 / #d9dfe7 | #e6ebf1 / #97a5b5 / #28323e | Text / leise / Linien |
| `--field-line` | #7d8998 | #647488 | Rahmen der Eingabefelder und Anmeldemasken, ≥ 3:1 gegen Karte und Seite (7); auf den Rechtsseiten bleibt `--mat-sys-outline` bei `--line` (d16) |
| `--red` | #c8102e | #ff4d63 | **Tiroler Rot** — wahrscheinlichster Spieler, Akzent, Fehler |
| `--on-red` | #ffffff | #0f141b | Schrift auf gefülltem Rot (Masken-Hauptknopf, Gefahrknopf, `.cta .btn-pri`), ≥ 4,5:1 (d1-l-mask-red-contrast) |
| `--ok` / `--warn` | #1f7a4d / #b45309 | #4cc28a / #f0a04b | bestätigt / unsicher |
| `--bar`, `--track`, `--sq-*` | | | Balken, Brettfarbe-Quadrate |
| `--focus` | #1c5fd4 | #7aa7ff | Fokusrahmen |

- Kopf: Wortmarke `.brand` (40 px `--cond`), Untertitel neutral (r2-l-subtitle); Reiter `.tabs` mit Unterstrich
  (aktiv `border-bottom: var(--ink)`), **brechen in keiner Breite um** — eine Zeile, waagrecht scrollend mit Maske rechts
  (seit d12 auch über 640 px; acht Admin-Reiter brauchen ≈ 815 px), aktiver Reiter sichtbar; am Handy je 44 px hoch, ein
  Konto-Knopf mit Menü (l-nav-mobile, d12-l-nav-umbruch-einzelwort). Alle Reiter-Seiten (auch Übersicht, Saisonbericht) in
  derselben Breite (`.wrap.mid`), auch die geteilte Partie `/partie/…`. Liegt der aktive Reiter unter der Maske, rückt er heraus (d13).
  Die Leiste erscheint nur, wenn das Konto mindestens einen Reiter hat (Lesen, Beitragen oder Verwalten), sonst entfällt
  sie samt Trennlinie (d15). Die Trennlinie reicht genau von Inhaltskante zu Inhaltskante: Sie ist ein Hintergrund der Leiste
  (16 px eingerückt), kein `border-bottom`, der über den Innenabstand der `.wrap` hinausliefe (d16). Impressum, Datenschutz und
  Konto löschen tragen dieselbe Breite, solange die Reiterleiste da ist; abgemeldet bleibt dort die schmale Spalte (d16).
- Elo neben einem Namen: Abstand per CSS (`margin-left: .3em` an der Elo-Klasse), nie per Leerzeichen vor einem `@if` —
  Angular entfernt es („Chiara2071“, d12-l-bericht-elo-klebt-am-namen).
- Flächen `.panel`, `.gate`, `.empty`, `.fixture`: `var(--surface)`, 1 px `--line`, Radius 10. Aufforderung
  `.cta`: roter Balken links.
- Abstände in Karten: In `.panel` trägt allein das Kartenpolster den Abstand nach oben (`.panel > :first-child` ohne oberen
  Außenabstand), in `.info-panel` ebenso unten (`> :last-child`). Eine `.linkrow` in `.field` hat keinen eigenen Abstand, die
  Beschriftung steht 4 px über dem Feld (5.8). Alle Felder einer Karte enden an derselben rechten Kante, auch das
  Kommentarfeld des Stapel-Uploads. (d16)
- Alle Aufklapper (`<details>`: Ligen der Übersicht, Begegnungen der Aufstellungen, Meldeliste, Stapel-Upload, Saisonbericht)
  tragen denselben Pfeil: ▸ in `--red`, offen um 90° gedreht, nie das Dreieck des Browsers. Meldeliste und Stapel-Upload sind
  über die ganze Zeile tippbar (≥ 44 px). (d16)
- Symbole im Text sind einfarbige Strichsymbole als eingebettetes SVG (`viewBox="0 0 24 24"`, 16 × 16, `stroke="currentColor"`,
  `aria-hidden`), keine Emoji; so auch die Ortsnadel vor dem Spiellokal (`.venue`). (d16)
- Die 44-px-Regeln gelten am Handy (≤ 640 px) **und** am Touchgerät jeder Breite (`pointer: coarse`): Knöpfe, Textknöpfe,
  Umschalter, Reiter, Symbolknöpfe, ⋮, Fußzeile, Blätterleiste. „Meintest du“-Vorschläge (`.btn-chip`) sind dort sichtbar mindestens 36 px
  hoch mit 44 px Trefferfläche, die Züge im Nachspielbrett füllen ihre Spalte. (d16)
- Tabellen `.rtable`, `.src-tbl`, `.pairings`: Kopf in `--cond`, klein, `--muted` (teils Versalien); Vereinspartien
  am Handy als Karten (Containerabfrage < 640 px).
- Knöpfe 5.4; Segmentschalter `.seg` (`aria-pressed`); Spielerkarte als natives `<dialog class="card">` mit
  klebendem Kopf.
- Auswahlfelder wie `.pick select` (Fläche, 1 px Rahmen, Radius 6), auch der Vereinswechsel (r2-l-club-select).
- Brettergebnisse stehen überall als „1–0“, „0–1“, „½–½“ (Halbgeviertstrich ohne Leerzeichen), kampflose als „+ : −“,
  „− : +“, „− : −“ (Minuszeichen U+2212, geschützte Leerzeichen), immer über `boardResult` (`core/league-format.ts`), auch
  in Auswahlfeldern und Vorschauzeilen. Daten, Formularwerte und das Tauschen der Seiten behalten den Rohwert. „1 : 0“ gibt
  es nur in der Zeile „Gespielt: …“ und bei Mannschaftsständen. (d15)
- Spielerkarte, „Letzte Partien“ (auch in der Spielervorbereitung): Der Farbpunkt meint den Spieler der Karte, deshalb steht er
  vor dem Datum, nie am Namen des Gegners, mit `title` und `aria-label` „mit Weiß“/„mit Schwarz“. Er erscheint nur bei
  „Beide“; bei „Weiß“/„Schwarz“ sagt es die Überschrift. (d15)
- Spielerkarte, Kopf und Eröffnungen: Links im Kopf brechen nicht in sich um („FIDE-Profil“ wandert ganz in die nächste Zeile).
  Eröffnungsnamen (`td.opening-name`) sind einzeilig, zu lange enden mit „…“ (voller Name im `title`); die Zahlen stehen immer
  ganz da, bis 480 px mit 6 statt 14 px Abstand. (d15)
- Spielerkarte, Trainingslinien: Linienzahl als kleines natives Auswahlfeld „Linien“ (10 / 25 / 50 / 100 / 250 / Alle) in der
  Auswahlzeile hinter dem Repertoire-Menü, kein Segmentschalter (sechs Stufen brächen am Handy um); „… und n weitere Linien“ mit
  umrandetem Knopf `.btn-sec` zur nächsten Stufe in derselben Zeile (1.012.0).
- Fußzeile immer unten: `lh-root` ist eine Flex-Spalte über `100dvh`, `main.wrap` wächst (wie ClubHub; u1-l-fuss-schwebt).
- Breitbild ≥ 2400 px: `.wrap.mid` und `.wrap.wide` (Formular prüfen/korrigieren, Brett ≤ `min(100vh - 240px, 960px)`) auf
  `--page-max-width-wide`, Prognose-Bretter vierspaltig, bei 6 (bzw. 3) Brettern dreispaltig (u1-l-prognose-bretter,
  a1-l-prognose-ultrawide-6-bretter); kurze Tabellen (Übertragungen) bleiben 1 208 px breit, Vereinspartien 1 440 px,
  linksbündig; Sperrkarten `.gate` höchstens 760 px (b1-l-sperrkarte-breit).
- Links ohne eigene Klasse in `--ink` (unterstrichen), nie Browserblau; Bereichsregeln (`.foot a` …) gehen vor.
- Häkchen ohne eigene Regel 18 px mit `accent-color: var(--ink)` (Grundregel in `:where()`, Spezifität 0), nie Browserblau.
- Gesperrte Knöpfe `.btn-pri`/`.btn-sec` mit festen Farben (`--muted` auf `--track` bzw. `--line`-Rahmen), nicht per Deckkraft;
  Zeiger `not-allowed`, `progress` nur mit `aria-busy="true"`. Ein gesperrtes „Speichern“ nennt den Grund darüber
  („+“-Fenster: „Zum Speichern erst eine Klassifizierung oder Bemerkung ändern.“, eigene rechtsbündige Zeile IN der Knopfleiste, damit er
  nicht wegscrollt, d13), Aktionszeile mit 8 px Abstand (d9).
- Wer mehrere Konto-Vorschläge hat (`.sugg-group.multi`), steht als umrahmte Fläche mit „N Konten“ im Kopf, Knöpfe auf einer Höhe.
- ⋮-Menüs: **jedes** `mat-menu` in LeagueHub trägt `class="lh-menu"` (Fläche `--surface`, 1 px `--line`, Radius 8, Barlow; auch
  Brett-⋮ der Prognose und Kontomenü, d8), „Löschen“ zuletzt mit `.delete-item` in `--red`. Dialoge öffnen mit
  `panelClass: 'lh-dialog'` (Fläche `--surface`, 1 px `--line`, Radius 10, Titel Barlow Semi Condensed, Text Barlow — „+“-Fenster, d8). Aufgeklappte ⓘ-Kästen `.info-panel` enden mit ihrem Inhalt (`fit-content`, ≤ 760 px); ein
  Satz mit ⓘ dahinter ist ein Absatz `.info-inline` (ⓘ am Satzende), keine Flex-Zeile; letztes Wort + ⓘ stehen in
  `.info-tail` (`nowrap`) — das ⓘ bricht nie allein um.
- Vereinspartien-Karte am Handy: die Meta-Zeile (Jahr · Zugfolge) trägt nichts zur Mindestbreite bei (`flex: 1 1 0; width: 0`),
  Tabelle, Zeilen und Zusatzzeilen sind Blöcke (`display: block`), keine Tabelle mit `table-layout: fixed` — eine Zeile mit
  `colspan` (Bearbeiten, Nachspielen, Hinweise) zerlegt die Karten sonst in neun Spalten. „Nachspielen“, ⋮ und Ergebnis
  bleiben ganz im Bild, die Zugfolge kürzt mit „…“ (d6-l-vereinspartien-handy-ueberlauf, d15). Ohne Abzeichen entfallen in der
  Karte die unsichtbaren Platzhalter `.gb-slot` samt Baustein, sonst kürzen sie die Zugfolge; die festen Plätze gelten nur in
  der Tabelle (d16). Zahlen über 999 überall mit Tausenderpunkt (`thousands`, auch „Alle Gemeldeten“).
- Vereinspartien: Solange das Bearbeiten-Formular einer Partie offen ist, ist „Speichern“ die einzige gefüllte Aktion;
  „Partien hinzufügen“ wechselt so lange auf `.btn-sec`. Ein Link auf eine Partie (`?bearbeiten=`) rollt zu ihrer Zeile,
  wenn sie samt Formular oder Hinweis nicht ganz im Bild steht; darf man sie nicht ändern, steht der Grund direkt unter
  dieser Partie, nicht über der Liste. (d15)
- Tabellen: Namen kürzen nicht mit „…“ (am Touch fehlt der Tooltip) — sie brechen um, Nebenangaben (Elo) in die zweite
  Zeile; gekürzt wird nur Nebeninformation (Zugfolge mit `title`). Am Handy fallen Nebenspalten weg statt Hauptspalten
  rechts aus dem Bild zu schieben (Prognose-ⓘ).
- Kandidatenliste der Prognose am Handy (`.cand`, < 480 px): Ein langer Name bricht an Wortgrenzen um, „gespielt“ bleibt in der
  ersten Zeile. Die kleine Zeile darunter nennt nur vorhandene Angaben („Elo · Partien“) und entfällt ohne beides; nur die
  Elo-Spalte ab 480 px zeigt „–“. Farblegende über den Brettern als `.rh-dots`, jeder Eintrag bricht als Ganzes um. (d16)
- Die Mannschaftsauswahl der Prognoseseite heißt „Mannschaft“, nie „Verein“. (d16)
- Brettpaarungen der Prognoseseite (`.pairings` in `.pairings-wrap`, Containerabfrage < 480 px): Namen brechen um
  (`overflow-wrap: anywhere`), Elo in der zweiten Zeile, der Farbpunkt des Gasts wie der des Heimspielers in der ersten
  (`.pb-in` als Raster, d15), Abzeichen, Analyse-Symbol und ⋮ gestapelt in einer Spalte, Analyse
  und ⋮ 44 × 44 px; gestapelt ohne die unsichtbaren Abzeichen-Platzhalter `.gb-slot` (d9); die Tabelle bleibt bei 390/360 px
  ganz im Bild (0.869.5, lh-brettmenue). „Gespielt: …“-Zeile: Ergebnis „1 : 0“ als `.res` (`nowrap`, U+00A0), Strich mit
  U+00A0 davor (d9).
- Abzeichen an Partien (0.852.0, ersetzt den Text-Marker „◆ n“/„!! n“ von 0.848.0–0.851.1): `lh-game-badges` — runde
  Knöpfe (20 px hoch, Radius 10 px, 12 px fett), „+“ auf Gold (`MOVE_CLASS_COLORS.inaccuracy`) = interessante Stellungen wie
  der „+“-Knopf, „!!“ auf Türkis (`MOVE_CLASS_COLORS.brilliant`) = brillante Züge; Schrift dunkel auf beiden (≥ 4,5:1, Spec),
  Zahl erst ab 2 („+3“, „!!“). Sie stehen NIE am Ergebnis (Ergebnisspalte bleibt bündig): Prognose-Brettpaarungen vor dem
  Analyse-Symbol, Vereinspartien in der Spalte „Analyse“ vor der Genauigkeit bzw. in der Fußzeile der Handy-Karte,
  Übersicht/Runden hinter „Partie vorhanden“. Klick = Nachspielen aufklappen und zur ersten Marke bzw. zum ersten „!!“.
- Interessante Stellungen (0.848.0): im Nachspielen `lh-game-replay` darunter „Interessante Stellungen:“ als Textknöpfe
  (`.btn-link.mark-jump`, aktiv fett) — Hauptlinie „12…Sf6“, aus einer Variante „Variante: 12…c5“, ohne Ort „in einer
  Variante“, mehrfach markiert „×n“ gedämpft. Züge mit Marke bzw. Abzweig tragen in der Zugliste einen 6-px-Punkt in
  `--rh-success`; eine Variantenstellung auf dem Brett hat darüber eine Zeile „Variante: …“ mit „Zurück zur Partie“. Die Zeile
  „Interessante Stellungen:“ steht unter Brett UND Zugliste, nie im Rollkasten der Zugliste (d8).
- Reiter-Aktivmarke nur nach dem Pfad (`paths: 'exact', queryParams: 'ignored'`) — Prognosen und Vereinspartien tragen
  Query-Parameter (d8). Prozentangaben über `pct()` mit geschütztem Leerzeichen („55 %“ bricht nicht um).
- Partieformular hochladen (Hinzufügen-Seite, Art „Partieformular“, 0.943.0): jede Zeile eines weiteren Fotos heißt „Seite N“
  oder „weiteres Foto von Seite N“ und trägt den Umschalter `.seg.page-kind` „Neue Seite | Dieselbe Seite“ (`aria-pressed`;
  was über 3 Seiten bzw. 4 Fotos je Seite ginge, ist gesperrt — Schrift `--muted`, nicht per Deckkraft) und „↑“ (eine Stelle
  nach vorn). Mehrere Fotos aus der Galerie werden zunächst je Foto die nächste Seite. Rücklink zur Begegnung und `h2` bis 720 px in einer
  Zeile („←“, Name per Text für Vorleser, d13).
- Import-Übersicht (`lh-club-import-review`, d13): bis 1 440 px breit; Auswahl der Ligapaarung `.pairing-pick` wie `.pick select`, Zelle 18–20 rem,
  ab 1000 px Containerbreite 24 rem, damit Liga, Runde, Brett und Datum lesbar sind; die Namen dahinter kürzt das Feld mit „…“
  (voller Text im `title`). In den Bearbeiten-Formularen steht die gewählte Paarung zusätzlich ungekürzt klein unter dem Feld
  (`.pairing-full`, d16). Am Handy eigene Zeile in voller Breite (44 px). Einzahl ausschreiben („1 Partie gelesen – 1 wird importiert“).
  Die vier Filter stehen am Handy (≤ 640 px) 2 × 2 (`.review-head .seg` als Raster), die Anzahl hängt mit U+00A0 an der
  Beschriftung. Neben dem gesperrten Import-Knopf steht der Grund (`.take-why`): „Keine Partie ausgewählt – hak mindestens
  eine an.“ bzw. „Keine dieser Partien lässt sich importieren – der Grund steht beim Status.“ (d15)
- Import-Übersicht, Spieler: Steht im PGN der Vereinsname anstelle eines Mitglieds (ohne FIDE-ID), heißt die Seite „ohne Namen“ in
  neutraler Farbe, nicht „nicht erkannt“, und bekommt keine Vorschläge; eine Zuordnung gilt nur für diese Partie und wird nicht
  gemerkt. Schon vorhandene Partien zeigen keine Vorschläge. (d16)
- Schon vorhandene Partie beim Import: „Diese Partie ist schon in der Vereins-Datenbank.“ ohne interne Nummer; in der
  Import-Übersicht dahinter der Link „Partie öffnen“ (`/verein?bearbeiten=<id>`), nur mit `league.view` und nie über einen
  Teilen-Link. (d16)
- Teilen-Seite `/s/…` (d13): Begegnung und Hauptaktion zuerst, der Stand des Links (`.share-stand`) steht vor der Fußnote und lautet
  „Stand der Daten: … · Link gültig bis …“ (am Handy nur „Link gültig bis …“), nie „Nur zum Ansehen“, weil man dort Partien
  hochladen kann (d15); `.cta` ab 641 px
  einzeilig. Geteilte Partie: Brett 320–640 px nach Fensterhöhe (`100vh - 300px`), ab 2400 px bis 960 px — Knopfleiste bleibt im Bild.
  „Link ungültig“ bietet immer einen Weg, der für das Konto auch aufgeht: auf `/s/…` mit `league.view` „Zu den Prognosen“,
  angemeldet ohne Recht „← Zur Startseite“, abgemeldet die Anmeldung (d16); auf `/partie/…` mit `league.view` die
  Vereinspartien, sonst die Startseite (d15).
- Saisonbericht `/bericht` (1.048.0): Kopf mit Auswahl `.pick` (Liga · Saison, Mannschaft nur bei mehreren, „Stand nach Runde N“) und
  Segmentschalter „Intern | Öffentlich“ (`.seg`, 44 px hoch); am Handy (≤ 640 px) Titel und Schalter in einer Zeile, die Auswahl zugeklappt
  hinter einer Zeile „2026/27 · Liga · nach Runde n von m“ mit „Ändern“, Sprungchips einzeilig wischbar (d13); jeder Abschnitt ein `.panel`. Partien je Brett: Farbquadrat, „eigener –
  Gegner“, Ergebnis aus eigener Sicht, darunter die Textknöpfe „Analyse ohne Engine“ und „Zusammenfassung“ (je ≥ 44 px) — ohne fertige
  Zusammenfassung steht dort grauer Text „Zusammenfassung noch nicht da“/„… angefordert“, kein gesperrter Knopf. Schlüsselmomente:
  Brett ≤ 280 px links, Text rechts, am Handy untereinander. Trainingsaufgaben je Spieler als Aufklapper (▸ in `--red`, wie die
  Ligen der Übersicht), jede Aufgabe eine Karte mit Brett ≤ 320 px; „Richtig!“ in `--ok`. Leistung ±50 gegenüber der eigenen Elo
  (nur intern) in `--ok`/`--red`. Tabellen mit eigenem `overflow-x: auto`, Nebenspalten am Handy weg (`.hide-s`).
  Eine Angabe ohne Wert entfällt samt Beschriftung („nach Zug 15“ nur mit Bewertung), eine Eröffnung ohne Namen zeigt die
  Zugfolge nur einmal; die Brettnummer im Ausblick steht links vor dem Kandidaten (d15).
  Aufklapper nur, wo etwas darin steht, sonst eine einfache Zeile. Spielfreie Runden zeigen „spielfrei“ ohne „gegen“, Platz und
  Ergebnis und erscheinen nicht in der Tabelle. Die Rundenköpfe heißen überall „Runde 1 · Datum“, Zugfolgen immer mit
  Zugnummern. (d16)
- Tabelle + Endplatz-Prognose (`lh-standings`, 1.062.0): nur Übersicht (je Liga oben im Aufklapper) und Prognoseseite (unter der
  Begegnung), nie im Saisonbericht oder auf Teilen-Links. `.panel` mit `.rtable`; Spalten Pl. · Mannschaft · Sp (am Handy weg,
  `.hide-s`) · MP · BP · Prognose; eigene Mannschaft fett. Zeilenfolge mit Prognose: Ø Endplatz ↑ → erwartete BP ↓ → jetziger
  Platz („Pl.“ zeigt weiter den jetzigen Platz, 1.070.0); ohne Prognose MP → BP. Prognose als Textknopf (≥ 44 px) „9.–11. · Ø 10,2“ (Bereich = 80 % der
  Durchläufe, sicherer Platz nur „3.“, U+00A0 um „·“ und „Ø“); Titel nennt die Prozente je Platz. Antippen klappt eine Zeile mit
  Säulen je Platz auf (56 px hoch, Grund `--track`, Füllung `--bar`, wahrscheinlichster Platz `--red`, Platzzahl 12 px `--muted`,
  höchstens 520 px breit) und darunter „Am wahrscheinlichsten n. (p %) · Ø … · am Ende Ø … MP, … BP“. Die Säulen sind Knöpfe
  (1.149.0, `aria-label` „4. Platz: 18 %“, `aria-pressed`): Antippen/Klicken, Tastaturfokus oder Überfahren mit der Maus (nur
  `pointerType` mouse) rahmt die Säule 2 px in `--ink` ein, Platzzahl fett, und schreibt „4. Platz: 18 %“ fett in eine eigene
  Zeile zwischen Säulen und Zusammenfassung (Höhe immer reserviert, `aria-live`; ohne Auswahl grau „Säule antippen: …“);
  0 → „0 %“, unter 0,5 % „< 1 %“, fast sicher „> 99 %“. Der Erklärsatz sagt „danach sortiert“. ⓘ als `.info-inline` erklärt
  Modell und Backtest. Nach der letzten Runde fehlt die Spalte (feste Platzierung).
- Aufstellungen der Runde (`lh-round-lineups`): eigene Begegnung zuerst, darüber Sprungchips (eigene umrahmt), jede Begegnung
  ein `<details>` mit Kopf + Ergebnis; am Handy (≤ 640 px) fremde zugeklappt (d8-l-fold-long-aufstellungen-handy),
  die Sprungchips (`.lu-jump`) einzeilig wischbar mit Maske rechts wie im Saisonbericht (`.sr-jump`), je ≥ 44 px, kein
  Umbruch im Chip (d15).
- Kopf einer Begegnung (`.lu-head`, Übersicht und Aufstellungen): Das Mannschaftsergebnis steht immer rechts in der ersten
  Titelzeile; lange Mannschaftsnamen brechen links davon um, die Zeile selbst nicht. (d15)
- Prognose einer gespielten Runde: „gespielt“ am Kandidaten und „war nicht unter den Vorschlägen“ richten sich nach dem
  Rang vom Server (`actual.rank`), nie nach dem Namen — Spielbericht und Meldeliste schreiben Titel verschieden. (d15)
- Meldeliste: Die Spalte „Online“ erscheint nur, wenn mindestens ein Spieler ein Konto hat. „Partien im Bestand“
  (`.src-tbl`) hat am Handy (< 480 px) keine Mindestbreite, die Spalte „Liga“ weicht der Spalte „Begegnung“ (`.hide-s`); der
  Kasten trägt `rh-scroll-hint-x`. (d15) Im Tabellenkopf stehen Name und Spielerzahl je in eigener Zeile, ohne Trennpunkt; ab 375 px bricht der Gegnername bei Wörtern bis 17 Zeichen nicht am Bindestrich um. (d16)
- Vereine: „Neuer Verein“ steht in der Überschriftenzeile (`.bc-head`), auf jeder Breite. (d16)
- „+“-Fenster: Brettbreite nach Fensterhöhe, beim Lesen `min(360px, 100%, max(240px, 65vh - 220px))`, beim Bearbeiten
  `min(360px, 100%, max(200px, 100vh - 620px))` mit Inhalt ab 641 px bis `100vh - 170px` Höhe (Fenster bis `100vh - 12px`), damit Klassifizierung und
  Bemerkung ohne Scrollen sichtbar sind, auch am Touch-Tablet quer (Fenster beim Lesen 440 px, beim Bearbeiten 560 px breit);
  beim Bearbeiten stehen „Bemerkungen anderer“ unter dem eigenen Feld, beim Lesen wie bisher;
  am Handy darf gescrollt werden, quer (bis 560 px Höhe) stehen die Felder neben dem Brett. Titel ohne die 40-px-Stütze von Material, Titelzeile
  höchstens 52 px. (d16) Ortszeile „Weiß am Zug · nach Zug 6“, ohne Auslassungspunkte. (d15)
- Aufstellungen: ein leerer Platz heißt „offen“, solange das Brett kein Ergebnis hat, sonst „nicht besetzt“. Eine
  Begegnung ganz ohne Namen, Ergebnis, Züge und Partie zeigt „Noch keine Aufstellung.“, eine spielfreie „Spielfrei in
  dieser Runde.“. (d14)
- Farbpunkt am Brett nur bei bekannter Farbe, sonst ein unsichtbarer Platzhalter. Bis 640 px, wo der Gast unter dem
  Heimspieler steht, hat auch der Gast einen Punkt; beide Namen beginnen auf derselben Linie. (d14)
- Farbpunkte für Weiß/Schwarz nehmen immer `--sq-white`/`--sq-black`/`--sq-border`, nie `--paper`/`--ink` (die drehen
  sich im dunklen Modus um). (d14)

### 8.5 ClubHub (`src-clubhub/`, `clubhub.scss`)

- Vorschaubild `public-clubhub/og-image.png` (1200 × 630, 1.220.2): nur Symbol, Name und „Interner Bereich des
  Schachvereins“, nie ein Hinweis auf Kinder oder die Kartei. Vorlage `design/og-clubhub.html`.
- Bild: **Karteikasten** — Kopf in Leinengrün mit Bereichen als Karteireitern, Karteiblatt mit roter Kopflinie,
  „heute“ als Textmarker. Hell/dunkel über `ThemeService`. Kein Service Worker.
- **Farben:**

| Variable | hell | dunkel | Zweck |
|---|---|---|---|
| `--paper` / `--card` | #eef1ec / #ffffff | #0f1513 / #18201d | Tisch / Karte |
| `--ink` / `--muted` / `--line` | #1b2a26 / #5a6963 / #d2d9d3 | #e4ebe7 / #9aaaa3 / #2b3632 | Text |
| `--field-line` | #7d8b85 | #6b7a74 | Rahmen der Eingabefelder und Anmeldemasken, ≥ 3:1 (7) |
| `--linen` (+ `-ink`, `-muted`) | #1f4d43 | #173a33 | Kopf („Einband“) |
| `--primary` | #1f4d43 | #57c48c | **der eine gefüllte Knopf je Seite** |
| `--rule` | #c4453a | #e0695e | rote Kopflinie, Abschnittsköpfe |
| `--mark` / `--mark-ink` | #ffe45c / #2b2600 | #d8b92a / #1c1800 | Textmarker, Codes |
| `--ok`/`--ok-soft`, `--bad`/`--bad-soft` | #1d7347 / #e2f1e8, #b3261e / #f9e4e2 | … | anwesend / fehlt |
| `--bad-ink` | #ffffff | #1b0f0e | Schrift auf gefülltem `--bad` (Gefahrknopf der Rechtsseiten) |

- Überschriften Zilla Slab 700 (h1 32, h2 23, h3 19 px), Text Atkinson Hyperlegible 17 px.
- `.btn` (min. 44 px, Radius 8, 1.5 px Rahmen), `.btn.primary`, `.btn.danger`, `.btn.slim` (36 px);
  Gruppenfilter als `.chip-btn` statt Auswahlliste; am Handy eine waagrecht wischbare Chipzeile ohne Scrollleiste mit
  28-px-Verlauf (`mask-image`) und gleich breitem Polster am Ende (4.4, d4-c-kartei-filterchips-abgeschnitten).
- Zwei Textknöpfe nebeneinander stehen in `.link-pair` (8 px Abstand, umgebrochen 16 px), damit sich ihre Trefferflächen
  nicht überlappen. Platzhalter in Feldern in `--muted` (≥ 4,5:1). (d15)
- „Seite nicht gefunden“: Hauptknopf wie `.btn.primary` (Primärgrün, Radius 8, 44 px, Atkinson) über Material-Variablen auf
  `ch-root app-not-found .nf-actions`. (d15)
- Der Titel „Gruppen“ steht am Handy wie „Kartei“ nur für Vorleser da (`.groups-head h1`, 4.6). (d15)
- Ein gefüllter Knopf je Seite auch bei aufgeklapptem Formular: Hat ein Klappkasten seine eigene Hauptaktion (Gruppe
  ändern → „Änderungen speichern“), verliert der Kopfknopf („Anwesenheit abhaken“) solange `.primary`
  (d4-c-gruppe-zwei-hauptknoepfe).
- `.sheet` (Karteiblatt, Kopflinie `2px solid var(--rule)`), `.cards` (Liste in einer Karte), `.gate`
  (Sperrkarte mit `.gate-actions`), `.empty` (gestrichelter Rahmen), klebende `.form-save` über die volle Breite.
  Abschnitte im `.sheet` haben oben und unten 16 px Polster; beginnt oder endet ein Abschnitt mit einem Satz, entfällt dessen
  Absatzrand an dieser Seite. (d16)
- **Karteizeile und Gruppenkarte sind als Ganzes klickbar** (5.2): die Zeile der Kartei führt zum Karteiblatt (Ziel = der
  Name), die Telefonnummer bleibt eigenes Ziel (wählt); die Gruppenkarte führt zur Gruppenseite, „Anwesenheit abhaken“
  bleibt eigenes Ziel. Fokusring 3 px `--focus`, in der Kartei nach innen gesetzt (`.cards` schneidet ab), Tönung 5 %
  `--ink`.
- Anwesenheit `.matrix`: eigener Scrollkasten, Namensspalte klebt links, Zellen ✓/✗ 26 px.
- Datum TT.MM.JJJJ; Listen auf dem Karteiblatt, das Trainingstagebuch der Gruppe und Rückfragen zeigen Tage mit Wochentag und
  Jahr („Fr 25.09.2026“, `weekdayDate`); eine Langform mit ausgeschriebenem Monat gibt es nicht (d16). Die Kurzform ohne Jahr
  (`shortDate`) steht nur in Tabellenköpfen, Blätterknöpfen und der Metazeile der Gruppe (d15). Der Verknüpfungsstand des Kontos steht in der Fußzeile (r2-c-footer-link).
- Gesperrte `.btn` mit voller Deckkraft: Schrift `--muted`, Rahmen gestrichelt in `--muted`, `.btn.primary` auf 14 %
  Primär-Tönung — nie pauschal `opacity`. Gesperrt bleibt ein Knopf nur, wenn seine Beschriftung den Grund nennt („keine
  spätere ›") oder gerade gespeichert wird; fehlt eine Eingabe, fokussiert der Tipp das Feld und darunter steht, was fehlt
  (`.need`, a1-c-disabled-button-contrast). Eingabefehler, die das Formular selbst findet (Vorname leer, Datum unlesbar),
  stehen ebenso als `.need` unter dem Feld, das Feld bekommt Fokus + `aria-invalid`; die Statuszeile am Formularende
  nur für Serverfehler (b1-c-kind-neu-fehler-unter-falz). Feld und sein `.need` bilden eine Gitterzelle `.field-cell`, damit der
  Hinweis auch im einspaltigen `.grid-2` (Handy) unter SEINEM Feld steht. Zerstörende Aktionen als `.btn.danger`, nicht als
  `.btn-link` — ganze Datensätze (Gruppe, Karteiblatt, Trainingseinheit samt Anwesenheit und Fotos; F4-016); kleine
  Entfernen-Aktionen in Listen und Zeilen (Bild entfernen, Notiz löschen, Verknüpfung trennen) dürfen `.btn-link.danger`
  bleiben. `.btn.danger:hover` füllt in `--bad` mit Schrift `--bad-ink` (dunkel ≥ 4,5:1, F4-017).
- Metazeilen `.kid-meta`: Trenner „·" als absolut gesetztes `::before` ab der zweiten Angabe mitten in der 14-px-Lücke,
  nicht vor Chips; `overflow-x: clip` schneidet ihn an einer umgebrochenen Zeile ab — weder am Zeilenende noch am
  -anfang (5.13, b1-c-meta-trenner-zeilenende). Seitenkopf
  `.page-head`: Titelblock schrumpft (`flex: 1 1 320px`), Knöpfe bleiben daneben. Rechtsseiten-Karte linksbündig an der
  Logo-Kante. Ab 2400 px nur Seiten mit Anwesenheitsmatrix in `--page-max-width-wide` (Verlauf ≤ 46em), Rest 860 px;
  dort die Matrix nur so breit wie ihre Spalten (≥ 828 px), Klappkästen und Statuszeile 828 px.

### 8.6 Geteilte Masken (Anmeldung und Recht)

- Komponenten aus `src/app/features/auth/` und `src/app/features/legal/` (Login, Registrierung, Passwort
  vergessen/zurücksetzen, Datenschutz, Impressum, Konto löschen), in den Hubs per Alias `@rh/*` geroutet.
  Jede App prüft ihre Links mit `checkSharedPageLinks` (`src/app/testing/shared-page-links.ts`).
- **`LEGAL_SITE`** je Oberfläche (`core/legal-site.ts`): Impressum ja/nein, Kontaktadresse, `kind`
  (eigene Datenschutz-Einleitung: rookhub/turnier/kidhub/leaguehub/clubhub), Rückziel `back`, `accountHome`.
- Rücklink „← Zurück“ bzw. zur Startseite statt immer zur Anmeldung (`legalBack`, x-back-login); keine doppelten
  Rechtslinks unter der Anmeldekarte in den Hubs (`.legal-links { display: none }`); kein „Anmelden“-Knopf auf
  der Anmeldeseite selbst (x-login-headbtn, r2-t-login-headbtn).
- **Umgestaltung je Oberfläche — nie die geteilte Komponente für einen Hub ändern**, sondern im globalen
  Stylesheet des Hubs die Material-Variablen auf der Karte überschreiben:

| Oberfläche | Wie |
|---|---|
| RookHub, Turnierseite | Material unverändert; **Datenschutz zuklappen** (RookHub, LeagueHub, ClubHub; vom User freigegeben, Rechtstext unverändert): unter `PrivacyComponent.SECTIONS_OPEN_QUERY` = 1440 × 1300 — also auch am Laptop, auf dem Boox und auf Full-HD-Schirmen — bleiben Verantwortlicher und der zweite Abschnitt offen, alle weiteren stehen als `details.legal-fold` (h2 als `<summary>`); Verzeichnis-Sprung, `#…` und Druck klappen auf (d7-rk-privacy-seite-zu-lang, d7-l-datenschutz-laptop-zu-lang). Turnierseite und KidHub bleiben offen |
| LeagueHub | `lh-root :is(app-login, …, app-account-deletion) .mat-mdc-card { --mat-sys-primary: var(--red); --mat-card-elevated-container-shape: 10px; --mat-button-*-container-shape: 6px; … }`, Schrift Barlow, Rechtsseiten-Köpfe rot (r2-l-legal-style) |
| ClubHub | dieselbe Technik mit `:is(…) .mat-mdc-card`, Primär grün, Köpfe Zilla Slab in `--rule` (r2-c-privacy-style); Knöpfe auf Rechtsseiten wie `.btn` (Radius 8, 44 px); Datenschutz unter 1440 × 1300 (Handy, Tablet, Laptop) wie LeagueHub ab dem dritten Abschnitt zugeklappt (`details.legal-fold`, `PrivacyComponent.FOLDING_KINDS`, Linie in `--line`; d6-c-privacy-mobile-zu-lang, d7) |
| KidHub | `KID_AUTH_STYLES` / `KID_PRIVACY_STYLES` in der Hülle + „← Start“-Pille; Rechtsseiten = `/privacy` **und** `/account-deletion` (`isLegalUrl`, Breite `KID_PAGE_WIDTH.legal`); Fachbegriff-Listen für Eltern zugeklappt (`details.kid-parent`), davor ein Kindersatz (`foldPrivacy`, `foldAccountDeletion`: Kindersatz unter „Was entfernt wird“, Löschknopf nach „Was bleibt“); „Passwort vergessen“: beide Eltern-Hinweise in einem `details.kid-parent` (`foldForgotPassword`) |

- Datenschutz-Abschnitte bleiben erst ab 1440 × 1300 px alle offen (vorher ab 1440 × 900); darunter ab dem dritten
  Abschnitt zugeklappt. Gilt für RookHub, LeagueHub und ClubHub. (d14)
- Links unter dem Hauptknopf der Registrierung (Datenschutz, „Bereits ein Konto? Anmelden“) stehen linksbündig an einer
  gemeinsamen Textkante, nicht mittig. (d15)
- Anmeldemasken in ClubHub: alle Links der Karte in `--primary`; Kartenaktionen und Datenschutz-Link beginnen mit dem Text an
  der Kante des Hauptknopfs (16 px), der Datenschutz-Link ist so groß wie die Kartenaktionen (0,875 rem). Nur in
  `clubhub.scss`, die geteilte Maske bleibt unverändert. (d16)
- Die Textspalte der Rechtsseiten (`mat-card-content`, 33em; nicht KidHub) rechnet mit `box-sizing: content-box`, auch wenn
  ein Hub global `border-box` setzt: Karte = Text + 2 × 16 px, Innenrand links und rechts gleich. (d15)

---

## 9 Prozess für Gestaltungsänderungen

1. **Sichten:** `tools/ui-sweep` (`./sweep.sh`) rendert jede Seite aller Oberflächen — Vorgabe Handy
   (390×844, Touch) + breit (1920×1080), dunkel, Deutsch, abgemeldet + normales Konto; Zusatzachsen Tablet
   (820×1180), Laptop (1366×768), hell, Englisch, Rollen (`--auth`). Automatisch geprüft: Seite zu breit, ragt
   raus, Text abgeschnitten, Schlüssel statt Text, Ladekreis steht, Konsole/API-Fehler, Umleitung; dazu
   Pixel-Vergleich mit dem vorigen Lauf. Gestaltung selbst prüft ein Mensch bzw. Claude **gegen diese Datei**.
   Der Skill **`/ui-design-check`** (`.claude/skills/ui-design-check/`) macht das in einem Zug: Sweep →
   geänderte Bilder gegen diese Datei sichten (Sonnet) → Kandidaten bestätigen + Mockup (Opus) → Prüfseite.
2. **Fund + Mockup:** jeder Fund bekommt eine ID mit Bereichskürzel (`x-` alle, `t-` Turnier, `k-` KidHub,
   `l-` LeagueHub, `c-` ClubHub, `r…-` RookHub-Bereiche; `r2-` = zweite Runde) und ein Mockup auf der Prüfseite
   (Prüfordner `UI_REVIEW_DIR`, eigener Seitenbauer, nicht im Repo); der Nutzer entscheidet je Fund „passt / anders / weglassen“.
3. **Umsetzen:** nur bestätigte Funde. Kommentar `UI-Sweep <Datum> (<ID>): <Grund>` an der Stelle; wo messbar
   ein Spec (Breite bei 390 px, Kontrast, Tippziel). Tests je Projekt (`npx ng test app|turnier|kidhub|leaguehub|clubhub`),
   Build, Changelog zweisprachig, Version.
4. **Nachprüfen:** `./sweep.sh --local` oder nach Dev-Deploy erneut; Vorher/Nachher auf der Prüfseite; der Nutzer
   bestätigt.
5. **Festhalten:** neue Regel hier eintragen + Änderungsprotokoll.

---

## 10 Bekannte Abweichungen / offene Punkte

| Punkt | Ist | Regel / Vorschlag |
|---|---|---|
| Hex-Farben | ~830 in `src/`, 39 Turnier; Tokens 43× | beim Anfassen auf `--rh-*`/`--mat-sys-*` umstellen |
| Indigo-Reste | `#3f51b5` 41×, theme-color in `src/index.html` | Thema ist Azure (`--mat-sys-primary`) |
| Primärknopf | `mat-raised-button color="primary"` 88× neben `mat-flat-button` 70× | neu nur flat |
| Seitenbreiten | feste 768/760/600 px auf vielen Seiten | `--page-max-width` |
| Breakpoints | 26 verschiedene Werte | 600 / 768 / 900 (+ 640 in LH/CH) |
| Dialogbreiten | 360–760 px gemischt | 400–440 / 560 / ≤ 760 |
| Blatt am Handy | nur Spielweise-Dialog | weitere Einstiegs-Dialoge nach diesem Muster (offen: welche) |
| Leerzustand | kein geteilter Baustein, vier Klassennamen | `.empty-state`; geteilte Komponente offen |
| Symbolknöpfe | `matTooltip` 262× vs. `appIconLabel` 18× | `appIconLabel` |
| Seitenkopf-Klassen | `.head` / `.header` | `.header` |
| Feste Zustandsfarben in geteilten Bausteinen | `mark-position` #2e7d32, `reprocess-banner` #ffb300/#ef6c00, `.delete-item` #e53935 | Tokens (`--rh-success`, `--rh-warn`, `--rh-error`) |
| Handy-Grenze in TS | `SolveModeService.narrow()` `max-width: 600px` vs. CSS `599.98px` | bei 600 px genau ein Pixel Überlappung; angleichen |
| Kommentar-Markierung | `UI-Sweep r3: …` ohne Datum/ID neben `UI-Sweep 2026-10-11 (r2-…)` | immer Datum + ID |
| KidHub dunkel | bewusst nicht vorhanden | bleibt so (Entscheidung) |
| Kacheln ohne `rh-tile` (5.2) | bewusst nicht umgestellt, weil ohne eindeutiges Hauptziel oder Inhaltskarte: Stellungen merken (`remembered`: Titel-Link → Quelle, Knopf → Analysebrett), Woodpecker-Übersicht (eine Inhaltskarte mit Zyklustabelle; „Zyklus starten“ ändert Daten), Punktepartie-/Katalog-Zeilen (Listen mit Startknopf, der etwas anlegt; die Zeilen von `/master-games` sind seit 1.038.0 Kacheln), Freundeszeilen (mehrere gleichrangige Ziele) | neue und angefasste Kacheln über `rh-tile`; ohne Hauptziel bleibt es beim Knopf |
| Klick am Container statt am Ziel | Analyseaufträge (Kopf `role="button"` mit `stopPropagation` an den Knöpfen), Rekonstruktions-Teile und Endlos-Verlauf am Handy (`(click)` an der Karte, kein Tastaturziel) | beim Anfassen auf ein echtes `<button>`/`<a>` als `rh-tile-target` umstellen |

---

## Änderungsprotokoll

| Datum | Version | Entscheidung | Grund | Quelle |
|---|---|---|---|---|
| 2027-01-01 | Repertoire-Trainer | Das zweite Brett reicht beim Abfragen bis unten, die Aufgabe steht links daneben (8.1) | Es war am Linienende kleiner und sprang nach einem Zug auf | Testrückmeldung |
| 2027-01-01 | Repertoire-Trainer | Nach der Linie rechnet die Engine, was man ansieht, auch Züge auf dem zweiten Brett (8.1) | Dort schaltete der Knopf um, ohne dass etwas geschah | Testrückmeldung |
| 2027-01-01 | Repertoire-Trainer | Kommentarfeld beim Abfragen so hoch wie sein Text, es rollt erst bei voller Spalte (8.1) | Es war immer 72 px hoch, darunter blieb die Spalte leer | Testrückmeldung |
| 2027-01-01 | Repertoire-Trainer | Zweites Brett beim Abfragen in eigener Spalte über die ganze Höhe, Seite so breit wie beim Lernen (8.1) | Es hing an der Kommentarzeile und war winzig und abgeschnitten | Testrückmeldung |
| 2027-01-01 | Repertoire-Trainer | Zweites Brett auch beim Abfragen (nach der Linie) und ein Knopf dafür unter dem Brett (8.1) | Es war nur beim Lernen da und nur in den Einstellungen zu finden | Testrückmeldung |
| 2027-01-01 | offen | Listen-Seiten (5.3): wenige Filterfelder stehen mit Platz offen neben der Suche, zuerst bei den Repertoires | Ein Klick zum Aufklappen und eine zweite Zeile sind unnötig, wenn alles hinpasst | Wunsch User |
| 2027-01-01 | offen | RookHub, Repertoire-Trainer: Kommentar der Nachbetrachtung im Kommentarkasten über der Zugliste; „Nur die fällige Stellung abfragen“ als Häkchen im ⋮ (8.1) | Der Kasten blieb leer und der Kommentar stand klein unter den Knöpfen; die Einstellung war im Dialog „Reihenfolge“ nicht zu finden | Wunsch User |
| 2026-12-31 | offen | RookHub, Linien-Seite eines Repertoires: beschriftete Reiter statt Symbolen, Suche, je Linie Stand und „Üben“/„Lernen“, Seltenes im ⋮; am Handy beginnt die Liste vor dem Brett (5.3, 8.1) | Üben einer Linie lag hinter zwei Tipps, die Liste am Handy unter dem Brett | Issue #71 |
| 2027-01-01 | offen | RookHub, Repertoire-Übersicht: eine sortierbare Tabelle mit Filtern nach Art und Verwendung statt Abschnitten, einzelne Zeilen ausblendbar (8.1) | Gerade nicht wichtige Vorbereitungen standen zwischen dem, was man übt | Nutzerwunsch 01.01. |
| 2026-12-31 | offen | RookHub, Repertoire-Übersicht und Partienliste als Zeilen mit dem nächsten Schritt als Knopf (5.3 „Listen-Seiten“, 8.1); „Letzte Woche“ entfällt, Filter auf jeder Breite hinter einem Knopf | Karten verschieden hoch, Kennzahlen nicht vergleichbar, Üben erst nach dem Öffnen | Issue #71 |
| 2026-12-31 | offen | RookHub, Repertoire-Trainer: „Abgefragt wird: Ganze Linie / Nur die Stellung“ im Dialog „Reihenfolge im Training“; Zug aus einem anderen eigenen Repertoire ist kein Fehler (8.1) | Der Lernstand hängt an der Stellung, nicht mehr an der Linie | Issue #7 |
| 2026-12-31 | offen | RookHub, Repertoire-Übersicht nach Zweck gegliedert, Farbfilter, Zahl fälliger Linien; Bearbeiten-Dialog mit drei Schaltern „Verwenden für“ (8.1) | RepCheck und Vorbereitung hingen an einem Schalter, Fälliges war nicht zu sehen | Issue #1 |
| 2026-12-31 | offen | RookHub, neue Seite „Lochfinder“ über mehrere Repertoires `/repertoires/holes` (8.1) | Das einzelne Repertoire meldete Löcher, die ein anderes beantwortet | Issue #6 |
| 2027-01-01 | 1.250.0 · KidHub | Vor der Übernahme in ein Konto fragt die Karte nach dem Namen, Ja und Nein gleich groß (5.11) | Auf geteilten Tablets landeten die Sterne sonst im Konto des falschen Kindes, und trennen lässt es sich nicht mehr | Code-Review 01.01. |
| 2027-01-01 | 1.250.0 · KidHub | Meldung nach dem Umzug, ob der Spielstand ohne Konto mitgekommen ist (`kid-move-notice`, 5.11) | Ein Kind soll nicht raten, wo seine Sterne sind | Nutzerwunsch 01.01. |
| 2027-01-01 | 1.250.0 · Schwesterseiten | Umzugshinweis auch auf Turnierseite, LeagueHub, KidHub und ClubHub, ohne Material in den Farben der Oberfläche; nicht auf geteilten Seiten, Live-Brettern und im KidHub-Spiel (5.11) | Neue Hauptadressen unter rookhub.org, die alten laufen ohne Weiterleitung weiter | Nutzerwunsch 01.01. |
| 2027-01-01 | 1.247.0 · Punktepartie | Stellungsfilter: Brett bespielbar, zusätzlich zur Zugliste (8.1) | Wer seine Eröffnung im Kopf hat, zieht sie, statt jeden Zug in der Liste zu suchen | Wunsch User 01.01. |
| 2026-12-31 | 1.246.0 | RookHub: Tastatur-Symbol in der Leiste nur, solange auf der Seite eine Taste wirkt; die Übersicht nennt sonst, was später geht (5.6) | Das Symbol stand überall und führte beim Puzzle zu „Im Moment wirkt hier keine Taste“ | Nutzerwunsch 31.12. |
| 2026-12-31 | 1.245.3 · alle Oberflächen, Durchklicken | Platz der Rollleiste immer reserviert (4.4); „Zurück“ an dieselbe Stelle, Geöffnetes ins Bild rollen (4.6); Dialoge: Polster unten, Sperre erst ab der ersten Eingabe, Abgelehntes bleibt im Feld (5.6); Auswahl zeigt den geltenden Wert, abhängige Filter (5.8); Dezimalzeichen, ganze Züge, Einzahl, leere Balken (5.13); Lesebreite 75 Zeichen (8.1) | Springende Kopfzeile, verlorene Listenposition, unnötige Rollleisten in Dialogen, „1 neue Turniere“, „189.9 km“ | /ui-design-clicker 31.12. |
| 2026-12-31 | 1.245.4 · Trainingsziele, Timer, Kurse, KidHub | Schmales Auswahlfeld mit langen Einträgen: Liste nach Inhalt breit (5.6); Zahlenfeld mit Grenzen speichert nie still einen anderen Wert (5.6); ein Feld, das ein Knopf aufklappt, bekommt den Cursor (5.6); der Name neben einem Aufklapp-Pfeil klappt mit auf (5.2) |
| 2026-12-31 | 1.245.1 · RookHub, Durchklicken | Aufklappen in einer Karte lässt die Nachbarkarten, wie sie sind (5.2); Änderung einer Wertung „+12“/„−8“/„±0“ (5.13); Zugfelder in den Figurenbuchstaben der Sprache (5.14) | Knöpfe der Nachbarkarte rutschten weg; „0“ neben „+12“; Rekonstruktion lehnte „Sf3“ aus dem eigenen Platzhalter ab | /ui-design-clicker 31.12. |
| 2026-12-31 | 1.245.0 · RookHub, Übersichten (d15) | Erklärsatz nur im Symbol am Titel, sichtbar allenfalls im Leerzustand (5.1, 8.1); „Leeres Blatt“ als Hauptknopf im Kopf der Aufgabenblätter mit Namensabfrage im Dialog, „Als Aufgabenblatt speichern“ umrandet (5.4, 8.1) | Fünf Übersichten, zwei Lagen für denselben Satz; das Anlegen saß in der Zwischenablage-Karte | Entscheidung User 31.12. |
| 2026-12-31 | 1.245.0 · RookHub, Freundesvergleich (d15) | Themen-Vergleich ab 600 px mit Genauigkeit und Versuchen als eigenen Spalten unter einem Personenkopf; am Handy Klammer mit Erklärzeile (5.3) | Die Zahl in der Klammer war nirgends erklärt | Entscheidung User 31.12. |
| 2026-12-31 | 1.245.0 · RookHub weltweit (d15) | Am Handy Erdteile in einer wischbaren Zeile, ohne „Zurück zur Welt“, Filter-Knopf in der Titelzeile; breit Chips und Kennzahlen in einer Zeile (8.1) | Die Karte begann erst bei 43 bis 56 % der Höhe | Entscheidung User 31.12. |
| 2026-12-31 | 1.244.1 | Dialoge im Brett-Vollbild auch auf Turnierseite und KidHub im Vollbild-Element; Auftragstitel in der Notation des Lesers, Partien ohne Namen in Worten (5.14); Zurück-Pfeil der Partie führt in die verlassene Lasche (8.1) | Die Rückfrage „Zum Anfang“ war im Vollbild der Turnierseite nicht anklickbar; „15s Ne5“ und „? – ?“; die Lasche ging verloren | Durchklicken im Browser 31.12. |
| 2026-12-31 | 1.244.0 | Umzugshinweis auf rookhub.oberschmid.homes mit Wechsel nach rookhub.org (5.11) | Eine Weiterleitung bräche ältere RepCheck-, Android- und Engine-Installationen | Nutzerwunsch 31.12. |
| 2026-12-31 | 1.243.4 | Zugleisten: Knöpfe ganz an den Anfang und ganz ans Ende fragen vorher nach, Bestätigen in der normalen Farbe; Tasten springen ohne Frage (5.12) | Ein Fehlgriff neben „einen Zug weiter“ warf aus der Stellung | Nutzerwunsch 31.12. |
| 2026-12-31 | 1.242.0 | RookHub: Tab- und App-Symbol als goldener Turm auf fast schwarzem Grund; goldene Symbole in allen übrigen Leerzuständen und Schlussbildern, `search-empty` bei Suche ohne Treffer (3.5) | Passend zu den goldenen Symbolen der Seite | Iconpack v2 des Users, Wunsch 31.12. |
| 2026-12-31 | 1.241.1 | Spielervorbereitung: „Zurück“ aus einer Partie führt zur Karte, an dieselbe Stelle der Partienliste (8.1) | Der Knopf sprang an den Seitenanfang, „Zurück“ im Browser bis zur Suche | Durchklicken im Browser 31.12. |
| 2026-12-31 | 1.241.0 | RookHub: goldene Linien-Symbole auf den Startseiten-Kacheln und in sieben Leerzuständen (3.5) | Eigener Stil an großen Stellen; klein bleiben Material Icons lesbarer | Iconpack des Users, Wunsch 31.12. |
| 2026-12-30 | offen | RookHub, Partienliste: Chip „Eigene Analyse“ und im ⋮ „PGN mit Analyse herunterladen“, nur an Partien mit eigener Analyse (8.1) | Gespeicherte Analysen waren in der Liste nicht zu erkennen; „PGN herunterladen“ bleibt die gespielte Partie | Nutzerwunsch 29.12. |
| 2026-12-30 | offen | RookHub, Analysebrett: Kommentare der Hauptlinie als eigene Zeile unter dem Zug, Kommentarfeld wächst mit dem Text (8.1) | Kommentare aus einem PGN sind oft lang; der Tooltip an der Sprechblase ist am Handy nicht erreichbar | Nutzerwunsch 29.12. |
| 2026-12-30 | 1.234.0 | RookHub, Gesamtbaum: Bewertungsfeld auch im ausgeglichenen Bereich gefüllt (grau, wie Remis im Balken); dritte Reihenfolge „Bewertung“ (8.1) | Nur mit Rahmen hatte das Feld die Grundfarbe des Designs und hob sich kaum von hell oder dunkel ab; den besten Zug ohne Suchen finden | Nutzerwunsch 30.12. |
| 2026-12-28 | 1.238.0 | RookHub, Repertoire: Seite „Entscheidungen“ mit Vergleich mehrerer eigener Züge, Weg dorthin aus dem Kopf der Repertoire-Seite und aus dem Lernen über `alt_route`, „Nächste Entscheidung“ in der Fußzeile; der Kopf bricht am Handy um, wenn die Symbolknöpfe nicht in eine Zeile passen (8.1) | Welchen von mehreren Zügen man spielt, lässt sich nur im direkten Vergleich entscheiden | Entwurf, Wunsch User 28.12. |
| 2026-12-29 | 1.238.0 | RookHub, Leseansicht (8.1): aus der Engine-Linie angetippte Züge bleiben als „Eigene Züge“ stehen, ← geht Zug für Zug zurück | Die Züge waren nirgends zu sehen, und ← sprang in der Linie zurück | Wunsch User 29.12. |
| 2026-12-29 | 1.238.0 | RookHub, Lesetext (8.1): auf dem zweiten Brett selbst ziehen, Kommentare an Zügen des Kurses und an ausprobierten, gespeichert in den Ergänzungen; das zweite Brett ist auch ohne Variante da; eigene Kommentare auch im Gesamtbaum, dort zu schreiben und überall in einem getönten Feld | Ausprobieren, ohne die Linie zu verlassen, und Eigenes zum Kurs festhalten | Wunsch User 29.12. |
| 2026-12-29 | 1.238.0 | RookHub, Repertoire (8.1): Ergänzungen zu jedem Repertoire, Züge aus Lernen und Analyse übernehmen, „Spiele ich / Alternative“ im Gesamtbaum, Zeichen „eigene“ | Eigene Züge festhalten, ohne das Original anzufassen | Konzept, Wunsch User 29.12. |
| 2026-12-29 | 1.238.0 | RookHub, Lesetexte (8.1): Tasten in Varianten überall gleich, jetzt auch im Vergleich unter „Entscheidungen“, in Kursansicht und Puzzle-Kommentaren und vor dem Linienwechsel auf geteilten Linien; Linie mit Umschalt+↓/↑, Anfang/Ende auch mit Umschalt+←/→ | Im Vergleich gingen nur ←/→, ein angetippter Zug im Kommentar ließ sich nicht weiterblättern | Wunsch, #88 |
| 2026-12-29 | 1.238.0 | RookHub, Lesetext (8.1): Ruhezone statt Scrollen bei jedem Zug, der Kommentar zum gewählten Zug ist immer ganz zu sehen | Kommentare waren unten abgeschnitten, ständiges Rücken stört beim Lesen | Entwurf A, Wunsch User 29.12. |
| 2026-12-29 | 1.238.0 | RookHub, Repertoire-Trainer, Lernen (8.1): zweites Brett für Varianten, einstellbar ab einer Fensterbreite; ↓/↑ und ←/→ führen durch Varianten im Kommentar | Die Stellung der Linie bleibt stehen, weniger Hin und Her | Entwurf B, Wunsch User 29.12. |
| 2026-12-29 | 1.238.0 | RookHub, Repertoire-Trainer (8.1): Knopf „Stellung im Baum anzeigen“ unter dem Brett, neuer Tab | Vom Lernen zur Umgebung der Stellung, ohne den Platz zu verlieren | Wunsch User 29.12. |
| 2026-12-28 | 1.238.0 | RookHub, Repertoire-Trainer: beim Lernen Knopf „Kapitel zum Lernen“ neben der Reihenfolge, unter 1120 px im ⋮; Dialog mit Schnellwahl, Kästchen je Kapitel und Zahl offener Linien (8.1) | Kurzfassung und ausführliche Kapitel eines Kurses gehören nicht in denselben Lerntopf | Wunsch User 28.12. |
| 2026-12-28 | 1.238.0 | RookHub, Repertoire-Trainer (5.6, 8.1): im Dialog „Reihenfolge im Training“ zusätzlich „Bei Gleichstand: Zufällig / Wie im Repertoire“ und „Beim Lernen: Wie beim Abfragen / Wie im Repertoire“; Vorgaben wie bisher | Beim Abfragen sprangen gleich weit trainierte Linien scheinbar wild | Wunsch User 28.12. |
| 2026-12-28 | 1.238.0 | RookHub, Repertoire-Trainer (8.1): Alternativen in der Kopfzeile in der Reihenfolge des Repertoires statt nach Zahl der Linien; nicht gelernte eigene Alternativen blasser dahinter | Nach Zahl sortiert sah es aus, als liefe das Lernen durcheinander | Wunsch User 28.12. |
| 2026-12-28 | 1.238.0 | RookHub, Repertoire-Trainer, Lernen (8.1): Kopfzeile mit Weg und Alternativen (Kreis statt Zahl), darunter Züge und Kommentare als ein Lesetext; jede Portion wird erst im eigenen Tempo gelesen, dann gespielt; am Handy fester Rahmen | Mehr Text auf derselben Fläche, die Alternativen gehören zu Kapitel und Linie, Kapitelnamen sagen oft nichts | Entwurf A, Wunsch User 28.12. |
| 2026-12-29 | 1.238.0 | RookHub: Tasten in der Übersicht einstellbar, Rückfrage bei belegter Taste in der Zeile, Hinweise nennen die geltende Taste (5.6) | Eigene Tasten waren gewünscht; ein Hinweis mit alter Taste führt in die Irre | #89 |
| 2026-12-29 | 1.228.1 | RookHub, Katalog unter 600 px: Videolänge und Besitzer untereinander links, Knopf rechts daneben; unter 360 px Knopf in eigener Zeile (8.1) | Der Knopf sprang je nach Länge der Angaben in eine dritte Zeile | Bildprüfung nach 1.228.0, Claude |
| 2026-12-29 | 1.235.0 | RookHub, neue Seite „Partien prüfen“ `/repertoires/check` (8.1): Ergebnis nach Ursache getrennt, je Stelle kleines Brett mit zwei Pfeilen | Eigene Abweichung, fehlender Gegnerzug und Ende des Repertoires brauchen je eine andere Antwort | Issue #91 |
| 2026-12-29 | 1.228.0 | RookHub, Katalog: Videolänge je Kurs als leise Angabe mit Symbol neben dem Namen; unter 600 px Name in eigener Zeile, Angaben und Knopf darunter (8.1) | Vor dem Anfordern sehen, wie viel Video dabei ist; mit einer vierten Angabe blieb am Handy kein Platz für den Namen | Nutzerwunsch 29.12. |
| 2026-12-29 | 1.229.0 | RookHub: EINE Liste der Tasten (`shared/shortcuts/`), Übersicht mit `?`, Tastatur-Symbol in der Kopfleiste und Eintrag im Menü; Varianten in Kommentaren mit ↓/↑, Linie mit Umschalt+↓/↑ (5.6); Stern in der Analyse auf `*` statt S | Dieselbe Taste tat je Seite etwas anderes, nirgends stand, welche gelten | Wunsch, #89 |
| 2026-12-27 | 1.226.0 | Turnierseite: geteilte Turniere bekommen eine Vorschaukarte mit Name, Termin, Ort und Bedenkzeit, „Nicht mehr ausgeschrieben“ als rote Marke (8.2) | Der Link zeigte ein leeres Brett, das nichts über das Turnier sagt | TODO G4, Claude |
| 2026-12-27 | 1.225.0 · Woodpecker | Zyklus mit vertauschten Farben: Schalter am Start, ⋮-Eintrag für jeden zweiten Zyklus, Hinweis in Karte, Tabelle, Kachel und Löser; Kommentar nur zusammen mit der Originalstellung (5.12, 8.1) | Kommentare nennen Felder und Farben der Vorlage, neben dem gespiegelten Brett wären sie falsch | Issue 36 |
| 2026-12-28 | 1.238.0 | RookHub, Repertoire-Trainer: Lernen und Leseansicht im selben Gerüst, eine Leiste unter dem Brett, Alternativen überall als Pillen (8.1) | Beim Umschalten sprangen Brett, Kommentar und Hauptknopf, und dieselben Dinge sahen verschieden aus | Issue #88 |
| 2026-12-28 | 1.238.0 | RookHub, Repertoire-Trainer: Züge in Kommentaren anklickbar, → = „Weiter“ beim Lernen (8.1) | Varianten im Kommentar ließen sich nur in der Leseansicht ansehen; ← ging zurück, vorwärts ging nur die Leertaste | Issue #88 |
| 2026-12-28 | 1.238.0 | RookHub, Repertoire-Trainer: Aufbau wie der Gesamtbaum (Felder, Symbolknöpfe), Alternativen mit Lernstand, Züge anklickbar (8.1) | Knöpfe und Hinweise nahmen dem Kommentar den Platz; der Satz „schon gelernt“ sagte weniger als eine Liste | Issue #88 |
| 2026-12-28 | 1.238.0 | RookHub, Repertoire-Trainer: „Zug zurück“ beim Lernen, neue Züge gegen gelernte Linien abgegrenzt, Leseansicht beim Lernen und nach der gelernten Linie, Tasten an jedem Knopf (8.1) | Ein zu schnell gemachter Zug ließ sich nicht noch einmal ansehen; was an einer Linie neu ist, war nicht zu sehen | Issue #88 |
| 2026-12-27 | 1.238.0 | RookHub, Repertoire-Trainer: „Lernen einstellen“ mit Portionen und Wiederholungen, Statuszeile im Lern-Modus (8.1) | Mehrere Züge am Stück lernen; die Vorgabe bleibt Zug für Zug | Issue #88 |
| 2026-12-27 | 1.238.0 | RookHub, Repertoire-Trainer: fester Bildschirm, nur Kommentare rollen; am Handy Kommentar unter dem Brett, Nebenaktionen als Symbole, Reihenfolge im ⋮ (8.1) | Lange Kommentare schoben „Weiter“ aus dem Bild, und beim Halt nach dem Gegnerzug stand der nächste eigene Zug schon da | Issue #88 |
| 2026-12-27 | 1.224.1 | RookHub, Endspieltrainer: Lagezeile mit festem Platz, Brett unter 360 px Breite kleiner, Blätterknöpfe der Anleitung unter 220 px Breite schmaler (8.1) | Knöpfe sprangen bei jedem Zug um eine Zeile; Hauptknopf lag bei 320 × 640 unter dem Bild; Dialog rollte bei 200 % seitlich | Review 27.12., Claude |
| 2026-12-27 | 1.224.0 | RookHub, Züge vergleichen: Zusatzlinien als „Was, wenn …?“, zugeklappt unter der Tabelle, Züge einzeln anklickbar (8.1) | Die Linien waren gerechnet, aber nur der Begründungstext kannte sie | TODO G2, Claude |
| 2026-12-27 | 1.223.2 | RookHub, Endspieltrainer: quer Brett und Karte nebeneinander, Brett auch nach der Höhe begrenzt, Umschalter nur ab 900 × 600 px über der Karte; Ausfall-Hinweis bleibt bis zur Antwort stehen (8.1) | Hauptknopf lag quer am Handy und auf dem Tablet unter dem Bild; bei 200 % war das Brett höher als das Fenster; Hinweis und Fokus sprangen von selbst | Review 27.12., Claude |
| 2026-12-27 | 1.223.0 | RookHub, Endspieltrainer: „So geht’s“ im Kopf jeder Übung, Anleitung als Dialog mit Diagrammen und Beispielbrett (8.1); Kreuz statt Kreis auf schlechten Feldern, Koordinaten dort auch an kleinen Brettern (5.12), „Schließen“ bleibt auch unter 320 px stehen (3.7) | Den Gewinnweg soll man nachlesen können, ohne die laufende Partie zu verlieren | Nutzerwunsch 27.12., Claude |
| 2026-12-27 | 1.220.4 | RookHub, Endspieltrainer: am Handy Karte direkt unter dem Brett, Hauptknopf bei 50-Züge-Remis und vergebenem Matt, gesperrte Stärke mit Grund (8.1). LeagueHub: gescheiterter Widerruf eines Teilen-Links steht über jeder Seite (8.4) | Meldung nach einem Fehlzug lag unter dem Bild; Text und Hauptknopf widersprachen sich; ein weiter gültiger Link darf nicht unbemerkt bleiben | Review 27.12., Claude |
| 2026-12-27 | 1.222.0 | Zugleiste: Ausnahme 36 px am Analysebrett bis 480 px benannt; Analysebrett und Kurs-Durchblättern brechen die Zeile um, wenn sie nicht passt, Tippflächen bleiben gleich (5.12) | Mit den größeren Knöpfen ragte die Leiste am Tablet und am Handy aus dem Fenster | Prüfung PR #67 |
| 2026-12-27 | 1.220.2 | LeagueHub und ClubHub: eigene Vorschaubilder (8.4, 8.5), Aufbau wie bei RookHub (Motiv links, Name rechts) | Geteilte Links zeigten nur Text; ClubHub bleibt neutral, dort liegen Daten von Kindern | K41 |
| 2026-12-26 | 1.220.0 | RookHub, Endspieltrainer: „Trickreicher Bot“ und „Menschlicher Gegner (Maia)“ als Schalter in der Karte (8.1) | Seltene Zusatzwahl, soll die Startstellungen nicht verdrängen | Issue #35, Claude |
| 2026-12-26 | 1.218.0 | RookHub, Endspieltrainer: Fehler hält die Übung an, Wiederholen ist der Hauptknopf (8.1) | Gelernt wird an der Stelle, an der das Ergebnis kippt | Issue #33, Claude |
| 2026-12-26 | 1.217.0 | RookHub, Endspieltrainer: Etappen als Umschalter über der Karte (8.1) | Drei Etappen gehören zu einem Endspiel, nicht zu drei Kacheln | Issue #32, Claude |
| 2026-12-27 | 1.229.0 | RookHub, Repertoires: Schalter „Offline-Modus“ in der Liste, Symbolknopf und Banner im Repertoire (8.1); offline führt die Karte zu „Öffnen“ statt „Trainieren“ (5.2) | Bei schlechtem Netz gilt das Gerät als online, die Kopie war nicht erreichbar | Issue #76 |
| 2026-12-26 | 1.216.0 | RookHub, Endspieltrainer: gesperrte Felder als kleine Kreuze (8.1) | 25 und mehr Kreise verdecken das Brett, Farbflächen verschwinden auf E-Ink | Issue #31, Claude |
| 2026-12-30 | 1.239.0 | RookHub, „In welchen Repertoires?“, Sicht „Baum“: Textknopf „Im Gesamtbaum öffnen“ an derselben Stellung (5.3) | Der Baum dort zeigt nur den Weg ab der Stellung, Statistik, Kommentare und Engine stehen im Gesamtbaum | Nutzerwunsch 30.12. |
| 2026-12-30 | 1.239.0 | RookHub, „In welchen Repertoires?“: Textknopf „Alle durchgehen“ öffnet die Treffer nacheinander in der Leseansicht (5.3) | Jede Linie einzeln öffnen verließ die Partie | Nutzerwunsch 30.12. |
| 2026-12-30 | 1.239.0 | RookHub, Partieseite: „Brett drehen“ in der Brettzeile statt ⇅ in der Zugleiste (5.12) | Überall sonst steht der Knopf über dem Brett | Nutzerwunsch 30.12. |
| 2026-12-26 | 1.215.0 | RookHub, Endspieltrainer: Aufbau von Übersicht und Übung, ein Primärknopf je Ausgang (8.1) | Nach einem Patt ist „noch einmal versuchen“ die Hauptsache, nach dem Matt die nächste Stellung | Issue #30, Claude |
| 2026-12-26 | 1.212.5 | ClubHub: Rahmen von Eingabefeldern in eigener Farbe `--field-line` mit mindestens 3:1, Trennlinien bleiben in `--line` (7, 8.5); Bestenlisten ohne Gastprofile | Feldrahmen mit 1,3–1,4:1 kaum zu sehen; „gast-…“ sagt anderen nichts und belegte einen Platz | vom User entschieden; d14-c-feldrahmen-kontrast, d14-rk-bestenlisten-gastprofil-kennung |
| 2026-12-26 | 1.212.0 | Design-Durchsicht d14: 165 Funde umgesetzt; neue oder genauere Regeln in 3.5, 4.6, 5.1, 5.3, 5.4, 5.6, 5.8, 5.10, 5.12–5.14, 6 und 8.1–8.6, jeweils mit „(d14)“ markiert | Volle Durchsicht aller 1 228 geänderten Aufnahmen; gleiche Dinge sollen überall gleich aussehen und heißen | /ui-design-check d14 |
| 2026-12-26 | 1.236.0 | RookHub, Gesamtbaum und Leseansicht breit: Brett immer ganz im Fenster, Höhe von Kommentar und Engine mit einem Griff verstellbar, drei Aufteilungen zur Wahl, Herkunft der Kommentare in einer Zeile (8.1) | Mit Engine blieb für die Züge kaum Platz, beim Scrollen war das Brett abgeschnitten | Test des Gesamtbaums, #56 |
| 2026-12-26 | 1.236.0 | Engine als gemeinsamer Baustein, neu in der Leseansicht; Partien eines Spielers im Gesamtbaum ebenfalls in der Leseansicht; Ergebnisbalken als gemeinsamer Baustein, Zahl nach Platz statt ab 22 % (5.12, 8.1) | Aus dem Gesamtbaum in eine Linie gesprungen fehlte die Engine; unter 22 % blieb der schwarze Teil auch breit leer | #53 |
| 2026-12-27 | 1.237.0 | RookHub, „Baum“ eines Repertoires öffnet den Gesamtbaum mit nur diesem Repertoire; „Teilen“ dort (8.1) | Zwei Baumansichten mit verschiedenem Umfang; der Gesamtbaum kann Statistik, Engine und Kommentare | Issue #70 |
| 2026-12-26 | 1.236.0 | RookHub, Partiefenster in der Leseansicht, dritter Reiter „Extras“ (8.1) | Varianten der Meisterpartien waren nur Text oder fehlten; dieselbe Ansicht wie bei Repertoire-Linien | #54 |
| 2026-12-26 | 1.236.0 | RookHub, Leseansicht `app-reading-view` für Repertoire-Linie und geteilte Linie: Kommentar zum Zug neben dem Brett, Varianten zum Aufklappen und Durchspielen; am Handy Reiter und immer nur eine Linie (8.1) | Der Kommentar stand weit unter dem Brett, verschachtelte Varianten wurden am Handy immer schmaler | #54 |
| 2026-12-26 | offen | `app-move-nav` auch in Analysebrett, Analyseraum, Kurs-Durchblättern, Partie rekonstruieren und geteilter Rekonstruktion (dort „Brett drehen“ in der Brettzeile), Repertoire- und Abweichungs-Trainer (5.12) | Schritt 2: überall dieselben Symbole und Namen | #53 |
| 2026-12-27 | 1.229.0 | Tippzonen `app-board-tap` auch in geteilter Rekonstruktion, Kurs-Durchblättern, Endspiel-Anleitung und Nachspielbrett der Spielerkarte; ein Test verlangt sie auf jedem Ansichtsbrett mit Zugleiste (5.12) | Blättern per Tipp ging nur auf einzelnen Seiten | Issue #53, Schritt 3 |
| 2026-12-26 | offen | Eine gemeinsame Zugleiste `app-move-nav` und Tippzonen `app-board-tap`, zuerst im Partiefenster und in der geteilten Linie; dort steht „Brett drehen“ in der Brettzeile (5.12) | Rund 19 einzeln gebaute Leisten mit zwei Symbolsätzen; Verbesserungen kamen nicht überall an | #53 |
| 2026-12-26 | 1.214.0 | RookHub, Partiefenster am Handy: Brett und Zugleiste stehen fest, darunter Reiter Kommentar / Züge / Extras; „Brett drehen“ in der Brettzeile statt ⇅ in der Zugleiste; Reiterleiste als gemeinsamer Baustein `app-bottom-tabs` (8.1) | Beim Lesen langer Kommentare verschwand das Brett, der Kommentar zum aktuellen Zug war in der Liste zu suchen | Issue #52 |
| 2026-12-25 | offen | RookHub, Analyseraum: beim privaten Ausprobieren (und gelöst vom Leiter) wirken Löschen, Hochstufen, Hauptlinie nur auf eigene Züge, auf gemeinsamen kommt ein Hinweis (5.12) | „Privat“ gilt für alles, was man im Zugbaum tut | Betreiber |
| 2026-12-26 | offen | RookHub, neue Seite „Pläne“ je Repertoire: Kapitelwahl, Ansichten „Figur anklicken“, „Merkregeln“, „Aufbau“ und „Züge vergleichen“, Regler „Vorschläge“ als erster `mat-slider`, Regelkasten, Belegkarte, bis zu drei angepinnte Bretter, „Meine Merkregeln“, eigene Merkregel, Begründungen zum Ankreuzen, Aufbau-Karten, Zugvergleich (8.1). Brett: Pfeile können eine Zahl tragen, gleiches Start- und Zielfeld zeichnet einen Kreis, ein Anzeige-Brett meldet das angetippte Feld (5.12) | Wann ein Zug gespielt wird, sieht man erst, wenn die Stellungen eines Kapitels nebeneinander stehen | Issue #72 |
| 2026-12-25 | offen | RookHub, Gesamtbaum und „Stellungen üben“ am Handy: Reiter „Linien“ und „Trainieren“ zeigen Laden, Fehler und Index-Aufbau statt einer Auskunft; Meldungen über der Leiste; „Schreiben in“ im Entwurfskasten antippbar; Kopf und Entwurfsleiste brechen um; feste Plätze für die Aktionen beim Üben (8.1) | Nichts behaupten, was noch offen ist; Knöpfe weder verdecken noch unter dem Finger wegschieben | Durchsicht PR #42 |
| 2026-12-26 | offen | RookHub, Gesamtbaum ab 600 px: jeder Schalter dort, wo er wirkt; Kommentare als fester Kasten neben dem Brett, Knöpfe zum Zug in seiner Fußzeile, Quelle der Zahlen im Zahnrad (8.1) | Schalter der Zugliste standen teils unter dem Brett, teils als Text im Kopf; für Kommentare blieb wenig Platz | Nutzerwunsch 25.12., #56 |
| 2026-12-25 | offen | RookHub, Gesamtbaum: Zeichen, Bewertung und Kommentar an eigenen Zügen in einem Fenster, am Entwurf und nachträglich (8.1) | Festhalten, warum man einen Zug gewählt hat; ein Fenster statt Knöpfen im Kasten, dort ist am Handy kein Platz | Issue #39 |
| 2026-12-26 | offen | RookHub, Gesamtbaum: die Zeile heißt „Fehlergefahr“ mit gering/mittel/hoch statt „Schwierigkeit“ mit leicht/mittel/schwer (8.1) | „Leicht“ las sich bei ruhigen, strategischen Stellungen falsch: dort verdirbt man wenig, einen guten Plan zu finden ist trotzdem nicht leicht | Nutzertest 26.12. |
| 2026-12-25 | offen | RookHub, Gesamtbaum: Schwierigkeit der Stellung in der Engine-Ansicht, auf Klick für beide Seiten, je mit Erklärung am „i“ (8.1) | Die Bewertung sagt nicht, ob man die Stellung leicht verdirbt; ohne Erklärung bliebe unklar, was der Wert ist | Issue #46 |
| 2026-12-31 | offen | Eigene Partie (8.1): zwei Spalten statt drei; Kommentarzeile immer unter dem Brett, Reiter „Züge, Auswertung, Nachschlagen“ immer rechts; Zugliste über die volle Höhe, Live-Leiste knapp darüber | Mehr Platz für viele Varianten; die Auswertung drängt sich nicht auf | Nutzerwunsch 31.12. |
| 2026-12-31 | offen | Eigene Partie (8.1): Symbolknöpfe statt Text, Schalter „Bewertungen“ statt „Ohne Engine“, sichtbarer Speicherstand; Tasten `w` und Entf | Eigene Züge werden sofort gespeichert, ein Zug startet nie die Engine | Nutzerwunsch 31.12. |
| 2026-12-31 | offen | Repertoire-, Kurs- und geteilte Linie (8.1): eine Linienansicht im Rahmen der Partieansicht, eigene Züge und Kommentare in Ergänzungen oder „Eigener Analyse“, Kursliste im Reiter „Linien“ | Eine Ansicht statt mehrerer Eigenbauten | Nutzerwunsch 31.12. |
| 2026-12-31 | offen | Analyseraum (5.12): Rahmen der Partieseite mit den Reitern „Züge, Raum“, Anmerkungen unter dem Brett, „Meine Räume“ als Symbol | Eine Ansicht statt mehrerer Eigenbauten | Nutzerwunsch 31.12. |
| 2026-12-31 | offen | Analysebrett (5.12, 8.1): Rahmen der Partieseite mit Reitern „Züge, Stellung, Nachschlagen“, zweitem Brett und eigener Ansicht; Knopf „Ohne Engine“ wird zum Schalter „Bewertungen“, drei Spalten ab 2400 px entfallen | Eine Ansicht statt mehrerer Eigenbauten | Nutzerwunsch 31.12. |
| 2027-01-01 | offen | Eigene Partie (8.1): Bewertungen beim ersten Mal an, danach wie zuletzt an diesem Gerät | Vorher immer zuerst aus | Entscheidung des Testers 01.01. |
| 2026-12-31 | offen | Alle Partien (5.4, 8.1): geteilte, Vereins-, Meister- und Lichess-Partien in derselben Ansicht wie die eigene; „Ohne Engine“ samt Rückfrage entfällt, „Fehler nachspielen“ im Reiter „Auswertung“ | Eine Ansicht statt mehrerer Eigenbauten | Nutzerwunsch 31.12. |
| 2026-12-31 | offen | Analyseraum (5.12): Raumleiste, Regeln beim Eröffnen und im Raum, neue Züge mit Punkt, Auswahl beim Beenden | Regeln statt verstreuter Schalter | Wunsch User |
| 2027-01-01 | offen | Präsentation: eigener Schalter „Engine-Linien“; „Präsentation beenden“ und „Raum beenden“ statt zweimal „Beenden“ | Das Publikum soll die ganze Engine sehen können; gleichnamige Knöpfe wurden verwechselt | Wunsch User |
| 2026-12-31 | offen | Präsentation (5.12): Leiste über allen Seiten, schwarze Seite `/present` fürs Publikum, Aufgaben ohne Lösung bis „Lösung zeigen“ | Vortrag am Beamer, auch vom Handy gesteuert | Wunsch User |
| 2026-12-31 | offen | Eigene Partie (8.1): zweites Brett (Variante oder festgehaltene Stellung), Brettgröße ziehbar, „Ansicht anpassen“ je Bereich und Gerät am Konto; Schalter in der Knopfreihe unter dem Brett, Kommentarzeile einzeilig, Zug über dem Brett | Variante und Partie gleichzeitig sehen, ohne dass die Vorgabe mehr Knöpfe zeigt | Nutzerwunsch 31.12. |
| 2026-12-31 | offen | Partieseite: Varianten, Kommentare und Symbole der eigenen Analyse in der Zugliste, „In Analyse öffnen“ als Fußzeile der Zugliste (Menüs, Partiekopf) | Hochgeladene Varianten waren gespeichert, aber nicht zu sehen; der Weg ins Analysebrett stand nur im ⋮ | Nutzerwunsch |
| 2026-12-25 | offen | RookHub, Gesamtbaum: Engine-Ansicht zuschaltbar, Leiste der Partieseite über der Zugliste; Züge der Linie laufen im Baum (8.1) | Eine Stellung prüfen, ohne die Übersicht über die Repertoires zu verlieren | Issue #40 |
| 2026-12-23 | offen | Einstellung „Zugschreibweise“ (wie die Sprache, Figurensymbole, Englisch) in „Brett & Figuren“ und im Profil; Vorleser hören bei Figurensymbolen Buchstaben (`appSpokenMoves`); im Fließtext kommt die Anzeige aus dem erkannten Zug (5.14) | Figurensymbole bzw. englische Kürzel sind vielen vertrauter als die der Oberflächensprache | Issue #11 |
| 2026-12-25 | offen | RookHub, Repertoire: Tooltip der Farbmarke nennt die Herkunft; Snackbar, wenn die Farbe ein Schreibziel wegnimmt oder eine Kapitelfarbe nicht gespeichert wurde (8.1). LeagueHub, „Interessante Stellung“: Blättern stellt das Brett zurück (5.12) | „Automatisch erkannt“ stimmte nicht immer; nichts still ändern oder verlieren | Prüfung PR #26/#41 |
| 2026-12-23 | offen | Nächste Aufgabe oder Linie beginnt überall ungedreht, auch bei gleicher Farbe: Fehler nachspielen, Trainerstunden, Repertoire- und Abweichungs-Trainer, „Stellungen üben“ im Gesamtbaum, Aufgabenblatt, Durchblättern (5.12) | Bisher nur an den Puzzle-Seiten, sonst nur beim Farbwechsel | Rückmeldung zu PR #22 |
| 2026-12-25 | offen | RookHub, Video-Archiv: Videos aus geteilten Kursen stehen in denselben Listen, erkennbar an „Geteilt“ bzw. Symbol `group`, ohne Löschen und Herunterladen (8.1) | Wer einen Kurs geteilt bekommt, soll auch dessen Videos sehen | Betreiber |
| 2026-12-27 | 1.222.0 | RookHub, Gesamtbaum: Hinweis unter der Spielerzeile und am Ende der Partienliste, wenn ältere Partien fehlen (8.1) | Eine gekürzte Zählung darf nicht vollständig wirken | Prüfung PR #59 |
| 2026-12-25 | offen | RookHub, Gesamtbaum: Zeichen aus den Repertoires (!, ?!, ±) am Zug; bei verschiedenen Urteilen keins, sondern „Verschieden beurteilt“ zum Aufklappen (8.1) | Sehen, was der Kurs empfiehlt oder für einen Fehler hält, ohne ein falsches Einvernehmen zu zeigen | Issue #39 |
| 2026-12-27 | offen | RookHub, Gesamtbaum: Zeichen aus den Repertoires erscheinen zugleich mit der Zugliste, auch in der Grundstellung (8.1) | Nachträglich aufspringende Zeichen lenken ab, und beim ersten Zug fehlten sie | Rückmeldung aus der Nutzung |
| 2026-12-24 | offen | RookHub, Gesamtbaum: Kommentare zur Stellung als aufklappbare Zeile, am Handy im Reiter „Linien“ (8.1) | Lesen, was die eigenen Repertoires zu einer Stellung sagen, ohne jede Linie zu öffnen | Nutzerwunsch 2026-12-24 |
| 2026-12-25 | offen | RookHub, Gesamtbaum: Kommentare, die um die Züge herum geschrieben sind, zeigen den Zug davor und danach halbfett (8.1) | Das Satzstück allein war nicht zu verstehen | Nutzerbefund 2026-12-25 |
| 2026-12-25 | offen | RookHub, Gesamtbaum: eine Kommentar-Fundstelle nennt ihre Linie und öffnet sie (8.1) | Ein Kapitel hat viele Linien, der Text war dort nicht zu finden | Nutzerbefund 2026-12-25 |
| 2026-12-24 | offen | RookHub, Gesamtbaum: Partien des gewählten Spielers zur Stellung; die Liste ersetzt die Zugliste, eine Partie die ganze Seite (8.1) | Von der Zahl zur Partie, ohne die Stellung zu verlieren | Nutzerwunsch 2026-12-24 |
| 2026-12-24 | offen | RookHub, Gesamtbaum: Umschalter „Gegner / Vorbild“ für den gewählten Spieler, breit in der Spielerzeile, am Handy in den Optionen; dort über der Zugliste nur eine Statuszeile (8.1) | Sehen, was ein Vorbild in den eigenen Stellungen spielt; am Handy ist über der Liste kein Platz für zwei Schalter | Nutzerwunsch 24.12. |
| 2026-12-24 | offen | RookHub, Gesamtbaum: Statistik von einem Spieler mit Filterzeile über der Zugliste (8.1) | Bei der Vorbereitung sehen, was der Gegner an jeder Stellung spielt | Nutzerwunsch 23.12. |
| 2026-12-25 | offen | RookHub, Gesamtbaum: Engine-Bewertung je Zug als Feld hinter dem Zug, Schalter „Bewertung“ (8.1) | Am Zug sehen, ob die Stellung danach eher gut oder schlecht ist | Nutzerwunsch 25.12. |
| 2026-12-24 | offen | RookHub, Gesamtbaum: Zugzeile in zwei Zeilen mit Trend, Schalter „Trend“ (8.1) | Man sieht, ob ein Zug zuletzt häufiger oder seltener gespielt wird; in einer Zeile war am Handy kein Platz | Nutzerwunsch 24.12. |
| 2026-12-24 | offen | RookHub, Gesamtbaum: Zahl der Partien unter dem Anteil jedes Zugs, bei einem Spieler mit dem Jahr der letzten (8.1) | Prozent allein sagt nicht, ob ein Zug fünfmal oder fünfhundertmal gespielt wurde und ob noch aktuell | Nutzerwunsch 24.12. |
| 2026-12-23 | offen | RookHub, Gesamtbaum und „Stellungen üben“ unter 600 px: fester Rahmen mit Brett als festem Bereich, vier Reiter unten, bei offenem Entwurf „Zurück/Verwerfen/Speichern“, beim Üben die Aktionen in der Leiste (4.6 Ausnahme, 8.1) | Brett und Aktionen bleiben am Handy stehen, nur die Liste bewegt sich | Nutzerwunsch 23.12. |
| 2026-12-23 | offen | RookHub, Gesamtbaum: gespeichert, aber das Nachfragen ist zu Ende → eigener Text mit „Neu laden“; „Verwerfen“ beim Speichern gesperrt; eigener Hinweis für Züge über eine andere Zugfolge (8.1) | Keine Aktualisierung behaupten, die nicht läuft; den richtigen Grund nennen | Issue #6 |
| 2026-12-23 | offen | RookHub, Gesamtbaum: nach dem Speichern zeigt der Entwurfskasten bis zum neuen Baum „Gespeichert, der Baum wird aktualisiert …“ ohne Knöpfe; die Nachfrage beim Verlassen gilt für beide Farben (8.1) | Gespeichertes sah wie ungespeichert aus | Issue #6 |
| 2026-12-23 | offen | RookHub, Gesamtbaum: Kurszüge neben einem eigenen Zug stehen leiser darunter mit „Auch spielen“, ohne Brettpfeil; eigener Hinweis in „Stellungen üben“ (8.1) | Der eigene Zug gilt, die Alternative bleibt sichtbar und lässt sich übernehmen | Issue #6 |
| 2026-12-23 | offen | RookHub, Gesamtbaum: Rahmenknopf „Aus meinem Repertoire entfernen“ unter dem Brett mit Rückfrage und „Rückgängig“; Nachfrage beim Verlassen mit Entwurf (8.1) | Eigene Züge wieder loswerden, ohne sie oder einen Entwurf versehentlich zu verlieren | Issue #6 |
| 2026-12-23 | offen | RookHub, Repertoires: „Eigene Änderungen sperren“ als Ankreuzpunkt im ⋮-Menü und Schalter im Bearbeiten-Dialog, Schloss an der Karte, gesperrte Dateiverwaltung mit Erklärung (8.1) | Der Zustand soll an der Karte sichtbar und jede gesperrte Bedienung begründet sein | Issue #6 |
| 2026-12-23 | offen | RookHub, Gesamtbaum: Knopf „Schreiben in“ mit Auswahlfenster; unbekannte Züge als Entwurf mit Kasten unter dem Brett (8.1) | Eigene Züge direkt im Baum ins gewählte Repertoire schreiben | Issue #6 |
| 2026-12-24 | offen | „Ganze Kachel klickbar“ (5.2) auch für die Teile einer Rekonstruktion, den Kopf eines Analyseauftrags und die Tabellenzeile im Endlos-Verlauf: Hauptziel ist ein echter Knopf bzw. Link (Nummer, Titel, Datum) | Klickflächen ohne Tastaturziel; am Auftragskopf reagierte nur Enter, und er war ein Knopf mit Knöpfen darin | Codereview (K14) |
| 2026-12-24 | offen | Menüeintrag „ClubHub“ (Community, nach „LeagueHub“) mit `open_in_new`, nur für Leitung und Trainer; keine Dashboard-Kachel (8.1) | Wer ClubHub nutzt, musste die Adresse kennen | TODO K10 |
| 2026-12-23 | 1.200.0 | „Brett drehen“ auch an Karteikarten (Lernansicht), Diagrammen und kleinen Brettern der Partie-Zusammenfassung sowie im LeagueHub-Saisonbericht (Schlüsselmomente, Aufgaben) (5.12, 8.1) | Der Knopf fehlte an einigen Brettern | Nutzerwunsch 23.12. |
| 2026-12-23 | offen | RookHub, Gesamtbaum: statt „Linien wiederholen“ der Primärknopf „Ab hier trainieren“ mit Menü beider Arten (zuletzt benutzte zuerst); neue Seite „Stellungen üben“ (8.1) | Ab einer Stellung auch quer durch alle gewählten Repertoires üben, ohne Lernstand | Issue #6 |
| 2026-12-23 | offen | Gesamtbaum: Primärknopf „Linien wiederholen“ unter dem Zugbaum, bei mehreren Repertoires Auswahlfenster mit „bis zu N Linien“ (8.1) | Aus dem Baum direkt die Linien dieser Stellung trainieren; die Zahl ist nur eine Obergrenze | Issue #6 |
| 2026-12-23 | offen | RookHub, Repertoire-Trainer „Linien wiederholen“: Filterzeile mit ✕ und „nur fällige“, am Ende „Weiter mit …“ bzw. „Zurück zum Gesamtbaum“ (8.1) | Ab einer Stellung des Gesamtbaums gezielt trainieren | Issue #6 |
| 2026-12-23 | offen | Repertoire-Dialog: Farbe Automatisch/Weiß/Schwarz; Kapitelmenü mit „Automatisch“ (8.1) | Kapitel mit falsch geratener Farbe auf einmal richtigstellen | Nutzerwunsch 23.12. |
| 2026-12-25 | 1.214.0 | Gesamtbaum: Schalter unter dem Brett als eine Zeile Symbolknöpfe statt Rahmenknöpfen mit Text (8.1) | Mit jedem Schalter wuchs die Leiste um eine Zeile | Nutzerwunsch 25.12. |
| 2026-12-23 | 1.214.0 | Gesamtbaum: Balken Weiß/Remis/Schwarz neben dem Zug, abschaltbar (8.1) | Sehen, wie ein Zug abschneidet, ohne ins Analysebrett zu wechseln | Nutzerwunsch 23.12. |
| 2026-12-22 | offen | Gesamtbaum: Umschaltknopf „Datenbankzüge“ und ⚙ für die Zugstatistik (8.1) | Lücken direkt im Baum sehen, Elo und Tempo ohne Umweg über den Lochfinder wählen | Nutzerwunsch 22.12. |
| 2026-12-22 | offen | RookHub, neue Seite „Gesamtbaum“ `/repertoires/tree`: ein Zugbaum über alle gewählten Repertoires einer Farbe, Herkunft als leise Zeile unter dem Zug, Auswahl im Fenster statt in einer Seitenleiste; Knopf in der Repertoire-Übersicht links von „Neues Repertoire“, Eintrag im ☰-Menü unter „Repertoires“, zweiter Knopf der Startseiten-Kachel „Repertoires“; Umschalter „Linien / Beliebtheit“ (Reihenfolge der Züge) in der Kopfzeile neben Weiß/Schwarz und wie dieser ohne sichtbare Beschriftung, „Sortieren nach“ nur als Tooltip und `aria-label` (8.1) | Zugumstellungen zwischen Repertoires waren nirgends zu sehen; der Baum braucht den Platz neben dem Brett selbst | Issue #6 |
| 2026-12-21 | 1.192.0 | „Seite nicht gefunden“ auch auf Turnierseite und KidHub (5.10, 8.3); Hilfetexte ab 280 Zeichen im Dialog statt im Tooltip (5.11); letzte Klammerformen durch Einzahl/Mehrzahl ersetzt (5.13) | Kaputte Links führten still auf die Startseite; langen Tooltips sah man das Scrollen nicht an | Auftrag User 21.12. (TODO U1) |
| 2026-12-20 | 1.187.0 | RookHub „Meine Videos“ + Kurs-Panel: Abspielstand — Hinweiszeile „Weiter ab …“ mit „Von vorne“ unter dem Video, „✓ Gesehen“ + „Als ungesehen markieren“; in Listen Häkchen (`check_circle`, `--rh-success`) für gesehene und 4-px-Balken mit Umriss für angefangene Videos (8.1) | Videos dort weiterschauen, wo man aufgehört hat, und auf einen Blick sehen, was schon gesehen ist | User-Wunsch 20.12. |
| 2026-12-20 | 1.181.0 | RookHub: öffentliche RepCheck-Abschiedsseite `/repcheck/bye` (eine Karte ≤ 560 px, Gründe als Radio, Freitext mit Zähler, leeres Absenden mit Hinweis statt Sperre, Fehler als Zeile, Dank an derselben Stelle) und Admin-Reiter „RepCheck-Trichter“ (Filterleiste lädt sofort, Trichter als Balkenraster mit Prozent von „verbunden“, Nutzertabelle im Scrollkasten mit klebender erster Spalte, Gründe als Pillen) (8.1) | Nutzungstrichter der Erweiterung sichtbar machen; nach der Deinstallation kurz und anonym nach dem Grund fragen | Auftrag 20.12. (RepCheck-Trichter) |
| 2026-12-20 | 1.180.0 | RookHub „Meine Videos“ (Video-Archiv): Player mit Seitenspalte ab 760 px (Marken + zugeklapptes Transkript), Liste Quelle → Kurs → Kapitel als `rh-tile`; Kurs-/Repertoire-Panel nur mit Videos und still bei Fehlern; Menüeintrag nur bei vorhandenen Videos (8.1) | Privates Archiv einzelner Nutzer — wer keine Videos hat, soll davon nichts sehen | Auftrag 20.12. (Video-Archiv) |
| 2026-12-20 | 1.176.0 | RookHub Buch-/Kurs-Löser, Quiz-Linien (Chessly): statt der Status-Karte eine Quiz-Karte (umrandet wie die Info-Karte, Kopf mit `quiz`-Symbol), Frage mit Zeilenumbrüchen, Antworten als volle Breite `mat-stroked-button` untereinander (gemischt), nach der Antwort richtige mit Häkchen in `--rh-success`, gewählte falsche mit ✗ in `--rh-error`, Erklärung darunter, „Nächstes Puzzle“ als Primärknopf; Felderfrage: Felder direkt auf dem Brett antippen (Rahmen + Tönung `--rh-info`), „Prüfen“ + „Leeren“; Lösung grün, falsch gewählte rot eingekreist; Brett nur lesend, Kommentarblock ausgeblendet (Frage steht in der Karte) | Chessly fragt so; Auswahl ist schneller als ein Zug, und die Erklärung gehört zur gewählten Antwort | Auftrag 20.12. (Kurs 721) |
| 2026-12-20 | 1.175.0 | RookHub, „Als Baum herunterladen“ (Repertoire-Liste, Kursliste, Kursdetail): vor dem Laden ein Auswahlfenster wie „Partie analysieren“ (zwei Options-Karten „Ganzer Kurs/Ganzes Repertoire als ein Baum“ · „Je Kapitel ein Baum“, Abbrechen lädt nichts), `shared/tree-scope-dialog`; Datei der Kapitel-Fassung `…_chapters_tree.pgn` | Beide Faltungen sind sinnvoll, die Wahl hängt am Zweck; ein dritter Menüeintrag hätte das Menü verlängert | User-Wunsch 20.12. |
| 2026-12-20 | 1.174.0 | RookHub, Repertoire → Dateien bearbeiten: unter der Ablage ein `mat-slide-toggle` „Varianten in einzelne Linien aufteilen“ (Standard aus, nicht gemerkt) mit Hinweiszeile 0,85 rem / 70 %; Ablage + Schalter bilden zusammen die linke Spalte des Zweispalters | Option gehört zur Aktion „Hochladen“, sichtbar bevor man ablegt; ein Dialog nach dem Ablegen hielte Drag & Drop auf | User-Wunsch 20.12. |
| 2026-12-19 | 1.172.0 | RookHub, Repertoire-Liste, Kursliste, Kursdetail (⋮-Menü): statt „PGN herunterladen“ zwei Einträge nebeneinander im Menü, „Als Linien herunterladen“ (`download`) und „Als Baum herunterladen“ (`account_tree`), Dateiname der Baumfassung `…_tree.pgn` | Beide Fassungen sichtbar statt Untermenü; gleiche Wahl wie im RepCheck-Popup | User-Wunsch 19.12. |
| 2026-12-14 | 1.156.0 · Analysebrett | „Stellung aus Bild“: Die App schlägt das Gitter selbst vor, gelesen wird weiter nur auf Knopfdruck; unsicher → antippen wie bisher mit Hinweis (5.12) | Vier Ecken antippen war der mühsamste Schritt; ein falsches Gitter wäre schlimmer als keines | Wunsch User 14.12. |
| 2026-12-14 | 1.155.0 · Turnierseite (d13) | Live-Bretter „Alle Begegnungen“ am Handy und in niedrigen Fenstern je Begegnung aufklappbar, nur die erste offen; Kartenpins im E-Ink-Modus als Muster, Legende dort offen unter der Karte (3.6, 8.2) | Seite über 20 Bildschirme lang; Farben am Boox nicht unterscheidbar | Entscheidung Patrik 14.12. (d13-t-live-runde-seite-zu-lang, d13-t-kartenpins-eink-nur-farbe) |
| 2026-12-14 | 1.155.0 · Konto, Analyse, Korrektur (d13) | Überall „Konto anlegen“/„Create account“ und „Log in“ (6); „Engine ausschalten“ in „Deine Linien mit Engine“ entfällt, zurück über „Ohne Engine“ (5.12); „Uhr nach dem Zug“ schmal hinter „Uhr …“, leeres Kommentarfeld einzeilig (5.12) | Zwei Namen für dasselbe, zwei Knöpfe für dasselbe, Brett begann am Handy unter 40 % | Entscheidung Patrik 14.12. (d13-rk-konto-anlegen-registrieren-zwei-namen, d13-rk-analyse-engine-aus-doppelt, d13-l-korrigieren-uhrfeld-vorlauf-handy) |
| 2026-12-14 | 1.154.0 · RookHub Admin (d13) | Tabellen Bücher, Engines und Diagramm-Meldungen mit `rh-scroll-hint-x` und klebender, deckender erster Spalte (4.4); „Falsche Stellungen“ als Brett mit Zugrecht und Kopierknopf statt FEN (5.12); Tagespuzzle mit Buchtitel (2.7); Einleitungen ein Satz, Rest hinter dem ? (4.6); gesperrtes „Anlegen“ nennt den Grund (5.4); CI-Zeile beginnt mit Zweig, Startzeit, Dauer (5.3) | Nicht zu sehen, dass rechts Spalten fehlen; Rohdaten sagen nicht, was falsch ist; fünf Zeilen vor der Hauptsache | UI-Sweep d13: d13-rk-admin-* |
| 2026-12-14 | 1.154.0 · RookHub Analyse, Trainerstunden, Repertoire-Trainer (d13) | Bretter unter 200 px ohne Koordinaten, gedreht mit „am Zug“ darunter (5.12); Partietitel zweizeilig statt „…“; PGN-Knöpfe in einer Zeile; ungültiger Raumlink über `app-share-unavailable` (5.10); Trainerstunden: Symbolknöpfe in der Titelzeile, lange Notizbuch-Listen gekürzt mit „Alle n zeigen“ (8.1); Repertoire-Trainer im Vollbild quer immer zweispaltig (4.5) | Koordinaten lagen unter den Figuren; erste Stunde am Handy erst bei 57 %; Notizbuch 15 Bildschirme lang; Spalte rutschte bei 1280 × 960 unter das Brett | UI-Sweep d13: d13-rk-minibrett-koordinaten, -analyse-*, -trainerstunden-liste-vorlauf, -notizbuch-zu-lang, -raum-*; Nutzerauftrag 14.12. |
| 2026-12-14 | 1.154.0 · RookHub Partien, Meisterpartien, Aufgabenblätter (d13) | Meisterpartien: Filter auf jeder Breite zu, mit Chips; Suche, Filter, Sortierung in einer Zeile, bündiges Raster; Zahlen über 999 mit Tausendertrenner (5.13). Gespeicherte Partien: EINE Leiste, am Handy Suche + „Filter ▾“, darunter Häkchen + Chips; Erklärsatz im ⓘ. Aufgabenblatt: „Blatt-Einstellungen ▾“ mit Kurzfassung. Teilen-Seite und Zusammenfassung: Fehlerzustand mit Wegen weiter (5.10) | Vorlauf 43–58 % vor dem ersten Treffer; Sackgassen | UI-Sweep d13: d13-rk-meisterpartien-*, -gespeicherte-partien-vorlauf, -ws-*, -share-image-*, -zusammenfassung-sperrkarte-eigene-form |
| 2026-12-14 | 1.154.0 · RookHub Löser, Dialoge, E-Ink (d13) | Grund eines gesperrten Knopfs ab drei Knöpfen in eigener Zeile (5.6); „Optional“ als Hinweis statt im Label; Weiterscroll-Schatten am Buchkommentar (5.12) und Endlos-Verlauf, dort ohne klebende Spalte (4.4); E-Ink: aktuelle Figur schwarz gestrichelt, vorgemerkter Zug gepunktet (3.6); Punktepartie: „Auch auf Lichess suchen“ im niedrigen Fenster erst mit Suchtext (4.6) | Grund in 13-px-Spalte, abgeschnittener Text ohne Hinweis, blaue Auflagen in Graustufen kaum sichtbar, Vorlauf 44 % am Boox | UI-Sweep d13: d13-rk-woodpecker-*, -endless-*, -kurs-verknuepfen-*, -stellung-korrigieren-*, -buchkommentar-*, -eink-brett-auflagen-blau, -vorlauf-boox-uebersichten |
| 2026-12-14 | 1.154.0 · Turnierseite (d13) | Live-Bretter: Geräte-Schalter hinter „Einstellungen“ (ab 1840 px offen), am Handy und in niedrigen Fenstern zwei Werkzeugzeilen, „Übertragungen (n)“ zugeklappt, Herkunft in eigener Zeile unter dem Kartenkopf, Ergebnis überall „½–½“/„1–0“ (8.2); ungültiger Live-Link über `app-share-unavailable`, Lichess-Drossel als Ladefehler; Dialoge mit Weiterscroll-Schatten und kurzen Feldnamen | Vorlauf 62–89 %, Herkunft unlesbar, toter Link ließ sich weiterteilen | UI-Sweep d13: d13-t-* |
| 2026-12-14 | 1.154.0 · LeagueHub (d13) | Saisonbericht am Handy mit einzeiligem Kopf und zugeklappter Auswahl; Teilen-Seite mit dem Stand am Ende; geteilte Partie mit Brett nach Fensterhöhe; Import-Übersicht bis 1440 px mit breiter Ligapaarungs-Auswahl; Grund im „+“-Fenster in der Knopfleiste; aktiver Reiter nie unter der Maske (8.4) | Kopf 67 % der Höhe, Brett auf jeder Breite 320 px, Grund außer Sicht | UI-Sweep d13: d13-l-* |
| 2026-12-14 | 1.154.0 · RookHub Start, Konto, Ziele, Übersichten (d13) | Funktionsseiten enden für Angemeldete mit EINEM Knopf zur Funktion (8.1); Übersichten: gemeinsamer Abschnittskopf mit ⓘ, Unterzeile, Hauptaktion und Symbolmaß der Karte, gleicher Seitenrand (8.1); Trainerstunden so breit wie die übrigen Seiten, ab 2 400 px Breitbild (4.1); `/visitors`-Filter am Handy zugeklappt (8.1); Ziele-Tracker in E-Ink-Stufen (3.6); Aktualisieren-Banner im niedrigen Fenster mit Symbolknopf (4.6) | Konto-Aufforderung trotz Anmeldung, Kurse/Repertoires sprangen beim Wechsel, Vorlauf über 40 %, Gelb-/Blautöne im E-Ink-Modus | UI-Sweep d13 (20261213_2337_design-voll, 20261214_0200_design-boox): d13-rk-feature-cta-angemeldet, d13-rk-uebersichten-*, d13-rk-kurskarte-*, d13-rk-repertoire-karte-*, d13-rk-trainerstunden-seite-32px-schmaler, d13-rk-visitors-filter-handy-zuklappen, d13-rk-eink-ziele-tracker-farbe, d13-rk-vorlauf-boox-uebersichten, d13-rk-freunde-duelle-vorlauf |
| 2026-12-13 | 1.153.2 · Puzzle, Endlos, Repertoire-Trainer im App-Vollbild | Hochkant ab 900 px einspaltig mit Brett über die volle Breite; Status und Statistik bzw. Verlauf und Aufgabe darunter nebeneinander (4.5) | Boox 960 × 1280: Brett 598–640 px, untere Hälfte leer | Nutzerauftrag 13.12. |
| 2026-12-13 | 1.153.1 · alle Oberflächen | Abgeschwächte Schrift mischt aus `--rh-ink` statt `currentColor` (470 Stellen, Aussehen unverändert) | Chrome/WebView 111–118 zeigte diese Schrift gar nicht | Nutzerauftrag 13.12. |
| 2026-12-13 | 1.153.0 · RookHub | Auswahlseite nach „Teilen → RookHub“: „Stellung analysieren“ / „Partieformular einlesen“ als zwei gleichrangige Karten (5.12) | Geteilte Bilder sind seit 1.152.0 nicht mehr immer Formulare | Wunsch User 13.12. |
| 2026-12-13 | 1.152.0 · Analysebrett | „Stellung aus Bild“: Dialog Foto → Ecken (Lupe, Gitter, „Drehen“) → Prüfen (Foto und Stellung nebeneinander, beide zoombar, fragliche Felder gestrichelt) (5.12) | Stellung eines echten Bretts ohne Aufbauen von Hand übernehmen | Wunsch User 13.12. |
| 2026-12-13 | 1.151.0 · Admin „Diagramm-Meldungen“ + E-Book-Leser | Liste „Korrigierte Stellungen“ mit Vorher/Nachher-Brettern, „Geprüft“ und „Zurücksetzen“ (5.4); „Stellung korrigieren“ im ⋮ für jeden Angemeldeten | Jeder darf korrigieren, die Verwaltung prüft nach | Wunsch User 13.12. |
| 2026-12-13 | 1.150.4 · Kurse im App-Vollbild | Hochkant ab 900 px einspaltig mit Brett über die volle Breite; Durchblättern quer: Brett über die Höhe, Züge/Kommentar/Liste rechts (4.5) | Boox 960 × 1280: Brett 566–640 px neben den Infos, untere Hälfte leer | Nutzermeldung 13.12. |
| 2026-12-13 | 1.150.2 · Buch-/Kurs-/Woodpecker-Löser | Einspaltig „Nächstes Puzzle“ auch nach „nicht gelöst“/„Aufgeben“ hinter dem Kommentar (5.12) | Gleiche Stelle bei jedem Ergebnis | Wunsch User 13.12. |
| 2026-12-13 | 1.150.1 · Buch-/Kurs-/Woodpecker-Löser | Einspaltig nach dem Lösen „Nächstes Puzzle“ hinter dem Kommentar statt in der Status-Karte (5.12) | Am E-Reader hochkant lag der Knopf unter der Falz | Wunsch User 13.12. |
| 2026-12-12 | 1.150.0 · Zusammenfassung + Profil | Sprachzeile unter dem Kopf der Zusammenfassung (Hinweis + umrandeter Knopf „Auf <Sprache> anfordern“, Stand mit Uhr) und Profilabschnitt „Sprache der Partie-Zusammenfassung“ (Auswahl, „Wie Oberflächensprache“ zuerst) (8.1) | Zusammenfassungen gab es nur auf Deutsch | Wunsch User 12.12. |
| 2026-12-12 | 1.146.0 · Formular-Werkbank | Segmentschalter „Foto 1 / Foto 2“ auch über dem Ausschnitt im Prüfteil (gemeinsame Wahl mit dem großen Foto, bleibt beim Blättern, Taste F); übertragene Markierung gestrichelt + Hinweis, ohne Kasten ungefähre Gegend ohne Markierung (5.12) | Zwei Formulare derselben Partie ließen sich nur im großen Foto wechseln, nicht im vergrößerten Ausschnitt | Wunsch User 12.12. (Formular 153) |
| 2026-12-11 | 1.144.0 · Aufgabenblatt | Mitbearbeiter: Knopf „Mitbearbeiter (n)“ in der Meta-Zeile, Teilen-Dialog mit Nutzersuche, Besitzer-Zeile + „Blatt verlassen“ für Mitbearbeiter, Abschnitt „Mit mir geteilt“ (5.12) | Trainer bauen Blätter gemeinsam | Wunsch User 11.12. |
| 2026-12-11 | 1.143.0 · Aufgabenblatt | Schalter „Alle Stellungen: Weiß am Zug“ unter dem Brett-Thema (Hilfe hinter ?); Farbspiegel in Ansicht, Druck und Löseseite, Löseseite ohne eigenen Schalter (5.12) | Schüler lösen lieber immer aus Weiß-Sicht; reiner Farbtausch ließe die Bauern rückwärts laufen | Wunsch User 11.12. |
| 2026-12-11 | 1.142.0 · „In welchen Büchern?“ | Diagramm- und Partie-Treffer je Buch zusammengeführt: eine Summen-Pille, Zeile „n Diagramme · m Partien“, die ersten fünf Partien mit Spielern/Jahr/Seite, ohne Seite Link aufs Buch mit Tooltip (5.3) | Bücher mit Partien durch die Stellung, aber ohne Diagramm dazu (Danish Dynamite) fehlten | Auftrag User 11.12. |
| 2026-12-11 | 1.139.0 · Analysebrett | Stellungssuche als schließbare Reiter „Repertoires / Partien / Bücher“, Quellen als Pillen, Grundstellung erklärt statt gelistet (5.3) | Partien und Buchdiagramme zur Stellung direkt neben den Repertoires | Wunsch User 11.12. |
| 2026-12-11 | 1.138.3 · „In welchen Repertoires?“ | Große Trefferlisten: Gruppen ab vier zugeklappt, je Gruppe 20 Einträge + „Weitere … zeigen (x von N)“, Kopf „In allen N Repertoires“ bzw. „N von M“ (5.3) | Grundstellung: 63 089 Linien in 189 Repertoires, Tab hing 16 s | Fehlermeldung User 11.12. |
| 2026-12-11 | 1.138.0 · Partieseite / Analyse-Aufträge | „Fehleranalyse läuft — x von y Fehlern fertig“ als leise Fortschrittszeile im Kopf des Rückblicks wie „Vertiefung läuft“, an der eigenen Partie mit Textlink „Aufträge ansehen“; `/analysis/jobs?analysis=` ersetzt den Haken durch die Zeile „Nur die Aufträge einer Partie-Analyse.“ + Textknopf „Alle Aufträge“, eigener Leersatz | Man sah nicht, dass die Zugvergleiche der Fehler noch rechnen | Wunsch User 11.12. |
| 2026-12-11 | 1.137.0 · Explorer-Partieseite / Punktepartie | „Zug raten“/„Zum Raten anfordern“ im Kopf der Partieseite (eine Aktion je Stand), Lichess-Partien in RookHub mit kleinem Lichess-Link; Schalter „Auch auf Lichess suchen“ (Vorgabe aus) mit ehrlichem Hinweis (8.1) | Meisterpartie ließ sich nicht raten; Explorer-Links führten aus RookHub hinaus | Wunsch User 11.12. |
| 2026-12-11 | 1.136.0 · Analysebrett / Punktepartie | „Zug raten“ im Kopf des Eröffnungs-Explorers (Knopf + leise Zahlen, Leersatz statt gesperrtem Knopf); FEN-Zeile im Stellungsfilter mit Fehlersatz unter dem Feld (8.1) | Von einer Stellung direkt zu Partien zum Raten; FEN einfügen | Wunsch User 11.12. |
| 2026-12-11 | 1.135.0 · Aufgabenblatt `/w/…` | Löseseite: Umschalter „Farbig“ (Standard, eigene Brett-Einstellung) / „Schwarz-weiß“ bzw. „Wie gedruckt“ je Gerät; „Stellung zurücksetzen“ immer, sobald gezogen; „Tipp“ wie in den Puzzle-Lösern, beim Rechenbrett gesperrt mit Grund (5.12) | Schwarzweiß-Druckbrett am Bildschirm schwer lesbar; Aufgabe neu probieren ohne das Blatt neu zu laden; Hilfe ohne gleich die Lösung zu sehen | Wunsch User 11.12. |
| 2026-12-08 | 1.129.0 · Löse-Uhr | „Uhr auf 0 setzen“ (`autorenew`) neben jeder hochzählenden Löse-Uhr; nicht bei Zeitlimit und Zeitvergleich mit anderen (Abschnitt Lösezeit) | Zeit verwerfen, in der man nicht da war | Wunsch User 08.12. |
| 2026-12-08 | 1.128.0 · Woodpecker | Bereich für Einladungen, Herausforderungen und Sammlungen unter den Trainings; Anlegen-Dialog mit Name und „Nur Sammlung speichern“ | Sammlungen teilen und Freunde herausfordern | Wunsch User 08.12. |
| 2026-12-08 | 1.127.0 · Woodpecker | Recaps: „Recap starten“/„R3 fortsetzen“ am fertigen Training (auch im Archiv), „R3“ im Löser-Kopf, Tabelle im Statistik-Fenster | Fertige Trainings wiederholen, ohne Zyklen zu verändern | Wunsch User 08.12. |
| 2026-12-08 | 1.126.0 · Woodpecker | „Fester Satz“: Art als Optionsgruppe, Kurse mit aufklappbaren Kapiteln, Summe in der Knopfleiste, Zyklus 1 ohne Frist, „Zyklus beenden“ auf Karte und im Löser (8.x Woodpecker) | Satz vorab wählen, ohne Vier-Wochen-Frist | Wunsch User 08.12. |
| 2026-12-08 | 1.131.2 · Dialoge bei UI-Größe 150–200 % | Unter 320 px scrollt der Dialog als Ganzes; E-Book-Brettkopf bricht um; Untermenüs höchstens fensterbreit (3.7) |
| 2026-12-08 | 1.128.1 · Handy bei UI-Größe 150–200 % | Kopfleiste passt bis 195 px (Vollbild unter 260 px, „Anmelden“ unter 320 px im ☰), gemeinsame Regeln `_narrow.scss` unter 300 px, Dialoge passen ins Fenster (3.7) |
| 2026-12-08 | 1.125.1 · UI-Größe über 100 % | Seiten passen ins Fenster: am PC rechnen Breakpoints und Fensterlängen mit dem gezoomten Fenster, am Handy brechen Leisten unter 320 px um (3.7) | Partieseite 1 947 px breit bei 1 366 px, Handyseiten 272–382 px bei 260 px | Nutzerwunsch 08.12. |
| 2026-12-08 | 1.125.0 · Dashboard | Woodpecker-Kachel: zweiter Knopf „Statistik“ neben der Hauptaktion (8.1) | Statistik ohne Umweg über Löser oder Übersicht | Wunsch User 08.12. |
| 2026-12-08 | 1.123.0 · Buch-/Kurs-/Woodpecker-Löser | „Rest zeigen“ spielt die übrigen Züge vor (Tempo wie „Aufgeben“); Leertaste = „Nächstes Puzzle“ im Rest (5.12) | Wunsch statt stehender Durchsicht am „✔“ | Wunsch User 08.12. |
| 2026-12-08 | 1.122.1 · alle Bretter | Auflagen und Bewertungsleisten richten sich nach dem gezeichneten Brett, nicht nach seiner Hülle (5.12) | chessground zeichnet bis 7 px kleiner; bei UI-Größe über 100 % lagen Auflagen weit daneben | Nutzermeldung 08.12. |
| 2026-12-07 | 1.120.0 · Turnierseite | Live-Bretter: Ansicht „Großes Brett“ — Hauptbrett mit Zugliste und Engine-Linien, übrige Bretter klein darunter und als Ganzes anklickbar (8.2) | Eine Partie wie am Analysebrett verfolgen, ohne die anderen zu verlieren | Nutzerwunsch 07.12. |
| 2026-12-07 | 1.119.0 · Turnierseite | Live-Bretter: Symbolknopf `memory` je Karte mit Engine-Menü, darunter Name, Tiefe und zwei Linien der festen Engine, Hinweissatz statt Linien bei belegter Engine (8.2) | Einzelne Partien mit eigener Engine verfolgen, ohne alle Bretter zu rechnen | Nutzerwunsch 07.12. |
| 2026-12-07 | 1.118.0 · E-Book-Brett | Auge im „Training“ zeigt die aktuelle Stellung auf demselben Brett, Ziehen geht weiter (ersetzt „nur ansehen“ aus 0.837.0); Weiterklicken/Vorziehen auch im Training-Lösen und gegen Maia (Maia auf `app-puzzle-board`), nicht wo man beide Seiten zieht | Wie Stufe 1 im Puzzle-Löser | Wunsch User 07.12. |
| 2026-12-07 | 1.117.0 · Kursliste | Einstiegshinweis „So kommen deine Kurse hierher“ für Nutzer ohne eigenen Kurs (5.11) | Neue Konten kommen wegen ihrer Chessable-Kurse, sahen nur vier Matt-Kurse und gingen wieder | Auftrag 07.12. |
| 2026-12-07 | 1.114.0 · Woodpecker-Löser | Zeile „Gelöst ab …“ mit Textknöpfen unter der Status-Karte, nur nach der Wertung (5.12) | Nutzer legt den Lösungspunkt selbst fest; vorher verriete die Zeile die Lösung | Wunsch User 07.12. |
| 2026-12-07 | 1.113.0 · Buch-/Kurs-/Woodpecker-Löser | Rest der Buchlinie nach dem „✔“ (5.12): Karte „Gelöst“ mit stehender Uhr, „Rest zeigen“ + „Nächstes Puzzle“ als Textknöpfe; einspaltig „Gelöst“ auch unter dem Brett, im Brett-Vollbild „Rest überspringen“ | Gelöst am „✔“, die restlichen Züge sollen trotzdem abgefragt werden | Wunsch User 07.12. |
| 2026-12-05 | 1.109.0 · Turnierseite | Turnierverlauf: Link „ÖSB-Elo-Vorschau“ (chess-results) im Seitenkopf neben dem Elo-Rechner und als Textknopf je Seite im Elo-Rechner, nur mit bekannter ÖSB-Nr. (8.2) | Die nationale Elo der nächsten Liste ohne Suchen erreichen, auch für Freunde und Verfolgte | Nutzerwunsch 05.12. |
| 2026-12-05 | 1.108.0 · Analyse-Aufträge | Häkchen „Versteckte Aufträge einblenden“ (8.1), Art als umrandete Pille, Bezug als `.rh-dots`-Zeile mit Link, kein Löschen bei eingeblendeten | Ein Zugvergleich hing auf einer langsamen Engine und war zum Umhängen nicht auffindbar | Wunsch User 05.12. |
| 2026-12-05 | 1.107.0 · Partieseite + Zusammenfassung | Klickbare Engine-Linien (8.1): Züge der Computer-Linien, Live-Leiste, Fehler-Erklärung und Seitenbrett-Linien als Textknöpfe, der gezeigte Zug hervorgehoben (E-Ink: Rahmen); Zeile „Variante: Engine-Linie“ unter dem Brett nach dem Muster der Variantenzeile der Zusammenfassung, Esc zurück zur Partie; Klick startet keine Engine | Engine-Linien standen nur als Text da, man konnte sie nicht durchspielen | Wunsch User 05.12. (Partie 3118) |
| 2026-12-05 | 1.105.0 · Repertoire | Knopf „Teilen“ (8.1) in Linienansicht, Baum und Trainer-Nachbetrachtung: Menü Gemeinsam analysieren · Link kopieren · PGN kopieren (5.4 „Aktion mit Arten“) | Eine Repertoire-Linie ließ sich nur aus der Linienliste als Link teilen, nicht von der Stelle aus, an der man steht | Wunsch User 05.12. |
| 2026-12-05 | 1.104.0 · RookHub | Analyseraum (5.12): Schalter „Privat ausprobieren“ für den, der fährt; Hinweisleiste mit „Diese Linie teilen“ + „Zurück zur geteilten Stellung“, Pille „privat“ und leise Zeile für die anderen | Der Leiter soll frei ausprobieren können, ohne dass alle mitspringen | Wunsch User 05.12. |
| 2026-12-05 | 1.103.0 · RookHub + Turnierseite + ClubHub | „Gemeinsam analysieren“ an jedem Brett (5.12): ein Knopf-Baustein + Namensdialog, eigene Züge mit Hinweisleiste „Nur bei dir“ + „Zurück zum Leiter“, Seite „Meine Analyseräume“; Live-Brett-Knopf auch in der kleinen Karte | Räume von überall eröffnen, benennen, wiederfinden; Zuschauer sollen selbst ziehen | Wunsch User 05.12. |
| 2026-12-03 | 1.097.0 · RookHub | Öffentliche Seiten: Englisch unter `/`, Deutsch unter `/de`; Detailseiten `/features/<slug>` als Lesespalte mit nummerierten Schritten, Fotos, FAQ und einem Abschlusskasten mit einer Primäraktion (8.1); Sprachhinweis-Leiste statt Umleitung (8.1); Karten der Startseite mit Textlink „Mehr zu …“, Karte E-Book-Bibliothek entfernt | Mehr öffentliche Inhalte für Suchmaschinen, Englisch als Standard, keine Zwangsumleitung | Nutzerauftrag 03.12. |
| 2026-12-02 | 1.095.0 · RookHub | Öffentliche Startseite `/` + `/en` für Gäste (8.1): vorgerendert, Sprache nach Adresse, Texte in `landing-content.ts`, Kopf mit einer Primäraktion, Kartenraster mit einem Satz je Funktion | Seite soll bei Google auffindbar sein, nur die Startseite öffentlich | Nutzerauftrag 02.12. |
| 2026-12-02 | 1.092.0 · Endlos | Art der Zeitgutschrift „Fester Bonus / Bronstein-Delay“ als zweite Umschaltgruppe unter der Gutschrift (5.12), Zeitangabe „mit Bronstein“ | Bonuszeit wahlweise als Bronstein-Delay | Nutzerwunsch 02.12. |
| 2026-12-02 | 1.090.0 · alle Oberflächen | „Brett & Figuren“ an jedem Brett (5.12): Knopf `palette` links neben dem Vollbild-Knopf, Dialog wie die Puzzle-Einstellungen (Vorschau + Figuren + Brett-Design), eine Einstellung für alle Bretter, Bretter folgen sofort; Analysebrett und Stellungseditor nicht mehr fest brown/cburnett; Ausnahmen Puzzle-Löser, Kalkulation, Aufgabenblätter, Karteikarten, KidHub | Brett/Figuren ließen sich nur auf /puzzles einstellen, viele Bretter zeigten immer Braun/Classic | Nutzerwunsch 02.12. |
| 2026-12-02 | 1.089.0 · Kurs-Detailseite | Aufgeklapptes Kapitel: Linien als Diagramm-Kacheln statt FEN-Text (8.1), ganze Kachel = Link zur Linie, FEN als Tooltip + „FEN kopieren“, Diagramme lazy | „wenn ich bei /courses/452 ein kapitel aufmache – zeig nicht fen sondern zeig kleine diagramme“ | Nutzerwunsch |
| 2026-12-02 | 1.087.0 · Endlos | „Lauf teilen“ (5.12): Textknopf vor dem Zahnrad im Start-Bildschirm, umrandet am Lauf-Ende; Hinweiszeile beim Empfänger | Endlos-Lauf mit denselben Einstellungen an jemanden schicken | Nutzerwunsch 02.12. |
| 2026-12-01 | 1.081.0 · Endlos | „Fehler nachspielen (n)“ im Rückblick (5.12): sekundärer Knopf in voller Breite über der Liste, Übungsrunde mit „Fehler x von n“ im Hinweis, Bilanzkarte mit „Verbliebene Fehler nachspielen“ / „Zurück zum Lauf“ / „Neuen Lauf starten“ | Alle verfehlten Puzzles eines Laufs am Stück nachspielen statt einzeln aus der Liste | Nutzerwunsch 01.12. |
| 2026-12-01 | 1.085.0 · Analysebrett + Turnierseite + ClubHub | Analyseräume Phase 3: Karte „Engine im Raum“ (Stufe Frei/Nur Bewertung/Aus, „Meine Engine zeigen“, „Engine von X“), Schloss-Zeile statt Engine bei Sperre, Einstiegsseite `/analysis/room/new` (8.1); Live-Brett im Vollbild: Symbolknopf `groups` „Gemeinsam analysieren“ neben dem Mikroskop, nur im Vollbild (kleiner Kartenkopf voll) (8.2); ClubHub-Anwesenheit: Abschnitt „Gemeinsam analysieren“ mit Satz + `btn slim` „Analyseraum starten“ nach den Fotos (keine zweite Hauptaktion) | Training „erst selbst denken“, Linien für Boox/schwache Handys, Raum aus Live-Partie bzw. Trainingseinheit | Auftrag 2026-12-01 |
| 2026-12-01 | 1.084.0 · Analysebrett | Analyseräume Phase 2: Teilnehmerfarben (eigene Palette), Marken „wo stehen die anderen“ im Zugbaum (E-Ink über Initiale), geteilte Pfeile/Kreise, Karte „Anmerkungen“ (Symbole, Kommentare mit Autor/Zeit), Kommentarzeilen im Zugbaum (8.1) | Nutzerwunsch Phase 2 | Auftrag 2026-12-01 |
| 2026-12-01 | 1.079.0 · Analysebrett | „Gemeinsam analysieren“: Raumseite aus den Bausteinen des Analysebretts, Teilen-Dialog Mitmachen/Nur zusehen, Modus-Karte (Frei/Folgen, Gemeinsames Brett), Anwesende mit „Zu X springen“; „Bewertung zeigen“ als Knopf → Zahl + quere Leiste (8.1) | Nutzerwunsch: zusammen analysieren (Verein, Training), Bewertung ohne Lösung | Nutzerwunsch 2026-12-01 |
| 2026-12-01 | 1.078.1 · Buch-/Kurs-/Woodpecker-Löser | Zweispaltig wächst der Kommentar bis zur Höhe der Brett-Spalte; Kürzung + „Im Fenster lesen“ erst, wenn er dann nicht passt (8.x Kurs-Löser, Seitenspalte); einspaltig Kommentar direkt unter dem Brett (1.075.1) | Desktop: Kommentar gekürzt mit „Read in a window“, darunter freier Platz bis zur Brett-Unterkante; Handy: Kontext-Karte zwischen Brett und Kommentar | Nutzerwunsch 01.12. (Screenshots Woodpecker Handy + 1550 px) |
| 2026-11-30 | 1.072.3 · LeagueHub + Turnierseite | Runde d12 (Gruppe A): LeagueHub-Reiter brechen nie um, Übersicht/Saisonbericht in `.wrap.mid`; Elo-Abstand per CSS; Saisonbericht mit Sprungleiste, Ausblick je Runde zuklappbar (nur nächste offen), zweiter Kandidat mit Eröffnungen hinter Aufklapper, Handy-Auswahl Liga in eigener Zeile; Partieformular-Einleitung ein Satz + ⓘ, gesperrtes „Formular einlesen“ nennt den Grund, kein „? – ?“; Turnier: Verein am Tablet im Rest der Zeile, Kalender öffnet nie vor dem Zeitraum, Spielernamen im Mannschaftsfenster erst bei Hover unterstrichen, Kartenzählzeile mit `.rh-dots`, „Brett hinzufügen“ mit Spinner + Ergebnis in Sicht, Verlauf-Kopfaktionen am Handy in einer Zeile (8.2/8.4) | Nachprüfung d12 (Dev 1.058.1) | d12-l-*, d12-t-* |
| 2026-11-30 | 1.073.0 · RookHub (d12, Gruppe C) | Blätternde Reiterleisten rücken den aktiven Reiter nach dem Wachsen der Beschriftungen wieder ganz ein (`shared/tabs/scroll-active-tab.ts`, Admin); Zeitraum „Gesamt“ nennt den tatsächlichen Zeitraum statt das Wort des Umschalters; Zustandsmeldung „… noch auf Gewinn“ ohne Listennummer; Zugliste unter einem nur teilweise erzählenden „## Die Partie“ ohne eigene Überschrift; Admin-Erklärungen ohne Tabellennamen, ein Begriff je Sache (6); breite Admin-/Verlaufstabellen mit `min-width` bzw. Handy-Kartenliste (5.3) | Bestätigte Befunde der Design-Runde d12 | d12-rk-admin-*, d12-rk-ziele-*, d12-rk-zusammenfassung-*, d12-rk-admin-puzzles-jargon-text, d12-rk-friends-tab-duelle-vs-challenges u. a. |
| 2026-12-01 | 1.078.0 · Partieseite + Analysebrett | Uhr an den Zügen zeigt die Zeit FÜR den Zug statt der Restzeit (Restzeit im Tooltip), notierte Minuten geglättet, klassisch 90 + 30, +30 nach Zug 40 angenommen | Restzeit sagt nicht, wo man lange nachgedacht hat | Nutzerwunsch 01.12. (Partie 241) |
| 2026-12-01 | 1.076.0 · Puzzle-Löser | Ein-Klick mit der aktuellen Figur (5.12): dünner eckiger Rahmen `--rh-info` 0,7 um die zuletzt gezogene Figur, Tipp aufs erreichbare Feld zieht sie | „wenn die aktuell gefahrene Figur dahin weiterfahren kann, soll sie das“ | Nutzerwunsch 01.12. |
| 2026-12-01 | 1.075.0 · Puzzle-Löser | Vorzug auch während des Eröffnungszugs (`SETUP`) und Tipp auf die gehaltene Figur behält sie (5.12) | Handy, Endless auf Zeit: Figur → Ziel beim ersten Gegnerzug bzw. auf die schon gehaltene Figur ging ins Leere | Meldung 01.12. |
| 2026-11-30 | 1.072.1 · RookHub | Runde d12 Gruppe B: EIN Zustand für ungültige Teilen-Links `app-share-unavailable` (5.10); 403/404 = Sperrkarte ohne „Erneut versuchen“ (5.11); gleichartige Übersichten mit gemeinsamem Kopf/Raster/Kartentitel `src/_overview.scss`, Offline als Kartensymbol (8.1); `rh-scroll-hint-x` für breite Tabellen (4.x); E-Ink: gesperrte Knöpfe #333 + gestrichelt, Schach als Doppelrahmen, Changelog-Overlay wie Dialog (3.6); niedrige Fenster: Zusammenfassungs-Status nur Symbol + Uhr (4.6) | Sackgassen bei ungültigen Links, „HTTP 403“ mit Wiederholen, Kurse/Repertoires je eigener Kopf und Raster, dunkler Changelog im hellen Design/E-Ink | UI-Sweep d12 (d12-rk-*) |
| 2026-12-12 | 1.149.0 · LeagueHub | Endplatz-Prognose: Säulen der Verteilung als Knöpfe — Antippen/Klick/Fokus/Maus-Hover zeigt „4. Platz: 18 %“ in eigener Zeile und rahmt die Säule in `--ink` (8.4); Erklärsatz nennt die Sortierung nach Ø | Prozent je Platz war nur im Titel (am Handy unerreichbar); Tabellenfolge 3., 1., 2. wirkte falsch sortiert | Nutzerwunsch 12.12. |
| 2026-11-30 | 1.069.0 · alle Oberflächen | „Update wird eingespielt“ erst, wenn `/assets/version.json` antwortet; Host weg → sofort „Server nicht erreichbar“ (RookHub) bzw. normaler Ladefehler; Wartezeit 2 statt 5 min, danach „nicht erreichbar“ (5.10) | Bei echtem Ausfall (VPN/DNS) stand bis zu 5 min fälschlich die Update-Meldung | Nutzerwunsch 30.11. |
| 2026-11-30 | 1.068.0 · Turnierseite | Turnierverlauf: Lichess-Übertragungen als eigene Zeilen (laufende oben mit „LIVE“-Schild + Tönung, fertige nach den gespielten), Zeile → eigene Live-Bretter, `live_tv`-Nebenziel an chess-results-Zeilen desselben Turniers; Seite `/live/lichess/:roundId` mit Rundenwahl (8.2) | WM Gukesh–Sindarov steht nicht auf chess-results, war im Verlauf und auf den Live-Brettern nicht zu sehen | Nutzerwunsch 30.11. |
| 2026-11-30 | 1.066.0 · Turnierseite | Abschnitt „Live: Spieler, denen du folgst“ oben im Kalender + Seite `/live/followed` (8.2): Live-Brettkarten im Raster der Live-Bretter, je Runde ein Übertragungs-Link, nur angemeldet und nur mit Treffern | Verfolgte Spieler (z. B. Sindarov in der WM) spielten live, waren aber nirgends zu sehen | Nutzerwunsch 30.11. |
| 2026-11-30 | 1.065.0 · Endlos | Zeitgutschrift je gelöstem Puzzle im Block „Auf Zeit“ (5.12): zweite Toggle-Gruppe Aus/+2/+5/+10 s/Eigene, „+N s“ kurz in der Uhr-Pille, Zeitangabe „3 min + 5 s“ | Wie ein Inkrement im Schach: pro gelöstem Puzzle Zeit dazu | Nutzerwunsch 30.11. |
| 2026-11-30 | 1.063.0 · alle Oberflächen | Deploy/Neustart (502/503/504, Abbruch) ist kein Ladefehler: `app-load-error` wartet mit „Update wird eingespielt – lädt gleich automatisch neu“ + Balken und wiederholt von selbst; RookHub sagt es einmal als Banner oben, Karten dann nur Balken (5.10); Buch-/Woodpecker-Löser nutzt für Ladefehler `app-load-error` | Beim Redeploy stand im Woodpecker-Löser und in der Statistik „Could not load … (HTTP 502)“ | Nutzerwunsch 30.11. |
| 2026-11-30 | 1.062.0 · LeagueHub | Tabelle + Endplatz-Prognose `lh-standings` (8.4): Spalte „Prognose“ als Textknopf „Bereich · Ø“, aufklappbare Säulen je Platz (`--bar`, wahrscheinlichster `--red`), nur Übersicht + Prognoseseite | Geschätzte Endplatzierung je Mannschaft (Monte-Carlo) | Nutzerwunsch 30.11. |
| 2026-11-30 | 1.061.0 · Repertoire / Lochfinder | Explorer-Auswahl hinter ⚙ (8.1): Panel zeigt nur Farbe, Suche und eine Zusammenfassung der Auswahl; Quelle, Datenbank, Elo als von–bis (zwei `mat-select`), Tempo (`mat-chip-listbox`), Grenzwert im Einstellungs-Dialog | Elo-Chips waren bei der Vorgabe (Meister) unsichtbar, die Auswahl stand als fünf Zeilen über der Liste | Nutzerwunsch 30.11. |
| 2026-11-30 | 1.060.0 · Endlos | Rückblick am Lauf-Ende (5.12): alle Puzzles als Liste, falsche hinterlegt, „Letztes“-Abzeichen, je Zeile „nochmal spielen“ (Übung, zählt nicht) und „analysieren“; Übungs-Hinweis im Standard-Löser | Falsche und letzte Puzzles eines Laufs nachspielen/analysieren, ohne Wertung | Nutzerwunsch 30.11. |
| 2026-11-30 | 1.064.0 · Puzzle-Löser | Weiterziehen per Klick (5.12): nach einem Klick-Zug bleibt die Figur in der Vorzug-Phase ausgewählt, nächster Klick = Vorzug; nur mit `premoveChain` (Löser-Bretter) | Turm → c8 → f8 ohne die Figur neu anzuklicken | Nutzerwunsch 30.11. |
| 2026-11-30 | 1.059.0 · Puzzle-Löser | Vorzug im Trainingsmodus (5.12): vorgemerkter Zug als zwei getönte Felder `--rh-info` 0,45 auf dem eingefrorenen Brett, Aufheben per Tipp/Rechtsklick/Escape | Ganze Lösungen ohne Warten auf die Gegnerantwort eintippen | Nutzerwunsch 30.11. |
| 2026-11-30 | 1.058.0 · Kurse + Repertoire | Gleichartige Übersichten (8.1): Kursliste trägt dasselbe Aktualisieren-Banner wie die Repertoires (ohne „Neu holen“-Zeile), „braucht neuen Import“ an beiden Karten als gemeinsames (!) `app-stale-badge` neben dem Titel statt Chip „Import veraltet“; Wache `overview-consistency.spec.ts` und Prüfpunkt im Design-Check | Banner und Karten-Symbole der Kurse sahen anders aus als bei den Repertoires | Nutzerwunsch 30.11. |
| 2026-11-30 | 1.057.0 · Kurse + Repertoire | Laufanzeige im Aktualisieren-Banner (5.11): „Update läuft – noch N von M“ statt Knopf, auch nach Neuladen | Nach „Aktualisieren“ war nicht zu sehen, ob und wie weit es läuft | Nutzerwunsch 30.11. |
| 2026-11-30 | 1.055.0 · Zusammenfassung | Bewertung an jedem Brett: Leiste rechts (12 px, im Text 8 px), Zahl darunter, ohne Bewertung nichts; blätternde Bretter halten den Platz frei (8.1, Partie-Zusammenfassung) | Engine-Bewertung der tiefen Analyse an Seitenbrett, Textbrettern und Diagrammen | Nutzerwunsch 30.11. |
| 2026-11-29 | 1.051.1 · Repertoire | Varianten der Linienansicht als Baum (8.1): je Variante ein Absatz, Untervarianten eingerückt mit Linie links, jeder Zug ein Textknopf mit Brett-Vorschau (und `[%cal]`-Pfeilen), Kommentare kursiv an ihrer Stelle; ersetzt die flache Zeile aus Kommentar-Chips und Klartext | Alle Varianten unter einem Zug standen in EINER Zeile, tiefe Untervarianten als Klartext ohne Klick, Kommentare mittendrin | Fehlermeldung eines Nutzers 29.11. (zwei Repertoire-PGNs) |
| 2026-11-29 | 1.050.0 · Spielervorbereitung | Ladestand: Vorgabe alle bis zur Obergrenze; fehlen ältere Partien, Zeile mit `warning`-Symbol in `--rh-warn` (kein Kasten), derselbe Hinweis über „Trainings-Repertoire anlegen“; „Alle laden“ nur bei kleiner eingestellter Grenze (8.1) | Mit 500 jüngsten Partien fehlten Shengelias Partien vor 2016 unbemerkt — auch im Trainings-Repertoire | Nutzerwunsch 29.11. |
| 2026-11-29 | 1.049.0 · Endlos | „Endlos auf Zeit“: Schalter + Zeitwahl als Block unter dem Start, Restzeit als erste, große Pille der Quick-Stats (ab 30 s Fehlerfarbe, E-Ink Rahmen), Ergebnis „Zeit abgelaufen“ mit Bestwert je Zeit, Verlaufs-Abzeichen (5.12) | Puzzle-Sprint gegen die Uhr, Bestwerte getrennt vom Highscore | Nutzerwunsch 29.11. |
| 2026-11-29 | 1.047.0 · Kurse + Repertoire | Zurück-Weg auf Unterseiten (5.1): Pfeil eine Stufe hoch auf feste Route — Kurs-Durchsehen/-Löser/Kalkulieren zur Kursseite (im Kapitel `?chapter=`, dort aufgeklappt) statt zur Kursliste; Repertoireseite bekommt den Kopfpfeil zu `/repertoires`, „Alle Linien“ nimmt `?line`/`?ply` aus der Adresse | Aus einer Linie sprang der Pfeil im Kurs direkt zur Kursliste (Kursseite übersprungen), die Repertoireseite hatte gar keinen Weg zur Liste | Nutzerwunsch 29.11. („in die Übersicht über alle Linien zurück und dann von dort in die Übersicht aller Kurse/Repertoires hüpfen“) |
| 2026-11-28 | 1.045.0 · Zusammenfassung | Bretter im Fließtext unter 900 px: hinter Absätzen mit Partiezug ein Brett ≤ 280 px mit ◀ Zug ▶ und „Am Brett zeigen“; Zug-Klick im Absatz stellt es um (8.1) | Am Handy steht das Seitenbrett erst hinter dem ganzen Text | Nutzerwunsch 28.11. |
| 2026-11-28 | 1.043.0 · Turnierseite | Live-Bretter: fertige Partie rückt ans Ende (je Begegnung in der Übersicht), Brett unter Scrim-Schleier mit großem Ergebnis (mit der Kartengröße skaliert, E-Ink: Schild mit Rahmen statt Transparenz), Umzug gleitet kurz (FLIP, nicht beim Laden, nicht bei reduzierter Bewegung) (8.2) | Laufende Partien vorne, Ergebnis auf einen Blick | Nutzerwunsch 28.11. |
| 2026-11-28 | 1.038.0 · Meisterpartien | Suchseite `/master-games` (8.1): Filterraster, Trefferzeilen als ganze Kachel mit Ergebnis-Pille und Meta-Zeile, Anmelde-Hinweis statt gesperrter Zeilen, Hinweis auf nicht berücksichtigte Wörter | Suche über alle Meister- und Buchpartien, nicht nur die eigenen | Nutzerwunsch 28.11. |
| 2026-11-28 | 1.037.0 · Turnierseite | Turnierverlauf: „FIDE-Profil“ am Namen, je Zeile Symbolknopf zur chess-results-Spielerkarte (Nebenziel neben dem Zeilenknopf, 44 px), „Elo-Rechner“ im Seitenkopf als Dialog (8.2) | FIDE-Seite und Elo-Vorausschau ohne Suchen erreichen; theoretischen Elo-Gewinn national + international rechnen | Nutzerwunsch 28.11. |
| 2026-11-28 | 1.042.0 · Turnierseite | Live-Bretter: Schalter „Aufblitzen“ und „Benachrichtigung“ nach „Vibrieren“; Karte blitzt 3× (0,6 s) mit 3-px-Rahmen + 16 % getönter Fläche — Ergebnis `--rh-accent`, Bewertungssprung `--rh-warn` —, ohne Bewegung/E-Ink ruhiger Rahmen 3 s; Tab im Hintergrund: Titel „● …“ im Wechsel, Favicon mit rotem Punkt (8.2) | Am PC mitbekommen, wenn sich etwas tut, auch mit der Seite im Hintergrund | Nutzerwunsch 28.11. |
| 2026-11-27 | 1.036.0 · Turnierseite | Live-Bretter: Vollbild-Knopf öffnet die ganze Karte als Vollbild-Ansicht — Brett groß, Zugliste zum Nachspielen, Browser-Engine mit wählbarer Linienzahl, „Selbst ziehen“, „Zur Live-Stellung“; hoch: Seitenteil unter dem Brett, quer daneben (8.2); `fullscreenMode` am geteilten Brett (5.12) | Partie im Vollbild verfolgen und selbst durchrechnen, ohne die Live-Partie zu verlieren | Nutzerwunsch 27.11. |
| 2026-11-27 | 1.035.2 · Turnierseite | Live-Bretter: Elo in eigener Zeile unter dem Spielernamen (0,75 rem, leise; 1.035.4 enger gesetzt), Name kürzt allein mit „…“, Uhr senkrecht mittig (8.2) | Bei langen Namen war die Elo auf schmalen Karten abgeschnitten | Nutzerwunsch 27.11. |
| 2026-11-27 | 1.035.0 · Turnierseite | Live-Bretter: Schalter „Vibrieren“ in der Werkzeugzeile nach „Besten Zug zeigen“, nur wo `navigator.vibrate` existiert; Muster Ergebnis lang-kurz-lang, Bewertungssprung drei kurze Stöße, Einschalten ein kurzer (8.2) | Am Handy mitbekommen, wenn sich etwas tut, ohne ständig hinzusehen | Nutzerwunsch 27.11. |
| 2026-11-26 | 1.033.0 · Turnierseite | Live-Bretter: Chip „Nur ein Zug“ vor der Uhr der Seite am Zug (Akzent-Pille 0,72 rem, Tooltip bester/nächstbester, kein Zeilensprung, ohne Zug zu verraten) (8.2) | Kritische Momente auf einen Blick, ohne die Lösung zu zeigen | Nutzerwunsch 26.11. |
| 2026-11-26 | 1.032.0 · Turnierseite | Live-Bretter: alle Quellen (Turnier, Begegnungen mit Stand/Ø-Elo, fremde Runden) als Liste „Übertragungen“ untereinander über dem Raster, 0,85 rem, Umbruch statt Ellipse; Turnier-Link aus dem Seitenkopf dorthin (8.2) | Links standen seit dem einen Raster verstreut | Nutzerwunsch 26.11. |
| 2026-11-26 | 1.031.0 · Turnierseite | Live-Bretter: Symbolknopf „Brett drehen“ (`swap_vert`) im Kartenkopf vor Analyse/✕, nur für diesen Zuschauer; Kopf-Abstand 4 px, „Brett n“ mind. 3,5 em (8.2) | Einzelne Bretter aus eigener Sicht ansehen, ohne die Vorgabe für alle zu ändern | Nutzerwunsch 26.11. |
| 2026-11-26 | 1.030.0 · Turnierseite | Live-Bretter: Schalter „Besten Zug zeigen“ neben „Engine-Balken“ (je Gerät), blauer Pfeil + SAN fett in der Wertzeile (8.2) | Den Engine-Zug in laufenden Partien direkt sehen | Nutzerwunsch 26.11. |
| 2026-11-26 | 1.029.0 · Turnierseite | Live-Bretter: „Link teilen“ teilt einen kurzen, lebenden Link `/live/<token>`, Hinweiszeile für Besitzer/Zuschauer unter der Werkzeugzeile, leiser Hinweis bei unbekanntem Link (8.2) | Ein Link für alle, der Änderungen des Erstellers mitmacht | Nutzerwunsch 26.11. |
| 2026-11-26 | 1.028.0 · Turnierseite | Live-Bretter: alle Bretter in EINEM Raster ohne Abschnitte (`minmax(min(100%, 240px), 1fr)`, Seite bis 1880 px), Herkunft als Zusatz an der Karte, Stand je Begegnung als kompakte Kopfleiste; Zugnummer „Zug n“ im Kartenkopf (8.2) | Acht Bretter auf einen Blick am PC (1920 px: 7 je Reihe, zwei Reihen ohne Scrollen), am Handy eine Spalte | Nutzerwunsch 26.11. |
| 2026-11-26 | 1.027.3 · Turnierseite | Live-Bretter: Engine-Balken genau so hoch wie das gezeichnete Brett (gemessen, Chessground rastet auf Vielfache von acht), 0.0 liegt zwischen 4. und 5. Reihe; nach einem Zug hält er den letzten Wert, bis die neue Stellung bewertet ist (8.2) | Balken als Maßstab am Brett lesbar, kein Ausschlag | Nutzerwunsch 26.11. |
| 2026-11-26 | 1.026.0 · Turnierseite | Live-Bretter: Symbolknopf `biotech` im Kartenkopf öffnet die Partie auf RookHubs Analysebrett (neuer Tab, alle Züge, Kopf, Uhren) (8.2) | Eine laufende Partie selbst durchrechnen, auch als Gast | Nutzerwunsch 26.11. |
| 2026-11-26 | 1.025.0 · Turnierseite | Live-Bretter: „Brett hinzufügen“ (Auswahl-Dialog 560 px mit Suche + Lichess-Link), Abschnitt „Hinzugefügte Bretter“ / „Turnier · Runde“ mit ✕ im Kartenkopf, Elo-Schnitt „Ø n“ unter dem Mannschaftsnamen, Abriss erst nach 10 s anzeigen (8.2) | Mannschaftskampf und daneben einzelne Bretter (auch die WM-Partie) auf einer Seite; „live“ ↔ „unterbrochen“ blinkte | Nutzerwunsch 26.11. |
| 2026-11-26 | 1.024.0 · Turnierseite | Live-Bretter: Knopf „Link teilen“ rechts im Kopf (8.2), unter 480 px nur Symbol; Teilen-Blatt am Handy, sonst Kopieren mit Snackbar | Eine bestimmte Live-Ansicht (Runde, Mannschaft) soll an Gäste gehen und genau so aufgehen | Nutzerwunsch 26.11. |
| 2026-11-25 | 1.021.0 · Zusammenfassung | Roter Faden als abgesetzter Kernsatz ganz oben (8.1): unter dem Titel des Texts, Akzentleiste links + leicht getönte Fläche, 1,05 rem, ≤ 75ch, ohne Überschrift; an der alten Stelle entfällt er | Der rote Faden ist die Kernaussage, stand aber am Ende von „Die Partie“ hinter allen Zügen; eine Überschrift doppelte nur seinen ersten Satz | Wunsch 2026-11-25 |
| 2026-11-25 | 1.015.0 · Partien + Formular-Korrektur | Restzeit an den Zügen (5.3) und Karte „Zeitverbrauch“ (zwei Linien, Weiß voll/Akzent, Schwarz gestrichelt) in der Auswertungsspalte; in der Formular-Werkbank (5.12) ein Feld „Uhr nach dem Zug“ unter dem Zug und die Zeit klein in der Zugliste | Notierte Restzeiten werden jetzt mitgelesen; sie sollen sichtbar und korrigierbar sein, kompakt und ohne zweite Farbe für die Seite | Wunsch 2026-11-25 |
| 2026-11-25 | 1.014.0 · Turnierseite | Live-Bretter `/tournaments/:id/live` (8.2): Bretterraster je Begegnung bzw. Runde, Karte je Brett (Spieler oben/unten, Uhr am Zug fett mit Akzentrahmen, Ergebnis-Chip), Engine-Balken links am Brett schaltbar, Mannschaftsstand als Kopfzeile, Hinweis + Verknüpfen statt Leerzustand; Knopf „Live-Bretter“ auf der Detailseite nur mit Übertragung | Wer einer Mannschaft folgt, will alle ihre Bretter auf einen Blick, auf Handy (eine Spalte) wie am PC (Raster) und am Boox (keine tickende Uhr) | Nutzerwunsch 25.11. |
| 2026-11-25 | 1.013.1 · Tagespuzzle | „Nächstes Puzzle“ nach Lösen und Fehlversuch führt zu den Zufallspuzzles (`/puzzles`); kein Auto-Weiter-Countdown, auch nicht im Brett-Vollbild (5.12) | Der Knopf tat beim Tagespuzzle nichts, ein Countdown lief ins Leere; wegspringen soll man erst auf Wunsch, damit man die Lösung des Tages ansehen kann | Nutzerwunsch 25.11. |
| 2026-11-24 | 1.011.0 · E-Book-Brett Lösen | Lösen wie der Puzzle-Löser: Statuszeile behält Zustand + Auge + Glühbirne (Lösung), die Aktionen stehen als Textknöpfe in einer eigenen, umbrechenden Zeile darunter (Tipp mit `tips_and_updates` + „n/3“, Zurücksetzen, Mausrutscher; am Ende „Wiederholen“ und gefüllter Knopf „Nächstes Diagramm (n)“ rechts); Tipps als nummerierte Liste darunter; kein ✕/Rot nach einem Fehlzug, rot nur das Ergebnis „Falsch“; Vollbild auch im Training mit der Icon-Leiste des Puzzle-Lösers ohne Aufgeben | Puzzle-Modi konsistent halten; die Glühbirne bleibt der Lösung, darum ein anderes Tipp-Symbol; fünf Knöpfe passen in der 300-px-Leiste nicht in die Statuszeile | Nutzerentscheidung 24.11. |
| 2026-11-23 | 1.009.0 · Partien | Spielertitel vor dem Namen (5.13): `.ptitle` 0,85 em, fett, `--rh-accent`, mit U+00A0 an den Namen gebunden, auf Partieseite, Teilen-Link und Partienliste; Link-Vorschau als Text | Titel wie auf Schachseiten üblich vorn und abgehoben, aber ohne Abzeichen, damit die Kopfzeile ruhig bleibt; nicht geregelt, Vorschlag nach Wunsch des Nutzers | Nutzerwunsch 23.11. (Partie 186 „IM Grötz, Harald“) |
| 2026-11-22 | 1.007.0 · Woodpecker | Entscheidungsfrage beim Einstieg „Zyklus N: Zeit ist um“ (5.6): schmaler Dialog (440 px), kurzer Stand, zwei Abschnitte „Verlängern“ (Tage-Feld mit Vorschlag und Vorschau der neuen Frist) und „Zyklus abschließen“ (ein leiser Satz zu den Folgen); Knöpfe „Später“ · „Zyklus abschließen“ (stroked) · „Um n Tage verlängern“ (Hauptknopf). Nicht blockierend: „Später“ fragt in dieser Sitzung nicht wieder, die Karte trägt dann „Verlängern oder abschließen“ (stroked) statt des Zeitbalkens. Im Löser kommt die Frage VOR dem Aufbau der Aufgabe (keine laufende Uhr dahinter) | Beide Wege sind sinnvoll, keiner ist rückgängig zu machen — deshalb ausdrücklich fragen statt still weiterlaufen oder beenden; Verlängern ist die häufigere Wahl und bekommt den Hauptknopf | Nutzerwunsch 22.11. |
| 2026-11-22 | 1.006.0 · Turnierseite | Spielernamen öffnen die Begegnungen (8.2): Name als Knopf in Akzentfarbe ohne Unterstreichung, in der Handy-Karte eigenes Ziel neben dem Stern; Dialog mit einer Zeile je Runde, erste offene Runde getönt mit Chip „Nächste Runde“ | Wer einen Spieler anklickt, will seine Gegner und die nächste Paarung sehen; doppelte Unterstreichung je Zeile wäre unruhig | Nutzerwunsch 22.11. |
| 2026-11-22 | 1.002.0 · Formular-Werkbank | „Partie hier beenden“ als zweiter roter Link vor „Zug löschen“ in der Zeile des Zugs (5.12); Rückfrage über `ConfirmService` mit Zug, SAN und Anzahl Halbzüge, Bestätigen „n Halbzüge löschen“ (Einzahl/Mehrzahl als Schlüsselpaar); Rückgängig in der bestehenden Zeile über dem Zug | Nach dem echten Ende stehen auf Formularen oft Kritzeleien oder Analysezüge, gekürzt wurde bisher per API (Partien 258, 262); die Rückfrage benennt genau, was wegfällt, weil der Name allein nicht sagt, dass Züge gelöscht werden | Nutzerwunsch 22.11. |
| 2026-11-22 | 1.002.2 · Formular-Werkbank | „Partie hier beenden“ auch am Ende der Zugliste (roter Link unter dem Ende-Hinweis, nur solange Formular-Einträge übrig sind; Rückfrage mit Anzahl, Knopf „Rest verwerfen“); Ende-Hinweis „ohne Formular-Eintrag angehängt“ nach dem Beenden | Nicht zuordenbare Kritzeleien am Ende ließen sich sonst nicht loswerden, und nach dem Kürzen kamen sie beim Weiterspielen oder Neuladen zurück | Nutzerwunsch 22.11. |
| 2026-11-22 | 1.001.0 · Kurs-Löser | „Warum diese Aufgabe:“ als leise Textzeile in der Kontext-Karte und in „Linien durchsehen“ (8.1), nur mit Vermerk | Im Kurs „Persönliche Taktiken“ war nicht zu sehen, warum eine Linie zur Partie gehört; die Zeile soll beim Start der Linie da sein, ohne die Bedienung zu verdrängen | Nutzerwunsch 22.11. („kannst du dort immer vermerken, warum du glaubst, dass die Linie relevant ist?“) |
| 2026-11-19 | 0.999.3 · Repertoire-Trainer | Prep-Repertoire gegen den gespeicherten Gegner (8.1): Reihenfolge-Knopf auch dort, Dialog mit sechstem Wert „Nach dem Gegner“ (nur wo er gilt — sonst nicht in der Liste, 5.6); Leerzustand und Abschluss der aufs Fällige beschränkten Abfrage bieten „Alle Linien üben“ statt „Alle jetzt fällig machen“ bzw. „Von vorn“; Hinweis unter der Leiste nennt die geltende Regel | Abfragen brachte dort immer alle Linien; nur Fällige + Untrainierte heißt: es gibt jetzt einen Leerzustand, und „Von vorn“ hätte nach dem Fälligen ins Leere geführt | Nutzerwunsch 19.11. |
| 2026-11-19 | 0.999.1 · Repertoire-Trainer | Kopfleiste bei 600–768 px zweizeilig: Name + Moduswahl oben, Reihenfolge-Knopf links und ⋮ rechts gemeinsam darunter (8.1) | In einer Zeile schrumpfte der Repertoirename dort auf „S…“ (gemessen 28 px bei 620 px; bestand schon mit dem gleich breiten Umschalter „Häufigste Linien zuerst“) | Sichtprüfung 0.996.0 im Browser |
| 2026-11-19 | 0.999.0 · Turnierseite/ClubHub | „Ganze Kachel klickbar“ (5.2) auf den anderen Oberflächen: Turnierkarte in Liste, Karten-Popup und Kalenderfenster sowie Merkliste (8.2); ClubHub-Karteizeilen und -Gruppenkarten mit Fokusring/Tönung aus `--focus`/`--ink` (8.5). KidHub war schon so (Kacheln sind Links), LeagueHub hat keine Kachel mit einem Hauptziel | Die Regel gilt für alle fünf Oberflächen | Nutzerwunsch 19.11. („immer komplett klickbar“) |
| 2026-11-19 | 0.998.0 · RookHub | „Ganze Kachel klickbar“ (5.2) für die übrigen Karten: Kurskarten (Fläche = Titel-Link → Detailseite, aufgeklappter Kapitelblock über der Fläche), E-Book-Regal (nicht bei Mehrfachauswahl), Trainerstunden (Karte und Trefferzeile), Wochenpost (nicht im Formular, Bestenliste über der Fläche), Punktepartie-Durchläufe, Partie-Analysen, Rekonstruktionen, Favoriten, Aufgabenblätter, frühere Vorbereitungen (5.3); Tooltip am Hauptziel verzögert | Dieselbe Regel in allen Bereichen statt nur auf Startseite und Repertoire-Liste; ein sofortiger Tooltip am Hauptziel blitzte sonst bei jeder Mausbewegung über die Karte auf | Nutzerwunsch 19.11. („immer komplett klickbar“) |
| 2026-11-19 | 0.997.0 · alle Oberflächen | Neue allgemeine Regel „Ganze Kachel klickbar“ (5.2) mit dem Baustein `rh-tile` / `rh-tile-target` (`src/_tile.scss`): Fläche = Hauptaktion (Titel-Link, sonst Haupt-/erster Knopf), Nebenelemente bleiben eigene Ziele, nicht klickbar bei gesperrtem Hauptziel und im Bearbeiten-Modus, die Fläche ändert nie Daten, ohne eindeutiges Hauptziel keine Kachel; Tönung beim Überfahren/Drücken und Fokusring um die ganze Kachel (E-Ink 3 px schwarz). Zuerst Dashboard (Kacheln, Kurs-Zeilen, Woodpecker — 8.1) und Repertoire-Karten; „Listenzeile mit zweitem Ziel“ (5.3) ist die Zeilen-Form davon; nicht Umgestelltes in Abschnitt 10 | An vielen Kacheln war nur der Titel oder ein Knopf klickbar; Einzellösungen mit `(click)` am Container verlieren Mittelklick, Tastatur und saubere Nebenziele | Nutzerwunsch 19.11. („hast du oft kacheln wo nur einzelne teile klickbar sind. mach die mal immer komplett klickbar“) |
| 2026-11-19 | 0.996.0 · Repertoire-Trainer | Reihenfolge der Linien als Einstellung je Repertoire: im Trainer ein beschrifteter Rahmenknopf mit der geltenden Reihenfolge statt des Umschalters „Häufigste Linien zuerst“ (8.1); EIN Einstellungs-Dialog mit Optionsgruppe (`mat-radio-group`, je Wert Name + ein Erklärsatz, „Speichern“ erst auf Knopfdruck, Ladefehler statt Auswahl) für Trainer, ⋮ der Linienleiste und ⋮ der Repertoire-Karte (5.6) | Fünf sich ausschließende Reihenfolgen passen nicht in einen Umschalter; die Wahl gilt je Nutzer und Repertoire auf allen Geräten und muss auch außerhalb des Trainers erreichbar sein | Nutzerwunsch 19.11. |
| 2026-11-19 | 0.995.0 · Spielervorbereitung | `/prep`: Abschnitt „Frühere Vorbereitungen“ unter dem Suchfeld, nur solange nicht gesucht wird — Zeilen wie die Treffer (Name, Meta als `.rh-dots`: Datum, eigene Farbe, Partien · Jahre · Elo), zugeordneter Gegner als Link auf die Spielerseite, nicht zugeordneter als `<button>` mit Lupe + „Spieler suchen“ (füllt die Suche), daneben je Zeile ein Symbolknopf zum Trainings-Repertoire; leer → kein Abschnitt, Ladefehler → `app-load-error`; Suchfeld-Hinweis `subscriptSizing="dynamic"`. Neues Muster „Listenzeile mit zweitem Ziel“ (5.3, 8.1) | Man bereitet sich auf dieselben Gegner wieder vor und musste sie jedes Mal neu suchen; zwei Ziele je Zeile ohne Link im Link; ein Eintrag, der nur sucht, darf nicht wie ein Sprung aussehen | Nutzerwunsch 19.11. („zeig dort liste der alten vorbereitungen an und mit klick hol ich den spieler gleich wieder“) |
| 2026-11-18 | 0.994.0 · Woodpecker | Zeitplan als zweiter geteilter Baustein `app-woodpecker-schedule` neben dem Tagesziel: Löser-Kopf (letzte Angabe der Zyklus-Zeile, hinter dem Tagesziel), Dashboard-Kachel (eigene Zeile unter dem Tagesziel), Statistik-Fenster (eigene Zeile der Übersicht, ausführlich mit „Tag k von D“ und „aktuell n %“); im Zeitplan grüner Haken `check_circle` + „Im Zeitplan“ in `--rh-success` + Soll-Anteil klein, dahinter NEUTRAL „Zeitplan: noch 12 bis 57 %“ ohne Warnfarbe; Haken + Text brechen nie auseinander (5.12, 8.1) | Das Tagesziel sagt nur, ob das Minimum von HEUTE geschafft ist; ob man insgesamt dort steht, wo man am heutigen Tag des Zyklus stehen soll, stand nirgends | Nutzerwunsch 18.11.2026 („neben x pro tag für fertig auch noch ein checkmark haben wenn ich % der gesamtpuzzles passend zum aktuellen tag hab (und in statistik oben ausgewiesen noch x puzzle bis z.b. 55% erfüllt)“) |
| 2026-11-18 | 0.993.0 · Woodpecker | Tagesziel ohne Statistik-Fenster: geteilter Baustein `app-woodpecker-daily-goal` im Löser-Kopf (letzte Angabe der Zyklus-Zeile), auf der Dashboard-Kachel (eigene Zeile unter der Frist) und im Statistik-Fenster (ersetzt dort „Nötig je Tag: n (offen ÷ Resttage) · Heute: n“); offen leise „Heute: 23 von 45“, erreicht grüner Haken `check_circle` + „Tagesziel erreicht“ in `--rh-success` + Zahl klein, Zyklus 1 nur „Heute: n“; das Soll ist über den Tag fest (5.12, 8.1) | Ob das heutige Minimum geschafft ist, stand nur im Statistik-Fenster, und die Soll-Zahl dort sank mit jeder gelösten Aufgabe — „erreicht“ gab es nicht | Nutzerwunsch 18.11.2026 („oben auch ohne statistik visualisieren, wenn ich heute das notwendige minimum erledigt habe (sowohl im dashboard als auch wenn ich drinnen bin)“, „grüne checkmark oder so vielleicht“) |
| 2026-11-18 | 0.992.0 · Woodpecker-Löser | Statistik als modaler Inhalts-Dialog (760 px / 94vw) statt aufklappbarem Block in der Kontext-Card (löst die Einträge 0.957.0 und 0.958.1 ab): Knopf „Statistik“ (`bar_chart`) unter der Zyklus-Zeile; oben Übersicht in Lesegröße — Tabelle „Bisher“ gegen dieselben Aufgaben je früherem Zyklus (Zeit, Richtig), „Nötig je Tag: n (offen ÷ Resttage) · Heute: n“; darunter die bisherigen Abschnitte ohne Doppeltes; solange das Fenster offen ist, steht die Lösezeit und das Brett ist unkenntlich (Blur), Hauptknopf „Weiter lösen“ (5.12) | Die wichtigsten Zahlen standen mitten in einem langen Block in der Seitenspalte; beim Lesen lief die Uhr der Aufgabe weiter | Nutzerwunsch 18.11. |
| 2026-11-16 | 0.987.0 · Trainer-Notizbuch | Unterseite `/training-videos/notebook`: Themen „Sagt er immer wieder“ mit Häufigkeit, Eröffnungsempfehlungen mit Mini-Brett + Repertoire-Satz, alle Notizen als Kategorie-Reiter (Chip-Liste mit Anzahl) je Stunde, Aufklapper „▶ anhören“/„Rohzitat“ je Notiz (8.1) | Trainer-Aussagen stundenübergreifend nachschlagen statt Stunde für Stunde | Auftrag der betreuenden Sitzung 16.11. |
| 2026-11-16 | 0.986.0 · Trainerstunden | Neue Seiten `/training-videos` (Liste + Suche), Stunde (Video + Brett + Segmentliste, Liste folgt dem Video), Nachspielen (Zug finden, Hinweis/Auflösen/Überspringen, Ausschnitt-Player „Erklärung hören“ mit „nur Ton“, im E-Ink-Modus vorgewählt) und die Karte „Trainerkommentar“ an der eigenen Partie, getrennt von der Engine-Erklärung (8.1) | Erste Video-Seite der App; Trainer- und Engine-Aussagen dürfen nicht verwechselt werden; E-Ink zeigt bewegtes Bild nur verschmiert | Auftrag der betreuenden Sitzung 16.11. |
| 2026-11-15 | 0.983.0 · Dashboard/Menü | LeagueHub-Kachel (8.1) als dritte Ausnahme in `DEFAULT_VISIBLE`, nur mit `league.view`; Knopf und Menüeintrag „LeagueHub“ (Community, nach „Turniere“) mit `open_in_new` | Wer Zugriff hat, soll LeagueHub ohne „Anpassen“ und ohne Adresse zu kennen erreichen; das Symbol kündigt den Wechsel der Oberfläche an | Nutzerwunsch 15.11. |
| 2026-11-15 | 0.984.0 · Zusammenfassung | ⋮ im Kopf der Zusammenfassung (8.1): „Zur Partie“, „Link teilen“, „Anonym teilen“, „Teilen-Link widerrufen“; unter 600 px ⋮ oben rechts neben den Namen und „Zur Partie“ nur im ⋮; anonymer Link zeigt „Weiß – Schwarz“ ohne Wege zur Partie | Teilen der Zusammenfassung fehlte auf der eigenen Seite; anonym = ohne Spielernamen, serverseitig | Wunsch User 15.11. |
| 2026-11-15 | 0.980.0 · Zusammenfassung | Links im Text (Beispielpartien aus dem Explorer): Akzentfarbe, durchgezogen unterstrichen (Züge bleiben gepunktet), fett/kursiv nur um den ganzen Link; Meisterpartie im selben Tab, lichess.org in neuem Tab. Seite „Meisterpartie“ (`/explorer/game/masters/:id`): eine Spalte ≤ 720 px, Kopfkarte (Spieler mit Elo, Ergebnis, darunter „Meisterpartie · Turnier · Ort · Jahr“ in on-surface-variant) und darunter das Brett der Zusammenfassung unverändert; unbekannte Partie = Leerzustand `link_off` mit Weg zur Startseite, Explorer weg = Ladefehler mit Wiederholen (8, Partie-Zusammenfassung) | Wunsch 15.11.: Beispielpartien „am besten mit einem Link“; lokale Meisterpartien gibt es auf lichess.org nicht | User über die betreuende Sitzung |
| 2026-11-14 | 0.975.0 · E-Book-Leser | Lösen (8, Brett-Leiste): Gegnerzug wird vorgespielt, Brett aus Löser-Sicht, Statuszeile nennt die Farbe; ohne bestimmbare Löserseite kein Modus-Knopf „Lösen“, unter „Ansehen“ eine leise Grundzeile mit Glühbirne für die Buchlinie (5.4) | Meldung 14.11.: Löser spielte die Seite, die mattgesetzt wird („Alekhine: Move by Move“, S. 154) | User über die betreuende Sitzung |
| 2026-11-14 | 0.973.0 · Zusammenfassung | Übersicht „Empfohlene Übungen“ (Überschrift, Stellen, Karten, Buchangaben, Löser, Handy-Blatt) entfällt; „Taktiken trainieren“ bleibt als einzelner Aktionsblock am Textende: Trennlinie `--mat-sys-outline-variant` + 24 px Abstand statt Überschrift, ≤ 75ch (8, Partie-Zusammenfassung) | Wunsch 14.11.: „train am ende der summary gefällt mir, aber übersicht darüber kann weg“; ohne Übersicht klebte der Knopf sonst am letzten Absatz | User über die betreuende Sitzung |
| 2026-11-14 | 0.972.0 · Zusammenfassung | „+“ (Stellung markieren) als sechster Knopf der Brettleiste am Seitenbrett und im Blatt, hinter dem Engine-Knopf (5.12); ≤ 480 px Nebenknöpfe 36 px wie Partieseite/Analysebrett | Wunsch 14.11.: „summary um den (+) knopf erweitern“; gemessen 320/390 px: Leiste = Brettbreite, kein Seiten-Scroll | Nutzerwunsch |
| 2026-11-14 | 0.969.0 · Fehler nachspielen | Partieseite im Training (8.1): nur Brett + Trainer — Zugliste, Auswertung, Repertoires und Meisterpartien ausgeblendet; Trainer ab 1280 px als Spalte rechts neben dem Brett (≤ 680 px, brett-hoch, scrollt in sich), am Handy unter dem Brett; Leertaste = „Nochmal“, Tastenname im Tooltip | Am PC rutschte der Trainer unter dem Brett aus dem Bild, daneben standen drei Spalten, die im Training niemand braucht | Wunsch User 14.11. |
| 2026-11-14 | 0.967.0 · Zusammenfassung | „Taktiken trainieren“ unter den Empfohlenen Übungen (5.12): Sekundärknopf `school` + leise Hinweiszeile, nur angemeldet mit Kurs-Zugang, springt in den Kurs-Löser auf das Kapitel der Partie | Wunsch 14.11.: Link „Taktiken trainieren“, Kurs „Persönliche Taktiken“ mit einem Kapitel je Partie | User über die betreuende Sitzung |
| 2026-11-14 | 0.968.0 · Zusammenfassung | „Taktiken trainieren“ unter den Empfohlenen Übungen (5.12): Sekundärknopf `school` + leise Hinweiszeile, nur angemeldet mit Kurs-Zugang, springt in den Kurs-Löser auf das Kapitel der Partie | Wunsch 14.11.: Link „Taktiken trainieren“, Kurs „Persönliche Taktiken“ mit einem Kapitel je Partie | User über die betreuende Sitzung |
| 2026-11-14 | 0.963.0 · Zusammenfassung | „Die Partie“ als verschmolzener Fließtext (5.12): Partiezüge fett im Text, Varianten in Klammern kleiner/kursiv/gedämpft, Zugzeichen grün/rot aus den Tokens, Zug am Brett mit Akzentfläche; der Abschnitt „Zusammenfassung“ entfällt in neuen Texten, die eingesetzte Zugliste bleibt nur für alte | Wunsch 14.11.: „ich mag nicht einfach die zugliste aufgelistet bekommen sondern es soll die partie mit dem ganzen ersten block gemerged werden“ (Mockup abgenommen) | User über die betreuende Sitzung |
| 2026-11-13 | 0.960.0 · Zusammenfassung | Abschnitt „Empfohlene Übungen“ (5.12): Stellen der Partie mit Zugnummer + Grund, Aufgaben als Karten mit Brett, drei Stellen offen, Lösen im Abschnitt bzw. als Blatt; ohne Stellen kein Abschnitt | Wunsch 13.11.: „am ende eine kleine sammlung von empfohlenen übungen … direkt auf der seite lösbar“; „erzwinge keine motive/aufgaben“ | User über die betreuende Sitzung |
| 2026-11-13 | 0.962.0 · Zusammenfassung | Empfohlene Übungen: Buchbeispiele vor Lichess, Quellzeile (Titel · Autor · Kapitel/Seite) als Link in den Leser, „Beispiel im Buch“ ohne Löser | Wunsch 13.11.: „wenn du in büchern das motiv findest dann sind beispiele aus dem kapitel > allgemeine probleme“; „ja bau den buch-teil“ | User über die betreuende Sitzung |
| 2026-11-13 | 0.959.0 · Zusammenfassung | Block „Die Partie“ hinter dem Abschnitt „Zusammenfassung“ (ganze Zugfolge, Zugpaare ohne inneren Umbruch, Zug am Brett hervorgehoben, Ergebnis am Ende); unter 900 px öffnet ein Zug-Klick das Brett als Blatt (5.6) mit Zugliste und Engine statt zum Seitenende zu scrollen; Engine-Knopf `memory` am Seitenbrett | Wunsch 13.11.: „die zusammenfassung auch die ganze partie abbildet … zum durchklicken“; „am mobile … nicht zum ende springen sondern board modal darüber + zugliste darunter + freizug mit engine“ | User über die betreuende Sitzung |
| 2026-11-10 | 0.958.1 · Woodpecker-Löser | Statistik-Umschalter als kompakter `mat-stroked-button` in eigener Zeile unter der Zyklus-Zeile (Symbol + Zustand: „Statistik anzeigen“/„Statistik ausblenden“, 44 px bei grobem Zeiger) statt Textlink am Ende der `.rh-dots`-Zeile; zweiter Knopf „Statistik ausblenden“ am Ende des aufgeklappten Blocks, danach Fokus + `scrollIntoView` auf den oberen Knopf (5.12) | Nutzer fand den Umschalter nicht: „wie blend ich die statistik wieder aus?“ – „nein da steht nichts“ | User über die Sitzung „woodpecker“ |
| 2026-11-10 | 0.958.0 · Woodpecker | Dashboard-Kachel „bereit“: „Zyklus N starten“ startet direkt und springt in den Löser (Spinner im Knopf, Fehler als Snackbar); Übersicht: genau EIN aktives Training, ⋮ „Archivieren“ mit Rückfrage, „Neues Training“ mit Archiv-Hinweis im Dialog und Knopf „Archivieren und starten“, zugeklappter Abschnitt „Archiv (N)“ mit kompakten Karten, ⋮ „Wiederherstellen“ (gesperrt mit Grund neben einem aktiven) und „Löschen“; kein „+N weitere“ auf der Kachel (8.1) | Nutzerentscheidungen 10.11.: Knopf soll den Zyklus direkt starten; „soll nur ein Woodpecker geben – für einen neuen muss ein alter archiviert werden“ | User über die Sitzung „woodpecker“ |
| 2026-11-10 | 0.957.0 · Woodpecker-Löser | Ganze Statistik standardmäßig eingeklappt, Textknopf „Statistik“ am Ende der Kopfzeile (aria-expanded, je Gerät gemerkt); aufgeklappt die drei Zeilen + ausführliche Statistik in benannten Abschnitten (Dieselben Aufgaben, Wechsel, Hochrechnung, Tipps, Verlauf bzw. Je Tag, Sorgenkinder), Tabellen im eigenen Scrollkasten (5.12) | Wunsch 10.11.: „umfangreiche statistik … die gleichen puzzle haben letztes mal 2h gebraucht“, „soviel mit sovielen hints … muss nicht immer da sein“, „Statistik standardmäßig eingeklappt → ausklappbar“ | User über die Sitzung „woodpecker“ |
| 2026-11-10 | 0.956.0 · Woodpecker-Löser | Statistik des laufenden Zyklus in der Kontext-Card (5.12): Kennzahlzeile gelöst/Quote, ohne/mit Tipp, offen, Ø; Hochrechnung (Restzeit, nötig je Tag, Tempo, voraussichtliches Ende vs. Frist; Zyklus 1: ≈ Satz bis zur Frist); Vorzyklus zum Vergleich — leise, höchstens drei Zeilen unter dem Fortschritt | Wunsch 10.11.: „im Detail … gehen mir die Stats ab – wie viel gelöst, wie viel mit Hint, Hochrechnung“ | User über die betreuende Sitzung |
| 2026-11-10 | 0.955.0 · Dashboard | Woodpecker-Kachel (8.1): laufendes Training mit Zyklus, Fortschritt, Frist und genau einer Aktion je Zustand; zweite Ausnahme in `DEFAULT_VISIBLE` nach dem Muster der angepinnten Kurse (nur mit eigenen Daten sichtbar, sonst nur im Anpassen-Modus) | Wunsch 10.11.: „Woodpecker braucht ein Panel auf dem Dashboard“ | User über die Sitzung „woodpecker“ |
| 2026-11-10 | 0.954.0 · RookHub `/games` | Zusammenfassungs-Symbol je Zeile (fertig = Icon-Link `article`, offen = Sanduhr ohne Knopf, fester Platz, Aktionsspalte 128 px); Turnier als dritte Zeile unter den Namen (gekürzt + Tooltip, alle Laschen außer bei Online-Partien); „Nur meine Partien“ als Häkchen unter dem Suchfeld (`?mine=1`); Partiekopf einer eigenen Partie zeigt den Stand der verbundenen Vereins-Zusammenfassung (Sanduhr/Link) statt „anfordern“ | Stand ohne Öffnen jeder Partie sehen; hochgeladene fremde Vereinspartien ausblenden; Turnier ohne Öffnen | Wunsch 10.11. über die betreuende Sitzung |
| 2026-11-10 | 0.953.0 · Admin „Engines“ | Hinweis-Karte oben nur bei zutreffenden Hinweisen (Symbol + Satz); Engine-Karten je Maschine unter einem Aufklapper-Kopf (Knopf mit `aria-expanded`, ≥ 44 px, Kennzahlen als `.rh-dots`, Zeitplan-Zeile), Zustand je Betrachter in localStorage; Token-Tabelle im Scrollkasten | Wunsch 10.11.: Übersicht Tokens, Zeitplan, kN/s normal/Schonzeit, „was dir sonst noch einfällt“ | User über die betreuende Sitzung |
| 2026-11-10 | 0.951.0 · Admin „Engines“ | Hintergrund-Zuordnung je Engine und Konto umschalten: Zeile mit Zustand als Satz + Symbol, `mat-stroked-button` nennt Handlung und Konto, ohne Rückfrage, Gruppe gesperrt beim Speichern (5.4) | Wunsch 10.11.: „lass mich … hier auch warten ob hintergrund oder nicht“ | User über die betreuende Sitzung |
| 2026-11-10 | 0.950.0 · Runde d10 | 41 Funde des Volllaufs 09.11. (5 Rollen × 4 Breiten × hell/dunkel): „Seite nicht gefunden“ wartet höchstens 6 s auf die Versionsprüfung und prüft den Service Worker nur, wenn einer die Seite steuert (5.10); Merksätze mit automatischer Zeilenhöhe; Partiekopf: Original/Teilen nur im ⋮, „Fehler nachspielen“ als Hauptknopf nach der Analyse, Titelspalte ≥ 280 px, „Ohne Engine“ am Handy nur im ⋮ (5.5, 8.1); Zusammenfassungs-Karte mit 16-px-Polster, `.empty-state`, Sperrkarte bei 403, „Zusammenfassung anfordern“ als Hauptknopf im Leerzustand; SanPipe in Tiefe-Analyse-, Verlauf- und Vergleichs-Dialog sowie E-Book-Zugliste (5.14); E-Book-Partiekopf mit Locale-Datum und „½–½“ statt roher PGN-Werte (5.13); Zugbaum-Hinweis als ? statt Dauertext, Engine-Hilfe als ? statt ⓘ (5.11); Grund für gesperrtes „Vergleichen“ einmal in der Knopfleiste (5.6); Schlagwort-Chips ≥ 44 px Trefferfläche (7); E-Books: Sprach-Chips nur einer gewählt, Karten zählen nur Originaldateien, im Auswahlmodus ein gefüllter Knopf; Abweichungs-Trainer: „deines Gegners“ (Genitiv-Schlüssel), `app-load-error` mit „Erneut versuchen“, Schwelle als `mat-select`; Datum/Uhrzeit-Felder gleich hoch; „(optional)“/„(freiwillig)“ als Hinweis statt im Label (5.6); Favoriten „Merken/Gemerkt“ statt „Lieben“; Woodpecker-Grund in der Knopfleiste, „nicht gefunden“ ohne Brett; LeagueHub: „Link ungültig“ mit Weg zurück, Kandidaten-Raster `align-content: start`, Wartezeile ohne doppelte Abblassung; Turnier: Merken überall gefüllt (8.2), Ergebnisse mit Dezimalkomma, Paarungskarten-Nummer in on-surface-variant, Melden-Dialoge mit einem Satz + ?, typografische Anführungszeichen; KidHub Figurenwahl ≥ 44 px; ClubHub Datum einmal als TT.MM.JJJJ | Design-Durchsicht d10 (Prüfseite, vom User bestätigt; 3 Funde „Nicht beheben“: Zielpunkte dunkle Felder, „+“-Fenster-Grund, Sperrgrund Tablet) | d10-* |
| 2026-11-10 | 0.949.0 · RookHub `/games` | Laschen „Alle / Online / Am Brett“ (`mat-tab-nav-bar`, Wahl in `?kind=`, Zahl je Lasche), leere Lasche als ein Satz statt Leerkarte | Wunsch 10.11.: „unterscheidung … allgemeine saved games, online games, otb games“ | User über die betreuende Sitzung |
| 2026-11-10 | 0.946.0 · Admin „Engines“ | Admin-Reiter mit Zustands-Pillen (Symbol + Text), Karten „Warteschlange“/„Durchsatz“ mit Tabellen, die auch am Handy Tabellen bleiben (`min-width` + `.table-scroll`), darunter eine Karte je Engine im Raster (≥ 420 px Spalte); Offline-Engines eingeklappt; Auffrischen 15 s nur bei sichtbarem Tab | Wunsch 10.11.: Übersicht der registrierten Engines, Hintergrund, Warteschlange, wer rechnet was, Durchsatz | User über die betreuende Sitzung |
| 2026-11-10 | 0.943.0 · LeagueHub | Partieformular hochladen: je weiterem Foto Beschriftung „Seite N“ / „weiteres Foto von Seite N“, Umschalter „Neue Seite \| Dieselbe Seite“ (`.seg`) und „↑“; Galerie-Mehrfachauswahl zuerst „nächste Seite“ | Formular 113: zwei Blätter landeten als eine Seite (verkehrt herum), die Wahl war nach dem Hinzufügen nicht mehr sichtbar | Vorfall 10.11., Auftrag des Users über die betreuende Sitzung |
| 2026-11-09 | 0.941.0 · LeagueHub | Prognose: Umschalter „Gegner \| Eigene Aufstellung“ als `.seg` über dem Prognose-Teil (unter den Paarungen, 44 px am Handy); nur angemeldet, weg auf Teilen-Links, bei spielfrei und gesperrt. In der eigenen Sicht heißt die Farblegende „Eigene Mannschaft hat …“, die Teilen-Knöpfe der Prognose fehlen | Wunsch 09.11.: eigene Prognose je Runde sehen | User |
| 2026-11-09 | 0.938.0 · Link-Vorschau | Vorschaukarten (1200×630) für geteilte Partie, Stellung, Rekonstruktion, Repertoire-Linie, Aufgabenblatt, Puzzles, Wochenpost und LeagueHub-Begegnung/Ligapartie: Diagramm links, rechts Kicker/Titel/Untertitel in Marken-Farben (RookHub 3.1 dunkel, LeagueHub 8.4 mit rotem Balken), Wortmarke unten rechts, Schrift DejaVu Sans; Puzzles aus Löser-Sicht ohne Lösung | Wunsch 09.11.: „für alles, was öfters geteilt wird, passende Info-Vorschaubilder“ | `docs/api/link-vorschau.md`, `OgImageService.Cards.cs` |
| 2026-11-09 | 0.929.0 · Zusammenfassung | „Empfohlene Literatur“ als umrandete Zeilen (Titel, Autor, Begründung, Textknopf „Nicht mehr vorschlagen“ → Zeile bleibt mit „Rückgängig“); wartende Anforderung in der Kopfzeile nur kurz, Fortschritt hinter (i)-Tooltip (auch per Antippen) | Wunsch 09.11.: Literatur je Fehler; langer Satz quetschte die Spielernamen | User |
| 2026-11-09 | 0.917.0 · Merksätze | Merksatz unter Erklärungen kursiv mit fettem „Merksatz:“, dahinter (i) (`info_outline`, 18 px) klappt Buchstellen auf (Autor — Titel, Stelle, Zitat als Blockzitat; Link nur bei Zugriff). Seite `/maxims`: Karte ≤ 860 px, Kategorien als h2, Sätze als `mat-expansion-panel` (multi), Inhalt „Wann er passt“ + „Bücher“ | Wunsch 09.11.: „(i) mit Verweis auf die Bücher, am besten mit direktem Link“; „Link, wo die Merksätze aufgelistet sind, aufklappbar“ | User |
| 2026-11-09 | 0.916.0 · Fehler nachspielen + Zusammenfassung | Züge in der Erklärung des Zugvergleichs als Textknöpfe (`.mv`, Akzentfarbe, gepunktet unterstrichen, Hover-Fläche); Klick lädt die Folge in die Trainings-Analyse der Seite. „Neu anfordern“ der Zusammenfassung nur auf deren Seite, Partie-Kopfzeile nur Link | Wunsch 09.11.: „die lines in der erklärung klickbar wäre toll“; „rewrite summary … muss nicht so prominent sein“ | User |
| 2026-11-08 | 0.908.0 · Fehler nachspielen | Zugvergleich Partiezug ↔ bester Zug unter dem Urteil (8.1): zwei Zeilen mit Bewertung + Engine-Linie, Begründung, Textknopf zur Vergleichsseite; laufend eine leise Zeile, sonst nichts; Vergleichsseite mit `?clubGame=` ohne Verlauf und ohne „geht nicht“ | Wunsch 08.11.: „für diese Fehler auch immer gleich den Fehlzug mit dem besten Zug vergleichen“ | User |
| 2026-11-08 | 0.904.0 · Glocke | Neue Glocken-Typen „Analyse fertig“ (`insights`, Link auf die eigene Partie) und „Formular wartet auf Freigabe“ (`pending_actions`, Kategorie Admin); ein Glocken-Ziel mit absoluter Adresse (LeagueHub) öffnet per Seitenwechsel statt über den Router (`openNotificationLink`) | Wunsch 08.11.: „informier ihn via glocke wenn fertig tief analysiert“, „gib mir einen Glockenping“ bei wartender Freigabe — die Freigabe liegt in LeagueHub, einer anderen Oberfläche | User |
| 2026-11-08 | 0.902.0 · Formular-Leser | Wartende Einlesung zeigt „Platz N in der Warteschlange“ statt des Nachsatzes, sobald andere davor stehen; dann kein Warnhinweis nach 15 min (5.10) | Zwei Formulare zugleich: das zweite zählte nur „wartet“ hoch und sah nach Ausfall aus | Nutzerwunsch 08.11. |
| 2026-11-08 | 0.900.0 · Partieseite + Analysebrett | Partieseite = „Mit Engine“; Kopfzeile dort „Ohne Engine“ (`mat-stroked-button`, `visibility_off`, vorn in `.header-actions`); im Analysebrett führt „Mit Engine“ mit `?game=` zurück zur Partieseite | Wunsch 08.11.: „Mit Engine → club-games/236, Ohne Engine → …?blind=1“ | User |
| 2026-11-08 | 0.898.0 · Analysebrett | Partie immer im Linien-Baum; Kopf-Knopf „Ohne/Mit Engine“ schaltet auch dort den Modus, Dialog = nur Startmodus | Wunsch 08.11.: „zwischen den beiden Modi einfach wechseln können“ | User |
| 2026-11-07 | 0.895.0 · Analysebrett | Kopf-Schalter „Ohne Engine“/„Mit Engine“ (`.header-actions`), führt `?blind=1` in der Adresse mit | Wunsch 07.11.: „einfacher Weg zwischen /analysis?blind=1 und /analysis zu wechseln“ | User |
| 2026-11-07 | 0.893.0 · Repertoire-Trainer | Kommentar-Formen nur noch am Linienende (Schlussstellung + Nachbetrachtung); Schalter „Kommentare zeigen“ (Taste K, je Gerät) in `.trainer-actions`, Kommentare der letzten Züge als Kontextkarte ohne Halt | Nutzerwunsch 07.11.: Formen während des Spiels stören, Kommentare auf Wunsch auch beim Abfragen | Wunsch des Users über die betreuende Sitzung |
| 2026-11-07 | 0.892.0 · Repertoire-Trainer + Spielerkarte | `.opponent-note` (Partien des Gegners zur Stellung, Umschlag warn), Abweichungs-Trainer als eigene Seite im Trainer-Aufbau, Karte: Rahmenknopf „Abweichungen trainieren (N)“ neben dem Anlegen-Knopf + aufklappbare Liste | Nutzerwünsche 07.11.: „trainiere abweichungen“, „meldung ab wann ich von gespielten partien abgewichen bin“ | Wunsch des Users über die betreuende Sitzung |
| 2026-11-07 | 0.889.0/0.890.0 · Repertoire-Trainer | „Linie pausieren“ neben „Überspringen“ (Snackbar mit Rückgängig, Hinweis `.paused-note`); Nachbetrachtung im „Linie fertig“-Kasten: Durchklicken, Engine-Schalter, quere Bewertungsleiste, Analysebrett-Link | Nutzerwünsche 07.11.: „pause line“, „durch die züge klicken und die engine zuschalten“ | Wunsch des Users über die betreuende Sitzung |
| 2026-11-07 | 0.886.0 · Repertoire-Trainer | Fehlzug bleibt rot stehen bis „Nochmal“/Tippen (Brett gesperrt); Zeile „schon n× falsch“ nur mit Daten; Aktionszeile `.trainer-actions` (Rahmenknöpfe „Tipp“ mit Stufenbeschriftung, „Linie überspringen“), Tipp-Markierung grün; Tipp-Zähler in `--rh-hint`; Chessable-Textlink hinter dem Linienlabel (8.1) | Nutzerwünsche 07.11.: „stellung stehen lassen“, „wie oft der schon falsch war“, „hintfunktion“, „button skip line“, „link zur chessable line“ | Wunsch des Users über die betreuende Sitzung |
| 2026-10-30 | 0.881.0 · E-Book-Baum | E-Book-Brett: Modus „Baum“ (8.1) — Schrittleiste + „Als Repertoire speichern“, Weg ab der Grundstellung als Zugfolge, Fortsetzungen als Zeilen mit „n Linien“; Speichern-Dialog 440 px mit Umschalt-Paaren für Umfang und Farbe | Eröffnungsbücher sind keine Aufgabenbücher — Linien durchklicken und als Repertoire mitnehmen | Nutzerwunsch 30.10. (Prod #1071 „Danish Dynamite“) |
| 2026-10-30 | 0.880.0 · Runde d9 · Dialoge, Analyse, LeagueHub, Turnier | Dialogfelder mit `mat-hint` 12 px Abstand zum nächsten Feld, Karten mit Outline-Feld in Zeile 1 oben 20 px (5.2/5.6); „optional“ als Hinweis; Grund am gesperrten Teilen-Knopf; Roast ohne Analyse bietet „Partie analysieren“; QR-Ruhezone 4 Module; ☰-Symbole nur an externen Links, Rechtslinks zuletzt (5.5); Bewertungsleiste fluchtet mit dem Brett; LeagueHub-Paarungen am Handy ohne Abzeichen-Platzhalter, „1 : 0“ geschützt, gesperrter Knopf `not-allowed` + Grund (8.4); Turnier: Region ohne Platzhalter, gekürzte Namen mit „…“, Mannschaftsdialog `autoFocus: 'dialog'` (8.2) | Hinweise klebten am nächsten Label, Sackgassen-Dialoge, gesperrte Knöpfe ohne Grund, QR ohne Ruhezone, 147 px hohe Paarungszeilen, „- (AUT)“ | UI-Sweep d9 (d9-rk-*, d9-l-*, d9-t-*) |
| 2026-10-30 | 0.880.0 · Runde d9 · E-Books | Regal-Titelbild `contain` statt `cover`; Gast-Banner ein Satz, am Handy einzeilig; Leser unter 1100 px: Inhalt/Schrift/Zoom im ⋮, Titel mit Mindestbreite, angedockt für Gäste nur „Anmelden“; Kapitelzeile am Handy ohne Balken: Name `flex: 1 1 0`, ⋮ in Zeile 1 (5.5) | Titel/Autor im Titelbild abgeschnitten; Regal am Handy bei 43 % Vorlauf; Lesertitel am Tablet „Pro…“; d8-Fix brach das ⋮ weiter allein um (Name-Grundbreite calc(100% − 9rem)) | d9-rk-ebook-cover-beschnitten, d9-rk-ebook-anon-handy-banner-vorlauf, d9-rk-reader-titel-abgeschnitten, d9-rk-kapitelzeile-leerraum-handy |
| 2026-10-29 | 0.877.2 | E-Books: Sortierung und „Meine Uploads“ auf jeder Breite hinter „Filter ▾“ (vorher ab 600 px in der Zeile); aktives „Meine Uploads“ zugeklappt als Chip | Nutzerwunsch 29.10.: „my uploads gehört auch in filtercomponente“, „sort by auch in filter“ | Nutzer |
| 2026-10-29 | 0.877.0 | E-Books: Schlagwörter, Sprache und Elo-Spanne auf jeder Breite in EINER Filter-Komponente hinter „Filter ▾“ (Zahl der aktiven Filter, zugeklappt Chips), Sortierung/„Meine Uploads“ ab 600 px weiter in der Zeile; Schlagwörter in der Oberflächensprache beschriftet und danach sortiert; leise Gesamtzeile „N Bücher · M Dateien (Formate)“ über dem Regal | Nutzerwunsch 29.10.: „versteck die tags in einer filterkomponente“, „tags müssen mehrsprachig sein“, Gesamtmenge passend zur Filterung | Nutzer |
| 2026-10-29 | 0.876.0 · Buch-Übersetzung | Leser: Sprachschalter als `translate`-Symbolknopf mit Menü Original/Englisch (aktiv = Primärfarbe), je Gerät gemerkt; Regal: Abzeichen `translate` + „EN“; Verwalter-Übersicht als 560-px-Dialog aus dem Bibliotheks-⋮ (8.1) | Bücher werden ins Englische übersetzt — umschalten muss im Leser ohne neue Leiste gehen | Nutzerwunsch 29.10. |
| 2026-10-30 | 0.879.2 · Leser am Handy | Sprachschalter steht am Handy in der Titelzeile (Zurück · Titel · Sprache · ⋮), nicht allein in einer dritten Zeile; EPUB-Zugtabellen mit Figurinen-Bildern werden kompakt gesetzt wie reine Text-Zugtabellen | Fund UI-Sweep 29.10. | ui_design_interface |
| 2026-10-29 | 0.878.0 | Runde d8, RookHub-Dialoge: Grund eines gesperrten Dialogknopfs global in `styles.scss`, schrumpft statt die Knöpfe umzubrechen, eigene Zeile bei Knopf davor (5.6); Sammlungs- und PGN-Dialog nennen den Grund; Hinweistexte aller Dialoge on-surface-variant (Wache `dialog-hint-contrast.spec`); Serien-Verteiler ein Satz + ?; Zeitpunkte als Datum + Uhrzeit `app-date-time-fields` statt `datetime-local` (5.13); Kapitelzeit-Felder als Outline-Felder (5.8); Teilen-Dialog fokussiert „Kopieren“; Zeitkarte unten 8 px weniger Polster vor Textknöpfen (5.2); Auge im Kalkulieren in einer Flex-Zeile neben dem Hinweis | Hauptknopf allein in Zeile 2, gesperrte Knöpfe ohne Grund, doppelt abgeblasste Hinweise, US-Datum mit 12-h-Uhr in der deutschen Oberfläche, 12,8-px-Zahlenfelder, abgeschnittener Link, unten mehr Luft als oben, Auge auf der Grundlinie | UI-Sweep d8: d8-rk-dialog-aktionen-umbruch, d8-rk-dialog-aktionen-zweite-zeile, d8-rk-ausgabe-dialog-grund-umbruch, d8-rk-sammlung-speichern-ohne-grund, d8-rk-sammlung-dialog-speichern-ohne-grund, d8-rk-pgn-dialog-hochladen-ohne-grund, d8-rk-dialog-hinweis-kontrast, d8-rk-serien-verteiler-hinweis-lang-klein, d8-rk-ausgabe-datetime-us-format, d8-rk-kapitelzeit-eingabefelder-klein, d8-rk-kalk-kapitelzeit-felder-nicht-outline, d8-rk-share-url-feld-abgeschnitten, d8-rk-zeitkarte-polster-unten, d8-rk-hinweiszeile-auge-versetzt |
| 2026-10-29 | 0.878.0 | Runde d8, RookHub: ☰-Untermenü am Handy blendet die Menüs darunter aus (5.5); Leerzustand im Dialog ohne Seitenpolster, linksbündig (5.10); Hilfe-Symbol immer ? (5.11); „Stellung korrigieren“: unter 26 rem Zeilenbreite „Weiß | Schwarz“ statt „… am Zug“ (Langtext als `aria-label`), Werkzeugzeile in einer Zeile; Kapitelzeilen ohne Balken am Handy: Linienzähler vor dem ⋮, 5,5 rem rechtsbündig; „Roast my game“ in de/hr/hu übersetzt („Partie roasten lassen (KI)“); Engine-Tempo in vollen Zahlen „Stellungen pro Sekunde“ statt kN/s | zwei Menüflächen versetzt übereinander, ein Satz in ≈ 90 px Leere, ⓘ neben ?, Drehen und ⋮ allein in Zeile 2 (d7 nicht behoben), ⋮ je Zähler anders versetzt, englischer Menüeintrag, Erklärung mit der Einheit, die sie erklären soll | UI-Sweep d8: d8-rk-konto-menue-doppelt, d8-rk-verlauf-leerzustand-luftig, d8-rk-lochfinder-hilfe-symbole-uneinheitlich, d8-rk-stellung-korrigieren-mobil-symbolzeile, d8-rk-kapitel-menue-spalte-versetzt, d8-rk-partie-menue-roast-englisch, d8-rk-engine-tooltip-kn-jargon |
| 2026-10-29 | 0.878.0 | Runde d8, LeagueHub + Turnier: „Interessante Stellungen:“ unter Brett und Steuerung statt im Rollbereich der Zugliste; Reiter aktiv auch mit Query-Parametern; jedes mat-menu `lh-menu`, „+“-Fenster `panelClass: lh-dialog` (LeagueHub-Fläche); Prozent mit geschütztem Leerzeichen; Turnier-Dialogtitel als `mat-dialog-title`, Teilen-Link aus Tokens mit „…“, Weiterscroll-Schatten `rh-scroll-hint`, ein ⓘ je Zeile | Nachprüf-Lauf 29.10. (d8) | d8-l-*, d8-t-* |
| 2026-10-28 | 0.869.5 | LeagueHub-Brettpaarungen am Handy: eigener Container `.pairings-wrap`, unter 480 px Namen umbrechend, Elo in Zeile 2, Abzeichen/Analyse/⋮ gestapelt, Analyse und ⋮ 44 × 44 px (8.4) | Tabelle 461 px breit, Analyse-Symbol und ⋮ außerhalb des Bildes, Seite scrollte waagerecht | UI-Sweep 20261028_1906_lh-brettmenue |
| 2026-10-28 | 0.869.0 | Runde d7, Stellung korrigieren, Datenschutz, Texte: Dialog „Stellung korrigieren“: Abbrechen (`mat-button`, ohne ✕) und Übernehmen (`mat-flat-button`) in `mat-dialog-actions`, Brett und Figurenleisten an der Fensterhöhe bemessen (`--ps-board-size`), Werkzeugzeile in voller Breite; Stellungs-Editor: „Grundstellung“/„Brett leeren“ (`layers_clear`) beschriftet im ⋮ statt loser Symbole; Datenschutz RookHub/LeagueHub/ClubHub unter 1440 × 900 ab dem dritten Abschnitt zugeklappt (8.6); Studienbuch ohne Startknopf „Sequenziell“ und ohne ▶ je Kapitel; Glossar „Schlagwörter“, „Lc0“ (6); E-Book-Tooltip „Modus – Erklärung“ ohne Quellnamen; Mehrzahl-Paar `ebooks.bulk.forCount/…One`; Markieren-Dialog 440 px, Aktionen in einer Zeile; Glocken-Abzeichen in niedrigen Fenstern mit höherer Spezifität | Knöpfe außer Sicht, ✕ wie Schließen aber destruktiv, Datenschutz am Laptop 12,8 und auf dem Boox 13 Bildschirme, zwei Startknöpfe, uneinheitliche Begriffe, Doppelpunkt-Kette, Klammer-Mehrzahl, Knopf allein in Zeile 2, Abzeichen −8 px | UI-Sweep d7: d7-rk-stellung-korrigieren-dialog-abgeschnitten, d7-rk-stellung-korrigieren-x-knopf-unklar, d7-rk-privacy-seite-zu-lang, d7-l-datenschutz-laptop-zu-lang, d7-rk-studienbuch-start-sequenziell, d7-rk-schlagworte-schlagwoerter-uneinheitlich, d7-rk-lc0-dialog-info-icon-abgeschnitten, d7-rk-ebook-brett-tooltip-jargon, d7-rk-gilt-fuer-ebooks-mehrzahlklammer, d7-rk-markieren-dialog-speichern-eigene-zeile, d7-rk-glocke-abzeichen-angeschnitten, d7-rk-revenge-leer-titelabstand, d7-rk-letzte-analysen-leertext-kontrast, d7-rk-verlauf-leertext-angemeldet, d7-rk-kurs-dialog-fliesstext |
| 2026-10-28 | 0.869.0 | Runde d7, Dialoge: Dialoge (5.6): erstes Formfeld unter dem Titel mit 8 px Luft (global, nur Dialoge mit Formfeld); dunkle Dialogfläche `surface-container-high` + 1 px `outline-variant`; Hinweistext im Dialog in on-surface-variant; gesperrter Knopf mit Grund in der Knopfleiste (Token „Erstellen“, Wochenpost „Anlegen“, Kalkulations-Ausgabe „Speichern“ + Pflichtfeld); Token-Bereich geschlossen als Kurzname (`mat-select-trigger`); Weiterscroll-Schatten als globale Klasse `rh-scroll-hint` (Woodpecker, Puzzle-Einstellungen); Kopfzeile mit ✕ polstert den Inhalt wie der schlichte Titel. Hilfe-? (5.11): U+00A0 + Symbol in `.rh-nowrap` (Installieren, Rekonstruktion, Aufgabenblätter, E-Books, Woodpecker, geteilte Links, Hintergrundjobs) | Label des ersten Felds halb abgeschnitten (Token, E-Book bearbeiten, Wochenpost, Neue Ausgabe, Kapitel hinzufügen), Dialog verschmolz dunkel mit der abgedunkelten Karte, Hinweis ≈ 3,1:1, gesperrte Knöpfe ohne Grund, „Extension (chess.com, lichess.org, Chess…“, ? allein in der Zeile trotz U+00A0 | UI-Sweep d7: d7-rk-dialog-erstes-feld-label-abgeschnitten, d7-rk-dialog-label-oben-abgeschnitten, d7-rk-ebook-dialog-titel-label-abgeschnitten, d7-rk-token-dialog-label-abgeschnitten, d7-rk-dialog-dunkel-kaum-abgesetzt, d7-rk-token-dialog-flaeche, d7-rk-dialog-hint-kontrast, d7-rk-gesperrter-knopf-ohne-grund, d7-rk-ausgabe-speichern-ohne-grund, d7-rk-token-bereich-abgeschnitten, d7-rk-install-hilfesymbol-allein-in-zeile |
| 2026-10-28 | 0.869.0 | Runde d7, Turnierseite + LeagueHub: Kalender am Handy höchstens 3 Einträge je Tag, nach Kalenderwochen gegliedert mit Sprungleiste (44-px-Chips); Mannschaftsfenster zeigt nur echte FIDE-Titel; Melde-Dialog mit kurzer Feldbeschriftung + Frage als Platzhalter, „Quelle vorschlagen“ statt „Hier eintragen“; Suchknopf nennt den Grund, solange er gesperrt ist; E-Ink-Umkreisregler mit sichtbarer Spur; LeagueHub-Übersicht ohne schweren „eigene Begegnung“-Rahmen, Sperrkarte beim Korrigieren spricht vom Korrigieren | Volllauf 28.10. (d7) | d7-t-*, d7-l-uebersicht-begegnungskarte-rahmen, d7-l-gate-korrigieren-text-passt-nicht |
| 2026-10-27 | 0.852.0 | LeagueHub: Marker als Abzeichen `lh-game-badges` („+“ Gold, „!!“ Türkis, dunkle Schrift, Zahl ab 2), eigener Platz statt am Ergebnis, Klick springt beim Nachspielen hin | Text hinter dem Ergebnis las sich wie ein zweiter Spielstand und verschob die Ergebnisspalte; ◆ und !! waren beide grün | Nutzerwunsch 27.10. (Vorschlag A+B+C) |
| 2026-10-26 | 0.848.0 | LeagueHub, interessante Stellungen: Marker „◆ n“ (`--rh-success`) an Partien, Sprungmarken als Textknöpfe unter der Zugliste, Punkt an markierten Zügen, Variantenstellung mit „Zurück zur Partie“; neue Seite „Übersicht“ (`/verein/uebersicht`) in den Aufstellungs-Karten (`lu-*`) | Grün = „+“-Markierung (wie der Knopf), Textknöpfe wie die übrigen Partie-Aktionen | Nutzerwunsch 26.10. |
| 2026-10-25 | 0.837.0 · E-Book-Brett Training | Auge (`visibility`) = aktuelle Stellung am eingefrorenen Brett ansehen (umschaltbar, nur ansehen, beim Lösen und Kalkulieren); Lösung zeigen = Glühbirne (`lightbulb`, aktiv in Primärfarbe) | Das Auge zeigte die Lösung — im Training will man aber zuerst die echte Stellung nach den gespielten Zügen sehen | Nutzerwunsch 25.10. |
| 2026-10-21 | 0.817.0 · Formular-Leser | Wartezeit als zwei Schritte mit Uhr („Wartet auf den Leser“ → ✓ + „Wird gelesen“), geteilt RookHub/LeagueHub (5.10) | Eine Zeile mit einer Uhr ab dem Hochladen sagte nicht, ob der Leser die Einlesung schon hat | Nutzerwunsch 21.10. |
| 2026-10-21 | 0.816.0 · Formular-Werkbank | RookHub-Korrektur (`/games/:id/edit`) und LeagueHub-Prüfseite teilen `app-sheet-workbench` mit der LeagueHub-Aufteilung (Foto mit Seiten-/Fotowahl und markierter Zeile │ Brett, Kurve, Engine │ Ausschnitt + Prüfen, Zugliste); RookHub bekommt Fotowahl, Markierung im Foto, Ausschnitt im Prüfteil, Bewertungskurve der Werkbank und die zuschaltbare Engine statt des Partie-Rückblicks; Texte unter `sheetEdit.*` (en/de/hr/hu) | Zwei Fassungen derselben Korrektur, RookHubs Aufteilung (Foto + Ausschnitt gestapelt, Lesarten rechts) gefiel schlechter | Nutzerwunsch 21.10. (Screenshots 075033 LeagueHub / 075211 RookHub) |
| 2026-10-18 | 0.808.x · Runde d4 · Training | Token `--rh-hint` (hell #8a5300, dunkel #ffb74d, E-Ink #4d4d4d) für „mit Tipp“ im Kursfortschritt (3.1); Repertoire-Trainer: Zusatz „Repertoire-Trainer“ unter 900 px nur für Bildschirmleser, darüber schrumpft er vor dem Namen; Leerzustand ohne „Häufigste Linien zuerst“/„Fortschritt zurücksetzen“; Lernen ohne „spiel …“ solange vorgespielt wird (`whiteToMoveLearn`/`blackToMoveLearn`); Linienliste „⊕ Üben“ als umrandete 44-px-Pille; Woodpecker-Löser: Titel bricht um (1,05 rem < 600 px), Meta über `.rh-dots`; Tipp-Knopf zählt den nächsten Tipp („Tipp (1/3)“ → „Nächster Tipp (2/3)“, auch Eigene Fehler), Vollbild-Abzeichen mit `title` „n von N Tipps gezeigt“; `.board-hint` global 0,875 rem (alle Puzzle-Modi); Endlos: Stufe einmal als „Level n (min–max)“ mit `stairs` in den Quick-Stats (Aktionszeile ohne `levelText`), Tiefen-Regler als `<label>` „Stockfish-Tiefe“ + Spanne im Tooltip, Handy-Seitenrand 1 rem; Tagespuzzle-Chip + Datum; E-Book-Kalkulieren: ein Satz + ? (`calcHelp`); Repertoire-Brett nie unter 300 px, niedrige Fenster `100vh − 300px` (4.6); Statistik: Elo-Kopf mit Lücke/Umbruch, E-Ink-Balken grau + schraffiert, Überlagerung schwarz mit Strichart (3.6); E-Ink: End-Segmente der Umschaltergruppe mit Gruppenrundung | Glühbirne hell kaum vom ✗ zu unterscheiden, Name „Testrepertoire Mar…“ neben vollem Zusatz, zwei wirkungslose Bedienelemente im Leerzustand, Imperativ bei gesperrtem Brett, „+“ las sich als Zustand (40 px), „…“ im Seitenkopf + „· noch 24 Tage“, „Nächster Tipp (1/3)“ mit Tipp 1 sichtbar, zwei Schriftgrößen, „Lv 0“ mit Aufgeben-Fähnchen + „Level 0 (719–759)“ doppelt ([d3 nicht behoben]: 0.807.0 baute nur die Statistik-Kachel ab, die Aktionszeile behielt `levelText`), nackte Zahl „16“, Rand 8 statt 14 px, Tagespuzzle ohne Tagesbezug, Zwei-Satz-Absatz, 160-px-Brett auf dem Boox, 4 px Titel–Feld/2 px Feld–Diagramm, grüne/rote/blaue Diagramme im E-Ink-Modus, abgeschnittener Innenrahmen | UI-Sweep d4 (20261018_1723_local_nach-d3-voll, _1816_…-boox, _1819_…-en): d4-rk-woodpecker-solve-titel-abgeschnitten, d4-rk-progress-bulb-light-red, d4-rk-trainer-titel-handy-gekuerzt, d4-rk-trainer-title-truncated-mobile, d4-rk-trainer-leerzustand-bedienelemente, d4-rk-lernen-anweisung-widerspruch, d4-rk-tipp-zaehler-beschriftung, d4-rk-endless-regler-ohne-beschriftung, d4-rk-endless-level-flagge-doppelt, d4-rk-endless-level-doppelt, d4-rk-kalk-hilfetext-lang, d4-rk-repertoire-brett-winzig, d4-rk-eink-diagramm-farbe, d4-rk-stats-mobile-level-select-crowds-chart, d4-rk-segment-innenrahmen-abgeschnitten, d4-rk-endless-brett-breiter-als-puzzle, d4-rk-line-add-plus-unlabeled, d4-rk-daily-puzzle-ohne-tagesbezug, d4-rk-hint-chip-schriftgroesse-buchmodus |
| 2026-10-18 | 0.808.x · Runde d4 · Apps | ClubHub: Gruppenchips am Handy mit Weiterscroll-Verlauf rechts (28 px, gleich breites Polster), bei aufgeklapptem „Gruppe ändern“ tritt „Anwesenheit abhaken“ als Hauptknopf zurück, Zugriffs-Hinweis ein Satz („Das Konto braucht in RookHub zusätzlich eine Rolle mit dem Recht „ClubHub: Trainer“.“); Turnierseite: aktiver Weg in Kopfleiste und ☰ markiert (Primärfarbe, 600, Unterstrich, `aria-current`), Teams-Tabelle Rang/Punkte 4rem, Name nimmt den Rest | Chip endete hart ohne Hinweis aufs Wischen, zwei gefüllte Knöpfe, drei Sätze samt Versalien-„PERSONEN“, aktuelle Seite nur an der Überschrift erkennbar, Rangspalte 220 px breit | UI-Sweep d4: d4-c-kartei-filterchips-abgeschnitten, d4-c-gruppe-zwei-hauptknoepfe, d4-c-gruppe-trainer-hinweis-jargon, d4-t-navbar-aktiv-marker-fehlt, d4-t-teams-tabelle-spalten-gestreckt |
| 2026-10-20 | 0.813.x · Kurs-Löser-Seitenspalte | Kommentar zwischen Kontext-Karte und Status-Card, lang gekürzt auf ~5 Zeilen; Kurs-Fortschritt hinter ⓘ neben der Sprachwahl; „Überspringen“ neben „Aufgeben“; Spielweise-Knopf nur im ⋮ | Kommentar unten unter der Aktionszeile „rangefriemelt“, Fortschritt und Spielweise-Knopf füllten die Karte | Nutzerwunsch 20.10. (Screenshot Woodpecker-Kurs) |
| 2026-10-18 | 0.808.x · Runde d4 · Partien/Texte | Partie korrigieren 769–1100 px: Raster-Zeilen `auto 1fr` (Zugliste-Überhang nur in Zeile 2, Zug-Karte folgt dem Brett im 12-px-Abstand); Partienliste ohne Engine: eigener Satz `games.listNoEngine` („Genauigkeit … — keine Engine frei“) als Info-Zeile mit Symbol, 12 px unter den Filtern, „–“ der Spalte verweist darauf (aria-describedby + Tooltip), Partieseite-Tooltip `games.analyzeNoEngine`; ⋮ der Partie in Liste und Seite mit gleichem Inhalt (PGN in der Liste, Löschen auf der Seite, 5.5); Rechtsseiten: Rücklink 44 px; Startseite: Trainingsziele `checklist` (Punktepartie behält `track_changes`); Trennpunkt-Muster `.rh-dots`/`.rh-dots--center` global (5.13), Brett-Kopf des E-Book-Lesers und Aufgabenblatt-Liste darauf; E-Books: Hochladen unter 600 px runder 44-px-Symbolknopf mit aria-label/title; U+00A0 vor `app-help-hint` am Satzende (5.11: Installieren, Rekonstruktion, Aufgabenblätter, E-Books); Puzzle-Löser Trefferquote `pct:1`; Analyse-Aufträge: Leerhinweis/Hilfe nennen das ⋮ der Stellung; Englisch: Menüs/Links/Kacheltitel in Satzschreibung, `legal.privacy.link`, britisch „analyse“ (6) | 85-px-Loch, Punktepartie-Fachwort ohne Bezug und klebend unter den Filtern, Löschen nur in der Liste/PGN nur auf der Seite, 24-px-Tippziel, zwei Kacheln mit gleichem Symbol, „· Matt in 3“ am Zeilenanfang, außermittiges Symbol ohne Namen, ? allein in neuer Zeile, „79%“ vs. „78.6%“, Uhr-Symbol gibt es nicht, Title Case trotz d3-Regel (d3 hatte nur Puzzle/Endlos umgestellt, kein Test), „Analyse“/„Analyze“ gemischt | UI-Sweep d4 (20261018_1723_local_nach-d3-voll, _1816_…-boox, _1819_…-en): d4-rk-edit-luecke-brett-zugkarte, d4-rk-games-engine-hinweis-jargon, d4-rk-engine-hinweis-jargon, d4-rk-games-liste-engine-hinweis-verwaist, d4-rk-games-engine-hint-unter-filter, d4-rk-konto-loeschen-textlinks-klein, d4-rk-partie-menue-loeschen-fehlt-partieseite, d4-rk-dashboard-gleiches-symbol-punktepartie-trainingsziele, d4-rk-brett-kopf-punkt-umbruch, d4-rk-ebook-brett-kopf-zeile-punkt-umbruch, d4-rk-ebooks-upload-knopf-aussermittig, d4-rk-hilfe-symbol-umbruch, d4-rk-dashboard-prozent-rundung, d4-rk-beschriftung-uhr-symbol-hinweis, d4-rk-en-title-case-labels, d4-rk-en-analyse-analyze-uneinheitlich |
| 2026-10-18 | 0.808.x · Boox 200 % Falz | Niedrige Fenster (4.6, `(max-width: 768px) and (max-height: 720px)`): gemeinsame Regel in `styles.scss` für RookHub + Turnierseite — App-Kopf 48 px (Abzeichen in der Leiste), Suchfelder 44 px, Reiter 40 px, `h1` 1,5 rem, `h2` 1,125 rem; je Seite Abstände vor der Hauptsache 4–8 px (Partien, Aufgabenblätter, Punktepartie, Rekonstruktion, Kurse, Turnier-Kopf), Aufgabenblatt „Drucken“/„Link kopieren“ und Kursseite „Zurück“ als Symbolknopf mit Namen im `aria-label`, E-Book-Anmeldebanner und „Kurz erzählt“ 0,875 rem, Turnier-Titel 1,125 rem + Sortierknopf 40 px, Lernkarte nach Fensterhöhe | Boox Tab X C mit UI-Größe 200 % = 480 × 640 CSS-px: Vorlauf 42–54 % auf 13 Seiten, Lernkarte ragte 29 px unter die Falz | UI-Sweep 20261018_1816_local_nach-d3-boox: fold-lead rookhub__games, __games-analyzed, __g-analyzed, __worksheets, __worksheets-worksheetId, __ebooks (anon), __guess, __reconstruct, __courses, __courses-study, __friends, __games-mistakes, turnier__tournaments-tournamentId, __t-tournamentId, __tournaments-calendar; fold-below __repertoires-repertoireId-flashcards, __courses-bookId-flashcards |
| 2026-10-18 | 0.807.x · Design-Runde d3 · Apps | ClubHub: Fußlinks am Handy 44 px, `.btn-link` mit unsichtbarer 44-px-Trefferfläche, „Gruppe löschen“ als `.btn.danger`, Feldhinweis in `.field-cell` unter seinem Feld, Seitentitel „Verknüpfung“ bei verknüpftem Konto; KidHub: Kursbalken über die Textspalte und kräftiger, Handy-Kurzformen der Kursaufgabe nur < 600 px, „← Kurse“ mit Abstand (gap), Anmeldung ohne leere Hinweiszeilen, Konto löschen: Kindersatz unter „Was entfernt wird“ + Knopf nach „Was bleibt“, Passwort vergessen: Eltern-Hinweise zugeklappt, Markierungen erst aufs vermessene Brett; LeagueHub: ⓘ mit letztem Wort nicht umbrechend, Korrigieren am Handy Partietitel in Zeile 2 (Basis 10rem); Turnierseite: Profil mit Darstellungskarte (theme-card), Ortshinweis leise mit 8 px Abstand, Spieltermine mit „·“, Stern mittig (20-px-Box), Detail in `--page-max-width`, Gast-Karte mit `.tc-slot`, niedrige Fenster kompakter | Tippziele 17–30 px, Fehler unter dem falschen Feld, Titel widersprach Fußzeile, Balken endete nach 260 px (≈ 1,3:1), Tablet zeigte Handy-Kopf, „←Kurse“, 44–50 px Leerraum, Knopf vor der Erklärung, gestapelte Erwachsenen-Absätze, NaN-Konsolenfehler, ⓘ allein in Zeile 2, 5-zeilige Titelspalte, fehlende E-Ink-/Größen-Wahl, klebender Hinweis, verschwimmende Termine, Stern 5 px zu hoch, 1 100 px statt 1 240 px, rutschende Aktionen, Vorlauf 48–50 % | UI-Sweep d3: d3-c-footer-links-tippziel-klein, d3-c-gruppe-textlinks-tippziel-klein, d3-c-kind-neu-fehler-vor-eingabe, d3-c-verknuepfen-titel-beschriftung, d3-k-kurskachel-balken-feste-breite, d3-k-zurueck-pille-tablet-nur-pfeil, d3-k-kid-back-pill-kurse-pfeil, d3-k-kid-login-feldluecken-ungleich, d3-k-delete-button-before-info, d3-k-forgot-stacked-muted-paragraphs, d3-l-info-icon-allein-handy, d3-l-korrigieren-mobil-kopf-schmal, d3-t-turnier-profil-darstellung-karte-fehlt, d3-t-detail-ortshinweis-ohne-abstand, d3-t-detail-spieltermine-ohne-trenner, d3-t-team-star-vertikal-versetzt, d3-t-detail-schmale-spalte-1920, d3-t-turnierkarte-slot-fehlt-anon, d3-t-kalender-vorlauf-zu-hoch; Konsole KidHub stars-1/levels-1 (NaN-Pfeile) |
| 2026-10-18 | 0.807.x · Design-Runde d3 · Partien | RookHub, Partien: Züge vergleichen zeigt alle Bewertungen (Liste, Antworten, Erwiderungen) aus Sicht der Seite am Zug wie die Begründung, nennt die Sicht einmal über der Liste, der beste Zug nie rot; Ladefehler (≠ 404) auf Zugvergleich, Partie-Analysen und Kursliste = `app-load-error` statt endlosem Balken bzw. „nichts da“, Seitenladen mit `app-loading-spinner` (Balken nur für laufende Aufträge, 5.10); Partie korrigieren 769–1100 px: Zug-Karte unter dem Brett, Zugliste rechts über beide Zeilen; „Seite / Liga“ → „Plattform / Liga“ samt Beispiel-Platzhaltern, Fehler-Sammlung „Fehler mehrerer Partien nachspielen“ mit den Feldnamen; Partieseite: Kopfknöpfe oben bündig, sobald unter „Partie analysieren“ ein Grund steht; Gedankenstrich mit U+00A0 (5.13); fremde Partie „Fehler von {Spieler} nachspielen“ statt „Eigene …“; ⋮ der Partie und der Partienliste in einer Reihenfolge (5.5); Rekonstruktion: Halbzüge-Umschalter am Handy 44 px, ohne gewähltes Teil Vorschau-Brett + nächste Schritte (einspaltig ausgeblendet); Partienliste: leer nur EIN „PGN hochladen“, Handy-Typspalte fest 56 px (Tempo unter dem Symbol), ohne Engine einmal der Grund über der Liste statt grauer Knöpfe; Partieformular: ⓘ im h1; Punktepartie: Punkte erst ab `maxPoints > 0`, en überall „Point game“, Symbol `track_changes` wie 🎯 | Vorzeichen widersprach der Erklärung und färbte den besten Zug rot, Ladefehler sahen wie Laden/Leerzustand aus, 540 px Leerraum, „Seite“ las sich als Farbe, versetzte Knopfzeile, Strich am Zeilenanfang, „Eigene“ bei fremden Fehlern, zwei Menüreihenfolgen, 32-px-Tippziele, leere rechte Spalte, doppelte Aktion, springende Namensspalte, Grund nur im Tooltip, abgesetztes ⓘ, „0 of 0 points“, drei Namen/Symbole | UI-Sweep d3: d3-rk-vergleich-vorzeichen-widerspruch, d3-rk-vergleich-leere-seite-balken, d3-rk-ladefehler-endlos-spinner, d3-rk-edit-tablet-leerraum, d3-rk-edit-seite-liga-beschriftung, d3-rk-mistakes-filter-beschriftung-saison, d3-rk-partie-grund-neben-knopf-versetzt, d3-rk-partie-grund-strich-zeilenanfang, d3-rk-eigene-fehler-fremde-partie, d3-rk-spielmenue-reihenfolge-uneinheitlich, d3-rk-recon-halbzuege-tippziel-klein, d3-rk-recon-detail-leere-rechte-spalte, d3-rk-games-leer-pgn-doppelt, d3-rk-games-liste-mobile-namen-versetzt, d3-rk-games-analyse-symbol-blass, d3-rk-scoresheet-hilfe-icon-abgesetzt-handy, d3-rk-punktepartie-null-von-null, d3-rk-punktepartie-benennung |
| 2026-10-18 | 0.807.x | Design-Runde d3 · Konto: Profil-Titel als `h1`-Seitenkopf über der Karte (5.1); Aktualisieren-Banner mit `--rh-info` (5.11); Aufgabenblatt-Liste: Meta-Trenner absolut in der Lücke + `overflow-x: clip` (wie ClubHub `.kid-meta`), Löschen als letzter roter Eintrag im ⋮ statt Papierkorb neben PDF; Installieren: je Karte ein Satz, Menü-Anleitung hinter ?; Bestenlisten: alles leer → eine Leerkarte mit Zeitraum-Satz + „Puzzles lösen“, einzelne Leerkarte nennt den Zeitraum; Trainingsziele: Untertitel „Tagesziel + Wochenziele“, Feld „Min/Tag“; Konto löschen: Knopf „Konto löschen …“ (führt nur zur Profilkarte), keine Pfadkürzel im Text; Lichess-Token: Speichern nur beim Speichern gesperrt, leer → Grund darunter; Aktivitäts-Raster am Tablet so breit wie die Karte; Passwort-Auge geteilt auf Anmeldung/Registrierung/Zurücksetzen (5.8) | Titel klebte an „Erscheinungsbild“, Hinweis-Banner sah hell wie ein Fehler aus, „· Datum“ am Zeilenanfang, Löschen gleichrangig, Fließtext-Stapel, Leerzustand ohne Grund/Weg, Text versprach Tagesziele je Kategorie, „jetzt löschen“ löschte nicht, gesperrter Knopf ohne Grund, halbleeres Raster, Auge nur beim Registrieren | UI-Sweep d3: d3-rk-profil-titel-ohne-abstand, d3-rk-update-banner-rot-hell, d3-rk-ws-liste-meta-punkt-zeilenanfang, d3-rk-ws-liste-loeschen-direkt-sichtbar, d3-rk-install-karte-fliesstext, d3-rk-bestenlisten-leer-ohne-weg, d3-rk-trainingsziele-tag-vs-woche, d3-rk-konto-jetzt-loeschen-beschriftung, d3-rk-konto-loeschen-url-kuerzel, d3-rk-profil-lichess-speichern-gesperrt-ohne-grund, d3-rk-stats-aktivitaet-raster-halbleer, d3-rk-login-passwort-ohne-auge |
| 2026-10-18 | 0.807.x | Design-Runde d3 · E-Ink (3.6): Snackbar-Aktion schwarz/fett/unterstrichen; Wahlkacheln mit 2-px-Rahmen; Zugrecht-Zeile #333; Aktivitäts-Raster als Graustufentreppe mit Zellrahmen, Elo-Linie schwarz; SVG-Lernkartenbrett weiß/#a3a3a3 mit Rahmen; ☰-Menü der Gäste: „Design“ als Untermenü System/Hell/Dunkel mit Häkchen (statt Umschalter, der den Ist-Zustand nannte), im E-Ink-Modus stattdessen der Hinweis „bleibt immer hell“ | „Schließen“ auf Weiß unsichtbar, Kacheln als Haarlinie, Zugrecht ≈ 4:1, Stufen nur über Grün, Lernkarten in Holzfarben; Menüpunkt nannte den Zustand und schaltete woanders hin, im E-Ink-Modus wirkungslos | UI-Sweep d3: d3-rk-gate-banner-schliessen-blass, d3-rk-eink-wahlkachel-haarlinie, d3-rk-eink-sekundaertext-hellgrau, d3-rk-eink-aktivitaet-heatmap-hellgrau, d3-rk-eink-flashcards-brett-farbig, d3-rk-theme-menu-label-zustand, d3-rk-helles-design-bei-eink |
| 2026-10-15 | 0.799.x | E-Ink-Modus (3.6): je Gerät schaltbar im Profil (Darstellung, erste Karte), ohne Animationen/Ripples, immer hell mit hohem Kontrast und kräftigen Rahmen, Brett ohne Zuganimation in Graustufen mit Rahmen statt Farbflächen, Leser blättert springend mit Tippzonen | Nutzer liest/trainiert auf einem Boox Tab X C (Kaleido 3): Animationen erzeugen Schlieren und Geisterbilder, Grautöne und Farbflächen gehen unter | Nutzerwunsch 15.10. |
| 2026-10-15 | 0.800.x | UI-Skalierung (3.7): je Gerät 100–200 % im Profil (Darstellung, unter E-Ink), Touch über Meta-Viewport, Desktop über `zoom` (Chessground-Container ausgenommen) | Auf dem Boox Tab X C (960 CSS-px) ist die UI viel zu klein; Browser-Zoom gibt es in der TWA nicht | Nutzerwunsch 15.10. |
| 2026-10-15 | 0.786.0 | E-Book-Leser kompakt: EINE Leiste oben (Kopfleiste dockt per `body.nav-docked` 48 px hoch rechts auf der Leser-Leiste an, Glocke/☰/Vollbild dieselben); Brett-Leiste in einer Zeile (Modi als Symbole, Optionen hinter ⚙, Analysieren/Engine/Drehen/FEN/Melden im ⋮), Zugrecht/Bewertung/Herkunft im Brett-Kopf, eine Statuszeile; Lösen startet in „Training“ (gemerkte Wahl gewinnt); Brett ab 900 px bis `100dvh − 220px` | „Die Leiste oben ist viel zu breit“, „rund ums Brett ist so viel los“ — zwei Leisten (≈ 128 px) und sieben Zeilen um das Brett | Nutzerwunsch 15.10. |
| 2026-10-14 | 0.780.2 | E-Book-Brett unter 900 px als Vollbild über dem Buch statt Leiste unten | Leiste war am Handy zu klein zum Lösen | Nutzerwunsch 14.10. |
| 2026-10-14 | 0.777.0 | E-Book-Brett mit Modus-Leiste (Ansehen/Ziehen/Kalkulieren/Lösen/Maia) statt Hand-Knopf + „Lösen“-Knopf; Engine zuschaltbar | Nutzerwunsch: mehrere Arten, mit der Buchstellung zu arbeiten — ein Schalter je Art wäre unübersichtlich | Nutzerwunsch 14.10. |
| 2026-10-14 | 0.775.2 | E-Books (c1): Regal-Hauptknopf `flex: 1`, einzeilig mit „…“, „Weiter“ statt „Weiter auf Seite N“ (Seite im Namen), Download am Handy nur Symbol; Schlagwörter zugeklappt 8 + „Alle Schlagwörter (n)“, am Handy Sortierung/Schalter/Schlagwörter hinter „Filter ▾“ (aktive als Chips); leere Bibliothek ohne Filterzeile; gefiltert leer → „Filter zurücksetzen“; Leerzustands-Symbol nur `> mat-icon`; Regal ab 2400 px in `--page-max-width-wide`; Hochladen-Dialog: Grund neben gesperrtem Knopf, Scrollkante (`--mat-sys-outline-variant`), Autor + Jahr auch am Handy nebeneinander; Leser: 404/403 Klartext + Weg zurück, Fehlerzeile in Seitenbreite, Seitenfeld ohne Drehknöpfe (WebKit), Fußzeile aus (`body.rd-reader-mode`), unter 900 px Diagramm-Knopf, Touch-Zonen dauerhaft gestrichelt, ab 2400 px „Breite füllen“ ≤ 1 400 px, Seite/Zoom neben dem Titel, Brett-Leiste bis 720 px | Knopftext dreizeilig/abgeschnitten, Regal unter der Falz (17 Chip-Zeilen), Sackgassen-Leerzustand, Sperre ohne Grund, „Prüfe die Verbindung“ bei 404, doppeltes Scrollen, Diagramme am Handy unauffindbar, 2 300-px-Seite | UI-Sweep c1: c1-eb-card-action-button, c1-eb-tag-filter-lead, c1-eb-filter-empty-no-reset, c1-eb-upload-disabled-no-reason, c1-eb-reader-404-misleading, c1-eb-ebook-leser-seitenfeld-spinner, c1-eb-ebook-leser-seite-scrollt-um-fusszeile, c1-eb-reader-mobile-diagrams-undiscoverable, c1-eb-reader-ultrawide-layout, c1-eb-empty-upload-icon, c1-eb-empty-lead-mobile, c1-eb-ultrawide-not-wide |
| 2026-10-14 | 0.775.2 | Woodpecker (c1): Neues-Training-Dialog mit EINEM Scrollbereich (Beginn vorn, Kursliste ohne eigenen Kasten, Weiterscroll-Schatten), 560 px / 94vw, `autoFocus: 'dialog'`; ohne Kurs nur Leersatz + „Zu den Kursen“; Aufgabenzahl mit Tausendertrenner und U+00A0; Leersatz im Dialog in `--mat-sys-on-surface-variant`; Hilfe-(?) im Satz; Seitenpolster 16 px ohne 96vw; ab 2400 px Übersicht und Löser in der Breitbild-Stufe (Brett bis Fensterhöhe, Seitenspalte 360–400 px); Löser bei 404/403 „Dieses Training gibt es nicht (mehr).“ + „Zur Übersicht“ statt Verbindungsfehler | Kasten im Kasten mit abgeschnittenem Hinweis, Sackgasse ohne Kurse, „1036 / Aufgaben“, 3,1:1, (?) allein in einer Zeile, 24/32 px Rand, 1 100 px leere Ränder, „Wiederholen“ hilft bei 404 nie | UI-Sweep c1: c1-wp-dialog-kasten-im-kasten, c1-wp-dialog-ohne-kurs-sackgasse, c1-wp-dialog-zahlformat, c1-wp-dialog-leersatz-blass-hell, c1-wp-dialog-fokus-datum, c1-wp-intro-hilfe-eigene-zeile, c1-wp-woodpecker-seitenpolster-96vw, c1-wp-uebersicht-ultrawide, c1-wp-loeser-ultrawide-brett, c1-wp-loeser-404-verbindung |
| 2026-10-14 | 0.773.0 | Woodpecker-Übersicht: Karte je Training, eine Hauptaktion je Zustand, gesperrter Start mit Grund darunter | neuer Bereich; die Pause zwischen Zyklen muss sichtbar begründet sein | Woodpecker-Training |
| 2026-10-14 | 0.772.1 | Kopfleiste fluchtet ab 2400 px mit der Inhaltskante der jeweiligen Seite (gemessenes `--nav-edge`, Rückfall 1 880 px) | Partieseiten 2 510 px, /l /r 1 600, /prep 760 px — Kopf und Inhalt hatten keine gemeinsame Kante | UI-Sweep b1 · b1-rk-kopfleiste-ultrawide-flucht |
| 2026-10-14 | 0.770.0 | Ziehbarer Trenner Buch | Brett (Breite je Gerät gemerkt) | Bretter und Bücher brauchen je nach Bildschirm andere Anteile | Nutzerwunsch |
| 2026-10-14 | 0.766.0 | E-Book-Leser zweispaltig mit Brett rechts; Diagrammzonen nur beim Überfahren sichtbar, Doppelklick stellt auf | Buch bleibt ungestört lesbar, das Brett ist ein Werkzeug daneben | E-Book-Diagramme Stufe 1 |
| 2026-10-13 | 0.764.0 | E-Book-Karten als Regal (Titelbild 2:3, Lesestand-Balken, Abzeichen); Leser als Sonderlayout mit eigenem Scrollkasten | neuer Bereich, Buchtitel allein sagen wenig — das Titelbild ist die Wiedererkennung | E-Book-Bibliothek |
| 2026-07-26 | 0.334.0 | UI-Dichte-Regel: eine primäre Aktion, ≤ 3 sekundäre, Rest ⋮; ein Satz je Karte, Rest hinter ? | Dichte wuchs mit jedem Feature | UI-Welle 2/3, `rookhub/CLAUDE.md` |
| 2026-07-26 | 0.334.0 | Eine Seitenbreite `--page-max-width: 1240px` | page-eigene 1400px/96vw, tote Info-Spalten | UI-Welle 3, `styles.scss` |
| 2026-09-29 | — | Semantische Zustands-Tokens `--rh-*` hell/dunkel, Vordergrund-only | Hex-Werte unter 4,5:1 im Dunkelmodus | Codereview F8-003 |
| 2026-09-29 | — | `mat-raised-button color="primary"/"warn"` gefüllt | M3-„protected“-Knopf im Dunkelmodus 1,08:1 | UX-052 |
| 2026-09-29 | — | `appIconLabel` für Symbolknöpfe | Knopf hieß für Vorleser nur „Schaltfläche“ | UX-014 |
| 2026-09-29 | — | Rückfragen nur über `ConfirmService` | native Rückfrage im Vollbild unsichtbar, abschaltbar | F8-005 |
| 2026-10-10 | 0.740.0 | Brettkoordinaten 11/12 px halbfett für alle Bretter | 9 px / 80 % kaum lesbar | UI-Sweep 10.10. |
| 2026-10-10 | 0.740.0 | Handy-Kopf abgemeldet: nur „Anmelden“ + ☰; Fußzeile bleibt unten; Datum in App-Sprache; Listen mit Stift statt Formular | UI-Sweep Runde 1 | 0.740.0 |
| 2026-10-10 | 0.743.0 | Spielweise-Dialog: abgedunkelter Grund, zwei Kacheln, am Handy Blatt unten | Dialog hing scheinbar schief über dem Brett | UI-Sweep 10.10. |
| 2026-10-10 | 0.746.0 | Turnierkarte mit festen Aktionsplätzen + Beschriftung am Handy; ⋮ im Turnierkopf am Handy | Symbole sprangen je Karte, unverständlich am Handy | t-card-actions, t-card-labels |
| 2026-10-10 | 0.746.0 | Rechtsseiten: „← Zurück“ statt immer Anmeldung; keine doppelten Rechtslinks; kein „Anmelden“ auf /login; eigene Datenschutz-Einleitungen je Hub | Sackgassen, Dopplungen | x-back-login, x-login-legal, x-login-headbtn, x-privacy-intro |
| 2026-10-10 | 0.746.0 | KidHub: Logo in der Inhaltsspalte (`KID_PAGE_WIDTH`), Sprachwahl als Pille, gesperrte Stufen lesbar, freundlicher Leerzustand | Logo klebte links, Kontrast < 4,5:1 | k-logo, k-lang-select, k-locked-contrast, k-courses-empty |
| 2026-10-10 | 0.746.0 | LeagueHub: Vereinspartien am Handy als Karten, scrollende Reiter + Konto-Menü, deutsche Dateiauswahl | Tabelle/Kopf am Handy unbedienbar | l-club-mobile, l-nav-mobile, l-filepicker |
| 2026-10-10 | 0.747.0 | KidHub: Zähler − / + und Umschalter statt vieler Zahlknöpfe | sieben Knöpfe + Feld überforderten | k-free-controls |
| 2026-10-11 | 0.750.0 | Angezeigte Züge über `SanPipe` in den Figurenbuchstaben der Sprache | deutsch und englisch gemischt | r2-rg-notation |
| 2026-10-11 | 0.750.0 | Gleiche Frage = gleicher Dialog (Wochenpost → `SolveModeService.openDialog`) | eigene, anders aussehende Abfrage | r2-rk-weekly-mode-dialog |
| 2026-10-11 | 0.750.0 | FEN als Mini-Brett + Kopierknopf; PGN-„?“ nie anzeigen; Anteil/Partien getrennte Spalten | Rohdaten statt Information | r2-rg-recon-fen, r2-rg-rep-question, r2-rg-explorer-cols |
| 2026-10-11 | 0.751.0 | Breite Tabellen unter 600 px als Karten | Admin-Benutzerliste am Handy unbenutzbar | r2-rk-admin-users-mobile |
| 2026-10-11 | 0.751.0 | Einzahl/Mehrzahl als Schlüsselpaar `…One` | „1 Repertoires“, „Linie(n)“ | r2-rg-rep-reprocess u. a. |
| 2026-10-11 | 0.751.0 | KidHub: EINE Zähler-Pille `.kid-counter` | vier verschiedene Zählerformen | r2-k-counter |
| 2026-10-11 | 0.751.0 | Lange Texte mit „Weiterlesen“ statt Scrollkasten | Kasten im Kasten am Handy | r2-k-course-scroll |
| 2026-10-11 | 0.751.0 | EINE Sperrkarte mit Weg zurück; Klartext statt Rechte-Schlüssel | Sackgasse | r2-c-gate-deadend, r2-l-gate-text |
| 2026-10-11 | 0.751.0 | Geteilte Masken im Hub-Look per Variablen-Überschreibung im Hub-Stylesheet | RookHub-Material wirkte fremd | r2-l-legal-style, r2-c-privacy-style |
| 2026-10-11 | 0.751.0 | Gesperrter Knopf nennt den Grund darunter; Reiter nicht `[disabled]` | Tooltip am Handy/bei disabled unsichtbar | r2-rg-analyze-disabled, r2-t-history-disabled-tab |
| 2026-10-11 | 0.751.0 | Aktionen, die nicht passen, ins ⋮ (Rekonstruktion); Repertoire-Karten gleich hoch, Aktionen unten | vier Knöpfe passten am Handy nicht | r2-rg-recon-actions, r2-rg-rep-cards |
| 2026-10-11 | 0.751.0 | Dialogtitel kurz, lange Namen als Unterzeile | dreizeiliger Titel am Handy | r2-rp-mode-title |
| 2026-10-11 | 0.753.0 | `matListItemMeta` auf einem Container, nie auf einem Text-Knopf | „Lösen“ kaum lesbar, Symbol und Text versetzt | d1-rk-revenge-loesen-knopf-kaputt |
| 2026-10-11 | 0.751.0 | Abzeichen nur für gesetzte Werte; keine internen Dateinamen; Spalten ohne Inhalt weglassen | Scheininformation | r2-rp-taktik-chip, r2-rp-sourcefile, r2-t-title-empty |
| 2026-10-11 | 0.751.2 | „Mehr“ als Textknopf am Satzende; ⋮ bleibt am Handy in der Knopfzeile; Abstand zwischen Sperrkarten-Knöpfen; Leerzeichen um `@if` fest im Markup | Einzelwörter brachen allein in eine Zeile, „Spielennoch offen“ | Nachprüfung Runde 3 |
| 2026-10-11 | 0.751.2 | Diese Datei angelegt; Gestaltungsentscheidungen werden ab jetzt hier festgehalten | Wunsch des Nutzers: eine Stelle für „wie Seiten designt sind“ | — |
| 2026-10-11 | 0.752.0 | Aufräumrunde nach Abschnitt 10 über alle Oberflächen: Zustandsfarben → `--rh-*`/`--mat-sys-*` (Indigo `#3f51b5` entfernt, theme-color Azure `#005cbb`), globale Klasse `.empty-state`, Primärknöpfe nur `mat-flat-button`, Breakpoints auf 600/768/900 (`599.98px`-Form; `SolveModeService.narrow()` angeglichen), Klammer-Mehrzahl → `…One`-Schlüssel, Symbolknöpfe `appIconLabel`, Seitenkopf `.header`, globale Löschfarbe `.mat-mdc-menu-item.delete-item mat-icon`. Bewusst geblieben: Brett-/Marken-/Kategorie-/Diagrammfarben, KidHub-Palette, LH/CH-eigene Variablen, Karten-Pin-Palette, laufzeitfarbiger „Weiter“-Knopf | Abweichungen aus Abschnitt 10 abbauen (Wunsch „räume gezielt auf“) | Aufräumrunde 11.10. |
| 2026-10-11 | 0.752.3 | Knopf-Variablen folgen der Knopfart: `mat-flat-button` → `--mat-button-filled-*` (nicht `protected-*`); KidHub-Masken als zentrierte Spalte oben; Symbol/Kreisel im Knopf als EIN Wurzelelement je Zweig, Text außerhalb | Aufräumrunde 0.752.0 hatte raised→flat getauscht, die Variablen aber nicht — KidHub-Knopf verlor Farbe/Form; Symbol rutschte unter die Textlinie | d1-k-kid-primary-button-restyled, d1-k-kid-auth-card-left-wide, d1-k-kid-auth-pills-offset, d1-rk-update-all-icon-misaligned |
| 2026-10-11 | 0.753.0 | Gefahrknopf `mat-flat-button color="warn"` global in `--mat-sys-error`/`--mat-sys-on-error` (Hubs setzen die Rollen auf der Karte, Link-Unterstreichung nur `a:not(.mat-mdc-button-base)`); LeagueHub-Token `--on-red` (dunkel #0f141b) statt festem Weiß auf Rot, ClubHub `--bad-ink` + Knopfform wie `.btn` auf Rechtsseiten; KidHub-Rechtsseiten umfassen „Konto löschen“ (Kinderkarte, „← Start“, Breite 840, Löschknopf groß in `--kid-bad-fg`, Fachbegriffe für Eltern zugeklappt hinter einem Kindersatz) | Löschknopf sah überall wie die Hauptaktion aus; Weiß auf #ff4d63 nur 3,2:1; KidHub-Seite im RookHub-Look voller Fachjargon | d1-x-account-delete-warn-ignored, d1-l-mask-red-contrast, d1-k-account-deletion-style, d1-k-account-deletion-jargon |
| 2026-10-11 | 0.753.0 | Neuer Abschnitt 4.6 „Erster Blick und Scrollen“: Hauptsache je Seite über der Falz in Handy/Laptop/groß, Vorlauf ≤ 40 %, ≤ 1 Banner, Erklärtext ≤ 3 Zeilen, großer Bildschirm nutzt den Platz, klebende Leisten ≤ 64/72 px, Seitenlänge 6/12 Bildschirme; UI-Sweep misst das und liefert „Erster Blick“-Bilder und Streifen | Nutzerwunsch: das Wichtigste sofort sichtbar, auch nach dem Scrollen gutes Design | — |
| 2026-10-11 | 0.755.0 | Hauptsache vor Verwaltung: Admin-Bereiche (Katalog-Freigaben, Push-Einstellungen) unter der Liste und zugeklappt mit Zählern in der Kopfzeile; zweiter Hinweis als Satz ins Aufbereitungs-Banner (`app-reprocess-banner` nimmt Inhalt an); Erklärtext hinter ⓘ am Abschnittskopf bzw. „Mehr“; Brett und Lernkarte wachsen am großen Bildschirm mit der Fensterhöhe (`max(<bisher>, 100vh − X)`, gedeckelt), am Handy steht das Brett vor der Linienliste | Vorlauf > 40 %, zwei Banner, schmale Spalten am großen Bildschirm | d2-rk-catalog-freigaben-zuerst, d2-rk-courses-zwei-banner, d2-rk-rep-list-lead, d2-rk-notif-push-card, d2-rk-browse-*, d2-rk-flashcards-gross-schmal |
| 2026-10-11 | 0.755.0 | LeagueHub: Erklärtexte über der Hauptsache als ein Satz + ⓘ (`.chk-btn` + `.info-panel`, ⓘ nie in einem `label`); seltene Formulare hinter „+ …“; Prognosen-Auswahl am Handy als Zusammenfassungszeile mit „Ändern ▾“; Werbesatz am Handy nur abgemeldet (`.lede.anon`); lange Listen in Seiten zu 20 mit „Weitere N von M“ + Suchfeld; `.rtable thead th` klebend; `wide`/`mid` an Kopf, Reitern, Inhalt und Fuß gemeinsam; `.wrap.mid` ab 1280 px zweispaltig | Falz-Durchsicht: Vorlauf bis 92 %, `/konten` 96 Bildschirme, Kanten sprangen | d2-l-* |
| 2026-10-11 | 0.755.0 | Erster Blick (4.6) in RookHub: Brettspalte klebt ab 769 px und richtet sich nach der Fensterhöhe (`min(…, calc(100vh − X), 820px)`); seltene Verwaltung (Upload, Themen, Teilen/QR, Angaben am Handy) als zugeklappte Zeile mit Knopf statt offener Karte vor der Hauptsache; angefangene Durchläufe als „Weiterspielen“ oben; Erklärtext ein Satz, Rest im ⓘ am Titel | Hauptsache unter der Falz (Vorlauf bis 105 %), großer Bildschirm blieb leer | d2-rk-analysis-brettspalte, d2-rk-weekly-upload, d2-rk-ws-detail-lead, d2-rk-guess-durchlaeufe-unten u. a. |
| 2026-10-11 | 0.755.0 | Rechtsseiten: gemeinsame `LEGAL_PAGE_STYLES` (Karte 760 px, Fließtext ≤ 68ch außer KidHub, Handy 12 px Rand/Polster, 1rem Einzug; ClubHub-Karte 660 px); lange Verzeichnisse am Handy als `<details>` zugeklappt (Datenschutz bis 768 px, Hilfe bis 1279 px, ab 1280 klebende Spalte), Hilfe-Abschnitte zugeklappt mit Vorschauzeile und `hidden="until-found"`; ein klebender „↑ Inhalt“-Knopf statt Rücklinks je Abschnitt; Anmeldemaske höchstens ein Hinweiskasten; Hub-Masken-Hauptknopf 44 px/16 px; ClubHub-Masken ohne 80vh-Zentrierung | Falz-Durchsicht: Hilfe 16 Bildschirme, Verzeichnisse füllten den ersten Bildschirm, Zeilen 95–115 Zeichen | d2-rk-help-*, d2-rk-legal-zeilenlaenge, d2-t-privacy-toc-mobile, d2-l-datenschutz-lang, d2-c-* (Masken) |
| 2026-10-11 | 0.755.0 | Turnier/ClubHub/KidHub: lange Spielerlisten in Portionen zu 50 mit „Weitere 50 anzeigen“; Tabellenköpfe kleben (Wrapper ab 769 px ohne `overflow-x`, mat-tab-Hülle `overflow: clip`); Handy-Filter als ein Knopf mit Menü und Chips für abweichende Werte; Kopf als eine Zeile; ClubHub-Werbezeile nur ohne Club-Zugang; KidHub-Erklärkarte am Handy drei Zeilen mit „Weiterlesen“ und „Schließen“ | Falz-Durchsicht: 222 Spieler in einem Zug, Filter füllten den Handy-Bildschirm | d2-t-*, d2-c-*, d2-k-* |
| 2026-10-12 | 0.757.0 | LeagueHub (z1): Auswahl-Filter am Handy starten immer zugeklappt; Steuerzeilen über der Hauptsache zu einer leisen Zeile zusammengelegt; klebende Tabellenköpfe ziehen ihre Unterlinie als `box-shadow: inset 0 -1px 0` mit; Farbe des Gegners als rundes Steinchen mit einmaliger Legende statt Kästchen; Feldhinweise (`.field .small`) in Textschrift 400; nackte Icon-Knöpfe erst ≤ 380 px (darüber Kurzbeschriftung) | Nachprüfung Zyklus 1: Fixes wirkten nur halb | z1-l-* |
| 2026-10-12 | 0.757.0 | Turnier/ClubHub/KidHub (z1): Knöpfe und Zähler am Handy mit Kurztext („+ Kind“, „8/287“, „5 von 10“), Langtext in aria-label bzw. nur visuell versteckt; Hinweis ohne Konto bzw. ohne Suchprofil als „· Textknopf ⓘ“ hinter der Trefferzahl statt als Kasten; gesperrte Grafik mit fester Farbe ≥ 3:1 statt Deckkraft | Nachprüfung Zyklus 1 | z1-t-*, z1-c-*, z1-k-* |
| 2026-10-12 | 0.757.0 | RookHub (z1, Partien/Prep): Seitenspalte neben großem Brett nie unter ~440 px (Seite ab 1600 px bis 1680 px breit); Liste mit nur einem Reiter zeigt keine Reiterleiste; Suche, Filter und Sortieren (⇅ mit Menü) in einer Zeile über der Liste; Auswahl-Parameter einer Aktion als Umschaltgruppe, die nur wählt, nicht auslöst; Spielervorbereitung: Bedienzeile umbrechend, am Handy nur die Farbwahl offen, Rest hinter „Filter ▾“; Ladestand als leise Zeile statt Kasten | Nachprüfung Zyklus 1 | z1-rk-analysis-*, z1-rk-guess-*, z1-rk-prep-*, z1-rk-recon-*, z1-rk-edit-*, z1-rk-scoresheet-grund |
| 2026-10-12 | 0.757.0 | RookHub (z1, Lernen/Statistik): Abschnitts-Unterzeilen in Listen stehen im ⓘ am Abschnittskopf; am Handy werden beschriftete Kopfknöpfe zu Symbolknöpfen mit aria-label in der Titelzeile; Karten einer Reihe: Inhalt als Flex-Spalte, Fortschritt `margin-top: auto`, Fuß mit Mindesthöhe; Seitenkästen neben dem Brett nur so hoch wie ihr Inhalt, Brettgröße `clamp(400px, 100vh − 300px, 640px)`; Handy-Regeln stehen immer NACH den Grundregeln | Nachprüfung Zyklus 1 | z1-rk-courses-*, z1-rk-stats-*, z1-rk-rep-*, z1-rk-endless-* u. a. |
| 2026-10-12 | 0.757.0 | Masken/Recht (z1): Rechtsseiten-Karte = Textspalte (68ch + 32 px), Fließtext Zeilenhöhe 1,55 mit Abstand zwischen Punkten; Datenschutz-Verzeichnis zweispaltig, nur ab 769 × 900 offen; „↑ Inhalt“ als rundes 44-px-Symbol hinter dem letzten Abschnitt mit eigenem Freiraum, ab 1200 px neben der Karte; klebende, in sich scrollende Verzeichnisse blenden unten aus (`.more`), wenn mehr darunter liegt; Rücklink ohne Verlauf = Startseite (abgemeldet `GUEST_START_URL`, nur LeagueHub/ClubHub `/login`); LeagueHub-Fokus in `--focus` statt Akzentrot; ClubHub-Maskenknopf 44 px/16 px fett; Turnier-Masken am Handy ohne 80vh-Zentrierung; KidHub-Rechtsseiten 620 px | Nachprüfung Zyklus 1: „↑ Inhalt“ verdeckte Text, Verzeichnis offen am Laptop | z1-rk-privacy-*, z1-rk-help-toc-verborgen, z1-rk-legal-back-anon, z1-t-*, z1-c-login-*, z1-l-masken-fokus-rot, z1-k-legal-line |
| 2026-10-12 | 0.758.2 | LeagueHub-Datenschutz am Handy: Abschnitte ab dem dritten als Aufklapper (vom User freigegeben) — unter 600 px `<details>` mit der Abschnittsüberschrift als `<summary>` (≥ 44 px, ▸-Pfeil in der Akzentfarbe), Verantwortlicher, Einleitung und Liga-Abschnitt offen; Verzeichnis-Sprung und `#anker` klappen das Ziel vor dem Scrollen auf, Browser-Suche öffnet zugeklappte Abschnitte, Druck alles offen; breiter und in den anderen Oberflächen unverändert offen. Rechtsseiten-Textspalte 33em statt 68ch (≤ ~75 Zeichen; ClubHub-Karte = Textspalte + Polster); „↑ Inhalt“ über dem Text (unter 1200 px) nur beim Hochscrollen | Nachprüfung Zyklus 2: Datenschutz 12,2 Handy-Bildschirme, „↑“ verdeckte Wortenden, Zeilen noch 80–85 Zeichen | z2-l-datenschutz-laenge, z2-rk-privacy-knopf-handy, z2-rk-legal-zeilenlaenge |
| 2026-10-12 | 0.758.2 | LeagueHub (z2): Konto-Vorschläge ab 1280 px zwei Spieler je Zeile (mehrere Vorschläge = volle Breite); Vereinspartien breit ohne eigene Zählerzeile (Anzahl/PGN neben h2, „Partien hinzufügen“ in der Suchzeile) und Handy-Karte mit Meta + Aktionen in einer Zeile; Übertragungen am Handy „Zeitraum · Ort“ als Meta-Zeile; Hinweiskästen der Masken in `--focus` statt Rot — Hinweiskasten nie in der Fehlerfarbe | Nachprüfung Zyklus 2 | z2-l-* |
| 2026-10-12 | 0.758.2 | RookHub (z2, Partien/Prep/Rekonstruktion): Am Handy gehören Werkzeuge (Export, Baum, Training) hinter ⋮, nicht hinter „Filter ▾“; ein Filter-Umschalter darf am Handy als Häkchen ins ⇅-Menü wandern, damit Suche + ⇅ eine Zeile bleiben; Kurzzeilen trennen kürzbaren Text (Namen, „…“) vom festen Teil (Ergebnis); Etikett + Auswahl in einer gemeinsamen Hülle; Anmeldemaske zeigt nach einer Umleitung nur die Kurzform der Einleitung (`AuthIntro.loginShort`) | Nachprüfung Zyklus 2 | z2-rk-guess-*, z2-rk-prep-*, z2-rk-recon-*, z2-rk-edit-*, z2-rk-turnier-login-hinweis |
| 2026-10-12 | 0.758.2 | KidHub/ClubHub/Turnier (z2): KidHub-Startseite und Karten wachsen am großen Bildschirm mit (`KID_HOME_WIDTH`, `KID_MAP_WIDTH`), Anmelde-Masken 432 px (`KID_AUTH_WIDTH`); ClubHub-Hülle als Spalte über 100dvh (Fußzeile unten auf kurzen Seiten), Speichern-Leiste ≈ 65 px in allen Breiten, Gruppenchips am Handy einzeilig wischbar; Turnierseite: gemeinsamer Kopf `_tournament-head.scss`, Zahlenspalten rechtsbündig mit gleich breiten Ziffern, gleichnamige Turniere direkt hintereinander („1 von 2 gleichen Namens“) | Nachprüfung Zyklus 2 | z2-k-*, z2-c-*, z2-t-* |
| 2026-10-12 | 0.758.2 | RookHub (z2, Lernen/Statistik): Banner sichtbar nur Kurzsatz, Langtext im ⓘ, Knopf als Textknopf rechts in der ersten Zeile, kein Umbruch (5.11); Listensuche ab 600 px in der Kopfzeile, Erklärsatz immer im ⓘ (5.1); Hauptknopf 381–599 px mit Kurztext, nur ≤ 380 px Symbol (5.4); gefährliche Zeilenaktion (Freund entfernen) ins ⋮ (5.5); Brettkoordinaten mit Lichthof in Gegenfarbe (5.12); Hilfe-Verzeichnis ab 1280 px ohne Aufklapper, aktueller Abschnitt per aria-current | Nachprüfung Zyklus 2 | z2-rk-courses-*, z2-rk-stats-*, z2-rk-help-*, z2-rk-brett-koordinaten u. a. |
| 2026-10-12 | 0.758.3 | LeagueHub (z3): Werbesatz im Kopf nur für Abgemeldete (alle Breiten); alle Reiter-Seiten in derselben Inhaltsbreite, schmale Formulare darin per max-width; Raster mit gemischt breiten Karten `grid-auto-flow: dense`; Rechtsseiten-Karte endet mit der Textspalte; Links unter dem Hauptknopf grau statt Fehlerrot; Formularfelder im festen Takt (gap 12 px, Fehlerzeile `dynamic`) | Nachprüfung Zyklus 3 | z3-l-* |
| 2026-10-12 | 0.758.3 | Club/Kid/Turnier (z3): Kopf von Zahlenspalten mit Pfeil vorne rechtsbündig über `justify-content: flex-start` (Kopf ist `row-reverse`); Symbol neben umbrechendem Text: `align-items: flex-start`, Symbol `flex: 0 0 auto`; zugeklappter Text auf ganze Zeilen gerundet (`round(down, …)`); zusammengehörige Teile einer Unterzeile als unbrechbare Stücke + `text-wrap: balance`; Fußzeilen-Links als Gruppe, die geschlossen umbricht | Nachprüfung Zyklus 3 | z3-c-*, z3-k-*, z3-t-* |
| 2026-10-12 | 0.758.3 | RookHub (z3): Banner am Handy: Kurzsatz über die volle Breite, Aktionsknopf rechts in einer flachen zweiten Zeile (nie als feste Spalte neben dem Text); Zusatzhinweise im Banner nur als Chip + Zahl + ⓘ; unbeschriftete Symbolknöpfe am Handy ins ⋮-Menü mit ausgeschriebenen Punkten; /stats nutzt die gemeinsame Seitenbreite (4.1) | Nachprüfung Zyklus 3 | z3-rk-* |
| 2026-10-12 | 0.759.0 | RookHub (v1, Repertoire): im Trainer-Lernmodus steht der Zugkommentar nur einmal (Kontextkarte), unter „Diesen Zug einprägen“ nur noch der Weiter-Hinweis; PGN-Platzhalter („?“, „-“) erscheinen auch im Trainer nicht als Linienname; Zahlenfelder in Werkzeugleisten (Lochfinder-Grenzwert) als outline-Formularfeld mit Einheit als Suffix, nie als Roh-Eingabe; Seitenaktionen im Kopf stehen rechts bei der Moduswahl, nicht als zusätzliche Zeile im Titelstapel (Kopf in allen Modi gleich hoch) | Varianten-Durchsicht v1 | v1-rk-trainer-learn-comment-doppelt, v1-rk-trainer-learn-platzhalter-fragezeichen, v1-rk-holes-grenzwert-eingabe-unstyled, v1-rk-repertoire-abfragen-knopf-wandert |
| 2026-10-12 | 0.759.0 | RookHub (v1, Kurse): Zugleiste der Kurs-Durchsicht über `SanPipe` und ohne eigenen Scrollkasten (bricht ganz um); beim Import angeklebte Kapitelüberschriften im Kurskommentar werden wie in KidHub abgesetzt und fett gezeigt (`shared/course-text.ts`, nur Kommentare ohne eigene Umbrüche); Kursbeschreibung über 180 Zeichen bzw. 3 Zeilen zugeklappt mit „Mehr“/„Weniger“ als Textknopf im Satz; Schlagwörter als einzelne Abzeichen (technisches „personal“ ausgeblendet); leerer Flashcard-Stapel als `.empty-state` mit einem Knopf „Linien durchsehen“, ohne Bedienhinweis und Werkzeuge; „1 Puzzle“ per Schlüsselpaar `puzzleCount`/`puzzleCountOne` (Kurskarte, Wochenpost) | UI-Sweep v1 | v1-rk-browse-zugliste-*, v1-rk-course-comment-ueberschrift-angeklebt, v1-rk-kursseite-*, v1-rk-flashcards-marked-leer, v1-rk-falsche-mehrzahl-puzzles |
| 2026-10-12 | 0.759.0 | RookHub (v1, Partien/Analyse): mehrzeiliger Spalten-Flex am Handy immer `flex-wrap: nowrap` (sonst wird die Spalte so breit wie ihr breitester Inhalt und die Seite scrollt waagerecht); Partieseite am Handy: Kopfaktionen in einer Zeile, „Originalpartie öffnen“/„Teilen-Link kopieren“ im ⋮, „Kurz erzählt“ höchstens drei Zeilen mit Antippen = ganz; gespeicherte Partien: Filter am Handy hinter „Filter ▾“ mit Chips für gesetzte Werte, Kopfknöpfe mit Kurztext; Analyse-Titel ohne PGN-Platzhalter („Ohne Titel“, „ohne Name“); „1 Variante“ per Schlüsselpaar; Züge in Partie-Analyse und „Züge vergleichen“ über `SanPipe`/`localizeSanText`; Grund unter gesperrtem „Analyse starten“; Zahl + % mit geschütztem Leerzeichen (5.13) | UI-Sweep v1 | v1-rk-analysis-card-overflow-mobile, v1-rk-first-view-lead-long-mobile, v1-rk-games-mobile-fold-lead-filters-open, v1-rk-analysis-pgn-placeholder-title, v1-rk-plural-1-varianten, v1-rk-san-english-in-de-ui, v1-rk-analysis-jobs-disabled-no-reason, v1-rk-analysis-jobs-percent-wrap |
| 2026-10-12 | 0.759.2 | RookHub (v1-Nachrunde): Listen-Karten-Kopf zweiteilig (Text schrumpft/bricht um, Knöpfe `flex: none` rechts oben); Repertoire-Kopf am Handy: Abfragen als Symbolknopf neben der Moduswahl, beide rechtsbündig in einer Zeile; zugeklappte Texte („Mehr“ im Satz) gemessen auf 3 Zeilen gekürzt (`ClampMoreDirective`) statt fester Zeichenzahl oder `line-clamp`, gilt für Kursbeschreibung und „Kurz erzählt“/Roast — dort jetzt mit sichtbarem „Mehr“/„Weniger“; generische Beschriftung `common.showMore`/`common.showLess` (ersetzt `courses.detail.descMore/descLess`, `courses.reimport.more/less`, `chessable.useExtension.more/less`, `puzzles.bar.more`); Engine-Linien der Auswertung und der Live-Engine über `SanPipe` (5.14) | Nachprüfung v1 | v1-rk-analysis-jobs-percent-wrap, v1-rk-repertoire-abfragen-knopf-wandert, v1-rk-kursseite-beschreibung-vorlauf-handy, Nebenbefunde Engine-Linien englisch / „Kurz erzählt“ ohne „Mehr“ |
| 2026-10-12 | 0.760.0 | RookHub (Analysebrett): „Sparring gegen Maia“ nicht mehr als feste Karte, sondern über das ⋮ der Stellung einblenden, ✕ blendet aus, während eines Sparrings immer sichtbar (5.5); Eröffnungs-Explorer standardmäßig eingeklappt, gemerkter Aufklapp-Zustand je Gerät bleibt (5.12) | Nutzerwunsch: Analysebrett zu voll | Nutzerwunsch 2026-10-12 |
| 2026-10-13 | 0.761.0 | RookHub/Turnier/KidHub (e1): Datum/Uhrzeit nur über Locale-Formate der DatePipe statt fester `dd.MM`/`HH:mm`-Muster (Wochenpost `EEE, mediumDate · shortTime`, Listen `short`, 5.13); Turnierkarte „1 Teilnehmer“ per Schlüsselpaar `tournamentDirectory.players`/`playersOne`; KidHub-Start: Weiter-Knopf zweiteilig (`kids.home.continue` + `kids.home.puzzleN`, Trenner als `::before`, `continueAt` entfällt), Puzzles-Kachel mit `&ngsp;` und „· “ als `::before` vor den Sternen | UI-Sweep e1 | e1-rk-date-fixed-pattern, e1-t-plural-1-players, e1-k-start-continue-dot-wrap, e1-k-start-levels-done-stars-glued |
| 2026-10-13 | 0.761.0 | RookHub (e1): Spielerkarte der Spielervorbereitung zweisprachig — Texte `playerCard.*` (en/de/hr/hu), Züge in den Figurenbuchstaben der Sprache, Datum `mediumDate`, Prozent nach Sprache (en/hu „39%“, de/hr „39 %“); LeagueHub bleibt deutsch (Abschnitt 6); Maia-Stärkefeld mindestens 128 px; Partie korrigieren am PC: Runde mindestens 88 px (Ort 1fr); Segmente „Weiß | Schwarz | Automatisch“ alle groß | UI-Sweep e1 | e1-rk-prep-card-german, e1-rk-maia-strength-cut, e1-rk-edit-round-cut, e1-rk-scoresheet-side-auto-case |
| 2026-10-13 | 0.761.0 | RookHub/Turnier (e1, Sprache): Prozent zentral über `formatPct`/`PctPipe` (`shared/format/pct.ts`) — en/hu „46%“, de/hr „46 %“ (5.13; Explorer, Zugbaum, Genauigkeit, Partien, Statistik, Freunde, Wochenpost); en.json-Anführungszeichen einheitlich “…” (6); Sprachnamen im Satz in der Oberflächensprache, Eigenbezeichnung nur in Sprachauswahlen; Hilfe-Sätze „Your games are under …“/„In … Catalog, you see …“; Datenschutz „/motivation, option “aus” (off)“ | UI-Sweep e1 | e1-rk-percent-space-en, e1-rk-en-anfuehrungszeichen-gemischt, e1-rk-kurs-originalsprache-eigenname, e1-rk-hilfe-partien-satz, e1-rk-datenschutz-motivation-aus |
| 2026-10-13 | 0.762.0 | RookHub/Turnier (u1): Breitbild-Stufe ≥ 2400 px mit Token `--page-max-width-wide` (1880 px) nur für Raster-, Tabellen- und Brettseiten, opt-in in `@media (min-width: 2400px)`; Lese-/Formularseiten bleiben (4.1/4.2); Dashboard 5 Kachelspalten, Kurse 6 Spalten, Statistik zweispaltig (Themen-Paar rechts); Kopfleiste randlos, Inhalt auf 2400 px Mitte; Ladestand der Spielervorbereitung „seit …“ als Datum der Sprache; en-Hilfe ohne „Under ☰ → … you …“ | UI-Sweep u1 (ultrawide) + Englisch-Nachprüfung | u1-x-breite-stufe, u1-rk-dashboard-5spalten, u1-rk-navbar-raender, u1-rk-stats-2spalten |
| 2026-10-13 | 0.762.0 | RookHub (u1, Bretter): Brettseiten wachsen ab 2400 px nur bis zur Fensterhöhe — Analyse drei Spalten (Brett ≤ 1 100 px | Engine + Züge | Explorer offen + Repertoires + FEN/PGN, Seite ≤ 2 560 px; offener Explorer dort nur für die Sitzung, der gemerkte Zustand für schmale Fenster bleibt), Partie-Ansicht vier Spalten (Brett ≤ 1 080 px, Zugliste 280 px, Auswertung zweispaltig je 400–520 px), Repertoire im Token `--page-max-width-wide` mit Brett ≤ 1 040 px; Breitbild-Abfrage im Code über `mediaSignal()` (`shared/layout/wide-media.ts`); Raster mit auto-Spalten neben einer gedeckelten Spalte immer `justify-content: center` (Kalkulations-Modus: kein Loch zwischen Brett und Seitenspalte, alle Breiten) | UI-Sweep u1 (Ultrawide) | u1-rk-analyse-3spalten, u1-rk-partie-brett, u1-rk-repertoire-brett, u1-rk-calc-luecke |
| 2026-10-13 | 0.762.0 | Turnier/LeagueHub (u1, Hubs): Turnierkalender ab 2400 px Liste + Karte nebeneinander (Reiter „Liste & Karte“, Karte sticky); Turnier-Detail und `/t/:id` ab 2400 px Paarungen rechts neben Spielern/Teams (eigener Scroll-Kasten), Seite im Token; LeagueHub-Fußzeile in allen Breiten am Fensterende (Flex-Spalte wie ClubHub); LeagueHub ab 2400 px mittlere Seiten 1 880 px, Bretter vierspaltig (8.2/8.4) | UI-Sweep u1 (Ultrawide) | u1-t-kalender-karte, u1-t-turnier-paarungen, u1-l-fuss-schwebt, u1-l-prognose-bretter |
| 2026-10-13 | 0.762.2 | RookHub/Turnier (u1-Nachprüfung, alles-voll-2): Kopfleiste ab 2400 px auf die Kante des 1 880-px-Inhalts statt auf 2 400 px; Turnierkalender „Liste & Karte“: Reiter-Hülle `overflow-x: clip` (kein waagrechtes Scrollen mehr, sticky bleibt), Karte `100vh - 16rem` (samt Legende im Fenster); Repertoireliste ab 2400 px Kartenspalten ≥ 420 px; Statistik ab 2400 px: Umschalter nicht gestreckt, ohne Themen-Paar alles volle Breite; Paarungen ohne Daten: Satz mit Grund statt leerem Tabellenkopf (`tournaments.pairings.none`) | UI-Sweep alles-voll-2 (Selbstprüfung u1) | u1-rk-navbar-raender, u1-t-kalender-karte, u1-x-breite-stufe, u1-rk-stats-2spalten, u1-t-turnier-paarungen |
| 2026-10-13 | 0.763.0 | Turnier (a1): Favoriten-Stern leer in `--mat-sys-on-surface-variant`, gesetzt Bernstein mit der Textfarbe gemischt (≥ 3:1 hell und dunkel); Startliste: Sternspalte 40 px, Namen einzeilig mit `title`; Kopf 769–1023 px „Zu RookHub“ nur Symbol, Spacer ≥ 24 px; Passwort-Masken ohne „Anmelden“ im Kopf; Turnierdetail 600–899 px „Melden“ in Kurzform; Quell-Link im Primär; „Spieler verfolgen“ immer rechts; Admin-Nutzerliste am Handy Name allein in Zeile 1; Fußzeile 60 % statt 47 % (≈ 5,7:1), Hover voll deckend, Impressum + Datenschutz am Handy als gemeinsame Zeile | Kontrast < 3:1 bzw. < 4,5:1, springende Zeilen/Knöpfe, randvolle Kopfleiste | UI-Sweep a1: a1-t-fav-stern-hell, a1-t-namen-umbruch-tablet, a1-t-navbar-tablet-en, a1-t-reset-kopf-anmelden, a1-t-melden-allein-tablet, a1-t-quelle-link-standardfarbe, a1-t-verlauf-verfolgen-ort, a1-t-admin-handy-knopf, a1-t-fuss-kontrast, a1-t-fuss-rechtslinks-en |
| 2026-10-13 | 0.763.0 | LeagueHub (a1): Breitbild ≥ 2400 px auch für `.wrap.wide` (Formular prüfen/korrigieren, Brett bis Fensterhöhe ≤ 960 px), 6 Prognose-Bretter 3 + 3, Übertragungen-Tabelle 1 208 px; Links ohne Klasse in `--ink`; gesperrte Knöpfe mit festen Farben statt Deckkraft + Grund unter „Partien prüfen“; Kontaktadresse unter „Link senden“ grau; Vereinspartien am Tablet (Container 641–960 px) Namen mit „…“, Eröffnung ≥ 14ch; Vereine-Einleitung ein Absatz mit ⓘ am Satzende; Mehrfach-Kontovorschläge als umrahmte Fläche; Wartezeit des Formulars „1:02:05“ / „seit 1 Tag 18 Std.“, ab 30 min Hinweis, Nachsatz in Textgröße mit Strich als `::before` | UI-Sweep a1 | a1-l-konten-mehrfachgruppe, a1-l-vereine-einleitung-info, a1-l-passwort-mail-link-rot, a1-l-vereinspartien-tablet-eroeffnung, a1-l-prognose-ultrawide-6-bretter, a1-l-formular-wartezeit, a1-l-link-browserfarbe, a1-l-partien-pruefen-gesperrt, a1-l-korrigieren-ultrawide, a1-l-uebertragungen-ultrawide |
| 2026-10-13 | 0.763.0 | RookHub (a1, Partieseite `/g`, `/games/:id`, `/club-games/:id`): „Partie analysieren“ + Grund in eigener Spalte ≤ 280 px (⋮ bleibt in der Knopfzeile, 5.4); 769–1279 px Knöpfe in eigener Zeile unter dem Titel, Meta-Abzeichen `nowrap`; Name + Elo je Spieler als Einheit, „(Elo n)“ ohne Umbruch (5.13); Brett-Abzug `100vw - 400px` (Tablet ≈ 420 statt 380 px); Brettleiste nie breiter als das Brett, Handy-Nebenknöpfe 36 px (5.12); ab 2400 px Auswertungsraster `min-content 1fr` (Meisterpartien direkt unter Repertoires); „Kurz erzählt“ ≤ 75ch je Zeile (4.6 Regel 4); Ladefehler dreigeteilt: 403 Vereinspartie → Sperrkarte mit Klartext + „Zur Startseite“, 4xx → „gibt es nicht“ + Weg zurück, Netz/5xx → `app-load-error` mit „Erneut versuchen“ (5.10/5.11) | ⋮ allein in einer Zeile, Titel Wort für Wort umbrochen, Leiste ragte übers Brett, Sackgasse ohne Grund | UI-Sweep a1: a1-rk-shared-kopf-grund, a1-rk-partie-kopf-tablet, a1-rk-elo-verwaist, a1-rk-partie-tablet-brett, a1-rk-brettleiste-plus, a1-rk-ultrawide-seitenspalten, a1-rk-recap-zeilenlaenge, a1-rk-vereinspartie-fehler-sackgasse |
| 2026-10-13 | 0.763.0 | KidHub/ClubHub (a1): KidHub ab 2400 px Brett bis Fensterhöhe (≤ 1 240 px), Start/Karten 1 880 px mit größeren Kacheln (`--kid-wide-max`); Startkacheln am Tablet 2 × 2; Kurs-Zähler als `.kid-counter`; Masken-Pillenreihe 16 px Abstand nach oben; „Konto löschen“ auch die Anleitung für Eltern zugeklappt, Kindersatz unter der Einleitung (`kids.accountDeletion.parentsHowTo`). ClubHub: gesperrte Knöpfe ohne Deckkraft (gestrichelt, `--muted`), fehlende Eingabe als Hinweis statt Sperre; Trenner „ · “ in Metazeilen; Seitenkopf-Knöpfe neben dem Titelblock; Rechtsseiten-Karte linksbündig; Matrix-Seiten ab 2400 px 1 880 px | Ultrawide ungenutzt, verwaiste Kachel, Kontrast 2,4:1, Vorlauf 42 %, Kanten fluchteten nicht | UI-Sweep a1: a1-k-ultrawide-board-small, a1-k-ultrawide-raster, a1-k-home-tablet-orphan-card, a1-k-course-counter-plain, a1-k-auth-mail-link-button-gap, a1-k-deletion-fachjargon, a1-c-disabled-button-contrast, a1-c-groups-meta-separator, a1-c-fold-lead-group-detail-laptop, a1-c-legal-card-vs-header-width, a1-c-wide-matrix-ultrawide |
| 2026-10-13 | 0.763.0 | RookHub (a1, Analyse): Bewertungsleiste mit Rahmen `--mat-sys-outline`; Brettspalte klebt erst ab 900 px (dort 300 px für die Seitenspalte frei), 769–899 px mittig einspaltig (5.12); Pfeile erst auf ein gemessenes Brett (Analysebrett + `app-chess-board`, ResizeObserver-Arbeit im nächsten Frame); Leerzustand: Hinweiszeile ohne zweites Abblassen (5.10, Aufträge + Favoriten); Partie-Analysen: Einwurf-Formular bei vorhandenen Analysen zugeklappt hinter „Partie einwerfen“ (Hauptknopf im Kopf, im Leerzustand offen, PGN-Feld 3 Zeilen wachsend), Einleitung ein Satz ≤ 75ch + ⓘ, Knöpfe immer rechts über dem Grund, Karten-Meta am Handy eigene linksbündige Zeile; Partie-Analyse und „Züge vergleichen“ ab 2400 px in der 1 880-px-Spalte, Brett bis Fensterhöhe (4.1); Aufträge: 12 px zwischen Kopfknöpfen und Einleitung, en „Analysis board“ | Weißanteil unsichtbar, klebendes 539-px-Brett am Tablet, Konsolenfehler, Kontrast ≈ 2,5:1, Vorlauf 57–92 %, Brett 375–520 px in 3 440 px | UI-Sweep a1: a1-rk-evalbar-hell, a1-rk-analyse-tablet-brett, a1-rk-svg-nan-pfeile, a1-rk-leer-hinweis-blass, a1-rk-partie-analysen-vorlauf, a1-rk-ga-intro-zeile, a1-rk-ga-grund-abseits, a1-rk-ga-meta-umbruch, a1-rk-analyse-unterseiten-ultrawide, a1-rk-jobs-kopf-handy |
| 2026-10-13 | 0.763.0 | RookHub (a1, Partien/Prep/Teilen): `/games` in `--page-max-width` (statt fest 1 040 px) und ab 2400 px 1 880 px, Filter als `mat-select` outline wie `/games/mistakes` (5.8), Leerkarte ein Satz + „PGN hochladen“ (5.10), am Handy 12 px unter der Filterzeile, Einleitung `text-wrap: pretty`; Punktepartie-Liste ab 600 px festes Raster mit „Spielen“ rechts über Titel- und Metazeile (5.2); Punktepartie-Brett, Spielervorbereitung (Blöcke nebeneinander, `auto-fit`) und geteilte Linie/Rekonstruktion ab 2400 px breit bzw. Brett bis Fensterhöhe (4.1); geteilte Linie/Rekonstruktion stapeln unter 900 px (4.2, Brett ≤ Fensterhöhe); `permissionGuard` wie `menuGuard`: Hinweis „nicht freigeschaltet“ bzw. Anmeldung mit Rücksprung (5.11); Rekonstruktions-Kartentitel in Textfarbe, Akzent bei Hover/Fokus (3.1); Partieformular: Grund des gesperrten Knopfs in eigener Zeile darunter (5.4); geteilte Linie: Datum `nowrap`, Trenner „ · “ als `::before`, am Handy „Name · Datum“ einzeilig mit „…“ (5.13) | feste 1 040-px-Spalte, native Auswahl, doppelter Leertext, springender Knopf, stille Umleitung, Browser-Linkfarbe, ineinanderlaufende Sätze, Brett 360–680 px | UI-Sweep a1: a1-rk-games-ultrawide-schmal, a1-rk-games-native-auswahl, a1-rk-games-leer-zwei-saetze, a1-rk-games-handy-filter-abstand, a1-rk-guess-tablet-spielen, a1-rk-guess-brett-ultrawide, a1-rk-prep-ohne-recht-stumm, a1-rk-recon-titel-linkfarbe, a1-rk-geteilt-brett-ultrawide, a1-rk-geteilt-recon-tablet, a1-rk-prep-ultrawide, a1-rk-scoresheet-grund-trenner, a1-rk-geteilte-linie-datum-handy |
| 2026-10-13 | 0.763.0 | RookHub (a1, Kurse): Linien durchsehen ab 2400 px im Token `--page-max-width-wide`, Brett/Zugleiste/Kommentar bis Fensterhöhe; Brett-Untergrenze 400 px statt 560 px (Laptop: Linienknöpfe über der Falz); Zugnummer + weißer Zug als ein nicht umbrechendes Stück; Kursliste 600–1023 px: Titel links, Knöpfe rechts, Suche volle Breite darunter; Kennzahlen der Kursseite als Subgrid (Werte einer Zeile auf einer Linie, auch bei umbrechender Beschriftung); Fortschrittsspur global aus der Textfarbe (16 %, hell und dunkel sichtbar); „Schwarz am Zug“-Punkt global schwarz mit 2-px-Ring aus der Textfarbe (70 %); Spielweise-Dialog Sekundärtexte direkt `--mat-sys-on-surface-variant`, Kachelname `--mat-sys-on-surface` (nie Prozent von currentColor im Dialog — der ist schon gedimmt) | leere Breite, Knöpfe unter der Falz, Zugnummer allein am Zeilenende, Knöpfe links in eigener Zeile, Werte versetzt, Spur 1,17:1, Punkt ≈ 1,4:1, Dialogtext ≈ 3,4:1 | UI-Sweep a1: a1-rk-browse-breitstufe, a1-rk-zugnummer-allein, a1-rk-browse-laptop-linienknoepfe-falz, a1-rk-kennzahl-beschriftung-umbruch, a1-rk-kurse-tablet-kopf, a1-rk-fortschritt-spur-hell, a1-rk-spielweise-dialog-hell, a1-rk-am-zug-punkt-dunkel |
| 2026-10-13 | 0.763.0 | RookHub (a1, Endlos-Verlauf/Aufgabenblätter): Endlos-Verlauf in `--page-max-width` (statt fest 900 px), ab 2400 px 1 880 px; Datum `short` (5.13), Tabellenzellen `nowrap` mit eigenem `overflow-x`; Leersatz in `--mat-sys-on-surface-variant`, Symbol 45 %; Handy-Kennzahlen 3 + 2 mit Beschriftung 0,75 rem/65 %; Aufgabenblatt bearbeiten: Diagramme 168 px, Tablet 140 px (nie kleiner als Handy), ab 2400 px 220 px in 1 880 px; Grund unter gesperrtem „Stellung hinzufügen“ als `mat-hint` (5.4); Liste am Handy Knöpfe oben rechts in der Titelzeile (5.2); Druckvorschau ≤ 700 px Zugangabe unter der Überschrift, Überschrift `overflow-wrap: break-word`; Löser `/w/…` ab 2400 px Karte 1 100 px, Brett bis 1 000 px/Fensterhöhe; Flashcard-Koordinaten in `currentColor` 70 % statt festem Dunkelbraun | Kontrast 2,1:1 bzw. unsichtbar im Dunkeln, Datum/Köpfe umbrochen, verwaiste Kennzahl, 900-/640-px-Insel in 3 440 px, Diagramme 88–132 px, Knopf ohne Grund gesperrt, Knöpfe in eigener Zeile, „Grundreih / e“ | UI-Sweep a1: a1-rk-endless-verlauf-leer-kontrast, a1-rk-endless-verlauf-tabelle-datum, a1-rk-endless-verlauf-ultrawide, a1-rk-endless-verlauf-handykarte, a1-rk-ws-detail-bretter-klein, a1-rk-ws-hinzufuegen-gesperrt, a1-rk-ws-liste-aktionen-eigene-zeile, a1-rk-ws-druck-titel-umbruch, a1-rk-w-loeser-ultrawide, a1-rk-flashcard-koordinaten-dunkel |
| 2026-10-13 | 0.763.0 | RookHub (a1, Puzzle-Löser): ab 2400 px Seite im Token `--page-max-width-wide`, Brett ohne 820-px-Deckel bis Fensterhöhe (≥ 360 px Seitenspalte bleibt; Standard, Endlos-Spielbrett, Buch/Kurs/Tagespuzzle/Wochenpost); 769–899 px einspaltig mit Brett mittig bis Fensterhöhe (Seitenkarte vorher ~270 px); Kurs-Kommentar ungekürzt, aber als eigener Block hinter Kontext-Card, Status-Card und Aktionsleiste; „Überspringen“ in `--mat-sys-on-surface-variant` statt Deckkraft 0,7; Wochenpost 8 px zwischen Fortschrittszeile und Umschaltknopf; Statistik-Kennzahlen `auto-fit` (3 + 2) mit Ellipse; Teilen + ⋮ als Einheit (5.12); Endlos: Themen-Chips mit `font-family: inherit`, Sitzungszähler 65 % statt 50 %, Verlauf-Link 0,9 rem mit voller mat-button-Tippfläche (statt 28 px) | Brett 816 px in 3 440 px, Bedienung 3,4 Bildschirme unter der Falz, Kontrast 3,35:1, ⋮ allein in einer Zeile, Kennzahlen ragten aus der Karte | UI-Sweep a1: a1-rk-loeser-breitstufe, a1-rk-puzzle-brett-ultrawide, a1-rk-tablet-seitenspalte-eng, a1-rk-kommentar-schiebt-aktionen, a1-rk-skip-kontrast-hell, a1-rk-einfachmodus-knopf-umbruch, a1-rk-wochenpost-fortschritt-klebt, a1-rk-puzzle-statistik-tablet-ueberlauf, a1-rk-puzzle-menue-allein-tablet, a1-rk-endless-chips-schrift, a1-rk-endless-verlauf-link-klein |
| 2026-10-13 | 0.763.0 | RookHub (a1, Repertoire): Bearbeiten ohne 800-px-Deckel, ab 900 px Ablage + Dateiliste zweispaltig; Ablage-Rand `currentColor` 50 % (hell ≈ 3,3:1), Symbol 60 %, Rand beim Darüberziehen in Primär; Brettkoordinaten brown auf dunklen Feldern dunkel mit hellem Hof (≈ 6:1, alle Bretter, 5.12); Brett einspaltig bis 640 px (`min(100%, 640px, 100vh - 480px)`); Seitenpanel mindestens Brett + 56 px hoch, Linienliste mit Weiterscroll-Schatten, einspaltig ohne eigenen Kasten (5.3); Lochfinder: Kopfknopf „Abfragen“ als Rahmenknopf (5.4), Karte vor der Suche so hoch wie ihr Inhalt, am Handy Werkzeug vor dem leeren Brett; Trainer: Brett `100vh - 200px`, einspaltig `min(100%, 100vh - 420px)` + Infospalte volle Breite, ab 2400 px Seite im Token, Brett ≤ 1 100 px bis Fensterhöhe, Seitenspalte ≤ 640 px (4.1); Flashcards: ab 2400 px Lernkarte bis Fensterhöhe (≤ 1 100 px, Digital-Ansicht im Token, Druckvorschau bleibt 1 000 px), Tastaturhinweis bei `pointer: coarse` aus (5.11) | Ultrawide/Tablet ungenutzt, Rahmen ≈ 1,5:1, Koordinaten ≈ 1,5:1, Kasten im Kasten, zwei Primärknöpfe, Vorlauf 71 % | UI-Sweep a1: a1-rk-repertoire-edit-breite, a1-rk-dropzone-rahmen-hell, a1-rk-brett-koordinaten-dunkle-felder, a1-rk-tablet-brett-400, a1-rk-linienliste-scrollkasten, a1-rk-holes-zwei-hauptknoepfe, a1-rk-holes-karte-leer-hoch, a1-rk-holes-handy-brett-vor-werkzeug, a1-rk-trainer-ultrawide-brett, a1-rk-trainer-brett-hoehe, a1-rk-flashcards-ultrawide, a1-rk-flashcards-tastaturhinweis-handy |
| 2026-10-13 | 0.763.0 | RookHub/Turnier (a1, Profil, Dashboard, Admin, Bestenlisten, Statistik, Freundesvergleich, Hilfe, Datenschutz): Profil-Hinweise/Zwischentitel aus der Textfarbe (`color-mix` currentColor 70–80 %, `inherit`) bzw. `--rh-warn`/`--rh-success` statt fester Hellgrau-Werte; Profilformular (geteilt mit der Turnierseite): alle Felder `subscriptSizing="dynamic"`, Abstand einheitlich 16 px, Suchblock per Containerabfrage — < 680 px Knopf (40 px) und Hinweis nebeneinander über volle Breite, < 480 px untereinander mit Hinweis 16 px eingerückt wie `mat-hint`; Admin-Nutzerliste bis 899.98 px als Karten (Einsteigen + ⋮ rechts in der Kopfzeile, Gruppenzeile nur mit Gruppen), Tabelle: Datum/Aktionen `nowrap`; Dashboard: Zähler-Kacheln mit `…One`-Einzahl, Puzzle-Genauigkeit über `formatPct`, Kachelknöpfe ohne Mindestbreite, einzeilig, Zeile bricht um; Bestenlisten 1 / 2 (≥ 600 px) / 4 (≥ 1 100 px) Spalten, Zeile rechts 12 px Polster; Freundesvergleich: Zahlenspalten fest 6rem (Handy 5.5rem), ab 2400 px beide Karten nebeneinander in 1 880 px; Statistik ohne Versuch EINE Leerkarte + „Puzzles lösen“, Level-Hinweis nach Ausweichen auf „Alle“ mit Grund (`stats.levelEmptySwitched`); de: »…« → „…“, Ergänzungsstrich mit U+00A0/U+2060 | Kontrast ≈ 1,2–1,8:1 im hellen Design, springende Feldabstände, Speichern unter der Falz, verdeckte Aktionen am Tablet, „1 Kurse“, „78.6 %“, 3 + 1-Raster, harte Trennung „Abzugsan-griff“, Sackgassen-Leerkarten | UI-Sweep a1: a1-rk-profile-hell-blass, a1-t-profil-feldabstaende, a1-rk-profil-suche-falz, a1-rk-admin-nutzer-schmal, a1-rk-dash-mehrzahl, a1-rk-dash-prozent-komma, a1-rk-dash-play-versatz, a1-rk-dash-puzzles-knoepfe-umbruch, a1-rk-hilfe-guillemets, a1-rk-bestenlisten-raster, a1-rk-bestenlisten-eigene-zeile, a1-rk-datenschutz-ergaenzungsstrich, a1-rk-freundesvergleich-spalte, a1-rk-freundesvergleich-breit, a1-rk-statistik-leer, a1-rk-statistik-level-hinweis |
| 2026-10-13 | 0.763.1 | Nachprüfung a1 (Lauf a1-nachpruef, 116/119 behoben): Partie-Kopf 769–1279 px — steht dort nur das ⋮, bleibt es rechts neben dem Titel statt eigener Zeile; Partien-Leerkarte: 40-px-Symbol nur direkt in der Karte (`> mat-icon`), nicht im Knopf; Bestenlisten ab 1 400 px bis 1 400 px breit (vier Spalten kürzten Namen); Partie-Analysen: Einleitung 12 px unter der Knopfzeile; Kurs-Löser ≥ 2400 px Brett `100vh - 200px`; Repertoire-Trainer einspaltig Brett `100vh - 540px` (Einprägen-Knopf über der Falz); LeagueHub: Strich vor dem Formular-Nachsatz bringt sein Leerzeichen selbst mit (`"\00a0–\00a0"`, Angular entfernt Leerraum), Vereinspartien am Tablet kürzt nur der Name, die Elo bleibt; ClubHub: Metazeilen-Trenner als `::after` am vorigen Element (bei Umbruch am Zeilenende, nie am Zeilenanfang) | Folgefehler der a1-Umsetzung | Nachprüfung a1: neu-rk-partie-kopf-tablet-nur-menue, neu-games-leer-knopf-icon, neu-rk-bestenlisten-namen-gekuerzt, neu-ga-intro-klebt-handy, neu-loeser-breitstufe-scroll, a1-rk-trainer-brett-hoehe, a1-l-formular-wartezeit, neu-l-vereinspartien-tablet-elo-doppelt, neu-c-meta-trenner-zeilenanfang |
| 2026-10-14 | 0.765.0 | RookHub (b1, Repertoire): Trainer — Brett wächst vor der Seitenspalte (`flex-grow` 10 : 1, Basis 480 + 340 px bleibt), Gruppe mittig; der Höhenabzug `100vh - 540px` gilt nur 600–899 px, am Handy Brett volle Inhaltsbreite; Repertoire-Liste: 2400-px-Rasterregel (420 px) HINTER der Grundregel; Karte/Detailkopf ohne „Keine Beschreibung“ (Zeile nur mit Inhalt); Linienliste: ab 21 Linien in mehreren Kapiteln startet nur das erste Kapitel offen, je Kapitel höchstens 15 Linien + „Weitere N Linien anzeigen“ (bei aktivem Stellungsfilter alles offen), Flashcard-Kästchen 18 px in 44-px-Trefferfläche; Stellungsfilter startet in der gemeinsamen Ausgangsstellung der Linien (FEN-Repertoires), ohne gemeinsame Startstellung kein Filter, Zugnummern ab der FEN („1… Kd8“); Lochfinder: Einleitungssatz je Auswahl (Lichess online / lokal / Meister), das 15-Abfragen-Limit hinter dem ⓘ | Brett 696 px bei 1 920 × 1 080 bzw. 305 px am Handy, 300-px-Karten in 3 440 px mit gekürzten Titeln, Füllzeilen, Liste ≈ 14 Bildschirme, 13-px-Tippziel, Filterbrett in der Grundstellung über Endspiel-Linien, Erklärtext zu nicht vorhandenen Bedienelementen | UI-Sweep b1: b1-rk-trainer-brett-1920, b1-rk-trainer-brett-handy-schmal, b1-rk-repertoire-karten-ultrawide-300, b1-rk-keine-beschreibung, b1-rk-repertoire-linien-handy-lang, b1-rk-linienliste-auswahl-klein, b1-rk-repertoire-filterbrett-fen-start, b1-rk-holes-intro-lokal |
| 2026-10-14 | 0.765.0 | RookHub (b1, Anmeldung/Dashboard/Profil/Nachrichten/Admin/Datenschutz): bietet der Fehlerkasten den nächsten Schritt an („Passwort vergessen?“, „Neuen Link anfordern“), entfällt derselbe Link in der Linkzeile darunter; Dashboard `grid-auto-flow: row dense` (nicht beim Anpassen), ab 2400 px feste 5 Kachelspuren; Untertitel mit mehreren Angaben als Teile, Trenner „ · “ als `::before` (Puzzles: „Elo … · … gelöst“, kein „|“ im Text, Teilübersetzungen ohne doppeltes „%“); Profil: API-Tokens ein Satz + Bereiche hinter (?), Externe Engine ein Satz, direkte Einrichtung (Hinweis, Adresse, Anleitung) zugeklappt hinter „Einrichten“, Linktext ohne Scope; Token-/Hintergrundfeld am Handy volle Breite; Nachrichten: „Senden“ nur beim Senden gesperrt, leer → Hinweis „Schreib zuerst eine Nachricht.“ (5.4); Admin-Kartenliste 12 px vor der Blätterleiste; „Wort-⁠/Wort“ mit U+2060 zwischen Strich und Schrägstrich (de/hu, 5.13) | doppelter Link, Loch neben „Wochenpost“, 6 schmale Spalten, „ | “ am Zeilenende, Textwand, 15 px schmaleres Feld, gesperrter Knopf ohne Grund, Seitenwahl klebte, Zeile begann mit „/“ (WebKit) | UI-Sweep b1: b1-rk-login-passwort-vergessen-doppelt, b1-rk-dash-raster-angepinnte-kurse, b1-rk-dash-puzzles-pipe, b1-rk-profil-tokens-engine-textwand, b1-rk-profil-lichess-token-feld-schmal, b1-rk-messages-senden-gesperrt, b1-rk-admin-handy-seitenwahl-klebt, b1-w-privacy-strich-slash |
| 2026-10-14 | 0.765.0 | RookHub (b1, Analyse/Navigation): Partie-Analyse — Zugliste eine Zeile je Vollzug (Nr. \| Weiß \| Schwarz, Bewertung rechtsbündig ≥ 5ch, Nr. 65 %), einspaltig (< 769 px) ohne eigenen Scrollkasten, daneben mit Ausblend-Rand (`.more`); ab 1200 px Brett bis `min(760px, 100vh - 240px)`, Liste so hoch; „Züge vergleichen“ ab 1200 px Brett bis `min(620px, 100vh - 260px)`, „Zum Analysebrett“ als Rücklink (`mat-button`) über dem Titel, Statuszeile nur solange nicht fertig; Zugbaum: Bewertung im gewählten Zug aus `--mat-sys-on-primary` (85 %); Analyse-Kopf trägt 12 px Abstand selbst (h1 ohne Rand); „Partie-Analysen“ und „Gegner vorbereiten“ mit Material-h1; Gast-Leiste Anmelden · Registrieren · ☰; Untermenüs am Handy über dem Hauptmenü (5.5) | Halbzug-Raster mit springender Lesefolge, Scrollkasten im Scrollkasten, Brett 520/376 px bei 1920 × 1080, zwei gleiche Knöpfe, „+0.37“ ≈ 1,6:1 dunkel, „Verlauf“ klebte am Brett (WebKit), Titelgrößen sprangen, ☰ zwischen den Konto-Aktionen, Untermenü schnitt das Hauptmenü an | UI-Sweep b1: b1-rk-analyse-zugliste-halbzuege, b1-rk-analyse-zugliste-scrollkasten, b1-rk-analyse-unterseiten-brett-1920, b1-rk-zuege-vergleichen-zwei-knoepfe, b1-rk-zugbaum-bewertung-aktiv-dunkel, b1-w-analyse-verlauf-klebt, b1-rk-h1-uneinheitlich, b1-rk-navbar-gast-menue-mitte, b1-rk-nav-konto-untermenue-handy |
| 2026-10-14 | 0.765.0 | LeagueHub (b1): ⋮-Menü der Vereinspartien `lh-menu` (Fläche/Linie/Radius 8/Barlow, „Löschen“ rot); ⓘ-Kästen `fit-content`; Prognose-ⓘ am Handy ohne 440-px-Mindestbreite, Spalte „Prognosen“ und Rundenzeile weg, Kopf ohne Versalien; Sperrkarte ≤ 760 px; „Partien hinzufügen“-Einleitung `.info-inline` (ⓘ am Satzende); Vereinspartien am Tablet Namen ungekürzt (Elo zweite Zeile), ab 2400 px Tabelle 1 440 px; Formular-Zugliste einspaltig ohne eigenen Rollbereich; Häkchen-Grundregel 18 px/`--ink`; Partienzahl „(3.115)“ mit Tausenderpunkt und .3em Abstand; Wartezeit „seit 2 Tagen“ mit U+00A0, Halbgeviertstrich; 404 mit LeagueHub-Knopf; „Passwort vergessen“-Hinweis ohne Deckkraft (Spezifität 0,2,3) | Hauptinformation abgeschnitten/gekürzt, leere Flächen, Material-Optik, Browserblau, Kontrast ≈ 4,1:1 | UI-Sweep b1: b1-l-prognose-info-tabellen-handy, b1-l-info-panel-rechts-leer, b1-l-zeilenmenue-material, b1-l-404-knopf-material, b1-l-passwort-mail-deckkraft, b1-l-sperrkarte-breit, b1-l-hinzufuegen-info-abgesetzt, b1-l-vereinspartien-tablet-namen, b1-l-vereinspartien-ultrawide, b1-l-formular-wartezeit-umbruch, b1-l-korrigieren-zugliste-kasten, b1-l-partienzahl-format, b1-l-haekchen-browserblau |
| 2026-10-14 | 0.765.0 | RookHub (b1, Kurse/Kurs-Löser/Flashcards/Brett): Kurs-Löser nach Lösen/Aufgeben nur EIN „Nächstes Puzzle“ (Status-Card), Abzeichen/„Tags anzeigen“ in der Textspalte der Kontext-Card, ab 2400 px Kommentar 1 rem und ≤ 68ch; Kursdetail: Kennzahlen in allen Breiten hinter der Aktionszeile, Studienbuch ohne „0/0“ (Satz der Kurskarte, „Linien durchsehen“ als Hauptknopf), Kapitelzähler 7ch rechtsbündig; Linien durchsehen bis 899.98 px einspaltig, Liste ohne 260-px-Kasten mit klebenden Kapitelköpfen; Flashcards: verdeckte Seite `visibility: hidden` nach halber Drehzeit, Scrollen der Rückseite im Inneren, Vollbild-Knopfzeile in Kartenbreite; Brettkoordinaten brown auf hellen Feldern dunkel wie auf dunklen (≈ 12:1) | doppelter Hauptknopf, Link 34 px aus der Flucht, 85 Zeichen je Zeile, Hauptknopf bei 45–48 %, „0/0“ ohne Aussage, springende Balkenenden, Kasten im Kasten/300-px-Liste am Tablet, Safari zeigte gespiegelte Rückseite, Knopf 240 px neben der Kartenecke, 3,9:1 | UI-Sweep b1: b1-rk-seq-doppelt-naechstes-puzzle, b1-rk-loeser-tags-link-versatz, b1-rk-loeser-kommentar-zeilenlaenge-ultrawide, b1-rk-kursdetail-vorlauf-laptop, b1-rk-studienbuch-fortschritt-0-0, b1-rk-kapitel-balken-versatz, b1-rk-browse-tablet-eng, b1-rk-browse-liste-kasten-einspaltig, b1-w-flashcard-flip, b1-rk-flashcards-vollbild-knopf-verrutscht, b1-rk-brett-koordinaten-helle-felder |
| 2026-10-14 | 0.765.0 | Turnierseite (b1, Kalender/Turnier-Tabellen): Kalender-Filterfeld in Zeilen nach Sinn (Suche allein, Chips, Schalter, Bedenkzeit + „Mind. Teilnehmer“ 14rem + Zurücksetzen), Zeitraum/Umkreis am Handy nur nebeneinander, wenn beide passen, Wertechips nur bei zugeklapptem Filter; ab 2400 px Kartenspalte als Flex-Säule `100vh - 17rem` (Trefferzeile immer im Fenster); Seitenpolster am Handy 16 px (Kalender, Meine Turniere); Team-Spalte „Punkte“ nur mit Werten, Teamname am Handy mit „…“; Spielertabelle 769–1023 px ohne FIDE-ID, Verein ≤ 12rem; leere Paarungen ohne Rundenauswahl, mit „Aktualisieren“ (Detail) bzw. „Volle Ansicht“ (`/t/:id`) | „Mind. Teilneh…“, Suchfeld auf 220 px gedrückt, verwaiste Schalter, doppelte Werte, Trefferzeile halb außerhalb, 8-px-Rand, leere Punktespalte drückte Namen über den Rand, „Bd.“ unerreichbar, Hinweis auf einen fehlenden Knopf | UI-Sweep b1: b1-t-filter-feldbreiten, b1-t-filter-chips-doppelt-offen, b1-t-karte-trefferzeile-abgeschnitten, b1-t-seitenpolster-handy-8px, b1-t-teams-punkte-leer, b1-t-spieler-brettspalte-tablet-en, b1-t-paarungen-leer-ohne-weg |
| 2026-10-14 | 0.765.0 | ClubHub/KidHub (b1): ClubHub-Metazeile — Trenner „·“ absolut in der 14-px-Lücke, am Zeilenanfang per `overflow-x: clip` abgeschnitten (ersetzt das `::after` aus 0.763.1); Gruppenseite ab 2400 px: Matrix `fit-content` (≥ 828 px), Klappkästen + Statuszeile 828 px; „Dazunehmen“/„Zugriff geben“ nicht mehr gesperrt, ohne Eingabe Fokus + `.need`-Hinweis; Kind anlegen: Formularfehler (Vorname, Geburtsdatum, FIDE-Nummer) als `.need` unter dem Feld mit Fokus und `aria-invalid`; kein „Anmelden“ im Kopf auf Registrieren/Passwort-Masken; „…“ typografisch, „E‑Mail“ mit U+2011. KidHub: Kursnamen/-texte bei Sprachwechsel neu geholt (Aufgabe bleibt); Kursaufgabe am Handy Zurück-Pille nur „←“, Titel ≤ 2 Zeilen; ab 2400 px Seitenspalte 480 px mit größerer Schrift (`KID_SIDE_WIDE`), Brett `100vh - 200px`; Registrieren: Feldhinweise an der Feldkante, `#4a6380`, 14 px Abstand; Brett-Koordinaten mit deckendem Hof in der Gegenfarbe | Trenner hing am Zeilenende, Matrix-Spalten 900 px auseinander, Formulare 190 Zeichen breit, gesperrt ohne Grund, Fehler unter der Falz/hinter der Leiste, doppelter Weg zur Anmeldung, gerade Anführungszeichen, Kursname blieb deutsch, „First endga…“, 400-px-Spalte neben 1 240-px-Brett + Fuß 22 px unter der Falz, Hinweise klebten am nächsten Feld, Koordinate 2,8:1 auf Auswahlfeld | UI-Sweep b1: b1-c-meta-trenner-zeilenende, b1-c-ultrawide-matrix-formular-gestreckt, b1-c-gesperrt-ohne-grund, b1-c-kind-neu-fehler-unter-falz, b1-c-passwort-masken-kopf-anmelden, b1-c-gerade-anfuehrung-email-umbruch, b1-k-kursname-sprachwechsel, b1-k-ultrawide-seitenspalte, b1-k-kurstitel-handy-gekuerzt, b1-k-register-hinweise-abstand, b1-k-koordinate-auf-auswahlfeld |
| 2026-10-14 | 0.765.0 | RookHub (b1, Partien/Punktepartie/Rekonstruktion): Partiekopf zeigt die Quelle übersetzt wie die Liste (`game-source.ts`); ⋮ „Löschen“ in Partienliste und Admin-Nutzerliste über `.delete-item` statt `color="warn"`; Lösch-Rückfragen (`….delete…Confirm`) bestätigen mit „Löschen“ statt „OK“ (5.6); Sperr-/Fehlerkarte der Partieseite in `--page-max-width`; Grund unter „Partie analysieren“: Hülle so breit wie der Knopf (≥ 220 px), Satz `text-wrap: balance`; Zugliste der Partieseite mit Weiterscroll-Schatten (5.3); Auswertung: aktive Schalter `--rh-success`, Null-Zähler 55 %; Partie korrigieren: Ergebnis-Spalte 128 px; Datumsfelder als `app-iso-date-field` in der App-Sprache (Partie korrigieren, Rekonstruktion, Trainingsziele, Admin-Tagespuzzle; 5.13); Punktepartie-Brett 600–899 px einspaltig, Brett mittig bis Fensterhöhe; ab 2400 px: Partienliste mit mitwachsenden Zahlenspalten, Punktepartie-Liste zweispaltig, „Letzte Partien“ Datum/Gegner auf Inhaltsbreite, Rekonstruktion Liste + Bearbeiten in 1 880 px (Brett-Editor ≤ 900 px bis Fensterhöhe, 4.1); Rekonstruktion: Leersatz ohne zweites Abblassen, Grund unter gesperrtem „Anlegen“ als `mat-hint` | Rohschlüssel „pgn“, graues Lösch-Symbol, „OK“ als Gefahrknopf, 2 560-px-Sperrkarte, ⋮ ~120 px abgesetzt + Waisenwort, Zugliste endete ohne Hinweis, Kontrast 2,2–3,3:1, „Ergebni“, „10/10/2026“ in Deutsch, 384-px-Brett am Tablet, ~1 000 px Lücken in Listenzeilen, Rekonstruktion bei 1 240 px in 3 440 px, gesperrter Knopf ohne Grund | UI-Sweep b1: b1-rk-partie-quelle-pgn, b1-rk-games-menue-loeschen-rot, b1-rk-games-loeschen-ok, b1-rk-vereinspartie-sperrkarte-ultrawide, b1-rk-partie-grund-unter-knopf, b1-rk-partie-zugliste-schatten, b1-rk-auswertung-hell-kontrast, b1-rk-edit-ergebnis-regression, b1-rk-edit-datum-us-format, b1-rk-guess-brett-tablet, b1-rk-breitstufe-zeilen-auseinander, b1-rk-recon-breitstufe, b1-rk-recon-leer-kontrast, b1-rk-recon-anlegen-ohne-grund |
| 2026-10-14 | 0.765.0 | RookHub (b1, Puzzle-Löser/Endlos/Statistik/Freunde/Bestenlisten/Aufgabenblätter): Löser-Kennzahlen nach Inhaltsbreite (`flex-wrap`, Beschriftung ungekürzt), Karte < 330 px drei Spalten (5.12); „Dumme Tipps“ → „Tipps melden“ in `--mat-sys-on-surface-variant` mit Rahmen `--mat-sys-outline`, ohne Deckkraft, am Handy nur Symbol (alle drei Löser); Tipp-Text ab 900 px in der Seitenspalte unter der Status-Karte; „An Freund schicken“ in schmaler Aktionsleiste (Container `pab` < 420 px) nur Symbol; Endlos: bei offenem Lauf kein zweiter gefüllter Startknopf, Kennzahlen „Stufe · gelöst · Leben · bestes Rating“ mit „ · “ statt „\|“, keine Zeile „Phase 1 (Schritt 63)“; Endlos-Verlauf Dauer über `common.durationMinSec` („21 min 0 s“); Statistik: Seitenpolster 16 px, Kurs-Modus ohne Versuch EINE zentrierte Leerkarte + „Zu den Kursen“ (Leerkarten zentriert, 5.10), Kurs-Zeilen mit Aufgabentitel statt „Puzzle –“ (Wertungsspalte nur mit Wertung, 5.3), ab 2400 px Aktivitätszellen 28 px; Freundesvergleich: Spaltenköpfe einzeilig mit Ellipse + Tooltip, Trennlinie je Zeile in `--mat-sys-outline-variant`; Bestenlisten ab 1 280 px bis 1 400 px breit, Einheit 1 100–1 399 px aus (steht im Kartentitel); Aufgabenblätter: Meta-Angaben als ungeteilte Einheiten mit „·“ als `::before` (5.13) | „Genauigk…“ bzw. „Beste“ allein in Zeile 2, Knopf wirkte gesperrt (hell ≈ 3,5:1), Tipp-Text unter der Falz, ⋮ in eigener Zeile, zwei Hauptknöpfe, Fachjargon, „21m“ = Meter, 12-px-Rand, Sackgassen-Leerkarte, „Puzzle –“ in jeder Zeile, Raster bei 60 % der Karte, Naht in den Zeilenlinien, gekürzte Namen am Laptop, „Oct 11,“ / „2026“ | UI-Sweep b1: b1-rk-puzzle-kennzahlen-raster, b1-rk-puzzle-dumme-tipps-knopf, b1-rk-puzzle-tipptext-unter-falz, b1-rk-puzzle-teilen-eigene-zeile, b1-rk-endless-fortsetzen-kasten, b1-rk-endless-phase-jargon, b1-rk-endless-verlauf-dauer, b1-rk-statistik-rand-12, b1-rk-stats-kurse-leer, b1-rk-stats-kurse-wertung-leer, b1-rk-stats-heatmap-ultrawide, b1-rk-freundesvergleich-kopf-naht, b1-rk-bestenlisten-namen-laptop, b1-rk-aufgabenblaetter-datum-umbruch |
| 2026-10-14 | 0.783.2 | RookHub (c2, E-Books/Woodpecker): Bytegrößen binär (÷ 1024, „kB/MB/GB“) — Upload-Grenze 300 MiB = „300 MB“, der Hinweis ohne Konto nimmt sie als `{{max}}` aus derselben Zahl; randlose Seiten mit eigener Leiste markieren sich mit `data-nav-edge="full"`, die Kopfleiste fluchtet dann ab 2400 px bei 16 px (E-Book-Leser); Leser am Handy rechnet mit der 56-px-Kopfleiste; Brett in der Brett-Leiste ab 900 px höchstens `100dvh − Kopf − 330px` (≥ 280 px), am Handy fünf Modi als Raster (Symbol über Wort); Maia-Zugzeile erst bei bereitem Modell; Leersätze in `--mat-sys-on-surface-variant`; Sortierung 320 px, Suchfeld ≤ 640 px, am Handy kurzer Platzhalter „Bücher suchen“; „1 Seite“/„1 Diagramm“ über *One-Schlüssel; Zahl + Einheit/Zählwort mit geschütztem Leerzeichen („46 MB“, „Zyklus 1“); Jahr-Feld ohne Drehpfeile | zwei Zahlen für dieselbe Grenze, Kopf- und Leser-Leiste auf zwei Kanten, 8-px-Streifen, Bedienzeile unter der Falz, „Maia“ allein in Zeile 2, leere Zeile mit gesperrten Knöpfen, 3,3:1, „Neueste zuerst (E…“, „Schlagw“, „1 Seiten“, Umbrüche „46 / MB“ und „Zyklus / 1“, Safari-Drehpfeile | UI-Sweep c2: c2-eb-upload-limit-315-300, c2-eb-reader-ultrawide-kopfkante, c2-eb-reader-handy-streifen-unten, c2-eb-board-leiste-laptop-falz, c2-eb-board-modus-leiste-maia-allein, c2-eb-brett-maia-leere-zugzeile, c2-eb-calc-leersatz-kontrast, c2-eb-sort-select-truncated, c2-eb-search-placeholder-truncated, c2-eb-plural-1-seiten, c2-eb-maia-46mb-umbruch, c2-wp-dialog-zyklus-zahl-umbruch, c2-eb-upload-jahr-drehpfeile |
| 2026-10-15 | 0.786.1 | E-Book-Leser ab 2400 px: Brett-Spalte `clamp(460px, calc(100dvh - 220px), 46vw)` (Brett 100dvh − 250px) statt höchstens 720 px | Brett 720 px bei 3440 × 1392, darunter ein Drittel leer, 650 px Lücke zwischen Buch und Brett | User-Wunsch 15.10. (Vergleichsbild) |
| 2026-10-15 | 0.790.0 | RookHub, Kurs-Löser: Fortschritt dreigeteilt (ohne Hilfe / mit Tipp oder Neustart / aufgegeben) statt einer Leiste mit „x/y (n %)“ | Nutzerwunsch: „3 %“ sagte nicht, wie sauber gelöst wurde | Nutzer |
| 2026-10-16 | 0.806.x · Falz-Runde 16.10. | ClubHub-Kartei: EIN Trainingsstreifen auch bei mehreren Gruppen (Knopf je Gruppe), Streifen 8 px Polster/Knopf 36 px; am Handy Titel nur für Vorleser, Suche + „+ Kind/+ Trainer“ in Zeile 1, Chips + Archiv + Zähler in Zeile 2, Registerbuchstabe links neben der Karte; Laptop Kopf 40-px-Knöpfe, 10 px Abstände | Vorlauf 54–70 %, zwei Banner über der Liste | UI-Sweep 20261016_1853: clubhub__start (fold-lead, fold-banners) |
| 2026-10-16 | 0.806.x · Falz-Runde 16.10. | RookHub: Repertoire-Baum 600–899 px Brett (≤ 56 %) und Baum nebeneinander, Handy-Titel einzeilig mit „…“ (Name im `title`); „Fehler nachspielen“: Start + Auswahlzahl in einer Zeile, Erklärsatz darunter, Felder am Handy nebeneinander; Partie-Analysen: Einleitung im ⓘ bzw. in der Formularkarte, Leerhinweis vor dem Formular; Punktepartie/Admin/Aufgabenblatt: Abstände vor der Liste 4–16 px statt 8–24 px | Vorlauf 41–73 % | UI-Sweep 20261016_1853: rookhub__repertoires-tree, __games-mistakes, __analysis-games, __guess, __admin, __worksheets-worksheetId |
| 2026-10-16 | 0.806.x · Falz-Runde 16.10. | RookHub: E-Books am Handy als kompakte Zeilen (Titelbild 64 px, Lesen/Herunterladen als 44-px-Symbol + ⋮ übereinander, Name im aria-label), Einleitung im ⓘ am Titel; Kurs-Linien einspaltig mit Kapitel-Aufklappern; Turnierliste am Handy 25 je Abruf; Profil-Darstellungskarte knapper (bleibt oben) | 16–27 Handy-Bildschirme, Darstellungskarte schob das Formular auf 60 % | UI-Sweep 20261016_1853: rookhub__ebooks (fold-too-long, fold-lead), __courses-bookId-browse, turnier__tournaments-calendar--filter, rookhub__profile |
| 2026-10-16 | 0.806.x · Falz-Runde 16.10. | LeagueHub: Formular-Korrektur am Handy „← Überschrift (i)“ / „Partietitel … Speichern ↓“ in zwei Zeilen (Rücklink-Zeile entfällt), Prüf-/Brettkarte 10/12 px Polster; Konto-Vorschläge: (i) an der Überschrift, Erklärsatz im Feld dahinter; Vereinspartien am Handy 8/10 px zwischen Satz-, Such- und Zählerzeile | Vorlauf 41–50 % | UI-Sweep 20261016_1853: leaguehub__verein-partie-clubGameId-korrigieren, __konten, __verein |
| 2026-10-18 | 0.807.x · Design-Runde d3 · E-Books | RookHub, E-Books: Leser am Handy — angedockt belegt ⋮ (letztes Element der Titelzeile) mit `margin-right: var(--rh-nav-w)` die Breite der Kopfleiste, Seitenfeld/Zoom brechen in Zeile 2 um; angedockte Kopfleiste: Abzeichen von Glocke und ☰ `top: 4px` (ganz im Fenster, auch pulsierend); Brett-Kopf: Zugrecht-Zeile bricht um (höchstens 2 Zeilen, `text-wrap: balance`) statt „…“, kurzer Text „Zugrecht unbekannt“; Übersicht ohne Anmeldung ohne Einleitungssatz (Banner + ⓘ am Titel); Suchfeld Basis 360 px (Tablet: Rest bricht um); Formularfeld mit mehrzeiligem Hinweis `subscriptSizing="dynamic"` + 12 px Abstand; Bibliothek: Titel aus dem Dateinamen MIT Endung, Sammelordner „Gemeinfrei“ → Autor aus dem Unterordner, „[Autor, Jahr]“ liefert das Jahr | Seitenfeld unter Anmelden/Glocke, Abzeichen oben abgeschnitten, Herkunftssymbol hinter „…“, Vorlauf 43,5 %, „… Schlagwort such“, Hinweis auf dem Feldrahmen, Titel „Chess Problems [V. M. N“ mit Autor „Gemeinfrei“ | UI-Sweep d3: d3-rk-leser-handy-kopfleiste-ueberlappt, d3-rk-leser-glocken-abzeichen-abgeschnitten, d3-rk-diagram-subtitle-abgeschnitten, d3-rk-ebooks-anon-vorlauf-zu-lang, d3-rk-ebooks-suchfeld-platzhalter-abgeschnitten, d3-rk-ebook-upload-hint-ueberlappt-feld, d3-rk-reader-titel-ohne-ellipse |
| 2026-10-18 | 0.807.x · Design-Runde d3 · Training | RookHub, Training: Repertoire-Trainer mit Repertoirenamen im Kopf, „Häufigste Linien zuerst“ als beschrifteter Umschalter, Übungszyklen + „Fortschritt zurücksetzen“ (rot, zuletzt) im ⋮, Leerzustand mit einer Aktion; Lernkarten ohne Titel „Linie n“ wie die Linienliste; Lochfinder: Seiten-Chip oben, Zeilenbeschriftungen Quelle/Datenbank, „RookHub-Server“, „Lichess-Partien | Meisterpartien“; Lösezeit mit Uhr-Symbol + Namen; Kursdetail ohne Vorgabe-Thema „Taktik“ (gemeinsame Regel mit der Karte); angeklebte Partieangabe mit Jahreszahl („Hastings 2012In …“) wird in der Anzeige abgesetzt (Daten bleiben); Woodpecker: Zeitbalken beschriftet unter der Frist, Löser „Satz: n Aufgaben von N“, Kurszeilen ≥ 44 px, Meta-Zeile bei gleichnamigen Kursen, leere Übersicht ohne Kurs → „Zu den Kursen“, Dialog „Schließen“ ohne Lücken; „Stellungsbewertung anzeigen“; „Tipps melden“ mit Daumen statt Flagge; Endlos-Statistik ohne doppelte Kennzahlen, Zeit = „Sitzung“; „Info“-Abzeichen aus Tokens; Kurs-Chip „Import veraltet“; englische Knöpfe in Satzschreibung; Repertoire-Brett aus Sicht der Kapitelfarbe | nackte Symbole samt offenem Reset, „#1“, Beschriftung las sich falsch zugeordnet, zwei Aktionen im Leerzustand + gleiche Titel, unbeschriftete Zahl, Vorgabe-Abzeichen, angeklebter Satz, Balken widersprach „0“, „0 im Satz“, mehrdeutige „Bewertung“, zwei gleiche Fähnchen, doppelte Kennzahlen, 2,5:1, Imperativ ohne Aktion, Title Case gemischt, Schwarz-Linien verkehrt herum | UI-Sweep d3: d3-rk-trainer-symbolknoepfe-ohne-text, d3-rk-flashcards-karte-titel-nummer, d3-rk-holes-kapitel-mit-schwarz-label, d3-rk-trainer-leer-zwei-aktionen, d3-rk-puzzle-zeitanzeige-ohne-beschriftung, d3-rk-kurs-thema-taktik-vorgabe, d3-rk-kommentar-text-ohne-leerzeichen, d3-rk-woodpecker-balken-zeit-statt-satz, d3-rk-wp-loeser-im-satz-beschriftung, d3-rk-bewertung-anzeigen-beschriftung, d3-rk-flaggen-symbol-doppelt, d3-rk-endless-doppelte-kennzahlen, d3-rk-info-abzeichen-kontrast-dunkel, d3-rk-kurskarte-neu-holen-chip, d3-rk-woodpecker-dialog-kurswahl-tippziel, d3-rk-woodpecker-kursliste-doppelte-namen, d3-rk-woodpecker-leerdialog-luecke-abbrechen, d3-rk-puzzle-button-case-inconsistent, d3-rk-schwarz-repertoire-brett-nicht-gedreht |
| 2026-10-23 | 0.823.2 | RookHub, Buch-/Kurs-Löser: Fehlzug mit Matt-Antwort → Brett bleibt im Matt, Statuskarte zeigt Hinweis + „Nochmal“ / „Lösung zeigen“ statt der Lösungs-Navigation (`solutionHidden`) | Der Sprung ans Ende der Musterlösung versteckte das Matt, das man gerade bekommen hatte | Nutzer |
| 2026-10-23 | 0.825.0 | RookHub, E-Book-Brett: „Training“ friert beim Lösen und Kalkulieren die Buchstellung ein — dasselbe Viz-Brett (`app-puzzle-board`, Stufe 1) wie Kurs-Training/Kalkulations-Modus, letzter Gegenzug als Pfeil; Art (Einfach/Training) auch beim Kalkulieren im ⚙ | Puzzle-Modi konsistent halten | Nutzer |
| 2026-10-23 | 0.824.1 | RookHub, Standard-/Endless-Löser: Matt nach Fehlzug bleibt stehen wie im Buch-/Kurs-Löser (Logik in `BasePuzzleSolver.showFailureOrHoldMate`) | Puzzle-Modi konsistent halten | Nutzer |
| 2026-10-24 | 0.831.0 | RookHub, E-Book-Brett: Modus „Partie“ (Partiensammlungen) — Zugliste der ganzen Partie nach der Regel „Zuglisten“ (eine Zeile je Vollzug, `2.6em 1fr 1fr`, ohne Bewertung), läuft mit der Brett-Spalte ohne eigenen Scrollkasten; aktueller Zug getönt, Diagrammzug unterstrichen; Modus-Knopf nur bei Diagrammen mit Partie | Zuglisten; kein Kasten im Kasten | Nutzer |
| 2026-10-25 | 0.834.0 | RookHub, Repertoire-Baum: Knopf „Pfeile“ unter dem Brett (gemerkt je Gerät) zeigt alle Fortsetzungen der Stellung als grüne Pfeile, Strichstärke 3–18 nach Lichess-Häufigkeit (Wurzel des Anteils am häufigsten Zug, ohne Daten alle 9); im Brett-Vollbild immer an; Figuren ziehen folgt der Fortsetzung, ein Zug außerhalb des Repertoires springt zurück mit kurzer Meldung | Im Vollbild fehlt die Liste — die Pfeile ersetzen sie | Nutzer |
| 2026-10-25 | 0.835.0 | RookHub, Repertoire-Baum im Brett-Vollbild: „Einen Zug zurück“ links oben im schwarzen Balken (Gegenstück zum Vollbild-Knopf rechts oben, 44 px, halbtransparent, an der Wurzel ausgegraut); Pfeil links geht im Baum einen Zug zurück. Brett-Komponente nimmt eigene Vollbild-Bedienelemente über `[boardFsOverlay]` auf | Im Vollbild fehlen Brotkrumen — ohne Knopf gab es keinen Weg zurück | Nutzer |
| 2026-10-25 | 0.836.0 | RookHub, Partieseite: Zug-Klassen als Schild hinter den Zügen der Zugliste (`!! ! ?! ? ??`, `✗`), Schrift nach Kontrast, am Schalter der Brett-Symbole | Zuglisten (Abschnitt 5) |
| 2026-10-26 | 0.847.0 | RookHub, „+“-Knopf (Stellung markieren): das Kreuz ist gezeichnet statt Schriftzeichen (saß auf der Textgrundlinie zu tief im Knopf), Host `align-items: center`; auch ohne Anmeldung sichtbar | Symbole mittig, nie als Glyphe auf der Grundlinie |
| 2026-10-27 | 0.855.0 | RookHub: Auswahlfenster „Partie analysieren — mit/ohne Engine“ (zwei große Wahlflächen mit Symbol + Satz, Kästchen „Entscheidung merken“, Abbrechen unten rechts); Analysebrett „ohne Engine“ blendet alles Bewertende aus (Leiste, Engine, Explorer, Maia, ⋮ der Stellung) und zeigt oben eine Karte mit Fortschritt + „Engine einschalten“, danach den Vergleich als Liste (Klassen-Schild wie in der Zugliste) | Analysebrett (8.x), Dialoge |
| 2026-10-27 | 0.862.0 | RookHub, „+“-Knopf: Klick markiert und öffnet ein kurzes Fenster (420 px) mit Schlagwort-Chips (feste Liste als Umschalter, grün = gesetzt; eigene Wörter über Feld + Enter, mit ×), Kommentarfeld und „Markierung entfernen“ links in Fehlerfarbe; markiert öffnet er nur das Fenster. LeagueHub: „+“ öffnet ein Stellungsfenster (440 px) — Überschrift „Interessante Stellung aus Partie/aus Variante“ zwischen ‹ ›, darunter Partie, wer am Zug (Punkt in Figurfarbe), „nach Zug n“, Zähler „3 / 30“, Diagramm ≤ 360 px, dann derselbe Editor (Schlagworte anderer gestrichelt, Bemerkungen anderer als Zitat), „In der Partie zeigen“ links, „Speichern“ rechts; „+n“-Abzeichen auch an Liga/Runde der Übersicht und oben in den Aufstellungen einer Runde | Stellungen klassifizieren und kommentieren, ohne die Partie aufzuklappen | Nutzer |
| 2026-10-27 | 0.862.1 | RookHub + LeagueHub, Notizen-Editor der „+“-Stellungen: unter der Bemerkung ein leiser Klappknopf „Frühere Fassungen ▾“; aufgeklappt eine Liste (≤ 220 px, scrollt) mit Zeitpunkt (`short`), Schlagworten als kleine Pillen, Bemerkung und „Wiederherstellen“ — übernimmt nur in die Felder, Speichern bleibt ausdrücklich | Gelöschtes zurückholen ohne versehentliches Überschreiben | Nutzer |
| 2026-10-28 | 0.864.0 | Runde d6: ClubHub-Datenschutz am Handy klappt wie LeagueHub ab dem dritten Abschnitt zu (Rechtstext unverändert); LeagueHub-Vereinspartien-Karte: Meta-Zeile ohne Mindestbreite + `table-layout: fixed`; Formular-Leser-Status als Fließtext, Strich mit U+00A0 an der Uhr, Uhr ab einem Tag in Tagen/Stunden; „Alle Gemeldeten“ mit Tausenderpunkt | ClubHub-Datenschutz 14 Handy-Bildschirme; Karten breiter als das Fenster („Nachspi…“, ⋮ außerhalb); „– der Leser …“ am Zeilenanfang + „298:59:11“; „3115“ neben „3.115“ | UI-Sweep 20261028_0657: d6-c-privacy-mobile-zu-lang, d6-l-vereinspartien-handy-ueberlauf, d6-l-wartet-leser-gedankenstrich, d6-l-partien-tausendertrenner |
| 2026-10-28 | 0.864.0 | Runde d6, KidHub: Sternenjagd: Markierungen nur auf ein Brett ≥ 8 Gerätepixel, nach jedem Neuaufbau mit frischen Maßen neu gesetzt; `kidBoardSize` misst nach jedem Neubau von `cg-board`. Registrieren: nur der Kasten „Für Eltern“ (8.3) | Sterne fehlten nach kurzem Mini-Fenster (`translate(NaN,NaN)`), zwei Kästen mit demselben Anfang vor dem ersten Feld | UI-Sweep d6: d6-k-sternenjagd-sterne-fehlen, d6-k-register-doppelter-hinweis |
| 2026-10-28 | 0.865.0 | RookHub + LeagueHub, Notizen-Editor der „+“-Stellungen: öffnet zum Lesen — nur die vergebenen Schlagworte (eigene gefüllt, die anderer gestrichelt), die Bemerkung als Text, Bemerkungen anderer als Zitat; rechts neben „Klassifizierung“ ein kleiner runder Bleistift (28 px, leise), der in die Bearbeitung mit allen Chips und Textfeld schaltet; „Speichern“ erst dann, sonst nur „Schließen“; leere Stellung öffnet gleich in der Bearbeitung | Erst sehen, was hinterlegt ist, ohne Formularwand | Nutzer |
| 2026-10-28 | 0.866.0 | LeagueHub-Vereinsübersicht: jede Liga ein Aufklapper (`details.ov-league`, Kopf = `<h2>` in `summary`, ≥ 44 px, ▸ in `--red`, dreht sich beim Öffnen, Linie in `--line`); zugeklappte Ligen merkt sich der Browser; „+n“ im Kopf öffnet das Stellungsfenster, ohne zu klappen | Am Handy die Ligen einzeln überblicken | Nutzer |
| 2026-11-02 | 0.881.2 | RookHub-Löser: langer Buch-/Kurs-Kommentar scrollt in seiner ~5-Zeilen-Höhe (`overflow-y: auto`, dünner Balken) statt abgeschnitten mit Verlauf | Züge in den unteren Zeilen waren nicht anklickbar, nur über „Ganz lesen“ | Wunsch User |
| 2026-11-02 | 0.882.0 | Woodpecker-Löser = Kurs-Löser: Kommentare, Tipps, Spielweise, Aktionszeile, Sprachwahl wie im Kurs; Plan-Kopf (Chip, Zyklus · Satz/Fortschritt · Resttage, Balken ab Zyklus 2, Wiederholen-Hinweis) und Abschluss-/„gibt es nicht“-Karte in der Kontext-Karte | eigener schlanker Löser ohne Kommentare/Tipps, andere Anordnung als im Kurs | Wunsch User („egal ob über Woodpecker oder Kurs — die UI soll die gleiche sein“) |
| 2026-11-08 | 0.903.0 | Admin „Uploads“: Knopf „Erledigt“ ↔ „Wieder öffnen“ ohne Rückfrage, erledigte Zeile gedämpft mit Vermerk (5.4) | Abgearbeitete Stapel waren von offenen nicht zu unterscheiden, ohne sie zu löschen | Wunsch User 08.11. |
| 2026-11-08 | 0.901.0 | Admin „Uploads“: „Einlesen“ als Knopf mit Menü der Arten (gesperrte Art mit Grund im Eintrag), Rückfrage mit „Einlesen“ als Knopf, Vermerk „eingelesen … → #id“ mit Links in der Zeile (5.4) | Stapel musste zum Einlesen heruntergeladen und neu hochgeladen werden | Wunsch User |
| 2026-11-08 | 0.913.0 | RookHub, Partie-Zusammenfassung (`/club-games/:id/summary`): eine Karte ≤ 860 px, Kopf wie die Partieseite (← Partie, Spieler + Ergebnis, „Zur Partie“), Fließtext Zeilenhöhe 1,6; Diagramme mittig ≤ 360 px mit Unterschrift darunter (Zug fett, Satz, rechts „In der Partie zeigen“), Merksatz als Zitat mit Akzentlinie; Tabellen im eigenen Scrollkasten. In der Partie-Kopfzeile „Zusammenfassung“ als umrandeter Knopf, für Admins „anfordern“ als Textknopf bzw. Wartevermerk mit Sanduhr | Text + Bretter lesbar wie ein Artikel, ohne Analysebrett | Wunsch User 08.11. |
| 2026-11-09 | 0.923.0 | RookHub, eigene Partie: „Zusammenfassung anfordern“ im Kopf wie bei Vereinspartien, dieselbe Seite `/games/:id/summary`; Tageskontingent verbraucht → Textvermerk statt Knopf | Ein Knopf, der nur scheitert, sagt nicht warum | Wunsch 09.11. |
| 2026-11-09 | 0.928.0 | RookHub, Partie-Zusammenfassung: Seitenbrett neben dem Text (5.12), Seite mit Brett `--page-max-width` statt 860 px; unter 900 px Brett UNTER dem Text | Partie neben dem Text durchklicken; Text bleibt über der Falz (4.6) | Wunsch 09.11. |
| 2026-11-09 | 0.932.0 | RookHub, Partie-Zusammenfassung: Züge im Text wie `.mv` (Akzentfarbe, gepunktet unterstrichen), Fett/Kursiv bleiben; Partiezug springt aufs Seitenbrett, eine Variante erscheint dort samt ←/→; eigene Züge auf dem Seitenbrett ergeben eine Variante (Leiste „Variante“ mit Zügen und „Zurück zur Partie“, ← am Anfang führt ebenfalls zurück). Nichts wird gespeichert; unter 900 px rollt das Brett ins Bild | Varianten aus dem Text direkt nachspielen und eigene Ideen probieren | Wunsch 09.11. |
| 2026-11-15 | 0.982.0 | RookHub, neue Seite Besucher-Herkunft `/visitors` (8.1): Flächenkarte in fünf Akzent-Stufen mit Skala, Kennzahlenreihe, Rangliste als Tabelle mit Balken, Kontinent-Wahl und Admin-Filter als Chips mit URL-Zustand, zweispaltig per Containerabfrage, E-Ink-Helligkeitstreppe | Erste Karte dieser Art — Stufen, Tastaturweg und „Farbe nie allein“ festgelegt | Wunsch User 15.11. (Vorlage „Vorschlag A“) |
| 2026-11-17 | Trainerstunden teilen | RookHub, Stundenseite: Abschnitt „Teilen“ (Frist-Umschalter, Liste der aktiven Links mit Kopieren/Widerrufen) und Gast-Ansicht `/tl/:token` samt Seite „Link abgelaufen“ (8.1) | Einzelne Stunden zeitlich begrenzt ohne Konto zeigen; der Gast darf nicht in private Bereiche abbiegen | Wunsch User 17.11. |
| 2026-11-17 | Nächster Sprecher | RookHub, Stundenseite der Trainerstunden (auch Gast): Sprecherleiste unter dem Video, Legende, „Zum Anfang des Redebeitrags“ und „Nächster Sprecher“ (8.1) | Im Video gezielt zum Trainer bzw. zur eigenen Frage springen | Wunsch User 17.11. |
| 2026-11-22 | 1.000.0 | RookHub, Eigene Fehler nachspielen (5.12): Live-Zeile „Schwache Analyse im Browser: … (Tiefe n) · Antwort …“ unter „gehört nicht zu den n besten Zügen“ | Fehlversuch außerhalb der Kandidaten hatte nur eine Schranke, keinen Wert | Wunsch User 22.11. (Vereinspartie 260) |
| 2026-11-25 | 1.012.0 | LeagueHub + Spielervorbereitung, Trainingslinien: Linienzahl als natives Auswahlfeld „Linien“ hinter dem Repertoire-Menü (8.4), „… und n weitere“ mit umrandetem Knopf zur nächsten Stufe | Wie viele Linien man bekommt, war fest 50 | Wunsch User 25.11. |
| 2026-11-29 | 1.048.0 | LeagueHub, neue Seite Saisonbericht `/bericht` (8.4): Auswahl + Segmentschalter Intern/Öffentlich, Partien mit „Analyse ohne Engine“/„Zusammenfassung“ (fehlende grau als Text), Momente Brett links/Text rechts, Aufgaben als Aufklapper mit Karten | Halbzeit-/Saisonbericht der eigenen Mannschaft in zwei Fassungen | Wunsch User 29.11. |
| 2026-11-30 | 1.074.0 | Alle Oberflächen, Impersonation-Streifen (5.11): auch auf LeagueHub, ClubHub, KidHub; bei einer Impersonation aus einem Sprung „Zurück zu RookHub“ + „Impersonation hier beenden“ statt „Zurück zu Admin“ | Impersonation reist beim Sprung mit, drüben gibt es keine Admin-Sicherung | Wunsch User 30.11. |
| 2026-12-11 | 1.138.1 | RookHub, Zusammenfassung → Bretter im Fließtext (8.1): Brett hinter der Besprechung seines Zugs, Absatz dort geteilt, zeigt den letzten Partiezug davor | Brett zeigte Zug 5, Text war schon bei Zug 7 | Fehlermeldung User 11.12. (Partie 3121) |
| 2026-12-16 | 1.157.0 | RookHub, neue Seite `/connect/rct` (8.1): ein Satz mit Kontonamen, „Weiter“ + „Abbrechen“; Hindernisse als Karte mit „Zurück zu Real Chess Training“ | Anmeldung bei RCT mit dem RookHub-Konto | Wunsch User 16.12. |
| 2026-12-16 | 1.158.0 | RookHub, neue Seiten Jahresrückblick `/year-review` und `/year/:token` (8.1): Folien mit eigener Optik (schwarz, feste Farben, eigene Schriften), Rest der Seite nach Standard | Bilder zum Teilen sollen unabhängig vom Thema gleich aussehen; abgenommenes Mockup | Wunsch User 16.12. |
| 2026-12-17 | 1.167.2 | Dialoge (5.6): mehrzeiliger Feldhinweis mit `subscriptSizing="dynamic"`; „Eigene Angaben“: gewählte Partie bricht um | Hinweis lag auf dem nächsten Feld, lange Partie endete mit „…“ | Fehlermeldung User 17.12. |
| 2026-12-17 | 1.167.1 | „Seite nicht gefunden“ (5.10): Update-Angebot sofort; nach „Aktualisieren“ Satz + Balken, bei Fehlschlag Meldung in Fehlerfarbe | Angebot kam bei langsamem Netz nie, der Knopf führte zur alten Fassung | Fehlermeldung User 17.12. |
| 2026-12-17 | 1.167.0 | Jahresrückblick (8.1): „Teilen“ immer sichtbar, Rückfall Zwischenablage/Speichern; Auswahl-Chips für die Folien im GIF | Am PC gab es nur „Speichern“; nicht jede Folie soll ins GIF | Wunsch User 17.12. |
| 2026-12-17 | 1.166.0 | Jahresrückblick (8.1): Eintrag „Alle Folien als GIF“ über den Bildern zum Teilen | Ein Bild, das alle Folien selbst durchblättert | Wunsch User 17.12. |
| 2026-12-17 | 1.165.0 | Jahresrückblick (8.1): Titelblatt mit dem EVA-Einhorn statt des Neon-Springers; auf der Link-Vorschau bleibt der kleine Springer | Vorlage des Users | Wunsch User 17.12. |
| 2026-12-17 | 1.164.0 | Jahresrückblick (8.1): Titelblatt mit violettem Neon-Springer statt orangem Springer im Wabenkreis, klein auch auf der Link-Vorschau | Vorlage des Users | Wunsch User 17.12. |
| 2026-12-17 | 1.163.0 | Jahresrückblick (8.1): Link-Vorschau als eigene Karte im Stil der Folien; Slideshow wechselt beim Ändern der Größe auf das passendste Format, auch hochkant auf der eigenen Seite | Die Vorschau zeigte ein Schachbrett und Kleingedrucktes; hochkant blieb viel Platz leer | Wunsch User 17.12. |
| 2026-12-17 | 1.162.3 | RookHub, öffentlicher Jahresrückblick `/year/:token` (8.1): nur noch die Folien als fensterhohe Bühne mit Punkten, Pfeilen und „Zurück“/„Weiter“; „Bilder zum Teilen“ nur auf der eigenen Seite | Wer den Link öffnet, soll direkt in der Slideshow landen; Ablauf nach dem Vorbild des Chessable-Rückblicks | Wunsch User 17.12. |
| 2026-12-17 | 1.162.2 | RookHub, Jahresrückblick (8.1): kein „*“ und kein Hinweis „eigene Angabe“ mehr auf Folien, Bildern und öffentlichem Link | Die Kennzeichnung stört in der Übersicht; was von Hand stammt, steht im Dialog | Wunsch User 17.12. |
| 2026-12-16 | 1.162.0 | RookHub, Trainingsziele → Verlauf: die Tabelle zeigt nur Quellen mit Zeit im Zeitraum; „Partien am Brett“ geht in „Klassisch“ auf, neu Blitz und Schnellschach (auch Jahresrückblick). „Ziele festlegen“: Schalter „Online-Partien als Trainingszeit zählen“ unter den Feldern, nur bei verknüpftem Namen, speichert sofort. Folie „Trainingszeit“: ab sieben Quellen Name, Balken und Zeit in einer Zeile, schmalere Uhr | Neun Quellen passen nicht in die Karte; Spielzeit nach Bedenkzeit getrennt | Wunsch User 16.12. |
| 2026-12-16 | 1.161.0 | RookHub, Trainingsziele → Verlauf: Spalte „Real Chess Training“ nur, wenn im Zeitraum dort Zeit angefallen ist | Sonst eine leere Spalte für fast alle Nutzer | — |
| 2026-12-16 | 1.160.0 | RookHub, Partieseite (8.1): der Textknopf „Training: …“ steht jetzt bei jeder eigenen Brettpartie, nicht nur bei Formularen, auch mit „Bedenkzeit unbekannt“; Trainingsziele → Verlauf und Jahresrückblick mit Quelle „Trainerstunden“ | Alle klassischen Partien und die Trainerstunden zählen als Trainingszeit | Wunsch User 16.12. |
| 2026-12-16 | 1.159.0 | RookHub, Partieseite (8.1): Textknopf „Training: 2 h 54 min · von der Uhr“ in der Kopfzeile + Dialog zum Ändern; Trainingsziele → Verlauf mit Quelle „Partien am Brett“ und Liste der Partien ohne Datum | Klassische Partien vom Formular zählen als Trainingszeit, die Dauer muss prüfbar und änderbar sein | Wunsch User 16.12. |
| 2026-12-30 | 1.243.0 · E-Ink (d15) | Gesperrte Knöpfe je Knopfart mit eigener Strichart; Wahlkacheln, Wahl-Pillen und eigene Kästen mit 2-px-Rahmen; bestimmte Fortschrittsleiste mit Umriss; Punkte der Bewertungskurve als Schilder mit Zeichen; Dialogbehälter ohne Fokusrahmen; Brettrahmen am gezeichneten Brett (alle 3.6) | Design-Durchsicht d15, 30.12.2026, Volllauf mit 14 392 Aufnahmen: auf dem Boox waren gesperrt, gewählt und 0 % nicht zu erkennen | /ui-design-check d15 |
| 2026-12-30 | 1.243.0 · Dialoge und Menüs (d15) | Menüs höchstens so hoch wie das Fenster, Auswahlmenüs mit Häkchen nur an der aktiven Wahl, dasselbe Untermenü „Design“ auf RookHub und Turnierseite (5.5); Teilen-Dialoge mit festem Titel und Objektname als Unterzeile, Hinweistext nie über `opacity` abgeblasst, Seitenrand auch für eigene Overlays, Weiterscroll-Schatten an Listen im Dialog (5.6); Sperrgrund direkt unter seinem Knopf, `open_in_new` nur bei neuem Tab, anderer Oberfläche oder fremder Seite (5.4) | Design-Durchsicht d15, 30.12.2026, Volllauf mit 14 392 Aufnahmen: gleiche Menüs und Dialoge sahen verschieden aus, Gründe standen weit weg vom Knopf | /ui-design-check d15 |
| 2026-12-30 | 1.243.0 · Brett-Komponenten und Zuglisten (d15) | Brett rastet auf die gezeichnete Breite ein, Kandidatenpfeile mit Rangziffer, gemeinsame Zugleiste auch in der Lösungsdurchsicht, Regeln für Stellungs-Editor und Umwandlungs-Auswahl, Schrift „RookHub Symbols“, „Anmerkungen“ statt „Bewertung“ für Zugzeichen und Kommentar (5.12); Zuglisten laufen einspaltig mit der Seite, zweispaltig rollen sie mit Weiterscroll-Schatten (5.3) | Design-Durchsicht d15, 30.12.2026, Volllauf mit 14 392 Aufnahmen: Rahmen und Auflagen lagen neben dem Brett, Pfeile unterschied nur die Farbe, Zeichen fehlten in der Schrift | /ui-design-check d15 |
| 2026-12-30 | 1.243.0 · Tabellen und Zahlen/Datum (d15) | Archivierte, entfallene und erledigte Zeilen über die Textfarbe gedämpft statt per `opacity` (5.3, 5.4); klebende Namensspalte, Zeichen am besseren Wert außerhalb des Textflusses, Listenzeilen mit Sätzen brechen um (5.3); Zeilen mit Trennlinie ohne Rundung (5.2); Status als Abzeichen statt gesperrtem Chip (5.9); `cardCount` für die Spielerkarte, `durationText()` für Dauern in Sekunden, nie das Datumsformat `medium` (5.13); Token `--rh-theme-bar` und Stufen-Raster der Aktivität (3.1) | Design-Durchsicht d15, 30.12.2026, Volllauf mit 14 392 Aufnahmen: abgeblendeter Text unter 4,5:1, Zahlen nicht bündig, Zahlen und Dauern in mehreren Schreibweisen | /ui-design-check d15 |
| 2026-12-30 | 1.243.0 · Text und Sprache (d15) | Englisch durchgehend britisch, „Log in“/„Log out“ statt „Sign in“/„Logout“, eine englische Form je Begriff („Weekly post“, „follow“, „players“, „symbol“, „Merged tree“), Quellen der Spielerkarte beim Namen (6); Zug-Schilder in Kommentaren in der gewählten Zugschreibweise (5.14); Hinweise zu Tasten und Tippen in zwei Fassungen (5.11) | Design-Durchsicht d15, 30.12.2026, Volllauf mit 14 392 Aufnahmen: mehrere Namen für dasselbe | /ui-design-check d15 |
| 2026-12-30 | 1.243.0 · RookHub-Bereiche (d15) | `.overview-title` ohne Symbol für Übersichten mit eigenem Kopf, Abzeichen vorn in der Unterzeile; Pläne: „nicht ganz sicher“ in Worten, nur ein „Übernehmen“, „Linie n“ und „Ohne Kapitel“; Gesamtbaum: 220 px Mindesthöhe gehören der Liste; „Stellungen üben“: Leerzustand mit Grund, Schwelle in Bauern; Dashboard: Steuerleiste in eigener Zeile; Partiefenster bis 768 px randlos; Endlos: „Lauf“ statt „Spiel“ (auch 5.12); neue Punkte für Karteikarten-Druck, Linien durchsehen, einzelne Buchaufgabe, Rekonstruktion, geteilte Linie, Stellungssuche und Wochenpost (alle 8.1) | Design-Durchsicht d15, 30.12.2026, Volllauf mit 14 392 Aufnahmen: Übersichten uneinheitlich, Sackgassen ohne Grund, abgeblendete Inhalte schlecht lesbar | /ui-design-check d15 |
| 2026-12-30 | 1.243.0 · LeagueHub (d15) | Vereinspartien am Handy als Blöcke statt `table-layout: fixed`, beim Bearbeiten nur „Speichern“ gefüllt; Reiterleiste nur mit mindestens einem Reiter; Importübersicht mit Filtern 2 × 2 und Sperrgrund; Sprungchips einzeilig wischbar, Ergebnis immer rechts in der ersten Titelzeile; Prognose-Abgleich über den Rang vom Server; Meldeliste mit „Online“ nur bei Konten; „+“-Fenster nach Fensterhöhe; Teilen-Seite mit „Stand der Daten“ statt „Nur zum Ansehen“; Saisonbericht ohne leere Angaben (alle 8.4) | Design-Durchsicht d15, 30.12.2026, Volllauf mit 14 392 Aufnahmen: Karten am Handy zerlegt, Prognose verglich verschieden geschriebene Namen | /ui-design-check d15 |
| 2026-12-30 | 1.243.0 · Turnierseite/KidHub/ClubHub (d15) | Turnierseite: ein Seiten-ⓘ je Kalenderansicht, Karten-Popup niedriger als die Karte, beendete Partien mit „Endstellung“, Spalte neben dem großen Brett ohne Obergrenze, Zurück-Pfeil mit festem Ziel auf beiden Live-Seiten (8.2); KidHub: Brettrahmen als Vielfaches von 8 px (`--kid-board-max`), Titel in der Seitenmitte, vier Startkacheln bis 1079 px 2 × 2, gesperrte Stufe in weißer Karte (8.3); ClubHub: Tage mit Wochentag und Jahr, Textknöpfe in `.link-pair`, Platzhalter in `--muted` (8.5); Registrierung: Links an einer Textkante, Rechtsseiten mit `content-box` (8.6) | Design-Durchsicht d15, 30.12.2026, Volllauf mit 14 392 Aufnahmen: „Live“ an beendeten Partien, Trefferflächen überlappten, Titel und Brettrahmen saßen nicht mittig | /ui-design-check d15 |
| 2026-12-30 | 1.243.0 · Übersichten/Bücherverwaltung (d15) | Hilfe im Kopf von Aufgabenblättern, E-Books und Trainerstunden als ⓘ wie bei Repertoires, Kursen und Partien; das ? gilt für Hilfe innerhalb einer Seite und auf den übrigen Listenseiten (5.11, 8.1); Bücherverwaltung mit Filter „Kinder“ wie die anderen Ja/Nein-Spalten (4.6) | Gleiche Hilfe trug zwei Symbole; Bücher der Kinderseite ließen sich nicht herausfiltern | /ui-design-check d15 (d15-rk-uebersichten-hilfesymbol-form, d15-rk-admin-buecher-filter-kinder-fehlt) |
| 2026-12-30 | 1.243.0 · Analysebrett und Analyseraum, Bewertungsleiste (d15) | Ohne Bewertung leerer, gestrichelter Rahmen und „Keine Bewertung“ statt halber Füllung mit „0.00“ (5.12) | Design-Durchsicht d15, 30.12.2026: bei ausgeschalteter Engine las sich die Leiste als ausgeglichene Stellung | d15-rk-bewertungsleiste-engine-aus |
| 2026-12-30 | 1.243.0 · LeagueHub, Ergebnisse und Spielerkarte (d15) | Brettergebnisse überall „1–0“/„½–½“, kampflos „+ : −“ über `boardResult` (5.13, 8.4); Farbpunkt in „Letzte Partien“ nur bei „Beide“ und vor dem Datum (8.4) | Design-Durchsicht d15, 30.12.2026, Volllauf mit 14 392 Aufnahmen: drei Schreibweisen auf einer Seite, „+ - -“ unlesbar, Farbpunkt stand beim falschen Spieler | /ui-design-check d15 |

| 2026-12-31 | 1.243.0 · Nachprüfung (d15) | Stellungs-Editor: Werkzeugzeile und Knöpfe an den Kanten des Bretts (5.12); Symbolknöpfe einer Karte brechen nur gemeinsam um, erledigte Zeile samt Nebenangaben einheitlich gedämpft (5.4); ausgeblendete Kacheln mit 4,5:1 auch im Inhalt, Autorennamen enden mit „…“ (8.1); E-Ink: „Zum Anfang“/„Zum Ende“ der Partieseite ohne Deckkraft, Brettvorschau mit Rahmen auf allen vier Seiten (3.6); Pläne im niedrigen Fenster mit 8 px sichtbarem Abstand um das Kapitelfeld und die Zeile darunter (8.1) | Nachprüfung der Design-Durchsicht d15: Papierkorb allein in Zeile 2, Kanten versetzt, Rangfolge umgekehrt | /ui-design-check d15 |
| 2026-12-31 | 1.245.0 · Entscheidungen zu vier Fragen (d15) | „Bewertung zeigen“ am Analysebrett nur ohne laufende Engine (5.12); Bretter von 200 bis unter 300 px mit Koordinaten in 9 px dicht an der Ecke, im E-Ink-Modus ohne (3.6, 5.12); Dialoge mit drei oder mehr Knöpfen unter 480 px untereinander, Hauptknopf oben, „Zeit ist um“ 560 px breit (5.6); Pläne im niedrigen Fenster: Regler und Ankreuzfeld hinter einem Aufklappknopf in der Zählerzeile, Vorlauf höchstens 256 px (4.6, 8.1) | Der Knopf zeigte, was schon dastand; Koordinaten lagen auf den Figuren; Hauptknopf allein in Zeile 2; Brett begann erst unter 40 % der Höhe | Entscheidung des Users 31.12., /ui-design-check d15 |
| 2026-12-31 | 1.245.5 | Analysebrett: „Zurück“ vorn im Kopf statt als Knopf in voller Breite über der Engine (8.1) | Regel „Zurück-Weg auf Unterseiten“; der Balken schob Engine und Züge nach unten | Durchklicken 31.12. |
| 2026-12-31 | 1.245.6 · Rückfragen, Timer | Bestätigen-Knopf übernimmt das Wort des auslösenden Knopfs, auch bei Timer, Freunden, Favoriten, Aufgabenblättern, Teilen-Links, Importen (5.6); Einheit im Feld als `matTextSuffix` (5.6) | Die Rückfragen zeigten nur „OK“ | Durchklicken 31.12. |
| 2026-12-31 | 1.245.8 · Rückfragen | Jede Rückfrage aller fünf Oberflächen gibt ihre Beschriftung mit, auch LeagueHub und ClubHub als deutsches Wort; Wache `confirm-labels.spec.ts` (5.6) | Rund 45 Stellen zeigten noch „OK“ | Durchklicken 31.12. |
| 2027-01-01 | 1.248.0 · E-Ink (d16) | 2-px-Rahmen für weitere Kästen, Wahl-Pillen und Chips immer durchgezogen (gestrichelt heißt „gesperrt“), 3-px-Innenrahmen für „gewählt“ an der sichtbaren Fläche; gesperrte Menüeinträge, Schalter und Datei-Ablage, Nebentexte in #333, Weiterscroll-Hinweis als harte 4-px-Kante, fehlerhafte Felder mit dickem Rahmen und ⚠, Fokusrahmen in Menüs innen; schwarze Kreise auf den Brettern der Pläne, Umwandlungs-Auswahl ohne Schleier, Hinweis unter der Brett-Design-Wahl, Monatsraster und Folienleiste; Wache `core/eink-components.spec.ts` (alle 3.6); Hilfe-? mit Deckkraft 1 (5.11) | Design-Durchsicht d16, 01.01.2027, Volllauf mit 14 424 Aufnahmen sowie E-Ink- und Englisch-Lauf: Kästen ohne Rand, „gewählt“, „gesperrt“ und „fehlerhaft“ in Graustufen nicht zu unterscheiden | /ui-design-check d16 |
| 2027-01-01 | 1.248.0 · Layout, Karten, Knöpfe, Menüs und Dialoge (d16) | Einfarbige Inline-SVG statt Emoji in LeagueHub, `bookmark` für markierte Linien (3.5); 16 px Seitenrand am Handy auch ohne Innenpolster (4.1), aufgeklappte Zeilen rollen ins Bild, ⓘ auch bei den Merksätzen (4.6); Rückwege nie rechts im Kopf (5.1); ✕ einer Karte bleibt in der Titelzeile, Aufklapptafeln mit Kartenfläche (5.2); Sperrgrund in der Hülle seines Knopfs (5.4); ⋮ nie allein in einer Zeile, kein Symbol doppelt im Menü (5.5); Dialoge höchstens 94vw, Rückfragen 440 px, drei oder mehr Knöpfe bis einschließlich 480 px untereinander (5.6); nach Ladefehlern überall „Erneut versuchen“ (5.10); LeagueHub-Sperren über `lh-access-gate` (5.11) | Design-Durchsicht d16, 01.01.2027, Volllauf mit 14 424 Aufnahmen sowie E-Ink- und Englisch-Lauf: Knöpfe allein in einer Zeile, Sperrgründe abseits ihres Knopfs, Aufklapptafeln im dunklen Design unsichtbar | /ui-design-check d16 |
| 2027-01-01 | 1.248.0 · Brett und Zuglisten (d16) | Zug-Klassen in der Auswertung gezeichnet statt als Emoji, Zugliste der Partieseite endet an der Knopfleiste (5.3); für kleine Koordinaten zählt die gezeichnete Breite, Analyseraum dreht in der Brettzeile, auch Leisten mit nur „zurück“ und „vor“ nehmen `app-move-nav`, „Ohne Engine“/„Mit Engine“ ohne `aria-pressed`, kein Knopf allein in der Status-Karte der Löser, Mattangaben zählen den eigenen Zug mit, Stellungs-Editor rastet ein, „Foto aufnehmen“ nur am Touchgerät (alle 5.12) | Design-Durchsicht d16, 01.01.2027, Volllauf mit 14 424 Aufnahmen sowie E-Ink- und Englisch-Lauf: Brettkanten und Listenenden versetzt, gleiche Funktion an verschiedenen Stellen, zwei Knöpfe für denselben Dateidialog | /ui-design-check d16 |
| 2027-01-01 | 1.248.0 · Zahlen, Datum und Notation (d16) | Komma zwischen Datum und Uhrzeit auch bei fertig formatierten Serverangaben; Quote ohne Versuch „–“, Vergleich mit Wort statt Doppelpunkt, Einheit passend zur Zahl; Partielängen in LeagueHub in ganzen Zügen (`moveCountText`); Trennpunkte nie in der Übersetzung (alle 5.13); schwarze Züge in der Anzeige mit „…“, Regel ab jetzt mit Liste der offenen Stellen (5.14) | Design-Durchsicht d16, 01.01.2027, Volllauf mit 14 424 Aufnahmen sowie E-Ink- und Englisch-Lauf: „0 %“ ohne Versuch, Halbzüge als Züge gezählt, mehrere Schreibweisen für dasselbe | /ui-design-check d16 |
| 2027-01-01 | 1.248.0 · Text, Sprache und Barrierefreiheit (d16) | Glossar: englisch „home page“, „dialog“, „favourites“, „players“; „chess-results“ immer klein, „Lichess“ immer groß; „Linien“ und „Hauptlinie“, „Themen“, „Bedenkzeit“, „RookHub-Server“; Partiequellen überall beim selben Namen (6); Feldrahmen mit mindestens 3:1 auch in LeagueHub, Fußlinks in LeagueHub und ClubHub bei grobem Zeiger 44 px hoch, Ausnahme für die Genauigkeitstabelle, Umschalter mit `aria-pressed` oder wechselnder Beschriftung, nie beidem (7) | Design-Durchsicht d16, 01.01.2027, Volllauf mit 14 424 Aufnahmen sowie E-Ink- und Englisch-Lauf: mehrere Namen für dasselbe, blasse Feldrahmen, Umschalter doppeldeutig vorgelesen | /ui-design-check d16 |
| 2027-01-01 | 1.248.0 · RookHub-Bereiche (d16) | Übersichten: fester Abstand des ⓘ am Titel; Katalog mit umbrechenden Namen, gemeinsamen Spalten und einer Art Hauptaktion; Trainerstunden zuerst mit 12 Karten; „Unknown“ gilt als leerer Autor; Partieseite bis 768 px mit festen Seitenkanten, Leiste unter dem Brett in fester Reihenfolge; Farbzeichen für Weiß und Schwarz als gezeichnete Formen; Umbruchregeln für Entwurfszeile und Fundstelle, Leerzustand am Handy ohne Statistikzeile; gekürzter Vorlauf der Pläne an jedem Handy (auch 4.6); Trainer nennt den gesuchten Zug erst nach „Lösung zeigen“; Druckvorschau der Karteikarten im Raster des Ausdrucks; Endlos nie „Kette“ (alle 8.1) | Design-Durchsicht d16, 01.01.2027, Volllauf mit 14 424 Aufnahmen sowie E-Ink- und Englisch-Lauf: abgeschnittene Namen, springende Kanten am Handy, Farbzeichen im dunklen Design umgekehrt, Lösung zu früh verraten | /ui-design-check d16 |
| 2027-01-01 | 1.248.0 · LeagueHub (d16) | `--field-line` für Feldrahmen, einheitliche Kartenabstände, ein Aufklapper-Pfeil ▸, 44-px-Ziele am Touchgerät jeder Breite, Reiterlinie von Inhaltskante zu Inhaltskante, Rechtsseiten in derselben Breite; Kandidatenliste am Handy, Vereinspartien-Karte ohne Platzhalter; Import-Übersicht mit lesbarer Ligapaarung, „ohne Namen“ und Link zur schon vorhandenen Partie; gangbare Wege bei „Link ungültig“; Saisonbericht mit „spielfrei“, einheitlichen Rundenköpfen und Zugnummern; „Neuer Verein“ in der Überschriftenzeile; „+“-Fenster nach Fensterhöhe beim Lesen und Bearbeiten (alle 8.4); Sperr- und Fehlerkarten der Formular-Korrektur in der Breite von `.wrap.mid` (4.1) | Design-Durchsicht d16, 01.01.2027, Volllauf mit 14 424 Aufnahmen sowie E-Ink- und Englisch-Lauf: Namen und Zugfolgen unnötig gekürzt, Aufklapper und Abstände uneinheitlich, Rückwege in die nächste Sperre | /ui-design-check d16 |
| 2027-01-01 | 1.248.0 · Turnierseite/KidHub/ClubHub (d16) | Turnierseite: Rückpfeil zum Kalender auf der Detailseite, Seitentitel der Live-Seiten 1,4 rem / 500, 44-px-Kopfknöpfe im Turnierverlauf, Nachbarmonate über die Fläche statt Deckkraft, Karten-Popup an der Marke mit 44-px-Zielen, Grund unter dem gesperrten „Laden“, Weiterscroll-Schatten der Zugliste (8.2); KidHub: fehlende Sterne als Umriss ☆, Sternzahl im `aria-label` (8.3); ClubHub: Tage mit Wochentag und Jahr auch im Trainingstagebuch und in Rückfragen, 16 px Polster der Abschnitte im `.sheet` (8.5); Links der ClubHub-Anmeldemasken in Farbe, Größe und Textkante einheitlich (8.6) | Design-Durchsicht d16, 01.01.2027, Volllauf mit 14 424 Aufnahmen sowie E-Ink- und Englisch-Lauf: fehlender Rückweg, zu kleine Trefferflächen, Sterne nur an der Blässe zu unterscheiden | /ui-design-check d16 |
| 2027-01-01 | 1.248.0 · E-Ink, Nachprüfung in Streifen (d16) | Trennlinien zwischen Listeneinträgen und unter Tabellenköpfen schwarz in unveränderter Breite; weitere eigene Kästen mit 2-px-Rahmen (Regelkästen der Pläne, Sperrhinweis, Rückmeldekasten des Trainers, Fehlertrainer, Endlos-Ergebnis, geteilte Rekonstruktion, Karten-Popup der Turnierseite); Abzeichen der Kursseite, Seiten-Schild des Lochfinders und Status-Abzeichen mit 1-px-Umriss; native Kästchen mit 2-px-Umriss; Pfeile in „Figur anklicken“ schwarz, spätere Züge gestrichelt; Tooltip weiß mit Rahmen; rollende Menüs mit Weiterscroll-Kante; die Kante liegt in Dialogen, Kommentarkästen und Popups deckend vor dem Text; Dialoge höchstens so hoch wie das Fenster, Titel und Knopfzeile bleiben sichtbar, über der Knopfzeile eine 1-px-Linie von Rahmen zu Rahmen (3.6, 5.6) | Die Boox-Aufnahmen zeigten bisher nur den ersten Bildschirm; in Streifen wurden die Seiten darunter erstmals gesichtet | UI-Sweep d16, Nachprüfung (62 Funde `d16-*-eink2-*`, Rückschritte der Nachrunden) |
| 2027-01-01 | 1.249.0 · Zugnummern (d16) | Zugnummern stehen in der Anzeige aller fünf Oberflächen ohne Leerzeichen („1.e4 e5 2.Sf3“, „1…e5“), gebaut aus einer Stelle (`shared/chess/move-number.ts`) und bewacht von `move-number-display.spec.ts`; PGN bleibt „1. e4“ / „1... e5“ (5.14) | Bisher standen mehrere Schreibweisen nebeneinander, teils auf derselben Seite | Entscheidung des Betreibers 01.01.2027, Fund d16-rk-zugnummern-schreibweise-analysebrett |
| 2027-01-01 | 1.249.0 · E-Ink, Brett-Koordinaten (d16) | Im E-Ink-Modus entfallen die Brett-Koordinaten unter 340 px gezeichneter Breite (bisher unter 300 px), auf allen Oberflächen; außerhalb des Modus bleibt die Grenze bei 300 px (3.6, 5.12) | Am Boox ist das Brett im Aufgabenblatt bei 200 % UI-Größe rund 306 px breit, die Linienbuchstaben stießen an die Figuren | Entscheidung des Betreibers 01.01.2027, Fund d16-rk-eink-koordinaten-brett-306px |
| 2027-01-01 | 1.249.0 · RookHub, öffentliche Startseite (d16) | Kopfleiste auf `/` und `/de` zurückgenommen: „Konto anlegen“ umrandet, „Anmelden“ bis 480 px ohne Füllung; Detailseiten und alle übrigen Gastseiten unverändert (8.1) | Zwei gefüllte Knöpfe mit demselben Ziel, in der Leiste und im Seitenkopf | Entscheidung des Betreibers 01.01.2027, Fund d16-rk-startseite-zwei-hauptknoepfe |
| 2027-01-01 | 1.249.0 · Gedankenstrich (d16) | Gedankenstrich in allen Sprachen, Oberflächen und Servertexten „ – “ statt „ — “ (6, 5.13, 8.3); in LeagueHub „ · “ zwischen Brettangabe und Paarung | Beide Striche standen gemischt, in `en.json` rund 500-mal „ — “ | Entscheidung des Betreibers 01.01.2027, Fund d16-rk-en-gedankenstrich-gemischt |
| 2027-01-01 | Repertoire-Trainer | Lernen, Lesen und Abfragen im Aufbau der Brettansicht: zwei gleich große Bretter, Reiter „Züge“ / „Nachschlagen“, dieselbe Engine, Griff, Kommentarzeile; beim Lösen gesperrt, was die Lösung verriete (8.1) | Der Trainer sah anders aus als die Analyse, und das Brett änderte beim Ziehen seine Größe | Klickdummy, Wunsch User |
| 2027-01-01 | Repertoire-Trainer | „Stellung im Baum“ führt bei Kommentar- und eigenen Zügen zur Stellung, von der sie abgehen (8.1) | Der Gesamtbaum blieb leer („kommt in deiner Auswahl nicht vor“) | Rückmeldung User |
| 2027-01-02 | Lösch-Rückfragen | Die Rückfrage nennt, was gelöscht wird, und was mitgeht (5.6) | Bisher „Diese … löschen?“ ohne Namen | Entscheidung des Betreibers 02.01.2027 |
| 2027-01-02 | offen | Linienansicht (8.1): Kommentarfeld wächst nur bis zum Fensterende, am Handy unter den Zeichen-Knöpfen | Die Knöpfe sollen nicht verrutschen, sobald ein Kommentar entsteht; das Feld wächst weiter mit | Nutzerwunsch 02.01.: Knöpfe verrutschen nicht |
