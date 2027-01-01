/**
 * Rahmen der gemeinsamen Brettansicht: links Brett, Knöpfe und Kommentarzeile, rechts Live-Leiste, Reiter und Zugliste. Die Seite
 * bringt das Markup mit (`.viewer` > `.header` + `.body`, darin `.board-section`, `.grip`, `.moves-top`, `.notes-section`, `.moves-section`
 * und `.side-section` mit `app-board-tabs`), den Platz vergibt allein dieses Stylesheet.
 */
export const BOARD_FRAME_STYLES = `
    .shared-page { max-width: min(1760px, 96vw); margin: 0 auto; padding: 16px; }
    .center { display: flex; justify-content: center; padding: 40px; }
    .viewer {
      width: fit-content; max-width: 100%; margin: 0 auto; padding: 18px 24px 22px; box-sizing: border-box;
      border-radius: 14px;
    }
    .header {
      display: grid; grid-template-columns: auto minmax(min(100%, 280px), 1fr) auto; align-items: center;
      gap: 8px 16px; margin-bottom: 14px;
    }
    .header:not(:has(.back)) { grid-template-columns: minmax(min(100%, 280px), 1fr) auto; }
    .header-main { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
    .header h1 { margin: 0; font-size: 1.2rem; line-height: 1.3; }
    .meta { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 0.82rem; }
    /* nowrap: „1-0" und das Datum brachen am Tablet in sich um (a1-rk-partie-kopf-tablet). */
    .meta > span {
      white-space: nowrap;
      padding: 1px 8px; border-radius: 999px;
      background: color-mix(in srgb, currentColor 7%, transparent);
      color: color-mix(in srgb, var(--rh-ink) 75%, transparent);
    }
    .meta > .event { white-space: normal; border-radius: 10px; }
    .meta > .result { background: color-mix(in srgb, var(--rh-accent) 16%, transparent); color: var(--rh-accent); font-weight: 600; }
    .header-actions { display: flex; align-items: center; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
    .body { display: flex; flex-wrap: wrap; gap: 20px; align-items: flex-start; }
    .side-section { display: flex; flex-direction: column; gap: 12px; flex: 1 1 100%; min-width: 0; }
    @media (min-width: 2400px) {
      .shared-page { max-width: min(2560px, 96vw); }
      .viewer { --board-max: 1080px; }
    }
    .board-section { width: var(--board-size); min-width: 0; display: flex; flex-direction: column; align-items: center; gap: 8px; flex-shrink: 0; }
    .board-wrap { position: relative; width: var(--board-size); }
    .board-wrap :is(app-chess-board, app-analysis-board) { display: block; width: var(--board-size); }
    /* Reihenfolge überall (seit 0.667.0 auch am PC, vorher nur am Handy): Drehen · Anfang ‖ ◀ ▶ ‖ Ende · Live · ⋮ —
       die häufigen Knöpfe groß in der Mitte, die Sprünge mit Abstand daneben: dicht nebeneinander traf man statt
       „einen Zug" oft „ganz an den Anfang/das Ende" (gemeldet 2026-09-24 am Handy, 2026-10-05 am PC). */
    /* a1-rk-brettleiste-plus / a1-rk-partie-tablet-brett: seit dem „+" (0.749.0) acht Knöpfe — die Leiste ist nie breiter als
       das Brett: ◀ ▶ dürfen bis 44 px schrumpfen, die Sprung-Abstände wachsen mit dem Brett (6–20 px). Rechnung mit den
       40-px-Nebenknöpfen (Material, Tippfläche 48 px): 6 × 40 + 2 × 44 + 2 × 6 + 7 × 2 = 354 px ≤ Brett ab 360 px. */
    .nav { display: flex; align-items: center; justify-content: center; gap: 2px; max-width: 100%; box-sizing: border-box; }
    .nav ::ng-deep .nav-start { order: 1; margin-right: clamp(6px, calc(var(--board-size) / 10 - 30px), 20px); opacity: 0.7; }
    .nav ::ng-deep .nav-prev { order: 2; }
    .nav ::ng-deep .nav-next { order: 3; }
    .nav ::ng-deep .nav-end { order: 4; margin-left: clamp(6px, calc(var(--board-size) / 10 - 30px), 20px); opacity: 0.7; }
    .nav ::ng-deep .nav-prev, .nav ::ng-deep .nav-next {
      flex: 0 1 64px; display: inline-flex; align-items: center; justify-content: center; padding: 0; width: 64px; min-width: 44px; height: 44px; border-radius: 10px; overflow: hidden;
      background: color-mix(in srgb, currentColor 8%, transparent);
    }
    .nav ::ng-deep .nav-prev mat-icon, .nav ::ng-deep .nav-next mat-icon { font-size: 30px; width: 30px; height: 30px; }
    .moves-section {
      width: var(--moves-width); flex-shrink: 0; box-sizing: border-box; display: flex; flex-direction: column; overflow: hidden;
      border: 1px solid color-mix(in srgb, currentColor 12%, transparent); border-top: 0; border-radius: 0 0 10px 10px;
    }
    @media (max-width: 768px) {
      .shared-page { padding: 0; }
      .viewer { width: auto; padding: 0 0 calc(16px + env(safe-area-inset-bottom, 0px)); border-radius: 0; }
      .header { position: relative; grid-template-columns: auto minmax(0, 1fr); padding: 12px 52px 12px 16px; margin-bottom: 4px; }
      /* Eine Zeile statt einer 48-px-Zeile je Knopf (v1-rk-first-view-lead-long-mobile, DESIGN 4.6 Regel 3): das
         Brett begann sonst erst bei 49 % der Höhe. Selten Gebrauchtes steht am Handy im ⋮ (.wide-only, z. B. „Ohne Engine“). */
      .header-actions { grid-column: 1 / -1; flex-direction: row; flex-wrap: wrap; align-items: center; justify-content: flex-start;
        margin-right: -36px; }   /* das 52-px-Polster gilt nur dem ⋮ neben dem Titel, die Zeile darunter endet am Textkasten (16 px) */
      .wide-only { display: none; }
      /* Nur das ⋮ (es sitzt absolut oben rechts): die leere Zeile samt Abstand fällt weg. */
      .header-actions:not(:has(> .analyze-wrap, > button:not(.game-menu):not(.wide-only), > a:not(.wide-only))) { margin-top: -8px; }
      /* Das ⋮ oben rechts neben den Namen statt allein in einer eigenen Zeile. */
      .header .game-menu { position: absolute; top: 8px; right: 8px; }
      /* nowrap: ein mehrzeiliger Spalten-Flex wird so breit wie sein breitester Inhalt (Genauigkeitstabelle) —
         die Seite war am Handy 438 statt 390 px breit (v1-rk-analysis-card-overflow-mobile). */
      .body { flex-direction: column; flex-wrap: nowrap; align-items: stretch; }
      .board-section { width: 100%; max-width: 100%; align-items: center; }
      .board-wrap { width: 100%; }
      .board-wrap :is(app-chess-board, app-analysis-board) { width: 100%; }
      /* Reihenfolge am Handy: Drehen · Anfang ‖ ◀ ▶ ‖ Ende · Live — die häufigen Knöpfe groß in der Mitte, die
         Sprünge an den Rand mit Abstand, damit ein daneben getroffener Tipp nicht die ganze Partie überspringt. */
      .nav { width: 100%; box-sizing: border-box; padding: 6px 8px; }
      .nav ::ng-deep .nav-start { margin-right: 6px; }
      .nav ::ng-deep .nav-end { margin-left: 6px; }
      .nav ::ng-deep .nav-prev, .nav ::ng-deep .nav-next { flex: 1 1 0; width: auto; height: 48px; }
      .nav ::ng-deep .nav-prev mat-icon, .nav ::ng-deep .nav-next mat-icon { font-size: 32px; width: 32px; height: 32px; }
      .moves-section { width: 100%; border-left: none; border-right: none; border-radius: 0; border-bottom: none; }
    }
    /* a1-rk-brettleiste-plus: am Handy rücken die Nebenknöpfe auf 36 px zusammen (wie im Analysebrett), damit ◀ ▶ je
       ≥ 56 px breit bleiben — mit dem „+" waren es bei 390 px nur ~30 px. */
    @media (max-width: 480px) {
      .nav ::ng-deep .mat-mdc-icon-button:not(.nav-prev):not(.nav-next) {
        width: 36px; height: 36px; padding: 6px; --mat-icon-button-state-layer-size: 36px;
      }
      .nav ::ng-deep .mat-mdc-icon-button:not(.nav-prev):not(.nav-next) .mat-mdc-button-touch-target { width: 36px; height: 36px; }
    }
    /* Unter 320 px (Handy mit UI-Größe 125–200 %, DESIGN 3.7) bricht die Leiste um, statt aus dem Fenster zu ragen. */
    @media (max-width: 319.98px) { .nav { flex-wrap: wrap; } }
    /* Niedrige Fenster (Boox 200 % = 480 × 640, DESIGN 4.6 „Niedrige Fenster“): das Brett begann bei 43 % der Höhe —
       Kopf mit 8 px statt 12 px Polster („Kurz erzählt“ knapper: game-recap.component.ts). */
    @media (max-width: 768px) and (max-height: 720px) {
      .header { padding-block: 8px; }
    }
    .boards { display: flex; gap: var(--board-gap); max-width: 100%; }
    .board-name {
      position: absolute; top: 0; left: 72px; right: 72px; height: 22px; font-size: 0.8125rem; line-height: 22px; text-align: center; pointer-events: none;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--mat-sys-on-surface-variant);
    }
    .split .board-name { position: static; height: 36px; line-height: 36px; text-align: left; }
    app-second-board { width: var(--board-size); }
    .narrow-only { display: none; }
    .nav-tool.on, .present-btn.on { color: var(--rh-accent); background: color-mix(in srgb, var(--rh-accent) 16%, transparent); }
    /* Zwei Spalten (Nutzerwunsch 2026-12-31, wie bei Lichess). Links Brett, Knöpfe und Kommentarzeile, rechts
       Live-Leiste, Reiter und Zugliste. */
    .viewer { --board-gap: 16px; --boards: var(--board-size); }
    .viewer.split { --boards: calc(2 * var(--board-size) + var(--board-gap)); }
    .board-section { width: var(--boards); }
    @media (min-width: 769px) {
      /* --used = alles über und unter dem Brett bis zum Ende der Kommentarzeile: sie bleibt ohne Scrollen sichtbar. */
      .viewer {
        /* Das Brett lässt rechts mindestens --moves-min; was übrig bleibt, bekommt die Zugliste, bis 760 px. */
        --moves-min: clamp(280px, 30vw, 520px); --moves-width: clamp(280px, calc(var(--page) - 84px - var(--board-gap) - var(--boards)), 760px);
        --side-width: 0px; --page: min(96vw, 1760px); --used: 312px;
        --room: calc(100vh - var(--used) - var(--recap-room, 0px) - var(--present-room, 0px));
        --board-size: clamp(360px, min(var(--room), calc(var(--page) - var(--moves-min) - 100px)), var(--board-max, 760px));
      }
      .viewer.split {
        --moves-min: clamp(280px, 26vw, 520px);
        --board-size: clamp(280px, min(calc(var(--room) - 14px), calc((var(--page) - var(--moves-min) - 116px) / 2)), 700px);
      }
      /* Der Kopf ist immer eine Zeile, auch mit „Partie analysieren“: das Brett rutscht nicht nach unten. */
      .viewer .header { grid-template-columns: auto minmax(0, 1fr) auto; }
      .viewer .header:not(:has(.back)) { grid-template-columns: minmax(0, 1fr) auto; }
      .viewer .header .header-actions { grid-column: auto; flex-wrap: nowrap; justify-content: flex-end; }
      .body {
        display: grid; position: relative; gap: 0 20px; grid-template-columns: var(--boards) var(--moves-width);
        grid-template-areas: "board top" "board tabs" "board list" "notes list"; grid-template-rows: auto auto 1fr auto;
      }
      .board-section { grid-area: board; }
      .moves-top { grid-area: top; }
      .notes-section { grid-area: notes; margin-top: 8px; }
      .grip { position: absolute; top: 0; bottom: 0; left: calc(var(--boards) + 4px); }
      /* Rechts immer so hoch wie links: viele Varianten brauchen Platz. Liste und Reiter-Inhalt zählen für die Höhe nicht. */
      .moves-section { grid-area: list; align-self: stretch; min-height: 220px; contain: size; }
      .side-section { display: flex; grid-area: tabs; max-height: none; overflow: visible; padding: 0; }
      .body > .side-section.open { grid-row: 2 / -1; align-self: stretch; min-height: 264px; contain: size; }
      .side-section.open > .study-tabs { flex: 1; min-height: 0; }
    }
    /* Gezogene Größe. */
    @media (min-width: 769px) {
      .viewer.hand:not(.split) { --board-size: clamp(280px, var(--hand), min(calc(100vh - 130px), calc(var(--page) - 380px))); }
    }
    @media (min-width: 1151px) {
      .viewer.split.hand { --board-size: clamp(220px, var(--hand), min(calc(100vh - 130px), calc((var(--page) - 396px) / 2))); }
    }
    @media (min-width: 769px) and (max-width: 1150.98px) {
      /* Zwei Bretter lassen rechts keinen Platz: Züge und Reiter stehen darunter. */
      .viewer.split { --moves-width: var(--boards); --board-size: clamp(280px, min(calc((96vw - 96px) / 2), calc(var(--room) - 14px)), 700px); }
      .split .body { grid-template-columns: var(--boards); grid-template-areas: "board" "notes" "top" "tabs" "list"; grid-template-rows: auto auto auto auto minmax(360px, auto); }
      .split .body > :is(.moves-top, .side-section) { margin-top: 8px; }
      .split .body > .moves-top + .side-section, .split .body:has(> .moves-top) > .side-section { margin-top: 0; }
      .split .body > .side-section.open { grid-row: 4 / 6; min-height: 420px; }
      .split .grip { display: none; }
    }
    @media (min-width: 2400px) { .viewer { --page: min(96vw, 2560px); } }
    .moves-top { border: 1px solid color-mix(in srgb, currentColor 12%, transparent); border-bottom: 0; border-radius: 10px 10px 0 0; }
    .moves-top > app-game-study-head { border-bottom: 0; }
    .body .study-tabs { border-radius: 10px 10px 0 0; border-bottom: 0; }
    .body > .open > .study-tabs { border-bottom: 1px solid color-mix(in srgb, currentColor 12%, transparent); border-radius: 10px; }
    .body:has(> .moves-top) .study-tabs { border-top-left-radius: 0; border-top-right-radius: 0; }
    .moves-section.tab-off { display: none; }
    .moves-section > app-game-study-head { flex: none; }
    /* Nur die Liste scrollt, der Kopf steht fest darüber. Die Live-Leiste nimmt nur der Liste Platz weg. */
    .moves-section > :is(app-move-list, .moves-scroll) {
      display: grid; grid-auto-rows: max-content; flex: 1 1000 auto; min-height: 96px; overflow: auto; scroll-padding-bottom: 30px;
      background:
        linear-gradient(to bottom, transparent, var(--mat-sys-surface-container-low) 70%) left 0 bottom / 100% 32px no-repeat local,
        radial-gradient(farthest-side at 50% 100%, color-mix(in srgb, currentColor 30%, transparent), transparent) left 0 bottom / 100% 14px no-repeat scroll;
    }
    /* Knopfleiste: Blättern | zurück, Engine, Bewertungen, zweites Brett, Stellung. Schmaler als eine Reihe: zwei Reihen. */
    .board-section { container-type: inline-size; }
    .nav { flex-wrap: wrap; row-gap: 4px; }
    .nav > * { order: 6; }
    .nav ::ng-deep .nav-start { order: 1; } .nav ::ng-deep .nav-prev { order: 2; } .nav ::ng-deep .nav-next { order: 3; } .nav ::ng-deep .nav-end { order: 4; }
    .nav .nav-break { order: 5; width: 1px; height: 24px; margin: 0 4px; background: color-mix(in srgb, currentColor 16%, transparent); }
    .nav .split-toggle mat-icon { transform: rotate(90deg); }   /* nebeneinander, nicht übereinander */
    @container (max-width: 530px) {
      .nav ::ng-deep .nav-prev, .nav ::ng-deep .nav-next { flex: 0 0 44px; }
      .nav ::ng-deep .nav-start { margin-right: 6px; } .nav ::ng-deep .nav-end { margin-left: 6px; }
      .nav .nav-break { margin: 0; }
    }
    @container (max-width: 446px) { .nav .nav-break { width: auto; height: 0; margin: 0; flex: 0 0 100%; } }
    @media (max-width: 768px) {
      /* Brett, Knöpfe, Live-Leiste, Reiter, darunter der gewählte — die Kommentarzeile gehört zu „Züge“ und steht über der Liste. */
      .viewer { --board-gap: 8px; --board-size: 100%; --boards: 100%; }
      .viewer.split { --board-size: calc(50% - 4px); --boards: 100%; }
      .boards { width: 100%; }
      .split .boards { padding: 0 8px; box-sizing: border-box; }
      .boards > * { flex: 1 1 0; width: auto; min-width: 0; }
      .split .board-name { height: 44px; line-height: 44px; }
      .split .board-wrap { min-width: 0; }
      .nav-break { flex-basis: 100%; }
      .nav ::ng-deep .nav-prev, .nav ::ng-deep .nav-next { flex: 1 1 0; }
      .nav .nav-tool, .nav .nav-game { width: 48px; }
      .grip { display: none; }
      .narrow-only { display: block; }
      .body { gap: 0; }
      .moves-top { order: 1; border-inline: 0; border-radius: 0; }
      .side-section { order: 2; padding: 0; }
      .body .study-tabs, .body > .open > .study-tabs { border-inline: 0; border-radius: 0; }
      .notes-section { order: 3; padding: 4px 12px; border-top: 1px solid color-mix(in srgb, currentColor 12%, transparent); }
      .notes-section.tab-off { display: none; }
      .moves-section { order: 4; max-height: max(50vh, 300px); }
    }
`;
