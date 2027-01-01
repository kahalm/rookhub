import { TestBed } from '@angular/core/testing';

/**
 * Wache gegen Zustand, den ein Spec im Dokument liegen lässt (Fund 01.12.2026): nach jedem Spec — Fixture abgebaut,
 * offene Mikrotasks (Schließen eines MatDialog) abgearbeitet — darf an <html> weder die Scroll-Sperre des CDK noch die
 * `dark-theme`-Klasse hängen, und die Seite steht waagrecht nicht verschoben. Solche Reste machten Layout-, Kontrast-
 * und Treffertest-Specs reihenfolgeabhängig. Ein Fund lässt den Spec rot werden, DER das Leck verursacht.
 *
 * Läuft als globales afterEach (oberste Ebene einer Spec-Datei); `resetTestingModule` baut das Fixture hier selbst ab,
 * damit die Reihenfolge gegenüber Angulars eigenem Abbau-Hook egal ist (der zweite Aufruf tut nichts mehr).
 *
 * Der Browser-Speicher wird dagegen nicht geprüft, sondern vor jedem Spec geleert: rund 30 Schlüssel blieben liegen
 * (gemessen 27.12.2026), die meisten schreibt die Komponente nebenbei. Ein gemerktes „Engine aus“ aus dem Analyseraum
 * ließ so je nach Reihenfolge fünf Specs der Bewertungsleiste scheitern. Das globale beforeEach läuft vor denen der Specs.
 *
 * Ebenso die Sprache an <html>: `LocaleService.use` setzt `lang`, und `formatPct` liest sie, wenn der TranslateService
 * des Specs keine Sprache hat. Ein liegengebliebenes `de` machte so aus „40%“ je nach Reihenfolge „40 %“ (01.01.2027).
 */
const HTML_LANG = document.documentElement.getAttribute('lang');

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  if (HTML_LANG === null) document.documentElement.removeAttribute('lang');
  else document.documentElement.setAttribute('lang', HTML_LANG);
});

afterEach(async () => {
  TestBed.resetTestingModule();
  await Promise.resolve();
  await Promise.resolve();
  const html = document.documentElement;
  const found: string[] = [];
  if (html.classList.contains('cdk-global-scrollblock')) found.push('Scroll-Sperre (cdk-global-scrollblock) an <html> — offenes MatDialog/Overlay nicht geschlossen?');
  if (html.classList.contains('dark-theme')) found.push('Klasse dark-theme an <html> — ThemeService frei erzeugt oder Klasse von Hand gesetzt, ohne Aufräumen?');
  if (window.scrollX !== 0) found.push(`Seite waagrecht um ${window.scrollX} px verschoben`);
  // Aufräumen, damit EIN Leck nicht alle folgenden Specs mitreißt.
  html.classList.remove('cdk-global-scrollblock', 'dark-theme');
  if (window.scrollX !== 0 || window.scrollY !== 0) window.scrollTo(0, 0);
  expect(found).withContext('Spec lässt Zustand im Dokument liegen (testing/test-leak-guard.spec.ts)').toEqual([]);
});

describe('Leck-Wache: Browser-Speicher', () => {
  // Zwei gleiche Specs: in jeder Reihenfolge läuft einer nach dem anderen und fände dessen Rest.
  for (const n of [1, 2]) {
    it(`beginnt leer, auch wenn der Spec davor etwas liegen lässt (${n})`, () => {
      expect([localStorage.length, sessionStorage.length]).toEqual([0, 0]);
      localStorage.setItem('leak-guard-spec', '1');
      sessionStorage.setItem('leak-guard-spec', '1');
    });
  }
});

describe('Leck-Wache: Sprache an <html>', () => {
  // Wie oben: einer der beiden läuft nach dem anderen und fände dessen „hr“.
  for (const n of [1, 2]) {
    it(`beginnt mit der Ausgangssprache, auch wenn der Spec davor eine andere liegen lässt (${n})`, () => {
      expect(document.documentElement.getAttribute('lang')).toBe(HTML_LANG);
      expect(document.documentElement.lang === 'hr').toBeFalse();
      document.documentElement.lang = 'hr';
    });
  }
});
