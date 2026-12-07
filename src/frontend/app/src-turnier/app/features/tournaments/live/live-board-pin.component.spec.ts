import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { AuthService } from '@rh/core/auth.service';
import { ExternalEngineService } from '@rh/features/analysis/external-engine.service';
import { LiveBoardCardComponent } from './live-board-card.component';
import { LiveBoardEnginesService } from './live-board-engines.service';
import { LiveGame } from './live-boards.models';
import { LIVE_PINS_KEY, readPins } from './live-pins';

const P = { title: null, elo: 2500, fideId: null, team: null, clockSeconds: 60 };
const GAME: LiveGame = {
  id: 'game0001', boardTag: '1.1', fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1', lastMove: 'e2e4', plies: 1,
  result: '*', finished: false, whiteToMove: false, eval: null, white: { ...P, name: 'Weiß' }, black: { ...P, name: 'Schwarz' },
};

describe('Live-Brettkarte mit fester Engine', () => {
  let fixture: ComponentFixture<LiveBoardCardComponent>;
  let engines: LiveBoardEnginesService;
  const el = () => fixture.nativeElement as HTMLElement;
  const items = () => Array.from(document.querySelectorAll<HTMLButtonElement>('.cdk-overlay-container [role="menuitemradio"]'));

  async function setup(loggedIn: boolean): Promise<void> {
    localStorage.removeItem(LIVE_PINS_KEY);
    await TestBed.configureTestingModule({
      imports: [LiveBoardCardComponent],
      providers: [provideTranslateService({ fallbackLang: 'en' }), provideHttpClient(), provideHttpClientTesting(),
        { provide: AuthService, useValue: { isLoggedIn: loggedIn } },
        { provide: ExternalEngineService, useValue: { listEngines: () => of({ hasCredentials: false, tokenInvalid: false, backgroundEngineIds: ['rhe_bg'],
          engines: [{ id: 'rhe_a', name: 'Server', maxThreads: 1, maxHash: 16, online: true }, { id: 'rhe_off', name: 'PC', maxThreads: 1, maxHash: 16, online: false },
            { id: 'rhe_bg', name: 'Hintergrund', maxThreads: 1, maxHash: 16, online: true }] }) } }],
    }).compileComponents();
    engines = TestBed.inject(LiveBoardEnginesService);
    engines.isHidden = () => true;               // nichts wirklich rechnen lassen
    fixture = TestBed.createComponent(LiveBoardCardComponent);
    fixture.componentRef.setInput('game', GAME);
    fixture.componentRef.setInput('board', 1);
    fixture.componentRef.setInput('roundId', 'round001');
    fixture.autoDetectChanges();
    await fixture.whenStable();
  }
  afterEach(() => localStorage.removeItem(LIVE_PINS_KEY));

  it('Auswahl: keine, Browser, eigene ohne Hintergrund-Engine, offline gesperrt; Wahl gemerkt, Linien, Balken und Pfeil am Brett', async () => {
    await setup(true);
    expect(el().querySelector('.pin-lines')).toBeNull();
    (el().querySelector('.pin-btn') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(items().length).toBe(4);
    expect(items()[2].textContent).toContain('Server');
    expect(items()[3].disabled).toBeTrue();
    items()[2].click();
    await fixture.whenStable();
    expect(readPins()).toEqual({ 'g:round001.game0001': { id: 'rhe_a', name: 'Server' } });
    expect(el().querySelector('.pin-name')!.textContent).toContain('Server');
    const c = fixture.componentInstance;
    fixture.componentRef.setInput('showBest', true);
    c.pinned.lines.set([{ evalText: '+0.50', san: '1... e5', positive: true }]);
    c.pinned.eval.set({ cp: 50, mate: null });
    c.pinned.best.set('e7e5');
    await fixture.whenStable();
    expect(el().querySelector('.pin-lines')!.textContent).toContain('+0.50');
    expect(c.barEval()?.cp).toBe(50);
    expect(c.bestArrows()).toEqual([{ from: 'e7', to: 'e5', brush: 'blue' }]);
    // Partie zu Ende: Engine und Knopf weg
    fixture.componentRef.setInput('game', { ...GAME, finished: true, result: '1-0' });
    await fixture.whenStable();
    expect(el().querySelector('app-live-board-pin')).toBeNull();
    expect(c.pinned.status()).toBe('off');
  });

  it('Gast: nur Browser-Engine und der Weg zur Anmeldung', async () => {
    await setup(false);
    (el().querySelector('.pin-btn') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(items().length).toBe(2);
    expect(document.querySelector('.cdk-overlay-container .pin-login')).not.toBeNull();
  });

  it('Hinweis statt Linien, wenn die Engine belegt ist', async () => {
    await setup(true);
    engines.setPin({ roundId: 'round001', gameId: 'game0001', fide: null }, { id: 'rhe_a', name: 'Server' });
    await fixture.whenStable();
    fixture.componentInstance.pinned.status.set('busy');
    await fixture.whenStable();
    expect(el().querySelector('.pin-note')!.textContent).toContain('tournaments.live.pin.busy');
  });
});
