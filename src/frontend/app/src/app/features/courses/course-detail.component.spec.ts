import { Injector, runInInjectionContext } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { Observable, Subject, of, throwError } from 'rxjs';
import { CourseDetailComponent } from './course-detail.component';
import { CourseDetail, CourseLine, CourseManageChapter, CourseService } from './course.service';
import { CourseLanguageService } from './course-language.service';
import { CourseAuthoringApi } from './course-authoring-api';
import { CourseSolvedActions } from './course-solved.actions';
import { inFrame } from '../../testing/phone-frame';
import { useRealTranslations } from '../../testing/real-translations';
import { saveBookOffline } from '../puzzles/book-offline.util';
import { AuthService } from '../../core/auth.service';
import { mountWithComponentStyles, setDarkTheme, textContrast } from '../../testing/contrast';

/** Echte Sprachwahl mit fester Oberflächensprache — `getDetail` bekommt damit ein `lang`. */
function courseLang(ui = 'de'): CourseLanguageService {
  return new CourseLanguageService({ currentLang: () => ui, getFallbackLang: () => 'en' } as never);
}

function chapter(over: Partial<CourseManageChapter> = {}): CourseManageChapter {
  return {
    name: 'Kapitel 1', lineCount: 3, quizCount: 0, solvedCount: 1, progressPercent: 33,
    solverIndex: null, firstLineId: 11, ...over,
  };
}

function detail(over: Partial<CourseDetail> = {}): CourseDetail {
  return {
    bookId: 58, fileName: 'testnoel.pgn', displayName: 'TestNoel', description: null,
    difficulty: null, rating: null, minElo: null, maxElo: null, tags: null, themes: ['tactics'],
    kind: 'Puzzle', isCalculation: true, isPublic: false, publicSlug: null,
    isOwned: true, isShared: false, sharedByUsername: null, isPinned: false, canManage: true,
    puzzleCount: 3, solvedCount: 1, progressPercent: 33, totalLines: 3, infoLineCount: 3,
    lastMode: null, lastActivityAt: null, linkedBookId: null, linkedDisplayName: null,
    chapters: [chapter()], createdAt: '2026-07-28T08:00:00Z', updatedAt: '2026-07-28T08:00:00Z',
    ...over,
  };
}

function line(over: Partial<CourseLine> = {}): CourseLine {
  return {
    id: 11, lineId: 'testnoel.pgn:1', round: '1', title: null, chapter: 'Kapitel 1',
    fen: '8/8/8/4k3/8/8/4K3/8 w - - 0 1', comment: null, isInfoOnly: true, moveCount: 0, ...over,
  };
}

/**
 * Komponente ohne Template, mit Stub-Abhängigkeiten. `detailOver` verstellt das Detailbild des
 * mitzählenden Standard-Stubs — nötig, wo ein Test die Zahl der `getDetail`-Aufrufe prüft (ein
 * eigener `getDetail`-Stub in `api` protokolliert nicht mit).
 */
let linkResult: { ebookId: number | null; ebookTitle: string | null; linked: number; lines: number } =
  { ebookId: 5, ebookTitle: 'Woodpecker', linked: 1118, lines: 1128 };

function make(api: Record<string, unknown> = {}, dialogResult: unknown = false,
              detailOver: Partial<CourseDetail> = {},
              series: { calc?: Record<string, unknown>; calcEditions?: Record<string, unknown> } = {},
              query: Record<string, string> = {}, extra: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const warnings: string[] = [];
  /** Rückfrage (ConfirmService): antwortet sofort; Vorgabe „ja", ein Test stellt `answer` um. */
  const confirm: { answer: boolean; ask: jasmine.Spy } = { answer: true, ask: jasmine.createSpy('ask').and.callFake(() => of(confirm.answer)) };
  const courses = {
    getDetail: () => { calls.push('getDetail'); return of(detail(detailOver)); },
    getChapterLines: () => { calls.push('getChapterLines'); return of([line()]); },
    addLines: () => of({ added: 1, chapter: 'K', issues: [], totalLines: 1 }),
    deleteLine: () => { calls.push('deleteLine'); return of(undefined); },
    renameChapter: () => { calls.push('renameChapter'); return of({ updated: 2 }); },
    deleteChapter: () => { calls.push('deleteChapter'); return of({ deleted: 3 }); },
    resetChapter: () => { calls.push('resetChapter'); return of({ cleared: 1 }); },
    setCalculation: (_id: number, v: boolean) => { calls.push(`setCalculation:${v}`); return of({ isCalculation: v }); },
    reset: () => { calls.push('reset'); return of({}); },
    pinCourse: () => { calls.push('pinCourse'); return of(undefined); },
    unpinCourse: () => { calls.push('unpinCourse'); return of(undefined); },
    linkEbook: () => { calls.push('linkEbook'); return of(linkResult); },
    setSkipInfoLines: (_id: number, v: boolean) => { calls.push(`skipInfo:${v}`); return of({ skipInfoLines: v }); },
    downloadPgn: () => of(new Blob(['x'])),
    ...api,
  };
  const dialog = {
    open: () => { calls.push('dialog'); return { afterClosed: () => of(dialogResult) }; },
  };
  const calc = { getBook: () => of({ chapters: [] }), ...series.calc };
  const calcEditions = {
    visible: () => of([]), manage: () => of([]), upsert: () => of({}), remove: () => of(undefined), ...series.calcEditions,
  };
  // Die zwei Dienste holt die Komponente per inject(), deshalb ein Injektor mit ihren Attrappen.
  const injector = Injector.create({ providers: [
    { provide: CourseSolvedActions, useValue: { mark: (id: number, solved: boolean, target: unknown) => { calls.push(`mark:${id}:${solved}:${JSON.stringify(target)}`); return of(undefined); } } },
    { provide: CourseAuthoringApi, useValue: { copyCourse: (id: number, name: string, p: boolean) => { calls.push(`copy:${id}:${name}:${p}`); return of({ bookId: 99, displayName: name }); }, ...extra } },
  ] });
  const component = runInInjectionContext(injector, () => new CourseDetailComponent(
      { snapshot: { paramMap: { get: () => '58' }, queryParamMap: { get: (k: string) => query[k] ?? null } } } as never,
      { navigate: () => Promise.resolve(true) } as never,
      courses as never,
      calc as never,
      calcEditions as never,
      dialog as never,
      { warn: (m: string) => warnings.push(m), quick: () => undefined,
        info: (m: string) => calls.push(`info:${m}`), success: (m: string) => calls.push(`success:${m}`) } as never,
      { instant: (k: string) => k } as never,
      { sendAndNotify: (target: number | null, items: unknown[]) => calls.push(`worksheet:${target}:${items.length}`) } as never,
      courseLang(),
      confirm as never,
      { has: (perm: string) => perm === 'weeklyposts.manage' } as never,
      { getAll: () => { calls.push('weeklyList'); return of([{ scheduledAt: '2026-10-09T17:00:00Z' }]); } } as never,
  ));
  return { component, calls, warnings, confirm };
}

describe('CourseDetailComponent', () => {
  it('Wochenpost aus dem Kapitel: holt den letzten Termin und öffnet den Dialog; ohne Solver-Index nichts', async () => {
    const { component, calls } = make();
    expect(component.canCreateWeekly).toBeTrue();
    await component.createWeeklyFromChapter({ name: 'Pins', solverIndex: 2 } as never);
    expect(calls).toContain('weeklyList');
    expect(calls).toContain('dialog');
    const before = calls.length;
    await component.createWeeklyFromChapter({ name: 'Stellungen', solverIndex: null } as never);
    expect(calls.length).toBe(before);
  });

  it('Kapitel und Auswahl von Hand als gelöst markieren: Rückfrage nur beim Kapitel, danach frisch laden', () => {
    const { component, calls, confirm } = make({}, false, { isCalculation: false });
    component.ngOnInit();
    component.markChapterSolved(chapter({ quizCount: 5, solvedCount: 2 }));
    expect(confirm.ask.calls.mostRecent().args[1]).toEqual({ name: 'Kapitel 1', count: 3 });
    expect(calls).toContain('mark:58:true:{"chapter":"Kapitel 1"}');
    expect(calls.filter(c => c === 'getDetail').length).toBe(2);
    component.toggleSelecting();
    component.setLineSelected([line({ id: 11 }), line({ id: 12 })], true);
    component.markSelected(false);
    expect(calls).toContain('mark:58:false:{"lineIds":[11,12]}');
    expect(component.selecting).toBeFalse();
    expect(confirm.ask).toHaveBeenCalledTimes(1);
  });

  it('Auswahl einem Kapitel zuordnen: Kapitel aus dem Dialog, leer = ohne, Abbrechen ändert nichts', async () => {
    const run = async (answer: unknown) => {
      const moveLines = jasmine.createSpy('move').and.returnValue(of({ moved: 2 }));
      const { component } = make({}, answer, { isCalculation: false, canEditLines: true }, {}, {}, { moveLines });
      component.ngOnInit();
      component.toggleSelecting();
      component.setLineSelected([line({ id: 11 }), line({ id: 12 })], true);
      await component.moveSelected();
      return { component, moveLines };
    };
    const named = await run({ chapter: 'Gabel' });
    expect(named.moveLines).toHaveBeenCalledOnceWith(58, [11, 12], 'Gabel');
    expect(named.component.selecting).toBeFalse();
    expect((await run({ chapter: null })).moveLines).toHaveBeenCalledOnceWith(58, [11, 12], null);
    const cancelled = await run('');
    expect(cancelled.moveLines).not.toHaveBeenCalled();
    expect(cancelled.component.selectedLineIds.size).toBe(2);
  });

  it('bearbeitbarer Kurs mit einem Kapitel öffnet es beim ersten Laden, mit mehreren bleiben alle zu', () => {
    const open = (over: Partial<CourseDetail>) => {
      const { component } = make({}, false, { isCalculation: false, canEditLines: true, ...over });
      component.ngOnInit();
      return component;
    };
    const one = open({});
    expect(one.expanded['Kapitel 1']).toBeTrue();
    one.toggleChapter(chapter());
    (one as unknown as { load(): void }).load();
    expect(one.expanded['Kapitel 1']).withContext('zugeklappt bleibt zu').toBeFalse();
    const two = open({ chapters: [chapter(), chapter({ name: 'B' })] });
    expect(two.expanded['Kapitel 1']).toBeFalsy();
    Object.assign(two, { openFirst: 'copy' });
    (two as unknown as { load(): void }).load();
    expect([two.expanded['Kapitel 1'], two.expanded['B']]).withContext('nach dem Kopieren').toEqual([true, undefined as never]);
    expect(open({ canEditLines: false }).expanded['Kapitel 1']).toBeFalsy();
  });

  it('Kurs kopieren: Name aus dem Dialog, danach zur Kopie', async () => {
    const { component, calls } = make({}, { name: 'Meins', withProgress: true }, { isCalculation: false });
    component.ngOnInit();
    await component.copyCourse();
    expect(calls).toContain('copy:58:Meins:true');
    expect(component.busy).toBeFalse();
  });

  it('„Als Baum herunterladen“ fragt erst nach dem Umfang; Abbrechen lädt nichts (1.175.0)', () => {
    const asked: unknown[][] = [];
    const api = { downloadPgn: (...a: unknown[]) => { asked.push(a); return throwError(() => new Error('x')); } };
    const perChapter = make(api, 'chapter');
    (perChapter.component as unknown as { detail: CourseDetail }).detail = detail();
    perChapter.component.downloadPgn('tree');
    expect(perChapter.calls).toContain('dialog');
    expect(asked.pop()!.slice(1)).toEqual(['tree', 'chapter']);

    const cancelled = make(api, undefined);
    (cancelled.component as unknown as { detail: CourseDetail }).detail = detail();
    cancelled.component.downloadPgn('tree');
    expect(asked.length).toBe(0);

    const lines = make(api);
    (lines.component as unknown as { detail: CourseDetail }).detail = detail();
    lines.component.downloadPgn('lines');
    expect(lines.calls).not.toContain('dialog');
    expect(asked.pop()!.slice(1)).toEqual(['lines', 'course']);
  });

  it('creates (template AOT-compiles + DI resolves)', async () => {
    await TestBed.configureTestingModule({
      imports: [CourseDetailComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(CourseDetailComponent);
    expect(fixture.componentInstance).toBeTruthy();
  });
});

// 0.808.x · Boox 200 % Falz: im niedrigen Fenster ist „Zurück“ nur „←“ vor dem Titel — der Name bleibt im aria-label.
describe('CourseDetailComponent Rücklink', () => {
  it('trägt „Zurück“ im aria-label, die Beschriftung im ausblendbaren Span', async () => {
    await TestBed.configureTestingModule({
      imports: [CourseDetailComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const fixture = TestBed.createComponent(CourseDetailComponent);
    fixture.detectChanges();
    const back = (fixture.nativeElement as HTMLElement).querySelector('.topbar .back-btn') as HTMLElement;
    expect(back).not.toBeNull();
    expect(back.getAttribute('href')).toBe('/courses');
    expect(back.getAttribute('aria-label')).toBe('common.back');
    expect(back.querySelector('mat-icon')?.textContent?.trim()).toBe('arrow_back');
    expect(back.querySelector('.back-label')?.textContent?.trim()).toBe('common.back');
  });
});

describe('CourseDetailComponent Starten', () => {
  it('führt beim Kalkulationsbuch in den Kalkulations-Modus', () => {
    const { component } = make();
    component.ngOnInit();
    expect(component.startLink).toEqual(['/courses', 58, 'calc']);
    expect(component.startLabel).toBe('courses.calculate');
  });

  it('nimmt sonst den zuletzt genutzten Modus', () => {
    const { component } = make({ getDetail: () => of(detail({ isCalculation: false, lastMode: 'random' })) });
    component.ngOnInit();
    expect(component.startLink).toEqual(['/courses', 58, 'random']);
    expect(component.startLabel).toBe('courses.random');

    const plain = make({ getDetail: () => of(detail({ isCalculation: false, lastMode: null })) });
    plain.component.ngOnInit();
    expect(plain.component.startLink).toEqual(['/courses', 58, 'sequential']);
    expect(plain.component.startLabel).toBe('courses.sequential');
  });

  it('springt beim Kapitel-Start des Kalkulationsbuchs auf die erste Stellung', () => {
    const { component } = make();
    component.ngOnInit();
    const ch = chapter({ firstLineId: 42 });
    expect(component.chapterStartLink(ch)).toEqual(['/courses', 58, 'calc']);
    expect(component.chapterStartParams(ch)).toEqual({ pos: 42 });
  });

  it('nutzt sonst den Solver-Kapitelindex — ohne Quiz-Linien gibt es keinen Start', () => {
    const { component } = make({ getDetail: () => of(detail({ isCalculation: false, lastMode: 'sequential' })) });
    component.ngOnInit();
    expect(component.chapterStartLink(chapter({ solverIndex: 2, quizCount: 5 })))
      .toEqual(['/courses', 58, 'chapter', 2, 'sequential']);
    expect(component.chapterStartLink(chapter({ solverIndex: null }))).toBeNull();
    expect(component.chapterStartParams(chapter({ solverIndex: 2 }))).toBeNull();
  });

  it('d7-rk-studienbuch-start-sequenziell: im Studienbuch ohne Aufgaben kein ▶ je Kapitel', () => {
    const { component } = make({ getDetail: () => of(detail({ isCalculation: false, puzzleCount: 0, lastMode: 'sequential' })) });
    component.ngOnInit();
    expect(component.chapterStartLink(chapter({ solverIndex: 2, quizCount: 0 }))).toBeNull();
  });
});

describe('CourseDetailComponent Kapitel', () => {
  // Nutzerwunsch 29.11.: Rückweg aus Durchsehen/Löser eines Kapitels landet mit ?chapter=<Solver-Index> hier.
  it('klappt das Kapitel aus ?chapter= nach dem Laden auf (Solver-Index), sonst keins', () => {
    const chapters = [chapter({ name: 'A', solverIndex: 0 }), chapter({ name: 'B', solverIndex: 1 })];
    const withParam = make({}, false, { chapters }, {}, { chapter: '1' });
    withParam.component.ngOnInit();
    expect(withParam.component.expanded['B']).toBeTrue();
    expect(withParam.component.expanded['A']).toBeFalsy();
    expect(withParam.calls.filter(c => c === 'getChapterLines').length).toBe(1);

    const unknown = make({}, false, { chapters }, {}, { chapter: '9' });
    unknown.component.ngOnInit();
    expect(Object.values(unknown.component.expanded).some(Boolean)).toBeFalse();

    const none = make({}, false, { chapters });
    none.component.ngOnInit();
    expect(Object.values(none.component.expanded).some(Boolean)).toBeFalse();
  });

  it('nutzt „" als Schlüssel für „ohne Kapitel" und übersetzt das Label', () => {
    const { component } = make();
    expect(component.key(chapter({ name: null }))).toBe('');
    expect(component.key(chapter({ name: 'A' }))).toBe('A');
    expect(component.chapterLabel(chapter({ name: null }))).toBe('courses.noChapter');
    expect(component.chapterLabel(chapter({ name: 'A' }))).toBe('A');
  });

  it('lädt die Linien erst beim Aufklappen und nur einmal', () => {
    const { component, calls } = make();
    component.ngOnInit();
    const ch = chapter();

    component.toggleChapter(ch);
    expect(component.expanded['Kapitel 1']).toBeTrue();
    expect(component.linesByChapter['Kapitel 1'].length).toBe(1);
    expect(calls.filter(c => c === 'getChapterLines').length).toBe(1);

    component.toggleChapter(ch);                 // zuklappen
    component.toggleChapter(ch);                 // wieder auf → aus dem Cache
    expect(calls.filter(c => c === 'getChapterLines').length).toBe(1);
  });

  it('meldet einen Ladefehler der Linien', () => {
    const { component, warnings } = make({ getChapterLines: () => throwError(() => new Error('x')) });
    component.ngOnInit();
    component.toggleChapter(chapter());
    expect(warnings).toEqual(['courses.detail.linesLoadFailed']);
  });

  it('bricht das Umbenennen ohne Änderung ab', () => {
    const { component, calls } = make();
    component.ngOnInit();
    const ch = chapter({ name: 'Alt' });

    component.startRename(ch);
    expect(component.renamingKey).toBe('Alt');
    expect(component.renameDraft).toBe('Alt');

    component.commitRename(ch);                  // unverändert → kein Request
    expect(calls).not.toContain('renameChapter');
    expect(component.renamingKey).toBeNull();
  });

  it('benennt um und lädt neu', () => {
    const { component, calls } = make();
    component.ngOnInit();
    const ch = chapter({ name: 'Alt' });
    component.startRename(ch);
    component.renameDraft = 'Neu';
    component.commitRename(ch);
    expect(calls).toContain('renameChapter');
    expect(component.renamingKey).toBeNull();
    expect(component.busy).toBeFalse();
  });

  it('warnt, wenn der Zielname belegt ist', () => {
    const { component, warnings } = make({
      renameChapter: () => throwError(() => ({ error: { message: 'schon belegt' } })),
    });
    component.ngOnInit();
    const ch = chapter({ name: 'Alt' });
    component.startRename(ch);
    component.renameDraft = 'Belegt';
    component.commitRename(ch);
    expect(warnings).toEqual(['schon belegt']);
  });
});

describe('CourseDetailComponent Löschen & Zurücksetzen (mit Rückfrage)', () => {
  it('löscht ein Kapitel nur nach Bestätigung', () => {
    const { component, calls, confirm } = make();
    component.ngOnInit();

    confirm.answer = false;
    component.deleteChapter(chapter());
    expect(calls).not.toContain('deleteChapter');

    confirm.answer = true;
    component.deleteChapter(chapter());
    expect(calls).toContain('deleteChapter');
  });

  it('löscht eine Linie und zieht Zähler + Kapitel-Linien frisch nach', () => {
    const { component, calls } = make();
    component.ngOnInit();
    const ch = chapter();
    component.toggleChapter(ch);
    const before = calls.filter(c => c === 'getChapterLines').length;

    component.deleteLine(ch, line({ id: 11 }));

    expect(calls).toContain('deleteLine');
    // Neuladen aktualisiert das Detailbild UND das aufgeklappte Kapitel.
    expect(calls.filter(c => c === 'getDetail').length).toBe(2);
    expect(calls.filter(c => c === 'getChapterLines').length).toBe(before + 1);
    expect(component.busy).toBeFalse();
  });

  it('fragt vor dem Löschen einer Linie nach', () => {
    const { component, calls, confirm } = make();
    component.ngOnInit();
    confirm.answer = false;
    component.deleteLine(chapter(), line());
    expect(calls).not.toContain('deleteLine');
  });

  it('setzt den Kapitel-Fortschritt nur nach Bestätigung zurück', () => {
    const { component, calls, confirm } = make();
    component.ngOnInit();
    confirm.answer = false;
    component.resetChapter(chapter());
    expect(calls).not.toContain('resetChapter');

    confirm.answer = true;
    component.resetChapter(chapter());
    expect(calls).toContain('resetChapter');
    expect(confirm.ask.calls.mostRecent().args[2]).withContext('Knopf nennt die Handlung').toEqual({ confirm: 'common.reset' });
  });

  it('setzt den ganzen Kurs nur nach Bestätigung zurück', () => {
    const { component, calls, confirm } = make();
    component.ngOnInit();
    component.resetCourse();
    expect(calls).toContain('reset');
    expect(confirm.ask.calls.mostRecent().args[2]).toEqual({ confirm: 'common.reset' });
  });
});

describe('CourseDetailComponent Stellungen einfügen', () => {
  it('öffnet den Memo-Dialog und lädt nach dem Einfügen neu', () => {
    const { component, calls } = make({}, true);        // Dialog meldet „geändert"
    component.ngOnInit();
    const before = calls.filter(c => c === 'getDetail').length;

    component.addChapter();

    expect(calls).toContain('dialog');
    expect(calls.filter(c => c === 'getDetail').length).toBe(before + 1);
  });

  it('lädt nicht neu, wenn der Dialog nichts eingefügt hat', () => {
    const { component, calls } = make({}, false);
    component.ngOnInit();
    const before = calls.filter(c => c === 'getDetail').length;
    component.addLines(chapter());
    expect(calls.filter(c => c === 'getDetail').length).toBe(before);
  });
});

describe('CourseDetailComponent Anpinnen', () => {
  it('schaltet den Pin optimistisch um', () => {
    const { component, calls } = make();
    component.ngOnInit();
    expect(component.detail!.isPinned).toBeFalse();

    component.togglePin();
    expect(calls).toContain('pinCourse');
    expect(component.detail!.isPinned).toBeTrue();

    component.togglePin();
    expect(calls).toContain('unpinCourse');
    expect(component.detail!.isPinned).toBeFalse();
  });
});

describe('CourseDetailComponent Mit E-Book verknüpfen', () => {
  it('meldet die Trefferzahl bzw. dass kein Buch passt', () => {
    linkResult = { ebookId: 5, ebookTitle: 'Woodpecker', linked: 1118, lines: 1128 };
    const { component, calls } = make();
    component.ngOnInit();
    component.linkEbook();
    expect(calls).toContain('linkEbook');
    expect(calls).toContain('success:courses.linkEbookDone');
    linkResult = { ebookId: null, ebookTitle: null, linked: 0, lines: 1128 };
    component.linkEbook();
    expect(calls).toContain('info:courses.linkEbookNone');
  });
});

describe('CourseDetailComponent Als E-Book herunterladen (EPUB)', () => {
  it('zeigt die Option nur Besitzer/Admin (canManage), nicht im Kalkulationsbuch und nicht im leeren Kurs', () => {
    const cases: [Partial<CourseDetail>, boolean][] = [
      [{ canManage: true, isCalculation: false, totalLines: 3 }, true],
      [{ canManage: false, isCalculation: false, totalLines: 3 }, false],   // Lernender, geteilter/öffentlicher Kurs
      [{ canManage: true, isCalculation: true, totalLines: 3 }, false],     // Kalkulationsbuch: enthielte alle Lösungen
      [{ canManage: true, isCalculation: false, totalLines: 0 }, false],
    ];
    for (const [over, visible] of cases) {
      const { component } = make({}, false, over);
      expect(component.canDownloadEpub).withContext('vor dem Laden').toBeFalse();
      component.ngOnInit();
      expect(component.canDownloadEpub).withContext(JSON.stringify(over)).toBe(visible);
    }
  });

  it('lädt das EPUB, zeigt währenddessen den Ladezustand und benennt die Datei nach dem Kurs', () => {
    const asked: unknown[][] = [];
    const reply = new Subject<Blob>();
    const click = spyOn(HTMLAnchorElement.prototype, 'click');
    const { component } = make({ downloadEpub: (...a: unknown[]) => { asked.push(a); return reply; } },
      false, { isCalculation: false });
    component.ngOnInit();

    component.downloadEpub();
    expect(component.epubBusy).toBeTrue();
    component.downloadEpub();                                   // Doppelklick: kein zweiter Auftrag
    expect(asked).toEqual([[58, 'en']]);
    reply.next(new Blob(['epub']));
    expect(component.epubBusy).toBeFalse();
    expect((click.calls.mostRecent().object as HTMLAnchorElement).download).toBe('TestNoel.epub');
  });

  it('meldet einen Fehlschlag und gibt den Knopf wieder frei', () => {
    const { component, warnings } = make({ downloadEpub: () => throwError(() => ({ status: 500 })) }, false, { isCalculation: false });
    component.ngOnInit();
    component.downloadEpub();
    expect(component.epubBusy).toBeFalse();
    expect(warnings).toContain('courses.epub.failed');
  });
});

describe('CourseDetailComponent Infolinien überspringen', () => {
  it('schaltet die persönliche Einstellung um und übernimmt den Serverzustand', () => {
    const { component, calls } = make();
    component.ngOnInit();
    expect(component.detail!.skipInfoLines).toBeFalsy();
    component.toggleSkipInfoLines();
    expect(calls).toContain('skipInfo:true');
    expect(component.detail!.skipInfoLines).toBeTrue();
    component.toggleSkipInfoLines();
    expect(calls).toContain('skipInfo:false');
    expect(component.detail!.skipInfoLines).toBeFalse();
  });
});

describe('CourseDetailComponent Kalkulations-Modus', () => {
  it('schaltet um und lädt die Detailseite neu (Start-Knopf/Zählung hängen am Flag)', () => {
    const { component, calls } = make({}, false, { isCalculation: false });
    component.ngOnInit();
    const before = calls.filter(c => c === 'getDetail').length;

    component.setCalculation(true);

    expect(calls).toContain('setCalculation:true');
    expect(calls.filter(c => c === 'getDetail').length).toBe(before + 1);
  });

  it('ignoriert den unveränderten Zustand', () => {
    const { component, calls } = make();                 // Fixture ist bereits Kalkulationsbuch
    component.ngOnInit();
    component.setCalculation(true);
    expect(calls).not.toContain('setCalculation:true');
  });

  it('meldet einen Fehlschlag und holt den echten Stand zurück', () => {
    const { component, calls, warnings } = make(
      { setCalculation: () => throwError(() => new Error('nope')) }, false, { isCalculation: false });
    component.ngOnInit();
    const before = calls.filter(c => c === 'getDetail').length;

    component.setCalculation(true);

    expect(warnings).toContain('courses.detail.calcToggleFailed');
    expect(calls.filter(c => c === 'getDetail').length).toBe(before + 1);
    expect(component.busy).toBeFalse();
  });

  it('stellt den Schalter nach einem Fehlschlag zurück — das Nachladen allein schreibt [checked] nicht neu', () => {
    const { component } = make(
      { setCalculation: () => throwError(() => new Error('nope')) }, false, { isCalculation: false });
    component.ngOnInit();
    const toggle = { checked: true };   // mat-slide-toggle ist beim Klick schon selbst umgekippt

    component.setCalculation(true, toggle);

    expect(toggle.checked).toBeFalse();
  });
});

describe('CourseDetailComponent — PGN je Kapitel/Linie', () => {
  it('lädt das Kapitel mit seinem Namen und benennt die Datei danach', () => {
    const asked: unknown[][] = [];
    const click = spyOn(HTMLAnchorElement.prototype, 'click');
    const { component } = make({
      downloadChapterPgn: (...a: unknown[]) => { asked.push(a); return of(new Blob(['pgn'])); },
    });
    component.ngOnInit();

    component.downloadChapterPgn(chapter({ name: 'Kapitel 1' }));
    component.downloadChapterPgn(chapter({ name: null }));

    expect(asked).toEqual([[58, 'Kapitel 1'], [58, null]]);
    const names = click.calls.all().map(c => (c.object as HTMLAnchorElement).download);
    expect(names).toEqual(['TestNoel_Kapitel_1.pgn', 'TestNoel_no_chapter.pgn']);
  });

  it('lädt eine Linie über ihre Id', () => {
    const asked: unknown[][] = [];
    const click = spyOn(HTMLAnchorElement.prototype, 'click');
    const { component } = make({
      downloadLinePgn: (...a: unknown[]) => { asked.push(a); return of(new Blob(['pgn'])); },
    });
    component.ngOnInit();

    component.downloadLinePgn(line({ id: 16867, round: '004.002', title: '1A | 2.Sf3 | Weiß spielt 6.Lxa3' }));

    expect(asked).toEqual([[58, 16867]]);
    expect((click.calls.mostRecent().object as HTMLAnchorElement).download)
      .toBe('TestNoel_004_002_1A_2_Sf3_Weiß_spielt_6_Lxa3.pgn');
  });

  it('meldet einen fehlgeschlagenen Download', () => {
    const { component, warnings } = make({
      downloadChapterPgn: () => throwError(() => new Error('nope')),
      downloadLinePgn: () => throwError(() => new Error('nope')),
    });
    component.ngOnInit();

    component.downloadChapterPgn(chapter());
    component.downloadLinePgn(line());

    expect(warnings).toEqual(['courses.downloadFailed', 'courses.downloadFailed']);
  });
});

/** Kurs-Übersetzung (Stufe C, 0.549.0): Sprache der Seite, Kapitel-Labels, Offline-Hinweis. */
describe('CourseDetailComponent Sprache der Kommentare', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('fragt das Detail in der Oberflächensprache an (ohne gemerkte Wahl)', () => {
    const langs: (string | null | undefined)[] = [];
    const { component } = make({ getDetail: (_id: number, lang?: string | null) => { langs.push(lang); return of(detail()); } });
    component.ngOnInit();
    expect(langs).toEqual(['de']);
  });

  it('zeigt Kapitel mit ihrem Label, Schlüssel bleibt der Name', () => {
    const { component } = make();
    const ch = chapter({ name: "King's Indian", label: 'Königsindisch' });
    expect(component.chapterLabel(ch)).toBe('Königsindisch');
    expect(component.key(ch)).toBe("King's Indian");   // Umbenennen/Löschen/PGN adressieren das Original
    expect(component.chapterLabel(chapter({ name: 'A', label: null }))).toBe('A');
  });

  it('eine Sprachwahl wird gemerkt und lädt die Seite in ihr neu', () => {
    const langs: (string | null | undefined)[] = [];
    const { component } = make({ getDetail: (_id: number, lang?: string | null) => { langs.push(lang); return of(detail()); } });
    component.ngOnInit();
    component.pickLanguage('en');
    expect(langs).toEqual(['de', 'en']);
    expect(component.courseLang.choice({ bookId: 58 })).toBe('en');
  });

  it('meldet eine Offline-Kopie in anderer Sprache und holt sie auf Wunsch neu', () => {
    // Kopie auf Deutsch geholt, der Kurs kennt en (Quelle) + de; gewählt wird dann das Original.
    saveBookOffline('testnoel.pgn', [{ id: 1, bookFileName: 'testnoel.pgn', commentLanguages: ['en', 'de'] } as never], 58, 'de');
    const got: (string | null | undefined)[] = [];
    const { component } = make({
      getDetail: () => of(detail({ isCalculation: false })),
      getBookPuzzles: (_id: number, lang?: string | null) => {
        got.push(lang);
        return of([{ id: 1, bookFileName: 'testnoel.pgn', commentLanguages: ['en', 'de'] }]);
      },
    });
    component.ngOnInit();
    expect(component.offlineStale).toBeFalse();   // Oberfläche 'de' = Sprache der Kopie
    component.pickLanguage('en');
    expect(component.offlineStale).toBeTrue();
    component.redownloadOffline();
    expect(got).toEqual(['en']);
    expect(component.offlineStale).toBeFalse();
  });

  it('Kalkulationsbücher haben keine Offline-Kopie und damit keinen Hinweis', () => {
    saveBookOffline('testnoel.pgn', [{ id: 1, bookFileName: 'testnoel.pgn' } as never], 58, 'fr');
    const { component } = make();   // detail() ist ein Kalkulationsbuch
    component.ngOnInit();
    component.pickLanguage('en');
    expect(component.offlineStale).toBeFalse();
  });
});

/** UI-Sweep z2 (z2-rk-kursdetail-handy-vorlauf) + b1 (b1-rk-kursdetail-vorlauf-laptop): die Aktionszeile steht in
 *  ALLEN Breiten vor den Kennzahlen — am Laptop lag der Hauptknopf sonst bei 45–48 % der Höhe. */
describe('CourseDetailComponent Layout Kopf', () => {
  const css = ((CourseDetailComponent as any).ɵcmp.styles as string[]).join('\n').replace(/\s+/g, ' ');
  const beforeMedia = css.slice(0, css.indexOf('@media'));
  it('setzt die Kennzahlen hinter die Aktionszeile — außerhalb jeder Media-Query', () => {
    expect(beforeMedia).toMatch(/\.head-card[^{]* mat-card-content[^{]*\{ ?display: flex; flex-direction: column/);
    expect(beforeMedia).toMatch(/\.head-card[^{]* \.meta[^{]*\{ ?order: 1/);
  });

  // „Kapitelzähler in fester, rechtsbündiger Breite“ prüft seit Zerlegung Z29 chapter-row.component.spec.ts.
});

/** UI-Sweep v1: lange Beschreibung mit „Mehr" im Satz (v1-rk-kursseite-beschreibung-vorlauf-handy),
 *  Schlagwörter als Abzeichen (v1-rk-kursseite-schlagwoerter-ohne-leerzeichen). */
describe('CourseDetailComponent Kopf (gerendert)', () => {
  const LONG = 'Zehn vollständig kommentierte Meisterpartien aus Capablancas „Chess Fundamentals" (1921, gemeinfrei). '
    + 'Die Kommentare stammen aus dem Buch und wurden behutsam übertragen; jede Partie zeigt ein typisches Motiv.';
  afterEach(() => TestBed.resetTestingModule());

  async function render(over: Partial<CourseDetail>, width = 358): Promise<{ el: HTMLElement; detect: () => void }> {
    await TestBed.configureTestingModule({
      imports: [CourseDetailComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: CourseService, useValue: { getDetail: () => of(detail({ isCalculation: false, ...over })), getTranslations: () => throwError(() => ({ status: 404 })) } }],
    }).compileComponents();
    const fixture = TestBed.createComponent(CourseDetailComponent);
    const host = fixture.nativeElement as HTMLElement;
    // Im Dokument und in Handybreite: die Beschreibung wird GEMESSEN gekürzt (ClampMoreDirective).
    host.style.display = 'block';
    host.style.width = `${width}px`;
    document.body.appendChild(host);
    fixture.detectChanges();
    return { el: host, detect: () => fixture.detectChanges() };
  }

  afterEach(() => document.querySelectorAll('app-course-detail').forEach(e => e.remove()));

  function lines(p: Element): number {
    const lh = parseFloat(getComputedStyle(p).lineHeight);
    return Math.round(p.getBoundingClientRect().height / lh);
  }

  it('über der Kapitelliste: „Neue Linie“ bei eigenen Kursen, „Kopieren und bearbeiten“ bei importierten, sonst keins', async () => {
    const shown = async (over: Partial<CourseDetail>) => {
      const { el } = await render(over);
      const found = ['new-line', 'copy-edit'].filter(c => el.querySelector(`.section-actions .${c}`));
      el.remove();
      TestBed.resetTestingModule();
      return found;
    };
    expect(await shown({ canEditLines: true })).toEqual(['new-line']);
    expect(await shown({ canEditLines: false })).toEqual(['copy-edit']);
    expect(await shown({ canEditLines: false, canManage: false })).toEqual([]);
    expect(await shown({ canEditLines: false, isCalculation: true })).toEqual([]);
  });

  it('klappt eine lange Beschreibung zu und per „Mehr" (aria-expanded) auf', async () => {
    const { el, detect } = await render({ description: LONG });
    const p = el.querySelector('p.description')!;
    const more = p.querySelector('button.desc-more') as HTMLButtonElement;
    expect(more).withContext('Knopf steht im Absatz').not.toBeNull();
    expect(more.hidden).toBeFalse();
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(p.textContent).not.toContain('typisches Motiv');
    more.click();
    detect();
    expect(more.getAttribute('aria-expanded')).toBe('true');
    expect(el.querySelector('p.description')!.textContent).toContain('typisches Motiv');
    expect(more.hidden).withContext('„Weniger" bleibt sichtbar').toBeFalse();
  });

  // Nachrunde v1-rk-kursseite-beschreibung-vorlauf-handy: am Handy waren es mit 180 Zeichen noch 5 Zeilen.
  for (const width of [322, 358]) {
    it(`zugeklappt höchstens drei Zeilen samt „Mehr" (${width} px)`, async () => {
      const { el } = await render({ description: LONG }, width);
      const p = el.querySelector('p.description')!;
      expect(lines(p)).toBeLessThanOrEqual(3);
      expect(lines(p)).toBeGreaterThanOrEqual(2);
      const text = p.querySelector('.clamp-text')!.textContent!;
      expect(text.endsWith(' …')).toBeTrue();
      expect(LONG.startsWith(text.slice(0, -2))).withContext('am Wortende gekürzt').toBeTrue();
      // „Mehr" steht in der letzten Zeile hinter dem Text
      const more = p.querySelector('.desc-more')!.getBoundingClientRect();
      expect(more.bottom).toBeLessThanOrEqual(p.getBoundingClientRect().bottom + 1);
    });
  }

  it('breit: passt der Text in drei Zeilen, bleibt er ganz', async () => {
    const FITS = LONG.slice(0, LONG.indexOf(' Die Kommentare')) + ' Die Kommentare stammen aus dem Buch.';
    const { el } = await render({ description: FITS }, 900);
    const p = el.querySelector('p.description')!;
    expect(lines(p)).toBeLessThanOrEqual(3);
    expect(p.querySelector('.clamp-text')!.textContent).toBe(FITS);
    expect((p.querySelector('.desc-more') as HTMLElement).hidden).toBeTrue();
  });

  it('d15: das ⋮ trägt nav-main-menu (am Handy eine Fläche mit „An Aufgabenblatt senden“, DESIGN 5.5)', async () => {
    const { el, detect } = await render({});
    const more = Array.from(el.querySelectorAll<HTMLButtonElement>('button.mat-mdc-menu-trigger')).find(b => b.textContent!.includes('more_vert'))!;
    more.click();
    detect();
    expect(document.querySelector('.cdk-overlay-container .nav-main-menu.mat-mdc-menu-panel')).not.toBeNull();
  });

  it('kurze Beschreibung ohne „Mehr"', async () => {
    const { el } = await render({ description: 'Kurz und knapp.' });
    expect(el.querySelector('p.description .clamp-text')!.textContent!.trim()).toBe('Kurz und knapp.');
    expect((el.querySelector('.desc-more') as HTMLElement).hidden).toBeTrue();
  });

  // d3-rk-kurs-thema-taktik-vorgabe
  it('Vorgabe-Thema „Taktik“ bekommt kein Abzeichen, gesetzte Themen schon (wie die Kurskarte)', async () => {
    const { el } = await render({ themes: ['tactics'] });
    expect(el.querySelectorAll('.badge--theme').length).toBe(0);
    TestBed.resetTestingModule();
    el.remove();
    const second = await render({ themes: ['endgames', 'tactics'] });
    expect(Array.from(second.el.querySelectorAll('.badge--theme')).map(b => b.textContent!.trim()))
      .toEqual(['trainingGoals.theme.endgames', 'trainingGoals.theme.tactics']);
  });

  it('zeigt Schlagwörter einzeln als Abzeichen, nicht als Rohtext', async () => {
    const { el } = await render({ tags: 'Meisterpartien,kommentiert,gemeinfrei' });
    const chips = Array.from(el.querySelectorAll('dd.tag-list .badge')).map(b => b.textContent!.trim());
    expect(chips).toEqual(['Meisterpartien', 'kommentiert', 'gemeinfrei']);
    expect(el.textContent).not.toContain('Meisterpartien,kommentiert');
  });

  // a1-rk-kennzahl-beschriftung-umbruch: bricht eine Beschriftung um, bleiben die Werte der Zeile auf einer Linie.
  it('hält die Kennzahl-Werte auf einer Linie, auch wenn eine Beschriftung umbricht', async () => {
    const { el } = await render({}, 600);
    const cells = Array.from(el.querySelectorAll('dl.meta > div')).slice(0, 3) as HTMLElement[];
    expect(cells.length).toBe(3);
    cells[0].querySelector('dt')!.textContent = 'Lines';
    cells[1].querySelector('dt')!.textContent = 'Positions without a solution';
    cells[2].querySelector('dt')!.textContent = 'Chapters';
    const dt = cells.map(c => c.querySelector('dt')!.getBoundingClientRect());
    expect(dt[1].height).withContext('die lange Beschriftung bricht um').toBeGreaterThan(dt[0].height * 1.5);
    const tops = cells.map(c => Math.round(c.querySelector('dd')!.getBoundingClientRect().top));
    expect(tops[0]).toBe(tops[1]);
    expect(tops[2]).toBe(tops[1]);
  });

  // d14-rk-kurskarten-tausendertrenner, -kursbeschreibung-zeilenlaenge
  it('große Zahlen mit Trenner, Beschreibung höchstens 33 em breit', async () => {
    const { el } = await render({ description: LONG, puzzleCount: 1018, totalLines: 1128, chapters: [chapter({ quizCount: 1018, lineCount: 1128 })] }, 1240);
    expect(el.querySelector('.head-card .progress-label')!.textContent).toContain('1/1,018');
    expect(el.querySelector('.head-card dl.meta')!.textContent).toContain('1,128');
    expect(el.querySelector('.chapter-row')!.textContent).toContain('1/1,018');
    const p = el.querySelector('p.description')!;
    expect(p.getBoundingClientRect().width).toBeLessThanOrEqual(33 * parseFloat(getComputedStyle(p).fontSize) + 1);
  });

  // d14-rk-kapitelkopf-handy-knoepfe-versetzt
  it('Handy: „Auswählen“ und „Kapitel“ stehen in einer Zeile unter dem Titel; ein Knopf allein bleibt daneben', async () => {
    const both = await render({ canManage: true });
    const rects = (el: HTMLElement) => inFrame(el, 390, root => {
      const box = (e: Element) => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; };
      return { title: box(root.querySelector('.section-head .section-title')!), buttons: Array.from(root.querySelectorAll('.section-actions button')).map(box) };
    });
    await useRealTranslations('de');
    both.detect();
    const two = rects(both.el);
    expect(two.buttons.length).toBe(3);   // dazu „Kopieren“ beim importierten Kurs
    expect(two.buttons.map(b => b.top)).withContext(JSON.stringify(two.buttons)).toEqual(two.buttons.map(() => two.buttons[0].top));
    expect(two.buttons[0].top).toBeGreaterThanOrEqual(two.title.bottom);
    expect(both.el.querySelector('.add-chapter')!.getAttribute('aria-label')).toBe('Kapitel hinzufügen');
    TestBed.resetTestingModule();
    both.el.remove();
    const one = await render({ canManage: false });
    await useRealTranslations('de');
    one.detect();
    const single = rects(one.el);
    expect(single.buttons.length).toBe(1);
    expect(single.buttons[0].top).toBeLessThan(single.title.bottom);
  });

  it('Handy: Startknöpfe des Kurskopfs ungekürzt, ⋮ in derselben Zeile (d14)', async () => {
    const { el, detect } = await render({ canManage: true });
    await useRealTranslations('de');
    detect();
    inFrame(el, 390, root => {
      const row = root.querySelector('.head-card .actions')!.getBoundingClientRect();
      const buttons = Array.from(root.querySelectorAll<HTMLElement>('.head-card .actions > button'));
      expect(buttons.length).toBe(3);
      for (const b of buttons) {
        const r = b.getBoundingClientRect();
        expect(r.right).toBeLessThanOrEqual(row.right + 0.5);
        const label = b.querySelector('.mdc-button__label');
        if (label) expect(label.getBoundingClientRect().right).withContext(label.textContent!).toBeLessThanOrEqual(r.right - 8);
      }
      expect(Math.abs(buttons[2].getBoundingClientRect().bottom - buttons[0].getBoundingClientRect().bottom)).toBeLessThan(12);
    });
  });

  it('Handy: „Zurück“ ist nur der Pfeil neben dem Titel, keine eigene Zeile', async () => {
    const { el, detect } = await render({ canManage: false });
    await useRealTranslations('de');
    detect();
    for (const width of [390, 360]) inFrame(el, width, root => {
      const back = root.querySelector('.back-btn')!.getBoundingClientRect(), title = root.querySelector('.page-title')!.getBoundingClientRect();
      expect(back.width).toBeGreaterThanOrEqual(44);
      expect(back.width).toBeLessThan(60);
      expect(title.left).withContext(width + ' px').toBeGreaterThanOrEqual(back.right);
      expect(title.top).toBeLessThan(back.bottom);
    });
  });

  it('nur technische Schlagwörter → keine Zeile „Schlagwörter"', async () => {
    const { el } = await render({ tags: 'personal' });
    expect(el.querySelector('dd.tag-list')).toBeNull();
  });

  // b1-rk-kursdetail-vorlauf-laptop: am Laptop steht der Hauptknopf über den Kennzahlen.
  it('Laptop: Aktionszeile über den Kennzahlen', async () => {
    const { el } = await render({ description: LONG }, 1240);
    const actions = el.querySelector('.head-card .actions')!.getBoundingClientRect();
    const meta = el.querySelector('.head-card dl.meta')!.getBoundingClientRect();
    expect(actions.bottom).toBeLessThanOrEqual(meta.top);
  });

  // b1-rk-studienbuch-fortschritt-0-0: Studienbuch (nur Partien) ohne „0/0", „Linien durchsehen" ist der Hauptknopf.
  it('Studienbuch ohne Aufgaben: kein Fortschritt, leiser Satz, Durchsehen gefüllt', async () => {
    const { el } = await render({
      puzzleCount: 0, solvedCount: 0, progressPercent: 0, totalLines: 10, infoLineCount: 10,
      chapters: [chapter({ quizCount: 0, lineCount: 6, solvedCount: 0, progressPercent: 0 })],
    });
    expect(el.querySelector('.head-card .progress-row')).toBeNull();
    expect(el.querySelector('.head-card .progress-note')).toBeNull();
    expect(el.querySelector('.head-card .empty-note')!.textContent).toContain('courses.emptyCourse.gamesOnly');
    expect(el.querySelector('.chapter-progress')).withContext('kein Kapitelbalken').toBeNull();
    const primary = el.querySelectorAll('.head-card .actions [mat-flat-button]');
    expect(primary.length).withContext('genau ein Hauptknopf').toBe(1);
    expect(primary[0].classList).toContain('browse-btn');
    // d7-rk-studienbuch-start-sequenziell: kein zweiter Startknopf „Sequenziell“ — wie auf der Kurskarte.
    expect(el.querySelector('.head-card .actions .start-btn')).withContext('kein Startknopf').toBeNull();
    expect(el.querySelector('.head-card .actions .browse-btn')!.hasAttribute('mat-flat-button')).toBeTrue();
  });

  // Durchklicken 31.12.2026: auf der Kursseite stand „Linien auf der Kursseite hinzufügen“.
  it('eigener leerer Kurs: der Kopf verweist nicht auf die Seite, auf der man schon ist', async () => {
    const empty = { puzzleCount: 0, solvedCount: 0, progressPercent: 0, totalLines: 0, infoLineCount: 0, chapters: [] };
    expect((await render({ ...empty, canManage: true })).el.querySelector('.head-card .empty-note')).toBeNull();
    TestBed.resetTestingModule();
    expect((await render({ ...empty, canManage: false })).el.querySelector('.head-card .empty-note')!.textContent).toContain('courses.emptyCourse.noLines');
  });

  it('Kurs mit Aufgaben: Fortschritt und „Sequenziell" als Hauptknopf bleiben', async () => {
    const { el } = await render({ chapters: [chapter({ quizCount: 3 }), chapter({ name: 'Info', quizCount: 0 })] });
    expect(el.querySelector('.head-card .progress-label')!.textContent).toContain('1/3');
    expect(el.querySelector('.head-card .empty-note')).toBeNull();
    const primary = el.querySelectorAll('.head-card .actions [mat-flat-button]');
    expect(primary.length).toBe(1);
    expect(primary[0].classList).toContain('start-btn');
    // Kapitel ohne Aufgaben: leerer Platzhalter statt „0/0"
    expect(el.querySelectorAll('.chapter-progress mat-progress-bar').length).toBe(1);
    expect(el.querySelectorAll('.chapter-progress--none').length).toBe(1);
  });

  // d5-rk-stellungen-ohne-loesung-widerspruch: im Studienbuch keine Kennzahl „Stellungen ohne Lösung“ (= „Linien“).
  it('Studienbuch: keine Kennzahl „Stellungen ohne Lösung“; Kurs mit Aufgaben + Infolinien zeigt sie', async () => {
    const { el } = await render({ puzzleCount: 0, solvedCount: 0, progressPercent: 0, totalLines: 10, infoLineCount: 10 });
    const dts = Array.from(el.querySelectorAll('.head-card dl.meta dt')).map(d => d.textContent!.trim());
    expect(dts).toContain('courses.detail.lines');
    expect(dts).not.toContain('courses.detail.positionLines');
    TestBed.resetTestingModule();
    document.querySelectorAll('app-course-detail').forEach(e => e.remove());
    const { el: el2 } = await render({ puzzleCount: 3, infoLineCount: 2, totalLines: 5 });
    const dts2 = Array.from(el2.querySelectorAll('.head-card dl.meta dt')).map(d => d.textContent!.trim());
    expect(dts2).toContain('courses.detail.positionLines');
  });

  // d5-rk-quelldatei-interner-dateiname: erzeugter Name „user-u24-<GUID>.pgn“ nur für Admins.
  it('eigener Kurs mit erzeugtem Dateinamen zeigt keine Quelldatei, Admin und echter Name schon', async () => {
    const gen = 'user-u24-75272c3384724883b04eb98463bbd310.pgn';
    const fileDd = (el: HTMLElement) => el.querySelector('.head-card dl.meta dd.mono');
    const { el } = await render({ fileName: gen, canManage: true });
    expect(fileDd(el)).withContext('Besitzer: kein erzeugter Name').toBeNull();
    TestBed.resetTestingModule();
    document.querySelectorAll('app-course-detail').forEach(e => e.remove());
    const { el: named } = await render({ fileName: 'capablanca.pgn', canManage: true });
    expect(fileDd(named)!.textContent).toContain('capablanca.pgn');
    TestBed.resetTestingModule();
    document.querySelectorAll('app-course-detail').forEach(e => e.remove());
    spyOnProperty(AuthService.prototype, 'isAdmin', 'get').and.returnValue(true);
    const { el: admin } = await render({ fileName: gen, canManage: true });
    expect(fileDd(admin)!.textContent).withContext('Admin sieht ihn').toContain(gen);
  });

  it('Kapitelbalken sind gleich lang, egal wie breit der Zähler ist (b1-rk-kapitel-balken-versatz)', async () => {
    const { el } = await render({
      chapters: [chapter({ quizCount: 6, solvedCount: 0 }), chapter({ name: 'Lang', quizCount: 119, solvedCount: 112 })],
    }, 820);
    const bars = Array.from(el.querySelectorAll('.chapter-progress mat-progress-bar')).map(b => b.getBoundingClientRect());
    expect(bars.length).toBe(2);
    expect(Math.round(bars[0].width)).toBe(Math.round(bars[1].width));
    expect(Math.round(bars[0].right)).toBe(Math.round(bars[1].right));
  });
});

/** Kalk-Serie und Kapitelpunkte (Charakterisierung vor Zerlegung Z29: Serien-Verwaltung aus der Seite heraus). */
describe('CourseDetailComponent Kalk-Serie', () => {
  const ed = (over: Record<string, unknown> = {}) => ({
    id: 4, chapter: 'Kapitel 1', publishAt: '2026-11-01T18:00:00Z', videoUrl: null, released: false, ...over,
  });

  function series(log: string[], list: unknown[] = [ed()]) {
    return {
      calc: { getBook: () => { log.push('getBook'); return of({ chapters: [
        { chapter: 'Kapitel 1', points: 6, maxPoints: 12, ratedCount: 2 },
        { chapter: 'Kapitel 2', points: 0, maxPoints: 8, ratedCount: 0 },
        { chapter: null, points: 1, maxPoints: 4, ratedCount: 1 },
      ] }); } },
      calcEditions: {
        manage: () => { log.push('manage'); return of(list); },
        visible: () => { log.push('visible'); return of(list); },
        upsert: (_b: number, save: unknown) => { log.push('upsert:' + JSON.stringify(save)); return of({}); },
        remove: (_b: number, id: number) => { log.push('remove:' + id); return of(undefined); },
      },
    };
  }

  it('Kalkulationsbuch: Kapitelpunkte nur für bewertete Kapitel, Ausgaben je Kapitelname (Verwalter: manage)', () => {
    const log: string[] = [];
    const { component } = make({}, false, {}, series(log));
    component.ngOnInit();
    expect(log).toEqual(['getBook', 'manage']);
    expect(component.calcChapterScore(chapter({ name: 'Kapitel 1' }))).toBe('6 / 12');
    expect(component.calcChapterScore(chapter({ name: 'Kapitel 2' }))).toBe('');
    expect(component.calcChapterScore(chapter({ name: null }))).toBe('1 / 4');
    expect(component.edition(chapter({ name: 'Kapitel 1' }))?.id).toBe(4);
    expect(component.edition(chapter({ name: 'Kapitel 2' }))).toBeNull();
  });

  it('Betrachter laden nur freigegebene Ausgaben; Nicht-Kalkulationsbuch lädt nichts', () => {
    const log: string[] = [];
    const viewer = make({}, false, { canManage: false }, series(log));
    viewer.component.ngOnInit();
    expect(log).toEqual(['getBook', 'visible']);
    const log2: string[] = [];
    const plain = make({}, false, { isCalculation: false }, series(log2));
    plain.component.ngOnInit();
    expect(log2).toEqual([]);
    expect(plain.component.edition(chapter())).toBeNull();
    expect(plain.component.calcChapterScore(chapter())).toBe('');
  });

  it('Ausgabe speichern bzw. löschen lädt die Ausgaben neu; „ohne Kapitel" und Nicht-Verwalter öffnen nichts', () => {
    const log: string[] = [];
    const save = { chapter: 'Kapitel 1', publishAt: '2026-11-08T18:00:00Z', videoUrl: null };
    const saving = make({}, { save }, {}, series(log));
    saving.component.ngOnInit();
    log.length = 0;
    saving.component.openEdition(chapter({ name: 'Kapitel 1' }));
    expect(saving.calls).toContain('dialog');
    expect(log).toEqual(['upsert:' + JSON.stringify(save), 'manage']);
    expect(saving.component.busy).toBeFalse();

    const delLog: string[] = [];
    const deleting = make({}, { delete: true }, {}, series(delLog));
    deleting.component.ngOnInit();
    delLog.length = 0;
    deleting.component.openEdition(chapter({ name: 'Kapitel 1' }));
    expect(delLog).toEqual(['remove:4', 'manage']);

    const before = deleting.calls.filter(c => c === 'dialog').length;
    deleting.component.openEdition(chapter({ name: null }));
    expect(deleting.calls.filter(c => c === 'dialog').length).toBe(before);
    const viewer = make({}, { save }, { canManage: false }, series([]));
    viewer.component.ngOnInit();
    viewer.component.openEdition(chapter());
    viewer.component.openMembers();
    expect(viewer.calls).not.toContain('dialog');
  });

  it('Speichern scheitert: Warnung, busy wieder frei', () => {
    const log: string[] = [];
    const s = series(log);
    (s.calcEditions as Record<string, unknown>)['upsert'] = () => throwError(() => new Error('x'));
    const { component, warnings } = make({}, { save: { chapter: 'Kapitel 1' } }, {}, s);
    component.ngOnInit();
    component.openEdition(chapter({ name: 'Kapitel 1' }));
    expect(warnings).toContain('calc.series.saveFailed');
    expect(component.busy).toBeFalse();
  });

  it('Verteiler öffnet den Mitglieder-Dialog nur für Verwalter', () => {
    const { component, calls } = make({}, undefined, {}, series([]));
    component.ngOnInit();
    component.openMembers();
    expect(calls).toContain('dialog');
  });
});


describe('CourseDetailComponent Linien auswählen → Aufgabenblatt', () => {
  /** Kurs-Linie, wie `getBookPuzzles` sie liefert (nur die Felder, die fürs Blatt zählen). */
  const puzzle = (id: number, chapterName: string, over: Record<string, unknown> = {}) => ({
    id, chapter: chapterName, round: String(id), fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    moves: 'e2e4 e7e5 g1f3', startPly: 0, isInfoOnly: false, ...over,
  });
  const puzzles = [puzzle(1, 'A'), puzzle(2, 'A'), puzzle(3, 'B'), puzzle(4, 'B')];

  it('setzt und entfernt Häkchen je Linie und je Kapitel, immer als NEUE Menge (OnPush-Kapitelzeilen)', () => {
    const { component } = make();
    component.toggleSelecting();
    expect(component.selecting).toBeTrue();
    const first = component.selectedLineIds;
    component.setLineSelected([line({ id: 1 })], true);
    expect(component.selectedLineIds).not.toBe(first);
    component.setLineSelected([line({ id: 3 }), line({ id: 4 })], true);
    expect([...component.selectedLineIds].sort()).toEqual([1, 3, 4]);
    component.setLineSelected([line({ id: 3 })], false);
    expect([...component.selectedLineIds].sort()).toEqual([1, 4]);
    component.clearSelection();
    expect(component.selectedLineIds.size).toBe(0);
  });

  it('Abbrechen beendet den Auswahlmodus und vergisst die Auswahl', () => {
    const { component } = make();
    component.toggleSelecting();
    component.setLineSelected([line({ id: 2 })], true);
    component.toggleSelecting();
    expect(component.selecting).toBeFalse();
    expect(component.selectedLineIds.size).toBe(0);
  });

  it('schickt genau die angekreuzten Linien (kapitelübergreifend) ans gewählte Blatt; Auswahl bleibt stehen', () => {
    const { component, calls } = make({ getBookPuzzles: () => of(puzzles) });
    component.toggleSelecting();
    component.setLineSelected([line({ id: 2 }), line({ id: 3 })], true);
    component.sendSelectedToWorksheet(7);
    component.sendSelectedToWorksheet(null);
    expect(calls).toEqual(jasmine.arrayContaining(['worksheet:7:2', 'worksheet:null:2']));
    expect(component.selectedLineIds.size).toBe(2);
  });

  it('ohne Auswahl wird nichts angefragt', () => {
    let fetched = 0;
    const { component, calls } = make({ getBookPuzzles: () => { fetched++; return of(puzzles); } });
    component.sendSelectedToWorksheet(null);
    expect(fetched).toBe(0);
    expect(calls.some(c => c.startsWith('worksheet:'))).toBeFalse();
  });

  it('meldet einen Ladefehler der Kurslinien', () => {
    const { component, warnings } = make({ getBookPuzzles: () => throwError(() => new Error('x')) });
    component.setLineSelected([line({ id: 1 })], true);
    component.sendSelectedToWorksheet(null);
    expect(warnings).toContain('worksheets.send.error');
  });
});

describe('CourseDetailComponent Fortschrittshinweis (d15-rk-kurs-fortschrittshinweis-blass)', () => {
  it('hat hell und dunkel mindestens 4,5:1', () => {
    for (const dark of [false, true]) {
      const was = setDarkTheme(dark);
      const cleanup = mountWithComponentStyles(CourseDetailComponent, '<p class="progress-note d15">Fortschritt</p>', 'var(--mat-sys-surface-container-low)');
      try {
        expect(textContrast(document.querySelector('.progress-note.d15')!)).withContext(dark ? 'dunkel' : 'hell').toBeGreaterThanOrEqual(4.5);
      } finally { cleanup(); setDarkTheme(was); }
    }
  });
});
