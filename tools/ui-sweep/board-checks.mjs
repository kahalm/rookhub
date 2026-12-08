// Brett-Prüfung des UI-Sweeps: liegt alles, was ÜBER oder NEBEN einem Brett gezeichnet ist, genau auf dem gezeichneten Brett?
//
// Anlass (08.12.2026, 1.120.2): chessground rundet das gezeichnete Brett auf ganze Vielfache von 8 Gerätepixeln ab. Auflagen,
// die gegen die Hülle rechnen, stehen rechts unten bis zu 6 px daneben — auf Screenshots kaum zu sehen, und nur, wenn die
// Brettbreite nicht durch 8 teilbar ist. Deshalb misst boardChecks zweimal: so, wie die Seite steht, und mit einer um
// höchstens 8 px verengten Brettkomponente (Breite ≡ 7 mod 8). Danach ist die Breite wieder wie vorher.

/** Befund-Art und Klartext (report.mjs). */
export const BOARD_KINDS = { 'board-overlay': 'Auflage neben dem Brett/Feld' };
export const BOARD_TOLERANCE_PX = 1;

/** Läuft IM Browser. Ergebnis: { boards, marks, findings } — boards/marks = wie viele Bretter/Auflagen gemessen wurden. */
export async function boardChecks({ tolerance = 1, maxBoards = 12 } = {}) {
  const HOSTS = 'app-puzzle-board, app-analysis-board, app-chess-board, .ps-board-wrap';
  // Auflagen auf EINEM Feld, über dem GANZEN Brett, und Leisten daneben (gleiche Ober- und Unterkante).
  const FIELD = '.current-piece-overlay, .viz-select-overlay, .viz-premove-overlay';
  const FULL = '.promotion-backdrop, .lb-final';
  const BARS = '.eval-bar, .ef-bar, .lb-evalbar';
  const visible = el => {
    const st = getComputedStyle(el), r = el.getBoundingClientRect();
    return st.visibility !== 'hidden' && st.display !== 'none' && r.width > 0 && r.height > 0;
  };
  const boards = [...document.querySelectorAll('cg-board')].filter(visible).slice(0, maxBoards)
    .map(b => b.closest('.cg-wrap')).filter(Boolean);
  const out = { boards: boards.length, marks: 0, findings: [] };
  if (!boards.length) return out;
  // Brett, zu dem ein Element gehört: der nächste Vorfahre, der ein Brett enthält.
  const wrapOf = el => {
    for (let p = el.parentElement; p; p = p.parentElement) {
      const w = p.querySelector('.cg-wrap');
      if (w) return w;
    }
    return null;
  };
  const n = v => Math.round(v * 100) / 100;

  const measure = pass => {
    const found = new Map();
    const report = (el, wrap, dx, dy, dw, dh) => {
      out.marks++;
      if (Math.max(...[dx, dy, dw, dh].map(Math.abs)) <= tolerance) return;
      const name = el.tagName.toLowerCase() + [...el.classList].filter(c => !c.startsWith('ng-')).slice(0, 2).map(c => `.${c}`).join('');
      const host = wrap.closest(HOSTS)?.tagName.toLowerCase() ?? 'cg-wrap';
      const key = `${host} ${name}`;
      const size = Math.max(...[dx, dy, dw, dh].map(Math.abs));
      const old = found.get(key);
      if (old && old.size >= size) return;
      found.set(key, { size, detail: `${key}: Versatz x ${n(dx)} y ${n(dy)}, Größe ${n(dw)} × ${n(dh)} px`
        + ` (Brett ${n(wrap.querySelector('cg-board').getBoundingClientRect().width)} in ${n(wrap.getBoundingClientRect().width)} px${pass})` });
    };
    for (const wrap of boards) {
      if (!wrap.isConnected) continue;
      const board = wrap.querySelector('cg-board');
      if (!board) continue;
      const g = board.getBoundingClientRect(), w = wrap.getBoundingClientRect();
      const s = g.width / 8;
      const black = wrap.classList.contains('orientation-black');
      // Das gezeichnete Brett füllt seine Hülle bis auf die Rundung (sonst: in einer Dialog-Einblendung zu klein gemessen).
      const rest = w.width - g.width;
      report(wrap, wrap, g.left - w.left, g.top - w.top, rest < 0 || rest >= 8 / Math.min(1, devicePixelRatio) ? rest : 0, 0);
      // Figuren und Feldmarkierungen von chessground auf ihrem Feld (cgKey), Zeichenebenen deckungsgleich.
      for (const el of board.querySelectorAll('piece, square')) {
        if (!el.cgKey || el.matches('.dragging, .anim, .fading') || !visible(el)) continue;
        const f = el.cgKey.charCodeAt(0) - 97, q = Number(el.cgKey[1]) - 1;
        const r = el.getBoundingClientRect();
        report(el, wrap, r.left - g.left - (black ? 7 - f : f) * s, r.top - g.top - (black ? q : 7 - q) * s, r.width - s, r.height - s);
      }
      for (const el of wrap.querySelectorAll('.cg-shapes, .cg-custom-svgs')) {
        const r = el.getBoundingClientRect();
        if (r.width) report(el, wrap, r.left - g.left, r.top - g.top, r.width - g.width, r.height - g.height);
      }
    }
    // Auch künftige Feld-Auflagen: absolut gesetzt, Lage in Prozent, ungefähr ein Feld groß.
    const all = new Set(document.querySelectorAll(`${FIELD}, ${FULL}, ${BARS}, .promotion-choices`));
    for (const el of document.querySelectorAll('[style*="left"][style*="top"][style*="%"]')) {
      if (!el.style.left.endsWith('%') || !el.style.top.endsWith('%') || el.closest('cg-container, svg') || all.has(el)) continue;
      const wrap = wrapOf(el), g = wrap?.querySelector('cg-board')?.getBoundingClientRect(), r = el.getBoundingClientRect();
      if (g && Math.abs(r.width - g.width / 8) < 2 && Math.abs(r.height - g.height / 8) < 2
        && r.left < g.right && r.right > g.left && r.top < g.bottom && r.bottom > g.top) all.add(el);
    }
    for (const el of all) {
      const wrap = wrapOf(el);
      if (!wrap || !boards.includes(wrap) || !visible(el)) continue;
      const g = wrap.querySelector('cg-board').getBoundingClientRect(), r = el.getBoundingClientRect(), s = g.width / 8;
      const snap = v => v - Math.round(v / s) * s;
      if (el.matches(BARS)) report(el, wrap, 0, r.top - g.top, 0, r.height - g.height);
      else if (el.matches(FULL)) report(el, wrap, r.left - g.left, r.top - g.top, r.width - g.width, r.height - g.height);
      else if (el.matches('.promotion-choices')) {
        const edge = el.classList.contains('from-bottom') ? r.bottom - g.bottom : r.top - g.top;
        report(el, wrap, snap(r.left - g.left), edge, r.width - s, r.height - 4 * s);
      } else report(el, wrap, snap(r.left - g.left), snap(r.top - g.top), r.width - s, r.height - s);
    }
    return found;
  };

  const settle = async () => {
    for (let i = 0; i < 4; i++) await new Promise(r => requestAnimationFrame(r));
    await new Promise(r => setTimeout(r, 120));
  };
  const first = measure('');
  // Zweiter Durchgang: jede Brettkomponente auf eine Breite ≡ 7 (mod 8) verengen.
  const zoom = Number(getComputedStyle(document.documentElement).zoom) || 1;
  const changed = [];
  for (const wrap of boards) {
    const host = wrap.closest(HOSTS);
    if (!host) continue;
    const drawn = wrap.getBoundingClientRect().width, outer = host.getBoundingClientRect().width;
    if (drawn < 40) continue;
    const cut = (Math.floor(drawn) % 8 + 1) % 8 + (drawn - Math.floor(drawn));
    changed.push([host, ['width', 'min-width', 'max-width', 'flex', 'display'].map(p => [p, host.style.getPropertyValue(p), host.style.getPropertyPriority(p)])]);
    const px = `${(outer - cut) / zoom}px`;
    if (getComputedStyle(host).display === 'inline') host.style.setProperty('display', 'block', 'important');
    for (const p of ['width', 'min-width', 'max-width']) host.style.setProperty(p, px, 'important');
    host.style.setProperty('flex', 'none', 'important');
  }
  await settle();
  const second = measure(', Breite für die Prüfung verengt');
  for (const [host, props] of changed) for (const [p, v, prio] of props) { if (v) host.style.setProperty(p, v, prio); else host.style.removeProperty(p); }
  if (changed.length) await settle();
  for (const [key, f] of second) if (!first.has(key) || first.get(key).size < f.size) first.set(key, f);
  out.findings = [...first.values()].sort((a, b) => b.size - a.size).slice(0, 8).map(f => ({ kind: 'board-overlay', detail: f.detail }));
  return out;
}
