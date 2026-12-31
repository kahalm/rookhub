import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, computed, inject, input } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { AnalysisNode, MAX_COMMENT_LENGTH } from '../analysis/analysis-tree';
import { CalcAnnotateCardComponent } from '../courses/calc/calc-annotate-card.component';
import { CalcEval, CalcGlyph } from '../courses/calc/calc-tree.util';
import { GameStudyController } from './game-study-controller';

/** Symbole und Kommentar zum Zug auf dem Brett (Karte des Kalkulations-Modus) — Inhalt des Reiters „Kommentar“. */
@Component({
  selector: 'app-game-study-notes',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe, CalcAnnotateCardComponent],
  template: `
    @if (node(); as n) {
      <app-calc-annotate-card [san]="n.san" [commentOnly]="!n.parent" [glyph]="notes().glyph" [evaluation]="notes().evaluation"
                              [comment]="comment()" (commentChange)="draft = { node: n, text: $event }" [commentMaxLength]="maxComment"
                              (glyphPicked)="study().setGlyph($event)" (evalPicked)="study().setEvaluation($event)"
                              (cleared)="study().clearNotes()" (commentSaved)="saveComment()" />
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

  comment(): string {
    const n = this.node();
    return this.draft?.node === n ? this.draft?.text ?? '' : n?.comment ?? '';
  }

  saveComment(): void {
    const d = this.draft;
    this.draft = null;
    if (d) this.study().setComment(d.node, d.text);
  }

  focus(): void { this.host.nativeElement.querySelector('textarea')?.focus(); }

  ngOnDestroy(): void { this.saveComment(); }
}
