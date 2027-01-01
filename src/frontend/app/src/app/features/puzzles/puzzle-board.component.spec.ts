import { ChangeDetectionStrategy, ChangeDetectorRef, Injector, NgZone, SimpleChange, runInInjectionContext } from '@angular/core';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import {
  BoardFullscreenButtonComponent,
} from '../../shared/fullscreen/board-fullscreen-button.component';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { PuzzleBoardComponent } from './puzzle-board.component';
import { Key } from 'chessground/types';

/** Ohne TestBed gebaut: die Komponente holt ChangeDetectorRef per inject() — hier eine Attrappe. */
function newBoard(): PuzzleBoardComponent {
  const injector = Injector.create({ providers: [{ provide: ChangeDetectorRef, useValue: { markForCheck: () => {} } }] });
  return runInInjectionContext(injector, () => new PuzzleBoardComponent());
}

/**
 * Der Ghost-Tap-Schutz und die Positionierung liegen seit der Zusammenführung in
 * PromotionPickerComponent (shared/promotion-picker/) und sind dort getestet — inklusive
 * Guard für choose UND dismiss. Hier bleibt nur, was das Brett selbst verantwortet:
 * die Auswahl als Zug zu melden und beim Abbruch die von chessground bereits ausgeführte
 * Bewegung optisch zurückzunehmen.
 */
describe('PuzzleBoardComponent Promotion-Anbindung', () => {
  function create(): PuzzleBoardComponent {
    const comp = newBoard();
    comp.pendingPromotion = { orig: 'a7' as Key, dest: 'a8' as Key };
    return comp;
  }

  it('meldet die gewählte Figur als Zug und schließt den Dialog', () => {
    const comp = create();
    const emit = spyOn(comp.moveMade, 'emit');

    comp.selectPromotion('n');

    expect(emit).toHaveBeenCalledWith({ orig: 'a7' as Key, dest: 'a8' as Key, promotion: 'n' });
    expect(comp.pendingPromotion).toBeNull();
  });

  it('schließt den Dialog beim Abbruch, ohne einen Zug zu melden', () => {
    const comp = create();
    const emit = spyOn(comp.moveMade, 'emit');

    comp.cancelPromotion();

    expect(emit).not.toHaveBeenCalled();
    expect(comp.pendingPromotion).toBeNull();
  });

  it('tut nichts, wenn gar keine Umwandlung offen ist', () => {
    const comp = newBoard();
    const emit = spyOn(comp.moveMade, 'emit');

    comp.selectPromotion('q');
    comp.cancelPromotion();

    expect(emit).not.toHaveBeenCalled();
  });

  it('autoQueen: meldet sofort eine Dame, ohne Auswahl zu zeigen (Kinderseite)', () => {
    const comp = newBoard();
    comp.autoQueen = true;
    const emit = spyOn(comp.moveMade, 'emit');

    (comp as any).showPromotionDialog('a7' as Key, 'a8' as Key);

    expect(emit).toHaveBeenCalledWith({ orig: 'a7' as Key, dest: 'a8' as Key, promotion: 'q' });
    expect(comp.pendingPromotion).toBeNull();
  });

  it('ohne autoQueen bleibt es bei der Auswahl', () => {
    const comp = newBoard();
    const emit = spyOn(comp.moveMade, 'emit');

    (comp as any).showPromotionDialog('a7' as Key, 'a8' as Key);

    expect(emit).not.toHaveBeenCalled();
    expect(comp.pendingPromotion).toEqual({ orig: 'a7' as Key, dest: 'a8' as Key });
  });
});

/**
 * Viz-Modus: Figuren ziehen funktioniert genauso wie Antippen. Ein Ziehen (Start→Ziel)
 * wird über dieselbe Legalitäts-/Promotion-Prüfung wie der 2. Tap zu einem Zug.
 */
describe('PuzzleBoardComponent Viz-Drag', () => {
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

  function create(): PuzzleBoardComponent {
    const comp = newBoard();
    comp.actualFen = START;
    comp.orientation = 'white';
    return comp;
  }

  type Privates = {
    handleVizDrag(orig: Key, dest: Key): void;
    handleVizTap(key: Key): void;
    vizFrom?: Key;
  };

  it('legale Ziehgeste emittiert den Zug Start→Ziel', () => {
    const comp = create();
    const emit = spyOn(comp.moveMade, 'emit');

    (comp as unknown as Privates).handleVizDrag('e2' as Key, 'e4' as Key);

    expect(emit).toHaveBeenCalledWith({ orig: 'e2' as Key, dest: 'e4' as Key });
  });

  it('illegale Ziehgeste wählt stattdessen das Startfeld aus (kein Zug)', () => {
    const comp = create();
    const emit = spyOn(comp.moveMade, 'emit');

    (comp as unknown as Privates).handleVizDrag('e2' as Key, 'e5' as Key);

    expect(emit).not.toHaveBeenCalled();
    expect((comp as unknown as Privates).vizFrom).toBe('e2' as Key);
    expect(comp.vizSelectedSquare).toBe('e2' as Key);
  });

  it('Zwei-Tap-Auswahl emittiert beim zweiten (legalen) Tap', () => {
    const comp = create();
    const emit = spyOn(comp.moveMade, 'emit');

    (comp as unknown as Privates).handleVizTap('e2' as Key);   // 1. Tap: Auswahl
    expect(emit).not.toHaveBeenCalled();
    expect(comp.vizSelectedSquare).toBe('e2' as Key);

    (comp as unknown as Privates).handleVizTap('e4' as Key);   // 2. Tap: Zug
    expect(emit).toHaveBeenCalledWith({ orig: 'e2' as Key, dest: 'e4' as Key });
  });
});

/**
 * Viz-Gesten-Verwaltung (Pointer-Ebene): Multi-Touch-Festigkeit, pointercancel-Reset,
 * an die Feldgröße skalierte Drag-Schwelle und Randfeld-Clamp.
 */
describe('PuzzleBoardComponent Viz-Gesten', () => {
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

  type GestPriv = {
    onVizPointerDown(ev: PointerEvent): void;
    onVizPointerUp(ev: PointerEvent): void;
    onVizPointerCancel(ev: PointerEvent): void;
    vizDragThresholdPx(): number;
    keyFromPointer(ev: PointerEvent, clamp?: boolean): Key | null;
    vizPointerId?: number;
    vizPointerStartKey?: Key;
  };

  // 800px-Brett → Feldbreite 100. Weiß: col=floor(x/100), rankIdx=7-floor(y/100).
  function mounted(): { comp: PuzzleBoardComponent; captures: number[] } {
    const comp = newBoard();
    comp.actualFen = START;
    comp.orientation = 'white';
    comp.visualization = 2;
    const captures: number[] = [];
    (comp as unknown as { boardEl: unknown }).boardEl = {
      nativeElement: {
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 800 }),
        setPointerCapture: (id: number) => captures.push(id),
      },
    };
    (comp as unknown as { ground: unknown }).ground = {
      setShapes: () => {}, selectSquare: () => {}, setAutoShapes: () => {},
    };
    return { comp, captures };
  }

  function ptr(pointerId: number, clientX: number, clientY: number): PointerEvent {
    return { pointerId, clientX, clientY, preventDefault: () => {}, stopPropagation: () => {} } as unknown as PointerEvent;
  }

  it('Multi-Touch: ein zweiter Pointer überschreibt die laufende Geste nicht', () => {
    const { comp, captures } = mounted();
    const p = comp as unknown as GestPriv;
    p.onVizPointerDown(ptr(1, 50, 750));    // a1, Geste startet
    expect(p.vizPointerId).toBe(1);
    expect(p.vizPointerStartKey).toBe('a1' as Key);
    p.onVizPointerDown(ptr(2, 250, 550));   // 2. Finger → ignoriert
    expect(p.vizPointerId).toBe(1);
    expect(p.vizPointerStartKey).toBe('a1' as Key);
    expect(captures).toEqual([1]);          // kein zweiter setPointerCapture
  });

  it('pointercancel setzt die Geste zurück → folgendes pointerup emittiert nichts', () => {
    const { comp } = mounted();
    const p = comp as unknown as GestPriv;
    const emit = spyOn(comp.moveMade, 'emit');
    p.onVizPointerDown(ptr(1, 50, 750));
    p.onVizPointerCancel(ptr(1, 50, 750));
    expect(p.vizPointerId).toBeUndefined();
    p.onVizPointerUp(ptr(1, 250, 550));     // keine aktive Geste mehr
    expect(emit).not.toHaveBeenCalled();
  });

  it('Drag-Schwelle skaliert mit der Brettgröße (~35% einer Feldbreite)', () => {
    const { comp } = mounted();             // 800/8=100 → 35
    expect((comp as unknown as GestPriv).vizDragThresholdPx()).toBeCloseTo(35, 5);
  });

  it('keyFromPointer: Release knapp außerhalb → null ohne, Randfeld mit Clamp', () => {
    const p = mounted().comp as unknown as GestPriv;
    expect(p.keyFromPointer(ptr(1, 820, 10))).toBeNull();
    expect(p.keyFromPointer(ptr(1, 820, 10), true)).toBe('h8' as Key);
  });

  it('echte Ziehgeste über Pointer-Events emittiert den Zug a2→a4', () => {
    const { comp } = mounted();
    const p = comp as unknown as GestPriv;
    const emit = spyOn(comp.moveMade, 'emit');
    p.onVizPointerDown(ptr(1, 50, 650));    // a2
    p.onVizPointerUp(ptr(1, 50, 450));      // a4 (200px bewegt > 35) → Drag
    expect(emit).toHaveBeenCalledWith({ orig: 'a2' as Key, dest: 'a4' as Key });
  });

  it('Rechtsklick wird durchgereicht: keine Viz-Geste, kein preventDefault (Pfeil-Zeichnen)', () => {
    const { comp, captures } = mounted();
    const p = comp as unknown as GestPriv;
    const prevented = jasmine.createSpy('preventDefault');
    const stopped = jasmine.createSpy('stopPropagation');
    const rightClick = {
      pointerId: 1, clientX: 50, clientY: 750, button: 2,
      preventDefault: prevented, stopPropagation: stopped,
    } as unknown as PointerEvent;
    p.onVizPointerDown(rightClick);
    expect(p.vizPointerId).toBeUndefined();   // keine Geste gestartet
    expect(prevented).not.toHaveBeenCalled(); // Chessground bekommt den mousedown
    expect(stopped).not.toHaveBeenCalled();
    expect(captures).toEqual([]);             // kein Pointer-Capture
    p.onVizPointerUp(rightClick);             // Loslassen ebenfalls durchgereicht
    expect(prevented).not.toHaveBeenCalled();
  });
});

/**
 * Umwandlungs-Erkennung muss auch für einen noch NICHT ausgeführten Premove greifen: dort steht der
 * Bauer noch auf orig (dest ist leer/wird geschlagen). Ohne die orig-Erkennung bekam eine premovte
 * Umwandlung keinen Figuren-Auswahldialog und wurde ohne Umwandlungsfigur gemeldet.
 */
describe('PuzzleBoardComponent Promotion-Erkennung (Premove)', () => {
  type Priv = { isPromotion(orig: Key, dest: Key, fromOrigin?: boolean): boolean };

  function withPieces(entries: [Key, { role: string; color?: string }][]): PuzzleBoardComponent {
    const comp = newBoard();
    (comp as unknown as { ground: unknown }).ground = { state: { pieces: new Map(entries) } };
    return comp;
  }

  it('erkennt einen ausgeführten Umwandlungszug am Bauern auf dest', () => {
    const p = withPieces([['f1' as Key, { role: 'pawn', color: 'black' }]]) as unknown as Priv;
    expect(p.isPromotion('f2' as Key, 'f1' as Key)).toBe(true);
  });

  it('erkennt einen premovten Umwandlungszug am Bauern auf orig (dest noch leer)', () => {
    const comp = withPieces([['f2' as Key, { role: 'pawn', color: 'black' }]]);
    const p = comp as unknown as Priv;
    expect(p.isPromotion('f2' as Key, 'f1' as Key)).toBe(false);        // ohne Flag: dest leer
    expect(p.isPromotion('f2' as Key, 'f1' as Key, true)).toBe(true);   // Premove: orig-Bauer
  });

  it('ist kein Umwandlungszug, wenn das Zielfeld nicht auf Grundreihe liegt', () => {
    const p = withPieces([['e2' as Key, { role: 'pawn', color: 'white' }]]) as unknown as Priv;
    expect(p.isPromotion('e2' as Key, 'e4' as Key, true)).toBe(false);
  });
});

/**
 * Drag & Drop (Trainer 0.886.0): ändern sich nur Markierungen, darf das Brett NICHT die (noch alte) Stellung
 * zurückschreiben — sonst springt die gerade gezogene Figur zurück und gleitet dann wieder hin.
 */
describe('PuzzleBoardComponent ngOnChanges: Stellung nur bei Stellungs-Eingaben', () => {
  function withFakeGround() {
    const comp = newBoard();
    const set = jasmine.createSpy('set');
    (comp as unknown as { ground: unknown }).ground = {
      set, setAutoShapes: () => {}, selectSquare: () => {}, cancelPremove: () => {},
      state: { premovable: {}, pieces: new Map(), drawable: { autoShapes: [] }, selected: undefined },
    };
    return { comp, set };
  }
  const change = (v: unknown) => new SimpleChange(undefined, v, false);

  it('nur reviewShapes geändert: kein set (keine alte Stellung über die gezogene Figur)', () => {
    const { comp, set } = withFakeGround();
    comp.ngOnChanges({ reviewShapes: change([]) });
    expect(set).not.toHaveBeenCalled();
  });

  it('Stellung oder Interaktion geändert: set mit der neuen Bindung', () => {
    const { comp, set } = withFakeGround();
    comp.fen = 'rnbqkbnr/pppp1ppp/4p3/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
    comp.ngOnChanges({ fen: change(comp.fen), reviewShapes: change([]) });
    expect(set).toHaveBeenCalledTimes(1);
    expect(set.calls.mostRecent().args[0].fen).toBe(comp.fen);
    set.calls.reset();
    comp.ngOnChanges({ viewOnly: change(true) });
    expect(set).toHaveBeenCalledTimes(1);
  });
});

/** User 03.12.: im Trainingsmodus markiertes Feld (grüner Ring) blieb nach dem Puzzle auf dem nächsten stehen. */
describe('PuzzleBoardComponent Trainingsmodus-Auswahl beim Aufgabenwechsel', () => {
  function selected() {
    const comp = newBoard();
    const setShapes = jasmine.createSpy('setShapes');
    (comp as unknown as { ground: unknown }).ground = {
      set: () => {}, setShapes, setAutoShapes: () => {}, selectSquare: () => {}, cancelPremove: () => {},
      state: { premovable: {}, pieces: new Map(), drawable: { shapes: [], autoShapes: [] }, selected: undefined },
    };
    comp.visualization = 1;
    comp.vizSelectedSquare = 'c3' as Key;
    (comp as unknown as { vizFrom?: Key }).vizFrom = 'c3' as Key;
    return { comp, setShapes };
  }
  const vizFrom = (c: PuzzleBoardComponent) => (c as unknown as { vizFrom?: Key }).vizFrom;

  it('neue Aufgabe: Ring und gemerktes Ausgangsfeld weg', () => {
    const { comp, setShapes } = selected();
    comp.ngOnChanges({ taskKey: new SimpleChange('a', 'b', false), fen: new SimpleChange(undefined, comp.fen, false) });
    expect(comp.vizSelectedSquare).toBeNull();
    expect(vizFrom(comp)).toBeUndefined();
    expect(setShapes).toHaveBeenCalledWith([]);
  });

  it('Lösen vorbei (Viz aus, z. B. Aufgeben): Ring weg', () => {
    const { comp } = selected();
    comp.visualization = 0;
    comp.ngOnChanges({ visualization: new SimpleChange(1, 0, false) });
    expect(comp.vizSelectedSquare).toBeNull();
    expect(vizFrom(comp)).toBeUndefined();
  });

  it('dieselbe Aufgabe, Viz an (Gegnerzug, „Nochmal“): Auswahl bleibt', () => {
    const { comp } = selected();
    comp.ngOnChanges({ actualFen: new SimpleChange(undefined, comp.fen, false) });
    comp.ngOnChanges({ taskKey: new SimpleChange('a', 'a', false) });
    expect(comp.vizSelectedSquare).toBe('c3' as Key);
    expect(vizFrom(comp)).toBe('c3' as Key);
  });
});

/**
 * Der Vollbild-Knopf sitzt IM Brett-Wrapper (= dem Element, das ins Vollbild geht) — nur dort
 * bleibt er im Vollbild sichtbar, weil der Browser ausschließlich diesen Teilbaum rendert.
 */
describe('PuzzleBoardComponent Vollbild-Knopf', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [PuzzleBoardComponent],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
  });

  it('rendert ihn ÜBER dem Brett (in der Vollbild-Hülle, nicht als Overlay im Wrapper)', () => {
    // Als Overlay in der Brett-Ecke verdeckte er das Eckfeld — jetzt eine Zeile über dem Brett.
    const fixture = TestBed.createComponent(PuzzleBoardComponent);
    fixture.detectChanges();

    const host: HTMLElement = fixture.nativeElement.querySelector('.board-fs-host');
    expect(host.querySelector('.board-fs-btn')).not.toBeNull();
    // NICHT mehr im Brett-Wrapper (dort läge er über dem Eckfeld) …
    expect(fixture.nativeElement.querySelector('.board-wrapper .board-fs-btn')).toBeNull();
    // … sondern VOR ihm (Zeile oberhalb des Bretts).
    const button = host.querySelector('app-board-fullscreen-button')!;
    const wrapper = host.querySelector('.board-wrapper')!;
    expect(button.compareDocumentPosition(wrapper) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('schickt die ÄUSSERE Hülle ins Vollbild, nicht die Brettfläche', () => {
    // Die Größe des Vollbild-Elements erzwingt der Browser (UA-!important) — deshalb geht die
    // Hülle ins Vollbild und das Brett wird darin als Quadrat der kleineren Bildschirmseite
    // zentriert. Wäre der Wrapper selbst das Ziel, füllte das Brett die Breite und liefe unten
    // aus dem Bild (Regression 0.322.0).
    const fixture = TestBed.createComponent(PuzzleBoardComponent);
    fixture.detectChanges();

    const button = fixture.debugElement.query(By.directive(BoardFullscreenButtonComponent));
    const target: HTMLElement = button.componentInstance.target();
    expect(target.classList).toContain('board-fs-host');
    expect(target.querySelector('.board-wrapper')).not.toBeNull();
  });

  it('lässt sich abschalten (allowFullscreen = false)', () => {
    const fixture = TestBed.createComponent(PuzzleBoardComponent);
    fixture.componentInstance.allowFullscreen = false;
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('app-board-fullscreen-button')).toBeNull();
  });
});

describe('PuzzleBoardComponent Vollbild-Projektion', () => {
  it('projiziert Consumer-Inhalte (z. B. den Kalkulations-Timer) in die Vollbild-Hülle', async () => {
    // Nur was INNERHALB der Hülle liegt, ist im Vollbild sichtbar — der Browser rendert dort
    // ausschließlich diesen Teilbaum.
    @Component({
      standalone: true,
      imports: [PuzzleBoardComponent],
      template: '<app-puzzle-board><span id="probe" data-fs-only>0:00</span></app-puzzle-board>',
    })
    class HostComponent {}

    await TestBed.configureTestingModule({
      imports: [HostComponent],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();

    const host: HTMLElement = fixture.nativeElement.querySelector('.board-fs-host');
    expect(host.querySelector('#probe')).not.toBeNull();
  });
});

/**
 * Codereview F2-004: Das Brett nahm Züge nur über Maus/Touch an — kein Löser war ohne Zeigegerät lösbar (WCAG 2.1.1).
 * Jetzt gibt es eine Zug-Eingabe per Tastatur, die denselben Weg geht wie ein gezogener Zug.
 */
describe('PuzzleBoardComponent Zug-Eingabe per Tastatur (F2-004)', () => {
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const PROMO = '8/P6k/8/8/8/8/7K/8 w - - 0 1';

  function create(fen = START, dests: [string, string[]][] = [['g1', ['f3', 'h3']], ['e2', ['e3', 'e4']]]) {
    const comp = newBoard();
    comp.fen = fen;
    comp.orientation = 'white';
    comp.turnColor = 'white';
    comp.dests = new Map(dests) as unknown as Map<Key, Key[]>;
    return comp;
  }

  it('ein getippter legaler Zug wird gemeldet wie ein gezogener', () => {
    const comp = create();
    const emit = spyOn(comp.moveMade, 'emit');
    expect(comp.keyboardMove('Nf3')).toBeTrue();
    expect(emit).toHaveBeenCalledWith({ orig: 'g1' as Key, dest: 'f3' as Key });
    expect(comp.kbdFeedback).toBeNull();
  });

  it('nicht am Zug oder Brett gesperrt: kein Zug, eine Rückmeldung', () => {
    const notMine = create();
    notMine.turnColor = 'black';
    const emit1 = spyOn(notMine.moveMade, 'emit');
    expect(notMine.keyboardMove('Nf3')).toBeFalse();
    expect(emit1).not.toHaveBeenCalled();
    expect(notMine.kbdFeedback).toEqual({ key: 'puzzles.keyboardMove.notYourTurn' });

    const locked = create();
    locked.viewOnly = true;
    const emit2 = spyOn(locked.moveMade, 'emit');
    expect(locked.keyboardMove('Nf3')).toBeFalse();
    expect(emit2).not.toHaveBeenCalled();
  });

  it('illegal, unlesbar oder vom Brett gerade nicht erlaubt (dests): Rückmeldung mit dem Getippten', () => {
    const comp = create();
    const emit = spyOn(comp.moveMade, 'emit');
    expect(comp.keyboardMove('e5')).toBeFalse();
    expect(comp.kbdFeedback).toEqual({ key: 'puzzles.keyboardMove.invalid', params: { move: 'e5' } });
    expect(comp.keyboardMove('Nc3')).toBeFalse();          // legal, aber das Brett bietet b1 gerade nicht an
    expect(emit).not.toHaveBeenCalled();
  });

  it('Umwandlung ohne Figur öffnet die Auswahl, mit Figur geht sie gleich durch, autoQueen nimmt die Dame', () => {
    const ask = create(PROMO, [['a7', ['a8']]]);
    const emitAsk = spyOn(ask.moveMade, 'emit');
    expect(ask.keyboardMove('a8')).toBeTrue();
    expect(emitAsk).not.toHaveBeenCalled();
    expect(ask.pendingPromotion).toEqual({ orig: 'a7' as Key, dest: 'a8' as Key });
    expect(ask.promotionColor).toBe('w');

    const named = create(PROMO, [['a7', ['a8']]]);
    const emitNamed = spyOn(named.moveMade, 'emit');
    named.keyboardMove('a8=N');
    expect(emitNamed).toHaveBeenCalledWith({ orig: 'a7' as Key, dest: 'a8' as Key, promotion: 'n' });

    const kids = create(PROMO, [['a7', ['a8']]]);
    kids.autoQueen = true;
    const emitKids = spyOn(kids.moveMade, 'emit');
    kids.keyboardMove('a7a8');
    expect(emitKids).toHaveBeenCalledWith({ orig: 'a7' as Key, dest: 'a8' as Key, promotion: 'q' });
  });

  it('Viz-Modus: es zählt die tatsächliche Stellung, nicht das eingefrorene Brett', () => {
    const comp = create(START, []);                        // eingefrorenes Brett, chessground-dests leer
    comp.visualization = 2;
    comp.actualFen = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
    const emit = spyOn(comp.moveMade, 'emit');
    expect(comp.keyboardMove('Qh5')).toBeTrue();           // auf dem eingefrorenen Brett ginge Dh5 nicht
    expect(emit).toHaveBeenCalledWith({ orig: 'd1' as Key, dest: 'h5' as Key });
  });

  it('Viz-Modus nimmt wie das Antippen auch Züge der Gegenseite (Kalkulation: Varianten für beide Seiten)', () => {
    const comp = create(START, []);
    comp.visualization = 1;
    comp.actualFen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';   // Schwarz am Zug
    const emit = spyOn(comp.moveMade, 'emit');
    expect(comp.keyboardMove('e5')).toBeTrue();
    expect(emit).toHaveBeenCalledWith({ orig: 'e7' as Key, dest: 'e5' as Key });
  });

  describe('gerendert', () => {
    beforeEach(async () => {
      await TestBed.configureTestingModule({
        imports: [PuzzleBoardComponent],
        providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
      }).compileComponents();
    });

    function render() {
      const fixture = TestBed.createComponent(PuzzleBoardComponent);
      fixture.componentInstance.dests = new Map([['g1', ['f3', 'h3']]]) as unknown as Map<Key, Key[]>;
      fixture.detectChanges();
      return fixture;
    }

    it('das Eingabefeld ist per Tab erreichbar, aber erst mit Fokus sichtbar; Enter zieht und leert das Feld', () => {
      const fixture = render();
      const el = fixture.nativeElement as HTMLElement;
      const box = el.querySelector('.kbd-move') as HTMLElement;
      const input = el.querySelector('input.kbd-input') as HTMLInputElement;
      expect(input).withContext('Zug-Eingabefeld').not.toBeNull();
      expect(input.tabIndex).toBe(0);
      expect(el.querySelector(`label[for="${input.id}"]`)!.textContent!.trim()).toBe('puzzles.keyboardMove.label');
      expect(box.getBoundingClientRect().width).withContext('ohne Fokus unsichtbar').toBeLessThanOrEqual(1);

      input.focus();
      expect(box.getBoundingClientRect().width).withContext('mit Fokus sichtbar').toBeGreaterThan(1);

      const emit = spyOn(fixture.componentInstance.moveMade, 'emit');
      input.value = 'g1f3';
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      expect(emit).toHaveBeenCalledWith({ orig: 'g1' as Key, dest: 'f3' as Key });
      expect(input.value).toBe('');

      input.value = 'Nc3';
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      fixture.detectChanges();
      const status = el.querySelector(`#${input.id}-status`) as HTMLElement;
      expect(status.getAttribute('role')).toBe('status');
      expect(input.getAttribute('aria-describedby')).toBe(status.id);
      expect(status.textContent!.trim()).toBe('puzzles.keyboardMove.invalid');
      expect(input.value).withContext('ein abgelehnter Zug bleibt zum Korrigieren stehen').toBe('Nc3');
    });

    it('das Brett hat einen Namen samt Seite am Zug, der letzte Zug steht in einer Live-Region', () => {
      const fixture = render();
      fixture.componentInstance.lastMove = ['e2' as Key, 'e4' as Key];
      fixture.detectChanges();
      const el = fixture.nativeElement as HTMLElement;
      const board = el.querySelector('.cg-wrap') as HTMLElement;
      expect(board.getAttribute('role')).toBe('img');
      expect(board.getAttribute('aria-label')).toBe('puzzles.keyboardMove.board, common.whiteToMove');
      const live = el.querySelector('[aria-live="polite"]') as HTMLElement;
      expect(live.textContent!.trim()).toBe('puzzles.keyboardMove.lastMove');
    });
  });
});

describe('PuzzleBoardComponent autoSelect (KidHub-Sternenjagd)', () => {
  @Component({
    standalone: true,
    imports: [PuzzleBoardComponent],
    template: `<div style="width:320px"><app-puzzle-board [fen]="fen()" orientation="white" turnColor="white"
      [dests]="dests()" [autoSelect]="sel()" [reviewShapes]="shapes" [allowFullscreen]="false" /></div>`,
  })
  class StarHost {
    fen = signal('8/8/8/8/8/8/8/R7 w - - 0 1');
    dests = signal(new Map<Key, Key[]>([['a1' as Key, ['a2', 'a3', 'b1'] as Key[]]]));
    sel = signal<Key | undefined>('a1' as Key);
    shapes = [{ orig: 'a3' as Key, customSvg: { html: '<circle r="2"/>' } }];
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [StarHost],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
  });

  it('hält die eine Figur ausgewählt und zeichnet schon gesetzte Markierungen beim Aufbau', () => {
    const fixture = TestBed.createComponent(StarHost);
    fixture.detectChanges();
    const board = fixture.debugElement.query(By.directive(PuzzleBoardComponent)).componentInstance as PuzzleBoardComponent;
    const ground = (board as unknown as { ground: { state: { selected?: Key; drawable: { autoShapes: unknown[] } } } }).ground;
    expect(ground.state.selected).toBe('a1' as Key);
    expect(ground.state.drawable.autoShapes.length).toBe(1);

    // Nach dem Zug steht die Figur woanders — die neue Stellung wählt das neue Feld aus.
    fixture.componentInstance.fen.set('8/8/8/8/8/R7/8/8 w - - 0 1');
    fixture.componentInstance.dests.set(new Map<Key, Key[]>([['a3' as Key, ['a4'] as Key[]]]));
    fixture.componentInstance.sel.set('a3' as Key);
    fixture.detectChanges();
    expect(ground.state.selected).toBe('a3' as Key);
  });
});

describe('PuzzleBoardComponent Markierungen auf ungemessenem Brett (NaN-Koordinaten)', () => {
  it('hält Markierungen zurück, solange cg-board keine Breite hat, und holt sie danach nach', () => {
    const comp: any = newBoard();
    const board = document.createElement('cg-board');
    const wrap = document.createElement('div');
    wrap.appendChild(board);
    comp.boardEl = { nativeElement: wrap };
    let width = 0;
    spyOn(board, 'getBoundingClientRect').and.callFake(() => ({ width, height: width } as DOMRect));
    const calls: unknown[] = [];
    comp.ground = { state: { drawable: { autoShapes: [{ orig: 'a1' }] } }, setAutoShapes: (s: unknown[]) => calls.push(s) };
    comp.reviewShapes = [{ orig: 'e4', brush: 'green' }];

    comp.applyAutoShapes();
    expect(calls).toEqual([[]]);              // alte weg, neue nicht auf 0 × 0
    expect(comp.shapesPending).toBeTrue();

    width = 320;
    const clear = jasmine.createSpy('bounds.clear');
    comp.ground.state.dom = { bounds: Object.assign(() => ({}), { clear }) };
    comp.applyAutoShapes();                    // nach dem Messen (ResizeObserver ruft das)
    expect(clear).toHaveBeenCalled();          // gemerkte 0 × 0-Maße verworfen
    expect(calls[1]).toEqual([{ orig: 'e4', brush: 'green' }]);
    expect(comp.shapesPending).toBeFalse();
  });
});

describe('PuzzleBoardComponent Brett schrumpft auf 0 (NaN-Koordinaten, UI-Sweep 23.10.)', () => {
  @Component({
    standalone: true,
    imports: [PuzzleBoardComponent],
    template: `<div id="box" style="width:320px"><app-puzzle-board fen="8/8/8/8/8/8/8/R7 w - - 0 1" orientation="white"
      turnColor="white" [reviewShapes]="shapes" [allowFullscreen]="false" /></div>`,
  })
  class HideHost {
    shapes = [{ orig: 'a3' as Key, customSvg: { html: '<circle r="2"/>' } }, { orig: 'a1' as Key, dest: 'a4' as Key, brush: 'green' }];
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [HideHost],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
  });

  const frames = (n: number) => new Promise<void>(r => { const f = () => (n-- <= 0 ? r() : requestAnimationFrame(f)); f(); });

  it('nimmt Markierungen weg, bevor chessground mit 0 × 0 zeichnet, und holt sie danach nach', async () => {
    const fixture = TestBed.createComponent(HideHost);
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    await frames(3);
    const el = fixture.nativeElement as HTMLElement;
    const ground = (fixture.debugElement.query(By.directive(PuzzleBoardComponent)).componentInstance as unknown as
      { ground: { state: { drawable: { autoShapes: unknown[] } } } }).ground;
    expect(ground.state.drawable.autoShapes.length).toBe(2);

    (el.querySelector('#box') as HTMLElement).style.display = 'none';
    await frames(4);
    expect(ground.state.drawable.autoShapes.length).toBe(0);
    expect(el.querySelector('.cg-wrap')!.innerHTML).not.toContain('NaN');

    (el.querySelector('#box') as HTMLElement).style.display = '';
    await frames(4);
    expect(ground.state.drawable.autoShapes.length).toBe(2);
    expect(el.querySelector('.cg-wrap')!.innerHTML).not.toContain('NaN');
    fixture.destroy();
    el.remove();
  });

  // UI-Sweep 28.10. (d6-k-sternenjagd-sterne-fehlen): das Fenster war kurz 1 × 1 bzw. 4 × 4 px. Das Brett blieb 1–4 px
  // breit (der Wächter auf „0 × 0" schlug nie an), chessground rundet den Container auf ganze 8 px ab → cg-board 0 × 0;
  // der eigene ResizeObserver rief redrawAll, das die Sterne sofort mit `translate(NaN,NaN)` malte.
  it('winziges Fenster (Brett < 8 px): kein NaN, und danach sind die Sterne mit frischen Maßen wieder da', async () => {
    const fixture = TestBed.createComponent(HideHost);
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    await frames(3);
    const el = fixture.nativeElement as HTMLElement;
    const box = el.querySelector('#box') as HTMLElement;
    const custom = () => el.querySelector('svg.cg-custom-svgs g')!;
    expect(custom().children.length).toBe(1);

    box.style.width = '4px';
    await frames(4);
    expect(el.querySelector('.cg-wrap')!.innerHTML).not.toContain('NaN');

    box.style.width = '320px';
    await frames(4);
    expect(el.querySelector('.cg-wrap')!.innerHTML).not.toContain('NaN');
    expect(custom().children.length).toBe(1);
    expect(custom().children[0].getAttribute('transform')).toMatch(/^translate\(-?[\d.]+,-?[\d.]+\)$/);
    fixture.destroy();
    el.remove();
  });
});

/**
 * Onpush-Audit 10.11.2026: Umwandlungs-Auswahl und Viz-Ring setzt das Brett aus chessgrounds eigenem Zug-Ereignis bzw.
 * aus eigenen Pointer-Listenern — kein Template-Ereignis, Angular markiert nichts. Unter einer OnPush-Seite
 * (Repertoire-/Abweichungs-Trainer, KidHub) übersprang Angular 22 die nicht markierte Elternansicht, die Auswahl erschien
 * nie. Host hier OnPush; die Handler laufen in der Zone wie im Browser, gezeichnet nur über autoDetectChanges/whenStable.
 */
describe('PuzzleBoardComponent unter einer OnPush-Seite', () => {
  @Component({
    standalone: true,
    imports: [PuzzleBoardComponent],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `<div style="width:320px"><app-puzzle-board [fen]="fen" orientation="white" turnColor="white"
      [visualization]="viz" [actualFen]="actualFen" [allowFullscreen]="false" /></div>`,
  })
  class OnPushBoardHost {
    // Der Bauer steht schon auf a8 — so sieht chessground die Stellung NACH dem gezogenen Umwandlungszug.
    fen = 'P6k/8/8/8/8/8/7K/8 w - - 0 1';
    viz = 0;
    actualFen: string | undefined = undefined;
  }

  async function open(viz = 0) {
    await TestBed.configureTestingModule({
      imports: [OnPushBoardHost],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const fixture = TestBed.createComponent(OnPushBoardHost);
    fixture.componentInstance.viz = viz;
    if (viz) {
      fixture.componentInstance.fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
      fixture.componentInstance.actualFen = fixture.componentInstance.fen;
    }
    fixture.autoDetectChanges();
    await fixture.whenStable();
    const board = fixture.debugElement.query(By.directive(PuzzleBoardComponent)).componentInstance as PuzzleBoardComponent;
    return { fixture, board, el: fixture.nativeElement as HTMLElement, zone: TestBed.inject(NgZone) };
  }

  it('gezogene Umwandlung: die Figurenauswahl erscheint', async () => {
    const { fixture, board, el, zone } = await open();
    const ground = (board as unknown as { ground: { state: { events: { move: (o: Key, d: Key) => void } } } }).ground;
    expect(el.querySelector('app-promotion-picker')).withContext('vorher').toBeNull();

    zone.run(() => ground.state.events.move('a7' as Key, 'a8' as Key));
    await fixture.whenStable();

    expect(board.pendingPromotion).toEqual({ orig: 'a7' as Key, dest: 'a8' as Key });
    expect(el.querySelector('app-promotion-picker')).not.toBeNull();
  });

  it('Viz-Modus: das angetippte Feld bekommt seinen Ring', async () => {
    const { fixture, board, el, zone } = await open(2);
    expect(el.querySelector('.viz-select-overlay')).withContext('vorher').toBeNull();

    // Was der pointerup-Listener nach einem Antippen ruft
    zone.run(() => (board as unknown as { handleVizTap: (k: Key) => void }).handleVizTap('e2' as Key));
    await fixture.whenStable();

    expect(board.vizSelectedSquare).toBe('e2' as Key);
    expect(el.querySelector('.viz-select-overlay')).not.toBeNull();
  });
});

/**
 * Vorzug im Trainingsmodus (Nutzerwunsch 30.11.2026, Endless): während der Gegner antwortet (`premovable`, 400 ms),
 * landete ein angetippter Zug bisher im Leeren — die Prüfung lief gegen die Stellung mit dem Gegner am Zug, der zweite
 * Tipp wurde nur zur neuen Auswahl. Jetzt wird er gemerkt und gespielt, sobald der Löser wieder am Zug ist.
 */
describe('PuzzleBoardComponent Vorzug im Trainingsmodus', () => {
  // 1.e4 e5 2.Sf3 — Schwarz antwortet gerade (Sc6), Weiß will 3.Lb5 vormerken.
  const AFTER_NF3 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2';
  const AFTER_NC6 = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3';
  // Statt Sc6 schlägt Schwarz … (fiktiv: der Läufer auf f1 ist weg) → Lb5 nicht mehr möglich.
  const BISHOP_GONE = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 2 3';

  type Priv = { handleVizTap(k: Key): void; handleVizDrag(o: Key, d: Key): void; vizFrom?: Key;
    onVizPointerDown(ev: PointerEvent): void };

  function thinking(): PuzzleBoardComponent {
    const comp = newBoard();
    comp.orientation = 'white';
    comp.visualization = 2;
    comp.actualFen = AFTER_NF3;
    comp.premovable = true;
    return comp;
  }

  /** Was der Löser beim Übergang THINKING → AWAITING_USER_MOVE an Eingaben ändert. */
  function opponentReplied(comp: PuzzleBoardComponent, fen = AFTER_NC6): void {
    comp.actualFen = fen;
    comp.premovable = false;
    comp.ngOnChanges({ premovable: new SimpleChange(true, false, false), actualFen: new SimpleChange(AFTER_NF3, fen, false) });
  }

  beforeEach(() => jasmine.clock().install());
  afterEach(() => jasmine.clock().uninstall());

  it('merkt den Zug während der Antwort und spielt ihn danach', () => {
    const comp = thinking();
    const emit = spyOn(comp.moveMade, 'emit');
    const p = comp as unknown as Priv;
    p.handleVizTap('f1' as Key);
    p.handleVizTap('b5' as Key);
    expect(emit).not.toHaveBeenCalled();
    expect(comp.vizPremove).toEqual({ orig: 'f1' as Key, dest: 'b5' as Key });
    expect(comp.vizSelectedSquare).toBeNull();

    opponentReplied(comp);
    jasmine.clock().tick(1);
    expect(emit).toHaveBeenCalledOnceWith({ orig: 'f1' as Key, dest: 'b5' as Key });
    expect(comp.vizPremove).toBeNull();
  });

  it('auch eine Ziehgeste wird vorgemerkt', () => {
    const comp = thinking();
    (comp as unknown as Priv).handleVizDrag('f1' as Key, 'c4' as Key);
    expect(comp.vizPremove).toEqual({ orig: 'f1' as Key, dest: 'c4' as Key });
  });

  it('nach der Antwort illegal → wortlos verworfen, kein Zug', () => {
    const comp = thinking();
    const emit = spyOn(comp.moveMade, 'emit');
    (comp as unknown as Priv).handleVizDrag('f1' as Key, 'b5' as Key);
    opponentReplied(comp, BISHOP_GONE);
    jasmine.clock().tick(1);
    expect(emit).not.toHaveBeenCalled();
    expect(comp.vizPremove).toBeNull();
  });

  it('ohne eigene Figur auf dem Startfeld kein Vorzug — das Feld wird ausgewählt wie bei einem illegalen Zug', () => {
    const comp = thinking();
    const p = comp as unknown as Priv;
    p.handleVizTap('e5' as Key);   // schwarzer Bauer
    p.handleVizTap('d4' as Key);
    expect(comp.vizPremove).toBeNull();
    expect(p.vizFrom).toBe('d4' as Key);
  });

  it('Ziel mit eigener Figur → Auswahl wechselt dorthin', () => {
    const comp = thinking();
    const p = comp as unknown as Priv;
    p.handleVizTap('f1' as Key);
    p.handleVizTap('g2' as Key);
    expect(comp.vizPremove).toBeNull();
    expect(p.vizFrom).toBe('g2' as Key);
  });

  it('Antippen hebt den Vorzug auf, ohne etwas auszuwählen', () => {
    const comp = thinking();
    const emit = spyOn(comp.moveMade, 'emit');
    const p = comp as unknown as Priv;
    p.handleVizDrag('f1' as Key, 'b5' as Key);
    p.handleVizTap('a3' as Key);
    expect(comp.vizPremove).toBeNull();
    expect(p.vizFrom).toBeUndefined();
    opponentReplied(comp);
    jasmine.clock().tick(1);
    expect(emit).not.toHaveBeenCalled();
  });

  it('Rechtsklick und Escape heben den Vorzug auf', () => {
    const comp = thinking();
    (comp as unknown as { ground: unknown }).ground = { setShapes: () => {}, selectSquare: () => {} };
    const p = comp as unknown as Priv;
    p.handleVizDrag('f1' as Key, 'b5' as Key);
    p.onVizPointerDown({ button: 2, pointerId: 1, clientX: 0, clientY: 0,
      preventDefault: () => {}, stopPropagation: () => {} } as unknown as PointerEvent);
    expect(comp.vizPremove).toBeNull();

    p.handleVizDrag('f1' as Key, 'b5' as Key);
    comp.onEscape();
    expect(comp.vizPremove).toBeNull();
  });

  it('feuert nicht, wenn das Lösen vorher endet (gelöst/gescheitert/nächstes Puzzle: Nur-Anschauen bzw. Viz aus)', () => {
    for (const end of ['viewOnly', 'vizOff'] as const) {
      const comp = thinking();
      const emit = spyOn(comp.moveMade, 'emit');
      (comp as unknown as Priv).handleVizDrag('f1' as Key, 'b5' as Key);
      comp.premovable = false;
      if (end === 'viewOnly') comp.viewOnly = true; else comp.visualization = 0;
      comp.ngOnChanges({ premovable: new SimpleChange(true, false, false) });
      jasmine.clock().tick(10);
      expect(emit).withContext(end).not.toHaveBeenCalled();
      expect(comp.vizPremove).withContext(end).toBeNull();
    }
  });

  it('ohne premovable (Löser am Zug, Kalkulation, E-Book) bleibt alles beim Alten', () => {
    const comp = thinking();
    comp.premovable = false;
    comp.actualFen = AFTER_NC6;
    const emit = spyOn(comp.moveMade, 'emit');
    (comp as unknown as Priv).handleVizDrag('f1' as Key, 'b5' as Key);
    expect(emit).toHaveBeenCalledOnceWith({ orig: 'f1' as Key, dest: 'b5' as Key });
    expect(comp.vizPremove).toBeNull();
  });

  it('Einfachmodus (kein Viz) kennt keinen Viz-Vorzug', () => {
    const comp = thinking();
    comp.visualization = 0;
    expect((comp as unknown as { vizPremoveOpen: boolean }).vizPremoveOpen).toBeFalse();
  });

  it('Tastatur in der Antwortphase: „nicht am Zug“ statt eines Zugs', () => {
    const comp = thinking();
    const emit = spyOn(comp.moveMade, 'emit');
    expect(comp.keyboardMove('Nc6')).toBeFalse();
    expect(emit).not.toHaveBeenCalled();
    expect(comp.kbdFeedback?.key).toBe('puzzles.keyboardMove.notYourTurn');
  });

  it('Umwandlung als Vorzug öffnet nach der Antwort die Figurenauswahl', () => {
    const comp = newBoard();
    comp.orientation = 'white';
    comp.visualization = 1;
    comp.premovable = true;
    comp.actualFen = '7k/P7/8/8/8/8/8/K7 b - - 0 1';
    (comp as unknown as Priv).handleVizDrag('a7' as Key, 'a8' as Key);
    comp.actualFen = '6k1/P7/8/8/8/8/8/K7 w - - 1 2';
    comp.premovable = false;
    comp.ngOnChanges({ premovable: new SimpleChange(true, false, false) });
    jasmine.clock().tick(1);
    expect(comp.pendingPromotion).toEqual({ orig: 'a7' as Key, dest: 'a8' as Key });
  });
});

describe('PuzzleBoardComponent Vorzug im Trainingsmodus (gerendert)', () => {
  @Component({
    standalone: true,
    imports: [PuzzleBoardComponent],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `<div style="width:320px"><app-puzzle-board [fen]="fen" orientation="white" turnColor="white"
      [visualization]="2" [actualFen]="actualFen" [premovable]="true" [allowFullscreen]="false" /></div>`,
  })
  class PremoveHost {
    fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    actualFen = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2';
  }

  it('zeigt beide Felder des Vorzugs an (unter einer OnPush-Seite)', async () => {
    await TestBed.configureTestingModule({
      imports: [PremoveHost],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const fixture = TestBed.createComponent(PremoveHost);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    const board = fixture.debugElement.query(By.directive(PuzzleBoardComponent)).componentInstance as PuzzleBoardComponent;
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('.viz-premove-overlay').length).withContext('vorher').toBe(0);

    TestBed.inject(NgZone).run(() =>
      (board as unknown as { handleVizDrag: (o: Key, d: Key) => void }).handleVizDrag('f1' as Key, 'b5' as Key));
    await fixture.whenStable();

    expect(el.querySelectorAll('.viz-premove-overlay').length).toBe(2);
  });
});

/**
 * Weiterziehen per Klick (Nutzerwunsch 30.11.2026: „Turm, dann c8, dann f8 anklicken“) auf dem echten chessground-Brett.
 * chessground hört auf mousedown/touchstart; die Tests schicken darum das pointerdown (das Brett merkt sich daran den
 * Klick) und rufen danach selectSquare, wie es chessground beim Antippen täte.
 */
describe('PuzzleBoardComponent Weiterziehen per Klick (Einfachmodus)', () => {
  // Weiß: Turm b1, Springer e7, König g1; Schwarz: König h8. Erst Tb1-b7, dann als Vorzug Tb7-a7.
  const START_FEN = '7k/4N3/8/8/8/8/8/1R4K1 w - - 0 1';
  const AFTER_TB7 = '7k/1R2N3/8/8/8/8/8/6K1 b - - 1 1';
  const AFTER_KH7 = '8/1R2N2k/8/8/8/8/8/6K1 w - - 2 2';

  @Component({
    standalone: true,
    imports: [PuzzleBoardComponent],
    template: `<div style="width:320px"><app-puzzle-board [fen]="fen()" orientation="white" [turnColor]="turn()"
      [dests]="dests()" [premovable]="premovable()" [premoveChain]="chain()" [viewOnly]="viewOnly()"
      [allowFullscreen]="false" (moveMade)="moves.push($event)" /></div>`,
  })
  class ChainHost {
    fen = signal(START_FEN);
    turn = signal<'white' | 'black'>('white');
    dests = signal(new Map<Key, Key[]>([['b1' as Key, ['b2', 'b3', 'b4', 'b5', 'b6', 'b7', 'b8', 'a1', 'c1'] as Key[]]]));
    premovable = signal(false);
    chain = signal(true);
    viewOnly = signal(false);
    moves: { orig: Key; dest: Key }[] = [];
  }

  type Ground = { selectSquare(k: Key | null): void;
    state: { selected?: Key; premovable: { current?: Key[]; dests?: Key[] }; events: { move?: (o: Key, d: Key) => void } } };
  const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ChainHost],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
  });

  function setup() {
    const fixture = TestBed.createComponent(ChainHost);
    fixture.detectChanges();
    const board = fixture.debugElement.query(By.directive(PuzzleBoardComponent)).componentInstance as PuzzleBoardComponent;
    const ground = (board as unknown as { ground: Ground }).ground;
    const el = board.boardEl.nativeElement;
    /** Antippen wie im Browser: pointerdown (Capture-Listener des Bretts), dann chessgrounds Auswahl-Logik. */
    const tap = (key: string) => {
      const r = el.getBoundingClientRect();
      const file = key.charCodeAt(0) - 97, rank = parseInt(key[1], 10) - 1;
      el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1,
        clientX: r.left + (file + 0.5) * r.width / 8, clientY: r.top + (7 - rank + 0.5) * r.height / 8 }));
      ground.selectSquare(key as Key);
    };
    /** Was der Löser nach dem gemeldeten Zug tut: Stellung übernehmen, Gegner denkt (Vorzug-Phase). */
    const solverThinks = () => {
      fixture.componentInstance.fen.set(AFTER_TB7);
      fixture.componentInstance.turn.set('black');
      fixture.componentInstance.dests.set(new Map());
      fixture.componentInstance.premovable.set(true);
      fixture.detectChanges();
    };
    const opponentReplies = () => {
      fixture.componentInstance.fen.set(AFTER_KH7);
      fixture.componentInstance.turn.set('white');
      fixture.componentInstance.dests.set(new Map<Key, Key[]>([['b7' as Key, ['a7', 'b8', 'c7'] as Key[]]]));
      fixture.componentInstance.premovable.set(false);
      fixture.detectChanges();
    };
    /** Turm b1 → b7 per Klick, Löser übernimmt. */
    const clickMove = async () => {
      tap('b1');
      tap('b7');
      await wait(10);   // chessground meldet den Zug 1 ms später
      expect(fixture.componentInstance.moves).toEqual([{ orig: 'b1' as Key, dest: 'b7' as Key }]);
      solverThinks();
    };
    return { fixture, board, ground, tap, solverThinks, opponentReplies, clickMove };
  }

  it('Turm, b7, a7: die Figur bleibt im Griff, a7 wird ihr Vorzug und nach der Antwort gespielt', async () => {
    const { fixture, ground, tap, opponentReplies, clickMove } = setup();
    await clickMove();
    expect(ground.state.selected).toBe('b7' as Key);
    expect(ground.state.premovable.dests).toContain('a7' as Key);

    tap('a7');
    expect(ground.state.premovable.current).toEqual(['b7' as Key, 'a7' as Key]);

    opponentReplies();
    await wait(80);
    expect(fixture.componentInstance.moves).toEqual([
      { orig: 'b1' as Key, dest: 'b7' as Key }, { orig: 'b7' as Key, dest: 'a7' as Key }]);
  });

  /** Löser nach dem ausgeführten Vorzug Tb7-a7: Stellung übernommen, Gegner denkt wieder. */
  const AFTER_TA7 = '8/R3N2k/8/8/8/8/8/6K1 b - - 3 2';
  const solverThinksAgain = (fixture: ReturnType<typeof TestBed.createComponent<ChainHost>>) => {
    fixture.componentInstance.fen.set(AFTER_TA7);
    fixture.componentInstance.turn.set('black');
    fixture.componentInstance.dests.set(new Map());
    fixture.componentInstance.premovable.set(true);
    fixture.detectChanges();
  };

  it('Klick-Kette über mehrere Vorzüge: nach dem ausgeführten Klick-Vorzug bleibt die Figur wieder im Griff', async () => {
    // Endless-Meldung 30.11.2026 („die cascaden klicks im endless gehen nicht“): nach dem ersten Vorzug war Schluss.
    const { fixture, ground, tap, opponentReplies, clickMove } = setup();
    await clickMove();
    tap('a7');
    opponentReplies();
    await wait(80);
    expect(fixture.componentInstance.moves.length).toBe(2);
    solverThinksAgain(fixture);
    expect(ground.state.selected).toBe('a7' as Key);
    expect(ground.state.premovable.dests).toContain('a1' as Key);

    tap('a1');
    expect(ground.state.premovable.current).toEqual(['a7' as Key, 'a1' as Key]);
  });

  it('gezogener Vorzug: nach dem Ausführen kein Griff', async () => {
    const { fixture, ground, board, opponentReplies, clickMove } = setup();
    await clickMove();
    const el = board.boardEl.nativeElement;
    const r = el.getBoundingClientRect();
    el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1,
      clientX: r.left + 1.5 * r.width / 8, clientY: r.top + 1.5 * r.height / 8 }));   // b7 (Ziehgeste beginnt)
    ground.selectSquare(null);
    (ground as unknown as { state: { premovable: { current?: Key[] } } }).state.premovable.current = ['b7' as Key, 'a7' as Key];
    opponentReplies();
    await wait(80);
    expect(fixture.componentInstance.moves.length).toBe(2);
    solverThinksAgain(fixture);
    expect(ground.state.selected).toBeUndefined();
  });

  it('gehaltene Figur erneut angetippt (Handy, Meldung 01.12.2026): bleibt ausgewählt, das Ziel wird ihr Vorzug', async () => {
    const { fixture, ground, board, opponentReplies, clickMove } = setup();
    await clickMove();
    expect(ground.state.selected).toBe('b7' as Key);
    const el = board.boardEl.nativeElement;
    /** Tipp wie chessground ihn behandelt: Auswahl beim Drücken, und ein Tipp auf die SCHON gewählte Figur hebt die
     *  Auswahl beim Loslassen wieder auf (drag.end: previouslySelected === orig). */
    const cgTap = (key: string) => {
      const r = el.getBoundingClientRect();
      const file = key.charCodeAt(0) - 97, rank = parseInt(key[1], 10) - 1;
      el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1,
        clientX: r.left + (file + 0.5) * r.width / 8, clientY: r.top + (7 - rank + 0.5) * r.height / 8 }));
      const previouslySelected = ground.state.selected;
      ground.selectSquare(key as Key);
      if (previouslySelected === key) ground.selectSquare(null);
    };
    cgTap('b7');   // gewohnt: erst die Figur …
    expect(ground.state.selected).toBe('b7' as Key);
    cgTap('a7');   // … dann das Ziel
    expect(ground.state.premovable.current).toEqual(['b7' as Key, 'a7' as Key]);
    opponentReplies();
    await wait(80);
    expect(fixture.componentInstance.moves).toEqual([
      { orig: 'b1' as Key, dest: 'b7' as Key }, { orig: 'b7' as Key, dest: 'a7' as Key }]);
  });

  it('Vorzug, der nach der Antwort illegal ist, wird wortlos verworfen (nicht als Zug gemeldet)', async () => {
    const { fixture, ground, opponentReplies, clickMove } = setup();
    await clickMove();
    // Springer e7-c8: geometrisch ein Vorzug, nach der Antwort aber nicht unter den Zugzielen
    (ground as unknown as { state: { premovable: { current?: Key[] } } }).state.premovable.current = ['e7' as Key, 'c8' as Key];
    opponentReplies();
    await wait(80);
    expect(fixture.componentInstance.moves).toEqual([{ orig: 'b1' as Key, dest: 'b7' as Key }]);
  });

  it('eigene Figur angeklickt: diese wird ausgewählt, kein Vorzug auf die eigene Figur', async () => {
    const { ground, tap, clickMove } = setup();
    await clickMove();
    tap('e7');
    expect(ground.state.premovable.current).toBeUndefined();
    expect(ground.state.selected).toBe('e7' as Key);
  });

  it('unerreichbares Feld: Auswahl weg, kein Vorzug', async () => {
    const { ground, tap, clickMove } = setup();
    await clickMove();
    tap('e5');
    expect(ground.state.premovable.current).toBeUndefined();
    expect(ground.state.selected).toBeUndefined();
  });

  it('antwortet der Gegner, ohne dass weitergezogen wurde, ist die Figur wieder abgewählt', async () => {
    const { fixture, ground, opponentReplies, clickMove } = setup();
    await clickMove();
    opponentReplies();
    expect(ground.state.selected).toBeUndefined();
    await wait(80);
    expect(fixture.componentInstance.moves.length).toBe(1);
  });

  it('ohne premoveChain (Repertoire-Trainer u. a.) bleibt nach dem Zug nichts ausgewählt', async () => {
    const { fixture, ground, clickMove } = setup();
    fixture.componentInstance.chain.set(false);
    fixture.detectChanges();
    await clickMove();
    expect(ground.state.selected).toBeUndefined();
  });

  it('ohne Vorzug-Phase (wieder selbst am Zug bzw. gelöst) bleibt nichts ausgewählt', async () => {
    const { fixture, ground, tap } = setup();
    tap('b1');
    tap('b7');
    await wait(10);
    // gelöst: Nur-Anschauen statt Vorzug-Phase
    fixture.componentInstance.fen.set(AFTER_TB7);
    fixture.componentInstance.turn.set('black');
    fixture.componentInstance.viewOnly.set(true);
    fixture.detectChanges();
    expect(ground.state.selected).toBeUndefined();
  });

  describe('Ein-Klick: aktuelle Figur zieht mit einem Tipp aufs Ziel (Nutzerwunsch 01.12.2026)', () => {
    type Mark = { currentPieceMark: Key | null };

    it('nach der Antwort: Rahmen um die Figur, ein Tipp auf ein erreichbares Feld zieht sie', async () => {
      const { fixture, board, tap, opponentReplies, clickMove } = setup();
      await clickMove();
      opponentReplies();
      expect((board as unknown as Mark).currentPieceMark).toBe('b7' as Key);
      tap('b8');
      await wait(10);
      expect(fixture.componentInstance.moves).toEqual([
        { orig: 'b1' as Key, dest: 'b7' as Key }, { orig: 'b7' as Key, dest: 'b8' as Key }]);
      expect((board as unknown as Mark).currentPieceMark).toBeNull();
    });

    it('gilt auch nach einem gezogenen Zug; erster Zug der Aufgabe ohne aktuelle Figur', async () => {
      const { fixture, board, ground, tap, solverThinks, opponentReplies } = setup();
      tap('b3');   // vor dem ersten Zug: keine aktuelle Figur, ein Tipp aufs leere Feld zieht nichts
      await wait(10);
      expect(fixture.componentInstance.moves).toEqual([]);
      ground.state.events.move!('b1' as Key, 'b7' as Key);   // Ende einer Ziehgeste
      solverThinks();
      opponentReplies();
      expect((board as unknown as Mark).currentPieceMark).toBe('b7' as Key);
      tap('c7');
      await wait(10);
      expect(fixture.componentInstance.moves.at(-1)).toEqual({ orig: 'b7' as Key, dest: 'c7' as Key });
    });

    it('eigene Figur hat Vorrang, unerreichbares Feld zieht nichts', async () => {
      const { fixture, ground, tap, opponentReplies, clickMove } = setup();
      await clickMove();
      opponentReplies();
      tap('e5');   // Turm b7 kommt nicht hin
      await wait(10);
      expect(fixture.componentInstance.moves.length).toBe(1);
      expect(ground.state.selected).toBeUndefined();
      tap('e7');   // eigener Springer
      expect(ground.state.selected).toBe('e7' as Key);
      expect(fixture.componentInstance.moves.length).toBe(1);
    });

    it('geschlagene Figur ist keine aktuelle mehr', async () => {
      const { fixture, board, tap, clickMove } = setup();
      await clickMove();
      fixture.componentInstance.fen.set('7k/1r2N3/8/8/8/8/8/6K1 w - - 0 2');   // Antwort schlägt auf b7
      fixture.componentInstance.turn.set('white');
      fixture.componentInstance.dests.set(new Map<Key, Key[]>([['e7' as Key, ['c8', 'g8', 'c6', 'g6', 'd5', 'f5'] as Key[]]]));
      fixture.componentInstance.premovable.set(false);
      fixture.detectChanges();
      expect((board as unknown as Mark).currentPieceMark).toBeNull();
      tap('b8');
      await wait(10);
      expect(fixture.componentInstance.moves.length).toBe(1);
    });

    it('ohne premoveChain kein Ein-Klick', async () => {
      const { fixture, board, tap, opponentReplies, clickMove } = setup();
      fixture.componentInstance.chain.set(false);
      fixture.detectChanges();
      await clickMove();
      opponentReplies();
      expect((board as unknown as Mark).currentPieceMark).toBeNull();
      tap('b8');
      await wait(10);
      expect(fixture.componentInstance.moves.length).toBe(1);
    });
  });

  it('gezogen statt geklickt: kein Griff', async () => {
    const { ground, solverThinks, board } = setup();
    const el = board.boardEl.nativeElement;
    const r = el.getBoundingClientRect();
    el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1,
      clientX: r.left + 1.5 * r.width / 8, clientY: r.top + 7.5 * r.height / 8 }));   // b1
    ground.state.events.move!('b1' as Key, 'b7' as Key);   // Ende der Ziehgeste
    solverThinks();
    expect(ground.state.selected).toBeUndefined();
  });
});

describe('PuzzleBoardComponent Weiterziehen per Klick (Trainingsmodus)', () => {
  // 1.e4 e5 2.Sf3 Sc6 — Weiß tippt Lf1, b5; danach (Schwarz denkt) c6 als Vorzug Lb5xc6.
  const AFTER_NC6 = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3';
  const AFTER_BB5 = 'r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3';
  const AFTER_A6 = 'r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4';

  type Priv = { handleVizTap(k: Key): void; handleVizDrag(o: Key, d: Key): void; vizFrom?: Key };
  const change = (a: unknown, b: unknown) => new SimpleChange(a, b, false);

  function board(chain = true) {
    const comp = newBoard();
    (comp as unknown as { ground: unknown }).ground = {
      set: () => {}, setAutoShapes: () => {}, setShapes: () => {}, selectSquare: () => {}, cancelPremove: () => {},
      state: { premovable: {}, pieces: new Map(), drawable: { autoShapes: [] }, selected: undefined },
    };
    comp.orientation = 'white';
    comp.visualization = 2;
    comp.actualFen = AFTER_NC6;
    comp.premoveChain = chain;
    const emit = spyOn(comp.moveMade, 'emit');
    return { comp, emit, p: comp as unknown as Priv };
  }
  /** Löser hat den Zug übernommen, Gegner denkt. */
  function thinks(comp: PuzzleBoardComponent): void {
    comp.actualFen = AFTER_BB5;
    comp.premovable = true;
    comp.ngOnChanges({ premovable: change(false, true), actualFen: change(AFTER_NC6, AFTER_BB5) });
  }
  function replies(comp: PuzzleBoardComponent): void {
    comp.actualFen = AFTER_A6;
    comp.premovable = false;
    comp.ngOnChanges({ premovable: change(true, false), actualFen: change(AFTER_BB5, AFTER_A6) });
  }

  beforeEach(() => jasmine.clock().install());
  afterEach(() => jasmine.clock().uninstall());

  it('Läufer, b5, c6: die Figur bleibt markiert, c6 wird ihr Vorzug und nach der Antwort gespielt', () => {
    const { comp, emit, p } = board();
    p.handleVizTap('f1' as Key);
    p.handleVizTap('b5' as Key);
    expect(emit).toHaveBeenCalledOnceWith({ orig: 'f1' as Key, dest: 'b5' as Key });
    thinks(comp);
    expect(p.vizFrom).toBe('b5' as Key);
    expect(comp.vizSelectedSquare).toBe('b5' as Key);

    p.handleVizTap('c6' as Key);
    expect(comp.vizPremove).toEqual({ orig: 'b5' as Key, dest: 'c6' as Key });

    replies(comp);
    jasmine.clock().tick(1);
    expect(emit).toHaveBeenCalledWith({ orig: 'b5' as Key, dest: 'c6' as Key });
  });

  const AFTER_BXC6 = 'r1bqkbnr/1ppp1ppp/p1B5/4p3/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 0 4';
  function thinksAgain(comp: PuzzleBoardComponent): void {
    comp.actualFen = AFTER_BXC6;
    comp.premovable = true;
    comp.ngOnChanges({ premovable: change(false, true), actualFen: change(AFTER_A6, AFTER_BXC6) });
  }

  it('Klick-Kette über mehrere Vorzüge: nach dem ausgeführten Tipp-Vorzug bleibt die Figur wieder markiert', () => {
    const { comp, emit, p } = board();
    p.handleVizTap('f1' as Key);
    p.handleVizTap('b5' as Key);
    thinks(comp);
    p.handleVizTap('c6' as Key);
    replies(comp);
    jasmine.clock().tick(1);
    expect(emit).toHaveBeenCalledWith({ orig: 'b5' as Key, dest: 'c6' as Key });
    thinksAgain(comp);
    expect(p.vizFrom).toBe('c6' as Key);
    expect(comp.vizSelectedSquare).toBe('c6' as Key);

    p.handleVizTap('b7' as Key);   // nächster Vorzug derselben Figur, ohne sie neu anzutippen
    expect(comp.vizPremove).toEqual({ orig: 'c6' as Key, dest: 'b7' as Key });
  });

  it('gezogener Vorzug: nach dem Ausführen nichts markiert', () => {
    const { comp, emit, p } = board();
    p.handleVizTap('f1' as Key);
    p.handleVizTap('b5' as Key);
    thinks(comp);
    p.handleVizDrag('b5' as Key, 'c6' as Key);
    expect(comp.vizPremove).toEqual({ orig: 'b5' as Key, dest: 'c6' as Key });
    replies(comp);
    jasmine.clock().tick(1);
    expect(emit).toHaveBeenCalledWith({ orig: 'b5' as Key, dest: 'c6' as Key });
    thinksAgain(comp);
    expect(p.vizFrom).toBeUndefined();
    expect(comp.vizSelectedSquare).toBeNull();
  });

  it('gehaltene Figur erneut angetippt: bleibt markiert, das nächste Feld wird ihr Vorzug', () => {
    const { comp, p } = board();
    p.handleVizTap('f1' as Key);
    p.handleVizTap('b5' as Key);
    thinks(comp);
    p.handleVizTap('b5' as Key);   // gewohnt Figur → Ziel: die gehaltene Figur noch einmal
    expect(p.vizFrom).toBe('b5' as Key);
    expect(comp.vizSelectedSquare).toBe('b5' as Key);
    p.handleVizTap('c6' as Key);
    expect(comp.vizPremove).toEqual({ orig: 'b5' as Key, dest: 'c6' as Key });
  });

  it('eine bewusst ausgewählte Figur hebt ein zweiter Tipp weiter auf', () => {
    const { comp, p } = board();
    p.handleVizTap('f1' as Key);
    p.handleVizTap('b5' as Key);
    thinks(comp);
    p.handleVizTap('b5' as Key);
    p.handleVizTap('b5' as Key);
    expect(p.vizFrom).toBeUndefined();
    expect(comp.vizSelectedSquare).toBeNull();
  });

  it('eigene Figur angeklickt: diese wird ausgewählt, kein Vorzug', () => {
    const { comp, p } = board();
    p.handleVizTap('f1' as Key);
    p.handleVizTap('b5' as Key);
    thinks(comp);
    p.handleVizTap('e4' as Key);
    expect(comp.vizPremove).toBeNull();
    expect(p.vizFrom).toBe('e4' as Key);
  });

  it('unerreichbares Feld: wird neu ausgewählt wie ohne Griff, kein Vorzug', () => {
    const { comp, p } = board();
    p.handleVizTap('f1' as Key);
    p.handleVizTap('b5' as Key);
    thinks(comp);
    p.handleVizTap('e3' as Key);
    expect(comp.vizPremove).toBeNull();
    expect(p.vizFrom).toBe('e3' as Key);
  });

  it('antwortet der Gegner ohne Weiterziehen, ist die Markierung wieder weg', () => {
    const { comp, emit, p } = board();
    p.handleVizTap('f1' as Key);
    p.handleVizTap('b5' as Key);
    thinks(comp);
    replies(comp);
    jasmine.clock().tick(1);
    expect(p.vizFrom).toBeUndefined();
    expect(comp.vizSelectedSquare).toBeNull();
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it('Ein-Klick: am Zug zieht ein Tipp aufs erreichbare Feld die aktuelle Figur; eigene Figur hat Vorrang', () => {
    const { comp, emit, p } = board();
    comp.actualFen = AFTER_A6;
    (comp as unknown as { currentPiece?: Key }).currentPiece = 'b5' as Key;   // zuletzt gezogen: Lb5
    p.handleVizTap('e4' as Key);   // eigener Bauer → normale Auswahl
    expect(p.vizFrom).toBe('e4' as Key);
    p.handleVizTap('e4' as Key);   // abwählen
    p.handleVizTap('h5' as Key);   // Läufer b5 erreicht h5 nicht → normale Auswahl des Feldes
    expect(emit).not.toHaveBeenCalled();
    p.handleVizTap('h5' as Key);
    p.handleVizTap('c6' as Key);   // Lb5xc6 in einem Tipp
    expect(emit).toHaveBeenCalledOnceWith({ orig: 'b5' as Key, dest: 'c6' as Key });
  });

  it('ohne premoveChain bzw. nach einer Ziehgeste bleibt nichts markiert', () => {
    const off = board(false);
    off.p.handleVizTap('f1' as Key);
    off.p.handleVizTap('b5' as Key);
    thinks(off.comp);
    expect(off.p.vizFrom).toBeUndefined();

    const drag = board();
    drag.p.handleVizDrag('f1' as Key, 'b5' as Key);
    thinks(drag.comp);
    expect(drag.p.vizFrom).toBeUndefined();
  });
});

describe('PuzzleBoardComponent Auflagen liegen auf dem gezeichneten Brett', () => {
  // Meldung 08.12.2026 (Endless am PC): chessground rundet cg-container auf ganze Vielfache von 8 Gerätepixeln ab, die
  // Auflagen rechneten gegen den vollen Wrapper → der Ein-Klick-Rahmen stand rechts unten bis zu 6 px daneben.
  @Component({
    standalone: true, imports: [PuzzleBoardComponent], changeDetection: ChangeDetectionStrategy.OnPush,
    template: `<div [style.width.px]="width()"><app-puzzle-board [fen]="fen" [orientation]="orientation()"
      [allowFullscreen]="false" /></div>`,
  })
  class SizeHost {
    fen = '4k3/8/8/8/8/8/8/4K3 w - - 0 1';
    width = signal(727);
    orientation = signal<'white' | 'black'>('white');
  }

  const frames = async (n: number) => { for (let i = 0; i < n; i++) await new Promise(r => requestAnimationFrame(r)); };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [SizeHost],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
  });

  for (const orientation of ['white', 'black'] as const) {
    it(`Breite nicht durch 8 teilbar, auch nach Größenänderung (${orientation})`, async () => {
      const fixture = TestBed.createComponent(SizeHost);
      fixture.componentInstance.orientation.set(orientation);
      fixture.autoDetectChanges();
      await frames(3);
      const board = fixture.debugElement.query(By.directive(PuzzleBoardComponent)).componentInstance as PuzzleBoardComponent;
      const corner = (orientation === 'white' ? 'h1' : 'a8') as Key;   // rechts unten: größter Versatz
      const top = (orientation === 'white' ? 'h8' : 'a1') as Key;      // rechts oben
      board.currentPieceMark = corner;
      board.vizSelectedSquare = corner;
      board.vizPremove = { orig: top, dest: corner };
      board.pendingPromotion = { orig: top, dest: corner };            // Auswahl klappt von unten auf
      (board as unknown as { cdr: { markForCheck(): void } }).cdr.markForCheck();
      fixture.detectChanges();

      const el = fixture.nativeElement as HTMLElement;
      const check = (width: number) => {
        const cg = el.querySelector('cg-board')!.getBoundingClientRect();
        const wrapper = el.querySelector('.board-wrapper')!.getBoundingClientRect();
        expect(wrapper.width).toBe(width);
        expect(cg.width).withContext('chessground rundet ab').toBeLessThan(width);
        const sq = cg.width / 8;
        const at = (selector: string, row: number) => {
          const r = el.querySelector(selector)!.getBoundingClientRect();
          expect(r.left).withContext(`${width} ${selector} links`).toBeCloseTo(cg.left + 7 * sq, 1);
          expect(r.top).withContext(`${width} ${selector} oben`).toBeCloseTo(cg.top + row * sq, 1);
          expect(r.width).withContext(`${width} ${selector} Breite`).toBeCloseTo(sq, 1);
          expect(r.height).withContext(`${width} ${selector} Höhe`).toBeCloseTo(sq, 1);
        };
        at('.current-piece-overlay', 7);
        at('.viz-select-overlay', 7);
        at('[data-premove="orig"]', 0);
        at('[data-premove="dest"]', 7);
        at('.promotion-piece', 7);
      };
      check(727);
      fixture.componentInstance.width.set(623);
      fixture.detectChanges();
      await frames(5);
      check(623);
    });
  }

  it('200 bis unter 300 px: kleine Koordinaten (cg-small), ab 304 px nicht (d15-rk-koordinaten-kleine-bretter)', async () => {
    const fixture = TestBed.createComponent(SizeHost);
    fixture.componentInstance.width.set(264);
    fixture.autoDetectChanges();
    await frames(3);
    const el = fixture.nativeElement as HTMLElement;
    const small = () => [el.querySelector('.cg-wrap')!.classList.contains('cg-small'), getComputedStyle(el.querySelector('coords')!).fontSize];
    expect(small()).toEqual([true, '9px']);
    // 300 bis 303 px Platz zeichnen 296 px: es zählt das gezeichnete Brett.
    for (const [width, want] of [[304, [false, '12px']], [303, [true, '9px']], [300, [true, '9px']], [320, [false, '12px']]] as const) {
      fixture.componentInstance.width.set(width);
      fixture.detectChanges();
      await frames(5);
      expect(small()).withContext(`${width} px`).toEqual([...want]);
    }
  });

  it('Auflagen fangen keine Klicks ab, die Umwandlungs-Auswahl schon', async () => {
    const fixture = TestBed.createComponent(SizeHost);
    fixture.autoDetectChanges();
    await frames(3);
    const el = fixture.nativeElement as HTMLElement;
    const board = fixture.debugElement.query(By.directive(PuzzleBoardComponent)).componentInstance as PuzzleBoardComponent;
    el.scrollIntoView();
    const hit = () => {
      const r = el.querySelector('cg-board')!.getBoundingClientRect();
      return document.elementFromPoint(r.left + 20, r.top + 20)!;
    };
    expect(hit().closest('cg-board')).not.toBeNull();
    board.pendingPromotion = { orig: 'h7' as Key, dest: 'h8' as Key };
    (board as unknown as { cdr: { markForCheck(): void } }).cdr.markForCheck();
    fixture.detectChanges();
    expect(hit().classList).toContain('promotion-backdrop');
  });

  it('UI-Größe 150 %: Auflagen bleiben auf dem Brett (1.120.2: um die Hälfte zu groß)', async () => {
    const root = document.documentElement;
    root.style.zoom = '1.5'; root.style.setProperty('--rh-ui-zoom', '1.5');
    const style = document.createElement('style');
    style.textContent = 'cg-container { zoom: calc(1 / 1.5); }';      // wie core/ui-scale.ts setZoom
    document.head.appendChild(style);
    try {
      const fixture = TestBed.createComponent(SizeHost);
      fixture.componentInstance.width.set(303);
      fixture.autoDetectChanges();
      await frames(4);
      const r = (sel: string) => (fixture.nativeElement as HTMLElement).querySelector(sel)!.getBoundingClientRect();
      expect(Math.abs(r('app-board-overlay').width - r('cg-board').width)).toBeLessThan(0.5);
      expect(Math.abs(r('app-board-overlay').height - r('cg-board').height)).toBeLessThan(0.5);
    } finally {
      root.style.zoom = ''; root.style.removeProperty('--rh-ui-zoom'); style.remove();
    }
  });

  it('Trainingsmodus: das getippte Feld ist das gezeichnete, der Rand neben dem Brett keines', async () => {
    const fixture = TestBed.createComponent(SizeHost);
    fixture.autoDetectChanges();
    await frames(3);
    const board = fixture.debugElement.query(By.directive(PuzzleBoardComponent)).componentInstance as PuzzleBoardComponent;
    const cg = (fixture.nativeElement as HTMLElement).querySelector('cg-board')!.getBoundingClientRect();
    const keyAt = (x: number, y: number) => (board as unknown as { keyFromPointer(ev: PointerEvent): Key | null })
      .keyFromPointer(new PointerEvent('pointerdown', { clientX: cg.left + x, clientY: cg.top + y }));
    expect(keyAt(cg.width * 7 / 8 + 2, cg.height * 7 / 8 + 2)).toBe('h1' as Key);
    expect(keyAt(cg.width + 3, 20)).toBeNull();
  });
});

describe('PuzzleBoardComponent: Vorzug und Brett-Epoche', () => {
  function premoved() {
    const comp = newBoard();
    const cancelPremove = jasmine.createSpy('cancelPremove');
    (comp as unknown as { ground: unknown }).ground = {
      set: () => {}, setAutoShapes: () => {}, setShapes: () => {}, selectSquare: () => {}, cancelPremove,
      state: { premovable: {}, pieces: new Map(), drawable: { autoShapes: [] }, selected: undefined },
    };
    return { comp, cancelPremove };
  }

  it('neue Epoche verwirft den vorgemerkten Zug, bevor das Brett wieder Züge annimmt', () => {
    const { comp, cancelPremove } = premoved();
    comp.premovable = false;
    comp.ngOnChanges({ premoveKey: new SimpleChange(1, 2, false), premovable: new SimpleChange(true, false, false) });
    expect(cancelPremove).toHaveBeenCalled();
  });

  it('gleiche Epoche und erstes Binden lassen ihn stehen', () => {
    const { comp, cancelPremove } = premoved();
    comp.ngOnChanges({ premoveKey: new SimpleChange(undefined, 1, true) });
    comp.ngOnChanges({ fen: new SimpleChange(undefined, comp.fen, false) });
    expect(cancelPremove).not.toHaveBeenCalled();
  });
});
