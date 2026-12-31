import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { Subject, of, throwError } from 'rxjs';
import { RepertoireService } from '../../core/repertoire.service';
import { PositionLinesData, PositionLinesDialogComponent } from './position-lines-dialog.component';
import { LineKeyResolver } from './repertoire-line-link';

describe('PositionLinesDialogComponent', () => {
  const FEN = 'rnbqkbnr/pp1ppppp/8/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2';   // 1.e4 c5 2.Nf3
  const game = (name: string, moves: string) => `[Event "R"]\n[White "${name}"]\n[Black "Kapitel"]\n\n${moves} *\n\n`;
  const PGN: Record<number, string> = {
    7: game('A', '1. e4 c5 2. Nf3 d6') + game('B', '1. e4 c5 2. Nf3 Nc6') + game('C', '1. e4 c5 2. Nf3 g6'),
    9: game('D', '1. e4 c5 2. Nc3 (2. Nf3 e6 3. d4) 2... Nc6'),
  };
  const line = (lineName: string, gameIndex: number, ply = 3) => ({ chapter: 'Kapitel', lineName, gameIndex, ply });
  const rep = (repertoireId: number, lines: ReturnType<typeof line>[], lineCount = lines.length) =>
    ({ repertoireId, repertoireName: 'Rep ' + repertoireId, kind: 'Opening', shared: false, lines, lineCount });

  function make(repertoires: PositionLinesData['repertoires'], api: Partial<Record<'getPgnText' | 'lookupPosition', jasmine.Spy>> = {}) {
    const svc = { getPgnText: jasmine.createSpy().and.callFake((id: number) => of(PGN[id])), lookupPosition: jasmine.createSpy(), ...api };
    const ref = { close: jasmine.createSpy('close') };
    const data: PositionLinesData = { fen: FEN, repertoires, sections: new LineKeyResolver(() => svc as never) };
    TestBed.configureTestingModule({
      imports: [PositionLinesDialogComponent],
      providers: [provideNoopAnimations(), provideRouter([]), provideHttpClient(), provideHttpClientTesting(), provideTranslateService(),
        { provide: RepertoireService, useValue: svc }, { provide: MatDialogRef, useValue: ref }, { provide: MAT_DIALOG_DATA, useValue: data }],
    });
    const fixture = TestBed.createComponent(PositionLinesDialogComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    return { c: fixture.componentInstance, el, svc, ref, data, press: (cls: string) => { el.querySelector<HTMLButtonElement>('.head .' + cls)!.click(); fixture.detectChanges(); } };
  }

  it('geht über Repertoires hinweg durch alle Linien, jede ab der gesuchten Stellung', () => {
    const { c, el, press } = make([rep(7, [line('A', 0), line('B', 1)]), rep(9, [line('D', 0, -1)])]);
    expect(c.total).toBe(3);
    expect(el.querySelector('.name')!.textContent!.trim()).toBe('A');
    expect(c.reading.index()).toBe(2);
    expect(c.reading.position().fen).toContain('rnbqkbnr/pp1ppppp/8/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R b');
    expect(el.querySelector<HTMLButtonElement>('.prev')!.disabled).toBeTrue();
    press('next');
    expect(el.querySelector('.name')!.textContent!.trim()).toBe('B');
    press('next');
    // Stellung nur in einer Variante: dort beginnen, nicht am Linienanfang.
    expect(el.querySelector('.origin')!.textContent).toBe('Rep 9 · Kapitel');
    expect(c.reading.lineId()).not.toBe(0);
    expect(c.reading.position().fen).toContain('rnbqkbnr/pp1ppppp/8/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R b');
    expect(el.querySelector<HTMLButtonElement>('.next')!.disabled).toBeTrue();
  });

  it('holt Linien nach, die die Übersicht nicht mitbringt, ohne die Trefferliste zu ändern', () => {
    const lookupPosition = jasmine.createSpy().and.returnValue(of({ repertoires: [rep(7, [line('B', 1), line('C', 2)], 3)] }));
    const { c, data, press } = make([rep(7, [line('A', 0)], 3)], { lookupPosition });
    press('next'); press('next');
    expect(c.line()!.lineName).toBe('C');
    expect(lookupPosition).toHaveBeenCalledOnceWith(FEN, jasmine.objectContaining({ repertoireId: 7, skip: 1 }));
    expect(data.repertoires[0].lines.length).toBe(1);
  });

  it('Umschalt+↓/↑ wechselt die Linie, Bild↓ nicht', () => {
    const { c, el } = make([rep(7, [line('A', 0), line('B', 1)])]);
    const key = (k: string, shiftKey = false) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, code: k, shiftKey, bubbles: true, cancelable: true }));
    key('PageDown'); expect(c.index()).toBe(0);
    key('ArrowDown', true); expect(c.index()).toBe(1);
    key('ArrowUp', true); expect(c.index()).toBe(0);
  });

  it('eine überholte Antwort öffnet nichts mehr, ein Fehler lässt sich wiederholen', () => {
    const slow = new Subject<string>();
    const getPgnText = jasmine.createSpy().and.callFake((id: number) => id === 7 ? slow : of(PGN[id]));
    const { c, press } = make([rep(7, [line('A', 0)]), rep(9, [line('D', 0, -1)])], { getPgnText });
    press('next');
    slow.next(PGN[7]);
    expect(c.line()!.lineName).toBe('D');
    getPgnText.and.returnValue(throwError(() => ({ status: 500 })));
    c.open(0);
    expect(c.failure()).toEqual({ status: 500 });
    getPgnText.and.returnValue(of(PGN[7]));
    c.open(0);
    expect(c.failure()).toBeNull();
    expect(c.line()!.lineName).toBe('A');
  });

  it('fehlt die Linie inzwischen, steht dort ein Fehler statt eines leeren Bretts', () => {
    const { c, el } = make([rep(7, [line('Gelöscht', 99)])], { getPgnText: jasmine.createSpy().and.returnValue(of('')) });
    expect(c.failure()).toBeTrue();
    expect(el.querySelector('app-load-error')).not.toBeNull();
    expect(el.querySelector<HTMLButtonElement>('.train')!.disabled).toBeTrue();
  });

  it('„Trainieren“ schließt mit der offenen Linie', () => {
    const { ref, press } = make([rep(7, [line('A', 0), line('B', 1)])]);
    press('next'); press('train');
    expect(ref.close).toHaveBeenCalledOnceWith(jasmine.objectContaining({ target: 'train', line: jasmine.objectContaining({ lineName: 'B' }) }));
  });
});
