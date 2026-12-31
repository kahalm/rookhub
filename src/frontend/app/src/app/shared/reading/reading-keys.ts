import { ShortcutId, available } from '../shortcuts/shortcuts';
import type { ReadingCursor } from './reading-cursor';
import type { CommentSplitter } from './reading.util';

/**
 * Tasten für jeden Text mit Varianten, überall gleich: Zug vor/zurück und Anfang/Ende bleiben in der Variante, ↓ geht in die erste und
 * zur nächsten, ↑ zur vorigen und hinaus, Esc zurück in die Linie. `false` = die Taste bleibt der Seite (ohne Variante rollt ↓/↑ wie gewohnt).
 */
export function readingKey(id: ShortcutId | null, cursor: ReadingCursor, split: CommentSplitter): boolean {
  switch (id) {
    case 'previous': cursor.previous(); return true;
    case 'next': cursor.next(); return true;
    case 'first': cursor.first(); return true;
    case 'last': cursor.last(); return true;
    case 'variantDown': return cursor.down(split);
    case 'variantUp': return cursor.up(split);
    case 'out': return cursor.out();
    default: return false;
  }
}

/** Welche davon gerade etwas tun. */
export function readingShortcuts(cursor: ReadingCursor, split: CommentSplitter): ShortcutId[] {
  return available([!cursor.atStart(), 'previous', 'first'], [!cursor.atEnd(), 'next', 'last'], [cursor.canDown(split), 'variantDown'], [cursor.away(), 'variantUp', 'out']);
}
