import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { GoldIconComponent } from '../../shared/gold-icon/gold-icon.component';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatRadioModule } from '@angular/material/radio';
import { TranslatePipe } from '@ngx-translate/core';
import { AppLang, LocaleService, SUPPORTED_LANGS } from '../../core/locale.service';

/** Gründe der Abschiedsseite — dieselben Schlüssel speichert der Server (`POST /api/repcheck/uninstall`). */
export const UNINSTALL_REASONS = [
  'too_complicated', 'no_repertoire', 'missing_feature', 'bug', 'not_needed', 'other',
] as const;
export type UninstallReason = typeof UNINSTALL_REASONS[number];

export const UNINSTALL_URL = '/api/repcheck/uninstall';
/** Höchstlänge des Freitexts (der Server kürzt ebenfalls). */
export const UNINSTALL_TEXT_MAX = 500;

const BROWSERS = ['chrome', 'firefox', 'edge', 'other'] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VERSION = /^\d{1,4}(\.\d{1,6}){0,3}$/;

/** Was die Erweiterung in der Adresse mitgibt — ungültige oder fehlende Werte werden `null`. */
export interface UninstallParams {
  installId: string | null;
  version: string | null;
  browser: string | null;
  lang: AppLang | null;
}

export function readUninstallParams(q: { get(name: string): string | null }): UninstallParams {
  const v = (q.get('v') ?? '').trim();
  const b = (q.get('b') ?? '').trim().toLowerCase();
  const l = (q.get('l') ?? '').trim().toLowerCase();
  const i = (q.get('i') ?? '').trim();
  return {
    installId: UUID.test(i) ? i.toLowerCase() : null,
    version: VERSION.test(v) ? v : null,
    browser: (BROWSERS as readonly string[]).includes(b) ? b : null,
    lang: (SUPPORTED_LANGS as readonly string[]).includes(l) ? (l as AppLang) : null,
  };
}

/**
 * Öffentliche Abschiedsseite `/repcheck/bye` (ohne Anmeldung, nicht im Menü): RepCheck öffnet sie nach der
 * Deinstallation mit `?v=&b=&l=&i=`. Beim Laden meldet sie den Besuch einmal (still), danach kann man einen Grund wählen
 * und ein paar Worte schreiben. `l` zeigt die Seite in dieser Sprache, ohne die gespeicherte Wahl zu ändern
 * (`LocaleService.applyUnsaved`; beim Verlassen kommt die vorige Sprache zurück). Doku: docs/frontend/repcheck-trichter.md
 */
@Component({
  selector: 'app-repcheck-bye',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [GoldIconComponent, RouterLink, MatButtonModule, MatCardModule, MatFormFieldModule, MatIconModule, MatInputModule,
    MatProgressSpinnerModule, MatRadioModule, TranslatePipe],
  template: `
    <div class="bye-page">
      <mat-card appearance="outlined" class="bye-card">
        @if (!sent()) {
          <h1 class="bye-title">{{ 'repcheckBye.title' | translate }}</h1>
          <p class="bye-lead">{{ 'repcheckBye.lead' | translate }}</p>

          <form class="bye-form" (submit)="$event.preventDefault(); submit()">
            <fieldset class="reasons">
              <legend class="reasons-legend">{{ 'repcheckBye.question' | translate }}</legend>
              <mat-radio-group class="reason-list" [value]="reason()" (change)="pickReason($event.value)"
                               [attr.aria-label]="'repcheckBye.question' | translate">
                @for (r of reasons; track r) {
                  <mat-radio-button [value]="r" [attr.data-reason]="r">{{ 'repcheckBye.reasons.' + r | translate }}</mat-radio-button>
                }
              </mat-radio-group>
            </fieldset>

            <mat-form-field appearance="outline" class="text-field" subscriptSizing="dynamic">
              <mat-label>{{ 'repcheckBye.textLabel' | translate }}</mat-label>
              <textarea matInput rows="4" [attr.maxlength]="max" [value]="text()" data-testid="bye-text"
                        (input)="onText($any($event.target).value)"></textarea>
              <mat-hint>{{ 'common.optional' | translate }}</mat-hint>
              <mat-hint align="end" data-testid="bye-count">{{ text().length }} / {{ max }}</mat-hint>
            </mat-form-field>

            @if (emptyHint()) {
              <p class="form-note" role="status" data-testid="bye-empty">{{ 'repcheckBye.empty' | translate }}</p>
            }
            @if (failed()) {
              <p class="form-error" role="alert" data-testid="bye-error">{{ 'repcheckBye.sendFailed' | translate }}</p>
            }

            <div class="actions">
              <button mat-flat-button color="primary" type="submit" [disabled]="sending()" data-testid="bye-submit">
                @if (sending()) { <mat-spinner diameter="16" /> }
                {{ 'repcheckBye.submit' | translate }}
              </button>
            </div>
          </form>
        } @else {
          <div class="done" data-testid="bye-done">
            <app-gold-icon name="heart" />
            <h1 class="bye-title">{{ 'repcheckBye.thanksTitle' | translate }}</h1>
            <p class="bye-lead">{{ 'repcheckBye.thanksText' | translate }}</p>
          </div>
        }
        <p class="privacy-note">
          <mat-icon aria-hidden="true">lock</mat-icon>
          <span>{{ 'repcheckBye.anonymous' | translate }}</span>
        </p>
        <p class="home-link"><a routerLink="/">{{ 'repcheckBye.home' | translate }}</a></p>
      </mat-card>
    </div>
  `,
  styles: [`
    .bye-page { max-width: min(560px, 96vw); margin: 0 auto; padding: 24px 0 32px; box-sizing: border-box; }
    .bye-card { padding: 20px 24px; }
    @media (max-width: 599.98px) { .bye-page { padding-top: 16px; } .bye-card { padding: 16px; } }
    .bye-title { margin: 0 0 8px; font-size: 1.5rem; font-weight: 500; line-height: 1.3; }
    .bye-lead { margin: 0 0 16px; line-height: 1.5; }
    .reasons { border: 0; margin: 0 0 12px; padding: 0; min-width: 0; }
    .reasons-legend { padding: 0; margin-bottom: 4px; font-weight: 500; }
    .reason-list { display: flex; flex-direction: column; }
    .reason-list mat-radio-button { min-height: 44px; display: flex; align-items: center; }
    .text-field { width: 100%; }
    .form-note { margin: 8px 0 0; color: var(--mat-sys-on-surface-variant); }
    .form-error { margin: 8px 0 0; color: var(--rh-error); }
    .actions { display: flex; justify-content: flex-end; margin-top: 12px; }
    .actions mat-spinner { display: inline-block; margin-right: 8px; vertical-align: middle; }
    .done { text-align: center; padding: 8px 0; }
    .done app-gold-icon { margin: 0 auto 8px; }
    .privacy-note { display: flex; align-items: flex-start; gap: 8px; margin: 20px 0 0; font-size: .85rem;
      color: var(--mat-sys-on-surface-variant); }
    .privacy-note mat-icon { flex: none; width: 18px; height: 18px; font-size: 18px; }
    .home-link { margin: 12px 0 0; font-size: .9rem; }
    .home-link a { color: var(--mat-sys-primary); }
  `],
})
export class RepcheckByeComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  private readonly locale = inject(LocaleService);
  private readonly destroyRef = inject(DestroyRef);

  readonly reasons = UNINSTALL_REASONS;
  readonly max = UNINSTALL_TEXT_MAX;

  readonly reason = signal<UninstallReason | null>(null);
  readonly text = signal('');
  readonly sending = signal(false);
  readonly sent = signal(false);
  readonly failed = signal(false);
  /** „Absenden" ohne Grund und ohne Text: kurzer Hinweis statt gesperrtem Knopf. */
  readonly emptyHint = signal(false);
  readonly hasInput = computed(() => this.reason() !== null || this.text().trim().length > 0);

  private params: UninstallParams = { installId: null, version: null, browser: null, lang: null };

  ngOnInit(): void {
    this.params = readUninstallParams(this.route.snapshot.queryParamMap);
    const wanted = this.params.lang;
    if (wanted && wanted !== this.locale.current) {
      const before = this.locale.current;
      this.locale.applyUnsaved(wanted);
      this.destroyRef.onDestroy(() => this.locale.applyUnsaved(before));
    }
    // Besuch einmal melden (ohne Grund) — auch ein Abgang ohne Antwort zählt. Fehler still (Hintergrund-Meldung).
    this.http.post(UNINSTALL_URL, { ...this.base() }).subscribe({ error: () => { /* still */ } });
  }

  pickReason(r: UninstallReason): void {
    this.reason.set(r);
    this.emptyHint.set(false);
  }

  onText(value: string): void {
    this.text.set(value.slice(0, UNINSTALL_TEXT_MAX));
    if (value.trim()) this.emptyHint.set(false);
  }

  submit(): void {
    if (this.sending()) return;
    if (!this.hasInput()) { this.emptyHint.set(true); return; }
    this.sending.set(true);
    this.failed.set(false);
    const text = this.text().trim().slice(0, UNINSTALL_TEXT_MAX);
    this.http.post(UNINSTALL_URL, { ...this.base(), reason: this.reason(), text: text || null }).subscribe({
      next: () => { this.sending.set(false); this.sent.set(true); },
      error: () => { this.sending.set(false); this.failed.set(true); },
    });
  }

  private base() {
    const p = this.params;
    return { installId: p.installId, version: p.version, browser: p.browser, lang: p.lang };
  }
}
