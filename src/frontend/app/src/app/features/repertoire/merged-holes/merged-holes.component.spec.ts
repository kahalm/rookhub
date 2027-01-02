import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { ViewStateService } from '../../../core/view-state.service';
import { MergedHolesComponent } from './merged-holes.component';

const HOLE = {
  color: 'b', fen: 'rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2', startFen: null, path: ['e4', 'c5'], san: 'Nc3', uci: 'b1c3',
  share: 0.3, games: 300, positionGames: 1000, frequency: 0.15, opening: null, eco: null,
};

describe('MergedHolesComponent', () => {
  async function open(url: string, answer: object) {
    TestBed.configureTestingModule({ providers: [
      provideRouter([{ path: 'repertoires/holes', component: MergedHolesComponent }]), provideNoopAnimations(), provideTranslateService(), provideHttpClient(), provideHttpClientTesting(),
      { provide: ViewStateService, useValue: { get: () => of({ color: 'w', include: [9], exclude: [3] }), save: () => of(true) } },
    ] });
    const http = TestBed.inject(HttpTestingController), harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    http.match('/api/repertoires/explorer/sources').forEach(r => r.flush({ online: true, local: true, localRatings: [1800], localSpeeds: ['blitz'] }));
    harness.detectChanges();
    const el = harness.routeNativeElement!;
    const search = () => {
      (el.querySelector('button.search') as HTMLButtonElement).click();
      const req = http.expectOne('/api/repertoires/explorer-analysis');
      req.flush({ complete: true, positionsAnalyzed: 1, positionsPending: 0, holes: [], lineFrequencies: null, ...answer });
      harness.detectChanges();
      return req.request.body;
    };
    return { harness, el, search };
  }
  const link = (el: HTMLElement) => el.querySelector<HTMLAnchorElement>('a.to-tree')?.getAttribute('href');

  it('sucht über die Auswahl des Gesamtbaums, zeigt das Loch und öffnet die Stellung davor im Baum', async () => {
    const { harness, el, search } = await open('/repertoires/holes?color=b', { holes: [HOLE], repertoires: 2 });
    expect(search()).toEqual(jasmine.objectContaining({ color: 'b', include: [9], exclude: [3] }));
    expect(link(el)).toBeUndefined();
    (el.querySelector('button.hole') as HTMLButtonElement).click();
    harness.detectChanges();
    expect(link(el)).toBe('/repertoires/tree?color=b&moves=e4,c5');
  });

  it('andere Farbe: Ergebnis weg, Adresse nachgeführt; die engere Auswahl bleibt', async () => {
    const { harness, el, search } = await open('/repertoires/holes?color=b&only=12', { holes: [HOLE], repertoires: 1 });
    expect(search().only).toEqual([12]);
    expect(el.querySelector('.against')!.textContent).toContain('repertoire.mergedHoles.againstOnly');
    expect(el.querySelector('.against a')!.getAttribute('href')).toBe('/repertoires/tree?color=b');
    (el.querySelector('mat-button-toggle button') as HTMLButtonElement).click();
    await harness.fixture.whenStable();
    harness.detectChanges();
    expect(el.querySelector('button.hole')).toBeNull();
    expect(TestBed.inject(Router).url).toBe('/repertoires/holes?color=w&only=12');
    expect(search().color).toBe('w');
  });

  it('ohne Linien dieser Farbe steht das da, nicht „keine Löcher“', async () => {
    const { el, search } = await open('/repertoires/holes', { repertoires: 0 });
    search();
    expect(el.querySelector('.list-head')!.textContent).toContain('repertoire.mergedHoles.noLines');
  });
});
