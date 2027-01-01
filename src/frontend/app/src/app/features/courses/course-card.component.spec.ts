import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter, RouterLink } from '@angular/router';
import { By } from '@angular/platform-browser';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { OverlayContainer } from '@angular/cdk/overlay';
import { MatMenuTrigger } from '@angular/material/menu';
import { CourseCardComponent } from './course-card.component';
import { inFrame } from '../../testing/phone-frame';
import { useRealTranslations } from '../../testing/real-translations';
import { clickCenter, clickFreeSpot, expectWholeTileClickable, recordNavigation } from '../../testing/tile-hit';

describe('CourseCardComponent', () => {
  it('creates (template AOT-compiles + DI resolves)', async () => {
    await TestBed.configureTestingModule({
      imports: [CourseCardComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(CourseCardComponent);
    expect(fixture.componentInstance).toBeTruthy();
  });
});

/**
 * (!) am Kurs: ein veralteter Kurs, den der „Aktualisieren"-Knopf NICHT beheben kann, muss AM KURS
 * sichtbar sein — im Banner stand nur eine anonyme Zahl, man sah nie, welcher Kurs gemeint ist.
 */
describe('CourseCardComponent Showstopper-Markierung', () => {
  let lastFixture: { detectChanges(): void } | null = null;
  async function render(needsReimport: boolean, more: object = {}, canManageThemes = true): Promise<HTMLElement> {
    await TestBed.configureTestingModule({
      imports: [CourseCardComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(CourseCardComponent);
    fixture.componentInstance.course = {
      bookId: 1, displayName: 'Kurs', puzzleCount: 10, solvedCount: 0, progressPercent: 0,
      needsReimport, ...more,
    } as never;
    fixture.componentInstance.canManageThemes = canManageThemes;
    fixture.detectChanges();
    lastFixture = fixture;
    return fixture.nativeElement as HTMLElement;
  }

  // Gleichartige Übersichten (DESIGN 8, 30.11.2026): dieselbe Markierung wie an der Repertoire-Karte (app-stale-badge).
  it('zeigt das (!) neben dem Titel nur bei einem Kurs, der sich hier nicht aktualisieren lässt', async () => {
    const el = await render(true);
    expect(el.querySelector('.title-row app-stale-badge')).not.toBeNull();
    expect(el.querySelector('[class*="stale-chip"]')).toBeNull();
    TestBed.resetTestingModule();
    expect((await render(false)).querySelector('app-stale-badge')).toBeNull();
  });

  it('der Rat hängt an der Herkunft: Chessable → RepCheck, PGN-Datei → neu hochladen', async () => {
    const label = (el: HTMLElement) => el.querySelector('app-stale-badge button')!.getAttribute('aria-label');
    expect(label(await render(true, { isChessableImport: true }))).toBe('reprocess.itemNeedsReimport.courses');
    TestBed.resetTestingModule();
    expect(label(await render(true))).toBe('reprocess.itemNeedsReimport.coursesPgn');
  });

  it('fremder Kurs (weder Besitzer noch Admin): eigener Text ohne Rat zum Neu-Holen', async () => {
    const el = await render(true, { isChessableImport: true }, false);
    expect(el.querySelector('app-stale-badge button')!.getAttribute('aria-label')).toBe('reprocess.itemNeedsReimport.coursesForeign');
  });

  it('das Abzeichen steht vorn in der Unterzeile, ohne Trennpunkt danach und mit Abstand zum Balken', async () => {
    const el = await render(false, { isCalculation: true, calcPoints: 1, calcMaxPoints: 5, difficulty: 'Leicht' });
    const meta = el.querySelector('.card-meta')!;
    const chip = meta.querySelector('.theme-chip')!, count = meta.querySelector(':scope > span:not(.theme-chips)')!;
    expect(meta.firstElementChild!.getAttribute('role')).toBe('group');
    expect(count.textContent).toContain('courses.puzzleCount');
    const gap = count.getBoundingClientRect().left - chip.getBoundingClientRect().right;
    expect(gap).toBeGreaterThanOrEqual(5);
    expect(gap).toBeLessThanOrEqual(8);
    expect(el.querySelector('.progress-row')!.getBoundingClientRect().top - chip.getBoundingClientRect().bottom).toBeGreaterThanOrEqual(6);
  });
});

/** UI-Sweep v1 (v1-rk-falsche-mehrzahl-puzzles): „1 Puzzle" statt „1 Puzzles" (DESIGN 5.13, Schlüsselpaar …/…One). */
describe('CourseCardComponent Puzzle-Anzahl', () => {
  afterEach(() => TestBed.resetTestingModule());
  async function meta(puzzleCount: number): Promise<string> {
    await TestBed.configureTestingModule({
      imports: [CourseCardComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'de' })],
    }).compileComponents();
    const t = TestBed.inject(TranslateService);
    t.setTranslation('de', { courses: { puzzleCount: '{{count}} Puzzles', puzzleCountOne: '{{count}} Puzzle' } });
    t.use('de');
    const fixture = TestBed.createComponent(CourseCardComponent);
    fixture.componentInstance.course = { bookId: 1, displayName: 'Kurs', puzzleCount, solvedCount: 0, progressPercent: 0 } as never;
    fixture.detectChanges();
    return (fixture.nativeElement as HTMLElement).querySelector('.card-meta')?.textContent ?? '';
  }

  it('Einzahl bei genau einem Puzzle, sonst Mehrzahl', async () => {
    const one = await meta(1);
    expect(one).toContain('1 Puzzle');
    expect(one).not.toContain('1 Puzzles');
    TestBed.resetTestingModule();
    expect(await meta(7)).toContain('7 Puzzles');
  });
});

/**
 * Kapitel-Primäraktion: der Play-Knopf startet im zuletzt genutzten Kursmodus
 * (die Alternativen liegen im ⋮-Menü der Zeile).
 */
describe('CourseCardComponent Kapitel-Modus', () => {
  function make(lastMode: string | null): CourseCardComponent {
    const c = new CourseCardComponent();
    c.course = { bookId: 1, lastMode } as never;
    return c;
  }

  it('nimmt den letzten Modus des Kurses, sonst sequenziell', () => {
    expect(make('random').chapterMode).toBe('random');
    expect(make('sequential').chapterMode).toBe('sequential');
    expect(make(null).chapterMode).toBe('sequential');
    expect(make('quatsch').chapterMode).toBe('sequential');
  });

  it('der Tooltip nennt den Modus', () => {
    expect(make('random').startChapterTooltip).toBe('courses.startChapterRandom');
    expect(make(null).startChapterTooltip).toBe('courses.startChapterSequential');
  });
});

/**
 * Kalkulationsbuch (Book.IsCalculation): dort gibt es keine Lösung, also auch kein
 * sequenziell/zufällig — die Karte führt in den Kalkulations-Modus und lässt die
 * Kapitel-Modi weg (die Kapitel sind dort nur Sprungliste IM Modus).
 */
describe('CourseCardComponent Kalkulationsbuch', () => {
  /** Ziele aller routerLink-Knöpfe/Links der Karte (routerLink an einem <button> rendert kein href). */
  async function render(isCalculation: boolean): Promise<{ targets: string[]; html: string }> {
    await TestBed.configureTestingModule({
      imports: [CourseCardComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(CourseCardComponent);
    fixture.componentInstance.course = {
      bookId: 42, displayName: 'Rechnen üben', puzzleCount: 12, solvedCount: 3,
      progressPercent: 25, lastMode: null, isOwned: true, isPinned: false, isCalculation,
    } as never;
    fixture.detectChanges();
    const targets = fixture.debugElement.queryAll(By.directive(RouterLink))
      .map(d => d.injector.get(RouterLink).urlTree?.toString() ?? '')
      .filter(Boolean);
    return { targets, html: (fixture.nativeElement as HTMLElement).innerHTML };
  }

  afterEach(() => TestBed.resetTestingModule());

  it('führt in den Kalkulations-Modus statt in den Solver', async () => {
    const { targets, html } = await render(true);
    expect(targets).toContain('/courses/42/calc');
    expect(targets).not.toContain('/courses/42/sequential');
    expect(targets).not.toContain('/courses/42/random');
    expect(html).toContain('courses.calculate');       // Beschriftung des Knopfes
    expect(html).not.toContain('chapters-block');      // keine Kapitel-Modi
  });

  it('normale Kurse behalten sequenziell/zufällig + Kapitel', async () => {
    const { targets, html } = await render(false);
    expect(targets).toContain('/courses/42/sequential');
    expect(targets).toContain('/courses/42/random');
    expect(targets).not.toContain('/courses/42/calc');
    expect(html).toContain('chapters-block');
  });

  /** Text des geöffneten ⋮-Menüs der Karte (mat-menu rendert erst beim Öffnen, im CDK-Overlay). */
  async function menuText(isCalculation: boolean): Promise<string> {
    await TestBed.configureTestingModule({
      imports: [CourseCardComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(CourseCardComponent);
    fixture.componentInstance.course = {
      bookId: 42, displayName: 'Rechnen üben', puzzleCount: 12, solvedCount: 3,
      progressPercent: 25, lastMode: null, isOwned: true, isPinned: false, isCalculation,
    } as never;
    fixture.detectChanges();
    const trigger = fixture.debugElement.query(By.directive(MatMenuTrigger)).injector.get(MatMenuTrigger);
    trigger.openMenu();
    fixture.detectChanges();
    await fixture.whenStable();
    return TestBed.inject(OverlayContainer).getContainerElement().textContent ?? '';
  }

  it('bietet beim Kalkulationsbuch weder PGN-Download noch „In Repertoire umwandeln" an', async () => {
    // Beide holen das Roh-PGN aller Wochen (samt Lösung) — der Server sperrt sie dort (404).
    const text = await menuText(true);
    expect(text).toContain('courses.detail.open');            // Menü ist wirklich offen
    expect(text).not.toContain('common.downloadLines');
    expect(text).not.toContain('common.downloadTree');
    expect(text).not.toContain('courses.convertToRepertoireTooltip');
  });

  it('normale Kurse behalten PGN-Download und Umwandeln', async () => {
    const text = await menuText(false);
    expect(text).toContain('common.downloadLines');
    expect(text).toContain('common.downloadTree');
    expect(text).toContain('courses.convertToRepertoireTooltip');
  });
});

/**
 * Punkte der Selbstbewertung: eine nackte Summe ist ohne die Zahl der Stellungen nicht lesbar —
 * die Karte nennt deshalb IMMER auch das erreichbare Maximum.
 */
describe('CourseCardComponent Kalkulations-Punkte', () => {
  function make(course: Record<string, unknown>): CourseCardComponent {
    const c = new CourseCardComponent();
    c.course = course as never;
    return c;
  }

  it('nennt die Punkte mit ihrem Maximum', () => {
    expect(make({ isCalculation: true, calcPoints: 14, calcMaxPoints: 24 }).calcScore).toBe('14 / 24');
  });

  it('rechnet das Maximum aus den Stellungen, wenn der Server keins liefert (4 je Stellung)', () => {
    expect(make({ isCalculation: true, calcPoints: 3, puzzleCount: 6 }).calcScore).toBe('3 / 24');
  });

  it('zeigt nichts bei einem normalen Kurs — dort gibt es nichts zu bewerten', () => {
    expect(make({ isCalculation: false, calcPoints: 5, puzzleCount: 3 }).calcScore).toBe('');
    expect(make({ isCalculation: true, calcPoints: null, puzzleCount: 3 }).calcScore).toBe('');
  });

  it('unterscheidet „bewertet, aber 0 Punkte" von „kein Kalkulationsbuch"', () => {
    expect(make({ isCalculation: true, calcPoints: 0, puzzleCount: 2 }).calcScore).toBe('0 / 8');
  });
});

/**
 * Kurs-Übersetzung (0.549.0): die Kapitelliste der Karte zeigt die ÜBERSETZUNG (`label`), sonst das
 * Original — geroutet wird weiter über den Index.
 */
describe('CourseCardComponent Kapitelnamen (label ?? name)', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('zeigt das Label, fällt aufs Original und auf „ohne Kapitel" zurück', async () => {
    await TestBed.configureTestingModule({
      imports: [CourseCardComponent],
      providers: [provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const fixture = TestBed.createComponent(CourseCardComponent);
    fixture.componentInstance.course = {
      bookId: 42, displayName: 'K', puzzleCount: 5, solvedCount: 0, progressPercent: 0, lastMode: null,
      isOwned: false, isPinned: false,
    } as never;
    fixture.componentInstance.expanded = true;
    fixture.componentInstance.chapters = [
      { index: 0, name: "King's Indian", label: 'Königsindisch', puzzleCount: 3, solvedCount: 0, progressPercent: 0, infoCount: 0 },
      { index: 1, name: 'Endgames', label: null, puzzleCount: 2, solvedCount: 0, progressPercent: 0, infoCount: 0 },
      { index: 2, name: null, puzzleCount: 1, solvedCount: 0, progressPercent: 0, infoCount: 0 },
    ];
    fixture.detectChanges();
    const names = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.chapter-name'))
      .map(e => e.textContent?.trim());
    expect(names).toEqual(['Königsindisch', 'Endgames', 'courses.noChapter']);
    const c = fixture.componentInstance;
    expect(c.chapterName({ index: 0, name: 'A', label: 'B', puzzleCount: 0, solvedCount: 0, progressPercent: 0, infoCount: 0 })).toBe('B');
  });
});

/** UI-Sweep 2026-10-11 (r2-rp-taktik-chip, r2-rp-empty-course): Themen-Chips nur für gesetzte Themen,
 *  Kalkulationsbücher als „Kalkulation"; Kurse ohne Quiz-Linie bekommen einen Leerzustand. */
describe('CourseCardComponent Themen-Chip + Leerzustand', () => {
  function make(course: Record<string, unknown>): CourseCardComponent {
    const c = new CourseCardComponent();
    c.course = { puzzleCount: 5, themes: ['tactics'], ...course } as never;
    return c;
  }

  it('die Vorgabe „nur Taktik" bekommt keinen Chip, gesetzte Themen schon', () => {
    expect(make({}).themeChipKeys).toEqual([]);
    expect(make({ themes: [] }).themeChipKeys).toEqual([]);
    expect(make({ themes: ['opening'] }).themeChipKeys).toEqual(['trainingGoals.theme.opening']);
    expect(make({ themes: ['endgame', 'tactics'] }).themeChipKeys)
      .toEqual(['trainingGoals.theme.endgame', 'trainingGoals.theme.tactics']);
  });

  it('Kalkulationsbücher heißen „Kalkulation"', () => {
    expect(make({ isCalculation: true, themes: ['opening'] }).themeChipKeys).toEqual(['courses.kindCalculation']);
  });

  it('erkennt Kurse ohne Quiz-Linie und ob es Partien zum Durchsehen gibt', () => {
    expect(make({}).isEmptyQuiz).toBeFalse();
    expect(make({ puzzleCount: 0 }).isEmptyQuiz).toBeTrue();
    expect(make({ puzzleCount: 0, isCalculation: true }).isEmptyQuiz).toBeFalse();
    expect(make({ puzzleCount: 0, infoLineCount: 3 }).hasInfoLines).toBeTrue();
    expect(make({ puzzleCount: 0 }).hasInfoLines).toBeFalse();
  });
});

/** UI-Sweep 2026-10-11 (d2-rk-course-card-aktionen): Aktionszeile sitzt in jeder Karte unten bündig (DESIGN 5.2). */
describe('CourseCardComponent Aktionszeile unten', () => {
  it('Inhalt wächst, die Aktionszeile schiebt sich nach unten', async () => {
    await TestBed.configureTestingModule({
      imports: [CourseCardComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const fixture = TestBed.createComponent(CourseCardComponent);
    fixture.componentInstance.course = { bookId: 1, displayName: 'Kurs', puzzleCount: 10, solvedCount: 0, progressPercent: 0 } as never;
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(getComputedStyle(el.querySelector('mat-card-content')!).flexGrow).toBe('1');
    const css = ((CourseCardComponent as any).ɵcmp.styles as string[]).join('\n').replace(/\s+/g, ' ');
    expect(css).toMatch(/\.action-row[^{]*\{[^}]*margin-top: auto/);
  });
});

/** UI-Sweep z1 (z1-rk-course-card-buendig): einzeiliger Titel, Fortschritt unten im Inhalt. */
describe('CourseCardComponent bündig', () => {
  it('kürzt den Titel einzeilig mit „…" (voller Titel im title) und schiebt den Fortschritt nach unten', async () => {
    await TestBed.configureTestingModule({
      imports: [CourseCardComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const fixture = TestBed.createComponent(CourseCardComponent);
    const long = 'Capablanca – Chess Fundamentals, ein sehr langer Titel über mehrere Zeilen';
    fixture.componentInstance.course = { bookId: 1, displayName: long, puzzleCount: 10, solvedCount: 2, progressPercent: 20 } as never;
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    const title = el.querySelector('.card-title') as HTMLElement;
    expect(title.getAttribute('title')).toBe(long);
    const cs = getComputedStyle(title);
    expect(cs.whiteSpace).toBe('nowrap');
    expect(cs.textOverflow).toBe('ellipsis');
    expect(getComputedStyle(el.querySelector('mat-card-content') as HTMLElement).flexDirection).toBe('column');
    el.remove();
  });
});

/** d12-rk-kurskarte-stale-badge-am-rand: das (!) steht 8 px hinter einem kurzen Titel, nicht am Kartenrand. */
describe('CourseCardComponent: (!) direkt hinter dem Titel', () => {
  it('Abstand Titelende → Markierung ≤ 8 px, auch bei kurzem Titel in breiter Karte', async () => {
    await TestBed.configureTestingModule({
      imports: [CourseCardComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const fixture = TestBed.createComponent(CourseCardComponent);
    fixture.componentInstance.course = { bookId: 1, displayName: 'Basic Endgames', puzzleCount: 10, solvedCount: 2,
      progressPercent: 20, needsReimport: true } as never;
    const el: HTMLElement = fixture.nativeElement;
    el.style.display = 'block'; el.style.width = '420px';
    document.body.appendChild(el);
    try {
      fixture.detectChanges();
      const title = el.querySelector('.card-title') as HTMLElement;
      const badge = el.querySelector('app-stale-badge') as HTMLElement;
      expect(badge).not.toBeNull();
      const gap = badge.getBoundingClientRect().left - title.getBoundingClientRect().right;
      expect(gap).toBeGreaterThanOrEqual(0);
      expect(gap).toBeLessThanOrEqual(8.5);
    } finally { el.remove(); }
  });
});

/**
 * Ganze Karte klickbar (DESIGN 5.2): die Fläche gehört dem Titel-Link (Kurs-Detailseite); Start-Knöpfe, ⋮, Hinweis-Chip,
 * verknüpfter Kurs und der aufgeklappte Kapitelblock bleiben eigene Ziele. Treffertest am gerenderten Element.
 */
describe('CourseCardComponent: ganze Karte klickbar', () => {
  afterEach(() => TestBed.resetTestingModule());

  async function render(expanded: boolean) {
    await TestBed.configureTestingModule({
      imports: [CourseCardComponent],
      providers: [provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const fixture = TestBed.createComponent(CourseCardComponent);
    const c = fixture.componentInstance;
    c.course = {
      bookId: 7, displayName: 'Woodpecker-Methode: 1128 Aufgaben mit einem langen Titel', puzzleCount: 12, solvedCount: 3,
      progressPercent: 25, needsReimport: true, linkedBookId: 9, linkedDisplayName: 'Teil 2', difficulty: 'Mittel',
      isOwned: true, isPinned: false, lastMode: null,
    } as never;
    c.expanded = expanded;
    c.chapters = [{ index: 0, name: 'Gabeln', label: null, puzzleCount: 12, solvedCount: 3, progressPercent: 25, infoCount: 2 }];
    fixture.detectChanges();
    const went = recordNavigation();
    const card = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('mat-card.course-card')!;
    return { fixture, card, went, title: card.querySelector<HTMLElement>('a.card-title')! };
  }

  it('Fläche, Angaben und Fortschritt treffen den Titel-Link; Knöpfe, ⋮, (!) und Verknüpfung treffen sich selbst', async () => {
    const { card, title, went } = await render(false);
    expect(title.getAttribute('href')).toBe('/courses/7');
    expectWholeTileClickable(card, title);
    clickFreeSpot(card, title);
    clickCenter(card.querySelector('.card-meta')!);
    clickCenter(card.querySelector('.progress-label')!);
    expect(went()).toEqual(['/courses/7', '/courses/7', '/courses/7']);
  });

  it('Nebenelemente lösen nur ihre eigene Sache aus', async () => {
    const { fixture, card, went } = await render(false);
    const [sequential, random] = Array.from(card.querySelectorAll<HTMLElement>('.primary-actions button'));
    clickCenter(sequential);
    clickCenter(random);
    clickCenter(card.querySelector('a.linked-badge')!);
    expect(went()).toEqual(['/courses/7/sequential', '/courses/7/random', '/courses/9/sequential']);
    clickCenter(card.querySelector('app-stale-badge button')!);
    fixture.detectChanges();
    expect(went().length).withContext('(!) öffnet nicht die Kursseite').toBe(3);
    // d12: Offline-Schalter als Kartensymbol — löst nur sich selbst aus
    const offline = jasmine.createSpy('offlineToggle');
    fixture.componentInstance.offlineToggle.subscribe(offline);
    clickCenter(card.querySelector('.util-actions button.offline-toggle')!);
    expect(offline).toHaveBeenCalledTimes(1);
    expect(went().length).toBe(3);
    clickCenter(card.querySelector('.util-actions button:not(.offline-toggle)')!);
    fixture.detectChanges();
    expect(document.querySelectorAll('.mat-mdc-menu-item').length).withContext('⋮-Menü offen').toBeGreaterThan(3);
    const toggled = jasmine.createSpy('chaptersToggle');
    fixture.componentInstance.chaptersToggle.subscribe(toggled);
    clickCenter(card.querySelector('.chapters-toggle')!);
    expect(toggled).toHaveBeenCalledTimes(1);
    expect(went().length).toBe(3);
  });

  it('aufgeklappte Kapitel liegen über der Fläche: die Kapitelzeile öffnet nicht die Detailseite, ▶ startet das Kapitel', async () => {
    const { card, title, went } = await render(true);
    expectWholeTileClickable(card, title);
    clickCenter(card.querySelector('.chapter-name')!);
    clickCenter(card.querySelector('.chapter-label')!);
    expect(went()).toEqual([]);
    clickCenter(card.querySelector('.chapter-btns button')!);
    expect(went()).toEqual(['/courses/7/chapter/0/sequential']);
  });
});

/** d14: Tausendertrenner, eine Schrift für die Unterzeilen, „Der Reihe nach“ ungekürzt in schmalen Karten. */
describe('CourseCardComponent Design-Check d14', () => {
  async function render(over: Record<string, unknown> = {}, origin?: { chessable: boolean; owner: string }): Promise<HTMLElement> {
    await TestBed.configureTestingModule({
      imports: [CourseCardComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'de' })],
    }).compileComponents();
    await useRealTranslations('de');
    const fixture = TestBed.createComponent(CourseCardComponent);
    fixture.componentInstance.course = { bookId: 1, displayName: 'Kurs', puzzleCount: 1018, solvedCount: 0, progressPercent: 0, isOwned: true, ...over } as never;
    if (origin) fixture.componentInstance.origin = origin as never;
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('große Zahlen mit Tausendertrenner der App-Sprache', async () => {
    const el = await render();
    expect(el.querySelector('.card-meta')!.textContent).toContain('1.018 Puzzles');
    expect(el.querySelector('.progress-label')!.textContent!.replace(/\s+/g, '')).toContain('0/1.018');
  });

  it('ohne Aufgaben kein gesperrtes Offline-Symbol', async () => {
    expect((await render({ puzzleCount: 0 })).querySelector('.offline-toggle')).toBeNull();
  });

  it('mit Aufgaben steht das Offline-Symbol', async () => {
    expect((await render()).querySelector('.offline-toggle:not([disabled])')).not.toBeNull();
  });

  it('ein Studienbuch ohne Aufgaben lässt sich herunterladen wie auf der Kursseite, ein leerer Kurs nicht', async () => {
    const locked = async (over: Record<string, unknown>) => {
      TestBed.resetTestingModule();
      const el = await render(over);
      (el.querySelector('button.mat-mdc-menu-trigger') as HTMLButtonElement).click();
      await new Promise(r => setTimeout(r));
      const items = ['.download-lines', '.download-tree'].map(s => document.querySelector(`.cdk-overlay-container ${s}`) as HTMLButtonElement);
      return items.map(b => b.disabled);
    };
    expect(await locked({ puzzleCount: 0, infoLineCount: 3 })).toEqual([false, false]);
    expect(await locked({ puzzleCount: 0, infoLineCount: 0 })).toEqual([true, true]);
  });

  it('Herkunft und Satz ohne Aufgaben in der gemeinsamen Unterzeilen-Schrift', async () => {
    const el = await render({ puzzleCount: 0 }, { chessable: false, owner: 'anna' });
    const size = (s: string) => { const c = getComputedStyle(el.querySelector(s)!); return [c.fontSize, c.color]; };
    document.body.appendChild(el);
    expect(size('.origin-line')).toEqual(size('.card-meta'));
    expect(size('.empty-note')).toEqual(size('.card-meta'));
    el.remove();
  });

  it('am Touchgerät ist „Kapitel“ 44 px hoch, und der Fuß bleibt ohne Kapitel-Zeile gleich hoch', async () => {
    const foot = async (over: Record<string, unknown>) => {
      TestBed.resetTestingModule();
      const el = await render(over);
      el.style.cssText = 'display:block;width:350px';
      return inFrame(el, 1024, root => ({
        toggle: root.querySelector('.chapters-toggle')?.getBoundingClientRect().height,
        foot: root.querySelector('.card-footer')!.getBoundingClientRect().height,
      }), 844, true);
    };
    const withChapters = await foot({}), without = await foot({ isCalculation: true });
    expect(withChapters.toggle).toBeGreaterThanOrEqual(44);
    expect(without.toggle).toBeUndefined();
    expect(withChapters.foot).toBeCloseTo(without.foot, 0);
  });

  for (const [win, card] of [[360, 328], [390, 358], [648, 300], [760, 356], [1120, 350]]) {
    it(`Startknöpfe ungekürzt: Fenster ${win} px, Karte ${card} px`, async () => {
      const el = await render();
      el.style.cssText = `display:block;width:${card}px`;
      const over = inFrame(el, win, root => Array.from(root.querySelectorAll<HTMLElement>('.primary-actions button'))
        .map(b => b.querySelector('.mdc-button__label')!.getBoundingClientRect().right - b.getBoundingClientRect().right));
      expect(over.length).toBe(2);
      for (const o of over) expect(o).toBeLessThanOrEqual(-6);
    });
  }
});
