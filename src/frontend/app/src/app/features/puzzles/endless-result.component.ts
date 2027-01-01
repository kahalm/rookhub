import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import { PuzzleThemePipe, puzzleThemeList } from './puzzle-theme.pipe';
import { durationText } from '../../shared/format/duration';
import { timedLabel } from './endless-prefetch.util';

/** Ein Puzzle der Lauf-Liste, so wie der Ergebnis-Bildschirm es zeigt. */
export interface EndlessResultPuzzle {
  puzzleNumber: number;
  puzzleId: number;
  rating: number;
  solved: boolean;
  /** Lichess-Themen (leer-/kommagetrennt); im Verlauf alter Läufe nicht vorhanden. */
  themes?: string;
  /** Stand noch auf dem Brett, als der Lauf endete (Uhr abgelaufen, offener Lauf archiviert) — weder gelöst noch
   *  Fehler; kommt bei „Fehler nachspielen“ ans Ende (1.086.0). */
  unfinished?: boolean;
}

/**
 * Puzzles für „Fehler nachspielen“ (1.081.0), in der Reihenfolge des Laufs: jedes verfehlte (auch das, mit dem der
 * Lauf endete). Dazu kommt ganz am Ende das LETZTE angefangene, aber nicht beendete Puzzle (1.086.0) — es war das
 * letzte auf dem Brett, also steht es auch in der Übungsrunde zuletzt; die echten Fehler kommen zuerst. Es fällt weg,
 * wenn es schon als Fehler in der Liste steht (keine Dopplung) oder im Lauf doch gelöst wurde.
 */
export function endlessMistakeIds(puzzles: readonly EndlessResultPuzzle[]): number[] {
  const ids: number[] = [];
  for (const p of puzzles) {
    if (!p.unfinished && !p.solved && !ids.includes(p.puzzleId)) ids.push(p.puzzleId);
  }
  const open = [...puzzles].reverse().find(p => p.unfinished);
  if (open && !ids.includes(open.puzzleId)
      && !puzzles.some(p => !p.unfinished && p.solved && p.puzzleId === open.puzzleId)) {
    ids.push(open.puzzleId);
  }
  return ids;
}

/**
 * Ergebnis-Bildschirme des Endlos-Modus (Zerlegung Z19): „Sieg“ (Kette durchgespielt) und „Game Over“ — auch als
 * Detail-Ansicht eines Laufs aus der History (`historyView`). Reine Darstellung: Werte kommen als Inputs, jede
 * Aktion geht als Output an `EndlessPuzzleComponent`.
 *
 * `mistakes`/`puzzles` sind die Listen des Laufs; sie ändern sich nicht mehr, sobald ein Ergebnis-Bildschirm steht
 * (der Container ersetzt sie nur, bevor er hierher wechselt).
 */
@Component({
  selector: 'app-endless-result',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatCardModule, MatButtonModule, MatIconModule, MatTooltipModule, TranslatePipe, PuzzleThemePipe],
  templateUrl: './endless-result.component.html',
  styleUrls: ['./endless-result.component.scss'],
})
export class EndlessResultComponent {
  readonly kind = input.required<'won' | 'gameover'>();
  readonly maxRating = input(0);
  readonly solved = input(0);
  readonly lives = input(0);
  readonly level = input(0);
  readonly sessionSeconds = input(0);
  readonly mistakes = input<readonly number[]>([]);
  readonly puzzles = input<readonly EndlessResultPuzzle[]>([]);
  readonly isNewHighscore = input(false);
  readonly isLoggedIn = input(false);
  readonly lastSessionId = input<number | null>(null);
  readonly lastSessionArchived = input(false);
  readonly archiving = input(false);
  /** Lauf aus der History statt gerade beendeter Lauf → nur „Zurück zur History“. */
  readonly historyView = input(false);
  /** Lauf auf Zeit: Zeitlimit (Sekunden); `null` = klassischer Lauf. */
  readonly timeLimit = input<number | null>(null);
  /** Zeitgutschrift je gelöstem Puzzle des Laufs auf Zeit (Sekunden); 0 = ohne. */
  readonly timeIncrement = input(0);
  /** Art der Gutschrift (1.092.0): „bonus“ oder „delay“ (Bronstein) — für die Zeitangabe. */
  readonly timeIncrementMode = input<string>('bonus');
  /** Zeitangabe des Laufs: „3 min“ bzw. „3 min + 5 s“ (Schlüssel + Parameter). */
  readonly timeLabel = computed(() => {
    const limit = this.timeLimit();
    return limit ? timedLabel(limit, this.timeIncrement(), this.timeIncrementMode()) : null;
  });
  /** Der Lauf auf Zeit endete, weil die Uhr ablief (sonst durch drei Fehler). */
  readonly timeUp = input(false);
  /** Bestwert (gelöste Puzzles) zu diesem Zeitlimit — schon inklusive dieses Laufs. */
  readonly timedBest = input(0);
  readonly isNewTimedBest = input(false);
  /** Puzzle, dessen Stellung fürs Analysebrett gerade geladen wird (Knopf solange gesperrt). */
  readonly analyzingId = input<number | null>(null);

  readonly playAgain = output<void>();
  /** „Lauf teilen“: Link mit den Einstellungen dieses Laufs (1.087.0). */
  readonly share = output<void>();
  readonly backToPuzzles = output<void>();
  readonly backToHistory = output<void>();
  readonly archive = output<void>();
  /** Puzzle nochmal spielen — als Übung, die nicht zählt (Puzzle-Id). */
  readonly replayPuzzle = output<number>();
  /** Puzzle im Analysebrett öffnen (Puzzle-Id). */
  readonly analyzePuzzle = output<number>();
  /** „Fehler nachspielen“: alle verfehlten Puzzles (+ das zuletzt offene) nacheinander als Übung (Ids in Lauf-Reihenfolge). */
  readonly replayMistakes = output<number[]>();

  /** Verfehlte Puzzles des Laufs (siehe {@link endlessMistakeIds}). */
  readonly mistakeIds = computed(() => endlessMistakeIds(this.puzzles()));

  /** Dauer wie im Verlauf (DESIGN 5.13). */
  readonly duration = computed(() => durationText(this.sessionSeconds()));

  /** Höchstens zwei Themen je Zeile — die Liste bleibt einzeilig lesbar. */
  themeList(themes: string | undefined): string[] {
    return puzzleThemeList(themes, 2);
  }
}
