import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { BoardArrow, ChessBoardComponent, UserBoardMove } from '@rh/shared/pgn-viewer/chess-board.component';
import { sameMove } from '@rh/shared/chess/line-solver';
import { localizeSanText } from '@rh/shared/chess/keyboard-move.util';
import { ReportTextComponent } from './report-text.component';
import { TaskItem, TaskText, lineText, moveText } from './season-report.models';

/**
 * Eine Trainingsaufgabe aus einem eigenen Fehler (1.048.0): die Stellung vor dem Fehlzug, der Spieler ist am Zug und sucht den
 * besseren. Richtig ist der Bestzug und jeder gleichwertige Kandidat der Analyse (`accepted`, Server-Regel wie „Eigene Fehler
 * nachspielen"); der Partiezug heißt „das war der Partiezug". Danach (oder über „Lösung zeigen"): Bestzug als Pfeil, die Linie,
 * die Widerlegung des Partiezugs und — wenn hochgeladen — Hinweis und Erklärung samt Merksatz. Vergleich über `sameMove`
 * (Felder, nicht Text) aus dem gemeinsamen Löser-Kern.
 */
@Component({
  selector: 'lh-report-task',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ChessBoardComponent, ReportTextComponent],
  template: `
    @let t = task();
    <article class="rtask" [class.done]="state() !== 'open'">
      <header class="rtask-head">
        <span class="rtask-title">Runde {{ t.round }}, Brett {{ t.board }}@if (t.opponent) { · gegen {{ t.opponent }}}</span>
        <span class="muted">{{ side() }} am Zug · vor {{ played() }}</span>
      </header>
      <div class="rtask-body">
        <div class="rtask-board">
          @for (k of [boardKey()]; track k) {
            <app-chess-board [fen]="t.fen" [flipped]="!whiteToMove()" [playable]="state() === 'open'" [arrows]="arrows()"
                             fullscreenMode="flip" [(turned)]="turned" (userMove)="onMove($event)" />
          }
        </div>
        <div class="rtask-side">
          @if (text()?.hint && state() === 'open') { <p class="rtask-hint"><span class="b">Hinweis:</span> {{ hint() }}</p> }
          @switch (state()) {
            @case ('open') {
              @if (feedback(); as f) { <p class="rtask-fb" role="status">{{ f }}</p> }
              <p class="muted small">Finde den besseren Zug.</p>
              <button type="button" class="btn-sec" (click)="reveal()">Lösung zeigen</button>
            }
            @default {
              <p class="rtask-fb" [class.ok]="state() === 'solved'" role="status">{{ state() === 'solved' ? 'Richtig!' : 'Lösung' }}</p>
              <p><span class="b">Besser:</span> {{ best() }}</p>
              @if (t.bestLine.length > 1) { <p class="small">Linie: {{ line(t.bestLine) }}</p> }
              <p class="small">In der Partie: {{ played() }} ({{ t.evalBefore }} → {{ t.evalAfter }})@if (t.refutation.length) {, danach {{ refutation() }}}</p>
              @if (text()?.explanation; as e) { <lh-report-text [markdown]="e" /> }
              @if (maxim(); as m) { <p class="rtask-maxim"><span class="b">Merksatz:</span> {{ m }}</p> }
              <button type="button" class="btn-sec" (click)="retry()">Nochmal</button>
            }
          }
        </div>
      </div>
    </article>
  `,
  styles: [`
    :host { display: block; container-type: inline-size; }
    .rtask { background: var(--surface); border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; }
    .rtask-head { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 12px; margin-bottom: 8px; }
    .rtask-title { font: 600 16px/1.25 var(--cond); }
    .rtask-body { display: grid; grid-template-columns: minmax(0, 320px) minmax(0, 1fr); gap: 12px; align-items: start; }
    .rtask-board { width: 100%; max-width: 320px; }
    .rtask-side p { margin: 0 0 6px; }
    .rtask-fb { font-weight: 700; }
    .rtask-fb.ok { color: var(--ok); }
    .rtask-maxim { font-style: italic; }
    .b { font-weight: 700; font-style: normal; }
    .small { font-size: 14px; }
    @container (max-width: 560px) { .rtask-body { grid-template-columns: minmax(0, 1fr); } .rtask-board { max-width: none; } }
  `],
})
export class ReportTaskComponent {
  readonly task = input.required<TaskItem>();
  readonly text = input<TaskText | null>(null);
  /** Wortlaut des Merksatzes (Kennung aus dem Text, aufgelöst vom Server). */
  readonly maxim = input<string | null>(null);

  readonly state = signal<'open' | 'solved' | 'shown'>('open');
  readonly feedback = signal<string | null>(null);
  /** Neu zeichnen nach einem falschen Zug (gleiche FEN löst kein OnChanges aus). */
  readonly boardKey = signal(0);

  /** Ansicht gedreht — hier statt im Brett, damit sie das Neuzeichnen über `boardKey` übersteht. */
  readonly turned = signal(false);

  /** Hinweis-Satz aus dem hochgeladenen Text, Züge deutsch (nur echte Zug-Token, „Bauer“ bleibt). */
  readonly hint = computed(() => localizeSanText(this.text()?.hint ?? '', 'de'));
  readonly whiteToMove = computed(() => (this.task().fen.split(' ')[1] ?? 'w') === 'w');
  readonly side = computed(() => this.whiteToMove() ? 'Weiß' : 'Schwarz');
  readonly played = computed(() => moveText(this.task().fen, this.task().playedSan));
  readonly best = computed(() => moveText(this.task().fen, this.task().bestSan));
  readonly arrows = computed<BoardArrow[]>(() => {
    const u = this.task().bestUci;
    return this.state() !== 'open' && u ? [{ from: u.slice(0, 2), to: u.slice(2, 4) }] : [];
  });

  line(moves: readonly string[]): string { return lineText(this.task().fen, moves); }

  /** Widerlegung ab der Stellung NACH dem Partiezug — die Zugnummer rechnet `lineText` aus einer gedachten FEN. */
  refutation(): string {
    const f = this.task().fen.split(' ');
    const white = (f[1] ?? 'w') === 'w';
    const num = Math.max(1, parseInt(f[5] ?? '1', 10) || 1);
    const next = [f[0], white ? 'b' : 'w', f[2], f[3], f[4], String(white ? num : num + 1)].join(' ');
    return lineText(next, this.task().refutation);
  }

  onMove(m: UserBoardMove): void {
    const uci = `${m.from}${m.to}${m.promotion ?? ''}`;
    const t = this.task();
    if (t.accepted.some(a => sameMove(uci, a))) { this.state.set('solved'); this.feedback.set(null); return; }
    this.feedback.set(sameMove(uci, t.playedUci) ? 'Das war der Partiezug — es gibt Besseres.' : 'Nicht der gesuchte Zug.');
    this.boardKey.update(k => k + 1);
  }

  reveal(): void { this.state.set('shown'); }

  retry(): void {
    this.state.set('open');
    this.feedback.set(null);
    this.boardKey.update(k => k + 1);
  }
}
