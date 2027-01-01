import { Component, input } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { AuthService } from '../../../core/auth.service';
import { SnackbarService } from '../../../core/snackbar.service';
import { ChessBoardComponent } from '../../../shared/pgn-viewer/chess-board.component';
import { GameCheckComponent, SPOTS_PAGE } from './game-check.component';
import { CheckResult, CheckSpot, GameCheckService, defaultSettings, parseSettings, reviewFens } from './game-check.service';

@Component({ selector: 'app-chess-board', standalone: true, template: '' })
class FakeBoardComponent {
  readonly fen = input(''); readonly flipped = input(false); readonly arrows = input<unknown>(); readonly fullscreenMode = input('');
}

const FEN = 'rnbqkbnr/pppp1ppp/8/4p3/2P5/8/PP1PPPPP/RNBQKBNR w KQkq - 0 2';
const spot = (over: Partial<CheckSpot> = {}): CheckSpot => ({
  kind: 'own', color: 'w', fen: FEN, path: ['c4', 'e5'], san: 'Nf3', uci: 'g1f3', count: 1, hidden: false,
  expected: [{ san: 'Nc3', uci: 'b1c3', repertoires: [{ id: 4, name: 'Englisch' }] }],
  games: [{ id: 9, ply: 3, white: 'Anna', black: 'Ben', result: '1-0', playedAt: '2026-12-20T18:00:00Z', source: 'pgn' }],
  ...over,
});
const result = (spots: CheckSpot[], over: Partial<CheckResult> = {}): CheckResult => ({
  checked: 5, inRepertoire: 2, truncated: false, withoutDate: 0, unreadable: 0, withoutRepertoire: 0, pending: 0, spots, ...over,
});

describe('GameCheckComponent (Partien prüfen)', () => {
  let http: HttpTestingController, fixture: ComponentFixture<GameCheckComponent>;
  const user = { userId: 1 };
  const el = () => fixture.nativeElement as HTMLElement;
  const q = (s: string) => el().querySelector<HTMLElement>(s);
  const click = (s: string) => { q(s)!.click(); fixture.detectChanges(); };
  const settingsUrl = '/api/view-state/repertoire.gameCheck', treeUrl = '/api/view-state/repertoire.mergedTree';

  beforeEach(() => {
    user.userId = 1;
    TestBed.configureTestingModule({
      imports: [GameCheckComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideTranslateService(), provideRouter([]),
        { provide: AuthService, useValue: { get currentUser() { return user; } } },
      ],
    });
    TestBed.overrideComponent(GameCheckComponent, { remove: { imports: [ChessBoardComponent] }, add: { imports: [FakeBoardComponent] } });
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  /** `saved` = gemerkte Einstellungen, `null` = nichts gemerkt, `'error'` = nicht erreichbar. */
  function open(saved: unknown = null): void {
    fixture = TestBed.createComponent(GameCheckComponent);
    fixture.detectChanges();
    const r = http.expectOne(settingsUrl);
    if (saved === 'error') r.flush('', { status: 500, statusText: 'x' }); else if (saved === null) r.flush(null, { status: 204, statusText: 'x' }); else r.flush(saved as object);
    fixture.detectChanges();
  }
  /** Prüfen drücken; gibt den Rumpf der Prüfung zurück. */
  function check(answer: CheckResult, scope: unknown = null): unknown {
    click('.check');
    http.match(r => r.url === settingsUrl && r.method === 'PUT').forEach(r => r.flush(null));
    const tree = http.expectOne(treeUrl);
    if (scope) tree.flush(scope); else tree.flush(null, { status: 204, statusText: 'x' });
    const r = http.expectOne('/api/repertoires/game-check');
    r.flush(answer);
    fixture.detectChanges();
    return r.request.body;
  }

  it('Vorgabe: 30 Tage zurück, alle Bedenkzeiten außer Bullet', () => {
    expect(defaultSettings(new Date(2026, 11, 29))).toEqual({ from: '2026-11-29', speeds: ['blitz', 'rapid', 'classical', 'daily', 'unknown'], online: false });
    expect(parseSettings({ from: 'gestern', speeds: ['schnell'] }, new Date(2026, 11, 29)).from).toBe('2026-11-29');
    expect(parseSettings({ from: '2026-12-24', speeds: ['bullet'] })).toEqual({ from: '2026-12-24', speeds: ['bullet'], online: false });
    expect(parseSettings({ online: true }).online).toBeTrue();
    expect(parseSettings({ online: 'ja' }).online).toBeFalse();
  });

  it('prüft erst auf Knopfdruck, mit gemerktem Datum und der Auswahl des Gesamtbaums, und merkt sich die Einstellung', () => {
    open({ from: '2026-12-01', speeds: ['rapid'] });
    click('.check');
    const saved = http.expectOne(r => r.url === settingsUrl && r.method === 'PUT');
    expect(saved.request.body).toEqual({ from: '2026-12-01', speeds: ['rapid'], online: false });
    saved.flush(null);
    http.expectOne(treeUrl).flush({ color: 'b', include: [7], exclude: [8] });
    const r = http.expectOne('/api/repertoires/game-check');
    expect(r.request.body).toEqual({ from: '2026-12-01', speeds: ['rapid'], online: false, include: [7], exclude: [8] });
    r.flush(result([]));
  });

  it('nicht lesbarer Stand wird nicht überschrieben', () => {
    open('error');
    click('.check');
    http.expectNone(r => r.method === 'PUT');
    http.expectOne(treeUrl).flush(null, { status: 204, statusText: 'x' });
    http.expectOne('/api/repertoires/game-check').flush(result([]));
  });

  it('ohne Bedenkzeit ist der Knopf gesperrt und der Grund sichtbar', () => {
    open();
    fixture.componentInstance.setSpeeds([]);
    fixture.detectChanges();
    expect(q('.check')!.hasAttribute('disabled')).toBeTrue();
    expect(q('.why')!.textContent).toContain('needSpeed');
  });

  it('trennt eigene Abweichungen, Gegner und Ende; Links in Partie und Baum', () => {
    open();
    check(result([spot(), spot({ kind: 'opponent', uci: 'b7b6', san: 'b6' }), spot({ kind: 'end', uci: 'a2a3', san: 'a3', expected: [] })]));
    expect([...el().querySelectorAll('section.spots')].map(s => s.className)).toEqual(['spots kind-own', 'spots kind-opponent', 'spots kind-end']);
    const own = q('.kind-own')!;
    expect(own.querySelector('.played strong')!.textContent).toBe('2.Nf3');
    expect(fixture.componentInstance.line(spot())).toBe('1.c4 e5');
    expect(own.querySelector('.expected')!.textContent).toContain('Englisch');
    expect(own.querySelector('.games a')!.getAttribute('href')).toBe('/games/9?ply=3');
    expect(own.querySelector('.to-tree')!.getAttribute('href')).toBe('/repertoires/tree?moves=c4,e5&color=w');
    expect(q('.kind-end .expected')).toBeNull();
  });

  it('Online-Partien nur auf Wunsch; sie führen zur Plattform, gespeicherte in die App', () => {
    open();
    fixture.componentInstance.setOnline(true);
    const game = spot().games[0];
    const body = check(result([spot({ count: 2, games: [game, { ...game, id: null, url: 'https://lichess.org/abcd1234' }] })],
      { online: [{ platform: 'lichess', status: 'ok', count: 12, truncated: false }, { platform: 'chess.com', status: 'noName', count: 0, truncated: false }] }));
    expect((body as { online: boolean }).online).toBeTrue();
    expect([...el().querySelectorAll('.games a')].map(a => a.getAttribute('href'))).toEqual(['/games/9?ply=3', 'https://lichess.org/abcd1234']);
    expect(el().querySelectorAll('.online-state').length).toBe(1);
    expect(q('.no-names')).toBeNull();
  });

  it('ohne Namen im Profil führt ein Hinweis dorthin; eine Sperre steht da', () => {
    open();
    check(result([], { online: [{ platform: 'lichess', status: 'noName', count: 0, truncated: false }, { platform: 'chess.com', status: 'noName', count: 0, truncated: false }] }));
    expect(q('.no-names a')!.getAttribute('href')).toBe('/profile');
    check(result([], { online: [{ platform: 'lichess', status: 'limited', count: 0, truncated: false }, { platform: 'chess.com', status: 'noName', count: 0, truncated: false }] }));
    expect(q('.online-state')!.textContent).toContain('limited');
    expect(q('.no-names')).toBeNull();
  });

  it('zeigt je Abschnitt eine Portion und lädt die nächste nach', () => {
    open();
    check(result(Array.from({ length: SPOTS_PAGE + 3 }, (_, i) => spot({ uci: 'a2a' + i }))));
    expect(el().querySelectorAll('.row').length).toBe(SPOTS_PAGE);
    click('.more');
    expect(el().querySelectorAll('.row').length).toBe(SPOTS_PAGE + 3);
    expect(q('.more')).toBeNull();
  });

  it('Ausblenden nimmt die Stelle aus Liste und Wiederholung, Einblenden bringt sie zurück', () => {
    open();
    check(result([spot()]));
    click('.hide');
    const r = http.expectOne('/api/repertoires/game-check/hidden');
    expect(r.request.body).toEqual({ color: 'w', fen: FEN, uci: 'g1f3', hidden: true });
    r.flush(null);
    fixture.detectChanges();
    expect(q('.row')).toBeNull();
    expect(TestBed.inject(GameCheckService).reviewFens).toEqual([]);
    click('.toggle-hidden');
    expect(q('.row.is-hidden')).not.toBeNull();
    expect(q('.review')).toBeNull();
    click('.hide');
    http.expectOne('/api/repertoires/game-check/hidden').flush(null);
    fixture.detectChanges();
    expect(q('.row')!.classList).not.toContain('is-hidden');
    expect(q('.review')).not.toBeNull();
  });

  it('scheitert das Ausblenden, bleibt die Stelle stehen', () => {
    open();
    check(result([spot()]));
    const info = spyOn(TestBed.inject(SnackbarService), 'info');
    click('.hide');
    http.expectOne('/api/repertoires/game-check/hidden').flush('', { status: 500, statusText: 'x' });
    fixture.detectChanges();
    expect(info).toHaveBeenCalled();
    expect(q('.row')).not.toBeNull();
  });

  it('Ergebnis steht nach der Rückkehr noch da, aber nicht für ein anderes Konto', () => {
    open();
    check(result([spot()]));
    open();
    expect(q('.row')).not.toBeNull();
    user.userId = 2;
    open();
    expect(q('.row')).toBeNull();
  });

  it('Ladefehler mit „Erneut versuchen“', () => {
    open();
    click('.check');
    http.match(r => r.method === 'PUT').forEach(r => r.flush(null));
    http.expectOne(treeUrl).flush(null, { status: 204, statusText: 'x' });
    http.expectOne('/api/repertoires/game-check').flush('', { status: 500, statusText: 'x' });
    fixture.detectChanges();
    expect(q('app-load-error')).not.toBeNull();
  });

  it('reviewFens: nur eigene Abweichungen, jede Stellung einmal', () => {
    expect(reviewFens(result([spot(), spot({ uci: 'e2e3' }), spot({ kind: 'opponent', fen: 'x' }), spot({ fen: 'y', hidden: true })]))).toEqual([FEN]);
  });
});
