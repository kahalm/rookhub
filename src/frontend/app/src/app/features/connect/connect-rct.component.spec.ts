import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { AuthService } from '../../core/auth.service';
import { routes } from '../../app.routes';
import { ConnectRctComponent } from './connect-rct.component';

describe('ConnectRctComponent (Anmeldung bei RCT)', () => {
  const STATE = 'state_0123456789abcdef';
  const CHALLENGE = 'c'.repeat(43);
  const CALLBACK = 'https://rct.example.org/auth/rookhub';
  const good = `/connect/rct?state=${STATE}&challenge=${CHALLENGE}`;

  async function open(url: string, status: object = {}, impersonating = false) {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateService(),
        { provide: AuthService, useValue: { currentUser: { username: 'anna' }, isImpersonating: impersonating } },
        provideRouter([{ path: 'connect/rct', component: ConnectRctComponent }])],
    });
    const harness = await RouterTestingHarness.create();
    harness.fixture.autoDetectChanges();
    const c = await harness.navigateByUrl(url, ConnectRctComponent);
    const leave = spyOn(c as unknown as { leave(u: string): void }, 'leave');
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('/api/rct-connect').flush({ enabled: true, allowed: true, callbackUrl: CALLBACK, ...status });
    await harness.fixture.whenStable();
    return { c, http, harness, leave, el: harness.routeNativeElement as HTMLElement };
  }

  it('fragt erst nach; „Weiter“ holt den Code und geht zur Adresse des Servers', async () => {
    const { el, http, leave } = await open(good);
    http.expectNone('/api/rct-connect/code');
    (el.querySelector('button.go') as HTMLButtonElement).click();
    const req = http.expectOne('/api/rct-connect/code');
    expect(req.request.body).toEqual({ state: STATE, challenge: CHALLENGE });
    req.flush({ redirectUrl: CALLBACK + '#code=x&state=' + STATE });
    expect(leave).toHaveBeenCalledOnceWith(CALLBACK + '#code=x&state=' + STATE);
  });

  it('„Abbrechen“ führt mit error=cancelled zurück', async () => {
    const { el } = await open(good);
    expect(el.querySelector('a.cancel')!.getAttribute('href')).toBe(`${CALLBACK}#error=cancelled&state=${STATE}`);
  });

  const problems: [string, string, object, boolean][] = [
    ['ohne Recht', 'notAllowed', { allowed: false }, false],
    ['während einer Impersonation', 'impersonating', {}, true],
    ['nicht eingerichtet', 'unavailable', { enabled: false, allowed: false, callbackUrl: null }, false],
  ];
  for (const [name, key, status, imp] of problems) {
    it(`${name}: Meldung statt Knopf, mit Weg weiter`, async () => {
      const { el } = await open(good, status, imp);
      expect(el.querySelector('[role=alert]')!.textContent).toContain('connectRct.' + key);
      expect(el.querySelector('button.go')).toBeNull();
      expect(el.querySelector('.actions a')).not.toBeNull();
    });
  }

  it('unvollständiger Link: kein Knopf', async () => {
    const { el } = await open('/connect/rct?state=kurz');
    expect(el.querySelector('[role=alert]')!.textContent).toContain('connectRct.invalid');
    expect(el.querySelector('button.go')).toBeNull();
  });

  it('Recht zwischen Anzeige und Klick entzogen: Meldung, kein Sprung', async () => {
    const { el, http, harness, leave } = await open(good);
    (el.querySelector('button.go') as HTMLButtonElement).click();
    http.expectOne('/api/rct-connect/code').flush({ reason: 'notAllowed' }, { status: 403, statusText: 'Forbidden' });
    await harness.fixture.whenStable();
    expect(el.querySelector('[role=alert]')!.textContent).toContain('connectRct.notAllowed');
    expect(leave).not.toHaveBeenCalled();
  });

  it('steht angemeldet und VOR der Kurz-URL :slug/:chapter', () => {
    const at = (p: string) => routes.findIndex(r => r.path === p);
    expect(at('connect/rct')).toBeGreaterThan(-1);
    expect(at('connect/rct')).toBeLessThan(at(':slug/:chapter'));
    expect(routes[at('connect/rct')].canActivate?.length).toBe(1);
  });
});
