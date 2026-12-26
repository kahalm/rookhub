import { Material } from './endgame-tables';

/**
 * Themen des Endspieltrainers. Stufe 1 (Issue #30): Grundmatts gegen den blanken König. Ein weiteres Thema dieser Art ist
 * ein Eintrag hier plus Texte unter `endgames.themes.<id>`; braucht es andere Figuren oder einen anderen Gegner, kommen
 * Tabelle (endgame-tables.ts) und Bot (endgame-bot.ts) dazu.
 */
export interface EndgameTheme {
  /** Teil der Adresse `/endgames/:theme`, des Fortschritts und der Textschlüssel. */
  id: string;
  material: Material;
  /** Figuren als Zeichen für die Übersicht. */
  glyphs: string;
}

export const ENDGAME_THEMES: readonly EndgameTheme[] = [
  { id: 'queen', material: 'q', glyphs: '♔♕' },
  { id: 'rook', material: 'r', glyphs: '♔♖' },
  { id: 'rooks', material: 'rr', glyphs: '♔♖♖' },
];

export function themeById(id: string | null): EndgameTheme | undefined {
  return ENDGAME_THEMES.find(t => t.id === id);
}
