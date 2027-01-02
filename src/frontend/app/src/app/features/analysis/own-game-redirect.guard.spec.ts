import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { ownGameRedirectGuard } from './own-game-redirect.guard';

@Component({ selector: 'app-blank', template: '' })
class BlankComponent {}

describe('ownGameRedirectGuard', () => {
  async function go(url: string, state?: object): Promise<string> {
    TestBed.configureTestingModule({ providers: [provideRouter([
      { path: 'analysis', component: BlankComponent, canActivate: [ownGameRedirectGuard] },
      { path: 'games/:id', component: BlankComponent },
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
    ['/analysis?blind=1&game=%2Fclub-games%2F5', undefined, '/analysis?blind=1&game=%2Fclub-games%2F5'],
    ['/analysis?game=%2Fgames%2F5%2Fedit', undefined, '/analysis?game=%2Fgames%2F5%2Fedit'],
    ['/analysis', undefined, '/analysis'],
  ];
  for (const [url, state, expected] of cases) {
    it(`${url}${state ? ' mit PGN' : ''} → ${expected}`, async () => expect(await go(url, state)).toBe(expected));
  }
});
