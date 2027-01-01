import { ApplicationConfig, inject, provideAppInitializer, isDevMode, provideZoneChangeDetection, LOCALE_ID } from '@angular/core';
import { PermissionRefresher } from './core/permission-refresher.service';
import { provideBrand } from './core/brand';
import { provideProfileOnStart } from './core/profile-on-start';
import { provideRouter } from '@angular/router';
import { provideAnimationsAsync } from '@angular/platform-browser/animations/async';
import { provideServiceWorker } from '@angular/service-worker';
import { provideTranslateService } from '@ngx-translate/core';
import { provideTranslateHttpLoader } from '@ngx-translate/http-loader';

import { routes } from './app.routes';
import { LOADED_PAST_SW } from './core/sw-bypass';
import { provideChunkReload } from './core/chunk-reload';
import { provideScrollMemory } from './core/scroll-memory';
import { provideRhHttpClient } from './core/http-chain';
import { provideTouchSubmenuGuard } from './core/touch-submenu-guard';
import { visitorInterceptor } from './core/visitor.interceptor';
import { resolveStartupLocale } from './core/locale.service';
import { registerFormatLocaleData } from './core/locale-data';
import { provideFullscreenSafeOverlays } from './shared/fullscreen/fullscreen-overlay.service';
import { MatPaginatorIntl } from '@angular/material/paginator';
import { TranslatedPaginatorIntl } from './core/translated-paginator-intl';
import { provideEinkMaterial } from './core/eink.service';

// Locale-Daten für die übersetzten Sprachen registrieren (en ist eingebaut), damit
// DatePipe/DecimalPipe/PercentPipe entsprechend der gewählten Sprache formatieren
// statt immer en-US. Die effektive Start-Locale steckt im LOCALE_ID-Provider unten.
registerFormatLocaleData();

export const appConfig: ApplicationConfig = {
  providers: [
    provideZoneChangeDetection({ eventCoalescing: true }),
    // Rechte live vom Server (eigene Rollen + Gruppenrollen), vor dem ersten Seitenaufbau und danach laufend (0.589.0).
    provideAppInitializer(() => inject(PermissionRefresher).start()),
    // Eigene Farbe des Servers (docs/ops-eigener-name.md).
    provideBrand(),
    // Einstellungen des Kontos (Zugschreibweise) auch beim Neuladen übernehmen, nicht erst beim Anmelden.
    provideProfileOnStart(),
    // Aktive Locale (en/de/hr) für Angular-Pipes; aus gespeicherter Sprache beim Start.
    { provide: LOCALE_ID, useFactory: resolveStartupLocale },
    provideRouter(routes),
    // „Zurück“ landet wieder beim Eintrag, auch wenn die Liste erst noch lädt (siehe scroll-memory.ts).
    provideScrollMemory(),
    // Alter Tab nach einem Deploy: fehlendes Lazy-Bündel → einmal neu laden statt kaputter Seite (siehe chunk-reload.ts).
    provideChunkReload(),
    // Gemeinsame Kette (connectivity zuerst — sieht Erfolge/finale Fehler NACH den Retries); nur hier mit visitorInterceptor.
    provideRhHttpClient([visitorInterceptor]),
    provideAnimationsAsync(),
    // Untermenüs am Handy erst beim Tipp öffnen, nicht schon beim simulierten Hover (sonst trifft der Tipp das Untermenü).
    provideTouchSubmenuGuard(),
    // E-Ink-Modus (docs/DESIGN.md 3.6): Ripples und Material-Animationen aus, solange er an ist.
    ...provideEinkMaterial(),
    // Dialoge/Menüs/Snackbars NICHT als Popover in der obersten Browser-Ebene — dort verschwanden
    // sie beim Wechsel der Vollbild-Arten (Begründung und Messung am Provider).
    provideFullscreenSafeOverlays(),
    // i18n (ngx-translate): JSON aus public/i18n/*.json, Fallback Englisch.
    provideTranslateService({
      fallbackLang: 'en',
      // Am Service Worker vorbei geladen: er hält noch die Texte der alten Fassung (core/sw-bypass.ts).
      loader: provideTranslateHttpLoader({ prefix: '/i18n/', suffix: LOADED_PAST_SW ? '.json?ngsw-bypass=1' : '.json' })
    }),
    // UI-Sweep 2026-10-11 (r2-rk-paginator-en): Blätterleiste (mat-paginator) übersetzt statt Material-Englisch.
    { provide: MatPaginatorIntl, useClass: TranslatedPaginatorIntl },
    // Service Worker (nur im Prod-Build aktiv) — cacht App-Shell + Lazy-Chunks + i18n,
    // damit Puzzle-/Endless-Modus auch offline geladen & gestartet werden können.
    provideServiceWorker('ngsw-worker.js', {
      enabled: !isDevMode(),
      registrationStrategy: 'registerWhenStable:30000'
    })
  ]
};
