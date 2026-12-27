import { DuelKind, DuelSide, EndgameDuel } from './endgame-duels';
import { EndgameStage, EndgameTheme, progressKey } from './endgame-themes';

/**
 * Anleitungen „So geht’s“ (docs/frontend/endspieltrainer.md, „Anleitungen“). Der Inhalt liegt je Sprache in
 * `public-app/assets/endgames/guide.<Sprache>.json`: Einheit → Ziel, Schritte, Beispiel, typische Fehler. Züge stehen in SAN mit
 * englischen Figurenbuchstaben, `endgame-guide.spec.ts` spielt sie nach.
 */
export interface GuideDiagram {
  fen?: string;
  arrows?: [from: string, to: string][];
  circles?: string[];
  /** Felder, auf denen es schiefgeht: rotes Kreuz statt Kreis, auch in den Schritten. */
  circlesBad?: string[];
}
export interface GuideStep extends GuideDiagram { title: string; text: string; }
export interface GuideMistake extends GuideDiagram { text: string; }
export interface GuideMove {
  san: string;
  text?: string;
  /** Der Zug kippt das Ergebnis. */
  mistake?: boolean;
}
export interface GuideExample {
  fen: string;
  /** Seite des Lernenden: Sie steht in allen Diagrammen unten. */
  side: 'w' | 'b';
  moves: GuideMove[];
  end: 'mate' | 'stalemate' | 'repetition' | 'open';
  /** Satz nach dem letzten Zug. */
  closing?: string;
}
export interface GuidePart { steps: GuideStep[]; example?: GuideExample; }
export interface GuideUnit extends GuidePart {
  goal: string;
  example: GuideExample;
  mistakes: GuideMistake[];
  /** Zusatz je Startstellung, steht vor den Grundlagen. */
  kinds?: Partial<Record<DuelKind, GuidePart>>;
}
export type EndgameGuide = Readonly<Record<string, GuideUnit>>;

/** Einheit eines Grundmatts: je Etappe eine eigene. */
export const themeGuide = (theme: EndgameTheme, stage: EndgameStage | null): string => progressKey(theme, stage);

/** Einheit eines Endspiels mit Figuren auf beiden Seiten: je Seite eine; „Trotzdem gewinnen“ hat ein anderes Ziel und eine eigene. */
export const duelGuide = (duel: EndgameDuel, side: DuelSide, kind: DuelKind): string =>
  kind === 'anyway' ? `${duel.id}-${side}-anyway` : `${duel.id}-${side}`;
