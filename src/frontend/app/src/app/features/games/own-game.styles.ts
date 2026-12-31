/** Aufbau der eigenen Partie (`.own`) auf der Partieseite — steht hinter `SHARED_GAME_STYLES` und überschreibt dessen drei Spalten. */
export const OWN_GAME_STYLES = `
    /* Eigene Partie: zwei Spalten statt drei (Nutzerwunsch 2026-12-31, wie bei Lichess). Links Brett und Kommentarzeile, rechts
       Engine-Zeile, Reiter und Zugliste. */
    @media (min-width: 769px) {
      .viewer.own {
        --moves-width: clamp(280px, 30vw, 520px); --side-width: 0px;
      }
      /* Dieselbe Größe auch von 1280 bis 1439 px, wo die geteilte Partie wegen ihrer Knopfzeile kleiner rechnet; nur mit
         „Partie analysieren“ hat auch der Kopf der eigenen Partie dort eine zweite Zeile (48 px). */
      .viewer.own:has(.header-actions) {
        --board-size: clamp(360px, min(calc(100vh - 290px - var(--head-row, 0px) - var(--recap-room, 0px)), calc(96vw - var(--moves-width) - 100px)), var(--board-max, 760px));
      }
      .own .body, .own .body.training {
        display: grid; gap: 0 20px; grid-template-columns: var(--board-size) var(--moves-width);
        grid-template-areas: "board top" "board tabs" "board list" "notes list"; grid-template-rows: auto auto 1fr auto;
      }
      .own .board-section { grid-area: board; }
      .own .moves-top { grid-area: top; }
      .own .notes-section { grid-area: notes; margin-top: 8px; }
      .own .train-section { grid-column: 2; grid-row: 1 / -1; }
      /* Rechts immer so hoch wie links: viele Varianten brauchen Platz. Liste und Reiter-Inhalt zählen für die Höhe nicht. */
      .own .moves-section { grid-area: list; align-self: stretch; height: auto; min-height: 220px; contain: size; }
      .own .side-section { display: flex; grid-area: tabs; max-height: none; overflow: visible; padding: 0; }
      .own .body > .side-section.open { grid-row: 2 / -1; align-self: stretch; min-height: 264px; contain: size; }
      .own .side-section.open > .study-tabs { flex: 1; min-height: 0; }
    }
    @media (min-width: 769px) and (max-width: 1439.98px) { .viewer.own:has(.analyze-wrap) { --head-row: 48px; } }
    .own .moves-top { border: 1px solid color-mix(in srgb, currentColor 12%, transparent); border-bottom: 0; border-radius: 10px 10px 0 0; }
    .own .moves-section { border-top: 0; border-radius: 0 0 10px 10px; }
    .own .body .study-tabs { border-radius: 0; border-bottom: 0; }
    .own .body > .open > .study-tabs { border-bottom: 1px solid color-mix(in srgb, currentColor 12%, transparent); border-radius: 0 0 10px 10px; }
    .own .moves-section.tab-off { display: none; }
    .moves-head { flex: none; }
    .own .moves-top > .live-slot { padding: 6px; box-sizing: border-box; }
    .own .engine-line-bar { flex: none; width: auto; margin: 0; border-radius: 0; }
    /* Eigene Partie: nur die Liste scrollt, Kopf und Fuß stehen fest daneben. So bleiben die Schalter beim Blättern
       erreichbar, und die Live-Leiste nimmt nur der Liste Platz weg. */
    .own .moves-section { overflow: hidden; background: none; }
    .own .moves-section > app-move-list {
      display: grid; grid-auto-rows: max-content; flex: 1 1000 auto; min-height: 96px; overflow: auto; scroll-padding-bottom: 30px;
      background:
        linear-gradient(to bottom, transparent, var(--mat-sys-surface-container-low) 70%) left 0 bottom / 100% 32px no-repeat local,
        radial-gradient(farthest-side at 50% 100%, color-mix(in srgb, currentColor 30%, transparent), transparent) left 0 bottom / 100% 14px no-repeat scroll;
    }
    .own .moves-foot { position: static; height: auto; min-height: 45px; padding: 0 4px; }
    @media (max-width: 768px) {
      /* Eigene Partie: Brett, Engine-Zeile, Reiter, darunter der gewählte — die Kommentarzeile gehört zu „Züge“. */
      .own .body { gap: 0; }
      .own .moves-top { order: 1; border-inline: 0; border-radius: 0; }
      .own .side-section { order: 2; padding: 0; }
      .own .study-tabs { border-inline: 0; }
      .own .notes-section { order: 4; padding: 8px 12px; }
      .own .notes-section.tab-off { display: none; }
      .own .moves-section { order: 3; max-height: max(50vh, 300px); }
    }
`;
