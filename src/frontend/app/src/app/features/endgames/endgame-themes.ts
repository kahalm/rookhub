import { Material } from './endgame-tables';

/**
 * Themen des Endspieltrainers. Stufe 1 (Issues #30 bis #32): Grundmatts gegen den blanken König. Ein weiteres Thema dieser Art ist
 * ein Eintrag hier plus Texte unter `endgames.themes.<id>`; braucht es andere Figuren oder einen anderen Gegner, kommen
 * Tabelle (endgame-tables.ts) und Bot (endgame-bot.ts) dazu.
 */
export interface EndgameTheme {
  /** Teil der Adresse `/endgames/:theme`, des Fortschritts und der Textschlüssel. */
  id: string;
  material: Material;
  /** Figuren als Zeichen für die Übersicht. */
  glyphs: string;
  /** „Schwer“ rückt auch die eigenen Figuren weg (Text `endgames.hardFar`), nicht nur den König ins Zentrum. */
  hardFar?: boolean;
  /** Etappen statt „Schwer“, je mit eigenem Fortschritt (`endgames.stages.<id>`). */
  stages?: readonly EndgameStage[];
}

/** Läufer + Springer: Matt in der richtigen Ecke, Weg aus der falschen in die richtige (W-Manöver), freie Stellung. */
export type EndgameStage = 'corner' | 'w' | 'free';

export const ENDGAME_THEMES: readonly EndgameTheme[] = [
  { id: 'queen', material: 'q', glyphs: '♔♕' },
  { id: 'rook', material: 'r', glyphs: '♔♖' },
  { id: 'rooks', material: 'rr', glyphs: '♔♖♖' },
  { id: 'bishops', material: 'bb', glyphs: '♔♗♗', hardFar: true },
  { id: 'bishop-knight', material: 'bn', glyphs: '♔♗♘', stages: ['corner', 'w', 'free'] },
];

/** Schlüssel des Fortschritts: je Etappe ein eigener. */
export const progressKey = (theme: EndgameTheme, stage: EndgameStage | null): string => stage ? `${theme.id}-${stage}` : theme.id;

export function themeById(id: string | null): EndgameTheme | undefined {
  return ENDGAME_THEMES.find(t => t.id === id);
}
