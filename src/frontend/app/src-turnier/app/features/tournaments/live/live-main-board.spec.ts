import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { BehaviorSubject } from 'rxjs';
import { LiveBoardCardComponent } from './live-board-card.component';
import { LiveBoardEnginesService } from './live-board-engines.service';
import { LiveGame } from './live-boards.models';
import { LIVE_MAIN_KEY, LiveMainBoard, readLiveMain } from './live-main-board';
import { LIVE_PINS_KEY } from './live-pins';
import { LIVE_FS_KEY } from './live-study';

const FEN = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
const P = { name: 'A', title: null, elo: null, fideId: null, team: null, clockSeconds: null };
const game = (id: string, finished = false): LiveGame => ({ id, boardTag: null, fen: FEN, lastMove: 'e2e4', plies: 1, result: finished ? '1-0' : '*',
  finished, whiteToMove: false, eval: null, white: P, black: P });

describe('LiveMainBoard (großes Brett)', () => {
  const params = new BehaviorSubject(convertToParamMap({}));
  const list = signal<{ game: LiveGame | null }[]>([]);
  let navigate: jasmine.Spy;
  const make = (followed = '') => TestBed.runInInjectionContext(() => new LiveMainBoard(list, g => g.id === followed));

  beforeEach(() => {
    localStorage.removeItem(LIVE_MAIN_KEY);
    params.next(convertToParamMap({}));
    list.set([{ game: game('a', true) }, { game: game('b') }, { game: game('c') }, { game: null }]);
    navigate = jasmine.createSpy().and.resolveTo(true);
    TestBed.configureTestingModule({ providers: [{ provide: ActivatedRoute, useValue: { queryParamMap: params } }, { provide: Router, useValue: { navigate } }] });
  });
  afterEach(() => localStorage.removeItem(LIVE_MAIN_KEY));

  it('aus: Reihenfolge der Seite; an: verfolgter Spieler, sonst erste laufende Partie — und es bleibt nach dem Ende stehen', () => {
    const m = make();
    expect(m.id()).toBeNull();
    m.toggle();
    expect(m.id()).toBe('b');
    expect(m.boards().map(b => b.game?.id)).toEqual(['b', 'a', 'c', undefined]);
    expect(navigate.calls.mostRecent().args[1].queryParams).toEqual({ main: 'b' });
    list.set([{ game: game('a', true) }, { game: game('c') }, { game: game('b', true) }]);
    expect(m.id()).toBe('b');
    m.toggle();
    expect(m.id()).toBeNull();
    expect(navigate.calls.mostRecent().args[1].queryParams).toEqual({ main: null });
    const f = make('c');
    f.toggle();
    expect(f.id()).toBe('c');
  });

  it('merkt die Wahl je Gerät; fehlt das Brett (neue Runde), gilt wieder der verfolgte Spieler', () => {
    make().pick('c');
    expect(readLiveMain()).toEqual({ on: true, id: 'c' });
    const m = make('n2');
    expect(m.id()).toBe('c');
    list.set([{ game: game('n1') }, { game: game('n2') }]);
    expect(m.id()).toBe('n2');
  });

  it('?main= schaltet die Ansicht ein, ohne die Gerätevorliebe zu ändern', () => {
    params.next(convertToParamMap({ main: 'c' }));
    expect(make().id()).toBe('c');
    expect(localStorage.getItem(LIVE_MAIN_KEY)).toBeNull();
  });
});

describe('Live-Brettkarte groß und klein', () => {
  async function card(inputs: Record<string, unknown>) {
    localStorage.setItem(LIVE_FS_KEY, JSON.stringify({ engine: false, lines: 3 }));
    await TestBed.configureTestingModule({ imports: [LiveBoardCardComponent],
      providers: [provideTranslateService({ fallbackLang: 'en' }), provideHttpClient(), provideHttpClientTesting()] }).compileComponents();
    TestBed.inject(LiveBoardEnginesService).isHidden = () => true;
    const fixture = TestBed.createComponent(LiveBoardCardComponent);
    for (const [k, v] of Object.entries({ game: game('a'), board: 1, ...inputs })) fixture.componentRef.setInput(k, v);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    return { fixture, c: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
  }
  afterEach(() => { localStorage.removeItem(LIVE_FS_KEY); localStorage.removeItem(LIVE_PINS_KEY); });

  it('klein: ganze Karte ist ein Knopf, keine weiteren Bedienelemente', async () => {
    const { c, el } = await card({ compact: true });
    let picked = 0;
    c.pick.subscribe(() => picked++);
    expect(el.querySelectorAll('button, a').length).toBe(1);
    (el.querySelector('.lb-pick') as HTMLButtonElement).click();
    expect(picked).toBe(1);
  });

  it('groß: Seitenteil in der Seite; ein neuer Live-Zug lässt die eigene Variante stehen, die feste Engine folgt dem Brett', async () => {
    const { fixture, c, el } = await card({ main: true });
    expect(el.querySelector('app-live-board-study')).not.toBeNull();
    const engines = TestBed.inject(LiveBoardEnginesService);
    engines.setPin(c.pinTarget(), { id: 'wasm', name: '' });
    const own = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
    c.study()!.play({ from: 'e7', to: 'e5', san: 'e5', fen: own });
    await fixture.whenStable();
    expect(c.pinned.fen).toBe(own);
    expect(c.pinned.lineCount).toBe(3);
    expect(c.study()!.engineOn()).toBeFalse();
    fixture.componentRef.setInput('game', { ...game('a'), plies: 2, lastMove: 'c7c5', fen: 'rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2' });
    await fixture.whenStable();
    expect(c.boardFen()).toBe(own);
    expect(el.querySelector('.ls-tolive')).not.toBeNull();
    fixture.componentRef.setInput('main', false);
    await fixture.whenStable();
    expect(c.study()).toBeNull();
    expect(c.pinned.lineCount).toBe(2);
  });

  // d15-t-live-grosses-brett-platz-rechts: die Zugliste endete bei 640 px, rechts blieb Platz leer
  it('groß und breit: die Zugliste reicht bis an den rechten Kartenrand', async () => {
    const { fixture, c, el } = await card({ main: true });
    c.wide.set(true);
    await fixture.whenStable();
    for (const width of [1366, 1880]) {
      el.style.cssText = `display: block; width: ${width}px`;
      const box = el.querySelector<HTMLElement>('.lb-card')!;
      const gap = box.getBoundingClientRect().right - el.querySelector('.lb-side')!.getBoundingClientRect().right;
      expect(gap).withContext(`${width} px`).toBeLessThanOrEqual(16);
      expect(box.scrollWidth).withContext(`${width} px`).toBeLessThanOrEqual(box.clientWidth);
    }
  });
});
