import type { TrainerPeek } from './repertoire-trainer-peek';
import type { TrainerSession } from './repertoire-trainer-session';

/**
 * Zurück und vor im Trainer, für die Leiste unter dem Brett und die Pfeiltasten: beim Ansehen und bei fertiger Linie blättert es,
 * beim Lernen heißt es „Zug zurück“ und „Weiter“. Jeder Schritt meldet, ob er etwas bewirkt hat.
 */
export class TrainerSteps {
  constructor(private readonly session: () => TrainerSession, private readonly peek: TrainerPeek, private readonly endPeek: () => void,
              private readonly lookAt: (position: number) => void) {}

  private get s(): TrainerSession { return this.session(); }
  private get learning(): boolean { return this.s.mode === 'learn'; }

  get canBack(): boolean {
    if (this.peek.isOpen) return this.peek.ply > 0 || !!this.peek.commentMove;
    return this.s.canReview ? this.s.reviewPly > 0 : this.s.canStepBack;
  }

  get canForward(): boolean {
    if (this.peek.isOpen) return this.peek.canStepOn || (this.learning && this.peek.atEnd);
    return this.s.canReview ? this.s.reviewPly < this.s.currentPly : this.learning && (this.s.phase === 'COMMENT' || this.s.learnWaits);
  }

  back(): boolean {
    if (this.peek.isOpen) this.peek.step(-1);
    else if (this.s.canReview) this.s.reviewStep(-1);
    else if (this.s.canStepBack) this.s.stepBack();
    else return false;
    return true;
  }

  forward(): boolean {
    if (this.peek.isOpen) { if (this.learning && this.peek.atEnd) this.endPeek(); else this.peek.step(1); return true; }
    if (this.s.canReview) { this.s.reviewStep(1); return true; }
    return this.learning && this.s.tap();
  }

  first(): boolean {
    if (this.peek.isOpen) this.peek.to(0);
    else if (this.s.canReview) this.s.reviewTo(0);
    else if (this.s.canStepBack) this.lookAt(0);
    else return false;
    return true;
  }

  last(): boolean {
    if (this.peek.isOpen) { if (this.learning && !this.peek.other) this.endPeek(); else this.peek.to(Infinity); return true; }
    if (this.s.canReview) { this.s.reviewTo(this.s.currentPly); return true; }
    return this.forward();
  }
}
