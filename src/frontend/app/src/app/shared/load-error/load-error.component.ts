import {
  ChangeDetectionStrategy, Component, DestroyRef, EventEmitter, Output, computed, effect, inject, input, untracked,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { TranslatePipe } from '@ngx-translate/core';
import { ServerRestartService, isServerRestartError } from '../../core/server-restart.service';
import { loadErrorCause } from './load-error-cause';

/**
 * Ladefehler einer Seite/Liste: Meldung + „Erneut versuchen". Steht dort, wo sonst der Leerzustand
 * („noch keine …") stuende — ein gescheitertes Laden darf nicht wie „es gibt nichts" aussehen.
 *
 * Startet der Server gerade neu (Deploy: 502/503/504 oder Verbindungsabbruch, `ServerRestartService`), steht statt des
 * Fehlers „Update wird eingespielt – lädt gleich automatisch neu“ mit Laufbalken; ist der Server zurück, meldet die
 * Komponente von selbst `retry` (derselbe Ladevorgang). Zeigt schon der globale Hinweis im Kopf den Zustand, bleibt hier
 * nur der Balken. Läuft die Wartezeit ab, kommt der normale Fehler. Echte Fehler (500, 404 …) kommen sofort.
 */
@Component({
  selector: 'app-load-error',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, MatProgressBarModule, TranslatePipe],
  template: `
    @if (waiting()) {
      <div class="load-error waiting" role="status" aria-live="polite">
        @if (restart.restarting() && !restart.bannerShown()) {
          <mat-icon class="icon">update</mat-icon>
          <span class="msg">{{ 'common.serverRestart.title' | translate }}
            <span class="cause">{{ 'common.serverRestart.hint' | translate }}</span>
          </span>
        }
        <mat-progress-bar class="bar" mode="indeterminate"
          [attr.aria-label]="'common.serverRestart.title' | translate" />
      </div>
    } @else {
      <div class="load-error" role="alert">
        <mat-icon class="icon">cloud_off</mat-icon>
        <span class="msg">{{ messageKey() | translate }}
          @if (cause(); as c) { <span class="cause">{{ c.key | translate: c.params }}</span> }
        </span>
        <button mat-stroked-button type="button" class="retry" (click)="retry.emit()">
          <mat-icon>refresh</mat-icon> {{ 'common.retry' | translate }}
        </button>
      </div>
    }
  `,
  styles: [`
    .load-error { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 12px; padding: 16px 0; }
    .icon { opacity: 0.6; }
    .msg { flex: 1 1 200px; }
    .cause { display: block; margin-top: 2px; font-size: 0.875em; opacity: 0.8; }
    .bar { flex: 1 0 100%; max-width: 320px; }
  `]
})
export class LoadErrorComponent {
  protected readonly restart = inject(ServerRestartService);

  /** i18n-Schluessel der Meldung. */
  readonly messageKey = input<string | null>('common.loadFailed');
  @Output() retry = new EventEmitter<void>();
  /** Der Fehler des Abrufs (meist `HttpErrorResponse`) — daraus die Ursache: offline, nicht erreichbar, HTTP-Status. */
  readonly error = input<unknown>(null);
  readonly cause = computed(() => loadErrorCause(this.error()));

  /** Wartet diese Karte auf den Neustart? Ohne Fehlerobjekt zählt der globale Zustand (der Interceptor hat den Fehler
   *  schon gemeldet), mit Fehlerobjekt nur, wenn er nach Neustart aussieht — eine 500 bleibt ein Fehler. */
  readonly waiting = computed(() => {
    const err = this.error();
    return this.restart.waiting() && (err === null || err === undefined || isServerRestartError(err));
  });

  constructor() {
    let seen = untracked(() => this.restart.recoveries());
    let wasWaiting = false;
    let unwatch: (() => void) | null = null;
    effect(() => {
      const n = this.restart.recoveries();
      const w = this.waiting();
      if (w && !unwatch) unwatch = this.restart.watch();
      if (!w && unwatch) { unwatch(); unwatch = null; }
      if (n !== seen) {
        seen = n;
        const again = wasWaiting;
        wasWaiting = false;
        if (again) untracked(() => this.retry.emit());
        return;
      }
      wasWaiting = w;
    });
    inject(DestroyRef).onDestroy(() => unwatch?.());
  }
}
