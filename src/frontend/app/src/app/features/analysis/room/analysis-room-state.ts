import { AnalysisLineModel } from '../analysis-line-model';
import { AnalysisNode, fromDto, isWithin, makeMainline, pathTo, playUci, promote, removeNode } from '../analysis-tree';
import { AnalysisRoomDto, RoomMode, RoomOpEvent, RoomParticipant, RoomSnapshot } from './analysis-room.models';

/** UCI-Weg eines Knotens (Wurzel = []). */
export function uciPath(node: AnalysisNode): string[] {
  return pathTo(node).map(n => n.uci);
}

/** Knoten zu einem UCI-Weg; `null`, wenn es ihn (lokal) nicht gibt. */
export function nodeAtUciPath(root: AnalysisNode, path: readonly string[]): AnalysisNode | null {
  let n: AnalysisNode | undefined = root;
  for (const u of path) {
    n = n.children.find(c => c.uci === u);
    if (!n) return null;
  }
  return n;
}

/** Der tiefste vorhandene Knoten auf einem Weg (für „Zu X springen“, wenn der Rest gerade gelöscht wurde). */
export function deepestOnPath(root: AnalysisNode, path: readonly string[]): AnalysisNode {
  let n = root;
  for (const u of path) {
    const next = n.children.find(c => c.uci === u);
    if (!next) break;
    n = next;
  }
  return n;
}

/** Ergebnis beim Anwenden eines Ereignisses: übernommen, schon bekannt (doppelt) oder Lücke (neu verbinden). */
export type ApplyResult = 'applied' | 'stale' | 'gap';

/**
 * Zustand eines Analyseraums im Browser (rein, ohne Angular): der gemeinsame Zugbaum, die eigene Stelle, Version, Modus,
 * Leiter, gemeinsame Stellung, Anwesende — und die Regel, wann die eigene Stelle der gemeinsamen folgt:
 * - gemeinsames Brett (Raum-Modus `shared`): immer;
 * - sonst nur mit „Folgen“ und wenn man nicht selbst leitet.
 * Solange eigene Züge/Sprünge unbestätigt sind ({@link pending}), bleibt die eigene Stelle stehen (kein Flackern); danach gilt
 * der Stand des Servers (letzter gewinnt).
 */
export class AnalysisRoomState {
  readonly model: AnalysisLineModel;
  version = -1;
  mode: RoomMode = 'free';
  leader: string | null = null;
  /** Gemeinsame Stellung laut Server. */
  roomPos: string[] = [];
  lastMoveBy: string | null = null;
  canEdit = false;
  isOwner = false;
  /** „Folgen“ an (nur im freien Modus von Bedeutung; neue Räume starten frei). */
  follow = false;
  participants: RoomParticipant[] = [];
  /** Eigene, noch unbestätigte Operationen (clientOpId) bzw. angekündigte Sprünge. */
  private readonly pendingIds = new Set<string>();

  constructor(readonly me: string, startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1') {
    this.model = new AnalysisLineModel(startFen);
  }

  get root(): AnalysisNode { return this.model.root; }
  get current(): AnalysisNode { return this.model.currentNode; }
  get isLeader(): boolean { return this.leader === this.me; }
  get shared(): boolean { return this.mode === 'shared'; }
  /** Bewegt die eigene Navigation die gemeinsame Stellung? (gemeinsames Brett: jeder Bearbeiter; frei: der Leiter) */
  get drives(): boolean { return this.canEdit && (this.shared || this.isLeader); }
  /** Folgt die eigene Stelle der gemeinsamen? */
  get follows(): boolean { return this.shared || (this.follow && !this.isLeader); }
  /** Darf man selbst navigieren? Zuschauer im gemeinsamen Brett fahren nie. */
  get canNavigate(): boolean { return !this.shared || this.canEdit; }
  get pending(): number { return this.pendingIds.size; }

  addPending(id: string): void { this.pendingIds.add(id); }
  /** Eigene Operation bestätigt oder gescheitert — ist nichts mehr offen, gilt die gemeinsame Stellung wieder. */
  resolvePending(id: string): void {
    if (this.pendingIds.delete(id)) this.syncPosition();
  }

  /** Vollstand übernehmen (GET oder SSE `snapshot`); die eigene Stelle bleibt, wenn es den Knoten noch gibt. */
  load(s: RoomSnapshot | AnalysisRoomDto): void {
    const keep = this.version >= 0 ? uciPath(this.current) : null;
    const { root } = fromDto(s.startFen, s.tree);
    this.model.setRoot(root);
    this.version = 'v' in s ? s.v : s.version;
    this.mode = s.mode;
    this.leader = s.leader;
    this.roomPos = [...s.pos];
    this.lastMoveBy = s.lastMoveBy;
    if ('canEdit' in s) { this.canEdit = s.canEdit; this.isOwner = s.isOwner; }
    this.pendingIds.clear();
    const target = keep && !this.follows ? deepestOnPath(root, keep) : deepestOnPath(root, this.roomPos);
    this.model.goToNode(target);
  }

  /** Ein `op`-Ereignis (SSE oder Antwort des eigenen POST). */
  apply(op: RoomOpEvent): ApplyResult {
    if (op.v <= this.version) return 'stale';
    if (op.v !== this.version + 1) return 'gap';
    this.version = op.v;
    const node = nodeAtUciPath(this.root, op.path);
    switch (op.kind) {
      case 'addMove':
        if (node && op.uci) playUci(node, op.uci);
        this.model.treeVersion++;
        break;
      case 'remove':
        if (node && node.parent) {
          const cur = this.current;
          const parent = node.parent;
          removeNode(node);
          if (isWithin(cur, node)) this.model.goToNode(parent);
          else this.model.relineThrough(cur);
          this.model.treeVersion++;
        }
        break;
      case 'promote':
      case 'mainline':
        if (node) {
          if (op.kind === 'promote') promote(node); else makeMainline(node);
          this.model.relineThrough(this.current);
          this.model.treeVersion++;
        }
        break;
    }
    this.mode = op.mode;
    this.leader = op.leader;
    this.roomPos = [...op.pos];
    this.lastMoveBy = op.lastMoveBy;
    if (op.byId === this.me && op.clientOpId) this.pendingIds.delete(op.clientOpId);
    this.syncPosition();
    return 'applied';
  }

  /** Eigene Stelle auf die gemeinsame setzen, wenn man folgt und nichts Eigenes offen ist. */
  syncPosition(): boolean {
    if (!this.follows || this.pending > 0) return false;
    const target = deepestOnPath(this.root, this.roomPos);
    if (target === this.current) return false;
    this.model.goToNode(target);
    return true;
  }

  setParticipants(list: RoomParticipant[], leader: string | null): void {
    this.participants = list;
    this.leader = leader;
  }

  setCursor(id: string, path: string[]): void {
    const p = this.participants.find(x => x.id === id);
    if (p) this.participants = this.participants.map(x => x === p ? { ...p, cursor: path } : x);
  }
}
