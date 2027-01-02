import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { SanPipe } from '../chess/san.pipe';
import { IconLabelDirective } from '../icon-label/icon-label.directive';
import { ChessBoardComponent } from '../pgn-viewer/chess-board.component';
import { ShortcutKeyPipe } from '../shortcuts/shortcut-key.pipe';
import { PresentShow } from './present-frame';
import { boardArrows, moveSquares } from './present-screen-board';
import { PresentService } from './present.service';

const SHOW: readonly { key: keyof PresentShow; icon: string }[] = [
  { key: 'title', icon: 'title' }, { key: 'arrows', icon: 'north_east' }, { key: 'moves', icon: 'format_list_numbered' },
  { key: 'comment', icon: 'chat' }, { key: 'engine', icon: 'leaderboard' }, { key: 'lines', icon: 'memory' },
];

/** Leiste über der Seite, solange präsentiert wird: was das Publikum sieht, Einfrieren, Auflösen, Werten, Beenden. */
@Component({
  selector: 'app-present-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe, SanPipe, IconLabelDirective, ShortcutKeyPipe, ChessBoardComponent],
  template: `
    <section class="bar" [class.held]="present.frozen()" [attr.aria-label]="'present.title' | translate">
      @if (present.frame(); as f) {
        <app-chess-board class="mini" fullscreenMode="none" [fen]="f.fen" [flipped]="f.flipped" [lastMove]="last()" [arrows]="arrows()"
                         [attr.title]="'present.sees' | translate" />
      }
      <div class="text">
        <b role="status">{{ status() | translate: { move: move() | san:'text' } }}</b>
        <div class="show" role="group" [attr.aria-label]="'present.sees' | translate">
          <small>{{ 'present.sees' | translate }}</small>
          @for (s of show; track s.key) {
            <button mat-icon-button type="button" [class.on]="present.show()[s.key]" [attr.aria-pressed]="present.show()[s.key]"
                    (click)="present.setShow(patch(s.key))" [appIconLabel]="'present.show.' + s.key | translate"><mat-icon>{{ s.icon }}</mat-icon></button>
          }
        </div>
        @if (present.inTask()) { <small class="scoring">{{ (present.counted() ? 'present.scoringAlways' : present.scoring() ? 'present.scoringOn' : 'present.scoringOff') | translate }}</small> }
      </div>
      <div class="actions">
        @if (present.hidden()) {
          <button mat-flat-button color="primary" type="button" class="release" (click)="present.release()">{{ 'present.release' | translate }}</button>
        }
        @if (present.inTask() && !present.counted()) {
          <button mat-icon-button type="button" class="score" [class.on]="present.scoring()" [attr.aria-pressed]="present.scoring()"
                  (click)="present.setScoring(!present.scoring())" [appIconLabel]="'present.score' | translate"><mat-icon>scoreboard</mat-icon></button>
        }
        <button mat-icon-button type="button" class="freeze" [class.on]="present.frozen()" [attr.aria-pressed]="present.frozen()" [attr.aria-keyshortcuts]="'freeze' | shortcutKey: true"
                (click)="present.toggleFrozen()" [appIconLabel]="(present.frozen() ? 'present.unfreeze' : 'present.freeze') | translate">
          <mat-icon>{{ present.frozen() ? 'play_arrow' : 'ac_unit' }}</mat-icon></button>
        <button mat-stroked-button type="button" class="stop" (click)="present.stop()">{{ 'present.end' | translate }}</button>
      </div>
    </section>
  `,
  styles: [`
    :host { display: block; }
    .bar { display: flex; align-items: center; gap: 12px; box-sizing: border-box; max-width: 1400px; margin: 8px auto 0; padding: 8px 12px;
      background: var(--mat-sys-surface-container-high); color: var(--mat-sys-on-surface); border-inline-start: 4px solid var(--rh-accent); border-radius: 8px; }
    .bar.held { border-inline-start-color: var(--rh-warn); }
    .mini { flex: none; width: 84px; pointer-events: none; }
    .text { flex: 1 1 0; min-width: 0; }
    .text small { font-size: 0.8125rem; color: var(--mat-sys-on-surface-variant); }
    .show { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
    .on { background: var(--mat-sys-secondary-container); color: var(--mat-sys-on-secondary-container); }
    .actions { flex: none; display: flex; align-items: center; gap: 8px; }
    @media (max-width: 768px) {
      .bar { flex-wrap: wrap; margin: 8px 8px 0; gap: 4px 12px; }
      .mini, .show small { display: none; }
      .text { flex-basis: 100%; }
      .actions { width: 100%; flex-wrap: wrap; justify-content: flex-end; }
    }
  `],
})
export class PresentBarComponent {
  protected readonly present = inject(PresentService);
  protected readonly show = SHOW;
  protected readonly last = computed(() => moveSquares(this.present.frame()?.lastMove));
  protected readonly arrows = computed(() => boardArrows(this.present.frame()?.arrows));
  protected readonly move = computed(() => this.present.frame()?.caption ?? '');

  protected readonly status = computed(() => {
    const p = this.present;
    if (p.link()?.trouble()) return 'present.status.trouble';
    if (p.frozen()) return this.move() ? 'present.status.frozenMove' : 'present.status.frozen';
    if (p.hidden()) return 'present.status.task';
    if (!p.hasBoard()) return p.frame() ? 'present.status.noBoard' : 'present.status.pickBoard';
    return p.link()?.kind === 'screen' ? 'present.status.screen' : 'present.status.window';
  });

  protected patch(key: keyof PresentShow): Partial<PresentShow> { return { [key]: !this.present.show()[key] }; }
}
