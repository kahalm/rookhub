import { shortcutOf } from '../../shared/shortcuts/shortcuts';
import { AnalysisNode } from './analysis-tree';
import { NextMoveChoice, nextMoveKey, openNextMoveChoice, siblingLine } from './next-move-choice';

/** Was eine Taste auf der Analyseseite tut. */
export type AnalysisHotkey =
  /** Zugwahl beim Blättern öffnen, umstellen oder (`null`) schließen. */
  | { kind: 'choice'; choice: NextMoveChoice | null }
  /** Einen Zug der offenen Zugwahl nehmen. */
  | { kind: 'pick'; node: AnalysisNode }
  /** Auf einen Knoten springen (Nachbarlinie). */
  | { kind: 'node'; node: AnalysisNode }
  | { kind: 'prev' | 'next' | 'first' | 'last' | 'star' };

/** Selbst gewählte Tasten bedienen auch die Zugwahl. */
const CHOICE_KEYS: Record<string, string> = { previous: 'ArrowLeft', next: 'ArrowRight', variantUp: 'ArrowUp', variantDown: 'ArrowDown' };

/**
 * Taste → Handlung; `null` = nicht unsere, sie bleibt der Seite. Rein, ohne Angular: eine offene Zugwahl hat Vorrang, → fragt
 * bei mehreren Fortsetzungen erst nach (Wunsch 2026-10-27) statt still der Linie zu folgen, ↑/↓ wechseln die Nachbarlinie
 * (0.858.0; ohne Verzweigung scrollt die Taste).
 */
export function analysisHotkey(e: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey' | 'code'>, choice: NextMoveChoice | null,
                               node: AnalysisNode, canStar: boolean): AnalysisHotkey | null {
  const id = shortcutOf(e);
  if (choice && id !== 'first' && id !== 'last') {
    const r = nextMoveKey(choice, CHOICE_KEYS[id ?? ''] ?? e.key);
    if (r.kind === 'select') return { kind: 'choice', choice: r.choice };
    if (r.kind === 'pick') return r;
    if (r.kind === 'close') return { kind: 'choice', choice: null };
  }
  switch (id) {
    case 'previous': return { kind: 'prev' };
    case 'next': {
      const next = openNextMoveChoice(node);
      return next ? { kind: 'choice', choice: next } : { kind: 'next' };
    }
    case 'variantUp': case 'variantDown': {
      const target = siblingLine(node, id === 'variantUp' ? -1 : 1);
      return target ? { kind: 'node', node: target } : null;
    }
    case 'first': return { kind: 'first' };
    case 'last': return { kind: 'last' };
    case 'star': return canStar ? { kind: 'star' } : null;
    default: return null;
  }
}
