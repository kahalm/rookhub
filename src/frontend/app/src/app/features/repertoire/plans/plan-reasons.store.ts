import { Injectable, inject, signal } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { apiErrorText } from '../../../core/api-error';
import { SnackbarService } from '../../../core/snackbar.service';
import { PlanRule } from './plans.models';
import { PlanSavedStore } from './plan-saved.store';
import { RepertoirePlansService } from './plans.service';

/** Höchstens so viele Begründungen gelten zusammen (Server: `RepertoirePlanAnalysis.MaxConditions`). */
export const PLAN_REASONS_MAX = 4;

/** Angekreuzte Begründungen einer Entscheidung und die Regel, die dazu gezeigt wird. */
export interface ReasonChoice { readonly keys: readonly string[]; readonly rule: PlanRule; }

/**
 * Welche Begründungen je Entscheidung angekreuzt sind (je Seite eine Instanz, gilt in „Figur anklicken“ und „Merkregeln“). Mehrere
 * gelten zusammen („… und …“): Die Zahlen dazu zählt der Server neu, bis dahin steht die vorige Regel da.
 */
@Injectable()
export class PlanReasonsStore {
  private readonly api = inject(RepertoirePlansService);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);
  private readonly saved = inject(PlanSavedStore, { optional: true });

  private repertoireId = 0;
  private chapter = '';
  private variations = false;
  private readonly choices = signal<ReadonlyMap<string, ReasonChoice>>(new Map());

  /** Neues Kapitel: nichts mehr angekreuzt, laufende Antworten zählen nicht mehr. */
  load(repertoireId: number, chapter: string, variations = false): void {
    this.repertoireId = repertoireId;
    this.chapter = chapter;
    this.variations = variations;
    this.choices.set(new Map());
  }

  /** Was zu den Regeln einer Entscheidung gezeigt wird: die Wahl, sonst die beste (auch wenn Regler oder „Verwerfen“ die Wahl wegnehmen). */
  shown(rules: readonly PlanRule[]): ReasonChoice {
    const c = this.choices().get(rules[0].group);
    const holds = c && c.keys.every(k => rules.some(r => r.key === k)) && !this.saved?.isDismissed(c.rule.key);
    return holds ? c : { keys: [rules[0].key], rule: rules[0] };
  }

  /** Kreuzt eine Begründung an oder ab; eine bleibt immer stehen. */
  toggle(rules: readonly PlanRule[], key: string): void {
    const before = this.shown(rules);
    const on = !before.keys.includes(key);
    const parts = rules.filter(r => r.key === key ? on : before.keys.includes(r.key));
    if (!parts.length || parts.length > PLAN_REASONS_MAX) return;
    const group = rules[0].group;
    const keys = parts.map(r => r.key);
    if (parts.length === 1) { this.set(group, { keys, rule: parts[0] }); return; }
    const waiting: ReasonChoice = { keys, rule: before.rule };
    this.set(group, waiting);
    const joined = [group, ...parts.map(r => r.key.slice(group.length + 1))].join('|');
    this.api.rule(this.repertoireId, this.chapter, joined, this.variations).subscribe({
      next: rule => { if (this.choices().get(group) === waiting) this.set(group, { keys, rule }); },
      error: err => {
        if (this.choices().get(group) !== waiting) return;
        this.set(group, before);
        this.snackbar.warn(apiErrorText(err, this.translate, 'plans.rules.reasonsFailed'));
      },
    });
  }

  private set(group: string, choice: ReasonChoice): void { this.choices.set(new Map(this.choices()).set(group, choice)); }
}
