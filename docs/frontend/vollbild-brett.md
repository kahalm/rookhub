# Vollbild-Brett (`shared/fullscreen/`)

> Ausgelagert aus `src/frontend/CLAUDE.md` am 2026-10-11. Neue Doku zu diesem Bereich gehört HIERHER.


- `fullscreen.util.ts` — Hülle um die Fullscreen-API (`webkit`-Fallback für Safari; iOS-Safari kann kein Element-Vollbild → `fullscreenSupported()` false, Knopf wird nicht gerendert).
- `board-fullscreen-button.component.ts` — der Knopf in der Brett-Ecke. Sitzt INNERHALB des Vollbild-Elements, damit man im Vollbild ohne Tastatur wieder herauskommt; erklärt sich per nativem `title` (einfacher als ein CDK-Overlay, das erst über den `FullscreenOverlayService` ins Vollbild-Element umziehen muss).
- Im **App-Vollbild** (ganze GUI, Host-Klasse `app-fullscreen`) verlässt der Knopf ebenfalls den Fluss und legt sich neben den App-Vollbild-Beenden-Knopf oben rechts (`right: 42px`): die Zeile über dem Brett verschwindet (Host-Höhe 0), das Brett rutscht genau darum nach oben, und beide Vollbild-Ausgänge liegen beieinander. Dialog-Bretter bleiben unberührt — CDK-Overlays hängen außerhalb von `app-root`.
- Eingebaut in alle drei Brett-Komponenten (`PuzzleBoardComponent`, `AnalysisBoardComponent`, `pgn-viewer/ChessBoardComponent`) → jedes Brett der App hat es. Ins Vollbild geht eine ÄUSSERE Hülle (`.board-fs-host`/`.ab-fs-host`/`.cb-fs-host`): deren Größe erzwingt der Browser auf 100 % × 100 % (UA-`!important` schlägt Author-`!important` — dem Vollbild-Element eine eigene Größe zu geben ist zwecklos; Regression 0.322.0: Brett füllte die Breite, lief unten raus). Das Brett wird darin per Flex zentriert als `min(100vw,100vh)`-Quadrat, drumherum schwarze Balken. Der Brett-Wrapper bleibt die Brettfläche — nur so rechnen die absolut positionierten Auflagen (Umwandlungs-Auswahl, Viz-Ring) weiter gegen das Brett. Auf den Pixel genau ist er es nicht: chessground rundet das gezeichnete Brett auf ganze Vielfache von 8 Gerätepixeln ab. Auflagen liegen deshalb in allen drei Brettern in `app-board-overlay` (`shared/chess/board-overlay.component.ts`, 1.122.1), das seine Maße von chessground bekommt (`addDimensionsCssVarsTo: boardDimsTarget(el)`, geteilt durch den Zoom der UI-Größe). Soll etwas NEBEN dem Brett so hoch sein wie das Brett (Bewertungsleiste), trägt der gemeinsame Vorfahre `data-board-dims`. Gemessene Brettmaße nie ungeteilt als px zurückschreiben (`uiZoomFactor()`). Der UI-Sweep prüft die Deckung (`board-overlay`).
- Die Brett-Pixelgröße zieht der jeweilige `ResizeObserver` nach; chessground braucht danach `redrawAll()` (Figuren stehen auf Pixel-Transforms).
- `fullscreen-overlay.service.ts` — hängt den CDK-Overlay-Container während des Vollbilds INS Vollbild-Element (gestartet von `provideFullscreenSafeOverlays()` in der `app.config.ts` von RookHub, LeagueHub, Turnierseite und KidHub; neue Oberfläche mit Brett-Vollbild: dort eintragen). Ohne das sind Dialog/Snackbar/Menü/Tooltip im Vollbild unsichtbar; ein modaler Dialog mit `disableClose` (Lösezeit-Nachfrage) hing die App fest. Beim Verlassen — und wenn das Vollbild-Element zerstört wurde — wandert der Container zurück ans `<body>`. **Das funktioniert nur mit KLASSISCHEN Overlays** (0.478.3, `provideFullscreenSafeOverlays()` in `app.config.ts` setzt `usePopover: false`): die CDK öffnet Overlays sonst als Popover in der obersten Browser-Ebene, und ein offenes Popover schließt der Browser beim Umhängen still (Dialog unsichtbar, blockiert aber weiter); in Chromium liegt ein vor dem App-Vollbild geöffnetes Popover zudem unter der Seite. Beides in Chromium und Firefox nachgestellt.
- `isElementFullscreen()` (`fullscreen.util.ts`) unterscheidet Brett- von App-Vollbild — beide setzen `document.fullscreenElement` (App-Vollbild = `<html>`). Wer Verhalten daran knüpft, dass Teile der Oberfläche unsichtbar sind, fragt DIESE Funktion, nicht `!!document.fullscreenElement` (so sprang der Buch-Solver im App-Vollbild trotz Abschlusstext weiter).
- `board-fs-actions.component.ts` (features/puzzles; im Rest nach dem „✔“ nur „Rest überspringen“ neben dem Tipp) — kleine Icon-Leiste im schwarzen Balken (Tipp/Zurücksetzen/Mausrutscher/Aufgeben) für alle drei Solver, per `<ng-content>` in die Vollbild-Hülle projiziert und über `data-fs-only` nur dort sichtbar.
- Nicht enthalten: der Stellungs-Editor (`analysis/position-setup.component.ts`) — dort baut die Palette neben dem Brett den Nutzen zunichte.
- **Eigene Vollbild-Ansicht des Aufrufers** (1.036.0): `app-chess-board [fullscreenMode]` — `board` (Vorgabe, nur das Brett),
  `flip` (Zeile nur mit „Brett drehen“, im Druck weg: kleine Bretter im Saisonbericht),
  `custom` (der Knopf meldet `fullscreenRequest`, schaltet NICHT selbst und erscheint auch ohne Element-Vollbild, z. B. iOS) und
  `none` (kein Knopf, für das Brett IN einer solchen Ansicht). Am `BoardFullscreenButtonComponent` heißt das `custom` + `(request)`.
  Erster Nutzer: Live-Bretter der Turnierseite (ganze Karte mit Zugliste + Engine ins Vollbild, `docs/api/live-bretter.md`).

## Knopf „Brett & Figuren“ in derselben Zeile (1.090.0)

`app-board-fullscreen-button` rendert links neben dem Vollbild-Knopf `app-board-look-button` (`shared/board-look/`),
abschaltbar mit `[look]="false"`. Der Knopf öffnet `BoardLookDialogComponent` (Vorschau + Figuren + Brett-Design über
`app-board-look-fields`, denselben Baustein nutzt der Puzzle-Einstellungsdialog) und speichert über
`PreferencesService.setBoardTheme/setPieceSet` (Gerät + Konto). `PreferencesService.boardLook` ist ein Signal;
`app-chess-board`, `app-puzzle-board`, Analysebrett und Stellungseditor lesen es über `injectBoardLook()` und zeichnen
nach einer Änderung sofort neu. `app-chess-board`/`app-puzzle-board`: ohne `boardTheme`/`pieceSet` folgen sie der
Einstellung und zeigen den Knopf; mit gesetzter Optik (Puzzle-Löser mit „Optik je Puzzle“, KidHub, Aufgabenblatt)
weder noch. Ausnahmen und Begründung: `docs/DESIGN.md` 5.12.

## Knöpfe „FEN kopieren“ und „Brett drehen“ in derselben Zeile

Tests: `src/app/board-flip-everywhere.spec.ts` (Karma) durchsucht alle fünf Oberflächen — ein neues Brett ohne Drehknopf oder
begründeten Eintrag macht sie rot; `e2e/board-flip.spec.ts` (Playwright, echter Stack) dreht das Brett auf jeder Brett-Seite, die
der E2E-Stack hergibt. Neue Brett-Seite → dort eine Zeile in `PAGES`, Testdaten in `e2e/fixtures/board-data.ts`.

`app-board-fullscreen-button` rendert mit `[fen]` und `[flippable]` ganz links `app-board-tools` (`shared/board-tools/`).
`app-chess-board` und `app-puzzle-board` drehen selbst: ihr Zustand kommt zur Vorgabe der Seite dazu (`viewColor`),
`flipped`/`orientation` bleiben unverändert. Am Puzzle-Brett bestimmt `orientation` weiter, wer zieht. Zeigt eine Seite
nacheinander mehrere Aufgaben im selben Brett, bindet sie `[taskKey]` (Aufgabe oder deren Id): Bei jedem Wechsel steht das Brett
wieder ungedreht, auch bei gleicher Farbe (`src/app/board-task-key.spec.ts` hält die Seiten fest). Muss neben dem Brett etwas
mitdrehen (Bewertungsleiste), bindet die Seite `[(turned)]` von `app-chess-board` —
auch, wenn das Brett neu gebaut wird und gedreht bleiben soll (Bericht-Aufgabe). Die Karteikarten (`app-flashcard-board`, SVG)
drehen über `FlashcardsComponent.boardTurned`. Seiten mit eigenem Knopf setzen
`[flipTool]="false"` bzw. `[fenTool]="false"`. Das Analysebrett (`app-analysis-board`) meldet mit
`[flippable]` nur `(flip)`, die Seite dreht `orientation`; „FEN kopieren“ hat es im ⋮-Menü. Im App-Vollbild ist die Zeile
weg, dort zeigt die Zugreihe den Drehknopf (`.flip-fs`). Analyseraum und Stellungseditor behalten ihren eigenen Knopf.

## App-Vollbild der Kurs-Seiten: quer daneben, hochkant darunter (1.150.4)

Gilt für Kurs-/Buch-Löser, Durchblättern (Linienansicht, dort schon ab 769 px, `features/lines/line-view.styles.ts`) und Kalkulation, ab 900 px Breite (darunter sind sie ohnehin
einspaltig). Quer steht das Brett an der Fensterhöhe, alles Weitere daneben; hochkant über die volle Breite, alles
Weitere darunter. Stil: `@media (min-width: 900px) and (orientation: portrait)` + `:host-context(.app-fullscreen)`;
TypeScript: `singleColumnSignal()` (`shared/fullscreen/single-column.ts`). Beide Bedingungen gemeinsam ändern, sonst
rendert das Template die andere Anordnung als der Stil. Test: `features/courses/course-app-fullscreen.spec.ts`.

**Die UI-Größe (DESIGN 3.7) wirkt auf dem Touch-Weg im Vollbild nicht:** Chromium ignoriert dort den Meta-Viewport und rechnet
mit der ganzen Bildschirmbreite (nachgestellt mit Chromium 111 und 151). Ein Boox mit 200 % hat also normal 480 px, im
Vollbild 960 px — es wechselt dabei in die breiten Layouts.

Seit 1.153.2 gilt dasselbe für Standard-Puzzle, Endlos (`features/puzzles/_fs-portrait.scss`, gemeinsam mit dem
Buch-/Kurs-Löser) und den Repertoire-Trainer. Sie brauchen kein TypeScript-Gegenstück: ihr Template ist in beiden
Anordnungen gleich. Test: `features/puzzles/app-fullscreen-portrait.spec.ts`.

**Repertoire-Trainer quer:** das Brett ist `min(100vh − 16 px, 100vw − 360 px)` breit, `.play` bricht nicht um
(`flex-wrap: nowrap`). Die Spalte will 340 px, dazu 20 px Abstand und 16 px Seitenpolster = 376 px; mit Umbruch rutschte sie
überall dort unter das Brett, wo die Breite begrenzt (Boox quer 1280 × 960). Jetzt gibt sie nach (324 px, Mindestbreite
300 px). Test: `repertoire-trainer.component.bar-layout.spec.ts`.
