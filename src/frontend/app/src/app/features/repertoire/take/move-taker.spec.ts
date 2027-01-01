import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { of, throwError } from 'rxjs';
import { useRealTranslations } from '../../../testing/real-translations';
import { ReadingCursor } from '../../../shared/reading/reading-cursor';
import { ReadingViewComponent } from '../../../shared/reading/reading-view.component';
import { parsePgnTextWithSource } from '../../../shared/pgn-viewer/pgn-parser';
import { readingOf } from '../../../shared/reading/reading.util';
import { AnalysisTakeButtonComponent } from '../../analysis/analysis-take-button.component';
import { createRoot, playUci } from '../../analysis/analysis-tree';
import { OwnLineNoteAt, RepertoireService } from '../../../core/repertoire.service';
import { SnackbarService } from '../../../core/snackbar.service';
import { mainPath, pathInReading } from '../shown-path';
import { TakeHome, injectMoveTaker } from './move-taker';
import type { TakeMovesResult } from './take-moves-dialog.component';
import { TakeMovesService } from './take-moves.service';

@Component({ standalone: true, imports: [ReadingViewComponent], template: `<app-reading-view [taker]="taker" [cursor]="cursor" />` })
class Host {
  readonly home = signal<TakeHome | null>({ repertoireId: 7, color: 'w' });
  readonly cursor = new ReadingCursor();
  shared = false;
  taken: TakeMovesResult | null = null;
  readonly notes: { moves: readonly string[]; notes: readonly OwnLineNoteAt[] }[] = [];
  readonly taker = injectMoveTaker({
    home: () => this.home(), shared: () => this.shared, path: line => (line ? mainPath : pathInReading)(this.cursor),
    taken: r => this.taken = r, noted: (moves, notes) => this.notes.push({ moves, notes }),
  });
}

describe('Züge übernehmen: Knöpfe', () => {
  const open = jasmine.createSpy('open');
  const api = jasmine.createSpyObj('RepertoireService', ['ownLineNote', 'setOwnLineNote']), dialog = jasmine.createSpy('dialog');
  const result = (moves: string[]) => ({ repertoireId: 7, name: 'R', color: 'w', moves, choices: null }) as TakeMovesResult;
  beforeEach(() => {
    open.calls.reset();
    [api.ownLineNote, api.setOwnLineNote, dialog].forEach((s: jasmine.Spy) => s.calls.reset());
    TestBed.configureTestingModule({ imports: [Host, AnalysisTakeButtonComponent], providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }), { provide: TakeMovesService, useValue: { open } },
      { provide: RepertoireService, useValue: api }, { provide: MatDialog, useValue: { open: (_: unknown, c: { data: unknown }) => ({ afterClosed: () => of(dialog(c.data)) }) } },
      { provide: SnackbarService, useValue: { quick: () => undefined, warn: () => undefined } }] });
  });

  it('Leseansicht: gibt den ganzen Weg ab der Grundstellung mit und merkt sich das Übernommene', () => {
    const f = TestBed.createComponent(Host), { cursor } = f.componentInstance, [p] = parsePgnTextWithSource('[Event "T"]\n\n1. e4 e5 2. Nf3 *\n');
    cursor.load(readingOf(p.game, p.raw), 1);
    f.detectChanges();
    const view = f.debugElement.query(d => d.componentInstance instanceof ReadingViewComponent).componentInstance as ReadingViewComponent;
    cursor.explore(['Nc3', 'Nf6']);
    f.detectChanges();
    expect(view.taker()?.can()).toBeTrue();
    const moves = ['e4', 'e5', 'Nc3', 'Nf6'];
    open.and.returnValue(of(result(moves)));
    view.taker()!.take();
    expect(open.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({ moves, color: 'w', home: 7 }));
    expect([f.componentInstance.taken?.moves, view.taker()!.taken()]).toEqual([moves, 'R']);
    f.componentInstance.home.set(null);
    f.detectChanges();
    expect(view.taker()?.can()).toBeFalse();
  });

  it('Kommentar an einem Kurszug wird gleich gespeichert, an einem ausprobierten erst mit dem Übernehmen', () => {
    const f = TestBed.createComponent(Host), host = f.componentInstance, [p] = parsePgnTextWithSource('[Event "T"]\n\n1. e4 e5 2. Nf3 *\n');
    host.cursor.load(readingOf(p.game, p.raw), 1);
    api.ownLineNote.and.returnValue(of({}));
    api.setOwnLineNote.and.returnValue(of({}));
    dialog.and.returnValue({ comment: 'Offen' });
    host.taker.note(true);
    expect(api.setOwnLineNote).toHaveBeenCalledOnceWith(7, { moves: ['e4', 'e5'], color: 'w', supplement: true, note: { comment: 'Offen' } });
    expect(host.notes).toEqual([{ moves: ['e4', 'e5'], notes: [{ ply: 2, comment: 'Offen' }] }]);

    host.cursor.explore(['Nc3']);
    api.ownLineNote.and.returnValue(throwError(() => ({ status: 409, error: { code: 'not_own_line' } })));
    dialog.and.returnValue({ sign: '!?', comment: 'Wiener' });
    host.taker.note();
    expect(host.taker.draft()).toBe('!? Wiener');
    expect(api.setOwnLineNote).toHaveBeenCalledTimes(1);
    const moves = ['e4', 'e5', 'Nc3'], notes = [{ ply: 3, sign: '!?', comment: 'Wiener' }];
    open.and.returnValue(of(result(moves)));
    host.taker.take();
    expect(open.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({ moves, notes }));
    expect(host.notes[1]).toEqual({ moves, notes });
    expect(host.taker.draft()).toBeNull();
    host.shared = true;
    expect([host.taker.canNote(true), host.taker.canNote()]).withContext('mit mir geteilt').toEqual([false, false]);
  });

  it('nach der Übernahme in ein anderes Repertoire: Züge der Linie und vor der Abzweigung bleiben beim eigenen', () => {
    const f = TestBed.createComponent(Host), host = f.componentInstance, [p] = parsePgnTextWithSource('[Event "T"]\n\n1. e4 e5 2. Nf3 *\n');
    host.cursor.load(readingOf(p.game, p.raw), 1);
    host.cursor.explore(['Nc3']);
    open.and.returnValue(of({ ...result(['e4', 'e5', 'Nc3']), repertoireId: 9 }));
    host.taker.take();
    api.ownLineNote.and.returnValue(of({}));
    api.setOwnLineNote.and.returnValue(of({}));
    dialog.and.returnValue({ comment: 'x' });
    const target = () => api.setOwnLineNote.calls.mostRecent().args.slice(0, 2).map((a: any) => a.moves?.join(' ') ?? a);
    host.taker.note();
    expect(target()).withContext('der übernommene Zug').toEqual([9, 'e4 e5 Nc3']);
    host.taker.note(true);
    expect(target()).withContext('Zug der Linie').toEqual([7, 'e4 e5']);
    host.cursor.goTo(0, 0);
    host.taker.note();
    expect(target()).withContext('vor der Abzweigung').toEqual([7, 'e4']);
  });

  it('Analyse: nur ab der Grundstellung, Farbe fragt das Fenster', () => {
    const f = TestBed.createComponent(AnalysisTakeButtonComponent), root = createRoot('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    const node = playUci(playUci(root, 'e2e4')!, 'e7e5')!, button = () => (f.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('button:not(.to-course)');
    f.componentRef.setInput('node', root);
    f.componentRef.setInput('side', 'black');
    f.componentRef.setInput('home', 3);
    f.detectChanges();
    expect(button()).toBeNull();
    f.componentRef.setInput('node', node);
    f.detectChanges();
    open.and.returnValue(of(result(['e4', 'e5'])));
    button()!.click();
    expect(open).toHaveBeenCalledOnceWith({ moves: ['e4', 'e5'], color: null, side: 'b', home: 3 });
    f.detectChanges();
    expect(button()).withContext('danach steht da, wo es liegt').toBeNull();
  });

  // d16-rk-ins-repertoire-knopf-ohne-verb
  for (const [lang, text] of [['en', 'Add moves up to 1.e4 to repertoire'], ['de', 'Bis 1.e4 ins Repertoire übernehmen'],
    ['hr', 'Preuzmi poteze do 1.e4 u repertoar'], ['hu', 'Átvétel a repertoárba eddig: 1.e4']] as const) {
    it(`Analyse (${lang}): der Knopf sagt, was geschieht`, async () => {
      await useRealTranslations(lang);
      const f = TestBed.createComponent(AnalysisTakeButtonComponent), root = createRoot('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
      f.componentRef.setInput('node', playUci(root, 'e2e4')!);
      f.detectChanges();
      const label = (f.nativeElement as HTMLElement).querySelector('button .mdc-button__label')!.textContent!.trim();
      expect(label).toBe(text);
    });
  }
});
