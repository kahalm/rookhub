import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { useRealTranslations } from '../../testing/real-translations';
import { StaleBadgeComponent } from './stale-badge.component';

/** Die EINE Markierung „braucht einen neuen Import" an Repertoire- und Kurs-Karten (DESIGN 8, 30.11.2026). */
describe('StaleBadgeComponent', () => {
  beforeEach(() => TestBed.configureTestingModule({
    imports: [StaleBadgeComponent],
    providers: [provideTranslateService({ fallbackLang: 'en' }), provideNoopAnimations()],
  }));

  for (const section of ['courses', 'repertoires'] as const) {
    it(`zeigt für ${section} das (!) mit dem Erklärtext der Übersicht als Name`, () => {
      const fixture = TestBed.createComponent(StaleBadgeComponent);
      fixture.componentInstance.section = section;
      fixture.detectChanges();
      const btn = (fixture.nativeElement as HTMLElement).querySelector('button.stale-badge')!;
      expect(btn.textContent?.trim()).toBe('error_outline');
      expect(btn.getAttribute('aria-label')).toBe(`reprocess.itemNeedsReimport.${section}`);
    });
  }

  it('Kurs aus einer PGN-Datei: verweist aufs erneute Hochladen statt auf RepCheck', () => {
    const fixture = TestBed.createComponent(StaleBadgeComponent);
    fixture.componentInstance.section = 'courses';
    fixture.componentRef.setInput('pgn', true);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('button')!.getAttribute('aria-label'))
      .toBe('reprocess.itemNeedsReimport.coursesPgn');
  });

  it('fremder Kurs: rät weder zum Hochladen noch zu RepCheck, gleich welcher Herkunft', async () => {
    for (const pgn of [false, true]) {
      const fixture = TestBed.createComponent(StaleBadgeComponent);
      fixture.componentInstance.section = 'courses';
      fixture.componentRef.setInput('pgn', pgn);
      fixture.componentRef.setInput('foreign', true);
      fixture.detectChanges();
      expect((fixture.nativeElement as HTMLElement).querySelector('button')!.getAttribute('aria-label')).toBe('reprocess.itemNeedsReimport.coursesForeign');
    }
    for (const lang of ['de', 'en', 'hr', 'hu']) {
      const t = await useRealTranslations(lang);
      expect(t.instant('reprocess.itemNeedsReimport.coursesForeign')).withContext(lang).not.toMatch(/RepCheck|PGN|hochladen|upload/i);
    }
  });

  it('ein Tipp schaltet den Tooltip um (am Handy gibt es kein Hovern) und läuft nicht zur Karte durch', () => {
    const fixture = TestBed.createComponent(StaleBadgeComponent);
    fixture.componentInstance.section = 'courses';
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const outer = jasmine.createSpy('outer');
    host.addEventListener('click', outer);
    (host.querySelector('button') as HTMLButtonElement).click();
    expect(outer).not.toHaveBeenCalled();
  });
});
