import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, untracked, viewChildren } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Subject, catchError, forkJoin, of, startWith, switchMap } from 'rxjs';
import { SnackbarService } from '../../../core/snackbar.service';
import { SanPipe } from '../../../shared/chess/san.pipe';
import { ConfirmService } from '../../../shared/confirm-dialog/confirm-dialog.component';
import { IconLabelDirective } from '../../../shared/icon-label/icon-label.directive';
import { isBoardHotkey } from '../../../shared/keyboard.util';
import { ShortcutId, shortcutOf } from '../../../shared/shortcuts/shortcuts';
import { PHONE_QUERY, mediaSignal } from '../../../shared/layout/wide-media';
import { LoadErrorComponent } from '../../../shared/load-error/load-error.component';
import { LoadingSpinnerComponent } from '../../../shared/loading-spinner/loading-spinner.component';
import { ChessBoardComponent } from '../../../shared/pgn-viewer/chess-board.component';
import { ParsedGame, exceedsSyncLimits, parsePgnTextWithSource } from '../../../shared/pgn-viewer/pgn-parser';
import { parsePgnTextParallel } from '../../../shared/pgn-viewer/pgn-parse-pool';
import { ReadingCursor } from '../../../shared/reading/reading-cursor';
import { readingKey, readingShortcuts } from '../../../shared/reading/reading-keys';
import { TrainColor, chapterColorsOf, mergeChapterColorsFromServer, storeRepertoireColor } from '../../../shared/repertoire/repertoire-color.util';
import { StockfishService } from '../../puzzles/stockfish.service';
import { splitLineComment } from '../reading-comment.util';
import { uniqueLines } from '../learn-chapters';
import { isInfoLineGame } from '../repertoire-info-line.util';
import { prettyMoveLabel } from '../repertoire-move-format.util';
import { updateRepertoireOfflineSettings } from '../repertoire-offline.util';
import { lineKeyOf } from '../repertoire-trainer-queue.util';
import { LineStateDto, RepertoireTrainingService, SrConfigDto } from '../repertoire-training.service';
import { ForkOptionComponent } from './fork-option.component';
import { DecisionScope, Fork, ForkOption, NO_DECISIONS, RepertoireDecisions, chosenMoves, forkSuperseded, repertoireForks } from './repertoire-decisions';

interface Loaded {
  name: string | null;
  lines: ParsedGame[];
  colorOf: (line: ParsedGame) => TrainColor;
  rawOf: (line: ParsedGame) => string | undefined;
  forks: Fork[];
  learned: ReadonlySet<string>;
}
interface Row { fork: Fork; fen: string; flipped: boolean; path: string; moves: { option: ForkOption; label: string; off: boolean; best: boolean }[] }
type Group = 'undecided' | 'decided' | 'superseded';

const EVAL_DEPTH = 16;

/**
 * „Entscheidungen“ `/repertoires/:id/decisions` (#88): wo das Repertoire mehrere eigene Züge hat, sich vergleichen und festlegen, was man
 * spielt. `?at=` = eine Stellung im Vergleich, `?from=learn` = der Weg zurück führt zum Lernen. Ohne Wahl ändert sich am Training nichts.
 */
@Component({
  selector: 'app-repertoire-decisions',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MatButtonModule, MatIconModule, TranslatePipe, SanPipe, IconLabelDirective, LoadErrorComponent, LoadingSpinnerComponent, ChessBoardComponent, ForkOptionComponent],
  templateUrl: './repertoire-decisions.component.html',
  styleUrl: './repertoire-decisions.component.scss',
  host: { '[class.comparing]': '!!fork()', '[class.phone]': 'phone()', '(window:keydown)': 'onKey($event)' },
})
export class RepertoireDecisionsComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly training = inject(RepertoireTrainingService);
  private readonly stockfish = inject(StockfishService);
  private readonly snackbar = inject(SnackbarService);
  private readonly confirm = inject(ConfirmService);
  private readonly translate = inject(TranslateService);
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly repertoireId = Number(this.route.snapshot.paramMap.get('id')) || 0;
  private readonly query = toSignal(this.route.queryParamMap, { initialValue: this.route.snapshot.queryParamMap });
  readonly fromLearn = computed(() => this.query().get('from') === 'learn');
  readonly phone = mediaSignal(PHONE_QUERY);

  readonly data = signal<Loaded | null>(null);
  readonly error = signal<unknown>(null);
  readonly decisions = signal<RepertoireDecisions>(NO_DECISIONS);
  readonly saving = signal(false);
  private readonly reload = new Subject<void>();

  readonly scope = computed(() => this.scopeFor(this.decisions()));
  readonly fork = computed(() => this.data()?.forks.find(f => f.key === this.query().get('at')) ?? null);

  readonly groups = computed(() => {
    const out: Record<Group, Row[]> = { undecided: [], decided: [], superseded: [] };
    for (const fork of this.data()?.forks ?? []) out[this.groupOf(fork)].push(this.row(fork));
    return (['undecided', 'decided', 'superseded'] as const).map(id => ({ id, rows: out[id] })).filter(g => g.rows.length);
  });
  readonly undecided = computed(() => this.groups().find(g => g.id === 'undecided')?.rows.map(r => r.fork) ?? []);
  readonly recommended = computed(() => this.undecided().filter(f => f.recommended));
  readonly counts = computed(() => {
    const lines = this.data()?.lines ?? [], starts = lines.map(l => this.scope().startOf(l));
    return { lines: lines.length, rest: starts.filter(s => s === null).length, later: starts.filter(s => !!s).length };
  });

  // ===== Vergleich =====
  readonly cursors = computed(() => this.fork()?.options.map(() => new ReadingCursor()) ?? []);
  readonly front = signal(0);
  readonly choice = computed(() => { const f = this.fork(); return f ? this.decisions().choices[f.key] : undefined; });
  private readonly chosen = computed(() => chosenMoves(this.choice()));
  readonly path = computed(() => { const f = this.fork(); return f ? pathOf(f) : ''; });
  readonly evaluations = signal<readonly (string | null)[]>([]);
  /** Was die Wahl hier bewirkt: Linien der anderen Züge, die ruhen bzw. später beginnen. */
  readonly effect = computed(() => {
    const lines = new Set(this.fork()?.options.filter(o => !this.chosen().includes(o.move)).flatMap(o => o.lines.map(l => l.line)));
    const starts = [...lines].map(l => this.scope().startOf(l));
    return { rest: starts.filter(s => s === null).length, later: starts.filter(s => !!s).length };
  });
  /** Die nächste Stellung ohne Entscheidung, in der Reihenfolge der Liste; ist alles entschieden, die nächste entschiedene. */
  readonly next = computed(() => {
    const all = this.data()?.forks ?? [], open = this.undecided(), at = this.fork() ? all.indexOf(this.fork()!) : -1;
    const decided = this.groups().find(g => g.id === 'decided')?.rows.map(r => r.fork) ?? [];
    return open.find(f => all.indexOf(f) > at) ?? open.find(f => f !== this.fork()) ?? decided.find(f => all.indexOf(f) > at) ?? null;
  });
  private readonly tabs = viewChildren<ElementRef<HTMLButtonElement>>('tab');

  constructor() {
    this.reload.pipe(startWith(undefined), switchMap(() => {
      this.error.set(null);
      return forkJoin({
        pgn: this.training.getPgn(this.repertoireId), states: this.training.getLineStates(this.repertoireId),
        config: this.training.getConfig(this.repertoireId), name: this.training.getRepertoireName(this.repertoireId).pipe(catchError(() => of(null))),
      }).pipe(switchMap(r => this.build(r.pgn, r.states, r.config, r.name)), catchError(e => { this.error.set(e ?? true); return of(null); }));
    }), takeUntilDestroyed()).subscribe(d => { if (d) this.data.set(d); });

    effect(onCleanup => {
      const fork = this.fork();
      let stale = false;
      onCleanup(() => { stale = true; });
      untracked(() => { this.front.set(0); this.evaluations.set(fork?.options.map(() => null) ?? []); });
      if (!fork) return;
      void (async () => {
        for (let i = 0; i < fork.options.length && !stale; i++) {
          const { line, ply } = fork.options[i].lines[0];
          const value = await this.stockfish.getEval(line.fens[ply + 1], EVAL_DEPTH).catch(() => '');
          if (!stale) this.evaluations.update(all => all.map((v, j) => (j === i ? value : v)));
        }
      })();
    });
  }

  retry(): void { this.reload.next(); }

  private async build(pgn: string, states: LineStateDto[], config: SrConfigDto, name: string | null): Promise<Loaded> {
    const parsed = (exceedsSyncLimits(pgn) ? await parsePgnTextParallel(pgn) : parsePgnTextWithSource(pgn)).filter(p => !isInfoLineGame(p.raw));
    storeRepertoireColor(this.repertoireId, config.repertoireColor);
    mergeChapterColorsFromServer(this.repertoireId, config.chapterColors);
    const raw = new Map(parsed.map(p => [p.game, p.raw] as const)), all = parsed.map(p => p.game);
    const colors = chapterColorsOf(this.repertoireId, all), colorOf = (l: ParsedGame): TrainColor => colors.get((l.headers['Black'] || '').trim()) ?? 'w';
    const lines = uniqueLines(all, colorOf);
    this.decisions.set(config.decisions ?? NO_DECISIONS);
    return { name, lines, colorOf, rawOf: l => raw.get(l), forks: repertoireForks(lines, colorOf), learned: new Set(states.filter(s => s.inPool).map(s => s.lineKey)) };
  }

  readonly isLearned = (line: ParsedGame): boolean => !!this.data()?.learned.has(lineKeyOf(line));

  private scopeFor(decisions: RepertoireDecisions): DecisionScope {
    const d = this.data();
    return new DecisionScope(d?.forks ?? [], d?.colorOf ?? (() => 'w'), decisions);
  }

  private groupOf(fork: Fork): Group {
    const choices = { ...this.decisions().choices }, decided = fork.key in choices;
    delete choices[fork.key];
    if (forkSuperseded(fork, this.scopeFor({ ...this.decisions(), choices }))) return 'superseded';
    return decided ? 'decided' : 'undecided';
  }

  private row(fork: Fork): Row {
    const { line, ply } = fork.options[0].lines[0], chosen = chosenMoves(this.decisions().choices[fork.key]);
    return {
      fork, fen: line.fens[ply], flipped: fork.color === 'b', path: pathOf(fork, 8),
      moves: fork.options.map(option => ({ option, label: labelOf(option), off: chosen.length > 0 && !chosen.includes(option.move), best: fork.recommended?.move === option.move })),
    };
  }

  stateOf(option: ForkOption): 'chosen' | 'other' | 'open' {
    return !this.choice() ? 'open' : this.chosen().includes(option.move) ? 'chosen' : 'other';
  }
  labelOf(option: ForkOption): string { return labelOf(option); }
  get chosenLabel(): string { return this.fork()?.options.filter(o => this.chosen().includes(o.move)).map(labelOf).join(', ') ?? ''; }

  open(fork: Fork | null): void {
    void this.router.navigate([], { relativeTo: this.route, queryParams: { at: fork?.key ?? null }, queryParamsHandling: 'merge' });
  }

  /** `null` = wieder offen, leer = alle lernen. */
  choose(move: string | null): void {
    const fork = this.fork(), { choices, lines } = this.decisions();
    if (!fork) return;
    const next = { ...choices }, kept = { ...lines };
    if (move === null) delete next[fork.key]; else next[fork.key] = move;
    // Einzelne Ausnahmen gehörten zur vorigen Wahl.
    for (const o of fork.options) for (const l of o.lines) delete kept[lineKeyOf(l.line)];
    this.save({ choices: next, lines: kept });
  }

  keepLine(line: ParsedGame, learn: boolean): void {
    const { choices, lines } = this.decisions(), key = lineKeyOf(line), without = { ...lines };
    delete without[key];
    // Was die Wahl von selbst ergibt, braucht keine Ausnahme.
    const same = this.scopeFor({ choices, lines: without }).rests(line) !== learn;
    this.save({ choices, lines: same ? without : { ...without, [key]: learn } });
  }

  takeRecommended(): void {
    const { choices, lines } = this.decisions();
    this.save({ choices: { ...choices, ...Object.fromEntries(this.recommended().map(f => [f.key, f.recommended!.move])) }, lines });
  }

  clearAll(): void {
    this.confirm.ask('repertoire.decisions.clearConfirm', undefined, { confirm: this.translate.instant('repertoire.decisions.clear') })
      .subscribe(yes => { if (yes) this.save(NO_DECISIONS); });
  }

  private save(next: RepertoireDecisions): void {
    if (this.saving()) return;
    const before = this.decisions();
    this.decisions.set(next);
    this.saving.set(true);
    this.training.setDecisions(this.repertoireId, next).subscribe({
      next: () => { this.saving.set(false); updateRepertoireOfflineSettings(this.repertoireId, { decisions: next }); },
      error: () => {
        this.saving.set(false);
        this.decisions.set(before);
        this.snackbar.warn(this.translate.instant('repertoire.decisions.saveFailed'));
      },
    });
  }

  shortcuts(): ShortcutId[] {
    const cursor = this.cursors()[this.front()];
    return cursor ? readingShortcuts(cursor, splitLineComment) : [];
  }

  onKey(e: KeyboardEvent): void {
    const cursor = this.cursors()[this.front()];
    if (!cursor || !isBoardHotkey(e, this.element.nativeElement) || (e.target as Element | null)?.closest?.('[role=tablist], mat-select')) return;
    if (readingKey(shortcutOf(e), cursor, splitLineComment)) e.preventDefault();
  }

  tabKey(e: KeyboardEvent, i: number): void {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0, n = this.tabs().length;
    if (!step) return;
    e.preventDefault();
    this.front.set((i + step + n) % n);
    this.tabs()[this.front()].nativeElement.focus();
  }
}

function labelOf(option: ForkOption): string {
  const { line, ply } = option.lines[0];
  return prettyMoveLabel(line.fens[0], option.san, ply);
}

/** Die Züge bis zur Stellung, höchstens die letzten `max`. */
function pathOf(fork: Fork, max = Infinity): string {
  const { line, ply } = fork.options[0].lines[0], from = Math.max(0, ply - max);
  const text = line.moves.slice(from, ply).map((m, i) => {
    const label = prettyMoveLabel(line.fens[0], m.san, from + i);
    return i === 0 || label.includes('.') ? label : m.san;
  }).join(' ');
  return (from ? '… ' : '') + text;
}
