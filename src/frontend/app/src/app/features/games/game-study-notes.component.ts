import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, computed, inject, input } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { AnalysisNode, MAX_COMMENT_LENGTH } from '../analysis/analysis-tree';
import { SanPipe } from '../../shared/chess/san.pipe';
import { moveName } from '../../shared/board-view/move-name';
import { CalcAnnotateCardComponent } from '../courses/calc/calc-annotate-card.component';
import { CalcEval, CalcGlyph } from '../courses/calc/calc-tree.util';
import { GameStudyController } from './game-study-controller';

/** Symbole und Kommentar zum Zug auf dem Brett (Karte des Kalkulations-Modus): eine breite Zeile unter Brett und Knöpfen. */
@Component({
  selector: 'app-game-study-notes',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe, SanPipe, CalcAnnotateCardComponent],
  template: `
    @if (node(); as n) {
      <app-calc-annotate-card [strip]="true" [san]="n.san" [placeholder]="n.parent ? ('games.study.commentTo' | translate: { move: name(n) | san:'text' }) : ('games.study.commentStart' | translate)" [commentOnly]="!n.parent" [glyph]="notes().glyph" [evaluation]="notes().evaluation"
                              [comment]="comment()" (commentChange)="type(n, $event)" [commentMaxLength]="maxComment"
                              (glyphPicked)="study().setGlyph($event)" (evalPicked)="study().setEvaluation($event)"
                              (cleared)="study().clearNotes()" (commentSaved)="saveComment()"><ng-content /></app-calc-annotate-card>
    } @else {
      <p>{{ 'games.study.foreignLine' | translate }}</p>
    }
  `,
  styles: [`:host { display: block; } p { margin: 0; font-size: 0.85rem; color: var(--mat-sys-on-surface-variant); }`],
})
export class GameStudyNotesComponent implements OnDestroy {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly study = input.required<GameStudyController>();
  /** Zug auf dem Brett im eigenen Baum; `null` in einer fremden Linie. */
  readonly node = input<AnalysisNode | null>(null);

  readonly maxComment = MAX_COMMENT_LENGTH;
  /** Kommentar-Entwurf, bis das Feld verlassen wird — er gehört dem Zug, an dem er begonnen wurde. */
  draft: { node: AnalysisNode; text: string } | null = null;

  /** Die Knoten sind veränderlich: nach jeder Änderung baut die Steuerung ihre Ansicht neu, daran hängt auch dies. */
  readonly notes = computed(() => {
    this.study().revision();
    const n = this.node();
    return { glyph: (n?.glyph ?? null) as CalcGlyph | null, evaluation: (n?.evaluation ?? null) as CalcEval | null };
  });

  name(n: AnalysisNode): string { return moveName(n.fen, n.san); }

  comment(): string {
    const n = this.node();
    return this.draft && this.study().resolve(this.draft.node) === n ? this.draft.text : n?.comment ?? '';
  }

  /** Ein Zug auf dem Brett nimmt dem Feld den Fokus nicht: den Entwurf zum Zug davor erst sichern. */
  type(node: AnalysisNode, text: string): void {
    if (this.draft && this.study().resolve(this.draft.node) !== node) this.saveComment();
    this.draft = { node, text };
  }

  saveComment(): void {
    const d = this.draft;
    this.draft = null;
    if (d) this.study().setComment(d.node, d.text);
  }

  /** `false`, wenn das Feld gerade nicht zu sehen ist (Handy, anderer Reiter). */
  focus(): boolean {
    const field = this.host.nativeElement.querySelector('textarea');
    if (!field?.offsetParent) return false;
    field.focus();
    return true;
  }

  ngOnDestroy(): void { this.saveComment(); }
}
