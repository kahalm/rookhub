import { ChangeDetectionStrategy, Component, InjectionToken, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { map } from 'rxjs';
import { AuthService } from '../core/auth.service';
import { HandoffService } from '../core/handoff.service';
import { localStore, readRaw, writeRaw } from '../core/local-json-store';
import { OfflineQueueService } from '../core/offline-queue.service';
import { LEGACY_SITE_URL, PUBLIC_SITE_URL } from '../core/partner-site';
import { PwaInstallService } from '../core/pwa-install.service';
import { IconLabelDirective } from '../shared/icon-label/icon-label.directive';

/** Eigene Adresse; Specs setzen eine andere ein. */
export const SITE_LOCATION = new InjectionToken<Pick<Location, 'origin' | 'search'>>('SITE_LOCATION', {
  providedIn: 'root', factory: () => location,
});

/** Weggeklickt: so lange bleibt der Hinweis auf diesem Gerät aus. */
export const MOVED_BANNER_PAUSE_MS = 14 * 24 * 60 * 60_000;
export const MOVED_BANNER_KEY = 'rookhub_moved_dismissed_at';

/**
 * „RookHub ist umgezogen“ — nur auf der alten Adresse (Wunsch des Users 31.12.2026). Statt einer Weiterleitung: ältere
 * RepCheck-, Android- und Engine-Installationen brauchen die alte Adresse weiter, und Offline-Inhalte liegen dort.
 * Der Knopf nimmt die aufgerufene Seite und die Anmeldung mit ({@link HandoffService.jumpToNewAddress}).
 * In der installierten App bleibt er aus: dort zeigte die neue Adresse eine Adressleiste.
 * Vorschau auf Dev und lokal: `?moved=1` (der Knopf führt dann ohne Anmeldung nach rookhub.org).
 */
@Component({
  selector: 'app-moved-banner',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe, IconLabelDirective],
  template: `
    @if (visible()) {
      <div class="mb" role="region" [attr.aria-label]="'app.moved.title' | translate">
        <mat-icon class="mb-icon" aria-hidden="true">info_outline</mat-icon>
        <span class="mb-text"><strong>{{ 'app.moved.title' | translate }}</strong>
          {{ (signedIn() ? 'app.moved.textSignedIn' : 'app.moved.text') | translate }}</span>
        <button mat-flat-button color="primary" type="button" class="mb-go" [disabled]="busy()" (click)="go()">{{ 'app.moved.go' | translate }}</button>
        <button mat-icon-button type="button" class="mb-close" (click)="dismiss()" [appIconLabel]="'common.close' | translate"><mat-icon>close</mat-icon></button>
      </div>
    }
  `,
  styles: [`
    :host { display: block; }
    .mb {
      display: flex; align-items: center; justify-content: center; gap: 4px 12px; padding: 4px 12px;
      background: color-mix(in srgb, var(--rh-info) 14%, var(--mat-sys-surface));
      border-bottom: 1px solid color-mix(in srgb, var(--rh-info) 35%, transparent);
      color: var(--mat-sys-on-surface); font-size: 0.875rem; line-height: 1.35;
    }
    .mb-icon { flex: none; color: var(--rh-info); }
    .mb-text { flex: 0 1 auto; min-width: 0; }
    .mb-go, .mb-close { flex: none; }
    @media (max-width: 599px) {
      .mb { display: grid; grid-template-columns: 1fr auto; padding: 8px 4px 8px 12px; }
      .mb-icon { display: none; }
      .mb-go { grid-row: 2; justify-self: start; }
      .mb-close { grid-row: 1; grid-column: 2; }
    }
  `],
})
export class MovedBannerComponent {
  /** Als Signal: die Hülle bleibt beim An- und Abmelden stehen, der Satz muss trotzdem mitgehen. */
  protected readonly signedIn = toSignal(inject(AuthService).currentUser$.pipe(map(u => !!u)), { initialValue: false });
  private readonly handoff = inject(HandoffService);
  private readonly queue = inject(OfflineQueueService);
  private readonly pwa = inject(PwaInstallService);
  private readonly site = inject(SITE_LOCATION);

  private readonly preview = this.site.origin !== PUBLIC_SITE_URL && this.site.origin !== LEGACY_SITE_URL
    && new URLSearchParams(this.site.search).get('moved') === '1';
  private readonly dismissed = signal(!this.preview && this.pausedUntil() > Date.now());
  protected readonly busy = signal(false);
  protected readonly visible = computed(() =>
    (this.preview || this.site.origin === LEGACY_SITE_URL) && !this.pwa.isInstalled() && !this.dismissed());

  /** Offline Gelöstes liegt nur auf dieser Adresse — vor dem Wechsel noch abschicken (höchstens 3 s warten). */
  async go(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      if (this.queue.pendingCount() > 0) await this.queue.flushAndWait(3000);
      await this.handoff.jumpToNewAddress();
    } finally {
      this.busy.set(false);
    }
  }

  dismiss(): void {
    writeRaw(localStore(), MOVED_BANNER_KEY, String(Date.now()));
    this.dismissed.set(true);
  }

  private pausedUntil(): number {
    const at = Number(readRaw(localStore(), MOVED_BANNER_KEY));
    return at > 0 && at <= Date.now() ? at + MOVED_BANNER_PAUSE_MS : 0;
  }
}
