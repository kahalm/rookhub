import { ChangeDetectionStrategy, Component, booleanAttribute, input, output } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import { SanPipe } from '../../shared/chess/san.pipe';
import type { BranchMove } from './repertoire-line-branches';

/** Züge des Repertoires an einer Verzweigung, mit Lernstand. Ein Klick wählt den Zug. `compact`: ohne Überschrift, in einer Zeile. */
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
                  [matTooltip]="'repertoireTrainer.branchLearned' | translate: { learned: m.learned, lines: m.lines }" (click)="pick.emit(m); $event.stopPropagation()">
            <mat-icon aria-hidden="true">{{ m.learned === m.lines ? 'check_circle' : m.learned ? 'timelapse' : 'radio_button_unchecked' }}</mat-icon>
            <span class="san">{{ m.label | san:'text' }}</span>
            <span class="count">{{ m.learned }}/{{ m.lines }}</span>
          </button>
        </li>
      }
    </ul>
  `,
  styles: [`
    :host { display: flex; flex-direction: column; gap: 4px; min-width: 0; min-height: 0; }
    h3 { flex: none; margin: 0; font-size: 0.8rem; font-weight: 500; line-height: 1.4; color: var(--mat-sys-on-surface-variant); }
    ul { display: flex; flex-wrap: wrap; gap: 4px; min-height: 0; margin: 0; padding: 0; list-style: none; overflow: hidden auto; overscroll-behavior: contain; }
    .branch-move { display: flex; align-items: center; gap: 4px; min-height: 32px; padding: 0 10px 0 6px; border-radius: 999px; background: none; color: inherit;
      border: 1px solid var(--mat-sys-outline-variant); font: inherit; font-size: 0.875rem; cursor: pointer; }
    .branch-move:hover { background: color-mix(in srgb, currentColor 6%, transparent); }
    .branch-move:focus-visible { outline: 2px solid var(--mat-sys-primary); outline-offset: -2px; }
    .branch-move[aria-current] { background: var(--mat-sys-secondary-container); color: var(--mat-sys-on-secondary-container); }
    mat-icon { flex: none; font-size: 20px; width: 20px; height: 20px; color: var(--rh-info); }
    .done mat-icon { color: var(--rh-success); }
    .open mat-icon { color: color-mix(in srgb, var(--rh-ink) 55%, transparent); }
    .san { font-weight: 500; white-space: nowrap; }
    .count { font-size: 0.75rem; font-variant-numeric: tabular-nums; color: var(--mat-sys-on-surface-variant); }
    :host(.compact) h3 { display: none; }
    :host(.compact) ul { flex-wrap: nowrap; overflow: auto hidden; }
    :host(.compact) li { flex: none; }
    @media (pointer: coarse) { .branch-move { min-height: 44px; } }
  `],
})
export class LineBranchesComponent {
  readonly moves = input.required<readonly BranchMove[]>();
  readonly compact = input(false, { transform: booleanAttribute });
  readonly pick = output<BranchMove>();
}
