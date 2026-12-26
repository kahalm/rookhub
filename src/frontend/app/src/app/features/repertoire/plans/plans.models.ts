/** Antworten von `/api/repertoires/{id}/plans…` (docs/api/plaene.md). */
export type PlanColor = 'w' | 'b';
export type PlanRuleKind = 'where' | 'order' | 'reply' | 'pair';

export interface PlanChapterInfo { name: string; lines: number; color: PlanColor; }
export interface PlanChapters { repertoireName: string; chapters: PlanChapterInfo[]; }

/** Ein Halbzug: SAN (englisch), Felder und die Figurenstellung DANACH (erstes FEN-Feld). */
export interface PlanMove { san: string; from: string; to: string; fen: string; }
export interface PlanLine { gameIndex: number; name: string; moves: PlanMove[]; }

/** Ein Zug der trainierten Seite, je Stellung davor einmal. `origin` = Ausgangsfeld der Figur in der Grundstellung. */
export interface PlanEvent { origin: string; piece: string; san: string; ply: number; first: boolean; lines: number[]; }

/** Eine Stelle als Beleg: die Stellung NACH dem Halbzug `ply` der Linie `line`; `lines` = Linien, die dort durchlaufen. */
export interface PlanSpot { line: number; ply: number; lines: number; }

export interface PlanRule {
  key: string;
  group: string;
  kind: PlanRuleKind;
  origin?: string | null;
  piece?: string | null;
  san: string;
  other?: string | null;
  feature?: string | null;
  negated: boolean;
  hits: number;
  total: number;
  missed: number;
  base: number;
  /** −2 (streng) … 2 (großzügig), 0 = Vorgabe; 99 = unter allen Schwellen. */
  level: number;
  weak: boolean;
  evidence: PlanSpot[];
  exceptions: PlanSpot[];
  counter: PlanSpot[];
  otherwise: string[];
}

export interface PlanChapter {
  chapter: string;
  color: PlanColor;
  commonPlies: number;
  skippedLines: number;
  truncated: boolean;
  lines: PlanLine[];
  events: PlanEvent[];
  rules: PlanRule[];
}

export const PLAN_LEVEL_MIN = -2;
export const PLAN_LEVEL_MAX = 2;
export const START_PLACEMENT = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';

/** Eine festgehaltene Merkregel; `rule` trägt Zahlen, Belege und Ausnahmen von heute. */
export interface SavedPlanRule {
  id: number;
  key: string;
  dismissed: boolean;
  text?: string | null;
  note?: string | null;
  updatedAt: string;
  rule?: PlanRule | null;
}

export interface SavePlanRuleRequest { chapter: string; key: string; dismissed: boolean; text?: string | null; note?: string | null; }

export const PLAN_TEXT_MAX = 300;
export const PLAN_NOTE_MAX = 2000;
/** So viele Bretter lassen sich nebeneinander anpinnen. */
export const PLAN_PINS_MAX = 3;
