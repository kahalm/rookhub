import { ApplicationConfig, inject, provideAppInitializer, isDevMode, LOCALE_ID, provideZoneChangeDetection } from '@angular/core';
import { PermissionRefresher } from '@rh/core/permission-refresher.service';
import { provideProfileOnStart } from '@rh/core/profile-on-start';
import { RouteReuseStrategy, provideRouter } from '@angular/router';
import { ReloadOnParamChangeStrategy } from './core/reload-on-param-change.strategy';
import { provideAnimationsAsync } from '@angular/platform-browser/animations/async';
import { provideServiceWorker } from '@angular/service-worker';
import { provideTranslateService } from '@ngx-translate/core';
import { provideTranslateHttpLoader } from '@ngx-translate/http-loader';

import { routes } from './app.routes';
import { provideChunkReload } from '@rh/core/chunk-reload';
import { provideScrollMemory } from '@rh/core/scroll-memory';
import { provideRhHttpClient } from '@rh/core/http-chain';
import { provideTouchSubmenuGuard } from '@rh/core/touch-submenu-guard';
import { resolveStartupLocale } from '@rh/core/locale.service';
import { registerFormatLocaleData } from '@rh/core/locale-data';
import { LEGAL_SITE, LegalSite, defaultLegalSite } from '@rh/core/legal-site';
import { AUTH_INTRO } from '@rh/features/auth/auth-intro';
import { provideEinkMaterial } from '@rh/core/eink.service';
import { provideFullscreenSafeOverlays } from '@rh/shared/fullscreen/fullscreen-overlay.service';

registerFormatLocaleData();

/**
 * Die Turnierseite teilt sich Auth, Sprache und die HTTP-Kette mit RookHub (Import ueber `@rh/*`,
 * keine Kopie) — sie ist dieselbe Anwendung fuer dasselbe Konto, nur mit einem anderen Ausschnitt.
 *
 * <p>Bewusst NICHT uebernommen: der `visitorInterceptor` — die anonyme Sitzungs-Id zaehlt geloeste
 * Puzzles, wofuer es hier kein Gegenstueck gibt.</p>
 */
/** Startseite der Turnierseite (der Kalender, `''` leitet dorthin um). */
export const TURNIER_HOME = '/tournaments/calendar';

export const turnierConfig: ApplicationConfig = {
  providers: [
    provideZoneChangeDetection({ eventCoalescing: true }),
    // Rechte live vom Server (eigene Rollen + Gruppenrollen), vor dem ersten Seitenaufbau und danach laufend (0.589.0).
    provideAppInitializer(() => inject(PermissionRefresher).start()),
    // Einstellungen des Kontos (Zugschreibweise) auch beim Neuladen übernehmen, nicht erst beim Anmelden.
    provideProfileOnStart(),
    { provide: LOCALE_ID, useFactory: resolveStartupLocale },
    provideRouter(routes),
    provideScrollMemory(),
    // Alter Tab nach einem Deploy: fehlendes Lazy-Bündel → einmal neu laden statt kaputter Seite (siehe chunk-reload.ts).
    provideChunkReload(),
    // Gleiche Route, andere Id (Gruppen-Umschaltung): Seite neu aufbauen — siehe die Klasse.
    { provide: RouteReuseStrategy, useClass: ReloadOnParamChangeStrategy },
    provideRhHttpClient(),
    provideAnimationsAsync(),
    // Dialoge, Menüs und Hinweise im Brett-Vollbild sichtbar UND anklickbar (wie in RookHub).
    provideFullscreenSafeOverlays(),
    // Untermenüs am Handy erst beim Tipp öffnen, nicht schon beim simulierten Hover (sonst trifft der Tipp das Untermenü).
    provideTouchSubmenuGuard(),
    // E-Ink-Modus (docs/DESIGN.md 3.6): Ripples und Material-Animationen aus, solange er an ist.
    ...provideEinkMaterial(),
    // Rechtsseiten wie in RookHub; das Profil hier hat aber keine Karte „Konto loeschen" — die Loeschseite verweist
    // auf RookHubs Profil (Codereview UX-023). Ohne Schritt zurueck fuehrt der Ruecklink auf den Kalender, die Startseite
    // hier — auch abgemeldet offen, die Anmeldung ist hier kein Ziel (UI-Sweep 2026-10-10, x-back-login).
    // kind 'turnier': die Datenschutzerklaerung beginnt mit der Turnierseite statt mit RookHubs Trainingsplattform
    // (UI-Sweep 2026-10-11, r2-t-privacy-intro).
    { provide: LEGAL_SITE, useFactory: (): LegalSite => ({ ...defaultLegalSite(), kind: 'turnier', accountHome: 'rookhub', back: TURNIER_HOME }) },
    // Die Anmeldemaske ist hier die Startseite jedes neuen Besuchers: sie sagt, was die Seite bietet und dass das
    // RookHub-Konto gilt; die Registrierung, dass das neue Konto auch in RookHub gilt (Codereview UX-027).
    { provide: AUTH_INTRO, useValue: { login: 'turnier.authIntro.login', loginShort: 'turnier.authIntro.loginShort',
      register: 'turnier.authIntro.register' } },
    provideTranslateService({
      fallbackLang: 'en',
      loader: provideTranslateHttpLoader({ prefix: '/i18n/', suffix: '.json' }),
    }),
    // Service Worker (nur im Prod-Build aktiv, `ngsw-config.turnier.json`) — App-Shell, i18n und
    // die Kartenkacheln aus dem eigenen /tiles-Proxy, damit der Kalender auch unterwegs mit
    // wackeligem Netz noch etwas anzeigt.
    provideServiceWorker('ngsw-worker.js', {
      enabled: !isDevMode(),
      registrationStrategy: 'registerWhenStable:30000',
    }),
  ],
};
