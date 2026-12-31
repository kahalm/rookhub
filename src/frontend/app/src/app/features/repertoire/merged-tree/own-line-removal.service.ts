import { Injectable, inject, signal } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { EMPTY, Observable, Subject, filter, finalize, switchMap } from 'rxjs';
import { apiErrorText } from '../../../core/api-error';
import { MergedTreeMove, MergedTreeResult, OwnLinesUndo, RepertoireService } from '../../../core/repertoire.service';
import { SnackbarService } from '../../../core/snackbar.service';
import { ConfirmService } from '../../../shared/confirm-dialog/confirm-dialog.component';
import { LatestRequest } from '../../../shared/latest-request.util';
import { localizeSan } from '../../../shared/chess/keyboard-move.util';
import { spokenNotation } from '../../../shared/chess/san-notation';
import type { TrainColor } from '../../../shared/repertoire/repertoire-color.util';
import { canonSan } from '../repertoire-tree-arrows.util';

/** So lange steht „Rückgängig“ nach dem Entfernen. */
export const UNDO_SNACKBAR_MS = 10000;

/** Eine schon verlassene Seite hat eigene Linien oder das Schreibziel geändert: eine offene lädt neu. */
@Injectable({ providedIn: 'root' })
export class OwnLinesChangedService { readonly changed = new Subject<void>(); }

export interface OwnLineRemoval {
  targetId: number;
  name: string;
  color: TrainColor;
  /** Zugpfad ab der Grundstellung; der letzte Zug und alles dahinter wird entfernt. */
  moves: readonly string[];
}

/**
 * „Aus meinem Repertoire entfernen“: ob der Zug zur gezeigten Stellung dem Schreibziel gehört, sagt erst die Antwort zur
 * Stellung DAVOR — sie wird hier gehalten. Danach Probelauf → Rückfrage → Löschen → Snackbar mit „Rückgängig“.
 */
@Injectable()
export class OwnLineRemovalService {
  private readonly api = inject(RepertoireService);
  private readonly confirm = inject(ConfirmService);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);

  readonly busy = signal(false);
  private readonly parent = signal<{ key: string; result: MergedTreeResult } | null>(null);
  private readonly request = new LatestRequest();

  /** `known` = schon gemerkte Antwort, sonst wird gefragt. Scheitert das still: dann fehlt nur der Knopf. */
  loadParent(key: string, known: MergedTreeResult | undefined, fetch: () => Observable<MergedTreeResult>): void {
    this.request.cancel();
    const set = (result: MergedTreeResult) => this.parent.set({ key, result });
    if (known) set(known);
    else this.request.run(fetch(), { next: set, error: () => this.parent.set(null) });
  }

  /** Der Zug `san`, wie ihn die Antwort zur Stellung davor kennt. */
  parentMove(key: string, san: string): MergedTreeMove | null {
    const parent = this.parent();
    if (parent?.key !== key) return null;
    return parent.result.moves.find(m => canonSan(m.san) === canonSan(san)) ?? null;
  }

  /** Alles Gehaltene ist überholt. */
  clear(): void {
    this.request.cancel();
    this.parent.set(null);
  }

  /**
   * `stillThere`: steht die Seite noch dort, wo geklickt wurde? Sonst wird weder gefragt noch gelöscht.
   * `changed`: die eigene Datei ist (womöglich) eine andere, der Baum muss neu geladen werden.
   */
  remove(req: OwnLineRemoval, stillThere: () => boolean, changed: (what: 'removed' | 'restored' | 'stale') => void): void {
    if (this.busy()) return;
    this.busy.set(true);
    const body = { moves: req.moves, color: req.color };
    this.api.removeOwnLine(req.targetId, body, { dryRun: true }).pipe(
      filter(stillThere),
      switchMap(({ removedLines }) => this.confirm.ask(
        removedLines === 1 ? 'repertoire.mergedTree.removeAskOne' : 'repertoire.mergedTree.removeAsk',
        { count: removedLines, name: req.name, san: localizeSan(req.moves.at(-1)!, this.translate.currentLang(), spokenNotation()) },
        { confirm: this.translate.instant('common.remove') },
      )),
      switchMap(ok => (ok && stillThere() ? this.api.removeOwnLine(req.targetId, body) : EMPTY)),
      finalize(() => this.busy.set(false)),
    ).subscribe({
      next: ({ undo }) => {
        changed('removed');
        this.snackbar.show(this.translate.instant('repertoire.mergedTree.removed', { name: req.name }),
          { action: 'common.undo', duration: UNDO_SNACKBAR_MS })
          .onAction().subscribe(() => this.restore(req.targetId, undo, changed));
      },
      error: err => this.failed(err, 'repertoire.mergedTree.removeFailed', changed),
    });
  }

  private restore(targetId: number, undo: OwnLinesUndo, changed: (what: 'restored' | 'stale') => void): void {
    this.api.restoreOwnLines(targetId, undo).subscribe({
      next: () => {
        this.snackbar.quick(this.translate.instant('repertoire.mergedTree.restored'));
        changed('restored');
      },
      error: err => this.failed(err, 'repertoire.mergedTree.restoreFailed', changed),
    });
  }

  /** 409 = der Server kennt einen anderen Stand als die Seite. */
  private failed(err: unknown, fallbackKey: string, changed: (what: 'stale') => void): void {
    this.snackbar.warn(apiErrorText(err, this.translate, fallbackKey));
    if ((err as { status?: number } | null)?.status === 409) changed('stale');
  }
}
