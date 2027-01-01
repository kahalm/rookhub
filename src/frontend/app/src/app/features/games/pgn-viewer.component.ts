import { Component, Inject, OnInit, ChangeDetectionStrategy, computed, inject, signal, viewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { ParsedGameWithSource, parsePgnTextWithSource } from '../../shared/pgn-viewer/pgn-parser';
import { ReadingCursor } from '../../shared/reading/reading-cursor';
import { readingOf } from '../../shared/reading/reading.util';
import { ReadingViewComponent } from '../../shared/reading/reading-view.component';
import { ReadingEngineDirective } from './reading-engine.directive';
import { splitLineComment } from '../repertoire/reading-comment.util';
import { PHONE_QUERY, mediaSignal } from '../../shared/layout/wide-media';
import { PositionRepertoiresComponent } from '../repertoire/position-repertoires.component';
import { GameReviewComponent } from './game-review.component';
import { BoardBadge } from './move-badge.util';
import { GameEvalsStatus } from './game-review.util';
import { AnalyzeGameService } from './analyze-game.service';
import { GuessUploadStatus } from '../analysis/game-analysis.service';
import { formatResult } from '../../shared/format/result';
import { pgnDateText } from '../analysis/room/room-launch';

export interface PgnViewerData {
  pgn: string;
  fileName?: string;
  flipped?: boolean;
  /** `GET …/evals` einer gespeicherten Partie — dann steht unter dem Brett die Bewertungskurve. */
  evalsUrl?: string;
  /** `POST …/analyze` — dann bietet die Kopfzeile „Partie analysieren" an (eigene Partie in `/games`). */
  analyzeUrl?: string;
}

@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-pgn-viewer',
  standalone: true,
  imports: [
    CommonModule, MatDialogModule, MatButtonModule, MatIconModule,
    MatSelectModule, MatFormFieldModule, MatTooltipModule, TranslatePipe,
    PositionRepertoiresComponent, GameReviewComponent, ReadingEngineDirective, ReadingViewComponent,
  ],
  template: `
    <div class="viewer-container" [class.phone]="phone()">
      <div class="viewer-header">
        <div class="header-info">
          @if (games().length > 1) {
            <mat-form-field appearance="outline" class="game-select">
              <mat-label>{{ 'pgnViewer.gameLabel' | translate }}</mat-label>
              <mat-select [value]="gameIndex()" (selectionChange)="selectGame($event.value)"
                          [attr.aria-label]="'pgnViewer.gameLabel' | translate">
                @for (g of games(); track $index) {
                  <mat-option [value]="$index">
                    {{ g.game.headers['White'] || '?' }} – {{ g.game.headers['Black'] || '?' }}
                    @if (formatResult(g.game.headers['Result']); as r) { ({{ r }}) }
                  </mat-option>
                }
              </mat-select>
            </mat-form-field>
          }
          @if (currentGame(); as game) {
            <div class="game-info">
              <span class="players">
                <strong>{{ game.headers['White'] || '?' }}</strong>
                –
                <strong>{{ game.headers['Black'] || '?' }}</strong>
              </span>
              @if (formatResult(game.headers['Result']); as r) {
                <span class="result">{{ r }}</span>
              }
              @let date = dateText(game.headers['Date']);
              @if (game.headers['Event'] || date) {
                <span class="meta rh-dots">
                  @if (game.headers['Event']) { <span class="event">{{ game.headers['Event'] }}</span> }
                  @if (date) { <span class="date">{{ date }}</span> }
                </span>
              }
            </div>
          }
        </div>
        <!-- Dieselben Sperrregeln wie auf der geteilten Partie: läuft schon / keine Engine → gesperrt mit
             Grund im Tooltip; ist die Kurve fertig, entfällt der Knopf. -->
        @if (data.analyzeUrl && reviewStatus() !== 'done') {
          <button mat-stroked-button class="analyze" (click)="analyze()"
                  [disabled]="analyzing() || analysisRunning() || uploadStatus()?.engineAvailable === false"
                  [matTooltip]="analyzeTooltip() | translate">
            <mat-icon>{{ analyzing() ? 'hourglass_top' : 'insights' }}</mat-icon> {{ 'games.analyze' | translate }}
          </button>
        }
        <button mat-icon-button (click)="dialogRef.close()"
                [attr.aria-label]="'common.close' | translate">
          <mat-icon>close</mat-icon>
        </button>
      </div>

      <div class="viewer-body rh-scroll-hint-y" [class.with-review]="reviewStatus() !== 'none'">
        <app-reading-view appReadingEngine [cursor]="reading" [split]="splitComment" [flipped]="flipped" [extras]="extras"
                          [badge]="reading.lineId() === 0 && !reading.preview() ? moveBadge() : null" />
      </div>
      <ng-template #extras>
        @if (data.evalsUrl && currentGame(); as game) {
          <app-game-review [evalsUrl]="data.evalsUrl" [fens]="game.fens" [moves]="game.moves" [currentIndex]="reading.mainIndex()"
                           (moveClicked)="reading.goTo(0, $event)"
                           (statusChange)="reviewStatus.set($event)" (badgeChange)="moveBadge.set($event)" />
        }
        <app-position-repertoires [fen]="reading.position().fen" (navigated)="dialogRef.close()" />
      </ng-template>
    </div>
  `,
  styles: [`
    .viewer-container {
      display: flex;
      flex-direction: column;
      height: 90vh;
      max-height: 90vh;
      overflow: hidden;
    }
    .viewer-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 12px 16px;
      border-bottom: 1px solid color-mix(in srgb, currentColor 12%, transparent);
      flex-shrink: 0;
    }
    .header-info { display: flex; flex-direction: column; gap: 4px; flex: 1; min-width: 0; }
    .analyze { margin-right: 8px; white-space: nowrap; flex-shrink: 0; }
    .game-select { width: 100%; max-width: 400px; }
    .game-select ::ng-deep .mat-mdc-form-field-subscript-wrapper { display: none; }
    .game-info {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: center;
      font-size: 14px;
    }
    .result { color: var(--rh-accent); font-weight: 500; }
    .meta { min-width: 0; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }

    /* Das Brett wächst mit dem Fenster: so hoch, dass Kopfzeile, Zugleiste und Repertoire-Knopf im 90-vh-Dialog Platz haben, so breit,
       dass Kommentar und Notation daneben passen. Der Dialog hat keine feste Breite, er umschließt den Inhalt. */
    .viewer-body {
      flex: 1; min-height: 0; overflow-y: auto; box-sizing: border-box; padding: 16px;
      width: min(94vw, calc(var(--board-size) + 508px));
      --board-size: clamp(300px, min(calc(90vh - 240px), calc(100vw - 480px)), 720px);
      --reading-board: var(--board-size);
      --rh-scroll-bg: var(--mat-dialog-container-color, var(--mat-sys-surface));   /* Weiterscroll-Schatten der Leseansicht */
    }
    /* Die Kurve unter dem Brett braucht rund 240 px; um so viel wird das Brett kleiner, wo es sonst nicht passt. */
    .viewer-body.with-review { --board-size: clamp(300px, min(calc(100vh - 560px), calc(100vw - 480px)), 720px); }
    /* Einspaltig (Tablet hochkant) braucht neben dem Brett nichts Platz: es nimmt die Fensterbreite, soweit Leiste und erste Züge
       darunter sichtbar bleiben. */
    @media (max-width: 899.98px) {
      .viewer-body { width: 94vw; --board-size: clamp(300px, min(calc(90vh - 460px), calc(94vw - 32px)), 720px); }
      .viewer-body.with-review { --board-size: clamp(300px, min(calc(90vh - 700px), calc(94vw - 32px)), 720px); }
    }
    /* Bis 768 px füllt der Dialog das Fenster randlos (DESIGN 5.6). */
    @media (max-width: 768px) {
      .viewer-container { height: 100vh; height: 100dvh; max-height: 100dvh; }
      .viewer-body { width: 100%; padding: 8px 0; }
    }

    /* Handy (DESIGN 8.1 „Leseansicht“): der Dialog ist der feste Rahmen. Unter Kopf, Zugleiste und Reitern bleiben gut 96 px Inhalt. */
    .viewer-container.phone { height: 100vh; height: 100dvh; max-height: 100dvh; }
    .phone .viewer-body { display: flex; flex-direction: column; padding: 0; overflow: hidden; --reading-phone-board: calc(100dvh - 340px); }
    .phone app-reading-view { flex: 1 1 0; }
  `]
})
export class PgnViewerComponent implements OnInit {
  protected readonly formatResult = formatResult;
  private analyzeGame = inject(AnalyzeGameService);
  private readonly translate = inject(TranslateService);

  flipped = false;
  readonly games = signal<ParsedGameWithSource[]>([]);
  readonly gameIndex = signal(0);
  readonly currentGame = computed(() => this.games()[this.gameIndex()]?.game ?? null);
  readonly reading = new ReadingCursor();
  readonly splitComment = splitLineComment;
  /** Handy im Hochformat: der Dialog wird zum festen Rahmen der Leseansicht. */
  readonly phone = mediaSignal(PHONE_QUERY);
  // Signale: sie ändern sich in HTTP-Antworten und in der Ausgabe der Kurve, und nur ein gelesenes
  // Signal markiert die Ansicht zuverlässig zum Neuzeichnen.
  /** Läuft der Aufruf „Partie analysieren"? Sperrt den Knopf gegen den Doppelklick. */
  readonly analyzing = signal(false);
  readonly uploadStatus = signal<GuessUploadStatus | null>(null);
  readonly reviewStatus = signal<GameEvalsStatus>('none');
  /** Klasse des aktuellen Zugs als Symbol am Zielfeld (vom Rückblick). */
  readonly moveBadge = signal<BoardBadge | null>(null);
  private readonly review = viewChild(GameReviewComponent);

  constructor(
    public dialogRef: MatDialogRef<PgnViewerComponent>,
    @Inject(MAT_DIALOG_DATA) readonly data: PgnViewerData,
  ) {}

  ngOnInit(): void {
    this.flipped = this.data.flipped ?? false;
    this.games.set(parsePgnTextWithSource(this.data.pgn));
    this.selectGame(0);
    if (this.data.analyzeUrl) this.analyzeGame.status().subscribe(u => this.uploadStatus.set(u));
  }

  /** PGN-Datum in der App-Sprache; ohne Jahr `null`. */
  dateText(date: string | undefined): string | null { return pgnDateText(date, this.translate.currentLang() ?? 'en'); }

  selectGame(index: number): void {
    this.gameIndex.set(index);
    const game = this.games()[index];
    this.reading.load(game ? readingOf(game.game, game.raw) : []);
  }

  analysisRunning(): boolean {
    const s = this.reviewStatus();
    return s === 'pending' || s === 'running';
  }

  analyzeTooltip(): string {
    if (this.analysisRunning()) return 'games.review.running';
    return this.uploadStatus()?.engineAvailable === false ? 'guess.upload.noEngine' : 'games.analyzeHint';
  }

  /** Die Partie rechnen lassen; der Dialog bleibt offen, die Kurve lädt neu und fragt nach. */
  analyze(): void {
    const url = this.data.analyzeUrl;
    if (!url || this.analyzing()) return;
    this.analyzing.set(true);
    this.analyzeGame.analyze(url, this.uploadStatus(), this.data.pgn).subscribe(ok => {
      this.analyzing.set(false);
      if (ok) this.review()?.reload();
    });
  }
}
