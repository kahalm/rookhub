/** Brett-Designs. Der Anzeigename kommt über i18n (`labelKey`, d7-rk-brettdesign-sprachmix) — vorher standen
 *  englische und deutsche Namen fest im Code und mischten sich in jeder Sprache. */
export interface BoardTheme { key: string; labelKey: string; light: string; dark: string; img?: string }

export const BOARD_THEMES: BoardTheme[] = [
  { key: 'brown', labelKey: 'puzzles.theme.board.brown', light: '#f0d9b5', dark: '#b58863' },
  { key: 'blue', labelKey: 'puzzles.theme.board.blue', light: '#d4e3ed', dark: '#5882a1' },
  { key: 'green', labelKey: 'puzzles.theme.board.green', light: '#eeeed2', dark: '#769656' },
  { key: 'gray', labelKey: 'puzzles.theme.board.gray', light: '#f0f0f0', dark: '#8a8a8a' },
  { key: 'wood', labelKey: 'puzzles.theme.board.wood', light: '#e6d1a0', dark: '#8b5e3c' },
  { key: 'realwood', labelKey: 'puzzles.theme.board.realwood', light: '#d8b98a', dark: '#8a5a33', img: '/board/wood4.jpg' },
  { key: 'water', labelKey: 'puzzles.theme.board.water', light: '#6f93b8', dark: '#3c5a78', img: '/board/blue3.jpg' },
  { key: 'marble', labelKey: 'puzzles.theme.board.marble', light: '#e8e8e8', dark: '#9a9a9a', img: '/board/marble.jpg' },
  { key: 'metal', labelKey: 'puzzles.theme.board.metal', light: '#cfcfcf', dark: '#7a7a7a', img: '/board/metal.jpg' },
  { key: 'leather', labelKey: 'puzzles.theme.board.leather', light: '#a87c4f', dark: '#5a3d23', img: '/board/leather.jpg' },
  { key: 'maple', labelKey: 'puzzles.theme.board.maple', light: '#e8cfa0', dark: '#b5895a', img: '/board/maple.jpg' },
];

/** Figurensätze. `name` ist ein Eigenname und in allen Sprachen gleich (Merida, Celtic …); nur wo es kein
 *  Eigenname ist („Classic“ = cburnett), übersetzt `labelKey` (Vorrang vor `name`). */
export interface PieceSet { key: string; name: string; labelKey?: string; preview: string }

export const PIECE_SETS: PieceSet[] = [
  { key: 'cburnett', name: 'Classic', labelKey: 'puzzles.theme.piece.cburnett', preview: '/piece/cburnett/wN.svg' },
  { key: 'merida', name: 'Merida', preview: '/piece/merida/wN.svg' },
  { key: 'fantasy', name: 'Fantasy', preview: '/piece/fantasy/wN.svg' },
  { key: 'spatial', name: 'Spatial', preview: '/piece/spatial/wN.svg' },
  { key: 'celtic', name: 'Celtic', preview: '/piece/celtic/wN.svg' },
  { key: 'chessnut', name: 'Chessnut', preview: '/piece/chessnut/wN.svg' },
  { key: 'rhosgfx', name: 'RhosGFX', preview: '/piece/rhosgfx/wN.svg' },
];

/** Standard-Brett und -Figuren (auch Rückfall für unbekannte Schlüssel). */
export const DEFAULT_BOARD_THEME = 'brown';
export const DEFAULT_PIECE_SET = 'cburnett';

/** Feldfarben eines Brett-Designs (Bild-Designs: ihre Ersatzfarben) — für Bretter, die nicht über
 *  `styles.scss` (`board-theme-*`) gemalt werden, z. B. die SVG-Karteikarte und die Vorschau im Dialog. */
export function boardThemeColors(key: string | null | undefined): { light: string; dark: string } {
  const t = BOARD_THEMES.find(b => b.key === key) ?? BOARD_THEMES[0];
  return { light: t.light, dark: t.dark };
}

/** Bekannter Figurensatz oder der Standard (für Bild-Pfade `/piece/<set>/wN.svg`; `_crazy` u. Ä. gibt es dort nicht). */
export function knownPieceSet(key: string | null | undefined): string {
  return PIECE_SETS.some(p => p.key === key) ? key as string : DEFAULT_PIECE_SET;
}

/** Bekanntes Brett-Design oder der Standard. */
export function knownBoardTheme(key: string | null | undefined): string {
  return BOARD_THEMES.some(b => b.key === key) ? key as string : DEFAULT_BOARD_THEME;
}
