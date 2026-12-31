import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { SanPipe } from '../../../shared/chess/san.pipe';
import { CountPipe } from '../../../shared/format/count';
import { PlanColor, PlanRule } from './plans.models';
import { PLAN_REASONS_MAX, PlanReasonsStore } from './plan-reasons.store';
import { featureText } from './plans.util';

/**
 * „Begründungen“: alle Bedingungen, die denselben Zug erklären, zum Ankreuzen. Welche davon der Grund sind, weiß nur der
 * Mensch; gezählt haben sie alle. Gehört in die Werkzeugzeile einer Regel, die Liste bricht auf eine eigene Zeile um.
 */
@Component({
  selector: 'app-plan-rule-reasons',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatCheckboxModule, MatIconModule, TranslatePipe, SanPipe, CountPipe],
  template: `
    @if (rules().length > 1) {
      <button mat-button type="button" class="reasons" [attr.aria-expanded]="open()" (click)="open.set(!open())">
        <mat-icon>{{ open() ? 'expand_less' : 'expand_more' }}</mat-icon>
        {{ 'plans.rules.reasons' | translate: { count: rules().length | count } }}
      </button>
      @if (open()) {
        <div class="list" role="group" [attr.aria-label]="'plans.rules.reasonsHint' | translate">
          <p class="n">{{ 'plans.rules.reasonsHint' | translate }}</p>
          @for (r of reasons(); track r.key) {
            <mat-checkbox [checked]="r.on" [disabled]="r.locked" (change)="store.toggle(rules(), r.key)">
              {{ r.text.key | translate: { square: r.text.params['square'], move: dots() + ((r.text.move ?? '') | san) } }}
              <span class="n">{{ 'plans.stat.where' | translate: { hits: r.hits | count, total: r.total | count } }}</span>
            </mat-checkbox>
          }
        </div>
      }
    }
  `,
  styles: [`
    :host { display: contents; }
    /* Eine gesperrte Begründung ist die geltende (oder die fünfte): der Text bleibt lesbar. */
    .list { flex: 1 0 100%; display: flex; flex-direction: column; padding: 0 0 8px 4px;
      --mat-checkbox-disabled-label-color: var(--mat-sys-on-surface);
      --mat-checkbox-disabled-selected-icon-color: var(--mat-sys-on-surface-variant);
      --mat-checkbox-disabled-unselected-icon-color: var(--mat-sys-on-surface-variant); }
    .n { font-size: 13px; color: color-mix(in srgb, var(--rh-ink) 65%, transparent); }
    p.n { margin: 0 0 4px 8px; }
    span.n { margin-left: 6px; }
    @media (max-width: 599.98px) { span.n { display: block; margin-left: 0; } }
  `],
})
export class PlanRuleReasonsComponent {
  protected readonly store = inject(PlanReasonsStore);
  /** Alle Begründungen der Entscheidung, die beste zuerst. */
  readonly rules = input.required<readonly PlanRule[]>();
  /** Trainierte Seite. */
  readonly color = input.required<PlanColor>();

  readonly open = signal(false);
  readonly dots = computed(() => this.color() === 'w' ? '…' : '');
  /** Gesperrt ist die letzte angekreuzte (eine bleibt) und bei vier angekreuzten der Rest. */
  readonly reasons = computed(() => {
    const keys = this.store.shown(this.rules()).keys;
    return this.rules().filter(r => !!r.feature).map(r => {
      const on = keys.includes(r.key);
      return { key: r.key, hits: r.hits, total: r.total, on, locked: on ? keys.length === 1 : keys.length >= PLAN_REASONS_MAX,
        text: featureText(r.feature!, r.negated, this.color()) };
    });
  });
}
