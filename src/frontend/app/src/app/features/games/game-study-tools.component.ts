import { ChangeDetectionStrategy, Component, OnDestroy, computed, inject, input, model, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { SnackbarService } from '../../core/snackbar.service';
import { ShortcutKeyPipe } from '../../shared/shortcuts/shortcut-key.pipe';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { AnalysisNode, MAX_COMMENT_LENGTH } from '../analysis/analysis-tree';
import { CalcAnnotateCardComponent } from '../courses/calc/calc-annotate-card.component';
import { CalcEval, CalcGlyph } from '../courses/calc/calc-tree.util';
import { GameStudyController } from './game-study-controller';

/**
 * Fußzeile der Zugliste an der eigenen Partie: Zug anmerken (Karte des Kalkulations-Modus, klappt auf), Variante hochstufen, ab
 * hier löschen, „In Analyse öffnen“. Knöpfe, die an diesem Zug nichts tun, sind gesperrt statt weg — so verschiebt sich nichts.
 */
@Component({
  selector: 'app-game-study-tools',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe, IconLabelDirective, ShortcutKeyPipe, CalcAnnotateCardComponent],
  template: `
    @let n = node();
    @if (open() && n) {
      <app-calc-annotate-card [san]="n.san" [commentOnly]="!n.parent" [glyph]="notes().glyph" [evaluation]="notes().evaluation"
                              [comment]="comment()" (commentChange)="draft = { node: n, text: $event }" [commentMaxLength]="maxComment"
                              (glyphPicked)="study().setGlyph($event)" (evalPicked)="study().setEvaluation($event)"
                              (cleared)="study().clearNotes()" (commentSaved)="saveComment()" />
    }
    <div class="row">
      @if (study().active()) {
        <button mat-icon-button type="button" class="annotate" [attr.aria-keyshortcuts]="'note' | shortcutKey: true" [class.on]="open()" [attr.aria-expanded]="open()" [disabled]="!n && !open()"
                (click)="toggle()" [appIconLabel]="'games.study.annotate' | translate"><mat-icon>edit_note</mat-icon></button>
        <button mat-icon-button type="button" class="promote" [disabled]="!promotable()" (click)="study().promote()"
                [appIconLabel]="'analysis.tree.promote' | translate"><mat-icon>arrow_upward</mat-icon></button>
        <button mat-icon-button type="button" class="remove" [attr.aria-keyshortcuts]="'removeLine' | shortcutKey: true" [disabled]="!removable()" (click)="remove()"
                [appIconLabel]="'analysis.tree.deleteFrom' | translate"><mat-icon>delete</mat-icon></button>
      }
      <button mat-icon-button type="button" class="to-analysis-btn" (click)="openAnalysis.emit()" [attr.aria-keyshortcuts]="'analysis' | shortcutKey: true"
              [appIconLabel]="'games.openInAnalysis' | translate"><mat-icon>biotech</mat-icon></button>
    </div>
  `,
  styles: [`
    :host { display: flex; flex-direction: column; width: 100%; }
    app-calc-annotate-card { flex: 0 1 auto; min-height: 0; }
    .row { display: flex; align-items: center; justify-content: center; flex: none; min-height: 44px; }
    .row .to-analysis-btn { margin-left: auto; }
    @media (pointer: coarse) { .row button { --mat-icon-button-state-layer-size: 44px; width: 44px; height: 44px; padding: 10px; } }
    .annotate.on { color: var(--rh-accent); }
  `],
})
export class GameStudyToolsComponent implements OnDestroy {
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);

  readonly study = input.required<GameStudyController>();
  /** Zug auf dem Brett im eigenen Baum; `null` in einer fremden Linie. */
  readonly node = input<AnalysisNode | null>(null);
  readonly open = model(false);
  readonly openAnalysis = output<void>();

  readonly maxComment = MAX_COMMENT_LENGTH;
  /** Kommentar-Entwurf, bis das Feld verlassen wird — er gehört dem Zug, an dem er begonnen wurde. */
  draft: { node: AnalysisNode; text: string } | null = null;

  /** Die Knoten sind veränderlich: nach jeder Änderung baut die Steuerung ihre Ansicht neu, daran hängt auch dies. */
  readonly notes = computed(() => {
    this.study().revision();
    const n = this.node();
    return { glyph: (n?.glyph ?? null) as CalcGlyph | null, evaluation: (n?.evaluation ?? null) as CalcEval | null };
  });
  readonly removable = computed(() => { this.study().revision(); const n = this.node(); return !!n && !this.study().isGame(n); });
  readonly promotable = computed(() => { this.study().revision(); return !!this.node() && this.study().canPromote(); });

  comment(): string {
    const n = this.node();
    return this.draft?.node === n ? this.draft?.text ?? '' : n?.comment ?? '';
  }

  toggle(): void { this.saveComment(); this.open.update(o => !o); }

  saveComment(): void {
    const d = this.draft;
    this.draft = null;
    if (d) this.study().setComment(d.node, d.text);
  }

  remove(): void {
    this.saveComment();
    const undo = this.study().remove();
    if (!undo) return;
    this.snackbar.show(this.translate.instant('games.study.removed'), { action: 'common.undo', duration: 6000 }).onAction().subscribe(undo);
  }

  ngOnDestroy(): void { this.saveComment(); }
}
