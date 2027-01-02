import { AnalysisTreeDto } from '../analysis-tree';

/** Raum-Modus: „free“ = jeder bewegt sich selbst (wer will folgt dem Leiter), „shared“ = gemeinsames Brett für alle. */
export type RoomMode = 'free' | 'shared';

/**
 * Engine-Stufe des Raums (Phase 3, Leiter bzw. Besitzer stellt um): „free“ = jeder rechnet selbst, „eval“ = nur „Bewertung
 * zeigen“, „off“ = gar nichts. Gilt für Nicht-Leiter; der Leiter (und das Besitzer-Konto) behalten ihre Engine. Eine
 * Anzeigeregel fürs Training („erst selbst denken“), kein Schutz gegen Schummeln.
 */
export type RoomEngineLevel = 'free' | 'eval' | 'off';

/**
 * Regeln des Raums. `lead`: wer darf die Leitung nehmen (`take` jeder, `give` nur Leitung und Besitzer geben sie, `fixed` nur der
 * Besitzer). `follow`: jeder frei, alle folgen und dürfen sich lösen, alle folgen fest. `write`: nur die Leitung, wer den
 * Mitmach-Link hat, alle.
 */
export interface RoomRules { lead: 'take' | 'give' | 'fixed'; follow: 'free' | 'loose' | 'fixed'; write: 'leader' | 'link' | 'all'; }

/** Stand eines Analyseraums (`GET /api/analysis-rooms/{token}`); `editKey` nur einmal beim Anlegen. */
export interface AnalysisRoomDto {
  token: string;
  startFen: string;
  tree: AnalysisTreeDto;
  version: number;
  mode: RoomMode;
  leader: string | null;
  /** Gemeinsame Stellung als UCI-Weg (freier Modus: die des Leiters). */
  pos: string[];
  lastMoveBy: string | null;
  canEdit: boolean;
  isOwner: boolean;
  editKey?: string | null;
  /** Kommentare, Formen, Farben (Phase 2). */
  notes?: RoomNotes | null;
  /** Engine-Stufe (Phase 3; fehlt bei älteren Servern = frei). */
  engine?: RoomEngineLevel;
  /** Name des Raums (1.103.0; `null` = ältere Räume ohne Namen). */
  title?: string | null;
  rules?: RoomRules | null;
  /** Gehört der Raum einem Konto? */
  owned?: boolean;
  /** Nur für den Besitzer: Hauptlinie beim Eröffnen, wenn der Raum von einer Seite mit eigener Analyse kommt. */
  sourceLine?: string[] | null;
}

/** Eine gezeichnete Form: Pfeil `o`→`d` bzw. Kreis auf `o`. */
export interface RoomShape { o: string; d?: string | null; }

/** Kommentar an einem Knoten (`by` = Teilnehmer-Kennung des Autors). */
export interface RoomComment {
  id: string;
  path: string[];
  text: string;
  by: string;
  /** Leer = das Konto des Autors ist gelöscht. */
  name: string;
  at: string;
  edited?: string | null;
  /** Stand schon beim Eröffnen da. */
  seed?: boolean;
}

/** Die Formen eines Teilnehmers an einem Knoten, in seiner Farbe. */
export interface RoomShapeSet { path: string[]; by: string; color: number; shapes: RoomShape[]; }

export interface RoomNotes {
  comments: RoomComment[];
  shapes: RoomShapeSet[];
  /** Feste Farbe je Teilnehmer (Index in {@link ROOM_PALETTE}). */
  colors: Record<string, number>;
}

export type RoomOpKind = 'addMove' | 'remove' | 'promote' | 'mainline' | 'goto' | 'mode' | 'lead'
  | 'glyph' | 'comment' | 'editComment' | 'deleteComment' | 'shapes' | 'clearShapes' | 'engine' | 'title' | 'rules' | 'giveLead';

/** Ereignis einer Operation (SSE `op` und Antwort des POST). */
export interface RoomOpEvent {
  v: number;
  kind: RoomOpKind;
  path: string[];
  uci: string | null;
  mode: RoomMode;
  leader: string | null;
  pos: string[];
  by: string | null;
  byId: string | null;
  clientOpId: string | null;
  lastMoveBy: string | null;
  glyph?: string | null;
  comment?: RoomComment | null;
  commentId?: string | null;
  shapes?: RoomShape[] | null;
  color?: number | null;
  engine?: RoomEngineLevel;
  /** `title` (1.103.0): neuer Raumname, leer = ohne Namen. */
  title?: string | null;
  rules?: RoomRules | null;
}

export interface RoomSnapshot {
  v: number;
  startFen: string;
  tree: AnalysisTreeDto;
  mode: RoomMode;
  leader: string | null;
  pos: string[];
  lastMoveBy: string | null;
  notes?: RoomNotes | null;
  engine?: RoomEngineLevel;
  title?: string | null;
  rules?: RoomRules | null;
}

/** Ein Eintrag in „Meine Analyseräume“ (1.103.0): eigene und beigetretene Räume. */
export interface AnalysisRoomListItem {
  token: string;
  title: string | null;
  startFen: string;
  /** Gemeinsame Stellung als UCI-Weg. */
  pos: string[];
  createdAt: string;
  lastActivityAt: string;
  /** Alle, die je mitgemacht haben. */
  participants: number;
  /** Gerade im Raum. */
  online: number;
  isOwner: boolean;
  /** Züge im Baum. */
  moves: number;
}

/** Wer gerade im Raum ist (nur im Speicher des Servers); `color` = feste Farbe (Phase 2). */
/** `private` (1.104.0): probiert gerade privat aus — die anderen sehen nur den Hinweis. */
export interface RoomParticipant { id: string; name: string; user: boolean; cursor: string[]; color?: number; private?: boolean;
  /** Darf bearbeiten (Besitzer oder Mitmach-Link) und kann deshalb die Leitung bekommen. */
  editor?: boolean; }

/** Eine geteilte Engine-Linie: Bewertung aus Sicht von Weiß (`cp` ODER `mate`) und Hauptvariante in UCI. */
export interface SharedEngineLine { cp?: number | null; mate?: number | null; pv: string[]; }

/** Geteilte Engine-Ausgabe des Leiters (SSE `lines`, nur im Speicher); `path` = Stellung, zu der sie gehört. */
export interface SharedEngineLines {
  by: string;
  name: string | null;
  path: string[];
  depth: number;
  lines: SharedEngineLine[];
}

export type RoomStreamEvent =
  | { type: 'snapshot'; snapshot: RoomSnapshot }
  | { type: 'op'; op: RoomOpEvent }
  | { type: 'presence'; participants: RoomParticipant[]; leader: string | null }
  | { type: 'cursor'; id: string; path: string[]; private?: boolean }
  | { type: 'lines'; lines: SharedEngineLines | null }
  | { type: 'state'; state: 'live' | 'reconnecting' | 'offline' | 'gone' };

/** Eine Operation, wie der Browser sie schickt. */
export interface RoomOpRequest {
  op: RoomOpKind | 'cursor' | 'lines';
  path?: string[];
  uci?: string;
  mode?: RoomMode;
  clientOpId?: string;
  glyph?: string;
  text?: string;
  commentId?: string;
  shapes?: RoomShape[];
  engine?: RoomEngineLevel;
  /** `lines`: die geteilte Engine-Ausgabe; ohne = Teilen beenden. */
  lines?: { path: string[]; depth: number; lines: SharedEngineLine[] };
  /** `cursor` (1.104.0): „Privat ausprobieren“ an/aus; ohne = unverändert. */
  private?: boolean;
  rules?: Partial<RoomRules>;
  /** `giveLead`: Kennung der neuen Leitung. */
  to?: string;
}

/**
 * Feste Teilnehmerfarben (Index vom Server, der Reihe nach vergeben). Wie die Brettfarben von der Token-Regel ausgenommen
 * (DESIGN 3.1): sie müssen auf dem Brett als Pfeil und im Zugbaum als Marke mit weißer Initiale tragen (≥ 4,5:1 zu Weiß).
 */
export const ROOM_PALETTE: readonly string[] = [
  '#1565c0', '#c62828', '#2e7d32', '#a84d00', '#6a1b9a', '#00796b', '#ad1457', '#5d4037',
];

export function roomColor(index: number | null | undefined): string {
  const n = ROOM_PALETTE.length;
  return ROOM_PALETTE[(((index ?? 0) % n) + n) % n];
}
