import { ChangeDetectionStrategy, ChangeDetectorRef, Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { Key } from 'chessground/types';
import { AnalysisBoardComponent } from './analysis-board.component';
import { SummaryEvalFrameComponent } from '../games/summary/summary-eval-frame.component';
import { ChessBoardComponent } from '../../shared/pgn-viewer/chess-board.component';
import { PuzzleBoardComponent } from '../puzzles/puzzle-board.component';

// 08.12.2026: chessground zeichnet bis zu 7 px kleiner als die Hülle — Auswahl und Leiste richten sich nach dem gezeichneten
// Brett. Das Löser-Brett prüft puzzle-board.component.spec.ts.
@Component({
  standalone: true, imports: [AnalysisBoardComponent, ChessBoardComponent, SummaryEvalFrameComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="a" [style.width.px]="width()"><app-analysis-board [fen]="fen" [orientation]="black() ? 'black' : 'white'" /></div>
    <div class="c" [style.width.px]="width()"><app-chess-board [fen]="fen" [flipped]="black()" [playable]="true" /></div>
    <div class="f" [style.width.px]="width()">
      <app-summary-eval-frame [reserve]="true" [fsRow]="false"><app-chess-board [fen]="fen" fullscreenMode="none" /></app-summary-eval-frame>
    </div>`,
})
class OverlayHost {
  readonly fen = '4k3/7P/8/8/8/8/8/4K3 w - - 0 1';
  readonly width = signal(527);
  readonly black = signal(false);
}

describe('app-board-overlay: Auflagen und Leisten so groß wie das gezeichnete Brett', () => {
  for (const black of [false, true]) {
    it(`Umwandlungs-Auswahl und Bewertungsleiste, auch nach Größenänderung (${black ? 'Schwarz' : 'Weiß'} unten)`, async () => {
      await TestBed.configureTestingModule({
        imports: [OverlayHost],
        providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
          provideTranslateService({ fallbackLang: 'en' })],
      }).compileComponents();
      const fixture = TestBed.createComponent(OverlayHost);
      fixture.componentInstance.black.set(black);
      fixture.autoDetectChanges();
      const analysis = fixture.debugElement.query(By.directive(AnalysisBoardComponent)).componentInstance as AnalysisBoardComponent;
      const chess = fixture.debugElement.query(By.css('.c app-chess-board')).componentInstance as ChessBoardComponent;
      const dest = (black ? 'a8' : 'h1') as Key;                  // rechts unten, klappt von unten auf
      analysis.promo = { orig: 'h7' as Key, dest, color: 'w' };
      chess.pendingPromotion.set({ orig: 'h7' as Key, dest, color: 'w' });
      fixture.debugElement.query(By.directive(AnalysisBoardComponent)).injector.get(ChangeDetectorRef).markForCheck();
      const el = fixture.nativeElement as HTMLElement;
      const near = (a: number, b: number, what: string) => expect(Math.abs(a - b)).withContext(what).toBeLessThan(0.5);
      for (const width of [527, 431]) {
        fixture.componentInstance.width.set(width);
        fixture.detectChanges();
        await new Promise(r => setTimeout(r, 150));
        for (const box of ['.a', '.c']) {
          const cg = el.querySelector(`${box} cg-board`)!.getBoundingClientRect();
          const back = el.querySelector(`${box} .promotion-backdrop`)!.getBoundingClientRect();
          const queen = el.querySelector(`${box} .promotion-piece`)!.getBoundingClientRect();
          expect(cg.width).withContext('chessground rundet ab').toBeLessThan(width - 4);
          near(back.width, cg.width, `${box} ${width} Breite`);
          near(back.bottom, cg.bottom, `${box} ${width} Unterkante`);
          near(queen.left, cg.left + cg.width * 7 / 8, `${box} ${width} Dame links`);
          near(queen.top, cg.top + cg.height * 7 / 8, `${box} ${width} Dame oben`);
        }
        const cg = el.querySelector('.f cg-board')!.getBoundingClientRect();
        const bar = el.querySelector('.f .ef-bar')!.getBoundingClientRect();
        near(bar.top, cg.top, `Leiste ${width} oben`);
        near(bar.bottom, cg.bottom, `Leiste ${width} unten`);
      }
    });
  }
});

describe('Brettgröße: mittig auf der gezeichneten Breite', () => {
  // chessground rundet auf Vielfache von 8 Gerätepixeln ab; der Rest lag als Streifen nur rechts und unten.
  @Component({
    standalone: true, imports: [ChessBoardComponent, AnalysisBoardComponent, PuzzleBoardComponent], changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
      <div class="chess" [style.width.px]="width()"><app-chess-board fullscreenMode="none" /></div>
      <div class="analysis" [style.width.px]="width()"><app-analysis-board fen="4k3/8/8/8/8/8/8/4K3 w - - 0 1" /></div>
      <div class="puzzle" [style.width.px]="width()"><app-puzzle-board fen="4k3/8/8/8/8/8/8/4K3 w - - 0 1" [allowFullscreen]="false" /></div>`,
  })
  class SizeHost { readonly width = signal(390); }

  it('Hülle = gezeichnetes Brett, Rest links wie rechts, auch nach Größenänderung um wenige Pixel', async () => {
    await TestBed.configureTestingModule({
      imports: [SizeHost],
      providers: [provideNoopAnimations(), provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
        provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const fixture = TestBed.createComponent(SizeHost);
    fixture.autoDetectChanges();
    const el = fixture.nativeElement as HTMLElement;
    for (const width of [390, 421, 428, 423, 374]) {
      fixture.componentInstance.width.set(width);
      fixture.detectChanges();
      await new Promise(r => setTimeout(r, 150));
      for (const box of ['.chess', '.analysis', '.puzzle']) {
        const what = `${box} ${width}`;
        const room = el.querySelector(box)!.getBoundingClientRect();
        const board = el.querySelector(`${box} cg-board`)!;
        const cg = board.getBoundingClientRect(), wrap = board.closest('.cg-wrap')!.getBoundingClientRect();
        expect(room.width).withContext(what).toBe(width);
        expect(cg.width).withContext(what).toBeGreaterThan(width - 8);
        expect(Math.abs(wrap.width - cg.width)).withContext(`${what} Hülle`).toBeLessThan(0.5);
        expect(Math.abs((cg.left - room.left) - (room.right - cg.right))).withContext(`${what} Rand`).toBeLessThanOrEqual(1);
      }
    }
  });
});
