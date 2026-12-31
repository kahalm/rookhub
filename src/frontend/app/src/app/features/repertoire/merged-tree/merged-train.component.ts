import { ShortcutId, shortcutOf } from '../../../shared/shortcuts/shortcuts';
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, DestroyRef, HostListener, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NgTemplateOutlet } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { firstValueFrom, timeout } from 'rxjs';
import { MergedTreeResult, RepertoireScope, RepertoireService } from '../../../core/repertoire.service';
import { localizeSan } from '../../../shared/chess/keyboard-move.util';
import { spokenNotation } from '../../../shared/chess/san-notation';
import { IconLabelDirective } from '../../../shared/icon-label/icon-label.directive';
import { AdvanceKey, isBoardHotkey } from '../../../shared/keyboard.util';
import { LoadErrorComponent } from '../../../shared/load-error/load-error.component';
import { LoadingSpinnerComponent } from '../../../shared/loading-spinner/loading-spinner.component';
import { ChessBoardComponent, UserBoardMove } from '../../../shared/pgn-viewer/chess-board.component';
import { START_FEN } from '../../../shared/pgn-viewer/pgn-parser';
import { GameCheckService } from '../game-check/game-check.service';
import { LIST_TIMEOUT_MS } from '../position-repertoires.component';
import { MergedTrainMistake, MergedTrainSession } from './merged-train-session';
import { MergedTreePrefsService } from './merged-tree-prefs.service';
import { DEFAULT_SCOPE, isStart, movesParam, parseColor, parseOnly, replayMoves } from './merged-tree.util';
import { TreeRolesService } from './tree-roles.service';
import { TREE_NARROW, TreeFrameBarDirective, useTreeFrame } from './tree-frame';

/**
 * „Stellungen üben“ `/repertoires/tree/train?moves=…&color=…` (C-005): ab der Stellung des Gesamtbaums quer durch alle
 * gewählten Repertoires. Farbe und Auswahl sind dieselben wie dort. Die Seite schreibt keinen Lernstand — sie fragt nur
 * den Baum ab; den Ablauf führt {@link MergedTrainSession}.
 *
 * Unter `/repertoires/check/train` fragt sie stattdessen die Stellungen ab, an denen die eigenen Partien abgewichen sind
 * („Diese Stellen wiederholen“, {@link GameCheckService.reviewFens}).
 */
@Component({
  selector: 'app-merged-train',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink, MatButtonModule, MatIconModule, TranslatePipe, IconLabelDirective, LoadErrorComponent, LoadingSpinnerComponent,
    ChessBoardComponent, NgTemplateOutlet, TreeFrameBarDirective,
  ],
  providers: [MergedTreePrefsService, TreeRolesService],
  templateUrl: './merged-train.component.html',
  styleUrls: ['./merged-train.component.scss'],
  host: { '[class.frame]': 'mobile()' },
})
export class MergedTrainComponent implements OnInit {
  private readonly api = inject(RepertoireService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly gameCheck = inject(GameCheckService);
  private readonly translate = inject(TranslateService);
  private readonly prefs = inject(MergedTreePrefsService);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly destroyRef = inject(DestroyRef);

  readonly scope = signal<RepertoireScope | null>(null);
  /** Gewählte Repertoires, die noch nicht im Stellungsindex stehen. Bleibt stehen: gemerkte Antworten sind ohne sie. */
  readonly pending = signal(0);
  /** Antwort zur Startstellung, für den Grund des Leerzustands. */
  private startAnswer: MergedTreeResult | null = null;
  /** Letzter Ladefehler, für die Ursache in `app-load-error`. */
  failure: unknown = null;
  readonly session = new MergedTrainSession(fen => this.load(fen), () => this.cdr.markForCheck());
  /** „Diese Stellen wiederholen“ aus „Partien prüfen“. */
  readonly fromCheck = this.route.snapshot.data['positions'] === 'gameCheck';
  /** Zugpfad bis zur Startstellung, für den Weg zurück in den Baum. */
  private moves: string | null = null;
  private readonly advanceKey = new AdvanceKey();
  /** Unter 600 px: fester Rahmen wie im Gesamtbaum, die Aktionen stehen in der Leiste unten. */
  readonly mobile = inject(TREE_NARROW);

  constructor() {
    useTreeFrame(this.mobile);
    const roles = inject(TreeRolesService);
    roles.load();
    this.session.resting = (result, color, fen) => roles.resting({ result, color, fen });
  }

  ngOnInit(): void {
    this.destroyRef.onDestroy(() => this.session.dispose());
    const positions = this.fromCheck ? this.gameCheck.reviewFens : null;
    // Nach dem Neuladen gibt es kein Ergebnis mehr: zurück zur Prüfung.
    if (positions && !positions.length) { void this.router.navigate(['/repertoires/check'], { replaceUrl: true }); return; }
    const query = this.route.snapshot.queryParamMap;
    const steps = replayMoves(query.get('moves'));
    this.moves = movesParam(steps.map(s => s.san)) || null;
    const urlColor = parseColor(query.get('color')), only = parseOnly(query.get('only'));
    this.prefs.load().pipe(takeUntilDestroyed(this.destroyRef)).subscribe(saved => {
      const base = saved ?? DEFAULT_SCOPE;
      const scope = { ...base, ...(urlColor && { color: urlColor }), ...(only && { only }) };
      this.scope.set(scope);
      if (positions) { this.session.startWith(positions); return; }
      const last = steps.at(-1);
      this.session.start(last?.fen ?? START_FEN, scope.color, last && [last.from as 'a1', last.to as 'a1']);
    });
  }

  private load(fen: string): Promise<MergedTreeResult> {
    return firstValueFrom(this.api.mergedTree(fen, { ...this.scope()!, color: this.session.color }).pipe(timeout(LIST_TIMEOUT_MS))).then(
      result => {
        this.startAnswer ??= result;
        const pending = result.repertoires.filter(r => r.selected && r.pending).length;
        if (pending > this.pending()) this.pending.set(pending);
        return result;
      },
      error => { this.failure = error; throw error; },
    );
  }

  get backLink(): string { return this.fromCheck ? '/repertoires/check' : '/repertoires/tree'; }
  get backLabel(): string { return this.fromCheck ? 'repertoire.gameCheck.back' : 'repertoire.mergedTree.train.back'; }

  get treeQuery(): { moves: string | null; color: string | null; only: string | null } {
    if (this.fromCheck) return { moves: null, color: null, only: null };
    return { moves: this.moves, color: this.scope()?.color ?? null, only: this.scope()?.only?.join(',') ?? null };
  }

  /** Warum es an der Startstellung nichts zu üben gibt; `null`, solange noch Repertoires eingelesen werden. */
  get emptyKey(): string | null {
    const answer = this.startAnswer;
    if (!answer || this.pending() > 0) return null;
    if (!answer.repertoires.length) return 'repertoire.mergedTree.noRepertoires';
    if (!answer.repertoires.some(r => r.selected)) return 'repertoire.mergedTree.noneSelected';
    if (isStart(this.session.fen) && !answer.moves.length)
      return this.session.color === 'w' ? 'repertoire.mergedTree.noLinesWhite' : 'repertoire.mergedTree.noLinesBlack';
    return 'repertoire.mergedTree.train.nothingHere';
  }

  san(moves: readonly string[]): string {
    return moves.map(m => localizeSan(m, this.translate.currentLang())).join(', ');
  }

  /** Wie {@link san}, für die Lösung unter `role="status"`. */
  spokenSan(moves: readonly string[]): string {
    return moves.map(m => localizeSan(m, this.translate.currentLang(), spokenNotation())).join(', ');
  }

  moveLabel(mistake: MergedTrainMistake): string {
    const parts = mistake.fen.split(' ');
    return parts[5] + (parts[1] === 'w' ? '.' : '…');
  }

  analysisQuery(mistake: MergedTrainMistake): { fen: string; orientation: 'white' | 'black' } {
    return { fen: mistake.fen, orientation: mistake.fen.split(' ')[1] === 'w' ? 'white' : 'black' };
  }

  onBoardMove(move: UserBoardMove): void { this.session.onMove(move.from, move.to, move.promotion); }

  /** Leertaste/Enter = weiter bzw. nochmal, einmal je Tastendruck. Hat ein Knopf oder Link den Fokus, gilt dessen Aktion. */
  shortcuts(): ShortcutId[] { return ['advance']; }

  @HostListener('window:keydown', ['$event'])
  onKeyDown(event: KeyboardEvent): void {
    if (shortcutOf(event) !== 'advance') return;
    if (this.advanceKey.isRepeat(event)) return;
    if (!isBoardHotkey(event) || (event.target as Partial<Element> | null)?.closest?.('button, a')) return;
    this.advanceKey.press(event, () => this.session.tap());
  }
}
