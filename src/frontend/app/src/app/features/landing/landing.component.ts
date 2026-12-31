import { ChangeDetectionStrategy, Component, DestroyRef, OnDestroy, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Meta, Title } from '@angular/platform-browser';
import { ActivatedRoute, CanActivateFn, Router } from '@angular/router';
import { filter, take } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import { BRAND, Brand } from '../../core/brand';
import { LangHintComponent } from './lang-hint.component';
import { LANDING, LANDING_PATH, LandingLang, otherLang, renderLandingBody } from './landing-content';

/** Öffentliche Seite im Tab: ihr eigener Titel, auf einem Server mit eigenem Namen dieser Name. */
export const pageTitle = (brand: Brand, title: string): string => brand.name === 'RookHub' ? title : brand.name;

/** Wo Angemeldete statt der Startseite landen — wie bisher die Umleitung von „/“. */
export const LANDING_LOGGED_IN_TARGET = '/dashboard';

/** Angemeldete sehen die öffentliche Startseite nie, sie landen wie bisher auf dem Dashboard. */
export const landingGuard: CanActivateFn = () =>
  inject(AuthService).isLoggedIn ? inject(Router).parseUrl(LANDING_LOGGED_IN_TARGET) : true;

/** Sprache der Seite aus den Routendaten (`''` = en, `'de'` = de) — nie aus der Oberflächensprache. Rückfall Englisch. */
export function landingLangOf(data: Record<string, unknown>): LandingLang {
  return data['lang'] === 'de' ? 'de' : 'en';
}

/**
 * Interne Links der öffentlichen Seiten per Router statt Neuladen; Mittelklick, Strg/⌘, `target` und externe Ziele
 * bleiben beim Browser. Gemeinsam für Startseite und Detailseiten.
 */
export function followInternalLink(event: MouseEvent, router: Router): void {
  if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  const a = (event.target as Element | null)?.closest?.('a');
  const href = a?.getAttribute('href');
  if (!href || !href.startsWith('/') || href.startsWith('//') || a!.hasAttribute('target')) return;
  event.preventDefault();
  void router.navigateByUrl(href);
}

/**
 * Öffentliche Startseite für Gäste (1.095.0; seit 1.097.0 `/` Englisch, `/de` Deutsch). Zeigt dasselbe Markup, das
 * `scripts/prerender-landing.mjs` in `landing.html`/`landing-de.html` vorrendert (Quelle `landing-content.ts`); die
 * Gestaltung ist global (`landing.scss`), damit beide Fassungen gleich aussehen. Interne Links sind schlichte `href`s
 * und gehen hier an den Router (Mittelklick/neuer Tab bleiben normale Links). Darüber nur in der App der Sprachhinweis
 * (`app-lang-hint`, nie vorgerendert).
 *
 * Bewusst EAGER geroutet (nicht `loadComponent`): Angular leert `<app-root>` beim Start — ein Lazy-Chunk ließe die
 * vorgerenderte Seite kurz weiß werden, bevor derselbe Text wiederkommt.
 */
@Component({
  selector: 'app-landing',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [LangHintComponent],
  template: `<app-lang-hint [lang]="lang" [href]="otherHref" />
    <div class="rh-landing-host" [innerHTML]="html" (click)="follow($event)"></div>`,
})
export class LandingComponent implements OnDestroy {
  private readonly router = inject(Router);
  private readonly title = inject(Title);
  private readonly brand = inject(BRAND);
  private readonly meta = inject(Meta);

  readonly lang: LandingLang = landingLangOf(inject(ActivatedRoute).snapshot.data);
  readonly html = renderLandingBody(this.lang);
  readonly otherHref = LANDING_PATH[otherLang(this.lang)];

  constructor() {
    const t = LANDING[this.lang];
    this.title.setTitle(pageTitle(this.brand, t.pageTitle));
    this.meta.updateTag({ name: 'description', content: t.description });

    // Wird die Anmeldung erst nach dem Start fertig (Einmal-Code, geteilte Anmeldung einer Schwesterseite), weiter
    // aufs Dashboard — wie früher die Umleitung von „/“.
    inject(AuthService).currentUser$.pipe(filter(Boolean), take(1), takeUntilDestroyed(inject(DestroyRef)))
      .subscribe(() => void this.router.navigateByUrl(LANDING_LOGGED_IN_TARGET, { replaceUrl: true }));
  }

  /** Fester Titel der App (index.html) — nicht der vorige: in der vorgerenderten Fassung war das schon der der Startseite. */
  ngOnDestroy(): void {
    this.title.setTitle(this.brand.name);
  }

  follow(event: MouseEvent): void {
    followInternalLink(event, this.router);
  }
}
