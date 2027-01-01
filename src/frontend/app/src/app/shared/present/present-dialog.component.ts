import { ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { AuthService } from '../../core/auth.service';
import { SnackbarService } from '../../core/snackbar.service';
import { PresentCodeFormComponent } from './present-code-form.component';
import { PresentService } from './present.service';

/** „Präsentieren“: zweites Fenster an diesem Rechner oder ein anderer Bildschirm, z. B. der Beamer. */
@Component({
  selector: 'app-present-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatDialogModule, MatIconModule, TranslatePipe, PresentCodeFormComponent],
  template: `
    <h2 mat-dialog-title>{{ 'present.title' | translate }}</h2>
    <mat-dialog-content>
      @if (withCode()) {
        <app-present-code-form (connected)="connected()" />
      } @else {
        @if (windows) {
          <button type="button" class="choice" (click)="openWindow()">
            <mat-icon>open_in_new</mat-icon>
            <span><b>{{ 'present.window' | translate }}</b><small>{{ 'present.windowHint' | translate }}</small></span>
          </button>
          @if (blocked()) { <p class="error" role="alert">{{ 'present.blocked' | translate }}</p> }
        }
        <button type="button" class="choice" (click)="otherScreen()">
          <mat-icon>cast</mat-icon>
          <span><b>{{ 'present.screen' | translate }}</b><small>{{ (loggedIn ? 'present.screenHint' : 'present.screenLogin') | translate }}</small></span>
        </button>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end"><button mat-button mat-dialog-close>{{ 'common.cancel' | translate }}</button></mat-dialog-actions>
  `,
  styles: [`
    .choice { display: flex; gap: 16px; align-items: center; width: 100%; box-sizing: border-box; margin: 0 0 12px; padding: 16px; font: inherit; text-align: start; cursor: pointer;
      color: var(--mat-sys-on-surface); background: transparent; border: 1px solid var(--mat-sys-outline-variant); border-radius: 12px; }
    .choice:hover { background: color-mix(in srgb, currentColor 8%, transparent); }
    .choice mat-icon { flex: none; color: var(--rh-accent); }
    .choice b, .choice small { display: block; }
    .choice small { margin-top: 2px; font-size: 0.875rem; color: var(--mat-sys-on-surface-variant); }
    .error { margin: 0 0 12px; color: var(--mat-sys-error); }
  `],
})
export class PresentDialogComponent {
  private readonly present = inject(PresentService);
  private readonly ref = inject(MatDialogRef<PresentDialogComponent>);
  private readonly router = inject(Router);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);
  private readonly host: HTMLElement = inject(ElementRef).nativeElement;
  private readonly injector = inject(Injector);
  readonly loggedIn = inject(AuthService).isLoggedIn;
  /** Ein zweites Fenster gibt es nur mit Maus; am Handy bleibt der andere Bildschirm. */
  readonly windows = matchMedia('(any-hover: hover) and (any-pointer: fine)').matches && 'BroadcastChannel' in window;
  readonly withCode = signal(!this.windows && this.loggedIn);
  readonly blocked = signal(false);

  openWindow(): void { if (this.present.openWindow()) this.ref.close(); else this.blocked.set(true); }

  otherScreen(): void {
    if (this.loggedIn) {
      this.withCode.set(true);
      // Der gedrückte Knopf ist weg, der Fokus fiele sonst aus dem Dialog: der Code lässt sich gleich tippen.
      afterNextRender(() => this.host.querySelector<HTMLInputElement>('.code')?.focus(), { injector: this.injector });
      return;
    }
    this.ref.close();
    void this.router.navigate(['/login'], { queryParams: { returnUrl: this.router.url, authRequired: '1' } });
  }

  connected(): void {
    this.ref.close();
    this.snackbar.success(this.translate.instant('present.connected'));
  }
}
