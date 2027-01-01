import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import type { RepertoireDetail } from '../../../core/models';
import type { ParsedGame } from '../../../shared/pgn-viewer/pgn-parser';
import type { TrainColor } from '../../../shared/repertoire/repertoire-color.util';
import { NO_DECISIONS, RepertoireDecisions } from '../decisions/repertoire-decisions';
import { RepertoireTrainingService } from '../repertoire-training.service';
import type { CourseNote } from '../take/own-notes';
import { SupplementsDialogComponent, SupplementsDialogData } from './supplements-dialog.component';
import { lostChoices, supplementLines } from './supplements';

/** Zeile „Ergänzungen (n)“ über der Linienliste; mit Hinweisen, wenn eine Kurs-Aktualisierung etwas überholt hat. */
@Component({
  selector: 'app-repertoire-supplements',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe],
  template: `
    @if (count() || lost().length) {
      <button mat-button type="button" (click)="open()">
        <mat-icon>edit_note</mat-icon>{{ 'repertoire.supplements.row' | translate: { count: count() } }}
        @if (hints(); as n) { <span class="hints">{{ (n === 1 ? 'repertoire.supplements.hintOne' : 'repertoire.supplements.hints') | translate: { count: n } }}</span> }
      </button>
    }
  `,
  styles: [`
    :host { display: block; }
    button { width: 100%; min-height: 44px; justify-content: flex-start; }
    .hints { margin-left: 8px; padding: 1px 8px; border-radius: 999px; font-size: 0.75rem; color: var(--mat-sys-on-secondary-container); background: var(--mat-sys-secondary-container); }
  `],
})
export class RepertoireSupplementsComponent {
  private readonly training = inject(RepertoireTrainingService);
  private readonly dialog = inject(MatDialog);

  readonly repertoire = input.required<RepertoireDetail>();
  /** Ohne Info-Linien. */
  readonly games = input.required<readonly ParsedGame[]>();
  /** Eigene Kommentare an Zügen des Kurses. */
  readonly notes = input<readonly CourseNote[]>([]);
  /** Neue Funktion, sobald sich eine Farbe ändert. */
  readonly colorOf = input.required<(line: ParsedGame) => TrainColor>();
  readonly changed = output<void>();

  /** Nur für die Hinweise; ohne Antwort fehlen sie. */
  private readonly decisions = signal<RepertoireDecisions>(NO_DECISIONS);
  private readonly content = computed(() => ({ lines: this.games(), colorOf: this.colorOf(), decisions: this.decisions() }));
  readonly lines = computed(() => supplementLines(this.content()));
  readonly count = computed(() => this.lines().length + this.notes().length);
  readonly lost = computed(() => lostChoices(this.content()));
  readonly hints = computed(() => this.lost().length + this.lines().filter(l => l.inCourse).length);
  private readonly id = computed(() => this.repertoire().id);

  constructor() {
    effect(onCleanup => {
      const sub = this.training.getConfig(this.id()).subscribe({ next: c => this.decisions.set(c.decisions ?? NO_DECISIONS), error: () => { /* siehe oben */ } });
      onCleanup(() => sub.unsubscribe());
    });
  }

  open(): void {
    const { id, name, ownEditsLocked, ownLinesAllowed } = this.repertoire();
    this.dialog.open<SupplementsDialogComponent, SupplementsDialogData>(SupplementsDialogComponent, {
      data: { repertoireId: id, name, lines: this.lines, notes: this.notes, lost: this.lost, locked: !!ownEditsLocked && !ownLinesAllowed, changed: () => this.changed.emit() },
      width: '560px', maxWidth: '94vw', autoFocus: 'dialog',
    });
  }
}
