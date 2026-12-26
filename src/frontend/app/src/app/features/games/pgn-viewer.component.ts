import { AfterViewChecked, Component, ElementRef, HostListener, Inject, Injector, OnInit, afterNextRender, ChangeDetectionStrategy, inject, signal, viewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import { ChessBoardComponent } from '../../shared/pgn-viewer/chess-board.component';
import { MoveListComponent, scrollIntoContainer } from '../../shared/pgn-viewer/move-list.component';
import { SanPipe } from '../../shared/chess/san.pipe';
import { BottomTab, BottomTabsComponent } from '../../shared/bottom-tabs/bottom-tabs.component';
import { mediaSignal } from '../../shared/layout/wide-media';
import { PgnViewerService } from '../../shared/pgn-viewer/pgn-viewer.service';
import { PreferencesService } from '../../core/preferences.service';
import { PositionRepertoiresComponent } from '../repertoire/position-repertoires.component';
import { GameReviewComponent } from './game-review.component';
import { BoardBadge } from './move-badge.util';
import { GameEvalsStatus } from './game-review.util';
import { AnalyzeGameService } from './analyze-game.service';
import { GuessUploadStatus } from '../analysis/game-analysis.service';
import { isBoardHotkey } from '../../shared/keyboard.util';
import { formatResult } from '../../shared/format/result';

export type ViewerTab = 'comment' | 'moves' | 'more';

const TABS: readonly BottomTab<ViewerTab>[] = [
  { id: 'comment', icon: 'chat', label: 'pgnViewer.tabs.comment' },
  { id: 'moves', icon: 'format_list_numbered', label: 'pgnViewer.tabs.moves' },
  { id: 'more', icon: 'more_horiz', label: 'pgnViewer.tabs.more' },
];

/** Ab hier gilt die Handy-Ansicht des Fensters. */
export const PHONE_QUERY = '(max-width: 768px) and (min-height: 560px)';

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
    MatSelectModule, MatFormFieldModule, MatTooltipModule, TranslatePipe, ChessBoardComponent, MoveListComponent,
    PositionRepertoiresComponent, GameReviewComponent, SanPipe, BottomTabsComponent,
  ],
  providers: [PgnViewerService],
  template: `
    <div class="viewer-container" [class.phone]="phone()">
      <div class="viewer-header">
        <div class="header-info">
          @if (service.games.length > 1) {
            <mat-form-field appearance="outline" class="game-select">
              <mat-label>{{ 'pgnViewer.gameLabel' | translate }}</mat-label>
              <mat-select [value]="service.currentGameIndex" (selectionChange)="service.selectGame($event.value)"
                          [attr.aria-label]="'pgnViewer.gameLabel' | translate">
                @for (game of service.games; track $index) {
                  <mat-option [value]="$index">
                    {{ game.headers['White'] || '?' }} vs {{ game.headers['Black'] || '?' }}
                    @if (formatResult(game.headers['Result']); as r) { ({{ r }}) }
                  </mat-option>
                }
              </mat-select>
            </mat-form-field>
          }
          @if (service.currentGame; as game) {
            <div class="game-info">
              <span class="players">
                <strong>{{ game.headers['White'] || '?' }}</strong>
                vs
                <strong>{{ game.headers['Black'] || '?' }}</strong>
              </span>
              @if (formatResult(game.headers['Result']); as r) {
                <span class="result">{{ r }}</span>
              }
              @if (game.headers['Event']) {
                <span class="event">{{ game.headers['Event'] }}</span>
              }
              @if (game.headers['Date']) {
                <span class="date">{{ game.headers['Date'] }}</span>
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

      <div class="viewer-body" [class.with-review]="reviewStatus() !== 'none'" [attr.data-tab]="phone() ? tab() : null">
        <div class="board-section">
          <div class="board-wrap">
            <app-chess-board [fen]="service.currentFen" [lastMove]="service.lastMove" [flipped]="flipped"
                             [badge]="moveBadge()" />
            <div class="board-tap board-tap-prev" (click)="service.goBack()"></div>
            <div class="board-tap board-tap-next" (click)="service.goForward()"></div>
          </div>
          <div class="nav-buttons">
            <button mat-icon-button (click)="service.goToStart()" [disabled]="service.currentMoveIndex < 0"
                    [attr.aria-label]="'pgnViewer.nav.first' | translate"
                    [attr.title]="'pgnViewer.nav.first' | translate">
              <mat-icon>skip_previous</mat-icon>
            </button>
            <button mat-icon-button (click)="service.goBack()" [disabled]="service.currentMoveIndex < 0"
                    [attr.aria-label]="'pgnViewer.nav.previous' | translate"
                    [attr.title]="'pgnViewer.nav.previous' | translate">
              <mat-icon>navigate_before</mat-icon>
            </button>
            <button mat-icon-button (click)="service.goForward()"
                    [disabled]="!service.currentGame || service.currentMoveIndex >= service.currentGame.moves.length - 1"
                    [attr.aria-label]="'pgnViewer.nav.next' | translate"
                    [attr.title]="'pgnViewer.nav.next' | translate">
              <mat-icon>navigate_next</mat-icon>
            </button>
            <button mat-icon-button (click)="service.goToEnd()"
                    [disabled]="!service.currentGame || service.currentMoveIndex >= service.currentGame.moves.length - 1"
                    [attr.aria-label]="'pgnViewer.nav.last' | translate"
                    [attr.title]="'pgnViewer.nav.last' | translate">
              <mat-icon>skip_next</mat-icon>
            </button>
          </div>
          <div class="extras">
            @if (data.evalsUrl && service.currentGame; as game) {
              <app-game-review class="review-slot" [evalsUrl]="data.evalsUrl" [fens]="game.fens" [moves]="game.moves"
                               [currentIndex]="service.currentMoveIndex"
                               (moveClicked)="service.goToMove($event)"
                               (statusChange)="reviewStatus.set($event)" (badgeChange)="moveBadge.set($event)" />
            }
            <app-position-repertoires class="pr-slot" [fen]="service.currentFen" (navigated)="dialogRef.close()" />
          </div>
        </div>
        <!-- Handy: der Kommentar zum Zug, der gerade auf dem Brett steht. Die Zugliste zeigt ihn weiter an seiner Stelle. -->
        @if (phone() && service.currentGame; as game) {
          <div class="comment-pane" aria-live="polite">
            @if (service.currentMoveIndex >= 0) {
              <div class="comment-move">{{ moveNumber(game.moves[service.currentMoveIndex], service.currentMoveIndex) }} {{ game.moves[service.currentMoveIndex].san | san }}</div>
            }
            @if (game.comments[service.currentMoveIndex]; as text) {
              <p class="comment-text">{{ text }}</p>
            } @else {
              <p class="comment-none">{{ (service.currentMoveIndex < 0 ? 'pgnViewer.commentStart' : 'pgnViewer.commentNone') | translate }}</p>
            }
          </div>
        }
        <div class="moves-section">
          @if (service.currentGame; as game) {
            <app-move-list
              [moves]="game.moves"
              [currentMoveIndex]="service.currentMoveIndex"
              [comments]="game.comments"
              (moveClicked)="service.goToMove($event)" />
          }
        </div>
      </div>
      @if (phone()) {
        <app-bottom-tabs class="bar" label="pgnViewer.tabsLabel" [tabs]="tabs" [selected]="tab()" (selectedChange)="selectTab($event)" />
      }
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
    .event, .date { color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }

    .viewer-body {
      display: flex;
      flex: 1;
      overflow: hidden;
      padding: 16px;
      gap: 16px;
      /* Das Brett wächst mit dem Fenster (gemeldet 2026-09-23: im Dialog blieb es am PC bei 400 px, zwei Drittel
         des Bildschirms leer) — so hoch, dass Kopfzeile, Steuerleiste und Repertoire-Knopf im 90-vh-Dialog Platz
         haben, so breit, dass die Zugliste daneben passt, nie über 720 px und nie unter 360 px. Der Dialog selbst
         hat keine feste Breite mehr (games-list öffnet ihn mit maxWidth 96vw), er umschließt den Inhalt. */
      --board-size: clamp(360px, min(calc(100vh - 280px), calc(100vw - 480px)), 720px);
    }
    /* Feste Breite, sonst kollabiert die Spalte in der Flex-Zeile auf Nav-Breite. */
    .board-section {
      width: var(--board-size);
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 8px;
      flex-shrink: 0;
    }
    .board-wrap { position: relative; width: var(--board-size); }
    .board-wrap app-chess-board { display: block; width: var(--board-size); }
    /* Nur über dem Brett selbst (quadratisch, unten in der Hülle: 40 % breit, 2,5-mal so hoch). Mit top: 0 lagen die Zonen
       auch über der Knopfzeile, ein Tipp auf „Brett drehen“ oder „FEN kopieren“ blätterte dann nur weiter. */
    .board-tap {
      display: none;
      position: absolute;
      bottom: 0;
      width: 40%; aspect-ratio: 2 / 5;
      z-index: 10;
      cursor: pointer;
    }
    .board-tap-prev { left: 0; }
    .board-tap-next { right: 0; }
    .nav-buttons { display: flex; gap: 4px; }
    .pr-slot, .review-slot { display: block; width: 100%; }
    .extras { width: 100%; display: flex; flex-direction: column; gap: 8px; }
    /* Mit Kurve darunter braucht die Brett-Spalte rund 240 px mehr Höhe; der Dialog ist fest 90 vh hoch
       und schneidet ab (overflow hidden). Deshalb wird das Brett um genau das kleiner — auf hohen Schirmen
       greift weiter die 720-px-Obergrenze, gespart wird nur, wo es sonst nicht passt. Die Spalte darf
       zusätzlich scrollen, falls Kopfzeile oder Schrift größer ausfallen. */
    .viewer-body.with-review { --board-size: clamp(300px, min(calc(100vh - 520px), calc(100vw - 480px)), 720px); }
    .viewer-body.with-review .board-section { overflow-y: auto; overflow-x: hidden; }
    /* Feste Breite statt „der Rest des Dialogs": mit einer Spalte, die alles Übrige füllt, standen die zwei
       Zugspalten mit einer Handbreit Luft auseinander. */
    .moves-section {
      width: 320px;
      flex-shrink: 0;
      box-sizing: border-box;
      overflow: hidden;
      border: 1px solid color-mix(in srgb, currentColor 12%, transparent);
      border-radius: 4px;
    }

    @media (max-width: 768px) {
      .viewer-body {
        flex-direction: column;
        overflow-y: auto;
        align-items: stretch;
        padding: 0;
      }
      .board-section { width: 100%; max-width: 100%; align-items: center; }
      .board-wrap { width: 100%; }
      .board-wrap app-chess-board { width: 100%; }
      .board-tap { display: block; }
      .nav-buttons { justify-content: center; padding: 4px 0; }
      .moves-section {
        min-height: 200px; flex-shrink: 0; width: 100%;
        border-left: none; border-right: none; border-radius: 0;
      }
    }

    /* Handy (DESIGN 8.1 „Partiefenster am Handy“): fester Rahmen wie im Gesamtbaum. Brett und Zugleiste bleiben stehen,
       darunter EIN Bereich, der allein scrollt, und die Leiste mit den Reitern. Das Brett ist so breit wie das Fenster,
       höchstens so hoch, dass unter Kopf, Brettzeile, Zugleiste und Leiste noch gut 96 px Inhalt bleiben. */
    .viewer-container.phone { height: 90vh; height: 90dvh; max-height: 90dvh; }
    .phone .viewer-body { flex-direction: column; align-items: stretch; padding: 0; gap: 0; overflow: hidden; --board-size: max(200px, min(100vw, calc(90dvh - 340px))); }
    .phone .board-section { display: contents; }
    .phone .board-wrap, .phone .board-wrap app-chess-board { width: var(--board-size); }
    .phone .board-wrap { align-self: center; flex-shrink: 0; }
    .phone .board-tap { display: block; }
    .phone .nav-buttons { flex-shrink: 0; justify-content: center; padding: 4px 0; }
    .phone .moves-section { width: 100%; border-left: none; border-right: none; border-radius: 0; }
    .phone .nav-buttons button { width: 48px; height: 48px; }
    .phone .extras, .phone .comment-pane, .phone .moves-section {
      display: none; flex: 1 1 0; min-height: 96px; overflow-y: auto; box-sizing: border-box;
    }
    .phone .extras, .phone .comment-pane { padding: 8px 12px; width: 100%; }
    .phone .extras { align-items: stretch; }
    .phone .viewer-body[data-tab='comment'] .comment-pane { display: block; }
    .phone .viewer-body[data-tab='moves'] .moves-section { display: block; border-top: 1px solid var(--mat-sys-outline-variant); }
    .phone .viewer-body[data-tab='more'] .extras { display: flex; }
    .comment-pane { border-top: 1px solid var(--mat-sys-outline-variant); overflow-wrap: anywhere; }
    .comment-move { font-weight: 600; font-variant-numeric: tabular-nums; margin-bottom: 4px; }
    .comment-text { margin: 0; line-height: 1.5; white-space: pre-line; }
    .comment-none { margin: 0; color: var(--mat-sys-on-surface-variant); }
    .bar {
      flex-shrink: 0; padding-bottom: env(safe-area-inset-bottom);
      background: var(--mat-sys-surface-container); border-top: 1px solid var(--mat-sys-outline-variant);
    }
  `]
})
export class PgnViewerComponent implements OnInit, AfterViewChecked {
  protected readonly formatResult = formatResult;
  private analyzeGame = inject(AnalyzeGameService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  flipped = false;
  /** Handy im Hochformat: fester Rahmen mit Reitern. Im Querformat reicht die Höhe nicht für Brett, Leisten und Inhalt;
   *  dort bleibt die scrollende Spalte. Dieselbe Grenze wie die Spalten-Regel in den Stilen (768 px). */
  readonly phone = mediaSignal(PHONE_QUERY);
  /** Der Reiter unter dem Brett (nur am Handy): Kommentar zum Zug, Zugliste oder Kurve und Repertoires. */
  readonly tab = signal<ViewerTab>('comment');
  readonly tabs = TABS;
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
    public service: PgnViewerService,
    public dialogRef: MatDialogRef<PgnViewerComponent>,
    @Inject(MAT_DIALOG_DATA) readonly data: PgnViewerData,
    public preferences: PreferencesService,
  ) {}

  ngOnInit(): void {
    this.flipped = this.data.flipped ?? false;
    this.service.loadPgn(this.data.pgn);
    if (this.data.analyzeUrl) this.analyzeGame.status().subscribe(u => this.uploadStatus.set(u));
  }

  /** „12.“ vor einem weißen, „12…“ vor einem schwarzen Zug; die Nummer steht in der Stellung vor dem Zug. */
  moveNumber(move: { color: string; before?: string }, index: number): string {
    const n = move.before ? parseInt(move.before.split(' ')[5], 10) : NaN;
    return `${Number.isFinite(n) ? n : Math.floor(index / 2) + 1}${move.color === 'b' ? '…' : '.'}`;
  }

  /** Reiter wechseln. Verborgen kann die Zugliste nicht mitscrollen, beim Öffnen holt sie den Zug auf dem Brett ins Bild. */
  selectTab(tab: ViewerTab): void {
    this.tab.set(tab);
    if (tab !== 'moves') return;
    afterNextRender(() => {
      const active = this.host.nativeElement.querySelector<HTMLElement>('.moves-section .move.active');
      if (active) scrollIntoContainer(active);
    }, { injector: this.injector });
  }

  private readonly injector = inject(Injector);
  private shownMove = -1;
  /** Ein neuer Kommentar beginnt oben, auch wenn der vorige gescrollt war. */
  ngAfterViewChecked(): void {
    if (this.shownMove === this.service.currentMoveIndex) return;
    this.shownMove = this.service.currentMoveIndex;
    const pane = this.host.nativeElement.querySelector('.comment-pane');
    if (pane) pane.scrollTop = 0;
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

  @HostListener('window:keydown', ['$event'])
  onKeyDown(event: KeyboardEvent): void {
    // Der Betrachter lebt selbst in einem Dialog: Tasten im EIGENEN Fenster gehoeren ihm, ein darueber
    // geoeffnetes Menue (Partie-Auswahl) und Eingabefelder nicht.
    if (!isBoardHotkey(event, this.host.nativeElement)) return;
    switch (event.key) {
      case 'ArrowLeft':
        event.preventDefault();
        this.service.goBack();
        break;
      case 'ArrowRight':
        event.preventDefault();
        this.service.goForward();
        break;
      case 'Home':
        event.preventDefault();
        this.service.goToStart();
        break;
      case 'End':
        event.preventDefault();
        this.service.goToEnd();
        break;
    }
  }
}
