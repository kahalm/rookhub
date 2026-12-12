import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { TranslatePipe } from '@ngx-translate/core';
import { LocaleService } from '../../core/locale.service';
import { SummaryLanguageService } from '../games/summary/summary-language.service';

/** Wert der Auswahl für „wie die Oberfläche“ (im Profil `null`). */
export const SAME_AS_UI = '';

/**
 * Profil: „Sprache der Partie-Zusammenfassung“ (1.150.0, Wunsch Patrik 2026-12-12) — Vorgabe „Wie Oberflächensprache“, sonst eine
 * der 25 Sprachen. Bestimmt, in welcher Sprache Zusammenfassungen gezeigt und angefordert werden (`SummaryLanguageService`);
 * gespeichert am Konto (`PUT /api/profile`, Feld `summaryLanguage`), gilt also auf allen Geräten.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-summary-language-card',
  standalone: true,
  imports: [MatFormFieldModule, MatSelectModule, TranslatePipe],
  template: `
    <div class="summary-lang-section">
      <h4 id="summary-lang-label">{{ 'profile.summaryLanguage.title' | translate }}</h4>
      <mat-form-field appearance="outline" subscriptSizing="dynamic" class="summary-lang-field">
        <mat-select aria-labelledby="summary-lang-label" [value]="value()" (selectionChange)="set($event.value)">
          <mat-option [value]="sameAsUi">{{ 'profile.summaryLanguage.sameAsUi' | translate }}</mat-option>
          @for (l of locale.languages; track l.code) {
            <mat-option [value]="l.code">{{ l.label }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <p class="hint">{{ 'profile.summaryLanguage.hint' | translate }}</p>
    </div>
  `,
  styles: [`
    .summary-lang-section h4 { margin: 0 0 0.5rem; color: var(--rh-accent); }
    .summary-lang-field { width: 100%; max-width: 320px; }
    .hint { color: var(--mat-sys-on-surface-variant); font-size: 13px; margin: 6px 0 0; }
  `],
})
export class SummaryLanguageCardComponent implements OnInit {
  readonly locale = inject(LocaleService);
  private readonly languages = inject(SummaryLanguageService);
  readonly sameAsUi = SAME_AS_UI;
  readonly value = signal<string>(SAME_AS_UI);

  ngOnInit(): void { this.languages.setting().subscribe(s => this.value.set(s ?? SAME_AS_UI)); }

  set(v: string): void {
    this.value.set(v);
    this.languages.set(v === SAME_AS_UI ? null : v);
  }
}
