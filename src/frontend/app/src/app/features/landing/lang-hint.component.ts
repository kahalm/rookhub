import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { Router } from '@angular/router';
import { localStore, readRaw, writeRaw } from '../../core/local-json-store';
import { LandingLang } from './landing-content';

/** Gerätevorliebe: einmal gewählt oder geschlossen, kommt der Hinweis nicht wieder (`'chosen'` | `'dismissed'`). */
export const LANG_HINT_KEY = 'rookhub_landing_lang_hint';

/**
 * Soll die Seite in Sprache `pageLang` den Hinweis auf die andere Fassung zeigen? Maßgeblich ist die ERSTE Sprache des
 * Browsers (`navigator.languages[0]`): beginnt sie mit „de“, gehört der Leser auf Deutsch, sonst auf Englisch.
 */
export function shouldShowLangHint(pageLang: LandingLang, browserLangs: readonly string[], stored: string | null): boolean {
  if (stored) return false;
  const first = (browserLangs[0] ?? '').toLowerCase();
  if (!first) return false;
  const wantsDe = first === 'de' || first.startsWith('de-');
  return pageLang === 'de' ? !wantsDe : wantsDe;
}

const TEXT: Readonly<Record<LandingLang, { text: string; link: string; close: string; label: string }>> = {
  de: { text: 'Diese Seite gibt es auch auf Deutsch.', link: 'Auf Deutsch lesen', close: 'Hinweis schließen',
    label: 'Sprachhinweis' },
  en: { text: 'This page is also available in English.', link: 'Read in English', close: 'Close this notice',
    label: 'Language notice' },
};

function browserLanguages(): readonly string[] {
  if (typeof navigator === 'undefined') return [];
  return navigator.languages?.length ? navigator.languages : (navigator.language ? [navigator.language] : []);
}

/**
 * Sprachhinweis der öffentlichen Seiten (1.097.0): KEINE automatische Umleitung — nur eine schmale Leiste oben, wenn die
 * Browsersprache nicht zur Seite passt. Entsteht nur hier per JavaScript, nie im vorgerenderten HTML (Suchmaschinen
 * sehen sie nicht). Text in der Zielsprache (`lang`-Attribut), Wahl und Schließen werden im Gerät gemerkt.
 */
@Component({
  selector: 'app-lang-hint',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconButton, MatIcon],
  template: `
    @if (visible()) {
      <div class="rh-lang-hint" role="region" [attr.aria-label]="t().label" [attr.lang]="target()">
        <span class="rh-lang-hint-body">
          <span class="rh-lang-hint-text">{{ t().text }}</span>
          <a class="rh-lang-hint-link" [href]="href()" [attr.hreflang]="target()" (click)="choose($event)">{{ t().link }}</a>
        </span>
        <button mat-icon-button type="button" class="rh-lang-hint-close" [attr.aria-label]="t().close"
                (click)="dismiss()"><mat-icon>close</mat-icon></button>
      </div>
    }
  `,
  styles: [`
    .rh-lang-hint {
      display: flex; align-items: center; gap: 4px 12px;
      /* bündig mit dem Inhalt: .rh-landing hat dieselbe Breite, aber innen 2 × 16 px Polster; die Detailseite setzt ihre schmalere Lesespalte */
      max-width: calc(min(var(--rh-lang-hint-width, var(--page-max-width, 1240px)), 96vw) - 32px); margin: 8px auto 0; padding: 4px 4px 4px 16px;
      box-sizing: border-box; border-radius: 12px;
      background: color-mix(in srgb, var(--mat-sys-primary) 10%, transparent);
      border: 1px solid color-mix(in srgb, var(--mat-sys-primary) 30%, transparent);
    }
    /* Nur Satz und Link brechen um; das × bleibt immer rechts in derselben Zeile. */
    .rh-lang-hint-body { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; flex: 1 1 0; min-width: 0; padding-block: 12px; }
    .rh-lang-hint-text { flex: 0 1 auto; }
    .rh-lang-hint-link {
      /* Trefferfläche 44 px, ragt aber ins Polster: sonst steht umgebrochen unten mehr Luft als oben (d14). */
      display: inline-flex; align-items: center; min-height: 44px; margin-block: -12px;
      color: var(--mat-sys-primary); font-weight: 500;
    }
    .rh-lang-hint-close { flex: none; }
    /* Niedrige Fenster (Boox 200 % = 480 × 640, DESIGN 4.6): eine Zeile. */
    @media (max-width: 768px) and (max-height: 720px) {
      .rh-lang-hint { font-size: .875rem; margin-top: 4px; padding: 0 0 0 12px; }
    }
  `],
})
export class LangHintComponent {
  private readonly router = inject(Router);

  /** Sprache der Seite, auf der der Hinweis steht. */
  readonly lang = input.required<LandingLang>();
  /** Adresse derselben Seite in der anderen Sprache. */
  readonly href = input.required<string>();

  readonly target = computed<LandingLang>(() => (this.lang() === 'de' ? 'en' : 'de'));
  readonly t = computed(() => TEXT[this.target()]);
  private readonly closed = signal(false);
  private readonly languages = browserLanguages();
  readonly visible = computed(() =>
    !this.closed() && shouldShowLangHint(this.lang(), this.languages, readRaw(localStore(), LANG_HINT_KEY)));

  /** Wechsel per Router (kein Neuladen); Mittelklick/Strg bleibt ein normaler Link. Gemerkt wird die Wahl so oder so. */
  choose(event: MouseEvent): void {
    this.remember('chosen');
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    void this.router.navigateByUrl(this.href());
  }

  dismiss(): void {
    this.remember('dismissed');
  }

  private remember(value: 'chosen' | 'dismissed'): void {
    writeRaw(localStore(), LANG_HINT_KEY, value);
    this.closed.set(true);
  }
}
