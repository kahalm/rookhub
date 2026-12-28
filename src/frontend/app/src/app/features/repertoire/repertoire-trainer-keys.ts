import { isBoardHotkey } from '../../shared/keyboard.util';
import type { TrainerSession } from './repertoire-trainer-session';

/** Was die Seite selbst zu den Tasten beiträgt; alles andere macht die Sitzung. */
export interface TrainerKeyActions {
  canPause: boolean;
  pauseLine(): void;
  canToggleComments: boolean;
  toggleShowComments(): void;
}

/** Leertaste/Enter = „Weiter" (wie Klick/Tippen); „h" = Tipp, „s" = Linie überspringen, „p" = Linie pausieren,
 *  „k" = Kommentare zeigen an/aus;
 *  im „Linie fertig"-Kasten ←/→/Pos1/Ende = durch die Linie klicken. */
export function handleTrainerKey(e: KeyboardEvent, s: TrainerSession, page: TrainerKeyActions): void {
  if (!isBoardHotkey(e)) return;
  if (press(e.key.length === 1 ? e.key.toLowerCase() : e.key, s, page)) e.preventDefault();
}

/** `true`, wenn die Taste etwas bewirkt hat. */
function press(key: string, s: TrainerSession, page: TrainerKeyActions): boolean {
  switch (key) {
    case 'ArrowLeft': return s.canReview && (s.reviewStep(-1), true);
    case 'ArrowRight': return s.canReview && (s.reviewStep(1), true);
    case 'Home': return s.canReview && (s.reviewTo(0), true);
    case 'End': return s.canReview && (s.reviewTo(s.currentPly), true);
    case 'h': return s.canHint && (s.hint(), true);
    case 's': return s.canSkip && (s.skipLine(), true);
    case 'p': return page.canPause && (page.pauseLine(), true);
    case 'k': return page.canToggleComments && (page.toggleShowComments(), true);
    case ' ': case 'Spacebar': case 'Enter': return s.tap();
    default: return false;
  }
}
