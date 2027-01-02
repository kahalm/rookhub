import { NgTemplateOutlet, formatDate } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatChipsModule } from '@angular/material/chips';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { firstValueFrom } from 'rxjs';
import { SnackbarService } from '../../../core/snackbar.service';
import { ConfirmService } from '../../../shared/confirm-dialog/confirm-dialog.component';
import { CountPipe, formatCount } from '../../../shared/format/count';
import { pctLocale } from '../../../shared/format/pct';
import { IconLabelDirective } from '../../../shared/icon-label/icon-label.directive';
import { LoadErrorComponent } from '../../../shared/load-error/load-error.component';
import { LoadingSpinnerComponent } from '../../../shared/loading-spinner/loading-spinner.component';
import { LearningGoal, LearningGoalService, toPlanGoal } from './learning-goal.service';
import { GoalPlan, PlanLine, dateOf, dayOf, planGoal, planPoints, ymdOf } from './learning-plan';
import { PlanChartComponent } from './plan-chart.component';

interface Row { goal: LearningGoal; name: string; plan: GoalPlan | null }
type PlannedRow = Row & { plan: GoalPlan };

/** „Lernplan“ `/repertoires/plan` (#88): Ziele, was heute und diese Woche dran ist, und ob das Tempo reicht. */
@Component({
  selector: 'app-learning-plan',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet, RouterLink, MatButtonModule, MatCardModule, MatChipsModule, MatIconModule, MatMenuModule, MatProgressBarModule, TranslatePipe, CountPipe,
    IconLabelDirective, LoadErrorComponent, LoadingSpinnerComponent, PlanChartComponent],
  templateUrl: './learning-plan.component.html',
  styleUrl: './learning-plan.component.scss',
})
export class LearningPlanComponent {
  private readonly service = inject(LearningGoalService);
  private readonly translate = inject(TranslateService);
  private readonly confirm = inject(ConfirmService);
  private readonly snackbar = inject(SnackbarService);
  private destroyed = false;

  readonly today = dayOf(new Date());
  readonly goals = signal<LearningGoal[] | null>(null);
  readonly error = signal<unknown>(null);
  readonly loading = signal(false);
  readonly loaded = signal(0);
  readonly toLoad = signal(0);
  /** Id des Ziels im Verlauf, 0 = alle zusammen. */
  readonly chosen = signal(0);
  private readonly lines = signal<ReadonlyMap<number, PlanLine[]>>(new Map());

  readonly rows = computed<Row[]>(() => (this.goals() ?? []).map(goal => ({
    goal, name: goal.repertoires.map(r => r.name).join(', '),
    plan: goal.repertoires.length ? planGoal(toPlanGoal(goal), goal.repertoires.flatMap(r => this.lines().get(r.id) ?? []), this.today) : null,
  })));
  readonly plans = computed(() => this.rows().filter((r): r is PlannedRow => !!r.plan));

  private sum(of: (p: GoalPlan) => number): number { return this.plans().reduce((n, r) => n + of(r.plan), 0); }
  readonly day = computed(() => ({ done: this.sum(p => p.today.done), target: this.sum(p => p.today.target) }));
  readonly thisWeek = computed(() => ({ done: this.sum(p => p.week.done), target: this.sum(p => p.week.target) }));
  readonly fresh = computed(() => this.sum(p => p.fresh));
  readonly reviews = computed(() => this.sum(p => p.dueReviews));
  readonly minutes = computed(() => this.sum(p => p.minutes));

  /** Das Ziel, um das es unter „Auf Kurs?“ geht: das mit der größten Verspätung, sonst eines ohne Tempo, sonst das mit dem kleinsten Vorsprung. */
  readonly course = computed(() => {
    const rank = (p: GoalPlan) => p.status === 'late' ? -p.days : p.status === 'none' ? 0 : p.status === 'done' ? 2e6 : p.status === 'open' ? 1e6 : 1 + p.days;
    return [...this.plans()].sort((a, b) => rank(a.plan) - rank(b.plan))[0] ?? null;
  });
  /** Wohin „Weiterlernen“ führt: erst die neuen Linien von heute, dann Fälliges, dann was noch neu ist. */
  readonly next = computed(() => {
    const course = this.course(), plans = course ? [course, ...this.plans().filter(r => r !== course)] : [];
    const find = (rows: PlannedRow[], has: (l: PlanLine) => boolean) =>
      rows.flatMap(r => r.goal.repertoires).find(r => this.lines().get(r.id)?.some(has))?.id;
    const isNew = (l: PlanLine) => l.started === null && !l.due;
    const now = find(plans.filter(r => r.plan.today.done < r.plan.today.target), isNew);
    if (now !== undefined) return { id: now, learn: true };
    const due = find(plans, l => l.due);
    if (due !== undefined) return { id: due, learn: false };
    const later = find(plans, isNew);
    return later === undefined ? null : { id: later, learn: true };
  });

  private readonly shown = computed(() => {
    const id = this.chosen(), plans = this.plans();
    return (plans.some(r => r.goal.id === id) ? plans.filter(r => r.goal.id === id) : plans).map(r => r.plan);
  });
  readonly points = computed(() => planPoints(this.shown(), this.today));
  readonly chartLabel = computed(() => {
    const at = this.points().find(p => p.day === this.today);
    return at ? this.text('learningPlan.chartLabel', { count: this.count(Math.round(at.actual ?? 0)), planned: this.count(Math.round(at.planned)) }) : '';
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => this.destroyed = true);
    void this.load();
  }

  async load(): Promise<void> {
    this.error.set(null);
    this.goals.set(null);
    try {
      const goals = await firstValueFrom(this.service.list());
      const ids = goals.flatMap(g => g.repertoires.map(r => r.id)), lines = new Map<number, PlanLine[]>();
      this.loaded.set(0);
      this.toLoad.set(ids.length);
      this.loading.set(ids.length > 0);
      this.goals.set(goals);
      for (const id of ids) {   // nacheinander: große Repertoires zerlegt der Browser
        lines.set(id, await this.service.lines(id));
        if (this.destroyed) return;
        this.loaded.update(n => n + 1);
      }
      this.lines.set(lines);
    } catch (e) {
      this.error.set(e ?? true);
    } finally {
      this.loading.set(false);
    }
  }

  remove(row: Row): void {
    this.confirm.ask('learningPlan.deleteConfirm', { name: row.name || this.text('learningPlan.gone') }, { confirm: this.text('learningPlan.deleteGoal') }).subscribe(yes => {
      if (!yes) return;
      this.service.remove(row.goal.id).subscribe({
        next: () => this.goals.update(goals => goals?.filter(g => g.id !== row.goal.id) ?? null),
        error: () => this.snackbar.warn(this.text('learningPlan.deleteFailed')),
      });
    });
  }

  part(p: { done: number; target: number }): number { return p.target ? Math.min(100, p.done / p.target * 100) : 100; }
  ymd(day: number): string { return ymdOf(day); }

  goalText({ goal, plan }: Row): string {
    if (!plan) return this.text('learningPlan.goneHint');
    const parts = goal.dueDay ? [this.text('learningPlan.until', { date: this.date(plan.goal.due!) })] : [];
    if (plan.pace && plan.fresh + plan.today.done) parts.push(this.number('learningPlan.perDay', plan.pace));
    return parts.join(' · ');
  }

  statusText(p: GoalPlan): string {
    switch (p.status) {
      case 'late': return this.number('learningPlan.late', p.days);
      case 'early': return this.number('learningPlan.early', p.days);
      case 'open': return this.text('learningPlan.finish', { date: this.date(p.finish!) });
      default: return this.text('learningPlan.' + p.status);
    }
  }

  courseText({ plan, name }: PlannedRow): string {
    const finish = plan.finish === null ? '' : this.date(plan.finish);
    if (plan.status === 'done') return this.text('learningPlan.doneText', { name });
    if (plan.status === 'none') return this.text('learningPlan.noneText', { name });
    const text = this.text('learningPlan.finishText', { name, date: finish });
    if (plan.status !== 'late' || !plan.fresh) return text;
    return text + ' ' + (plan.pace === null ? this.text('learningPlan.tooClose') : this.number('learningPlan.needed', plan.pace, { date: this.date(plan.goal.due!) }));
  }

  private text(key: string, params?: Record<string, unknown>): string { return this.translate.instant(key, params); }
  private number(key: string, count: number, params?: Record<string, unknown>): string {
    return this.text(key + (count === 1 ? 'One' : ''), { ...params, count: this.count(count) });
  }
  private count(n: number): string { return formatCount(n, this.translate.currentLang()); }
  private date(day: number): string { return formatDate(dateOf(day), 'mediumDate', pctLocale(this.translate.currentLang())); }
}
