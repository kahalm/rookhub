import { joinTitleParts, titleHintQuery } from '../analysis/analysis-title.util';
import { humanizeThemeKey, puzzleThemeList } from './puzzle-theme.pipe';

/** Übersetzer (`TranslateService.instant` o. Ä.). */
export type TitleTranslate = (key: string, params?: object) => string;

/** Übersetzte Namen der ersten `max` Lichess-Themen (wie die Pipe `puzzleTheme`, fehlende → lesbar gemachter Schlüssel). */
export function puzzleThemeNames(themes: string | null | undefined, t: TitleTranslate, max = 3): string[] {
  return puzzleThemeList(themes, max).map(k => {
    const path = 'puzzleThemes.' + k;
    const v = t(path);
    return v && v !== path ? v : humanizeThemeKey(k);
  });
}

/**
 * Titel fürs Analysebrett aus einem Puzzle (2026-11-29): „Puzzle #123", darunter Modus · Wertung · Themen — nur, was da ist.
 * Ergebnis zum Mischen in die `queryParams` (`?title=…&sub=…`).
 */
export function puzzleAnalysisTitle(t: TitleTranslate, p: {
  id?: number | null; rating?: number | null; themes?: string | null; mode?: string | null; title?: string | null;
}): Record<string, string> {
  const title = p.title?.trim() || (p.id ? t('analysis.from.puzzle', { id: p.id }) : null);
  const sub = joinTitleParts(p.mode, p.rating ? t('analysis.from.rating', { rating: p.rating }) : null, ...puzzleThemeNames(p.themes, t));
  return titleHintQuery(title, sub);
}
