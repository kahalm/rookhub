import { isBoardHotkey } from '../../shared/keyboard.util';
import { ShortcutId, available, shortcutOf } from '../../shared/shortcuts/shortcuts';
import type { MoveTaker } from '../../shared/reading/own-moves.component';
import type { TrainerReading } from './repertoire-trainer-reading';
import type { TrainerFrame } from './repertoire-trainer-frame';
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
  taker: MoveTaker;
  /** Die Reiter sind offen (nach der Linie, beim Lesen). */
  lookupFree: boolean;
  frame: TrainerFrame;
  canSplit: boolean;
  toggleSecondBoard(): void;
}

/** Leertaste/Enter = „Weiter" (wie Klick/Tippen); „h" = Tipp, „s" = Linie überspringen, „p" = Linie pausieren,
 *  „k" = Kommentare zeigen an/aus; nach einem Fehlzug „m" = Mausrutscher, „l" = Lösung zeigen (beim Lernen: Zug zeigen); bei fertiger Linie „e" = Engine,
 *  „a" = Analysebrett; „z" = zweites Brett; „1"/„3" = Reiter; „b" = Stellung im Baum; „n" = Kommentar schreiben; „r" = Leseansicht (offen gehören ihr Pfeile und „e");
 *  beim Ansehen einer anderen Stellung blättern die Pfeile, Leertaste/Enter/Esc = zurück;
 *  ↓/↑ = Varianten im Kommentar ({@link TrainerVariants}); ←/→/Pos1/Ende wie die Leiste unter dem Brett ({@link TrainerSteps}). */
export function handleTrainerKey(e: KeyboardEvent, s: TrainerSession, page: TrainerKeyActions): void {
  if (!isBoardHotkey(e)) return;
  const id = shortcutOf(e);
  if (id && press(id, s, page)) e.preventDefault();
}

const BESIDE_PEEK: readonly ShortcutId[] = ['skip', 'pause', 'comments', 'reading', 'tree', 'note', 'engine', 'split', 'tabMoves', 'tabLookup'];
const BESIDE_READING: readonly ShortcutId[] = ['skip', 'pause', 'analysis', 'tree', 'reading', 'advance', 'split', 'tabMoves', 'tabLookup'];

/** `true`, wenn die Taste etwas bewirkt hat. */
function press(id: ShortcutId, s: TrainerSession, page: TrainerKeyActions): boolean {
  if (page.peek.isOpen && !BESIDE_PEEK.includes(id)) return pressPeek(id, page);
  const reading = page.reading.isOpen;
  if (reading && !BESIDE_READING.includes(id)) return false;
  switch (id) {
    case 'reading': return page.reading.available && (page.toggleReading(), true);
    case 'previous': return page.steps.back();
    case 'next': return page.steps.forward();
    case 'variantDown': return page.variants.down();
    case 'first': return page.steps.first();
    case 'last': return page.steps.last();
    case 'hint': return s.canHint && (s.hint(), true);
    case 'skip': return s.canSkip && (s.skipLine(), true);
    case 'pause': return page.canPause && (page.pauseLine(), true);
    case 'comments': return s.mode !== 'learn' && page.canToggleComments && (page.toggleShowComments(), true);
    case 'mouseslip': return openMistake(s) && (s.mouseslip(), true);
    case 'solution':
      if (s.canShowMove) { s.showMove(); return true; }
      return openMistake(s) && (s.showSolution(), true);
    case 'engine': return s.canReview && page.reviewEngineAvailable && (page.toggleReviewEngine(), true);
    case 'analysis':
      if (!s.canReview || !page.analysisLink) return false;
      window.open(page.analysisLink, '_blank', 'noopener');
      return true;
    case 'tree':
      if (!page.treeLink) return false;
      window.open(page.treeLink, '_blank', 'noopener');
      return true;
    case 'split': return page.canSplit && (page.toggleSecondBoard(), true);
    case 'tabMoves': case 'tabLookup': return page.lookupFree && page.frame.tabs.selectByKey(id);
    case 'note': return canNote(page) && (page.taker.note(!page.variants.view.own), true);
    case 'advance':
      if (reading && s.phase !== 'LINE_DONE') { page.toggleReading(); return true; }
      if (s.phase === 'FEEDBACK' && s.outcome === 'wrong' && s.wrongRevealed) { s.continueAfterWrong(); return true; }
      return s.tap();
    default: return false;
  }
}

function pressPeek(id: ShortcutId, page: TrainerKeyActions): boolean {
  switch (id) {
    case 'variantDown': return page.variants.down();
    case 'variantUp': return page.variants.up();
    case 'previous': return page.steps.back();
    case 'next': return page.steps.forward();
    case 'first': return page.steps.first();
    case 'last': return page.steps.last();
    case 'advance': case 'out': page.endPeek(); return true;
    default: return false;
  }
}

/** Für die Übersicht: was gerade etwas tut. Dieselben Bedingungen wie {@link press}; die offene Leseansicht nennt ihre Tasten selbst. */
export function trainerShortcuts(s: TrainerSession, page: TrainerKeyActions): ShortcutId[] {
  const peek = page.peek.isOpen, reading = page.reading.isOpen, on = !peek && !reading, mistake = openMistake(s);
  const goesOn = s.phase === 'LINE_DONE' || s.phase === 'COMMENT' || s.phase === 'READ' || s.learnWaits || (s.phase === 'FEEDBACK' && s.outcome === 'wrong' && (s.wrongRevealed || s.wrongShown));
  return available(
    [!reading && page.steps.canBack, 'previous', 'first'], [!reading && page.steps.canForward, 'next', 'last'],
    [!reading && page.variants.canDown, 'variantDown'], [peek && page.variants.canUp, 'variantUp'], [peek, 'out'],
    [peek || reading || goesOn, 'advance'],
    [on && s.canHint, 'hint'], [on && (s.canShowMove || mistake), 'solution'], [on && mistake, 'mouseslip'],
    [s.canSkip, 'skip'], [page.canPause, 'pause'], [!reading && s.mode !== 'learn' && page.canToggleComments, 'comments'],
    [!reading && s.canReview && page.reviewEngineAvailable, 'engine'], [!peek && s.canReview && !!page.analysisLink, 'analysis'],
    [!!page.treeLink, 'tree'], [page.reading.available, 'reading'], [!reading && canNote(page), 'note'],
    [page.canSplit, 'split'], [page.lookupFree, 'tabMoves', 'tabLookup'],
  );
}

/** Zum zuletzt gespielten bzw. gezeigten Zug; in der offenen Leseansicht gehört ihr die Taste. */
function canNote(page: TrainerKeyActions): boolean { return page.taker.canNote(!page.variants.view.own); }

/** Fehlzug, zu dem noch nichts entschieden ist. */
function openMistake(s: TrainerSession): boolean {
  return s.phase === 'FEEDBACK' && s.outcome === 'wrong' && !s.wrongRevealed;
}
