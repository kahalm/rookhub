import { Injectable, inject, signal } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { Subscription, forkJoin } from 'rxjs';
import { MergedTreeMove, MergedTreeResult } from '../../../core/repertoire.service';
import { SnackbarService } from '../../../core/snackbar.service';
import type { TrainColor } from '../../../shared/repertoire/repertoire-color.util';
import { whiteToMove } from '../../../shared/chess/fen-side';
import { MAX_CHOSEN, RepertoireDecisions, chosenMoves, positionKey } from '../decisions/repertoire-decisions';
import { displacedMoves, writesColor } from './merged-tree.util';
import { updateRepertoireOfflineSettings } from '../repertoire-offline.util';
import { RepertoireTrainingService } from '../repertoire-training.service';

/** `mixed` = je Repertoire verschieden. */
export type MoveRole = 'play' | 'alternative' | 'mixed';
export interface RoleAnswer { result: MergedTreeResult; color: TrainColor; fen: string }

/** Die Repertoires, in denen neben diesem Zug noch ein anderer eigener steht, mit ihren Zügen hier. */
function forksOf(move: MergedTreeMove, { result, color, fen }: RoleAnswer): { id: number; moves: string[] }[] {
  if (whiteToMove(fen) !== (color === 'w')) return [];
  // Nur über eine Zugumstellung bekannt oder nur in Varianten: dazu gibt es im Training keine Wahl.
  const has = (m: MergedTreeMove, id: number) => !m.variationOnly && m.repertoires.some(r => r.id === id && !r.transposition);
  return move.repertoires.filter(r => has(move, r.id))
    .map(r => ({ id: r.id, moves: result.moves.filter(m => has(m, r.id)).map(m => m.uci) })).filter(r => r.moves.length > 1);
}

/** „Spiele ich / Alternative“ an den Zügen des Gesamtbaums. Dahinter stehen die Entscheidungen je Repertoire. */
@Injectable()
export class TreeRolesService {
  private readonly training = inject(RepertoireTrainingService);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);

  /** Solange sie fehlen (oder nicht zu laden sind), gibt es keine Schalter. */
  private readonly decisions = signal<Record<number, RepertoireDecisions> | null>(null);
  readonly busy = signal(false);
  private loading?: Subscription;

  load(): void {
    this.loading?.unsubscribe();
    this.loading = this.training.getAllDecisions().subscribe({ next: d => this.decisions.set(d), error: () => { /* der Baum geht auch ohne */ } });
  }

  private chosen(id: number, moves: readonly string[], key: string): readonly string[] {
    // Steht keiner der gewählten mehr im Repertoire, gilt die Wahl nicht.
    return chosenMoves(this.decisions()?.[id]?.choices[key]).filter(m => moves.includes(m));
  }

  roleOf(move: MergedTreeMove, answer: RoleAnswer): MoveRole | null {
    if (!this.decisions()) return null;
    const key = positionKey(answer.fen, answer.color);
    const plays = forksOf(move, answer).map(r => { const c = this.chosen(r.id, r.moves, key); return !c.length || c.includes(move.uci); });
    return !plays.length ? null : plays.every(Boolean) ? 'play' : plays.some(Boolean) ? 'mixed' : 'alternative';
  }

  /** Züge, die man hier nicht spielt: Alternativen und was ein Zug des Schreibziels verdrängt. Enthält es selbst mehrere, gilt die Entscheidung. */
  resting(answer: RoleAnswer): MergedTreeMove[] {
    const { result, color, fen } = answer, displaced = new Set(displacedMoves(result.moves, color, fen));
    const targets = new Set(result.repertoires.filter(r => writesColor(r.writeTarget, color)).map(r => r.id));
    return result.moves.filter(m => {
      const role = this.roleOf(m, answer);
      return role === 'alternative' || (displaced.has(m) && !(role && m.repertoires.some(r => targets.has(r.id))));
    });
  }

  set(move: MergedTreeMove, role: 'play' | 'alternative', answer: RoleAnswer): void {
    if (this.busy() || this.roleOf(move, answer) === role) return;
    const key = positionKey(answer.fen, answer.color), next = new Map<number, string>();
    for (const { id, moves } of forksOf(move, answer)) {
      const chosen = this.chosen(id, moves, key), now = chosen.length ? chosen : moves;
      if (now.includes(move.uci) === (role === 'play')) continue;
      const after = role === 'play' ? [...now, move.uci].slice(-MAX_CHOSEN) : now.filter(m => m !== move.uci).slice(0, MAX_CHOSEN);
      if (!after.length) { this.snackbar.info(this.translate.instant('repertoire.tree.role.needOne')); return; }
      next.set(id, after.length === moves.length ? '' : after.join(' '));
    }
    const before = this.decisions()!, all = { ...before };
    for (const [id, choice] of next) all[id] = { lines: before[id]?.lines ?? {}, choices: { ...before[id]?.choices, [key]: choice } };
    this.decisions.set(all);
    this.busy.set(true);
    forkJoin([...next].map(([id, choice]) => this.training.patchDecisions(id, { [key]: choice }))).subscribe({
      next: () => { this.busy.set(false); for (const id of next.keys()) updateRepertoireOfflineSettings(id, { decisions: all[id] }); },
      error: () => {
        this.busy.set(false);
        this.decisions.set(before);
        this.load();   // von mehreren Repertoires können einige schon gespeichert sein
        this.snackbar.warn(this.translate.instant('repertoire.decisions.saveFailed'));
      },
    });
  }
}
