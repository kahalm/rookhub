import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { of, throwError } from 'rxjs';
import { FavoritesComponent } from './favorites.component';
import { FavoritePuzzle, FavoritesService } from '../../core/favorites.service';
import { SnackbarService } from '../../core/snackbar.service';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { clickCenter, clickFreeSpot, expectWholeTileClickable } from '../../testing/tile-hit';

const STD: FavoritePuzzle = {
  id: 1, puzzleId: 42, source: 'Standard', rating: 1500, themes: 'fork pin', title: null,
  fen: 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 0 1', moves: 'b8c6 f1b5', createdAt: '2026-06-30',
};
const BOOK: FavoritePuzzle = {
  id: 2, puzzleId: 77, source: 'Book', rating: 2000, themes: 'endgame', title: 'Kapitel 3',
  fen: '8/8/8/8/8/8/8/K6k w - - 0 1', moves: 'a1b1', createdAt: '2026-06-30',
};

function setup(overrides: any = {}, confirmAnswer = true) {
  const service: any = {
    list: jasmine.createSpy('list').and.returnValue(of([])),
    remove: jasmine.createSpy('remove').and.returnValue(of(false)),
    ...overrides,
  };
  const router: any = { navigate: jasmine.createSpy('navigate') };
  const confirm = { ask: jasmine.createSpy('ask').and.returnValue(of(confirmAnswer)) };
  TestBed.configureTestingModule({
    imports: [FavoritesComponent],
    providers: [
      provideTranslateService({ fallbackLang: 'en' }),
      { provide: FavoritesService, useValue: service },
      { provide: Router, useValue: router },
      { provide: SnackbarService, useValue: { warn: jasmine.createSpy('warn') } },
      { provide: ConfirmService, useValue: confirm },
    ],
  });
  TestBed.overrideComponent(FavoritesComponent, { set: { template: '' } });
  const fixture = TestBed.createComponent(FavoritesComponent);
  return { c: fixture.componentInstance, fixture, service, router, confirm };
}

describe('FavoritesComponent', () => {
  it('lädt die Favoriten beim Init', () => {
    const { fixture, c, service } = setup({ list: jasmine.createSpy('list').and.returnValue(of([STD, BOOK])) });
    fixture.detectChanges(); // ngOnInit
    expect(service.list).toHaveBeenCalled();
    expect(c.favorites.length).toBe(2);
    expect(c.loading).toBeFalse();
  });

  it('replay eines Standard-Puzzles geht auf den Solver-Deep-Link', () => {
    const { c, router } = setup();
    c.replay(STD);
    expect(router.navigate).toHaveBeenCalledWith(['/puzzles', 42]);
  });

  it('replay eines Buch-Puzzles hängt ?single=1 an', () => {
    const { c, router } = setup();
    c.replay(BOOK);
    expect(router.navigate).toHaveBeenCalledWith(['/puzzles/book', 77], { queryParams: { single: 1 } });
  });

  it('analyze öffnet den Analysemodus mit Fen+Moves (Standard: Spieler ist die Gegenseite des Zugrechts)', () => {
    const { c, router } = setup();
    c.analyze(STD); // FEN am Zug: schwarz → Spieler weiß
    const args = router.navigate.calls.mostRecent().args;
    expect(args[0]).toEqual(['/analysis']);
    expect(args[1].queryParams.fen).toBe(STD.fen);
    expect(args[1].queryParams.moves).toBe('b8c6,f1b5');
    expect(args[1].queryParams.orientation).toBe('white');
    expect(args[1].queryParams.from).toBe('/favorites');
  });

  // 2026-11-29: das Analysebrett nennt oben das Puzzle (eigener Titel vor „Puzzle #id"), darunter Favoriten · Wertung · Themen.
  it('analyze gibt dem Analysebrett den Titel des Favoriten mit', () => {
    const { c, router } = setup();
    c.analyze(STD);
    expect(router.navigate.calls.mostRecent().args[1].queryParams).toEqual(jasmine.objectContaining({
      title: 'analysis.from.puzzle', sub: 'nav.favorites · analysis.from.rating · Fork · Pin',
    }));
    c.analyze(BOOK);
    expect(router.navigate.calls.mostRecent().args[1].queryParams.title).toBe('Kapitel 3');
  });

  it('analyze eines Buch-Puzzles nimmt das Zugrecht als Ausrichtung', () => {
    const { c, router } = setup();
    c.analyze(BOOK); // FEN am Zug: weiß → Spieler weiß
    expect(router.navigate.calls.mostRecent().args[1].queryParams.orientation).toBe('white');
  });

  it('remove entfernt den Eintrag nach Bestätigung aus der Liste', () => {
    const { c, service, confirm } = setup({ remove: jasmine.createSpy('remove').and.returnValue(of(false)) });
    c.favorites = [STD, BOOK];
    c.remove(BOOK);
    expect(confirm.ask).toHaveBeenCalledWith('favorites.removeConfirm', undefined, { confirm: 'common.remove' });
    expect(service.remove).toHaveBeenCalledWith('book', 77);
    expect(c.favorites.map(f => f.id)).toEqual([1]);
  });

  it('remove: Abbrechen der Rückfrage lässt den Favoriten stehen (F5-016)', () => {
    const { c, service } = setup({}, false);
    c.favorites = [STD, BOOK];
    c.remove(BOOK);
    expect(service.remove).not.toHaveBeenCalled();
    expect(c.favorites.length).toBe(2);
  });

  it('themeList splittet und begrenzt auf 6', () => {
    const { c } = setup();
    expect(c.themeList('a b,c  d')).toEqual(['a', 'b', 'c', 'd']);
  });

  // W5 F5-017: ein Ladefehler darf nicht wie „noch keine Favoriten" aussehen.
  it('Ladefehler → loadError, Erneut laedt nochmal', () => {
    const list = jasmine.createSpy('list').and.returnValues(throwError(() => ({ status: 500 })), of([STD]));
    const { fixture, c } = setup({ list });
    fixture.detectChanges(); // ngOnInit
    expect(c.loading).toBeFalse();
    expect(c.loadError).toBeTrue();
    c.load();
    expect(list).toHaveBeenCalledTimes(2);
    expect(c.loadError).toBeFalse();
    expect(c.favorites.length).toBe(1);
  });
});

/** UI-Sweep z1 (z1-rk-favorites-abstand): der Abstand unter dem Titel hängt am Kopf, auch ohne Untertitel. */
describe('FavoritesComponent Kopfabstand', () => {
  it('trägt den unteren Abstand am Kopf, nicht am Untertitel', () => {
    const css = ((FavoritesComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('\n').replace(/\s+/g, ' ');
    expect(css).toMatch(/\.header[^ {,]* ?\{ ?margin-bottom: 16px/);
    expect(css).toMatch(/\.hint[^{]*\{[^}]*margin: 0;/);
  });
});

// a1-rk-leer-hinweis-blass: .empty-state (global) blasst schon auf 60 % ab; die Hinweiszeile mischte noch einmal 60 %
// darauf (36 %, hell ~2,5:1). Sie erbt jetzt die Farbe und unterscheidet sich nur über die Größe.
describe('FavoritesComponent Leerzustand (a1-rk-leer-hinweis-blass)', () => {
  it('die Hinweiszeile erbt die Farbe des Leerzustands', () => {
    const css = (((FavoritesComponent as any).ɵcmp.styles ?? []) as string[]).join('\n').replace(/\s/g, '');
    const m = /\.empty-hint(?:\[[^\]]*\])?\{([^}]*)\}/.exec(css);
    expect(m).not.toBeNull();
    expect(m![1]).toContain('color:inherit');
    expect(m![1]).not.toContain('color-mix');
  });
});

/**
 * Ganze Karte klickbar (DESIGN 5.2): die Fläche gehört der ersten Aktion „Nochmal lösen“; Analysieren und Entfernen
 * bleiben eigene Ziele. Treffertest am gerenderten Element.
 */
describe('FavoritesComponent: ganze Karte klickbar', () => {
  it('Fläche → Nochmal lösen; Analysieren und Entfernen lösen nur sich selbst aus', () => {
    const router = { navigate: jasmine.createSpy('navigate') };
    const confirm = { ask: jasmine.createSpy('ask').and.returnValue(of(false)) };
    TestBed.configureTestingModule({
      imports: [FavoritesComponent],
      providers: [
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: FavoritesService, useValue: { list: () => of([STD, BOOK]) } },
        { provide: Router, useValue: router },
        { provide: SnackbarService, useValue: { warn: () => {} } },
        { provide: ConfirmService, useValue: confirm },
      ],
    });
    const fixture = TestBed.createComponent(FavoritesComponent);
    fixture.detectChanges();
    const cards = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('mat-card.fav'));
    expect(cards.length).toBe(2);
    expect((fixture.nativeElement as HTMLElement).querySelector('.header h1 mat-icon')).withContext('Titel ohne Symbol').toBeNull();
    const replay = cards[1].querySelector<HTMLElement>('button.fav-replay')!;
    // Durchklicken 31.12.2026: Text links, Knöpfe rechts daneben (mat-card stellte beides mittig untereinander).
    const box = (s: string): DOMRect => cards[1].querySelector(s)!.getBoundingClientRect();
    expect(box('.info').left - cards[1].getBoundingClientRect().left).toBeLessThan(20);
    expect(cards[1].getBoundingClientRect().right - box('.actions').right).toBeLessThan(20);
    expect(box('.actions').top).toBeLessThan(box('.info').bottom);
    for (const card of cards) expectWholeTileClickable(card, card.querySelector('button.fav-replay')!);
    clickFreeSpot(cards[1], replay);
    clickCenter(cards[1].querySelector('.title')!);
    expect(router.navigate.calls.allArgs()).toEqual([
      [['/puzzles/book', 77], { queryParams: { single: 1 } }], [['/puzzles/book', 77], { queryParams: { single: 1 } }],
    ]);
    const [, analyze, remove] = Array.from(cards[1].querySelectorAll<HTMLElement>('.actions button'));
    clickCenter(analyze);
    expect(router.navigate.calls.mostRecent().args[0]).toEqual(['/analysis']);
    clickCenter(remove);
    expect(confirm.ask).toHaveBeenCalledTimes(1);
    clickCenter(cards[1].querySelector('.src')!);   // Symbol mit Tooltip: eigenes Ziel, löst nichts aus
    expect(router.navigate).toHaveBeenCalledTimes(3);
  });
});
