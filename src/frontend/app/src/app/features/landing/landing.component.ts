import { ChangeDetectionStrategy, Component, DestroyRef, OnDestroy, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Meta, Title } from '@angular/platform-browser';
import { ActivatedRoute, CanActivateFn, Router } from '@angular/router';
import { filter, take } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import { LANDING, LandingLang, renderLandingBody } from './landing-content';

/** `<title>` der übrigen Seiten (wie in `src/index.html`). */
export const APP_TITLE = 'RookHub';

/** Wo Angemeldete statt der Startseite landen — wie bisher die Umleitung von „/“. */
export const LANDING_LOGGED_IN_TARGET = '/dashboard';

/** Angemeldete sehen die öffentliche Startseite nie, sie landen wie bisher auf dem Dashboard. */
export const landingGuard: CanActivateFn = () =>
  inject(AuthService).isLoggedIn ? inject(Router).parseUrl(LANDING_LOGGED_IN_TARGET) : true;

/** Sprache der Seite aus den Routendaten (`''` = de, `'en'` = en) — nie aus der Oberflächensprache. */
export function landingLangOf(data: Record<string, unknown>): LandingLang {
  return data['lang'] === 'en' ? 'en' : 'de';
}

/**
 * Öffentliche Startseite für Gäste (1.095.0). Zeigt dasselbe Markup, das `scripts/prerender-landing.mjs` in
 * `landing.html`/`landing-en.html` vorrendert (Quelle `landing-content.ts`); die Gestaltung ist global
 * (`landing.scss`), damit beide Fassungen gleich aussehen. Interne Links sind schlichte `href`s und gehen hier an
 * den Router (Mittelklick/neuer Tab bleiben normale Links).
 *
 * Bewusst EAGER geroutet (nicht `loadComponent`): Angular leert `<app-root>` beim Start — ein Lazy-Chunk ließe die
 * vorgerenderte Seite kurz weiß werden, bevor derselbe Text wiederkommt.
 */
@Component({
  selector: 'app-landing',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<div class="rh-landing-host" [innerHTML]="html" (click)="follow($event)"></div>`,
})
export class LandingComponent implements OnDestroy {
  private readonly router = inject(Router);
  private readonly title = inject(Title);
  private readonly meta = inject(Meta);

  readonly lang: LandingLang = landingLangOf(inject(ActivatedRoute).snapshot.data);
  readonly html = renderLandingBody(this.lang);

  constructor() {
    const t = LANDING[this.lang];
    this.title.setTitle(t.pageTitle);
    this.meta.updateTag({ name: 'description', content: t.description });

    // Wird die Anmeldung erst nach dem Start fertig (Einmal-Code, geteilte Anmeldung einer Schwesterseite), weiter
    // aufs Dashboard — wie früher die Umleitung von „/“.
    inject(AuthService).currentUser$.pipe(filter(Boolean), take(1), takeUntilDestroyed(inject(DestroyRef)))
      .subscribe(() => void this.router.navigateByUrl(LANDING_LOGGED_IN_TARGET, { replaceUrl: true }));
  }

  /** Fester Titel der App (index.html) — nicht der vorige: in der vorgerenderten Fassung war das schon der der Startseite. */
  ngOnDestroy(): void {
    this.title.setTitle(APP_TITLE);
  }

  /** Interne Links per Router statt Neuladen; Mittelklick, Strg/⌘ und externe Ziele bleiben beim Browser. */
  follow(event: MouseEvent): void {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const a = (event.target as Element | null)?.closest?.('a');
    const href = a?.getAttribute('href');
    if (!href || !href.startsWith('/') || href.startsWith('//') || a!.hasAttribute('target')) return;
    event.preventDefault();
    void this.router.navigateByUrl(href);
  }
}
