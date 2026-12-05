import { joinTitleParts } from '../analysis/analysis-title.util';
import { EbookDiagram, EbookGame } from './ebook.service';

/**
 * Kopf eines Buchdiagramms fürs Analysebrett bzw. Name eines Analyseraums (2026-11-29, aus `ebook-board.component.ts`
 * gezogen 1.103.0): oben der Buchtitel, darunter Seite (EPUB: Kapitel) · Diagramm. Im Modus „Partie“ (`game`) stehen die
 * Namen der Partie oben und das Buch rückt in die Zeile darunter (wie beim Analysebrett: Partie vor Herkunft).
 */
export function ebookBoardTitle(d: EbookDiagram | null | undefined, game: Pick<EbookGame, 'white' | 'black'> | null,
  bookTitle: string, t: (key: string, params?: object) => string): { title: string | null; sub: string | null } {
  const where = d?.page ? t(d.imageRef ? 'analysis.from.chapter' : 'analysis.from.page', { n: d.page }) : null;
  const label = d?.label?.trim() ? t('ebooks.reader.diagramNo', { n: d.label.trim() }) : null;
  const names = game?.white && game.black ? `${game.white} – ${game.black}` : null;
  const book = bookTitle.trim() || null;
  return names ? { title: names, sub: joinTitleParts(book, where, label) } : { title: book, sub: joinTitleParts(where, label) };
}
