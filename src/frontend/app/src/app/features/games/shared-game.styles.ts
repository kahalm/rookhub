/** Was nur die Partieseite (`SharedGameComponent`) braucht; den Rahmen stellt `BOARD_FRAME_STYLES`. */
export const SHARED_GAME_STYLES = `
    .load-card { padding: 8px 24px; }
    /* b1-rk-vereinspartie-sperrkarte-ultrawide: Sperr-/Fehlerkarte bleibt bei der Seitenbreite (DESIGN 4.1/5.11) — die
       breite Hülle (bis 2 560 px) ist nur für Brett + Zugliste + Auswertung gedacht. */
    .shared-page > app-share-unavailable, .shared-page > .load-card {
      max-width: min(var(--page-max-width, 1240px), 96vw); margin-inline: auto; box-sizing: border-box;
    }
    /* „Kurz erzählt“ steht über dem Brett — sein Platz geht von der Höhe ab, sonst ragt das Brett samt Leiste unten raus. */
    .viewer:has(> app-game-recap.has-text) { --recap-room: 80px; }
    .players { font-size: 1.2rem; line-height: 1.3; }
    .players strong { font-weight: 600; overflow-wrap: break-word; }
    /* a1-rk-elo-verwaist: Name und Elo brechen nur gemeinsam um, „(Elo 1689)" nie in sich (DESIGN 5.13). */
    .players .pl { display: inline-block; max-width: 100%; }
    .players .elo { font-weight: 400; font-size: 0.8em; white-space: nowrap; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    /* FIDE-Titel vor dem Namen (1.009.0, DESIGN 5.13): klein, fett, Akzentfarbe — wie in der Partienliste. */
    .players .ptitle { font-size: 0.85em; letter-spacing: 0.03em; color: var(--rh-accent); }
    /* d3-rk-partie-grund-neben-knopf-versetzt: mit dem Grund unter „Partie analysieren“ ist die Hülle ~30 px höher als
       die Nachbarn; mittig ausgerichtet stand der Knopf ~15 px über „Teilen-Link kopieren“ und dem ⋮. Dann oben
       bündig — ohne Grundzeile bleibt alles mittig zum Titel. */
    .header-actions:has(.analyze-no-engine) { align-items: flex-start; }
    /* „Kurz erzählt“ samt Handy-Kürzung: game-recap.component.ts. */
    .original, .analyze { white-space: nowrap; }
    /* d5-rk-nachspielen-knopf-handy-umbruch: „Fehler von … nachspielen (5)“ bricht am Handy ausgewogen um; der Zähler
       hängt per geschütztem Leerzeichen (i18n) am letzten Wort statt allein in Zeile 2 zu stehen. */
    .mistakes { text-wrap: balance; }
    /* UI-Sweep 2026-10-11 (r2-rg-analyze-disabled): der Grund leise unter dem gesperrten Knopf. Seit a1-rk-shared-kopf-grund
       in einer eigenen Hülle mit dem Knopf (höchstens 280 px breit): das ⋮ bleibt in der Knopfzeile, die Kopfspalte schmal. */
    /* b1-rk-partie-grund-unter-knopf: die Hülle ist so breit wie der Knopf (mindestens 220 px), nicht wie der Satz —
       der Grund nimmt keine eigene Breite (width 0 + min-width 100 %) und bricht ausgewogen (keine Waise „later.“);
       so steht das ⋮ direkt neben dem Knopf statt ~120 px abgesetzt. */
    .analyze-wrap { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; max-width: 280px; }
    /* Die 220 px braucht nur der Grund — ohne ihn blieb neben dem Knopf ein leerer Streifen (d14-rk-partiekopf-knopfluecke). */
    .analyze-wrap:has(> .analyze-no-engine) { min-width: 220px; align-items: stretch; }   /* Knopf füllt die Hülle, sonst klafft neben ihm eine Lücke */
    @media (max-width: 299.98px) { .analyze-wrap:has(> .analyze-no-engine) { min-width: 0; } }   /* Handy mit UI-Größe ab 150 % (DESIGN 3.7) */
    .analyze-no-engine { margin: 0; text-align: right; font-size: 12px; width: 0; min-width: 100%; text-wrap: balance;
      color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    @media (min-width: 769px) and (max-width: 1439.98px) {
      .analyze-wrap { align-items: flex-start; }
      .analyze-no-engine { text-align: left; }
    }
    /* „Fehler nachspielen“ läuft (0.969.0): Auswertung, Repertoires und Meisterpartien sind weg (die Zugliste steht dann gar
       nicht im DOM). Die Spalte bleibt im DOM — der Rückblick liefert die Aufgaben und den Analysestand. Der Trainer steht
       als eigene Spalte RECHTS neben dem Brett, sobald daneben Platz ist (ab 769 px), höchstens 680 px breit (Lesebreite). */
    .body.training > .side-section { display: none; }
    .train-section {
      display: flex; flex-direction: column; gap: 8px; flex: 1 1 260px; min-width: 0; max-width: 680px; box-sizing: border-box;
    }
    /* Der Trainer ist höchstens so hoch wie das Brett und scrollt in sich (lange Erklärung), statt unter den Falz zu wachsen. */
    @media (min-width: 1280px) { .train-section { max-height: var(--board-size); overflow-y: auto; overflow-x: hidden; } }
    .review-slot.off { display: none; }
    .board-tapnav { -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; }
    .pr-slot, .review-slot, .trainer-slot, .live-slot, .similar-slot { display: block; width: 100%; }
    /* Die Leiste darf schrumpfen (min-height: 0, für feste Rahmen); in der scrollenden Spalte fiel sie sonst auf fast null zusammen. */
    .live-slot { flex: none; }
    .live-toggle.on { color: #42a5f5; }
    /* Angeklickte Engine-Linie (1.107.0, DESIGN 8.1): Zeile über den Reitern, bricht um statt die Seite zu verbreitern. */
    .engine-line-bar {
      display: flex; flex: none; flex-wrap: wrap; align-items: center; gap: 2px 6px; max-width: 100%;
      box-sizing: border-box; padding: 4px 8px; font-size: 0.875rem;
      background: color-mix(in srgb, var(--rh-accent) 8%, transparent);
    }
    .engine-line-bar .el-label { display: inline-flex; align-items: center; gap: 4px; font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant); }
    .engine-line-bar .el-label mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .engine-line-bar .el-move { all: unset; cursor: pointer; padding: 0 3px; border-radius: 3px; white-space: nowrap; }
    .engine-line-bar .el-move:hover { background: color-mix(in srgb, currentColor 12%, transparent); }
    .engine-line-bar .el-move:focus-visible { outline: 2px solid var(--rh-accent); outline-offset: 1px; }
    .engine-line-bar .el-move.on { font-weight: 700; color: var(--rh-accent); }
    .engine-line-bar .el-back { margin-left: auto; }
    @media (max-width: 768px) {
      /* d5-rk-mobile-karte-randabstand: das randlose Polster gilt nur der Partieansicht — die Sperr-/Fehlerkarte behält
         16 px Seitenpolster und Abstand zur Kopfleiste (DESIGN 3.2). */
      .shared-page:has(> app-share-unavailable, > .load-card) { max-width: none; padding: 16px; }
      .header-actions > .analyze-wrap, .header-actions > .mistakes { flex: 1 1 auto; }
      .analyze-wrap { align-items: stretch; max-width: none; }
      .analyze-no-engine { text-align: left; }
      /* Trainer am Handy direkt unter dem Brett, volle Breite (flex-basis wäre in der Spalte eine HÖHE). */
      .train-section { flex: 0 0 auto; max-width: none; padding: 0 16px; }
    }
    /* Steht nur der Symbolknopf „Zusammenfassung anfordern“ in der Kopfzeile, rückt er links neben das ⋮ statt allein in eine
       eigene Zeile (DESIGN 4.6 Regel 3). Unter 320 px fehlt dem Titel dafür der Platz. */
    @media (min-width: 320px) and (max-width: 768px) {
      .header:has(.summary-request.compact):not(:has(.analyze-wrap, .mistakes, .restore-dismissed)) { padding-right: 96px; }
      .header-actions:not(:has(> .analyze-wrap, > .mistakes, > .restore-dismissed)) ::ng-deep .summary-request.compact {
        position: absolute; top: 6px; right: 52px;
      }
    }
    /* Im Training nur Brett und Trainer (DESIGN 8.1): Anfordern und Wartestatus der Zusammenfassung kosten am Handy sonst Höhe über dem Brett. */
    @media (max-width: 768px) {
      .viewer:has(.body.training) .header-actions > app-club-summary-link { display: none; }
      .viewer:has(.body.training) .header { padding-right: 52px; }
    }
    @media (min-width: 769px) {
      .viewer:has(.analyze-no-engine) { --used: 330px; }
      .train-section { grid-column: 2; grid-row: 1 / -1; }
    }
    .moves-top > .live-slot { padding: 6px; box-sizing: border-box; }
    @media (max-width: 768px) {
      .narrow-only .analyze-wrap { display: flex; align-items: flex-start; }
    }
`;
