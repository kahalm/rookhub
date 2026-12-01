import { AnalysisTreeDto } from '../analysis-tree';

/** Raum-Modus: „free“ = jeder bewegt sich selbst (wer will folgt dem Leiter), „shared“ = gemeinsames Brett für alle. */
export type RoomMode = 'free' | 'shared';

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
}

export type RoomOpKind = 'addMove' | 'remove' | 'promote' | 'mainline' | 'goto' | 'mode' | 'lead';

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
}

export interface RoomSnapshot {
  v: number;
  startFen: string;
  tree: AnalysisTreeDto;
  mode: RoomMode;
  leader: string | null;
  pos: string[];
  lastMoveBy: string | null;
}

/** Wer gerade im Raum ist (nur im Speicher des Servers). */
export interface RoomParticipant { id: string; name: string; user: boolean; cursor: string[]; }

export type RoomStreamEvent =
  | { type: 'snapshot'; snapshot: RoomSnapshot }
  | { type: 'op'; op: RoomOpEvent }
  | { type: 'presence'; participants: RoomParticipant[]; leader: string | null }
  | { type: 'cursor'; id: string; path: string[] }
  | { type: 'state'; state: 'live' | 'reconnecting' | 'offline' | 'gone' };

/** Eine Operation, wie der Browser sie schickt. */
export interface RoomOpRequest {
  op: RoomOpKind | 'cursor';
  path?: string[];
  uci?: string;
  mode?: RoomMode;
  clientOpId?: string;
}
