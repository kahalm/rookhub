import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { AppUpdateCheck, AppUpdateService } from '@rh/core/app-update.service';
import { StaleRouteReloadService } from '@rh/core/stale-route-reload.service';
import { contrast, parseColor } from '@rh/testing/contrast';
import { KidHubAppComponent } from './app.component';
import { routes } from './app.routes';
import { KidsApiService } from './core/kids-api.service';

/** Unbekannte Adressen auf der Kinderseite (U1): eigene Seite in KidHubs Aussehen statt stiller Umleitung zum Start. */
describe('KidHub: Seite nicht gefunden (U1)', () => {
  beforeEach(() => localStorage.setItem('rookhub_lang', 'de'));
  afterEach(() => localStorage.removeItem('rookhub_lang'));

  async function at(url: string, server: AppUpdateCheck = { available: false, version: null }): Promise<HTMLElement> {
    TestBed.configureTestingModule({
      imports: [KidHubAppComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter(routes), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: KidsApiService, useValue: { languageHint: () => of({ country: null, language: null }) } },
        { provide: AppUpdateService, useValue: {
          start: () => undefined, checkServer: () => Promise.resolve(server),
          checkServiceWorker: () => Promise.resolve({ available: false, version: null }), updateAndReload: () => Promise.resolve(false),
        } },
        { provide: StaleRouteReloadService, useValue: { canTry: () => false } },
      ],
    });
    const f = TestBed.createComponent(KidHubAppComponent);
    document.body.appendChild(f.nativeElement);
    f.detectChanges();
    await TestBed.inject(Router).navigateByUrl(url);
    f.detectChanges();
    await f.whenStable();
    f.detectChanges();
    return f.nativeElement as HTMLElement;
  }

  for (const url of ['/gibt-es-nicht', '/levels/3/quatsch', '/impressum']) {
    it(`${url} zeigt die Hinweisseite, die Adresse bleibt stehen`, async () => {
      const el = await at(url);
      expect(TestBed.inject(Router).url).toBe(url);
      expect(el.querySelector('.not-found h1')!.textContent).toContain('app.notFound.title');
      expect(el.querySelector('.nf-actions a')!.getAttribute('href')).toBe('/');
    });
  }

  it('helle Karte, Hauptknopf gruen, lesbar und mindestens 52 px hoch', async () => {
    const el = await at('/gibt-es-nicht');
    const card = el.querySelector<HTMLElement>('.not-found')!;
    expect(getComputedStyle(card).backgroundColor).toBe('rgb(255, 255, 255)');
    const title = getComputedStyle(card.querySelector('h1')!);
    expect(contrast(parseColor(title.color), parseColor('rgb(255, 255, 255)'))).toBeGreaterThanOrEqual(4.5);
    const home = card.querySelector<HTMLElement>('.nf-actions a')!;
    const s = getComputedStyle(home);
    expect(s.backgroundColor).toBe('rgb(26, 127, 62)');
    expect(contrast(parseColor(s.color), parseColor(s.backgroundColor))).toBeGreaterThanOrEqual(4.5);
    expect(home.getBoundingClientRect().height).toBeGreaterThanOrEqual(52);
  });

  it('neuere Fassung am Server: „Aktualisieren“ gruen, „Zur Startseite“ als Pille ab 44 px', async () => {
    const el = await at('/gibt-es-nicht', { available: true, version: '99999.0.0' });
    const reload = el.querySelector<HTMLElement>('button.nf-reload')!;
    expect(getComputedStyle(reload).backgroundColor).toBe('rgb(26, 127, 62)');
    const home = el.querySelector<HTMLElement>('.nf-actions a')!;
    expect(home.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    expect(getComputedStyle(home).borderTopWidth).toBe('2px');
  });
});
