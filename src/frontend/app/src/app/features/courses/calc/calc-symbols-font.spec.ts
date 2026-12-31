import { CALC_EVALS } from './calc-tree.util';

/** Bewertungszeichen, die Roboto nicht enthält, kommen aus der mitgelieferten Schrift „RookHub Symbols“ statt vom Gerät. */
describe('Schrift „RookHub Symbols“', () => {
  let link: HTMLLinkElement;
  beforeAll(async () => {
    const base = (await fetch('/fonts/fonts.css')).ok ? '/fonts/' : '/base/fonts/';
    link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = base + 'fonts.css';
    await new Promise((ok, fail) => { link.onload = ok; link.onerror = fail; document.head.appendChild(link); });
  });
  afterAll(() => link.remove());

  const pixels = (char: string) => {
    const c = document.createElement('canvas');
    c.width = c.height = 60;
    const g = c.getContext('2d')!;
    g.font = "40px Roboto, 'RookHub Symbols', monospace";
    g.fillText(char, 5, 45);
    return c.toDataURL();
  };

  for (const s of CALC_EVALS) {
    it(`„${s}“ ist mitgeliefert und kein Ersatzkästchen`, async () => {
      const faces = (await Promise.all(Array.from(s).map(ch => document.fonts.load("40px 'RookHub Symbols'", ch)))).flat();
      const roboto = (await Promise.all(Array.from(s).map(ch => document.fonts.load('40px Roboto', ch)))).flat();
      expect([...faces, ...roboto].length).toBeGreaterThan(0);
      if (!'=±∞+−−+'.includes(s)) expect(faces.length).withContext('eigene Schrift').toBe(1);
      expect(pixels(s)).not.toBe(pixels(String.fromCodePoint(0x0378)));   // nie vergebenes Zeichen
      expect(pixels(s)).not.toBe(pixels(' '));
    });
  }
});
