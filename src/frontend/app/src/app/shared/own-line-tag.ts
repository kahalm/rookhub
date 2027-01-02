import type { ParsedGame } from './pgn-viewer/pgn-parser';

/** Kopfzeile, mit der der Server eigene Züge kennzeichnet: „1“ = Ergänzung, „direct“ = direkt in der hochgeladenen Datei. Sie gehört in keinen Download. */
const OWN_LINE_TAG = /^[ \t]*\[RookHubOwn[ \t]+"[^"\n]*"\][ \t]*\r?\n?/gm;

export const isOwnLine = (game: ParsedGame | null | undefined): boolean => game?.headers?.['RookHubOwn'] === '1';
/** Eigene Züge, ob in der Ergänzung oder direkt in der hochgeladenen Datei. */
export const isWrittenLine = (game: ParsedGame | null | undefined): boolean => !!game?.headers?.['RookHubOwn'];
export const withoutOwnLineTag = (pgn: string): string => pgn.replace(OWN_LINE_TAG, '');
