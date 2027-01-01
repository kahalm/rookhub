import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { Router, provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { HandoffService } from '@rh/core/handoff.service';
import { LEGAL_SITE, defaultLegalSite } from '@rh/core/legal-site';
import { MOVED_BANNER_KEY, SISTERS_LIVE, SITE_LOCATION } from '@rh/shared/moved-banner/moved-notice';
import { SwUpdate } from '@angular/service-worker';
import { Subject } from 'rxjs';
import { TurnierAppComponent } from './app.component';

@Component({ standalone: true, template: '' })
class StubPageComponent {}

describe('TurnierAppComponent Umzugshinweis', () => {
  async function shell(live: boolean) {
    localStorage.removeItem(MOVED_BANNER_KEY);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [TurnierAppComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'de' }),
        provideRouter([{ path: '**', component: StubPageComponent }]),
        { provide: HandoffService, useValue: { consumeIncoming: () => Promise.resolve(false) } },
        { provide: LEGAL_SITE, useValue: { ...defaultLegalSite(), kind: 'turnier' } },
        { provide: SITE_LOCATION, useValue: { origin: 'https://tournament.oberschmid.homes', search: '' } },
        { provide: SISTERS_LIVE, useValue: live },
        { provide: SwUpdate, useValue: { isEnabled: false, versionUpdates: new Subject<unknown>(), unrecoverable: new Subject<unknown>(),
          checkForUpdate: () => Promise.resolve(false) } },
      ],
    });
    const f = TestBed.createComponent(TurnierAppComponent);
    return async (url: string) => {
      await TestBed.inject(Router).navigateByUrl(url);
      f.detectChanges();
      return !!(f.nativeElement as HTMLElement).querySelector('app-moved-banner [role=region]');
    };
  }

  it('steht über den Seiten, nicht über geteilten Turnieren und Live-Brettern', async () => {
    const at = await shell(true);
    for (const url of ['/tournaments/calendar', '/tournaments/12']) expect(await at(url)).withContext(url).toBeTrue();
    for (const url of ['/t/12', '/live/abc', '/live/lichess/r1', '/tournaments/12/live']) expect(await at(url)).withContext(url).toBeFalse();
  });

  it('fehlt, solange die neuen Adressen nicht gelten', async () => {
    expect(await (await shell(false))('/tournaments/calendar')).toBeFalse();
  });
});
