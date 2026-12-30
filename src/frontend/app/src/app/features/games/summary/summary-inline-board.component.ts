import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { ChessBoardComponent } from '../../../shared/pgn-viewer/chess-board.component';
import { SanPipe } from '../../../shared/chess/san.pipe';
import { PreferencesService } from '../../../core/preferences.service';
import type { LiveMove } from '../live-engine-session';
import { SummaryEvalFrameComponent } from './summary-eval-frame.component';
import { SummaryEvalIndex, evalAt } from './summary-evals.util';

/** Stand eines Bretts im Text: Zugfolge ab Partieanfang und wie weit sie gezeigt wird (0 = Anfangsstellung).
 *  `flipped` = Blickrichtung fürs große Brett, nur gesetzt, wenn der Leser das kleine gedreht hat. */
export interface InlineBoardJump { line: readonly LiveMove[]; at: number; flipped?: boolean; }

/**
 * Brett im Fließtext der Zusammenfassung (Wunsch 2026-11-28: „wenn die summary so schmal ist dass das brett nicht da ist …
 * im fließtext immer wieder ein diagramm einblenden … mit <> tasten zum durchklicken“). Unter 900 px steht das Seitenbrett
 * erst hinter dem ganzen Text; die Seite setzt dann hinter einen Absatz mit Partiezügen dieses kleine Brett
 * (`ClubGameSummaryComponent.inlineBoards`). Es zeigt die Stellung nach dem gewählten Zug; ◀ ▶ blättern in derselben
 * Zugfolge — der ganzen Partie bzw. der Variante, die ein Klick auf einen Variantenzug im Absatz gezeigt hat. Der Knopf
 * rechts öffnet das große Brett (Blatt mit Zugliste und Engine) an dieser Stellung.
 */
@Component({
  selector: 'app-summary-inline-board',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ChessBoardComponent, SummaryEvalFrameComponent, MatButtonModule, MatIconModule, TranslatePipe, SanPipe],
  template: `
    <figure class="inline-board">
      <div class="ib-board">
        <!-- Schmale Leiste rechts, Zahl darunter (Wunsch 2026-11-30); das Brett gibt die Leistenbreite ab, nie die Seite. -->
        <app-summary-eval-frame [value]="evalNow()" [flipped]="viewFlipped()" [reserve]="evals().size > 0" [fsRow]="false" [compact]="true">
          <app-chess-board [(turned)]="turned" [fen]="fen()" [lastMove]="lastMove()" [flipped]="flipped()" fullscreenMode="none" />
        </app-summary-eval-frame>
      </div>
      <figcaption class="ib-nav" role="group" [attr.aria-label]="'playerCard.movesGroup' | translate">
        <button mat-icon-button type="button" class="ib-back" [disabled]="at() === 0" (click)="step(-1)"
                [attr.aria-label]="'playerCard.stepBack' | translate"><mat-icon>chevron_left</mat-icon></button>
        <span class="ib-move" aria-live="polite">
          @if (variation()) { <span class="ib-var">{{ 'games.summary.variation' | translate }}</span> }
          @if (at() > 0) { {{ number() }}{{ san() | san:'spoken' }} } @else { <span class="ib-start">{{ 'gameAnalysis.startPosition' | translate }}</span> }
        </span>
        <button mat-icon-button type="button" class="ib-forward" [disabled]="at() >= jump().line.length" (click)="step(1)"
                [attr.aria-label]="'playerCard.stepForward' | translate"><mat-icon>chevron_right</mat-icon></button>
        <button mat-icon-button type="button" class="ib-side ib-flip" data-testid="board-flip" (click)="turned.set(!turned())"
                [attr.aria-label]="'ebooks.reader.flip' | translate" [attr.title]="'ebooks.reader.flip' | translate">
          <mat-icon>cached</mat-icon></button>
        <button mat-icon-button type="button" class="ib-side ib-open" (click)="openLarge()"
                [attr.aria-label]="'games.summary.showOnBoard' | translate" [attr.title]="'games.summary.showOnBoard' | translate">
          <mat-icon>open_in_full</mat-icon></button>
      </figcaption>
    </figure>
  `,
  styles: [`
    :host { display: block; }
    .inline-board { margin: 8px auto 16px; max-width: 280px; }
    .ib-board { width: 100%; }
    .ib-nav { display: flex; align-items: center; justify-content: center; gap: 4px; margin-top: 2px; }
    .ib-move { flex: 1 1 auto; min-width: 0; text-align: center; font-weight: 700; font-variant-numeric: tabular-nums; white-space: nowrap;
      overflow: hidden; text-overflow: ellipsis; line-height: 1.2; }
    /* „Variante“ über dem Zug: nebeneinander bliebe dem Zug zwischen vier Knöpfen zu wenig. Beide Zeilen sind zusammen niedriger als
       die Knöpfe, die Leiste springt also nicht. */
    .ib-var { display: block; font-size: 0.75rem; font-weight: 400; font-style: italic; color: var(--mat-sys-on-surface-variant);
      overflow: hidden; text-overflow: ellipsis; }
    .ib-start { display: block; font-size: 0.75rem; white-space: normal; }
    /* Nebenknöpfe 36 px wie in der Leiste des Seitenbretts (DESIGN 8.1), ◀ ▶ behalten 48 px Trefferfläche — sonst fehlt dem Zug der Platz. */
    .ib-nav .ib-side { flex: 0 0 auto; width: 36px; height: 36px; padding: 6px; --mat-icon-button-state-layer-size: 36px; }
    .ib-nav .ib-side ::ng-deep .mat-mdc-button-touch-target { width: 36px; height: 36px; }
  `],
})
export class SummaryInlineBoardComponent {
  readonly preferences = inject(PreferencesService);
  /** Anfangsstellung der Partie (vor dem ersten Zug der Folge). */
  readonly rootFen = input.required<string>();
  readonly jump = input.required<InlineBoardJump>();
  readonly flipped = input(false);
  /** Vom Leser gedreht; bleibt beim Blättern, die Bewertungsleiste dreht mit. */
  readonly turned = signal(false);
  readonly viewFlipped = computed(() => this.flipped() !== this.turned());
  /** Zugfolge der Partie — daran erkennt das Brett, ob es gerade eine Variante zeigt. */
  readonly game = input<readonly LiveMove[]>([]);
  /** Bewertungen der tiefen Analyse je Stellung; leer = keine Leiste, keine Zahl. */
  readonly evals = input<SummaryEvalIndex>(new Map());
  /** Großes Brett an dieser Stellung öffnen. */
  readonly open = output<InlineBoardJump>();

  /** Gezeigter Halbzug der Folge; ein neuer Sprung (Klick auf einen Zug im Absatz) setzt ihn zurück. */
  readonly at = linkedSignal(() => Math.max(0, Math.min(this.jump().at, this.jump().line.length)));

  readonly fen = computed(() => this.at() === 0 ? this.rootFen() : this.jump().line[this.at() - 1].fen);
  /** Bewertung der gezeigten Stellung; in einer Nebenlinie keine (außer sie führt in eine Partiestellung). */
  readonly evalNow = computed(() => evalAt(this.evals(), this.fen()));
  readonly lastMove = computed<[string, string] | undefined>(() => {
    const m = this.at() > 0 ? this.jump().line[this.at() - 1] : undefined;
    return m ? [m.from, m.to] : undefined;
  });
  readonly san = computed(() => this.at() > 0 ? this.jump().line[this.at() - 1].san : '');
  /** „25.“ bzw. „25…“ aus der Stellung vor dem Zug — stimmt auch für Partien ab einer FEN-Stellung. */
  readonly number = computed(() => {
    const before = this.at() <= 1 ? this.rootFen() : this.jump().line[this.at() - 2].fen;
    const [, turn, , , , full] = before.split(' ');
    return turn === 'b' ? `${full}…` : `${full}.`;
  });
  /** Weicht die Folge bis zum gezeigten Zug von der Partie ab? */
  readonly variation = computed(() => {
    const line = this.jump().line, game = this.game();
    for (let i = 0; i < this.at(); i++) if (game[i]?.uci !== line[i].uci) return true;
    return false;
  });

  openLarge(): void {
    this.open.emit({ line: this.jump().line, at: this.at(), ...(this.turned() ? { flipped: this.viewFlipped() } : {}) });
  }

  step(delta: number): void {
    this.at.update(a => Math.max(0, Math.min(a + delta, this.jump().line.length)));
  }
}
