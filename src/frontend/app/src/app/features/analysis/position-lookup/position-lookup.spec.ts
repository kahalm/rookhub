import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { PositionLookupTabsComponent } from './position-lookup-tabs.component';
import { GAMES_DEBOUNCE_MS, PositionGamesComponent, explorerRow, libraryRow } from './position-games.component';
import { PositionBooksComponent } from './position-books.component';
import { PositionSearchService, isStartPosition } from './position-search.service';
import { RepertoireExplorerService } from '../../repertoire/repertoire-explorer.service';
import { RepertoireService } from '../../../core/repertoire.service';
import { AuthService } from '../../../core/auth.service';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const AFTER_E4_C5 = 'rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';

function setup() {
  const api = {
    games: jasmine.createSpy('games').and.callFake((_fen: string, q: { skip?: number; source: string }) => of({
      source: q.source, total: 45, totalCapped: false, hasMore: (q.skip ?? 0) < 40,
      games: Array.from({ length: 20 }, (_, i) => ({
        id: (q.skip ?? 0) + i + 1, white: 'Kasparov', black: 'Karpov', whiteElo: 2800, blackElo: 2750, result: '1-0',
        event: 'WCh', year: 1985, ply: 3, nextSan: 'Nf3', path: i % 2 ? null : `/guess/${i}`,
      })),
    })),
    books: jasmine.createSpy('books').and.returnValue(of({
      totalBooks: 1, totalDiagrams: 2, truncated: false,
      books: [{ ebookId: 7, title: 'Sizilianisch', author: 'X', year: 2001, hits: 2,
        diagrams: [{ diagramId: 70, page: 12, label: '3' }, { diagramId: 71, page: 40, label: null }] }],
    })),
  };
  const explorer = {
    effectiveSettings: () => of({ source: 'local', database: 'masters', ratings: [2000], speeds: ['blitz'], thresholdPercent: 1 }),
    games: jasmine.createSpy('explorerGames').and.returnValue(of({ status: 'ok', retryAfterSeconds: null, games: [
      { id: 'abc', white: 'A', whiteRating: 2100, black: 'B', blackRating: 2050, winner: 'black', date: '2024-01', speed: 'blitz', url: 'https://lichess.org/abc' },
    ] })),
  };
  const reps = { lookupPosition: jasmine.createSpy('lookupPosition').and.returnValue(of({ repertoires: [] })) };
  TestBed.configureTestingModule({
    imports: [PositionLookupTabsComponent],
    providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }), provideRouter([]),
      { provide: PositionSearchService, useValue: api },
      { provide: RepertoireExplorerService, useValue: explorer },
      { provide: RepertoireService, useValue: reps },
      { provide: AuthService, useValue: { isLoggedIn: true } }],
  });
  return { api, explorer, reps };
}

describe('Stellungssuche am Analysebrett (Reiter)', () => {
  beforeEach(() => localStorage.removeItem('rookhub_position_games_source'));

  it('öffnet je Knopf einen Reiter, ein zweiter Klick wählt nur aus, × schließt und wählt den letzten übrigen', () => {
    setup();
    const f = TestBed.createComponent(PositionLookupTabsComponent);
    f.componentRef.setInput('fen', AFTER_E4_C5);
    f.detectChanges();
    const c = f.componentInstance;
    c.open('reps'); c.open('games'); c.open('books'); c.open('games');
    expect(c.tabs()).toEqual(['reps', 'games', 'books']);
    expect(c.active()).toBe('games');
    c.close('games');
    expect(c.tabs()).toEqual(['reps', 'books']);
    expect(c.active()).toBe('books');
    c.close('reps'); c.close('books');
    expect(c.active()).toBeNull();
    f.detectChanges();
    expect(f.nativeElement.querySelector('[role=tablist]')).toBeNull();
  });

  it('Reiter „Repertoires“ sucht sofort, ohne eigenen Knopf im Inhalt', () => {
    const { reps } = setup();
    localStorage.removeItem('rookhub_position_reps_mode');
    const f = TestBed.createComponent(PositionLookupTabsComponent);
    f.componentRef.setInput('fen', AFTER_E4_C5);
    f.componentInstance.open('reps');
    f.detectChanges();
    expect(reps.lookupPosition).toHaveBeenCalledTimes(1);
    expect(f.nativeElement.querySelector('app-position-repertoires .pr-toggle')).toBeNull();
  });

  it('zeichnet je Reiter ein × mit Namen und nur den gewählten Inhalt', () => {
    setup();
    const f = TestBed.createComponent(PositionLookupTabsComponent);
    f.componentRef.setInput('fen', AFTER_E4_C5);
    f.componentInstance.open('reps');
    f.componentInstance.open('books');
    f.detectChanges();
    const el: HTMLElement = f.nativeElement;
    expect(el.querySelectorAll('[role=tab]').length).toBe(2);
    expect(el.querySelectorAll('.plt-close').length).toBe(2);
    expect(el.querySelector('app-position-books')).not.toBeNull();
    expect(el.querySelector('app-position-repertoires')).toBeNull();
  });
});

describe('PositionGamesComponent', () => {
  beforeEach(() => localStorage.removeItem('rookhub_position_games_source'));

  it('fragt in der Grundstellung nichts und erklärt warum', fakeAsync(() => {
    const { api } = setup();
    const f = TestBed.createComponent(PositionGamesComponent);
    f.componentRef.setInput('fen', START);
    f.detectChanges();
    tick(GAMES_DEBOUNCE_MS + 10);
    f.detectChanges();
    expect(isStartPosition(START)).toBeTrue();
    expect(api.games).not.toHaveBeenCalled();
    expect(f.componentInstance.start()).toBeTrue();
  }));

  it('bündelt schnelles Durchklicken zu einer Anfrage und blättert weiter', fakeAsync(() => {
    const { api } = setup();
    const f = TestBed.createComponent(PositionGamesComponent);
    f.componentRef.setInput('fen', 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1');
    f.detectChanges();
    tick(100);
    f.componentRef.setInput('fen', AFTER_E4_C5);
    f.detectChanges();
    tick(GAMES_DEBOUNCE_MS + 10);
    f.detectChanges();
    expect(api.games).toHaveBeenCalledTimes(1);
    expect(api.games.calls.mostRecent().args[0]).toBe(AFTER_E4_C5);
    const c = f.componentInstance;
    expect(c.rows().length).toBe(20);
    expect(c.total()).toBe(45);
    expect(c.hasMore()).toBeTrue();
    c.more();
    expect(api.games.calls.mostRecent().args[1].skip).toBe(20);
    expect(c.rows().length).toBe(40);
    f.detectChanges();
    expect(f.nativeElement.querySelectorAll('.pg-list li').length).toBe(40);
    expect(f.nativeElement.querySelector('.pg-guess')).not.toBeNull();   // ungerechnete → Punktepartie
  }));

  it('Lichess über den vorhandenen Explorer, mit Stufen/Tempo und Link in RookHub', fakeAsync(() => {
    const { explorer } = setup();
    const f = TestBed.createComponent(PositionGamesComponent);
    f.componentRef.setInput('fen', AFTER_E4_C5);
    f.detectChanges();
    f.componentInstance.setSource('lichess');
    tick(GAMES_DEBOUNCE_MS + 10);
    f.detectChanges();
    const s = explorer.games.calls.mostRecent().args[1];
    expect(s.database).toBe('lichess');
    expect(f.componentInstance.rows()[0].link).toBe('/explorer/game/lichess/abc');
    expect(localStorage.getItem('rookhub_position_games_source')).toContain('lichess');
    f.componentInstance.toggleSpeed('bullet');
    tick(GAMES_DEBOUNCE_MS + 10);
    expect(explorer.games.calls.mostRecent().args[1].speeds).toContain('bullet');
  }));

  it('Zeilen: Spieler mit Elo, Ergebnis · Jahr · Turnier · Zug an der Stellung', () => {
    const r = libraryRow({ id: 1, white: 'A', black: 'B', whiteElo: 2500, blackElo: null, result: '½-½', event: 'Open', year: 2001, ply: 3, nextSan: 'Nf6', path: '/guess/9' }, 'library');
    expect(r.players).toBe('A (2500) – B');
    expect(r.meta).toBe('½-½ · 2001 · Open · 2… Nf6');
    expect(r.queryParams).toEqual({ ply: 3 });
    const x = explorerRow({ id: 'm1', white: 'C', whiteRating: null, black: 'D', blackRating: null, winner: null, date: null, speed: null, url: null, path: '/explorer/game/masters/m1' }, 5);
    expect(x.link).toBe('/explorer/game/masters/m1');
    expect(x.external).toBeNull();
  });
});

describe('PositionBooksComponent', () => {
  it('zeigt Bücher mit Zahl und Sprung in den Leser an Seite + Diagramm', fakeAsync(() => {
    const { api } = setup();
    const f = TestBed.createComponent(PositionBooksComponent);
    f.componentRef.setInput('fen', AFTER_E4_C5);
    f.detectChanges();
    tick(GAMES_DEBOUNCE_MS + 10);
    f.detectChanges();
    expect(api.books).toHaveBeenCalledTimes(1);
    const links = Array.from(f.nativeElement.querySelectorAll('.pb-spots a')) as HTMLAnchorElement[];
    expect(links.length).toBe(2);
    expect(links[0].getAttribute('href')).toBe('/ebooks/7?page=12&diagram=70');
  }));

  it('fragt in der Grundstellung nichts', fakeAsync(() => {
    const { api } = setup();
    const f = TestBed.createComponent(PositionBooksComponent);
    f.componentRef.setInput('fen', START);
    f.detectChanges();
    tick(GAMES_DEBOUNCE_MS + 10);
    expect(api.books).not.toHaveBeenCalled();
  }));
});
