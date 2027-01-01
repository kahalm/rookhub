import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { firstValueFrom } from 'rxjs';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { MaximsComponent } from './maxims.component';
import { effectiveBackground, resolveColor, setDarkTheme } from '../../testing/contrast';
import { ChessMaxim } from '../../shared/maxims/chess-maxims.service';

const LIST: ChessMaxim[] = [
  { id: 'springer-am-rand', text: 'Springer am Rand bringt Kummer und Schand.', category: 'Figuren', when: 'Springer auf a/h ohne Grund.',
    sources: [{ ebookId: 1314, author: 'Jeremy Silman', title: 'Schach mit neuem Schwung', location: 'PDF-S. 12', page: 12, accessible: true }] },
  { id: 'ungedeckte-figuren', text: 'Ungedeckte Figuren fallen.', category: 'Taktik', when: 'Eine Figur steht ungedeckt.',
    sources: [{ ebookId: 769, author: 'John Nunn', title: 'Secrets of Practical Chess', location: 'PDF-S. 40', page: 40, quote: 'Loose pieces drop off', accessible: false }] },
];

describe('MaximsComponent (0.917.0)', () => {
  it('listet je Kategorie aufklappbar, verlinkt nur zugängliche Bücher', () => {
    TestBed.configureTestingModule({
      imports: [MaximsComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' })],
    });
    const f = TestBed.createComponent(MaximsComponent);
    f.detectChanges();
    TestBed.inject(HttpTestingController).expectOne('/api/maxims').flush(LIST);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(Array.from(el.querySelectorAll('h2')).map(h => h.textContent)).toEqual(['Figuren', 'Taktik']);
    expect(el.querySelectorAll('mat-expansion-panel').length).toBe(2);
    const links = Array.from(el.querySelectorAll('.sources a')) as HTMLAnchorElement[];
    expect(links.map(a => a.getAttribute('href'))).toEqual(['/ebooks/1314?page=12&fmt=pdf']);
    expect(el.textContent).toContain('Secrets of Practical Chess');
    expect(el.textContent).toContain('maxims.noAccess');
  });

  it('zeigt Satz, Kategorie und „wann“ in der Oberflächensprache, Zitate bleiben im Original', async () => {
    TestBed.configureTestingModule({
      imports: [MaximsComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' })],
    });
    const f = TestBed.createComponent(MaximsComponent);
    f.detectChanges();
    TestBed.inject(HttpTestingController).expectOne('/api/maxims').flush(LIST.map(m => ({
      ...m, textEn: 'EN ' + m.id, categoryEn: 'Cat ' + m.category, whenEn: 'When ' + m.id,
    })));
    const translate = TestBed.inject(TranslateService);
    const el = f.nativeElement as HTMLElement;
    const heads = () => Array.from(el.querySelectorAll('h2')).map(h => h.textContent);

    await firstValueFrom(translate.use('de'));
    f.detectChanges();
    expect(heads()).toEqual(['Figuren', 'Taktik']);
    expect(el.textContent).toContain('Springer am Rand bringt Kummer und Schand.');

    await firstValueFrom(translate.use('hr'));
    f.detectChanges();
    expect(heads()).toEqual(['Cat Figuren', 'Cat Taktik']);
    expect(el.textContent).toContain('EN springer-am-rand');
    expect(el.textContent).not.toContain('Springer am Rand bringt');
    expect(el.textContent).toContain('Loose pieces drop off');
  });

  it('Titel frei auf der Seite, die Einleitung im Symbol am Titel', () => {
    TestBed.configureTestingModule({
      imports: [MaximsComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' })],
    });
    const f = TestBed.createComponent(MaximsComponent);
    f.detectChanges();
    TestBed.inject(HttpTestingController).expectOne('/api/maxims').flush(LIST);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('mat-card')).toBeNull();
    expect(el.querySelector('.header > h1 app-help-hint button')!.getAttribute('aria-label')).toContain('maxims.intro');
    expect(el.querySelector('.intro')).toBeNull();
  });

  it('dunkel: die Tafeln heben sich vom Seitengrund ab, zwischen zwei Tafeln steht eine Linie', () => {
    const was = setDarkTheme(true);
    try {
      TestBed.configureTestingModule({
        imports: [MaximsComponent],
        providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
          provideTranslateService({ fallbackLang: 'en' })],
      });
      const f = TestBed.createComponent(MaximsComponent);
      f.detectChanges();
      TestBed.inject(HttpTestingController).expectOne('/api/maxims').flush([LIST[0], { ...LIST[1], category: LIST[0].category }]);
      f.detectChanges();
      const panels = (f.nativeElement as HTMLElement).querySelectorAll('mat-accordion > mat-expansion-panel');
      expect(panels.length).toBe(2);
      expect(effectiveBackground(panels[0])).not.toEqual(resolveColor('var(--mat-sys-surface)'));
      expect(getComputedStyle(panels[0]).borderTopWidth).toBe('0px');
      expect(getComputedStyle(panels[1]).borderTopWidth).toBe('1px');
    } finally { setDarkTheme(was); }
  });

  // UI-Sweep 2026-11-10 (d10-rk-merksaetze-zeile-feste-hoehe)
  it('bei 390 px wächst die Kopfzeile mit einem dreizeiligen Satz, nichts wird angeschnitten', () => {
    TestBed.configureTestingModule({
      imports: [MaximsComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' })],
    });
    const f = TestBed.createComponent(MaximsComponent);
    const host = f.nativeElement as HTMLElement;
    host.style.display = 'block';
    host.style.width = '390px';
    f.detectChanges();
    const long = 'Ein langer Testsatz, der am Handy sicher über drei Zeilen läuft, weil er so viele Wörter hat, '
      + 'dass er nicht in eine oder zwei Zeilen passt.';
    TestBed.inject(HttpTestingController).expectOne('/api/maxims').flush([{ ...LIST[0], text: long }]);
    f.detectChanges();
    const header = host.querySelector('mat-expansion-panel-header') as HTMLElement;
    const text = host.querySelector('.text') as HTMLElement;
    expect(text.getBoundingClientRect().height).toBeGreaterThan(40);   // wirklich mehrzeilig
    expect(header.getBoundingClientRect().height).toBeGreaterThanOrEqual(text.scrollHeight + 20);
    expect(header.getBoundingClientRect().height).toBeGreaterThanOrEqual(48);
  });

  it('Ladefehler zeigt app-load-error mit Wiederholen statt „0 Merksätze“ (F3-003)', () => {
    TestBed.configureTestingModule({
      imports: [MaximsComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' })],
    });
    const f = TestBed.createComponent(MaximsComponent);
    f.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('/api/maxims').flush('x', { status: 502, statusText: 'Bad Gateway' });
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('app-load-error')).not.toBeNull();
    expect(el.textContent).not.toContain('maxims.count');
    (el.querySelector('app-load-error button') as HTMLButtonElement).click();
    http.expectOne('/api/maxims').flush(LIST);
    f.detectChanges();
    expect(el.querySelector('app-load-error')).toBeNull();
    expect(el.querySelectorAll('mat-expansion-panel').length).toBe(2);
  });
});
