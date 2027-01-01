import { Component, OnInit, OnDestroy, ChangeDetectionStrategy, ChangeDetectorRef, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatSelectModule } from '@angular/material/select';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { EMPTY, catchError, filter, switchMap } from 'rxjs';
import { SnackbarService } from '../../core/snackbar.service';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { apiErrorText } from '../../core/api-error';
import { HelpHintComponent } from '../../shared/help-hint/help-hint.component';
import { AuthService } from '../../core/auth.service';
import { copyText } from '../../shared/clipboard.util';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';

interface ApiToken {
  id: number;
  name: string;
  prefix: string;
  scope: string;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
}

interface ApiTokenCreated extends ApiToken {
  rawToken: string;
}

/** Bereich eines Tokens: `extension` (RepCheck, nur /api/extension) oder `engine` (Engine-Provider auf dem
 *  eigenen Rechner, nur /api/external-engine — der eigene Engine-Broker). Der Server zäunt jeden Token auf
 *  seine Fläche ein; ein Token für die falsche Aufgabe bekommt dort 403. */
export type ApiTokenScope = 'extension' | 'engine' | 'diagrams';

/** i18n-Kurzname je Bereich (geschlossene Auswahl im Dialog). `diagrams` (0.870.0): externe Diagramm-Worker
 *  (Buchdiagramme auf dem Laptop erkennen, nur /api/diagram-worker) — nur mit `ebooks.manage` wählbar. */
const SCOPE_SHORT: Record<ApiTokenScope, string> = {
  extension: 'profile.tokens.dialog.scopeExtensionShort',
  engine: 'profile.tokens.dialog.scopeEngineShort',
  diagrams: 'profile.tokens.dialog.scopeDiagramsShort',
};

@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-create-token-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, MatDialogModule, MatFormFieldModule, MatInputModule, MatButtonModule, MatSelectModule, TranslatePipe],
  template: `
    <h2 mat-dialog-title>{{ 'profile.tokens.dialog.title' | translate }}</h2>
    <mat-dialog-content>
      <form class="dialog-form">
        <mat-form-field appearance="outline">
          <mat-label>{{ 'profile.tokens.dialog.name' | translate }}</mat-label>
          <input matInput [(ngModel)]="name" name="name" required maxlength="100">
          <mat-hint>{{ 'profile.tokens.dialog.nameHint' | translate }}</mat-hint>
        </mat-form-field>
        <!-- subscriptSizing="dynamic": der Hinweis darunter ist dreizeilig, die Vorgabe reserviert
             EINE Zeile — das Feld "Ablauf" wurde sonst darueber gezeichnet. -->
        <mat-form-field appearance="outline" subscriptSizing="dynamic">
          <mat-label>{{ 'profile.tokens.dialog.scope' | translate }}</mat-label>
          <mat-select [(ngModel)]="scope" name="scope">
            <!-- d7-rk-token-bereich-abgeschnitten: geschlossen nur der Kurzname — der volle Text mit der Seitenliste
                 passte im schmalen Dialog (Boox, Handy) nicht und endete in „…“; die Liste zeigt ihn weiter ganz. -->
            <mat-select-trigger>{{ scopeShort[scope] | translate }}</mat-select-trigger>
            <mat-option value="extension">{{ 'profile.tokens.dialog.scopeExtension' | translate }}</mat-option>
            <mat-option value="engine">{{ 'profile.tokens.dialog.scopeEngine' | translate }}</mat-option>
            @if (canDiagrams) {
              <mat-option value="diagrams">{{ 'profile.tokens.dialog.scopeDiagrams' | translate }}</mat-option>
            }
          </mat-select>
          <mat-hint>{{ 'profile.tokens.dialog.scopeHint' | translate }}</mat-hint>
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>{{ 'profile.tokens.dialog.expires' | translate }}</mat-label>
          <!-- Kein „Nie" mehr (P-14, 25.10.2026): der Server befristet jeden Token auf höchstens 365 Tage
               (Auth:PatMaxDays); Vorgabe ist deshalb die Höchstdauer. -->
          <mat-select [(ngModel)]="expiresIn" name="expiresIn">
            <mat-option [value]="30">30 {{ 'common.days' | translate }}</mat-option>
            <mat-option [value]="90">90 {{ 'common.days' | translate }}</mat-option>
            <mat-option [value]="365">365 {{ 'common.days' | translate }}</mat-option>
          </mat-select>
        </mat-form-field>
      </form>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <!-- d7-rk-gesperrter-knopf-ohne-grund: gesperrtes „Erstellen“ sagt, was fehlt (DESIGN 5.4). -->
      @if (!name.trim()) { <span class="why" role="status">{{ 'profile.tokens.dialog.needName' | translate }}</span> }
      <button mat-button (click)="dialogRef.close()">{{ 'common.cancel' | translate }}</button>
      <button mat-flat-button color="primary" [disabled]="!name.trim()" (click)="submit()">
        {{ 'profile.tokens.dialog.create' | translate }}
      </button>
    </mat-dialog-actions>
  `,
  styles: [`.dialog-form { display: flex; flex-direction: column; gap: 0.5rem; min-width: min(320px, 78vw); } mat-form-field { width: 100%; }
    /* Knopfleiste mit Grund (.why): global in styles.scss (DESIGN 5.6, d8-rk-dialog-aktionen-umbruch). */`]
})
export class CreateTokenDialogComponent {
  name = '';
  /** Tage bis zum Ablauf — Vorgabe die Höchstdauer, die der Server zulässt (P-14). */
  expiresIn = 365;
  scope: ApiTokenScope = 'extension';
  readonly scopeShort = SCOPE_SHORT;
  /** Diagramm-Worker-Token holen ganze Bücher — der Server lässt sie nur mit `ebooks.manage` anlegen. */
  readonly canDiagrams = inject(AuthService).has('ebooks.manage');
  constructor(public dialogRef: MatDialogRef<CreateTokenDialogComponent>) {}

  submit(): void {
    this.dialogRef.close({ name: this.name, expiresInDays: this.expiresIn, scope: this.scope });
  }
}

@Component({
  selector: 'app-show-token-dialog',
  standalone: true,
  imports: [CommonModule, MatDialogModule, MatButtonModule, MatIconModule, TranslatePipe],
  template: `
    <h2 mat-dialog-title>{{ 'profile.tokens.show.title' | translate }}</h2>
    <mat-dialog-content>
      <p class="warning">⚠️ {{ 'profile.tokens.show.warning' | translate }}</p>
      <div class="token-box">
        <code>{{ token }}</code>
        <button mat-icon-button (click)="copy()" [attr.title]="'common.copy' | translate">
          <mat-icon>content_copy</mat-icon>
        </button>
      </div>
      @if (copied) {
        <span class="copied">{{ 'profile.tokens.show.copied' | translate }}</span>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-flat-button color="primary" (click)="dialogRef.close()">{{ 'common.close' | translate }}</button>
    </mat-dialog-actions>
  `,
  styles: [`
    .warning { color: var(--rh-error); font-weight: 500; }
    .token-box { display: flex; align-items: center; gap: 8px; background: var(--mat-sys-surface-container, #f5f5f5); padding: 8px 12px; border-radius: 4px; }
    .token-box code { flex: 1; word-break: break-all; font-family: monospace; font-size: 0.9rem; }
    .copied { color: var(--rh-success); font-size: 0.85rem; }
  `]
})
export class ShowTokenDialogComponent implements OnDestroy {
  token: string;
  copied = false;
  private copyResetTimer?: ReturnType<typeof setTimeout>;
  /** Ohne changeDetection = OnPush (Angular 22): Clipboard-Promise und Timer markieren nichts — der Hinweis
   *  „Kopiert“ erschien sonst nie (bzw. erst beim nächsten Klick und verschwand dann nicht mehr). */
  private readonly cdr = inject(ChangeDetectorRef);
  constructor(public dialogRef: MatDialogRef<ShowTokenDialogComponent>) {
    // Token via dialog data — Workaround mit injection via static (in OpenDialog gesetzt)
    this.token = ShowTokenDialogComponent.pendingToken;
    ShowTokenDialogComponent.pendingToken = '';
  }
  static pendingToken = '';

  copy(): void {
    // Ohne Zwischenablage (unsicherer Kontext, verweigert) bleibt das Token manuell kopierbar.
    void copyText(this.token).then(ok => {
      if (!ok) return;
      this.copied = true;
      this.cdr.markForCheck();
      clearTimeout(this.copyResetTimer);
      this.copyResetTimer = setTimeout(() => { this.copied = false; this.cdr.markForCheck(); }, 2000);
    });
  }

  ngOnDestroy(): void {
    clearTimeout(this.copyResetTimer);
  }
}

@Component({
  selector: 'app-api-tokens',
  standalone: true,
  imports: [CommonModule, MatButtonModule, MatIconModule, MatDialogModule, TranslatePipe, HelpHintComponent, IconLabelDirective],
  // Gleiches Muster wie die übrigen Abschnitte der Profilseite (Discord, Engine, Design): kleine farbige
  // Überschrift, grauer Erklärsatz, keine eigene Karte, Knopf bündig mit dem Text.
  template: `
    <div class="tokens-section">
      <!-- UI-Sweep b1 (b1-rk-profil-tokens-engine-textwand): ein Satz sichtbar, die Bereiche hinter dem (?). -->
      <h4>{{ 'profile.tokens.title' | translate }} <app-help-hint [text]="'profile.tokens.subtitleHelp' | translate" /></h4>
      <p class="tokens-hint">{{ 'profile.tokens.subtitle' | translate }}</p>
        @if (loading()) {
          <p>{{ 'common.loading' | translate }}</p>
        } @else if (tokens().length === 0) {
          <!-- UI-Sweep z1 (z1-rk-profile-tokens): leise linksbündige Zeile wie in den übrigen Abschnitten statt der
               zentrierten globalen .empty-state mit großem Polster. -->
          <p class="tokens-empty">{{ 'profile.tokens.empty' | translate }}</p>
        } @else {
          <!-- d14-rk-profil-token-tabelle-widerrufen-unsichtbar: Liste statt Tabelle — die Karte ist nie breit genug für
               sieben Spalten, der Papierkorb lag immer außerhalb. -->
          <ul class="tokens-list">
            @for (t of tokens(); track t.id) {
              <li class="row">
                <div class="what">
                  <span class="name">{{ t.name }}</span>
                  <span class="meta rh-dots">
                    <span>{{ scopeLabel(t.scope) | translate }}</span>
                    <span><code>{{ t.prefix }}…</code></span>
                  </span>
                  <span class="meta rh-dots">
                    <span class="when">{{ 'profile.tokens.col.created' | translate }} {{ t.createdAt | date:'short' }}</span>
                    <span class="when">{{ 'profile.tokens.col.lastUsed' | translate }} {{ t.lastUsedAt ? (t.lastUsedAt | date:'short') : ('profile.tokens.never' | translate) }}</span>
                    <span class="when">{{ 'profile.tokens.col.expires' | translate }} {{ t.expiresAt ? (t.expiresAt | date:'short') : ('profile.tokens.never' | translate) }}</span>
                  </span>
                </div>
                <button mat-icon-button color="warn" class="revoke" (click)="revoke(t)" [appIconLabel]="'profile.tokens.revoke' | translate">
                  <mat-icon>delete</mat-icon>
                </button>
              </li>
            }
          </ul>
        }
      <button mat-stroked-button class="tokens-create" (click)="openCreateDialog()">
        <mat-icon>add</mat-icon> {{ 'profile.tokens.create' | translate }}
      </button>
    </div>
  `,
  styles: [`
    .tokens-section h4 { margin: 0 0 0.25rem; color: var(--rh-accent); }
    .tokens-empty { color: color-mix(in srgb, var(--rh-ink) 60%, transparent); font-size: .85rem; margin: 0 0 .5rem; text-align: left; }
    .tokens-hint { color: color-mix(in srgb, var(--rh-ink) 70%, transparent); font-size: 0.85rem; margin: 0 0 0.5rem; }
    .tokens-create { margin-top: 0.25rem; }
    .tokens-list { list-style: none; margin: 0 0 0.5rem; padding: 0; }
    .row { display: flex; align-items: flex-start; gap: 8px; padding: 8px 0; border-bottom: 1px solid color-mix(in srgb, currentColor 10%, transparent); }
    .what { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
    .name { overflow-wrap: anywhere; }
    .meta { font-size: 0.85rem; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    .meta code, .when { white-space: nowrap; }
    .meta code { font-family: monospace; }
    .revoke { flex: none; margin-right: 4px; }   /* die 48-px-Tippfläche ragt 4 px über den Knopf */
  `]
})
export class ApiTokensComponent implements OnInit {
  // UI-Sweep 2026-10-11 (r2-rk-tokens-loading): Signale statt Felder — Angular 22 zeichnet nach einer
  // fetch-Antwort sonst nicht neu, die Seite blieb dauerhaft auf „Wird geladen…“ (auch nach Anlegen/Widerrufen).
  readonly tokens = signal<ApiToken[]>([]);
  readonly loading = signal(true);

  constructor(private http: HttpClient, private dialog: MatDialog, private snackbar: SnackbarService, private translate: TranslateService, private confirm: ConfirmService) {}

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.http.get<ApiToken[]>('/api/profile/tokens').subscribe({
      next: t => { this.tokens.set(t ?? []); this.loading.set(false); },
      error: () => { this.loading.set(false); this.snackbar.info(this.translate.instant('profile.tokens.loadFailed')); }
    });
  }

  openCreateDialog(): void {
    // Statt 3-fach verschachtelter subscribes: ein flacher Strom
    // Create-Dialog → POST → Show-Dialog → Liste neu laden.
    this.dialog.open(CreateTokenDialogComponent, { width: '420px', maxWidth: '94vw' })
      .afterClosed().pipe(
        filter(result => !!result),
        switchMap(result => this.http.post<ApiTokenCreated>('/api/profile/tokens', result).pipe(
          catchError(err => {
            this.snackbar.info(apiErrorText(err, this.translate, 'profile.tokens.createFailed'));
            return EMPTY;   // Fehler → Kette beenden, kein Show-Dialog
          })
        )),
        switchMap(t => {
          ShowTokenDialogComponent.pendingToken = t.rawToken;
          return this.dialog.open(ShowTokenDialogComponent, { width: '520px', maxWidth: '94vw', disableClose: true })
            .afterClosed();
        }),
      ).subscribe(() => this.load());
  }

  /** i18n-Schlüssel des Bereichs; ein unbekannter (älterer/neuerer Server) steht roh da. */
  scopeLabel(scope: string): string {
    return Object.hasOwn(SCOPE_SHORT, scope) ? `profile.tokens.scope.${scope}` : scope;
  }

  revoke(t: ApiToken): void {
    // Beim Engine-Token nennt die Rückfrage die Folge: die damit angemeldeten Engines bekommen bis zur Neuanmeldung keine Arbeit mehr.
    const text = t.scope === 'engine' ? 'profile.tokens.revokeConfirmEngine' : 'profile.tokens.revokeConfirm';
    this.confirm.ask(text, { name: t.name }, { confirm: this.translate.instant('profile.tokens.revoke') }).subscribe(ok => {
      if (!ok) return;
      this.http.delete(`/api/profile/tokens/${t.id}`).subscribe({
        next: () => this.load(),
        error: () => this.snackbar.info(this.translate.instant('profile.tokens.revokeFailed'))
      });
    });
  }
}
