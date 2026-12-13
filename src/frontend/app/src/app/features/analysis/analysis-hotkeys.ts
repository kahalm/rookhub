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

/**
 * Taste → Handlung; `null` = nicht unsere, sie bleibt der Seite. Rein, ohne Angular: eine offene Zugwahl hat Vorrang, → fragt
 * bei mehreren Fortsetzungen erst nach (Wunsch 2026-10-27) statt still der Linie zu folgen, ↑/↓ wechseln die Nachbarlinie
 * (0.858.0; ohne Verzweigung scrollt die Taste).
 */
export function analysisHotkey(e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'>, choice: NextMoveChoice | null,
                               node: AnalysisNode, canStar: boolean): AnalysisHotkey | null {
  if (choice) {
    const r = nextMoveKey(choice, e.key);
    if (r.kind === 'select') return { kind: 'choice', choice: r.choice };
    if (r.kind === 'pick') return r;
    if (r.kind === 'close') return { kind: 'choice', choice: null };
  }
  switch (e.key) {
    case 'ArrowLeft': return { kind: 'prev' };
    case 'ArrowRight': {
      const next = openNextMoveChoice(node);
      return next ? { kind: 'choice', choice: next } : { kind: 'next' };
    }
    case 'ArrowUp': case 'ArrowDown': {
      const target = siblingLine(node, e.key === 'ArrowUp' ? -1 : 1);
      return target ? { kind: 'node', node: target } : null;
    }
    case 'Home': return { kind: 'first' };
    case 'End': return { kind: 'last' };
    case 's': case 'S': return canStar && !e.ctrlKey && !e.metaKey && !e.altKey ? { kind: 'star' } : null;
    default: return null;
  }
}
