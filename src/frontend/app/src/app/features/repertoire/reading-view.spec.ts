import { Component, viewChild, signal } from '@angular/core';
import { BoardLayout, BoardLayoutService } from '../../shared/board-layout/board-layout.service';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { ExternalEngineService } from '../analysis/external-engine.service';
import { BOARD_ENGINE_SESSION } from '../games/board-engine.service';
import { LiveEngineSession } from '../games/live-engine-session';
import { ReadingEngineDirective } from '../games/reading-engine.directive';
import { splitLineComment } from './reading-comment.util';
import { PHONE_QUERY } from '../../shared/layout/wide-media';
import { parsePgnTextWithSource } from '../../shared/pgn-viewer/pgn-parser';
import { ReadingCursor } from '../../shared/reading/reading-cursor';
import { inFrame } from '../../testing/phone-frame';
import { READING_FRAME, READING_IN_TEXT_KEY, ReadingViewComponent } from '../../shared/reading/reading-view.component';
import { readingOf } from '../../shared/reading/reading.util';

const PGN = `[Event "x"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 {Der Läufer zielt auf f7.} (3. Bb5 {Spanisch, greift den Springer an, der e5 deckt.} a6 4. Ba4 (4. Bxc6 dxc6) 4... Nf6) 3... Bc5 {Statt 3... Nf6.} *`;

describe('splitLineComment', () => {
  const joined = (text: string) => splitLineComment(text, parsePgnTextWithSource(PGN)[0].game.fens[0], ['e2e4'], 1).map(p => p.text ?? p.move).join('');

  it('ein Umbruch um einen Zug mitten im Satz verschwindet (d16)', () => {
    expect(joined('Weiß hofft, dass er\n2.d4\nspielen kann')).toBe('Weiß hofft, dass er 2.d4 spielen kann');
    expect(joined('Nach dem Zug 2.d4\nsteht er besser')).toBe('Nach dem Zug 2.d4 steht er besser');
  });

  it('Absätze, Überschriften und Zugfolgen behalten ihre Zeilen', () => {
    for (const text of ['Satz.\n\nNeuer Absatz', 'Ein Satz.\n2.d4\nist gut', 'Hauptvariante\n2.d4 ist gut', 'dass er\n\n2.d4\nspielt', 'Die Züge\n1.e4\ne5\n2.Nf3'])
      expect(joined(text)).withContext(text).toBe(text);
  });
});

// Liegt hier und nicht in shared/: geprüft wird mit dem Kommentar-Zerleger der Repertoires.
describe('ReadingViewComponent', () => {
  function make(phone = false, layouts?: object) {
    spyOn(window, 'matchMedia').and.callFake((q: string) => ({ matches: phone && q === PHONE_QUERY, media: q,
      addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
    TestBed.configureTestingModule({
      imports: [ReadingViewComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        ...(layouts ? [{ provide: BoardLayoutService, useValue: layouts }] : [])],
    });
    const cursor = new ReadingCursor();
    const [p] = parsePgnTextWithSource(PGN);
    cursor.load(readingOf(p.game, p.raw));
    const fixture = TestBed.createComponent(ReadingViewComponent);
    fixture.componentRef.setInput('cursor', cursor);
    fixture.componentRef.setInput('split', splitLineComment);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const text = (sel: string) => el.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
    const click = (sel: string) => { el.querySelector<HTMLElement>(sel)!.click(); fixture.detectChanges(); };
    return { fixture, cursor, el, text, click };
  }
  beforeEach(() => localStorage.removeItem(READING_IN_TEXT_KEY));
  afterEach(() => localStorage.removeItem(READING_IN_TEXT_KEY));

  it('breit: der Kommentar zum Zug steht im Kasten, die Notation zeigt nur einen Punkt', () => {
    const { cursor, fixture, el, text } = make();
    cursor.goTo(0, 4);
    fixture.detectChanges();
    expect(text('.comment-box .move')).toBe('3.Bc4');
    expect(text('.comment-box .text')).toBe('Der Läufer zielt auf f7.');
    expect(el.querySelector('.moves-box')!.textContent).not.toContain('zielt auf f7');
    expect(el.querySelector('.m.active .dot')).not.toBeNull();
    expect(el.querySelector('app-bottom-tabs')).toBeNull();
  });

  it('Aufteilung: Kommentar unter dem Brett oder in der mittleren Spalte, ohne Griff', () => {
    const wanted = signal<BoardLayout>('beside');
    const { el, fixture } = make(false, { layout: wanted, available: signal([]) });
    const at = () => el.querySelector('.comment-box')!.closest('.info, .board-col, .middle')!.className;
    expect(at()).toBe('info');
    for (const [layout, place] of [['below', 'board-col'], ['columns', 'middle']] as const) {
      wanted.set(layout);
      fixture.detectChanges();
      expect(at()).toBe(place);
      expect(el.querySelector('app-height-handle')).toBeNull();
    }
  });

  it('blättert mit den gemeinsamen Tasten, auch Umschalt+← und Umschalt+→', () => {
    const { cursor } = make();
    const at = (key: string, shiftKey = false) => { window.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey })); return cursor.index(); };
    expect([at('ArrowRight'), at('ArrowRight', true), at('ArrowLeft'), at('ArrowLeft', true), at('End'), at('Home')]).toEqual([0, 5, 4, -1, 5, -1]);
  });

  it('der Schalter holt die Kommentare in den Text und merkt es sich', () => {
    const { el, click } = make();
    expect(el.querySelector('.beside')!.getAttribute('aria-pressed')).toBe('true');
    expect(el.querySelector('app-height-handle')).not.toBeNull();
    click('.beside');
    expect(el.querySelector('.comment-box')).toBeNull();
    expect(el.querySelector('app-height-handle')).withContext('nichts zu verteilen').toBeNull();
    expect(el.querySelector('.moves-box')!.textContent).toContain('Der Läufer zielt auf f7.');
    expect(el.querySelector('.beside')!.getAttribute('aria-pressed')).toBe('false');
    expect(localStorage.getItem(READING_IN_TEXT_KEY)).toBe('1');
  });

  it('eine Variante ist zugeklappt, öffnet unter ihrem Zug und schließt mit Rückkehr zur Hauptlinie', () => {
    const { cursor, el, text, click } = make();
    expect(el.querySelectorAll('.variation .m').length).toBe(0);
    expect(text('.variation .head b')).toBe('3.Bb5 a6 4.Ba4 Nf6');
    click('.variation .head');
    expect(el.querySelectorAll('.variation').length).toBe(2);
    click('.variation .m');
    expect(cursor.lineId()).toBe(1);
    expect(el.querySelector('.trail.on')).not.toBeNull();
    click('.variation .head');
    expect([cursor.lineId(), cursor.move()?.san]).toEqual([0, 'Bc4']);
    expect(el.querySelectorAll('.variation .m').length).toBe(0);
  });

  it('die farbige Leiste führt eine Ebene zurück', () => {
    const { cursor, fixture, click } = make();
    cursor.open(2);
    fixture.detectChanges();
    click('.trail.on');
    expect([cursor.lineId(), cursor.move()?.san]).toEqual([1, 'Ba4']);
    click('.trail.on');
    expect(cursor.lineId()).toBe(0);
  });

  it('ein Zug im Kommentar zeigt seine Stellung; die Leiste führt zum Zug der Linie zurück', () => {
    const { cursor, fixture, click } = make();
    cursor.last();
    fixture.detectChanges();
    click('.cmt-move');
    expect(cursor.preview()?.lastMove).toEqual(['g8', 'f6']);
    click('.trail.on');
    expect(cursor.position().fen).toBe(cursor.move()!.fen);
  });

  it('↓/↑ gehen durch die Varianten eines Zugs, Esc zurück in die Linie; ohne Variante bleiben die Tasten der Seite', () => {
    const { cursor, fixture } = make();
    const press = (key: string) => { const e = new KeyboardEvent('keydown', { key, cancelable: true }); window.dispatchEvent(e); fixture.detectChanges(); return e.defaultPrevented; };
    cursor.goTo(0, 0);
    expect([press('ArrowDown'), press('ArrowUp'), press('Escape')]).toEqual([false, false, false]);
    cursor.goTo(1, 0); cursor.leave();
    const at = cursor.index();
    expect(press('ArrowDown')).toBeTrue();
    expect(cursor.preview() || cursor.lineId()).toBeTruthy();
    expect([press('Escape'), cursor.lineId(), cursor.index(), cursor.preview()]).toEqual([true, 0, at, null]);
    cursor.last();
    press('ArrowDown');
    expect(cursor.preview()?.lastMove).toEqual(['g8', 'f6']);
    press('ArrowLeft');
    expect([cursor.preview(), cursor.atEnd()]).withContext('vor dem ersten Zug der Variante').toEqual([null, true]);
  });

  it('auch im Text der Notation zeigt ein Zug im Kommentar seine Stellung', () => {
    const { cursor, click } = make();
    click('.beside');
    click('.moves-box .cmt-move');
    expect(cursor.preview()?.lastMove).toEqual(['g8', 'f6']);
  });

  it('ein Feldname im Kommentar ist kein Zug', () => {
    const { cursor, fixture, el, text } = make();
    cursor.open(1);
    fixture.detectChanges();
    expect(text('.comment-box .text')).toBe('Spanisch, greift den Springer an, der e5 deckt.');
    expect(el.querySelector('.comment-box .cmt-move')).toBeNull();
  });

  it('Pfeiltasten blättern, aber nicht aus einem Eingabefeld', () => {
    const { cursor } = make();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    expect(cursor.index()).toBe(0);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'End' }));
    expect(cursor.index()).toBe(5);
    const input = document.body.appendChild(document.createElement('input'));
    try { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true })); } finally { input.remove(); }
    expect(cursor.index()).toBe(5);
  });

  it('Handy: fester Rahmen, Reiter, nur die offene Linie; antippen öffnet eine Variante', () => {
    const { cursor, fixture, el, text, click } = make(true);
    expect(document.body.classList).toContain(READING_FRAME);
    cursor.goTo(0, 4);
    fixture.detectChanges();
    expect(el.querySelector('.moves-box')).toBeNull();
    expect(el.querySelector('.beside')).toBeNull();
    expect(text('.other b')).toBe('3.Bb5 a6 4.Ba4 Nf6');
    click('.other');
    expect(cursor.move()?.san).toBe('Bb5');
    click('.tab-moves');
    expect([...el.querySelectorAll('.m')].map(b => b.firstChild!.textContent!.trim())).toEqual(['Bb5', 'a6', 'Ba4', 'Nf6']);
    expect(el.querySelector('.variation')).toBeNull();
    fixture.destroy();
    expect(document.body.classList).not.toContain(READING_FRAME);
  });

  it('alle Symbolknöpfe der Zugleiste tragen einen Namen', () => {
    const { el } = make();
    expect([...el.querySelectorAll('.nav button')].map(b => b.getAttribute('aria-label')))
      .toEqual(['reading.commentBeside', 'pgnViewer.nav.first (shortcuts.key.Shift+←)', 'pgnViewer.nav.previous (←)', 'pgnViewer.nav.next (→)', 'pgnViewer.nav.last (shortcuts.key.Shift+→)']);
  });

  it('ohne Kommentare entfallen Kasten, Schalter und am Handy der Reiter', () => {
    const { cursor, el, fixture } = make();
    const [p] = parsePgnTextWithSource('[Event "x"]\n\n1. e4 e5 2. Nf3 *');
    cursor.load(readingOf(p.game, p.raw), 1);
    fixture.detectChanges();
    expect([el.querySelector('.comment-box'), el.querySelector('.beside'), el.querySelector('.trail')]).toEqual([null, null, null]);
    expect(el.querySelector('.m.active')!.textContent).toContain('e5');
  });

  it('Handy ohne Kommentare und Varianten: nur die Züge, keine Reiterleiste', () => {
    const { cursor, el, fixture } = make(true);
    const [p] = parsePgnTextWithSource('[Event "x"]\n\n1. e4 e5 2. Nf3 *');
    cursor.load(readingOf(p.game, p.raw), 1);
    fixture.detectChanges();
    expect(el.querySelector('.moves-box')).not.toBeNull();
    expect([el.querySelector('.comment-box'), el.querySelector('app-bottom-tabs')]).toEqual([null, null]);
  });
});

@Component({ standalone: true, imports: [ReadingViewComponent, ReadingEngineDirective], template: `<app-reading-view appReadingEngine [cursor]="cursor" />` })
class WithEngineComponent {
  readonly cursor = new ReadingCursor();
  readonly view = viewChild.required(ReadingViewComponent);
}

describe('Leseansicht mit Engine', () => {
  const KEY = 'rh.repertoire.treeEngine';
  let engine: jasmine.SpyObj<any>;
  const analyzed = () => engine.analyze.calls.allArgs().map((a: unknown[]) => a[0]);

  function make(phone = false) {
    spyOn(window, 'matchMedia').and.callFake((q: string) => ({ matches: phone && q === PHONE_QUERY, media: q,
      addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
    engine = jasmine.createSpyObj('engine', ['setMultiPv', 'setDepth', 'analyze', 'stop', 'destroy', 'setRemoteEngine']);
    engine.analysis$ = of();
    TestBed.configureTestingModule({
      imports: [WithEngineComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: BOARD_ENGINE_SESSION, useValue: () => new LiveEngineSession(() => engine) },
        { provide: ExternalEngineService, useValue: { listEngines: () => of({ engines: [], backgroundEngineIds: [] }), analyse: () => null } }],
    });
    const fixture = TestBed.createComponent(WithEngineComponent);
    const { cursor } = fixture.componentInstance;
    const [p] = parsePgnTextWithSource(PGN);
    cursor.load(readingOf(p.game, p.raw));
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const toggle = () => { el.querySelector<HTMLElement>('.engine-toggle')!.click(); fixture.detectChanges(); fixture.detectChanges(); };
    return { fixture, cursor, el, toggle, view: fixture.componentInstance.view() };
  }
  beforeEach(() => localStorage.removeItem(KEY));
  afterEach(() => localStorage.removeItem(KEY));

  it('ist aus, bis man sie einschaltet, und rechnet dann die Stellung auf dem Brett, auch in einer Variante', () => {
    const { cursor, el, fixture, toggle } = make();
    expect(el.querySelector('app-live-engine-panel')).toBeNull();
    toggle();
    expect(el.querySelector('.engine-box app-live-engine-panel')).not.toBeNull();
    expect(el.querySelector('.engine-toggle')!.getAttribute('aria-pressed')).toBe('true');
    expect(localStorage.getItem(KEY)).toBe('1');
    cursor.open(1);
    fixture.detectChanges();
    expect(analyzed().at(-1)).toBe(cursor.position().fen);
    toggle();
    expect(engine.destroy).toHaveBeenCalled();
    expect(el.querySelector('app-live-engine-panel')).toBeNull();
  });

  it('ein Zug der Engine-Linie zeigt nur seine Stellung, der Platz in der Partie bleibt', () => {
    const { cursor, el, fixture, toggle } = make();
    toggle();
    const panel = fixture.debugElement.query(d => d.name === 'app-live-engine-panel').componentInstance;
    panel.movesPicked.emit(['d4', 'd5']);
    fixture.detectChanges();
    expect([cursor.index(), cursor.preview()?.lastMove]).toEqual([-1, ['d7', 'd5']]);
    el.querySelector<HTMLElement>('.trail.on')!.click();
    expect(cursor.preview()).toBeNull();
    panel.movesPicked.emit(['Kd5']);
    expect(cursor.preview()).withContext('Zug passt nicht mehr zur Stellung').toBeNull();
  });

  it('Handy: sie steht im Reiter „Züge“, der Knopf holt sie aus „Kommentar“ her, verdeckt hält sie an', () => {
    const { el, fixture, toggle, view } = make(true);
    toggle();
    expect(view.tab()).toBe('moves');
    expect(el.querySelectorAll('.engine-box .lines li').length).withContext('nur die beste Linie').toBe(1);
    expect(el.querySelector('.engine-box app-live-engine-panel')).not.toBeNull();
    engine.stop.calls.reset();
    view.tab.set('comment');
    fixture.detectChanges();
    expect(el.querySelector('.engine-box')).toBeNull();
    expect(engine.stop).toHaveBeenCalled();
    toggle();
    expect([view.tab(), localStorage.getItem(KEY)]).toEqual(['moves', '1']);
  });

  it('Handy: 8 px zwischen Engine-Kasten und Zugliste (d16)', () => {
    const { el, toggle } = make(true);
    toggle();
    const box = (sel: string) => el.querySelector(sel)!.getBoundingClientRect();
    expect(box('.moves-box').top - box('.engine-box app-live-engine-panel').bottom).toBeGreaterThanOrEqual(8);
  });

  it('die Schalter unter dem Brett haben Abstand, unter 376 px wie die Blätterknöpfe keinen; die Zeile läuft nicht über (d16)', () => {
    const { el } = make();
    expect(el.querySelectorAll('.switches button').length).toBe(2);
    for (const [width, gap] of [[820, 4], [376, 4], [375, 0], [320, 0]]) {
      inFrame(el, width, root => {
        const nav = root.querySelector('.nav')!, switches = root.querySelector('.switches')!;
        expect(parseFloat(root.ownerDocument.defaultView!.getComputedStyle(switches).columnGap)).withContext(`${width} px`).toBe(gap);
        expect(nav.scrollWidth).withContext(`${width} px`).toBeLessThanOrEqual(nav.clientWidth);
      }, 844, true);
    }
  });
});
