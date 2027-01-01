import { Location } from '@angular/common';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { Router, provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { AuthService } from '../core/auth.service';
import { InAppNotificationService } from '../core/in-app-notification.service';
import { LocaleService } from '../core/locale.service';
import { MenuService } from '../core/menu.service';
import { MessageService } from '../core/message.service';
import { ThemeService } from '../core/theme.service';
import { CatalogService } from '../features/catalog/catalog.service';
import { CourseService } from '../features/courses/course.service';
import { FEATURE_SLUGS, featurePath } from '../features/landing/feature-pages';
import { LANDING_PATH, isLandingUrl } from '../features/landing/landing-content';
import { UserVideosService } from '../features/user-videos/user-videos.service';
import { parseColor, setDarkTheme, textContrast } from '../testing/contrast';
import { atWindowWidth } from '../testing/window-width';
import { NavbarComponent } from './navbar.component';

/** d16-rk-startseite-zwei-hauptknoepfe: auf der öffentlichen Startseite ist nur der Knopf im Seitenkopf gefüllt. */
describe('NavbarComponent auf der öffentlichen Startseite (d16)', () => {
  @Component({ template: '' })
  class StubPageComponent {}

  let wasDark = false;
  beforeEach(() => { wasDark = document.documentElement.classList.contains('dark-theme'); });
  afterEach(() => { setDarkTheme(wasDark); });

  function configure(): void {
    TestBed.configureTestingModule({
      imports: [NavbarComponent],
      providers: [
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: AuthService, useValue: { currentUser$: of(null), isLoggedIn: false, isAdmin: false } },
        { provide: CourseService, useValue: { accessChanged$: of(undefined) } },
        { provide: UserVideosService, useValue: { count$: of(0), resetCount: () => {} } },
        { provide: CatalogService, useValue: {} },
        { provide: MenuService, useValue: { visible$: of(new Set<string>()) } },
        { provide: InAppNotificationService, useValue: { unseenCount$: of(0), reset: () => {} } },
        { provide: MessageService, useValue: { userUnread$: of(0), reset: () => {} } },
        { provide: LocaleService, useValue: { languages: [], current: 'en' } },
        { provide: ThemeService, useValue: { preference: 'system' } },
        provideRouter([{ path: '**', component: StubPageComponent }]),
      ],
    });
  }

  function create() {
    const fixture = TestBed.createComponent(NavbarComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const link = (path: string) => el.querySelector<HTMLElement>(`mat-toolbar a[routerLink="${path}"]`)!;
    return { fixture, el, login: () => link('/login'), register: () => link('/register') };
  }

  async function renderAt(url: string) {
    configure();
    await TestBed.inject(Router).navigateByUrl(url);
    return create();
  }

  const fill = (e: HTMLElement) => parseColor(getComputedStyle(e).backgroundColor)[3];
  const border = (e: HTMLElement) => {
    const s = getComputedStyle(e);
    return s.borderTopStyle === 'solid' && parseFloat(s.borderTopWidth) >= 1 && parseColor(s.borderTopColor)[3] > 0;
  };
  /** Tippfläche: Material legt sie (48 px) über den Knopf. */
  const tapHeight = (e: HTMLElement) =>
    Math.max(e.offsetHeight, e.querySelector<HTMLElement>('.mat-mdc-button-touch-target')?.offsetHeight ?? 0);

  for (const url of ['/', '/de', '/de?utm_source=x#top']) {
    for (const dark of [false, true]) {
      const mode = dark ? 'dunkel' : 'hell';
      it(`${url}, ${mode}: „Konto anlegen“ umrandet, lesbar, gut tippbar`, async () => {
        setDarkTheme(dark);
        const { register } = await renderAt(url);
        atWindowWidth(1200, () => {
          expect(fill(register())).toBe(0);
          expect(border(register())).toBeTrue();
          expect(textContrast(register())).toBeGreaterThanOrEqual(4.5);
          expect(tapHeight(register())).toBeGreaterThanOrEqual(44);
        });
      });

      it(`${url}, ${mode}, 390 px: „Anmelden“ ohne Füllung, lesbar, 44 px`, async () => {
        setDarkTheme(dark);
        const { el, login, register } = await renderAt(url);
        el.style.width = '390px';
        atWindowWidth(390, () => {
          expect(getComputedStyle(register()).display).toBe('none');
          expect(fill(login())).toBe(0);
          expect(textContrast(login())).toBeGreaterThanOrEqual(4.5);
          expect(login().offsetHeight).toBeGreaterThanOrEqual(44);
        });
      });
    }
  }

  // Die Detailseiten haben im Seitenkopf keinen gefüllten Knopf (erst im Abschlusskasten) — dort bleibt die Leiste, wie sie ist.
  for (const url of ['/puzzles', '/features/woodpecker', '/de/features/woodpecker']) {
    it(`${url}: „Konto anlegen“ gefüllt, am Handy „Anmelden“ gefüllt`, async () => {
      const { el, login, register } = await renderAt(url);
      atWindowWidth(1200, () => {
        expect(fill(register())).toBe(1);
        expect(textContrast(register())).toBeGreaterThanOrEqual(4.5);
      });
      el.style.width = '390px';
      atWindowWidth(390, () => {
        expect(fill(login())).toBe(1);
        expect(textContrast(login())).toBeGreaterThanOrEqual(4.5);
        expect(login().offsetHeight).toBeGreaterThanOrEqual(44);
      });
    });
  }

  it('wechselt beim Verlassen der Startseite auf die gefüllte Fassung', async () => {
    const { fixture, register } = await renderAt('/');
    expect(fill(register())).toBe(0);
    await TestBed.inject(Router).navigateByUrl('/puzzles');
    fixture.detectChanges();
    expect(fill(register())).toBe(1);
  });

  it('vor der ersten Navigation zählt die Adresse des Browsers (der Router meldet dann überall „/“)', () => {
    configure();
    TestBed.inject(Location).go('/puzzles');
    expect(TestBed.inject(Router).url).toBe('/');
    expect(fill(create().register())).toBe(1);
  });

  it('isLandingUrl kennt genau die Adressen der Startseite', () => {
    for (const url of ['', ...Object.values(LANDING_PATH), '/?h=abc', '/de#x']) expect(isLandingUrl(url)).withContext(url).toBeTrue();
    const others = ['/puzzles', '/dex', '/login', ...FEATURE_SLUGS.flatMap(s => [featurePath('en', s), featurePath('de', s)])];
    for (const url of others) expect(isLandingUrl(url)).withContext(url).toBeFalse();
  });
});
