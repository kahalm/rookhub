import { formatDate } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, computed, inject, input, signal } from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { CountPipe } from '../../../shared/format/count';
import { pctLocale } from '../../../shared/format/pct';
import { PlanPoint, dateOf } from './learning-plan';

const TOP = 22, BOTTOM = 26, LEFT = 44, RIGHT = 12;

/** Verlauf des Lernplans: noch zu lernende Linien (Linie), Plan (gestrichelt) und Vorhersage (gepunktet) auf EINER Achse. */
@Component({
  selector: 'app-plan-chart',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe, CountPipe],
  template: `
    <div class="plot" (pointermove)="onMove($event)" (pointerdown)="onMove($event)" (pointerleave)="hover.set(null)">
      <svg [attr.width]="width()" [attr.height]="height()" role="img" [attr.aria-label]="label()">
        @for (t of yTicks(); track t) {
          <line class="grid" [attr.x1]="left" [attr.x2]="width() - right" [attr.y1]="y(t)" [attr.y2]="y(t)" />
          <text class="tick" text-anchor="end" [attr.x]="left - 8" [attr.y]="y(t) + 4">{{ t | count }}</text>
        }
        @for (t of xTicks(); track t.day) {
          <text class="tick" [attr.text-anchor]="t.anchor" [attr.x]="x(t.day)" [attr.y]="height() - 6">{{ t.label }}</text>
        }
        <line class="today" [attr.x1]="x(today())" [attr.x2]="x(today())" [attr.y1]="top" [attr.y2]="height() - bottom" />
        <text class="now" [attr.text-anchor]="x(today()) > width() - 80 ? 'end' : 'start'" [attr.x]="x(today())" [attr.y]="top - 8">{{ 'learningPlan.today' | translate }}</text>
        <path class="planned" [attr.d]="path('planned')" />
        <path class="forecast" [attr.d]="path('forecast')" />
        <path class="actual" [attr.d]="path('actual')" />
        @if (now(); as p) { <circle class="dot" r="4.5" [attr.cx]="x(p.day)" [attr.cy]="y(p.actual!)" /> }
        @if (hover(); as p) { <line class="cross" [attr.x1]="x(p.day)" [attr.x2]="x(p.day)" [attr.y1]="top" [attr.y2]="height() - bottom" /> }
      </svg>
      @if (hover(); as p) {
        <div class="tip" [style.left.px]="tipLeft(p.day)">
          <b>{{ date(p.day, 'mediumDate') }}</b>
          @if (value(p); as v) { <span>{{ (p.day > today() ? 'learningPlan.forecast' : 'learningPlan.remaining') | translate }}: {{ v.n | count }}</span> }
          <span>{{ 'learningPlan.planned' | translate }}: {{ round(p.planned) | count }}</span>
        </div>
      }
    </div>
    <ul class="legend">
      <li><svg width="26" height="8" aria-hidden="true"><path class="actual" d="M0 4H26" /></svg>{{ 'learningPlan.remaining' | translate }}</li>
      <li><svg width="26" height="8" aria-hidden="true"><path class="planned" d="M0 4H26" /></svg>{{ 'learningPlan.planned' | translate }}</li>
      @if (hasForecast()) {
        <li><svg width="26" height="8" aria-hidden="true"><path class="forecast" d="M1 4H26" /></svg>{{ 'learningPlan.forecast' | translate }}</li>
      }
    </ul>
    <details>
      <summary>{{ 'learningPlan.asTable' | translate }}</summary>
      <table>
        <thead><tr><th>{{ 'learningPlan.day' | translate }}</th><th>{{ 'learningPlan.planned' | translate }}</th><th>{{ 'learningPlan.remaining' | translate }}</th></tr></thead>
        <tbody>
          @for (p of rows(); track p.day) {
            <tr><td>{{ date(p.day, 'mediumDate') }}</td><td>{{ round(p.planned) | count }}</td>
              <td>@if (value(p); as v) { {{ v.n | count }}@if (p.day > today()) { ({{ 'learningPlan.forecast' | translate }})} } @else { – }</td></tr>
          }
        </tbody>
      </table>
    </details>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .plot { position: relative; touch-action: pan-y; }
    svg { display: block; max-width: 100%; }
    .grid { stroke: color-mix(in srgb, currentColor 12%, transparent); }
    .tick { font-size: 12px; fill: color-mix(in srgb, var(--rh-ink) 70%, transparent); font-variant-numeric: tabular-nums; }
    .now { font-size: 12px; font-weight: 600; fill: var(--mat-sys-on-surface); }
    .today, .cross { stroke: color-mix(in srgb, currentColor 45%, transparent); }
    .cross { stroke-dasharray: 2 2; }
    path { fill: none; stroke-linejoin: round; stroke-linecap: round; stroke-width: 2; }
    .actual, .forecast { stroke: var(--rh-accent); }
    .forecast { stroke-dasharray: 1 6; stroke-width: 2.5; }
    .planned { stroke: color-mix(in srgb, var(--rh-ink) 70%, transparent); stroke-dasharray: 6 4; stroke-width: 1.5; stroke-linecap: butt; }
    .dot { fill: var(--rh-accent); stroke: var(--mat-sys-surface-container-low); stroke-width: 2; }
    .tip { position: absolute; top: 24px; display: grid; gap: 2px; width: 180px; box-sizing: border-box; padding: 8px 10px; border-radius: 8px; pointer-events: none;
      font-size: .85rem; background: var(--mat-sys-inverse-surface); color: var(--mat-sys-inverse-on-surface); }
    .legend { display: flex; flex-wrap: wrap; gap: 4px 20px; margin: 12px 0 0; padding: 0; list-style: none; font-size: .9rem; }
    .legend li { display: flex; align-items: center; gap: 8px; }
    details { margin-top: 8px; }
    summary { cursor: pointer; padding: 10px 0; color: var(--rh-accent); width: fit-content; }
    table { border-collapse: collapse; font-variant-numeric: tabular-nums; }
    th, td { text-align: right; padding: 6px 0 6px 24px; border-bottom: 1px solid color-mix(in srgb, currentColor 12%, transparent); }
    th:first-child, td:first-child { text-align: left; padding-left: 0; }
  `],
})
export class PlanChartComponent {
  readonly points = input.required<PlanPoint[]>();
  readonly today = input.required<number>();
  readonly label = input('');

  protected readonly top = TOP;
  protected readonly bottom = BOTTOM;
  protected readonly left = LEFT;
  protected readonly right = RIGHT;
  protected readonly round = Math.round;
  protected readonly width = signal(640);
  protected readonly height = computed(() => this.width() < 560 ? 240 : 300);
  protected readonly hover = signal<PlanPoint | null>(null);
  protected readonly now = computed(() => this.points().find(p => p.day === this.today() && p.actual !== null));
  protected readonly hasForecast = computed(() => this.points().some(p => p.forecast !== null));

  private readonly locale = pctLocale(inject(TranslateService).currentLang());
  private readonly start = computed(() => this.points()[0].day);
  private readonly end = computed(() => this.points()[this.points().length - 1].day);
  protected readonly yTicks = computed(() => {
    const most = Math.max(1, ...this.points().map(p => Math.max(p.planned, p.actual ?? 0, p.forecast ?? 0)));
    const raw = most / 4, power = 10 ** Math.floor(Math.log10(raw)), step = Math.max(1, ([1, 2, 5].find(f => f * power >= raw) ?? 10) * power);
    return Array.from({ length: Math.ceil(most / step) + 1 }, (_, i) => i * step);
  });
  protected readonly xTicks = computed(() => {
    const start = this.start(), end = this.end(), n = Math.max(1, Math.min(end - start, Math.floor(this.width() / 130)));
    return Array.from({ length: n + 1 }, (_, i) => {
      const day = Math.round(start + i * (end - start) / n);
      return { day, label: this.date(day, end - start > 330 ? 'mediumDate' : 'd. MMM'), anchor: i === 0 ? 'start' : i === n ? 'end' : 'middle' };
    });
  });
  /** Höchstens zwei Dutzend Zeilen, Beginn, heute und Ende immer dabei. */
  protected readonly rows = computed(() => {
    const all = this.points(), step = Math.ceil(all.length / 20);
    return all.filter((p, i) => i % step === 0 || p.day === this.today() || i === all.length - 1);
  });

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement, destroy = inject(DestroyRef);
    afterNextRender(() => {
      const observer = new ResizeObserver(([entry]) => { if (entry.contentRect.width > 0) this.width.set(Math.round(entry.contentRect.width)); });
      observer.observe(host);
      destroy.onDestroy(() => observer.disconnect());
    });
  }

  protected x(day: number): number {
    return LEFT + (day - this.start()) / Math.max(1, this.end() - this.start()) * (this.width() - LEFT - RIGHT);
  }
  protected y(value: number): number {
    const ticks = this.yTicks(), h = this.height() - TOP - BOTTOM;
    return TOP + h - value / ticks[ticks.length - 1] * h;
  }
  protected path(of: 'planned' | 'actual' | 'forecast'): string {
    return this.points().filter(p => p[of] !== null).map((p, i) => `${i ? 'L' : 'M'}${this.x(p.day).toFixed(1)} ${this.y(p[of]!).toFixed(1)}`).join('');
  }
  /** Der bekannte Stand geht vor der Vorhersage. */
  protected value(p: PlanPoint): { n: number } | null {
    const v = p.actual ?? p.forecast;
    return v === null ? null : { n: Math.round(v) };
  }
  protected date(day: number, format: string): string { return formatDate(dateOf(day), format, this.locale); }
  protected tipLeft(day: number): number {
    const x = this.x(day);
    return x + 190 > this.width() ? Math.max(0, x - 190) : x + 10;
  }
  protected onMove(event: PointerEvent): void {
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const day = this.start() + (event.clientX - box.left - LEFT) / (this.width() - LEFT - RIGHT) * (this.end() - this.start());
    this.hover.set(this.points().reduce((best, p) => Math.abs(p.day - day) < Math.abs(best.day - day) ? p : best));
  }
}
