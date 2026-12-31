import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ChangeDetectorRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { Chess } from 'chess.js';
import { PreferencesService } from '../../core/preferences.service';
import { SharedWorksheet, SharedWorksheetItem, WorksheetService } from './worksheet.service';
import {
  WORKSHEET_SOLVE_LOOK_KEY, WorksheetSolveComponent, WorksheetTask, readWorksheetSolveLook, sameText,
} from './worksheet-solve.component';

/** Aufgabe: Weiß zieht 1.e4, Schwarz antwortet 1…e5, dann 2.Sf3 als zweiter Lösungszug. */
const item = (over: Partial<SharedWorksheetItem> = {}): SharedWorksheetItem => ({
  fen: new Chess().fen(),
  orientation: 'white',
  heading: '',
  text: '',
  solutionMoves: 'e2e4 e7e5 g1f3',
  ...over,
});

describe('WorksheetTask', () => {
  it('der richtige Zug zählt und die Gegnerantwort kommt sofort mit', () => {
    const task = new WorksheetTask(item());

    expect(task.play('e2', 'e4')).toBeTrue();

    const expected = new Chess();
    expected.move('e4'); expected.move('e5');
    expect(task.fen).toBe(expected.fen());   // Antwort 1…e5 steht schon auf dem Brett
    expect(task.state).toBe('solving');      // 2.Sf3 fehlt noch
  });

  it('der letzte Lösungszug schließt die Aufgabe ab', () => {
    const task = new WorksheetTask(item());
    task.play('e2', 'e4');

    expect(task.play('g1', 'f3')).toBeTrue();

    expect(task.state).toBe('solved');
    expect(task.finished).toBeTrue();
    expect(task.dests.size).toBe(0);   // fertig = kein Weiterziehen
  });

  it('ein falscher Zug lässt die Stellung stehen, die Aufgabe bleibt offen', () => {
    const task = new WorksheetTask(item());
    const before = task.fen;

    expect(task.play('d2', 'd4')).toBeFalse();

    expect(task.state).toBe('wrong');
    expect(task.fen).toBe(before);   // es wurde nie gezogen, nichts zurückzunehmen
    expect(task.finished).toBeFalse();
  });

  it('Umwandlung: Start und Ziel entscheiden, die Figur nimmt die Lösung', () => {
    const task = new WorksheetTask(item({
      fen: '8/4P3/8/8/8/8/8/4K1k1 w - - 0 1',
      solutionMoves: 'e7e8q',
    }));

    expect(task.play('e7', 'e8', 'n')).toBeTrue();   // Dialog-Wahl weicht ab …

    expect(task.fen.startsWith('4Q3/')).toBeTrue();  // … die Lösung setzt die Dame
    expect(task.state).toBe('solved');
  });

  it('Lösung zeigen spielt den Rest vor', () => {
    const task = new WorksheetTask(item());

    task.giveUp();

    const expected = new Chess();
    expected.move('e4'); expected.move('e5'); expected.move('Nf3');
    expect(task.fen).toBe(expected.fen());
    expect(task.state).toBe('given-up');
  });

  it('ohne Lösung ist die Aufgabe ein Rechenbrett: jeder legale Zug geht, nichts wird bewertet', () => {
    const task = new WorksheetTask(item({ solutionMoves: '' }));

    expect(task.state).toBe('free');
    expect(task.play('d2', 'd4')).toBeTrue();
    expect(task.state).toBe('free');
    expect(task.fen).not.toBe(new Chess().fen());
  });

  it('zurücksetzen holt die Ausgangsstellung zurück', () => {
    const task = new WorksheetTask(item());
    const start = task.fen;
    task.play('e2', 'e4');

    task.reset();

    expect(task.fen).toBe(start);
    expect(task.index).toBe(0);
    expect(task.state).toBe('solving');
  });

  it('eine kaputte FEN macht die Aufgabe nicht kaputt', () => {
    const task = new WorksheetTask(item({ fen: 'unsinn', solutionMoves: '' }));
    expect(task.fen).toBe(new Chess().fen());   // Ersatzbrett statt Absturz
  });
});

/** Übersetzer für die Tests: Schlüssel samt Parametern, damit man die Tipp-Stufe UND die Figur/den Zug sieht. */
const tr = (k: string, p?: object) => (p ? `${k} ${JSON.stringify(p)}` : k);

describe('WorksheetTask Tipps und Zurücksetzen', () => {
  it('Tipps in drei Stufen zum erwarteten Zug, wie in den Puzzle-Lösern', () => {
    const task = new WorksheetTask(item());

    const hints = task.hintTexts(tr);

    expect(hints.length).toBe(3);
    expect(hints[0]).toBe('puzzles.hints.t1Quiet');
    expect(hints[1]).toContain('puzzles.hints.t2Piece');
    expect(hints[1]).toContain('puzzles.hints.pieces.pawn');
    expect(hints[2]).toBe('puzzles.hints.t3Move {"move":"e4"}');
  });

  it('nach dem richtigen Zug gelten die Tipps dem nächsten Zug und sind wieder verdeckt', () => {
    const task = new WorksheetTask(item());
    task.hints.reveal(3, true);

    task.play('e2', 'e4');

    expect(task.hints.level).toBe(0);
    expect(task.hints.maxLevel).toBe(1);   // zählt fürs ganze Blatt-Rätsel weiter
    expect(task.hintTexts(tr)[2]).toBe('puzzles.hints.t3Move {"move":"Nf3"}');
  });

  it('Rechenbrett (ohne Lösung) und fertige Aufgabe haben keine Tipps', () => {
    const free = new WorksheetTask(item({ solutionMoves: '' }));
    expect(free.expectedUci).toBeNull();
    expect(free.hintTexts(tr)).toEqual([]);

    const done = new WorksheetTask(item());
    done.giveUp();
    expect(done.hintTexts(tr)).toEqual([]);
  });

  it('Stellung zurücksetzen: Züge weg, Tipp-Stufe verdeckt, die je geholten Tipps bleiben gezählt', () => {
    const task = new WorksheetTask(item());
    expect(task.atStart).toBeTrue();
    task.play('e2', 'e4');
    task.hints.reveal(3, true);
    task.hints.reveal(3, true);
    expect(task.atStart).toBeFalse();

    task.reset();

    expect(task.atStart).toBeTrue();
    expect(task.index).toBe(0);
    expect(task.hints.level).toBe(0);
    expect(task.hints.maxLevel).toBe(2);

    task.reset(true);   // Blatt von vorn
    expect(task.hints.maxLevel).toBe(0);
  });

  it('auch ein Rechenbrett lässt sich zurücksetzen', () => {
    const task = new WorksheetTask(item({ solutionMoves: '' }));
    task.play('d2', 'd4');
    expect(task.atStart).toBeFalse();

    task.reset();

    expect(task.atStart).toBeTrue();
    expect(task.state).toBe('free');
  });
});

describe('WorksheetSolveComponent', () => {
  const sheet = (over: Partial<SharedWorksheet> = {}): SharedWorksheet => ({
    name: 'Mittwoch', boardTheme: null,
    items: [item(), item({ solutionMoves: 'd2d4 d7d5' })],
    ...over,
  } as SharedWorksheet);

  function make(loaded: SharedWorksheet = sheet()): WorksheetSolveComponent {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: WorksheetService, useValue: { getShared: () => of(loaded) } },
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: { get: () => 'tok' } } } },
        { provide: TranslateService, useValue: { instant: (k: string) => k, currentLang: () => 'en' } },
        { provide: PreferencesService, useValue: { boardTheme: 'blue', pieceSet: 'merida' } },
        { provide: ChangeDetectorRef, useValue: { markForCheck: () => {} } },
      ],
    });
    const c = TestBed.runInInjectionContext(() => new WorksheetSolveComponent());
    c.ngOnInit();
    return c;
  }

  beforeEach(() => localStorage.removeItem(WORKSHEET_SOLVE_LOOK_KEY));
  afterEach(() => localStorage.removeItem(WORKSHEET_SOLVE_LOOK_KEY));

  it('Brett standardmäßig farbig: kein Thema gesetzt, das Brett folgt der eigenen Einstellung', () => {
    const c = make();
    expect(c.look).toBe('color');
    expect(c.boardTheme).toBeNull();
    expect(c.pieceSet).toBeNull();
  });

  it('„Schwarz-weiß“ zeigt das Thema des Blatts und wird je Gerät gemerkt', () => {
    const c = make();
    expect(c.printIsBw).toBeTrue();   // ohne Thema druckt das Blatt schwarzweiß

    c.setLook('print');

    expect(c.boardTheme).toBe('bw');
    expect(c.pieceSet).toBe('merida');
    expect(readWorksheetSolveLook()).toBe('print');
    expect(make().look).toBe('print');   // nach dem Neuladen

    make().setLook('color');
    expect(readWorksheetSolveLook()).toBe('color');
  });

  it('farbig gedrucktes Blatt: die Wahl heißt „Wie gedruckt“ und zeigt dessen Thema', () => {
    const c = make(sheet({ boardTheme: 'green' }));
    c.setLook('print');
    expect(c.printIsBw).toBeFalse();
    expect(c.boardTheme).toBe('green');
  });

  it('ein oder zwei Tipps: gelöst zählt weiter auf Anhieb', () => {
    const c = make();
    c.showNextHint();
    c.showNextHint();
    expect(c.shownHints.length).toBe(2);

    c.onMove({ orig: 'e2', dest: 'e4' });
    c.onMove({ orig: 'g1', dest: 'f3' });

    expect(c.task!.state).toBe('solved');
    expect(c.kindOf).toBeFalse();
    expect(c.solvedCount).toBe(1);
  });

  it('alle drei Tipps zu einem Zug: wie im Puzzle „mehr oder weniger“, nicht auf Anhieb', () => {
    const c = make();
    c.showNextHint(); c.showNextHint(); c.showNextHint();
    expect(c.canShowMoreHints).toBeFalse();

    c.onMove({ orig: 'e2', dest: 'e4' });
    c.onMove({ orig: 'g1', dest: 'f3' });

    expect(c.kindOf).toBeTrue();
    expect(c.solvedCount).toBe(0);
  });

  it('Stellung zurücksetzen betrifft nur die aktuelle Aufgabe', () => {
    const c = make();
    c.onMove({ orig: 'e2', dest: 'e4' });
    c.next();
    c.onMove({ orig: 'd2', dest: 'd4' });
    expect(c.task!.state).toBe('solved');
    c.prev();

    c.resetBoard();

    expect(c.task!.atStart).toBeTrue();
    expect(c.task!.state).toBe('solving');
    expect(c.tasks[1].state).toBe('solved');   // die andere Aufgabe bleibt gelöst
    expect(c.solvedCount).toBe(1);
  });

  it('Lösung gezeigt, Stellung zurückgesetzt und nachgespielt: zählt nicht auf Anhieb', () => {
    const c = make();
    c.giveUp();
    c.resetBoard();
    c.onMove({ orig: 'e2', dest: 'e4' });
    c.onMove({ orig: 'g1', dest: 'f3' });
    expect(c.task!.state).toBe('solved');
    expect(c.solvedCount).toBe(0);
  });

  it('„Lösung zeigen“ an einer fertigen Aufgabe ändert nichts, auch nicht nach erneutem Lösen', () => {
    const c = make();
    c.onMove({ orig: 'e2', dest: 'e4' });
    c.onMove({ orig: 'g1', dest: 'f3' });
    c.giveUp();
    expect(c.solvedCount).toBe(1);
  });

  it('„Alle Stellungen: Weiß am Zug“ am Blatt: Stellung und Lösung gespiegelt, lösbar mit dem gespiegelten Zug', () => {
    const c = make(sheet({
      allWhiteToMove: true,
      items: [item({ fen: 'rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq g3 0 2', orientation: 'black', solutionMoves: 'd8h4' })],
    }));
    expect(c.task!.turnColor).toBe('white');
    expect(c.task!.orientation).toBe('white');

    c.onMove({ orig: 'd1', dest: 'h5' });

    expect(c.task!.state).toBe('solved');
  });

  it('Rechenbrett: keine Tipps', () => {
    const c = make(sheet({ items: [item({ solutionMoves: '' })] }));
    expect(c.hintTexts).toEqual([]);
    expect(c.canShowMoreHints).toBeFalse();
  });
});

/** Ungültiger Link → geteilter Zustand mit Weg zurück; Netz/Server → Wiederholen (wie /l, /r). */
describe('WorksheetSolveComponent Ladefehler', () => {
  async function open() {
    await TestBed.configureTestingModule({
      imports: [WorksheetSolveComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: { get: () => 'tok' } } } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(WorksheetSolveComponent);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    return { fixture, http, el: fixture.nativeElement as HTMLElement, request: () => http.expectOne('/api/worksheets/shared/tok') };
  }

  it('404: „gibt es nicht“ mit „Zur Startseite“, ohne Wiederholen', async () => {
    const { fixture, el, request } = await open();
    request().flush({ message: 'x' }, { status: 404, statusText: 'NF' });
    fixture.detectChanges();
    expect(el.querySelector('app-share-unavailable')?.textContent).toContain('worksheets.solve.notFound');
    expect(el.querySelector('app-share-unavailable a.to-home')?.getAttribute('href')).toBe('/');
    expect(el.querySelector('app-load-error')).toBeNull();
    // d15-rk-w-ungueltig-seitenrand-12px (DESIGN 5.10)
    expect(getComputedStyle(el.querySelector('.wsv-page')!).paddingLeft).toBe('16px');
  });

  it('Aufgabe: Tipp nennt die Stufe, die der Klick aufdeckt; „Weiter“ steht rechts, auch nach dem Umbruch', async () => {
    const { fixture, el, request } = await open();
    request().flush({ name: 'Mittwoch', boardTheme: null, items: [item()] });
    fixture.detectChanges();
    expect(getComputedStyle(el.querySelector('.wsv-page')!).paddingLeft).toBe('12px');
    const hint = () => el.querySelector<HTMLButtonElement>('[data-testid="wsv-hint"]')!;
    expect(hint().textContent).toContain('solver.hints.show');
    expect(hint().textContent).toContain('(1/3)');
    hint().click();
    fixture.detectChanges();
    expect(hint().textContent).toContain('solver.hints.next');
    expect(hint().textContent).toContain('(2/3)');
    for (const width of ['366px', '900px']) {
      const row = el.querySelector('.wsv-actions') as HTMLElement;
      row.style.width = width;
      expect(el.querySelector('.wsv-next')!.getBoundingClientRect().right).withContext(width).toBeCloseTo(row.getBoundingClientRect().right, 0);
    }
  });

  for (const status of [500, 429, 0]) {
    it(`Status ${status}: Ladefehler, „Erneut versuchen“ öffnet das Blatt`, async () => {
      const { fixture, el, request } = await open();
      const first = request();
      if (status === 0) first.error(new ProgressEvent('error'));
      else first.flush({}, { status, statusText: 'x' });
      fixture.detectChanges();
      expect(el.querySelector('app-share-unavailable')).toBeNull();

      el.querySelector<HTMLButtonElement>('app-load-error button.retry')!.click();
      fixture.detectChanges();
      expect(el.querySelector('mat-spinner')).not.toBeNull();
      request().flush({ name: 'Dienstag', boardTheme: null, items: [] });
      fixture.detectChanges();
      expect(el.querySelector('app-load-error')).toBeNull();
      expect(el.textContent).toContain('worksheets.detail.empty');
    });
  }
});

describe('sameText (Begleittext gleich Untertitel)', () => {
  it('erkennt die Wiederholung trotz Punkt, Leerraum und Schreibweise', () => {
    expect(sameText('Weiß am Zug.', 'Weiß am Zug')).toBeTrue();
    expect(sameText('  weiß  am Zug ', 'Weiß am Zug')).toBeTrue();
  });

  it('lässt echten Begleittext stehen', () => {
    expect(sameText('Weiß am Zug gewinnt eine Figur.', 'Weiß am Zug')).toBeFalse();
    expect(sameText('Schwarz am Zug', 'Weiß am Zug')).toBeFalse();
    expect(sameText('', '')).toBeFalse();
  });
});

/** Kompilierte Komponenten-Styles, Leerraum vereinheitlicht. */
function compiledCss(cmp: unknown): string {
  return ((cmp as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('\n').replace(/%NS%/g, '').replace(/\s+/g, ' ');
}

/** UI-Sweep a1 (a1-rk-w-loeser-ultrawide): Breitbild-Stufe ab 2400 px, Brett bis Fensterhöhe; darunter unverändert. */
describe('WorksheetSolveComponent Breitbild', () => {
  const css = compiledCss(WorksheetSolveComponent);
  it('ab 2400 px Karte 1100 px, Brett bis 1000 px bzw. Fensterhöhe', () => {
    const wide = css.slice(css.indexOf('@media (min-width: 2400px)'));
    expect(wide).toMatch(/\.wsv-page[^{]*\{ ?max-width: 1100px/);
    expect(wide).toMatch(/\.wsv-board[^{]*\{ ?width: min\(100%, 1000px, (?:calc\()?100dvh - 330px\)?\)/); // Sass löst calc() in min() auf
  });
  it('unter 2400 px bleibt die Handy-Spalte 640 px mit 560-px-Brett', () => {
    const base = css.slice(0, css.indexOf('@media (min-width: 2400px)'));
    expect(base).toMatch(/\.wsv-page[^{]*\{ ?max-width: 640px/);
    expect(base).toMatch(/\.wsv-board[^{]*\{ ?width: min\(100%, 560px, (?:calc\()?100dvh - 330px\)?\)/); // Sass löst calc() in min() auf
  });
});
