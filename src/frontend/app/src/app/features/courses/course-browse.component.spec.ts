import { NO_ERRORS_SCHEMA, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterLink, provideRouter } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { provideTranslateService, TranslatePipe } from '@ngx-translate/core';
import { CourseLanguageService } from './course-language.service';
import { of, throwError } from 'rxjs';
import { CourseBrowseComponent } from './course-browse.component';
import { BookPuzzleDto } from '../puzzles/puzzle.service';
import { CourseService } from './course.service';
import { PreferencesService } from '../../core/preferences.service';
import { SnackbarService } from '../../core/snackbar.service';
import { AuthService } from '../../core/auth.service';
import { FavoritesService } from '../../core/favorites.service';
import { WorksheetService } from '../worksheets/worksheet.service';

/**
 * Durchsehen-Ansicht: Gruppierung nach Kapitel, Kapitel-Filter, Orientierung, Linienwechsel. Lesen und Anmerken
 * prüft `line-view.spec.ts`, den Aufbau der Linie `course-reading.spec.ts`.
 */
describe('CourseBrowseComponent', () => {
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

  function line(over: Partial<BookPuzzleDto>): BookPuzzleDto {
    return {
      id: 0, lineId: 'l', bookFileName: 'b.pgn', round: '1', fen: START, moves: 'e2e4 e7e5',
      ...over,
    } as BookPuzzleDto;
  }

  function build(
    puzzles: BookPuzzleDto[],
    chapterIndex: number | null = null,
    chapters: any[] = [],
    opts: { status?: { solvedIds: number[]; failedIds: number[] }; favorites?: any[]; loggedIn?: boolean; dialog?: any; favService?: any; marks?: number[]; setMark?: any; course?: Record<string, unknown> } = {},
  ): CourseBrowseComponent {
    const route: any = { snapshot: { paramMap: { get: (k: string) => k === 'bookId' ? '5' : (k === 'chapterIndex' ? (chapterIndex == null ? null : String(chapterIndex)) : null) } } };
    const courseService: any = {
      getBookPuzzles: () => of(puzzles),
      getChapters: () => of(chapters),
      getLineStatus: () => of(opts.status ?? { solvedIds: [], failedIds: [] }),
      getFlashcardMarks: () => of({ lineIds: opts.marks ?? [] }),
      setFlashcardMark: opts.setMark ?? (() => of({ marked: true })),
      ...opts.course,
    };
    const auth: any = { isLoggedIn: opts.loggedIn ?? true };
    const favorites: any = opts.favService ?? { list: () => of(opts.favorites ?? []), add: () => of(true), remove: () => of(false) };
    const dialog: any = opts.dialog ?? { open: () => {} };
    const worksheets: any = { sendAndNotify: jasmine.createSpy('sendAndNotify') };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [{ provide: AuthService, useValue: { isLoggedIn: false } }, provideHttpClient(), provideHttpClientTesting(), provideTranslateService()] });
    const comp = TestBed.runInInjectionContext(() => new CourseBrowseComponent(
      route, {} as any, courseService, { info: () => {} } as any, { instant: (k: string) => k } as any,
      auth, favorites, dialog, worksheets,
      new CourseLanguageService({ currentLang: () => 'de', getFallbackLang: () => 'en' } as any),
    ));
    comp.ngOnInit();
    return comp;
  }

  it('lädt persistente Flashcard-Marks und toggelt optimistisch über den Service', () => {
    const setMark = jasmine.createSpy('setMark').and.returnValue(of({ marked: true }));
    const comp = build([line({ id: 1 }), line({ id: 2 })], null, [], { marks: [2], setMark });
    expect([...comp.marked]).toEqual([2]);

    comp.toggleMark({ id: 1 }, new Event('click'));
    expect(comp.marked.has(1)).toBeTrue();
    expect(setMark).toHaveBeenCalledWith(5, 1, true);

    comp.toggleMark({ id: 2 }, new Event('click'));
    expect(comp.marked.has(2)).toBeFalse();
    expect(setMark).toHaveBeenCalledWith(5, 2, false);
  });

  it('rollt die Markierung bei Server-Fehler zurück', () => {
    const setMark = jasmine.createSpy('setMark').and.returnValue(throwError(() => new Error('down')));
    const comp = build([line({ id: 1 })], null, [], { setMark });
    comp.toggleMark({ id: 1 }, new Event('click'));
    expect(comp.marked.has(1)).toBeFalse();   // optimistisch gesetzt, nach Fehler zurückgenommen
  });

  it('loads all lines and groups them by chapter, selecting the first', () => {
    const comp = build([
      line({ id: 1, chapter: 'Intro' }),
      line({ id: 2, chapter: 'Intro' }),
      line({ id: 3, chapter: 'Tactics' }),
    ]);
    expect(comp.lines.length).toBe(3);
    expect(comp.groups.map(g => g.name)).toEqual(['Intro', 'Tactics']);
    expect(comp.groups[0].lines.length).toBe(2);
    expect(comp.selected?.id).toBe(1);
    expect(comp.reading.line().moves.map(m => m.san)).toEqual(['e4', 'e5']);
  });

  // Falz-Runde 16.10.: einspaltig (Handy 16–27 Bildschirme) sind die Kapitel Aufklapper
  it('einspaltig: nur das Kapitel der Auswahl ist offen, Tippen klappt um, Springen öffnet das Zielkapitel', () => {
    const comp = build([
      line({ id: 1, chapter: 'Intro' }), line({ id: 2, chapter: 'Intro' }),
      line({ id: 3, chapter: 'Tactics' }), line({ id: 4, chapter: 'Endgames' }),
    ]);
    (comp as unknown as { foldChapters: () => boolean }).foldChapters = signal(true);
    const [intro, tactics, endgames] = comp.groups;
    expect(comp.chapterLinesShown(intro).map(l => l.id)).toEqual([1, 2]);
    expect(comp.chapterLinesShown(tactics)).toEqual([]);
    comp.toggleChapter(tactics);
    expect(comp.isChapterOpen(tactics)).toBeTrue();
    expect(comp.isChapterOpen(intro)).toBeTrue();
    comp.toggleChapter(intro);
    expect(comp.isChapterOpen(intro)).toBeFalse();
    comp.selectLine(comp.lines[3]);                     // z. B. „Nächste Linie" ins zugeklappte Kapitel
    expect(comp.isChapterOpen(endgames)).toBeTrue();
  });

  it('breit (zweispaltig) bleiben alle Kapitel offen', () => {
    const comp = build([line({ id: 1, chapter: 'Intro' }), line({ id: 3, chapter: 'Tactics' })]);
    (comp as unknown as { foldChapters: () => boolean }).foldChapters = signal(false);
    expect(comp.groups.every(g => comp.isChapterOpen(g))).toBeTrue();
  });

  it('filters to a single chapter when a chapter index is given', () => {
    const comp = build(
      [line({ id: 1, chapter: 'Intro' }), line({ id: 2, chapter: 'Tactics' }), line({ id: 3, chapter: 'Tactics' })],
      1,
      [{ index: 0, name: 'Intro' }, { index: 1, name: 'Tactics' }],
    );
    expect(comp.chapterName).toBe('Tactics');
    expect(comp.lines.map(l => l.id)).toEqual([2, 3]);
  });

  // Delta-Review 2026-11-09, F1-014: Ladefehler zeigten „keine Linien“, ein Kapitel-Fehler das ganze Buch.
  it('Linien laden nicht → Ladefehler statt Leerzustand; Wiederholen lädt neu', () => {
    let fail = true;
    const comp = build([], null, [], { course: {
      getBookPuzzles: () => fail ? throwError(() => ({ status: 500 })) : of([line({ id: 1 })]),
    } });
    expect(comp.loading).toBeFalse();
    expect(comp.loadError).not.toBeNull();
    fail = false;
    comp.retryLoad();
    expect(comp.loadError).toBeNull();
    expect(comp.lines.map(l => l.id)).toEqual([1]);
  });

  it('Kapitel nicht auflösbar → Ladefehler statt aller Linien des Buchs', () => {
    const comp = build([line({ id: 1, chapter: 'Intro' }), line({ id: 2, chapter: 'Tactics' })], 1, [],
      { course: { getChapters: () => throwError(() => ({ status: 503 })) } });
    expect(comp.loadError).not.toBeNull();
    expect(comp.lines).toEqual([]);
  });

  it('Schwarz am Zug: das Brett steht andersherum', () => {
    expect(build([line({ id: 1 })]).orientation).toBe('white');
    expect(build([line({ id: 1, fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 23', moves: 'e7e5' })]).orientation).toBe('black');
  });

  it('der Kommentar einer von Hand eingefügten Stellung ist zu lesen', () => {
    expect(build([line({ id: 1, moves: '', comment: 'Matt in 1' })]).reading.line().intro).toBe('Matt in 1');
  });

  it('die Rundenangabe wiederholt nicht die Nummer der Linie', () => {
    const comp = build([line({ id: 1, round: '1' }), line({ id: 2, round: '7.3' })]);
    expect(comp.lines.map(l => comp.lineLabel(l))).toEqual([null, '7.3']);
  });

  it('Muster-Diagramm ohne König: ansehen ja, darauf ziehen und speichern nein', () => {
    const comp = build([line({ id: 1, fen: '8/5pp1/6P1/8/8/8/8/7R w - - 0 1', moves: 'h1h8 g6f7' }), line({ id: 2 })]);
    expect([comp.playable, comp.store()!.state()]).toEqual([false, null]);
    comp.nextLine();
    expect(comp.playable).toBeTrue();
  });

  it('Aufgabenblatt: Stellung auf dem Brett mit dem Rest der Kurslinie; in einer Variante ohne Lösung', () => {
    const comp = build([line({ id: 4, moves: 'e2e4 e7e5 g1f3', moveComments: { '0': 'Auch 1. d4 geht.' } })]);
    const sent = () => ((comp as any).worksheets.sendAndNotify as jasmine.Spy).calls.mostRecent().args[1][0];
    comp.reading.goTo(0, 0);
    comp.sendPositionToWorksheet(null);
    expect([sent().orientation, sent().solutionMoves, sent().sourceId]).toEqual(['black', 'e7e5 g1f3', 4]);
    comp.reading.down(comp.splitComment);
    comp.sendPositionToWorksheet(null);
    expect([sent().fen.split(' ')[0], sent().solutionMoves]).toEqual(['rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR', '']);
  });

  it('spielt die Linie ab und hält an, sobald man selbst blättert', fakeAsync(() => {
    const comp = build([line({ id: 1, moves: 'e2e4 e7e5 g1f3 b8c6' })]);
    comp.toggleAutoplay();
    tick(2200);
    expect([comp.reading.index(), comp.autoplay()]).toEqual([1, true]);
    comp.reading.goTo(0, 0);
    tick(1100);
    expect([comp.reading.index(), comp.autoplay()]).toEqual([0, false]);
  }));

  it('reports per-line status (solved ✓ / failed ✗ / none) from the loaded line status', () => {
    const comp = build(
      [line({ id: 1 }), line({ id: 2 }), line({ id: 3 })],
      null, [],
      { status: { solvedIds: [1], failedIds: [2] } },
    );
    expect(comp.lineStatus(line({ id: 1 }))).toBe('solved');
    expect(comp.lineStatus(line({ id: 2 }))).toBe('failed');
    expect(comp.lineStatus(line({ id: 3 }))).toBe('none');
  });

  it('marks favorited lines and toggles them optimistically', () => {
    const add = jasmine.createSpy('add').and.returnValue(of(true));
    const remove = jasmine.createSpy('remove').and.returnValue(of(false));
    const favService = { list: () => of([{ source: 'Book', puzzleId: 1 }]), add, remove };
    const comp = build([line({ id: 1 }), line({ id: 2 })], null, [], { favService });

    expect(comp.isFavorite(line({ id: 1 }))).toBe(true);
    expect(comp.isFavorite(line({ id: 2 }))).toBe(false);

    comp.toggleFavorite(line({ id: 2 }), { stopPropagation: () => {} } as any);
    expect(comp.isFavorite(line({ id: 2 }))).toBe(true); // optimistic
    expect(add).toHaveBeenCalledWith('book', 2);

    comp.toggleFavorite(line({ id: 1 }), { stopPropagation: () => {} } as any);
    expect(comp.isFavorite(line({ id: 1 }))).toBe(false);
    expect(remove).toHaveBeenCalledWith('book', 1);
  });

  it('opens the share dialog for a single line with a book deep-link', () => {
    const open = jasmine.createSpy('open');
    const comp = build([line({ id: 7 })], null, [], { dialog: { open } });
    comp.shareLine(line({ id: 7 }), { stopPropagation: () => {} } as any);
    expect(open).toHaveBeenCalled();
    const data = open.calls.mostRecent().args[1].data;
    expect(data.url).toContain('/puzzles/book/7?single=1');
    expect(data.source).toBe('book');
    expect(data.puzzleId).toBe(7);
  });

  it('navigates between lines', () => {
    const comp = build([line({ id: 1 }), line({ id: 2 }), line({ id: 3 })]);
    expect(comp.selectedIndex).toBe(0);
    comp.nextLine();
    expect(comp.selected?.id).toBe(2);
    comp.prevLine();
    expect(comp.selected?.id).toBe(1);
    comp.prevLine(); // clamp at start
    expect(comp.selected?.id).toBe(1);
  });

  describe('Sprache der Kommentare (Kurs-Übersetzung)', () => {
    beforeEach(() => localStorage.removeItem('rookhub_course_lang'));
    afterEach(() => localStorage.removeItem('rookhub_course_lang'));

    function withLang(puzzlesFor: (lang: string | null | undefined) => BookPuzzleDto[], chapterIndex: number | null = null,
                      chapters: any[] = []) {
      const langs: (string | null | undefined)[] = [];
      const route: any = { snapshot: { paramMap: { get: (k: string) => k === 'bookId' ? '5' : (k === 'chapterIndex' ? (chapterIndex == null ? null : String(chapterIndex)) : null) } } };
      const courseService: any = {
        getBookPuzzles: (_id: number, lang?: string | null) => { langs.push(lang); return of(puzzlesFor(lang)); },
        getChapters: () => of(chapters),
        getLineStatus: () => of({ solvedIds: [], failedIds: [] }),
        getFlashcardMarks: () => of({ lineIds: [] }),
        getTranslations: () => of({ sourceLanguage: 'en', languages: [{ language: 'de', linesTranslated: 2, linesTotal: 2 }] }),
      };
      TestBed.configureTestingModule({ providers: [{ provide: AuthService, useValue: { isLoggedIn: false } }, provideHttpClient(), provideHttpClientTesting(), provideTranslateService()] });
      const comp = TestBed.runInInjectionContext(() => new CourseBrowseComponent(
        route, {} as any, courseService, { info: () => {} } as any,
        { instant: (k: string) => k } as any, { isLoggedIn: true } as any, { list: () => of([]) } as any, {} as any,
        { sendAndNotify: () => {} } as any,
        new CourseLanguageService({ currentLang: () => 'de', getFallbackLang: () => 'en' } as any),
      ));
      comp.ngOnInit();
      return { comp, langs };
    }

    it('lädt in der Oberflächensprache und zeigt Kapitel-/Titel-Labels (gruppiert wird über das Original)', () => {
      const { comp, langs } = withLang(() => [
        line({ id: 1, chapter: 'Openings', chapterLabel: 'Eröffnungen', title: 'Main', titleLabel: 'Haupt' }),
        line({ id: 2, chapter: 'Openings', chapterLabel: 'Eröffnungen' }),
        line({ id: 3, chapter: 'Endgames' }),
      ]);
      expect(langs).toEqual(['de']);
      expect(comp.groups.map(g => [g.name, g.label, g.lines.length])).toEqual([
        ['Openings', 'Eröffnungen', 2], ['Endgames', 'Endgames', 1],
      ]);
      expect(comp.lineTitle(comp.lines[0])).toBe('Haupt');
      expect(comp.lineTitle(comp.lines[2])).toBeNull();
      expect(comp.courseLang.languages({ bookId: 5 })).toEqual(['en', 'de']);
    });

    it('ohne Titel: die Rundenangabe nur, wenn sie nicht die Nummer davor wiederholt (Durchklicken 31.12.2026)', () => {
      const { comp } = withLang(() => [
        line({ id: 1, title: undefined, round: '1' }), line({ id: 2, title: undefined, round: '12.3' }), line({ id: 3, title: 'Haupt', round: '3' }),
      ]);
      expect(comp.lines.map(l => comp.lineLabel(l))).toEqual([null, '12.3', 'Haupt']);
    });

    it('Kapitel-Filter über den Schlüssel, Überschrift mit dem Label', () => {
      const { comp } = withLang(() => [
        line({ id: 1, chapter: 'Openings' }), line({ id: 2, chapter: 'Endgames' }),
      ], 0, [{ index: 0, name: 'Openings', label: 'Eröffnungen', puzzleCount: 1, solvedCount: 0, progressPercent: 0, infoCount: 0 }]);
      expect(comp.chapterName).toBe('Openings');
      expect(comp.chapterDisplay).toBe('Eröffnungen');
      expect(comp.lines.map(l => l.id)).toEqual([1]);
    });

    it('Sprachwechsel lädt neu und bleibt auf derselben Linie und demselben Zug', () => {
      const { comp, langs } = withLang(lang => [
        line({ id: 1 }),
        line({ id: 2, moves: 'e2e4 e7e5 g1f3', moveComments: { '1': lang === 'en' ? 'english' : 'deutsch' } }),
      ]);
      comp.selectLine(comp.lines[1]);
      comp.reading.goTo(0, 1);
      expect(comp.reading.move()?.comment).toBe('deutsch');
      comp.pickLanguage('en');
      expect(langs).toEqual(['de', 'en']);
      expect(comp.selected?.id).toBe(2);
      expect(comp.reading.index()).toBe(1);
      expect(comp.reading.move()?.comment).toBe('english');
    });
  });

  it('Tasten: Bild↓ und Umschalt+↓ wechseln immer die Linie, ↓ nur ohne Variante', () => {
    const comp = build([line({ id: 1, moveComments: { '-1': 'Instead 1.d4 is also good.' } }), line({ id: 2 }), line({ id: 3 })]);
    const press = (key: string, shiftKey = false) => { const e = new KeyboardEvent('keydown', { key, shiftKey, cancelable: true }); comp.onKeyDown(e); return e.defaultPrevented; };
    expect([press('ArrowDown'), comp.selected?.id]).withContext('die Variante gehört der Ansicht').toEqual([false, 1]);
    press('PageDown');
    expect(comp.selected?.id).toBe(2);
    press('ArrowDown');
    expect(comp.selected?.id).toBe(3);
    press('PageUp'); press('ArrowUp', true);
    expect(comp.selected?.id).toBe(1);
    comp.reading.down(comp.splitComment);
    expect([press('ArrowUp'), press('ArrowDown', true), comp.selected?.id]).withContext('Umschalt+↓ auch aus der Variante').toEqual([false, true, 2]);
  });

  // Codereview 2026-09-29 (F3-015): Pfeil runter im offenen Menue „An Aufgabenblatt" waehlte das Ziel UND sprang zur
  // naechsten Linie — Enter schickte dann die Stellung einer ANDEREN Linie aufs Blatt.
  it('arrow keys inside an open menu move the menu selection, not the line', () => {
    const comp = build([line({ id: 1 }), line({ id: 2 })]);
    const press = (target: EventTarget, handled = false) => {
      const e = new KeyboardEvent('keydown', { key: 'ArrowDown', cancelable: true });
      Object.defineProperty(e, 'target', { value: target });
      if (handled) e.preventDefault();      // MatMenu/ListKeyManager: preventDefault, aber kein stopPropagation
      comp.onKeyDown(e);
    };
    const overlay = document.createElement('div');
    overlay.className = 'cdk-overlay-container';
    const pane = document.createElement('div');
    pane.className = 'cdk-overlay-pane';
    const item = document.createElement('button');
    item.setAttribute('mat-menu-item', '');
    pane.appendChild(item);
    overlay.appendChild(pane);
    document.body.appendChild(overlay);
    try {
      press(item);
      press(item, true);
      press(document.body, true);
      expect(comp.selected?.id).toBe(1);
    } finally {
      overlay.remove();
    }
    press(document.body);                   // auf der Seite: naechste Linie wie gewohnt
    expect(comp.selected?.id).toBe(2);
  });
});

describe('CourseBrowseComponent Layout', () => {
  const css = ((CourseBrowseComponent as any).ɵcmp.styles as string[]).join('\n').replace(/\s+/g, ' ');
  // d5-rk-browse-linienzeile-tippziel-klein: am Handy/Touch Linienzeile, Kästchen-Trefferfläche und Herz/Teilen ≥ 44 px.
  it('gibt Linienzeilen am Handy/Touch 44-px-Tippziele', () => {
    const plain = css.replace(/\[_ngcontent-%COMP%\]/g, '').replace(/%NS%/g, '');
    const at = plain.indexOf('@media (pointer: coarse), (max-width: 599.98px)');
    expect(at).toBeGreaterThan(-1);
    const block = plain.slice(at, plain.indexOf('@media', at + 10) > 0 ? plain.indexOf('@media', at + 10) : undefined);
    expect(block).toMatch(/\.line-row \{ ?min-height: 44px/);
    expect(block).toMatch(/\.line-pick-hit \{[^}]*min-width: 44px;[^}]*min-height: 44px/);
    expect(block).toMatch(/\.line-action \{[^}]*width: 44px;[^}]*height: 44px;[^}]*--mdc-icon-button-state-layer-size: 44px/);
  });
  it('legt das Markier-Kästchen in ein Label als Trefferfläche (Tippen aufs Label markiert)', () => {
    TestBed.resetTestingModule();
    const setMark = jasmine.createSpy('setMark').and.returnValue(of({ marked: true }));
    TestBed.configureTestingModule({
      providers: [
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: { get: (k: string) => k === 'bookId' ? '5' : null } } } },
        { provide: Router, useValue: {} },
        { provide: CourseService, useValue: {
          getBookPuzzles: () => of([{ id: 7, lineId: 'l', bookFileName: 'b.pgn', round: '1', fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', moves: 'e2e4' }]),
          getChapters: () => of([]), getLineStatus: () => of({ solvedIds: [], failedIds: [] }),
          getFlashcardMarks: () => of({ lineIds: [] }), setFlashcardMark: setMark } },
        provideHttpClient(), provideHttpClientTesting(), { provide: PreferencesService, useValue: { boardTheme: 'brown', pieceSet: 'cburnett' } },
        { provide: SnackbarService, useValue: { info: () => {} } },
        { provide: AuthService, useValue: { isLoggedIn: false } },
        { provide: FavoritesService, useValue: { list: () => of([]) } },
        { provide: MatDialog, useValue: { open: () => {} } },
        { provide: WorksheetService, useValue: {} },
      ],
    });
    TestBed.overrideComponent(CourseBrowseComponent, { set: { imports: [CommonModule, TranslatePipe], schemas: [NO_ERRORS_SCHEMA] } });
    const fixture = TestBed.createComponent(CourseBrowseComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const hit = el.querySelector('.line-row label.line-pick-hit') as HTMLLabelElement;
    expect(hit).withContext('Label um das Kästchen').not.toBeNull();
    expect(hit.querySelector('input.line-pick')).not.toBeNull();
    hit.click();
    expect(setMark).toHaveBeenCalledTimes(1);
    TestBed.resetTestingModule();
  });

  it('Stellung ohne Züge: „Automatisch abspielen“ ist aus (Durchklicken 31.12.2026)', () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: { get: (k: string) => k === 'bookId' ? '5' : null } } } },
        { provide: Router, useValue: {} },
        { provide: CourseService, useValue: {
          getBookPuzzles: () => of([{ id: 7, lineId: 'l', bookFileName: 'b.pgn', round: '1', fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', moves: '' }]),
          getChapters: () => of([]), getLineStatus: () => of({ solvedIds: [], failedIds: [] }),
          getFlashcardMarks: () => of({ lineIds: [] }), setFlashcardMark: () => of({ marked: true }) } },
        provideHttpClient(), provideHttpClientTesting(), { provide: PreferencesService, useValue: { boardTheme: 'brown', pieceSet: 'cburnett' } },
        { provide: SnackbarService, useValue: { info: () => {} } },
        { provide: AuthService, useValue: { isLoggedIn: false } },
        { provide: FavoritesService, useValue: { list: () => of([]) } },
        { provide: MatDialog, useValue: { open: () => {} } },
        { provide: WorksheetService, useValue: {} },
      ],
    });
    TestBed.overrideComponent(CourseBrowseComponent, { set: { imports: [CommonModule, TranslatePipe], schemas: [NO_ERRORS_SCHEMA] } });
    const fixture = TestBed.createComponent(CourseBrowseComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const play = el.querySelector('button.autoplay') as HTMLButtonElement;
    expect(play.querySelector('mat-icon')!.textContent).toContain('play_arrow');
    expect(play.disabled).toBeTrue();
    TestBed.resetTestingModule();
  });

  // Delta-Review 2026-11-09, F1-016: role=listbox mit Kästchen/Knöpfen war ARIA-widrig, der Status nur ein aria-hidden-Symbol.
  it('Linienliste ohne listbox/option, gewählte Linie per aria-current, Status als Text (F1-016)', () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: { get: (k: string) => k === 'bookId' ? '5' : null } } } },
        { provide: Router, useValue: {} },
        { provide: CourseService, useValue: {
          getBookPuzzles: () => of([{ id: 7, lineId: 'l', bookFileName: 'b.pgn', round: '1', fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', moves: 'e2e4' }]),
          getChapters: () => of([]), getLineStatus: () => of({ solvedIds: [7], failedIds: [] }),
          getFlashcardMarks: () => of({ lineIds: [] }), setFlashcardMark: () => of({ marked: true }) } },
        provideHttpClient(), provideHttpClientTesting(), { provide: PreferencesService, useValue: { boardTheme: 'brown', pieceSet: 'cburnett' } },
        { provide: SnackbarService, useValue: { info: () => {} } },
        { provide: AuthService, useValue: { isLoggedIn: false } },
        { provide: FavoritesService, useValue: { list: () => of([]) } },
        { provide: MatDialog, useValue: { open: () => {} } },
        { provide: WorksheetService, useValue: {} },
      ],
    });
    TestBed.overrideComponent(CourseBrowseComponent, { set: { imports: [CommonModule, TranslatePipe], schemas: [NO_ERRORS_SCHEMA] } });
    const fixture = TestBed.createComponent(CourseBrowseComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[role="listbox"], [role="option"]')).toBeNull();
    const item = el.querySelector('.line-row button.line-item') as HTMLButtonElement;
    expect(item.getAttribute('aria-current')).toBe('true');
    expect(item.querySelector('.status-icon .sr-only')!.textContent!.trim()).toBe('courses.browse.solved');
    TestBed.resetTestingModule();
  });

  // Nutzerwunsch 29.11.: Linie → Linienübersicht des Kurses → Kursliste. Der Pfeil führt eine Stufe hoch zur Kursseite,
  // im Kapitel mit ?chapter= (dort aufgeklappt) — feste Route, trägt auch nach Direktaufruf.
  for (const [chapterIndex, href] of [[null, '/courses/5'], [2, '/courses/5?chapter=2']] as const) {
    it(`Zurück-Pfeil zeigt auf ${href}`, () => {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          provideRouter([]),
          provideTranslateService({ fallbackLang: 'en' }),
          { provide: ActivatedRoute, useValue: { snapshot: { paramMap: { get: (k: string) => k === 'bookId' ? '5'
            : (k === 'chapterIndex' && chapterIndex != null ? String(chapterIndex) : null) } } } },
          { provide: CourseService, useValue: {
            getBookPuzzles: () => of([]), getChapters: () => of([{ index: 2, name: 'Intro' }]),
            getLineStatus: () => of({ solvedIds: [], failedIds: [] }),
            getFlashcardMarks: () => of({ lineIds: [] }), setFlashcardMark: () => of({ marked: true }) } },
          provideHttpClient(), provideHttpClientTesting(), { provide: PreferencesService, useValue: { boardTheme: 'brown', pieceSet: 'cburnett' } },
          { provide: SnackbarService, useValue: { info: () => {} } },
          { provide: AuthService, useValue: { isLoggedIn: true } },
          { provide: FavoritesService, useValue: { list: () => of([]) } },
          { provide: MatDialog, useValue: { open: () => {} } },
          { provide: WorksheetService, useValue: {} },
        ],
      });
      TestBed.overrideComponent(CourseBrowseComponent, { set: { imports: [CommonModule, TranslatePipe, RouterLink], schemas: [NO_ERRORS_SCHEMA] } });
      const fixture = TestBed.createComponent(CourseBrowseComponent);
      fixture.detectChanges();
      const back = (fixture.nativeElement as HTMLElement).querySelector('a.back-btn') as HTMLAnchorElement;
      expect(back).withContext('Zurück-Pfeil als Link').not.toBeNull();
      expect(back.getAttribute('href')).toBe(href);
      TestBed.resetTestingModule();
    });
  }
});
