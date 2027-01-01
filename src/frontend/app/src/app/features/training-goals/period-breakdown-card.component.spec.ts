import { registerFormatLocaleData } from '../../core/locale-data';
import { BreakdownPeriod } from './breakdown.util';
import { PeriodBreakdownCardComponent } from './period-breakdown-card.component';

function make() {
  const translate = {
    instant: (k: string) => k,
    currentLang: () => 'en',
    getFallbackLang: () => 'en',
  } as any;
  return new PeriodBreakdownCardComponent(translate);
}

/** Minimaler TrackerDay mit Zeit in einer Quelle + einem Thema. */
function day(date: string): any {
  return {
    date,
    status: 'full',
    bySource: { randomPuzzleSeconds: 600, courseBookSeconds: 0, chessableSeconds: 0, woodpeckerSeconds: 0, blitzSeconds: 0, rapidSeconds: 0, classicalSeconds: 0, lessonSeconds: 0, rctSeconds: 0 },
    byTheme: { openingSeconds: 600, middlegameSeconds: 0, endgameSeconds: 0, tacticsSeconds: 0, otherSeconds: 0 },
  };
}

describe('PeriodBreakdownCardComponent', () => {
  it('defaults to the "all" period', () => {
    const c = make();
    expect(c.period).toBe('all');
    expect(c.periodLabel).toBe('');
  });

  it('ngOnChanges computes the breakdown rows over the whole series', () => {
    const c = make();
    c.series = [day('2000-01-01'), day('2000-01-02')];
    c.ngOnChanges();
    expect(c.periodSourceRows.length).toBe(1);
    expect(c.periodSourceRows[0].label).toBe('randomPuzzle');
    expect(c.periodSourceRows[0].seconds).toBe(1200);
    expect(c.periodThemeRows[0].label).toBe('opening');
    // 'all' has no paging.
    expect(c.canPrev).toBeFalse();
    expect(c.canNext).toBeFalse();
    // d12: „Gesamt“ nennt den tatsächlichen Zeitraum ab dem ersten Tag, nicht das Wort des Umschalters.
    expect(c.periodLabel).not.toBe('trainingGoals.period.all');
    expect(c.periodLabel).toContain('Jan 1, 2000');
    expect(c.periodLabel).toContain('–');
  });

  it('setPeriod switches the period and recomputes (day → prev enabled, past history)', () => {
    const c = make();
    c.series = [day('2000-01-01')];
    c.setPeriod('day');
    expect(c.period).toBe('day');
    // Anchor reset to today → the old day is empty, but paging back is possible.
    expect(c.canPrev).toBeTrue();
  });

  it('navPeriod moves the anchor and stays consistent', () => {
    const c = make();
    c.series = [day('2000-01-01')];
    c.setPeriod('day');
    const before = c.anchor;
    c.navPeriod(-1);
    expect(c.anchor).not.toBe(before);
  });

  it('d12: Zeitraum „Gesamt“ ohne Daten → kein .pb-label', async () => {
    const { TestBed } = await import('@angular/core/testing');
    const { provideTranslateService } = await import('@ngx-translate/core');
    const { provideNoopAnimations } = await import('@angular/platform-browser/animations');
    TestBed.configureTestingModule({ imports: [PeriodBreakdownCardComponent], providers: [provideTranslateService({ fallbackLang: 'en' }), provideNoopAnimations()] });
    const fixture = TestBed.createComponent(PeriodBreakdownCardComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.pb-label')).toBeNull();
    fixture.componentInstance.series = [day('2000-01-01')];
    fixture.componentInstance.ngOnChanges();
    fixture.detectChanges();
    expect(el.querySelector('.pb-nav.pb-all .pb-label')?.textContent).toContain('2000');
  });
});

describe('PeriodBreakdownCardComponent Datum wie in der Tabelle darunter (DESIGN 5.13)', () => {
  const label = (lang: string, period: BreakdownPeriod) => {
    registerFormatLocaleData();
    const c = new PeriodBreakdownCardComponent({ currentLang: () => lang, getFallbackLang: () => 'en' } as any);
    spyOnProperty(c, 'todayDate').and.returnValue('2026-12-14');
    c.series = [day('2026-12-01'), day('2026-12-14')];
    c.setPeriod(period);
    return c.periodLabel;
  };

  it('deutsch: Gesamt und Woche als TT.MM.JJJJ, Tag mit Wochentag, Monat ausgeschrieben', () => {
    expect(label('de', 'all')).toBe('01.12.2026 – 14.12.2026');
    expect(label('de', 'week')).toBe('14.12.2026 – 20.12.2026');
    expect(label('de', 'day')).toBe('Mo., 14.12.2026');
    expect(label('de', 'month')).toBe('Dezember 2026');
  });

  it('englisch und Sprachen ohne Locale-Daten: englisches mediumDate statt Fehler', () => {
    expect(label('en', 'all')).toBe('Dec 1, 2026 – Dec 14, 2026');
    expect(label('fr', 'all')).toBe('Dec 1, 2026 – Dec 14, 2026');
  });
});
