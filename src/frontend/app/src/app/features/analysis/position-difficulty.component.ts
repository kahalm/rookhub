import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, OnDestroy, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { firstValueFrom } from 'rxjs';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { HelpHintComponent } from '../../shared/help-hint/help-hint.component';
import type { LiveEngineSession } from '../games/live-engine-session';
import { StockfishService } from '../puzzles/stockfish.service';
import { RatedLine, SIDES_PLIES, rateMainLine, rateMove } from './position-difficulty.engine';

export type DifficultyLevel = 'easy' | 'medium' | 'hard';
export interface PositionCharacter { level: DifficultyLevel | null; expectedLoss: number | null; missing?: string[]; }
interface SideCharacter { level: DifficultyLevel; expectedLoss: number; }
export interface SidesCharacter { white: SideCharacter | null; black: SideCharacter | null; }

/** Vorher schwanken die Linien noch; die Stufen sind bei etwa dieser Tiefe gemessen (`PositionCharacter` am Server). */
export const DIFFICULTY_DEPTH = 14;
/** Lc0 zählt Tiefe anders, dort gelten Knoten. */
export const DIFFICULTY_LC0_NODES = 10_000;
const URL = '/api/position-character';

/**
 * Wie leicht geht die Seite am Zug hier fehl? Aus den Linien der laufenden Engine und Maia (Server). Naheliegende Züge, die keine
 * Linie haben, rechnet ein eigener Stockfish nach; auf Knopfdruck auch die Hauptvariante für beide Seiten. Jeder Wert hat sein „i“.
 */
@Component({
  selector: 'app-position-difficulty',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe, HelpHintComponent, IconLabelDirective],
  providers: [StockfishService],   // eigener Kern: die laufende Suche der Leiste bleibt ungestört, beim Schließen ist er weg
  template: `
    @if (result() !== null) {
      <div class="row">
        <span class="text" role="status">
          {{ (white() ? 'positionDifficulty.white' : 'positionDifficulty.black') | translate }}
          @if (result(); as r) {
            <strong>{{ 'positionDifficulty.' + r.level | translate }}</strong>@if (!compact()) {&ngsp;<span class="loss">{{ 'positionDifficulty.loss' | translate: { percent: percent(r.expectedLoss) } }}</span>}
          } @else {
            <span class="loss">…</span>
          }
        </span>
        <app-help-hint icon="info_outline" [text]="'positionDifficulty.info' | translate" />
      </div>
      <div class="row sides">
        @if (sides(); as s) {
          <span class="text" role="status">
            {{ 'positionDifficulty.sides.next' | translate }}&ngsp;<span class="side">{{ 'positionDifficulty.sides.white' | translate }} <strong>{{ 'positionDifficulty.' + s.white!.level | translate }}</strong></span>&ngsp;·&ngsp;<span class="side">{{ 'positionDifficulty.sides.black' | translate }} <strong>{{ 'positionDifficulty.' + s.black!.level | translate }}</strong></span>
          </span>
        } @else if (progress() !== null) {
          <span class="text loss" role="status">{{ 'positionDifficulty.sides.running' | translate: { done: progress(), total: plies } }}</span>
        } @else if (sides() === null) {
          <span class="text loss" role="status">{{ 'positionDifficulty.sides.none' | translate }}</span>
        } @else if (!compact()) {
          <button mat-button type="button" class="compare" [disabled]="!result()" (click)="compare()">
            <mat-icon>compare_arrows</mat-icon>{{ 'positionDifficulty.sides.button' | translate }}
          </button>
        } @else {
          <button mat-icon-button type="button" class="compare" [disabled]="!result()" (click)="compare()"
                  [appIconLabel]="'positionDifficulty.sides.button' | translate"><mat-icon>compare_arrows</mat-icon></button>
        }
        @if (sides() !== undefined || progress() !== null) { <app-help-hint icon="info_outline" [text]="'positionDifficulty.sides.info' | translate" /> }
      </div>
    }
  `,
  styles: [`
    /* Alles in einer Zeile, solange es passt: darunter stehen die Züge. */
    :host { display: flex; flex-wrap: wrap; align-items: center; gap: 0 8px; padding: 0 4px; font-size: .85rem; }
    .row { display: flex; align-items: center; gap: 6px; min-height: 32px; }
    .text { min-width: 0; }
    .side { white-space: nowrap; }
    .loss { color: var(--mat-sys-on-surface-variant); }
    /* Schmale Spalte (Tablet): der Textknopf passt nicht mehr hinter die Zeile und steht darunter, sein Symbol an ihrer Kante. */
    :host { container-type: inline-size; }
    @container (max-width: 359.98px) { .compare[mat-button] { margin-left: -12px; } }
  `],
})
export class PositionDifficultyComponent implements OnDestroy {
  private readonly http = inject(HttpClient);
  private readonly engine = inject(StockfishService);
  readonly session = input.required<LiveEngineSession>();
  readonly fen = input.required<string>();
  /** Am Handy nur die Stufe ohne Mittelwert, „Beide Seiten vergleichen“ nur als Symbol: mehr passt nicht in die Zeile. */
  readonly compact = input(false);
  readonly plies = SIDES_PLIES;

  /** Je Stellung; `null` = kein Wert zu bekommen (Fehler oder Maia aus). */
  private readonly known = signal<ReadonlyMap<string, PositionCharacter | null>>(new Map());
  private readonly knownSides = signal<ReadonlyMap<string, SidesCharacter | null>>(new Map());
  private readonly asked = new Set<string>();
  private run = new AbortController();
  private readonly running = signal<{ fen: string; done: number } | null>(null);

  readonly white = computed(() => this.fen().split(' ')[1] !== 'b');
  /** `undefined` = die Engine rechnet noch oder die Antwort steht aus. */
  readonly result = computed(() => this.known().get(this.fen()));
  /** `undefined` = noch nicht verglichen. */
  readonly sides = computed(() => this.knownSides().get(this.fen()));
  /** Fertige Stellungen des laufenden Vergleichs, `null` = keiner. */
  readonly progress = computed(() => { const r = this.running(); return r?.fen === this.fen() ? r.done : null; });

  constructor() {
    // Andere Stellung: was für die alte noch rechnet, zählt nicht mehr.
    effect(() => {
      this.fen();
      untracked(() => { this.run.abort(); this.run = new AbortController(); this.running.set(null); });
    });
    effect(() => {
      const s = this.session(), fen = this.fen(), rated = s.rated();
      if (!rated || rated.fen !== fen || rated.lines.length < 2 || this.known().has(fen) || this.asked.has(fen)) return;
      if (s.isLc0() ? s.nodes() < DIFFICULTY_LC0_NODES : s.depth() < DIFFICULTY_DEPTH) return;
      // Mitten in einer Tiefe stehen neue und alte Linien nebeneinander, dann kommt ein Zug doppelt vor: auf den nächsten Stand warten.
      if (new Set(rated.lines.map(l => l.pvUci[0])).size < rated.lines.length) return;
      this.asked.add(fen);
      const lines = rated.lines.map(l => ({ uci: l.pvUci[0], ...(l.scoreType === 'mate' ? { mate: l.score } : { cp: l.score }) }));
      untracked(() => void this.rate(fen, lines, this.run.signal));
    });
  }

  percent(loss: number | null): string {
    const p = (loss ?? 0) * 100;
    return p < 1 ? '<\u00a01' : String(Math.round(p));
  }

  private async rate(fen: string, lines: RatedLine[], signal: AbortSignal): Promise<void> {
    let result: PositionCharacter | null = null;
    try {
      result = await firstValueFrom(this.http.post<PositionCharacter>(URL, { fen, lines }));
      const extra: RatedLine[] = [];
      for (const uci of result.level ? result.missing ?? [] : []) {
        const line = await rateMove(this.engine, fen, uci, signal);
        if (line) extra.push(line);
      }
      if (extra.length && !signal.aborted) result = await firstValueFrom(this.http.post<PositionCharacter>(URL, { fen, lines, extra }));
    } catch { /* ohne Nachrechnen gilt der erste Wert, ohne Antwort keiner */ }
    if (signal.aborted) { this.asked.delete(fen); return; }   // beim nächsten Besuch von vorn
    this.known.update(m => new Map(m).set(fen, result?.level ? result : null));
  }

  /** Beide Seiten entlang der Hauptvariante. */
  async compare(): Promise<void> {
    if (this.running()) return;
    const fen = this.fen(), signal = this.run.signal;
    this.running.set({ fen, done: 0 });
    let sides: SidesCharacter | null = null;
    try {
      const positions = await rateMainLine(this.engine, fen, signal, done => this.running.set({ fen, done }));
      if (positions.length > 1) sides = await firstValueFrom(this.http.post<SidesCharacter>(`${URL}/line`, { positions }));
    } catch { /* kein Vergleich */ }
    if (signal.aborted) return;
    this.running.set(null);
    this.knownSides.update(m => new Map(m).set(fen, sides?.white && sides.black ? sides : null));
  }

  ngOnDestroy(): void { this.run.abort(); }
}
