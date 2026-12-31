import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { TranslatePipe } from '@ngx-translate/core';
import { GamesService, PgnImportResult } from './games.service';

/** Größer nimmt der Server nicht (`SavedGameService.MaxImportChars`) — vorher abfangen spart den Upload. */
export const MAX_PGN_CHARS = 5_000_000;

/** Zweiter Versuch nach einer Korrektur: was beim ersten schon ankam, zählt weiter als neu und nicht als „schon vorhanden“. */
export function mergeImports(before: PgnImportResult | undefined, now: PgnImportResult): PgnImportResult {
  if (!before) return now;
  return {
    ...now,
    imported: before.imported + now.imported,
    duplicates: Math.max(0, now.duplicates - before.imported),
    ids: [...new Set([...before.ids, ...now.ids])],
  };
}

/**
 * „PGN hochladen" auf `/games` (0.553.0): eine Datei wählen ODER das PGN einfügen — die Datei landet im Textfeld,
 * man sieht also, was hochgeht. Auch mehrere Partien auf einmal. Ging alles durch, schließt der Dialog mit dem
 * Ergebnis; scheiterten einzelne Partien, bleibt er offen und nennt sie (Nummer, Spieler, Grund).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-pgn-import-dialog',
  standalone: true,
  imports: [FormsModule, MatButtonModule, MatDialogModule, MatFormFieldModule, MatIconModule, MatInputModule,
    MatProgressBarModule, TranslatePipe],
  template: `
    <h2 mat-dialog-title>{{ 'games.pgnUpload.title' | translate }}</h2>
    <div mat-dialog-content class="content">
      <p class="hint">{{ 'games.pgnUpload.hint' | translate }}</p>
      <input #file type="file" accept=".pgn,.txt,application/x-chess-pgn,text/plain" hidden (change)="onFile($event)" />
      <button mat-stroked-button (click)="file.click()" [disabled]="busy()">
        <mat-icon>upload_file</mat-icon> {{ 'games.pgnUpload.file' | translate }}
      </button>
      @if (fileName()) { <span class="file-name">{{ fileName() }}</span> }
      <mat-form-field appearance="outline" class="text">
        <mat-label>{{ 'games.pgnUpload.paste' | translate }}</mat-label>
        <textarea matInput rows="10" [ngModel]="text()" (ngModelChange)="edited($event)"
                  [disabled]="busy()" spellcheck="false"></textarea>
      </mat-form-field>
      @if (busy()) { <mat-progress-bar mode="indeterminate" /> }
      @if (error(); as e) { <p class="error">{{ 'games.pgnUpload.error.' + e | translate }}</p> }
      @if (result(); as r) {
        <p class="summary">{{ 'games.pgnUpload.summary' | translate: { imported: r.imported, duplicates: r.duplicates, failed: r.failed.length } }}</p>
        @if (r.truncated) { <p class="error">{{ 'games.pgnUpload.truncated' | translate }}</p> }
        @if (r.analysesNotSaved; as count) { <p class="error">{{ 'games.pgnUpload.analysesNotSaved' | translate: { count } }}</p> }
        @if (r.failed.length) {
          <strong>{{ 'games.pgnUpload.failedTitle' | translate }}</strong>
          <ul class="failed">
            @for (f of r.failed; track f.index) {
              <li>#{{ f.index }} {{ f.white || '?' }} – {{ f.black || '?' }}: {{ 'games.pgnUpload.reason.' + f.reason | translate }}</li>
            }
          </ul>
        }
      }
    </div>
    <div mat-dialog-actions align="end">
      @if (result()) {
        <button mat-flat-button (click)="ref.close(outcome())">{{ 'common.close' | translate }}</button>
      } @else {
        <!-- d8-rk-pgn-dialog-hochladen-ohne-grund: gesperrtes „Hochladen“ sagt, was fehlt (DESIGN 5.6); derselbe Satz
             wie die Fehlermeldung bei leerem Text. -->
        @if (!busy() && !text().trim() && !error()) { <span class="why" role="status">{{ 'games.pgnUpload.error.empty' | translate }}</span> }
        <button mat-button (click)="ref.close(outcome())">{{ 'common.cancel' | translate }}</button>
        <button mat-flat-button (click)="upload()" [disabled]="busy() || !text().trim()">
          <mat-icon>cloud_upload</mat-icon> {{ 'games.pgnUpload.import' | translate }}
        </button>
      }
    </div>
  `,
  styles: [`
    .content { display: flex; flex-direction: column; gap: 8px; }
    /* Im Dialog ist currentColor schon on-surface-variant — 65 % davon war doppelt abgeblasst (d8-rk-dialog-hinweis-kontrast). */
    .hint { margin: 0; font-size: 0.9rem; color: var(--mat-sys-on-surface-variant); }
    .file-name { font-size: 0.85rem; }
    .text { width: 100%; }
    .text textarea { font-family: ui-monospace, monospace; font-size: 0.85rem; }
    .error { color: var(--mat-sys-error, #c62828); margin: 0; }
    .summary { margin: 0; font-weight: 500; }
    .failed { margin: 0; padding-left: 20px; font-size: 0.9rem; }
  `],
})
export class PgnImportDialogComponent {
  readonly ref = inject<MatDialogRef<PgnImportDialogComponent, PgnImportResult | undefined>>(MatDialogRef);
  private games = inject(GamesService);

  readonly text = signal('');
  readonly fileName = signal<string | null>(null);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  /** Ergebnis des letzten Versuchs, solange der Text dazu unverändert dasteht. */
  readonly result = signal<PgnImportResult | null>(null);
  /** Alles, was dieser Dialog schon übernommen hat (mehrere Versuche zusammengezählt); auch nach Escape lesbar. */
  readonly outcome = signal<PgnImportResult | undefined>(undefined);

  async onFile(e: Event): Promise<void> {
    const input = e.target as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';                       // dieselbe Datei noch einmal wählbar
    if (!f) return;
    if (f.size > MAX_PGN_CHARS * 4) { this.error.set('tooLarge'); return; }
    this.fileName.set(f.name);
    this.edited(await f.text());
  }

  /** Neuer Text = neuer Versuch: das alte Ergebnis verschwindet, „Hochladen“ ist wieder da (vorher blieb nur „Schließen“). */
  edited(text: string): void {
    this.text.set(text);
    this.error.set(null);
    this.result.set(null);
  }

  upload(): void {
    const pgn = this.text().trim();
    if (!pgn) { this.error.set('empty'); return; }
    if (pgn.length > MAX_PGN_CHARS) { this.error.set('tooLarge'); return; }
    this.busy.set(true);
    this.error.set(null);
    this.games.importPgn(pgn).subscribe({
      next: r => {
        this.busy.set(false);
        const all = mergeImports(this.outcome(), r);
        this.outcome.set(all);
        if (r.failed.length || r.truncated || r.analysesNotSaved) this.result.set(r);   // offen lassen: der Nutzer soll sehen, was fehlt
        else this.ref.close(all);
      },
      error: (err: HttpErrorResponse) => {
        this.busy.set(false);
        const reason = err.error?.reason;
        this.error.set(reason === 'empty' || reason === 'tooLarge' ? reason : 'failed');
      },
    });
  }
}
