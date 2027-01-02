# Live-Engine + eigene Züge auf der Partieseite (0.525.0)

> Ausgelagert aus `src/frontend/CLAUDE.md` am 2026-10-11. Neue Doku zu diesem Bereich gehört HIERHER.


Knopf mit dem Chip-Symbol in der Navigationsleiste von `/g/:token` und `/games/:id`: eine Engine rechnet die
Stellung auf dem Brett (3 Linien, blauer Pfeil für ihren besten Zug), und das Brett wird SPIELBAR — eigene Züge
bilden eine Nebenvariante ab dem aktuellen Partiezug. Zustand in `features/games/live-engine-session.ts` (Signale,
Engine per Fabrik — in Tests ein Fake), Leiste in `live-engine-panel.component.ts` (Engine-Name + Tiefe, Variante mit
„Zug zurück"/„Zurück zur Partie", Linien).
- **Eigene Engine-Instanz je Seite** (`new AnalysisEngineService()` — geht, weil der Service weder Konstruktor noch
  `inject()` hat); `stopLive()`/Seitenende beenden sie. Die Seite erzeugt sie über `createLiveSession()` — Tests
  überschreiben die Methode, statt einen echten Stockfish zu starten. Steuerung (Ein/Aus, Engine-Wahl, gemerkte
  externe Engine, „Analysieren" im Training, Abgleich) seit der Zerlegung Z26 in `features/games/game-engine-controller.ts`
  (`GameEngineController`, Signale; die Seite reicht Stellung, Training und die Fabrik herein).
- **Welche Engine**: angemeldet und am Analysebrett eine externe gewählt (`ANALYSIS_PROVIDER_KEY`) → dieselbe (ohne
  Hintergrund-Engines), sonst Stockfish im Browser; Tiefe = `ANALYSIS_DEPTH_KEY` (Vorgabe 22). Die Schlüssel stehen in
  `features/analysis/analysis-settings.ts`, damit die Partieseite nicht das ganze Analysebrett ins Bündel zieht.
- **Abgleich per `ngDoCheck`** (`GameEngineController.sync` → `session.sync`): der PgnViewerService hat keine Signale; geblättert (Pfeile, Zugliste,
  Kurve) → Nebenvariante weg, neue Stellung → rechnen. In der Nebenvariante nimmt ← den letzten eigenen Zug zurück.
- **Pfeiltasten in der eigenen Variante** (0.526.2): ← zurück, → wieder vor (`LiveEngineSession` hält alle Züge +
  `cursor`, `canRedo`); am Variantenende tut → nichts, an ihrem Anfang blättert ← in der Partie. Gemeldet als „die
  Navigation mit den Tasten verloren" — → war in der Variante tot.
- **Analyse im Fehler-Training** (0.526.2): Knopf „Analysieren" nach dem Urteil (daneben/gezeigt/gefunden) →
  `trainingAnalysis` = eigene `LiveEngineSession` ab `fenBefore`, der eigene (bzw. gezeigte) Zug steht schon drauf.
  **Nach einem FEHLVERSUCH (Lösung noch offen) beginnt sie erst NACH dem eigenen Zug** (0.527.2): ← darf nie zurück in
  die Aufgabenstellung, dort zeigte die Engine Pfeil und Linien des gesuchten Zugs (gemeldet 2026-09-24);
  endet per `ngDoCheck`, sobald Aufgabe, Seite oder Phase wechselt. ← → laufen durch die Variante, die Leertaste
  springt nach der Lösung (right/shown) zur nächsten Aufgabe (Fokus vorher weg vom Knopf, sonst zweiter Klick).
- **Navigation am Handy** (0.525.1, ≤ 768 px): Anfang ‖ ◀ ▶ ‖ Ende · Live — Zurück/Vor als breite 48-px-Knöpfe
  in der Mitte (`nav-prev`/`nav-next`), Anfang/Ende mit 14 px Abstand und blasser am Rand. Dicht nebeneinander traf man
  statt „einen Zug" oft „ganz an den Anfang/das Ende" (gemeldet 2026-09-24). Am PC unverändert. Gedreht wird in der Brettzeile (`turned`, gilt mit und ohne Live-Engine).
- Tippzonen fallen im Live-Modus weg (sie lägen über dem spielbaren Brett), Computer-Linien/Pfeil der gespeicherten
  Analyse ebenso (`engineHidden`), und das Fehler-Training schaltet die Live-Engine ab.

- **Anhalten und Linienzahl** (1.036.0, Live-Bretter im Vollbild): `LiveEngineSession.setPaused(on)` hält die Engine an, die Nebenvariante bleibt bedienbar (eigene Züge ohne Engine); `setLineCount(1–5)` stellt MultiPV um und rechnet dieselbe Stellung neu, `lineSlots` ist die Zeilenzahl, die `app-live-engine-panel` zeigt; `topEval` liefert die beste Linie (Weiß-Sicht) für einen Balken. `app-live-engine-panel [showVariation]="false"`, wenn der Aufrufer die Nebenvariante selbst zeigt.

- **Platz der Leiste** (1.077.0, Wunsch 2026-12-01): `app-live-engine-panel` steht oben in `.side-section` (nicht mehr in `.board-section`) — am PC (ab 1 280 px) rechts neben dem Brett über der Auswertung, am Handy direkt unter dem Brett (Seitenspalte `order: 1`), 769–1 279 px unter Brett + Zugliste. Ab 2 400 px über beide Seitenspalten (`grid-column: 1 / -1`, Auswertung `grid-row: 2 / span 3`). `toggleLive()` scrollt die Seitenspalte an ihren Anfang. Die „Analysieren“-Leiste im Fehler-Training bleibt in `.train-section`.

## Jede Partie: eine Ansicht zum Nachspielen, Analysieren und Notieren

Gilt für `/games/:id`, `/g/:token`, `/club-games/:id`, `/cg/:token`, `/s/:token/club-games/:id` und die Partien des Explorers
(`/explorer/game/masters|lichess/:id`). Unterschiede stehen als Einstellung, nicht als eigener Aufbau:

| | eigene Partie | fremde Partie, angemeldet | ohne Konto |
|---|---|---|---|
| eigene Züge | Linien-Baum | Linien-Baum (nur für einen selbst) | vorläufig |
| Bewertungen beim Öffnen | nur mit Vorgabe „Mit Engine“ | an, außer mit Vorgabe „Ohne Engine“ | an |
| „Ansicht anpassen“ | Bereich `games` | Bereich `otherGames` | nur am Gerät |

`MasterGameComponent` lädt die Partie und reicht sie als `[given]` an `SharedGameComponent`; `[header-action]` (Knopf im Kopf) und `[review-note]`
(Satz im Reiter „Auswertung“) nehmen auf, was nur sie hat.

- **Ein Zug startet nie die Live-Engine**, auf keiner Partieseite. `GameEngineController.play` hängt ihn an einen Träger ohne Engine; gerechnet wird
  nur nach Klick auf den Schalter (oder `e`).
- **Speichern**: `game-study-controller.ts` (`GameStudyController`) hält den Linien-Baum (`LineStudy`, derselbe wie am Analysebrett) und ist die Wahrheit; die
  `LiveEngineSession` zeigt nur eine Linie daraus. Gespeichert wird über `LineStudySession` mit `{ lazy: true }`: Ansehen legt nichts an, erst der erste
  eigene Zug (`createOnly`; gibt es den Baum schon, wird zusammengeführt). Nach einem Ladefehler wird nie gespeichert, ein gescheitertes Speichern bleibt offen
  (`retry()`). `LineStudyService.get` wartet auf ein laufendes Speichern, damit die nächste Seite nicht den alten Stand lädt.
- **Partiezüge stehen fest**: sie lassen sich anmerken, aber weder löschen noch hinter eine Variante stellen. Fehlt einer im gespeicherten Baum, ergänzt ihn der
  nächste eigene Zug.
- **Eine angeklickte Engine-Linie** gehört erst zur Analyse, wenn man in ihr zieht; dann wird sie bis dorthin mitgespeichert.
- **Bewertungen** (`evalsShown`): aus, bis die Vorgabe des Nutzers da ist (`analyze.choice`, Tabelle oben), damit nichts aufblitzt. Der Schalter
  gilt für Kurve, Klassen, Pfeil, Symbol an der Figur, „Kurz erzählt“ und die Werte an eigenen Zügen, nur für die offene Partie. Was beim Öffnen gilt, steht in
  „Ansicht anpassen“ und geht der Profilvorgabe vor.
- **„Partie analysieren“** startet hier und in der Partienliste ohne Rückfrage und ändert den Schalter nicht.
- **Aufbau**: Schalter in der Knopfreihe unter dem Brett, `game-study-head` (Kopf der Zugliste, Speicherstand), `game-study-notes` (Kommentarzeile unter dem Brett, Karte des Kalkulations-Modus mit `strip`),
  `app-board-tabs` (Reiter), `app-move-list`, `game-study-tools` (Hochstufen, Löschen; in der Kommentarzeile, nur in der eigenen Variante). Den Platz vergibt das Raster in `shared-game.styles.ts`,
  welcher Reiter offen ist, hält `BoardTabsState`. Alle Reiter bleiben im DOM, weil der Rückblick der Seite die Fehler und den Analysestand liefert.
- **Ansicht** (`shared/board-view/board-view-controller.ts`): zweites Brett, festgehaltene Stellung, Brettgröße und die Vorgaben beim Öffnen. Die Bausteine in `shared/board-view/`
  kennen keine Partie und sind für die anderen Bereiche gedacht: `BoardViewService` (am Konto unter `board.view`, Kopie in `rookhub_board_view`, je Bereich und
  Gerät; schreibt nur den eigenen Teil), `app-board-grip`, `app-second-board`, `app-board-view-dialog`, `moveName`. Neuer Bereich = Eintrag in `BoardArea`.
- **Zweites Brett**: `LiveEngineSession` bleibt die eine Stellung, in der gezogen wird; bei „Variante“ zeigt das erste Brett den Abzweig, ein Zug dort beginnt eine
  neue Variante. Das erste Brett bleibt beim Umschalten dasselbe Element.
- **Kommentar-Entwurf**: gehört dem Zug, an dem er begonnen wurde. Gesichert wird beim Verlassen des Felds, beim Tippen an einem anderen Zug und beim Schließen
  der Seite; trifft inzwischen der gespeicherte Baum ein, findet `resolve()` denselben Zug darin.
- **Alte Adressen**: `?blind=1` und `?ask=1` bleiben auf der Seite und fallen aus der Adresse (`blind` = Bewertungen aus). `/analysis?game=<Partieseite>` führt
  über `game-redirect.guard.ts` hierher.
- **Tasten**: `e` Engine, `w` Bewertungen, `z` zweites Brett, `x` Stellung festhalten, `1` `2` `3` Reiter, `o` Ansicht anpassen, `a` Analysebrett, `n` Kommentar, ↑/↓ Nachbarlinie, Pos1/Ende, Esc zurück zur Partie, Entf löscht die eigene Variante ab hier.

## Eigene Züge in der Zugliste

- **Eigene Analyse in der Zugliste**: hat die eigene Partie eine (`hasAnalysisTree`), holt die Partieseite den Baum über die `LineStudySession`
  und zeigt Varianten, Kommentare, Zug-Symbole und Bewertungen in `app-move-list`. Umgerechnet wird in `features/games/game-own-analysis.ts`
  gegen die GESPIELTEN Züge: auch eine zur Hauptvariante gemachte Variante steht als Variante da. Kommentare aus der Analyse gehen denen des
  PGN vor (das hochgeladene PGN trägt eine Variante hinter einem Kommentar als Text). Klick auf einen Variantenzug: die Partie springt an den Abzweig,
  die Variante steht wie eine Engine-Linie auf dem Brett (`source: 'saved'`, Zeile „Eigene Analyse“), ohne eine Engine zu starten.
- **„In Analyse öffnen“** steht in der Kopfzeile der Zugliste (Symbol) und weiter im ⋮; das Analysebrett beginnt am Partiezug auf dem Brett (`ply`).
