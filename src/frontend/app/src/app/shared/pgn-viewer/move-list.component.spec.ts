import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { Chess } from 'chess.js';
import { MoveListCommentSegment, MoveListComponent } from './move-list.component';
import { parseGameVariations, parsePgnTextWithSource } from './pgn-parser';
import { setSanNotation } from '../chess/san-notation';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { mountWithComponentStyles, setDarkTheme, textContrast } from '../../testing/contrast';

function build(component: MoveListComponent, fen: string, sans: string[]) {
  const chess = new Chess(fen);
  sans.forEach(s => chess.move(s));
  component.moves = chess.history({ verbose: true });
  (component as unknown as { buildPairs: () => void }).buildPairs();
}

describe('MoveListComponent numbering', () => {
  let component: MoveListComponent;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [MoveListComponent] });
    component = TestBed.createComponent(MoveListComponent).componentInstance;
  });

  it('numbers a normal white-to-move game as N. white black', () => {
    build(component, 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', ['e4', 'e5', 'Nf3']);
    expect(component.movePairs[0]).toEqual(jasmine.objectContaining({ number: 1, white: 'e4', black: 'e5' }));
    expect(component.movePairs[1]).toEqual(jasmine.objectContaining({ number: 2, white: 'Nf3' }));
    expect(component.movePairs[1].black).toBeUndefined();
  });

  it('numbers a black-to-move start as "N... black" (not white)', () => {
    // FEN: Schwarz am Zug, Vollzug 1
    build(component, 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1', ['e5', 'Nf3']);
    expect(component.movePairs[0]).toEqual(jasmine.objectContaining({ number: 1, black: 'e5' }));
    expect(component.movePairs[0].white).toBeUndefined();
    expect(component.movePairs[1]).toEqual(jasmine.objectContaining({ number: 2, white: 'Nf3' }));
  });
});

describe('MoveListComponent Kommentare', () => {
  const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

  function render(comments: { [i: number]: string }, segments: any = null) {
    TestBed.configureTestingModule({ imports: [MoveListComponent] });
    const fixture = TestBed.createComponent(MoveListComponent);
    const chess = new Chess(START_FEN);
    ['e4', 'e6', 'Nf3', 'd5'].forEach(s => chess.move(s));
    fixture.componentRef.setInput('moves', chess.history({ verbose: true }));
    fixture.componentRef.setInput('comments', comments);
    fixture.componentRef.setInput('commentSegments', segments);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const rowText = (r: Element) => r.classList.contains('move-row')
      ? Array.from(r.children).map(c => c.textContent!.trim()).filter(t => t).join(' ')
      : r.textContent!.replace(/\s+/g, ' ').trim();
    return { fixture, el, rows: () => Array.from(el.querySelectorAll('.move-row, .comment-row')).map(rowText) };
  }

  it('zeigt die Einleitung vor dem ersten Zug', () => {
    const { rows } = render({ [-1]: 'Willkommen' });
    expect(rows()[0]).toBe('Willkommen');
  });

  it('zeigt beide Kommentare eines Zugpaars — Schwarz rückt in eine eigene Zeile', () => {
    const { rows } = render({ 0: 'Weiß', 1: 'Schwarz' });
    expect(rows()).toEqual(['1. e4', 'Weiß', '1. e6', 'Schwarz', '2. Nf3 d5']);
  });

  it('macht Züge anklickbar, wenn Stücke übergeben werden, und meldet den Klick', () => {
    const seg = { move: '2.d4', fen: 'x', from: 'd2', to: 'd4' };
    const { fixture, el } = render({ [-1]: 'dass er 2.d4 spielt' },
      { [-1]: [{ text: 'dass er ' }, seg, { text: ' spielt' }] });
    const clicked: unknown[] = [];
    fixture.componentInstance.commentMoveClicked.subscribe(s => clicked.push(s));

    const chip = el.querySelector('.comment-row .cmt-move') as HTMLButtonElement;
    expect(chip.textContent!.trim()).toBe('2.d4');
    chip.click();

    expect(clicked).toEqual([seg]);
  });
});

describe('MoveListComponent: aktiver Zug scrollt nur die Zugliste, nie die Seite', () => {
  const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  // 40 Halbzüge — genug Zeilen, dass ein 60-px-Kasten überläuft.
  const SANS = ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7', 'Re1', 'b5', 'Bb3', 'd6', 'c3', 'O-O',
    'h3', 'Nb8', 'd4', 'Nbd7', 'Nbd2', 'Bb7', 'Bc2', 'Re8', 'Nf1', 'Bf8', 'Ng3', 'g6', 'a4', 'c5', 'd5', 'c4', 'Bg5', 'h6',
    'Be3', 'Nc5', 'Qd2', 'h5', 'Bg5', 'Be7'];
  let wrapper: HTMLElement;
  let filler: HTMLElement;
  let scrolled: Element[];

  function render(wrapperStyle: string) {
    TestBed.configureTestingModule({ imports: [MoveListComponent] });
    const fixture = TestBed.createComponent(MoveListComponent);
    // Die Seite ist lang und die Zugliste steht weit unten — so wie am Handy unter dem Brett.
    filler = document.createElement('div');
    filler.style.height = '3000px';
    wrapper = document.createElement('div');
    wrapper.setAttribute('style', wrapperStyle);
    wrapper.appendChild(fixture.nativeElement);
    document.body.appendChild(filler);
    document.body.appendChild(wrapper);
    const chess = new Chess(START_FEN);
    SANS.forEach(s => chess.move(s));
    fixture.componentRef.setInput('moves', chess.history({ verbose: true }));
    fixture.componentRef.setInput('currentMoveIndex', -1);
    fixture.detectChanges();
    tick();   // der Scroll-Timer des Startzustands (kein aktiver Zug) läuft ab, bevor gezählt wird
    return fixture;
  }

  beforeEach(() => {
    window.scrollTo(0, 0);
    scrolled = [];
    // Der Ersatz scrollt wirklich (ohne „smooth"), damit ein zweiter Aufruf nichts mehr zu tun hätte.
    spyOn(Element.prototype, 'scrollTo').and.callFake(function (this: Element, opts?: ScrollToOptions | number) {
      scrolled.push(this);
      if (typeof opts === 'object' && opts?.top != null) this.scrollTop = opts.top;
    });
    spyOn(Element.prototype, 'scrollIntoView');
  });

  afterEach(() => { wrapper?.remove(); filler?.remove(); });

  it('scrollt den umgebenden Kasten zum aktiven Zug — ohne scrollIntoView, die Seite bleibt stehen', fakeAsync(() => {
    const fixture = render('height: 60px; overflow-y: auto');
    fixture.componentRef.setInput('currentMoveIndex', SANS.length - 1);
    fixture.detectChanges();
    tick();

    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
    expect(scrolled.length).toBe(1);
    expect(wrapper.contains(scrolled[0])).toBeTrue();
    expect(scrolled[0]).not.toBe(document.documentElement);
    expect((scrolled[0] as HTMLElement).scrollTop).toBeGreaterThan(0);
    expect(window.scrollY).toBe(0);
  }));

  it('erster Aufbau springt zum aktiven Zug, späteres Blättern läuft weich (d16-t-live-vollbild-zugliste-am-anfang)', fakeAsync(() => {
    const behaviors = () => (Element.prototype.scrollTo as unknown as jasmine.Spy).calls.allArgs().map(a => (a[0] as ScrollToOptions).behavior);
    const chess = new Chess(START_FEN);
    SANS.forEach(s => chess.move(s));
    wrapper = document.createElement('div');
    wrapper.setAttribute('style', 'height: 60px; overflow-y: auto');
    document.body.appendChild(wrapper);
    TestBed.configureTestingModule({ imports: [MoveListComponent] });
    const fixture = TestBed.createComponent(MoveListComponent);
    wrapper.appendChild(fixture.nativeElement);
    fixture.componentRef.setInput('moves', chess.history({ verbose: true }));
    fixture.componentRef.setInput('currentMoveIndex', SANS.length - 1);
    fixture.detectChanges();
    tick();
    expect(behaviors()).toEqual(['instant']);
    fixture.componentRef.setInput('currentMoveIndex', 0);
    fixture.detectChanges();
    tick();
    expect(behaviors()).toEqual(['instant', 'smooth']);
  }));

  it('ohne scrollbaren Kasten (nur die Seite könnte scrollen) passiert gar nichts', fakeAsync(() => {
    const fixture = render('');
    fixture.componentRef.setInput('currentMoveIndex', SANS.length - 1);
    fixture.detectChanges();
    tick();

    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
    expect(scrolled.length).toBe(0);
    expect(window.scrollY).toBe(0);
  }));
});

// Codereview F8-018: Die Züge waren <span (click)> ohne Rolle, ohne tabindex, ohne Tastatur — per Tastatur oder
// Screenreader ließ sich kein bestimmter Zug anspringen. Jetzt Knöpfe (Tab + Enter/Leertaste nativ), der aktive mit
// aria-current, optisch wie vorher.
describe('MoveListComponent Tastatur (F8-018)', () => {
  function render(current: number) {
    TestBed.configureTestingModule({ imports: [MoveListComponent] });
    const fixture = TestBed.createComponent(MoveListComponent);
    const chess = new Chess();
    ['e4', 'e5', 'Nf3'].forEach(s => chess.move(s));
    fixture.componentRef.setInput('moves', chess.history({ verbose: true }));
    fixture.componentRef.setInput('currentMoveIndex', current);
    fixture.detectChanges();
    return fixture;
  }

  it('Züge sind Knöpfe, der aktive trägt aria-current, ein Klick meldet seinen Index', () => {
    const fixture = render(1);
    const el = fixture.nativeElement as HTMLElement;
    const moves = Array.from(el.querySelectorAll('.move')) as HTMLElement[];
    expect(moves.map(m => m.textContent!.trim())).toEqual(['e4', 'e5', 'Nf3']);
    for (const m of moves) {
      expect(m.tagName).toBe('BUTTON');
      expect(m.getAttribute('type')).toBe('button');
    }
    expect(moves.map(m => m.getAttribute('aria-current'))).toEqual([null, 'true', null]);

    const clicked: number[] = [];
    fixture.componentInstance.moveClicked.subscribe(i => clicked.push(i));
    (moves[2] as HTMLButtonElement).click();
    expect(clicked).toEqual([2]);
  });

  it('sieht aus wie vorher: kein Knopf-Rahmen, linksbündig, Schrift der Zugliste', () => {
    const el = render(-1).nativeElement as HTMLElement;
    const move = el.querySelector('.move') as HTMLElement;
    const cs = getComputedStyle(move);
    expect(cs.borderTopWidth).toBe('0px');
    expect(cs.textAlign).toBe('left');
    expect(cs.fontFamily).toBe(getComputedStyle(el.querySelector('.move-list')!).fontFamily);
    expect(cs.backgroundColor).toBe('rgba(0, 0, 0, 0)');
  });
});

// Codereview F8-018, Nacharbeit: Ein Mausklick ließ den Fokus auf dem Zug-Knopf liegen; die nächste Pfeiltaste machte
// dort einen Fokusring sichtbar, der stehen blieb, während die Markierung weiterwanderte — und Leertaste/Enter lösten
// den alten Zug erneut aus. Jetzt folgt der Fokus dem aktiven Zug, ein Zeiger-Klick lässt ihn gar nicht liegen.
describe('MoveListComponent Fokus folgt dem aktiven Zug (F8-018)', () => {
  let outside: HTMLButtonElement | undefined;

  function render(current: number) {
    TestBed.configureTestingModule({ imports: [MoveListComponent] });
    const fixture = TestBed.createComponent(MoveListComponent);
    const chess = new Chess();
    ['e4', 'e5', 'Nf3'].forEach(s => chess.move(s));
    fixture.componentRef.setInput('moves', chess.history({ verbose: true }));
    fixture.componentRef.setInput('currentMoveIndex', current);
    fixture.detectChanges();
    tick();
    const el = fixture.nativeElement as HTMLElement;
    const moves = () => Array.from(el.querySelectorAll('.move')) as HTMLButtonElement[];
    const goTo = (i: number) => { fixture.componentRef.setInput('currentMoveIndex', i); fixture.detectChanges(); tick(); };
    return { fixture, el, moves, goTo };
  }

  afterEach(() => outside?.remove());

  it('blättert man mit fokussiertem Zug weiter, wandert der Fokus auf den neuen aktiven Zug', fakeAsync(() => {
    const { el, moves, goTo } = render(0);
    moves()[0].focus();
    expect(document.activeElement).toBe(moves()[0]);

    goTo(2);

    const current = el.querySelector('.move[aria-current="true"]');
    expect(current?.textContent?.trim()).toBe('Nf3');
    expect(document.activeElement).toBe(current);
  }));

  it('Fokus außerhalb der Zugliste bleibt, wo er ist', fakeAsync(() => {
    const { goTo } = render(0);
    outside = document.createElement('button');
    document.body.appendChild(outside);
    outside.focus();

    goTo(2);

    expect(document.activeElement).toBe(outside);
  }));

  it('ein Zeiger-Klick lässt den Fokus nicht auf dem Zug liegen, Enter/Leertaste (detail 0) schon', fakeAsync(() => {
    const { fixture, moves } = render(-1);
    const clicked: number[] = [];
    fixture.componentInstance.moveClicked.subscribe(i => clicked.push(i));

    // Maus/Touch: der Browser fokussiert den Knopf beim Drücken, der Klick trägt detail ≥ 1.
    moves()[1].focus();
    moves()[1].dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    expect(clicked).toEqual([1]);
    expect(document.activeElement).not.toBe(moves()[1]);

    // Tastatur: Enter/Leertaste auf einem Knopf lösen einen Klick mit detail 0 aus — der Fokus bleibt.
    moves()[2].focus();
    moves()[2].dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }));
    expect(clicked).toEqual([1, 2]);
    expect(document.activeElement).toBe(moves()[2]);
  }));
});

// F8-018 (Entscheidung 25.10.): die Zugliste ist EINE Tab-Station (roving tabindex) — Pfeiltasten wandern von Zug zu Zug,
// Enter/Leertaste wählt; Liste und Züge als listbox/option.
describe('MoveListComponent Tastatur (F8-018)', () => {
  function render(current: number) {
    TestBed.configureTestingModule({ imports: [MoveListComponent] });
    const fixture = TestBed.createComponent(MoveListComponent);
    const chess = new Chess();
    ['e4', 'e5', 'Nf3', 'Nc6'].forEach(s => chess.move(s));
    fixture.componentRef.setInput('moves', chess.history({ verbose: true }));
    fixture.componentRef.setInput('currentMoveIndex', current);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const moves = () => Array.from(el.querySelectorAll('.move')) as HTMLButtonElement[];
    const key = (k: string) => {
      const ev = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
      document.activeElement!.dispatchEvent(ev);
      fixture.detectChanges();
      return ev;
    };
    return { fixture, el, moves, key };
  }

  it('listbox mit options, der aktive ist ausgewählt und die einzige Tab-Station', () => {
    const { el, moves } = render(1);
    expect(el.querySelector('.move-list')!.getAttribute('role')).toBe('listbox');
    expect(moves().every(m => m.getAttribute('role') === 'option')).toBeTrue();
    expect(moves().map(m => m.getAttribute('aria-selected'))).toEqual(['false', 'true', 'false', 'false']);
    expect(moves().map(m => m.getAttribute('tabindex'))).toEqual(['-1', '0', '-1', '-1']);
  });

  it('ohne aktiven Zug ist der erste die Tab-Station', () => {
    const { moves } = render(-1);
    expect(moves().map(m => m.getAttribute('tabindex'))).toEqual(['0', '-1', '-1', '-1']);
  });

  it('Pfeiltasten und Pos1/Ende wandern, ohne zu wählen; die Taste geht nicht an die Seite; Enter wählt', () => {
    const { fixture, moves, key } = render(0);
    const clicked: number[] = [];
    fixture.componentInstance.moveClicked.subscribe(i => clicked.push(i));
    const page = jasmine.createSpy('keydown am body');
    document.body.addEventListener('keydown', page);
    try {
      moves()[0].focus();
      const ev = key('ArrowRight');
      expect(ev.defaultPrevented).toBeTrue();
      expect(document.activeElement).toBe(moves()[1]);
      expect(moves().map(m => m.getAttribute('tabindex'))).toEqual(['-1', '0', '-1', '-1']);
      key('ArrowDown');
      expect(document.activeElement).toBe(moves()[2]);
      key('ArrowLeft');
      key('ArrowUp');
      expect(document.activeElement).toBe(moves()[0]);
      key('ArrowLeft');                                               // am Anfang bleibt es beim ersten Zug
      expect(document.activeElement).toBe(moves()[0]);
      key('End');
      expect(document.activeElement).toBe(moves()[3]);
      key('Home');
      expect(document.activeElement).toBe(moves()[0]);
      key('End');
    } finally {
      document.body.removeEventListener('keydown', page);
    }
    expect(page).not.toHaveBeenCalled();
    expect(clicked).toEqual([]);                                      // wandern wählt nicht
    // Enter/Leertaste auf dem Knopf = Klick mit detail 0
    moves()[3].dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }));
    expect(clicked).toEqual([3]);
    expect(document.activeElement).toBe(moves()[3]);
  });

  it('andere Tasten bleiben unberührt', () => {
    const { moves, key } = render(0);
    moves()[0].focus();
    expect(key('a').defaultPrevented).toBeFalse();
  });

  it('sichtbarer Fokus: Umriss in der Schriftfarbe', () => {
    const css = ((MoveListComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('\n').replace(/\s+/g, ' ');
    expect(css).toMatch(/\.move(\[[^\]]*\])?:focus-visible[^{]*\{ ?outline: 2px solid currentColor/);
  });
});

// 0.836.0: Zeichen der Engine-Auswertung hinter den Zügen — anklickbar ist weiter der ganze Zug.
describe('MoveListComponent Zeichen', () => {
  it('zeigt das Zeichen hinter genau dem markierten Zug, mit Farbe und Tooltip', () => {
    TestBed.configureTestingModule({ imports: [MoveListComponent] });
    const fixture = TestBed.createComponent(MoveListComponent);
    const chess = new Chess();
    ['e4', 'e5', 'Qh5', 'Nc6'].forEach(s => chess.move(s));
    fixture.componentRef.setInput('moves', chess.history({ verbose: true }));
    fixture.componentRef.setInput('marks', { 2: { symbol: '?!', color: 'rgb(1, 2, 3)', label: 'Inaccuracy' } });
    fixture.detectChanges();
    const moves = Array.from(fixture.nativeElement.querySelectorAll('button.move')) as HTMLElement[];
    const marks = fixture.nativeElement.querySelectorAll('.mark') as NodeListOf<HTMLElement>;
    expect(marks.length).toBe(1);
    expect(moves[2].querySelector('.mark')).toBe(marks[0]);
    expect(marks[0].textContent!.trim()).toBe('?!');
    expect(marks[0].style.background).toContain('rgb(1, 2, 3)');
    expect(marks[0].getAttribute('title')).toBe('Inaccuracy');

    // Schrift je Schildfarbe: Gelb (Ungenauigkeit) schwarz, Rot (grober Fehler) weiß
    expect(fixture.componentInstance.markText('#f7c631')).toBe('#000');
    expect(fixture.componentInstance.markText('#ca3431')).toBe('#fff');

    fixture.componentRef.setInput('marks', {});
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('.mark').length).toBe(0);
  });
});

describe('MoveListComponent Uhr (1.015.0, Zeit für den Zug seit 1.078.0)', () => {
  it('zeigt die Zeit für den Zug klein am Zug, die Restzeit im Tooltip', () => {
    TestBed.configureTestingModule({ imports: [MoveListComponent] });
    const fixture = TestBed.createComponent(MoveListComponent);
    const chess = new Chess();
    ['e4', 'e5', 'Nf3'].forEach(s => chess.move(s));
    fixture.componentRef.setInput('moves', chess.history({ verbose: true }));
    fixture.componentRef.setInput('clocks', { 0: 5340, 2: 4860 });
    fixture.detectChanges();
    const clk = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.move .clk')).map(e => e.textContent!.trim());
    // notierte Minuten, klassisch angenommen: 1. e4 90:00 + 0:30 − 89:30 = 1:00; 2. Nf3 89:00 + 0:30 − 81:00 = 8:30
    expect(clk).toEqual(['1:00', '8:30']);
  });

  it('nimmt den TimeControl der Partie: sekundengenaue Uhren ohne Glättung', () => {
    TestBed.configureTestingModule({ imports: [MoveListComponent] });
    const fixture = TestBed.createComponent(MoveListComponent);
    const chess = new Chess();
    ['e4', 'e5', 'Nf3', 'Nc6'].forEach(s => chess.move(s));
    fixture.componentRef.setInput('moves', chess.history({ verbose: true }));
    fixture.componentRef.setInput('clocks', { 0: 180, 1: 180, 2: 175, 3: 177 });
    fixture.componentRef.setInput('timeControl', '180+2');
    fixture.detectChanges();
    const clk = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.move .clk')).map(e => e.textContent!.trim());
    expect(clk).toEqual(['0:00', '0:00', '0:07', '0:05']);
  });
});

describe('MoveListComponent Varianten als Baum (1.051.1)', () => {
  // Auszug aus einer gemeldeten Datei (Modern 4… c5): drei Ebenen, Kommentar zwischen Zügen, [%cal] am Zug.
  const PGN = '[Event "x"]\r\n[Result "*"]\r\n\r\n1.d4 g6 2.c4 Bg7 3.Nf3 d6 ( 3...c5 4.d5 ( 4.e4 cxd4 ( 4...Qa5+ 5.Bd2 '
    + '{Beispielvariante:} 5...Qb6 ) 5.Nxd4 ) 4...Bxb2 {[%cal Gb2a1]} ) 4.Nc3 *';

  function render(width = 390) {
    TestBed.configureTestingModule({ imports: [MoveListComponent] });
    const fixture = TestBed.createComponent(MoveListComponent);
    const [p] = parsePgnTextWithSource(PGN);
    fixture.componentRef.setInput('moves', p.game.moves);
    fixture.componentRef.setInput('comments', p.game.comments);
    fixture.componentRef.setInput('variations', parseGameVariations(p.raw, p.game));
    const el = fixture.nativeElement as HTMLElement;
    el.style.display = 'block';
    el.style.width = width + 'px';
    document.body.appendChild(el);
    mounted.push(el);
    fixture.detectChanges();
    return { fixture, el };
  }

  const mounted: HTMLElement[] = [];
  afterEach(() => mounted.splice(0).forEach(n => n.remove()));

  it('zeigt jede Ebene als eigene eingerückte Zeile, alle Züge als Knöpfe, Kommentar als Kommentar', () => {
    const { el } = render();
    const block = el.querySelector('.var-block')!;
    expect(block).toBeTruthy();
    const top = block.querySelector(':scope > .var-line')!;
    const lvl2 = top.querySelector(':scope > .var-nested')!;
    const lvl3 = lvl2.querySelector(':scope > .var-nested')!;
    expect(lvl3).toBeTruthy();
    const movesOf = (n: Element) => Array.from(n.querySelectorAll(':scope > .var-move')).map(b => b.textContent!.trim());
    expect(movesOf(top)).toEqual(['3...c5', '4.d5', '4...Bxb2']);
    expect(movesOf(lvl2)).toEqual(['4.e4', 'cxd4', '5.Nxd4']);
    expect(movesOf(lvl3)).toEqual(['4...Qa5+', '5.Bd2', '5...Qb6']);
    expect(lvl3.querySelector('.var-cmt')!.textContent).toBe('Beispielvariante:');
    expect(el.textContent).not.toContain('%cal');
    // Die Variante zu 3…d6 steht unter der Zeile „3. Sf3 d6“ (Schwarz-Zug) — nicht als Kommentartext.
    expect(el.querySelectorAll('.comment-row').length).toBe(0);
  });

  it('ein Klick auf einen tiefen Variantenzug meldet Stellung, Felder und Pfeile', () => {
    const { fixture, el } = render();
    const got: MoveListCommentSegment[] = [];
    fixture.componentInstance.commentMoveClicked.subscribe(s => got.push(s));
    const btns = Array.from(el.querySelectorAll<HTMLButtonElement>('.var-move'));
    btns.find(b => b.textContent!.trim() === '5...Qb6')!.click();
    btns.find(b => b.textContent!.trim() === '4...Bxb2')!.click();
    fixture.detectChanges();
    expect(got[0]).toEqual(jasmine.objectContaining({ move: 'Qb6', from: 'a5', to: 'b6' }));
    expect(got[0].fen!.split(' ')[1]).toBe('w');
    expect(got[1].arrows).toEqual([{ from: 'b2', to: 'a1', brush: 'green' }]);
    expect(el.querySelector('.var-move.active')!.textContent!.trim()).toBe('4...Bxb2');
  });

  it('Handy-Breite: lange Varianten brechen um, kein waagrechter Überlauf', () => {
    const { el } = render(320);
    const block = el.querySelector<HTMLElement>('.var-block')!;
    expect(block.scrollWidth).toBeLessThanOrEqual(block.clientWidth);
    expect(el.querySelector<HTMLElement>('.move-list')!.scrollWidth).toBeLessThanOrEqual(320);
  });
});

describe('MoveListComponent Vorleser bei Figurensymbolen', () => {
  afterEach(() => setSanNotation('language'));

  function render() {
    TestBed.configureTestingModule({ imports: [MoveListComponent] });
    const fixture = TestBed.createComponent(MoveListComponent);
    const chess = new Chess();
    ['e4', 'e6', 'Nf3'].forEach(s => chess.move(s));
    fixture.componentRef.setInput('moves', chess.history({ verbose: true }));
    fixture.componentRef.setInput('marks', { 2: { symbol: '!', color: '#00ff00' } });
    fixture.detectChanges();
    return () => (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('.move[data-index="2"]')!;
  }

  it('Vorgabe: kein aria-label am Zugknopf', () => {
    const knight = render();
    expect(knight().hasAttribute('aria-label')).toBeFalse();
  });

  it('Figurensymbole: sichtbar das Symbol, vorgelesen der Buchstabe samt Zeichen', () => {
    setSanNotation('figurine');
    const knight = render();
    expect(knight().textContent).toContain('♘f3');
    expect(knight().getAttribute('aria-label')).toBe('Nf3!');
  });
});

describe('MoveListComponent Design-Durchsicht d15', () => {
  const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

  function render(inputs: Record<string, unknown>, lang?: string) {
    TestBed.configureTestingModule({ imports: [MoveListComponent], providers: [provideTranslateService({ fallbackLang: 'en' })] });
    if (lang) TestBed.inject(TranslateService).use(lang);
    const fixture = TestBed.createComponent(MoveListComponent);
    const chess = new Chess(START_FEN);
    ['e4', 'e6', 'Nf3', 'd5'].forEach(s => chess.move(s));
    fixture.componentRef.setInput('moves', chess.history({ verbose: true }));
    for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  it('Grundstellung: keine Zeile aktiv, auch nicht die mit nur einem schwarzen Zug', () => {
    const { fixture, el } = render({ comments: { 0: 'Kommentar' }, currentMoveIndex: -1 });
    expect(el.querySelectorAll('.row-active').length).toBe(0);
    fixture.componentRef.setInput('currentMoveIndex', 1);
    fixture.detectChanges();
    expect(el.querySelectorAll('.row-active').length).toBe(1);
    expect(el.querySelector('.row-active')!.textContent).toContain('e6');
  });

  it('Zugschild im Kommentar in der Notation der Oberfläche; der Klick meldet das Stück unverändert', () => {
    const seg = { move: '3.Nf3', fen: 'x', from: 'g1', to: 'f3' };
    for (const [lang, shown] of [['de', '3.Sf3'], ['en', '3.Nf3']]) {
      const { fixture, el } = render({ comments: { 0: 'x' }, commentSegments: { 0: [seg] } }, lang);
      const clicked: unknown[] = [];
      fixture.componentInstance.commentMoveClicked.subscribe(s => clicked.push(s));
      const chip = el.querySelector<HTMLButtonElement>('.cmt-move')!;
      expect(chip.textContent!.trim()).toBe(shown);
      chip.click();
      expect(clicked).toEqual([seg]);
      TestBed.resetTestingModule();
    }
  });

  it('Zugnummern haben hell und dunkel mindestens 4,5:1', () => {
    for (const dark of [false, true]) {
      const was = setDarkTheme(dark);
      const cleanup = mountWithComponentStyles(MoveListComponent, '<div class="move-row"><span class="move-number">1.</span></div>',
        'var(--mat-sys-surface-container-low)');
      try {
        expect(textContrast(document.querySelector('.move-row > .move-number')!)).withContext(dark ? 'dunkel' : 'hell').toBeGreaterThanOrEqual(4.5);
      } finally { cleanup(); setDarkTheme(was); }
    }
  });

  it('Weiterscroll-Schatten nur auf Wunsch', () => {
    const { fixture, el } = render({});
    expect(el.querySelector('.move-list')!.classList).not.toContain('rh-scroll-hint-y');
    fixture.componentRef.setInput('scrollHint', true);
    fixture.detectChanges();
    expect(el.querySelector('.move-list')!.classList).toContain('rh-scroll-hint-y');
  });
});
