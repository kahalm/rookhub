import { isBoardHotkey } from '../../shared/keyboard.util';
import type { TrainerSession } from './repertoire-trainer-session';

/** Was die Seite selbst zu den Tasten beiträgt; alles andere macht die Sitzung. */
export interface TrainerKeyActions {
  canPause: boolean;
  pauseLine(): void;
  canToggleComments: boolean;
  toggleShowComments(): void;
  reviewEngineAvailable: boolean;
  toggleReviewEngine(): void;
  analysisLink: string | null;
}

/** Leertaste/Enter = „Weiter" (wie Klick/Tippen); „h" = Tipp, „s" = Linie überspringen, „p" = Linie pausieren,
 *  „k" = Kommentare zeigen an/aus; nach einem Fehlzug „m" = Mausrutscher, „l" = Lösung zeigen; bei fertiger Linie „e" = Engine,
 *  „a" = Analysebrett;
 *  beim Lernen ← = Zug zurück; im „Linie fertig"-Kasten ←/→/Pos1/Ende = durch die Linie klicken. */
export function handleTrainerKey(e: KeyboardEvent, s: TrainerSession, page: TrainerKeyActions): void {
  if (!isBoardHotkey(e)) return;
  if (press(e.key.length === 1 ? e.key.toLowerCase() : e.key, s, page)) e.preventDefault();
}

/** `true`, wenn die Taste etwas bewirkt hat. */
function press(key: string, s: TrainerSession, page: TrainerKeyActions): boolean {
  switch (key) {
    case 'ArrowLeft':
      if (s.canStepBack) { s.stepBack(); return true; }
      return s.canReview && (s.reviewStep(-1), true);
    case 'ArrowRight': return s.canReview && (s.reviewStep(1), true);
    case 'Home': return s.canReview && (s.reviewTo(0), true);
    case 'End': return s.canReview && (s.reviewTo(s.currentPly), true);
    case 'h': return s.canHint && (s.hint(), true);
    case 's': return s.canSkip && (s.skipLine(), true);
    case 'p': return page.canPause && (page.pauseLine(), true);
    case 'k': return page.canToggleComments && (page.toggleShowComments(), true);
    case 'm': return openMistake(s) && (s.mouseslip(), true);
    case 'l': return openMistake(s) && (s.showSolution(), true);
    case 'e': return s.canReview && page.reviewEngineAvailable && (page.toggleReviewEngine(), true);
    case 'a':
      if (!s.canReview || !page.analysisLink) return false;
      window.open(page.analysisLink, '_blank', 'noopener');
      return true;
    case ' ': case 'Spacebar': case 'Enter':
      if (s.phase === 'FEEDBACK' && s.outcome === 'wrong' && s.wrongRevealed) { s.continueAfterWrong(); return true; }
      return s.tap();
    default: return false;
  }
}

/** Fehlzug, zu dem noch nichts entschieden ist. */
function openMistake(s: TrainerSession): boolean {
  return s.phase === 'FEEDBACK' && s.outcome === 'wrong' && !s.wrongRevealed;
}
