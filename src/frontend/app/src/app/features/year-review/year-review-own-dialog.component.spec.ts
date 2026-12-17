import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { registerFormatLocaleData } from '../../core/locale-data';
import { YearReviewOwnDialogComponent } from './year-review-own-dialog.component';
import { YearReviewService } from './year-review.service';
import { sampleOwn } from './year-review.testing';

/** Beschriftungen mit den ECHTEN Texten in der Breite eines 320-px-Handys (94vw), eines 390-px-Handys und am Desktop. */
describe('YearReviewOwnDialogComponent: Beschriftungen passen', () => {
  const wins = [{ id: 1, opponent: 'Hohenstein-Wernigerode, Bartholomäus von', opponentTitle: 'GM', opponentRating: 2612, date: '2026-05-23', event: null }];

  beforeAll(() => registerFormatLocaleData());

  async function open(lang: string, width: number, bestWinGameId: number | null = null) {
    const path = `/i18n/${lang}.json`;
    const texts = await fetch(path).then(r => r.ok ? r : fetch('/base' + path)).then(r => r.json());
    TestBed.configureTestingModule({
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: YearReviewService, useValue: { wins: () => of(wins) } }],
    });
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation(lang, texts);
    translate.use(lang);
    const own = sampleOwn();
    const ref = TestBed.inject(MatDialog).open(YearReviewOwnDialogComponent, {
      data: { ...own, settings: { ...own.settings, bestWinGameId } }, width: `${width}px`, autoFocus: 'dialog' });
    ref.componentRef!.changeDetectorRef.detectChanges();
    await document.fonts.ready;
    await new Promise(r => setTimeout(r));
    ref.componentRef!.changeDetectorRef.detectChanges();
    return document.querySelector<HTMLElement>('app-year-review-own-dialog')!;
  }

  afterEach(async () => {
    TestBed.inject(MatDialog).closeAll();
    await new Promise(r => setTimeout(r));
  });

  for (const lang of ['en', 'de', 'hr', 'hu']) {
    for (const width of [301, 366, 640]) {
      it(`${lang}, ${width} px: keine Feldbeschriftung abgeschnitten, kein Hinweis auf dem nächsten Feld`, async () => {
        const el = await open(lang, width);
        const labels = [...el.querySelectorAll<HTMLElement>('label.mdc-floating-label')];
        expect(labels.length).toBe(7);
        for (const label of labels) expect(label.scrollWidth).withContext(label.textContent!).toBeLessThanOrEqual(label.clientWidth);

        const content = el.querySelector('mat-dialog-content')!;
        expect(content.scrollWidth).toBeLessThanOrEqual(content.clientWidth);

        const hints = [...el.querySelectorAll('mat-hint')];
        expect(hints.length).toBe(3);
        for (const hint of hints) {
          const h = hint.getBoundingClientRect();
          for (const next of el.querySelectorAll('.mat-mdc-text-field-wrapper, h3')) {
            const n = next.getBoundingClientRect();
            if (n.bottom <= h.top || n.right <= h.left || n.left >= h.right) continue;
            expect(n.top - h.bottom).withContext(hint.textContent!).toBeGreaterThanOrEqual(12);
          }
        }
      });
    }
  }

  it('die gewählte Partie steht ganz da, auch mit langem Namen am Handy', async () => {
    const el = await open('de', 301, 1);
    const chosen = el.querySelector<HTMLElement>('.chosen')!;
    expect(chosen.textContent).toContain('2612');
    const box = chosen.closest('.mat-mdc-select-value')!.getBoundingClientRect(), text = chosen.getBoundingClientRect();
    expect(chosen.scrollWidth).toBeLessThanOrEqual(chosen.clientWidth);
    expect(text.right).toBeLessThanOrEqual(box.right + 1);
    expect(text.height).withContext('umgebrochen').toBeGreaterThan(30);
    expect(text.bottom).toBeLessThanOrEqual(box.bottom + 1);
  });
});
