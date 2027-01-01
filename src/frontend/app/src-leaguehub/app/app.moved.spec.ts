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
import { provideTestClub } from './core/club-context.testing';
import { LeagueHubAppComponent } from './app.component';

@Component({ standalone: true, template: '' })
class StubPageComponent {}

describe('LeagueHubAppComponent Umzugshinweis', () => {
  async function shell(live: boolean) {
    localStorage.removeItem(MOVED_BANNER_KEY);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [LeagueHubAppComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'de' }),
        provideRouter([{ path: '**', component: StubPageComponent }]),
        { provide: HandoffService, useValue: { consumeIncoming: () => Promise.resolve(false) } },
        { provide: LEGAL_SITE, useValue: { ...defaultLegalSite(), kind: 'leaguehub' } },
        { provide: SITE_LOCATION, useValue: { origin: 'https://leaguehub.oberschmid.homes', search: '' } },
        { provide: SISTERS_LIVE, useValue: live },
        provideTestClub(null),
      ],
    });
    const f = TestBed.createComponent(LeagueHubAppComponent);
    return async (url: string) => {
      await TestBed.inject(Router).navigateByUrl(url);
      f.detectChanges();
      return !!(f.nativeElement as HTMLElement).querySelector('app-moved-strip [role=region]');
    };
  }

  it('steht über den Seiten, nicht über geteilten Begegnungen und Partien', async () => {
    const at = await shell(true);
    for (const url of ['/', '/verein', '/login']) expect(await at(url)).withContext(url).toBeTrue();
    for (const url of ['/s/abc', '/partie/abc']) expect(await at(url)).withContext(url).toBeFalse();
  });

  it('fehlt, solange die neuen Adressen nicht gelten', async () => {
    expect(await (await shell(false))('/')).toBeFalse();
  });
});
