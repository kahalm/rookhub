import { ChangeDetectionStrategy, Component, inject, output, signal } from '@angular/core';
import { MatSlideToggleChange, MatSlideToggleModule } from '@angular/material/slide-toggle';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { SnackbarService } from '../../core/snackbar.service';
import { OnlineGameSettings, TrainingGoalService } from './training-goals.service';

/** Schalter „Online-Partien als Trainingszeit zählen“; ohne Lichess-/chess.com-Namen im Profil nichts. Speichert sofort. */
@Component({
  selector: 'app-online-games-toggle',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatSlideToggleModule, TranslatePipe],
  template: `
    @if (settings(); as s) {
      @if (s.linked) {
        <div class="online-games">
          <mat-slide-toggle [checked]="s.count" [disabled]="saving()" (change)="set($event)">{{ 'trainingGoals.onlineGames.label' | translate }}</mat-slide-toggle>
          <p>{{ (s.count && s.loading ? 'trainingGoals.onlineGames.loading' : 'trainingGoals.onlineGames.hint') | translate }}</p>
        </div>
      }
    }
  `,
  styles: [`
    .online-games { margin-top: 20px; padding-top: 16px; border-top: 1px solid color-mix(in srgb, currentColor 14%, transparent); }
    p { margin: 4px 0 0; font-size: .85rem; color: var(--mat-sys-on-surface-variant); }
  `],
})
export class OnlineGamesToggleComponent {
  private readonly service = inject(TrainingGoalService);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);

  /** Gespeichert: Heute und Verlauf rechnen jetzt anders. */
  readonly changed = output<void>();
  readonly settings = signal<OnlineGameSettings | null>(null);
  readonly saving = signal(false);

  constructor() {
    // Scheitert das Laden, fehlt nur der Schalter; die Seite bleibt benutzbar.
    this.service.getOnlineGames().subscribe({ next: s => this.settings.set(s), error: () => undefined });
  }

  set({ checked: count, source }: MatSlideToggleChange): void {
    const before = this.settings()!;
    this.settings.set({ ...before, count });
    this.saving.set(true);
    this.service.setOnlineGames(count).subscribe({
      next: s => { this.settings.set(s); this.saving.set(false); this.changed.emit(); },
      error: () => { this.settings.set(before); source.checked = before.count; this.saving.set(false); this.snackbar.warn(this.translate.instant('trainingGoals.error')); },
    });
  }
}
