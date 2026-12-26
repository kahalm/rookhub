/**
 * d14-l-gerade-anfuehrungszeichen: „…“ endet in sichtbaren Texten typografisch, nie mit dem geraden Zeichen. Quelltexte
 * über karma.conf.js (files, included: false), Kommentare ausgenommen — wie app/i18n-usage.spec.ts.
 */
describe('LeagueHub: typografische Anführungszeichen', () => {
  const blank = (m: string) => m.replace(/[^\n]/g, ' ');
  const visible = (src: string) => src.replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g, blank).replace(/(^|\s)\/\/[^\n]*/g, blank);
  const straight = (src: string) => visible(src).match(/„[^“"]*"/g) ?? [];

  it('erkennt das gerade Schlusszeichen, nicht aber das in Kommentaren', () => {
    expect(straight('a „B" c')).toEqual(['„B"']);
    expect(straight('/* „B" */ x „C“ // „D"')).toEqual([]);
  });

  it('kein „…" mit geradem Schlusszeichen im Quelltext', async () => {
    const served = (globalThis as { __karma__?: { files?: Record<string, unknown> } }).__karma__?.files ?? {};
    const urls = Object.keys(served).filter(u => /^\/base\/src-leaguehub\/.+\.(ts|html)$/.test(u) && !u.endsWith('.spec.ts'));
    expect(urls.length).withContext('Quelltexte nicht ausgeliefert — files in karma.conf.js?').toBeGreaterThan(50);
    const bad: string[] = [];
    for (const u of urls) for (const hit of straight(await (await fetch(u)).text())) bad.push(`${u}: ${hit}`);
    expect(bad).toEqual([]);
  }, 30_000);
});
