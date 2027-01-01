import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { TranslatePipe } from '@ngx-translate/core';
import { SanPipe } from '../../../shared/chess/san.pipe';
import { CountPipe } from '../../../shared/format/count';
import { LoadErrorComponent } from '../../../shared/load-error/load-error.component';
import { PLAN_COMPARE_MAX, PLAN_COMPARE_MIN, PlanChapter, PlanCompare, PlanCompareColumn, PlanCompareRow } from './plans.models';
import { RepertoirePlansService } from './plans.service';
import { PlanRuleComponent } from './plan-rule.component';
import { PlanSpotCardComponent } from './plan-spot-card.component';
import { defaultComparison, featureText, moveGroups } from './plans.util';

const PREVIEW = 4;
const ROWS_PREVIEW = 8;

/**
 * Ansicht „Züge vergleichen“: zwei bis vier eigene Züge in Spalten, darüber die Merkmale, in denen sich die Stellungen
 * davor unterscheiden. Ohne Auswahl stehen die zwei häufigsten ersten Züge der Figur, die am öftesten verschieden zieht.
 */
@Component({
  selector: 'app-plan-compare-view',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatFormFieldModule, MatProgressBarModule, MatSelectModule, TranslatePipe, SanPipe, CountPipe,
    LoadErrorComponent, PlanRuleComponent, PlanSpotCardComponent],
  template: `
    <mat-form-field class="choose" appearance="outline" subscriptSizing="dynamic">
      <mat-label>{{ 'plans.compare.choose' | translate }}</mat-label>
      <mat-select multiple [value]="selected()" (selectionChange)="movesChange.emit($event.value)">
        <mat-select-trigger>
          @for (m of selected(); track m) { <span class="chosen">{{ dots() }}{{ m | san }}</span> }
        </mat-select-trigger>
        @for (g of groups(); track g.origin) {
          <mat-optgroup [label]="'plans.piece.' + g.piece | translate: { square: g.origin, file: g.origin[0] }">
            @for (m of g.moves; track m.san) {
              <mat-option [value]="m.san" [disabled]="full() && !selected().includes(m.san)">
                {{ dots() }}{{ m.san | san }} <span class="opt-n">({{ m.count | count }})</span>
              </mat-option>
            }
          </mat-optgroup>
        }
      </mat-select>
    </mat-form-field>

    @if (loading()) { <mat-progress-bar mode="indeterminate" /> }
    @if (error() !== null) {
      <app-load-error [error]="error()" (retry)="load()" />
    } @else if (selected().length < min) {
      <p class="empty-state">{{ 'plans.compare.tooFew' | translate }}</p>
    } @else if (data(); as d) {
      @if (rows().length) {
        <div class="scroll rh-scroll-hint-x" tabindex="0" role="region" [attr.aria-label]="'plans.compare.differences' | translate">
          <table>
            <thead><tr>
              <th scope="col">{{ 'plans.compare.differences' | translate }}</th>
              @for (c of d.columns; track c.san) { <th scope="col">{{ dots() }}{{ c.san | san }}</th> }
            </tr></thead>
            <tbody>
              @for (r of rows(); track r.feature) {
                <tr>
                  <th scope="row">{{ label(r).key | translate: label(r).params }}</th>
                  @for (n of r.counts; track $index) {
                    @if (n === null) { <td class="self" [attr.title]="'plans.compare.itself' | translate">–</td> }
                    @else { <td [class.hi]="share(d, r, $index) >= .8" [class.lo]="share(d, r, $index) <= .2">{{ n | count }} / {{ d.columns[$index].positions | count }}</td> }
                  }
                </tr>
              }
            </tbody>
          </table>
        </div>
      } @else { <p class="hint">{{ 'plans.compare.noDifference' | translate }}</p> }
      @if (d.rows.length > strongCount()) {
        <button mat-button type="button" class="more" [attr.aria-expanded]="allRows()" (click)="allRows.set(!allRows())">
          {{ (allRows() ? 'plans.compare.fewerRows' : 'plans.compare.moreRows') | translate }}
        </button>
      }

      <div class="cols rh-scroll-hint-x" [style.--n]="d.columns.length">
        @for (c of d.columns; track c.san) {
          <section>
            <h2>{{ dots() }}{{ c.san | san }}</h2>
            <p class="hint rh-dots">
              <span>{{ (c.positions === 1 ? 'plans.positionsOne' : 'plans.positions') | translate: { count: c.positions | count } }}</span>
              <span>{{ (c.lines === 1 ? 'plans.linesOne' : 'plans.lines') | translate: { count: c.lines | count } }}</span>
            </p>
            @if (c.rule; as r) { <app-plan-rule [rule]="r" [color]="chapter().color" [lineCount]="chapter().lines.length" /> }
            <div class="cards">
              @for (s of shown(c); track s.line + ':' + s.ply) { <app-plan-spot-card [chapter]="chapter()" [spot]="s" /> }
            </div>
            @if (c.spots.length > preview) {
              <button mat-button type="button" class="more" [attr.aria-expanded]="open().has(c.san)" (click)="toggle(c.san)">
                {{ open().has(c.san) ? ('common.showLess' | translate) : ((c.positions > c.spots.length ? 'plans.pieces.showSome' : 'plans.pieces.showAll') | translate: { count: c.spots.length | count, total: c.positions | count }) }}
              </button>
            }
          </section>
        }
      </div>
    }
  `,
  styles: [`
    :host { display: block; }
    .choose { width: 100%; max-width: 520px; margin-bottom: 12px; }
    /* Mit den 8 px der Zeile darüber 16: die Feldbeschriftung ragt über den Rahmen. */
    @media (max-width: 599.98px), (max-width: 768px) and (max-height: 720px) { .choose { margin-top: 8px; } }
    .chosen { margin-right: 10px; font-weight: 500; }
    .opt-n, .hint { color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    .hint { margin: 2px 0 8px; font-size: 13px; }
    .scroll { overflow-x: auto; }
    table { border-collapse: collapse; }
    th, td { padding: 6px 16px 6px 0; text-align: left; border-bottom: 1px solid color-mix(in srgb, var(--rh-ink) 14%, transparent); }
    th { font-weight: 400; }
    thead th { font-weight: 600; }
    thead th:first-child { font-size: 13px; font-weight: 400; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    thead th:not(:first-child) { white-space: nowrap; }
    td { white-space: nowrap; font-variant-numeric: tabular-nums; }
    .hi { font-weight: 600; }
    .lo, .self { color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    button.more { margin-left: -8px; padding-left: 8px; }
    .cols { display: grid; grid-template-columns: repeat(var(--n), minmax(0, 1fr)); gap: 24px; margin-top: 16px; }
    section { min-width: 0; }
    h2 { margin: 0; font-size: 1.25rem; }
    .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(160px, 100%), 199px)); gap: 10px; margin-top: 8px; }
    .empty-state { text-align: center; padding: 2rem 1rem; }
    /* Schmal: die Spalten bleiben lesbar breit und werden im Kasten seitlich gewischt, wie die angepinnten Bretter. */
    @media (max-width: 899.98px) {
      .cols { grid-template-columns: repeat(var(--n), min(78%, 340px)); overflow-x: auto; gap: 16px; scroll-snap-type: x proximity; overscroll-behavior-x: contain; }
      section { scroll-snap-align: start; }
    }
  `],
})
export class PlanCompareViewComponent {
  private readonly api = inject(RepertoirePlansService);

  readonly repertoireId = input.required<number>();
  readonly chapter = input.required<PlanChapter>();
  readonly variations = input(false);
  /** Auswahl aus der Adresse; leer = Vorbelegung. */
  readonly moves = input<readonly string[]>([]);
  readonly movesChange = output<string[]>();

  readonly min = PLAN_COMPARE_MIN;
  readonly preview = PREVIEW;
  readonly dots = computed(() => this.chapter().color === 'b' ? '…' : '');
  readonly groups = computed(() => moveGroups(this.chapter()));
  readonly selected = computed(() => {
    const known = new Set(this.groups().flatMap(g => g.moves.map(m => m.san)));
    const wanted = this.moves().filter(m => known.has(m)).slice(0, PLAN_COMPARE_MAX);
    return wanted.length ? wanted : defaultComparison(this.chapter());
  });
  readonly full = computed(() => this.selected().length >= PLAN_COMPARE_MAX);

  readonly data = signal<PlanCompare | null>(null);
  readonly loading = signal(false);
  readonly error = signal<unknown>(null);
  readonly allRows = signal(false);
  readonly open = signal<ReadonlySet<string>>(new Set());

  /** Zuerst nur die deutlichen Unterschiede, höchstens acht. */
  readonly strongCount = computed(() => Math.min(ROWS_PREVIEW, (this.data()?.rows ?? []).filter(r => r.strong).length));
  readonly rows = computed(() => (this.data()?.rows ?? []).slice(0, this.allRows() ? undefined : this.strongCount()));

  private request = 0;

  constructor() {
    effect(() => {
      this.selected(); this.variations(); this.repertoireId();
      untracked(() => this.load());
    });
  }

  load(): void {
    const request = ++this.request;
    this.error.set(null);
    this.data.set(null);
    this.open.set(new Set());
    const moves = this.selected();
    this.loading.set(moves.length >= PLAN_COMPARE_MIN);
    if (moves.length < PLAN_COMPARE_MIN) return;
    this.api.compare(this.repertoireId(), this.chapter().chapter, moves, this.variations()).subscribe({
      next: d => { if (request === this.request) { this.data.set(d); this.loading.set(false); } },
      error: err => { if (request === this.request) { this.error.set(err ?? true); this.loading.set(false); } },
    });
  }

  label(r: PlanCompareRow) { return featureText(r.feature, false, this.chapter().color); }
  share(d: PlanCompare, r: PlanCompareRow, i: number): number { return (r.counts[i] ?? 0) / Math.max(1, d.columns[i].positions); }
  shown(c: PlanCompareColumn) { return this.open().has(c.san) ? c.spots : c.spots.slice(0, PREVIEW); }

  toggle(san: string): void {
    const next = new Set(this.open());
    if (!next.delete(san)) next.add(san);
    this.open.set(next);
  }
}
