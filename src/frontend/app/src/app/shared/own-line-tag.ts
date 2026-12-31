import type { ParsedGame } from './pgn-viewer/pgn-parser';

/** Kopfzeile, mit der der Server Linien der Ergänzung kennzeichnet. Sie gehört nur in die Anzeige, nie in eine Datei. */
const OWN_LINE_TAG = /^[ \t]*\[RookHubOwn[ \t]+"[^"\n]*"\][ \t]*\r?\n?/gm;

export const isOwnLine = (game: ParsedGame | null | undefined): boolean => game?.headers?.['RookHubOwn'] === '1';
export const withoutOwnLineTag = (pgn: string): string => pgn.replace(OWN_LINE_TAG, '');
