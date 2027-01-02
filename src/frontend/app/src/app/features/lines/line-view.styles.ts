/** Was nur die Linienansicht braucht; den Rahmen stellt `BOARD_FRAME_STYLES`. */
export const LINE_VIEW_STYLES = `
    .header h1 { overflow-wrap: anywhere; }
    .moves-scroll { grid-template-columns: minmax(0, 1fr); align-content: start; padding: 4px 8px; }
    .moves-scroll ::ng-deep app-reading-moves .m { min-height: 32px; }
    .idle { visibility: hidden; }
    .moves-top { display: flex; flex-direction: column; min-width: 0; }
    .moves-top > app-own-moves { padding: 6px 12px; }
    .preview { align-self: flex-start; }
    .comment-box { box-sizing: border-box; height: clamp(110px, 24vh, 240px); padding: 12px 16px; overflow-y: auto; }
    .moves-top > .comment-box + * { border-top: 1px solid color-mix(in srgb, currentColor 12%, transparent); }
    .notes-section > .comment-box { height: 130px; margin-bottom: 8px; border: 1px solid color-mix(in srgb, currentColor 12%, transparent); border-radius: 10px; }
    @media (max-width: 768px) {
      .header:has(.beside-menu) { padding-right: 100px; }
      .header ::ng-deep .beside-menu { position: absolute; top: 8px; right: 52px; }
    }
    /* App-Vollbild: ohne die Leiste der App bleibt mehr Höhe für das Brett; hochkant steht alles Weitere darunter. */
    @media (min-width: 769px) { :host-context(.app-fullscreen) .viewer { --used: 250px; } }
    @media (min-width: 769px) and (orientation: portrait) {
      :host-context(.app-fullscreen) .viewer:not(.split) { --moves-width: var(--boards); --board-max: none; --board-size: min(calc(96vw - 80px), calc(100vh - 420px)); }
      :host-context(.app-fullscreen) .viewer:not(.split) .body { grid-template-columns: var(--boards); grid-template-areas: "board" "notes" "top" "tabs" "list"; grid-template-rows: auto auto auto auto minmax(300px, auto); }
      :host-context(.app-fullscreen) .viewer:not(.split) .body > .side-section { margin-top: 8px; }
      :host-context(.app-fullscreen) .viewer:not(.split) .body > .side-section.open { grid-row: 4 / 6; min-height: 380px; }
      :host-context(.app-fullscreen) .viewer:not(.split) .grip { display: none; }
    }
    @media (min-width: 769px) {
      .viewer.below { --used: 450px; }
      /* Drei Spalten: Kommentar zwischen Brett und Zügen. */
      .viewer.columns .body { grid-template-columns: var(--boards) minmax(0, 1fr) minmax(0, 1fr); width: calc(var(--boards) + var(--moves-width) + 20px);
        grid-template-areas: "board mid top" "board mid tabs" "board mid list" "notes mid list"; }
      .viewer.columns { --board-max: 560px; --moves-width: clamp(520px, calc(var(--page) - 84px - var(--board-gap) - var(--boards)), 1100px); }
      .viewer.columns :is(.moves-section) { width: auto; }
      .middle { grid-area: mid; contain: size; border: 1px solid color-mix(in srgb, currentColor 12%, transparent); border-radius: 10px; overflow: hidden; }
      .middle > .comment-box { height: 100%; }
    }
`;
