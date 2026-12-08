import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, input, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslatePipe } from '@ngx-translate/core';
import { formatSecondsClock } from '../../shared/clock-format.util';
import { PctPipe } from '../../shared/format/pct';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';
import { WoodpeckerPlan, WoodpeckerRecap, WoodpeckerService } from './woodpecker.service';

/** Recap-Tabelle im Statistik-Fenster: je Runde Datum, bearbeitet, Quote, Zeit und der Vergleich mit dem letzten Zyklus und der
 *  vorigen Runde — beide auf denselben Aufgaben („damals → jetzt“). */
@Component({
  selector: 'app-woodpecker-recaps',
  imports: [DatePipe, TranslatePipe, PctPipe, LoadErrorComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h3>{{ 'woodpecker.recap.title' | translate }}</h3>
    @if (failed()) {
      <app-load-error (retry)="load()" />
    } @else {
      <div class="wrap">
        <table>
          <thead><tr>
            <th>{{ 'woodpecker.recap.round' | translate }}</th>
            <th>{{ 'woodpecker.recap.date' | translate }}</th>
            <th class="num">{{ 'woodpecker.col.puzzles' | translate }}</th>
            <th class="num">{{ 'woodpecker.col.solved' | translate }}</th>
            <th class="num">{{ 'woodpecker.col.time' | translate }}</th>
            <th>{{ 'woodpecker.recap.versusCycle' | translate: { n: plan().currentCycle } }}</th>
            <th>{{ 'woodpecker.recap.versusPrevious' | translate }}</th>
          </tr></thead>
          <tbody>
            @for (r of recaps(); track r.id) {
              <tr>
                <td>R{{ r.number }}</td>
                <td>{{ r.finishedAt ?? r.startedAt | date: 'shortDate' }}</td>
                <td class="num">{{ 'woodpecker.recap.of' | translate: { done: r.attempted, total: plan().setSize } }}</td>
                <td class="num">{{ r.attempted ? (100 * r.solved / r.attempted | pct) : '–' }}</td>
                <td class="num">{{ clock(r.timeSeconds) }}</td>
                @for (v of [r.versusCycle, r.versusPrevious]; track $index) {
                  <td>
                    @if (v) { {{ 100 * v.thenSolved / v.count | pct }} → {{ 100 * v.solved / v.count | pct }}<br />{{ clock(v.thenTimeSeconds) }} → {{ clock(v.timeSeconds) }} }
                    @else { – }
                  </td>
                }
              </tr>
            }
          </tbody>
        </table>
      </div>
      <p class="note">{{ 'woodpecker.recap.note' | translate }}</p>
    }
  `,
  styles: [`
    :host { display: block; }
    h3 { margin: 0 0 4px; font-size: 1rem; font-weight: 500; }
    .wrap { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: .85rem; }
    th, td { padding: 4px 6px; text-align: left; white-space: nowrap; border-bottom: 1px solid var(--mat-sys-outline-variant); font-variant-numeric: tabular-nums; }
    th { font-weight: 500; color: var(--mat-sys-on-surface-variant); }
    .num { text-align: right; }
    .note { margin: 4px 0 0; font-size: .8rem; color: var(--mat-sys-on-surface-variant); }
  `],
})
export class WoodpeckerRecapsComponent implements OnInit {
  readonly plan = input.required<WoodpeckerPlan>();
  private readonly service = inject(WoodpeckerService);
  private readonly destroyRef = inject(DestroyRef);
  readonly recaps = signal<WoodpeckerRecap[]>([]);
  readonly failed = signal(false);

  ngOnInit(): void { this.load(); }
  load(): void {
    this.failed.set(false);
    this.service.getRecaps(this.plan().id).pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: list => this.recaps.set(list), error: () => this.failed.set(true) });
  }
  clock(seconds: number): string { return formatSecondsClock(seconds); }
}
