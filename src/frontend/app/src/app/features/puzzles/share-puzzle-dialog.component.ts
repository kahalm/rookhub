import { Component, Inject, Injector, OnInit, Optional, ChangeDetectionStrategy, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatDialogModule, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { SnackbarService } from '../../core/snackbar.service';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { QrCodeComponent } from '../../shared/qr-code/qr-code.component';
import { ChallengeFriendsComponent } from './challenge-friends.component';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { PuzzleChallengeSource } from '../../core/challenge.service';
import { copyText } from '../../shared/clipboard.util';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';
import { LoadingSpinnerComponent } from '../../shared/loading-spinner/loading-spinner.component';
import { PuzzleService } from './puzzle.service';

@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-share-puzzle-dialog',
  standalone: true,
  imports: [CommonModule, MatButtonModule, MatIconModule, MatDialogModule, TranslatePipe, QrCodeComponent, ChallengeFriendsComponent, IconLabelDirective, LoadErrorComponent,
    LoadingSpinnerComponent],
  template: `
    <!-- d7-rk-dialog-titel-uneinheitlich: Standard-Dialograster (Titel/Inhalt/Knopfzeile) wie alle anderen Dialoge. -->
    <h2 mat-dialog-title>{{ 'puzzles.share.title' | translate }}</h2>
    <mat-dialog-content>
      <div class="which-label" *ngIf="data.previousUrl">
        {{ (showingPrevious ? 'puzzles.share.previous' : 'puzzles.share.current') | translate }}
      </div>
      @if (activeUrl; as url) {
      <div class="qr-container">
        <app-qr-code [data]="url" [width]="220" />
      </div>
      <div class="link-row">
        <!-- d8-rk-share-url-feld-abgeschnitten: der Dialog fokussiert „Kopieren“ statt des Felds — ein fokussiertes Feld
             scrollte ans Textende, „https://ro…“ war weg. Ein Klick ins Feld markiert die ganze Adresse. -->
        <input class="link-input" [value]="url" readonly #linkInput (focus)="linkInput.select()" />
        <button mat-icon-button cdkFocusInitial (click)="copyLink()" [appIconLabel]="'common.copy' | translate">
          <mat-icon>content_copy</mat-icon>
        </button>
      </div>
      } @else if (linkError()) {
        <app-load-error [error]="linkError()" (retry)="fetchLink()" />
      } @else {
        <app-loading-spinner />
      }
      @if (data.canChallenge && activePuzzleId) {
        <div class="challenge-row">
          <app-challenge-friends [puzzleId]="activePuzzleId" [source]="data.source ?? 'standard'" />
        </div>
      }
    </mat-dialog-content>
    <mat-dialog-actions>
      <button mat-stroked-button *ngIf="data.previousUrl" (click)="toggle()">
        {{ (showingPrevious ? 'puzzles.share.current' : 'puzzles.share.previous') | translate }}
      </button>
      <span class="spacer"></span>
      <button mat-button mat-dialog-close>{{ 'common.close' | translate }}</button>
    </mat-dialog-actions>
  `,
  styles: [`
    .which-label { text-align: center; margin-bottom: 0.5rem; font-size: 0.9rem; opacity: 0.7; }
    .qr-container { display: flex; justify-content: center; margin-bottom: 1rem; }
    .link-row { display: flex; align-items: center; gap: 0.5rem; }
    .challenge-row { display: flex; justify-content: center; margin-top: 0.85rem; }
    .link-input {
      flex: 1; min-width: 0; padding: 0.5rem; border: 1px solid color-mix(in srgb, currentColor 20%, transparent); border-radius: 4px;
      font-size: 0.85rem; background: var(--mat-sys-surface-container); color: inherit; text-overflow: ellipsis;
    }
    .spacer { flex: 1; }
  `]
})
export class SharePuzzleDialogComponent implements OnInit {
  showingPrevious = false;
  /** Aufgaben aus eigenen Partien: Token je Aufgabe, vom Server geholt, sobald ihr Link gezeigt wird. */
  private readonly tokens = signal<Record<number, string>>({});
  readonly linkError = signal<unknown>(null);

  constructor(
    @Inject(MAT_DIALOG_DATA) public data: {
      url: string;
      previousUrl?: string;
      /** Puzzle-IDs + Quelle für „An Freund schicken" direkt aus dem Dialog (optional). */
      puzzleId?: number;
      previousPuzzleId?: number;
      source?: PuzzleChallengeSource;
      /** Der Link braucht einen Token, den erst der Server ausstellt (`BookPuzzleDto.needsShareLink`). */
      needsShareLink?: boolean;
      previousNeedsShareLink?: boolean;
      /** Nur eingeloggt anzeigen (Senden braucht Auth). */
      canChallenge?: boolean;
    },
    private snackbar: SnackbarService,
    private translate: TranslateService,
    @Optional() private injector?: Injector,
  ) {}

  ngOnInit(): void { this.fetchLink(); }

  private get previousActive(): boolean { return this.showingPrevious && !!this.data.previousUrl; }

  /** Adresse der gezeigten Aufgabe; `null` = der Link wird noch geholt (oder das Holen scheiterte). */
  get activeUrl(): string | null {
    const url = this.previousActive ? this.data.previousUrl! : this.data.url;
    if (!this.needsToken) return url;
    const id = this.activePuzzleId!;
    const token = this.tokens()[id];
    return token ? url.replace(`/puzzles/book/${id}`, `/puzzles/book/${id}-${token}`) : null;
  }

  private get needsToken(): boolean {
    return !!(this.previousActive ? this.data.previousNeedsShareLink : this.data.needsShareLink) && this.activePuzzleId != null;
  }

  /** Token der gezeigten Aufgabe holen, falls sie einen braucht. */
  fetchLink(): void {
    this.linkError.set(null);
    const id = this.activePuzzleId;
    if (!this.needsToken || id == null || this.tokens()[id]) return;
    this.injector?.get(PuzzleService).createBookShareToken(id).subscribe({
      next: token => this.tokens.update(t => ({ ...t, [id]: token })),
      error: (e: unknown) => { if (id === this.activePuzzleId) this.linkError.set(e); },
    });
  }

  /** Puzzle-ID passend zur aktuell angezeigten Seite (aktuell vs. vorher). */
  get activePuzzleId(): number | undefined {
    return this.showingPrevious && this.data.previousPuzzleId ? this.data.previousPuzzleId : this.data.puzzleId;
  }

  toggle(): void {
    this.showingPrevious = !this.showingPrevious;
    this.fetchLink();
  }

  /** Synchron im Klick, reiner Text, kein execCommand-Ersatz (`shared/clipboard.util.ts`). Scheitert es, steht der
   *  Link markierbar im Feld. */
  copyLink(): void {
    const url = this.activeUrl;
    if (url) void copyText(url).then(ok => this.snackbar.copy(
      this.translate.instant(ok ? 'puzzles.share.copied' : 'puzzles.share.copyFailed')));
  }
}
