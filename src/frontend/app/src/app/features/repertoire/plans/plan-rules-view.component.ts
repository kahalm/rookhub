import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { CountPipe } from '../../../shared/format/count';
import { PlanChapter, PlanRule, PlanRuleKind } from './plans.models';
import { RuleGroup, ruleGroups } from './plans.util';
import { PlanRuleComponent } from './plan-rule.component';
import { PlanRuleActionsComponent } from './plan-rule-actions.component';
import { PlanRuleSpotsComponent } from './plan-rule-spots.component';
import { PlanSavedListComponent } from './plan-saved-list.component';
import { PlanSavedStore } from './plan-saved.store';

const KINDS: readonly PlanRuleKind[] = ['where', 'order', 'reply', 'pair'];

const isObvious = (g: RuleGroup): boolean => g.rules.every(r => !!r.obvious);

/**
 * Ansicht „Merkregeln“: oben die übernommenen Regeln des Kapitels, darunter die Vorschläge in vier Abschnitten. Jede
 * Regel nennt ihre Zahlen; Belege und Ausnahmen klappen als Stellungen auf. Gibt es zu einer Entscheidung mehrere
 * Formulierungen, wechselt „Anders sagen“. Übernommene und verworfene Regeln stehen nicht mehr unter den Vorschlägen.
 */
@Component({
  selector: 'app-plan-rules-view',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet, MatButtonModule, MatIconModule, TranslatePipe, CountPipe, PlanRuleComponent, PlanRuleActionsComponent,
    PlanRuleSpotsComponent, PlanSavedListComponent],
  template: `
    @if (saved) { <app-plan-saved-list [chapter]="chapter()" /> }
    @if (total() === 0) {
      <p class="empty-state">{{ (taken() ? 'plans.rules.emptyTaken' : 'plans.rules.emptyAll') | translate }}</p>
    }
    @for (s of sections(); track s.kind) {
      <section class="kind">
        <h2>{{ 'plans.rules.' + s.kind + '.title' | translate }}
          <span class="n">{{ s.groups.length | count }}</span></h2>
        <p class="desc">{{ 'plans.rules.' + s.kind + '.desc' | translate }}</p>
        @if (!s.groups.length) {
          <p class="none">{{ 'plans.rules.empty' | translate }}</p>
        }
        @for (g of s.groups; track g.group) {
          <ng-container [ngTemplateOutlet]="ruleBox" [ngTemplateOutletContext]="{ $implicit: g }" />
        }
        @if (s.obvious.length) {
          <button mat-button type="button" class="obvious" [attr.aria-expanded]="showObvious()" (click)="showObvious.set(!showObvious())">
            <mat-icon>{{ showObvious() ? 'expand_less' : 'expand_more' }}</mat-icon>
            {{ 'plans.rules.obvious' | translate: { count: s.obvious.length | count } }}
          </button>
          @if (showObvious()) {
            <p class="desc">{{ 'plans.rules.obviousDesc' | translate }}</p>
            @for (g of s.obvious; track g.group) {
              <ng-container [ngTemplateOutlet]="ruleBox" [ngTemplateOutletContext]="{ $implicit: g }" />
            }
          }
        }
      </section>
    }
    <ng-template #ruleBox let-g>
    @let r = current(g);
    <app-plan-rule [rule]="r" [color]="chapter().color" [lineCount]="chapter().lines.length">
      <app-plan-rule-spots [chapter]="chapter()" [rule]="r">
        <app-plan-rule-actions [ruleKey]="r.key" />
        @if (g.rules.length > 1) {
          <button mat-button type="button" class="rephrase" (click)="rephrase(g)">
            <mat-icon>autorenew</mat-icon>
            {{ 'plans.rules.rephrase' | translate: { index: index(g) + 1, count: g.rules.length } }}
          </button>
        }
      </app-plan-rule-spots>
    </app-plan-rule>
    </ng-template>
  `,
  styles: [`
    :host { display: block; }
    .kind { margin-top: 24px; }
    .kind:first-of-type { margin-top: 0; }
    h2 { margin: 0; font-size: 1.25rem; display: flex; align-items: baseline; gap: 8px; }
    .n { font-size: 13px; font-weight: 400; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    .desc, .none { margin: 2px 0 8px; font-size: 13px; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    .obvious { margin-left: -12px; }
    .empty-state { text-align: center; padding: 2rem 1rem; }
  `],
})
export class PlanRulesViewComponent {
  readonly chapter = input.required<PlanChapter>();
  /** Reglerstellung „mehr / weniger Vorschläge“. */
  readonly level = input(0);
  protected readonly saved = inject(PlanSavedStore, { optional: true });

  private readonly chosen = signal<ReadonlyMap<string, number>>(new Map());

  /** Vorschläge ohne das, was schon festgehalten ist: eine übernommene Regel nimmt ihre ganze Entscheidung mit, eine verworfene nur sich. */
  private readonly open = computed(() => {
    const store = this.saved;
    const all = ruleGroups(this.chapter().rules, this.level());
    if (!store) return all;
    return all.filter(g => !g.rules.some(r => store.isKept(r.key)))
      .map(g => ({ ...g, rules: g.rules.filter(r => !store.isDismissed(r.key)) }))
      .filter(g => g.rules.length > 0);
  });
  /** Selbstverständliche Entscheidungen stehen eingeklappt am Ende ihres Abschnitts und zählen nicht mit. */
  readonly sections = computed(() => KINDS.map(kind => {
    const all = this.open().filter(g => g.kind === kind);
    return { kind, groups: all.filter(g => !isObvious(g)), obvious: all.filter(isObvious) };
  }));
  readonly showObvious = signal(false);
  readonly total = computed(() => this.open().filter(g => !isObvious(g)).length);
  /** Stehen nur deshalb keine Vorschläge da, weil alle festgehalten sind? */
  readonly taken = computed(() => this.total() === 0 && ruleGroups(this.chapter().rules, this.level()).some(g => !isObvious(g)));

  /** Welche Formulierung der Entscheidung gerade steht (bleibt in den Grenzen, wenn der Regler welche wegnimmt). */
  index(g: RuleGroup): number { return (this.chosen().get(g.group) ?? 0) % g.rules.length; }
  current(g: RuleGroup): PlanRule { return g.rules[this.index(g)]; }

  rephrase(g: RuleGroup): void {
    this.chosen.set(new Map(this.chosen()).set(g.group, (this.index(g) + 1) % g.rules.length));
  }
}
