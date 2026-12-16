import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslatePipe } from '@ngx-translate/core';
import { AuthService } from '../../core/auth.service';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';

interface RctConnectStatus { enabled: boolean; allowed: boolean; callbackUrl: string | null; }
type Problem = 'invalid' | 'unavailable' | 'impersonating' | 'notAllowed';

/**
 * „Bei Real Chess Training anmelden“ (`/connect/rct?state=…&challenge=…`): RCT schickt den Browser hierher, der Nutzer
 * bestätigt, die API stellt einen Einmal-Code aus und nennt die feste Rücksprungadresse. Nie ohne Klick: sonst könnte
 * jede fremde Seite die Anmeldung per Link auslösen. Die Adresse kommt immer vom Server, nie aus der Abfrage.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-connect-rct',
  standalone: true,
  imports: [LoadErrorComponent, MatButtonModule, MatCardModule, MatIconModule, MatProgressSpinnerModule, RouterLink, TranslatePipe],
  template: `
    <div class="connect-page">
      <h1>{{ 'connectRct.title' | translate }}</h1>
      @if (loadFailed()) {
        <app-load-error (retry)="load()" />
      } @else if (problem(); as p) {
        <mat-card class="notice"><mat-icon aria-hidden="true">error_outline</mat-icon>
          <div class="body">
            <p role="alert">{{ 'connectRct.' + p | translate: { name: username } }}</p>
            <div class="actions">
              @if (backUrl(); as url) { <a mat-stroked-button class="back" [href]="url">{{ 'connectRct.back' | translate }}</a> }
              @else { <a mat-stroked-button class="home" routerLink="/">{{ 'app.notFound.home' | translate }}</a> }
            </div>
          </div></mat-card>
      } @else if (backUrl()) {
        <mat-card class="confirm">
          <p>{{ 'connectRct.asUser' | translate: { name: username } }}</p>
          @if (failed()) { <p class="failed" role="alert">{{ 'connectRct.failed' | translate }}</p> }
          <div class="actions">
            <button mat-flat-button color="primary" type="button" class="go" [disabled]="busy()" (click)="confirm()">{{ 'connectRct.continue' | translate }}</button>
            <a mat-button class="cancel" [href]="backUrl()">{{ 'common.cancel' | translate }}</a>
          </div>
        </mat-card>
      } @else {
        <div class="center"><mat-spinner diameter="36" /></div>
      }
    </div>
  `,
  styles: [`
    .connect-page { max-width: 520px; margin: 0 auto; padding: 16px; }
    h1 { margin: 0 0 12px; text-wrap: balance; }
    mat-card { padding: 16px; }
    .notice { display: flex; flex-direction: row; align-items: flex-start; gap: 12px; }
    .notice > mat-icon { flex: none; }
    .body { flex: 1 1 auto; min-width: 0; }
    p { margin: 0; line-height: 24px; overflow-wrap: anywhere; }
    .failed { margin-top: 12px; color: var(--rh-warn); }
    .actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 16px; }
    .actions > * { min-height: 44px; }
    .center { display: flex; justify-content: center; padding: 48px; }
  `],
})
export class ConnectRctComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly query = inject(ActivatedRoute).snapshot.queryParamMap;

  readonly username = this.auth.currentUser?.username ?? '';
  readonly problem = signal<Problem | null>(null);
  /** Rücksprung ohne Anmeldung. Erst nach der Auskunft des Servers da — er kennt die Adresse. */
  readonly backUrl = signal<string | null>(null);
  readonly loadFailed = signal(false);
  readonly busy = signal(false);
  readonly failed = signal(false);

  private readonly state = this.query.get('state') ?? '';
  private readonly challenge = this.query.get('challenge') ?? '';

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loadFailed.set(false);
    this.http.get<RctConnectStatus>('/api/rct-connect').pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: s => {
        const valid = /^[A-Za-z0-9_-]{16,128}$/.test(this.state) && /^[A-Za-z0-9_-]{43}$/.test(this.challenge);
        this.problem.set(!s.enabled || !s.callbackUrl ? 'unavailable' : !valid ? 'invalid'
          : this.auth.isImpersonating ? 'impersonating' : !s.allowed ? 'notAllowed' : null);
        this.backUrl.set(s.enabled && s.callbackUrl
          ? s.callbackUrl + '#error=cancelled' + (valid ? '&state=' + this.state : '') : null);
      },
      error: () => this.loadFailed.set(true),
    });
  }

  confirm(): void {
    if (this.busy()) return;
    this.busy.set(true);
    this.failed.set(false);
    this.http.post<{ redirectUrl: string }>('/api/rct-connect/code', { state: this.state, challenge: this.challenge })
      .pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        // busy bleibt an: die Seite wird gerade verlassen, ein zweiter Klick machte den ersten Code ungültig.
        next: r => this.leave(r.redirectUrl),
        error: (e: unknown) => {
          this.busy.set(false);
          // Recht zwischen Anzeige und Klick entzogen.
          if (e instanceof HttpErrorResponse && e.status === 403) this.problem.set('notAllowed');
          else this.failed.set(true);
        },
      });
  }

  /** replace: „Zurück“ soll nicht auf eine Bestätigung führen, deren Vorgang schon erledigt ist. */
  protected leave(url: string): void { location.replace(url); }
}
