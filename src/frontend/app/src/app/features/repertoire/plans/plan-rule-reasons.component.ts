import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatRadioModule } from '@angular/material/radio';
import { TranslatePipe } from '@ngx-translate/core';
import { SanPipe } from '../../../shared/chess/san.pipe';
import { CountPipe } from '../../../shared/format/count';
import { PlanColor, PlanRule } from './plans.models';
import { featureText } from './plans.util';

/**
 * „Andere Begründung“: alle Bedingungen, die denselben Zug erklären, zum Auswählen. Welche davon der Grund ist, weiß nur der
 * Mensch; gezählt haben sie alle. Gehört in die Werkzeugzeile einer Regel, die Liste bricht auf eine eigene Zeile um.
 */
@Component({
  selector: 'app-plan-rule-reasons',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, MatRadioModule, TranslatePipe, SanPipe, CountPipe],
  template: `
    @if (rules().length > 1) {
      <button mat-button type="button" class="reasons" [attr.aria-expanded]="open()" (click)="open.set(!open())">
        <mat-icon>{{ open() ? 'expand_less' : 'expand_more' }}</mat-icon>
        {{ 'plans.rules.reasons' | translate: { count: rules().length - 1 | count } }}
      </button>
      @if (open()) {
        <mat-radio-group class="list" [value]="current()" [attr.aria-label]="'plans.rules.reasonsLabel' | translate"
                         (change)="pick.emit($event.value)">
          @for (r of reasons(); track r.key) {
            <mat-radio-button [value]="r.key">
              {{ r.text.key | translate: { square: r.text.params['square'], move: dots() + ((r.text.move ?? '') | san) } }}
              <span class="n">{{ 'plans.stat.where' | translate: { hits: r.hits | count, total: r.total | count } }}</span>
            </mat-radio-button>
          }
        </mat-radio-group>
      }
    }
  `,
  styles: [`
    :host { display: contents; }
    .list { flex: 1 0 100%; display: flex; flex-direction: column; padding-left: 4px; }
    .n { margin-left: 6px; font-size: 13px; color: color-mix(in srgb, var(--rh-ink) 65%, transparent); }
    @media (max-width: 599.98px) { .n { display: block; margin-left: 0; } }
  `],
})
export class PlanRuleReasonsComponent {
  /** Alle Formulierungen der Entscheidung, die beste zuerst. */
  readonly rules = input.required<readonly PlanRule[]>();
  /** Kennung der gezeigten. */
  readonly current = input.required<string>();
  /** Trainierte Seite. */
  readonly color = input.required<PlanColor>();
  readonly pick = output<string>();

  readonly open = signal(false);
  readonly dots = computed(() => this.color() === 'w' ? '…' : '');
  readonly reasons = computed(() => this.rules().filter(r => !!r.feature)
    .map(r => ({ key: r.key, hits: r.hits, total: r.total, text: featureText(r.feature!, r.negated, this.color()) })));
}
