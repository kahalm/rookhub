import { LOCALE_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { Subject, of } from 'rxjs';
import { registerFormatLocaleData } from '../../core/locale-data';
import { StatsComponent, buildEloCurve, buildOverlay } from './stats.component';
import { setEinkActive } from '../../core/eink';
import { contrast, effectiveBackground, mountWithComponentStyles, setDarkTheme, textContrast } from '../../testing/contrast';

describe('StatsComponent', () => {
  it('creates (template AOT-compiles + DI resolves)', async () => {
    await TestBed.configureTestingModule({
      imports: [StatsComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(StatsComponent);
    expect(fixture.componentInstance).toBeTruthy();
  });

  it('laesst die Rating-Baender IM Container scrollen statt die Seite zu verbreitern', async () => {
    // Regression (Hochformat, gemeldet 2026-09-05): 200er-Baender ueber die ganze Rating-Spanne
    // ergeben 14–18 Saeulen. Ohne eigenes overflow-x wuchs die SEITE um rund zwei Bildschirme nach
    // rechts — und weil CDK-Overlays gegen das Dokument rechnen, landeten die Untermenues des
    // Hamburger-Menues ausserhalb des Sichtfelds. Der Test misst genau das: schmaler Host,
    // viele Baender, Dokument darf NICHT breiter werden.
    await TestBed.configureTestingModule({
      imports: [StatsComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(StatsComponent);
    const host = fixture.nativeElement as HTMLElement;
    // Hochkant-Handy nachstellen (iPhone-Breite), damit die Messung nicht vom Karma-Fenster abhaengt.
    host.style.width = '390px';
    host.style.overflowX = 'hidden';   // wie ein Viewport: was rauslaeuft, wuerde hier scrollen

    // ERST rendern (dabei laeuft ngOnInit und setzt `loading` selbst auf true; die HTTP-Aufrufe
    // bleiben im Testing-Backend offen), DANN den Zustand setzen — umgekehrt ueberschreibt
    // ngOnInit die Testdaten und es rendert nur der Spinner.
    fixture.detectChanges();
    (fixture.componentInstance as unknown as { loading: boolean }).loading = false;
    fixture.componentInstance.ratingBands = Array.from({ length: 18 }, (_, i) => ({
      from: 400 + i * 200, to: 599 + i * 200, attempts: 120, solved: 1234,
    }));
    fixture.detectChanges();

    const bands = host.querySelector('.bands') as HTMLElement | null;
    expect(bands).withContext('Baender-Streifen gerendert').toBeTruthy();
    // d14-rk-statistik-hinweis-ueberfahren: Genauigkeit steht sichtbar unter jeder Säule, nicht nur im Tooltip.
    const accs = Array.from(bands!.querySelectorAll('.band .band-acc')).map(e => e.textContent!.trim());
    expect(accs.length).toBe(18);
    expect(accs.every(a => /\d.*%/.test(a))).toBeTrue();
    expect((await (await fetch('/i18n/de.json')).json()).stats.byRatingHint).not.toContain('Überfahren');
    // Der Streifen selbst ist breiter als der Platz — genau deshalb MUSS er scrollen koennen …
    expect(bands!.scrollWidth).toBeGreaterThan(bands!.clientWidth);
    expect(getComputedStyle(bands!).overflowX).toBe('auto');
    // … und darf die Karte/den Container NICHT aufblaehen.
    const container = host.querySelector('.stats-container') as HTMLElement;
    expect(container.scrollWidth).toBeLessThanOrEqual(container.clientWidth + 1);
  });

  it('zeigt in BEIDEN Modi die Zahlen der jeweils gewaehlten Statistik (`current`)', async () => {
    // Die fuenf Kacheln lasen bis 0.499.5 fuenf einzelne Getter, jeder mit derselben
    // Modus-Weiche. Jetzt ist es EIN `current` — der Test haelt fest, dass das Umschalten
    // wirklich die andere Quelle zeigt und nicht etwa beide Modi dieselben Zahlen bekommen.
    await TestBed.configureTestingModule({
      imports: [StatsComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();

    TestBed.inject(TranslateService).use('en');   // Prozent englisch „75%“ (e1-rk-percent-space-en)
    const fixture = TestBed.createComponent(StatsComponent);
    const c = fixture.componentInstance;
    fixture.detectChanges();
    (c as unknown as { loading: boolean }).loading = false;

    c.stats = {
      totalAttempts: 40, solved: 30, accuracy: 75, currentStreak: 3, bestStreak: 9, puzzleElo: 1620,
    };
    c.courseStats = {
      totalAttempts: 7, solved: 5, accuracy: 71.4, currentStreak: 1, bestStreak: 2,
    };

    c.mode = 'standard';
    fixture.detectChanges();
    expect(c.current).toBe(c.stats);
    let values = Array.from(fixture.nativeElement.querySelectorAll('.cards .stat .val')).map(e => (e as HTMLElement).textContent!.trim());
    // Im Standard-Modus steht die Elo-Kachel VOR den fuenf gemeinsamen.
    expect(values).toEqual(['1620', '30', '40', '75%', '3', '9']);

    c.mode = 'course';
    fixture.detectChanges();
    expect(c.current).toBe(c.courseStats);
    values = Array.from(fixture.nativeElement.querySelectorAll('.cards .stat .val')).map(e => (e as HTMLElement).textContent!.trim());
    expect(values).toEqual(['5', '7', '71.4%', '1', '2']);   // keine Elo-Kachel

    // Deutsch mit geschütztem Leerzeichen und Komma (DESIGN 5.13)
    TestBed.inject(TranslateService).use('de');
    fixture.detectChanges();
    values = Array.from(fixture.nativeElement.querySelectorAll('.cards .stat .val')).map(e => (e as HTMLElement).textContent!.trim());
    expect(values[2]).toBe('71,4\u00a0%');
  });

  // W5 F5-017: scheitert das Laden, zeigten die Karten Nullen und „–" wie bei einem neuen Konto.
  it('Ladefehler → Fehlerhinweis statt Null-Karten', async () => {
    await TestBed.configureTestingModule({
      imports: [StatsComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(StatsComponent);
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    // forkJoin bricht die uebrigen Anfragen ab, sobald die erste scheitert.
    for (const r of http.match(() => true)) if (!r.cancelled) r.flush('x', { status: 500, statusText: 'err' });
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(fixture.componentInstance.loadError).toBeTrue();
    expect(el.querySelector('app-load-error')).not.toBeNull();
    expect(el.querySelector('.cards')).toBeNull();
  });

  // W5 F5-004: „Standard" (langsam) → „Kurs" — die spaete Standard-Antwort darf die Kurs-Tabelle nicht ueberschreiben.
  it('Moduswechsel: die spaete Antwort des vorigen Modus landet nicht unter dem neuen', () => {
    const std = { stats: new Subject<any>(), history: new Subject<any>(), elo: new Subject<any>(), breakdown: new Subject<any>() };
    const emptyBreakdown = { themes: [], ratingBands: [], activity: [] };
    const puzzles = {
      getStats: () => std.stats, getHistory: () => std.history, getEloHistory: () => std.elo, getBreakdown: () => std.breakdown,
      getCourseStats: () => of({ totalAttempts: 7, solved: 5, accuracy: 71.4, currentStreak: 1, bestStreak: 2 }),
      getCourseHistory: () => of([{ bookRating: 1500, solved: true, timeSeconds: 12, attemptedAt: '2026-09-30', bookPuzzleId: 77 }]),
      getCourseBreakdown: () => of(emptyBreakdown),
    };
    const c = new StatsComponent(puzzles as any, { visualization: 0 } as any);
    c.ngOnInit();
    c.mode = 'course';
    c.onModeChange();
    expect(std.stats.observed).toBeFalse();

    const late: [Subject<any>, unknown][] = [
      [std.stats, { totalAttempts: 40, solved: 30, accuracy: 75, currentStreak: 3, bestStreak: 9, puzzleElo: 1620 }],
      [std.history, [{ puzzleRating: 1800, solved: false, timeSpentSeconds: 30, attemptedAt: '2026-09-29', eloChange: -8, puzzleId: 5 }]],
      [std.elo, []],
      [std.breakdown, emptyBreakdown],
    ];
    for (const [s$, v] of late) { s$.next(v); s$.complete(); }

    expect(c.recentRows.map(r => r.link)).toEqual([['/puzzles/book', 77]]);
    expect(c.stats).toBeNull();
    expect(c.loading).toBeFalse();
  });

  it('scrollt die Heatmap nach rechts (heute sichtbar) und rendert die Handy-Liste der letzten Puzzles', async () => {
    // UI-Sweep 2026-10-11 (r2-rp-stats-mobile): am Handy lag der einzige aktive Tag (heute, rechts)
    // ausserhalb des Sichtbereichs; die Tabelle war abgeschnitten.
    await TestBed.configureTestingModule({
      imports: [StatsComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(StatsComponent);
    const host = fixture.nativeElement as HTMLElement;
    host.style.width = '390px';
    fixture.detectChanges();
    const c = fixture.componentInstance as unknown as { loading: boolean; heatmap: unknown[][]; recentRows: unknown[] };
    c.loading = false;
    c.heatmap = Array.from({ length: 27 }, (_, w) =>
      Array.from({ length: 7 }, (_, d) => ({ date: new Date(Date.UTC(2026, 5, 1 + w * 7 + d)).toISOString().slice(0, 10), count: 0, level: 0 })));
    c.recentRows = [{ rating: 1490, solved: true, time: 64, attemptedAt: '2026-10-11T00:20:00Z', eloChange: 28, link: ['/puzzles', 1] }];
    fixture.detectChanges();
    await new Promise(r => requestAnimationFrame(() => r(null)));

    const hm = host.querySelector('.heatmap') as HTMLElement;
    expect(hm.scrollWidth).toBeGreaterThan(hm.clientWidth);
    expect(hm.scrollLeft).toBeGreaterThan(0);
    const item = host.querySelector('.recent-list a.recent-item') as HTMLAnchorElement;
    expect(item).toBeTruthy();
    expect(item.getAttribute('href')).toBe('/puzzles/1');
    expect(item.textContent).toContain('+28');
    expect([0, -8].map(n => fixture.componentInstance.eloDelta(n))).toEqual(['±0', '−8']);
    // z2 (z2-rk-stats-letzte-liste): die Zahl ist als Puzzle-Wertung beschriftet, ein Pfeil zeigt die antippbare Zeile.
    expect(item.textContent).toContain('stats.puzzleRating');
    expect(item.querySelector('mat-icon.ri-go')?.textContent?.trim()).toBe('chevron_right');
    // d5-rk-stats-mobile-puzzle-label: die Wertung steht allein vorn (nichts davor, das sie zu „…“ kürzt),
    // Datum und Zeit in der zweiten Zeile.
    const title = item.querySelector('.ri-title') as HTMLElement;
    expect(title.textContent!.trim()).toBe('stats.puzzleRating');
    expect(title.scrollWidth).toBeLessThanOrEqual(title.clientWidth + 1);
    const sub = item.querySelector('.ri-sub')!.textContent!;
    expect(sub).toContain('common.durationMinSec');   // 64 s
    expect(sub).toContain('·');
    expect(sub).toMatch(/26/);   // Kurzdatum (10/11/26 …)
  });
});

/** UI-Sweep z1: Handy-Regeln der Statistik greifen (Reihenfolge/Spezifität). */
describe('StatsComponent Layout (z1)', () => {
  const css = ((StatsComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('\n').replace(/\s+/g, ' ');
  it('setzt die Handy-Breiten der Themenzeile NACH den Grundregeln (z1-rk-stats-themenbalken)', () => {
    const base = css.search(/\.theme-val[^{]*\{ ?width: 120px/);
    // z2 (z2-rk-stats-themenname): Name 128 px, Zahl nur so breit wie nötig.
    const phone = css.search(/\.theme-val[^{]*\{ ?width: auto; min-width: 64px/);
    expect(base).toBeGreaterThan(-1);
    expect(phone).toBeGreaterThan(base);
    expect(css.search(/\.theme-name[^{]*\{ ?width: 128px/)).toBeGreaterThan(css.search(/\.theme-name[^{]*\{ ?width: 150px/));
  });
  it('legt ab 1280 px „Nach Thema" und „Schwächste Themen" nebeneinander (z2-rk-stats-gross-einspaltig)', () => {
    const wide = css.slice(css.indexOf('@media (min-width: 1280px)'));
    expect(wide).toMatch(/\.theme-pair\.pair[^{]*\{ ?display: grid; grid-template-columns: 3fr 2fr/);
  });
  // UI-Sweep z3 (z3-rk-stats-seitenbreite): Seitenbreite wie die übrigen Inhaltsseiten, kein eigener 1400-px-Wert.
  it('nutzt die gemeinsame Seitenbreite (z3-rk-stats-seitenbreite)', () => {
    expect(css).toMatch(/\.stats-container[^{]*\{ ?max-width: min\(var\(--(%NS%)?page-max-width\), 96vw\)/);
    expect(css).not.toContain('1400px');
  });
  // UI-Sweep z3 (z3-rk-stats-heatmap-gross): ab 1280 px wachsen die Raster-Zellen mit.
  it('vergrößert die Aktivitäts-Zellen am großen Bildschirm (z3-rk-stats-heatmap-gross)', () => {
    const wide = css.slice(css.lastIndexOf('@media (min-width: 1280px)'));
    expect(wide).toMatch(/\.hm-cell[^{]*\{ ?width: 17px; height: 17px/);
  });
  // UI-Sweep u1 (u1-rk-stats-2spalten): ab 2400 px breiter und zweispaltig, Themen-Paar rechts neben dem Elo-Verlauf.
  it('wird ab 2400 px breit und zweispaltig (u1-rk-stats-2spalten)', () => {
    const at = css.indexOf('@media (min-width: 2400px)');
    expect(at).toBeGreaterThan(-1);
    const wide = css.slice(at);
    expect(wide).toMatch(/\.stats-container[^{]*\{ ?max-width: min\(var\(--(%NS%)?page-max-width-wide, 1880px\), 96vw\); display: grid; grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\); grid-auto-flow: row dense/);
    expect(wide).toMatch(/> ?\.bands-card[^{]*\{ ?grid-column: 1/);
    expect(wide).toMatch(/> ?\.theme-pair[^{]*\{ ?grid-column: 2; grid-row: span 3/);
    expect(css.slice(0, at)).not.toContain('page-max-width-wide');
  });
  // alles-voll-2: Umschalter nicht über die volle Breite gezogen; ohne Themen-Paar keine leere rechte Spalte.
  it('streckt ab 2400 px den Umschalter nicht und nutzt ohne Themen-Paar die volle Breite', () => {
    const wide = css.slice(css.indexOf('@media (min-width: 2400px)'));
    expect(wide).toMatch(/> ?\.mode-toggle[^{]*\{ ?justify-self: start/);
    expect(wide).toMatch(/:not\(:has\(> ?\.theme-pair[^)]*\)\) ?> ?\*[^{]*\{ ?grid-column: 1 ?\/ ?-1/);
  });
  it('nimmt den Kacheln den Karten-Außenabstand (z1-rk-stats-kacheln)', () => {
    expect(css).toMatch(/\.cards[^{]* mat-card[^{]*\{ ?margin: 0/);
  });
  it('gibt jedem Karteninhalt unter einem Titel denselben Abstand (z1-rk-stats-titelabstand)', () => {
    expect(css).toMatch(/mat-card-header[^{]*\+ ?mat-card-content[^{]*\{ ?padding-top: 8px/);
    expect(css).not.toMatch(/\.bands[^{]*\{[^}]*padding-top/);
  });
});

/** UI-Sweep a1: Leerzustand ohne Versuche und Hinweis nach dem automatischen Umschalten auf „Alle“. */
describe('StatsComponent a1 (Leerzustand, Level-Hinweis)', () => {
  function render() {
    TestBed.configureTestingModule({
      imports: [StatsComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' })],
    });
    const fixture = TestBed.createComponent(StatsComponent);
    fixture.detectChanges();
    const c = fixture.componentInstance as StatsComponent & { loading: boolean };
    c.loading = false;
    return { fixture, c, el: fixture.nativeElement as HTMLElement };
  }

  it('a1-rk-statistik-leer: ohne Versuch EINE Leerkarte mit „Puzzles lösen“ statt Verlauf, Level-Elo und Letzte Puzzles', () => {
    const { fixture, c, el } = render();
    c.stats = { totalAttempts: 0, solved: 0, accuracy: 0, currentStreak: 0, bestStreak: 0, puzzleElo: 1500 } as never;
    c.perLevel = [{ level: 0, elo: 1500 }, { level: 1, elo: 1400 }];
    fixture.detectChanges();
    expect(el.querySelector('.stats-empty a[href="/puzzles"]')).not.toBeNull();
    expect(el.querySelector('.chart-card')).toBeNull();
    expect(el.querySelector('.perlevel-card')).toBeNull();
    expect(el.querySelector('.recent-card')).toBeNull();

    c.stats = { totalAttempts: 3, solved: 2, accuracy: 66, currentStreak: 1, bestStreak: 2, puzzleElo: 1510 } as never;
    fixture.detectChanges();
    expect(el.querySelector('.stats-empty')).toBeNull();
    expect(el.querySelector('.chart-card')).not.toBeNull();
    expect(el.querySelector('.recent-card')).not.toBeNull();
  });

  it('a1-rk-statistik-level-hinweis: nach dem Ausweichen auf „Alle“ sagt der Hinweis, warum', () => {
    const { fixture, c, el } = render();
    c.stats = { totalAttempts: 3, solved: 2, accuracy: 66, currentStreak: 1, bestStreak: 2, puzzleElo: 1510 } as never;
    c.level = -1;
    c.levelHint = { level: 1, other: 0, count: 14 };
    fixture.detectChanges();
    expect(el.querySelector('.level-hint')!.textContent).toContain('stats.levelEmptySwitched');
    c.level = 1;
    fixture.detectChanges();
    expect(el.querySelector('.level-hint')!.textContent).toContain('stats.levelEmpty');
    expect(el.querySelector('.level-hint')!.textContent).not.toContain('stats.levelEmptySwitched');
  });
});

/** UI-Sweep b1: Kurs-Modus (Leerkarte, Aufgabentitel), Seitenrand, Aktivitäts-Raster im Breitbild. */
describe('StatsComponent b1', () => {
  function render() {
    TestBed.configureTestingModule({
      imports: [StatsComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' })],
    });
    const fixture = TestBed.createComponent(StatsComponent);
    fixture.detectChanges();
    const c = fixture.componentInstance as StatsComponent & { loading: boolean };
    c.loading = false;
    return { fixture, c, el: fixture.nativeElement as HTMLElement };
  }
  const css = ((StatsComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('\n').replace(/\s+/g, ' ');

  it('b1-rk-stats-kurse-leer: Kurs-Modus ohne Versuch — EINE zentrierte Leerkarte mit „Zu den Kursen“, keine „Letzte Puzzles“', () => {
    const { fixture, c, el } = render();
    c.mode = 'course';
    c.courseStats = { totalAttempts: 0, solved: 0, accuracy: 0, currentStreak: 0, bestStreak: 0 } as never;
    c.recentRows = [];
    fixture.detectChanges();
    const cards = el.querySelectorAll('.stats-empty');
    expect(cards.length).toBe(1);
    expect(cards[0].querySelector('a[href="/courses"]')?.textContent?.trim()).toBe('stats.courseEmptyAction');
    expect(cards[0].textContent).toContain('stats.courseEmpty');
    expect(el.querySelector('.recent-card')).toBeNull();
    expect(getComputedStyle(cards[0].querySelector('mat-card-content')!).alignItems).toBe('center');
  });

  it('b1-rk-stats-kurse-wertung-leer: Kurs-Zeilen nennen die Aufgabe statt „Puzzle –“, Tabelle mit Spalte „Aufgabe“', () => {
    const history = new Subject<any>();
    const puzzles = {
      getCourseStats: () => of({ totalAttempts: 2, solved: 1, accuracy: 50, currentStreak: 0, bestStreak: 1 }),
      getCourseHistory: () => history,
      getCourseBreakdown: () => of({ themes: [], ratingBands: [], activity: [] }),
    };
    const c = new StatsComponent(puzzles as any, { visualization: 0 } as any);
    c.mode = 'course';
    c.load();
    history.next([
      { bookPuzzleId: 1, title: 'Exercise 245', solved: true, timeSeconds: 12, attemptedAt: '2026-10-11T00:20:00Z' },
      { bookPuzzleId: 2, title: '  ', solved: false, timeSeconds: 30, attemptedAt: '2026-10-11T00:19:00Z' },
    ]);
    history.complete();
    expect(c.recentRows.map(r => r.label)).toEqual(['Exercise 245', null]);
    expect(c.cols).toEqual(['date', 'task', 'result', 'time', 'open']);

    const { fixture, c: v, el } = render();
    v.mode = 'course';
    v.courseStats = { totalAttempts: 2, solved: 1, accuracy: 50, currentStreak: 0, bestStreak: 1 } as never;
    v.cols = c.cols;
    v.recentRows = c.recentRows;
    fixture.detectChanges();
    const items = Array.from(el.querySelectorAll('.recent-list .ri-title')).map(i => i.textContent!);
    expect(items[0]).toContain('Exercise 245');
    expect(items[1]).toContain('stats.courseTask');
    expect(items.join(' ')).not.toContain('stats.puzzleRating');
    expect(el.querySelector('.recent-table th')?.parentElement?.textContent).toContain('stats.task');
  });

  it('b1-rk-stats-kurse-wertung-leer: Wertungsspalte nur, wenn ein Kurs-Versuch eine hat', () => {
    const puzzles = {
      getCourseStats: () => of({ totalAttempts: 1, solved: 1, accuracy: 100, currentStreak: 1, bestStreak: 1 }),
      getCourseHistory: () => of([{ bookPuzzleId: 1, title: 'A', bookRating: 7, solved: true, timeSeconds: 5, attemptedAt: '2026-10-11' }]),
      getCourseBreakdown: () => of({ themes: [], ratingBands: [], activity: [] }),
    };
    const c = new StatsComponent(puzzles as any, { visualization: 0 } as any);
    c.mode = 'course';
    c.load();
    expect(c.cols).toEqual(['date', 'task', 'rating', 'result', 'time', 'open']);
  });

  it('b1-rk-statistik-rand-12: Seitenpolster 16 px wie die übrigen Seiten', () => {
    const { el } = render();
    expect(getComputedStyle(el.querySelector('.stats-container')!).paddingLeft).toBe('16px');
    expect(css).not.toMatch(/\.stats-container[^{]*\{[^}]*padding: 0 12px/);
  });

  it('b1-rk-stats-heatmap-ultrawide: ab 2400 px 28-px-Zellen (Raster füllt die 1 880-px-Karte), darunter unverändert', () => {
    const wide = css.slice(css.indexOf('@media (min-width: 2400px)'));
    expect(wide).toMatch(/\.hm-cell[^{]*\{ ?width: 28px; height: 28px/);
    expect(wide).toMatch(/\.heatmap[^{]*, ?\.hm-col[^{]*\{ ?gap: 6px/);
    const { fixture, c, el } = render();
    c.stats = { totalAttempts: 3, solved: 2, accuracy: 66, currentStreak: 1, bestStreak: 2, puzzleElo: 1510 } as never;
    c.heatmap = [[{ date: '2026-12-20', count: 1, level: 1 }]];
    fixture.detectChanges();
    expect(getComputedStyle(el.querySelector('.hm-cell')!).width).toBe('17px');   // Karma 1 400 px
  });
});

// d3-rk-eink-aktivitaet-heatmap-hellgrau (DESIGN 3.6): im E-Ink-Modus Stufen als Helligkeitstreppe mit Rahmen, nicht als
// Grüntöne bzw. 10-%-Grau; Elo-Linie schwarz.
describe('StatsComponent E-Ink (d3)', () => {
  afterEach(() => setEinkActive(false));

  it('Aktivität: leerer Tag weiß umrandet, Stufen 1–4 grau bis schwarz; Elo-Linie schwarz', () => {
    TestBed.configureTestingModule({
      imports: [StatsComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' })],
    });
    const fixture = TestBed.createComponent(StatsComponent);
    fixture.detectChanges();
    const c = fixture.componentInstance as StatsComponent & { loading: boolean };
    c.loading = false;
    c.stats = { totalAttempts: 3, solved: 2, accuracy: 66, currentStreak: 1, bestStreak: 2, puzzleElo: 1510 } as never;
    c.heatmap = [[0, 1, 2, 3, 4].map(level => ({ date: '2026-12-0' + (level + 1), count: level, level }))];
    fixture.detectChanges();
    const cells = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.hm-cell'));
    expect(getComputedStyle(cells[1]).backgroundColor).toBe('rgb(198, 228, 139)');   // ohne Modus: Grün
    setEinkActive(true);
    const bg = cells.map(el => getComputedStyle(el).backgroundColor);
    expect(bg).toEqual(['rgb(255, 255, 255)', 'rgb(163, 163, 163)', 'rgb(107, 107, 107)', 'rgb(51, 51, 51)', 'rgb(0, 0, 0)']);
    for (const el of cells) expect(getComputedStyle(el).borderTopColor).toBe('rgb(0, 0, 0)');
    const css = ((StatsComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('\n').replace(/\s+/g, ' ');
    expect(css).toMatch(/html\.eink[^{]*\.elo-line[^{]*\{ ?stroke: #000/);
  });
});

// Design-Runde d4 (Statistik): E-Ink-Balken/Überlagerung in Graustufen + Strichart; Level-Feld am Handy unter dem Titel.
describe('StatsComponent d4', () => {
  afterEach(() => setEinkActive(false));

  function renderFull() {
    TestBed.configureTestingModule({
      imports: [StatsComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' })],
    });
    const fixture = TestBed.createComponent(StatsComponent);
    fixture.detectChanges();
    const c = fixture.componentInstance as any;
    c.loading = false;
    c.stats = { totalAttempts: 30, solved: 20, accuracy: 66, currentStreak: 1, bestStreak: 2, puzzleElo: 1510 };
    c.level = -1;
    c.overlay = { w: 100, h: 50, minElo: 1000, maxElo: 1600, first: '2026-12-03T12:00:00Z', last: '2026-12-21T12:00:00Z',
      lines: [0, 1, 2].map(level => ({ level, poly: '', path: 'M0 10 L100 40', color: '#1976d2' })) };
    c.themes = Array.from({ length: 6 }, (_, i) => ({ theme: 'fork' + i, attempts: 10, solved: 5 }));
    c.worstThemes = [{ theme: 'pin', attempts: 10, solved: 2 }];
    c.ratingBands = [{ from: 1000, to: 1199, attempts: 10, solved: 5 }];
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  // d14: Achsendaten in der App-Sprache (vorher Browsersprache „12/3/2026“), Sekunden mit Leerzeichen zur Einheit.
  it('Achse „Alle“ und Einzelkurve „03.12.2026“; Spalte „Zeit“ mit Einheit', () => {
    registerFormatLocaleData();
    TestBed.configureTestingModule({ providers: [{ provide: LOCALE_ID, useValue: 'de' }] });
    const { fixture, el } = renderFull();
    TestBed.inject(TranslateService).setTranslation('en', { common: { durationSec: '{{s}} s', durationMinSec: '{{m}} min {{s}} s' } });
    const c = fixture.componentInstance as any;
    const pts = ['2026-12-03T12:00:00Z', '2026-12-21T12:00:00Z'].map((attemptedAt, i) => ({ attemptedAt, elo: 1500 + i, vizLevel: 0 })) as any;
    const axis = () => Array.from(el.querySelectorAll('.x-axis span')).map(s => s.textContent);
    c.recentRows = [{ rating: 1490, solved: true, time: 89, attemptedAt: '2026-10-11T00:20:00Z', eloChange: 28, link: ['/puzzles', 1] }];
    c.overlay = buildOverlay(pts);
    fixture.detectChanges();
    expect(axis()).toEqual(['03.12.2026', '21.12.2026']);
    expect(el.querySelector('td.mat-column-time')!.textContent).toBe('1 min 29 s');
    c.level = 0;
    c.curve = buildEloCurve(pts);
    fixture.detectChanges();
    expect(axis()).toEqual(['03.12.2026', '21.12.2026']);
  });

  // d4-rk-eink-diagramm-farbe
  it('E-Ink: Säulen/Themenbalken grau auf weißer, umrandeter Bahn, „schwach“ schraffiert; Überlagerung schwarz mit Strichart', () => {
    const { el } = renderFull();
    const fill = el.querySelector('.band-fill')!;
    expect(getComputedStyle(fill).backgroundColor).toBe('rgb(67, 160, 71)');   // ohne Modus: Grün
    setEinkActive(true);
    expect(getComputedStyle(fill).backgroundColor).toBe('rgb(51, 51, 51)');
    expect(getComputedStyle(el.querySelector('.theme-fill:not(.warn)')!).backgroundColor).toBe('rgb(51, 51, 51)');
    expect(getComputedStyle(el.querySelector('.theme-fill.warn')!).backgroundImage).toContain('repeating-linear-gradient');
    for (const bar of [el.querySelector('.band-bar')!, el.querySelector('.theme-bar')!]) {
      expect(getComputedStyle(bar).backgroundColor).toBe('rgb(255, 255, 255)');
      expect(getComputedStyle(bar).outlineColor).toBe('rgb(0, 0, 0)');
    }
    const paths = Array.from(el.querySelectorAll('.chart-card svg.svg path'));
    expect(paths.length).toBe(3);
    for (const p of paths) expect(getComputedStyle(p).stroke).toBe('rgb(0, 0, 0)');
    const dashes = paths.map(p => getComputedStyle(p).strokeDasharray);
    expect(new Set(dashes).size).toBe(3);   // jede Stufe eine eigene Strichart
    const swatch = el.querySelector('.legend-swatch line')!;
    expect(getComputedStyle(swatch).strokeDasharray).toBe(dashes[0]);
  });

  it('d15 E-Ink: Rahmen der Säulenbahn liegt innen, der Scrollkasten schneidet ihn nicht ab', () => {
    const { el } = renderFull();
    setEinkActive(true);
    expect(getComputedStyle(el.querySelector('.band-bar')!).outlineOffset).toBe('-1px');
  });

  it('d15 „Letzte Puzzles“: Minuten ab 60 s, Elo-Verlust mit „−“, benannter Pfeil statt „in neuem Tab“, Tabelle ohne eigenen Grund', () => {
    const { fixture, el } = renderFull();
    TestBed.inject(TranslateService).setTranslation('en', { common: { durationSec: '{{s}} s', durationMinSec: '{{m}} min {{s}} s' } });
    const row = { rating: 1490, solved: false, attemptedAt: '2026-10-11T00:20:00Z', link: ['/puzzles', 1] };
    (fixture.componentInstance as any).recentRows = [{ ...row, time: 89, eloChange: -52 }, { ...row, time: 58, eloChange: 28 }, { ...row, time: 0, eloChange: null }];
    fixture.detectChanges();
    const texts = (sel: string) => Array.from(el.querySelectorAll(sel)).map(e => e.textContent!.trim());
    expect(texts('td.mat-column-time')).toEqual(['1 min 29 s', '58 s', '0 s']);
    expect(texts('.ri-sub').map(t => t.split('·')[1].trim())).toEqual(['1 min 29 s', '58 s', '0 s']);
    expect(texts('td.mat-column-elo')).toEqual(['−52', '+28', '–']);
    expect(texts('.ri-res > span')).toEqual(['−52', '+28']);
    const open = el.querySelector('td.mat-column-open a')!;
    expect(open.getAttribute('aria-label')).toBe('common.openPuzzle');
    expect(open.textContent!.trim()).toBe('chevron_right');
    expect(getComputedStyle(el.querySelector('.recent-table')!).backgroundColor).toBe('rgba(0, 0, 0, 0)');
  });

  // d4-rk-stats-mobile-level-select-crowds-chart
  it('Elo-Kopf: Lücke zwischen Titel und Level-Feld, Abstand zum Diagramm, am Handy bricht das Feld um', () => {
    const { el } = renderFull();
    const head = el.querySelector('.chart-card mat-card-header') as HTMLElement;
    const cs = getComputedStyle(head);
    expect(cs.flexWrap).toBe('wrap');
    expect(parseFloat(cs.columnGap)).toBeGreaterThanOrEqual(12);
    expect(parseFloat(cs.paddingBottom)).toBeGreaterThanOrEqual(8);
    const css = ((StatsComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('\n')
      .replace(/\[_ngcontent-%COMP%\]/g, '').replace(/\s+/g, ' ');
    expect(css).toMatch(/@media \(max-width: 599\.98px\) \{ ?\.chart-card \.level-field \{ ?width: 100%/);
  });
});

/** Sprachdatei wie im Browser laden (Karma liefert public/ unter / oder /base/). */
async function loadLang(lang: string): Promise<any> {
  for (const url of [`/i18n/${lang}.json`, `/base/i18n/${lang}.json`]) {
    const res = await fetch(url).catch(() => null);
    if (res?.ok) return res.json();
  }
  throw new Error('i18n ' + lang + ' nicht gefunden');
}

// d5-rk-stats-mobile-puzzle-label: „Puzzle 1049“ las sich wie eine Puzzle-Nummer — beschriftet ist die Wertung.
describe('stats.puzzleRating (d5)', () => {
  it('nennt die Wertung, nicht „Puzzle“', async () => {
    expect((await loadLang('en')).stats.puzzleRating).toBe('Rated {{rating}}');
    expect((await loadLang('de')).stats.puzzleRating).toBe('Wertung {{rating}}');
    for (const l of ['en', 'de', 'hr', 'hu']) {
      expect((await loadLang(l)).stats.puzzleRating).not.toMatch(/^(Puzzle|Zagonetka|Feladvány)/);
    }
  });
});

describe('StatsComponent d15 (Kontrast, Aktivitäts-Raster)', () => {
  const card = 'var(--mat-sys-surface-container-low)';
  for (const dark of [false, true]) {
    it(`Achsen, Wertungsbänder und Erklärsatz ≥ 4,5:1 (${dark ? 'dunkel' : 'hell'})`, () => {
      const was = setDarkTheme(dark);
      const done = mountWithComponentStyles(StatsComponent,
        ['y-axis', 'x-axis', 'band-lbl', 'muted'].map(c => `<span class="${c} p">1</span>`).join(''), card);
      try {
        document.querySelectorAll('.p').forEach(e => expect(textContrast(e)).withContext(e.className).toBeGreaterThanOrEqual(4.5));
      } finally { done(); setDarkTheme(was); }
    });
  }

  it('dunkel: mehr Versuche = heller, schwächste Stufe klar über der leeren Zelle, stärkste ≥ 3:1 zur Karte', () => {
    const was = setDarkTheme(true);
    TestBed.configureTestingModule({
      imports: [StatsComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' })],
    });
    const fixture = TestBed.createComponent(StatsComponent);
    try {
      fixture.detectChanges();
      const c = fixture.componentInstance;
      c.loading = false;
      c.stats = { totalAttempts: 3, solved: 2, accuracy: 66, currentStreak: 1, bestStreak: 2, puzzleElo: 1510 } as never;
      c.heatmap = [[0, 1, 2, 3, 4].map(level => ({ date: '2026-12-0' + (level + 1), count: level, level }))];
      fixture.detectChanges();
      const cells = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.hm-cell'));
      const ground = effectiveBackground(cells[0].closest('mat-card')!);
      const steps = cells.map(e => contrast(effectiveBackground(e), ground));
      for (let i = 1; i < steps.length; i++) expect(steps[i] / steps[i - 1]).withContext(`Stufe ${i}: ${steps}`).toBeGreaterThan(1.25);
      expect(steps[4]).toBeGreaterThanOrEqual(3);
    } finally { fixture.destroy(); setDarkTheme(was); }
  });
});

describe('StatsComponent d16 (Nullwerte, Zahlenspalten)', () => {
  function render() {
    TestBed.configureTestingModule({
      imports: [StatsComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' })],
    });
    const fixture = TestBed.createComponent(StatsComponent);
    fixture.detectChanges();
    const c = fixture.componentInstance;
    c.loading = false;
    return { fixture, c, el: fixture.nativeElement as HTMLElement };
  }

  it('Säule mit 0 gelösten Puzzles bleibt leer, 1 von 200 ist noch zu sehen', () => {
    const { fixture, c, el } = render();
    c.ratingBands = [{ from: 400, to: 599, attempts: 5, solved: 0 }, { from: 600, to: 799, attempts: 200, solved: 1 }, { from: 800, to: 999, attempts: 900, solved: 800 }];
    fixture.detectChanges();
    const [none, one] = Array.from(el.querySelectorAll('.band'));
    expect(none.querySelector('.band-fill')).toBeNull();
    expect(one.querySelector<HTMLElement>('.band-fill')!.getBoundingClientRect().height).toBeGreaterThanOrEqual(2);
  });

  it('Genauigkeit ohne Versuch „–“, mit Versuchen und 0 gelöst 0 %', () => {
    const { fixture, c, el } = render();
    const accuracy = () => Array.from(el.querySelectorAll('.cards .stat'))
      .find(s => s.textContent!.includes('stats.accuracy'))!.querySelector('.val')!.textContent!.replace(/\s/g, '');
    for (const mode of ['standard', 'course'] as const) {
      c.mode = mode;
      for (const [totalAttempts, text] of [[0, '–'], [4, '0%']] as const) {
        c.stats = c.courseStats = { totalAttempts, solved: 0, accuracy: 0, currentStreak: 0, bestStreak: 0, puzzleElo: 1500 } as never;
        fixture.detectChanges();
        expect(accuracy()).withContext(mode + totalAttempts).toBe(text);
      }
    }
  });

  it('„Letzte Puzzles“: Wertung, Δ Elo und Zeit rechtsbündig mit gleich breiten Ziffern, Kopf und Zellen', () => {
    const { fixture, c, el } = render();
    c.stats = { totalAttempts: 3, solved: 2, accuracy: 66, currentStreak: 1, bestStreak: 2, puzzleElo: 1510 } as never;
    c.recentRows = [{ rating: 905, solved: true, time: 64, attemptedAt: '2026-10-11T00:20:00Z', eloChange: -52, link: ['/puzzles', 1] }] as never;
    fixture.detectChanges();
    for (const col of ['rating', 'elo', 'time']) {
      const cells = el.querySelectorAll(`.recent-table .mat-column-${col}`);
      expect(cells.length).withContext(col).toBe(2);
      cells.forEach(x => {
        expect(getComputedStyle(x).textAlign).withContext(col).toBe('right');
        expect(getComputedStyle(x).fontVariantNumeric).withContext(col).toBe('tabular-nums');
      });
    }
  });
});
