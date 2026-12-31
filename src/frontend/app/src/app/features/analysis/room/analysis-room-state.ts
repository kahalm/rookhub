import { AnalysisLineModel } from '../analysis-line-model';
import { AnalysisNode, fromDto, isWithin, makeMainline, pathTo, playUci, promote, removeNode } from '../analysis-tree';
import {
  AnalysisRoomDto, RoomComment, RoomEngineLevel, RoomMode, RoomNotes, RoomOpEvent, RoomParticipant, RoomRules, RoomShape, RoomShapeSet, RoomSnapshot,
  SharedEngineLines,
} from './analysis-room.models';

/** Weg als Schlüssel (wie der Server: UCI durch Leerzeichen, „“ = Ausgangsstellung). */
export function pathKey(path: readonly string[]): string { return path.join(' '); }

/** Liegt `key` im Teilbaum unter `top` (oder ist es selbst)? */
function under(key: string, top: string): boolean {
  return key === top || (key.startsWith(top) && key[top.length] === ' ');
}

/** Die Kommentare eines Knotens als EIN Text („Anna: … | Ben: …“) — so landen sie im Zugbaum, im PGN und im Verlauf.
 *  `deleted` = Angabe für einen Kommentar ohne Namen (Konto gelöscht). */
export function joinComments(comments: readonly RoomComment[], deleted: string): string | undefined {
  const t = comments.map(c => `${c.name || deleted}: ${c.text}`).join(' | ');
  return t || undefined;
}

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
/** Räume von vor den Regeln: jeder darf die Leitung nehmen, jeder bewegt sich frei, der Mitmach-Link erlaubt das Schreiben. */
const OLD_RULES: RoomRules = { lead: 'take', follow: 'free', write: 'link' };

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
  /** Besitzer oder Mitmach-Link, laut Server. */
  editor = false;
  isOwner = false;
  /** Gehört der Raum einem Konto? */
  owned = false;
  rules: RoomRules = OLD_RULES;
  /** Nur für den Besitzer: Hauptlinie beim Eröffnen (Raum von einer Seite mit eigener Analyse). */
  sourceLine: string[] | null = null;
  /** „Folgen“ an (nur im freien Modus von Bedeutung; neue Räume starten frei). */
  follow = false;
  participants: RoomParticipant[] = [];
  /** Kommentare (Phase 2), Reihenfolge = Zeit. */
  comments: RoomComment[] = [];
  /** Formen je Teilnehmer und Knoten. */
  shapeSets: RoomShapeSet[] = [];
  /** Feste Farbe je Teilnehmer (aus Vollstand, Anwesenden und Ereignissen). */
  colors: Record<string, number> = {};
  /** Engine-Stufe des Raums (Phase 3). */
  engine: RoomEngineLevel = 'free';
  /** Name des Raums (1.103.0; `null` = ohne Namen). */
  title: string | null = null;
  /**
   * Eigene Erkundung abseits der gemeinsamen Stellung (1.103.0): wer folgt (Folgen bzw. gemeinsames Brett ohne Fahrrecht) und
   * selbst zieht oder blättert, löst sich damit vom Leiter, bis „Zurück zum Leiter“. Solange springt die eigene Stelle nicht mit.
   */
  detached = false;
  /**
   * „Privat ausprobieren“ (1.104.0): wer fährt (Leiter bzw. im gemeinsamen Brett jeder Bearbeiter), zieht und blättert nur bei
   * sich — dieselbe Mechanik wie die eigene Erkundung ({@link playLocal}), die gemeinsame Stellung bleibt stehen.
   */
  privateTry = false;
  /** Züge, die nur in diesem Browser stehen (ohne Schreibrecht, beim Folgen oder unter einem solchen Zug gezogen). */
  private readonly localNodes = new Set<AnalysisNode>();
  /** Gerade geteilte Engine-Ausgabe des Leiters (nur im Speicher; `null` = keiner teilt). */
  sharedLines: SharedEngineLines | null = null;
  /** Eigene, noch unbestätigte Form-Änderungen: ihr Echo überschreibt den neueren lokalen Stand nicht. */
  private readonly pendingShapes = new Set<string>();
  /** Eigene, noch unbestätigte Operationen (clientOpId) bzw. angekündigte Sprünge. */
  private readonly pendingIds = new Set<string>();

  /** Angabe für jemanden ohne Namen (Konto gelöscht); der Aufrufer setzt den Text in der Sprache der Oberfläche. */
  deletedName: () => string = () => '?';

  constructor(readonly me: string, startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1') {
    this.model = new AnalysisLineModel(startFen);
  }

  get root(): AnalysisNode { return this.model.root; }
  get current(): AnalysisNode { return this.model.currentNode; }
  get isLeader(): boolean { return this.leader === this.me; }
  get shared(): boolean { return this.mode === 'shared'; }
  /** Bewegt die eigene Navigation die gemeinsame Stellung? (gemeinsames Brett: jeder Bearbeiter; frei: der Leiter) */
  get drives(): boolean { return this.takesPart && (this.shared || this.isLeader); }
  /** Darf mitmachen: führen, blättern, die Leitung bekommen. Ob man auch schreibt, sagt {@link canEdit}. */
  get takesPart(): boolean { return this.editor || this.isOwner || this.rules.write === 'all'; }
  /** Darf den gemeinsamen Baum ändern, kommentieren und zeichnen. */
  get canEdit(): boolean { return this.takesPart && (this.rules.write !== 'leader' || this.isLeader || this.isOwner); }
  /** Regeln ändern und die Leitung geben: der Besitzer, sonst die Leitung — außer sie ist ihr nur geliehen. */
  get canManage(): boolean { return this.takesPart && (this.isOwner || (this.isLeader && (!this.owned || this.rules.lead !== 'fixed'))); }
  /** „Ja, immer“: man darf sich nicht von der gemeinsamen Stellung lösen. Wer fährt, bestimmt sie selbst. */
  get mustFollow(): boolean { return this.rules.follow === 'fixed' && !this.drives; }
  /** „Privat ausprobieren“ — im gemeinsamen Brett mit festem Folgen nur für Leitung und Besitzer. */
  get mayTryPrivate(): boolean { return this.drives && (this.rules.follow !== 'fixed' || this.isLeader || this.isOwner); }
  /** Wem die Leitung gegeben werden kann. */
  get leadCandidates(): RoomParticipant[] {
    return this.participants.filter(p => p.id !== this.me && (p.editor || this.rules.write === 'all'));
  }
  /** Bewegt die eigene Navigation die gemeinsame Stellung GERADE? (fährt und probiert nicht privat) */
  get broadcasts(): boolean { return this.drives && !this.privateTry; }
  /** Folgt die eigene Stelle der gemeinsamen? */
  get follows(): boolean { return !this.detached && !this.privateTry && (this.shared || (this.follow && !this.isLeader)); }
  /** Probiert man gerade für sich (privat, oder vom Leiter gelöst, ohne selbst zu fahren)? Dann ändert von hier aus nichts den
   *  gemeinsamen Baum, bis man zur geteilten Stellung zurückgeht. */
  get apart(): boolean { return this.privateTry || (this.detached && !this.drives); }
  /** Folgt man grundsätzlich (gemeinsames Brett bzw. „Folgen“) — auch wenn man sich gerade gelöst hat? */
  get followsByMode(): boolean { return this.shared || (this.follow && !this.isLeader); }

  // ── Eigene Erkundung (1.103.0) ──────────────────────────────────────────────────────────────────────────────────

  /** Steht dieser Knoten (oder einer seiner Vorgänger) nur in diesem Browser? */
  isLocal(node: AnalysisNode): boolean {
    for (let n: AnalysisNode | null | undefined = node; n; n = n.parent) if (this.localNodes.has(n)) return true;
    return false;
  }

  /** Der nächste gemeinsame Knoten (der Knoten selbst oder ein Vorgänger) — dorthin zeigt die gemeldete eigene Stelle. */
  sharedAncestor(node: AnalysisNode): AnalysisNode {
    let n = node;
    while (n.parent && this.isLocal(n)) n = n.parent;
    return n;
  }

  /** Eigener Zug im gemeinsamen Baum, bevor der Server ihn bestätigt. */
  playShared(parent: AnalysisNode, uci: string): AnalysisNode | null {
    const known = parent.children.some(c => c.uci === uci), node = playUci(parent, uci);
    if (!node) return null;
    if (!known) node.addedBy = this.me;
    this.model.treeVersion++;
    this.model.goToNode(node);
    return node;
  }

  /** Einen Zug nur hier eintragen (geht nicht an den Server). Steht er schon im Baum, wird nur dorthin gegangen. */
  playLocal(parent: AnalysisNode, uci: string): AnalysisNode | null {
    const existed = parent.children.some(c => c.uci === uci);
    const node = playUci(parent, uci);
    if (!node) return null;
    if (!existed) { this.localNodes.add(node); this.model.treeVersion++; }
    this.model.goToNode(node);
    return node;
  }

  /** Einen eigenen, nur hier stehenden Zug samt Folgezügen löschen. */
  removeLocal(node: AnalysisNode): void {
    const parent = node.parent;
    if (!parent || !this.isLocal(node)) return;
    const cur = this.current;
    removeNode(node);
    this.forgetLocal(node);
    this.model.treeVersion++;
    if (isWithin(cur, node)) this.model.goToNode(parent);
    else this.model.relineThrough(cur);
  }

  /**
   * Einen eigenen Zug hochstufen bzw. zur Hauptlinie machen — nur hier, und nur an Verzweigungen, an denen ein eigener Zug
   * nach vorn rückt: die gemeinsamen Züge behalten untereinander ihre Reihenfolge. `false` = dafür müsste (auch) ein
   * gemeinsamer Zug rücken.
   */
  arrangeLocal(node: AnalysisNode, kind: 'promote' | 'mainline'): boolean {
    for (let n = node; n.parent; n = n.parent) {
      if (n.parent.children[0] === n) continue;
      if (!this.isLocal(n)) return false;
      promote(n);
      this.model.treeVersion++;
      this.model.relineThrough(this.current);
      if (kind === 'promote') return true;
    }
    return true;
  }

  private forgetLocal(top: AnalysisNode): void {
    for (const n of [...this.localNodes]) if (isWithin(n, top)) this.localNodes.delete(n);
  }

  /** Eigene Erkundung beenden: lokale Züge weg, wieder der gemeinsamen Stellung folgen. */
  rejoin(): void {
    this.detached = false;
    this.dropLocal();
    if (!this.syncPosition()) this.model.goToNode(deepestOnPath(this.root, this.roomPos));
  }

  // ── Privat ausprobieren (1.104.0) ─────────────────────────────────────────────────────────────────────────────────

  /** Gibt es gerade Züge, die nur in diesem Browser stehen? */
  get hasLocal(): boolean { return this.localNodes.size > 0; }

  /** Privat ausprobieren einschalten — nur wer fährt (sonst ist man ohnehin „nur bei sich“). */
  startPrivate(): boolean {
    if (!this.mayTryPrivate || this.privateTry) return false;
    this.privateTry = true;
    return true;
  }

  /** „Zurück zur geteilten Stellung“: private Züge weg, auf die gemeinsame Stellung. */
  endPrivate(): void {
    this.privateTry = false;
    this.dropLocal();
    if (!this.syncPosition()) this.model.goToNode(deepestOnPath(this.root, this.roomPos));
  }

  /**
   * „Diese Linie teilen“: die Züge auf dem Weg zu `node`, die nur hier stehen — in Zugreihenfolge, je Elternweg + UCI, so wie
   * sie nacheinander als `addMove` an den Server gehen (ab dem geteilten Ausgangsknoten).
   */
  privateLine(node: AnalysisNode): { path: string[]; uci: string }[] {
    return pathTo(node).filter(n => this.isLocal(n)).map(n => ({ path: uciPath(n.parent!), uci: n.uci }));
  }

  /** Private Züge abseits der geteilten Linie verwerfen (nach „Diese Linie teilen“). */
  discardLocal(): void { this.dropLocal(); }

  /**
   * Fährt man nicht mehr (Leitung abgegeben, Modus gewechselt), endet „privat“ — die eigenen Züge bleiben aber als eigene
   * Erkundung stehen (wie bei Folgenden), bis „Zurück zum Leiter“.
   */
  private settlePrivate(): void {
    if (!this.privateTry || this.mayTryPrivate) return;
    this.privateTry = false;
    this.detached = true;
  }

  private dropLocal(): void {
    if (this.localNodes.size === 0) return;
    const cur = this.current;
    let fallback: AnalysisNode | null = null;
    for (const n of this.localNodes) {
      if (!n.parent || !n.parent.children.includes(n)) continue;
      if (isWithin(cur, n) && !fallback) fallback = n.parent;
      removeNode(n);
    }
    this.localNodes.clear();
    this.model.treeVersion++;
    if (fallback) this.model.goToNode(this.sharedAncestor(fallback));
    else this.model.relineThrough(this.current);
  }
  get pending(): number { return this.pendingIds.size; }

  // ── Engine-Stufe (Phase 3) ────────────────────────────────────────────────────────────────────────────────────────

  /** Leiter und Besitzer-Konto behalten ihre Engine, auch unter Sperre. */
  get engineExempt(): boolean { return this.isLeader || this.isOwner; }
  /** Eigene Engine (Karte, Pfeile, Linien, Balken) erlaubt? */
  get ownEngineAllowed(): boolean { return this.engine === 'free' || this.engineExempt; }
  /** „Bewertung zeigen“ erlaubt? (Stufe „eval“ lässt nur das zu) */
  get evalPeekAllowed(): boolean { return this.engine !== 'off' || this.engineExempt; }
  /** Eigene Engine an alle zeigen: nur der Leiter. */
  get canShareEngine(): boolean { return this.takesPart && this.isLeader; }
  /** Darf man die Leitung gerade nicht nehmen? Sie wird nur gegeben, oder die Engine ist gesperrt und die Leitung da. Der Server prüft. */
  get leadLocked(): boolean {
    if (this.isOwner) return false;
    const present = !!this.leader && this.leader !== this.me && this.participants.some(p => p.id === this.leader);
    return this.rules.lead === 'take' ? this.engine !== 'free' && present : this.owned || present;
  }

  /** Die geteilten Linien eines ANDEREN zu genau dieser Stellung (Linien einer anderen Stellung zeigt niemand). */
  sharedLinesAt(path: readonly string[]): SharedEngineLines | null {
    const l = this.sharedLines;
    return l && l.by !== this.me && pathKey(l.path) === pathKey(path) ? l : null;
  }

  addPending(id: string): void { this.pendingIds.add(id); }
  /** Eigene Operation bestätigt oder gescheitert — ist nichts mehr offen, gilt die gemeinsame Stellung wieder. */
  resolvePending(id: string): void {
    if (this.pendingIds.delete(id)) this.syncPosition();
  }

  /** Vollstand übernehmen (GET oder SSE `snapshot`); die eigene Stelle bleibt, wenn es den Knoten noch gibt. */
  load(s: RoomSnapshot | AnalysisRoomDto): void {
    const keep = this.version >= 0 ? uciPath(this.current) : null;
    // Eigene Züge (Erkundung, privat) überleben einen Vollstand (Neuverbinden): ihre Teilbäume wandern in den neuen Baum.
    const graft = [...this.localNodes]
      .filter(n => n.parent && !this.isLocal(n.parent) && n.parent.children.includes(n))
      .map(n => ({ path: uciPath(n.parent!), node: n }));
    const { root } = fromDto(s.startFen, s.tree);
    this.model.setRoot(root);
    this.version = 'v' in s ? s.v : s.version;
    this.mode = s.mode;
    this.leader = s.leader;
    this.roomPos = [...s.pos];
    this.lastMoveBy = s.lastMoveBy;
    this.engine = s.engine ?? 'free';
    this.title = s.title ?? null;
    if ('canEdit' in s) {
      this.editor = s.canEdit;
      this.isOwner = s.isOwner;
      this.owned = s.owned ?? s.isOwner;
      this.sourceLine = s.sourceLine ?? null;
    }
    this.setRules(s.rules);
    this.localNodes.clear();
    if (!this.mustFollow) for (const { path, node } of graft) {
      const parent = nodeAtUciPath(root, path);
      if (parent) this.graftLocal(parent, node);
    }
    this.loadNotes(s.notes ?? null);
    this.pendingIds.clear();
    this.pendingShapes.clear();
    this.settlePrivate();
    const target = keep && !this.follows ? deepestOnPath(root, keep) : deepestOnPath(root, this.roomPos);
    this.model.goToNode(target);
  }

  /** Neue Regeln: ab „alle folgen“ geht man mit, bei „immer“ auch, wer sich vorher gelöst hatte. */
  private setRules(rules: RoomRules | null | undefined): void {
    const before = this.rules.follow;
    this.rules = rules ?? OLD_RULES;
    if (this.rules.follow !== before) this.follow = this.rules.follow !== 'free';
    if (this.mustFollow) { this.follow = true; this.detached = false; }
  }

  /** Eigenen Zug samt Folgezügen unter `parent` einhängen. Kennt der neue Stand ihn schon, ist er gemeinsam und nur seine
   *  Folgezüge wandern hinüber. */
  private graftLocal(parent: AnalysisNode, node: AnalysisNode): void {
    const known = parent.children.find(c => c.uci === node.uci);
    if (known) {
      for (const child of [...node.children]) this.graftLocal(known, child);
      return;
    }
    node.parent = parent;
    parent.children.push(node);
    const stack = [node];
    for (let n = stack.pop(); n; n = stack.pop()) {
      this.localNodes.add(n);
      stack.push(...n.children);
    }
  }

  /** Ein `op`-Ereignis (SSE oder Antwort des eigenen POST). */
  apply(op: RoomOpEvent): ApplyResult {
    if (op.v <= this.version) return 'stale';
    if (op.v !== this.version + 1) return 'gap';
    this.version = op.v;
    const node = nodeAtUciPath(this.root, op.path);
    switch (op.kind) {
      case 'addMove':
        // Hatte man denselben Zug schon nur bei sich gezogen, ist er ab jetzt gemeinsam.
        if (node && op.uci) {
          const known = node.children.find(c => c.uci === op.uci), child = playUci(node, op.uci);
          if (child && (!known || this.isLocal(child))) child.addedBy = op.byId ?? undefined;
          // Beim Server steht er hinter den schon gemeinsamen — hier also auch, selbst wenn man ihn für sich nach vorn geholt hatte.
          if (child && this.localNodes.delete(child)) {
            node.children = [...node.children.filter(c => c !== child), child];
            this.model.relineThrough(this.current);
          }
        }
        this.model.treeVersion++;
        break;
      case 'remove':
        if (node && node.parent) {
          const cur = this.current;
          const parent = node.parent;
          removeNode(node);
          this.forgetLocal(node);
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
      case 'glyph':
        if (node && node.parent) { node.glyph = op.glyph || undefined; this.model.treeVersion++; }
        break;
      case 'comment':
      case 'editComment':
        if (op.comment) {
          const i = this.comments.findIndex(c => c.id === op.comment!.id);
          if (i >= 0) this.comments = this.comments.map((c, j) => j === i ? op.comment! : c);
          else this.comments = [...this.comments, op.comment];
          this.syncComment(op.comment.path);
        }
        break;
      case 'deleteComment': {
        const gone = this.comments.find(c => c.id === op.commentId);
        if (gone) { this.comments = this.comments.filter(c => c !== gone); this.syncComment(gone.path); }
        break;
      }
      case 'shapes':
        if (op.byId) {
          if (op.color != null) this.colors = { ...this.colors, [op.byId]: op.color };
          const mineEcho = op.byId === this.me && !!op.clientOpId && this.pendingShapes.delete(op.clientOpId);
          if (!mineEcho || this.pendingShapes.size === 0) this.putShapes(op.path, op.byId, op.shapes ?? []);
        }
        break;
      case 'title':
        this.title = op.title || null;
        break;
      case 'clearShapes': {
        const k = pathKey(op.path);
        this.shapeSets = this.shapeSets.filter(x => pathKey(x.path) !== k);
        break;
      }
    }
    if (op.kind === 'remove') this.pruneNotes(op.path);
    this.mode = op.mode;
    if (op.engine) this.engine = op.engine;
    this.leader = op.leader;
    this.roomPos = [...op.pos];
    this.lastMoveBy = op.lastMoveBy;
    if (op.byId === this.me && op.clientOpId) this.pendingIds.delete(op.clientOpId);
    if (op.rules) this.setRules(op.rules);
    this.settlePrivate();
    if (this.mustFollow) { this.detached = false; this.dropLocal(); }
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
    this.settlePrivate();
    const colors = { ...this.colors };
    for (const p of list) if (p.color != null) colors[p.id] = p.color;
    this.colors = colors;
  }

  // ── Anmerkungen (Phase 2) ─────────────────────────────────────────────────────────────────────────────────────────

  private loadNotes(n: RoomNotes | null): void {
    this.comments = [...(n?.comments ?? [])];
    this.shapeSets = [...(n?.shapes ?? [])];
    this.colors = { ...this.colors, ...(n?.colors ?? {}) };
    const paths = new Set(this.comments.map(c => pathKey(c.path)));
    for (const k of paths) this.syncComment(k ? k.split(' ') : []);
  }

  /** Den zusammengefassten Kommentartext an den Knoten schreiben (Anzeige im Baum, PGN, Verlauf). */
  private syncComment(path: readonly string[]): void {
    const node = nodeAtUciPath(this.root, path);
    if (!node) return;
    const k = pathKey(path);
    node.comment = joinComments(this.comments.filter(c => pathKey(c.path) === k), this.deletedName());
    this.model.treeVersion++;
  }

  private pruneNotes(path: readonly string[]): void {
    const top = pathKey(path);
    this.comments = this.comments.filter(c => !under(pathKey(c.path), top));
    this.shapeSets = this.shapeSets.filter(x => !under(pathKey(x.path), top));
  }

  private putShapes(path: readonly string[], by: string, shapes: RoomShape[]): void {
    const k = pathKey(path);
    const rest = this.shapeSets.filter(x => !(x.by === by && pathKey(x.path) === k));
    this.shapeSets = shapes.length ? [...rest, { path: [...path], by, color: this.colorOf(by), shapes }] : rest;
  }

  /** Eigene Formen an einem Knoten sofort setzen (vor der Bestätigung); `opId` kommt im Echo zurück. */
  setMyShapes(path: readonly string[], shapes: RoomShape[], opId: string): void {
    this.pendingShapes.add(opId);
    this.putShapes(path, this.me, shapes);
  }

  /** Eigene Form-Änderung gescheitert: das Echo kommt nie. */
  dropPendingShapes(opId: string): void { this.pendingShapes.delete(opId); }

  colorOf(pid: string): number { return this.colors[pid] ?? 0; }

  commentsAt(path: readonly string[]): RoomComment[] {
    const k = pathKey(path);
    return this.comments.filter(c => pathKey(c.path) === k);
  }

  shapesAt(path: readonly string[]): RoomShapeSet[] {
    const k = pathKey(path);
    return this.shapeSets.filter(x => pathKey(x.path) === k);
  }

  /** Darf man diesen Kommentar ändern/löschen? Autor (diese Kennung), Leitung oder Besitzer — der Server prüft genauer.
   *  Ohne Namen (Konto des Autors gelöscht) nur noch Leitung und Besitzer. */
  mayEditComment(c: RoomComment): boolean {
    return this.canEdit && ((c.by === this.me && !!c.name) || this.isLeader || this.isOwner);
  }

  /** Alle Formen an einem Knoten löschen: nur Leitung oder Besitzer. */
  get mayModerate(): boolean { return this.canEdit && (this.isLeader || this.isOwner); }

  setCursor(id: string, path: string[], isPrivate?: boolean): void {
    const p = this.participants.find(x => x.id === id);
    if (!p) return;
    const next = isPrivate === undefined ? { ...p, cursor: path } : { ...p, cursor: path, private: isPrivate };
    this.participants = this.participants.map(x => x === p ? next : x);
  }

  /** Probiert der Leiter gerade privat aus (Hinweis für die anderen)? */
  get leaderPrivate(): boolean {
    return !this.isLeader && !!this.participants.find(p => p.id === this.leader)?.private;
  }
}
