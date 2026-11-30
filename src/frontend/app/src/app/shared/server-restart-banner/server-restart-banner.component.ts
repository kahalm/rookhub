import { ChangeDetectionStrategy, Component, DestroyRef, inject } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { TranslatePipe } from '@ngx-translate/core';
import { ServerRestartService } from '../../core/server-restart.service';

/**
 * Globaler Hinweis „Update wird eingespielt – der Server startet neu“ (`ServerRestartService`), oben in der App-Hülle.
 * Solange er steht, zeigen die Ladefehler-Karten (`app-load-error`) nur ihren Laufbalken — der Text steht EINMAL hier.
 * Getönt mit `--rh-info` (DESIGN 5.11: Aktualisierung ist kein Fehler); deckende Fläche, weil er oben klebt.
 */
@Component({
  selector: 'app-server-restart-banner',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatProgressBarModule, TranslatePipe],
  template: `
    @if (restart.restarting()) {
      <div class="srb" role="status" aria-live="polite">
        <div class="srb-row">
          <mat-icon class="srb-icon" aria-hidden="true">update</mat-icon>
          <span class="srb-text">{{ 'common.serverRestart.title' | translate }}
            <span class="srb-hint">{{ 'common.serverRestart.hint' | translate }}</span></span>
        </div>
        <mat-progress-bar class="srb-bar" mode="indeterminate" />
      </div>
    }
  `,
  styles: [`
    :host { display: block; position: sticky; top: 0; z-index: 1100; }
    .srb {
      background: color-mix(in srgb, var(--rh-info) 14%, var(--mat-sys-surface));
      border-bottom: 1px solid color-mix(in srgb, var(--rh-info) 35%, transparent);
      color: var(--mat-sys-on-surface); font-size: 0.875rem;
    }
    .srb-row { display: flex; align-items: center; justify-content: center; gap: 8px; padding: 6px 14px; }
    .srb-icon { flex: 0 0 auto; color: var(--rh-info); }
    .srb-text { flex: 0 1 auto; min-width: 0; line-height: 1.35; }
    .srb-hint { opacity: 0.85; }
  `],
})
export class ServerRestartBannerComponent {
  protected readonly restart = inject(ServerRestartService);

  constructor() {
    const off = this.restart.registerBanner();
    inject(DestroyRef).onDestroy(off);
  }
}
