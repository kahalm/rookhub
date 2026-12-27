/**
 * Design-Check d14: ein Begriff je Sache — bleiben die Texte so, fällt der Befund nicht zurück (DESIGN 6 und 5.6).
 */
export {};   // eigenes Modul: „load“ gibt es auch in i18n-design-d12.spec

async function load(lang: string): Promise<Record<string, string>> {
  const res = await fetch(`/i18n/${lang}.json`);
  if (!res.ok) throw new Error(`i18n/${lang}.json nicht gefunden`);
  const out: Record<string, string> = {};
  const walk = (node: unknown, path: string): void => {
    if (typeof node === 'string') out[path] = node;
    else for (const [k, v] of Object.entries(node as object)) walk(v, path ? `${path}.${k}` : k);
  };
  walk(await res.json(), '');
  return out;
}
const keysWith = (texts: Record<string, string>, re: RegExp, prefix = '') =>
  Object.entries(texts).filter(([k, v]) => k.startsWith(prefix) && re.test(v)).map(([k]) => k);

describe('i18n Design-Check d14', () => {
  it('Deutsch: „Angemeldet bleiben“ wie Titel und Knopf „Anmelden“', async () => {
    const de = await load('de');
    expect(de['auth.login.rememberMe']).toBe('Angemeldet bleiben');
    expect(keysWith(de, /Eingeloggt bleiben|ausgeloggt/)).toEqual([]);
  });

  it('Deutsch: die Browser-Erweiterung heißt „RepCheck“, nie „Extension“', async () => {
    const de = await load('de');
    expect(keysWith(de, /Extension/i)).toEqual([]);
    for (const lang of ['en', 'de', 'hr', 'hu']) {
      expect((await load(lang))['profile.tokens.subtitle']).withContext(lang).toContain('RepCheck');
    }
    for (const k of ['repertoire.list.sectionOtherHint', 'playerCard.lines.noRepertoire', 'deviations.noRepertoire']) {
      expect(de[k]).withContext(k).toContain(`„${de['repertoire.dialog.useForExtension']}“`);
    }
  });

  it('Deutsch: Statistik sagt „Wertung“, nicht „Rating“', async () => {
    expect(keysWith(await load('de'), /Rating/, 'stats.')).toEqual([]);
  });

  it('Deutsch: PWA-Karte spricht dich an', async () => {
    expect((await load('de'))['install.pwa.desc']).toMatch(/^Installiere /);
  });

  it('Deutsch: „(optional)“ steht in keiner Feldbeschriftung (Knopf „PGN anhängen“ ausgenommen)', async () => {
    expect(keysWith(await load('de'), /\(optional\)$/)).toEqual(['courses.create.attachPgn']);
  });

  it('Deutsch: Kurse sagen „Der Reihe nach“, nirgends „sequenziell“', async () => {
    const de = await load('de');
    expect(de['courses.sequential']).toBe('Der Reihe nach');
    expect(keysWith(de, /sequenziell/i)).toEqual([]);
  });

  it('RepCheck-Abschied: kein „(freiwillig)“ in der Beschriftung, Jahresrückblick: Hinweis passt für ein und mehrere Konten', async () => {
    for (const lang of ['de', 'en', 'hr', 'hu']) {
      const t = await load(lang);
      expect(t['repcheckBye.textLabel']).withContext(lang).not.toContain('(');
      expect(t['yearReview.external.missing']).withContext(lang).toContain('{{sources}}');
    }
    expect((await load('de'))['yearReview.external.missing']).not.toMatch(/Trage es/);
  });

  it('die Systemgruppe erscheint nie mit ihrem internen Namen', async () => {
    for (const lang of ['de', 'hr', 'hu']) expect(keysWith(await load(lang), /Everyone/)).withContext(lang).toEqual([]);
  });
});
