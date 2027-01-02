import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, linkedSignal, input, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { TranslatePipe } from '@ngx-translate/core';
import { publicOrigin } from '../../core/partner-site';
import { PresentService } from './present.service';

/** Einen anderen Bildschirm über seinen Code verbinden (Dialog „Präsentieren“ und Seite hinter dem QR-Code). */
@Component({
  selector: 'app-present-code-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, TranslatePipe],
  template: `
    <p>{{ 'present.codeHint' | translate }} <b class="address">{{ address }}</b></p>
    <form (submit)="$event.preventDefault(); connect()">
      <input class="code" [value]="value()" (input)="value.set($any($event.target).value); error.set('')" inputmode="numeric" autocomplete="off" maxlength="7"
             [attr.aria-label]="'present.code' | translate" [attr.aria-invalid]="!!error()" />
      <button mat-flat-button color="primary" type="submit" [disabled]="busy() || digits().length !== 6">{{ 'present.connect' | translate }}</button>
    </form>
    @if (error()) { <p class="error" role="alert">{{ error() | translate }}</p> }
  `,
  styles: [`
    p { margin: 0 0 12px; }
    .address { white-space: nowrap; }
    form { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; }
    .code { flex: 1 1 160px; min-width: 0; box-sizing: border-box; height: 56px; padding: 0 12px; font: inherit; font-size: 1.75rem; letter-spacing: 0.2em; text-align: center;
      font-variant-numeric: tabular-nums; color: var(--mat-sys-on-surface); background: var(--mat-sys-surface-container); border: 1px solid var(--mat-sys-outline); border-radius: 8px; }
    .error { margin: 12px 0 0; color: var(--mat-sys-error); }
  `],
})
export class PresentCodeFormComponent {
  private readonly present = inject(PresentService);
  readonly code = input('');
  readonly connected = output<void>();
  readonly value = linkedSignal(() => this.code());
  readonly busy = signal(false);
  readonly error = signal('');
  readonly address = publicOrigin().replace(/^https?:\/\//, '') + '/present';

  digits(): string { return this.value().replace(/\D/g, ''); }

  connect(): void {
    if (this.busy() || this.digits().length !== 6) return;
    this.busy.set(true);
    this.present.pair(this.digits()).subscribe({
      next: () => this.connected.emit(),
      error: (e: HttpErrorResponse) => {
        this.busy.set(false);
        this.error.set(e.status === 404 ? 'present.codeUnknown' : e.status === 429 ? 'present.codeTooMany' : 'present.connectFailed');
      },
    });
  }
}
