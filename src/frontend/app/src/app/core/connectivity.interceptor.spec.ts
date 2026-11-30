import { HttpErrorResponse, HttpEvent, HttpHandlerFn, HttpRequest, HttpResponse } from '@angular/common/http';
import { TestBed, fakeAsync, flush, tick } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { of, throwError } from 'rxjs';
import { connectivityInterceptor } from './connectivity.interceptor';
import { ConnectivityService, SHOW_DELAY_MS } from './connectivity.service';
import { ServerRestartService } from './server-restart.service';

describe('connectivityInterceptor', () => {
  let connectivity: ConnectivityService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()]
    });
    connectivity = TestBed.inject(ConnectivityService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  /** Der Banner erscheint erst, wenn auch die Gegenprobe (/api/menu) des Service scheitert. */
  function failProbe(): void {
    httpMock.expectOne('/api/menu').error(new ProgressEvent('error'));
  }

  function run(req: HttpRequest<unknown>, next: HttpHandlerFn): void {
    TestBed.runInInjectionContext(() =>
      connectivityInterceptor(req, next).subscribe({ next: () => {}, error: () => {} }));
  }

  const okNext: HttpHandlerFn = () => of(new HttpResponse({ status: 200 }) as HttpEvent<unknown>);
  const failNext: HttpHandlerFn = () => throwError(() => new HttpErrorResponse({ status: 0 }));

  it('marks the API unreachable on a status-0 error for /api requests (after the debounce)', fakeAsync(() => {
    run(new HttpRequest('GET', '/api/menu'), failNext);
    failProbe();
    tick(SHOW_DELAY_MS);   // Banner ist entprellt — erst nach der Karenzzeit sichtbar
    expect(connectivity.problem()).toBe('unreachable');
    connectivity.reportApiSuccess();   // Ausblenden + Recheck-Intervall stoppen (fakeAsync-Timer-Hygiene)
    flush();
  }));

  // PWA/TWA-Fall: mit aktivem ngsw kommt Status 0 NIE an — der SW synthetisiert bei
  // gescheiterten Passthrough-Fetches eine 504-Antwort (ngsw-worker.js). Ohne diesen
  // Trigger bliebe das Verbindungs-Banner in der installierten App für immer stumm.
  it('marks the API unreachable on a service-worker-synthesized 504 for /api requests', fakeAsync(() => {
    run(new HttpRequest('GET', '/api/menu'), () => throwError(() => new HttpErrorResponse({ status: 504 })));
    failProbe();
    tick(SHOW_DELAY_MS);
    expect(connectivity.problem()).toBe('unreachable');
    connectivity.reportApiSuccess();
    flush();
  }));

  it('clears the unreachable state on the next successful /api response', () => {
    run(new HttpRequest('GET', '/api/menu'), failNext);
    run(new HttpRequest('GET', '/api/menu'), okNext);
    expect(connectivity.problem()).toBeNull();
  });

  it('ignores non-network errors (e.g. 500)', () => {
    run(new HttpRequest('GET', '/api/menu'), () => throwError(() => new HttpErrorResponse({ status: 500 })));
    expect(connectivity.problem()).toBeNull();
  });

  it('ignores status-0 errors on non-/api URLs (assets/i18n)', () => {
    run(new HttpRequest('GET', '/i18n/en.json'), failNext);
    expect(connectivity.problem()).toBeNull();
  });

  it('propagates the error to the caller', () => {
    let errored = false;
    TestBed.runInInjectionContext(() =>
      connectivityInterceptor(new HttpRequest('GET', '/api/x'), failNext)
        .subscribe({ next: () => {}, error: () => (errored = true) }));
    expect(errored).toBeTrue();
    connectivity.reportApiSuccess();   // schwebenden Debounce-Timer abräumen
  });

  it('meldet 502 vom Proxy an den ServerRestartService, ein Erfolg beendet das Warten; 500 nicht (Deploy, 30.11.)', () => {
    const restart = TestBed.inject(ServerRestartService);
    run(new HttpRequest('GET', '/api/x'), () => throwError(() => new HttpErrorResponse({ status: 500, error: 'x' })));
    expect(restart.waiting()).toBeFalse();
    run(new HttpRequest('GET', '/api/x'), () => throwError(() => new HttpErrorResponse({ status: 502, error: '<html>' })));
    expect(restart.waiting()).toBeTrue();
    expect(connectivity.problem()).toBeNull();   // 502 ist kein Netzfehler — kein zweiter Banner
    run(new HttpRequest('GET', '/api/menu'), okNext);
    // Erholung läuft asynchron (Warteschlange, Versionsprüfung) — angestoßen ist sie sofort
  });
});
