/** Aufbau der eigenen Partie (`.own`) auf der Partieseite — steht hinter `SHARED_GAME_STYLES` und überschreibt dessen drei Spalten. */
export const OWN_GAME_STYLES = `
    .boards { display: contents; }
    .own .boards { display: flex; gap: var(--board-gap); max-width: 100%; }
    .own .board-name {
      position: absolute; top: 0; left: 72px; right: 72px; height: 22px; font-size: 0.8125rem; line-height: 22px; text-align: center; pointer-events: none;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--mat-sys-on-surface-variant);
    }
    .own.split .board-name { position: static; height: 36px; line-height: 36px; text-align: left; }
    .own app-second-board { width: var(--board-size); }
    .own .narrow-only { display: none; }
    .own .nav-tool.on, .own .present-btn.on { color: var(--rh-accent); background: color-mix(in srgb, var(--rh-accent) 16%, transparent); }
    /* Eigene Partie: zwei Spalten statt drei (Nutzerwunsch 2026-12-31, wie bei Lichess). Links Brett, Knöpfe und Kommentarzeile, rechts
       Live-Leiste, Reiter und Zugliste. */
    .viewer.own { --board-gap: 16px; --boards: var(--board-size); }
    .viewer.own.split { --boards: calc(2 * var(--board-size) + var(--board-gap)); }
    .own .board-section { width: var(--boards); }
    @media (min-width: 769px) {
      /* --used = alles über und unter dem Brett bis zum Ende der Kommentarzeile: sie bleibt ohne Scrollen sichtbar. */
      .viewer.own {
        /* Das Brett lässt rechts mindestens --moves-min; was übrig bleibt, bekommt die Zugliste, bis 760 px. */
        --moves-min: clamp(280px, 30vw, 520px); --moves-width: clamp(280px, calc(var(--page) - 84px - var(--board-gap) - var(--boards)), 760px);
        --side-width: 0px; --page: min(96vw, 1760px); --used: 312px;
        --room: calc(100vh - var(--used) - var(--recap-room, 0px) - var(--present-room, 0px));
      }
      /* :has(.header-actions) nur, damit die Größe der eigenen Partie vor denen der geteilten gilt. */
      .viewer.own:has(.header-actions) { --board-size: clamp(360px, min(var(--room), calc(var(--page) - var(--moves-min) - 100px)), var(--board-max, 760px)); }
      .viewer.own.split:has(.header-actions) {
        --moves-min: clamp(280px, 26vw, 520px);
        --board-size: clamp(280px, min(calc(var(--room) - 14px), calc((var(--page) - var(--moves-min) - 116px) / 2)), 700px);
      }
      .viewer.own:has(.analyze-no-engine) { --used: 330px; }
      /* Der Kopf ist immer eine Zeile, auch mit „Partie analysieren“: das Brett rutscht nicht nach unten. */
      .viewer.own .header { grid-template-columns: auto minmax(0, 1fr) auto; padding-right: 0; }
      .viewer.own .header .header-actions { grid-column: auto; flex-wrap: nowrap; justify-content: flex-end; }
      .viewer.own .header .game-menu { position: static; }
      .own .body, .own .body.training {
        display: grid; position: relative; gap: 0 20px; grid-template-columns: var(--boards) var(--moves-width);
        grid-template-areas: "board top" "board tabs" "board list" "notes list"; grid-template-rows: auto auto 1fr auto;
      }
      .own .board-section { grid-area: board; }
      .own .moves-top { grid-area: top; }
      .own .notes-section { grid-area: notes; margin-top: 8px; }
      .own .train-section { grid-column: 2; grid-row: 1 / -1; }
      .own .grip { position: absolute; top: 0; bottom: 0; left: calc(var(--boards) + 4px); }
      /* Rechts immer so hoch wie links: viele Varianten brauchen Platz. Liste und Reiter-Inhalt zählen für die Höhe nicht. */
      .own .moves-section { grid-area: list; align-self: stretch; height: auto; min-height: 220px; contain: size; }
      .own .side-section { display: flex; grid-area: tabs; max-height: none; overflow: visible; padding: 0; margin-right: 0; }
      .own .side-section > * { max-width: none; }
      .own .body > .side-section.open { grid-row: 2 / -1; align-self: stretch; min-height: 264px; contain: size; }
      .own .side-section.open > .study-tabs { flex: 1; min-height: 0; }
    }
    /* Gezogene Größe. */
    @media (min-width: 769px) {
      .viewer.own.hand:not(.split):has(.header-actions) { --board-size: clamp(280px, var(--hand), min(calc(100vh - 130px), calc(var(--page) - 380px))); }
    }
    @media (min-width: 1151px) {
      .viewer.own.split.hand:has(.header-actions) { --board-size: clamp(220px, var(--hand), min(calc(100vh - 130px), calc((var(--page) - 396px) / 2))); }
    }
    @media (min-width: 769px) and (max-width: 1150.98px) {
      /* Zwei Bretter lassen rechts keinen Platz: Züge und Reiter stehen darunter. */
      .viewer.own.split:has(.header-actions) { --moves-width: var(--boards); --board-size: clamp(280px, min(calc((96vw - 96px) / 2), calc(var(--room) - 14px)), 700px); }
      .own.split .body { grid-template-columns: var(--boards); grid-template-areas: "board" "notes" "top" "tabs" "list"; grid-template-rows: auto auto auto auto minmax(360px, auto); }
      .own.split .body > :is(.moves-top, .side-section) { margin-top: 8px; }
      .own.split .body > .moves-top + .side-section, .own.split .body:has(> .moves-top) > .side-section { margin-top: 0; }
      .own.split .body > .side-section.open { grid-row: 4 / 6; min-height: 420px; }
      .own.split .grip { display: none; }
    }
    @media (min-width: 2400px) { .viewer.own { --page: min(96vw, 2560px); } }
    .own .moves-top { border: 1px solid color-mix(in srgb, currentColor 12%, transparent); border-bottom: 0; border-radius: 10px 10px 0 0; }
    .own .moves-top > app-game-study-head { border-bottom: 0; }
    .own .moves-section { border-top: 0; border-radius: 0 0 10px 10px; }
    .own .body .study-tabs { border-radius: 10px 10px 0 0; border-bottom: 0; }
    .own .body > .open > .study-tabs { border-bottom: 1px solid color-mix(in srgb, currentColor 12%, transparent); border-radius: 10px; }
    .own .body:has(> .moves-top) .study-tabs { border-top-left-radius: 0; border-top-right-radius: 0; }
    .own .moves-section.tab-off { display: none; }
    .own .moves-section > app-game-study-head { flex: none; }
    .own .moves-top > .live-slot { padding: 6px; box-sizing: border-box; }
    .own .engine-line-bar { flex: none; width: auto; margin: 0; border-radius: 0; }
    /* Eigene Partie: nur die Liste scrollt, der Kopf steht fest darüber. Die Live-Leiste nimmt nur der Liste Platz weg. */
    .own .moves-section { overflow: hidden; background: none; }
    .own .moves-section > app-move-list {
      display: grid; grid-auto-rows: max-content; flex: 1 1000 auto; min-height: 96px; overflow: auto; scroll-padding-bottom: 30px;
      background:
        linear-gradient(to bottom, transparent, var(--mat-sys-surface-container-low) 70%) left 0 bottom / 100% 32px no-repeat local,
        radial-gradient(farthest-side at 50% 100%, color-mix(in srgb, currentColor 30%, transparent), transparent) left 0 bottom / 100% 14px no-repeat scroll;
    }
    /* Knopfleiste: Blättern | zurück, Engine, Bewertungen, zweites Brett, Stellung. Schmaler als eine Reihe: zwei Reihen. */
    .own .board-section { container-type: inline-size; }
    .own .nav { flex-wrap: wrap; row-gap: 4px; }
    .own .nav > * { order: 6; }
    .own .nav .nav-start { order: 1; } .own .nav .nav-prev { order: 2; } .own .nav .nav-next { order: 3; } .own .nav .nav-end { order: 4; }
    .own .nav .nav-break { order: 5; width: 1px; height: 24px; margin: 0 4px; background: color-mix(in srgb, currentColor 16%, transparent); }
    .own .nav .split-toggle mat-icon { transform: rotate(90deg); }   /* nebeneinander, nicht übereinander */
    @container (max-width: 530px) {
      .own .nav > .nav-prev, .own .nav > .nav-next { flex: 0 0 44px; }
      .own .nav > .nav-start { margin-right: 6px; } .own .nav > .nav-end { margin-left: 6px; }
      .own .nav .nav-break { margin: 0; }
    }
    @container (max-width: 446px) { .own .nav .nav-break { width: auto; height: 0; margin: 0; flex: 0 0 100%; } }
    @media (max-width: 768px) {
      /* Brett, Knöpfe, Live-Leiste, Reiter, darunter der gewählte — die Kommentarzeile gehört zu „Züge“ und steht über der Liste. */
      .viewer.own { --board-gap: 8px; --board-size: 100%; --boards: 100%; }
      .viewer.own.split { --board-size: calc(50% - 4px); --boards: 100%; }
      .own .boards { width: 100%; }
      .own.split .boards { padding: 0 8px; box-sizing: border-box; }
      .own .boards > * { flex: 1 1 0; width: auto; min-width: 0; }
      .own.split .board-name { height: 44px; line-height: 44px; }
      .own .nav-break { flex-basis: 100%; }
      .own .nav > .nav-prev, .own .nav > .nav-next { flex: 1 1 0; }
      .own .nav .nav-tool, .own .nav .nav-game { width: 48px; }
      .own .grip { display: none; }
      .own .narrow-only { display: block; }
      .own .narrow-only .analyze-wrap { display: flex; align-items: flex-start; }
      .own .body { gap: 0; }
      .own .moves-top { order: 1; border-inline: 0; border-radius: 0; }
      .own .side-section { order: 2; padding: 0; }
      .own .body .study-tabs, .own .body > .open > .study-tabs { border-inline: 0; border-radius: 0; }
      .own .notes-section { order: 3; padding: 4px 12px; border-top: 1px solid color-mix(in srgb, currentColor 12%, transparent); }
      .own .notes-section.tab-off { display: none; }
      .own .moves-section { order: 4; max-height: max(50vh, 300px); }
    }
`;
