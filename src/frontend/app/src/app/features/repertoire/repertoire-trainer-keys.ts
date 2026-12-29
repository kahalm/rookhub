import { boardKey, isBoardHotkey } from '../../shared/keyboard.util';
import type { TrainerReading } from './repertoire-trainer-reading';
import type { TrainerPeek } from './repertoire-trainer-peek';
import type { TrainerSteps } from './repertoire-trainer-steps';
import type { TrainerVariants } from './repertoire-trainer-variants';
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
  treeLink: string | null;
  reading: TrainerReading;
  toggleReading(): void;
  peek: TrainerPeek;
  endPeek(): void;
  steps: TrainerSteps;
  variants: TrainerVariants;
}

/** Leertaste/Enter = „Weiter" (wie Klick/Tippen); „h" = Tipp, „s" = Linie überspringen, „p" = Linie pausieren,
 *  „k" = Kommentare zeigen an/aus; nach einem Fehlzug „m" = Mausrutscher, „l" = Lösung zeigen (beim Lernen: Zug zeigen); bei fertiger Linie „e" = Engine,
 *  „a" = Analysebrett; „b" = Stellung im Baum; „r" = Leseansicht (offen gehören ihr Pfeile und „e");
 *  beim Ansehen einer anderen Stellung blättern die Pfeile, Leertaste/Enter/Esc = zurück;
 *  ↓/↑ = Varianten im Kommentar ({@link TrainerVariants}); ←/→/Pos1/Ende wie die Leiste unter dem Brett ({@link TrainerSteps}). */
export function handleTrainerKey(e: KeyboardEvent, s: TrainerSession, page: TrainerKeyActions): void {
  if (!isBoardHotkey(e)) return;
  const key = boardKey(e);
  if (press(key.length === 1 ? key.toLowerCase() : key, s, page)) e.preventDefault();
}

/** `true`, wenn die Taste etwas bewirkt hat. */
function press(key: string, s: TrainerSession, page: TrainerKeyActions): boolean {
  if (page.peek.isOpen && !['s', 'p', 'k', 'r', 'b'].includes(key)) return pressPeek(key, page);
  const reading = page.reading.isOpen;
  if (reading && !['s', 'p', 'a', 'b', 'r', ' ', 'Spacebar', 'Enter'].includes(key)) return false;
  switch (key) {
    case 'r': return page.reading.available && (page.toggleReading(), true);
    case 'ArrowLeft': return page.steps.back();
    case 'ArrowRight': return page.steps.forward();
    case 'ArrowDown': return page.variants.down();
    case 'Home': return page.steps.first();
    case 'End': return page.steps.last();
    case 'h': return s.canHint && (s.hint(), true);
    case 's': return s.canSkip && (s.skipLine(), true);
    case 'p': return page.canPause && (page.pauseLine(), true);
    case 'k': return s.mode !== 'learn' && page.canToggleComments && (page.toggleShowComments(), true);
    case 'm': return openMistake(s) && (s.mouseslip(), true);
    case 'l':
      if (s.canShowMove) { s.showMove(); return true; }
      return openMistake(s) && (s.showSolution(), true);
    case 'e': return s.canReview && page.reviewEngineAvailable && (page.toggleReviewEngine(), true);
    case 'a':
      if (!s.canReview || !page.analysisLink) return false;
      window.open(page.analysisLink, '_blank', 'noopener');
      return true;
    case 'b':
      if (!page.treeLink) return false;
      window.open(page.treeLink, '_blank', 'noopener');
      return true;
    case ' ': case 'Spacebar': case 'Enter':
      if (reading && s.phase !== 'LINE_DONE') { page.toggleReading(); return true; }
      if (s.phase === 'FEEDBACK' && s.outcome === 'wrong' && s.wrongRevealed) { s.continueAfterWrong(); return true; }
      return s.tap();
    default: return false;
  }
}

function pressPeek(key: string, page: TrainerKeyActions): boolean {
  switch (key) {
    case 'ArrowDown': return page.variants.down();
    case 'ArrowUp': return page.variants.up();
    case 'ArrowLeft': return page.steps.back();
    case 'ArrowRight': return page.steps.forward();
    case 'Home': return page.steps.first();
    case 'End': return page.steps.last();
    case ' ': case 'Spacebar': case 'Enter': case 'Escape': page.endPeek(); return true;
    default: return false;
  }
}

/** Fehlzug, zu dem noch nichts entschieden ist. */
function openMistake(s: TrainerSession): boolean {
  return s.phase === 'FEEDBACK' && s.outcome === 'wrong' && !s.wrongRevealed;
}
