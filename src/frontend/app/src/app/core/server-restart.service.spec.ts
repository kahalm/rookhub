import { HttpErrorResponse } from '@angular/common/http';
import { TestBed, fakeAsync, flushMicrotasks } from '@angular/core/testing';
import { TestServerRestartService, advance, proxyError } from '../testing/server-restart';
import {
  SERVER_RESTART_HOST_RECHECK_MS, SERVER_RESTART_MAX_WAIT_MS, SERVER_RESTART_POLL_MS, SERVER_RESTART_REARM_MS,
  ServerRestartService, isServerRestartError,
} from './server-restart.service';

describe('isServerRestartError', () => {
  it('502/503/504 vom Proxy und Verbindungsabbruch (0) bei vorhandenem Netz', () => {
    for (const s of [502, 503, 504, 0]) expect(isServerRestartError(proxyError(s), true)).withContext(String(s)).toBeTrue();
    expect(isServerRestartError(new HttpErrorResponse({ status: 0, error: new ProgressEvent('error') }), true)).toBeTrue();
  });

  it('echte Fehler bleiben Fehler: 500, 404, gewollte 502/503 der API (JSON-Rumpf), Gerät offline, kein HTTP-Fehler', () => {
    expect(isServerRestartError(proxyError(500), true)).toBeFalse();
    expect(isServerRestartError(proxyError(404), true)).toBeFalse();
    expect(isServerRestartError(new HttpErrorResponse({ status: 502, error: { message: 'Lichess unreachable' } }), true)).toBeFalse();
    expect(isServerRestartError(new HttpErrorResponse({ status: 503, error: { reason: 'notConfigured' } }), true)).toBeFalse();
    expect(isServerRestartError(proxyError(502), false)).toBeFalse();
    expect(isServerRestartError(new Error('x'), true)).toBeFalse();
    expect(isServerRestartError(null, true)).toBeFalse();
  });
});

describe('ServerRestartService', () => {
  let svc: TestServerRestartService;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [{ provide: ServerRestartService, useClass: TestServerRestartService }] });
    svc = TestBed.inject(ServerRestartService) as TestServerRestartService;
  });

  it('502 → wartet; nachgefragt wird erst, wenn jemand zusieht; Server zurück → erst Warteschlange, dann Erholung', fakeAsync(() => {
    svc.report(proxyError(502));
    expect(svc.waiting()).toBeTrue();
    advance(svc, SERVER_RESTART_POLL_MS[0]);
    expect(svc.probes).toBe(0);                  // niemand sieht zu → kein Netzverkehr

    const off = svc.watch();
    advance(svc, SERVER_RESTART_POLL_MS[0]);
    expect(svc.probes).toBe(1);
    expect(svc.waiting()).toBeTrue();            // noch nicht da

    svc.up = true;
    advance(svc, SERVER_RESTART_POLL_MS[1]);
    expect(svc.probes).toBe(2);
    expect(svc.log).toEqual(['flush']);          // Woodpecker-Ergebnis zuerst nachsenden
    expect(svc.waiting()).toBeFalse();
    expect(svc.recoveries()).toBe(1);
    off();
  }));

  it('neuere Frontend-Fassung am Server → Seite neu laden statt nur wiederholen', fakeAsync(() => {
    const off = svc.watch();
    svc.report(proxyError(503));
    svc.up = true;
    svc.newer = true;
    advance(svc, SERVER_RESTART_POLL_MS[0]);
    expect(svc.log).toEqual(['flush', 'reload']);
    expect(svc.recoveries()).toBe(0);
    off();
  }));

  it('ein anderer /api-Aufruf kommt durch → Warten endet sofort', fakeAsync(() => {
    const off = svc.watch();
    svc.report(proxyError(502));
    svc.reportSuccess();
    flushMicrotasks();
    expect(svc.waiting()).toBeFalse();
    expect(svc.recoveries()).toBe(1);
    off();
  }));

  it('500 startet kein Warten', () => {
    svc.report(proxyError(500));
    expect(svc.waiting()).toBeFalse();
  });

  it('Zeit um → Warten endet ohne Erholung; weitere Fehler starten kein neues Warten, bis wieder etwas durchkommt', fakeAsync(() => {
    const off = svc.watch();
    svc.report(proxyError(502));
    let waited = 0;
    while (svc.waiting() && waited <= SERVER_RESTART_MAX_WAIT_MS + 20_000) {
      advance(svc, 1000);
      waited += 1000;
    }
    expect(svc.waiting()).toBeFalse();
    expect(waited).toBeGreaterThanOrEqual(SERVER_RESTART_MAX_WAIT_MS);
    expect(waited).toBeLessThanOrEqual(SERVER_RESTART_MAX_WAIT_MS + 10_000);
    expect(svc.recoveries()).toBe(0);
    expect(svc.log).toEqual(['unreachable']);    // Sicherheitsnetz: nach 2 min „Server nicht erreichbar“
    // Backoff: in zwei Minuten deutlich weniger als 40 Nachfragen im 3-s-Takt
    expect(svc.probes).toBeLessThan(20);

    svc.report(proxyError(502));
    expect(svc.waiting()).toBeFalse();
    svc.reportSuccess();
    svc.report(proxyError(502));
    expect(svc.waiting()).toBeTrue();
    svc.up = true;
    advance(svc, SERVER_RESTART_POLL_MS[0]);
    off();
  }));

  it('Server war gar nicht weg (erste Nachfrage gelingt): kurz danach gilt derselbe Fehler als normaler Fehler', fakeAsync(() => {
    const off = svc.watch();
    svc.up = true;
    svc.report(proxyError(503));
    advance(svc, SERVER_RESTART_POLL_MS[0]);
    expect(svc.recoveries()).toBe(1);
    svc.report(proxyError(503));                 // z. B. ein Endpunkt, der selbst ohne Rumpf 503 antwortet
    expect(svc.waiting()).toBeFalse();           // keine Schleife Warten → Wiederholen → Fehler
    advance(svc, SERVER_RESTART_REARM_MS);
    svc.report(proxyError(503));
    expect(svc.waiting()).toBeTrue();
    advance(svc, SERVER_RESTART_POLL_MS[0]);
    off();
  }));

  it('Banner meldet sich an → Karten zeigen keinen eigenen Text', fakeAsync(() => {
    svc.report(proxyError(502));
    flushMicrotasks();
    expect(svc.bannerShown()).toBeFalse();
    const off = svc.registerBanner();
    expect(svc.bannerShown()).toBeTrue();
    off();
    expect(svc.bannerShown()).toBeFalse();
  }));

  it('Wartezeit ist 2 Minuten', () => {
    expect(SERVER_RESTART_MAX_WAIT_MS).toBe(2 * 60_000);
  });

  it('version.json erreichbar + API 502 → Neustart („Update wird eingespielt“), Host-Probe erst geprüft', fakeAsync(() => {
    svc.report(proxyError(502));
    expect(svc.waiting()).toBeTrue();            // Karten zeigen schon den Balken …
    expect(svc.checking()).toBeTrue();
    expect(svc.restarting()).toBeFalse();        // … aber noch keinen Neustart-Text
    flushMicrotasks();
    expect(svc.hostProbes).toBe(1);
    expect(svc.checking()).toBeFalse();
    expect(svc.restarting()).toBeTrue();
    expect(svc.log).toEqual([]);
    svc.reportSuccess();
    flushMicrotasks();
  }));

  it('version.json nicht erreichbar (Status 0) → sofort „Server nicht erreichbar“, kein Neustart', fakeAsync(() => {
    const off = svc.watch();
    svc.hostUp = false;
    svc.report(proxyError(0));
    flushMicrotasks();
    expect(svc.restarting()).toBeFalse();
    expect(svc.waiting()).toBeFalse();
    expect(svc.log).toEqual(['unreachable']);
    advance(svc, SERVER_RESTART_POLL_MS[0]);
    expect(svc.probes).toBe(0);                  // kein Warten auf die API
    expect(svc.recoveries()).toBe(0);
    off();
  }));

  it('Host-Probe wird zusammengefasst: viele Fehler → eine Probe; nach „Host weg“ eine Weile keine neue', fakeAsync(() => {
    svc.hostUp = false;
    for (let i = 0; i < 5; i++) svc.report(proxyError(0));
    flushMicrotasks();
    expect(svc.hostProbes).toBe(1);
    for (let i = 0; i < 5; i++) svc.report(proxyError(504));
    flushMicrotasks();
    expect(svc.hostProbes).toBe(1);              // Befund gilt noch
    advance(svc, SERVER_RESTART_HOST_RECHECK_MS);
    svc.hostUp = true;
    svc.report(proxyError(502));
    flushMicrotasks();
    expect(svc.hostProbes).toBe(2);
    expect(svc.restarting()).toBeTrue();         // jetzt ist der Host da → Neustart
    svc.reportSuccess();
    flushMicrotasks();
  }));

  it('API kommt während der Host-Probe durch → kein Neustart, Karten wiederholen', fakeAsync(() => {
    let resolveProbe!: (v: boolean) => void;
    svc.probeHost = () => new Promise<boolean>(r => { resolveProbe = r; });
    svc.report(proxyError(502));
    svc.reportSuccess();
    flushMicrotasks();
    expect(svc.waiting()).toBeFalse();
    expect(svc.recoveries()).toBe(1);
    resolveProbe(false);
    flushMicrotasks();
    expect(svc.log).toEqual(['flush']);          // kein „unreachable“ hinterher
  }));
});
