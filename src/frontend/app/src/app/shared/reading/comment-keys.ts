import { ShortcutId, available } from '../shortcuts/shortcuts';
import { commentLines } from './comment-lines';
import type { CommentPart } from './reading.util';

/**
 * Dieselben Variantentasten wie `readingKey`, für Seiten, die nur einen Kommentar mit Zug-Knöpfen haben (Kursansicht, Puzzles).
 * Liefert den Zug, der jetzt gezeigt wird; `null` = zurück in die Linie, `undefined` = die Taste bleibt der Seite.
 */
export function commentKey<T extends CommentPart>(id: ShortcutId | null, blocks: readonly (readonly T[])[], active: T | null): T | null | undefined {
  const lines = blocks.flatMap(b => commentLines(b)) as (readonly T[])[], at = active ? lines.findIndex(l => l.includes(active)) : -1;
  if (at < 0) return id === 'variantDown' ? lines[0]?.[0] : undefined;
  const line = lines[at], i = line.indexOf(active!);
  switch (id) {
    case 'previous': return line[i - 1] ?? null;
    case 'next': return line[i + 1] ?? active;
    case 'first': return line[0];
    case 'last': return line[line.length - 1];
    case 'variantDown': return lines[at + 1]?.[0] ?? active;
    case 'variantUp': return lines[at - 1]?.[0] ?? null;
    case 'out': return null;
    default: return undefined;
  }
}

/** Welche davon gerade etwas tun. */
export function commentShortcuts<T extends CommentPart>(blocks: readonly (readonly T[])[], active: T | null): ShortcutId[] {
  const lines = blocks.flatMap(b => commentLines(b)) as (readonly T[])[], at = active ? lines.findIndex(l => l.includes(active)) : -1;
  return available([at >= 0, 'previous', 'first', 'variantUp', 'out'], [at >= 0 && lines[at].at(-1) !== active, 'next', 'last'], [!!lines[at + 1], 'variantDown']);
}

/** Den gezeigten Zug ins Bild holen — erst nach dem Bild: Angular markiert ihn nach einem Tastendruck selbst erst darin. */
export function showActiveMove(host: ParentNode): void {
  requestAnimationFrame(() => setTimeout(() => host.querySelector('.cmt-move.active')?.scrollIntoView({ block: 'nearest' })));
}
