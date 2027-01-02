import { Component, signal, viewChild } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { AuthService } from '../../core/auth.service';
import type { UserBoardMove } from '../../shared/pgn-viewer/chess-board.component';
import { parsePgnTextWithSource } from '../../shared/pgn-viewer/pgn-parser';
import { ReadingCursor } from '../../shared/reading/reading-cursor';
import { readingOf } from '../../shared/reading/reading.util';
import { RoomLauncherService } from '../analysis/room/room-launcher.service';
import { splitLineComment } from '../repertoire/reading-comment.util';
import { LineStore } from './line-store';
import { LineViewComponent } from './line-view.component';

const PGN = '[Event "x"]\n\n1. e4 e5 2. Nf3 {Greift e5 an. Auch 2. Nc3 geht.} (2. Bc4 Nf6) 2... Nc6 3. Bb5 *';

@Component({
  imports: [LineViewComponent],
  template: `<app-line-view with-lines area="courses" [cursor]="cursor" [store]="store()" title="Italienisch" [chips]="['Kapitel 2']" [split]="split" [playable]="playable()">
    <a class="back" href="#">zurück</a><p line-list class="liste">Alle Linien</p></app-line-view>`,
})
class Host {
  readonly cursor = new ReadingCursor();
  readonly store = signal(new LineStore([]));
  readonly playable = signal(true);
  readonly split = splitLineComment;
  readonly view = viewChild.required(LineViewComponent);
}

describe('LineViewComponent', () => {
  const rooms = jasmine.createSpyObj('rooms', ['open']);

  function make(loggedIn = true) {
    for (const k of ['rookhub_course_tab', 'rookhub_board_view', 'rh.reading.commentsInText', 'rh.repertoire.treeEngine']) localStorage.removeItem(k);
    rooms.open.calls.reset();
    TestBed.configureTestingModule({
      imports: [Host],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideRouter([]), provideTranslateService({ fallbackLang: 'en' }),
        { provide: RoomLauncherService, useValue: rooms }, { provide: AuthService, useValue: { isLoggedIn: loggedIn, currentUser: () => null } }],
    });
    const f = TestBed.createComponent(Host), h = f.componentInstance, [p] = parsePgnTextWithSource(PGN);
    const load = () => { const s = new LineStore(readingOf(p.game, p.raw)); h.cursor.load(s.lines()); h.store.set(s); f.detectChanges(); return s; };
    const store = load(), el = f.nativeElement as HTMLElement;
    const key = (k: string, target: EventTarget = window) => { target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); f.detectChanges(); };
    const play = (san: string, first = false) => { h.view().play({ san } as UserBoardMove, first); f.detectChanges(); };
    return { f, h, el, store, load, key, play, view: h.view(), c: h.cursor };
  }

  it('Kopf, Knöpfe und Reiter stehen da, der Linienreiter zeigt die Liste der Seite', () => {
    const { el, key } = make();
    expect([el.querySelector('h1')!.textContent, el.querySelector('.meta')!.textContent, !!el.querySelector('.header .back')]).toEqual(['Italienisch', 'Kapitel 2', true]);
    expect([...el.querySelectorAll('[role=tab]')].map(t => t.getAttribute('data-tab'))).toEqual(['moves', 'lines', 'lookup']);
    key('2');
    expect((el.querySelector('.liste') as HTMLElement).offsetParent).not.toBeNull();
    for (const b of el.querySelectorAll('.nav button, .header button')) expect(b.getAttribute('aria-label')).withContext(b.className).toBeTruthy();
  });

  it('lange Kommentare brechen in der Zugliste um, statt rechts abgeschnitten zu werden', () => {
    const { f, h, el } = make(), text = 'Ein langer Satz über die Stellung. '.repeat(40);
    const [p] = parsePgnTextWithSource(`[Event "x"]\n\n1. e4 {${text}} (1. d4 {${text}} d5) 1... e5 *`), s = new LineStore(readingOf(p.game, p.raw));
    h.cursor.load(s.lines());
    h.store.set(s);
    f.detectChanges();
    const list = el.querySelector('.moves-scroll')!;
    expect(list.textContent).toContain('langer Satz');
    expect(list.scrollWidth).toBeLessThanOrEqual(list.clientWidth);
  });

  it('ein vorhandener Zug wird nur angesteuert, ein neuer wird Variante, ohne die Engine zu starten', () => {
    const { c, store, play, view } = make();
    play('e4');
    expect([c.lineId(), c.index(), store.own().paths.length]).toEqual([0, 0, 0]);
    play('c5');
    expect([c.lineId() > 0, c.move()?.san, store.own().paths]).toEqual([true, 'c5', [['e4', 'c5']]]);
    expect(view.engine.on()).toBeFalse();
  });

  it('hinter einem Zug aus dem Kommentar geht es dort weiter', () => {
    const { c, store, play } = make();
    c.goTo(0, 2);
    c.show(c.partsAt(splitLineComment, 0, 2).find(p => p.move)!, { parts: c.partsAt(splitLineComment, 0, 2), index: 2, line: 0 });
    play('Nf6');
    expect(store.own().paths).toEqual([['e4', 'e5', 'Nc3', 'Nf6']]);
    expect(c.move()?.san).toBe('Nf6');
  });

  it('zwei Bretter: das erste bleibt bei der Linie, ein Zug darauf beginnt eine neue Variante', () => {
    const { c, store, play, key, view, el, f } = make();
    c.goTo(0, 1);
    play('d4'); play('exd4');
    key('z');
    expect([view.apart(), el.querySelectorAll('app-chess-board').length]).toEqual([true, 2]);
    play('Nc6', true);
    f.detectChanges();
    expect(store.own().paths).toEqual([['e4', 'e5', 'd4', 'exd4']]);
    expect(c.lineId()).withContext('Nc6 steht nach 2.Nf3 schon in der Linie').toBe(0);
  });

  it('Kommentar gehört dem Zug, an dem er begonnen wurde, auch wenn man vorher weiterblättert', () => {
    const { c, store, el, f, key } = make();
    c.goTo(0, 0);
    f.detectChanges();
    const field = el.querySelector('app-line-notes textarea') as HTMLTextAreaElement;
    field.value = 'Mein Zug'; field.dispatchEvent(new Event('input'));
    key('ArrowRight');
    f.componentInstance.view().flush();
    f.detectChanges();
    expect([...store.own().notes]).toEqual([['e4', jasmine.objectContaining({ comment: 'Mein Zug' })]]);
    expect(c.lines()[0].moves[0].comment).withContext('steht gleich im Text').toContain('Mein Zug');
    expect(c.index()).toBe(1);
  });

  it('Kommentarfeld wächst beim Tippen nicht — die Knöpfe bleiben stehen', () => {
    const { el, f, c } = make();
    document.body.appendChild(el);
    try {
      c.goTo(0, 0);
      f.detectChanges();
      const field = el.querySelector('app-line-notes textarea') as HTMLTextAreaElement;
      const before = field.offsetHeight;
      field.value = 'eins\nzwei\ndrei\nvier'; field.dispatchEvent(new Event('input'));
      f.detectChanges();
      expect([before > 0, field.offsetHeight]).toEqual([true, before]);
    } finally { el.remove(); }
  });

  it('Entf löscht nur Eigenes und geht einen Zug zurück', () => {
    const { c, store, play, key } = make();
    c.goTo(0, 1);
    key('Delete');
    expect(c.index()).toBe(1);
    play('d4');
    key('Delete');
    expect([store.own().paths, c.lineId(), c.index()]).toEqual([[], 0, 1]);
  });

  it('Linienwechsel mit offenem Kommentar: er landet bei der alten Linie', () => {
    const { store, load, el, c, f } = make();
    c.goTo(0, 0);
    f.detectChanges();
    const field = el.querySelector('app-line-notes textarea') as HTMLTextAreaElement;
    field.value = 'Alt'; field.dispatchEvent(new Event('input'));
    const next = load();
    f.componentInstance.view().flush();
    expect([store.own().notes.size, next.own().notes.size]).toEqual([1, 0]);
  });

  it('Diagramm ohne Regelstellung: nicht bespielbar, keine Notizen, kein Raum', () => {
    const { h, f, el, view } = make();
    h.playable.set(false);
    f.detectChanges();
    expect([!!el.querySelector('app-line-notes'), !!el.querySelector('.room-btn'), view.shortcuts().includes('note')]).toEqual([false, false, false]);
  });

  it('Raum: nimmt Varianten mit, Kurskommentare nicht; Gäste sehen den Knopf nicht', () => {
    const { play, c, view } = make();
    c.goTo(0, 1);
    play('d4');
    view.openRoom();
    const { root, current } = rooms.open.calls.mostRecent().args[0];
    expect([current.san, JSON.stringify(root, (k, v) => k === 'parent' ? undefined : v).includes('Greift')]).toEqual(['d4', false]);
    TestBed.resetTestingModule();
    expect(make(false).el.querySelector('.room-btn')).toBeNull();
  });

  it('Präsentation: Stellung, Zug und Kommentar, Züge nur bis hierher', () => {
    const { c, view, f } = make();
    c.goTo(0, 2);
    f.detectChanges();
    const p = view.presentView()!;
    expect([p.title, p.move, p.moves, p.comment]).toEqual(['Italienisch', '2.Nf3', '1.e4 e5 2.Nf3', 'Greift e5 an. Auch 2. Nc3 geht.']);
  });
});
