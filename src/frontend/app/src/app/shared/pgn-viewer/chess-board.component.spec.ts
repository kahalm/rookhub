import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { Injector, runInInjectionContext, signal } from '@angular/core';
import { PreferencesService } from '../../core/preferences.service';
import { By } from '@angular/platform-browser';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { ChessBoardComponent, UserBoardMove } from './chess-board.component';
import { applyUserMove, isPromotionMove } from './board-moves.util';
import { PromotionPickerComponent } from '../promotion-picker/promotion-picker.component';
import {
  BoardFullscreenButtonComponent,
} from '../fullscreen/board-fullscreen-button.component';
import { setEinkActive } from '../../core/eink';

/** Brett ohne TestBed — `inject()` (Nutzer-Einstellung, optional) braucht einen Injektionskontext. */
function newChessBoard(): ChessBoardComponent {
  return runInInjectionContext(Injector.create({ providers: [] }), () => new ChessBoardComponent());
}

/**
 * Testet die Aufräum-Garantie der Breite-0-Retry-Schleife (requestAnimationFrame):
 * Wird die Komponente während der Retries zerstört, darf kein weiterer initBoard-Lauf
 * Chessground/ResizeObserver auf dem abgekoppelten Element aufbauen.
 */
describe('ChessBoardComponent RAF cleanup', () => {
  let rafCb: FrameRequestCallback | null;
  let rafSpy: jasmine.Spy;
  let cancelSpy: jasmine.Spy;

  beforeEach(() => {
    rafCb = null;
    rafSpy = spyOn(window, 'requestAnimationFrame').and.callFake((cb: FrameRequestCallback) => { rafCb = cb; return 42; });
    cancelSpy = spyOn(window, 'cancelAnimationFrame');
  });

  function make(): any {
    const c = newChessBoard();
    // parentElement mit Breite 0 → erzwingt den Retry-Pfad (requestAnimationFrame).
    c.boardEl = { nativeElement: { parentElement: { clientWidth: 0 }, clientWidth: 0, style: {} } } as any;
    return c;
  }

  it('cancels the pending RAF on destroy and the late callback is a no-op', () => {
    const c = make();
    c.ngAfterViewInit();                 // hostWidth 0 → schedules a retry
    expect(rafSpy).toHaveBeenCalledTimes(1);

    c.ngOnDestroy();                     // destroyed → cancel the pending frame
    expect(cancelSpy).toHaveBeenCalledWith(42);

    // Die noch zugestellte RAF-Callback darf nichts mehr aufbauen.
    rafCb!(0);
    expect(rafSpy).toHaveBeenCalledTimes(1);   // kein erneutes Scheduling
    expect((c as any).ground).toBeUndefined();
    expect((c as any).resizeObserver).toBeUndefined();
  });
});

/**
 * Testet, dass das reine Anzeige-Brett interaktiv (nicht viewOnly) initialisiert wird,
 * damit Chessground die Rechtsklick-Zeichen-Listener bindet — aber jegliche
 * Figuren-Interaktion (Ziehen/Zug) ausgeschaltet bleibt.
 */
describe('ChessBoardComponent right-click drawing', () => {
  it('boots interactive with drawing enabled but no piece movement', () => {
    const host = document.createElement('div');
    host.style.width = '320px';
    document.body.appendChild(host);
    const inner = document.createElement('div');
    host.appendChild(inner);

    const c: any = newChessBoard();
    c.boardEl = { nativeElement: inner };
    c.ngAfterViewInit();

    const state = c.ground.state;
    expect(state.viewOnly).toBe(false);        // sonst würden die Listener nicht gebunden
    expect(state.drawable.enabled).toBe(true); // Pfeile/Kreise per Rechtsklick
    expect(state.movable.color).toBeUndefined();
    expect(state.draggable.enabled).toBe(false);

    c.ngOnDestroy();
    document.body.removeChild(host);
  });
});

describe('ChessBoardComponent E-Ink-Modus', () => {
  // docs/DESIGN.md 3.6: Zustände springen — keine Zuganimation, solange der Modus an ist.
  for (const on of [true, false]) {
    it(`Zuganimation ${on ? 'aus' : 'an'} (E-Ink ${on ? 'an' : 'aus'})`, () => {
      setEinkActive(on);
      const host = document.createElement('div');
      host.style.width = '320px';
      document.body.appendChild(host);
      const inner = document.createElement('div');
      host.appendChild(inner);
      try {
        const c: any = newChessBoard();
        c.boardEl = { nativeElement: inner };
        c.ngAfterViewInit();
        expect(c.ground.state.animation.enabled).toBe(!on);
        c.ngOnDestroy();
      } finally {
        setEinkActive(false);
        host.remove();
      }
    });
  }
});

describe('ChessBoardComponent E-Ink-Nachbild-Löscher', () => {
  it('blitzt bei einer anderen Stellung und beim Drehen, nicht bei einem Zug', fakeAsync(() => {
    setEinkActive(true);
    const host = document.createElement('div');
    host.style.width = '320px';
    document.body.appendChild(host);
    const inner = document.createElement('div');
    host.appendChild(inner);
    const veils = () => document.querySelectorAll('.eink-flash').length;
    try {
      const c: any = newChessBoard();
      c.boardEl = { nativeElement: inner };
      const start = c.fen;
      c.ngAfterViewInit();
      const change = (prev: unknown, cur: unknown) => ({ previousValue: prev, currentValue: cur, firstChange: false, isFirstChange: () => false });
      c.fen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
      c.ngOnChanges({ fen: change(start, c.fen) });
      expect(veils()).toBe(0);
      const prev = c.fen;
      c.fen = '8/8/4k3/8/8/4K3/4P3/8 w - - 0 1';
      c.ngOnChanges({ fen: change(prev, c.fen) });
      expect(veils()).toBe(1);
      tick(1000);
      c.flipped = true;
      c.ngOnChanges({ flipped: change(false, true) });
      expect(veils()).toBe(1);
      tick(1000);
      expect(veils()).toBe(0);
      c.ngOnDestroy();
    } finally {
      setEinkActive(false);
      host.remove();
    }
  }));
});

describe('ChessBoardComponent Pfeile des Aufrufers (bester Zug)', () => {
  it('legt die Pfeile als autoShapes an, beim Ändern neu, und lässt selbst gezogene Pfeile in Ruhe', () => {
    const host = document.createElement('div');
    host.style.width = '320px';
    document.body.appendChild(host);
    const inner = document.createElement('div');
    host.appendChild(inner);

    const c: any = newChessBoard();
    c.boardEl = { nativeElement: inner };
    c.arrows = [{ from: 'e2', to: 'e4' }];
    c.ngAfterViewInit();
    expect(c.ground.state.drawable.autoShapes).toEqual([{ orig: 'e2', dest: 'e4', brush: 'green' }]);

    c.ground.state.drawable.shapes = [{ orig: 'a1', dest: 'a8', brush: 'red' }];   // per Rechtsklick gezogen
    c.arrows = [];
    c.ngOnChanges({ arrows: {} as never });
    expect(c.ground.state.drawable.autoShapes).toEqual([]);
    expect(c.ground.state.drawable.shapes.length).toBe(1);

    c.ngOnDestroy();
    document.body.removeChild(host);
  });
});

describe('ChessBoardComponent Pfeiltext, Kreis und Feldwahl', () => {
  it('schreibt den Text an den Pfeil, zeichnet bei gleichem Feld einen Kreis und meldet ein angetipptes Feld', () => {
    const host = document.createElement('div');
    host.style.width = '320px';
    document.body.appendChild(host);
    const inner = document.createElement('div');
    host.appendChild(inner);

    const c: any = newChessBoard();
    c.boardEl = { nativeElement: inner };
    c.arrows = [{ from: 'f8', to: 'e7', brush: 'blue', lineWidth: 9, label: '6' }, { from: 'f8', to: 'f8', brush: 'blue' }];
    const picked: string[] = [];
    c.squareSelect.subscribe((key: string) => picked.push(key));
    c.ngAfterViewInit();
    expect(c.ground.state.drawable.autoShapes).toEqual([
      { orig: 'f8', dest: 'e7', brush: 'blue', modifiers: { lineWidth: 9 }, label: { text: '6' } },
      { orig: 'f8', brush: 'blue' },
    ]);

    c.ground.state.events.select('f8');   // chessground ruft das bei jedem Klick auf ein Feld (zeitversetzt)
    expect(picked).toEqual(['f8']);

    c.ngOnDestroy();
    document.body.removeChild(host);
  });
});

describe('ChessBoardComponent Symbol am Feld (Zug-Klasse)', () => {
  it('zeichnet das Symbol als customSvg neben den Pfeilen und nimmt es beim Leeren wieder weg', () => {
    const host = document.createElement('div');
    host.style.width = '320px';
    document.body.appendChild(host);
    const inner = document.createElement('div');
    host.appendChild(inner);

    const c: any = newChessBoard();
    c.boardEl = { nativeElement: inner };
    c.arrows = [{ from: 'e2', to: 'e4' }];
    c.badge = { square: 'e4', svg: '<circle r="10"/>' };
    c.ngAfterViewInit();
    expect(c.ground.state.drawable.autoShapes).toEqual([
      { orig: 'e2', dest: 'e4', brush: 'green' },
      { orig: 'e4', customSvg: { html: '<circle r="10"/>' } },
    ]);

    c.badge = null;
    c.ngOnChanges({ badge: {} as never });
    expect(c.ground.state.drawable.autoShapes).toEqual([{ orig: 'e2', dest: 'e4', brush: 'green' }]);

    c.ngOnDestroy();
    document.body.removeChild(host);
  });
});

describe('ChessBoardComponent Symbol erst nach der Fahrt der Figur', () => {
  it('neue Stellung: altes Symbol sofort weg, neues erst, wenn die Figur angekommen ist', fakeAsync(() => {
    const host = document.createElement('div');
    host.style.width = '320px';
    document.body.appendChild(host);
    const inner = document.createElement('div');
    host.appendChild(inner);
    const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
    const AFTER_E5 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';

    const c: any = newChessBoard();
    c.boardEl = { nativeElement: inner };
    c.fen = AFTER_E4;
    c.badge = { square: 'e4', svg: '<circle r="1"/>' };
    c.ngAfterViewInit();
    expect(c.ground.state.drawable.autoShapes.length).toBe(1);        // erster Aufbau: sofort

    c.fen = AFTER_E5;                                                   // → : die Figur fährt …
    c.ngOnChanges({ fen: { firstChange: false } as never });
    expect(c.ground.state.drawable.autoShapes).toEqual([]);            // … das alte Symbol ist sofort weg
    c.badge = { square: 'e5', svg: '<circle r="2"/>' };                 // der Rückblick meldet das neue
    c.ngOnChanges({ badge: {} as never });
    expect(c.ground.state.drawable.autoShapes).toEqual([]);            // … und es wartet
    tick(ChessBoardComponent.AnimationMs + ChessBoardComponent.BadgeSettleMs);
    expect(c.ground.state.drawable.autoShapes).toEqual([{ orig: 'e5', customSvg: { html: '<circle r="2"/>' } }]);

    c.fen = START;                                                      // an den Anfang: kein Symbol mehr
    c.ngOnChanges({ fen: { firstChange: false } as never });
    c.badge = null;
    c.ngOnChanges({ badge: {} as never });
    tick(500);
    expect(c.ground.state.drawable.autoShapes).toEqual([]);

    c.ngOnDestroy();
    document.body.removeChild(host);
  }));
});

describe('ChessBoardComponent Vollbild', () => {
  it('schickt die äußere Hülle ins Vollbild und hängt den Knopf ans Brett', async () => {
    await TestBed.configureTestingModule({
      imports: [ChessBoardComponent],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const fixture = TestBed.createComponent(ChessBoardComponent);
    fixture.detectChanges();

    const target: HTMLElement =
      fixture.debugElement.query(By.directive(BoardFullscreenButtonComponent)).componentInstance.target();
    // Die Größe des Vollbild-Elements erzwingt der Browser — daher Hülle ins Vollbild, Brett darin
    // als zentriertes Quadrat der kleineren Bildschirmseite.
    expect(target.classList).toContain('cb-fs-host');
    expect(fixture.nativeElement.querySelector('.cb-fs-host .board-fs-btn')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('.cb-wrap .board-fs-btn')).toBeNull();
  });
});

/**
 * Zugfolge wie in der Punktepartie: Der Aufrufer setzt den gemeldeten Zug NICHT selbst um,
 * sondern sperrt das Brett (playable=false) und bindet nach der Serverantwort die naechste
 * Stellung zurueck. Danach muss das Brett wieder bespielbar sein — mit den Zielfeldern der
 * NEUEN Stellung, nicht denen der alten.
 */
describe('ChessBoardComponent Zugfolge (Punktepartie)', () => {
  const FEN8 = 'rn1qkbnr/ppp2ppp/3p4/4P3/4P3/5b2/PPP2PPP/RNBQKB1R w KQkq - 0 5';
  const FEN10 = 'rn1qkbnr/ppp2ppp/8/4p3/4P3/5Q2/PPP2PPP/RNB1KB1R w KQkq - 0 6';

  function make(fen: string) {
    const host = document.createElement('div');
    host.style.width = '400px';
    document.body.appendChild(host);
    const el = document.createElement('div');
    host.appendChild(el);
    const c = newChessBoard();
    (c as any).boardEl = { nativeElement: el };
    c.fen = fen;
    c.playable = true;
    c.ngAfterViewInit();
    return { c, host };
  }

  it('bindet die naechste Stellung zurueck und ist wieder bespielbar', () => {
    const { c, host } = make(FEN8);
    const ground = (c as any).ground;
    expect(ground).withContext('Chessground initialisiert').toBeDefined();

    let emitted: any = null;
    c.userMove.subscribe((m: any) => (emitted = m));
    (c as any).onBoardMove('d1', 'f3');
    expect(emitted.san).toBe('Qxf3');

    // Das macht Chessground bei einem echten Nutzerzug SELBST (`baseUserMove`): es dreht seinen
    // eigenen `turnColor` um. Genau dieser Zustand wird von einer neu gesetzten FEN nicht
    // zurueckgestellt — deshalb hier nachstellen, sonst prueft der Test die halbe Wahrheit.
    ground.state.turnColor = 'black';
    ground.state.movable.dests = undefined;

    // Elternteil: busy -> gesperrt, FEN noch die alte
    c.playable = false;
    c.ngOnChanges({ playable: {} as any });

    // Serverantwort: naechste Stellung, wieder frei
    c.fen = FEN10;
    c.playable = true;
    c.ngOnChanges({ fen: {} as any, playable: {} as any });

    const st = (c as any).ground.state;
    expect(st.pieces.get('f3')?.role).withContext('weisse Dame steht auf f3').toBe('queen');
    expect(st.pieces.get('d6')).withContext('d6 ist leer').toBeUndefined();
    expect(st.movable.color).withContext('Weiss ist am Zug').toBe('white');
    const dests = st.movable.dests as Map<string, string[]> | undefined;
    expect(dests).withContext('Zielfelder vorhanden').toBeTruthy();
    expect(Array.from(dests!.get('f1') ?? [])).withContext('Lf1 kann nach c4').toContain('c4');
    // Der eigentliche Fund: ohne `turnColor` bleibt er auf Schwarz stehen, `isMovable` weist dann
    // JEDEN weiteren Zug ab — das Brett zeigt noch die Zielfelder, fuehrt den Zug aber nicht aus.
    expect(st.turnColor).withContext('Seite am Zug passt zur FEN').toBe('white');

    c.ngOnDestroy();
    host.remove();
  });
});

/**
 * Umwandlung auf dem geteilten Brett (Codereview F8-016): vorher wurde jeder Umwandlungszug ohne Rückfrage
 * zur Dame — eine Unterverwandlung (Punktepartie, Formular-Korrektur, Rekonstruieren) war nicht eingebbar.
 */
describe('ChessBoardComponent Umwandlung mit Auswahl', () => {
  const PROMO = '8/P6k/8/8/8/8/7K/8 w - - 0 1';

  function make(fen: string) {
    const host = document.createElement('div');
    host.style.width = '400px';
    document.body.appendChild(host);
    const el = document.createElement('div');
    host.appendChild(el);
    const c = newChessBoard();
    (c as any).boardEl = { nativeElement: el };
    c.fen = fen;
    c.playable = true;
    c.ngAfterViewInit();
    const moves: UserBoardMove[] = [];
    c.userMove.subscribe(m => moves.push(m));
    return { c, host, moves };
  }

  it('erkennt Umwandlungszüge und wandelt in die gewählte Figur um', () => {
    expect(isPromotionMove(PROMO, 'a7', 'a8')).toBeTrue();
    expect(isPromotionMove(PROMO, 'h2', 'g2')).toBeFalse();
    expect(isPromotionMove('kein fen', 'a7', 'a8')).toBeFalse();
    expect(applyUserMove(PROMO, 'a7', 'a8', 'n')!.san).toBe('a8=N');
    expect(applyUserMove(PROMO, 'a7', 'a8')!.san).toBe('a8=Q');
  });

  it('fragt die Figur ab und meldet erst nach der Wahl — auch eine Unterverwandlung', () => {
    const { c, host, moves } = make(PROMO);
    (c as any).onBoardMove('a7', 'a8');
    expect(moves.length).withContext('noch kein Zug gemeldet').toBe(0);
    expect(c.pendingPromotion()).toEqual({ orig: 'a7', dest: 'a8', color: 'w' });

    c.selectPromotion('n');
    expect(c.pendingPromotion()).toBeNull();
    expect(moves.length).toBe(1);
    expect(moves[0].san).toBe('a8=N');
    expect(moves[0].promotion).toBe('n');
    expect(moves[0].fen.startsWith('N7/')).toBeTrue();

    c.ngOnDestroy();
    host.remove();
  });

  it('Abbruch: kein Zug, der Bauer steht wieder auf a7, Weiß bleibt am Zug', () => {
    const { c, host, moves } = make(PROMO);
    const ground = (c as any).ground;
    ground.move('a7', 'a8');                       // so hat Chessground den Bauern optisch schon gezogen
    ground.state.turnColor = 'black';
    (c as any).onBoardMove('a7', 'a8');
    c.cancelPromotion();

    expect(moves.length).toBe(0);
    expect(c.pendingPromotion()).toBeNull();
    expect(ground.state.pieces.get('a7')?.role).toBe('pawn');
    expect(ground.state.pieces.get('a8')).toBeUndefined();
    expect(ground.state.turnColor).toBe('white');
    expect(ground.state.movable.color).toBe('white');

    c.ngOnDestroy();
    host.remove();
  });

  it('autoQueen: sofort eine Dame, ohne Auswahl; gewöhnliche Züge ohne promotion-Feld', () => {
    const { c, host, moves } = make(PROMO);
    c.autoQueen = true;
    (c as any).onBoardMove('a7', 'a8');
    expect(c.pendingPromotion()).toBeNull();
    expect(moves[0].san).toBe('a8=Q');
    expect(moves[0].promotion).toBe('q');

    (c as any).onBoardMove('h2', 'g2');
    expect(moves[1].san).toBe('Kg2');
    expect('promotion' in moves[1]).toBeFalse();

    c.ngOnDestroy();
    host.remove();
  });

  it('eine neue Stellung schließt eine offene Auswahl', () => {
    const { c, host } = make(PROMO);
    (c as any).onBoardMove('a7', 'a8');
    c.fen = '8/P6k/8/8/8/8/6K1/8 w - - 0 1';
    c.ngOnChanges({ fen: { firstChange: false } as never });
    expect(c.pendingPromotion()).toBeNull();

    c.ngOnDestroy();
    host.remove();
  });

  // 0.654.0: „nur ziehen" — auf der Partieseite am Handy ist ein Tipp aufs Brett zum Blättern da.
  it('clickToMove=false: ziehen ja, antippen-und-Zielfeld nein; ändern wirkt sofort', async () => {
    await TestBed.configureTestingModule({
      imports: [ChessBoardComponent],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const fixture = TestBed.createComponent(ChessBoardComponent);
    fixture.componentRef.setInput('playable', true);
    fixture.componentRef.setInput('clickToMove', false);
    fixture.detectChanges();
    const cfg = () => (fixture.componentInstance as any).interactionConfig();
    expect(cfg().draggable.enabled).toBeTrue();
    expect(cfg().selectable.enabled).toBeFalse();
    const set = spyOn((fixture.componentInstance as any).ground, 'set').and.callThrough();
    fixture.componentRef.setInput('clickToMove', true);
    fixture.detectChanges();
    expect(set).toHaveBeenCalled();
    expect(cfg().selectable.enabled).toBeTrue();
  });

  it('zeigt den geteilten Umwandlungs-Wähler über dem Brett', async () => {
    await TestBed.configureTestingModule({
      imports: [ChessBoardComponent],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const fixture = TestBed.createComponent(ChessBoardComponent);
    fixture.componentRef.setInput('fen', PROMO);
    fixture.componentRef.setInput('playable', true);
    fixture.detectChanges();
    expect(fixture.debugElement.query(By.directive(PromotionPickerComponent))).toBeNull();

    (fixture.componentInstance as any).onBoardMove('a7', 'a8');
    fixture.detectChanges();
    const picker = fixture.debugElement.query(By.directive(PromotionPickerComponent));
    expect(picker).withContext('Wähler sichtbar').not.toBeNull();
    expect(picker.nativeElement.closest('app-board-overlay')!.parentElement!.classList).toContain('cb-wrap');   // deckt genau das Brett ab
    expect((picker.componentInstance as PromotionPickerComponent).dest).toBe('a8');
    expect((picker.componentInstance as PromotionPickerComponent).color).toBe('w');
  });
});

// a1-rk-svg-nan-pfeile: Pfeile auf ein verborgenes Brett (Breite 0) ergaben NaN-Koordinaten in chessgrounds <line>.
describe('ChessBoardComponent Pfeile auf ungemessenem Brett (a1-rk-svg-nan-pfeile)', () => {
  it('hält Pfeile zurück, solange das Brett keine Breite hat, und setzt sie danach ohne NaN', async () => {
    await TestBed.configureTestingModule({
      imports: [ChessBoardComponent],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const fixture = TestBed.createComponent(ChessBoardComponent);
    const host = fixture.nativeElement as HTMLElement;
    const wrap = document.createElement('div');
    wrap.style.display = 'none';
    wrap.style.width = '320px';
    wrap.appendChild(host);
    document.body.appendChild(wrap);
    try {
      fixture.componentRef.setInput('arrows', [{ from: 'e2', to: 'e4' }]);
      fixture.detectChanges();
      // Breite-0-Wiederholungen (höchstens zehn Frames) abwarten — danach baut das Brett mit Ersatzgröße auf.
      for (let i = 0; i < 12; i++) await new Promise(r => requestAnimationFrame(() => r(null)));
      const lines = () => Array.from(host.querySelectorAll('svg line'));
      expect(lines().length).withContext('verborgen: kein Pfeil').toBe(0);

      wrap.style.display = 'block';
      await new Promise(r => setTimeout(r, 120));
      expect(lines().length).withContext('sichtbar: Pfeil nachgeholt').toBeGreaterThan(0);
      for (const l of lines()) {
        for (const a of ['x1', 'y1', 'x2', 'y2']) expect(l.getAttribute(a) ?? '').not.toContain('NaN');
      }
    } finally {
      fixture.destroy();
      wrap.remove();
    }
  });
});


describe('ChessBoardComponent Vollbild-Knopf des Aufrufers (1.036.0)', () => {
  it('custom meldet fullscreenRequest statt selbst ins Vollbild zu gehen; none zeigt keinen Knopf', async () => {
    await TestBed.configureTestingModule({
      imports: [ChessBoardComponent], providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const fixture = TestBed.createComponent(ChessBoardComponent);
    const host = fixture.nativeElement as HTMLElement;
    host.style.width = '240px';
    document.body.appendChild(host);
    fixture.componentRef.setInput('fullscreenMode', 'custom');
    fixture.detectChanges();
    let requests = 0;
    fixture.componentInstance.fullscreenRequest.subscribe(() => requests++);
    const fsHost = host.querySelector('.cb-fs-host') as HTMLElement;
    const native = spyOn(fsHost, 'requestFullscreen').and.returnValue(Promise.resolve());
    (host.querySelector('.board-fs-btn') as HTMLButtonElement).click();
    expect(requests).toBe(1);
    expect(native).not.toHaveBeenCalled();
    fixture.componentRef.setInput('fullscreenMode', 'none');
    fixture.detectChanges();
    expect(host.querySelector('app-board-fullscreen-button')).toBeNull();
    fixture.destroy();
    host.remove();
  });
});

/** Brett-Einstellung an jedem Brett (1.090.0): ohne feste Optik folgt das Brett der Nutzer-Einstellung — sofort — und die
 *  Knopfzeile bietet „Brett & Figuren“ an; mit fester Optik (KidHub) weder Wechsel noch Knopf. */
describe('ChessBoardComponent Brett-Einstellung', () => {
  const look = signal({ boardTheme: 'blue', pieceSet: 'merida' });

  async function render(inputs: Record<string, unknown> = {}) {
    look.set({ boardTheme: 'blue', pieceSet: 'merida' });
    await TestBed.configureTestingModule({
      imports: [ChessBoardComponent],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: PreferencesService, useValue: { boardLook: look } }],
    }).compileComponents();
    const fixture = TestBed.createComponent(ChessBoardComponent);
    for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    return fixture;
  }

  it('ohne feste Optik: Klassen aus der Einstellung, Änderung wirkt sofort, Knopf „Brett & Figuren“ da', async () => {
    const fixture = await render();
    const board = () => fixture.nativeElement.querySelector('.cg-square') as HTMLElement;
    expect(board().classList).toContain('board-theme-blue');
    expect(board().classList).toContain('piece-set-merida');
    expect(fixture.nativeElement.querySelector('[data-testid="board-look-btn"]')).not.toBeNull();

    look.set({ boardTheme: 'green', pieceSet: 'celtic' });
    await fixture.whenStable();
    expect(board().classList).toContain('board-theme-green');
    expect(board().classList).toContain('piece-set-celtic');
  });

  it('feste Optik (boardTheme gesetzt): kein Knopf, Einstellung wirkt nicht aufs Design', async () => {
    const fixture = await render({ boardTheme: 'blue' });
    expect(fixture.nativeElement.querySelector('[data-testid="board-look-btn"]')).toBeNull();
    look.set({ boardTheme: 'green', pieceSet: 'celtic' });
    await fixture.whenStable();
    expect((fixture.nativeElement.querySelector('.cg-square') as HTMLElement).classList).toContain('board-theme-blue');
  });

  // d15-rk-koordinaten-kleine-bretter: auf 33 px breiten Feldern lagen die 11-px-Koordinaten auf den Figuren.
  it('200 bis unter 300 px: Koordinaten 9 px dicht in der Ecke, im E-Ink-Modus unter 340 px keine; ab 304 px wie bisher', async () => {
    const fixture = await render({ fullscreenMode: 'none' });
    const host = fixture.nativeElement as HTMLElement;
    const read = (px: number) => {
      host.style.width = `${px}px`;
      (fixture.componentInstance as unknown as { fitToHost(): void }).fitToHost();
      const board = host.querySelector('cg-container')!.getBoundingClientRect();
      const ranks = host.querySelector<HTMLElement>('coords.ranks')!, files = host.querySelector<HTMLElement>('coords.files')!;
      const h = files.querySelector<HTMLElement>('coord:last-child')!;
      return {
        size: getComputedStyle(files).fontSize, rankSize: getComputedStyle(ranks).fontSize,
        left: Math.round(ranks.getBoundingClientRect().left - board.left), bottom: Math.round(board.bottom - files.getBoundingClientRect().bottom),
        pad: getComputedStyle(h).paddingRight, shown: [ranks, files].map(c => getComputedStyle(c).display !== 'none'),
      };
    };
    const small = { size: '9px', rankSize: '9px', left: 1, bottom: 0, pad: '1px', shown: [true, true] };
    const large = { size: '12px', rankSize: '12px', left: 3, bottom: 2, pad: '3px', shown: [true, true] };
    // 300 bis 303 px Platz zeichnen 296 px: es zählt das gezeichnete Brett (d16-rk-eink-brett-296-mit-koordinaten).
    for (const px of [200, 264, 299, 300, 303]) expect(read(px)).withContext(`${px} px`).toEqual(small);
    for (const px of [304, 320]) expect(read(px)).withContext(`${px} px`).toEqual(large);
    document.documentElement.classList.add('eink');
    try {
      expect(read(264).shown).withContext('E-Ink, 264 px').toEqual([false, false]);
      expect(read(300).shown).withContext('E-Ink, 300 px').toEqual([false, false]);
      expect(read(320).shown).withContext('E-Ink, 320 px').toEqual([false, false]);
      expect(read(344).shown).withContext('E-Ink, 344 px').toEqual([true, true]);
      host.style.setProperty('--rh-mini-coords', 'flex');
      expect(read(264).shown).withContext('der Text nennt Felder').toEqual([true, true]);
    } finally { document.documentElement.classList.remove('eink'); }
  });

  // d13-rk-minibrett-koordinaten: auf 20 px breiten Feldern sind die Koordinaten nicht lesbar.
  it('unter 200 px Breite ohne Koordinaten, darüber mit', async () => {
    const fixture = await render({ fullscreenMode: 'none' });
    const host = fixture.nativeElement as HTMLElement;
    const resize = (px: number) => { host.style.width = `${px}px`; (fixture.componentInstance as unknown as { fitToHost(): void }).fitToHost(); };
    const shown = () => Array.from(host.querySelectorAll('coords')).map(c => getComputedStyle(c).display !== 'none');
    resize(160);
    expect(host.querySelector('.cg-square')!.classList).toContain('cg-mini');
    expect(shown()).toEqual([false, false]);
    resize(320);
    expect(host.querySelector('.cg-square')!.classList).not.toContain('cg-mini');
    expect(shown()).toEqual([true, true]);
  });

  it('ohne Knopfzeile (fullscreenMode none, Mini-Bretter) auch kein Einstellungs-Knopf und kein „Brett drehen“', async () => {
    const fixture = await render({ fullscreenMode: 'none' });
    expect(fixture.nativeElement.querySelector('[data-testid="board-look-btn"]')).toBeNull();
    expect(fixture.nativeElement.querySelector('[data-testid="board-flip"]')).toBeNull();
  });

  it('external: keine Knopfzeile im Fluss, nur der Ausgang fürs Brett-Vollbild; enterFullscreen schaltet es ein', async () => {
    const fixture = await render({ fullscreenMode: 'external' });
    const host = fixture.nativeElement as HTMLElement;
    const row = host.querySelector<HTMLElement>('app-board-fullscreen-button')!;
    expect(getComputedStyle(row).display).toBe('none');
    expect(host.querySelector('[data-testid="board-flip"], [data-testid="board-look-btn"], [data-testid="board-copy-fen"]')).toBeNull();
    const request = spyOn(host.querySelector<HTMLElement>('.cb-fs-host')!, 'requestFullscreen').and.resolveTo();
    fixture.componentInstance.enterFullscreen();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('flip: Zeile nur mit „Brett drehen“, der Klick dreht; im Druck weg', async () => {
    const fixture = await render({ fullscreenMode: 'flip' });
    const host = fixture.nativeElement as HTMLElement;
    const buttons = Array.from(host.querySelectorAll('button'));
    expect(buttons.map(b => b.dataset['testid'])).toEqual(['board-flip']);
    buttons[0].click();
    await fixture.whenStable();
    expect(host.querySelector('.cg-wrap')!.classList).toContain('orientation-black');
    expect(host.querySelector('app-board-fullscreen-button')!.classList).toContain('cb-flip-row');
    const css = (ChessBoardComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles.join('').replace(/\s/g, '');
    expect(css).toMatch(/@mediaprint\{\.cb-flip-row(\[[^\]]*\])?\{display:none/);
  });
});

/**
 * Brett im auffahrenden Dialog (1.243.4): Material beginnt bei `scale(0.8)`. Scrollt in dieser Zeit etwas auf der Seite
 * (die Zugliste daneben), vergisst chessground sein Maß und merkt sich beim nächsten Zeichnen die verkleinerte Breite:
 * Rahmen richtig, Figuren links oben zusammengeschoben.
 */
describe('ChessBoardComponent im auffahrenden Dialog', () => {
  it('Scrollen während der Vergrößerung: danach stehen die Figuren wieder auf ihren Feldern', async () => {
    await TestBed.configureTestingModule({
      imports: [ChessBoardComponent], providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const fixture = TestBed.createComponent(ChessBoardComponent);
    const host = fixture.nativeElement as HTMLElement;
    host.style.cssText = 'display:block;width:320px';
    document.body.appendChild(host);
    try {
      fixture.componentRef.setInput('fen', '8/8/8/8/8/8/8/8 w - - 0 1');               // die Partie wird noch gelesen
      fixture.detectChanges();
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));   // aufgebaut und eingepasst
      host.style.transform = 'scale(0.8)';
      document.dispatchEvent(new Event('scroll'));
      fixture.componentRef.setInput('fen', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
      fixture.detectChanges();
      await new Promise(r => setTimeout(r, 50));
      host.style.transform = '';
      await new Promise(r => setTimeout(r, 600));                                      // die Nachmess-Anläufe
      const board = host.querySelector('cg-board')!.getBoundingClientRect();
      const right = Math.max(...Array.from(host.querySelectorAll('cg-board piece')).map(p => p.getBoundingClientRect().right));
      expect(board.width).toBeGreaterThan(300);
      expect(Math.abs(right - board.right)).toBeLessThan(2);
    } finally {
      fixture.destroy();
      host.remove();
    }
  });
});
