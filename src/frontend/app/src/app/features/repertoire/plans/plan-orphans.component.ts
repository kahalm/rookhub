import { ChangeDetectionStrategy, Component, DestroyRef, inject, input, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Observable } from 'rxjs';
import { apiErrorText } from '../../../core/api-error';
import { SnackbarService } from '../../../core/snackbar.service';
import { ConfirmService } from '../../../shared/confirm-dialog/confirm-dialog.component';
import { CountPipe } from '../../../shared/format/count';
import { PlanOrphan } from './plans.models';
import { RepertoirePlansService } from './plans.service';

/**
 * Hinweis über „Meine Merkregeln“: Regeln, deren Kapitel in der PGN nicht mehr so heißt. Sie lassen sich in das gezeigte
 * Kapitel übernehmen oder löschen, beides mit Rückfrage. Welches Kapitel das umbenannte ist, weiß nur der Nutzer.
 */
@Component({
  selector: 'app-plan-orphans',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe, CountPipe],
  template: `
    @for (o of orphans(); track o.chapter) {
      <div class="orphan">
        <p>{{ (o.rules === 1 ? 'plans.orphans.one' : 'plans.orphans.many') | translate: { count: o.rules | count, chapter: name(o.chapter) } }}</p>
        <div class="actions">
          <button mat-button type="button" class="move" [disabled]="busy()" (click)="move(o)">
            <mat-icon>drive_file_move</mat-icon>{{ 'plans.orphans.move' | translate }}
          </button>
          <button mat-button type="button" class="delete" [disabled]="busy()" (click)="remove(o)">
            <mat-icon>delete</mat-icon>{{ 'common.delete' | translate }}
          </button>
        </div>
      </div>
    }
  `,
  styles: [`
    :host { display: block; }
    .orphan { margin-bottom: 16px; padding: 12px 16px 4px; border-radius: 12px; background: var(--mat-sys-surface-container); }
    p { margin: 0; overflow-wrap: anywhere; }
    .actions { display: flex; flex-wrap: wrap; margin-left: -12px; }
  `],
})
export class PlanOrphansComponent {
  readonly repertoireId = input.required<number>();
  /** Das gezeigte Kapitel: Ziel beim Übernehmen. */
  readonly chapter = input.required<string>();
  readonly orphans = input.required<readonly PlanOrphan[]>();
  /** Was danach noch ohne Kapitel ist. */
  readonly changed = output<PlanOrphan[]>();
  readonly busy = signal(false);

  private readonly api = inject(RepertoirePlansService);
  private readonly confirm = inject(ConfirmService);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);
  private readonly destroyRef = inject(DestroyRef);

  /** PGN-Platzhalter („?“, leer) nie zeigen (DESIGN 6). */
  name(chapter: string): string { return chapter && chapter !== '?' ? chapter : this.translate.instant('repertoire.lines.noChapter'); }

  move(o: PlanOrphan): void {
    const to = this.chapter();
    this.confirm.ask('plans.orphans.moveConfirm', { count: o.rules, from: this.name(o.chapter), to: this.name(to) },
      { confirm: this.translate.instant('plans.saved.keep') })
      .subscribe(ok => { if (ok) this.run(this.api.moveRules(this.repertoireId(), o.chapter, to)); });
  }

  remove(o: PlanOrphan): void {
    this.confirm.ask('plans.orphans.deleteConfirm', { count: o.rules, chapter: this.name(o.chapter) })
      .subscribe(ok => { if (ok) this.run(this.api.deleteOrphans(this.repertoireId(), o.chapter)); });
  }

  private run(call: Observable<PlanOrphan[]>): void {
    this.busy.set(true);
    call.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: left => { this.busy.set(false); this.changed.emit(left); },
      error: err => { this.busy.set(false); this.snackbar.warn(apiErrorText(err, this.translate, 'plans.orphans.failed')); },
    });
  }
}
