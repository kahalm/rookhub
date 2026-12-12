import { fitAffine, frameView, roughBox, viewBoxFor } from './view-boxes';

describe('view-boxes (zweites Formular, 1.146.0)', () => {
  // Hauptfoto: Raster aus 4 Zeilen × 2 Spalten; das zweite Foto zeigt dasselbe Raster 60 höher, 20 nach rechts, um 0,9 gestaucht.
  const main = [0, 1, 2, 3, 4, 5, 6, 7].map(i => {
    const x = i % 2 === 0 ? 100 : 400, y = 300 + Math.floor(i / 2) * 40;
    return [x, y, x + 80, y + 30];
  });
  const shifted = (b: number[]) => [b[0] * 0.9 + 20, b[1] * 0.9 - 60, b[2] * 0.9 + 20, b[3] * 0.9 - 60].map(Math.round);

  it('nimmt den gelesenen Kasten des weiteren Fotos', () => {
    const view = main.map(() => null as number[] | null);
    view[3] = [10, 20, 30, 40];
    expect(viewBoxFor(3, main, view, [])).toEqual({ box: [10, 20, 30, 40], source: 'read' });
  });

  it('überträgt fehlende Kästen über die Ankerpunkte derselben Seite', () => {
    const view = main.map((b, i) => (i === 0 || i === 3 || i === 6 ? shifted(b) : null));
    const r = viewBoxFor(5, main, view, [])!;
    expect(r.source).toBe('mapped');
    r.box.forEach((v, k) => expect(Math.abs(v - shifted(main[5])[k])).toBeLessThanOrEqual(1));
  });

  it('ohne genug Anker oder nur in einer Zeile: kein Kasten', () => {
    expect(viewBoxFor(5, main, undefined, [])).toBeNull();
    const two = main.map((b, i) => (i < 2 ? shifted(b) : null));
    expect(viewBoxFor(5, main, two, [])).toBeNull();
    const column = main.map((b, i) => (i % 2 === 0 ? shifted(b) : null));   // alle in EINER Spalte → kollinear
    expect(fitAffine(column.filter(Boolean).map(b => [b![0], b![1], b![0], b![1]] as [number, number, number, number]))).toBeNull();
  });

  it('nimmt nur Anker derselben Seite', () => {
    const view = main.map((b, i) => (i === 0 || i === 3 || i === 6 ? shifted(b) : null));
    expect(viewBoxFor(5, main, view, [1, 1, 1, 1, 1, 2, 2, 2])).toBeNull();   // Eintrag 5 auf Seite 2, dort nur Anker 6
  });

  it('ungefähre Gegend: großzügig um die Stelle, als ganzer Ausschnitt', () => {
    const r = roughBox([100, 300, 180, 330])!;
    expect(r[1]).toBeLessThanOrEqual(300 - 70);
    expect(r[3]).toBeGreaterThanOrEqual(330 + 70);
    const v = frameView(r, 1200, 1600)!;
    expect(v.markW).toBe(100);
    expect(v.left).toBeCloseTo((-r[0] / (r[2] - r[0])) * 100, 2);
    expect(roughBox(null)).toBeNull();
  });
});
