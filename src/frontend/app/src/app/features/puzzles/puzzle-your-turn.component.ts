import { Component, Input, Output, EventEmitter, ChangeDetectionStrategy, input, output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { formatPuzzleTime } from './puzzle-format.util';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import { ClockResetButtonComponent } from '../../shared/clock-reset/clock-reset-button.component';
import { MOUSESLIP_FREE_KEY, SOLVER_ACTION_KEYS, SOLVER_EVAL_KEYS, canMouseslip, canReset } from './solver-actions.util';

export type ActivePuzzleState = 'AWAITING_USER_MOVE' | 'THINKING' | 'PLAYING';
export type PuzzleMode = 'standard' | 'endless' | 'book';

const STATUS_KEYS = {
  standard: {
    yourTurn: 'puzzles.status.yourTurn',
    gaveUp: 'solver.status.gaveUpPlayOut',
    thinking: 'solver.status.stockfishThinking',
    yourMove: 'puzzles.status.yourTurn',
  },
  endless: {
    yourTurn: 'solver.status.findBestMove',
    gaveUp: '',
    thinking: 'endless.game.opponentThinking',
    yourMove: 'endless.game.yourMove',
  },
  book: {
    yourTurn: 'solver.status.findBestMove',
    gaveUp: 'solver.status.gaveUpPlayOut',
    thinking: 'solver.status.stockfishThinking',
    yourMove: 'book.status.yourMoveVsStockfish',
  },
} as const;

// Keys + Sichtbarkeits-Regeln liegen in solver-actions.util.ts — die Vollbild-Icon-Leiste
// (board-fs-actions.component) zeigt dieselben Aktionen und muss denselben Regeln folgen.
const ACTION_KEYS = SOLVER_ACTION_KEYS;

/**
 * Wiederverwendbares „Your turn!"-Panel für Standard-, Endless- und Buch-Puzzle.
 * Zeigt Statustext, Eval-Vergleich und Aktions-Buttons für die AWAITING/THINKING/PLAYING-States.
 * Soll innerhalb von mat-card-content des Eltern-Status-Cards gerendert werden.
 */
@Component({
  selector: 'app-puzzle-your-turn',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, MatButtonModule, MatIconModule, MatProgressSpinnerModule, MatTooltipModule, TranslatePipe, ClockResetButtonComponent],
  template: `
    <div class="ytp-center">
      @if (state === 'THINKING') {
        <mat-spinner diameter="24"></mat-spinner>
      }
      @if (showStatus) {
        <p class="ytp-status">{{ statusKey | translate }}</p>
      }
      @if (timerSeconds !== null) {
        <!-- d3-rk-puzzle-zeitanzeige-ohne-beschriftung: Uhr-Symbol + „Lösezeit“ (Tooltip, Screenreader) statt einer
             nackten Zahl an der wichtigsten Stelle der Karte. -->
        <div class="ytp-clock">
          <p class="ytp-timer" role="timer" [matTooltip]="'puzzles.solveTime' | translate"
             [attr.aria-label]="('puzzles.solveTime' | translate) + ': ' + formatTime(timerSeconds)">
            <mat-icon class="timer-icon" aria-hidden="true">timer</mat-icon>{{ formatTime(timerSeconds) }}
          </p>
          @if (canResetClock()) { <app-clock-reset-button (resetClicked)="clockResetClicked.emit()" /> }
        </div>
      }
      @if (showEval) {
        <div class="ytp-eval">
          @if (evalLoading && state !== 'THINKING') {
            <mat-spinner diameter="16"></mat-spinner>
          } @else {
            <span class="ytp-eval-item"><span class="ytp-eval-label">{{ ek.start | translate }}</span> <span class="ytp-eval-val">{{ initialEval || '...' }}</span></span>
            <span class="ytp-eval-arrow">→</span>
            <span class="ytp-eval-item"><span class="ytp-eval-label">{{ ek.now | translate }}</span> <span class="ytp-eval-val">{{ currentEval || '...' }}</span></span>
          }
        </div>
      }
      <div class="ytp-actions">
        <button mat-button class="ytp-eval-toggle" (click)="evalToggled.emit()" [attr.aria-label]="(showEval ? ek.hide : ek.show) | translate">
          <mat-icon>analytics</mat-icon>
          <span class="ytp-long">{{ (showEval ? ek.hide : ek.show) | translate }}</span>
          <span class="ytp-short">{{ (showEval ? ek.hideShort : ek.showShort) | translate }}</span>
        </button>
        @if (showReset) {
          <button mat-button (click)="resetClicked.emit()">
            <mat-icon>replay</mat-icon>
            {{ ak.reset | translate }}
          </button>
        }
        @if (showMouseslipAction) {
          <button mat-button (click)="mouseslipClicked.emit()" [attr.title]="mouseslipFree() ? (freeKey | translate) : null">
            <mat-icon>mouse</mat-icon>
            {{ ak.mouseslip | translate }}
          </button>
        }
        @if (showSkip) {
          <!-- Überspringen neben Aufgeben (Wunsch 2026-10-20) statt allein in der Kontext-Karte. -->
          <button mat-button class="ytp-skip" (click)="skipClicked.emit()">
            <mat-icon>skip_next</mat-icon>
            {{ 'book.actions.skip' | translate }}
          </button>
        }
        <button mat-button color="warn" (click)="giveUpClicked.emit()">
          <mat-icon>flag</mat-icon>
          {{ ak.giveUp | translate }}
        </button>
      </div>
    </div>
  `,
  styles: [`
    /* d8-rk-zeitkarte-polster-unten: die Textknöpfe der letzten Zeile bringen unten ≈ 8 px unsichtbaren Rand mit — unten
       8 px weniger Polster, damit der SICHTBARE Abstand oben und unten gleich ist (DESIGN 5.2). */
    .ytp-center { display: flex; flex-direction: column; align-items: center; gap: 0.5rem; padding: 1rem 0 calc(1rem - 8px); }
    .ytp-status { font-size: 1.05em; font-weight: 500; margin: 0; text-align: center; }
    /* Uhr mittig, der Knopf daneben verschiebt sie nicht; wird es eng, gibt zuerst die leere linke Spalte nach. */
    .ytp-clock { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(44px, 1fr); align-items: center; width: 100%; }
    .ytp-timer { grid-column: 2; }
    .ytp-timer { display: inline-flex; align-items: center; gap: 6px; font-size: 1.25em; font-weight: bold; font-variant-numeric: tabular-nums; margin: 0; }
    .timer-icon { font-size: 20px; width: 20px; height: 20px; opacity: .7; }
    .ytp-eval { display: flex; align-items: center; gap: 0.5rem; font-size: 0.95em; flex-wrap: wrap; justify-content: center; }
    .ytp-eval-item { display: flex; gap: 0.25rem; align-items: center; }
    .ytp-eval-label { color: color-mix(in srgb, var(--rh-ink) 55%, transparent); font-size: 0.85em; }
    .ytp-eval-val { font-weight: 600; }
    .ytp-eval-arrow { color: color-mix(in srgb, var(--rh-ink) 40%, transparent); }
    .ytp-actions { display: flex; gap: 0.25rem; flex-wrap: wrap; justify-content: center; margin-top: 0.25rem; }
    /* Kein Knopf allein in einer Zeile: maßgeblich ist die Breite der Karte, nicht des Fensters. Vier Knöpfe stehen in
       einer Zeile oder 2 + 2, fünf 3 + 2 (ganz schmal 2 + 2 + 1); den Umbruch erzwingt ein leerer Streifen dazwischen. */
    .ytp-center { container-type: inline-size; }
    .ytp-short { display: none; }
    @container (max-width: 639.98px) {
      .ytp-long { display: none; }
      .ytp-short { display: inline; }
    }
    @container (max-width: 619.98px) {
      .ytp-actions:has(> :nth-child(4):last-child) { row-gap: 0.25rem; }
      .ytp-actions:has(> :nth-child(4):last-child)::before { content: ''; flex: 0 0 100%; order: 1; }
      .ytp-actions:has(> :nth-child(4):last-child) > :nth-child(n + 3) { order: 2; }
    }
    @container (min-width: 480px) and (max-width: 839.98px) {
      .ytp-actions:has(> :nth-child(5):last-child) { row-gap: 0.25rem; }
      .ytp-actions:has(> :nth-child(5):last-child)::before { content: ''; flex: 0 0 100%; order: 1; }
      .ytp-actions:has(> :nth-child(5):last-child) > :nth-child(n + 4) { order: 2; }
    }
  `],
})
export class PuzzleYourTurnComponent {
  @Input() state: ActivePuzzleState = 'AWAITING_USER_MOVE';
  @Input() mode: PuzzleMode = 'standard';
  /** Statuszeile („Du bist am Zug!") anzeigen. Die Solver schalten sie im Wartezustand ab, weil
   *  direkt unter dem Brett bereits „Weiß/Schwarz am Zug" steht — dieselbe Aussage zweimal auf
   *  einem Bildschirm. Timer + Aktionen bleiben in der Karte. */
  @Input() showStatus = true;
  @Input() showEval = false;
  @Input() evalLoading = false;
  @Input() initialEval = '';
  @Input() currentEval = '';
  @Input() gaveUp = false;
  /** null = keinen Timer anzeigen (Endless). */
  @Input() timerSeconds: number | null = null;
  /** „Uhr auf 0 setzen“ neben der Uhr ({@link SolverAssistBase.canResetClock}). */
  readonly canResetClock = input(false);
  readonly clockResetClicked = output<void>();
  /** !mouseslipUsed && (!onSolutionPath || hasMadeFirstMove) – berechnet im Eltern. */
  @Input() showMouseslip = false;
  /** Der Mausrutscher verzeiht den Fehlzug gerade (Tooltip). */
  readonly mouseslipFree = input(false);
  protected readonly freeKey = MOUSESLIP_FREE_KEY;
  /** Endless zeigt Mouseslip auch im THINKING-State. */
  @Input() showMouseslipInThinking = false;
  /** User hat mindestens einen Zug gemacht – steuert Reset/Mouseslip-Sichtbarkeit auf Korrektpfad. */
  @Input() hasMadeFirstMove = false;

  @Output() evalToggled = new EventEmitter<void>();
  @Output() resetClicked = new EventEmitter<void>();
  @Output() mouseslipClicked = new EventEmitter<void>();
  /** Kurs/Wochenpost: „Überspringen“ neben „Aufgeben“. */
  @Input() showSkip = false;
  @Output() skipClicked = new EventEmitter<void>();
  @Output() giveUpClicked = new EventEmitter<void>();

  /** Gleiche Regeln wie die Vollbild-Icon-Leiste (solver-actions.util). */
  get showReset(): boolean { return canReset(this.state, this.hasMadeFirstMove); }
  get showMouseslipAction(): boolean {
    return canMouseslip(this.state, this.showMouseslip, this.hasMadeFirstMove, this.showMouseslipInThinking);
  }

  get statusKey(): string {
    const k = STATUS_KEYS[this.mode];
    if (this.state === 'THINKING') return k.thinking;
    if (this.state === 'PLAYING') {
      if (this.gaveUp && this.mode === 'standard') return k.gaveUp;
      return k.yourMove;
    }
    if (this.gaveUp && this.mode !== 'endless') return k.gaveUp;
    return k.yourTurn;
  }

  get ek() { return SOLVER_EVAL_KEYS[this.mode]; }
  get ak() { return ACTION_KEYS[this.mode]; }

  formatTime = formatPuzzleTime;
}
