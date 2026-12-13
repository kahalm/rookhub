import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import { MenuService } from '../../core/menu.service';
import { routes } from '../../app.routes';
import { ShareImageComponent } from './share-image.component';

@Component({ template: '' })
class EmptyComponent {}

describe('ShareImageComponent („Teilen → RookHub“)', () => {
  async function open(url: string, menu: string[] = ['analysis', 'scoresheet']) {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateService(),
        { provide: MenuService, useValue: { check: (k: string) => of(menu.includes(k)) } },
        provideRouter([{ path: 'share-image', component: ShareImageComponent }, { path: 'analysis', component: EmptyComponent },
          { path: 'games/scoresheet', component: EmptyComponent }])],
    });
    const harness = await RouterTestingHarness.create();
    const c = await harness.navigateByUrl(url, ShareImageComponent);
    return { harness, c, http: TestBed.inject(HttpTestingController), el: harness.routeNativeElement as HTMLElement, router: TestBed.inject(Router) };
  }
  const status = { available: true, blocked: null as string | null, dailyLimit: 20, usedToday: 0, unlimited: false };
  async function ready(count: number, st: Partial<typeof status> = {}, menu?: string[]) {
    const x = await open('/share-image?share=tok', menu);
    x.http.expectOne('/api/board-photo/status').flush({ ...status, ...st });
    x.http.expectOne('/api/scoresheets/share/tok').flush({ count });
    for (let i = 0; i < count; i++) x.http.expectOne(`/api/scoresheets/share/tok/${i}`).flush(new Blob(['x'], { type: 'image/jpeg' }));
    x.harness.detectChanges();
    return x;
  }

  it('zeigt das Bild und beide Wege; „Stellung analysieren“ führt mit Schlüssel und Bildnummer ans Analysebrett', async () => {
    const { el, http, harness, router } = await ready(1);
    expect(el.querySelectorAll('.images img').length).toBe(1);
    expect(el.querySelectorAll('.pick').length).toBe(0);
    http.expectNone({ method: 'DELETE', url: '/api/scoresheets/share/tok' });   // geräumt wird erst beim Übernehmen
    (el.querySelector('.go-analyse') as HTMLButtonElement).click();
    await harness.fixture.whenStable();
    expect(router.url).toBe('/analysis?sharePhoto=tok&i=0');
  });

  it('mehrere Bilder: eines für die Stellung wählen; das Partieformular nimmt alle', async () => {
    const { el, harness, c, router } = await ready(3);
    const picks = el.querySelectorAll<HTMLButtonElement>('.pick');
    expect(picks.length).toBe(3);
    picks[2].click();
    harness.detectChanges();
    expect(picks[2].getAttribute('aria-pressed')).toBe('true');
    expect(c.selected()).toBe(2);
    (el.querySelector('.go-sheet') as HTMLButtonElement).click();
    await harness.fixture.whenStable();
    expect(router.url).toBe('/games/scoresheet?share=tok');
  });

  it('Limit erreicht oder abgeschaltet: Weg gesperrt mit Grund, das Formular bleibt offen', async () => {
    const { el } = await ready(1, { blocked: 'monthlyBudget' });
    expect((el.querySelector('.go-analyse') as HTMLButtonElement).disabled).toBeTrue();
    expect(el.querySelector('.why')!.textContent).toContain('analysis.boardPhoto.error.monthlyBudget');
    expect((el.querySelector('.go-sheet') as HTMLButtonElement).disabled).toBeFalse();
    TestBed.resetTestingModule();
    expect((await ready(1, { available: false })).el.querySelector('.why')!.textContent).toContain('error.notAvailable');
  });

  it('ohne Menürecht fürs Einlesen nur die Stellung', async () => {
    const { el } = await ready(1, {}, ['analysis']);
    expect(el.querySelector('.go-sheet')).toBeNull();
    expect((el.querySelector('.go-analyse') as HTMLButtonElement).disabled).toBeFalse();
  });

  it('abgelaufen bzw. vom Server abgelehnt: Grund statt Auswahl', async () => {
    const x = await open('/share-image?share=old');
    x.http.expectOne('/api/board-photo/status').flush(status);
    x.http.expectOne('/api/scoresheets/share/old').flush(null, { status: 404, statusText: 'x' });
    x.harness.detectChanges();
    expect(x.el.textContent).toContain('scoresheet.shareExpired');
    TestBed.resetTestingModule();
    const y = await open('/share-image?shareError=tooLarge');
    y.http.expectNone(() => true);
    expect(y.c.problem()).toEqual({ key: 'scoresheet.shareFailed', reason: 'tooLarge' });
  });

  it('Gäste: Anmeldung mit Rücksprung samt Schlüssel', async () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: AuthService, useValue: { isLoggedIn: false } },
        provideRouter([{ ...routes.find(r => r.path === 'share-image')!, loadComponent: undefined, component: EmptyComponent }, { path: 'login', component: EmptyComponent }])],
    });
    await (await RouterTestingHarness.create()).navigateByUrl('/share-image?share=tok');
    expect(TestBed.inject(Router).parseUrl(TestBed.inject(Router).url).queryParams['returnUrl']).toBe('/share-image?share=tok');
  });
});
