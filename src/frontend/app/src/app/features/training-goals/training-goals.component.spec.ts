import { LOCALE_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { setEinkActive } from '../../core/eink';
import { registerFormatLocaleData } from '../../core/locale-data';
import { mountWithComponentStyles, setDarkTheme, textContrast } from '../../testing/contrast';
import { TrainingGoalsComponent } from './training-goals.component';
import { PeriodBreakdownCardComponent } from './period-breakdown-card.component';

describe('TrainingGoalsComponent', () => {
  it('creates (template AOT-compiles + DI resolves)', async () => {
    await TestBed.configureTestingModule({
      imports: [TrainingGoalsComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(TrainingGoalsComponent);
    expect(fixture.componentInstance).toBeTruthy();
  });

  // W5 F5-017: scheitert das Laden, stand dort „kein Ziel" und leere Auswertungen, als gaebe es nichts.
  it('Ladefehler → Fehlerhinweis statt der Reiter', async () => {
    await TestBed.configureTestingModule({
      imports: [TrainingGoalsComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(TrainingGoalsComponent);
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    // forkJoin bricht die uebrigen Anfragen ab, sobald die erste scheitert.
    for (const r of http.match(() => true)) if (!r.cancelled) r.flush('x', { status: 500, statusText: 'err' });
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(fixture.componentInstance.loadError).toBeTrue();
    expect(el.querySelector('app-load-error')).not.toBeNull();
    expect(el.querySelector('mat-tab-group')).toBeNull();
  });
});

/**
 * Reiter-Zustand: ?tab= wird beim Öffnen übernommen und beim Wechsel zurückgeschrieben
 * (Deep-Link + Reload-fest, ohne History-Eintrag je Klick).
 */
describe('TrainingGoalsComponent Reiter', () => {
  function make(tab: string | null) {
    const route: any = { snapshot: { queryParamMap: { get: (k: string) => (k === 'tab' ? tab : null) } } };
    const router: any = { navigate: jasmine.createSpy('navigate') };
    const service: any = {};
    const comp = new TrainingGoalsComponent(service, {} as any, { instant: (k: string) => k } as any, route, router);
    return { comp, router };
  }

  it('übernimmt den Reiter aus ?tab= (unbekannt/fehlend → erster)', () => {
    const a = make('log');
    (a.comp as any).initTabFromUrl();
    expect(a.comp.tabIndex).toBe(2);

    const b = make('chessable');
    (b.comp as any).initTabFromUrl();
    expect(b.comp.tabIndex).toBe(3);

    const c = make('gibtsnicht');
    (c.comp as any).initTabFromUrl();
    expect(c.comp.tabIndex).toBe(0);

    const d = make(null);
    (d.comp as any).initTabFromUrl();
    expect(d.comp.tabIndex).toBe(0);
  });

  it('schreibt den Reiterwechsel in die URL; der erste Reiter räumt ?tab= wieder ab', () => {
    const { comp, router } = make(null);
    comp.onTabChange(1);
    expect(comp.tabIndex).toBe(1);
    expect(router.navigate.calls.mostRecent().args[1].queryParams).toEqual({ tab: 'history' });
    expect(router.navigate.calls.mostRecent().args[1].replaceUrl).toBeTrue();

    comp.onTabChange(0);
    expect(router.navigate.calls.mostRecent().args[1].queryParams).toEqual({ tab: null });
  });
});

/**
 * „Spielzeit aktualisieren" hat serverseitig eine Sperrfrist je Plattform (Codereview 2026-09-29, F5-002): kam der
 * letzte Abruf gerade erst, antwortet der Server `synced: false` + Restzeit — das darf nicht als „aktualisiert" erscheinen.
 */
describe('TrainingGoalsComponent Spielzeit-Abgleich', () => {
  function make(response: { synced: boolean; retryAfterSeconds?: number }) {
    const service: any = { syncPlay: () => of(response) };
    const snackbar = jasmine.createSpyObj('SnackbarService', ['info', 'success', 'warn']);
    const translate: any = { instant: (k: string, p?: Record<string, unknown>) => (p ? `${k}:${JSON.stringify(p)}` : k) };
    const comp = new TrainingGoalsComponent(service, snackbar, translate, {} as any, {} as any);
    const reload = spyOn(comp, 'reload');
    return { comp, snackbar, reload };
  }

  it('meldet bei der Sperrfrist die Restzeit statt „aktualisiert" und lädt nicht neu', () => {
    const { comp, snackbar, reload } = make({ synced: false, retryAfterSeconds: 130 });
    comp.syncPlayTime();
    expect(snackbar.info).toHaveBeenCalledWith('trainingGoals.syncCooldown:{"minutes":3}');
    expect(snackbar.success).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    expect(comp.syncingPlay).toBeFalse();
  });

  it('abgefragt: wie bisher „aktualisiert" und neu laden', () => {
    const { comp, snackbar, reload } = make({ synced: true });
    comp.syncPlayTime();
    expect(snackbar.success).toHaveBeenCalledWith('trainingGoals.syncDone');
    expect(snackbar.info).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalled();
  });
});

/** UI-Sweep r3: „Wochenziel Spielen" und „noch offen" klebten zusammen („Spielennoch offen"). */
describe('TrainingGoalsComponent Wochenziel Spielen', () => {
  it('trennt „noch offen" sichtbar vom Namen', async () => {
    await TestBed.configureTestingModule({
      imports: [TrainingGoalsComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(TrainingGoalsComponent);
    const comp = fixture.componentInstance;
    spyOn(comp, 'reload');
    const goal: any = { dailyMinutes: 0, playGames: 3, weeklyDaysTarget: 0 };
    comp.goal = goal;
    comp.today = {
      goal, daily: { targetMinutes: 0, doneSeconds: 0, met: false }, bySource: {}, byTheme: {},
      play: { targetGames: 3, doneGames: 1, met: false }, status: 'none', weekDaysMet: 0, weeklyDaysTarget: 0,
    } as any;
    comp.loading = false;
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const name: HTMLElement | null = fixture.nativeElement.querySelector('.cat-weekly .cat-name');
    expect(name).not.toBeNull();
    const tag = name!.querySelector('.weekly-tag');
    expect(tag).not.toBeNull();
    expect(tag!.querySelector('.weekly-sep')?.textContent).toBe('·');
    expect(getComputedStyle(tag!.querySelector('.weekly-sep')!).marginLeft).not.toBe('0px');
  });
});

/** UI-Sweep z1 (z1-rk-goals-reset-umbruch): Aktionszeile bricht zwischen, nicht in den Knöpfen um. */
describe('TrainingGoalsComponent Aktionszeile', () => {
  it('lässt die Zeile umbrechen, aber nicht den Knopftext', () => {
    const css = ((TrainingGoalsComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('\n').replace(/\s+/g, ' ');
    expect(css).toMatch(/\.actions[^{]*\{[^}]*flex-wrap: wrap/);
    expect(css).toMatch(/\.actions[^{]* button[^{]*\{ ?white-space: nowrap/);
  });
});

/** UI-Sweep d3 (d3-rk-trainingsziele-tag-vs-woche): ein Tagesziel (Trainingszeit) + Wochenziele, nicht „je Kategorie“. */
describe('TrainingGoalsComponent Texte Tag/Woche', () => {
  it('Feld nennt Minuten pro Tag', async () => {
    await TestBed.configureTestingModule({
      imports: [TrainingGoalsComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(TrainingGoalsComponent);
    const comp = fixture.componentInstance;
    spyOn(comp, 'reload');
    const goal: any = { dailyMinutes: 20, playGames: 3, weeklyDaysTarget: 4 };
    comp.goal = goal;
    comp.today = {
      goal, daily: { targetMinutes: 20, doneSeconds: 0, met: false }, bySource: {}, byTheme: {},
      play: { targetGames: 3, doneGames: 1, met: false }, status: 'none', weekDaysMet: 0, weeklyDaysTarget: 4,
    } as any;
    comp.loading = false;
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const labels = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.goal-fields mat-label'))
      .map(l => l.textContent ?? '');
    expect(labels.length).toBe(3);
    expect(labels[0]).toContain('trainingGoals.minPerDay');
    expect(labels[1]).toContain('trainingGoals.gamesPerWeek');
  });

  it('Untertitel und Leerhinweis versprechen keine Tagesziele je Kategorie (de/en/hr/hu)', async () => {
    for (const lang of ['de', 'en', 'hr', 'hu']) {
      let res = await fetch(`/i18n/${lang}.json`).catch(() => null);
      if (!res?.ok) res = await fetch(`/base/i18n/${lang}.json`);
      expect(res!.ok).withContext(`${lang}.json`).toBeTrue();
      const t = (await res!.json()).trainingGoals;
      expect(t.minPerDay).withContext(lang).toBeTruthy();
      expect(t.intro).withContext(lang).not.toMatch(/je Kategorie|per category|po kategoriji|kategóriánként/i);
      expect(t.noGoalHint).withContext(lang).not.toMatch(/Tagesziele|daily targets|dnevne ciljeve|napi céljaidat/i);
    }
  });
});

/** Design-Check d12: Tracker-Raster so breit wie /stats, Tageshistory am Handy als Kartenliste. */
describe('TrainingGoalsComponent d12', () => {
  it('fragt so viele Tracker-Wochen an, wie heatmapWeeksFor für die Fensterbreite vorgibt (Laptop 53)', async () => {
    const { heatmapWeeksFor } = await import('../../shared/heatmap.util');
    await TestBed.configureTestingModule({
      imports: [TrainingGoalsComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(TrainingGoalsComponent);
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    const req = http.expectOne(r => r.url === '/api/training-goals/tracker');
    expect(req.request.params.get('weeks')).toBe(String(heatmapWeeksFor(window.innerWidth)));
    expect(heatmapWeeksFor(1366)).toBe(53);
  });

  it('Handy-Kartenliste nennt nur Quellen mit Zeit', () => {
    const comp = new TrainingGoalsComponent({} as any, {} as any, { instant: (k: string) => k } as any, {} as any, {} as any);
    const parts = comp.historyParts({
      date: '2026-11-30', status: 'full', totalSeconds: 3600, playGames: 2,
      bySource: { randomPuzzleSeconds: 1860, courseBookSeconds: 1740, chessableSeconds: 0, woodpeckerSeconds: 0, blitzSeconds: 0, rapidSeconds: 0, classicalSeconds: 0, lessonSeconds: 0, rctSeconds: 0 },
    } as any);
    expect(parts.map(p => p.key)).toEqual(['trainingGoals.source.randomPuzzle', 'trainingGoals.source.courseBook']);
  });
});

/** Neun Quellen passen nicht in die Karte: der Verlauf zeigt nur Spalten, in denen Zeit anfiel. */
describe('TrainingGoalsComponent Spalten des Verlaufs', () => {
  for (const seconds of [0, 1200]) {
    it(seconds ? 'steht da, sobald dort Zeit anfiel' : 'fehlt ohne Zeit', async () => {
      await TestBed.configureTestingModule({
        imports: [TrainingGoalsComponent],
        providers: [
          provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideRouter([]),
          { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({ tab: 'history' }) } } },
          provideTranslateService({ fallbackLang: 'en' }),
        ],
      }).compileComponents();
      const fixture = TestBed.createComponent(TrainingGoalsComponent);
      const http = TestBed.inject(HttpTestingController);
      fixture.detectChanges();
      const goal = { dailyMinutes: 0, playGames: 0, weeklyDaysTarget: 0, source: 'none' };
      const bySource = { randomPuzzleSeconds: 60, courseBookSeconds: 0, chessableSeconds: 0, woodpeckerSeconds: 0, blitzSeconds: 0, rapidSeconds: 0, classicalSeconds: 0, lessonSeconds: 0, rctSeconds: seconds };
      const days = [{ date: '2026-12-16', status: 'none', totalSeconds: 60 + seconds, playGames: 0, bySource, byTheme: {}, hasManual: false }];
      const answer = (url: string, body: object) => http.expectOne(r => r.method === 'GET' && r.url === url).flush(body);
      answer('/api/training-goals', goal);
      answer('/api/training-goals/today', { goal, daily: {}, play: {}, bySource, byTheme: {}, status: 'none', weekDaysMet: 0, weeklyDaysTarget: 0 });
      answer('/api/training-goals/tracker', { goal, breakdownBySource: bySource, breakdownByTheme: {}, days });
      answer('/api/training-goals/daily-series', { days });
      http.match(r => r.url.startsWith('/api/training-goals/manual')).forEach(r => r.flush([]));
      expect(fixture.componentInstance.historyColumns.map(c => c.label)).toEqual(seconds ? ['randomPuzzle', 'rct'] : ['randomPuzzle']);
      fixture.componentRef.changeDetectorRef.markForCheck();
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      const heads = Array.from(fixture.nativeElement.querySelectorAll('table.history th')) as HTMLElement[];
      const cells = fixture.nativeElement.querySelectorAll('table.history tbody td');
      expect(heads.length).toBe(seconds ? 5 : 4);
      expect(cells.length).toBe(heads.length);
      expect(heads.some(h => h.textContent!.includes('trainingGoals.source.rct'))).toBe(seconds > 0);
    });
  }
});

/** Design-Check d13 (DESIGN 3.6): Ziele-Tracker und Balken im E-Ink-Modus in Helligkeitsstufen statt Gelb/Blau/Violett. */
describe('TrainingGoalsComponent E-Ink (d13)', () => {
  afterEach(() => setEinkActive(false));

  it('Verlauf: Stufen Weiß → Grau → Schwarz mit Rahmen, „manuell“ als Doppelrahmen, auch in der Legende; Balken grau', async () => {
    await TestBed.configureTestingModule({
      imports: [TrainingGoalsComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideRouter([]),
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({ tab: 'history' }) } } },
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(TrainingGoalsComponent);
    const comp = fixture.componentInstance;
    spyOn(comp, 'reload');
    comp.loading = false;
    comp.tracker = [[0, 2, 4].map(level => ({ date: '2026-12-0' + (level + 1), status: 'none' as const, level, manual: level === 4 }))];
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const cells = Array.from(el.querySelectorAll('.hm-cell'));
    expect(cells.length).toBe(3);
    const bg = (e: Element) => getComputedStyle(e).backgroundColor;
    expect(bg(cells[2])).withContext('ohne Modus gelb').toBe('rgb(245, 179, 1)');

    setEinkActive(true);
    expect(cells.map(bg)).toEqual(['rgb(255, 255, 255)', 'rgb(163, 163, 163)', 'rgb(0, 0, 0)']);
    for (const c of cells) expect(getComputedStyle(c).borderTopColor).toBe('rgb(0, 0, 0)');
    expect(getComputedStyle(cells[2]).boxShadow).toMatch(/rgb\(255, 255, 255\).*rgb\(0, 0, 0\)/);
    expect(Array.from(el.querySelectorAll('.legend .sw')).map(bg))
      .toEqual(['rgb(0, 0, 0)', 'rgb(163, 163, 163)', 'rgb(255, 255, 255)', 'rgb(255, 255, 255)']);

    for (const cmp of [TrainingGoalsComponent, PeriodBreakdownCardComponent]) {
      const css = ((cmp as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('\n').replace(/\s+/g, ' ');
      expect(css).toMatch(/html\.eink[^{]*\.bd-bar[^{]*\{ ?background: white; outline: 1px solid black/);
      expect(css).toMatch(/html\.eink[^{]*\.bd-fill\.thm[^{]*\{ ?background: var\(--[^)]*mat-sys-on-surface-variant\)/);
    }
  });
});

describe('TrainingGoalsComponent Verlauf (d14)', () => {
  async function render(weeks: number) {
    registerFormatLocaleData();
    await TestBed.configureTestingModule({
      imports: [TrainingGoalsComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideRouter([]),
        { provide: LOCALE_ID, useValue: 'de' },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({ tab: 'history' }) } } },
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(TrainingGoalsComponent);
    const el = fixture.nativeElement as HTMLElement;
    el.style.width = '390px';
    const comp = fixture.componentInstance;
    spyOn(comp, 'reload');
    comp.loading = false;
    comp.tracker = Array.from({ length: weeks }, () => [0, 2, 4].map(level => ({ date: '2026-12-20', status: 'none' as const, level, manual: false })));
    comp.historyDays = [{ date: '2026-12-20', status: 'none', totalSeconds: 600, playGames: 0, bySource: {}, byTheme: {}, hasManual: false }] as never;
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    await new Promise(r => requestAnimationFrame(() => r(null)));
    return el;
  }

  it('Datum in der Sprache der Oberfläche, nirgends 2026-12-20', async () => {
    const el = await render(1);
    const dates = Array.from(el.querySelectorAll('.td-date')).map(e => e.textContent!.trim());
    expect(dates.length).toBeGreaterThan(0);
    expect(new Set(dates)).toEqual(new Set(['20.12.2026']));
    expect(el.textContent).not.toContain('2026-12-20');
  });

  it('am Handy beginnt der Tracker bei der laufenden Woche', async () => {
    const hm = (await render(27)).querySelector('.heatmap') as HTMLElement;
    expect(hm.scrollWidth).toBeGreaterThan(hm.clientWidth);
    expect(hm.scrollLeft).toBeGreaterThan(0);
    expect(hm.classList).toContain('rh-scroll-hint-x');
  });

  it('„teilweise“ ist halb gefüllt, „alle“ ganz, auch in der Legende; Kartentitel klebt nicht am Inhalt', async () => {
    const el = await render(1);
    for (const kind of ['.hm-cell', '.sw']) {
      expect(getComputedStyle(el.querySelector(kind + '.gl2')!).backgroundImage).withContext(kind).toContain('linear-gradient');
      expect(getComputedStyle(el.querySelector(kind + '.gl4')!).backgroundImage).withContext(kind).toBe('none');
    }
    const content = el.querySelector('.heatmap')!.closest('mat-card-content')!;
    expect(getComputedStyle(content).paddingTop).toBe('8px');
  });
});

describe('TrainingGoalsComponent Darstellung (d15)', () => {
  it('Leerhinweis und „noch offen“: mindestens 4,5:1 auf der Karte, hell und dunkel', () => {
    const was = setDarkTheme(false);
    const clean = mountWithComponentStyles(TrainingGoalsComponent,
      '<div class="probe"><p class="muted">x</p><span class="weekly-tag">x</span></div>', 'var(--mat-sys-surface-container-low)');
    try {
      for (const dark of [false, true]) {
        setDarkTheme(dark);
        for (const e of Array.from(document.querySelectorAll('.probe > *'))) expect(textContrast(e)).withContext(e.className).toBeGreaterThanOrEqual(4.5);
      }
    } finally { clean(); setDarkTheme(was); }
  });

  it('niedriges Fenster: der Untertitel wird nicht an den Titel hochgezogen', () => {
    const css = ((TrainingGoalsComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join(' ')
      .replace(/\[_ngcontent-%COMP%\]/g, '').replace(/\s+/g, ' ');
    expect(css).toMatch(/@media \(max-width: ?768px\) and \(max-height: ?720px\) ?\{ ?\.intro ?\{ ?margin-top: ?4px/);
  });
});

describe('TrainingGoalsComponent E-Ink (d16)', () => {
  it('Symbole der Karte „Heute“ mindestens 4,5:1 auf Weiß; „erreicht“ behält seine Farbe', () => {
    setEinkActive(true);
    const clean = mountWithComponentStyles(TrainingGoalsComponent,
      '<div><mat-icon class="day-star st-none i"></mat-icon><mat-icon class="day-star st-partial i"></mat-icon><mat-icon class="day-star st-full i"></mat-icon>'
      + '<div class="cat-row"><mat-icon class="i"></mat-icon><mat-icon class="met i"></mat-icon></div></div>', 'white');
    try {
      const icons = Array.from(document.querySelectorAll('.i'));
      expect(icons.length).toBe(5);
      for (const e of icons) expect(textContrast(e)).withContext(e.className).toBeGreaterThanOrEqual(4.5);
    } finally { clean(); setEinkActive(false); }
  });
});
