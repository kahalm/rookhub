import { TestBed, fakeAsync, flush, tick } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { PositionLookupTabsComponent } from './position-lookup-tabs.component';
import { GAMES_DEBOUNCE_MS, PositionGamesComponent, explorerRow, libraryRow } from './position-games.component';
import { PositionBooksComponent } from './position-books.component';
import { PositionSearchService, isStartPosition } from './position-search.service';
import { RepertoireExplorerService } from '../../repertoire/repertoire-explorer.service';
import { RepertoireService } from '../../../core/repertoire.service';
import { AuthService } from '../../../core/auth.service';
import { inFrame } from '../../../testing/phone-frame';
import { useRealTranslations } from '../../../testing/real-translations';
import { expectWholeTileClickable } from '../../../testing/tile-hit';
import { setDarkTheme, textContrast } from '../../../testing/contrast';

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
      totalBooks: 2, totalDiagrams: 2, totalGames: 9, truncated: false, gamesIndexPending: 0,
      books: [
        { ebookId: 9, title: 'Danish Dynamite', author: 'Y', year: 2003, hits: 0, diagrams: [], gameHits: 7,
          games: [
            { gameId: 787, white: 'Linden', black: 'Maczuski', event: null, year: 1863, ply: 6, page: 13, diagramId: 900 },
            { gameId: 788, white: null, black: 'Verlinsky', event: null, year: null, ply: 6, page: null, diagramId: null },
          ] },
        { ebookId: 7, title: 'Sizilianisch', author: 'X', year: 2001, hits: 2,
          diagrams: [{ diagramId: 70, page: 12, label: '3' }, { diagramId: 71, page: 40, label: null }], gameHits: 2, games: [] },
      ],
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

describe('Stellungssuche: Knopfreihe', () => {
  it('Symbolabstand wie an jedem Rahmenknopf (8 px); offene Reiter heben ihren Knopf hervor, auf E-Ink mit Innenrahmen', () => {
    setup();
    const f = TestBed.createComponent(PositionLookupTabsComponent);
    f.componentRef.setInput('fen', AFTER_E4_C5);
    f.componentInstance.open('reps'); f.componentInstance.open('books');
    f.detectChanges();
    const buttons = Array.from((f.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('.plt-btn'));
    expect(buttons.map(b => getComputedStyle(b.querySelector('mat-icon')!).marginRight)).toEqual(['8px', '8px', '8px']);
    const CLEAR = 'rgba(0, 0, 0, 0)';
    expect(buttons.map(b => getComputedStyle(b).backgroundColor !== CLEAR)).toEqual([true, false, true]);
    const was = setDarkTheme(false);
    try {
      for (const dark of [false, true]) {
        setDarkTheme(dark);
        expect(textContrast(buttons[0])).withContext(dark ? 'dunkel' : 'hell').toBeGreaterThanOrEqual(4.5);
      }
    } finally { setDarkTheme(was); }
    document.documentElement.classList.add('eink');
    try {
      expect(buttons.map(b => getComputedStyle(b).boxShadow.includes('inset'))).toEqual([true, false, true]);
    } finally { document.documentElement.classList.remove('eink'); }
  });
});

describe('Stellungssuche am Handy', () => {
  it('drei offene Reiter stehen in einer Zeile, ohne Symbol; der Name bleibt', async () => {
    setup();
    await useRealTranslations('de');
    const f = TestBed.createComponent(PositionLookupTabsComponent);
    f.componentRef.setInput('fen', AFTER_E4_C5);
    f.componentInstance.open('reps'); f.componentInstance.open('books'); f.componentInstance.open('games');
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    document.body.appendChild(el);
    try {
      inFrame(el, 390, root => {
        root.style.width = '310px';
        const tabs = Array.from(root.querySelectorAll<HTMLElement>('.plt-tab'));
        expect(tabs.length).toBe(3);
        expect(new Set(tabs.map(t => Math.round(t.getBoundingClientRect().top))).size).toBe(1);
        expect(getComputedStyle(tabs[0].querySelector('.plt-tab-label mat-icon')!).display).toBe('none');
        const row = root.querySelector<HTMLElement>('.plt-tabs')!;
        expect(row.scrollWidth).withContext('alle drei passen').toBeLessThanOrEqual(row.clientWidth);
        // Der Rollkasten schneidet die Tippfläche des × nicht unter 44 px ab
        const box = row.getBoundingClientRect();
        const target = root.querySelector('.plt-close .mat-mdc-button-touch-target')!.getBoundingClientRect();
        expect(Math.min(target.bottom, box.top + row.clientHeight) - Math.max(target.top, box.top)).toBeGreaterThanOrEqual(44);
        expect(tabs[0].querySelector('.plt-tab-label')!.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      });
    } finally { el.remove(); }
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

  it('d14: Trefferzahl mit Tausendertrenner in der Sprache der Oberfläche', fakeAsync(() => {
    const { api } = setup();
    api.games.and.returnValue(of({ source: 'library', total: 10000, totalCapped: true, hasMore: false, games: [
      { id: 1, white: 'A', black: 'B', whiteElo: null, blackElo: null, result: '1-0', event: null, year: 1985, ply: 3, nextSan: 'Nf3', path: null }] }));
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('de', { positionGames: { countCapped: 'Mehr als {{count}} Partien' } });
    translate.use('de');
    const f = TestBed.createComponent(PositionGamesComponent);
    f.componentRef.setInput('fen', AFTER_E4_C5);
    f.detectChanges();
    tick(GAMES_DEBOUNCE_MS + 10);
    f.detectChanges();
    expect(f.nativeElement.querySelector('.pg-count').textContent).toBe('Mehr als 10.000 Partien');
  }));

  it('d14: „Elo ab“/„Ab Jahr“ als Material-Felder; 2400+ schickt minElo, „alle“ keinen Wert', fakeAsync(() => {
    const { api } = setup();
    const f = TestBed.createComponent(PositionGamesComponent);
    f.componentRef.setInput('fen', AFTER_E4_C5);
    f.detectChanges();
    tick(GAMES_DEBOUNCE_MS + 10);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('select')).toBeNull();
    expect(el.querySelectorAll('.pg-filters mat-form-field.mat-form-field-appearance-outline').length).toBe(2);
    // Die Beschriftung ragt über den Rahmen: 14 px Abstand, sonst sitzt sie auf der Quellen-Reihe.
    expect(Math.round(el.querySelector('.pg-min-elo')!.getBoundingClientRect().top
      - el.querySelector('.pg-sources')!.getBoundingClientRect().bottom)).toBe(14);
    const pick = (i: number) => {
      (el.querySelector('.pg-min-elo .mat-mdc-select-trigger') as HTMLElement).click();
      f.detectChanges(); tick();
      (document.querySelectorAll('mat-option')[i] as HTMLElement).click();
      f.detectChanges(); tick(GAMES_DEBOUNCE_MS + 10);
      return api.games.calls.mostRecent().args[1].minElo;
    };
    expect(pick(3)).toBe(2400);
    expect(pick(0)).toBeNull();
    flush();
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

  it('ganze Trefferzeile klickbar, am Touch-Gerät mindestens 44 px; das Lichess-Symbol bleibt ein eigenes Ziel', fakeAsync(() => {
    setup();
    const f = TestBed.createComponent(PositionGamesComponent);
    f.componentRef.setInput('fen', AFTER_E4_C5);
    f.detectChanges();
    tick(GAMES_DEBOUNCE_MS + 10);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const check = (finger: boolean) => inFrame(el, 390, root => {
      const r = root.querySelector('.pg-list li')!;
      expect(r.scrollWidth).toBeLessThanOrEqual(r.clientWidth);
      return [r.getBoundingClientRect().height, root.querySelector('.pg-ext')?.getBoundingClientRect().height ?? 0];
    }, 844, finger);
    const rows = el.querySelectorAll('.pg-list li');
    expectWholeTileClickable(rows[0], rows[0].querySelector('a.pg-players')!);
    expect(rows[1].classList).withContext('Partie ohne Ziel').not.toContain('rh-tile');
    expect(check(true)[0]).toBeGreaterThanOrEqual(44);
    inFrame(el, 390, root => {
      const row = root.querySelector('.pg-list li')!, name = row.querySelector('.pg-players')!;
      expect(name.getBoundingClientRect().width).withContext('ohne Symbol gehört dem Namen die ganze Zeile').toBeCloseTo(row.getBoundingClientRect().width, 0);
    }, 844, true);

    f.componentInstance.setSource('lichess');
    tick(GAMES_DEBOUNCE_MS + 10);
    f.detectChanges();
    const row = el.querySelector('.pg-list li')!;
    expectWholeTileClickable(row, row.querySelector('a.pg-players')!);
    const [height, ext] = check(true);
    expect(ext).toBeGreaterThanOrEqual(44);
    expect(height).withContext('Symbol neben beiden Textzeilen').toBeLessThanOrEqual(56);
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
    expect(r.meta).toBe('½–½ · 2001 · Open');
    expect(r.next).toBe('2… Nf6');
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

  it('zeigt Buchpartien mit Spielern/Jahr: mit Seite als Sprung, ohne Seite öffnet das Buch; Rest als Zahl', fakeAsync(() => {
    setup();
    const f = TestBed.createComponent(PositionBooksComponent);
    f.componentRef.setInput('fen', AFTER_E4_C5);
    f.detectChanges();
    tick(GAMES_DEBOUNCE_MS + 10);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const first = el.querySelector('.pb-list > li') as HTMLElement;
    expect(first.querySelector('.pb-badge')?.textContent?.trim()).toBe('7');
    expect((first.querySelector('.pb-title') as HTMLAnchorElement).getAttribute('href')).toBe('/ebooks/9?page=13&diagram=900');
    const games = Array.from(first.querySelectorAll('.pb-games a')) as HTMLAnchorElement[];
    expect(games.map(a => a.textContent?.trim())).toEqual(['Linden – Maczuski', 'gameAnalysis.noName – Verlinsky']);
    expect(games[0].getAttribute('href')).toBe('/ebooks/9?page=13&diagram=900');
    expect(games[1].getAttribute('href')).toBe('/ebooks/9');
    expect(games[1].getAttribute('title')).toBeTruthy();
    expect(first.querySelector('.pb-games .pb-more')).not.toBeNull();     // 7 Treffer, 2 gezeigt
    expect(first.querySelector('.pb-spots')).toBeNull();                  // keine Diagramme
  }));

  it('Hinweis unter den Meisterpartien nennt keinen internen Namen des Bestands', async () => {
    setup();
    for (const [lang, word] of [['de', /Rohbestand/], ['hr', /sirov/], ['hu', /nyers/]] as const) {
      expect((await useRealTranslations(lang)).instant('positionGames.hint.library')).withContext(lang).not.toMatch(word);
    }
  });

  it('sagt, wenn Buchpartien noch eingelesen werden', fakeAsync(() => {
    const { api } = setup();
    api.books.and.returnValue(of({ totalBooks: 0, totalDiagrams: 0, totalGames: 0, truncated: false, gamesIndexPending: 12, books: [] }));
    const f = TestBed.createComponent(PositionBooksComponent);
    f.componentRef.setInput('fen', AFTER_E4_C5);
    f.detectChanges();
    tick(GAMES_DEBOUNCE_MS + 10);
    f.detectChanges();
    expect((f.nativeElement as HTMLElement).querySelector('.pb-pending')).not.toBeNull();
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
