import { RepertoireDetailComponent } from './repertoire-detail.component';

/**
 * Kopf der Repertoire-Seite am Handy: mit Offline-Kopie stehen vier Dinge in der Zeile, zusammen breiter als 390 px. Gemessen
 * in einem iframe mit echter Breite und den kompilierten Stilen, die Bedienelemente sind Platzhalter in den am Build
 * gemessenen Größen (Muster `repertoire-trainer.component.bar-layout.spec.ts`).
 */
describe('RepertoireDetailComponent Kopf am Handy', () => {
  let frame: HTMLIFrameElement | undefined;
  afterEach(() => { frame?.remove(); frame = undefined; });

  function measure(width: number, copy: boolean): { overflow: number; rows: number } {
    const css = (RepertoireDetailComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles.join('\n').replace(/%COMP%/g, 'rd').replace(/%NS%/g, '');
    expect(css).not.toMatch(/%[A-Z_]+%/);
    frame?.remove();
    frame = document.createElement('iframe');
    frame.style.cssText = `width:${width}px;height:400px;border:0`;
    document.body.appendChild(frame);
    const doc = frame.contentDocument!;
    const boxes = [48, 44, ...(copy ? [40] : []), 227].map(w => `<div style="flex:none;width:${w}px;height:40px"></div>`).join('');
    doc.open();
    doc.write(`<!doctype html><style>body{margin:0;padding:0 16px}${css}</style><div class="detail-header" _ngcontent-rd><div class="header-actions" _ngcontent-rd>${boxes}</div></div>`);
    doc.close();
    const tops = [...doc.querySelectorAll('.header-actions > div')].map(e => Math.round(e.getBoundingClientRect().top));
    return { overflow: doc.documentElement.scrollWidth - doc.documentElement.clientWidth, rows: new Set(tops).size };
  }

  it('ohne Offline-Kopie eine Zeile, mit Kopie zwei, nie breiter als das Fenster', () => {
    for (const width of [360, 390]) {
      expect(measure(width, false)).withContext(`${width} px`).toEqual({ overflow: 0, rows: 1 });
      expect(measure(width, true)).withContext(`${width} px mit Kopie`).toEqual({ overflow: 0, rows: 2 });
    }
    expect(measure(320, true).overflow).toBe(0);
    expect(measure(480, true)).toEqual({ overflow: 0, rows: 1 });
  });
});
