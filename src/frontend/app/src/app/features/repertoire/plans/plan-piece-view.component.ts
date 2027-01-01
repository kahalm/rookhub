import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatChipsModule } from '@angular/material/chips';
import { TranslatePipe } from '@ngx-translate/core';
import { BoardArrow, ChessBoardComponent } from '../../../shared/pgn-viewer/chess-board.component';
import { EinkService } from '../../../core/eink.service';
import { SanPipe } from '../../../shared/chess/san.pipe';
import { CountPipe } from '../../../shared/format/count';
import { PLAN_COMPARE_MAX, PlanChapter, PlanRule, START_PLACEMENT } from './plans.models';
import { PieceOverview, PieceTarget, boardFen, ownOrigins, pieceOverview, spotOf, targetNote } from './plans.util';
import { PlanRuleComponent, sentenceParts } from './plan-rule.component';
import { PlanRuleActionsComponent } from './plan-rule-actions.component';
import { PlanRuleReasonsComponent } from './plan-rule-reasons.component';
import { PlanReasonsStore } from './plan-reasons.store';
import { PlanSavedStore } from './plan-saved.store';
import { PlanSpotCardComponent } from './plan-spot-card.component';

/** So viele Stellungen zeigt ein Zielfeld, bevor „Alle zeigen“ den Rest aufklappt. */
export const TARGET_PREVIEW = 4;

/**
 * Ansicht „Figur anklicken“: links die Grundstellung, eine eigene Figur wählen (am Brett oder in der Liste darunter);
 * Pfeile zeigen, wohin sie zum ersten Mal zieht und wie oft. Rechts je Zielfeld wann, die Merkregel dazu und die Stellungen.
 */
@Component({
  selector: 'app-plan-piece-view',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatChipsModule, TranslatePipe, ChessBoardComponent, SanPipe, CountPipe, PlanRuleComponent,
    PlanRuleReasonsComponent, PlanRuleActionsComponent, PlanSpotCardComponent],
  template: `
    <div class="two">
      <div class="left">
        <div class="start-board">
          <app-chess-board [fen]="startFen" [flipped]="chapter().color === 'b'" [arrows]="arrows()"
                           (squareSelect)="pick($event)" />
        </div>
        <mat-chip-listbox class="pieces" [attr.aria-label]="'plans.pieces.choose' | translate" (change)="pick($event.value)">
          @for (o of movers(); track o.origin) {
            <mat-chip-option [value]="o.origin" [selected]="o.origin === origin()">{{ pieceName(o) | translate: pieceParams(o) }}</mat-chip-option>
          }
        </mat-chip-listbox>
        <p class="hint">{{ (eink() ? 'plans.pieces.hintEink' : 'plans.pieces.hint') | translate }}</p>
      </div>

      <div class="info" aria-live="polite">
        @if (overview(); as ov) {
          <h2>{{ pieceName(ov) | translate: pieceParams(ov) }}</h2>
          <p class="meta rh-dots">
            @if (ov.firstCount > 0) {
              <span>{{ (ov.firstCount === 1 ? 'plans.pieces.firstInOne' : 'plans.pieces.firstIn') | translate: { count: ov.firstCount | count } }}</span>
            } @else {
              <span>{{ 'plans.pieces.never' | translate }}</span>
            }
            @if (ov.neverLines > 0 && ov.firstCount > 0) {
              <span>{{ 'plans.pieces.stays' | translate: { count: ov.neverLines | count, total: chapter().lines.length | count } }}</span>
            }
          </p>

          @if (ov.first.length > 1) {
            <button mat-button type="button" class="compare" (click)="compare.emit(compareMoves(ov))">{{ 'plans.view.compare' | translate }}</button>
          }

          @for (t of ov.first; track t.san + t.to) {
            <section class="target">
              <h3>{{ dots() }}{{ t.san | san }}</h3>
              <p class="meta rh-dots">
                <span>{{ (t.events.length === 1 ? 'plans.positionsOne' : 'plans.positions') | translate: { count: t.events.length | count } }}</span>
                <span>{{ (t.lines === 1 ? 'plans.linesOne' : 'plans.lines') | translate: { count: t.lines | count } }}</span>
                <span>{{ (t.minMove === t.maxMove ? 'plans.pieces.move' : 'plans.pieces.moveRange') | translate: { no: t.minMove, from: t.minMove, to: t.maxMove } }}</span>
              </p>
              @if (ruleFor(t); as r) {
                <app-plan-rule [rule]="r" [color]="chapter().color" [lineCount]="chapter().lines.length" [text]="saved?.get(r.key)?.text ?? null">
                  <div class="rule-tools"><app-plan-rule-actions [ruleKey]="r.key" [chapter]="chapter().chapter" />
                    <app-plan-rule-reasons [rules]="rulesFor(t)" [color]="chapter().color" /></div>
                </app-plan-rule>
              } @else {
                <div class="note">
                  @switch (note(ov, t)) {
                    @case ('only') {
                      <b>@for (p of parts('plans.pieces.only' | translate); track $index) {@if (p.slot) {<span>{{ dots() }}{{ t.san | san }}</span>} @else {<span>{{ p.text }}</span>}}</b>
                      <span>{{ 'plans.pieces.onlyWhy' | translate }}</span>
                    }
                    @case ('usual') { {{ 'plans.pieces.usual' | translate }} }
                    @case ('capture') { {{ 'plans.pieces.capture' | translate }} }
                    @case ('single') { {{ 'plans.pieces.single' | translate }} }
                    @default { {{ 'plans.pieces.none' | translate }} }
                  }
                </div>
              }
              <div class="cards">
                @for (e of shown(t); track e.lines[0] + ':' + e.ply) {
                  <app-plan-spot-card [chapter]="chapter()" [spot]="spot(e)" />
                }
              </div>
              @if (t.events.length > preview) {
                <button mat-button type="button" class="more" [attr.aria-expanded]="isOpen(t)" (click)="toggle(t)">
                  {{ isOpen(t) ? ('common.showLess' | translate) : ('plans.pieces.showAll' | translate: { count: t.events.length | count }) }}
                </button>
              }
            </section>
          }

          @if (ov.later.length) {
            <section class="target">
              <h3>{{ 'plans.pieces.later' | translate }}</h3>
              <ul class="later">
                @for (t of ov.later; track t.from + t.to + t.san) {
                  <li class="rh-dots"><span>{{ t.from }} → {{ dots() }}{{ t.san | san }}</span><span>{{ t.events.length | count }}</span></li>
                }
              </ul>
            </section>
          }
        }
      </div>
    </div>
  `,
  styles: [`
    .two { display: grid; grid-template-columns: minmax(280px, 420px) minmax(0, 1fr); gap: 24px; align-items: start; }
    .left { position: sticky; top: 8px; min-width: 0; }
    .start-board { width: 100%; aspect-ratio: 1; }
    .start-board app-chess-board { display: block; width: 100%; }
    /* Gewählt wird am Brett. Die Liste ist der Weg für Tastatur und Vorleser: unsichtbar, bis sie den Fokus hat. */
    .pieces { margin-top: 10px; }
    .pieces:not(:focus-within) { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden;
      clip-path: inset(50%); white-space: nowrap; }
    .hint, .meta { margin: 6px 0 0; font-size: 13px; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    button.compare { margin-left: -8px; padding-left: 8px; }
    .info { min-width: 0; }
    h2 { margin: 0; font-size: 1.25rem; }
    h3 { margin: 0; font-size: 1.125rem; }
    .target { margin-top: 20px; }
    .note {
      display: flex; flex-direction: column; gap: 2px; margin: 8px 0; padding: 10px 12px; border-radius: 8px;
      border-left: 4px solid var(--mat-sys-outline-variant); background: var(--mat-sys-surface-container);
    }
    .rule-tools { display: flex; flex-wrap: wrap; align-items: center; margin: 4px 0 -8px -12px; }
    .rule-tools:empty { display: none; }
    .note > span { font-size: 13px; color: color-mix(in srgb, var(--rh-ink) 65%, transparent); }
    .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 199px)); gap: 10px; margin-top: 8px; }
    .more { margin-top: 4px; }
    .later { list-style: none; margin: 8px 0 0; padding: 0; display: flex; flex-wrap: wrap; gap: 6px; }
    .later li {
      padding: 2px 10px; border-radius: 999px; font-size: 13px;
      background: color-mix(in srgb, currentColor 10%, transparent);
    }
    @media (max-width: 899.98px) {
      .two { grid-template-columns: 1fr; gap: 12px; }
      .left { position: static; max-width: 360px; margin: 0 auto; width: 100%; }
    }
    @media (max-width: 599.98px) { .cards { grid-template-columns: repeat(2, minmax(0, 199px)); } }
  `],
})
export class PlanPieceViewComponent {
  readonly chapter = input.required<PlanChapter>();
  /** Reglerstellung „mehr / weniger Vorschläge“. */
  readonly level = input(0);
  /** „Züge vergleichen“: die ersten Züge der gewählten Figur (englische SAN), höchstens vier. */
  readonly compare = output<string[]>();

  readonly startFen = boardFen(START_PLACEMENT);
  readonly preview = TARGET_PREVIEW;
  readonly parts = sentenceParts;
  readonly spot = spotOf;
  readonly note = targetNote;

  protected readonly saved = inject(PlanSavedStore, { optional: true });
  /** Im E-Ink-Modus sind die Pfeile schwarz, spätere Züge gestrichelt (_eink.scss): der Satz nennt dann Stricharten statt Farben. */
  protected readonly eink = inject(EinkService).enabled;
  private readonly chosen = signal<string | null>(null);
  private readonly open = signal<ReadonlySet<string>>(new Set());
  private readonly reasons = inject(PlanReasonsStore);

  /** Alle eigenen Figuren, die im Kapitel ziehen, in Brettreihenfolge. */
  readonly movers = computed(() => {
    const c = this.chapter();
    return ownOrigins(c.color).map(o => pieceOverview(c, o)).filter(o => o.firstCount > 0);
  });

  /** Gewählt, sonst die Figur mit den meisten verschiedenen ersten Feldern: dort steht am ehesten eine Regel. */
  readonly origin = computed(() => {
    const movers = this.movers();
    const chosen = this.chosen();
    if (chosen && ownOrigins(this.chapter().color).includes(chosen)) return chosen;
    return [...movers].sort((a, b) => b.first.length - a.first.length || b.firstCount - a.firstCount)[0]?.origin ?? null;
  });

  readonly overview = computed<PieceOverview | null>(() => {
    const o = this.origin();
    return o ? pieceOverview(this.chapter(), o) : null;
  });

  readonly dots = computed(() => this.chapter().color === 'b' ? '…' : '');

  /** Blau: erster Zug je Zielfeld mit der Zahl der Stellungen, Stärke nach Anteil. Gelb: bis zu fünf spätere Züge. */
  readonly arrows = computed<BoardArrow[]>(() => {
    const ov = this.overview();
    if (!ov) return [];
    const later = ov.later.slice(0, 5).map(t => ({ from: t.from, to: t.to, brush: 'yellow', lineWidth: 5 }));
    const first = [...ov.first].reverse().map(t => ({
      from: ov.origin, to: t.to, brush: 'blue', lineWidth: 5 + Math.round(9 * t.events.length / ov.firstCount),
      label: String(t.events.length),
    }));
    return [...later, ...first, { from: ov.origin, to: ov.origin, brush: 'blue' }];
  });

  pick(square: string | null | undefined): void {
    if (square && ownOrigins(this.chapter().color).includes(square)) this.chosen.set(square);
  }

  pieceName(o: { piece: string }): string { return 'plans.piece.' + o.piece; }
  pieceParams(o: { origin: string }): Record<string, string> { return { square: o.origin, file: o.origin[0] }; }

  /** Die Regeln zu diesem Zielfeld: nur die übernommene (auch unter der Reglerstellung), sonst alle, die bei der
   * Reglerstellung gelten und nicht verworfen sind. */
  rulesFor(t: PieceTarget): PlanRule[] {
    const origin = this.origin();
    const mine = this.chapter().rules.filter(r => r.kind === 'where' && r.origin === origin && r.san === t.san);
    const kept = this.saved?.keptFor(`w|${origin}|${t.san}`)?.rule;
    return kept ? [kept] : mine.filter(r => r.level <= this.level() && !this.saved?.isDismissed(r.key));
  }

  /** Die gezeigte: mit den angekreuzten Begründungen, sonst die beste. */
  ruleFor(t: PieceTarget): PlanRule | null {
    const rules = this.rulesFor(t);
    return rules.length ? this.reasons.shown(rules).rule : null;
  }

  isOpen(t: PieceTarget): boolean { return this.open().has(this.origin() + t.san); }

  toggle(t: PieceTarget): void {
    const next = new Set(this.open());
    const key = this.origin() + t.san;
    if (!next.delete(key)) next.add(key);
    this.open.set(next);
  }

  shown(t: PieceTarget) { return this.isOpen(t) ? t.events : t.events.slice(0, TARGET_PREVIEW); }

  compareMoves(ov: PieceOverview): string[] {
    return [...new Set(ov.first.map(t => t.san))].slice(0, PLAN_COMPARE_MAX);
  }
}
