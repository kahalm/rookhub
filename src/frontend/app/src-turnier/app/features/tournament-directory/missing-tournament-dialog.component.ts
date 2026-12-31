import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { SnackbarService } from '@rh/core/snackbar.service';
import { HelpHintComponent } from '@rh/shared/help-hint/help-hint.component';
import { TournamentDirectoryService } from './tournament-directory.service';

/**
 * „Mein Turnier fehlt hier."
 *
 * <p>Das Verzeichnis speist sich aus der chess-results-Turniersuche. Wer dort nicht ausschreibt,
 * kommt hier nicht vor — und genau diese Turniere sind die Luecke, die von innen niemand sehen
 * kann. Der LINK ist deshalb das Pflichtfeld und nicht der Turniername: eine Verbands- oder
 * Vereinsseite laesst sich zusaetzlich auswerten, eine Aufzaehlung einzelner Termine nicht.</p>
 */
@Component({
  selector: 'app-missing-tournament-dialog',
  standalone: true,
  imports: [
    FormsModule, MatButtonModule, MatDialogModule, MatFormFieldModule, MatIconModule,
    MatInputModule, TranslatePipe, HelpHintComponent,
  ],
  template: `
    <!-- UI-Sweep 2026-11-10 (d10-t-melden-dialog-einleitung-absatz): ein Satz Einleitung, die Erklaerung hinter dem ?. -->
    <h2 mat-dialog-title>{{ 'tournamentDirectory.missing.title' | translate }}<span class="rh-nowrap">&nbsp;<app-help-hint [text]="'tournamentDirectory.missing.leadMore' | translate" /></span></h2>

    <!-- d8-t-dialog-scroll-hint-fehlt: scrollt am Laptop/Handy/Boox — Weiterscroll-Schatten (DESIGN 5.6) -->
    <mat-dialog-content class="rh-scroll-hint">
      <p class="lead">{{ 'tournamentDirectory.missing.lead' | translate }}</p>

      <!-- Der Hinweis bricht am Handy um: dynamische Hinweiszeile, sonst liegt Zeile 2 auf dem Notizfeld (DESIGN 5.8, d7). -->
      <mat-form-field appearance="outline" class="full link-field" subscriptSizing="dynamic">
        <mat-icon matPrefix>link</mat-icon>
        <mat-label>{{ 'tournamentDirectory.missing.link' | translate }}</mat-label>
        <input matInput type="url" [(ngModel)]="link" inputmode="url"
               placeholder="https://" (ngModelChange)="error.set(null)" />
        <mat-hint>{{ 'tournamentDirectory.missing.linkHint' | translate }}</mat-hint>
      </mat-form-field>

      <!-- Kurzes Label (Material kürzt Labels einzeilig mit „…“), die Frage als Platzhalter — der bricht um (d7). -->
      <mat-form-field appearance="outline" class="full message-field">
        <mat-label>{{ 'tournamentDirectory.missing.message' | translate }}</mat-label>
        <textarea matInput rows="4" [(ngModel)]="message"
                  [placeholder]="'tournamentDirectory.missing.messagePlaceholder' | translate"></textarea>
        <!-- UI-Sweep 2026-11-10 (d10-t-freiwillig-im-label): „Optional“ als Hinweis unter dem Feld, nicht im Label (DESIGN 5.6). -->
        <mat-hint>{{ 'common.optional' | translate }}</mat-hint>
      </mat-form-field>

      @if (error(); as key) {
        <p class="error">{{ key | translate }}</p>
      }
    </mat-dialog-content>

    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>{{ 'common.cancel' | translate }}</button>
      <button mat-flat-button (click)="send()" [disabled]="sending()">
        {{ 'common.send' | translate }}
      </button>
    </mat-dialog-actions>
  `,
  styles: [`
    .lead { margin: 0 0 0.25rem; font-size: 0.9rem; }
    .full { width: 100%; }
    .error { color: var(--mat-sys-error); font-size: 0.85rem; margin: 0; }
    mat-dialog-content { display: flex; flex-direction: column; gap: 0.75rem; }
  `],
})
export class MissingTournamentDialogComponent {
  private readonly directory = inject(TournamentDirectoryService);
  private readonly dialogRef = inject(MatDialogRef<MissingTournamentDialogComponent>);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);

  link = '';
  message = '';
  readonly sending = signal(false);
  readonly error = signal<string | null>(null);

  send(): void {
    const link = this.link.trim();
    // Vor dem Absenden pruefen, nicht nur serverseitig: ein 400 als Snackbar laesst den Nutzer
    // raten, WELCHES Feld gemeint war, und der Dialog waere dann schon zu.
    if (!/^https?:\/\/\S+\./i.test(link)) {
      this.error.set('tournamentDirectory.missing.linkRequired');
      return;
    }

    this.sending.set(true);
    this.directory.suggestSource(link, this.message.trim() || null).subscribe({
      next: () => {
        this.snackbar.success(this.translate.instant('tournamentDirectory.missing.thanks'));
        this.dialogRef.close(true);
      },
      error: () => {
        this.sending.set(false);
        this.error.set('tournamentDirectory.missing.sendError');
      },
    });
  }
}
