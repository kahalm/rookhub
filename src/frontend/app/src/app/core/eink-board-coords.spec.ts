import { Type } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { AnalysisBoardComponent } from '../features/analysis/analysis-board.component';
import { PositionSetupComponent } from '../features/analysis/position-setup.component';
import { PuzzleBoardComponent } from '../features/puzzles/puzzle-board.component';
import { ChessBoardComponent } from '../shared/pgn-viewer/chess-board.component';
import { setEinkActive } from './eink';
import { applyUiScale, resetUiScaleForTests } from './ui-scale';

/**
 * d16-rk-eink-koordinaten-brett-306px: im E-Ink-Modus stehen Koordinaten erst ab 340 px gezeichneter Brettbreite, sonst
 * ab 200 px (DESIGN 3.6, 5.12) — an jedem chessground-Brett gleich.
 */
describe('E-Ink: Brett-Koordinaten erst ab 340 px', () => {
  let fixture: ComponentFixture<unknown> | undefined;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    });
  });
  afterEach(() => {
    setEinkActive(false);
    resetUiScaleForTests();
    fixture?.nativeElement.remove();
    fixture = undefined;
  });

  async function mount(cmp: Type<unknown>): Promise<HTMLElement> {
    fixture = TestBed.createComponent(cmp);
    const host = fixture.nativeElement as HTMLElement;
    host.style.cssText = 'display:block;width:400px';
    document.body.appendChild(host);
    if (cmp === PuzzleBoardComponent) fixture.componentRef.setInput('fen', '4k3/8/8/8/8/8/8/4K3 w - - 0 1');
    fixture.detectChanges();
    await new Promise(r => setTimeout(r, 80));
    return host;
  }

  interface Reading { drawn: number; normal: boolean; eink: boolean }

  /** Brett auf `room` px Platz stellen und warten, bis es nachgezogen hat (ResizeObserver + Bild, unter Last auch länger). */
  async function expectAt(host: HTMLElement, room: number, want: Reading): Promise<void> {
    host.style.width = `${room}px`;
    const until = performance.now() + 2000;
    let got: Reading;
    do {
      await new Promise(r => setTimeout(r, 50));
      got = read(host);
    } while (performance.now() < until && JSON.stringify(got) !== JSON.stringify(want));
    expect(got).withContext(`${room} px`).toEqual(want);
  }

  /** Gezeichnete Breite und ob Koordinaten zu sehen sind, ohne und mit Modus. */
  function read(host: HTMLElement): Reading {
    const shown = () => {
      const bars = Array.from(host.querySelectorAll('.cg-wrap coords'));
      return bars.length === 2 && bars.every(c => getComputedStyle(c).display !== 'none');
    };
    setEinkActive(false);
    const normal = shown();
    setEinkActive(true);
    const eink = shown();
    setEinkActive(false);
    const wrap = host.querySelector('.cg-wrap')!;
    const drawn = wrap.querySelector('cg-board')!.getBoundingClientRect().width / wrap.getBoundingClientRect().width * parseFloat(getComputedStyle(wrap).width);
    return { drawn: Math.round(drawn), normal, eink };
  }

  for (const cmp of [PuzzleBoardComponent, AnalysisBoardComponent, ChessBoardComponent, PositionSetupComponent] as Type<unknown>[]) {
    it(`${cmp.name}: 306 und 339 px ohne, 340 px mit; außerhalb des Modus bleiben sie`, async () => {
      // UI-Größe 200 %: chessground zeichnet in 4-px-Schritten, 340 px gibt es also wirklich.
      applyUiScale(200);
      const host = await mount(cmp);
      for (const [room, drawn, eink] of [[306, 304, false], [339, 336, false], [340, 340, true], [306, 304, false]] as const) {
        await expectAt(host, room, { drawn, normal: true, eink });
      }
    });

    it(`${cmp.name}: bei 100 % zählt die gezeichnete Breite (340 px Platz zeichnen 336 px)`, async () => {
      const host = await mount(cmp);
      for (const [room, drawn, eink] of [[306, 304, false], [343, 336, false], [344, 344, true]] as const) {
        await expectAt(host, room, { drawn, normal: true, eink });
      }
    });
  }
});
