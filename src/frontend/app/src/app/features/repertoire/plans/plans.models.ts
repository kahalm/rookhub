/** Antworten von `/api/repertoires/{id}/plans…` (docs/api/plaene.md). */
export type PlanColor = 'w' | 'b';
/** `own` = eigene Regel ohne Vorschlag (nur unter den festgehaltenen). */
export type PlanRuleKind = 'where' | 'order' | 'reply' | 'pair' | 'own';

export interface PlanChapterInfo { name: string; lines: number; color: PlanColor; }
export interface PlanChapters { repertoireName: string; chapters: PlanChapterInfo[]; orphans?: PlanOrphan[]; }
/** Kapitelname, den es nicht mehr gibt (umbenannt oder entfernt), mit der Zahl der Merkregeln, die noch an ihm hängen. */
export interface PlanOrphan { chapter: string; rules: number; }

/** Ein Halbzug: SAN (englisch), Felder und die Figurenstellung DANACH (erstes FEN-Feld). */
export interface PlanMove { san: string; from: string; to: string; fen: string; }
/** `number`: Platz im Kapitel ab 1, wie in der Linienliste. `variation`: Nebenvariante der Linie, mit den Zügen davor. */
export interface PlanLine { gameIndex: number; number: number; name: string; moves: PlanMove[]; variation?: boolean; }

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
  /** Weitere Bedingungen, die zugleich gelten. */
  and?: { feature: string; negated: boolean }[];
  hits: number;
  total: number;
  missed: number;
  base: number;
  /** −2 (streng) … 2 (großzügig), 0 = Vorgabe; 99 = unter allen Schwellen. */
  level: number;
  weak: boolean;
  /** Selbstverständlich (nur `where`): anders ginge es kaum, sonst wäre der Zug unmöglich oder kostete eine Figur. */
  obvious?: boolean;
  /** Höchstens 24 Stellen je Liste; wie viele es sind, sagt `…Count`. */
  evidence: PlanSpot[];
  evidenceCount?: number;
  exceptions: PlanSpot[];
  exceptionsCount?: number;
  counter: PlanSpot[];
  counterCount?: number;
  otherwise: string[];
  /** Andere Merkmale mit genau denselben Zahlen und Belegen; {@link withReasons} macht daraus ganze Regeln. */
  same?: { key: string; feature: string; negated: boolean }[];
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
  setups?: PlanSetup[];
  /** In der PGN stehen Nebenvarianten — auch wenn sie gerade nicht mitgerechnet sind. */
  hasVariations?: boolean;
}

/** Aufbau-Karte: Linien, in denen der Gegner gleich spielt (`steps`), mit ihrer typischsten Stellung. */
export interface PlanSetup {
  steps: { ply: number; san: string }[];
  lines: number;
  spot: PlanSpot;
  /** Felder eigener Figuren, die nur in diesem Aufbau so stehen. */
  marks: string[];
  always: PlanSetupMove[];
  sometimes: PlanSetupMove[];
}
export interface PlanSetupMove { san: string; distinct: boolean; }

export interface PlanCompareColumn { san: string; positions: number; lines: number; spots: PlanSpot[]; rule?: PlanRule | null; }
/** `counts` je Spalte: Stellungen mit dem Merkmal; `null` = der Zug stellt es selbst her. */
export interface PlanCompareRow { feature: string; counts: (number | null)[]; strong: boolean; }
export interface PlanCompare { columns: PlanCompareColumn[]; rows: PlanCompareRow[]; }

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
  /** Angehängte Belege einer eigenen Regel (Figurenstellungen). */
  positions?: string[];
  rule?: PlanRule | null;
}

export interface SavePlanRuleRequest {
  chapter: string; key: string; dismissed: boolean;
  /** Weggelassen = unverändert, leer = löschen. */
  text?: string; note?: string;
  /** Belege einer eigenen Regel; weggelassen = unverändert. */
  positions?: string[];
  variations?: boolean;
}

export const PLAN_TEXT_MAX = 300;
export const PLAN_NOTE_MAX = 2000;
/** So viele Bretter lassen sich nebeneinander anpinnen. */
export const PLAN_PINS_MAX = 3;
/** Belege je eigener Regel (Server: `RepertoirePlanRule.MaxPositions`). */
export const PLAN_POSITIONS_MAX = 12;
export const PLAN_COMPARE_MIN = 2;
export const PLAN_COMPARE_MAX = 4;
