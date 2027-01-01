import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { of, throwError } from 'rxjs';
import { CourseListComponent } from './course-list.component';
import { CourseListItem, CourseService } from './course.service';
import { saveBookOffline } from '../puzzles/book-offline.util';
import { CourseLanguageService } from './course-language.service';

/** Sprachwahl mit fester Oberflächensprache (der Dienst liest nur `currentLang`/`getFallbackLang`). */
function courseLang(ui = 'de'): CourseLanguageService {
  return new CourseLanguageService({ currentLang: () => ui, getFallbackLang: () => 'en' } as never);
}

/**
 * Reihenfolge-Logik der Kursübersicht: angefangene Bücher (lastActivityAt gesetzt) nach vorn,
 * nach letzter Verwendung absteigend; noch nicht angefangene danach, alphabetisch.
 */
describe('CourseListComponent sorting', () => {
  function item(over: Partial<CourseListItem>): CourseListItem {
    return {
      bookId: 0, fileName: 'x.pgn', displayName: 'X', difficulty: null, rating: null,
      tags: null, description: null, puzzleCount: 10, solvedCount: 0, progressPercent: 0,
      lastMode: null, lastActivityAt: null, isOwned: false, isPinned: false, ...over,
    };
  }

  function buildWith(items: CourseListItem[]): CourseListComponent {
    const courseService = { cachedCourses: () => null, getCourses: () => of(items) } as any;
    const comp = new CourseListComponent(courseService, {} as any, {} as any, {} as any, { isAdmin: false } as any, {} as any, courseLang(), {} as any);
    comp.loadCourses();
    return comp;
  }

  it('puts started courses first, most recently used on top', () => {
    const comp = buildWith([
      item({ bookId: 1, displayName: 'Beta',  lastActivityAt: '2026-06-01T10:00:00Z' }),
      item({ bookId: 2, displayName: 'Alpha', lastActivityAt: null }),
      item({ bookId: 3, displayName: 'Gamma', lastActivityAt: '2026-06-10T10:00:00Z' }),
    ]);

    expect(comp.courses.map(c => c.bookId)).toEqual([3, 1, 2]);
  });

  it('orders not-started courses alphabetically after started ones', () => {
    const comp = buildWith([
      item({ bookId: 1, displayName: 'Zulu',    lastActivityAt: null }),
      item({ bookId: 2, displayName: 'Charlie', lastActivityAt: null }),
      item({ bookId: 3, displayName: 'Mike',    lastActivityAt: '2026-06-05T10:00:00Z' }),
    ]);

    expect(comp.courses.map(c => c.bookId)).toEqual([3, 2, 1]);
  });

  it('keeps the started-first order within the owned/public split', () => {
    const comp = buildWith([
      item({ bookId: 1, displayName: 'Pub-A', isOwned: false, lastActivityAt: null }),
      item({ bookId: 2, displayName: 'Pub-B', isOwned: false, lastActivityAt: '2026-06-02T10:00:00Z' }),
      item({ bookId: 3, displayName: 'Own-A', isOwned: true,  lastActivityAt: null }),
      item({ bookId: 4, displayName: 'Own-B', isOwned: true,  lastActivityAt: '2026-06-03T10:00:00Z' }),
    ]);

    expect(comp.publicCourses.map(c => c.bookId)).toEqual([2, 1]);
    expect(comp.ownCourses.map(c => c.bookId)).toEqual([4, 3]);
  });

  describe('inProgressCourses', () => {
    function item2(over: Partial<CourseListItem>): CourseListItem {
      return {
        bookId: 0, fileName: 'x.pgn', displayName: 'X', difficulty: null, rating: null,
        tags: null, description: null, puzzleCount: 10, solvedCount: 0, progressPercent: 0,
        lastMode: null, lastActivityAt: null, isOwned: false, isPinned: false, ...over,
      };
    }

    it('zeigt nur begonnene, unfertige Kurse (≥1 gelöst, < gesamt)', () => {
      const courseService = { cachedCourses: () => null, getCourses: () => of([
        item2({ bookId: 1, solvedCount: 3, lastActivityAt: '2026-06-01T10:00:00Z' }),  // in Arbeit
        item2({ bookId: 2, solvedCount: 0, lastActivityAt: null }),                    // nie begonnen
        item2({ bookId: 3, solvedCount: 10, lastActivityAt: '2026-06-02T10:00:00Z' }), // fertig
      ]) } as any;
      const comp = new CourseListComponent(courseService, {} as any, {} as any, {} as any, { isAdmin: false } as any, {} as any, courseLang(), {} as any);
      comp.loadCourses();
      expect(comp.inProgressCourses.map(c => c.bookId)).toEqual([1]);
    });

    it('zeigt angepinnte Kurse ganz oben in „In Arbeit" — auch wenn noch nichts gelöst wurde', () => {
      const courseService = { cachedCourses: () => null, getCourses: () => of([
        item2({ bookId: 1, solvedCount: 3 }),                        // in Arbeit, nicht gepinnt
        item2({ bookId: 2, solvedCount: 0, isPinned: true }),         // gepinnt, noch nicht angefangen
        item2({ bookId: 3, solvedCount: 5, isPinned: true }),         // gepinnt + in Arbeit
        item2({ bookId: 4, solvedCount: 0, isPinned: false }),        // weder gepinnt noch angefangen
        item2({ bookId: 5, solvedCount: 10, isPinned: true }),        // gepinnt, aber schon fertig → NICHT in-progress
      ]) } as any;
      const comp = new CourseListComponent(courseService, {} as any, {} as any, {} as any, { isAdmin: false } as any, {} as any, courseLang(), {} as any);
      comp.loadCourses();
      // Angepinnte zuerst (2, 3), danach der begonnene Rest (1). BookId 4 (weder-noch) und 5 (fertig) draußen.
      expect(comp.inProgressCourses.map(c => c.bookId)).toEqual([2, 3, 1]);
    });

    // UI-Sweep 2026-10-11 (r2-rp-course-dupes)
    it('ein Kurs „In Arbeit" steht nicht noch einmal in seiner normalen Sektion', () => {
      const courseService = { cachedCourses: () => null, getCourses: () => of([
        item2({ bookId: 1, solvedCount: 3 }),                  // in Arbeit, öffentlich
        item2({ bookId: 2, solvedCount: 0 }),                  // öffentlich
        item2({ bookId: 3, solvedCount: 2, isOwned: true }),   // in Arbeit, eigen
      ]) } as any;
      const comp = new CourseListComponent(courseService, {} as any, {} as any, {} as any, { isAdmin: false } as any, {} as any, courseLang(), {} as any);
      comp.loadCourses();
      expect(comp.inProgressCourses.map(c => c.bookId).sort()).toEqual([1, 3]);
      expect(comp.publicCourses.map(c => c.bookId)).toEqual([2]);
      expect(comp.ownCourses.length).toBe(0);
    });

    it('gleichnamige Kurse bekommen eine Herkunft, eindeutige nicht; zählt „Neu holen"', () => {
      const courseService = { cachedCourses: () => null, getCourses: () => of([
        item2({ bookId: 1, displayName: 'Basic Endgames', isChessableImport: true, needsReimport: true }),
        item2({ bookId: 2, displayName: 'basic endgames ', ownerUsername: 'admin' }),
        item2({ bookId: 3, displayName: 'Unique' }),
      ]) } as any;
      const comp = new CourseListComponent(courseService, {} as any, {} as any, {} as any, { isAdmin: true } as any, {} as any, courseLang(), {} as any);
      comp.loadCourses();
      const [a, b, c] = [1, 2, 3].map(id => comp.courses.find(x => x.bookId === id)!);
      expect(comp.originOf(a)).toEqual({ chessable: true, owner: null });
      expect(comp.originOf(b)).toEqual({ chessable: false, owner: 'admin' });
      expect(comp.originOf(a)).toBe(comp.originOf(a));   // stabiles Objekt für die Karte
      expect(comp.originOf(c)).toBeNull();
    });

    it('verschwindet nach Reset (solvedCount=0, lastActivityAt bleibt gesetzt)', () => {
      const courseService = { cachedCourses: () => null, getCourses: () => of([
        item2({ bookId: 1, solvedCount: 3, lastActivityAt: '2026-06-01T10:00:00Z' }),
      ]) } as any;
      const comp = new CourseListComponent(courseService, {} as any, {} as any, {} as any, { isAdmin: false } as any, {} as any, courseLang(), {} as any);
      comp.loadCourses();
      expect(comp.inProgressCourses.length).toBe(1);

      comp.courses[0].solvedCount = 0;   // Reset hat den Fortschritt geleert
      // Sektionen sind vorberechnet (keine Getter-Kaskade mehr): jeder Schreiber ruft
      // rebuildSections — reset() in der Komponente tut das; hier simulieren wir die Mutation
      // direkt und stossen den Neuaufbau wie der echte Schreiber an.
      (comp as unknown as { rebuildSections(): void }).rebuildSections();
      expect(comp.inProgressCourses.length).toBe(0);
    });

    it('canManageThemes: Admin für alle, sonst nur Besitzer', () => {
      const cs = { cachedCourses: () => null, getCourses: () => of([]) } as any;
      const admin = new CourseListComponent(cs, {} as any, {} as any, {} as any, { isAdmin: true } as any, {} as any, courseLang(), {} as any);
      const user = new CourseListComponent(cs, {} as any, {} as any, {} as any, { isAdmin: false } as any, {} as any, courseLang(), {} as any);
      expect(admin.canManageThemes({ isOwned: false } as any)).toBeTrue();
      expect(user.canManageThemes({ isOwned: true } as any)).toBeTrue();
      expect(user.canManageThemes({ isOwned: false } as any)).toBeFalse();
    });

    it('filtert Kurse nach Suchtext (Titel, case-insensitive) über alle Sektionen', () => {
      const courseService = { cachedCourses: () => null, getCourses: () => of([
        item2({ bookId: 1, displayName: 'Sicilian Defense', isOwned: true }),
        item2({ bookId: 2, displayName: 'French Defense', isOwned: true }),
      ]) } as any;
      const comp = new CourseListComponent(courseService, {} as any, {} as any, {} as any, { isAdmin: false } as any, {} as any, courseLang(), {} as any);
      comp.loadCourses();
      comp.search = 'SICIL';
      expect(comp.filtered.map(c => c.bookId)).toEqual([1]);
      expect(comp.ownCourses.map(c => c.bookId)).toEqual([1]);
      comp.search = '';
      expect(comp.filtered.length).toBe(2);
    });
  });

  describe('anlegen/löschen des eigenen Kurses', () => {
    function item3(over: Partial<CourseListItem>): CourseListItem {
      return {
        bookId: 0, fileName: 'x.pgn', displayName: 'X', difficulty: null, rating: null,
        tags: null, description: null, puzzleCount: 10, solvedCount: 0, progressPercent: 0,
        lastMode: null, lastActivityAt: null, isOwned: false, isPinned: false, ...over,
      };
    }
    const snackbar = { info: () => {} } as any;
    const translate = { instant: (k: string) => k } as any;
    const router = { navigate: jasmine.createSpy('navigate') } as any;

    it('hängt einen mit PGN angelegten Kurs an die Liste und meldet Zugriffsänderung', () => {
      const created = item3({ bookId: 42, displayName: 'My Course', isOwned: true });
      const notify = jasmine.createSpy('notifyAccessChanged');
      const courseService = {
        cachedCourses: () => null,
        getCourses: () => of([]),
        createCourse: jasmine.createSpy('createCourse').and.returnValue(of(created)),
        notifyAccessChanged: notify,
      } as any;
      const comp = new CourseListComponent(courseService, snackbar, translate, {} as any, { isAdmin: false } as any, router, courseLang(), {} as any);
      comp.loadCourses();

      const file = new File(['pgn'], 'my.pgn');
      comp.createCourse('My Course', file);

      expect(courseService.createCourse).toHaveBeenCalledWith('My Course', file);
      expect(comp.courses.map(c => c.bookId)).toEqual([42]);
      expect(comp.creating).toBeFalse();
      expect(notify).toHaveBeenCalled();
      expect(router.navigate).not.toHaveBeenCalled();   // mit Inhalt bleibt man in der Liste
    });

    it('führt bei einem LEEREN Kurs direkt auf dessen Detailseite', () => {
      const created = item3({ bookId: 7, displayName: 'Leer', isOwned: true, puzzleCount: 0 });
      const nav = jasmine.createSpy('navigate');
      const courseService = {
        cachedCourses: () => null,
        getCourses: () => of([]),
        createCourse: jasmine.createSpy('createCourse').and.returnValue(of(created)),
        notifyAccessChanged: () => {},
      } as any;
      const comp = new CourseListComponent(courseService, snackbar, translate, {} as any, { isAdmin: false } as any, { navigate: nav } as any, courseLang(), {} as any);
      comp.loadCourses();
      comp.createCourse('Leer', null);

      expect(courseService.createCourse).toHaveBeenCalledWith('Leer', null);
      expect(nav).toHaveBeenCalledWith(['/courses', 7]);
    });

    it('öffnet den Dialog und legt bei Bestätigung an', () => {
      const created = item3({ bookId: 99, displayName: 'From Dialog', isOwned: true });
      const courseService = {
        cachedCourses: () => null,
        getCourses: () => of([]),
        createCourse: jasmine.createSpy('createCourse').and.returnValue(of(created)),
        notifyAccessChanged: () => {},
      } as any;
      const file = new File(['pgn'], 'd.pgn');
      const dialogRef = { afterClosed: () => of({ name: 'From Dialog', file }) } as any;
      const dialog = { open: jasmine.createSpy('open').and.returnValue(dialogRef) } as any;
      const comp = new CourseListComponent(courseService, snackbar, translate, dialog, { isAdmin: false } as any, router, courseLang(), {} as any);
      comp.loadCourses();
      comp.openCreateDialog();

      expect(dialog.open).toHaveBeenCalled();
      expect(courseService.createCourse).toHaveBeenCalledWith('From Dialog', file);
      expect(comp.courses.map(c => c.bookId)).toEqual([99]);
    });

    it('ignoriert einen abgebrochenen Dialog', () => {
      const courseService = {
        cachedCourses: () => null,
        getCourses: () => of([]),
        createCourse: jasmine.createSpy('createCourse'),
        notifyAccessChanged: () => {},
      } as any;
      const dialogRef = { afterClosed: () => of(undefined) } as any;
      const dialog = { open: () => dialogRef } as any;
      const comp = new CourseListComponent(courseService, snackbar, translate, dialog, { isAdmin: false } as any, router, courseLang(), {} as any);
      comp.loadCourses();
      comp.openCreateDialog();

      expect(courseService.createCourse).not.toHaveBeenCalled();
    });

    it('löscht einen eigenen Kurs nach Bestätigung aus der Liste', () => {
      const confirm = { ask: () => of(true) } as any;
      const notify = jasmine.createSpy('notifyAccessChanged');
      const courseService = {
        cachedCourses: () => null,
        getCourses: () => of([ item3({ bookId: 7, isOwned: true }) ]),
        deleteCourse: jasmine.createSpy('deleteCourse').and.returnValue(of(void 0)),
        notifyAccessChanged: notify,
      } as any;
      const comp = new CourseListComponent(courseService, snackbar, translate, {} as any, { isAdmin: false } as any, {} as any, courseLang(), confirm);
      comp.loadCourses();
      comp.deleteCourse(comp.courses[0]);

      expect(courseService.deleteCourse).toHaveBeenCalledWith(7);
      expect(comp.courses.length).toBe(0);
      expect(notify).toHaveBeenCalled();
    });

    it('löscht nichts, wenn die Rückfrage abgelehnt wird', () => {
      const confirm = { ask: () => of(false) } as any;
      const courseService = {
        cachedCourses: () => null,
        getCourses: () => of([ item3({ bookId: 7, isOwned: true }) ]),
        deleteCourse: jasmine.createSpy('deleteCourse'),
        notifyAccessChanged: () => {},
      } as any;
      const comp = new CourseListComponent(courseService, snackbar, translate, {} as any, { isAdmin: false } as any, {} as any, courseLang(), confirm);
      comp.loadCourses();
      comp.deleteCourse(comp.courses[0]);
      expect(courseService.deleteCourse).not.toHaveBeenCalled();
      expect(comp.courses.length).toBe(1);
    });

    it('Fortschritt zurücksetzen: der rote Knopf nennt die Handlung', () => {
      const ask = jasmine.createSpy('ask').and.returnValue(of(false));
      const courseService = { cachedCourses: () => null, getCourses: () => of([ item3({ bookId: 7 }) ]), reset: jasmine.createSpy('reset') } as any;
      const comp = new CourseListComponent(courseService, snackbar, translate, {} as any, { isAdmin: false } as any, {} as any, courseLang(), { ask } as any);
      comp.loadCourses();
      comp.reset(comp.courses[0]);
      expect(ask.calls.mostRecent().args[0]).toBe('courses.resetConfirm');
      expect(ask.calls.mostRecent().args[2]).toEqual({ confirm: translate.instant('common.reset') });
      expect(courseService.reset).not.toHaveBeenCalled();
    });

    // „In Repertoire umwandeln" VERSCHIEBT einen eigenen Kurs: der Server löscht ihn danach samt
    // Fortschritt und Freigaben ALLER Nutzer — also dieselbe Rückfrage wie beim Löschen.
    describe('In Repertoire umwandeln', () => {
      function setup(isOwned: boolean, answer = true) {
        const ask = jasmine.createSpy('ask').and.returnValue(of(answer));
        const shown: string[] = [];
        const courseService = {
          cachedCourses: () => null,
          getCourses: () => of([ item3({ bookId: 7, displayName: 'Mein Kurs', isOwned }) ]),
          convertToRepertoire: jasmine.createSpy('convertToRepertoire').and.returnValue(of({ id: 3, name: 'Mein Kurs' })),
          notifyAccessChanged: () => {},
        } as any;
        const snack = { info: (m: string) => shown.push(m) } as any;
        const comp = new CourseListComponent(courseService, snack, translate, {} as any, { isAdmin: false } as any, {} as any, courseLang(), { ask } as any);
        comp.loadCourses();
        return { comp, courseService, shown, ask };
      }

      it('eigener Kurs: ohne Bestätigung wird nichts umgewandelt und der Kurs bleibt', () => {
        const { comp, courseService, ask } = setup(true, false);
        comp.convertToRepertoire(comp.courses[0]);
        expect(ask).toHaveBeenCalledWith('courses.convertMoveConfirm', { name: 'Mein Kurs' }, { confirm: 'common.convert' });
        expect(courseService.convertToRepertoire).not.toHaveBeenCalled();
        expect(comp.courses.map(c => c.bookId)).toEqual([7]);
        expect(comp.converting).toBeNull();
      });

      it('eigener Kurs: nach Bestätigung verschoben, aus der Liste genommen und als verschoben gemeldet', () => {
        const { comp, courseService, shown } = setup(true);
        comp.convertToRepertoire(comp.courses[0]);
        expect(courseService.convertToRepertoire).toHaveBeenCalledWith(7);
        expect(comp.courses.length).toBe(0);
        expect(shown).toEqual(['courses.movedToRepertoire']);
      });

      it('fremder (Gruppen-/Admin-)Kurs bleibt bestehen: Kopie ohne Rückfrage', () => {
        const { comp, courseService, shown, ask } = setup(false);
        comp.convertToRepertoire(comp.courses[0]);
        expect(ask).not.toHaveBeenCalled();
        expect(courseService.convertToRepertoire).toHaveBeenCalledWith(7);
        expect(comp.courses.map(c => c.bookId)).toEqual([7]);
        expect(shown).toEqual(['courses.convertedToRepertoire']);
      });
    });
  });
});

/**
 * Offline-Fallback der Kursliste: bei erfolgreichem Laden wird ein Snapshot gecacht; scheitert
 * der Request (offline), zeigt die Liste daraus die HERUNTERGELADENEN Kurse.
 */
describe('CourseListComponent offline fallback', () => {
  function item(over: Partial<CourseListItem>): CourseListItem {
    return {
      bookId: 0, fileName: 'x.pgn', displayName: 'X', difficulty: null, rating: null,
      tags: null, description: null, puzzleCount: 10, solvedCount: 0, progressPercent: 0,
      lastMode: null, lastActivityAt: null, isOwned: false, isPinned: false, ...over,
    };
  }

  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('caches the list on success and serves downloaded courses when the request fails', () => {
    const items = [
      item({ bookId: 1, fileName: 'a.pgn', displayName: 'Offline-Kurs' }),
      item({ bookId: 2, fileName: 'b.pgn', displayName: 'Nur online' }),
    ];
    // Nur a.pgn ist als Buch offline gespeichert.
    saveBookOffline('a.pgn', [], 1);
    const svc: any = { cachedCourses: () => null, getCourses: jasmine.createSpy().and.returnValues(of(items), throwError(() => new Error('offline'))) };
    const comp = new CourseListComponent(svc, {} as any, {} as any, {} as any, { isAdmin: false } as any, {} as any, courseLang(), {} as any);
    comp.ngOnInit();                          // Erfolg → Snapshot gecacht
    expect(comp.offlineList).toBeFalse();
    comp.loadCourses();                       // Fehler → Fallback aus dem Cache
    expect(comp.offlineList).toBeTrue();
    expect(comp.courses.map(c => c.bookId)).toEqual([1]);
  });

  // d14-rk-offline-aktionen-angeboten + d14-rk-kurs-themen-fokus-erstes-haekchen
  it('Offline-Liste bietet weder Anlegen/Hochladen noch das Aktualisieren-Banner an', async () => {
    const items = [item({ bookId: 1, fileName: 'a.pgn', displayName: 'Offline-Kurs' })];
    saveBookOffline('a.pgn', [], 1);
    let fail = false;
    await TestBed.configureTestingModule({
      imports: [CourseListComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: CourseService, useValue: { cachedCourses: () => null, getCourses: () => (fail ? throwError(() => ({ status: 504 })) : of(items)) } }],
    }).compileComponents();
    const fixture = TestBed.createComponent(CourseListComponent);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelectorAll('.header-actions button').length).toBe(2);
    fail = true;
    fixture.componentInstance.loadCourses();
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    expect(el.querySelector('.offline-banner')).not.toBeNull();
    expect(el.querySelector('.header-actions')).toBeNull();
    expect(el.querySelector('app-reprocess-banner')).toBeNull();
  });

  it('Themen-Dialog öffnet ohne Fokus auf dem ersten Häkchen', () => {
    const open = jasmine.createSpy('open').and.returnValue({ afterClosed: () => of(undefined) });
    const comp = new CourseListComponent({ cachedCourses: () => null } as any, {} as any, {} as any, { open } as any, { isAdmin: false } as any, {} as any, courseLang(), {} as any);
    comp.openThemesDialog(item({ bookId: 1 }));
    expect(open.calls.mostRecent().args[1].autoFocus).toBe('dialog');
  });

  // d3-rk-ladefehler-endlos-spinner: ohne Offline-Vorrat ist ein gescheitertes Laden ein Ladefehler (app-load-error an
  // der Stelle des Leerhinweises), nicht „keine Kurse" mit einer flüchtigen Snackbar.
  it('marks a load error when nothing is downloaded, and clears it on the next successful load', () => {
    const info = jasmine.createSpy('info');
    const svc: any = { cachedCourses: () => null, getCourses: jasmine.createSpy().and.returnValues(throwError(() => new Error('offline')), of([])) };
    const comp = new CourseListComponent(svc, { info } as any, { instant: (k: string) => k } as any, {} as any, { isAdmin: false } as any, {} as any, courseLang(), {} as any);
    comp.ngOnInit();
    expect(comp.offlineList).toBeFalse();
    expect(comp.courses.length).toBe(0);
    expect(comp.loadError).toBeTrue();
    expect(info).not.toHaveBeenCalled();
    comp.loadCourses();
    expect(comp.loadError).toBeFalse();
  });
});

// Offline-Speichern über die ☁-Aktion: ein fehlgeschlagener Cache-Schreibvorgang (Quota voll,
// Privatmodus) darf NICHT als Erfolg gemeldet werden — sonst glaubt der User an eine Offline-
// Kopie, die es nicht gibt (und das Häkchen spränge nach dem Reload zurück).
describe('CourseListComponent Offline-Speichern (ehrliche Fehlermeldung)', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  function makeComp(): { comp: CourseListComponent; info: jasmine.Spy } {
    const svc: any = { getBookPuzzles: () => of([{ id: 1, bookFileName: 'b.pgn' }]) };
    const info = jasmine.createSpy('info');
    const comp = new CourseListComponent(
      svc, { info } as any, { instant: (k: string) => k } as any, {} as any, { isAdmin: false } as any, {} as any, courseLang(), {} as any);
    return { comp, info };
  }
  const course = { bookId: 7, fileName: 'b.pgn', displayName: 'B' } as CourseListItem;

  it('meldet Erfolg und merkt die Datei, wenn der Cache geschrieben wurde', () => {
    const { comp, info } = makeComp();
    comp.toggleOffline(course);
    expect(comp.isOffline(course)).toBeTrue();
    expect(comp.savingOffline).toBeNull();
    expect(info.calls.mostRecent().args[0]).toBe('courses.offlineSaved');
  });

  it('meldet EHRLICH einen Fehler, wenn der Cache nicht geschrieben werden konnte (Quota)', () => {
    const { comp, info } = makeComp();
    spyOn(localStorage, 'setItem').and.throwError('QuotaExceededError');
    comp.toggleOffline(course);
    expect(comp.isOffline(course)).toBeFalse();      // kein vorgetäuschtes ☁-Häkchen
    expect(comp.savingOffline).toBeNull();
    expect(info.calls.mostRecent().args[0]).toBe('courses.offlineFailed');
  });
});

/**
 * Die Sektion der eigenen Kurse (`isOwned`) hieß „Chessable-Kurse / Von dir selbst importierte
 * Kurse" — dort landen aber auch leer angelegte Kurse, „Partien importieren" und aus Repertoires
 * umgewandelte Kurse, die mit Chessable nichts zu tun haben.
 */
describe('CourseListComponent Sektion „Eigene Kurse"', () => {
  function own(over: Partial<CourseListItem> = {}): CourseListItem {
    return {
      bookId: 5, fileName: 'leer.pgn', displayName: 'Kalkulation leer', difficulty: null, rating: null,
      tags: null, description: null, puzzleCount: 0, solvedCount: 0, progressPercent: 0,
      lastMode: null, lastActivityAt: null, isOwned: true, isPinned: false, ...over,
    };
  }

  it('zeigt einen leer angelegten eigenen Kurs unter „Eigene Kurse", nicht unter „Chessable-Kurse"', async () => {
    await TestBed.configureTestingModule({
      imports: [CourseListComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: CourseService, useValue: { cachedCourses: () => null, getCourses: () => of([own()]) } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(CourseListComponent);
    fixture.detectChanges();

    expect(fixture.componentInstance.ownCourses.map(c => c.bookId)).toEqual([5]);
    // Ohne geladene Übersetzungen zeigt die Pipe den Schlüssel — genau der soll es sein.
    const headings = Array.from(fixture.nativeElement.querySelectorAll('h2') as NodeListOf<HTMLElement>)
      .map(h => h.textContent!.trim());
    expect(headings).toContain('courses.sectionOwn');
    expect(headings).not.toContain('courses.sectionChessable');
  });

  it('zeigt die vier Abschnitte in fester Reihenfolge mit je ihren Karten und ⓘ (Charakterisierung F3-023)', async () => {
    const list = [
      own({ bookId: 1, displayName: 'Angefangen', isOwned: false, puzzleCount: 10, solvedCount: 3 }),
      own({ bookId: 2, displayName: 'Geteilt', isOwned: false, isShared: true, puzzleCount: 5 }),
      own({ bookId: 3, displayName: 'Öffentlich', isOwned: false, puzzleCount: 5 }),
      own({ bookId: 4, displayName: 'Eigen A', puzzleCount: 5 }),
      own({ bookId: 6, displayName: 'Eigen B', puzzleCount: 5 }),
    ];
    await TestBed.configureTestingModule({
      imports: [CourseListComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: CourseService, useValue: { cachedCourses: () => null, getCourses: () => of(list) } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(CourseListComponent);
    fixture.detectChanges();

    const sections = Array.from(fixture.nativeElement.querySelectorAll('section.course-section') as NodeListOf<HTMLElement>);
    expect(sections.map(s => s.querySelector('.overview-section-head h2')!.textContent!.trim())).toEqual([
      'courses.sectionInProgress', 'courses.sectionSharedWithMe', 'courses.sectionPublic', 'courses.sectionOwn',
    ]);
    expect(sections.map(s => s.querySelectorAll('.course-grid app-course-card').length)).toEqual([1, 1, 1, 2]);
    expect(sections.every(s => !!s.querySelector('.overview-section-head app-help-hint'))).toBeTrue();

    // Durchklicken 31.12.2026: Kapitel von „Eigen A“ offen → „Eigen B“ daneben behält seine Höhe (Knöpfe rutschten weg).
    const grid = sections[3].querySelector<HTMLElement>('.course-grid')!;
    grid.style.cssText = 'display: grid; grid-template-columns: 1fr 1fr; width: 700px';
    const neighbour = (): number => grid.querySelectorAll('app-course-card')[1].getBoundingClientRect().height;
    const before = neighbour();
    const c = fixture.componentInstance;
    c.chaptersByBook[4] = Array.from({ length: 12 }, (_, i) => ({ index: i, name: 'K' + i, label: null, puzzleCount: 5, solvedCount: 0, progressPercent: 0, infoCount: 0 }));
    c.toggleChapters(list[3]);
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    expect(grid.querySelectorAll('.chapter-list .chapter-row').length).toBe(12);
    expect(neighbour()).toBeLessThanOrEqual(before + 1);
  });

  it('blendet leere Abschnitte ganz aus (Charakterisierung F3-023)', async () => {
    await TestBed.configureTestingModule({
      imports: [CourseListComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: CourseService, useValue: { cachedCourses: () => null, getCourses: () => of([own({ isOwned: false, puzzleCount: 5 })]) } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(CourseListComponent);
    fixture.detectChanges();

    const headings = Array.from(fixture.nativeElement.querySelectorAll('section.course-section h2') as NodeListOf<HTMLElement>)
      .map(h => h.textContent!.trim());
    expect(headings).toEqual(['courses.sectionPublic']);
  });

  it('beschriftet die Sektion in jeder Sprache ohne „Chessable"', async () => {
    for (const lang of ['en', 'de', 'hr']) {
      let json: { courses: Record<string, unknown> } | undefined;
      for (const url of [`/i18n/${lang}.json`, `/base/i18n/${lang}.json`]) {
        const res = await fetch(url);
        if (res.ok) { json = await res.json(); break; }
      }
      for (const key of ['sectionOwn', 'sectionOwnHint']) {
        const text = json!.courses[key];
        expect(typeof text).withContext(`${lang}: courses.${key}`).toBe('string');
        expect(text as string).withContext(`${lang}: courses.${key}`).not.toContain('Chessable');
      }
      expect('sectionChessable' in json!.courses).withContext(`${lang}: alter Schlüssel`).toBeFalse();
    }
  });
});

/** UI-Sweep 2026-10-11 (Nachprüfung Runde 3): „Mehr" stand am Handy allein in einer Zeile — jetzt ein Textknopf am Ende des Hinweissatzes. */
/** Gleichartige Übersichten (DESIGN 8, 30.11.2026): die Kursliste trägt dasselbe Banner wie die Repertoire-Übersicht,
 *  OHNE eingereichten Zusatz — welcher Kurs neu importiert werden muss, steht als (!) an seiner Karte. */
describe('CourseListComponent ein Banner wie bei den Repertoires', () => {
  it('zeigt nur das Aktualisieren-Banner, keine Neu-holen-Legende (auch ohne Banner nicht)', async () => {
    const item = {
      bookId: 7, fileName: 'x.pgn', displayName: 'X', difficulty: null, rating: null, tags: null, description: null,
      puzzleCount: 1, solvedCount: 0, progressPercent: 0, lastMode: null, lastActivityAt: null, isOwned: true,
      isPinned: false, needsReimport: true,
    } as CourseListItem;
    await TestBed.configureTestingModule({
      imports: [CourseListComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: CourseService, useValue: { cachedCourses: () => null, getCourses: () => of([item]) } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(CourseListComponent);
    fixture.detectChanges();
    TestBed.inject(HttpTestingController).expectOne('/api/courses/reprocess/status').flush({
      currentVersion: 2, total: 5, stale: 4, reprocessableLocally: 4, refetchable: 0, needsReimport: 1 });
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.reprocess-banner')).not.toBeNull();
    expect(el.querySelector('.reprocess-banner .rb-text')!.children.length).withContext('nichts hineingereicht').toBe(1);
    expect(el.querySelector('[class*="reimport"]')).toBeNull();
    expect(el.querySelector('app-course-card app-stale-badge')).withContext('(!) an der Karte').not.toBeNull();
  });
});

/** UI-Sweep z1 (z1-rk-courses-banner-vorlauf): weniger Vorlauf vor der ersten Kurskarte. */
describe('CourseListComponent Vorlauf', () => {
  async function setup() {
    const item = {
      bookId: 7, fileName: 'x.pgn', displayName: 'X', difficulty: null, rating: null, tags: null, description: null,
      puzzleCount: 1, solvedCount: 0, progressPercent: 0, lastMode: null, lastActivityAt: null, isOwned: true,
      isPinned: false, needsReimport: true,
    } as CourseListItem;
    await TestBed.configureTestingModule({
      imports: [CourseListComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: CourseService, useValue: { cachedCourses: () => null, getCourses: () => of([item]) } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(CourseListComponent);
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    return { fixture, http: TestBed.inject(HttpTestingController) };
  }

  it('legt die Abschnitts-Unterzeile ins ⓘ des Abschnittskopfs', async () => {
    const { fixture } = await setup();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.section-hint')).toBeNull();
    expect(el.querySelector('.overview-section-head app-help-hint')).not.toBeNull();
    fixture.nativeElement.remove();
  });

  it('beschriftet die Kopfknöpfe per aria-label (am Handy nur Symbol)', async () => {
    const { fixture } = await setup();
    const buttons = Array.from(fixture.nativeElement.querySelectorAll('.header-actions button') as NodeListOf<HTMLElement>);
    expect(buttons.length).toBe(2);
    for (const b of buttons) {
      expect(b.getAttribute('aria-label')).toBeTruthy();
      expect(b.querySelector('.btn-label')).not.toBeNull();
    }
    fixture.nativeElement.remove();
  });

  // UI-Sweep z2 (z2-rk-courses-vorlauf): Erklärsatz in jeder Breite hinter dem ⓘ, Suchfeld in der Kopfzeile.
  it('zeigt den Erklärsatz nur im ⓘ und setzt das Suchfeld in die Kopfzeile', async () => {
    const { fixture } = await setup();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('p.intro')).toBeNull();
    const hint = el.querySelector('.title-row app-help-hint.intro-hint') as HTMLElement;
    expect(getComputedStyle(hint).display).not.toBe('none');
    expect(el.querySelector('.header > mat-form-field.list-search')).not.toBeNull();
    fixture.nativeElement.remove();
  });

  // UI-Sweep z2 (z2-rk-courses-kopf-symbole): Hauptknopf behält am Handy einen Kurztext, erst ≤ 380 px nur „+".
  it('hält am Handy einen Kurztext am Hauptknopf und nutzt fürs Importieren appIconLabel', async () => {
    const { fixture } = await setup();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.header-actions button.mat-mdc-unelevated-button .btn-label-short')).not.toBeNull();
    const css = ((CourseListComponent as any).ɵcmp.styles as string[]).join('\n').replace(/\s+/g, ' ');
    const phone = css.slice(css.indexOf('@media (max-width: 599.98px)'), css.indexOf('@media (max-width: 380px)'));
    expect(phone).toMatch(/\.btn-label-short[^{]*\{ ?display: inline/);
    expect(css.slice(css.indexOf('@media (max-width: 380px)'))).toMatch(/\.btn-label-short[^{]*\{ ?display: none/);
    fixture.nativeElement.remove();
  });

  // a1-rk-kurse-tablet-kopf (DESIGN 5.1): am Tablet Titel links + Knöpfe rechts, Suche volle Breite darunter.
  it('setzt am Tablet (600–1023 px) die Knöpfe rechts und die Suche in eine eigene Zeile', async () => {
    // seit d12 gemeinsam mit /repertoires: Regel .overview-head in src/_overview.scss (Wache overview-consistency.spec.ts)
    const { fixture } = await setup();
    expect((fixture.nativeElement as HTMLElement).querySelector('.header.overview-head')).not.toBeNull();
    const rules: string[] = [];
    for (const sheet of Array.from(document.styleSheets)) {
      let list: CSSRuleList; try { list = sheet.cssRules; } catch { continue; }
      for (const r of Array.from(list)) if (r instanceof CSSMediaRule && r.conditionText.includes('max-width: 1023.98px')) rules.push(r.cssText);
    }
    const tablet = rules.join('\n');
    expect(tablet).toMatch(/\.overview-head \.list-search \{ ?order: 3; flex: 1 1 100%; margin: 0/);
    expect(tablet).toMatch(/\.overview-head \.header-actions \{ ?margin-left: auto/);
    fixture.nativeElement.remove();
  });
});

/** Der Import-Knopf legt einen KURS aus einer beliebigen PGN an (eigene Partien, Sammlung, Chessable-PGN) — er heißt
 *  deshalb „Kurs hochladen“, nicht „Partien importieren“ (User-Hinweis 2026-10-14). */
describe('Kursliste: Import-Knopf heißt nach dem, was er anlegt', () => {
  for (const [lang, word] of [['de', 'Kurs'], ['en', 'course'], ['hr', 'tečaj'], ['hu', 'Kurzus']] as const) {
    it(`${lang}: Knopf und Dialogtitel nennen den Kurs`, async () => {
      const res = await fetch(`/i18n/${lang}.json`).then(r => r.ok ? r : fetch(`/base/i18n/${lang}.json`));
      const imp = (await res.json()).courses.import as { button: string; title: string };
      expect(imp.button).toContain(word);
      expect(imp.title).toContain(word);
    });
  }
});
