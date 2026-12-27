import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { NEVER, catchError, map, of, race, switchMap, timer } from 'rxjs';
import { AuthService } from './auth.service';
import { MenuService } from './menu.service';
import { loginRedirect } from './auth.guard';
import { blockedNotice } from './blocked-notice';
import { isOfflineMode } from './offline-mode';

/** So lange wartet eine Seite auf die Menüprüfung, wenn der zuletzt geladene Stand sie schon erlaubt. */
export const MENU_WAIT_MS = 2000;

/**
 * Sperrt den direkten URL-Aufruf einer Seite, deren Menüeintrag der Admin für den
 * aktuellen Nutzer ausgeblendet hat. Nicht berechtigt → Redirect (Login wenn anonym,
 * sonst Dashboard). Bei unerreichbarem Menü-Endpoint wird NICHT ausgesperrt — das
 * „fail-open" steckt in `MenuService.check()` (Server-Endpoints sichern sich selbst ab).
 *
 * Antwortet der Server gar nicht (schlechtes Netz), genügt nach {@link MENU_WAIT_MS} der zuletzt geladene Stand. Sonst bliebe
 * jeder Klick ohne Wirkung, und der Schalter „Offline-Modus“ der Repertoires wäre genau dann nicht zu erreichen.
 *
 * FALLE Umleitungsziel: `/dashboard` trägt selbst `menuGuard('dashboard')`, und „dashboard" ist ein
 * admin-konfigurierbarer Eintrag. Ist er für den Nutzer gesperrt, schickte der Guard ihn auf eine
 * Route, die derselbe Guard wieder ablehnt — die Navigation drehte endlos und der Nutzer landete auf
 * KEINER Seite (auch `''` zeigt Angemeldete aufs Dashboard). Deshalb wird das Ziel mitgeprüft und
 * ansonsten auf die guard-freie Hilfeseite ausgewichen.
 *
 * Angemeldete bekommen beim Umleiten einen Hinweis (UX-026) — außer für das Dashboard selbst: das ist die
 * Startseite, kein angesteuerter Bereich (sonst meldete jeder Aufruf von „/“ eine Sperre).
 */
export function menuGuard(key: string): CanActivateFn {
  return (_route, state) => {
    const menu = inject(MenuService);
    const auth = inject(AuthService);
    const router = inject(Router);
    const blocked = blockedNotice();
    // Offline-Modus: nicht auf /api/menu warten, der zuletzt geladene Stand genügt. Fehlt der Eintrag dort, wird wie sonst gefragt.
    if (key === 'repertoires' && auth.isLoggedIn && isOfflineMode() && menu.isVisible(key)) return true;
    const answer = menu.check(key).pipe(
      map(ok => {
        if (ok) return true;
        if (!auth.isLoggedIn) return loginRedirect(router, state?.url);   // mit Rücksprung + Hinweis (UX-024)
        if (key !== 'dashboard') blocked();
        // Erste Route wählen, die der Nutzer WIRKLICH sehen darf. `check()` hat den Snapshot gerade
        // aufgefrischt, `isVisible` ist also aktuell und kostet keinen weiteren Request.
        const fallback = ['dashboard', 'help', 'install'].find(k => k !== key && menu.isVisible(k));
        // Bleibt gar nichts: `/login` ist die einzige guard-freie Seite und bietet einen Ausweg
        // (abmelden/neu anmelden) — besser als eine Endlos-Umleitung oder eine weiße Seite.
        return router.createUrlTree([fallback ? '/' + fallback : '/login']);
      }),
      catchError(() => of(true)),
    );
    const known = timer(MENU_WAIT_MS).pipe(switchMap(() => (auth.isLoggedIn && menu.isVisible(key) ? of(true) : NEVER)));
    return race(answer, known);
  };
}
