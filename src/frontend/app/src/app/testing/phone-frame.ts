/**
 * Echte Handybreite im Karma-Fenster (1400 × 900): das fertige Element samt aller geladenen Stile in einen Rahmen der
 * Breite `width` kopieren — Media-Queries richten sich dort nach dem Rahmen. Nur zum Messen, die Kopie ist nicht bedienbar.
 * `finger`: Regeln unter `(pointer: coarse)` gelten, Headless-Chrome meldet sonst immer eine Maus; Rollbalken belegen dann
 * keinen Platz, wie auf Touch-Geräten.
 */
export function inFrame<T>(el: HTMLElement, width: number, measure: (root: HTMLElement) => T, height = 844, finger = false): T {
  const frame = document.createElement('iframe');
  frame.style.cssText = `width:${width}px;height:${height}px;border:0`;
  document.body.appendChild(frame);
  try {
    const doc = frame.contentDocument!;
    const style = doc.createElement('style');
    style.textContent = Array.from(document.styleSheets).flatMap(s => {
      try { return Array.from(s.cssRules).map(r => r.cssText); } catch { return []; }   // fremde Herkunft
    }).join('\n').replaceAll('(pointer: coarse)', finger ? '(min-width: 0px)' : '(pointer: coarse)');
    if (finger) style.textContent += '\n* { scrollbar-width: none !important; }';
    // Material öffnet Dialoge mit scale(0.8): je nach Takt stünde die Kopie noch am Anfang der Animation
    style.textContent += '\n.mat-mdc-dialog-surface { transform: none !important; transition: none !important; }';
    doc.head.appendChild(style);
    doc.documentElement.style.setProperty('scrollbar-gutter', 'auto');
    doc.body.style.overflow = 'hidden';   // kein Platz für einen Rollbalken, wie am Handy
    doc.documentElement.className = document.documentElement.className;
    doc.body.appendChild(doc.importNode(el, true));
    // Material gibt einem Dialog „mdc-dialog--open“ erst im nächsten Bild (requestAnimationFrame). Bis dahin steht er auf
    // 80 % Größe, und jedes Maß der Kopie wäre um ein Fünftel zu klein (unter Last gemessen: Rahmen 1,6 statt 2 px).
    // Die Kopie zeigt ihn deshalb fertig geöffnet, ohne Übergang.
    for (const c of Array.from(doc.querySelectorAll('.mat-mdc-dialog-container'))) {
      c.classList.remove('mdc-dialog--opening', 'mdc-dialog--closing');
      c.classList.add('mdc-dialog--open', '_mat-animation-noopable');
    }
    return measure(doc.body.lastElementChild as HTMLElement);
  } finally {
    frame.remove();
  }
}
