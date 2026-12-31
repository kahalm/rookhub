import { scrollParentOf } from '../pgn-viewer/move-list.component';

/** Wohin ein Kasten gerade unterwegs ist: beim schnellen Blättern zählt das Ziel, nicht die Stelle dazwischen. */
const moving = new WeakMap<HTMLElement, { top: number; until: number }>();

/**
 * Ruhezone im Lesetext (#88): Der Text steht still, solange der Zug samt seinem Kommentar ganz zu sehen ist und nicht am unteren Rand
 * klebt. Sonst rückt er EINMAL, bis beides etwa in der Mitte steht. Ist der Kommentar höher als der Kasten, beginnt er oben.
 * `tail`: der Text selbst, er bekommt unten Luft, damit auch der letzte Kommentar in die Mitte kann.
 */
export function showCalmly(move: HTMLElement, tail?: HTMLElement): void {
  const box = scrollParentOf(move);
  if (!box) return;
  // Ohne die Luft passt alles hinein (kurze Linie nach einer langen): dann braucht es auch keinen Rollbalken.
  if (tail && box.scrollHeight - (parseFloat(tail.style.paddingBottom) || 0) <= box.clientHeight) { tail.style.paddingBottom = ''; return; }
  const height = box.clientHeight, last = moving.get(box), from = last && last.until > performance.now() ? last.top : box.scrollTop;
  if (tail) tail.style.paddingBottom = `${Math.round(height * 0.45)}px`;
  const start = move.getBoundingClientRect(), top = start.top - box.getBoundingClientRect().top - box.clientTop + box.scrollTop - from;
  const size = Math.max(start.height, endOf(move) - start.top), rest = Math.max(8, Math.min((height - size) / 2, height * 0.4));
  if (top >= 4 && top + size <= Math.max(rest + size, height * 0.88)) return;
  const to = Math.max(0, Math.min(Math.round(from + top - rest), box.scrollHeight - height));
  if (Math.abs(to - from) <= 2) return;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  moving.set(box, { top: to, until: performance.now() + (calm ? 0 : 500) });
  box.scrollTo({ top: to, behavior: calm ? 'auto' : 'smooth' });
}

/** Unterkante dessen, was zum Zug gehört: der Text bis zum nächsten Zug, am Ende einer Zeile der Absatz darunter. */
function endOf(move: HTMLElement): number {
  const inComment = move.classList.contains('cmt-move'), stop = inComment ? '.cmt-move' : '.m, .variation';
  let last: Element = move;
  for (let e = move.nextElementSibling; e && !e.matches(stop); e = e.nextElementSibling) last = e;
  const row = inComment ? null : move.closest('.line'), below = row?.nextElementSibling;
  if (row && below?.matches('.comment') && [...row.querySelectorAll('.m')].at(-1) === move) last = below;
  return last.getBoundingClientRect().bottom;
}
