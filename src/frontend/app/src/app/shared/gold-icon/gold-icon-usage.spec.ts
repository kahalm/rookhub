/**
 * Leerzustände tragen das goldene Symbol (docs/DESIGN.md 3.5). Material bleibt nur für Fehler- und Sperrzustände.
 * Durchsucht die ausgelieferten Quelltexte von RookHub nach `.empty-state`, dessen erstes Kind ein `mat-icon` ist.
 */
describe('Goldene Symbole in Leerzuständen', () => {
  const STATUS = ['link_off', 'lock', 'cloud_off', '{{ icon() }}'];
  const FIRST_ICON = /class="[^"]*\bempty-state\b[^"]*"[^>]*>\s*(?:<mat-card-content[^>]*>\s*)?<mat-icon[^>]*>([^<]*)<\/mat-icon>/g;

  it('kein Leerzustand beginnt mit einem Material-Symbol (außer Fehler/Sperre)', async () => {
    const files = Object.keys((window as unknown as { __karma__: { files: Record<string, string> } }).__karma__.files)
      .filter(f => f.includes('/src/app/') && /\.(html|component\.ts)$/.test(f));
    expect(files.length).toBeGreaterThan(200);
    const found: string[] = [];
    await Promise.all(files.map(async f => {
      const text = await (await fetch(f)).text();
      for (const m of text.matchAll(FIRST_ICON)) if (!STATUS.includes(m[1].trim())) found.push(`${f.split('/src/app/')[1]}: ${m[1]}`);
    }));
    expect(found).toEqual([]);
  }, 30_000);
});
