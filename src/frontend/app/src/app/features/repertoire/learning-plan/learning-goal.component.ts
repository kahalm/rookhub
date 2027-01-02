import { formatDate } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCardModule } from '@angular/material/card';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { firstValueFrom, forkJoin } from 'rxjs';
import { RepertoireService } from '../../../core/repertoire.service';
import { SnackbarService } from '../../../core/snackbar.service';
import { IsoDateFieldComponent } from '../../../shared/date-field/iso-date-field.component';
import { CountPipe } from '../../../shared/format/count';
import { pctLocale } from '../../../shared/format/pct';
import { IconLabelDirective } from '../../../shared/icon-label/icon-label.directive';
import { LoadErrorComponent } from '../../../shared/load-error/load-error.component';
import { LoadingSpinnerComponent } from '../../../shared/loading-spinner/loading-spinner.component';
import { LearningGoal, LearningGoalService, toPlanGoal } from './learning-goal.service';
import { PlanLine, SETTLE_DAYS, dateOf, dayOf, dayOfYmd, weekdayCount, workload, ymdOf } from './learning-plan';

const MANY_MINUTES = 60;

interface Choice { id: number; name: string; taken: boolean }

/** Lernziel anlegen oder ändern: `/repertoires/plan/goal`, `?id=` = dieses Ziel, `?due=` = vorgeschlagenes Datum, `?repertoire=` = schon angekreuzt. */
@Component({
  selector: 'app-learning-goal',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, MatButtonModule, MatButtonToggleModule, MatCardModule, MatCheckboxModule, MatFormFieldModule, MatIconModule, MatInputModule,
    MatProgressSpinnerModule, TranslatePipe, CountPipe, IsoDateFieldComponent, IconLabelDirective, LoadErrorComponent, LoadingSpinnerComponent],
  template: `
    <div class="header">
      <a mat-icon-button routerLink="/repertoires/plan" [appIconLabel]="'learningPlan.backToPlan' | translate"><mat-icon>arrow_back</mat-icon></a>
      <h1>{{ (goalId === null ? 'learningPlan.newGoal' : 'learningPlan.editGoal') | translate }}</h1>
    </div>
    @if (error(); as e) {
      <app-load-error [error]="e" (retry)="load()" />
    } @else if (!choices()) {
      <app-loading-spinner />
    } @else if (!choices()!.length) {
      <div class="empty-state"><p>{{ 'learningPlan.noRepertoires' | translate }}</p>
        <a mat-stroked-button routerLink="/repertoires">{{ 'learningPlan.back' | translate }}</a></div>
    } @else {
      <div class="form">
        <div class="fields">
          <mat-card class="card">
            <h2>{{ 'learningPlan.what' | translate }}</h2>
            @for (c of choices(); track c.id) {
              <div class="choice">
                <mat-checkbox [checked]="selected().has(c.id)" [disabled]="c.taken" (change)="toggle(c.id, $event.checked)">{{ c.name }}</mat-checkbox>
                <span class="soft">
                  @if (c.taken) { {{ 'learningPlan.taken' | translate }} }
                  @else if (failed().has(c.id)) { <button mat-button type="button" (click)="fetch(c.id)">{{ 'common.retry' | translate }}</button> }
                  @else if (counts().get(c.id); as n) { {{ (n.fresh === 1 ? 'learningPlan.freshOne' : 'learningPlan.fresh') | translate: { count: n.fresh | count } }} }
                  @else if (selected().has(c.id)) { <mat-spinner diameter="18" /> }
                </span>
              </div>
            }
          </mat-card>
          <mat-card class="card">
            <h2>{{ 'learningPlan.when' | translate }}</h2>
            <mat-button-toggle-group class="mode" [value]="mode()" (change)="mode.set($event.value)" hideSingleSelectionIndicator="true" [attr.aria-label]="'learningPlan.when' | translate">
              <mat-button-toggle value="date">{{ 'learningPlan.byDate' | translate }}</mat-button-toggle>
              <mat-button-toggle value="pace">{{ 'learningPlan.byPace' | translate }}</mat-button-toggle>
            </mat-button-toggle-group>
            @if (mode() === 'date') {
              <app-iso-date-field class="field" [label]="'learningPlan.dueDay' | translate" [min]="earliest()" [(value)]="due" />
            } @else {
              <mat-form-field appearance="outline" class="field" subscriptSizing="dynamic">
                <mat-label>{{ 'learningPlan.linesPerDay' | translate }}</mat-label>
                <input matInput type="number" min="1" max="200" step="1" inputmode="numeric" [ngModel]="perDay()" (ngModelChange)="perDay.set($event)" />
              </mat-form-field>
            }
            <h3 id="learnDays">{{ 'learningPlan.weekdays' | translate }}</h3>
            <mat-button-toggle-group multiple class="days" [value]="days()" (change)="setDays($event.value)" hideMultipleSelectionIndicator="true" aria-labelledby="learnDays">
              @for (d of weekdays; track d.bit) { <mat-button-toggle [value]="d.bit" [attr.aria-label]="d.long">{{ d.short }}</mat-button-toggle> }
            </mat-button-toggle-group>
          </mat-card>
        </div>
        <mat-card class="card load">
          <h2>{{ 'learningPlan.workload' | translate }}</h2>
          @if (work(); as w) {
            <p class="big"><b>{{ w.perDay | count }}</b> {{ (w.perDay === 1 ? 'learningPlan.newADayOne' : 'learningPlan.newADay') | translate }}</p>
            <dl>
              <dt>{{ 'learningPlan.inWeek' | translate }}</dt><dd>{{ (w.perWeek === 1 ? 'learningPlan.freshOne' : 'learningPlan.fresh') | translate: { count: w.perWeek | count } }}</dd>
              <dt>{{ 'learningPlan.inTotal' | translate }}</dt><dd>{{ (w.lines === 1 ? 'learningPlan.freshOne' : 'learningPlan.fresh') | translate: { count: w.lines | count } }}</dd>
              <dt>{{ 'learningPlan.repeats' | translate }}</dt><dd>{{ 'learningPlan.upToADay' | translate: { count: w.reviews | count } }}</dd>
              <dt>{{ 'learningPlan.time' | translate }}</dt><dd>{{ 'learningPlan.upToMinutes' | translate: { count: w.minutes | count } }}</dd>
              <dt>{{ 'learningPlan.learnedBy' | translate }}</dt><dd>{{ date(w.finish) }}</dd>
            </dl>
            <p class="soft">{{ 'learningPlan.workloadHint' | translate }}</p>
            @if (w.minutes > many) { <p class="many"><mat-icon>warning</mat-icon>{{ 'learningPlan.much' | translate }}</p> }
          } @else if (pending()) {
            <mat-spinner diameter="32" />
          } @else {
            <p class="soft">{{ (selected().size && allLearned() ? 'learningPlan.allLearned' : 'learningPlan.incomplete') | translate }}</p>
          }
          <button mat-flat-button color="primary" class="save" type="button" [disabled]="!work() || saving()" (click)="save()">
            {{ (goalId === null ? 'learningPlan.create' : 'common.save') | translate }}</button>
        </mat-card>
      </div>
    }
  `,
  styles: [`
    :host { display: block; max-width: min(var(--page-max-width), 96vw); margin: 0 auto; padding: 1rem 0 2rem; }
    .header { display: flex; align-items: center; gap: 4px; margin-bottom: 1rem; }
    .header h1 { margin: 0; }
    .form { display: grid; grid-template-columns: minmax(0, 1fr) 360px; gap: 16px; align-items: start; }
    .fields { display: grid; gap: 16px; min-width: 0; }
    .card { padding: 16px 20px; min-width: 0; }
    .card h2 { margin: 0 0 8px; font-size: 1.1rem; font-weight: 600; }
    .card h3 { margin: 16px 0 8px; font-size: 1rem; font-weight: 600; }
    .load { position: sticky; top: 72px; }
    .choice { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 48px; }
    .choice mat-checkbox { min-width: 0; overflow-wrap: anywhere; }
    .choice .soft { flex: none; }
    .soft { color: color-mix(in srgb, var(--rh-ink) 70%, transparent); font-size: .9rem; }
    .mode { align-self: flex-start; margin-bottom: 16px; }
    .field { display: block; max-width: 280px; }
    .days { align-self: flex-start; max-width: 100%; }
    .big { margin: 0 0 8px; color: color-mix(in srgb, var(--rh-ink) 70%, transparent); }
    .big b { font-size: 2rem; font-weight: 600; color: var(--mat-sys-on-surface); }
    dl { display: grid; grid-template-columns: auto 1fr; gap: 6px 16px; margin: 0 0 12px; }
    dt { color: color-mix(in srgb, var(--rh-ink) 70%, transparent); }
    dd { margin: 0; text-align: right; }
    .many { display: flex; align-items: center; gap: 8px; color: var(--rh-warn); }
    .save { margin-top: 8px; }
    .empty-state { text-align: center; padding: 2rem 1rem; }
    @media (max-width: 1023px) {
      .form { grid-template-columns: minmax(0, 1fr); }
      .load { position: static; }
    }
    @media (max-width: 767px) {
      .choice { flex-wrap: wrap; gap: 0 12px; }
      .choice mat-checkbox { flex: 1 1 60%; }
      .choice .soft { margin: 0 0 8px 45px; }
      .days, .mode { display: flex; align-self: stretch; }
      .mode mat-button-toggle { flex: 1 1 auto; }
      .days mat-button-toggle { flex: 1 1 0; }
      .days ::ng-deep .mat-button-toggle-label-content { padding: 0; }
      .mode ::ng-deep .mat-button-toggle-label-content { padding: 0 8px; }
      .card { padding: 14px 16px; }
    }
  `],
})
export class LearningGoalComponent {
  private readonly service = inject(LearningGoalService);
  private readonly repertoires = inject(RepertoireService);
  private readonly translate = inject(TranslateService);
  private readonly snackbar = inject(SnackbarService);
  private readonly router = inject(Router);
  private readonly query = inject(ActivatedRoute).snapshot.queryParamMap;
  private readonly locale = pctLocale(this.translate.currentLang());

  readonly goalId = Number(this.query.get('id')) || null;
  readonly today = dayOf(new Date());
  readonly many = MANY_MINUTES;
  /** 4. Januar 2027 war ein Montag. */
  readonly weekdays = [0, 1, 2, 3, 4, 5, 6].map(i => {
    const name = (weekday: 'short' | 'long') => new Intl.DateTimeFormat(this.locale, { weekday }).format(new Date(2027, 0, 4 + i));
    return { bit: 1 << i, short: name('short'), long: name('long') };
  });

  readonly choices = signal<Choice[] | null>(null);
  readonly error = signal<unknown>(null);
  readonly selected = signal<ReadonlySet<number>>(new Set());
  readonly failed = signal<ReadonlySet<number>>(new Set());
  readonly mode = signal<'date' | 'pace'>('date');
  readonly due = signal(ymdOf(this.today + 60));
  readonly perDay = signal<number | null>(3);
  readonly mask = signal(127);
  readonly saving = signal(false);
  private readonly start = signal(this.today);
  private readonly lines = signal<ReadonlyMap<number, PlanLine[]>>(new Map());

  readonly earliest = computed(() => ymdOf(Math.max(this.today, this.start()) + SETTLE_DAYS));
  readonly days = computed(() => this.weekdays.map(d => d.bit).filter(bit => this.mask() & bit));
  readonly counts = computed(() => new Map([...this.lines()].map(([id, lines]) => [id, { fresh: lines.filter(l => l.started === null).length }])));
  readonly pending = computed(() => [...this.selected()].some(id => !this.lines().has(id) && !this.failed().has(id)));
  private readonly chosenLines = computed(() => [...this.selected()].flatMap(id => this.lines().get(id) ?? []));
  readonly allLearned = computed(() => this.chosenLines().length > 0 && this.chosenLines().every(l => l.learned));

  private readonly request = computed(() => {
    const date = this.mode() === 'date', perDay = this.perDay(), due = this.due();
    if (!this.selected().size || !weekdayCount(this.mask())) return null;
    if (date ? !due : !(perDay && Number.isInteger(perDay) && perDay >= 1 && perDay <= 200)) return null;
    return { repertoireIds: [...this.selected()], startDay: ymdOf(this.start()), dueDay: date ? due : null, linesPerDay: date ? null : perDay, weekdays: this.mask() };
  });
  readonly work = computed(() => {
    const request = this.request();
    return !request || this.pending() || this.failed().size ? null : workload(toPlanGoal(request), this.chosenLines(), this.today);
  });

  constructor() { this.load(); }

  load(): void {
    this.error.set(null);
    forkJoin({ repertoires: this.repertoires.list(), goals: this.service.list() }).subscribe({
      next: ({ repertoires, goals }) => {
        const goal = goals.find(g => g.id === this.goalId);
        if (this.goalId !== null && !goal) { void this.router.navigate(['/repertoires/plan']); return; }
        const taken = new Set(goals.filter(g => g !== goal).flatMap(g => g.repertoires.map(r => r.id)));
        this.choices.set(repertoires.map(r => ({ id: r.id, name: r.name, taken: taken.has(r.id) })));
        if (goal) this.adopt(goal);
        const due = this.query.get('due');
        if (due && dayOfYmd(due) > this.today) { this.due.set(due); this.mode.set('date'); }
        const wanted = Number(this.query.get('repertoire'));
        for (const c of this.choices()!) if (!c.taken && (c.id === wanted || goal?.repertoires.some(r => r.id === c.id))) this.toggle(c.id, true);
      },
      error: e => this.error.set(e ?? true),
    });
  }

  private adopt(goal: LearningGoal): void {
    this.start.set(dayOfYmd(goal.startDay));
    this.mode.set(goal.dueDay ? 'date' : 'pace');
    if (goal.dueDay) this.due.set(goal.dueDay);
    if (goal.linesPerDay) this.perDay.set(goal.linesPerDay);
    this.mask.set(goal.weekdays);
  }

  toggle(id: number, on: boolean): void {
    this.selected.update(s => { const next = new Set(s); if (on) next.add(id); else next.delete(id); return next; });
    this.failed.update(f => new Set([...f].filter(x => x !== id)));
    if (on && !this.lines().has(id)) void this.fetch(id);
  }

  async fetch(id: number): Promise<void> {
    this.failed.update(f => new Set([...f].filter(x => x !== id)));
    try {
      const lines = await this.service.lines(id);
      this.lines.update(m => new Map(m).set(id, lines));
    } catch {
      if (this.selected().has(id)) this.failed.update(f => new Set(f).add(id));
    }
  }

  setDays(bits: number[]): void { this.mask.set(bits.reduce((mask, bit) => mask | bit, 0)); }
  date(day: number): string { return formatDate(dateOf(day), 'mediumDate', this.locale); }

  async save(): Promise<void> {
    const request = this.request();
    if (!request || this.saving()) return;
    this.saving.set(true);
    try {
      await firstValueFrom(this.service.save(this.goalId, request));
      await this.router.navigate(['/repertoires/plan']);
    } catch {
      this.snackbar.warn(this.translate.instant('learningPlan.saveFailed'));
    } finally {
      this.saving.set(false);
    }
  }
}
