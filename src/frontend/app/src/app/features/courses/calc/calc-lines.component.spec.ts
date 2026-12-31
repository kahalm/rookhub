import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { CalcLinesComponent } from './calc-lines.component';
import { addMove, createTree, setComment } from './calc-tree.util';

const START = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4';

function mv(san: string, uci: string) {
  return { san, uci, fen: `fen-${uci}` };
}

describe('CalcLinesComponent', () => {
  it('creates (template AOT-compiles + DI resolves)', async () => {
    await TestBed.configureTestingModule({
      imports: [CalcLinesComponent],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const fixture = TestBed.createComponent(CalcLinesComponent);
    fixture.componentInstance.tree = createTree(START);
    fixture.componentInstance.startFen = START;
    fixture.detectChanges();
    expect(fixture.componentInstance).toBeTruthy();
  });

  it('readOnly: Linien und Analysieren, sonst nichts zum Bedienen', async () => {
    await TestBed.configureTestingModule({
      imports: [CalcLinesComponent],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const fixture = TestBed.createComponent(CalcLinesComponent);
    const tree = createTree(START);
    addMove(tree, tree.rootId, mv('Nxe5', 'f3e5'));
    fixture.componentRef.setInput('tree', tree);
    fixture.componentRef.setInput('startFen', START);
    const usable = () => [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')].filter(b => !b.disabled).length;
    tree.nodes[1].evaluation = '⯹';
    fixture.detectChanges();
    expect(getComputedStyle((fixture.nativeElement as HTMLElement).querySelector('.cl-eval')!).fontFamily).toContain('RookHub Symbols');
    expect(usable()).toBeGreaterThan(3);
    fixture.componentRef.setInput('readOnly', true);
    fixture.detectChanges();
    expect(usable()).toBe(1);
    expect(fixture.nativeElement.textContent).toContain('e5');
  });
});

describe('CalcLinesComponent Darstellung', () => {
  function make() {
    // Translate-Stub liefert den Schlüssel zurück — reicht für Darstellung + Symbol-Namen.
    const c = TestBed.runInInjectionContext(() => new CalcLinesComponent({ instant: (k: string) => k } as never));
    c.tree = createTree(START);
    c.startFen = START;
    return c;
  }

  it('numbers the first ply and hides the number for black mid-line', () => {
    const c = make();
    expect(c.prefixFor(0)).toBe('4.');
    expect(c.prefixFor(1)).toBe('');
    expect(c.prefixFor(2)).toBe('5.');
  });

  it('marks the line the cursor sits on as active', () => {
    const c = make();
    const a = addMove(c.tree, c.tree.rootId, mv('Nxe5', 'f3e5'));
    const b = addMove(c.tree, a.id, mv('Nxe5', 'c6e5'));
    const other = addMove(c.tree, c.tree.rootId, mv('d4', 'd2d4'));
    const [first, second] = c.allLines;

    c.cursorId = b.id;
    expect(c.isActiveLine(first)).toBeTrue();
    expect(c.isActiveLine(second)).toBeFalse();

    c.cursorId = other.id;
    expect(c.isActiveLine(second)).toBeTrue();
  });

  it('exposes the leaf comment as the line comment', () => {
    const c = make();
    const a = addMove(c.tree, c.tree.rootId, mv('Nxe5', 'f3e5'));
    setComment(c.tree, a.id, 'gewinnt einen Bauern');
    expect(c.leafComment(c.allLines[0])).toBe('gewinnt einen Bauern');
  });

  it('toggles the comment editor and emits the edited text', () => {
    const c = make();
    const a = addMove(c.tree, c.tree.rootId, mv('Nxe5', 'f3e5'));
    setComment(c.tree, a.id, 'alt');
    const emitted: { nodeId: number; text: string }[] = [];
    c.commentChanged.subscribe(e => emitted.push(e));

    c.toggleComment(a.id);
    expect(c.editingLeafId).toBe(a.id);
    expect(c.draftComment).toBe('alt');       // bestehender Kommentar wird vorbelegt

    c.draftComment = 'neu';
    c.commitComment(a.id);
    expect(emitted).toEqual([{ nodeId: a.id, text: 'neu' }]);
    expect(c.editingLeafId).toBeNull();

    c.toggleComment(a.id);
    c.toggleComment(a.id);                    // zweiter Klick schließt wieder
    expect(c.editingLeafId).toBeNull();
  });

  it('hebt die Linien unter dem festgelegten ersten Zug hervor — über UCI, nicht über die Id', () => {
    const c = make();
    const first = addMove(c.tree, c.tree.rootId, mv('Nxe5', 'f3e5'));
    addMove(c.tree, first.id, mv('Nxe5', 'c6e5'));
    const second = addMove(c.tree, first.id, mv('d6', 'd7d6'));   // Abzweigung UNTER der Wahl
    addMove(c.tree, c.tree.rootId, mv('d4', 'd2d4'));             // andere Wahl
    expect(second).toBeTruthy();

    c.chosenUci = 'f3e5';
    const [lineA, lineB, lineC] = c.allLines;
    expect(c.isChosenLine(lineA)).toBeTrue();
    expect(c.isChosenLine(lineB)).toBeTrue();     // Abzweigung zählt zur Festlegung
    expect(c.isChosenLine(lineC)).toBeFalse();

    c.chosenUci = null;
    expect(c.isChosenLine(lineA)).toBeFalse();
  });

  it('gibt den Symbolen in der Notation ihre Bedeutung als natives title', () => {
    // Bewusst `title` statt `matTooltip`: CDK-Overlays hängen am <body> und wären im
    // Brett-Vollbild unsichtbar.
    const c = make();
    expect(c.glyphName('!!')).toBe('calc.glyph.brilliant');
    expect(c.evalName('+−')).toBe('calc.eval.whiteWinning');
    expect(c.evalName('⨀')).toBe('calc.eval.zugzwang');
  });

});

describe('CalcLinesComponent Festlegung (Stern am ersten Zug)', () => {
  async function render(chosenUci: string | null) {
    await TestBed.configureTestingModule({
      imports: [CalcLinesComponent],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const fixture = TestBed.createComponent(CalcLinesComponent);
    const c = fixture.componentInstance;
    c.tree = createTree(START);
    c.startFen = START;
    // Zwei Linien mit DEMSELBEN ersten Zug plus eine dritte mit einem anderen.
    const first = addMove(c.tree, c.tree.rootId, mv('Nxe5', 'f3e5'));
    addMove(c.tree, first.id, mv('Nxe5', 'c6e5'));
    addMove(c.tree, first.id, mv('d6', 'd7d6'));
    addMove(c.tree, c.tree.rootId, mv('d4', 'd2d4'));
    c.chosenUci = chosenUci;
    fixture.detectChanges();
    return { fixture, component: c, el: fixture.nativeElement as HTMLElement, firstId: first.id };
  }

  afterEach(() => TestBed.resetTestingModule());

  it('zeigt den Stern je ERSTEM Zug genau einmal — nicht je Abzweigung', async () => {
    const { el } = await render(null);
    // Drei Linien, aber nur zwei verschiedene erste Züge → zwei Sterne.
    expect(el.querySelectorAll('.cl-line').length).toBe(3);
    expect(el.querySelectorAll('.cl-star').length).toBe(2);
  });

  it('meldet den geklickten ersten Zug und markiert die Festlegung', async () => {
    const { el, component, firstId } = await render('f3e5');
    const emitted: number[] = [];
    component.chooseMove.subscribe(id => emitted.push(id));

    expect(el.querySelectorAll('.cl-star--on').length).toBe(1);
    expect(el.querySelectorAll('.cl-line--chosen').length).toBe(2);   // beide Abzweigungen

    (el.querySelector('.cl-star') as HTMLButtonElement).click();
    expect(emitted).toEqual([firstId]);
  });
});

describe('CalcLinesComponent Leersatz (c2-eb-calc-leersatz-kontrast)', () => {
  it('„Noch keine Linie …“ in on-surface-variant (≥ 4,5:1) statt 45 % der Textfarbe', () => {
    const css = (((CalcLinesComponent as unknown as { ɵcmp: { styles?: string[] } }).ɵcmp.styles) ?? []).join('\n').replace(/%NS%/g, '').replace(/\s/g, '');
    const m = /\.cl-empty(\[[^\]]*\])?\{([^}]*)\}/.exec(css);
    expect(m).not.toBeNull();
    expect(m![2]).toContain('color:var(--mat-sys-on-surface-variant)');
    expect(m![2]).not.toContain('45%');
  });
});
