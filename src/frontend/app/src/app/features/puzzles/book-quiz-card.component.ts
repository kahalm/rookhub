import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { BookQuiz } from './book-quiz';

/**
 * Karte einer Auswahl-/Felderfrage im Buch-/Kurs-Löser (1.176.0): Frage, gemischte Antworten bzw. „Felder wählen“,
 * Rückmeldung und „Nächstes Puzzle“. Reine Anzeige — Zustand und Wertung hält `BookPuzzleComponent` (book-quiz.ts).
 * Nach der ersten (gewerteten) Antwort lassen sich die übrigen Antworten weiter anklicken, um ihre Erklärung zu lesen.
 */
@Component({
  selector: 'app-book-quiz-card',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatCardModule, MatIconModule, TranslatePipe],
  template: `
    <mat-card class="quiz-card" appearance="outlined" data-testid="quiz-card">
      <mat-card-content>
        <p class="quiz-head"><mat-icon>quiz</mat-icon> {{ 'book.quiz.title' | translate }}</p>
        @if (quiz().question) { <p class="quiz-question" data-testid="quiz-question">{{ quiz().question }}</p> }
        @if (quiz().kind === 'choice') {
          <div class="quiz-options" role="group" [attr.aria-label]="'book.quiz.title' | translate">
            @for (i of order(); track i) {
              @let o = quiz().options![i];
              <button mat-stroked-button type="button" class="quiz-option" [attr.data-option]="i"
                      [class.is-correct]="answered() && o.correct" [class.is-wrong]="answered() && chosen() === i && !o.correct"
                      [class.is-chosen]="chosen() === i" (click)="optionPicked.emit(i)">
                @if (answered() && o.correct) { <mat-icon>check_circle</mat-icon> }
                @else if (answered() && chosen() === i) { <mat-icon>cancel</mat-icon> }
                <span class="quiz-option-text">{{ o.text }}</span>
              </button>
            }
          </div>
          @if (answered() && chosen() !== null) {
            @let c = quiz().options![chosen()!];
            <p class="quiz-verdict" [class.ok]="c.correct" [class.bad]="!c.correct" role="status" data-testid="quiz-verdict">
              {{ (c.correct ? 'book.quiz.correct' : 'book.quiz.wrong') | translate }}
            </p>
            @if (c.feedback) { <p class="quiz-feedback" data-testid="quiz-feedback">{{ c.feedback }}</p> }
          }
        } @else {
          @if (!answered()) {
            <p class="quiz-sub">{{ 'book.quiz.pickSquares' | translate }}</p>
            <p class="quiz-picked" data-testid="quiz-picked">{{ 'book.quiz.selected' | translate: { squares: picked().length ? picked().join(', ') : '–' } }}</p>
            <div class="quiz-actions">
              <button mat-flat-button color="primary" type="button" [disabled]="!picked().length" (click)="squaresChecked.emit()" data-testid="quiz-check">
                {{ 'book.quiz.check' | translate }}
              </button>
              <button mat-button type="button" [disabled]="!picked().length" (click)="squaresCleared.emit()">{{ 'common.clear' | translate }}</button>
            </div>
          } @else {
            <p class="quiz-verdict" [class.ok]="squaresOk()" [class.bad]="!squaresOk()" role="status" data-testid="quiz-verdict">
              {{ (squaresOk() ? 'book.quiz.correct' : 'book.quiz.wrong') | translate }}
            </p>
            <p class="quiz-picked">{{ 'book.quiz.solution' | translate: { squares: (quiz().squares ?? []).join(', ') } }}</p>
            @let fb = squaresOk() ? quiz().feedbackCorrect : quiz().feedbackWrong;
            @if (fb) { <p class="quiz-feedback" data-testid="quiz-feedback">{{ fb }}</p> }
          }
        }
        @if (answered() && showNext()) {
          <div class="quiz-actions">
            <button mat-flat-button color="primary" type="button" (click)="next.emit()" data-testid="quiz-next">
              {{ 'solver.actions.nextPuzzle' | translate }}
            </button>
          </div>
        }
      </mat-card-content>
    </mat-card>
  `,
  styles: [`
    .quiz-head { display: flex; align-items: center; gap: 6px; margin: 0 0 8px; font-weight: 500; }
    .quiz-question, .quiz-feedback { white-space: pre-line; margin: 0 0 12px; }
    .quiz-sub { margin: 0 0 4px; opacity: 0.8; }
    .quiz-picked { margin: 0 0 8px; }
    .quiz-options { display: flex; flex-direction: column; gap: 8px; margin-bottom: 12px; }
    .quiz-option { justify-content: flex-start; text-align: left; height: auto; min-height: 40px; padding: 8px 12px; white-space: normal; line-height: 1.35; }
    .quiz-option mat-icon { flex: 0 0 auto; margin-right: 6px; }
    .quiz-option.is-chosen { border-width: 2px; }
    .quiz-option.is-correct { border-color: var(--rh-success); color: var(--rh-success); }
    .quiz-option.is-wrong { border-color: var(--rh-error); color: var(--rh-error); }
    .quiz-verdict { font-weight: 500; margin: 0 0 6px; }
    .quiz-verdict.ok { color: var(--rh-success); }
    .quiz-verdict.bad { color: var(--rh-error); }
    .quiz-actions { display: flex; flex-wrap: wrap; gap: 8px; }
  `],
})
export class BookQuizCardComponent {
  readonly quiz = input.required<BookQuiz>();
  /** Reihenfolge der Antworten (Indizes in `quiz.options`). */
  readonly order = input<readonly number[]>([]);
  /** Zuletzt gewählte Antwort (Index in `quiz.options`). */
  readonly chosen = input<number | null>(null);
  readonly answered = input(false);
  readonly picked = input<readonly string[]>([]);
  readonly squaresOk = input(false);
  readonly showNext = input(true);
  readonly optionPicked = output<number>();
  readonly squaresChecked = output<void>();
  readonly squaresCleared = output<void>();
  readonly next = output<void>();
}
