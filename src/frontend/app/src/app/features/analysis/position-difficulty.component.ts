import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { HelpHintComponent } from '../../shared/help-hint/help-hint.component';
import type { LiveEngineSession } from '../games/live-engine-session';

export type DifficultyLevel = 'easy' | 'medium' | 'hard';
export interface PositionCharacter { level: DifficultyLevel | null; expectedLoss: number | null; }

/** Vorher schwanken die Linien noch; die Stufen sind bei etwa dieser Tiefe gemessen (`PositionCharacter` am Server). */
export const DIFFICULTY_DEPTH = 14;
/** Lc0 zählt Tiefe anders, dort gelten Knoten. */
export const DIFFICULTY_LC0_NODES = 10_000;

/** Wie leicht geht die Seite am Zug hier fehl? Aus den Linien der laufenden Engine und Maia (Server), mit Erklärung am „i“. */
@Component({
  selector: 'app-position-difficulty',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe, HelpHintComponent],
  template: `
    @if (result() !== null) {
      <span class="text" role="status">
        {{ (white() ? 'positionDifficulty.white' : 'positionDifficulty.black') | translate }}
        @if (result(); as r) {
          <strong>{{ 'positionDifficulty.' + r.level | translate }}</strong>
          <span class="loss">{{ 'positionDifficulty.loss' | translate: { percent: percent() } }}</span>
        } @else {
          <span class="loss">…</span>
        }
      </span>
      <app-help-hint icon="info_outline" [text]="'positionDifficulty.info' | translate" />
    }
  `,
  styles: [`
    :host { display: flex; align-items: center; gap: 6px; min-height: 32px; padding: 0 4px; font-size: .85rem; }
    .text { min-width: 0; }
    .loss { color: var(--mat-sys-on-surface-variant); }
    strong + .loss { margin-inline-start: .4em; }
  `],
})
export class PositionDifficultyComponent {
  private readonly http = inject(HttpClient);
  readonly session = input.required<LiveEngineSession>();
  readonly fen = input.required<string>();

  /** Je Stellung; `null` = kein Wert zu bekommen (Fehler oder Maia aus). */
  private readonly known = signal<ReadonlyMap<string, PositionCharacter | null>>(new Map());
  private readonly asked = new Set<string>();

  readonly white = computed(() => this.fen().split(' ')[1] !== 'b');
  /** `undefined` = die Engine rechnet noch oder die Antwort steht aus. */
  readonly result = computed(() => this.known().get(this.fen()));
  readonly percent = computed(() => {
    const p = (this.result()?.expectedLoss ?? 0) * 100;
    return p < 1 ? '< 1' : String(Math.round(p));
  });

  constructor() {
    effect(() => {
      const s = this.session(), fen = this.fen(), rated = s.rated();
      if (!rated || rated.fen !== fen || rated.lines.length < 2 || this.asked.has(fen)) return;
      if (s.isLc0() ? s.nodes() < DIFFICULTY_LC0_NODES : s.depth() < DIFFICULTY_DEPTH) return;
      this.asked.add(fen);
      const lines = rated.lines.map(l => ({ uci: l.pvUci[0], ...(l.scoreType === 'mate' ? { mate: l.score } : { cp: l.score }) }));
      const keep = (r: PositionCharacter | null) => this.known.update(m => new Map(m).set(fen, r));
      untracked(() => this.http.post<PositionCharacter>('/api/position-character', { fen, lines })
        .subscribe({ next: r => keep(r.level ? r : null), error: () => keep(null) }));
    });
  }
}
