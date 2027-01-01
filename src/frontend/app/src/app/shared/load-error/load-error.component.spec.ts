import { HttpErrorResponse } from '@angular/common/http';
import { TestBed, fakeAsync, flushMicrotasks } from '@angular/core/testing';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { SERVER_RESTART_MAX_WAIT_MS, SERVER_RESTART_POLL_MS, ServerRestartService } from '../../core/server-restart.service';
import { TestServerRestartService, advance, proxyError } from '../../testing/server-restart';
import { useRealTranslations } from '../../testing/real-translations';
import { LoadErrorComponent } from './load-error.component';

describe('LoadErrorComponent', () => {
  function render(messageKey?: string) {
    TestBed.configureTestingModule({
      imports: [LoadErrorComponent],
      providers: [provideTranslateService({ fallbackLang: 'en' }),
        { provide: ServerRestartService, useClass: TestServerRestartService }],
    });
    const fixture = TestBed.createComponent(LoadErrorComponent);
    if (messageKey) fixture.componentRef.setInput('messageKey', messageKey);
    fixture.detectChanges();
    return fixture;
  }

  it('zeigt die Standardmeldung und meldet den Erneut-Klick', () => {
    const fixture = render();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('common.loadFailed');
    let retried = 0;
    fixture.componentInstance.retry.subscribe(() => retried++);
    (el.querySelector('button') as HTMLButtonElement).click();
    expect(retried).toBe(1);
  });

  it('der Knopf heißt „Erneut versuchen“; „Nochmal“ gehört dem Übungsknopf (DESIGN 5.10)', async () => {
    const fixture = render();
    await useRealTranslations('de');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('button')!.textContent).toContain('Erneut versuchen');
    expect(TestBed.inject(TranslateService).instant('solver.actions.retry')).toBe('Nochmal');
  });

  it('nimmt einen eigenen Meldungsschluessel', () => {
    const el: HTMLElement = render('x.custom').nativeElement;
    expect(el.textContent).toContain('x.custom');
  });

  it('nennt mit Fehlerobjekt die Ursache (HTTP-Status), ohne keine (UX-040)', () => {
    const fixture = render();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.cause')).toBeNull();
    fixture.componentRef.setInput('error', new HttpErrorResponse({ status: 500 }));
    fixture.detectChanges();
    expect(el.querySelector('.cause')?.textContent).toContain('common.loadCause.status');
    expect(fixture.componentInstance.cause()).toEqual({ key: 'common.loadCause.status', params: { status: 500 } });
  });

  describe('Server startet neu (Deploy, Wunsch 30.11.)', () => {
    function setup(error: unknown, messageKey?: string) {
      const fixture = render(messageKey);
      const svc = TestBed.inject(ServerRestartService) as TestServerRestartService;
      svc.report(error);                       // so meldet es der connectivityInterceptor, bevor die Karte erscheint
      fixture.componentRef.setInput('error', error);
      fixture.detectChanges();
      flushMicrotasks();                       // Host-Probe (version.json) antwortet → Neustart bestätigt
      fixture.detectChanges();
      let retried = 0;
      fixture.componentInstance.retry.subscribe(() => retried++);
      return { fixture, svc, el: fixture.nativeElement as HTMLElement, retries: () => retried };
    }

    it('502 → „Update wird eingespielt“ mit Laufbalken statt Fehler; Server zurück → wiederholt von selbst, einmal', fakeAsync(() => {
      const { fixture, svc, el, retries } = setup(proxyError(502));
      expect(el.querySelector('[role="alert"]')).toBeNull();
      expect(el.querySelector('[role="status"]')?.textContent).toContain('common.serverRestart.title');
      expect(el.textContent).toContain('common.serverRestart.hint');
      expect(el.querySelector('mat-progress-bar')).not.toBeNull();
      expect(el.textContent).not.toContain('common.loadCause.status');
      expect(el.querySelector('button')).toBeNull();

      advance(svc, SERVER_RESTART_POLL_MS[0]);
      expect(svc.probes).toBe(1);              // die Karte sieht zu → es wird nachgefragt
      expect(retries()).toBe(0);
      svc.up = true;
      advance(svc, SERVER_RESTART_POLL_MS[1]);
      fixture.detectChanges();
      expect(retries()).toBe(1);
      expect(svc.waiting()).toBeFalse();
      advance(svc, 60_000);
      expect(retries()).toBe(1);
    }));

    it('ohne Fehlerobjekt gilt der globale Zustand (Woodpecker-Löser, ältere Aufrufer)', fakeAsync(() => {
      const fixture = render('book.status.loadError');
      const svc = TestBed.inject(ServerRestartService) as TestServerRestartService;
      svc.report(proxyError(504));
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('[role="status"]')).not.toBeNull();
      svc.up = true;
      advance(svc, SERVER_RESTART_POLL_MS[0]);
    }));

    it('Host weg (version.json antwortet nicht): kurz nur der Balken, dann sofort der normale Fehler — kein „Update“', fakeAsync(() => {
      const fixture = render();
      const svc = TestBed.inject(ServerRestartService) as TestServerRestartService;
      svc.hostUp = false;
      const error = new HttpErrorResponse({ status: 0, url: '/api/x' });
      svc.report(error);
      fixture.componentRef.setInput('error', error);
      fixture.detectChanges();
      const el: HTMLElement = fixture.nativeElement;
      expect(el.querySelector('mat-progress-bar')).not.toBeNull();       // Probe läuft
      expect(el.textContent).not.toContain('common.serverRestart.title');
      flushMicrotasks();
      fixture.detectChanges();
      expect(el.querySelector('[role="alert"]')).not.toBeNull();
      expect(el.textContent).not.toContain('common.serverRestart.title');
      expect(svc.log).toEqual(['unreachable']);
    }));

    it('500 bleibt ein normaler Fehler — auch wenn gerade auf einen Neustart gewartet wird', fakeAsync(() => {
      const { fixture, svc, el, retries } = setup(proxyError(500));
      expect(svc.waiting()).toBeFalse();
      expect(el.querySelector('[role="alert"]')?.textContent).toContain('common.loadCause.status');
      svc.report(proxyError(502));            // anderer Abruf meldet einen Neustart
      fixture.detectChanges();
      expect(el.querySelector('[role="alert"]')).not.toBeNull();
      svc.up = true;
      advance(svc, SERVER_RESTART_POLL_MS[0]);
      expect(retries()).toBe(0);
    }));

    it('Zeit um → normaler Fehler mit „Erneut versuchen“', fakeAsync(() => {
      const { fixture, svc, el, retries } = setup(proxyError(502), 'book.status.loadError');
      while (svc.waiting()) advance(svc, 5000);
      expect(svc.clock).toBeGreaterThanOrEqual(SERVER_RESTART_MAX_WAIT_MS);
      fixture.detectChanges();
      expect(retries()).toBe(0);
      const alert = el.querySelector('[role="alert"]');
      expect(alert?.textContent).toContain('book.status.loadError');
      expect(alert?.textContent).toContain('common.loadCause.status');
      (el.querySelector('button.retry') as HTMLButtonElement).click();
      expect(retries()).toBe(1);
    }));

    it('globaler Hinweis steht schon → in der Karte nur der Laufbalken, kein zweiter Text', fakeAsync(() => {
      const { fixture, svc, el } = setup(proxyError(503));
      const off = svc.registerBanner();
      fixture.detectChanges();
      expect(el.querySelector('mat-progress-bar')).not.toBeNull();
      expect(el.textContent).not.toContain('common.serverRestart.hint');
      off();
      svc.up = true;
      advance(svc, SERVER_RESTART_POLL_MS[0]);
    }));
  });
});
