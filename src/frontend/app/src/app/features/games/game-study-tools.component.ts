import { ChangeDetectionStrategy, Component, OnDestroy, computed, inject, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { SnackbarService } from '../../core/snackbar.service';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { ShortcutKeyPipe } from '../../shared/shortcuts/shortcut-key.pipe';
import { AnalysisNode } from '../analysis/analysis-tree';
import { GameStudyController } from './game-study-controller';

/**
 * Fußzeile der Zugliste an der eigenen Partie: Variante hochstufen, ab hier löschen, „In Analyse öffnen“. Knöpfe, die an diesem
 * Zug nichts tun, sind gesperrt statt weg — so verschiebt sich nichts.
 */
@Component({
  selector: 'app-game-study-tools',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe, IconLabelDirective, ShortcutKeyPipe],
  template: `
    @if (study().active()) {
      <button mat-icon-button type="button" class="promote" [disabled]="!promotable()" (click)="study().promote()"
              [appIconLabel]="'analysis.tree.promote' | translate"><mat-icon>arrow_upward</mat-icon></button>
      <button mat-icon-button type="button" class="remove" [attr.aria-keyshortcuts]="'removeLine' | shortcutKey: true" [disabled]="!removable()" (click)="remove()"
              [appIconLabel]="'analysis.tree.deleteFrom' | translate"><mat-icon>delete</mat-icon></button>
    }
    <button mat-icon-button type="button" class="to-analysis-btn" (click)="openAnalysis.emit()" [attr.aria-keyshortcuts]="'analysis' | shortcutKey: true"
            [appIconLabel]="'games.openInAnalysis' | translate"><mat-icon>biotech</mat-icon></button>
  `,
  styles: [`
    :host { display: flex; align-items: center; width: 100%; min-height: 44px; }
    .to-analysis-btn { margin-left: auto; }
    @media (pointer: coarse) { button { --mat-icon-button-state-layer-size: 44px; width: 44px; height: 44px; padding: 10px; } }
  `],
})
export class GameStudyToolsComponent implements OnDestroy {
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);

  readonly study = input.required<GameStudyController>();
  /** Zug auf dem Brett im eigenen Baum; `null` in einer fremden Linie. */
  readonly node = input<AnalysisNode | null>(null);
  readonly openAnalysis = output<void>();

  readonly removable = computed(() => { this.study().revision(); const n = this.node(); return !!n && !this.study().isGame(n); });
  readonly promotable = computed(() => { this.study().revision(); return !!this.node() && this.study().canPromote(); });

  private undoBar?: ReturnType<SnackbarService['show']>;

  remove(): void {
    const undo = this.study().remove();
    if (!undo) return;
    this.undoBar = this.snackbar.show(this.translate.instant('games.study.removed'), { action: 'common.undo', duration: 6000 });
    this.undoBar.onAction().subscribe(undo);
  }

  /** „Rückgängig“ gilt nur, solange die Partie offen ist. */
  ngOnDestroy(): void { this.undoBar?.dismiss(); }
}
