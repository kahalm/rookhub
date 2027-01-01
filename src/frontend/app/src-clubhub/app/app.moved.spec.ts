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
import { ClubHubAppComponent } from './app.component';

@Component({ standalone: true, template: '' })
class StubPageComponent {}

describe('ClubHubAppComponent Umzugshinweis', () => {
  async function shell(live: boolean) {
    localStorage.removeItem(MOVED_BANNER_KEY);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [ClubHubAppComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'de' }),
        provideRouter([{ path: '**', component: StubPageComponent }]),
        { provide: HandoffService, useValue: { consumeIncoming: () => Promise.resolve(false) } },
        { provide: LEGAL_SITE, useValue: { ...defaultLegalSite(), kind: 'clubhub' } },
        { provide: SITE_LOCATION, useValue: { origin: 'https://clubhub.oberschmid.homes', search: '' } },
        { provide: SISTERS_LIVE, useValue: live },
      ],
    });
    const f = TestBed.createComponent(ClubHubAppComponent);
    return async (url: string) => {
      await TestBed.inject(Router).navigateByUrl(url);
      f.detectChanges();
      return !!(f.nativeElement as HTMLElement).querySelector('app-moved-strip [role=region]');
    };
  }

  it('steht auf der alten Adresse über jeder Seite', async () => {
    const at = await shell(true);
    for (const url of ['/', '/gruppen']) expect(await at(url)).withContext(url).toBeTrue();
  });

  it('fehlt, solange die neuen Adressen nicht gelten', async () => {
    expect(await (await shell(false))('/')).toBeFalse();
  });
});
