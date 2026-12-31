import { Type, reflectComponentType } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { ForgotPasswordComponent } from '@rh/features/auth/forgot-password.component';
import { LoginComponent } from '@rh/features/auth/login.component';
import { RegisterComponent } from '@rh/features/auth/register.component';
import { ResetPasswordComponent } from '@rh/features/auth/reset-password.component';
import { AccountDeletionComponent } from '@rh/features/legal/account-deletion.component';
import { ImpressumComponent } from '@rh/features/legal/impressum.component';
import { LEGAL_SITE } from '@rh/core/legal-site';
import { PrivacyComponent } from '@rh/features/legal/privacy.component';
import { leaguehubConfig } from './app.config';
import { parseColor } from '@rh/testing/contrast';

/**
 * RookHubs geteilte Masken in der LeagueHub-Hülle (UX-068). Gemessen wurde vorher: alle vier Anmeldeseiten 919 px hoch
 * (80vh-Zentrierung unter Wortmarke und Werbesatz, darüber bis 255 px leer), die Rechtsseiten mit doppeltem Rand (Karte
 * am Handy 294 statt 350 px breit), und unter der Anmeldekarte dieselben Rechtslinks wie in der Fußzeile, anders benannt.
 *
 * Die Seiten werden so eingehängt wie in der App: in `<lh-root><main class="wrap">` — die Regeln in leaguehub.scss gelten
 * nur dort (die globalen Styles laufen im Test mit, angular.json → test.styles).
 */
describe('LeagueHub: geteilte Anmelde- und Rechtsseiten in der Hülle (UX-068)', () => {
  let shell: HTMLElement;

  beforeEach(() => {
    shell = document.createElement('lh-root');
    shell.style.display = 'block';
    shell.style.width = '390px';
    shell.innerHTML = '<main class="wrap"></main>';
    document.body.appendChild(shell);
    const legalSite = leaguehubConfig.providers.filter(p => (p as { provide?: unknown })?.provide === LEGAL_SITE);
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'de' }), ...legalSite],
    });
  });

  afterEach(() => shell.remove());

  function mount(page: Type<unknown>): HTMLElement {
    const fixture = TestBed.createComponent(page);
    fixture.detectChanges();
    shell.querySelector('main')!.appendChild(fixture.nativeElement);
    return fixture.nativeElement as HTMLElement;
  }

  for (const page of [LoginComponent, RegisterComponent, ForgotPasswordComponent, ResetPasswordComponent] as Type<unknown>[]) {
    it(`${page.name}: keine 80vh-Zentrierung — die Karte steht oben, die Seite wird nicht künstlich hoch`, () => {
      const box = mount(page).querySelector('.auth-container') as HTMLElement;
      expect(getComputedStyle(box).minHeight).toBe('0px');
      expect(box.getBoundingClientRect().height).toBeLessThan(window.innerHeight * 0.8);
    });
  }

  for (const page of [PrivacyComponent, ImpressumComponent, AccountDeletionComponent] as Type<unknown>[]) {
    it(`${page.name}: kein zweiter Rand in der .wrap — die Karte nutzt die Breite (390 px − 2 × 16 px)`, () => {
      const el = mount(page);
      const box = el.querySelector('.legal-container') as HTMLElement;
      expect(getComputedStyle(box).paddingLeft).toBe('0px');
      expect(getComputedStyle(box).paddingRight).toBe('0px');
      expect(Math.round((el.querySelector('mat-card') as HTMLElement).getBoundingClientRect().width)).toBe(358);
    });
  }

  // d15-c-rechtsseiten-innenrand-rechts: border-box der Hülle zog die Polster von der Textspalte ab.
  it('Datenschutz: Text endet rechts so weit vor dem Kartenrand, wie er links beginnt', () => {
    shell.style.width = '820px';
    const el = mount(PrivacyComponent);
    const card = el.querySelector('mat-card')!.getBoundingClientRect();
    const p = el.querySelector('mat-card-content > p')!.getBoundingClientRect();
    expect(Math.abs((p.left - card.left) - (card.right - p.right))).toBeLessThanOrEqual(2);
  });

  // UI-Sweep z2 (z2-l-datenschutz-laenge, vom User freigegeben): am Handy 12 Bildschirme lang — Abschnitte ab dem dritten
  // als Aufklapper im LeagueHub-Look (roter Pfeil, Kopf in Barlow Condensed, 44-px-Zeile).
  it('Datenschutz am Handy: Abschnitte ab dem dritten zugeklappt, Kopfzeile ≥ 44 px mit rotem Pfeil', () => {
    spyOn(window, 'matchMedia').and.callFake((q: string) => ({ matches: false, media: q } as MediaQueryList));
    const host = document.createElement('app-privacy');
    shell.querySelector('main')!.appendChild(host);
    const fixture = TestBed.createComponent(PrivacyComponent);
    fixture.detectChanges();
    host.appendChild(fixture.nativeElement);
    const heads = Array.from(host.querySelectorAll('h2'));
    const folds = Array.from(host.querySelectorAll<HTMLDetailsElement>('details.legal-fold'));
    expect(folds.length).toBe(heads.length - 2);
    expect(folds.every(d => !d.open)).toBeTrue();
    const summary = folds[0].querySelector('summary')!;
    expect(summary.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    const probe = document.createElement('span');
    probe.style.color = 'var(--red)';
    shell.appendChild(probe);
    const red = parseColor(getComputedStyle(probe).color);
    expect(parseColor(getComputedStyle(summary, '::before').color)).toEqual(red);
    expect(parseColor(getComputedStyle(summary.querySelector('h2')!).color)).toEqual(red);
  });

  // UI-Sweep 2026-10-11 (d2-l-masken-knopf): Materials 40 px mit ~14-px-Beschriftung lag unter dem Tippziel.
  for (const page of [LoginComponent, RegisterComponent, ForgotPasswordComponent, ResetPasswordComponent] as Type<unknown>[]) {
    it(`${page.name}: Hauptknopf mindestens 44 px hoch, Beschriftung 16 px`, () => {
      // TestBed haengt die Seite in ein <div> — die Regel gilt dem Element der App (<app-login> …), also darin einhaengen.
      const host = document.createElement(reflectComponentType(page)!.selector);
      shell.querySelector('main')!.appendChild(host);
      const fixture = TestBed.createComponent(page);
      if (page === ResetPasswordComponent) (fixture.componentInstance as ResetPasswordComponent).token = 'tok';   // Formular nur mit Token
      fixture.detectChanges();
      host.appendChild(fixture.nativeElement);
      const btn = host.querySelector<HTMLElement>('.mat-mdc-card button[type="submit"]')!;
      expect(btn).withContext('Hauptknopf vorhanden').not.toBeNull();
      expect(btn.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      expect(getComputedStyle(btn).fontSize).toBe('16px');
    });
  }

  // UI-Sweep z1-l-masken-fokus-rot: das autofokussierte erste Feld trug Rot = Fehlerfarbe. Fokus jetzt --focus (Blau),
  // Fehler und Knopf bleiben rot.
  it('Anmeldemasken: Fokusrahmen, Beschriftung und Schreibmarke in --focus, Fehler bleibt rot', () => {
    const host = document.createElement('app-login');
    shell.querySelector('main')!.appendChild(host);
    host.innerHTML = '<div class="mat-mdc-card"></div>';
    const card = getComputedStyle(host.querySelector('.mat-mdc-card')!);
    const focus = getComputedStyle(document.documentElement).getPropertyValue('--focus').trim();
    const red = getComputedStyle(document.documentElement).getPropertyValue('--red').trim();
    expect(focus).not.toBe('');
    for (const v of ['--mat-form-field-outlined-focus-outline-color', '--mat-form-field-outlined-focus-label-text-color',
      '--mat-form-field-outlined-caret-color']) {
      expect(card.getPropertyValue(v).trim()).withContext(v).toBe(focus);
    }
    expect(card.getPropertyValue('--mat-sys-error').trim()).toBe(red);
    expect(card.getPropertyValue('--mat-sys-primary').trim()).toBe(red);
  });

  it('Anmeldung: keine zweiten Rechtslinks unter der Karte — die Fußzeile der Hülle zeigt sie immer', () => {
    const links = mount(LoginComponent).querySelector('.legal-links') as HTMLElement;
    expect(getComputedStyle(links).display).toBe('none');
  });
});
