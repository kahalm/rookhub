import { EnvironmentProviders, inject, provideEnvironmentInitializer } from '@angular/core';
import { NavigationEnd, NavigationStart, Router } from '@angular/router';

/** So lange darf eine Liste nach „Zurück“ laden; danach bleibt die Seite, wo sie ist (kein später Sprung). */
export const SCROLL_RESTORE_TIMEOUT_MS = 4000;
/** So viele Seiten des Verlaufs merken wir uns. */
const MAX_PAGES = 50;
/** So kurz nach dem Klick auf einen Zurück-Pfeil gehört eine Navigation zu ihm. */
const BACK_CLICK_MS = 1000;
/** Rollt oder tippt der Nutzer inzwischen selbst, gilt sein Wille. */
const USER_EVENTS = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;

/**
 * Rollposition nach „Zurück“/„Vor“. Der Browser stellt sie selbst her, aber sofort: Lädt die Seite ihre Liste erst noch,
 * ist sie dann eine Bildschirmhöhe kurz, und man steht wieder ganz oben. Hier wird gewartet, bis die Seite wieder hoch
 * genug ist. Dasselbe gilt für die Zurück-Knöpfe der App (Pfeil `arrow_back`): Sie öffnen die Liste als neue Seite, gemeint
 * ist aber der Weg zurück. Alle anderen Navigationen bleiben unberührt (Menü, Links, Filter in der Adresse).
 */
export function rememberScroll(router: Router, win: Window = window): void {
  const pages = new Map<number, { y: number; url: string }>();
  let page = 0;
  let restoreId: number | null = null;
  let backClick = -Infinity;
  let backArrow = false;
  let stop: (() => void) | null = null;

  const restore = (y: number): void => {
    const doc = win.document.documentElement;
    const until = Date.now() + SCROLL_RESTORE_TIMEOUT_MS;
    let timer = 0;
    const end = () => {
      win.clearTimeout(timer);
      USER_EVENTS.forEach(e => win.removeEventListener(e, end));
      stop = null;
    };
    const attempt = () => {
      if (doc.scrollHeight - win.innerHeight >= y) { win.scrollTo({ top: y, behavior: 'instant' }); end(); return; }
      if (Date.now() >= until) { end(); return; }
      timer = win.setTimeout(attempt, 50);
    };
    stop = end;
    USER_EVENTS.forEach(e => win.addEventListener(e, end, { passive: true }));
    timer = win.setTimeout(attempt);
  };

  win.addEventListener('click', e => {
    const icon = (e.target as Element | null)?.closest?.('a, button')?.querySelector('mat-icon');
    backClick = icon?.textContent?.trim() === 'arrow_back' ? Date.now() : -Infinity;
  }, { capture: true });

  router.events.subscribe(e => {
    if (e instanceof NavigationStart) {
      stop?.();
      pages.set(page, { y: win.scrollY, url: router.url });
      if (pages.size > MAX_PAGES) pages.delete(pages.keys().next().value!);
      restoreId = e.navigationTrigger === 'popstate' ? e.restoredState?.navigationId ?? null : null;
      backArrow = e.navigationTrigger === 'imperative' && Date.now() - backClick < BACK_CLICK_MS;
      backClick = -Infinity;
    } else if (e instanceof NavigationEnd) {
      page = e.id;
      const saved = restoreId !== null ? pages.get(restoreId)
        : backArrow ? [...pages.values()].reverse().find(p => p.url === e.urlAfterRedirects) : undefined;
      restoreId = null;
      backArrow = false;
      // Nach einem Neuladen zählen die Nummern von vorn: nur dieselbe Adresse gilt als dieselbe Seite.
      if (saved && saved.y > 0 && saved.url === e.urlAfterRedirects) restore(saved.y);
    }
  });
}

/** In der `app.config.ts` einer Oberfläche, deren Seiten lange Listen nachladen. */
export function provideScrollMemory(): EnvironmentProviders {
  return provideEnvironmentInitializer(() => rememberScroll(inject(Router)));
}
