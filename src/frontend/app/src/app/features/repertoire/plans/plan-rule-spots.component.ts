import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { CountPipe } from '../../../shared/format/count';
import { PlanChapter, PlanRule } from './plans.models';
import { PlanSpotCardComponent } from './plan-spot-card.component';

/** Welche Stellen einer Regel aufgeklappt sind. */
export type RulePanel = 'evidence' | 'exceptions' | 'counter';
const PANELS: readonly RulePanel[] = ['evidence', 'exceptions', 'counter'];

/**
 * Werkzeugzeile einer Merkregel: Belege, Ausnahmen und andere Fälle klappen als Stellungen auf (immer nur eine Liste);
 * weitere Knöpfe der Regel kommen als Inhalt dazu. Wechselt die Regel, sind die Listen wieder zu.
 */
@Component({
  selector: 'app-plan-rule-spots',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe, CountPipe, PlanSpotCardComponent],
  template: `
    <div class="tools">
      @for (p of panels; track p) {
        @if (rule()[p].length) {
          <button mat-button type="button" [attr.aria-expanded]="open() === p" (click)="toggle(p)">
            <mat-icon>{{ open() === p ? 'expand_less' : 'expand_more' }}</mat-icon>
            {{ 'plans.rules.' + p | translate: { count: total(p) | count } }}
          </button>
        }
      }
      <ng-content />
    </div>
    @if (open(); as p) {
      @if (total(p) > rule()[p].length) {
        <p class="some">{{ 'plans.rules.shownOf' | translate: { shown: rule()[p].length | count, total: total(p) | count } }}</p>
      }
      <div class="cards">
        @for (spot of rule()[p]; track spot.line + ':' + spot.ply) {
          <app-plan-spot-card [chapter]="chapter()" [spot]="spot" />
        }
      </div>
    }
  `,
  styles: [`
    :host { display: block; }
    .tools { display: flex; flex-wrap: wrap; align-items: center; gap: 0 4px; margin: 4px 0 -8px -12px; }
    .some { margin: 12px 0 0; font-size: 13px; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 199px)); gap: 10px; margin-top: 12px; }
    .some + .cards { margin-top: 4px; }
    @media (max-width: 599.98px) {
      .cards { grid-template-columns: repeat(2, minmax(0, 199px)); }
    }
  `],
})
export class PlanRuleSpotsComponent {
  readonly chapter = input.required<PlanChapter>();
  readonly rule = input.required<PlanRule>();

  readonly panels = PANELS;
  private readonly opened = signal<{ key: string; panel: RulePanel } | null>(null);
  /** Aufgeklappt ist nur, was zu DIESER Regel geöffnet wurde und noch Stellen hat. */
  readonly open = computed<RulePanel | null>(() => {
    const o = this.opened();
    return o && o.key === this.rule().key && this.rule()[o.panel].length ? o.panel : null;
  });

  /** So viele Stellungen gibt es; gezeigt werden höchstens 24. */
  total(panel: RulePanel): number { return this.rule()[`${panel}Count`] ?? this.rule()[panel].length; }

  toggle(panel: RulePanel): void {
    this.opened.set(this.open() === panel ? null : { key: this.rule().key, panel });
  }
}
