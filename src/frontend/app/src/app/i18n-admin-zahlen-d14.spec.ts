/** Texte der Design-Runde d14 (Admin, Zahlen): kein Fachjargon, Tausender ohne loses Leerzeichen. */
import { LANDING } from './features/landing/landing-content';
import { FEATURE_PAGES } from './features/landing/feature-pages';

const load = async (lang: string) => (await fetch(`/i18n/${lang}.json`)).json();

describe('Texte d14 (Admin, Zahlen)', () => {
  it('„Kurse holen“ spricht nirgends vom Herunterladen', async () => {
    const de = await load('de');
    expect(JSON.stringify(de.admin.courseDl)).not.toMatch(/herunterladen|download/i);
    const en = await load('en');
    expect(`${en.admin.tabs.courseDl} ${JSON.stringify(en.admin.courseDl)}`).not.toMatch(/download/i);
  });

  it('Admin Puzzles: „Themen-Filter“ statt Tabellenname', async () => {
    for (const lang of ['de', 'en']) {
      expect(JSON.stringify(Object.values((await load(lang)).admin.puzzles))).withContext(lang)
        .not.toMatch(/\btags?\b|\btable\b|tabelle|backfill/i);
    }
  });

  it('Sekunden: Zahl und „s“ nie zusammengeschrieben (DESIGN 5.13)', async () => {
    for (const lang of ['en', 'de', 'hr', 'hu']) {
      expect(JSON.stringify(await load(lang))).withContext(lang).not.toMatch(/(?:\d|\}\})s\b/);
    }
  });

  it('Tausender: deutsch/kroatisch mit Punkt, ungarisch nie mit normalem Leerzeichen', async () => {
    const loose = /\d \d{3}(?!\d)/;
    expect(JSON.stringify(LANDING.de)).not.toMatch(loose);
    expect(JSON.stringify(FEATURE_PAGES.de)).not.toMatch(loose);
    for (const lang of ['de', 'hr', 'hu']) expect(JSON.stringify(await load(lang))).withContext(lang).not.toMatch(loose);
  });
});
