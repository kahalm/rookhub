import { ChangeDetectionStrategy, Component, computed, input, linkedSignal, output } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import { SanPipe } from '../../shared/chess/san.pipe';
import { PHONE_QUERY, mediaSignal } from '../../shared/layout/wide-media';
import type { BranchMove, LineBranch } from './repertoire-line-branches';

/**
 * Wo sich die Linie von den anderen des Repertoires unterscheidet, in einer Zeile (#88): der Weg über die früheren Verzweigungen, dann
 * die Züge der letzten mit ihrem Lernstand als Kreis (Zahl im Tooltip). Ein Klick wählt den Zug.
 */
@Component({
  selector: 'app-line-branches',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule, TranslatePipe, SanPipe],
  host: { role: 'group', '[class.all]': 'all()' },
  template: `
    <span class="cdk-visually-hidden">{{ 'repertoireTrainer.branches' | translate }}</span>
    @if (way().length > crumbs().length) { <span class="cut">…</span> }
    @for (c of crumbs(); track c.ply) {
      <button type="button" class="crumb" [matTooltip]="'repertoireTrainer.branchBack' | translate" (click)="choose(c, $event)">{{ c.label | san:'text' }}</button>
      <mat-icon class="to" aria-hidden="true">chevron_right</mat-icon>
    }
    <span class="nr">{{ number() }}</span>
    @for (m of shown(); track m.label) {
      <button type="button" class="branch-move" [class.done]="m.learned === m.lines" [class.open]="!m.learned" [class.outside]="m.outside" [attr.aria-current]="m.current ? 'true' : null"
              [attr.aria-label]="(m.label | san:'text') + ': ' + (tip(m) | translate: { learned: m.learned, lines: m.lines })"
              [matTooltip]="tip(m) | translate: { learned: m.learned, lines: m.lines }" (click)="choose(m, $event)">
        <span class="part" [style.--part.%]="100 * m.learned / m.lines" aria-hidden="true">@if (m.learned === m.lines) { <mat-icon>check</mat-icon> }</span>
        <span class="san">{{ m.san | san }}</span>
      </button>
    }
    @if (hidden(); as n) {
      <button type="button" class="more" [matTooltip]="'repertoireTrainer.branchAll' | translate" [attr.aria-label]="'repertoireTrainer.branchAll' | translate" (click)="all.set(true); $event.stopPropagation()">+{{ n }}</button>
    } @else if (all()) {
      <button type="button" class="more" (click)="all.set(false); $event.stopPropagation()">{{ 'common.showLess' | translate }}</button>
    }
  `,
  styles: [`
    :host { display: flex; align-items: center; gap: 2px; min-width: 0; min-height: 40px; overflow: auto hidden; scrollbar-width: none; font-size: 0.9375rem; }
    :host > * { flex: none; }
    :host(.all) { flex-wrap: wrap; max-height: 132px; overflow: hidden auto; }
    button { height: 30px; padding: 0 4px; border: 0; border-radius: 15px; background: none; color: inherit; font: inherit; white-space: nowrap; cursor: pointer; }
    button:hover { background: color-mix(in srgb, currentColor 10%, transparent); }
    button:focus-visible { outline: 2px solid var(--mat-sys-primary); outline-offset: -2px; }
    .crumb, .nr, .to, .cut { color: var(--mat-sys-on-surface-variant); }
    .to { width: 16px; height: 16px; font-size: 16px; }
    .nr { margin: 0 2px 0 4px; font-size: 0.875rem; }
    .branch-move { display: inline-flex; align-items: center; gap: 5px; padding: 0 9px 0 6px; font-weight: 500; }
    .branch-move[aria-current] { background: var(--mat-sys-secondary-container); color: var(--mat-sys-on-secondary-container); }
    /* Der Kreis füllt sich mit dem gelernten Anteil. */
    .part { box-sizing: border-box; display: grid; place-items: center; width: 16px; height: 16px; border: 2px solid var(--rh-info); border-radius: 50%;
      background: conic-gradient(var(--rh-info) var(--part), transparent 0); }
    .open .part { border-color: color-mix(in srgb, currentColor 60%, transparent); }
    .done .part { border: 0; background: var(--rh-success); color: var(--mat-sys-surface); }
    .part mat-icon { width: 13px; height: 13px; font-size: 13px; font-weight: 700; }
    .outside:not([aria-current]) { color: var(--mat-sys-on-surface-variant); font-weight: 400; }
    .outside .part { border-style: dashed; }
    .more { padding: 0 10px; color: var(--mat-sys-primary); font-weight: 500; }
    @media (pointer: coarse) { button { height: 40px; border-radius: 20px; } }
  `],
})
export class LineBranchesComponent {
  /** Verzweigungen in der Reihenfolge der Züge; die letzte zeigt ihre Alternativen. */
  readonly path = input.required<readonly LineBranch[]>();
  readonly pick = output<BranchMove>();

  private readonly phone = mediaSignal(PHONE_QUERY);
  private readonly branch = computed(() => this.path()[this.path().length - 1]);
  /** Alle Züge ausgeklappt; an der nächsten Verzweigung wieder zu. */
  readonly all = linkedSignal({ source: () => this.branch().moves.map(m => m.label).join(), computation: () => false });
  readonly number = computed(() => { const m = this.branch().moves[0]; return m.label.slice(0, m.label.length - m.san.length); });
  /** Die gespielten Züge der früheren Verzweigungen. */
  readonly way = computed(() => this.path().slice(0, -1).flatMap(b => b.moves.find(m => m.current) ?? []));
  readonly crumbs = computed(() => this.way().slice(this.phone() ? -1 : -3));
  /** Die ersten Züge und immer der eigene; ein einzelner übriger wird nicht versteckt. */
  readonly shown = computed(() => {
    const { moves } = this.branch(), max = this.phone() ? 4 : 6;
    if (this.all() || moves.length <= max + 1) return moves;
    const first = moves.slice(0, max);
    return first.some(m => m.current) ? first : [...moves.slice(0, max - 1), ...moves.filter(m => m.current)];
  });
  readonly hidden = computed(() => this.branch().moves.length - this.shown().length);

  tip(m: BranchMove): string { return 'repertoireTrainer.' + (m.outside ? 'branchOutside' : 'branchLearned'); }
  choose(m: BranchMove, event: Event): void { event.stopPropagation(); this.pick.emit(m); }
}
