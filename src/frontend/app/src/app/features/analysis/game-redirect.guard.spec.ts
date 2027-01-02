import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { gameRedirectGuard } from './game-redirect.guard';

@Component({ selector: 'app-blank', template: '' })
class BlankComponent {}

describe('gameRedirectGuard', () => {
  async function go(url: string, state?: object, isLoggedIn = true): Promise<string> {
    TestBed.configureTestingModule({ providers: [{ provide: AuthService, useValue: { isLoggedIn } }, provideRouter([
      { path: 'analysis', component: BlankComponent, canActivate: [gameRedirectGuard] },
      { path: 'games/:id', component: BlankComponent },
      { path: 'club-games/:id', component: BlankComponent },
      { path: 'g/:token', component: BlankComponent },
      { path: 'cg/:token', component: BlankComponent },
      { path: 's/:token/club-games/:id', component: BlankComponent },
      { path: '', component: BlankComponent },
    ])] });
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/');
    await router.navigateByUrl(url, { state });
    return router.url;
  }

  const cases: [string, object | undefined, string][] = [
    ['/analysis?blind=1&game=%2Fgames%2F5', undefined, '/games/5?blind=1'],
    ['/analysis?game=%2Fgames%2F5', { pgn: '1. e4 *' }, '/games/5'],
    ['/analysis?from=%2Fgames%2F5%3Fx%3D1', undefined, '/games/5'],
    ['/analysis?from=%2Fgames%2F5', { pgn: '1. e4 *' }, '/analysis?from=%2Fgames%2F5'],
    ['/analysis?from=%2Fgames%2F5&fen=x', undefined, '/analysis?from=%2Fgames%2F5&fen=x'],
    ['/analysis?from=%2Fgames', undefined, '/analysis?from=%2Fgames'],
    ['/analysis?blind=1&game=%2Fclub-games%2F5', undefined, '/club-games/5?blind=1'],
    ['/analysis?game=%2Fg%2FaB_-1', undefined, '/g/aB_-1'],
    ['/analysis?game=%2Fcg%2Fabc', undefined, '/cg/abc'],
    ['/analysis?game=%2Fs%2Fabc%2Fclub-games%2F5', undefined, '/s/abc/club-games/5'],
    ['/analysis?game=%2F%2Fevil', undefined, '/analysis?game=%2F%2Fevil'],
    ['/analysis?game=%2Fgames%2F5%2Fedit', undefined, '/analysis?game=%2Fgames%2F5%2Fedit'],
    ['/analysis', undefined, '/analysis'],
  ];
  for (const [url, state, expected] of cases) {
    it(`${url}${state ? ' mit PGN' : ''} → ${expected}`, async () => expect(await go(url, state)).toBe(expected));
  }

  it('ohne Konto bleibt die Vereinspartie mit PGN am Analysebrett (öffentlicher Saisonbericht)', async () => {
    const url = '/analysis?blind=1&game=%2Fclub-games%2F5&pgn=1.e4';
    expect(await go(url, undefined, false)).toBe(url);
  });
});
