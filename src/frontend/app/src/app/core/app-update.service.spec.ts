import { DestroyRef, Injector, runInInjectionContext } from '@angular/core';
import { TestBed, fakeAsync, flush, flushMicrotasks, tick } from '@angular/core/testing';
import { SwUpdate } from '@angular/service-worker';
import { TranslateService } from '@ngx-translate/core';
import { Subject } from 'rxjs';
import { AppUpdateService, SW_ACTIVATE_TIMEOUT_MS, UPDATE_INSTALL_WAIT_MS } from './app-update.service';
import { ClientLogService } from './client-log.service';
import { SnackbarService } from './snackbar.service';

/**
 * Der Hinweis auf eine neue Fassung. Ohne ihn laeuft ein offener Tab nach einem Deploy
 * unbegrenzt auf der ALTEN Fassung weiter — der Service Worker liefert sie aus seinem
 * Zwischenspeicher aus, und zwar ohne jedes Anzeichen.
 */
describe('AppUpdateService', () => {
  let versionUpdates: Subject<{ type: string }>;
  let unrecoverable: Subject<{ reason: string }>;
  let action: Subject<void>;
  let shown: { message: string; action?: string; duration?: number }[];
  let checks: number;

  function setup(isEnabled = true): AppUpdateService {
    versionUpdates = new Subject();
    unrecoverable = new Subject();
    action = new Subject();
    shown = [];
    checks = 0;

    TestBed.configureTestingModule({
      providers: [
        {
          provide: SwUpdate,
          useValue: {
            isEnabled, versionUpdates, unrecoverable,
            checkForUpdate: () => { checks++; return Promise.resolve(false); },
          },
        },
        {
          provide: SnackbarService,
          useValue: {
            show: (message: string, opts: { action?: string; duration?: number }) => {
              shown.push({ message, ...opts });
              return { onAction: () => action };
            },
          },
        },
        { provide: TranslateService, useValue: { instant: (k: string) => k } },
        { provide: ClientLogService, useValue: { report: () => {} } },
      ],
    });
    return TestBed.inject(AppUpdateService);
  }

  /** Anhaengen mit einem echten DestroyRef, damit `takeUntilDestroyed` gilt. */
  function start(service: AppUpdateService): void {
    const injector = TestBed.inject(Injector);
    runInInjectionContext(injector, () => service.start(TestBed.inject(DestroyRef)));
  }

  it('bietet bei einer neuen Fassung das Neuladen an — und zwar bleibend', () => {
    const service = setup();
    start(service);

    versionUpdates.next({ type: 'VERSION_READY' });

    expect(shown.length).toBe(1);
    expect(shown[0].message).toBe('app.updateAvailable');
    expect(shown[0].action).toBe('app.reload');
    // duration 0: ein nach drei Sekunden verschwundener Hinweis ist derselbe wie keiner.
    expect(shown[0].duration).toBe(0);
  });

  it('Tab schon am Service Worker vorbei auf dieser Fassung: kein zweiter Hinweis, nur still umstellen', async () => {
    const service = setup() as any;
    const activate = jasmine.createSpy('activateUpdate').and.resolveTo(true);
    (TestBed.inject(SwUpdate) as any).activateUpdate = activate;
    service.loadedPastSw = true;
    service.currentVersion = '0.936.0';
    let server = '0.936.0';
    service.serverVersion = () => Promise.resolve(server);
    start(service);

    versionUpdates.next({ type: 'VERSION_READY' });
    await new Promise(r => setTimeout(r));
    expect(shown.length).toBe(0);
    expect(activate).toHaveBeenCalledTimes(1);

    server = '0.937.0';
    versionUpdates.next({ type: 'VERSION_READY' });
    await new Promise(r => setTimeout(r));
    expect(shown.length).withContext('eine wirklich neuere Fassung wird gemeldet').toBe(1);
  });

  it('laedt neu, wenn der Hinweis angetippt wird', () => {
    const service = setup();
    const reload = spyOn<any>(service, 'reloadApp');
    start(service);
    versionUpdates.next({ type: 'VERSION_READY' });

    action.next();

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('sieht von sich aus nach — beim Start und wenn der Tab zurueckkommt', () => {
    // Der Service Worker prueft von allein nur beim (Neu-)Start; ohne dieses Nachsehen merkt
    // eine lange offene Seite ein Deploy nie.
    const service = setup();
    start(service);
    expect(checks).toBe(1);

    document.dispatchEvent(new Event('visibilitychange'));

    expect(checks).toBe(2);
  });

  it('tut nichts, solange es keinen Service Worker gibt', () => {
    const service = setup(false);
    start(service);

    versionUpdates.next({ type: 'VERSION_READY' });

    expect(checks).toBe(0);
    expect(shown.length).toBe(0);
  });

  it('meldet eine gescheiterte Installation, ohne den Nutzer zu behelligen', () => {
    const service = setup();
    const clientLog = TestBed.inject(ClientLogService);
    const report = spyOn(clientLog, 'report');
    start(service);

    versionUpdates.next({ type: 'VERSION_INSTALLATION_FAILED', error: 'hash' } as never);

    expect(report).toHaveBeenCalledWith('sw_install_failed', 'hash');
    expect(shown.length).withContext('Telemetrie gehoert nicht auf den Bildschirm').toBe(0);
  });
});

/** U1: sofortige Prüfung für die Nicht-gefunden-Seite — Service Worker und Server-Changelog. */
describe('AppUpdateService.checkServer / checkServiceWorker / activateAndReload (U1)', () => {
  const never = () => new Promise<boolean>(() => {});

  function make(sw: { isEnabled?: boolean; check?: () => Promise<boolean>; activate?: (() => Promise<boolean>)[] } | null,
                server: string | null, own = '0.935.0', controls = true) {
    const answers = [...(sw?.activate ?? [])];
    const activateUpdate = jasmine.createSpy('activateUpdate')
      .and.callFake(() => (answers.length > 1 ? answers.shift()! : answers[0] ?? (() => Promise.resolve(true)))());
    const check = jasmine.createSpy('checkForUpdate').and.callFake(sw?.check ?? (() => Promise.resolve(false)));
    const versionUpdates = new Subject<{ type: string }>();
    const providers: unknown[] = [
      { provide: SnackbarService, useValue: { show: () => ({ onAction: () => new Subject() }) } },
      { provide: TranslateService, useValue: { instant: (k: string) => k } },
      { provide: ClientLogService, useValue: { report: () => {} } },
    ];
    if (sw) providers.push({ provide: SwUpdate, useValue: {
      isEnabled: sw.isEnabled ?? true, versionUpdates, unrecoverable: new Subject(), checkForUpdate: check, activateUpdate,
    } });
    TestBed.configureTestingModule({ providers: providers as never[] });
    const s = TestBed.inject(AppUpdateService) as any;
    s.currentVersion = own;
    s.serverVersion = () => Promise.resolve(server);
    s.replaceLocation = jasmine.createSpy('replaceLocation');
    s.reloadApp = jasmine.createSpy('reloadApp');
    s.swControlsTab = () => controls;
    return { s: s as AppUpdateService & { replaceLocation: jasmine.Spy; reloadApp: jasmine.Spy }, activateUpdate, check, versionUpdates };
  }

  it('Server neuer als die eigene Fassung → verfügbar mit Nummer, ohne den Service Worker zu fragen', async () => {
    const { s, check } = make({ check: never }, '0.936.0');
    expect(await s.checkServer()).toEqual({ available: true, version: '0.936.0' });
    expect(check).not.toHaveBeenCalled();
  });

  it('gleiche Fassung oder Server nicht erreichbar → nicht verfügbar', async () => {
    const { s } = make(null, '0.935.0');
    expect(await s.checkServer()).toEqual({ available: false, version: null });
    (s as any).serverVersion = () => Promise.resolve(null);
    expect(await s.checkServer()).toEqual({ available: false, version: null });
  });

  it('Service Worker findet eine Fassung → verfügbar ohne Nummer; Fehler und kein Service Worker → nichts', async () => {
    const { s, check } = make({ check: () => Promise.resolve(true) }, null);
    expect(await s.checkServiceWorker()).toEqual({ available: true, version: null });
    check.and.rejectWith(new Error('offline'));
    expect(await s.checkServiceWorker()).toEqual({ available: false, version: null });
    TestBed.resetTestingModule();
    expect(await make(null, null).s.checkServiceWorker()).toEqual({ available: false, version: null });
  });

  // UI-Sweep 2026-11-10 (d10-rk-404-ladekreis-haengt-ohne-sw-steuerung)
  it('Service Worker steuert den Tab nicht: checkForUpdate wird gar nicht gefragt', async () => {
    const { s, check } = make({ check: never }, '0.935.0', '0.935.0', false);
    expect(await s.checkServiceWorker()).toEqual({ available: false, version: null });
    expect(check).not.toHaveBeenCalled();
  });

  it('activateAndReload: erst aktivieren, dann neu laden (auch auf einer Adresse mit Sprungmarke); ohne Service Worker nur neu laden', async () => {
    const { s, activateUpdate } = make({}, '0.936.0');
    await s.activateAndReload();
    expect(activateUpdate).toHaveBeenCalledTimes(1);
    expect(s.reloadApp).toHaveBeenCalledTimes(1);
    expect(s.replaceLocation).not.toHaveBeenCalled();   // `replace` auf dieselbe Adresse mit # lädt nicht neu
    TestBed.resetTestingModule();
    const { s: without } = make(null, '0.936.0');
    await without.activateAndReload();
    expect(without.reloadApp).toHaveBeenCalledTimes(1);
  });

  /** „Aktualisieren“ muss auf die neue Fassung führen, auch wenn der Service Worker sie noch lädt (1.167.1). */
  describe('updateAndReload', () => {
    const no = () => Promise.resolve(false);
    const yes = () => Promise.resolve(true);

    function run(s: AppUpdateService, cancelled?: () => boolean) {
      const r: { value?: boolean } = {};
      void s.updateAndReload(cancelled).then(v => (r.value = v));
      flushMicrotasks();
      return r;
    }

    it('Fassung liegt bereit: aktivieren und neu laden, kein Warten', fakeAsync(() => {
      const { s, check } = make({ activate: [yes] }, '0.936.0');
      expect(run(s).value).toBeTrue();
      expect(s.reloadApp).toHaveBeenCalledTimes(1);
      expect(check).not.toHaveBeenCalled();
      flush();
    }));

    it('noch nicht geladen: erst NICHT neu laden, sondern warten, bis sie installiert ist', fakeAsync(() => {
      const { s, versionUpdates } = make({ check: never, activate: [no, yes] }, '0.936.0');
      const r = run(s);
      tick(UPDATE_INSTALL_WAIT_MS - 1);
      expect(r.value).toBeUndefined();
      expect(s.reloadApp).not.toHaveBeenCalled();
      versionUpdates.next({ type: 'VERSION_READY' });
      flushMicrotasks();
      expect(r.value).toBeTrue();
      expect(s.reloadApp).toHaveBeenCalledTimes(1);
      expect(s.replaceLocation).not.toHaveBeenCalled();
      flush();
    }));

    it('wird nicht fertig: nach der Wartezeit einmal am Service Worker vorbei laden', fakeAsync(() => {
      const { s } = make({ check: never, activate: [no] }, '0.936.0');
      const r = run(s);
      tick(UPDATE_INSTALL_WAIT_MS);
      flush();
      expect(r.value).toBeTrue();
      expect(s.replaceLocation).toHaveBeenCalledTimes(1);
      expect(s.replaceLocation.calls.mostRecent().args[0]).toContain('ngsw-bypass=1');
      expect(s.reloadApp).not.toHaveBeenCalled();
    }));

    it('Installation scheitert: ohne weiteres Warten am Service Worker vorbei', fakeAsync(() => {
      const { s } = make({ check: () => Promise.reject(new Error('hash')), activate: [no] }, '0.936.0');
      run(s);
      expect(s.replaceLocation).toHaveBeenCalledTimes(1);
      flush();
    }));

    it('Server nicht erreichbar: nichts laden, false', fakeAsync(() => {
      const { s } = make({ activate: [no] }, null);
      expect(run(s).value).toBeFalse();
      expect(s.replaceLocation).not.toHaveBeenCalled();
      expect(s.reloadApp).not.toHaveBeenCalled();
      flush();
    }));

    it('Service Worker steuert den Tab nicht (activateUpdate antwortet nie): gleich vorbei laden', fakeAsync(() => {
      const { s, activateUpdate } = make({ activate: [never] }, '0.936.0', '0.935.0', false);
      run(s);
      expect(activateUpdate).not.toHaveBeenCalled();
      expect(s.replaceLocation).toHaveBeenCalledTimes(1);
      flush();
    }));

    it('alles hängt: nach beiden Grenzen geht es trotzdem weiter', fakeAsync(() => {
      const { s } = make({ check: never, activate: [never] }, '0.936.0');
      run(s);
      tick(2 * SW_ACTIVATE_TIMEOUT_MS + UPDATE_INSTALL_WAIT_MS);
      flush();
      expect(s.replaceLocation).toHaveBeenCalledTimes(1);
    }));

    it('Seite beim Warten verlassen: kein Neuladen mehr', fakeAsync(() => {
      const { s, versionUpdates } = make({ check: never, activate: [no, yes] }, '0.936.0');
      let left = false;
      run(s, () => left);
      left = true;
      versionUpdates.next({ type: 'VERSION_READY' });
      flush();
      expect(s.reloadApp).not.toHaveBeenCalled();
      expect(s.replaceLocation).not.toHaveBeenCalled();
    }));

    it('ohne Service Worker (LeagueHub): einfacher Reload', fakeAsync(() => {
      const { s } = make(null, '0.936.0');
      expect(run(s).value).toBeTrue();
      expect(s.reloadApp).toHaveBeenCalledTimes(1);
    }));
  });
});
