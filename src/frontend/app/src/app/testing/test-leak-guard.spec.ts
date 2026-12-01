import { TestBed } from '@angular/core/testing';

/**
 * Wache gegen Zustand, den ein Spec im Dokument liegen lässt (Fund 01.12.2026): nach jedem Spec — Fixture abgebaut,
 * offene Mikrotasks (Schließen eines MatDialog) abgearbeitet — darf an <html> weder die Scroll-Sperre des CDK noch die
 * `dark-theme`-Klasse hängen, und die Seite steht waagrecht nicht verschoben. Solche Reste machten Layout-, Kontrast-
 * und Treffertest-Specs reihenfolgeabhängig. Ein Fund lässt den Spec rot werden, DER das Leck verursacht.
 *
 * Läuft als globales afterEach (oberste Ebene einer Spec-Datei); `resetTestingModule` baut das Fixture hier selbst ab,
 * damit die Reihenfolge gegenüber Angulars eigenem Abbau-Hook egal ist (der zweite Aufruf tut nichts mehr).
 */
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
