import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { GuessPositionLinkComponent } from './guess-position-link.component';

describe('GuessPositionLinkComponent', () => {
  const maroczy = 'r1bqk2r/pp1nppbp/2np2p1/8/2P1P3/2N5/PPN1BPPP/R1BQ1RK1 b kq - 0 9';
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [GuessPositionLinkComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideTranslateService({ fallbackLang: 'en' })],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  function mount(fen: string) {
    const fixture = TestBed.createComponent(GuessPositionLinkComponent);
    fixture.componentRef.setInput('fen', fen);
    fixture.detectChanges();
    return fixture;
  }

  it('zählt erst nach der Ruhezeit und verlinkt /guess mit der FEN', fakeAsync(() => {
    const fixture = mount(maroczy);
    http.expectNone('/api/guess-tree/count');
    tick(400);
    const req = http.expectOne(r => r.url === '/api/guess-tree/count');
    expect(req.request.params.get('fen')).toBe(maroczy);
    req.flush({ fen: 'k', playable: 0, library: 41 });
    fixture.detectChanges();

    const a: HTMLAnchorElement = fixture.nativeElement.querySelector('a.go');
    expect(a).toBeTruthy();
    expect(decodeURIComponent(a.getAttribute('href')!)).toContain('/guess?fen=' + maroczy);
    expect(a.getAttribute('href')).toContain('scope=all');   // nichts spielbar → gleich „Alle“
    expect(fixture.nativeElement.querySelector('.counts')).toBeTruthy();
  }));

  it('sagt es, wenn keine Partie durch die Stellung geht', fakeAsync(() => {
    const fixture = mount(maroczy);
    tick(400);
    http.expectOne(r => r.url === '/api/guess-tree/count').flush({ fen: 'k', playable: 0, library: 0 });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('a.go')).toBeNull();
    expect(fixture.nativeElement.querySelector('.none')).toBeTruthy();
  }));

  it('bleibt in der Grundstellung unsichtbar und fragt nichts', fakeAsync(() => {
    const fixture = mount('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    tick(1000);
    http.expectNone('/api/guess-tree/count');
    expect(fixture.nativeElement.textContent.trim()).toBe('');
  }));
});
