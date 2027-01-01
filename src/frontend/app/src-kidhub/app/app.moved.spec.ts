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
import { KidHubAppComponent } from './app.component';
import { KidsMoveService } from './core/kids-move.service';
import { KidsStarsStore } from './core/kids-stars.store';

@Component({ standalone: true, template: '' })
class StubPageComponent {}

describe('KidHubAppComponent Umzugshinweis', () => {
  const handoff = { consumeIncoming: () => Promise.resolve(false), jumpToNewAddress: jasmine.createSpy('jumpToNewAddress').and.resolveTo() };
  async function shell(live: boolean) {
    localStorage.removeItem(MOVED_BANNER_KEY);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [KidHubAppComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'de' }),
        provideRouter([{ path: '**', component: StubPageComponent }]),
        { provide: HandoffService, useValue: handoff },
        { provide: LEGAL_SITE, useValue: { ...defaultLegalSite(), kind: 'kidhub' } },
        { provide: SITE_LOCATION, useValue: { origin: 'https://kidhub.oberschmid.homes', search: '' } },
        { provide: SISTERS_LIVE, useValue: live },
        { provide: SwUpdate, useValue: { isEnabled: false, versionUpdates: new Subject<unknown>(), unrecoverable: new Subject<unknown>(),
          checkForUpdate: () => Promise.resolve(false) } },
      ],
    });
    const f = TestBed.createComponent(KidHubAppComponent);
    return async (url: string) => {
      await TestBed.inject(Router).navigateByUrl(url);
      f.detectChanges();
      return !!(f.nativeElement as HTMLElement).querySelector('app-moved-strip [role=region]');
    };
  }

  it('steht auf Start und Karten, nicht mitten im Spiel', async () => {
    const at = await shell(true);
    for (const url of ['/', '/levels', '/stars', '/courses']) expect(await at(url)).withContext(url).toBeTrue();
    for (const url of ['/levels/3', '/stars/2', '/stars/free', '/courses/7', '/endless']) expect(await at(url)).withContext(url).toBeFalse();
  });

  it('gibt dem Wechsel den Spielstand ohne Konto mit — der Merker steht vor der ersten Navigation nicht mehr in der Adresse', async () => {
    const before = location.pathname + location.search;
    history.replaceState({}, '', '/levels?kp=1#kp=x');
    try {
      const at = await shell(true);
      TestBed.inject(KidsStarsStore).complete(1);
      const move = TestBed.inject(KidsMoveService);
      const f = TestBed.createComponent(KidHubAppComponent);
      f.detectChanges();
      expect(location.pathname + location.search + location.hash).toBe('/levels');
      await at('/levels');
      f.detectChanges();
      (f.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.ms-go')!.click();
      await f.whenStable();
      const [path, options] = handoff.jumpToNewAddress.calls.mostRecent().args;
      expect(path).toBeUndefined();
      expect(options.prepare).toBe(move.prepare);
      const target = new URL('https://kid.rookhub.org/levels');
      await options.prepare(target);
      expect(target.href).toBe('https://kid.rookhub.org/levels?kp=1');
    } finally {
      localStorage.removeItem('rh-kids-stars-v1');
      history.replaceState({}, '', before);
    }
  });

  it('fehlt, solange die neuen Adressen nicht gelten', async () => {
    expect(await (await shell(false))('/')).toBeFalse();
  });
});
