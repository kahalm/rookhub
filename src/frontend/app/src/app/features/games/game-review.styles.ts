/**
 * Stile des Rückblicks (`GameReviewComponent`) — herausgezogen, weil die Komponente über 1 000 Zeilen lang war
 * (Hausregel „große Dateien beim Anfassen verkleinern"); Inhalt unverändert.
 */
export const GAME_REVIEW_STYLES = `
    :host { display: block; width: 100%; }
    .review { display: flex; flex-direction: column; gap: 6px; width: 100%; }
    .head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
    .title {
      display: inline-flex; align-items: center; gap: 2px; padding: 0; border: 0; background: none;
      color: inherit; font: inherit; font-weight: 600; font-size: 0.9rem; cursor: pointer;
    }
    .title .chevron { font-size: 20px; width: 20px; height: 20px; opacity: 0.7; }
    .progress { font-size: 0.8rem; color: color-mix(in srgb, var(--rh-ink) 65%, transparent); }
    .progress.failed { color: var(--rh-error); }
    .progress .jobs-link { color: inherit; text-decoration: underline; }
    /* Reihenfolge: Überschrift + Schalter in der ersten Zeile, der Engine-Umschalter (und wie weit die zweite Engine
       gerechnet hat) darf darunter umbrechen — nebeneinander passte es in die Seitenspalte nicht (gemeldet 2026-10-10). */
    .toggles { display: inline-flex; gap: 4px; margin-left: auto; order: 1; }
    /* Umschalter Stockfish | Lc0 | beide: klein, damit er in die Seitenspalte passt. */
    .engine-view { --mat-button-toggle-height: 28px; font-size: 0.78rem; order: 2; }
    .lines-label { font-size: 0.72rem; font-weight: 600; opacity: 0.7; margin: 4px 0 1px; }
    .lines-label.alt { color: #ff9800; opacity: 1; }
    .lines-label.deep { font-weight: 500; font-style: italic; margin-top: 0; }
    .alt-nodes { font-size: 0.75rem; color: #ff9800; font-variant-numeric: tabular-nums; white-space: nowrap; order: 3; margin-left: auto; }
    .toggle { opacity: 0.45; --mat-icon-button-state-layer-size: 30px; width: 30px; height: 30px; padding: 3px; }
    .toggle mat-icon { font-size: 20px; width: 20px; height: 20px; }
    @media (pointer: coarse) { .toggle { --mat-icon-button-state-layer-size: 44px; width: 44px; height: 44px; padding: 12px; } }
    /* b1-rk-auswertung-hell-kontrast: Zustandsfarbe aus dem Token (hell #1b5e20, dunkel #81c784) — fest #81b64c stand hell bei ≈ 2,2:1. */
    .toggle.on { opacity: 1; color: var(--rh-success); }
    .lines { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 3px; font-size: 0.82rem; }
    .lines li { display: flex; gap: 8px; align-items: baseline; min-width: 0; padding: 2px 4px; border-radius: 4px; }
    .lines li.played { background: color-mix(in srgb, currentColor 8%, transparent); }
    .line-eval {
      flex: 0 0 auto; min-width: 3.4em; text-align: center; padding: 0 4px; border-radius: 3px;
      font-weight: 600; font-variant-numeric: tabular-nums; background: #403e3b; color: #fff;
    }
    .line-eval.white { background: #fff; color: #262421; box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.2); }
    .line-san { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .current { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; font-size: 0.85rem; }
    .current .why { color: color-mix(in srgb, var(--rh-ink) 70%, transparent); }
    .explain { margin: 2px 0 0; font-size: 0.88rem; line-height: 1.35; }
    /* Klickbare Züge der Erklärung — wie .mv im Zugvergleich (DESIGN 8.1, 0.916.0); der Zug auf dem Brett fett mit Fläche. */
    .explain .mv { all: unset; cursor: pointer; font-weight: 500; color: var(--rh-accent, inherit); border-radius: 3px;
      text-decoration: underline dotted; text-underline-offset: 2px; }
    .explain .mv:hover { background: color-mix(in srgb, currentColor 12%, transparent); }
    .explain .mv:focus-visible { outline: 2px solid currentColor; outline-offset: 1px; }
    .explain .mv.on { font-weight: 700; text-decoration: none; background: color-mix(in srgb, var(--rh-accent, currentColor) 18%, transparent); }
    :host-context(.eink) .explain .mv.on { background: none; box-shadow: inset 0 0 0 2px currentColor; }
    .explain-master { margin: 2px 0 0; font-size: 0.8rem; line-height: 1.35; color: color-mix(in srgb, var(--rh-ink) 70%, transparent); }
    .explain-master summary { cursor: pointer; }
    .explain-master q { display: block; margin: 4px 0 0 1.2em; font-style: italic; }
    .explain-btn { align-self: flex-start; }
    .explaining { font-size: 0.85rem; }
    /* Schriftfarbe je Klasse Schwarz oder Weiß nach Kontrast (ink, DESIGN 5.3). */
    .current .badge { padding: 1px 8px; border-radius: 10px; font-weight: 600; white-space: nowrap; }
    .current .evals { font-variant-numeric: tabular-nums; color: color-mix(in srgb, var(--rh-ink) 75%, transparent); }
    /* Eigenes overflow-x: auf einem schmalen Handy darf die Tabelle nicht die ganze Seite verbreitern. */
    .table-wrap { overflow-x: auto; }
    /* Muss ohne Scrollbalken neben das Brett passen — auch mit der Lc0-Spalte (gemeldet 2026-10-07 am Laptop): knappe
       Zellen, die Knöpfe ohne eigenen Innenabstand, die Überschrift „Genauigkeit" darf umbrechen. */
    .summary { border-collapse: collapse; font-size: 0.78rem; width: 100%; margin-top: 2px; }
    .summary th, .summary td { padding: 3px 0; text-align: center; white-space: nowrap; }
    .summary tbody tr { border-top: 1px solid color-mix(in srgb, currentColor 8%, transparent); }
    .summary .acc, .summary .acc-h { padding-right: 6px; }
    .summary thead .acc-h { white-space: normal; line-height: 1.15; font-size: 0.72rem; }
    .summary tbody th { text-align: left; font-weight: 500; }
    .summary .acc-h, .summary .acc { text-align: right; font-variant-numeric: tabular-nums; }
    .summary .acc { font-weight: 600; }
    .summary .alt { color: #ff9800; }
    .disagree { display: flex; flex-direction: column; gap: 4px; }
    .dis-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .dis-title { font-size: 0.82rem; font-weight: 600; }
    .dis-nav { display: inline-flex; align-items: center; margin-left: auto; font-size: 0.78rem; font-variant-numeric: tabular-nums; }
    .dis-nav button { --mat-icon-button-state-layer-size: 28px; width: 28px; height: 28px; padding: 2px; }
    .dis-current { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; font-size: 0.8rem; }
    .dis-current .alt-name { color: #ff9800; font-weight: 600; }
    .dis-sep { opacity: 0.5; }
    .dis-list { display: flex; flex-wrap: wrap; gap: 4px; }
    .dis-chip {
      display: inline-flex; align-items: center; gap: 4px; padding: 2px 6px; border-radius: 6px; cursor: pointer;
      border: 1px solid color-mix(in srgb, currentColor 20%, transparent); background: none; color: inherit; font: inherit;
      font-size: 0.78rem;
    }
    .dis-chip.on { border-color: #ff9800; box-shadow: 0 0 0 1px #ff9800; }
    .dis-move { font-weight: 600; }
    .dis-vs { opacity: 0.6; font-size: 0.7rem; }
    .summary .count { font-variant-numeric: tabular-nums; }
    .summary button.jump { border: 0; cursor: pointer; font-family: inherit; margin: 0; }
    .summary button.jump:hover, .summary button.jump:focus-visible { outline: 2px solid currentColor; outline-offset: 1px; }
    .summary .count-jump { border: 0; background: transparent; color: inherit; font: inherit; cursor: pointer; padding: 0 3px; margin: 0;
      border-radius: 4px; text-decoration: underline dotted; text-underline-offset: 2px; }
    .summary .count-jump:hover, .summary .count-jump:focus-visible { background: color-mix(in srgb, currentColor 12%, transparent); }
    /* Finger: 44 px hohe Zeilen, Zähler und Symbol reagieren auf der ganzen Zelle. Für 44 px Breite reicht der Platz bei
       zehn Klassen nicht (DESIGN 7). */
    @media (pointer: coarse) {
      .summary thead th { position: relative; }
      .summary thead th, .summary tbody tr { height: 44px; }
      .summary button.jump::after { content: ''; position: absolute; inset: 0; }
      .summary td.count { padding: 0; }
      .summary .count-jump { display: block; width: 100%; min-height: 44px; padding: 0; }
    }
    /* b1-rk-auswertung-hell-kontrast: Nullen leiser als die Zahlen, aber lesbar (55 % statt 35 %, DESIGN 3.1) — der
       Unterschied bleibt über die fehlende Unterstreichung der anklickbaren Zähler. */
    .summary .count.zero { color: color-mix(in srgb, var(--rh-ink) 55%, transparent); }
    .sym {
      display: inline-block; min-width: 18px; padding: 0 2px; border-radius: 9px; box-sizing: border-box;
      font-weight: 700; font-size: 0.7rem; line-height: 18px; cursor: default;
    }
  `;
