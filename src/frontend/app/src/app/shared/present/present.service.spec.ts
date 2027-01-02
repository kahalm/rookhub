import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { provideTranslateService } from '@ngx-translate/core';
import { SnackbarService } from '../../core/snackbar.service';
import { PresentView } from './present-frame';
import { ScreenLink, WindowLink, WindowMessage, windowChannel } from './present-link';
import { presentScores } from './present-scores';
import { PresentService } from './present.service';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const AFTER = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';

describe('PresentService', () => {
  let service: PresentService, http: HttpTestingController, warn: jasmine.Spy, view: PresentView | null;

  beforeEach(() => {
    sessionStorage.removeItem('rookhub_present'); localStorage.removeItem('rookhub_present_show');
    warn = jasmine.createSpy('warn');
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateService({ fallbackLang: 'en' }),
      { provide: MatDialog, useValue: { openDialogs: [] } }, { provide: SnackbarService, useValue: { warn } }] });
    service = TestBed.inject(PresentService);
    http = TestBed.inject(HttpTestingController);
    view = { fen: START };
    service.page = { presentView: () => view };
  });
  afterEach(() => { sessionStorage.removeItem('rookhub_present'); localStorage.removeItem('rookhub_present_show'); });

  const pair = () => { service.pair('123 456').subscribe(); http.expectOne('/api/presentations/pair').flush({ key: 'k1' }); };
  /** Das unterwegs befindliche Bild annehmen. */
  const accept = () => { const r = http.expectOne('/api/presentations/frame'); r.flush(null); return r.request; };
  const stop = () => { service.stop(); http.match('/api/presentations').forEach(r => r.flush(null)); tick(ScreenLink.RetryMs); };

  it('schickt das Brett der Seite und danach nur Änderungen', fakeAsync(() => {
    pair();
    const first = accept();
    expect([first.body.fen, first.headers.get('X-Presentation-Key')]).toEqual([START, 'k1']);
    tick(1000);
    http.expectNone('/api/presentations/frame');
    view = { fen: AFTER };
    tick(PresentService.TickMs);
    expect(accept().body.fen).toBe(AFTER);
    stop();
  }));

  it('eine Seite ohne Brett lässt das letzte Bild stehen', fakeAsync(() => {
    pair(); accept();
    service.page = {};
    tick(1000);
    http.expectNone('/api/presentations/frame');
    expect([service.hasBoard(), service.frame()?.fen]).toEqual([false, START]);
    stop();
  }));

  it('eingefroren geht nichts hinaus, beim Auftauen der jetzige Stand', fakeAsync(() => {
    pair(); accept(); tick(ScreenLink.GapMs);
    service.toggleFrozen();
    view = { fen: AFTER };
    tick(1000);
    http.expectNone('/api/presentations/frame');
    service.toggleFrozen();
    expect(accept().body.fen).toBe(AFTER);
    stop();
  }));

  it('Aufgabe: verdeckt, aufgelöst, und die nächste ist wieder verdeckt', fakeAsync(() => {
    view = { fen: AFTER, task: { key: 'a', fen: START } };
    pair();
    expect(accept().body.fen).toBe(START);
    tick(ScreenLink.GapMs);
    service.release();
    expect(accept().body.fen).toBe(AFTER);
    expect(service.hidden()).toBeNull();
    view = { fen: AFTER, task: { key: 'b', fen: START } };
    tick(ScreenLink.GapMs + PresentService.TickMs);
    expect(accept().body.fen).toBe(START);
    expect(service.hidden()).toBe('b');
    stop();
  }));

  it('Ergebnisse zählen während der Präsentation nur mit dem Schalter', fakeAsync(() => {
    expect(presentScores()).toBeTrue();
    pair(); accept();
    expect(presentScores()).toBeFalse();
    service.setScoring(true);
    expect(presentScores()).toBeTrue();
    stop();
    expect(presentScores()).toBeTrue();
  }));

  it('404 = Bildschirm weg: Ende mit Meldung; ein anderer Fehler wird wiederholt', fakeAsync(() => {
    pair();
    http.expectOne('/api/presentations/frame').flush(null, { status: 502, statusText: 'x' });
    expect(service.link()!.trouble()).toBeTrue();
    view = { fen: AFTER };
    tick(ScreenLink.RetryMs);
    const again = http.expectOne('/api/presentations/frame');
    expect(again.request.body.fen).withContext('das neueste Bild').toBe(AFTER);
    again.flush(null, { status: 404, statusText: 'x' });
    expect(service.link()).toBeNull();
    expect(warn).toHaveBeenCalledWith('present.screenGone');
    expect(sessionStorage.getItem('rookhub_present')).toBeNull();
  }));

  it('übersteht ein Neuladen', fakeAsync(() => {
    sessionStorage.setItem('rookhub_present', JSON.stringify({ screen: 'k9', scoring: true }));
    service.resume();
    expect(accept().headers.get('X-Presentation-Key')).toBe('k9');
    expect(presentScores()).toBeTrue();
    stop();
    expect(sessionStorage.getItem('rookhub_present')).toBeNull();
  }));

  it('verhindert der Browser das Fenster, beginnt nichts', () => {
    spyOn(window, 'open').and.returnValue(null);
    expect(service.openWindow()).toBeFalse();
    expect(service.link()).toBeNull();
  });
});

describe('WindowLink', () => {
  it('ein neues Fenster bekommt das letzte Bild, ein geschlossenes beendet', async () => {
    const got: WindowMessage[] = [], gone = jasmine.createSpy('gone'), audience = new BroadcastChannel(windowChannel('t1'));
    const heard = (n: number) => new Promise<void>(done => audience.onmessage = e => { got.push(e.data); if (got.length >= n) done(); });
    const three = heard(3), link = new WindowLink('t1', gone, 10_000);
    link.send({ fen: START, flipped: false });
    audience.postMessage({ type: 'hello' });
    await three;
    expect(got.map(m => m.type)).toEqual(['ping', 'frame', 'frame']);
    const end = heard(4);
    link.close();
    await end;
    expect(got[3].type).toBe('end');
    expect(gone).not.toHaveBeenCalled();
    audience.close();
  });

  it('meldet sich niemand, ist das Fenster weg', fakeAsync(() => {
    const gone = jasmine.createSpy('gone'), link = new WindowLink('t2', gone);
    tick(WindowLink.GoneMs);
    expect(gone).toHaveBeenCalledTimes(1);
    link.close();
  }));
});
