import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { of, throwError } from 'rxjs';
import { SnackbarService } from '../../core/snackbar.service';
import { WorksheetService } from './worksheet.service';
import { PrintTask, WorksheetPrintComponent, printLayout, solutionLines, toSheets } from './worksheet-print.component';
import { WORKSHEET_PER_PAGE, worksheetBoardTheme } from './worksheet.service';

const task = (no: number): PrintTask =>
  ({ no, fen: '8/8/8/8/8/8/8/8 w - - 0 1', orientation: 'white', whiteToMove: true, heading: '', text: '' });

describe('worksheet-print', () => {
  describe('toSheets', () => {
    it('füllt Seiten der gewählten Dichte, die letzte bleibt angebrochen', () => {
      const sheets = toSheets([1, 2, 3, 4, 5, 6, 7].map(task), 6);
      expect(sheets.length).toBe(2);
      expect(sheets[0].length).toBe(6);
      expect(sheets[1].map(t => t.no)).toEqual([7]);
    });

    it('zwei je Seite ergibt drei Seiten aus fünf Aufgaben', () => {
      expect(toSheets([1, 2, 3, 4, 5].map(task), 2).map(s => s.length)).toEqual([2, 2, 1]);
    });

    it('keine Aufgaben = keine Seite', () => {
      expect(toSheets([], 4)).toEqual([]);
    });

    it('unsinnige Dichte fällt auf sechs zurück statt endlos zu teilen', () => {
      expect(toSheets([1, 2].map(task), 0).length).toBe(1);
    });
  });

  describe('solutionLines', () => {
    it('je weniger Diagramme je Seite, desto mehr Platz für die Lösung', () => {
      expect(solutionLines(6).length).toBe(2);
      expect(solutionLines(4).length).toBe(3);
      expect(solutionLines(2).length).toBe(5);
      expect(solutionLines(1).length).toBeGreaterThan(5);
      expect(solutionLines(16).length).toBe(1);
    });
  });

  describe('printLayout', () => {
    it('jede wählbare Dichte hat ein Raster mit genau so vielen Plätzen', () => {
      for (const n of WORKSHEET_PER_PAGE) {
        const l = printLayout(n);
        expect(l.cols * l.rows).withContext(`${n} je Seite`).toBe(n);
      }
    });

    it('A4 hochkant bleibt lesbar: Bretter passen in Spalte und Zeile, auch mit Kopf und Schreiblinien', () => {
      // Raster ~186 × 243 mm, 4 mm Abstand; Aufgabe = Kopf 5 mm + Brett (Höhe ≈ Breite) + 3 mm + 4 mm je Linie.
      for (const n of WORKSHEET_PER_PAGE) {
        const l = printLayout(n);
        const colW = (186 - (l.cols - 1) * 4) / l.cols;
        const rowH = (243 - (l.rows - 1) * 4) / l.rows;
        expect(l.boardMm).withContext(`${n}: Breite`).toBeLessThanOrEqual(colW);
        expect(5 + l.boardMm + 3 + 4 * l.lines).withContext(`${n}: Höhe`).toBeLessThanOrEqual(rowH);
        expect(l.boardMm).withContext(`${n}: nicht briefmarkengroß`).toBeGreaterThanOrEqual(40);
      }
    });

    it('unbekannte Dichte fällt auf sechs je Seite zurück', () => {
      expect(printLayout(7)).toEqual(printLayout(6));
    });
  });

  describe('worksheetBoardTheme', () => {
    it('ohne gespeichertes oder mit unbekanntem Thema wird schwarzweiß gedruckt', () => {
      expect(worksheetBoardTheme(null)).toBe('bw');
      expect(worksheetBoardTheme(undefined)).toBe('bw');
      expect(worksheetBoardTheme('realwood')).toBe('bw');
      expect(worksheetBoardTheme('green')).toBe('green');
    });
  });
});

/** Kompilierte Komponenten-Styles, Leerraum vereinheitlicht. */
function compiledCss(cmp: unknown): string {
  return ((cmp as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('\n').replace(/%NS%/g, '').replace(/\s+/g, ' ');
}

/** UI-Sweep a1 (a1-rk-ws-druck-titel-umbruch): Überschrift bricht nicht mitten im Wort, Zugangabe am Handy darunter. */
describe('worksheet-print Diagrammkopf', () => {
  const css = compiledCss(WorksheetPrintComponent);
  it('Überschrift mit break-word statt anywhere', () => {
    expect(css).toMatch(/\.ws-heading[^{]*\{[^}]*overflow-wrap: break-word/);
    expect(css).not.toMatch(/\.ws-heading[^{]*\{[^}]*overflow-wrap: anywhere/);
  });
  it('≤ 700 px: Kopf bricht um, Zugangabe als eigene Zeile, Raster oben ausgerichtet', () => {
    const phone = css.slice(css.indexOf('@media (max-width: 700px)'), css.indexOf('@media print'));
    expect(phone).toMatch(/\.ws-task-head[^{]*\{ ?flex-wrap: wrap/);
    expect(phone).toMatch(/\.ws-turn[^{]*\{ ?flex-basis: 100%; text-align: center/);
    expect(phone).toMatch(/\.ws-grid[^{]*\{ ?align-items: start/);
  });
});

/** Info-Linien / ausgeschaltete Aufgaben (Wunsch 02.12.2026): nicht auf dem Papier, zählen nicht für die Seiten. */
describe('worksheet-print ausgeschaltete Aufgaben', () => {
  it('druckt nur eingeschaltete, nummeriert lückenlos und nimmt Dichte + Brett-Thema des Blatts', () => {
    const it_ = (id: number, isDisabled = false) => ({
      id, sortOrder: id, fen: '8/8/8/8/8/8/8/8 w - - 0 1', orientation: 'white' as const, heading: '', text: '',
      solutionMoves: '', sourceThemes: '', source: 'Book' as const, sourceId: id, bookId: 1, isInfoLine: isDisabled, isDisabled,
    });
    const sheetData = {
      id: 5, name: 'X', isClipboard: false, perPage: 1, boardTheme: 'green', itemCount: 3, themes: [], shareToken: null,
      createdAt: '', updatedAt: '', items: [it_(1, true), it_(2), it_(3)],
    };
    TestBed.configureTestingModule({
      imports: [WorksheetPrintComponent],
      providers: [
        provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: WorksheetService, useValue: { get: () => of(sheetData), shareUrl: (t: string) => t } },
        { provide: SnackbarService, useValue: { warn: () => {}, info: () => {} } },
      ],
    });
    const c = TestBed.createComponent(WorksheetPrintComponent).componentInstance;
    c.ngOnInit();
    expect(c.taskCount).toBe(2);
    expect(c.sheets.length).toBe(2);                    // 1 je Seite
    expect(c.sheets.flat().map(t => t.no)).toEqual([1, 2]);
    expect(c.boardTheme).toBe('green');
  });
});

/** d16-rk-ws-drucken-zwei-symbole: derselbe Knopf, dasselbe Symbol wie in Liste und Blattseite. */
it('worksheet-print: „Drucken / als PDF speichern“ trägt das PDF-Symbol', () => {
  TestBed.configureTestingModule({
    imports: [WorksheetPrintComponent],
    providers: [
      provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
      { provide: WorksheetService, useValue: { get: () => throwError(() => ({ status: 404 })), shareUrl: (t: string) => t } },
      { provide: SnackbarService, useValue: { warn: () => {}, info: () => {} } },
    ],
  });
  const fixture = TestBed.createComponent(WorksheetPrintComponent);
  fixture.detectChanges();
  expect((fixture.nativeElement as HTMLElement).querySelector('.ws-toolbar button mat-icon')!.textContent).toBe('picture_as_pdf');
});

/** „Alle Stellungen: Weiß am Zug“ (1.143.0): Schwarz-am-Zug-Stellungen farbgespiegelt aufs Papier. */
describe('worksheet-print Alle Stellungen: Weiß am Zug', () => {
  it('spiegelt Schwarz-am-Zug-Stellungen samt Sicht, Weiß-am-Zug-Stellungen bleiben', () => {
    const item = (id: number, fen: string, orientation: 'white' | 'black') => ({
      id, sortOrder: id, fen, orientation, heading: '', text: '',
      solutionMoves: '', sourceThemes: '', source: 'Manual' as const, sourceId: null, bookId: null,
    });
    const black = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 4 4';
    const white = '8/8/8/4k3/8/4K3/4P3/8 w - - 0 1';
    const sheetData = {
      id: 5, name: 'X', isClipboard: false, perPage: 6, boardTheme: null, itemCount: 2, themes: [], shareToken: null,
      allWhiteToMove: true, createdAt: '', updatedAt: '', items: [item(1, black, 'black'), item(2, white, 'white')],
    };
    TestBed.configureTestingModule({
      imports: [WorksheetPrintComponent],
      providers: [
        provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: WorksheetService, useValue: { get: () => of(sheetData), shareUrl: (t: string) => t } },
        { provide: SnackbarService, useValue: { warn: () => {}, info: () => {} } },
      ],
    });
    const c = TestBed.createComponent(WorksheetPrintComponent).componentInstance;
    c.ngOnInit();
    const [t1, t2] = c.sheets.flat();
    expect(t1.fen).toBe('rnbqk2r/pppp1ppp/5n2/2b1p3/4P3/2N5/PPPP1PPP/R1BQKBNR w KQkq - 4 4');
    expect(t1.whiteToMove).toBeTrue();
    expect(t1.orientation).toBe('white');
    expect(t2.fen).toBe(white);
  });
});

/** Delta-Review 2026-11-09, F1-007: „Teilen einschalten“ scheiterte still — kein QR-Code, keine Erklärung. */
describe('worksheet-print Teilen einschalten (F1-007)', () => {
  it('Fehlschlag → Warnung, Knopf wieder frei, kein QR-Link', () => {
    const warn = jasmine.createSpy('warn');
    TestBed.configureTestingModule({
      imports: [WorksheetPrintComponent],
      providers: [
        provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: WorksheetService, useValue: { share: () => throwError(() => ({ status: 500 })), shareUrl: (t: string) => t } },
        { provide: SnackbarService, useValue: { warn, info: () => {} } },
      ],
    });
    const c = TestBed.createComponent(WorksheetPrintComponent).componentInstance;
    c.id = 5;
    c.enableShare();
    expect(warn).toHaveBeenCalledWith('worksheets.share.failed');
    expect(c.sharing).toBeFalse();
    expect(c.shareUrl).toBe('');
  });
});
