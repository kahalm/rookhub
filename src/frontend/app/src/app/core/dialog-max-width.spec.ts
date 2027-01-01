/**
 * DESIGN 5.6: Dialoge lassen mindestens 3 % Rand je Seite (`maxWidth: '94vw'`). Die Aufrufe standen zuletzt an rund 45
 * Stellen mit 95vw oder 96vw. Randlose Fenster (`100vw`) sind eine eigene, bewusste Form.
 */
export {};   // Modul: „Served“ gibt es auch in anderen Wächter-Specs

type Served = { __karma__?: { files?: Record<string, unknown> } };

const TOO_WIDE = /\bmaxWidth:\s*['"`][^'"`]*\b9[5-9](?:\.\d+)?vw/g;
/** Feste Breite ohne vw (`'30rem'`, `'480px'`, `480`): am Handy keine Grenze, der Dialog klebt am Rand. */
const NO_MARGIN = /\bmaxWidth:\s*(?:(['"`])(?:(?!\1|vw).)*\d(?:rem|em|px)(?:(?!\1|vw).)*\1|\d+(?![\w.]))/g;
const findings = (src: string): string[] => [...src.match(TOO_WIDE) ?? [], ...src.match(NO_MARGIN) ?? []];

describe('Dialogbreite (DESIGN 5.6)', () => {
  it('erkennt zu breite Dialoge und lässt 94vw und randlose durch', () => {
    expect("{ maxWidth: '96vw' } { maxWidth: 'min(95vw, 600px)' }".match(TOO_WIDE)?.length).toBe(2);
    expect("{ maxWidth: '94vw' } { maxWidth: '100vw' }".match(TOO_WIDE)).toBeNull();
  });

  it('erkennt feste Breiten ohne vw und lässt min(…, 94vw) durch', () => {
    expect("{ maxWidth: '30rem' } { maxWidth: \"480px\" } { width: '1px', maxWidth: 480 }".match(NO_MARGIN)?.length).toBe(3);
    expect("{ maxWidth: 'min(30rem, 94vw)' } { maxWidth: '94vw', width: '440px' } { maxWidth: '100%' } { maxWidth: '94vw' }; x = '30rem'".match(NO_MARGIN)).toBeNull();
  });

  it('kein Dialog öffnet mit mehr als 94vw oder fester Breite ohne vw', async () => {
    const urls = Object.keys((globalThis as Served).__karma__?.files ?? {})
      .filter(u => /^\/base\/src[\w-]*\/.+\.ts$/.test(u) && !u.endsWith('.spec.ts'));
    expect(urls.length).withContext('karma liefert keine Quelltexte aus').toBeGreaterThan(100);
    const hits = (await Promise.all(urls.map(async u =>
      findings(await (await fetch(u)).text()).map(m => `${u}: ${m}`)))).flat();
    expect(hits).toEqual([]);
  });
});
