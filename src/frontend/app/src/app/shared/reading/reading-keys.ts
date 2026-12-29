import type { ReadingCursor } from './reading-cursor';
import type { CommentSplitter } from './reading.util';

/**
 * Tasten für jeden Text mit Varianten, überall gleich: ←/→/Pos1/Ende blättern und bleiben in der Variante, ↓ in die erste und zur
 * nächsten, ↑ zur vorigen und hinaus, Esc zurück in die Linie. `false` = die Taste bleibt der Seite (ohne Variante rollt ↓/↑ wie gewohnt).
 */
export function readingKey(key: string, cursor: ReadingCursor, split: CommentSplitter): boolean {
  switch (key) {
    case 'ArrowLeft': cursor.previous(); return true;
    case 'ArrowRight': cursor.next(); return true;
    case 'Home': cursor.first(); return true;
    case 'End': cursor.last(); return true;
    case 'ArrowDown': return cursor.down(split);
    case 'ArrowUp': return cursor.up(split);
    case 'Escape': return cursor.out();
    default: return false;
  }
}
