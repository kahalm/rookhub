import { drawEinkPin, EinkPin, HEAD_DISTANCE } from './pin-eink';
import { PinPattern } from './pin-palette';

/** Karten-Pins im E-Ink-Modus: am gezeichneten Bild geprüft, nicht am Aufruf (d13-t-kartenpins-eink-nur-farbe). */
describe('pin-eink', () => {
  const R = 9, X = 30, Y = 50;

  function draw(pin: EinkPin, r = R): CanvasRenderingContext2D {
    const canvas = document.createElement('canvas');
    canvas.width = 60; canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#8a8a8a';   // Kartengrund
    ctx.fillRect(0, 0, 60, 64);
    drawEinkPin(ctx, X, Y, r, pin);
    return ctx;
  }
  const grey = (ctx: CanvasRenderingContext2D, x: number, y: number) => ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data[0];
  /** Anteil dunkler Punkte im Kopf (ohne Rand). */
  function ink(ctx: CanvasRenderingContext2D, r = R): number {
    let dark = 0, all = 0;
    for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
      if (dx * dx + dy * dy > (r - 2.5) ** 2) continue;
      all++;
      if (grey(ctx, X + dx, Y - r * HEAD_DISTANCE + dy) < 128) dark++;
    }
    return dark / all;
  }

  it('die Muster unterscheiden sich deutlich in der Schwärzung, voll und weiß sind die Enden', () => {
    const share = (pattern: PinPattern) => ink(draw({ pattern }));
    expect(share('solid')).toBe(1);
    expect(share('open')).toBe(0);
    expect(share('unknown')).toBe(0);
    expect(share('hatch')).toBeGreaterThan(0.3);
    expect(share('hatch')).toBeLessThan(0.65);
    expect(share('dots')).toBeGreaterThan(0.1);
    expect(share('dots')).toBeLessThan(share('hatch'));
  });

  it('gemerkt: schwarzer Ring um den hellen Hof — auch auf voller Füllung zu sehen', () => {
    const headY = Y - R * HEAD_DISTANCE;
    expect(grey(draw({ pattern: 'solid' }), X, headY - R - 4)).withContext('ohne').toBeGreaterThan(100);
    const marked = draw({ pattern: 'solid', marked: true });
    expect(grey(marked, X, headY - R - 4)).withContext('Ring').toBeLessThan(80);
    expect(grey(marked, X, headY - R - 2)).withContext('heller Hof').toBeGreaterThan(150);
  });

  it('nur ungefähr: Oval um die Spitze', () => {
    expect(grey(draw({ pattern: 'solid' }), X, Y + 3)).withContext('ohne').toBeGreaterThan(120);
    expect(grey(draw({ pattern: 'solid', vague: true }), X, Y + 3)).toBeLessThan(80);
  });

  it('Anzahl auf weißem Feld, ringsum bleibt Muster', () => {
    const r = 12, headY = Y - r * HEAD_DISTANCE;
    const ctx = draw({ pattern: 'solid', label: '5', font: 'bold 12px system-ui, sans-serif' }, r);
    expect(grey(ctx, X - 6, headY)).withContext('weißes Feld').toBeGreaterThan(200);
    expect(grey(ctx, X - 10, headY)).withContext('Muster').toBeLessThan(40);
  });
});
