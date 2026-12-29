import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { ReadingCursor } from '../../../shared/reading/reading-cursor';
import { ReadingViewComponent } from '../../../shared/reading/reading-view.component';
import { parsePgnTextWithSource } from '../../../shared/pgn-viewer/pgn-parser';
import { readingOf } from '../../../shared/reading/reading.util';
import { AnalysisTakeButtonComponent } from '../../analysis/analysis-take-button.component';
import { createRoot, playUci } from '../../analysis/analysis-tree';
import { TakeHome, TakeMovesDirective } from './take-moves.directive';
import type { TakeMovesResult } from './take-moves-dialog.component';
import { TakeMovesService } from './take-moves.service';

@Component({ standalone: true, imports: [ReadingViewComponent, TakeMovesDirective], template: `<app-reading-view [appTakeMoves]="home()" (movesTaken)="taken = $event" [cursor]="cursor" />` })
class Host {
  readonly home = signal<TakeHome | null>({ repertoireId: 7, color: 'w' });
  readonly cursor = new ReadingCursor();
  taken: TakeMovesResult | null = null;
}

describe('Züge übernehmen: Knöpfe', () => {
  const open = jasmine.createSpy('open');
  const result = (moves: string[]) => ({ repertoireId: 7, name: 'R', color: 'w', moves, choices: null }) as TakeMovesResult;
  beforeEach(() => {
    open.calls.reset();
    TestBed.configureTestingModule({ imports: [Host, AnalysisTakeButtonComponent], providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }), { provide: TakeMovesService, useValue: { open } }] });
  });

  it('Leseansicht: gibt den ganzen Weg ab der Grundstellung mit und merkt sich das Übernommene', () => {
    const f = TestBed.createComponent(Host), { cursor } = f.componentInstance, [p] = parsePgnTextWithSource('[Event "T"]\n\n1. e4 e5 2. Nf3 *\n');
    cursor.load(readingOf(p.game, p.raw), 1);
    f.detectChanges();
    const view = f.debugElement.query(d => d.componentInstance instanceof ReadingViewComponent).componentInstance as ReadingViewComponent;
    expect(view.taker()?.can()).withContext('ohne eigene Züge').toBeFalse();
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

  it('Analyse: nur ab der Grundstellung, Farbe fragt das Fenster', () => {
    const f = TestBed.createComponent(AnalysisTakeButtonComponent), root = createRoot('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    const node = playUci(playUci(root, 'e2e4')!, 'e7e5')!, button = () => (f.nativeElement as HTMLElement).querySelector('button');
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
});
