import { ChangeDetectionStrategy, Component, OnDestroy, computed, effect, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Meta, Title } from '@angular/platform-browser';
import { ActivatedRoute, CanMatchFn, Router, UrlSegment } from '@angular/router';
import { map } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import { BRAND } from '../../core/brand';
import { tournamentSiteUrl } from '../../core/partner-site';
import { FEATURE_PAGES, FeatureSlug, featurePath, isFeatureSlug, renderFeatureBody } from './feature-pages';
import { LangHintComponent } from './lang-hint.component';
import { followInternalLink, landingLangOf, pageTitle } from './landing.component';

/**
 * Nur bekannte Slugs treffen die Detailseite (`features/:slug`, `de/features/:slug`); alles andere fällt weiter auf die
 * folgenden Routen (am Ende „Seite nicht gefunden“). Der Slug ist das LETZTE Segment.
 */
export const featureSlugMatch: CanMatchFn = (_route, segments: UrlSegment[]) =>
  isFeatureSlug(segments[segments.length - 1]?.path);

/**
 * Öffentliche Detailseite einer Funktion (1.097.0): dasselbe Markup, das `scripts/prerender-landing.mjs` in
 * `feature-<slug>.html` / `feature-de-<slug>.html` vorrendert (Quelle `feature-pages.ts`). Ohne Guard — auch
 * Angemeldete dürfen sie lesen (dann endet sie mit dem Weg zur Funktion statt der Konto-Aufforderung). Eager geroutet wie die Startseite (kein Weiß-Blitz über der vorgerenderten Seite).
 */
@Component({
  selector: 'app-feature-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [LangHintComponent],
  template: `<app-lang-hint [lang]="lang" [href]="otherHref()" />
    <div class="rh-landing-host" [innerHTML]="html()" (click)="follow($event)"></div>`,
  styles: [`:host { --rh-lang-hint-width: 48rem; }`],   // Lesespalte von .rh-feature (landing.scss)
})
export class FeaturePageComponent implements OnDestroy {
  private readonly router = inject(Router);
  private readonly title = inject(Title);
  private readonly brand = inject(BRAND);
  private readonly meta = inject(Meta);
  private readonly route = inject(ActivatedRoute);

  private readonly user = toSignal(inject(AuthService).currentUser$, { initialValue: null });

  readonly lang = landingLangOf(this.route.snapshot.data);
  readonly slug = toSignal(
    this.route.paramMap.pipe(map(p => p.get('slug') as FeatureSlug)),
    { initialValue: this.route.snapshot.paramMap.get('slug') as FeatureSlug },
  );
  readonly html = computed(() => renderFeatureBody(this.lang, this.slug(), tournamentSiteUrl(), !!this.user()));
  readonly otherHref = computed(() => featurePath(this.lang === 'de' ? 'en' : 'de', this.slug()));

  constructor() {
    effect(() => {
      const t = FEATURE_PAGES[this.lang][this.slug()];
      this.title.setTitle(pageTitle(this.brand, t.pageTitle));
      this.meta.updateTag({ name: 'description', content: t.description });
    });
  }

  ngOnDestroy(): void {
    this.title.setTitle(this.brand.name);
  }

  follow(event: MouseEvent): void {
    followInternalLink(event, this.router);
  }
}
