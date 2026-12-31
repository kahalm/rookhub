import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { PlanPinTrayComponent } from './plan-pin-tray.component';
import { PlanPins } from './plan-pins.store';
import { PlanSpotCardComponent } from './plan-spot-card.component';
import { inFrame } from '../../../testing/phone-frame';
import { useRealTranslations } from '../../../testing/real-translations';
import { diffSquares } from './plans.util';
import { testChapter } from './plans.util.spec';

describe('Pläne: angepinnte Bretter', () => {
  const spot = (line: number, ply: number) => ({ line, ply, lines: 1 });

  it('höchstens drei, je Linie eines; dieselbe Stelle noch einmal löst sie', () => {
    const pins = new PlanPins();
    pins.toggle(spot(0, 7));
    pins.toggle(spot(1, 7));
    pins.toggle(spot(0, 5));           // dieselbe Linie: das Brett springt auf die neue Stelle
    expect(pins.pins()).toEqual([{ line: 0, ply: 5 }, { line: 1, ply: 7 }]);
    expect(pins.isPinned(spot(0, 7))).toBeTrue();
    expect(pins.isAt(spot(0, 7))).toBeFalse();
    pins.toggle(spot(2, 7));
    expect(pins.full).toBeTrue();
    pins.toggle(spot(3, 1));           // voll: nichts kommt dazu
    expect(pins.pins().length).toBe(3);
    pins.toggle(spot(1, 7));
    expect(pins.pins().map(p => p.line)).toEqual([0, 2]);
    pins.remove(0);
    pins.clear();
    expect(pins.pins()).toEqual([]);
  });

  it('blättert in den Grenzen der Linie', () => {
    const pins = new PlanPins();
    const c = testChapter();
    pins.toggle(spot(0, 7));
    pins.step(c, 0, 1);
    expect(pins.pins()[0].ply).toBe(7);
    pins.step(c, 0, -3);
    expect(pins.pins()[0].ply).toBe(4);
    pins.step(c, 0, -9);
    expect(pins.pins()[0].ply).toBe(0);
  });

  it('findet die Felder, die in zwei Stellungen anders besetzt sind', () => {
    const c = testChapter();
    expect(diffSquares(c.lines[0].moves[7].fen, c.lines[0].moves[7].fen)).toEqual([]);
    // Linie 0: 3.Sc3 … 4.Lg5 Le7 — Linie 1: 3.Sf3 … 4.g3 Lb4+
    expect(diffSquares(c.lines[0].moves[7].fen, c.lines[1].moves[7].fen))
      .toEqual(['b1', 'c1', 'g1', 'g2', 'c3', 'f3', 'g3', 'b4', 'g5', 'e7']);
  });

  it('Leiste: Bretter nebeneinander, ab dem zweiten die abweichenden Felder eingekreist', () => {
    TestBed.configureTestingModule({ providers: [provideTranslateService(), PlanPins] });
    const pins = TestBed.inject(PlanPins);
    const fixture = TestBed.createComponent(PlanPinTrayComponent);
    fixture.componentRef.setInput('chapter', testChapter());
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.tray')).toBeNull();

    pins.toggle(spot(0, 7));
    pins.toggle(spot(2, 7));
    fixture.detectChanges();
    expect(el.querySelectorAll('.pin').length).toBe(2);
    const boards = fixture.componentInstance.boards();
    expect(boards[0].marks).toEqual([]);
    expect(boards[1].marks.map(m => m.from)).toEqual(['c1', 'g1', 'f3', 'g5']);
    expect(boards[1].name).toBe('');   // PGN-Platzhalter „?“ wird nicht gezeigt
    expect(boards[0].parts.map(p => p.san)).toEqual(['Nc3', 'Nf6', 'Bg5', 'Be7']);

    el.querySelectorAll<HTMLButtonElement>('.nav button')[0].click();
    fixture.detectChanges();
    expect(pins.pins()[0].ply).toBe(6);
    el.querySelector<HTMLButtonElement>('.pin-head button')!.click();
    fixture.detectChanges();
    expect(el.querySelectorAll('.pin').length).toBe(1);
  });

  it('Linie ohne Namen heißt wie in der Linienliste, im Kasten und auf der Belegkarte', async () => {
    TestBed.configureTestingModule({ providers: [provideTranslateService(), PlanPins] });
    await useRealTranslations('de');
    TestBed.inject(PlanPins).toggle(spot(2, 7));
    const tray = TestBed.createComponent(PlanPinTrayComponent);
    tray.componentRef.setInput('chapter', testChapter());
    tray.detectChanges();
    expect(tray.nativeElement.querySelector('.name').textContent.trim()).toBe('Linie 3');
    const card = TestBed.createComponent(PlanSpotCardComponent);
    const chapter = testChapter();
    chapter.lines[1].name = '';
    card.componentRef.setInput('chapter', chapter);
    for (const line of [1, 2]) {
      card.componentRef.setInput('spot', spot(line, 7));
      card.detectChanges();
      expect(card.nativeElement.querySelector('.name').textContent.trim()).toBe(`Linie ${line + 1}`);
    }
    // Ältere Serverantwort ohne `number` (während des Ausrollens, Offline-Kopie): die Stelle im Kapitel zählt, nie „Linie {{n}}“.
    const old = testChapter();
    old.lines[1].name = '';
    delete (old.lines[1] as { number?: number }).number;
    card.componentRef.setInput('chapter', old);
    card.componentRef.setInput('spot', spot(1, 7));
    card.detectChanges();
    expect(card.nativeElement.querySelector('.name').textContent.trim()).toBe('Linie 2');
  });

  it('Handy: das erste Brett lässt links Platz für den E-Ink-Rahmen, der außerhalb des Bretts liegt', () => {
    TestBed.configureTestingModule({ providers: [provideTranslateService(), PlanPins] });
    [0, 1, 2].forEach(line => TestBed.inject(PlanPins).toggle(spot(line, 7)));
    const fixture = TestBed.createComponent(PlanPinTrayComponent);
    fixture.componentRef.setInput('chapter', testChapter());
    fixture.detectChanges();
    inFrame(fixture.nativeElement, 390, root => {
      const [boards, board, head] = ['.boards', '.board', '.head'].map(s => root.querySelector(s)!.getBoundingClientRect());
      expect(board.left - boards.left).toBeGreaterThanOrEqual(2);
      expect(board.left).withContext('bündig mit der Überschrift').toBeCloseTo(head.left, 0);
      expect(root.ownerDocument.documentElement.scrollWidth).toBeLessThanOrEqual(390);
    });
  });

  it('Belegkarte: Knopf pinnt an, ist bei drei Brettern gesperrt und fehlt ohne die Seite', () => {
    TestBed.configureTestingModule({ providers: [provideTranslateService(), PlanPins] });
    const pins = TestBed.inject(PlanPins);
    const fixture = TestBed.createComponent(PlanSpotCardComponent);
    fixture.componentRef.setInput('chapter', testChapter());
    fixture.componentRef.setInput('spot', spot(0, 7));
    fixture.detectChanges();
    const button = fixture.nativeElement.querySelector('button.pin') as HTMLButtonElement;
    button.click();
    fixture.detectChanges();
    expect(pins.pins()).toEqual([{ line: 0, ply: 7 }]);
    expect(button.getAttribute('aria-pressed')).toBe('true');

    pins.clear();
    [1, 2, 3].forEach(line => pins.toggle(spot(line, 1)));
    fixture.detectChanges();
    expect(button.disabled).toBeTrue();

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [provideTranslateService()] });
    const plain = TestBed.createComponent(PlanSpotCardComponent);
    plain.componentRef.setInput('chapter', testChapter());
    plain.componentRef.setInput('spot', spot(0, 7));
    plain.detectChanges();
    expect(plain.nativeElement.querySelector('button.pin')).toBeNull();
  });
});
