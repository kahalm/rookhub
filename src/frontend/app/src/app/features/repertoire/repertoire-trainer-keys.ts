import { isBoardHotkey } from '../../shared/keyboard.util';
import type { TrainerReading } from './repertoire-trainer-reading';
import type { TrainerPeek } from './repertoire-trainer-peek';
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
  reading: TrainerReading;
  toggleReading(): void;
  peek: TrainerPeek;
  endPeek(): void;
}

/** Leertaste/Enter = „Weiter" (wie Klick/Tippen); „h" = Tipp, „s" = Linie überspringen, „p" = Linie pausieren,
 *  „k" = Kommentare zeigen an/aus; nach einem Fehlzug „m" = Mausrutscher, „l" = Lösung zeigen; bei fertiger Linie „e" = Engine,
 *  „a" = Analysebrett; „r" = Leseansicht (offen gehören ihr Pfeile und „e");
 *  beim Ansehen einer anderen Stellung blättern die Pfeile, Leertaste/Enter/Esc = zurück;
 *  beim Lernen ← = Zug zurück, → = „Weiter“; im „Linie fertig"-Kasten ←/→/Pos1/Ende = durch die Linie klicken. */
export function handleTrainerKey(e: KeyboardEvent, s: TrainerSession, page: TrainerKeyActions): void {
  if (!isBoardHotkey(e)) return;
  if (press(e.key.length === 1 ? e.key.toLowerCase() : e.key, s, page)) e.preventDefault();
}

/** `true`, wenn die Taste etwas bewirkt hat. */
function press(key: string, s: TrainerSession, page: TrainerKeyActions): boolean {
  if (page.peek.isOpen && !['s', 'p', 'k', 'r'].includes(key)) return pressPeek(key, s, page);
  const reading = page.reading.isOpen;
  if (reading && !['s', 'p', 'a', 'r', ' ', 'Spacebar', 'Enter'].includes(key)) return false;
  switch (key) {
    case 'r': return page.reading.available && (page.toggleReading(), true);
    case 'ArrowLeft':
      if (s.canStepBack) { s.stepBack(); return true; }
      return s.canReview && (s.reviewStep(-1), true);
    case 'ArrowRight':
      if (s.canReview) { s.reviewStep(1); return true; }
      return s.mode === 'learn' && s.tap();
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
      if (reading && s.phase !== 'LINE_DONE') { page.toggleReading(); return true; }
      if (s.phase === 'FEEDBACK' && s.outcome === 'wrong' && s.wrongRevealed) { s.continueAfterWrong(); return true; }
      return s.tap();
    default: return false;
  }
}

function pressPeek(key: string, s: TrainerSession, page: TrainerKeyActions): boolean {
  switch (key) {
    case 'ArrowLeft': page.peek.step(-1); return true;
    case 'ArrowRight':
      if (s.mode === 'learn' && page.peek.atEnd) page.endPeek(); else page.peek.step(1);
      return true;
    case 'Home': page.peek.to(0); return true;
    case 'End': page.peek.to(Infinity); return true;
    case ' ': case 'Spacebar': case 'Enter': case 'Escape': page.endPeek(); return true;
    default: return false;
  }
}

/** Fehlzug, zu dem noch nichts entschieden ist. */
function openMistake(s: TrainerSession): boolean {
  return s.phase === 'FEEDBACK' && s.outcome === 'wrong' && !s.wrongRevealed;
}
