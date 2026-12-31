import { ChangeDetectionStrategy, Component, ElementRef, computed, input, viewChild } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { SanPipe } from '../../../shared/chess/san.pipe';
import { CountPipe } from '../../../shared/format/count';
import { PlanColor, PlanRule } from './plans.models';
import { featureText } from './plans.util';

/** Ein Satz mit Platzhaltern `[a]`, `[b]`, `[c]` in Stücke: Text bleibt Text, die Platzhalter füllt das Template. */
export function sentenceParts(template: string): { slot: 'a' | 'b' | 'c' | null; text: string }[] {
  return template.split(/(\[[abc]\])/).filter(p => p !== '')
    .map(p => /^\[[abc]\]$/.test(p) ? { slot: p[1] as 'a' | 'b' | 'c', text: '' } : { slot: null, text: p });
}

/**
 * Eine Merkregel als Satz mit ihren Zahlen darunter. Züge der trainierten Seite und des Gegners stehen fett; schwarze
 * Züge tragen „…“ davor. Werkzeuge und Belege kommen als Inhalt von außen.
 */
@Component({
  selector: 'app-plan-rule',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SanPipe, CountPipe, TranslatePipe],
  template: `
    @if (text(); as own) { <p class="sentence own">{{ own }}</p> }
    <p #suggested class="sentence" [class.suggested]="!!text()">
      <!-- Ohne Leerraum zwischen den Stücken: sonst stünde vor Komma und Punkt ein Leerzeichen. -->
      @for (p of parts('plans.rule.' + rule().kind | translate); track $index) {@switch (p.slot) {
        @case ('a') {<b>{{ ownDots() }}{{ rule().san | san }}</b>}
        @case ('b') {<b>{{ rule().kind === 'order' ? ownDots() : oppDots() }}{{ rule().other | san }}</b>}
        @case ('c') {@for (c of conditions(); track $index) {<span>{{ $first ? '' : ' ' + ('plans.rule.and' | translate) + ' ' }}{{ c.key | translate: { square: c.params['square'], move: oppDots() + ((c.move ?? '') | san) } }}</span>}}
        @default {<span>{{ p.text }}</span>}
      }}
    </p>
    <p class="stat rh-dots">
      @if (rule().weak && rule().kind !== 'pair') { <span>{{ 'plans.stat.weak' | translate }}</span> }
      @switch (rule().kind) {
        @case ('where') {
          <span>{{ 'plans.stat.where' | translate: { hits: rule().hits | count, total: rule().total | count } }}</span>
          @if (rule().missed > 0) { <span>{{ 'plans.stat.whereMissed' | translate: { count: rule().missed | count } }}</span> }
        }
        @case ('order') {
          <span>{{ (rule().hits === rule().total ? 'plans.stat.orderAll' : 'plans.stat.linesWith')
            | translate: { hits: rule().hits | count, total: rule().total | count, move: ownDots() + (rule().san | san) } }}</span>
          <span>{{ 'plans.stat.inLines' | translate: { move: ownDots() + (rule().other | san), count: rule().base | count, total: lineCount() | count } }}</span>
        }
        @case ('reply') {
          <span>{{ 'plans.stat.reply' | translate: { hits: rule().hits | count, total: rule().total | count } }}</span>
        }
        @case ('pair') {
          <span>{{ 'plans.stat.linesWith' | translate: { hits: rule().hits | count, total: rule().total | count, move: oppDots() + (rule().other | san) } }}</span>
          <span>{{ 'plans.stat.inLines' | translate: { move: ownDots() + (rule().san | san), count: rule().base | count, total: lineCount() | count } }}</span>
          @if (rule().weak) { <span>{{ 'plans.stat.pairAlways' | translate }}</span> }
        }
      }
      @if (rule().otherwise.length) {
        <span>{{ 'plans.stat.otherwise' | translate: { moves: otherwise() | san: 'text' } }}</span>
      }
    </p>
    @if (rule().obvious) { <p class="stat">{{ 'plans.stat.obvious' | translate: { move: ownDots() + (rule().san | san) } }}</p> }
    <ng-content />
  `,
  styles: [`
    :host {
      display: block; margin: 8px 0; padding: 10px 12px; border-radius: 8px;
      border-left: 4px solid var(--rh-success);
      background: color-mix(in srgb, var(--rh-success) 12%, transparent);
    }
    :host(.weak) { border-left-color: var(--rh-warn); background: color-mix(in srgb, var(--rh-warn) 12%, transparent); }
    .sentence { margin: 0; font-size: 1rem; }
    .sentence b { font-weight: 600; }
    .sentence.own { font-weight: 500; overflow-wrap: anywhere; }
    .sentence.suggested { font-size: 13px; color: color-mix(in srgb, var(--rh-ink) 65%, transparent); }
    .stat { margin: 2px 0 0; font-size: 13px; color: color-mix(in srgb, var(--rh-ink) 65%, transparent); }
  `],
  host: { '[class.weak]': 'rule().weak' },
})
export class PlanRuleComponent {
  readonly rule = input.required<PlanRule>();
  /** Trainierte Seite. */
  readonly color = input.required<PlanColor>();
  /** Linien des Kapitels (Nenner der Angaben „steht in n von m Linien“). */
  readonly lineCount = input(0);
  /** Eigener Wortlaut einer übernommenen Regel: steht dann oben, der vorgeschlagene Satz klein darunter. */
  readonly text = input<string | null>(null);

  private readonly suggested = viewChild.required<ElementRef<HTMLElement>>('suggested');
  /** Der vorgeschlagene Satz, wie er dasteht (Sprache und Zugschreibweise des Nutzers). */
  sentence(): string { return (this.suggested().nativeElement.textContent ?? '').replace(/\s+/g, ' ').trim(); }

  readonly parts = sentenceParts;
  readonly ownDots = computed(() => this.color() === 'b' ? '…' : '');
  readonly oppDots = computed(() => this.color() === 'w' ? '…' : '');
  readonly conditions = computed(() => {
    const r = this.rule();
    return r.feature ? [{ feature: r.feature, negated: r.negated }, ...(r.and ?? [])].map(c => featureText(c.feature, c.negated, this.color())) : [];
  });
  readonly otherwise = computed(() => this.rule().otherwise.map(s => this.ownDots() + s).join(', '));
}
