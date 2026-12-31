import type { ShortcutId } from '../shortcuts/shortcuts';
import { readingKey } from './reading-keys';
import type { ReadingCursor } from './reading-cursor';
import type { CommentSplitter } from './reading.util';

/**
 * Linienwechsel per Taste, wo eine Seite mehrere Linien hat: Umschalt+↓/↑ immer, ↓/↑ nur, wo es keine Variante gibt. -1/1 = Linie
 * zurück/vor, 0 = nicht für uns.
 */
export function lineListKey(id: ShortcutId | null, cursor: ReadingCursor, split: CommentSplitter): -1 | 0 | 1 {
  if (id === 'previousLine') return -1;
  if (id === 'nextLine') return 1;
  if ((id !== 'variantUp' && id !== 'variantDown') || cursor.away()) return 0;
  // Geht es hier in eine Variante, macht das die Ansicht.
  if (id === 'variantDown') return cursor.canDown(split) ? 0 : 1;
  return -1;
}
