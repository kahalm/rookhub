import { TestBed, fakeAsync, flushMicrotasks } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { ServerRestartService } from '../../core/server-restart.service';
import { TestServerRestartService, proxyError } from '../../testing/server-restart';
import { ServerRestartBannerComponent } from './server-restart-banner.component';

describe('ServerRestartBannerComponent', () => {
  it('steht nur während des Wartens, meldet sich als globaler Hinweis an und beim Abbau wieder ab', fakeAsync(() => {
    TestBed.configureTestingModule({
      imports: [ServerRestartBannerComponent],
      providers: [provideTranslateService({ fallbackLang: 'en' }),
        { provide: ServerRestartService, useClass: TestServerRestartService }],
    });
    const svc = TestBed.inject(ServerRestartService) as TestServerRestartService;
    const fixture = TestBed.createComponent(ServerRestartBannerComponent);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.srb')).toBeNull();

    svc.report(proxyError(502));
    fixture.detectChanges();
    expect(el.querySelector('.srb')).toBeNull();   // Host-Probe läuft noch — noch kein „Update wird eingespielt“
    flushMicrotasks();                             // version.json antwortet → Neustart bestätigt
    fixture.detectChanges();
    expect(el.querySelector('.srb[role="status"]')?.textContent).toContain('common.serverRestart.title');
    expect(el.querySelector('mat-progress-bar')).not.toBeNull();
    expect(svc.bannerShown()).toBeTrue();

    fixture.destroy();
    expect(svc.bannerShown()).toBeFalse();
  }));

  it('Host weg (version.json antwortet nicht) → kein Neustart-Banner', fakeAsync(() => {
    TestBed.configureTestingModule({
      imports: [ServerRestartBannerComponent],
      providers: [provideTranslateService({ fallbackLang: 'en' }),
        { provide: ServerRestartService, useClass: TestServerRestartService }],
    });
    const svc = TestBed.inject(ServerRestartService) as TestServerRestartService;
    svc.hostUp = false;
    const fixture = TestBed.createComponent(ServerRestartBannerComponent);
    fixture.detectChanges();
    svc.report(proxyError(0));
    flushMicrotasks();
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('.srb')).toBeNull();
    expect(svc.log).toEqual(['unreachable']);
    fixture.destroy();
  }));
});
