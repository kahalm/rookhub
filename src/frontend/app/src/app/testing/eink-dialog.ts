/**
 * Messungen am Weiterscroll-Hinweis des E-Ink-Modus (`_eink.scss`, DESIGN 3.6). In `inFrame` aufrufen: die Helfer ändern die Kopie.
 */

/** `::before`/`::after` des rollenden Kastens als echte Elemente — nur so lässt sich ihre Lage messen. */
export function realPseudos(box: HTMLElement): { edge: HTMLElement; cover: HTMLElement } {
  const doc = box.ownerDocument;
  const style = doc.createElement('style');
  box.dataset['edged'] = '';
  const text = Array.from(doc.styleSheets).flatMap(s => Array.from(s.cssRules)).map(r => r.cssText)
    .filter(t => t.includes('rh-scroll-hint') || t.includes('ctx-comment-text')).join('\n');
  style.textContent = text.replaceAll('::before', '> .t-edge').replaceAll('::after', '> .t-cover')
    + '\n[data-edged]::before, [data-edged]::after { display: none !important; }';
  doc.head.appendChild(style);
  const [edge, cover] = ['t-edge', 't-cover'].map(c => Object.assign(doc.createElement('div'), { className: c }));
  box.prepend(edge);
  box.append(cover);
  return { edge, cover };
}

/** Kante von Rand zu Rand vor dem Inhalt, solange noch etwas kommt; am Ende ganz verdeckt. Der Kasten muss rollen. */
export function expectEdgeInFront(box: HTMLElement): void {
  const doc = box.ownerDocument;
  const maxScroll = box.scrollHeight - box.clientHeight;
  expect(maxScroll).withContext('rollt').toBeGreaterThan(20);
  const { edge, cover } = realPseudos(box);
  expect(box.scrollWidth).withContext('rollt nicht waagerecht').toBe(box.clientWidth);
  edge.style.pointerEvents = cover.style.pointerEvents = 'auto';
  const black = parseFloat(doc.defaultView!.getComputedStyle(edge).borderBottomWidth);
  const b = box.getBoundingClientRect();
  const xs = [b.left + 1, b.left + 40, b.left + box.clientWidth / 2, b.left + box.clientWidth - 1];
  expect(black).toBeGreaterThanOrEqual(3);
  for (const y of [0, 33, maxScroll - 10]) {
    box.scrollTop = y;
    for (const x of xs) for (const up of [0.5, black - 0.5, black + 1]) {
      expect(doc.elementFromPoint(x, b.bottom - up)).withContext(`gerollt ${y}, x ${x}, ${up} px über dem Rand`).toBe(edge);
    }
  }
  box.scrollTop = maxScroll + 10;
  for (const x of xs) for (const up of [0.5, black - 0.5]) {
    expect(doc.elementFromPoint(x, b.bottom - up)).withContext(`am Ende verdeckt, x ${x}, ${up} px über dem Rand`).toBe(cover);
  }
}

/**
 * Dialog (Kopie des Overlay-Behälters) bei `height` px Fensterhöhe: ganz im Fenster, Titel und Knöpfe sichtbar, nur der Inhalt
 * rollt, die Linie über der Knopfzeile läuft unverdeckt von Rahmen zu Rahmen.
 */
export function expectEinkDialog(root: HTMLElement, height: number): void {
  const doc = root.ownerDocument;
  const q = (s: string) => root.querySelector<HTMLElement>(s)!;
  const surface = q('.mat-mdc-dialog-surface'), content = q('.mat-mdc-dialog-content'), actions = q('.mat-mdc-dialog-actions');
  const s = surface.getBoundingClientRect(), c = content.getBoundingClientRect(), a = actions.getBoundingClientRect();
  const t = q('.mat-mdc-dialog-title').getBoundingClientRect();
  expect(s.top).withContext('Dialog im Fenster').toBeGreaterThanOrEqual(15);
  expect(s.bottom).withContext('Dialog im Fenster').toBeLessThanOrEqual(height - 15);
  expect(surface.scrollHeight).withContext('nur der Inhalt rollt').toBeLessThanOrEqual(surface.clientHeight);
  expect(t.top).withContext('Titel').toBeGreaterThanOrEqual(s.top);
  expect(t.bottom).withContext('Titel').toBeLessThanOrEqual(c.top + 0.5);
  expect(a.bottom).withContext('Knopfzeile').toBeLessThanOrEqual(s.bottom);
  const line = doc.defaultView!.getComputedStyle(actions);
  expect([line.borderTopWidth, line.borderTopStyle, line.borderTopColor]).withContext('Trennlinie').toEqual(['1px', 'solid', 'rgb(0, 0, 0)']);
  expect(a.top).withContext('Linie gleich unter dem Inhalt').toBeCloseTo(c.bottom, 0);
  expect([a.left - s.left, s.right - a.right]).withContext('von Rahmen zu Rahmen').toEqual([2, 2]);
  for (const x of [a.left + 1, (a.left + a.right) / 2, a.right - 1]) {
    expect(doc.elementFromPoint(x, a.top + 0.5)).withContext('Linie unverdeckt').toBe(actions);
  }
}
