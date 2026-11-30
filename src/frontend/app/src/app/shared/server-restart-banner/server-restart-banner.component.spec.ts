import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { ServerRestartService } from '../../core/server-restart.service';
import { TestServerRestartService, proxyError } from '../../testing/server-restart';
import { ServerRestartBannerComponent } from './server-restart-banner.component';

describe('ServerRestartBannerComponent', () => {
  it('steht nur während des Wartens, meldet sich als globaler Hinweis an und beim Abbau wieder ab', () => {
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
    expect(el.querySelector('.srb[role="status"]')?.textContent).toContain('common.serverRestart.title');
    expect(el.querySelector('mat-progress-bar')).not.toBeNull();
    expect(svc.bannerShown()).toBeTrue();

    fixture.destroy();
    expect(svc.bannerShown()).toBeFalse();
  });
});
