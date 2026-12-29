import { commentLines } from './comment-lines';
import type { CommentPart } from './reading.util';

/**
 * Dieselben Variantentasten wie `readingKey`, für Seiten, die nur einen Kommentar mit Zug-Knöpfen haben (Kursansicht, Puzzles).
 * Liefert den Zug, der jetzt gezeigt wird; `null` = zurück in die Linie, `undefined` = die Taste bleibt der Seite.
 */
export function commentKey<T extends CommentPart>(key: string, blocks: readonly (readonly T[])[], active: T | null): T | null | undefined {
  const lines = blocks.flatMap(b => commentLines(b)) as (readonly T[])[], at = active ? lines.findIndex(l => l.includes(active)) : -1;
  if (at < 0) return key === 'ArrowDown' ? lines[0]?.[0] : undefined;
  const line = lines[at], i = line.indexOf(active!);
  switch (key) {
    case 'ArrowLeft': return line[i - 1] ?? null;
    case 'ArrowRight': return line[i + 1] ?? active;
    case 'Home': return line[0];
    case 'End': return line[line.length - 1];
    case 'ArrowDown': return lines[at + 1]?.[0] ?? active;
    case 'ArrowUp': return lines[at - 1]?.[0] ?? null;
    case 'Escape': return null;
    default: return undefined;
  }
}

/** Den gezeigten Zug ins Bild holen — erst nach dem Bild: Angular markiert ihn nach einem Tastendruck selbst erst darin. */
export function showActiveMove(host: ParentNode): void {
  requestAnimationFrame(() => setTimeout(() => host.querySelector('.cmt-move.active')?.scrollIntoView({ block: 'nearest' })));
}
