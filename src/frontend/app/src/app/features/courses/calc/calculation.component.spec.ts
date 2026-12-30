import { CourseLanguageService } from '../course-language.service';
import { OverlayContainer } from '@angular/cdk/overlay';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, NavigationCancel, convertToParamMap, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { BehaviorSubject, Subject, of, throwError } from 'rxjs';
import { CalculationComponent, CalcPositionGroup } from './calculation.component';
import {
  CalcBook, CalcPosition, CalcPositionListItem, CalcReviewSaved, CalculationService,
} from './calculation.service';
import { CalcGradeDialogResult } from './calc-grade-dialog.component';
import { CALC_NOTICE_PREFIX } from './calc-local.util';
import { CalcReviewPatch } from './calc-review.util';
import { findNode, lines } from './calc-tree.util';
import { VisibilityStopwatch } from '../../puzzles/visibility-stopwatch';
import { OfflineService } from '../../../core/offline.service';

const START = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4';

function position(overrides: Partial<CalcPosition> = {}): CalcPosition {
  return {
    id: 7, bookId: 1, round: '3', title: 'Aufgabe 3', chapter: null,
    fen: START, setupMoves: '', comment: 'Weiß am Zug — was rechnest du?',
    treeJson: null, treeUpdatedAt: null,
    ...overrides,
  };
}

/**
 * Server-Attrappe für den Review-Endpoint: übernimmt nur die GESETZTEN Felder und ADDIERT die
 * Zeit — genau das Verhalten, gegen das die Komponente gebaut ist.
 */
function fakeReviewServer() {
  const state = new Map<number, CalcReviewSaved>();
  return (id: number, patch: CalcReviewPatch): CalcReviewSaved => {
    const cur = state.get(id)
      ?? { bookPuzzleId: id, chosenSan: null, chosenUci: null, secondsSpent: 0, grade: null };
    const next: CalcReviewSaved = {
      bookPuzzleId: id,
      chosenSan: 'chosenSan' in patch ? patch.chosenSan ?? null : cur.chosenSan,
      chosenUci: 'chosenUci' in patch ? patch.chosenUci ?? null : cur.chosenUci,
      secondsSpent: cur.secondsSpent + (patch.secondsDelta ?? 0),
      grade: 'grade' in patch ? patch.grade ?? null : cur.grade,
    };
    state.set(id, next);
    return next;
  };
}

/**
 * Dialog-Attrappe: merkt sich, WOMIT geöffnet wurde, und liefert das eingestellte Ergebnis.
 * `undefined` = weggeklickt (der Normalfall, wenn nichts eingestellt wurde).
 */
function fakeDialog() {
  const opened: { grade: unknown; chosenSan: unknown }[] = [];
  // Bewusst `unknown`: der Dialog wird über Angular Material geschlossen, und dessen
  // `mat-dialog-close`-Attribut liefert auch schon mal einen leeren STRING statt `undefined`.
  // Genau solche Fremdwerte muss die Komponente aushalten (siehe Ergebnis-Dialog-Tests).
  let result: unknown;
  return {
    opened,
    setResult(value: CalcGradeDialogResult | undefined | unknown): void { result = value; },
    open(_component: unknown, config?: { data?: { grade: unknown; chosenSan: unknown } }) {
      opened.push(config?.data ?? { grade: undefined, chosenSan: undefined });
      return { afterClosed: () => of(result) };
    },
  };
}

/** Komponente ohne Template, mit Stub-Abhängigkeiten — für die reine Bedienlogik. */
function make(
  api: Partial<Record<'getBook' | 'getPosition' | 'saveTree' | 'deleteTree' | 'saveReview' | 'getPublicBook', unknown>> = {},
  route: { pos?: string | null; chapter?: string | null } = {},
  loggedIn = true,
  auth: unknown = { isLoggedIn: loggedIn },
) {
  const saved: { id: number; json: string }[] = [];
  const deleted: number[] = [];
  const warnings: string[] = [];
  const reviews: { id: number; patch: CalcReviewPatch }[] = [];
  const reviewServer = fakeReviewServer();
  const snackbarAction = new Subject<void>();
  const apiStub = {
    getBook: () => of({ bookId: 1, displayName: 'B', isCalculation: true, positions: [] }),
    getPosition: () => of(position()),
    saveTree: (id: number, json: string) => { saved.push({ id, json }); return of({ bookPuzzleId: id, updatedAt: '2026-07-28T10:00:00Z' }); },
    deleteTree: (id: number) => { deleted.push(id); return of(undefined); },
    saveReview: (id: number, patch: CalcReviewPatch) => { reviews.push({ id, patch }); return of(reviewServer(id, patch)); },
    // Kapitel-Uhr im Konto (1.020.1)
    getChapterTimes: () => of({}),
    setChapterTimes: () => of({}),
    ...api,
  };
  const queryParams: Record<string, string | null> = { pos: route.pos ?? null, chapter: route.chapter ?? null };
  const dialog = fakeDialog();
  const navigated: Record<string, unknown>[] = [];
  const reload = jasmine.createSpy('reload');
  const routerEvents = new Subject<unknown>();
  const routerState: { navigation: unknown } = { navigation: null };
  const component = new CalculationComponent(
    {
      snapshot: {
        paramMap: { get: () => '1' },
        queryParamMap: { get: (k: string) => queryParams[k] ?? null },
      },
    } as never,
    {
      navigate: (_commands: unknown, extras?: { queryParams?: Record<string, unknown> }) => {
        navigated.push(extras?.queryParams ?? {});
        return Promise.resolve(true);
      },
      // Nur so viel Router, wie der Rückweg aus der Analyse braucht: `merge` mit der Query der Route.
      createUrlTree: (_commands: unknown, extras?: { queryParams?: Record<string, unknown> }) =>
        ({ queryParams: { ...queryParams, ...(extras?.queryParams ?? {}) } }),
      serializeUrl: (tree: { queryParams: Record<string, unknown> }) => {
        const q = Object.entries(tree.queryParams)
          .filter(([, v]) => v !== null && v !== undefined)
          .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&');
        return '/courses/1/calc' + (q ? `?${q}` : '');
      },
      url: '/courses/1/calc',
      events: routerEvents,
      currentNavigation: () => routerState.navigation,
    } as never,
    apiStub as never,
    { boardTheme: 'brown', pieceSet: 'cburnett' } as never,
    // Die Attrappe liefert wie der echte Dienst eine Referenz zurück: die Komponente hängt sich
    // an `onAction()`, um „Training starten" direkt aus dem Hinweis heraus anzubieten.
    { warn: (m: string) => { warnings.push(m); return { onAction: () => snackbarAction }; } } as never,
    { instant: (k: string) => k } as never,
    auth as never,
    dialog as never,
    new CourseLanguageService({ currentLang: () => 'de', getFallbackLang: () => 'en' } as never),
    reload,
  );
  return { reload, routerEvents, routerState, component, saved, deleted, warnings, reviews, dialog, navigated, snackbarAction };
}

function listItem(pos: CalcPosition): CalcPositionListItem {
  return {
    id: pos.id, round: pos.round, title: pos.title, chapter: pos.chapter, hasTree: !!pos.treeJson,
    chosenSan: pos.chosenSan ?? null, chosenUci: pos.chosenUci ?? null,
    secondsSpent: pos.secondsSpent ?? 0, grade: pos.grade ?? null,
  };
}

/** Stellung laden, ohne den HTTP-Pfad zu bemühen (applyPosition ist der Kern davon). */
function load(component: CalculationComponent, pos: CalcPosition = position()): void {
  component.position = pos;
  // Die Sprunglisten-Zeile ist die Quelle für Wahl/Zeit/Stufe — sie muss VOR applyPosition stehen.
  component.positions = [listItem(pos)];
  // Gearbeitet wird auf den Kapitel-Gruppen: ohne sie gäbe es kein Kapitel und keine Nummerierung.
  const inner = component as unknown as {
    groupPositions(items: CalcPositionListItem[]): CalcPositionGroup[];
    applyPosition(p: CalcPosition): void;
  };
  component.groups = inner.groupPositions(component.positions);
  component.chapterIndex = 0;
  component.index = 0;
  inner.applyPosition(pos);
}

function item(id: number, overrides: Partial<CalcPositionListItem> = {}): CalcPositionListItem {
  return {
    id, round: String(id), title: null, chapter: null, hasTree: false,
    chosenSan: null, chosenUci: null, secondsSpent: 0, grade: null, ...overrides,
  };
}

/** Ganzes Buch über den echten Ladeweg holen (Sprungliste + Gruppen + Summen in einem Rutsch). */
function makeWithBook(book: Partial<CalcBook> & { positions: CalcPositionListItem[] }) {
  const full: CalcBook = { bookId: 1, displayName: 'B', isCalculation: true, ...book };
  const made = make({
    getBook: () => of(full),
    getPosition: (id: number) => {
      const row = full.positions.find(p => p.id === id) ?? full.positions[0];
      return of(position({ id: row.id, round: row.round, title: row.title, chapter: row.chapter }));
    },
  });
  (made.component as unknown as { loadBook(requested: number | null): void }).loadBook(null);
  return made;
}

describe('CalculationComponent', () => {
  it('creates (template AOT-compiles + DI resolves)', async () => {
    await TestBed.configureTestingModule({
      imports: [CalculationComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(CalculationComponent);
    expect(fixture.componentInstance).toBeTruthy();
  });
});

describe('CalculationComponent Zug-Eingabe (Brett eingefroren)', () => {
  it('records a clicked move without ever moving the board', () => {
    const { component } = make();
    load(component);

    component.onMove({ orig: 'f3' as never, dest: 'e5' as never });

    // Das Brett zeigt weiter die Ausgangsstellung — nur der Baum wächst.
    expect(component.startFen).toBe(START);
    expect(component.lineCount).toBe(1);
    expect(findNode(component.tree, component.cursorId)!.san).toBe('Nxe5');
    // Die Cursor-FEN (nur intern, für die Legalitätsprüfung) ist weitergezogen.
    expect(component.cursorFen).not.toBe(START);
  });

  it('opens the analysis board with the current line moves', () => {
    const { component, navigated } = make();
    load(component);
    component.onMove({ orig: 'f3' as never, dest: 'e5' as never });   // Nxe5 = f3e5

    component.analyzeCurrentLine();

    expect(navigated.length).toBe(1);
    expect(navigated[0]['fen']).toBe(component.startFen);
    expect(navigated[0]['moves']).toBe('f3e5');
  });

  it('keeps position and chapter in the way back from the analysis board', () => {
    // Ohne `?pos`/`?chapter` im `from` baute „Zurück" die Seite neu und wählte die erste OFFENE
    // Stellung des ersten offenen Kapitels — die gerade bewertete hat jetzt aber einen Baum.
    const { component, navigated } = makeWithBook({
      positions: [
        item(1, { chapter: 'A' }), item(2, { chapter: 'A' }),
        item(3, { chapter: 'B' }), item(4, { chapter: 'B' }),
      ],
    });
    component.jumpToPosition(4);
    component.onMove({ orig: 'f3' as never, dest: 'e5' as never });

    component.analyzeCurrentLine();

    expect(navigated[navigated.length - 1]['from']).toBe('/courses/1/calc?pos=4&chapter=B');
  });

  // 2026-11-29: das Analysebrett nennt oben den Kurs, darunter Kapitel · Stellung.
  it('gibt dem Analysebrett Kurs · Kapitel · Stellung als Titel mit', () => {
    const { component, navigated } = makeWithBook({
      displayName: 'Mein Kalkulationskurs',
      positions: [item(1, { chapter: 'A' }), item(2, { chapter: 'B', title: 'Aufgabe 7' })],
    });
    component.jumpToPosition(2);
    component.analyzeCurrentLine();
    expect(navigated[navigated.length - 1]['title']).toBe('Mein Kalkulationskurs');
    expect(navigated[navigated.length - 1]['sub']).toBe('B · Aufgabe 7');
  });

  it('keeps the entry position in the way back even before the URL was ever synced', () => {
    // Der erste Einstieg schreibt `pos` NICHT in die URL — `router.url` allein reichte also nicht.
    const { component, navigated } = makeWithBook({
      positions: [item(1, { chapter: 'A', hasTree: true }), item(2, { chapter: 'A' })],
    });
    expect(component.position?.id).toBe(2);
    expect(navigated.length).toBe(0);

    component.analyzeCurrentLine();

    expect(navigated[0]['from']).toBe('/courses/1/calc?pos=2&chapter=A');
  });

  it('records moves for BOTH sides in one line', () => {
    const { component } = make();
    load(component);
    component.onMove({ orig: 'f3' as never, dest: 'e5' as never });   // Weiß
    component.onMove({ orig: 'c6' as never, dest: 'e5' as never });   // Schwarz
    expect(lines(component.tree)[0].moves.map(m => m.san)).toEqual(['Nxe5', 'Nxe5']);
  });

  it('ignores an illegal click', () => {
    const { component } = make();
    load(component);
    component.onMove({ orig: 'a1' as never, dest: 'a8' as never });
    expect(component.lineCount).toBe(0);
    expect(component.atStart).toBeTrue();
  });

  it('blocks input on an illegal diagram position', () => {
    const { component } = make();
    load(component, position({ fen: '8/8/8/3p4/8/8/8/8 w - - 0 1' }));   // ohne Könige → chess.js lehnt ab
    expect(component.illegalPosition).toBeTrue();
    component.onMove({ orig: 'd5' as never, dest: 'd4' as never });
    expect(component.lineCount).toBe(0);
  });

  it('orients the board toward the side to move', () => {
    const { component } = make();
    load(component);
    expect(component.orientation).toBe('white');
    load(component, position({ fen: '8/8/8/4k3/8/8/4K3/8 b - - 0 7' }));
    expect(component.orientation).toBe('black');
    component.flipBoard();
    expect(component.orientation).toBe('white');
  });

  it('replays the (non-solution) setup moves into the start position', () => {
    const { component } = make();
    load(component, position({
      fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      setupMoves: 'e2e4 e7e5',
    }));
    expect(component.startFen).toContain('4p3');       // schwarzer Bauer steht auf e5
    expect(component.orientation).toBe('white');
    expect(component.illegalPosition).toBeFalse();
  });
});

describe('CalculationComponent Linien & Abzweigungen', () => {
  it('(+) starts a new line from the start position', () => {
    const { component } = make();
    load(component);
    component.onMove({ orig: 'f3' as never, dest: 'e5' as never });
    expect(component.atStart).toBeFalse();

    component.startNewLine();
    expect(component.atStart).toBeTrue();

    component.onMove({ orig: 'd2' as never, dest: 'd4' as never });
    expect(component.lineCount).toBe(2);
  });

  it('branches off in the middle of a line', () => {
    const { component } = make();
    load(component);
    component.onMove({ orig: 'f3' as never, dest: 'e5' as never });
    const branchPoint = component.cursorId;
    component.onMove({ orig: 'c6' as never, dest: 'e5' as never });
    expect(component.lineCount).toBe(1);

    component.setCursor(branchPoint);              // mitten in die Linie zurück
    component.onMove({ orig: 'd7' as never, dest: 'd6' as never });

    const all = lines(component.tree);
    expect(all.length).toBe(2);
    expect(all[1].sharedPrefix).toBe(1);           // 1. Nxe5 wird geteilt
    expect(all[1].moves.map(m => m.san)).toEqual(['Nxe5', 'd6']);
  });

  it('does not duplicate a line when the same move is replayed', () => {
    const { component } = make();
    load(component);
    component.onMove({ orig: 'f3' as never, dest: 'e5' as never });
    component.startNewLine();
    component.onMove({ orig: 'f3' as never, dest: 'e5' as never });   // derselbe Zug erneut
    expect(component.lineCount).toBe(1);
  });

  it('navigates within the line and switches lines', () => {
    const { component } = make();
    load(component);
    component.onMove({ orig: 'f3' as never, dest: 'e5' as never });
    const first = component.cursorId;
    component.onMove({ orig: 'c6' as never, dest: 'e5' as never });
    const second = component.cursorId;

    component.goBack();
    expect(component.cursorId).toBe(first);
    component.goForward();
    expect(component.cursorId).toBe(second);

    component.startNewLine();
    component.onMove({ orig: 'd2' as never, dest: 'd4' as never });
    const otherLineLeaf = component.cursorId;

    component.switchLine(-1);
    expect(component.cursorId).toBe(second);       // zurück auf die erste Linie
    component.switchLine(1);
    expect(component.cursorId).toBe(otherLineLeaf);
  });

  it('goBack at the start position does nothing', () => {
    const { component } = make();
    load(component);
    component.goBack();
    expect(component.atStart).toBeTrue();
  });

  it('take-back removes the selected move and its continuation', () => {
    const { component } = make();
    load(component);
    component.onMove({ orig: 'f3' as never, dest: 'e5' as never });
    const first = component.cursorId;
    component.onMove({ orig: 'c6' as never, dest: 'e5' as never });

    component.deleteFromCursor();
    expect(component.cursorId).toBe(first);
    expect(lines(component.tree)[0].moves.length).toBe(1);

    component.deleteFromCursor();
    expect(component.lineCount).toBe(0);
    expect(component.atStart).toBeTrue();
  });

  it('deleting a line keeps the shared moves of the other line', () => {
    const { component } = make();
    load(component);
    component.onMove({ orig: 'f3' as never, dest: 'e5' as never });
    const branchPoint = component.cursorId;
    component.onMove({ orig: 'c6' as never, dest: 'e5' as never });
    component.setCursor(branchPoint);
    component.onMove({ orig: 'd7' as never, dest: 'd6' as never });

    component.deleteLine(lines(component.tree)[1].leafId);

    const all = lines(component.tree);
    expect(all.length).toBe(1);
    expect(all[0].moves.map(m => m.san)).toEqual(['Nxe5', 'Nxe5']);
  });
});

describe('CalculationComponent Bewertungen & Kommentare', () => {
  it('applies and toggles glyph and evaluation on the selected move', () => {
    const { component } = make();
    load(component);
    component.onMove({ orig: 'f3' as never, dest: 'e5' as never });

    component.applyGlyph('??');
    component.applyEval('⩲');
    expect(component.cursorNode!.glyph).toBe('??');
    expect(component.cursorNode!.evaluation).toBe('⩲');

    component.applyGlyph('??');                      // gleiches Symbol → aus
    expect(component.cursorNode!.glyph).toBeUndefined();

    component.applyEval('±');
    component.clearAnnotations();
    expect(component.cursorNode!.evaluation).toBeUndefined();
  });

  it('never annotates the start position', () => {
    const { component } = make();
    load(component);
    component.applyGlyph('!!');
    component.applyEval('∞');
    const root = findNode(component.tree, component.tree.rootId)!;
    expect(root.glyph).toBeUndefined();
    expect(root.evaluation).toBeUndefined();
  });

  it('stores the comment of the selected move and of a line', () => {
    const { component } = make();
    load(component);
    component.onMove({ orig: 'f3' as never, dest: 'e5' as never });

    component.cursorComment = 'gewinnt einen Bauern';
    component.saveCursorComment();
    expect(component.cursorNode!.comment).toBe('gewinnt einen Bauern');

    component.onLineComment({ nodeId: component.cursorId, text: 'doch nur Ausgleich' });
    expect(component.cursorNode!.comment).toBe('doch nur Ausgleich');
    expect(component.cursorComment).toBe('doch nur Ausgleich');
  });
});

describe('CalculationComponent Speichern', () => {
  it('saves the tree and marks the position as worked on', () => {
    const { component, saved } = make();
    load(component);
    component.onMove({ orig: 'f3' as never, dest: 'e5' as never });

    component.flushSave();

    expect(saved.length).toBe(1);
    expect(saved[0].id).toBe(7);
    expect(JSON.parse(saved[0].json).nodes.length).toBe(2);
    expect(component.positions[0].hasTree).toBeTrue();
    expect(component.savedAt).not.toBeNull();
  });

  it('does not save when nothing changed', () => {
    const { component, saved } = make();
    load(component);
    component.flushSave();
    expect(saved.length).toBe(0);
  });

  it('discards a stored tree when the last move is taken back', () => {
    const { component, saved, deleted } = make();
    load(component, position({
      treeJson: JSON.stringify({
        version: 1, startFen: START, rootId: 0, nextId: 2,
        nodes: [
          { id: 0, parentId: null, san: '', uci: '', fen: START, childIds: [1] },
          { id: 1, parentId: 0, san: 'Nxe5', uci: 'f3e5', fen: 'x', childIds: [] },
        ],
      }),
      treeUpdatedAt: '2026-07-27T10:00:00Z',
    }));
    expect(component.lineCount).toBe(1);            // gespeicherter Baum wurde geladen

    component.setCursor(1);
    component.deleteFromCursor();
    component.flushSave();

    expect(saved.length).toBe(0);
    expect(deleted).toEqual([7]);
    expect(component.positions[0].hasTree).toBeFalse();
    expect(component.savedAt).toBeNull();
  });

  it('keeps the change pending and warns when saving fails', () => {
    const { component, warnings } = make({ saveTree: () => throwError(() => new Error('offline')) });
    load(component);
    // Läuft das Training, meldet sich der Hinweis „Training läuft nicht" nicht zu Wort — hier
    // geht es um das Scheitern des Speicherns.
    component.startTraining();
    component.onMove({ orig: 'f3' as never, dest: 'e5' as never });

    component.flushSave();
    expect(warnings).toEqual(['calc.saveFailed']);
    expect(component.saving).toBeFalse();
    component.stopTraining();   // sonst tickt die Kapitel-Uhr bis zum Ende des Laufs

    // Erneuter Versuch möglich, weil die Änderung als „noch offen" markiert bleibt.
    const { component: c2, saved } = make();
    load(c2);
    c2.onMove({ orig: 'f3' as never, dest: 'e5' as never });
    c2.flushSave();
    expect(saved.length).toBe(1);
  });

  it('flusht bei pagehide (Reload/Tab-Schließen) den offenen Baum — ngOnDestroy läuft dort nicht', () => {
    // Delta-Review 2026-08-09: F5/Tab-Schließen ruft KEIN ngOnDestroy; der seit dem letzten
    // Autosave offene Baum-Stand (bis AUTOSAVE_MS) ging sonst verloren. `pagehide` sichert ihn.
    const saved: { id: number; json: string }[] = [];
    const { component } = make({
      saveTree: (id: number, json: string) => {
        saved.push({ id, json });
        return of({ bookPuzzleId: id, updatedAt: '2026-07-28T10:00:00Z' });
      },
    });
    load(component, position({ id: 7 }));
    component.onMove({ orig: 'f3' as never, dest: 'e5' as never });   // Edit liegt im Autosave-Fenster
    expect(saved.length).toBe(0);

    component.onPageHide();                        // wie der window:pagehide-HostListener

    expect(saved.length).toBe(1);
    expect(saved[0].id).toBe(7);
  });

  it('pagehide angemeldet: Baum und Bewertung gehen als „leaving" hinaus, auch wenn ein älterer Stand unterwegs ist', () => {
    const trees: { json: string; leaving: boolean }[] = [];
    const patches: { patch: CalcReviewPatch; leaving: boolean }[] = [];
    const { component } = make({
      saveTree: (_id: number, json: string, o?: { leaving?: boolean }) => { trees.push({ json, leaving: !!o?.leaving }); return new Subject(); },
      saveReview: (_id: number, patch: CalcReviewPatch, o?: { leaving?: boolean }) => { patches.push({ patch, leaving: !!o?.leaving }); return new Subject(); },
    });
    load(component);
    component.onMove({ orig: 'f3' as never, dest: 'e5' as never });
    component.flushSave();                         // v1 unterwegs
    component.startNewLine();
    component.onMove({ orig: 'd2' as never, dest: 'd4' as never });
    component.applyGrade(3);                       // unterwegs

    component.onPageHide();

    expect(trees.map(t => t.leaving)).toEqual([false, true]);
    expect(lines(JSON.parse(trees[1].json)).length).toBe(2);
    expect(patches.map(p => p.leaving)).toEqual([false, true]);
    expect(patches[1].patch.grade).toBe(3);
    expect(component.savedAt).toBeNull();
  });

  describe('Kontowechsel im Tab', () => {
    const COPY = 'rookhub_calc_unload_990741_8';
    const TREE = '{"v":1}';
    beforeEach(() => {
      jasmine.clock().install();
      localStorage.setItem(COPY, JSON.stringify({ tree: TREE, known: [null], stamp: 's' }));
    });
    afterEach(() => { jasmine.clock().uninstall(); localStorage.removeItem(COPY); });

    function open() {
      const user$ = new BehaviorSubject<{ userId: number } | null>({ userId: 990741 });
      const items = [item(7), item(8)];
      const auth = { currentUser$: user$, get currentUser() { return user$.value; }, get isLoggedIn() { return !!user$.value; } };
      const made = make({
        getBook: () => of({ bookId: 1, displayName: 'B', isCalculation: true, positions: items }),
        // Die Nachfrage nach Stellung 8 im Hintergrund bleibt offen, das Öffnen selbst antwortet.
        getPosition: (id: number) => (id === 8 && user$.value?.userId === 990741 ? new Subject() : of(position({ id }))),
      }, {}, true, auth);
      spyOn((made.component as unknown as { courseLang: CourseLanguageService }).courseLang, 'ensureLanguages');
      made.component.ngOnInit();
      return { ...made, user$ };
    }

    it('zeigt und sendet Kopien des alten Kontos nicht unter dem neuen, sondern lädt die Seite neu', () => {
      const { component, user$, saved, reviews, reload } = open();
      component.onMove({ orig: 'f3' as never, dest: 'e5' as never });   // noch im Autosave-Fenster
      user$.next({ userId: 990742 });
      component.applyGrade(3);
      component.nextPosition();
      jasmine.clock().tick(5_000);
      expect(component.position?.id).toBe(8);
      expect(lines(component.tree).length).toBe(0);
      expect(saved).toEqual([]);
      expect(reviews).toEqual([]);
      expect(reload).toHaveBeenCalledTimes(1);
      expect(JSON.parse(localStorage.getItem(COPY)!).tree).toBe(TREE);
      const own = 'rookhub_calc_unload_990741_7';
      expect(JSON.parse(localStorage.getItem(own)!).tree).withContext('eigener Zug liegt bereit').toContain('Nxe5');
      localStorage.removeItem(own);
      component.ngOnDestroy();
      expect(saved).toEqual([]);
    });

    it('läuft schon eine Navigation, wird nicht neu geladen — außer sie scheitert', () => {
      const { component, user$, reload, routerEvents, routerState } = open();
      routerState.navigation = {};
      user$.next(null);
      jasmine.clock().tick(1);
      expect(reload).not.toHaveBeenCalled();
      routerEvents.next(new NavigationCancel(1, '/login', ''));
      expect(reload).toHaveBeenCalledTimes(1);
      component.ngOnDestroy();
    });

    it('ein neues Token desselben Kontos stört nicht', () => {
      const { component, user$, saved, reload } = open();
      component.onMove({ orig: 'f3' as never, dest: 'e5' as never });
      user$.next({ userId: 990741 });
      jasmine.clock().tick(2_000);
      expect(reload).not.toHaveBeenCalled();
      expect(saved.map(s => s.id)).toEqual([7]);
      component.ngOnDestroy();
    });
  });

  it('kommt die Seite aus dem Hintergrund zurück, misst die Stellungs-Uhr weiter', () => {
    const { component } = make();
    load(component);
    component.startTraining();
    component.onPageHide();
    const training = (component as unknown as { training: { watchPositionId: number | null } }).training;
    expect(training.watchPositionId).toBeNull();
    component.onPageShow({ persisted: false } as PageTransitionEvent);
    expect(training.watchPositionId).toBeNull();
    component.onPageShow({ persisted: true } as PageTransitionEvent);
    expect(training.watchPositionId).toBe(7);
    component.stopTraining();
  });

  it('rettet den Baum der alten Stellung, wenn der Save beim Stellungswechsel scheitert', () => {
    const saved: { id: number; json: string }[] = [];
    let fail = true;
    const { component } = make({
      saveTree: (id: number, json: string) => {
        if (fail) return throwError(() => new Error('offline'));
        saved.push({ id, json });
        return of({ bookPuzzleId: id, updatedAt: '2026-07-28T10:00:00Z' });
      },
    });
    load(component, position({ id: 7 }));
    component.onMove({ orig: 'f3' as never, dest: 'e5' as never });
    component.flushSave();                       // scheitert → Snapshot bleibt an Stellung 7 hängen
    expect(saved.length).toBe(0);

    fail = false;
    load(component, position({ id: 8 }));        // Wechsel: `tree` ist jetzt der Baum von Stellung 8
    component.flushSave();

    expect(saved.length).toBe(1);
    expect(saved[0].id).toBe(7);                 // der gerettete Baum, nicht die neue Stellung
    expect(JSON.parse(saved[0].json).nodes.length).toBe(2);
  });

  it('schickt einen bewusst geleerten Baum nicht doch noch aus der Outbox hoch', () => {
    // Regression: ein zuvor GESCHEITERTER Save liegt in der Outbox. Nimmt der Nutzer den Zug
    // danach zurück (Baum leer, nie gespeichert), wurde der alte Stand trotzdem gesendet.
    const saved: { id: number; json: string }[] = [];
    let fail = true;
    const { component } = make({
      saveTree: (id: number, json: string) => {
        if (fail) return throwError(() => new Error('offline'));
        saved.push({ id, json });
        return of({ bookPuzzleId: id, updatedAt: '2026-07-28T10:00:00Z' });
      },
    });
    load(component, position({ id: 7 }));
    component.onMove({ orig: 'f3' as never, dest: 'e5' as never });
    component.flushSave();                       // scheitert → Stand liegt in der Outbox
    expect(saved.length).toBe(0);

    fail = false;
    component.setCursor(1);
    component.deleteFromCursor();                // Zug zurücknehmen → Baum ist wieder leer
    component.flushSave();

    expect(saved.length).toBe(0);                // nichts hochgeschrieben
    expect(component.positions[0].hasTree).toBeFalse();
  });

  it('rollt einen erfolgreich gespeicherten Stand nicht auf einen älteren zurück', () => {
    // Regression: Save v1 scheitert SPÄT, während v2 schon in der Outbox liegt — das Requeue
    // von v1 hätte den Server beim nächsten Flush auf den alten Stand zurückgesetzt.
    const first = new Subject<{ bookPuzzleId: number; updatedAt: string }>();
    const saved: { id: number; json: string }[] = [];
    let call = 0;
    const { component } = make({
      saveTree: (id: number, json: string) => {
        call++;
        if (call === 1) return first;            // v1 bleibt offen
        saved.push({ id, json });
        return of({ bookPuzzleId: id, updatedAt: '2026-07-28T10:00:00Z' });
      },
    });
    load(component, position({ id: 7 }));
    component.onMove({ orig: 'f3' as never, dest: 'e5' as never });
    component.flushSave();                       // v1 unterwegs
    component.startNewLine();
    component.onMove({ orig: 'd2' as never, dest: 'd4' as never });   // zweite Variante
    component.flushSave();                       // v2 wartet (v1 noch unterwegs)

    first.error(new Error('offline'));           // v1 scheitert nachträglich
    component.flushSave();                       // schickt v2 — NICHT v1

    expect(saved.length).toBe(1);
    expect(lines(JSON.parse(saved[0].json)).length).toBe(2);   // v2 = zwei Varianten
  });

  it('schickt zwei Stände derselben Stellung nie parallel (Reihenfolge am Server)', () => {
    // Regression (Codereview 2026-08-07): der Server-Upsert ist ein reines „last write wins" ohne
    // Versions-Token. Gingen v1 und v2 derselben Stellung gleichzeitig raus, konnte v1 NACH v2
    // ankommen → der ältere Baum blieb gespeichert. Erwartung: v2 wartet, bis v1 beantwortet ist.
    const first = new Subject<{ bookPuzzleId: number; updatedAt: string }>();
    const sent: string[] = [];
    let call = 0;
    const { component } = make({
      saveTree: (id: number, json: string) => {
        call++; sent.push(json);
        if (call === 1) return first;            // v1 bleibt offen
        return of({ bookPuzzleId: id, updatedAt: '2026-07-28T10:00:00Z' });
      },
    });
    load(component, position({ id: 7 }));
    component.onMove({ orig: 'f3' as never, dest: 'e5' as never });
    component.flushSave();                       // v1 unterwegs
    component.startNewLine();
    component.onMove({ orig: 'd2' as never, dest: 'd4' as never });
    component.flushSave();                       // v2 darf NICHT parallel losgehen

    expect(sent.length).toBe(1);

    first.next({ bookPuzzleId: 7, updatedAt: '2026-07-28T10:00:00Z' });
    first.complete();                            // v1 beantwortet → v2 geht automatisch raus

    expect(sent.length).toBe(2);
    expect(lines(JSON.parse(sent[1])).length).toBe(2);
  });

  it('schickt auch zwei BEWERTUNGS-Patches derselben Stellung nie parallel', () => {
    // Gegenstück zum Baum-Test darüber (TODO-Nachprüfung 2026-08-09): der PATCH-Upsert für
    // Wahl/Stufe ist ebenfalls „last write wins" ohne Versions-Token. Gingen Stufe 2 und
    // Stufe 4 gleichzeitig raus und kämen vertauscht an, bliebe die ALTE Stufe gespeichert.
    // Erwartung: solange Anfrage 1 offen ist, wartet alles Weitere in der Outbox und geht
    // danach ZUSAMMENGEFASST raus — mit der jüngsten Stufe.
    const first = new Subject<CalcReviewSaved>();
    const sent: CalcReviewPatch[] = [];
    let call = 0;
    const { component } = make({
      saveReview: (id: number, patch: CalcReviewPatch) => {
        call++; sent.push(patch);
        if (call === 1) return first;
        return of({ bookPuzzleId: id, chosenSan: null, chosenUci: null, secondsSpent: 0, grade: patch.grade ?? null });
      },
    });
    load(component, position({ id: 7 }));

    component.applyGrade(2);                     // Anfrage 1 unterwegs (bleibt offen)
    component.applyGrade(3);                     // muss WARTEN
    component.applyGrade(4);                     // ebenfalls — verschmilzt in der Outbox

    expect(sent.length).toBe(1);
    expect(sent[0].grade).toBe(2);

    first.next({ bookPuzzleId: 7, chosenSan: null, chosenUci: null, secondsSpent: 0, grade: 2 });
    first.complete();                            // Slot frei → der aufgelaufene Stand geht raus

    expect(sent.length).toBe(2);
    expect(sent[1].grade).toBe(4);               // die JÜNGSTE Stufe, nicht die mittlere
  });

  it('lässt verschiedene Stellungen nicht aufeinander warten — Reihenfolge wie eingereiht (Charakterisierung Z20)', () => {
    const first = new Subject<{ bookPuzzleId: number; updatedAt: string }>();
    const sent: number[] = [];
    const { component } = make({
      saveTree: (id: number) => {
        sent.push(id);
        return id === 7 ? first : of({ bookPuzzleId: id, updatedAt: '2026-07-28T10:00:00Z' });
      },
    });
    load(component, position({ id: 7 }));
    component.onMove({ orig: 'f3' as never, dest: 'e5' as never });
    component.flushSave();                       // 7 bleibt offen
    load(component, position({ id: 8 }));
    component.onMove({ orig: 'f3' as never, dest: 'e5' as never });
    component.flushSave();                       // 8 geht trotzdem sofort raus
    expect(sent).toEqual([7, 8]);
    first.next({ bookPuzzleId: 7, updatedAt: '2026-07-28T10:00:00Z' });
    first.complete();
    expect(sent).toEqual([7, 8]);                // nichts nachzuschicken
  });

  it('fasst einen gescheiterten Bewertungs-Patch mit dem inzwischen wartenden zusammen — alte Zeit-Marke bleibt (Charakterisierung Z20)', () => {
    const first = new Subject<CalcReviewSaved>();
    const sent: CalcReviewPatch[] = [];
    let call = 0;
    const { component, warnings } = make({
      saveReview: (id: number, patch: CalcReviewPatch) => {
        call++; sent.push({ ...patch });
        if (call === 1) return first;
        return of({ bookPuzzleId: id, chosenSan: null, chosenUci: null, secondsSpent: 0, grade: patch.grade ?? null });
      },
    });
    load(component, position({ id: 7 }));
    component.startTraining();
    const inner = component as unknown as { training: { watch: { stop(): number } }; harvestWatch(): void; sendReviews(): void };
    spyOn(inner.training.watch, 'stop').and.returnValues(30, 12);
    inner.harvestWatch();                        // Anfrage 1 (30 s, Marke A) unterwegs
    (component as unknown as { beginWatch(id: number): void }).beginWatch(7);
    component.applyGrade(3);                     // wartet
    inner.harvestWatch();                        // + 12 s mit Marke B, wartet ebenfalls
    expect(sent.length).toBe(1);
    const tokenA = sent[0].secondsToken;

    first.error(new Error('timeout'));           // gescheitert: kein sofortiger Neuversuch
    expect(sent.length).toBe(1);
    expect(warnings).toContain('calc.review.saveFailed');

    inner.sendReviews();                         // nächster Anlauf: EIN zusammengefasster Patch
    expect(sent.length).toBe(2);
    expect(sent[1].grade).toBe(3);
    expect(sent[1].secondsDelta).toBe(42);
    expect(sent[1].secondsToken).toBe(tokenA);
    component.ngOnDestroy();
  });

  it('serialisiert auch Löschen gegen einen danach neu angelegten Baum', () => {
    // Sonst könnte das DELETE nach dem PUT beim Server ankommen und den neuen Baum wegräumen.
    const del = new Subject<void>();
    const saved: { id: number; json: string }[] = [];
    const { component } = make({
      deleteTree: () => del,
      saveTree: (id: number, json: string) => {
        saved.push({ id, json });
        return of({ bookPuzzleId: id, updatedAt: '2026-07-28T10:00:00Z' });
      },
    });
    load(component, position({
      treeJson: JSON.stringify({
        version: 1, startFen: START, rootId: 0, nextId: 2,
        nodes: [
          { id: 0, parentId: null, san: '', uci: '', fen: START, childIds: [1] },
          { id: 1, parentId: 0, san: 'Nxe5', uci: 'f3e5', fen: 'x', childIds: [] },
        ],
      }),
      treeUpdatedAt: '2026-07-27T10:00:00Z',
    }));
    component.setCursor(1);
    component.deleteFromCursor();
    component.flushSave();                       // DELETE unterwegs

    component.onMove({ orig: 'f3' as never, dest: 'e5' as never });
    component.flushSave();                       // neuer Baum — darf nicht überholen
    expect(saved.length).toBe(0);

    del.next();
    del.complete();                              // DELETE beantwortet → jetzt erst speichern
    expect(saved.length).toBe(1);
  });

  it('schreibt eine späte Antwort der alten Stellung nicht in die neue Ansicht', () => {
    const answer = new Subject<{ bookPuzzleId: number; updatedAt: string }>();
    const { component } = make({ saveTree: () => answer });
    load(component, position({ id: 7 }));
    component.onMove({ orig: 'f3' as never, dest: 'e5' as never });
    component.flushSave();
    expect(component.saving).toBeTrue();

    load(component, position({ id: 8 }));        // Wechsel, während der Save noch unterwegs ist
    expect(component.saving).toBeFalse();
    answer.next({ bookPuzzleId: 7, updatedAt: '2026-07-28T10:00:00Z' });
    answer.complete();

    expect(component.saving).toBeFalse();
    expect(component.savedAt).toBeNull();        // „gespeichert um …" gehörte zu Stellung 7
  });
});

describe('CalculationComponent Laden', () => {
  it('ignoriert die überholte Antwort eines schnell weggeklickten Ladevorgangs', () => {
    const first = new Subject<CalcPosition>();
    const second = new Subject<CalcPosition>();
    const queue = [first, second];
    const { component } = make({ getPosition: () => queue.shift()! });
    component.bookId = 1;
    const loadPosition = (component as unknown as { loadPosition: (id: number) => void }).loadPosition.bind(component);

    loadPosition(7);
    loadPosition(8);                                        // schnell weitergeklickt

    second.next(position({ id: 8, fen: '8/8/8/4k3/8/8/4K3/8 b - - 0 7' }));
    second.complete();
    first.next(position({ id: 7 }));                        // ältere Antwort trifft ZULETZT ein
    first.complete();

    expect(component.position!.id).toBe(8);
    expect(component.startFen).toBe('8/8/8/4k3/8/8/4K3/8 b - - 0 7');
    expect(component.loading).toBeFalse();
  });
});

describe('CalculationComponent Tastatur', () => {
  it('maps the arrow keys to tree navigation', () => {
    const { component } = make();
    load(component);
    component.onMove({ orig: 'f3' as never, dest: 'e5' as never });
    const first = component.cursorId;
    component.onMove({ orig: 'c6' as never, dest: 'e5' as never });

    const press = (key: string, target: Partial<HTMLElement> = { tagName: 'DIV' }) => {
      let prevented = false;
      component.onKeydown({ key, target, preventDefault: () => { prevented = true; } } as never);
      return prevented;
    };

    expect(press('ArrowLeft')).toBeTrue();
    expect(component.cursorId).toBe(first);
    expect(press('ArrowRight')).toBeTrue();
    expect(component.cursorId).not.toBe(first);
    expect(press('a')).toBeFalse();                 // unbeteiligte Taste bleibt unangetastet
  });

  it('keeps its hands off keys typed into inputs', () => {
    const { component } = make();
    load(component);
    component.onMove({ orig: 'f3' as never, dest: 'e5' as never });
    const cursor = component.cursorId;
    component.onKeydown({ key: 'ArrowLeft', target: { tagName: 'INPUT' }, preventDefault: () => { /* egal */ } } as never);
    expect(component.cursorId).toBe(cursor);
  });

  it('leaves keys alone that an open chapter/position menu already handles', () => {
    const { component } = make();
    load(component);
    component.onMove({ orig: 'f3' as never, dest: 'e5' as never });
    const cursor = component.cursorId;
    const overlay = document.createElement('div');
    overlay.className = 'cdk-overlay-container';
    const item = document.createElement('button');
    overlay.appendChild(item);
    document.body.appendChild(overlay);
    try {
      component.onKeydown({ key: 'ArrowLeft', target: item, preventDefault: () => { /* egal */ } } as never);
      component.onKeydown({ key: 'ArrowLeft', target: { tagName: 'DIV' }, defaultPrevented: true, preventDefault: () => { /* egal */ } } as never);
      expect(component.cursorId).toBe(cursor);
    } finally {
      overlay.remove();
    }
  });
});

// Symbol-Erklärungen (Mouseover) prüft seit Zerlegung Z20 calc-annotate-card.component.spec.ts.

describe('CalculationComponent Kapitel-Training (Timer)', () => {
  beforeEach(() => {
    localStorage.clear();
    jasmine.clock().install();
  });
  afterEach(() => {
    jasmine.clock().uninstall();
    localStorage.clear();
  });

  /** Nur die Komponente, ohne Buch — der Speicher-Schlüssel braucht aber eine bookId. */
  function makeForTimer() {
    const { component } = make();
    component.bookId = 1;             // sonst hieße der Speicher-Schlüssel „…_undefined"
    return component;
  }

  it('zählt nur, solange das Training läuft, und persistiert je Sekunde', () => {
    const c = makeForTimer();
    load(c, position({ chapter: 'A' }));

    c.startTraining();
    jasmine.clock().tick(3000);
    expect(c.timerSeconds).toBe(3);
    expect(c.timerRunning).toBeTrue();

    c.stopTraining();
    jasmine.clock().tick(5000);
    expect(c.timerSeconds).toBe(3);   // pausiert = eingefroren
    expect(JSON.parse(localStorage.getItem('rookhub_calc_timer_1')!)).toEqual({ A: 3 });
  });

  it('kumuliert innerhalb des Kapitels über Stellungswechsel hinweg', () => {
    const c = makeForTimer();
    load(c, position({ id: 7, chapter: 'A' }));
    c.startTraining();
    jasmine.clock().tick(4000);

    load(c, position({ id: 8, chapter: 'A' }));   // nächste Stellung, GLEICHES Kapitel
    jasmine.clock().tick(2000);

    expect(c.timerSeconds).toBe(6);   // 4 + 2, ein Topf
  });

  it('führt je Kapitel einen eigenen Topf und lädt ihn beim Wechsel zurück', () => {
    const c = makeForTimer();
    load(c, position({ id: 7, chapter: 'A' }));
    c.startTraining();
    jasmine.clock().tick(4000);

    load(c, position({ id: 9, chapter: 'B' }));   // Kapitelwechsel: A wird gesichert, B startet leer
    expect(c.timerSeconds).toBe(0);
    jasmine.clock().tick(2000);
    expect(c.timerSeconds).toBe(2);

    load(c, position({ id: 7, chapter: 'A' }));   // zurück nach A: Topf kommt wieder
    expect(c.timerSeconds).toBe(4);
    expect(JSON.parse(localStorage.getItem('rookhub_calc_timer_1')!)).toEqual({ A: 4, B: 2 });
  });

  it('lässt sich gar nicht erst starten, wenn die Stellung nicht geladen ist', () => {
    // `persistTimer()` steigt ohne Kapitel-Schlüssel aus (den setzt erst `applyPosition`): die
    // Anzeige tickte, gespeichert und gemessen wurde nichts — eine Uhr, die lügt.
    const { component: c, warnings } = make({
      getBook: () => of({
        bookId: 1, displayName: 'B', isCalculation: true, positions: [item(1, { chapter: 'A' })],
      }),
      getPosition: () => throwError(() => new Error('offline')),
    });
    c.ngOnInit();
    expect(c.loadError).toBeTrue();
    expect(c.position).toBeNull();
    expect(c.canTrain).toBeFalse();

    c.toggleTraining();
    jasmine.clock().tick(3000);

    expect(c.timerRunning).toBeFalse();
    expect(c.timerSeconds).toBe(0);
    // Und es wird gesagt, WARUM — statt still ins Leere zu zählen.
    expect(warnings).toEqual(['calc.timer.unavailable']);
    expect(localStorage.getItem('rookhub_calc_timer_1')).toBeNull();
    c.ngOnDestroy();
  });

  it('hält an, wenn das WEITERblättern scheitert — und zeigt nicht das alte Brett weiter', () => {
    // Scheitert erst der zweite Ladevorgang, blieb `position` auf der VORHERIGEN Stellung stehen,
    // während Index und URL schon auf der neuen standen: das Brett zeigte etwas anderes, als die
    // Sprungliste behauptete, und die Kapitel-Uhr tickte weiter, ohne noch etwas zu messen.
    const { component: c, warnings } = make({
      getBook: () => of({
        bookId: 1, displayName: 'B', isCalculation: true,
        positions: [item(1, { chapter: 'A' }), item(2, { chapter: 'A' })],
      }),
      getPosition: (id: number) =>
        id === 2 ? throwError(() => new Error('offline')) : of(position({ id: 1, chapter: 'A' })),
    });
    c.ngOnInit();
    c.startTraining();
    jasmine.clock().tick(4000);
    expect(c.timerRunning).toBeTrue();

    c.nextPosition();                 // dieser Ladevorgang scheitert

    expect(c.loadError).toBeTrue();
    expect(c.position).toBeNull();    // Vorlage zeigt die Fehlermeldung, nicht die alte Stellung
    expect(c.canTrain).toBeFalse();
    expect(c.timerRunning).toBeFalse();
    // Die bis dahin gemessene Zeit ist gesichert, nicht verloren.
    expect(JSON.parse(localStorage.getItem('rookhub_calc_timer_1')!)).toEqual({ A: 4 });

    jasmine.clock().tick(5000);
    expect(c.timerSeconds).toBe(4);   // steht wirklich still

    c.toggleTraining();               // erneutes Starten geht nicht — und sagt, warum
    expect(c.timerRunning).toBeFalse();
    expect(warnings).toEqual(['calc.timer.unavailable']);
    c.ngOnDestroy();
  });

  it('gibt das Training wieder frei, sobald nach einem Ladefehler die nächste Stellung lädt', () => {
    // Ein einziger gescheiterter Abruf (502 beim Deploy, Funkloch) sperrte den Start-Knopf bis zum
    // Neuladen der Seite: `loadError` wurde nur in `loadBook` zurückgesetzt, nie beim Erfolg von
    // `loadPosition` — `canTrain` blieb false, obwohl die nächste Stellung geladen war.
    const { component: c, warnings } = make({
      getBook: () => of({
        bookId: 1, displayName: 'B', isCalculation: true,
        positions: [item(1, { chapter: 'A' }), item(2, { chapter: 'A' }), item(3, { chapter: 'A' })],
      }),
      getPosition: (id: number) =>
        id === 2 ? throwError(() => new Error('502')) : of(position({ id, chapter: 'A' })),
    });
    c.ngOnInit();
    c.nextPosition();                 // Stellung 2 scheitert
    expect(c.loadError).toBeTrue();
    expect(c.canTrain).toBeFalse();

    c.nextPosition();                 // Stellung 3 lädt fehlerfrei

    expect(c.position?.id).toBe(3);
    expect(c.loadError).toBeFalse();
    expect(c.canTrain).toBeTrue();
    expect(c.trainingDisabled).toBeFalse();
    c.toggleTraining();
    expect(c.timerRunning).toBeTrue();
    expect(warnings).toEqual([]);
    c.ngOnDestroy();
  });

  it('formatiert die Anzeige als m:ss bzw. h:mm:ss', () => {
    const c = makeForTimer();
    load(c, position({ chapter: null }));
    c.timerSeconds = 65;
    expect(c.timerDisplay).toBe('1:05');
    c.timerSeconds = 3723;
    expect(c.timerDisplay).toBe('1:02:03');
  });

  it('misst NICHTS, solange das Training nicht gestartet ist', () => {
    // Früher lief die Uhr, sobald man eine Stellung nur ansah — eine offene Seite sammelte
    // stundenlang „Rechenzeit". Ohne Start darf kein `addSeconds` entstehen.
    const { component: c, reviews } = make();
    c.bookId = 1;
    load(c, position({ chapter: 'A' }));
    const inner = c as unknown as { training: { watch: { stop(): number } }; harvestWatch(): void };
    spyOn(inner.training.watch, 'stop').and.returnValue(42);

    inner.harvestWatch();

    expect(c.timerRunning).toBeFalse();
    expect(reviews.length).toBe(0);
  });

  it('misst ab „Training starten" und schickt die Zeit beim Stoppen', () => {
    const { component: c, reviews } = make();
    c.bookId = 1;
    load(c, position({ chapter: 'A' }));
    const inner = c as unknown as { training: { watch: { stop(): number } } };
    spyOn(inner.training.watch, 'stop').and.returnValue(30);

    c.startTraining();
    jasmine.clock().tick(3000);
    c.stopTraining();

    expect(c.timerRunning).toBeFalse();
    expect(reviews.length).toBe(1);
    expect(reviews[0].patch.secondsDelta).toBe(30);
    expect(reviews[0].patch.secondsToken).toBeTruthy();
  });

  it('schickt die gemessene Zeit auch beim VERLASSEN der Seite', () => {
    const { component: c, reviews } = make();
    c.bookId = 1;
    load(c, position({ chapter: 'A' }));
    const inner = c as unknown as { training: { watch: { stop(): number } } };
    spyOn(inner.training.watch, 'stop').and.returnValue(17);

    c.startTraining();
    jasmine.clock().tick(2000);
    c.ngOnDestroy();

    expect(reviews.map(r => r.patch.secondsDelta)).toEqual([17]);
  });

  it('stoppt das Training beim Kapitelwechsel', () => {
    const { component: c } = makeWithBook({
      positions: [item(1, { chapter: 'A' }), item(2, { chapter: 'B' })],
    });
    c.bookId = 1;
    c.startTraining();
    jasmine.clock().tick(2000);

    c.selectChapter(1);

    // Sonst liefe die Kapitel-Zeit still über die Kapitelgrenze hinweg weiter.
    expect(c.timerRunning).toBeFalse();
    expect(c.labels.chapterName).toBe('B');
  });

  it('überlebt kein Neuladen: der Laufzustand liegt in KEINEM Speicher', () => {
    const { component: c } = make();
    c.bookId = 1;
    load(c, position({ chapter: 'A' }));
    c.startTraining();
    jasmine.clock().tick(2000);
    c.stopTraining();

    // Gespeichert wird nur die kumulierte ZEIT, nie „läuft gerade".
    expect(JSON.parse(localStorage.getItem('rookhub_calc_timer_1')!)).toEqual({ A: 2 });
    expect(Object.keys(sessionStorage).filter(k => k.startsWith('rookhub_calc'))).toEqual([]);
    const { component: fresh } = make();
    fresh.bookId = 1;
    expect(fresh.timerRunning).toBeFalse();
  });

  it('akkumuliert über mehrere Durchgänge', () => {
    const { component: c } = make();
    c.bookId = 1;
    load(c, position({ chapter: 'A' }));

    c.startTraining();
    jasmine.clock().tick(3000);
    c.stopTraining();
    jasmine.clock().tick(9000);          // Pause zählt nicht
    c.startTraining();
    jasmine.clock().tick(2000);
    c.stopTraining();

    expect(c.timerSeconds).toBe(5);
  });

  it('stoppt beim Zerstören und sichert den Stand', () => {
    const c = makeForTimer();
    load(c, position({ chapter: 'A' }));
    c.startTraining();
    jasmine.clock().tick(2000);

    c.ngOnDestroy();

    expect(c.timerRunning).toBeFalse();
    jasmine.clock().tick(5000);
    expect(c.timerSeconds).toBe(2);
    expect(JSON.parse(localStorage.getItem('rookhub_calc_timer_1')!)).toEqual({ A: 2 });
  });

  /** Angemeldeter Nutzer der Attrappe — der Stub aus `make()` kennt sonst nur `isLoggedIn`. */
  function signIn(c: CalculationComponent, userId: number | null): void {
    (c as unknown as { auth: { currentUser: { userId: number } | null } }).auth.currentUser =
      userId === null ? null : { userId };
  }

  it('schreibt nach dem Abmelden auf offener Seite die Kapitelzeit des Vorgängers nicht zurück (F3-019)', () => {
    // Codereview 2026-09-29 (F3-019, Nacharbeit): AuthService.logout() räumt den Speicher und navigiert
    // ERST DANACH zu /login — ngOnDestroy → stopTraining schrieb {A: 5} zurück, und Nutzer B zählte auf
    // dem Vereins-Tablet auf der Zeit von A weiter.
    const c = makeForTimer();
    signIn(c, 41);
    load(c, position({ chapter: 'A' }));
    c.startTraining();
    jasmine.clock().tick(5000);
    expect(JSON.parse(localStorage.getItem('rookhub_calc_timer_1')!)).toEqual({ A: 5 });

    // Reihenfolge wie in AuthService.logout(): Speicher räumen, Nutzer weg, dann erst navigieren.
    new OfflineService().clearOnLogout();
    signIn(c, null);
    expect(localStorage.getItem('rookhub_calc_timer_1')).toBeNull();

    // Sekundentakt vor dem Abbau — bzw. nach einem Sitzungsablauf, der gar nicht navigiert.
    jasmine.clock().tick(2000);
    expect(localStorage.getItem('rookhub_calc_timer_1')).toBeNull();

    c.ngOnDestroy();                  // router.navigate(['/login']) baut die Seite ab
    expect(localStorage.getItem('rookhub_calc_timer_1')).toBeNull();
  });

  it('schreibt nach einem Kontowechsel auf offener Seite nicht in den Topf des neuen Kontos (F3-019)', () => {
    const c = makeForTimer();
    signIn(c, 41);
    load(c, position({ chapter: 'A' }));
    c.startTraining();
    jasmine.clock().tick(3000);

    new OfflineService().clearOnLogout();
    signIn(c, 42);                    // anderes Konto (Anmeldemaske ?switch=1, anderer Tab)
    c.ngOnDestroy();

    expect(localStorage.getItem('rookhub_calc_timer_1')).toBeNull();
  });

  it('sichert beim Verlassen der Seite weiter, solange dasselbe Konto angemeldet ist (Gegenprobe F3-019)', () => {
    const c = makeForTimer();
    signIn(c, 41);
    load(c, position({ chapter: 'A' }));
    c.startTraining();
    jasmine.clock().tick(2000);

    signIn(c, 41);                    // erneuerte Sitzung desselben Kontos: neues Objekt, gleiche Id
    // Nur, damit sichtbar wird, dass der Abbau SELBST schreibt (und nicht bloß der Sekundentakt).
    localStorage.removeItem('rookhub_calc_timer_1');
    c.ngOnDestroy();

    expect(JSON.parse(localStorage.getItem('rookhub_calc_timer_1')!)).toEqual({ A: 2 });
  });
});

describe('CalculationComponent App-Vollbild-Layout', () => {
  it('zeigt über dem Brett nichts und trägt die Befehlszeile für das App-Vollbild in der Seitenspalte', async () => {
    // Im App-Vollbild blendet CSS die Brett-Variante aus und die Seiten-Variante ein — beide
    // müssen dafür im DOM stehen, an den richtigen Stellen.
    await TestBed.configureTestingModule({
      imports: [CalculationComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(CalculationComponent);
    fixture.detectChanges();                       // ngOnInit (HTTP bleibt offen/pending)
    const c = fixture.componentInstance;
    c.bookId = 1;
    load(c, position());
    c.loading = false;
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    // Die Zeile „Du bist hier" gibt es nicht mehr — sie wiederholte nur, was in „Meine Linien"
    // farbig markiert ist, und kostete Bretthöhe.
    expect(el.querySelector('.calc-where')).toBeNull();
    // Über dem Brett steht gar nichts mehr: die Befehlszeile trägt Kapitel, Stellung, Uhr und
    // Drehen. Im App-Vollbild ist die obere ausgeblendet und die Kopie in der Seitenspalte
    // sichtbar — ohne sie käme man dort zu keiner nächsten Stellung.
    expect(el.querySelector('.calc-board-col .calc-board-head--board')).toBeNull();
    expect(el.querySelector('.calc-page > .calc-bar')).not.toBeNull();
    expect(el.querySelector('.calc-side-col .calc-bar--side')).not.toBeNull();
    // Drei Timer-Anzeigen im DOM: Befehlszeile, Seiten-Kopie (App-Vollbild) und das
    // data-fs-only-Overlay fürs BRETT-Vollbild — CSS zeigt je Modus genau eine.
    expect(el.querySelectorAll('.calc-timer-time').length).toBe(3);

    // Sprungliste: der gewählte Zug in den Figurenbuchstaben der Oberflächensprache (DESIGN 5.14)
    load(c, position({ chosenSan: 'Nd5', chosenUci: 'c3d5' }));
    TestBed.inject(TranslateService).use('de');
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>('.calc-bar-nav .calc-bar-pick')!.click();
    fixture.detectChanges();
    expect(document.querySelector('.calc-opt-choice')?.textContent?.trim()).toBe('★ Sd5');
    TestBed.inject(OverlayContainer).ngOnDestroy();   // offenes Menü nicht über den nächsten Tests liegen lassen
  });
});

describe('CalculationComponent Selbstbewertung (Stufen)', () => {
  it('setzt die Stufe und schickt sie — nicht die Punktzahl', () => {
    const { component: c, reviews } = make();
    load(c);

    c.applyGrade(3);

    expect(c.review.grade).toBe(3);
    expect(c.labels.positionPoints).toBe(3);
    expect(reviews).toEqual([{ id: 7, patch: { grade: 3 } }]);
    // Die Sprunglisten-Zeile zieht sofort mit (ohne auf den Server zu warten).
    expect(c.positions[0].grade).toBe(3);
  });

  it('nimmt die Bewertung zurück (Dialog liefert null)', () => {
    const { component: c, reviews } = make();
    load(c);

    c.applyGrade(0);
    expect(c.review.grade).toBe(0);      // Stufe 0 IST eine Bewertung
    c.applyGrade(null);

    // „noch nicht bewertet" ist etwas anderes als „nicht gelöst" — und geht als Löschwunsch raus.
    expect(c.review.grade).toBeNull();
    expect(c.isGrade(0)).toBeFalse();
    expect(reviews.map(r => r.patch)).toEqual([{ grade: 0 }, { grade: null }]);
  });

  it('verschiebt die Bewertung auf eine andere Stufe', () => {
    const { component: c } = make();
    load(c);

    c.applyGrade(1);
    c.applyGrade(4);

    expect(c.review.grade).toBe(4);
    expect(c.labels.positionPoints).toBe(4);
  });

  it('übernimmt die gespeicherte Stufe beim Laden der Stellung', () => {
    const { component: c } = make();
    load(c, position({ grade: 2, secondsSpent: 90, chosenSan: 'Nd5', chosenUci: 'c3d5' }));

    expect(c.review.grade).toBe(2);
    expect(c.isGrade(2)).toBeTrue();
    expect(c.review.chosenSan).toBe('Nd5');
    expect(c.labels.positionTimeDisplay).toBe('1:30');
  });

  it('bietet die fünf Stufen in der Reihenfolge schlecht → gut an', () => {
    const { component: c } = make();
    expect(c.gradeOptions.map(o => o.key)).toEqual([
      'notSolved', 'someIdeas', 'moveNoMainLine', 'moveNoSideLines', 'solved',
    ]);
    expect(c.maxPointsPerPosition).toBe(4);
  });
});

describe('CalculationComponent Summen mit Maximum', () => {
  it('nennt Kapitel- und Buchsumme immer mit dem Maximum (4 je Stellung)', () => {
    const { component: c } = makeWithBook({
      positions: [
        item(1, { chapter: 'Turmendspiele', grade: 4 }),
        item(2, { chapter: 'Turmendspiele', grade: 2 }),
        item(3, { chapter: 'Turmendspiele', grade: null }),
        item(4, { chapter: 'Bauernendspiele', grade: 1 }),
      ],
    });

    expect(c.groups.length).toBe(2);
    expect(c.labels.scoreDisplay(c.groups[0].points, c.groups[0].maxPoints)).toBe('6 / 12');
    expect(c.labels.scoreDisplay(c.groups[1].points, c.groups[1].maxPoints)).toBe('1 / 4');
    // Die große Zahl unter der Liste gehört dem KAPITEL, in dem man steht …
    expect(c.labels.scoreDisplay(c.totalPoints, c.totalMaxPoints)).toBe('6 / 12');
    // … die Buchsumme gibt es weiterhin, aber getrennt und beschriftet.
    expect(c.labels.scoreDisplay(c.bookPoints, c.bookMaxPoints)).toBe('7 / 16');
    expect(c.labels.chapterLabel(c.groups[0])).toBe('Turmendspiele · calc.review.chapterScore');
  });

  it('übernimmt die Kapitelzeit des Servers (Feldname `secondsSum`)', () => {
    const { component: c } = makeWithBook({
      positions: [item(1, { chapter: 'K1' }), item(2, { chapter: 'K1' })],
      // Der Server nennt die Summe `secondsSum` — hieß das Feld hier anders, stünde die Kapitel-
      // und Kurszeit dauerhaft auf 0, ohne dass irgendetwas fehlschlüge.
      chapters: [{ chapter: 'K1', points: 0, maxPoints: 8, secondsSum: 750 }],
      points: 0, maxPoints: 8, secondsSum: 750,
    });

    expect(c.groups[0].seconds).toBe(750);
    expect(c.labels.chapterLabel(c.groups[0])).toBe('K1 · calc.review.chapterSummary');
  });

  it('nimmt die Summen des Servers — bis der Nutzer selbst bewertet', () => {
    const { component: c } = makeWithBook({
      positions: [item(1, { chapter: 'K1', grade: 1 }), item(2, { chapter: 'K1', grade: 1 })],
      chapters: [{ chapter: 'K1', points: 7, maxPoints: 8, secondsSum: 60 }],
      points: 7, maxPoints: 8,
    });
    // Der Server zählt hier bewusst anders als die zwei geladenen Zeilen (7 statt 2) — solange
    // der Nutzer nichts ändert, gilt SEIN Stand.
    expect(c.totalPoints).toBe(7);
    expect(c.groups[0].points).toBe(7);
    expect(c.groups[0].seconds).toBe(60);

    c.applyGrade(4);                            // eigene Änderung ⇒ Server-Summen sind überholt

    expect(c.totalPoints).toBe(5);            // jetzt aus den Zeilen: 4 + 1
    expect(c.totalMaxPoints).toBe(8);
    expect(c.groups[0].points).toBe(5);
  });

  it('fasst zwei Blöcke DESSELBEN Kapitels zu EINEM zusammen', () => {
    // Sonst gäbe es zwei Kapitel gleichen Namens — mit derselben Server-Summe an beiden.
    const { component: c } = makeWithBook({
      positions: [item(1, { chapter: 'K1' }), item(2, { chapter: 'K2' }), item(3, { chapter: 'K1' })],
    });
    expect(c.groups.map(g => g.chapter)).toEqual(['K1', 'K2']);
    expect(c.groups[0].items.map(i => i.id)).toEqual([1, 3]);
  });

  it('kommt ohne Server-Summen aus (Maximum ergibt sich aus den Stellungen)', () => {
    const { component: c } = makeWithBook({ positions: [item(1), item(2), item(3)] });
    expect(c.totalPoints).toBe(0);
    expect(c.totalMaxPoints).toBe(12);          // ein Kapitel („ohne Kapitel") mit drei Stellungen
  });
});

describe('CalculationComponent Festlegung auf einen ersten Zug', () => {
  /** Zwei verschiedene erste Züge anlegen und ihre Knoten-Ids liefern. */
  function twoFirstMoves(c: CalculationComponent): number[] {
    c.onMove({ orig: 'f3' as never, dest: 'e5' as never });    // Nxe5
    c.startNewLine();
    c.onMove({ orig: 'd2' as never, dest: 'd4' as never });    // d4
    return findNode(c.tree, c.tree.rootId)!.childIds;
  }

  it('merkt sich genau EINE Wahl je Stellung — ein anderer Zug verschiebt sie', () => {
    const { component: c, reviews } = make();
    load(c);
    const [first, second] = twoFirstMoves(c);

    c.chooseMove(first);
    expect(c.review.chosenSan).toBe('Nxe5');
    expect(c.review.chosenUci).toBe('f3e5');

    c.chooseMove(second);
    expect(c.review.chosenSan).toBe('d4');
    expect(reviews.map(r => r.patch.chosenUci)).toEqual(['f3e5', 'd2d4']);
  });

  it('nimmt die Festlegung zurück, wenn derselbe Zug erneut geklickt wird', () => {
    const { component: c } = make();
    load(c);
    const [first] = twoFirstMoves(c);

    c.chooseMove(first);
    c.chooseMove(first);

    expect(c.review.chosenSan).toBeNull();
    expect(c.review.chosenUci).toBeNull();
    expect(c.positions[0].chosenSan).toBeNull();
  });

  it('lässt sich nur auf ERSTE Züge festlegen (Kinder der Ausgangsstellung)', () => {
    const { component: c, reviews } = make();
    load(c);
    c.onMove({ orig: 'f3' as never, dest: 'e5' as never });
    c.onMove({ orig: 'c6' as never, dest: 'e5' as never });    // zweiter Halbzug
    const deep = c.cursorId;

    c.chooseMove(deep);

    expect(c.review.chosenSan).toBeNull();
    expect(reviews.length).toBe(0);
  });

  it('räumt die Festlegung weg, wenn der gewählte Zug aus dem Baum verschwindet', () => {
    const { component: c } = make();
    load(c);
    const [first] = twoFirstMoves(c);
    c.chooseMove(first);
    expect(c.review.chosenUci).toBe('f3e5');

    c.setCursor(first);
    c.deleteFromCursor();

    // Eine Wahl, die in keiner Linie mehr vorkommt, wäre eine Behauptung ohne Grundlage.
    expect(c.review.chosenUci).toBeNull();
  });
});

describe('CalculationComponent Rechenzeit', () => {
  it('misst mit der Stoppuhr aus dem Puzzle-Modus (zählt nicht bei verstecktem Tab)', () => {
    const { component: c } = make();
    expect((c as unknown as { training: { watch: unknown } }).training.watch instanceof VisibilityStopwatch).toBeTrue();
  });

  it('schickt die gemessene Zeit als DELTA und schreibt sie der Stellung sofort gut', () => {
    const reviews: { id: number; patch: CalcReviewPatch }[] = [];
    // Server-Attrappe mit den schon gespeicherten 60 s: sie ADDIERT das Delta und antwortet mit
    // der Gesamtzeit — die der Client nicht selbst kennen kann (anderes Gerät, anderer Tab).
    const { component: c } = make({
      saveReview: (id: number, patch: CalcReviewPatch) => {
        reviews.push({ id, patch });
        return of({
          bookPuzzleId: id, chosenSan: null, chosenUci: null,
          secondsSpent: 60 + (patch.secondsDelta ?? 0), grade: null,
        });
      },
    });
    load(c, position({ secondsSpent: 60 }));
    c.startTraining();          // ohne gestartetes Training misst die Uhr nichts
    const inner = c as unknown as { training: { watch: { stop(): number } }; harvestWatch(): void };
    spyOn(inner.training.watch, 'stop').and.returnValue(42);

    inner.harvestWatch();

    expect(reviews.length).toBe(1);
    expect(reviews[0].id).toBe(7);
    expect(reviews[0].patch.secondsDelta).toBe(42);
    expect(reviews[0].patch.secondsToken).toBeTruthy();     // Zeit geht nie ohne Marke raus
    expect(c.review.secondsSpent).toBe(102);
    expect(c.positions[0].secondsSpent).toBe(102);
    c.ngOnDestroy();
  });

  it('wiederholt ein gescheitertes Zeit-Delta mit DERSELBEN Marke', () => {
    // Der Kern der At-least-once-Falle: der Fehler kann ein Timeout sein — die Anfrage KAM AN,
    // nur die Antwort ging verloren. Eine frische Marke beim Wiederholen würde die Zeit auf dem
    // Server ein zweites Mal addieren, still und unkorrigierbar.
    const sent: CalcReviewPatch[] = [];
    let failNext = true;
    const { component: c } = make({
      saveReview: (id: number, patch: CalcReviewPatch) => {
        sent.push({ ...patch });
        if (failNext) { failNext = false; return throwError(() => new Error('timeout')); }
        return of({ bookPuzzleId: id, chosenSan: null, chosenUci: null, secondsSpent: 42, grade: null });
      },
    });
    load(c);
    c.startTraining();
    const inner = c as unknown as {
      training: { watch: { stop(): number } }; harvestWatch(): void; sendReviews(): void;
    };
    spyOn(inner.training.watch, 'stop').and.returnValue(42);

    inner.harvestWatch();        // 1. Anlauf scheitert → landet wieder in der Warteschlange
    inner.sendReviews();         // 2. Anlauf

    expect(sent.length).toBe(2);
    expect(sent[0].secondsToken).toBeTruthy();
    expect(sent[1].secondsToken).toBe(sent[0].secondsToken);
    expect(sent[1].secondsDelta).toBe(42);
    c.ngOnDestroy();
  });

  it('gibt jeder NEUEN Messung eine eigene Marke (sonst zählte die zweite nie)', () => {
    const { component: c, reviews } = make();
    load(c);
    c.startTraining();
    const inner = c as unknown as {
      training: { watch: { stop(): number } }; harvestWatch(): void; beginWatch(id: number): void;
    };
    spyOn(inner.training.watch, 'stop').and.returnValues(30, 12);

    inner.harvestWatch();
    inner.beginWatch(7);
    inner.harvestWatch();

    expect(reviews.length).toBe(2);
    expect(reviews[0].patch.secondsToken).not.toBe(reviews[1].patch.secondsToken);
    c.ngOnDestroy();
  });

  it('lässt die Zeit der Zeile stehen, solange ein neueres Delta wartet', () => {
    // Die Server-Antwort kennt das gerade eingereihte Delta noch nicht — die Zeile würde sonst
    // kurz zu klein anzeigen und erst nach der nächsten Antwort zurückspringen.
    const answer = new Subject<CalcReviewSaved>();
    const { component: c } = make({ saveReview: () => answer });
    load(c, position({ secondsSpent: 60 }));
    c.startTraining();
    const inner = c as unknown as {
      training: { watch: { stop(): number } }; harvestWatch(): void; beginWatch(id: number): void;
    };
    spyOn(inner.training.watch, 'stop').and.returnValues(20, 15);

    inner.harvestWatch();                       // 20 s unterwegs (Antwort steht aus)
    inner.beginWatch(7);
    inner.harvestWatch();                       // 15 s warten in der Schlange
    answer.next({ bookPuzzleId: 7, chosenSan: null, chosenUci: null, secondsSpent: 80, grade: null });

    expect(c.positions[0].secondsSpent).toBe(95);   // nicht 80
    c.ngOnDestroy();
  });

  it('schöpft die Zeit ab, ohne etwas zu schicken, wenn nichts gemessen wurde', () => {
    const { component: c, reviews } = make();
    load(c);
    const inner = c as unknown as { training: { watch: { stop(): number } }; harvestWatch(): void };
    spyOn(inner.training.watch, 'stop').and.returnValue(0);

    inner.harvestWatch();

    expect(reviews.length).toBe(0);
  });
});

describe('CalculationComponent Ergebnis-Dialog', () => {
  it('öffnet die Stufen als DIALOG und trägt das Ergebnis ein', () => {
    const { component: c, dialog, reviews } = make();
    load(c);
    dialog.setResult(3);

    c.openGradeDialog();

    expect(dialog.opened.length).toBe(1);
    expect(c.review.grade).toBe(3);
    expect(reviews).toEqual([{ id: 7, patch: { grade: 3 } }]);
  });

  it('zeigt dem Dialog die FESTLEGUNG mit („du hattest dich auf … festgelegt")', () => {
    const { component: c, dialog } = make();
    load(c, position({ chosenSan: 'Sd5', chosenUci: 'c3d5', grade: 2 }));

    c.openGradeDialog();

    expect(dialog.opened[0]).toEqual({ grade: 2, chosenSan: 'Sd5' });
  });

  it('nimmt die Bewertung zurück, wenn der Dialog `null` liefert', () => {
    const { component: c, dialog } = make();
    load(c, position({ grade: 4 }));
    dialog.setResult(null);

    c.openGradeDialog();

    expect(c.review.grade).toBeNull();
  });

  it('lässt alles stehen, wenn der Dialog weggeklickt wird', () => {
    const { component: c, dialog, reviews } = make();
    load(c, position({ grade: 4 }));
    dialog.setResult(undefined);          // abgebrochen ≠ „Bewertung entfernen"

    c.openGradeDialog();

    expect(c.review.grade).toBe(4);
    expect(reviews.length).toBe(0);
  });

  it('behandelt einen leeren Fremdwert als „weggeklickt", nicht als Löschbefehl', () => {
    // Der KNOPF-Pfad „Abbrechen": schließt der Dialog über Angular Material mit dem leeren
    // String (`mat-dialog-close` befüllt seinen Input so), darf daraus niemals `clearGrade`
    // werden — wer eine bestehende Bewertung nur ansieht und abbricht, verlöre sie sonst.
    const { component: c, dialog, reviews } = make();
    load(c, position({ grade: 4 }));
    dialog.setResult('');

    c.openGradeDialog();

    expect(c.review.grade).toBe(4);
    expect(c.positions[0].grade).toBe(4);
    expect(reviews.length).toBe(0);
  });

  it('trägt nur echte Stufen ein und lässt anderen Unfug liegen', () => {
    const { component: c, dialog, reviews } = make();
    load(c, position({ grade: 2 }));

    for (const junk of ['3', {}, NaN, [], true]) {
      dialog.setResult(junk);
      c.openGradeDialog();
    }

    expect(c.review.grade).toBe(2);
    expect(reviews.length).toBe(0);
  });

  it('beschriftet den Knopf mit „Ergebnis" bzw. der gewählten Stufe', () => {
    const { component: c } = make();
    load(c);
    expect(c.labels.gradeButtonLabel).toBe('calc.review.result');
    c.applyGrade(2);
    expect(c.labels.gradeButtonLabel).toBe('calc.review.gradeShort.moveNoMainLine');
  });
});

describe('CalculationComponent Ergebnis-Knopf (Darstellung)', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('zeigt EINEN Knopf statt fünf Stufen-Schaltern — die Stufen stehen im Dialog', async () => {
    await TestBed.configureTestingModule({
      imports: [CalculationComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(CalculationComponent);
    fixture.detectChanges();                       // ngOnInit (HTTP bleibt offen/pending)
    const c = fixture.componentInstance;
    c.bookId = 1;
    load(c, position());
    c.loading = false;
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    // Der Modus soll ein Brett bleiben, kein Formular: keine Stufen-Reihe in der Seitenspalte.
    expect(el.querySelectorAll('.calc-grade').length).toBe(0);
    expect(el.querySelector('.calc-review input[type="number"]')).toBeNull();
    const button = el.querySelector<HTMLButtonElement>('.calc-result-btn')!;
    expect(button).not.toBeNull();
    expect(button.textContent).toContain('calc.review.result');
    c.ngOnDestroy();
  });
});

describe('CalculationComponent Kapitel-Vorauswahl (?chapter=)', () => {
  const book = (positions: CalcPositionListItem[]): CalcBook =>
    ({ bookId: 1, displayName: 'B', isCalculation: true, positions });

  /** Über ngOnInit, weil GENAU dort der Kapitel-Wunsch aus der URL gelesen wird. */
  function boot(positions: CalcPositionListItem[], chapter: string | null) {
    const made = make({ getBook: () => of(book(positions)) }, { chapter });
    made.component.ngOnInit();
    return made;
  }

  it('steigt ohne ?chapter= im ersten Kapitel mit offener Arbeit ein', () => {
    const { component: c } = boot(
      [item(1, { chapter: 'A', hasTree: true }), item(2, { chapter: 'B' })], null);
    expect(c.labels.chapterName).toBe('B');
    expect(c.chapterPositions.map(p => p.id)).toEqual([2]);
    // Das ganze Buch bleibt geladen — nur gearbeitet wird kapitelweise.
    expect(c.positions.length).toBe(2);
    expect(c.groups.length).toBe(2);
    c.ngOnDestroy();
  });

  it('wählt das Kapitel aus der URL vor', () => {
    const { component: c } = boot(
      [item(1, { chapter: 'Woche 46' }), item(2, { chapter: 'Woche 47' }), item(3, { chapter: 'Woche 46' })],
      'Woche 46');
    expect(c.labels.chapterName).toBe('Woche 46');
    expect(c.chapterPositions.map(p => p.id)).toEqual([1, 3]);
    // Die Summen gehören dem Kapitel — 2 Stellungen à 4 Punkte.
    expect(c.totalMaxPoints).toBe(8);
    c.ngOnDestroy();
  });

  it('vergleicht nachsichtig (getrimmt, ohne Groß-/Kleinschreibung) und nennt den Buch-Namen', () => {
    const { component: c } = boot([item(1, { chapter: 'KW46' }), item(2, { chapter: 'KW47' })], ' kw46 ');
    expect(c.chapterPositions.map(p => p.id)).toEqual([1]);
    // Angezeigt wird die Schreibweise aus dem BUCH, nicht die aus der URL.
    expect(c.labels.chapterName).toBe('KW46');
    c.ngOnDestroy();
  });

  it('nimmt bei mehrdeutigem ?chapter= das ERSTE passende Kapitel (Gruppen bleiben getrennt)', () => {
    // Nachsichtig ist nur der VERGLEICH beim Auflösen der URL — gruppiert wird streng wie
    // serverseitig, „Taktik" und „taktik" bleiben also zwei Kapitel.
    const { component: c } = boot([
      item(1, { chapter: 'Taktik' }), item(2, { chapter: 'taktik' }), item(3, { chapter: 'Taktik' }),
    ], 'TAKTIK');
    expect(c.labels.chapterName).toBe('Taktik');
    expect(c.chapterPositions.map(p => p.id)).toEqual([1, 3]);
    expect(c.groups.length).toBe(2);
    c.ngOnDestroy();
  });

  it('behauptet ein unbekanntes Kapitel nicht, sondern steigt normal ein', () => {
    const { component: c } = boot([item(1, { chapter: 'A' }), item(2, { chapter: 'B' })], 'gibt-es-nicht');
    expect(c.labels.chapterName).toBe('A');
    expect(c.groups.length).toBe(2);
    c.ngOnDestroy();
  });

  it('steigt bei ?pos= im Kapitel DIESER Stellung ein', () => {
    const made = make(
      {
        getBook: () => of(book([item(1, { chapter: 'A' }), item(2, { chapter: 'B' })])),
        getPosition: (id: number) => of(position({ id, chapter: id === 2 ? 'B' : 'A' })),
      },
      { pos: '2' });
    made.component.ngOnInit();
    expect(made.component.labels.chapterName).toBe('B');
    expect(made.component.position?.id).toBe(2);
    made.component.ngOnDestroy();
  });
});

describe('CalculationComponent kapitelweises Arbeiten', () => {
  /** Zwei Kapitel: A mit drei Stellungen, B mit zwei. */
  function twoChapters() {
    return makeWithBook({
      positions: [
        item(1, { chapter: 'A' }), item(2, { chapter: 'A' }), item(3, { chapter: 'A' }),
        item(4, { chapter: 'B' }), item(5, { chapter: 'B' }),
      ],
    });
  }

  it('iteriert NUR innerhalb des Kapitels', () => {
    const { component: c } = twoChapters();
    expect(c.labels.chapterName).toBe('A');
    expect(c.chapterPositions.map(p => p.id)).toEqual([1, 2, 3]);

    c.nextPosition();
    c.nextPosition();
    expect(c.position?.id).toBe(3);
    // Am Kapitelende ist Schluss: kein stilles Weiterspringen ins nächste Kapitel.
    expect(c.hasNext()).toBeFalse();
    expect(c.atChapterEnd).toBeTrue();
    c.nextPosition();
    expect(c.position?.id).toBe(3);
  });

  it('sagt am Kapitelende, dass das Kapitel durch ist — und bietet den Weg ins nächste', () => {
    const { component: c } = twoChapters();
    c.nextPosition(); c.nextPosition();
    expect(c.atChapterEnd).toBeTrue();
    expect(c.hasNextChapter).toBeTrue();
    expect(c.labels.nextChapterName).toBe('B');

    c.goToNextChapter();

    expect(c.labels.chapterName).toBe('B');
    expect(c.chapterPositions.map(p => p.id)).toEqual([4, 5]);
    expect(c.index).toBe(0);
    expect(c.position?.id).toBe(4);
    expect(c.hasNextChapter).toBeFalse();
  });

  it('behauptet „durch" NICHT bei einem Kapitel mit einer einzigen Stellung', () => {
    // „Kapitel durchgearbeitet" ist eine Behauptung — und die stimmte ab der ersten Sekunde nicht,
    // solange sie allein am Index hing.
    const { component: c } = makeWithBook({ positions: [item(1, { chapter: 'A' })] });
    expect(c.atChapterEnd).toBeFalse();
    // Der ORT stimmt trotzdem: der Weg ins nächste Kapitel darf offen bleiben.
    expect(c.atLastPosition).toBeTrue();
  });

  it('behauptet „durch" NICHT beim Deep-Link auf die letzte Stellung', () => {
    const made = make(
      {
        getBook: () => of({
          bookId: 1, displayName: 'B', isCalculation: true,
          positions: [item(1, { chapter: 'A' }), item(2, { chapter: 'A' }), item(3, { chapter: 'A' })],
        }),
        getPosition: (id: number) => of(position({ id, chapter: 'A' })),
      },
      { pos: '3' });
    made.component.ngOnInit();

    expect(made.component.index).toBe(2);
    expect(made.component.atChapterEnd).toBeFalse();
    expect(made.component.atLastPosition).toBeTrue();
    made.component.ngOnDestroy();
  });

  it('sagt „durch", sobald man am Kapitelende ANGEKOMMEN ist — und nimmt es zurück', () => {
    const { component: c } = twoChapters();
    expect(c.atChapterEnd).toBeFalse();

    c.nextPosition(); c.nextPosition();
    expect(c.atChapterEnd).toBeTrue();

    c.prevPosition();                 // zurück im Kapitel: nicht mehr am Ende
    expect(c.atChapterEnd).toBeFalse();
  });

  it('schreibt Stellung UND Kapitel in die URL (ein Neuladen landet wieder hier)', () => {
    const { component: c, navigated } = twoChapters();
    c.selectChapter(1);
    expect(navigated.at(-1)).toEqual({ pos: 4, chapter: 'B' });
  });

  it('springt über die Sprungliste auch in ein anderes Kapitel', () => {
    const { component: c } = twoChapters();
    c.jumpToPosition(5);
    expect(c.labels.chapterName).toBe('B');
    expect(c.position?.id).toBe(5);
    expect(c.index).toBe(1);
  });

  it('zählt bearbeitet und Punkte NUR fürs Kapitel', () => {
    const { component: c } = makeWithBook({
      positions: [
        item(1, { chapter: 'A', grade: 4, hasTree: true }),
        item(2, { chapter: 'A', grade: 1 }),
        item(3, { chapter: 'B', grade: 4, hasTree: true }),
        item(4, { chapter: 'B', grade: 4, hasTree: true }),
      ],
      chapters: [
        { chapter: 'A', points: 5, maxPoints: 8, secondsSum: 60 },
        { chapter: 'B', points: 8, maxPoints: 8, secondsSum: 30 },
      ],
      points: 13, maxPoints: 16, secondsSum: 90,
    });

    // Kapitel A: 2 Stellungen, davon 1 bearbeitet — nicht „1 von 4" des ganzen Buchs.
    expect(c.labels.chapterName).toBe('A');
    expect(c.positionCount).toBe(2);
    expect(c.doneCount).toBe(1);
    // Punkte kommen fertig aus chapters[] (Server), nicht aus einem zweiten Rechenweg.
    expect(c.totalPoints).toBe(5);
    expect(c.totalMaxPoints).toBe(8);
    // Die Buchsumme bleibt verfügbar — getrennt beschriftet.
    expect(c.bookPoints).toBe(13);
    expect(c.bookMaxPoints).toBe(16);
  });

  it('gruppiert und schlüsselt EXAKT wie der Server (ordinal, roher Name)', () => {
    // Der Server gruppiert mit StringComparer.Ordinal über den ROHEN Namen (CalculationService
    // .SummarizeChapters) — „Taktik" und „taktik" sind dort ZWEI Kapitel mit je eigener Summe.
    // Faßt der Client sie zusammen, zeigt er vier Stellungen mit der Summe von zweien
    // (Map-Kollision, letzter gewinnt): „8 / 8" bei 16 möglichen Punkten.
    const { component: c } = makeWithBook({
      positions: [
        item(1, { chapter: 'Taktik', grade: 4 }), item(2, { chapter: 'Taktik', grade: 4 }),
        item(3, { chapter: 'taktik', grade: 4 }), item(4, { chapter: 'taktik', grade: 4 }),
      ],
      chapters: [
        { chapter: 'Taktik', points: 8, maxPoints: 8, secondsSum: 0 },
        { chapter: 'taktik', points: 8, maxPoints: 8, secondsSum: 0 },
      ],
      points: 16, maxPoints: 16, secondsSum: 0,
    });

    expect(c.groups.map(g => g.chapter)).toEqual(['Taktik', 'taktik']);
    expect(c.groups.map(g => g.items.length)).toEqual([2, 2]);
    expect(c.groups.map(g => [g.points, g.maxPoints])).toEqual([[8, 8], [8, 8]]);
    expect(c.totalPoints).toBe(8);
    expect(c.totalMaxPoints).toBe(8);
    expect(c.positionCount).toBe(2);
  });

  it('faßt Kapitel zusammen, die sich nur in Leerzeichen unterscheiden (getrimmt wie der Server)', () => {
    const { component: c } = makeWithBook({
      positions: [item(1, { chapter: 'Endspiel' }), item(2, { chapter: 'Endspiel ' })],
      chapters: [
        { chapter: 'Endspiel', points: 4, maxPoints: 8, secondsSum: 0 },
      ],
    });

    expect(c.groups.length).toBe(1);
    expect(c.groups.map(g => [g.points, g.maxPoints])).toEqual([[4, 8]]);
    expect(c.groups[0].items.length).toBe(2);
  });

  it('behandelt Stellungen ohne Kapitel als eigene Gruppe', () => {
    const { component: c } = makeWithBook({
      positions: [item(1, { chapter: null }), item(2, { chapter: 'A' }), item(3, { chapter: '  ' })],
    });
    expect(c.groups.map(g => g.chapter)).toEqual([null, 'A']);
    expect(c.groups[0].items.map(i => i.id)).toEqual([1, 3]);
    // Ohne Namen steht dort der übersetzte Sammelbegriff, nicht „null".
    expect(c.labels.chapterName).toBe('courses.noChapter');
  });
});

describe('CalculationComponent Nummerierung je Kapitel', () => {
  /** `round` ist buchweit fortlaufend und hat Lücken — genau das soll NICHT angezeigt werden. */
  function bookWithGaps() {
    return makeWithBook({
      positions: [
        item(1, { chapter: 'A', round: '3' }),
        item(2, { chapter: 'B', round: '7' }),
        item(3, { chapter: 'B', round: '9' }),
        item(4, { chapter: 'B', round: '12' }),
      ],
    });
  }

  it('nummeriert in JEDEM Kapitel ab 1 — unabhängig von `round`', () => {
    const { component: c } = bookWithGaps();
    c.selectChapter(1);
    expect(c.chapterPositions.map(p => c.labels.positionLabel(p))).toEqual(['#1', '#2', '#3']);
    // Die Befehlszeile zeigt die Stellung als „1 / 3" — derselbe kapitelweise Zuschnitt.
    expect(`${c.index + 1} / ${c.positionCount}`).toBe('1 / 3');
  });

  it('lässt `round` und die Id unangetastet (reine ANZEIGE)', () => {
    const { component: c } = bookWithGaps();
    expect(c.positions.map(p => p.round)).toEqual(['3', '7', '9', '12']);
    expect(c.positions.map(p => p.id)).toEqual([1, 2, 3, 4]);
  });

  it('lässt einem benannten Titel den Vortritt', () => {
    const { component: c } = makeWithBook({
      positions: [item(1, { chapter: 'A', round: '7', title: 'Aufgabe X' })],
    });
    expect(c.labels.positionLabel(c.chapterPositions[0])).toBe('Aufgabe X');
  });
});

describe('CalculationComponent ohne Konto (alles lokal)', () => {
  const publicBook = {
    bookId: 1, displayName: 'Öffentlich', isCalculation: true,
    positions: [
      { id: 11, round: '1', title: null, chapter: 'KW46', fen: START, setupMoves: '', comment: null },
      { id: 12, round: '2', title: null, chapter: 'KW47', fen: START, setupMoves: '', comment: null },
    ],
  };

  beforeEach(() => localStorage.removeItem('rookhub_calc_local_1'));
  afterEach(() => localStorage.removeItem('rookhub_calc_local_1'));

  function anonymous(chapter: string | null = null) {
    const publicCalls: number[] = [];
    const made = make({
      getBook: () => { throw new Error('anonym darf den eingeloggten Endpoint NICHT anfassen'); },
      getPosition: () => { throw new Error('anonym darf den eingeloggten Endpoint NICHT anfassen'); },
      saveTree: () => { throw new Error('anonym darf NICHT auf den Server schreiben'); },
      saveReview: () => { throw new Error('anonym darf NICHT auf den Server schreiben'); },
      getPublicBook: (id: number) => { publicCalls.push(id); return of(publicBook); },
    }, { chapter }, false);
    made.component.ngOnInit();
    return { ...made, publicCalls };
  }

  it('lädt anonym NUR den öffentlichen Endpoint und meldet „nur auf diesem Gerät"', () => {
    const { component: c, publicCalls } = anonymous();
    expect(publicCalls).toEqual([1]);
    expect(c.localOnly).toBeTrue();
    expect(c.positions.map(p => p.id)).toEqual([11, 12]);
    expect(c.position?.fen).toBe(START);
    c.ngOnDestroy();
  });

  it('speichert Baum und Bewertung im localStorage statt auf dem Server', () => {
    const { component: c, saved, reviews } = anonymous();
    c.onMove({ orig: 'c4' as never, dest: 'f7' as never });
    c.flushSave();
    c.applyGrade(2);

    // Nichts ging an den Server …
    expect(saved).toEqual([]);
    expect(reviews).toEqual([]);
    // … dafür liegt alles lokal (und die Sprungliste zeigt es sofort).
    const stored = JSON.parse(localStorage.getItem('rookhub_calc_local_1')!);
    expect(stored.entries['11'].tree).toContain('Bxf7');
    expect(stored.entries['11'].grade).toBe(2);
    expect(c.positions[0].hasTree).toBeTrue();
    expect(c.positions[0].grade).toBe(2);
    c.ngOnDestroy();
  });

  it('findet die lokale Arbeit beim nächsten Aufruf wieder', () => {
    const first = anonymous();
    first.component.onMove({ orig: 'c4' as never, dest: 'f7' as never });
    first.component.flushSave();
    first.component.ngOnDestroy();

    const second = anonymous();
    expect(second.component.positions[0].hasTree).toBeTrue();
    // Kapitel KW46 ist durch → der Einstieg liegt im ersten Kapitel mit offener Arbeit (KW47).
    expect(second.component.labels.chapterName).toBe('KW47');
    // Der Sprung zurück wechselt auch das Kapitel; der Baum ist noch da.
    second.component.jumpToPosition(11);
    expect(second.component.labels.chapterName).toBe('KW46');
    expect(second.component.position?.treeJson).toContain('Bxf7');
    second.component.ngOnDestroy();
  });

  it('wählt auch anonym das Kapitel aus der Kurz-URL vor', () => {
    const { component: c } = anonymous('KW47');
    expect(c.chapterPositions.map(p => p.id)).toEqual([12]);
    expect(c.labels.chapterName).toBe('KW47');
    // Das ganze (öffentliche) Buch bleibt geladen — der Wechsel ins andere Kapitel geht weiter.
    expect(c.groups.length).toBe(2);
    c.ngOnDestroy();
  });

  it('bleibt für angemeldete Nutzer beim Server (kein localOnly)', () => {
    const { component: c } = make({ getBook: () => of({ bookId: 1, displayName: 'B', isCalculation: true, positions: [] }) });
    c.ngOnInit();
    expect(c.localOnly).toBeFalse();
    c.ngOnDestroy();
  });

  it('meldet, wenn Festlegung/Zeit/Bewertung GAR NICHT gespeichert werden konnten', () => {
    const { component: c, warnings } = anonymous();
    expect(c.localSaveFailed).toBeFalse();
    // Speicher gesperrt/voll (Privatmodus, Quota) — der Hinweis „liegt nur auf diesem Gerät"
    // wäre ab hier eine Lüge; er muss auf „konnte nicht gespeichert werden" umschalten.
    spyOn(Storage.prototype, 'setItem').and.throwError('QuotaExceededError');

    c.applyGrade(2);

    expect(warnings).toContain('calc.review.saveFailed');
    expect(c.localSaveFailed).toBeTrue();
    c.ngOnDestroy();
  });

  it('nimmt den Hinweis zurück, sobald wieder gespeichert werden kann', () => {
    const { component: c } = anonymous();
    const setItem = spyOn(Storage.prototype, 'setItem').and.throwError('QuotaExceededError');
    c.applyGrade(2);
    expect(c.localSaveFailed).toBeTrue();

    setItem.and.callThrough();
    c.applyGrade(3);

    expect(c.localSaveFailed).toBeFalse();
    c.ngOnDestroy();
  });

  it('meldet auch, wenn die Kapitel-Uhr nicht gespeichert werden kann — beim Übergang, nicht jede Sekunde (F3-011)', () => {
    // Vorher schluckte persistTimer den Schreibfehler: nach dem Neuladen war die Uhr weg, während
    // dieselbe Seite für den Baum warnte.
    jasmine.clock().install();
    try {
      const { component: c } = anonymous();
      c.startTraining();
      expect(c.timerRunning).toBeTrue();
      const setItem = spyOn(Storage.prototype, 'setItem').and.throwError('QuotaExceededError');

      jasmine.clock().tick(1000);
      expect(c.showLocalWarning).toBeTrue();

      // Die Uhr schreibt jede Sekunde — die weggeklickte Warnung bleibt trotzdem weg …
      c.dismissLocalWarning();
      jasmine.clock().tick(3000);
      expect(c.showLocalWarning).toBeFalse();

      // … bis nach einem gelungenen Schreiben ein NEUER Fehlschlag kommt.
      setItem.and.callThrough();
      jasmine.clock().tick(1000);
      setItem.and.throwError('QuotaExceededError');
      jasmine.clock().tick(1000);
      expect(c.showLocalWarning).toBeTrue();

      setItem.and.callThrough();
      c.ngOnDestroy();
    } finally {
      jasmine.clock().uninstall();
      localStorage.removeItem('rookhub_calc_timer_1');
    }
  });
});

describe('CalculationComponent Hinweis wegklicken', () => {
  const publicBook = {
    bookId: 1, displayName: 'Öffentlich', isCalculation: true,
    positions: [{ id: 11, round: '1', title: null, chapter: null, fen: START, setupMoves: '', comment: null }],
  };

  function anonymous() {
    const made = make({ getPublicBook: () => of(publicBook) }, {}, false);
    made.component.ngOnInit();
    return made;
  }

  beforeEach(() => {
    localStorage.removeItem('rookhub_calc_local_1');
    localStorage.removeItem(`${CALC_NOTICE_PREFIX}1`);
  });
  afterEach(() => {
    localStorage.removeItem('rookhub_calc_local_1');
    localStorage.removeItem(`${CALC_NOTICE_PREFIX}1`);
  });

  it('blendet den Anmelde-Hinweis dauerhaft aus (je Kurs gemerkt)', () => {
    const { component: c } = anonymous();
    expect(c.showLocalNotice).toBeTrue();

    c.dismissLocalNotice();

    expect(c.showLocalNotice).toBeFalse();
    c.ngOnDestroy();

    // Auch beim nächsten Aufruf desselben Kurses bleibt er weg.
    const { component: again } = anonymous();
    expect(again.showLocalNotice).toBeFalse();
    again.ngOnDestroy();
  });

  it('liest den Merker beim Öffnen — nicht erst beim Klicken', () => {
    localStorage.setItem(`${CALC_NOTICE_PREFIX}1`, '1');
    const { component: c } = anonymous();
    expect(c.noticeDismissed).toBeTrue();
    expect(c.showLocalNotice).toBeFalse();
    c.ngOnDestroy();
  });

  it('lässt die WARNUNG (nichts speicherbar) nicht dauerhaft wegklicken', () => {
    const { component: c } = anonymous();
    const setItem = spyOn(Storage.prototype, 'setItem').and.throwError('QuotaExceededError');
    c.applyGrade(2);
    expect(c.showLocalWarning).toBeTrue();

    c.dismissLocalWarning();
    expect(c.showLocalWarning).toBeFalse();

    // Der nächste fehlgeschlagene Schreibversuch holt sie zurück: sie meldet Datenverlust.
    c.applyGrade(3);
    expect(c.showLocalWarning).toBeTrue();

    setItem.and.callThrough();
    c.ngOnDestroy();
  });

  it('zeigt den ruhigen Hinweis nicht, solange die Warnung steht', () => {
    const { component: c } = anonymous();
    const setItem = spyOn(Storage.prototype, 'setItem').and.throwError('QuotaExceededError');
    c.applyGrade(2);

    expect(c.showLocalWarning).toBeTrue();
    expect(c.showLocalNotice).toBeFalse();

    setItem.and.callThrough();
    c.ngOnDestroy();
  });
});

describe('CalculationComponent entrümpelte Ansicht', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('startet mit eingeklapptem Tastatur-Hinweis und merkt sich das Aufklappen NICHT', () => {
    // Erklärung ist kein Möbelstück: dauerhaft ausgeklappt wäre sie wieder das Grundrauschen,
    // das sie vorher war. Sie klappt darum bei JEDEM Besuch wieder zu.
    const { component: c } = make();
    expect(c.showKeys).toBeFalse();
    c.toggleKeys();
    expect(c.showKeys).toBeTrue();
    // Nichts davon landet im Speicher — ein frischer Aufruf fängt wieder eingeklappt an.
    expect(Object.keys(localStorage).some(k => k.includes('keys'))).toBeFalse();
    expect(make().component.showKeys).toBeFalse();
  });

  it('nennt am Kapitelstand auch die Buchsumme — statt sie als eigene Dauerzeile zu führen', () => {
    const { component: c } = makeWithBook({
      positions: [
        item(1, { chapter: 'A', grade: 4 }), item(2, { chapter: 'A' }),
        item(3, { chapter: 'B', grade: 2 }),
      ],
      chapters: [
        { chapter: 'A', points: 4, maxPoints: 8, secondsSum: 0 },
        { chapter: 'B', points: 2, maxPoints: 4, secondsSum: 0 },
      ],
      points: 6, maxPoints: 12, secondsSum: 0,
    });
    // Sichtbar bleibt das KAPITEL; das Buch steht in der Erklärung daneben.
    expect(c.labels.scoreDisplay(c.totalPoints, c.totalMaxPoints)).toBe('4 / 8');
    expect(c.labels.scoreDisplay(c.bookPoints, c.bookMaxPoints)).toBe('6 / 12');
    // Die Attrappe für Übersetzungen gibt nur den Schlüssel zurück — prüfbar ist damit, dass die
    // Erklärung BEIDES zusammenfasst: den Kapitel-Hinweis und die Buchsumme.
    expect(c.labels.pointsTooltip).toContain('calc.review.totalPointsChapterHint');
    expect(c.labels.pointsTooltip).toContain('calc.review.bookPoints');
  });
});

describe('CalculationComponent Vollbild-Ziel (fsTarget)', () => {
  afterEach(() => {
    for (const el of Array.from(document.querySelectorAll('app-puzzle-board'))) el.remove();
  });

  function boardHost(): HTMLElement {
    const board = document.createElement('app-puzzle-board');
    const host = document.createElement('div');
    host.className = 'board-fs-host';
    board.appendChild(host);
    document.body.appendChild(board);
    return host;
  }

  it('verwirft ein gecachtes Ziel, das nicht mehr im DOM hängt', () => {
    // Nach einem Ladefehler ersetzt die Zustandsweiche das Layout samt Brett: der Cache zeigte
    // dann auf ein entferntes Element, requestFullscreen darauf wird still abgelehnt — der
    // Vollbild-Knopf der Leiste wäre für den Rest des Besuchs tot gewesen.
    const { component: c } = make();
    const erstes = boardHost();
    expect(c.fsTarget).toBe(erstes);

    erstes.closest('app-puzzle-board')!.remove();   // Fehlerkarte ersetzt das Layout
    const zweites = boardHost();                     // nächste Stellung baut ein neues Brett

    expect(c.fsTarget).toBe(zweites);
    expect(c.fsTarget!.isConnected).toBeTrue();
  });
});

describe('CalculationComponent Modus-Klasse am body', () => {
  const KLASSE = 'calc-mode';
  beforeEach(() => { document.body.classList.remove(KLASSE); document.body.style.removeProperty('--calc-nav-w'); });
  afterEach(() => { document.body.classList.remove(KLASSE); document.body.style.removeProperty('--calc-nav-w'); });

  it('setzt die Klasse nur, solange diese Seite offen ist — und räumt sie wieder ab', () => {
    // `<app-navbar>` steht EINMAL in der App-Hülle und ist damit auf allen Routen dieselbe
    // Instanz. Bliebe die Klasse hängen, wären alle anderen Seiten mit umgebaut.
    const { component: c } = make();
    expect(document.body.classList.contains(KLASSE)).toBeFalse();

    c.ngOnInit();
    expect(document.body.classList.contains(KLASSE)).toBeTrue();

    c.ngOnDestroy();
    expect(document.body.classList.contains(KLASSE)).toBeFalse();
    // Auch die gemessene Breite verschwindet — sonst hielte jede andere Seite Platz frei.
    expect(document.body.style.getPropertyValue('--calc-nav-w')).toBe('');
  });
});

describe('CalculationComponent Uhr und Anmerkungen', () => {
  beforeEach(() => { localStorage.clear(); jasmine.clock().install(); });
  afterEach(() => { jasmine.clock().uninstall(); localStorage.clear(); });

  it('weist beim ersten Zug ohne laufende Uhr darauf hin — und startet auf Zuruf', () => {
    // Wer zu rechnen beginnt, während nichts misst, merkt es sonst erst hinterher.
    const { component: c, warnings, snackbarAction } = make();
    c.bookId = 1;
    load(c, position({ chapter: 'A' }));
    expect(c.timerRunning).toBeFalse();

    c.onMove({ orig: 'f3' as never, dest: 'e5' as never });
    expect(warnings).toEqual(['calc.timer.notRunning']);

    // Nur EINMAL je Besuch — sonst wird bei jedem Zug gefragt.
    c.onMove({ orig: 'e5' as never, dest: 'd7' as never });
    expect(warnings).toEqual(['calc.timer.notRunning']);

    // „Starten" im Hinweis schaltet das Training wirklich an.
    snackbarAction.next();
    expect(c.timerRunning).toBeTrue();
    c.ngOnDestroy();
  });

  it('schweigt, solange die Uhr läuft', () => {
    const { component: c, warnings } = make();
    c.bookId = 1;
    load(c, position({ chapter: 'A' }));
    c.startTraining();
    c.onMove({ orig: 'f3' as never, dest: 'e5' as never });
    expect(warnings).toEqual([]);
    c.ngOnDestroy();
  });

  it('trägt die Kapitelzeit über die Uhr nach — und ignoriert Nicht-Zahlen', () => {
    const { component: c, dialog } = make();
    c.bookId = 1;
    load(c, position({ chapter: 'A' }));

    dialog.setResult(1830);                    // 30:30
    c.openTimerDialog();
    expect(c.timerSeconds).toBe(1830);
    expect(JSON.parse(localStorage.getItem('rookhub_calc_timer_1')!)).toEqual({ A: 1830 });

    // Weggeklickt bzw. ein Fremdwert des Rahmenwerks darf die Zeit nicht auf 0 setzen.
    for (const unfug of [undefined, '', '900', NaN, null, {}]) {
      dialog.setResult(unfug as never);
      c.openTimerDialog();
      expect(c.timerSeconds).toBe(1830);
    }
  });

  it('Turm „Zurück“: angemeldet zur Seite des Kurses, als Gast zur Startseite (UX-024)', () => {
    const c = make().component;
    c.bookId = 1;
    expect(c.homeLink).toBe('/courses/1');
    expect(make({}, {}, false).component.homeLink).toBe('/');
  });

  it('blendet die Zug-Anmerkungen erst auf Wunsch ein und merkt sich das nicht', () => {
    const { component: c } = make();
    expect(c.showAnnotations).toBeFalse();
    c.toggleAnnotations();
    expect(c.showAnnotations).toBeTrue();
    expect(make().component.showAnnotations).toBeFalse();
  });
});

describe('CalculationComponent Hinweis „nur auf diesem Gerät"', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('zeigt anonym eine ruhige Zeile mit Anmelde-Link — kein Dialog, keine Bevormundung', async () => {
    await TestBed.configureTestingModule({
      imports: [CalculationComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: convertToParamMap({ bookId: '1' }), queryParamMap: convertToParamMap({}) } },
        },
        // Der Hinweis steht dort, wo die Arbeit steht — in der Seitenspalte. Die rendert nur mit
        // geladenem Buch, deshalb hier ein Buch mit einer Stellung statt eines offenen Requests.
        {
          provide: CalculationService,
          useValue: {
            getPublicBook: () => of({
              bookId: 1, displayName: 'B', isCalculation: true, positions: [item(7, { chapter: 'A' })],
            }),
            getBook: () => of({
              bookId: 1, displayName: 'B', isCalculation: true, positions: [item(7, { chapter: 'A' })],
            }),
            getPosition: () => of(position({ id: 7, chapter: 'A' })),
            getChapterTimes: () => of({}),
            setChapterTimes: () => of({}),
          },
        },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(CalculationComponent);
    fixture.detectChanges();                       // ngOnInit — niemand angemeldet
    const c = fixture.componentInstance;
    expect(c.localOnly).toBeTrue();

    const el: HTMLElement = fixture.nativeElement;
    const note = el.querySelector('.calc-local-note');
    expect(note).not.toBeNull();
    // Der Anmelde-Link führt über returnUrl genau hierher zurück.
    const href = note!.querySelector('a')!.getAttribute('href')!;
    expect(href).toContain('/login');
    expect(href).toContain('returnUrl');
    // Der Turm („Zurück“) führt Gäste zur Startseite, nicht vor die Anmeldemaske von /courses (UX-024).
    expect(el.querySelector('a.calc-home')!.getAttribute('href')).toBe('/');
    // Nichts Modales — der Hinweis steht in der Seite.
    expect(document.querySelector('mat-dialog-container')).toBeNull();
    c.ngOnDestroy();
  });
});

/** Kurs-Übersetzung (Stufe C, 0.549.0): Sprache mitschicken, Labels anzeigen, Texte tauschen. */
describe('CalculationComponent Sprache der Kurs-Kommentare', () => {
  beforeEach(() => localStorage.removeItem('rookhub_course_lang'));
  afterEach(() => localStorage.removeItem('rookhub_course_lang'));

  it('holt Buch und Stellung in der gewählten Sprache (Vorgabe = Oberfläche)', () => {
    const bookLangs: (string | null | undefined)[] = [];
    const posLangs: (string | null | undefined)[] = [];
    const book: CalcBook = { bookId: 1, displayName: 'B', isCalculation: true, positions: [item(7)] };
    const { component } = make({
      getBook: (_id: number, lang?: string | null) => { bookLangs.push(lang); return of(book); },
      getPosition: (_id: number, lang?: string | null) => { posLangs.push(lang); return of(position()); },
    });
    (component as unknown as { loadBook(r: number | null): void }).loadBook(null);
    expect(bookLangs).toEqual(['de']);
    expect(posLangs).toEqual(['de']);
  });

  it('zeigt Kapitel- und Stellungsnamen mit ihren Labels (gruppiert wird über das Original)', () => {
    const { component } = makeWithBook({ positions: [
      item(1, { chapter: 'Week 1', chapterLabel: 'Woche 1', title: 'Task', titleLabel: 'Aufgabe' }),
      item(2, { chapter: 'Week 1', chapterLabel: 'Woche 1' }),
      item(3, { chapter: 'Week 2' }),
    ] });
    expect(component.groups.map(g => [g.chapter, g.label])).toEqual([['Week 1', 'Woche 1'], ['Week 2', 'Week 2']]);
    expect(component.labels.chapterName).toBe('Woche 1');
    expect(component.labels.nextChapterName).toBe('Week 2');
    expect(component.labels.positionLabel(component.groups[0].items[0])).toBe('Aufgabe');
    expect(component.labels.positionLabel(component.groups[0].items[1])).toBe('#2');
    expect(component.labels.chapterLabel(component.groups[0])).toContain('Woche 1');
  });

  it('Sprachwechsel tauscht nur die Texte — der Analysebaum bleibt', () => {
    let lang: string | null | undefined = 'de';
    const book = () => ({ bookId: 1, displayName: 'B', isCalculation: true,
      positions: [item(7, { chapter: 'W', chapterLabel: lang === 'en' ? null : 'W-de' })] } as CalcBook);
    const { component } = make({
      getBook: (_id: number, l?: string | null) => { lang = l; return of(book()); },
      getPosition: (_id: number, l?: string | null) => of(position({
        chapter: 'W', comment: l === 'en' ? 'White to move' : 'Weiß am Zug', commentMachine: l !== 'en',
      })),
    });
    component.bookId = 1;   // sonst setzt es ngOnInit aus der Route (hier ohne DOM-Aufbau)
    (component as unknown as { loadBook(r: number | null): void }).loadBook(null);
    expect(component.position?.comment).toBe('Weiß am Zug');
    component.onMove({ orig: 'f3' as never, dest: 'e5' as never });   // Arbeit am Baum
    const tree = component.tree;
    component.pickLanguage('en');
    expect(component.position?.comment).toBe('White to move');
    expect(component.position?.commentMachine).toBeFalse();
    expect(component.groups[0].label).toBe('W');
    expect(component.tree).toBe(tree);   // Baum nicht neu aufgesetzt
    expect(component.lineCount).toBe(1);
  });
});
