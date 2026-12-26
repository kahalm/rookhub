import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { GuessLichessSearchComponent } from './guess-lichess-search.component';

/** „Auch auf Lichess suchen“ (1.137.0): Vorgabe aus, sucht ein KONTO, ehrlicher Hinweis zu Meisterpartien. */
describe('GuessLichessSearchComponent', () => {
  let http: HttpTestingController;

  function mount(query: string) {
    TestBed.configureTestingModule({
      imports: [GuessLichessSearchComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' })],
    });
    http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(GuessLichessSearchComponent);
    fixture.componentRef.setInput('query', query);
    fixture.detectChanges();
    return fixture;
  }

  afterEach(() => http.verify());

  it('fragt Lichess nur, wenn man es einschaltet', fakeAsync(() => {
    const fixture = mount('DrNykterstein');
    tick(1000);
    http.expectNone('/api/explorer-games/lichess-search');
    expect(fixture.nativeElement.querySelector('.hint')).toBeNull();

    fixture.componentInstance.on.set(true);
    fixture.detectChanges();
    tick(600);
    const req = http.expectOne(r => r.url === '/api/explorer-games/lichess-search');
    expect(req.request.params.get('user')).toBe('DrNykterstein');
    req.flush({ user: 'DrNykterstein', found: true, games: [{ id: 'NqQzxGhB', white: 'DrNykterstein', whiteRating: 3200,
      black: 'x', blackRating: null, winner: 'white', speed: 'blitz', playedAt: null, opening: null }] });
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.hint a')?.getAttribute('href')).toBe('/master-games');
    expect(el.querySelector('.games a')?.getAttribute('href')).toBe('/explorer/game/lichess/NqQzxGhB');
  }));

  // d13-rk-vorlauf-boox-uebersichten: im niedrigen Fenster erst mit Suchtext (nur per CSS, der Schalter bleibt im DOM).
  it('gilt ohne Suchtext als leer, mit Suchtext oder eingeschaltet nicht', () => {
    const idle = (q: string, on = false) => {
      TestBed.resetTestingModule();
      const fixture = mount(q);
      fixture.componentInstance.on.set(on);
      fixture.detectChanges();
      return fixture.nativeElement.querySelector('.lichess-search').classList.contains('idle');
    };
    expect(idle('  ')).toBeTrue();
    expect(idle('Anna')).toBeFalse();
    expect(idle('', true)).toBeFalse();
    // d14-rk-punktepartie-vorlauf-laptop: auch am Laptop erst mit Suchtext.
    const css = ((GuessLichessSearchComponent as any).ɵcmp.styles as string[]).join('').replace(/\[_ngcontent-%COMP%\]/g, '').replace(/\s/g, '');
    expect(css).toMatch(/@media\(min-width:769px\)and\(max-height:800px\)\{.*?\.lichess-search\.idle\{display:none/);
  });

  it('ein Name mit Leerzeichen ist kein Kontoname: Hinweis, keine Anfrage', fakeAsync(() => {
    const fixture = mount('Bacrot Etienne');
    fixture.componentInstance.on.set(true);
    fixture.detectChanges();
    tick(600);
    fixture.detectChanges();
    http.expectNone('/api/explorer-games/lichess-search');
    expect(fixture.nativeElement.textContent).toContain('guess.lichess.invalid');
  }));

  it('kein Konto: sagt es', fakeAsync(() => {
    const fixture = mount('gibtsnicht');
    fixture.componentInstance.on.set(true);
    fixture.detectChanges();
    tick(600);
    http.expectOne(r => r.url === '/api/explorer-games/lichess-search').flush({ user: 'gibtsnicht', found: false, games: [] });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('guess.lichess.noAccount');
  }));
});
