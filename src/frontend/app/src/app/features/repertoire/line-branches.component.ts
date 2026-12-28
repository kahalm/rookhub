import { ChangeDetectionStrategy, Component, booleanAttribute, input, output } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import { SanPipe } from '../../shared/chess/san.pipe';
import type { BranchMove } from './repertoire-line-branches';

/** Züge des Repertoires an einer Verzweigung, mit Lernstand. Ein Klick wählt den Zug. `compact`: nur Symbol und Zug, in einer Zeile. */
@Component({
  selector: 'app-line-branches',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule, TranslatePipe, SanPipe],
  host: { '[class.compact]': 'compact()' },
  template: `
    <h3>{{ 'repertoireTrainer.branches' | translate }}</h3>
    <ul>
      @for (m of moves(); track m.label) {
        <li>
          <button type="button" class="branch-move" [class.done]="m.learned === m.lines" [class.open]="!m.learned" [attr.aria-current]="m.current ? 'true' : null"
                  [matTooltip]="compact() ? ('repertoireTrainer.branchLearned' | translate: { learned: m.learned, lines: m.lines }) : ''" (click)="pick.emit(m); $event.stopPropagation()">
            <mat-icon aria-hidden="true">{{ m.learned === m.lines ? 'check_circle' : m.learned ? 'timelapse' : 'radio_button_unchecked' }}</mat-icon>
            <span class="san">{{ m.label | san:'text' }}</span>
            <span class="bar" aria-hidden="true"><span [style.width.%]="100 * m.learned / m.lines"></span></span>
            <span class="count">{{ 'repertoireTrainer.branchLearned' | translate: { learned: m.learned, lines: m.lines } }}</span>
          </button>
        </li>
      }
    </ul>
  `,
  styles: [`
    :host { display: flex; flex-direction: column; min-height: 0; }
    h3 { flex: none; margin: 0; padding: 6px 12px 4px; font-size: 0.8rem; font-weight: 500; line-height: 1.4; color: color-mix(in srgb, var(--rh-ink) 65%, transparent); }
    ul { flex: 1; min-height: 0; margin: 0; padding: 0; list-style: none; overflow-y: auto; overscroll-behavior: contain; }
    li + li { border-top: 1px solid color-mix(in srgb, currentColor 10%, transparent); }
    .branch-move { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 36px; padding: 0 12px; border: 0; background: none; color: inherit;
      font: inherit; font-size: 0.9rem; text-align: left; cursor: pointer; }
    .branch-move:hover { background: color-mix(in srgb, currentColor 6%, transparent); }
    .branch-move:focus-visible { outline: 2px solid var(--mat-sys-primary); outline-offset: -2px; }
    .branch-move[aria-current] { background: var(--mat-sys-secondary-container); color: var(--mat-sys-on-secondary-container); }
    mat-icon { flex: none; font-size: 20px; width: 20px; height: 20px; color: var(--rh-info); }
    .done mat-icon { color: var(--rh-success); }
    .open mat-icon { color: color-mix(in srgb, var(--rh-ink) 55%, transparent); }
    .san { flex: none; min-width: 6rem; font-weight: 500; }
    .bar { flex: 1; min-width: 24px; height: 6px; border-radius: 3px; overflow: hidden; background: color-mix(in srgb, currentColor 15%, transparent); }
    .bar span { display: block; height: 100%; background: var(--rh-success); }
    .count { flex: none; min-width: 7.5rem; font-size: 0.8rem; text-align: right; font-variant-numeric: tabular-nums; }
    :host(.compact) { flex-direction: row; align-items: center; min-width: 0; }
    :host(.compact) h3, :host(.compact) .bar { display: none; }
    :host(.compact) .count { position: absolute; width: 1px; height: 1px; min-width: 0; overflow: hidden; clip-path: inset(50%); }
    :host(.compact) ul { display: flex; gap: 4px; overflow: auto hidden; }
    :host(.compact) li { flex: none; border: 0; }
    :host(.compact) .branch-move { position: relative; gap: 4px; padding: 0 10px 0 6px; border: 1px solid color-mix(in srgb, currentColor 20%, transparent); border-radius: 999px; }
    :host(.compact) .san { min-width: 0; }
    @media (pointer: coarse) { .branch-move { min-height: 44px; } }
  `],
})
export class LineBranchesComponent {
  readonly moves = input.required<readonly BranchMove[]>();
  readonly compact = input(false, { transform: booleanAttribute });
  readonly pick = output<BranchMove>();
}
