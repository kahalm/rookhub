import { Chess } from 'chess.js';

/** Der Eröffnungsbaum eines Buchs, wie ihn `GET /api/ebooks/{id}/tree` liefert (0.881.0): `[parentIndex, san]` je Eintrag,
 *  Eintrag i = Knoten i+1, Knoten 0 = Grundstellung, der Elternknoten liegt immer davor. */
export type EbookTreeWire = [number, string][];

/** Ein Zug im Baum zur Anzeige: Knoten, SAN, Zugnummer-Text („5.“ bzw. „5…“) und Zahl der Buchlinien darunter. */
export interface EbookTreeMove {
  node: number;
  san: string;
  label: string;
  lines: number;
}

/** Ergebnis von {@link EbookOpeningTree.find}: Knoten der Stellung (oder `null`) und ob das Diagramm gedreht gesetzt ist. */
export interface EbookTreeHit { node: number | null; rotated: boolean; }

/** Höchstens so viele Züge gehen in ein Repertoire (PGN mit Varianten). 1.102.1: 20 000 → 100 000 — Buch 1071 hat
 *  28 198 und ließ sich nicht speichern; der Baum wird dafür auf mehrere Partien verteilt ({@link TREE_EXPORT_GAME_NODES}). */
export const TREE_EXPORT_MAX_NODES = 100_000;

/** Höchstens so viele Züge je Partie im Repertoire-PGN: bleibt auch bei langen SAN weit unter den 200 000 Zeichen, ab
 *  denen der PGN-Leser im Browser eine Partie überspringt. */
export const TREE_EXPORT_GAME_NODES = 5_000;

/** Figurenstellung einer FEN (erstes Feld) — Zugrecht und Zähler bleiben außen vor, damit Diagramm-FENs passen. */
export function placementOf(fen: string): string {
  return (fen ?? '').trim().split(/\s+/)[0] ?? '';
}

/** Dieselbe Figurenstellung um 180° gedreht (Diagramm „von Schwarz aus“ gesetzt): Zeichenfolge rückwärts. */
export function rotatedPlacement(placement: string): string {
  return placement.split('').reverse().join('');
}

/** Was chess.js 1.x intern hat und der schnelle Aufbau nutzt (Zug aus SAN ohne SAN aller Züge, Ziehen ohne Zug-Objekt). */
interface ChessMove { to: number }
interface ChessInternals {
  _turn: 'w' | 'b';
  _moves(o: { legal: boolean; piece?: string }): ChessMove[];
  _makeMove(m: ChessMove): void;
  _undoMove(): unknown;
  _isKingAttacked(color: 'w' | 'b'): boolean;
  _moveToSan(m: ChessMove, moves: ChessMove[]): string;
}

/** Hat diese chess.js-Fassung die Innereien? Sonst baut der Baum über `move`/`undo` (gleiches Ergebnis, ~10× langsamer). */
const FAST_CHESS = ['_moves', '_makeMove', '_undoMove', '_isKingAttacked', '_moveToSan']
  .every(k => typeof (Chess.prototype as unknown as Record<string, unknown>)[k] === 'function');

/** SAN ohne Schach-/Wertungszeichen und „=“ — wie der strikte SAN-Leser von chess.js vergleicht. */
function strippedSan(san: string): string {
  return san.replace(/=/, '').replace(/[+#]?[?!]*$/, '');
}

/**
 * Zug `san` in der Stellung von `c` suchen, ohne (wie `Chess.move`) für JEDEN Zug der Figurenart die SAN samt Matt-Prüfung
 * und für das Ergebnis zwei FENs zu bauen (gemessen ~450 µs je Zug): nur pseudolegale Züge der Figur aufs Zielfeld, deren
 * Legalität, dann deren SAN — dasselbe Ergebnis wie der strikte Leser von chess.js (Mehrdeutigkeit hängt nur an Zügen
 * derselben Figurenart aufs selbe Feld). `null` = nicht sicher gefunden → der Aufrufer nimmt `Chess.move` (lockere
 * Schreibweisen wie „Ng1f3“, Nullzug).
 */
function fastMove(c: ChessInternals, san: string): { move: ChessMove; san: string } | null {
  let clean = strippedSan(san);
  if (clean === '0-0') clean = 'O-O'; else if (clean === '0-0-0') clean = 'O-O-O';
  let piece: string;
  let to = -1;
  if (clean === 'O-O' || clean === 'O-O-O') piece = 'k';
  else {
    const ch = clean.charAt(0);
    if (ch !== '' && 'NBRQK'.includes(ch)) piece = ch.toLowerCase();
    else if (ch >= 'a' && ch <= 'h') piece = 'p';
    else return null;
    const sq = /([a-h])([1-8])[NBRQ]?$/.exec(clean);
    if (!sq) return null;
    to = (8 - Number(sq[2])) * 16 + (sq[1].charCodeAt(0) - 97);   // 0x88-Feld wie chess.js
  }
  const us = c._turn;
  const legal: ChessMove[] = [];
  for (const m of c._moves({ legal: false, piece })) {
    if (to >= 0 && m.to !== to) continue;
    c._makeMove(m);
    const illegal = c._isKingAttacked(us);
    c._undoMove();
    if (!illegal) legal.push(m);
  }
  for (const m of legal) {
    const out = c._moveToSan(m, legal);
    if (strippedSan(out) === clean) return { move: m, san: out };
  }
  return null;
}

/** Gemeinsames (eingefrorenes) Kinderfeld aller Blätter. */
const NO_CHILDREN: number[] = Object.freeze([]) as unknown as number[];

/** Bausteine eines fertig gebauten Baums (Ergebnis von {@link EbookTreeBuilder}). */
export interface EbookTreeParts {
  parent: Int32Array;
  san: string[];
  fen: string[];
  depth: Int32Array;
  lines: Int32Array;
  children: number[][];
  size: number;
  byPlacement: Map<string, number>;
}

/**
 * Baut einen {@link EbookOpeningTree} stückweise (1.059.1): {@link run} arbeitet bis zu einer Zeitgrenze und kann danach
 * fortgesetzt werden — so blockiert ein Baum mit ~30 000 Knoten (Danish Dynamite, 28 198) den Hauptthread nie länger als
 * ein Stück. Tiefensuche mit EINER Chess-Instanz, Zug + Zurücknehmen; ein Zug, der in seiner Stellung nicht geht, fällt
 * samt Teilbaum weg (kaputte Quelle soll den Leser nicht sprengen). Knotennummern bleiben die des Servers.
 */
export class EbookTreeBuilder {
  private readonly parts: EbookTreeParts;
  private readonly rawKids: Int32Array;
  private readonly rawStart: Int32Array;
  private readonly chess = new Chess();
  private readonly fast: boolean;
  /** Tiefensuche: Stapel aus (Knoten, nächstes Kind, über `Chess.move` gezogen); Zug beim Betreten, Zurücknehmen beim Verlassen. */
  private readonly stack: { node: number; next: number; pub: boolean }[] = [{ node: 0, next: 0, pub: false }];
  private finished = false;

  /** `internals: false` = nur über `Chess.move`/`undo` (langsamer Weg, für Tests). */
  constructor(private readonly wire: EbookTreeWire, internals = true) {
    this.fast = internals && FAST_CHESS && typeof (this.chess as unknown as ChessInternals)._turn === 'string';
    const n = wire.length + 1;
    this.parts = {
      parent: new Int32Array(n).fill(-1),
      depth: new Int32Array(n),
      lines: new Int32Array(n),
      san: new Array<string>(n).fill(''),
      fen: new Array<string>(n).fill(''),
      // Blätter teilen sich ein leeres Feld, eigenes erst beim ersten Kind (28 000 Felder vorab kosten am Stück spürbar).
      children: new Array<number[]>(n).fill(NO_CHILDREN),
      size: 0,
      byPlacement: new Map<string, number>(),
    };
    // Kinder je Knoten in Buchreihenfolge als ein Feld (Start je Knoten in rawStart) statt n kleiner Felder.
    const start = new Int32Array(n + 1);
    const valid = (p: unknown, s: unknown, i: number): p is number => Number.isInteger(p) && (p as number) >= 0 && (p as number) <= i && typeof s === 'string';
    for (let i = 0; i < wire.length; i++) { const [p, s] = wire[i]; if (valid(p, s, i)) start[p + 1]++; }
    for (let i = 0; i < n; i++) start[i + 1] += start[i];
    const fill = start.slice(0, n);
    this.rawKids = new Int32Array(start[n]);
    for (let i = 0; i < wire.length; i++) { const [p, s] = wire[i]; if (valid(p, s, i)) this.rawKids[fill[p]++] = i + 1; }
    this.rawStart = start;
    this.parts.fen[0] = this.chess.fen();
    this.parts.byPlacement.set(placementOf(this.parts.fen[0]), 0);
  }

  /** Weiterbauen, bis der Baum fertig ist (true) oder `budgetMs` verstrichen sind (false, später erneut aufrufen). */
  run(budgetMs = Infinity): boolean {
    if (this.finished) return true;
    const deadline = budgetMs === Infinity ? Infinity : performance.now() + budgetMs;
    const { parent, san, fen, depth, children, byPlacement } = this.parts;
    const c = this.chess;
    const fast = this.fast ? c as unknown as ChessInternals : null;
    let steps = 0;
    while (this.stack.length) {
      // Uhr nur alle 8 Schritte lesen (performance.now() ist auf manchen Geräten nicht billig).
      if ((++steps & 7) === 0 && performance.now() >= deadline) return false;
      const top = this.stack[this.stack.length - 1];
      if (top.next >= this.rawStart[top.node + 1] - this.rawStart[top.node]) {
        this.stack.pop();
        if (this.stack.length) { if (top.pub || !fast) c.undo(); else fast._undoMove(); }
        continue;
      }
      const child = this.rawKids[this.rawStart[top.node] + top.next++];
      const text = this.wire[child - 1][1];
      const hit = fast ? fastMove(fast, text) : null;
      let moved: string;
      if (hit) { fast!._makeMove(hit.move); moved = hit.san; } else {
        try { moved = c.move(text).san; } catch { continue; }
      }
      parent[child] = top.node;
      san[child] = moved;
      depth[child] = depth[top.node] + 1;
      fen[child] = c.fen();
      if (children[top.node] === NO_CHILDREN) children[top.node] = [child]; else children[top.node].push(child);
      this.parts.size++;
      const key = fen[child].slice(0, fen[child].indexOf(' '));   // = placementOf, ohne Regex
      const seen = byPlacement.get(key);
      if (seen === undefined || depth[child] < depth[seen]) byPlacement.set(key, child);
      this.stack.push({ node: child, next: 0, pub: !hit });
    }
    // Linien + Sortierung als eigenes Stück (bei 28 000 Knoten auf langsamen Geräten selbst ein paar zehn ms).
    if (steps > 0 && budgetMs !== Infinity && performance.now() >= deadline - budgetMs / 2) return false;
    this.finish();
    return true;
  }

  /** Linien = Blätter darunter; Kinder haben immer eine größere Nummer als ihr Elternknoten → rückwärts aufsummieren.
   *  Danach Kinder meistverzweigt zuerst (Gleichstand: Buchreihenfolge). */
  private finish(): void {
    const { parent, lines, children } = this.parts;
    for (let i = parent.length - 1; i >= 1; i--) {
      if (parent[i] < 0) continue;
      if (lines[i] === 0) lines[i] = 1;
      lines[parent[i]] += lines[i];
    }
    for (const kids of children) if (kids.length > 1) kids.sort((a, b) => lines[b] - lines[a] || a - b);
    this.finished = true;
  }

  /** Die Bausteine des fertigen Baums (baut den Rest am Stück, falls noch nicht fertig). */
  result(): EbookTreeParts {
    this.run();
    return this.parts;
  }

  /** Der fertige Baum (baut den Rest am Stück, falls noch nicht fertig). */
  tree(): EbookOpeningTree {
    return new EbookOpeningTree(this.wire, this.result());
  }
}

/** Laufender stückweiser Aufbau ({@link buildOpeningTree}); `cancel` hält ihn an, `done` wird dann nie gerufen. */
export interface EbookTreeBuild { cancel(): void; }

/** Ein Stück Arbeit je Takt: so lange am Stück darf der Aufbau den Hauptthread höchstens halten (plus ein Knoten). */
export const TREE_BUILD_SLICE_MS = 12;

/** `scheduler.postTask` (Chromium ≥ 94, auch die Boox-WebView 111) — fehlt in älteren Browsern und Node. */
interface PostTaskScheduler { postTask(task: () => void, opts: { priority: 'background' }): Promise<unknown>; }

/**
 * Pause für den Browser bis zum nächsten Stück: `scheduler.postTask` mit Vorrang „background“ — Eingaben, Zeichnen und
 * die übrigen Zeitgeber des Lesers kommen zuerst dran (ein MessageChannel drängte gemessen die setTimeout-Zeitgeber der
 * Seite bis ~0,5 s zurück). Ohne `scheduler`: setTimeout (fair, nur 4 ms Mindestabstand je Stück).
 */
function browserYield(task: () => void): void {
  const sched = (globalThis as { scheduler?: PostTaskScheduler }).scheduler;
  if (sched && typeof sched.postTask === 'function') void sched.postTask(task, { priority: 'background' });
  else setTimeout(task, 0);
}

/**
 * Baum stückweise bauen (1.059.1): das erste Stück läuft sofort — ein kleiner Baum ist danach fertig und `done` kommt
 * noch im selben Aufruf —, ein großer gibt zwischen den Stücken den Browser frei (Diagramme, Blättern, Eingaben bleiben
 * bedienbar). `outside` führt das Planen der Folgestücke aus (Leser: außerhalb der Angular-Zone, sonst löst jedes Stück
 * eine Änderungserkennung aus); `schedule` ersetzt die Pause ganz (Tests).
 */
export function buildOpeningTree(
  wire: EbookTreeWire,
  done: (tree: EbookOpeningTree) => void,
  opts: { sliceMs?: number; outside?: <T>(fn: () => T) => T; schedule?: (task: () => void) => void } = {},
): EbookTreeBuild {
  const builder = new EbookTreeBuilder(wire);
  const slice = opts.sliceMs ?? TREE_BUILD_SLICE_MS;
  const outside = opts.outside ?? (<T>(fn: () => T): T => fn());
  const schedule = opts.schedule ?? browserYield;
  let cancelled = false;
  const step = (): void => {
    if (cancelled) return;
    if (builder.run(slice)) { done(builder.tree()); return; }
    outside(() => schedule(step));
  };
  step();
  return { cancel: () => { cancelled = true; } };
}

/**
 * Der Eröffnungsbaum eines Buchs im Leser (Brett-Modus „Baum“). Alle Stellungen werden einmal mit chess.js aufgebaut
 * ({@link EbookTreeBuilder}; `new EbookOpeningTree(wire)` am Stück, im Leser stückweise über {@link buildOpeningTree}).
 */
export class EbookOpeningTree {
  /** Je Knoten: Elternknoten (-1 = Wurzel bzw. ungültig), SAN (chess.js-Schreibweise), FEN, Tiefe, Linien darunter. */
  readonly parent: Int32Array;
  readonly san: string[];
  readonly fen: string[];
  readonly depth: Int32Array;
  readonly lines: Int32Array;
  /** Gültige Kinder je Knoten, meistverzweigte zuerst (bei Gleichstand Buchreihenfolge). */
  readonly children: number[][];
  /** Zahl der gültigen Knoten ohne Grundstellung. */
  readonly size: number;
  private readonly byPlacement: Map<string, number>;

  /** `built` = Ergebnis eines {@link EbookTreeBuilder} (intern); ohne wird der Baum hier am Stück gebaut. */
  constructor(wire: EbookTreeWire, built?: EbookTreeParts) {
    const p = built ?? new EbookTreeBuilder(wire).result();
    this.parent = p.parent;
    this.san = p.san;
    this.fen = p.fen;
    this.depth = p.depth;
    this.lines = p.lines;
    this.children = p.children;
    this.size = p.size;
    this.byPlacement = p.byPlacement;
  }

  /** Knoten zu einer Stellung (nur Figurenstellung; die geringste Tiefe gewinnt), auch gedreht gesetzte Diagramme. */
  find(fen: string): EbookTreeHit {
    const p = placementOf(fen);
    const direct = this.byPlacement.get(p);
    if (direct !== undefined) return { node: direct, rotated: false };
    const turned = this.byPlacement.get(rotatedPlacement(p));
    return turned !== undefined ? { node: turned, rotated: true } : { node: null, rotated: false };
  }

  /** Knoten von der Grundstellung bis hierher (ohne Knoten 0). */
  path(node: number): number[] {
    const out: number[] = [];
    for (let n = node; n > 0 && this.parent[n] >= 0; n = this.parent[n]) out.push(n);
    return out.reverse();
  }

  /** „5.“ für einen Zug von Weiß, „5…“ für Schwarz (Knoten in Tiefe d ist der d-te Halbzug ab der Grundstellung). */
  moveNumber(node: number): string {
    const d = this.depth[node];
    return d % 2 === 1 ? `${(d + 1) / 2}.` : `${d / 2}…`;
  }

  move(node: number): EbookTreeMove {
    return { node, san: this.san[node], label: this.moveNumber(node), lines: this.lines[node] };
  }

  /** Knoten im Teilbaum unter `node` (ohne ihn selbst). */
  subtreeSize(node: number): number {
    let count = 0;
    const stack = [...this.children[node]];
    while (stack.length) { const c = stack.pop()!; count++; stack.push(...this.children[c]); }
    return count;
  }

  /** Seite, die in der Mehrheit der Linien unter `node` den letzten Zug macht (wie die Kapitel-Erkennung der Repertoires);
   *  Gleichstand oder keine Linie → Weiß. */
  majorityLastMover(node: number): 'w' | 'b' {
    let w = 0, b = 0;
    const stack = [node];
    while (stack.length) {
      const c = stack.pop()!;
      if (this.children[c].length === 0) {
        if (c === 0) continue;
        if (this.depth[c] % 2 === 1) w++; else b++;
      } else stack.push(...this.children[c]);
    }
    return b > w ? 'b' : 'w';
  }

  /**
   * Zugtext mit Varianten (RAV) für ein Repertoire: die Züge von der Grundstellung bis `from` als Hauptlinie, danach der
   * Teilbaum ab `from` — Hauptfortsetzung ist jeweils das Kind mit den meisten Linien darunter, die übrigen werden Varianten.
   */
  movetext(from: number, maxDepth = Infinity): string {
    const out: string[] = [];
    for (const n of this.path(from)) out.push(this.label(n, out.length === 0));
    this.writeLine(from, out, out.length === 0, maxDepth);
    return out.join(' ');
  }

  /**
   * Tiefste Ebene (Halbzug ab der Grundstellung), bis zu der der Teilbaum unter `from` höchstens `maxNodes` Knoten hat —
   * ganze Ebenen, mindestens aber die direkten Fortsetzungen. Ein Teilbaum, der ganz hineinpasst, bekommt `Infinity`.
   */
  depthLimit(from: number, maxNodes: number): number {
    let level = this.children[from];
    let depth = this.depth[from];
    let count = 0;
    while (level.length > 0) {
      if (count + level.length > maxNodes && count > 0) return depth;
      count += level.length;
      depth++;
      level = level.flatMap(n => this.children[n]);
    }
    return Infinity;
  }

  private label(node: number, needNumber: boolean): string {
    const d = this.depth[node];
    if (d % 2 === 1) return `${(d + 1) / 2}. ${this.san[node]}`;
    return needNumber ? `${d / 2}... ${this.san[node]}` : this.san[node];
  }

  /** Hauptlinie ab `node` schreiben, Varianten an jeder Verzweigung (rekursiv nur für Varianten, die Tiefe bleibt klein). */
  private writeLine(node: number, out: string[], needNumber: boolean, maxDepth = Infinity): void {
    let cur = node;
    let need = needNumber;
    for (;;) {
      const kids = this.depth[cur] < maxDepth ? this.children[cur] : [];
      if (kids.length === 0) return;
      out.push(this.label(kids[0], need));
      need = false;
      for (const alt of kids.slice(1)) {
        const sub: string[] = [this.label(alt, true)];
        this.writeLine(alt, sub, false, maxDepth);
        out.push(`(${sub.join(' ')})`);
        need = true;
      }
      cur = kids[0];
    }
  }
}

/** PGN-Kopfwert maskieren (Backslash und Anführungszeichen). */
function header(name: string, value: string): string {
  return `[${name} "${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"]`;
}

/**
 * Wurzeln der Partien, in die der Teilbaum ab `from` für ein Repertoire zerfällt (1.102.1): passt er in `budget` Züge,
 * bleibt er EINE Partie; sonst wird er an jeder zu großen Stellung auf ihre Fortsetzungen verteilt (Buchreihenfolge,
 * Hauptfortsetzung zuerst). Jede Linie liegt danach in genau einer Partie — an einer geteilten Stellung endet keine Linie.
 */
export function treeGameRoots(tree: EbookOpeningTree, from: number, budget: number): number[] {
  const out: number[] = [];
  const stack = [from];
  while (stack.length) {
    const n = stack.pop()!;
    const kids = tree.children[n];
    if (kids.length === 0 || tree.subtreeSize(n) <= budget) out.push(n);
    else for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }
  return out;
}

/**
 * Die Repertoire-Partien aus dem Baum (Varianten als RAV). `Black` trägt den Namen (= Kapitel im Repertoire),
 * `ChessableColor` die Trainingsfarbe — beides werten Server und Trainer beim Import aus. Ein großer Baum wird auf
 * mehrere Partien zu höchstens `gameNodes` Zügen verteilt ({@link treeGameRoots}); jede beginnt mit dem Weg ab der
 * Grundstellung, `White` nennt ihn. Grund (04.12.2026, Buch 1071, 28 198 Züge): der PGN-Leser im Browser überspringt
 * eine Partie über 200 000 Zeichen (`MAX_GAME_CHARS`) — ein Baum als EINE Partie ergab ein leeres Repertoire.
 */
export function treeToPgnGames(
  tree: EbookOpeningTree, from: number,
  opts: { bookTitle: string; name: string; color: 'w' | 'b'; gameNodes?: number },
): string[] {
  const roots = treeGameRoots(tree, from, opts.gameNodes ?? TREE_EXPORT_GAME_NODES);
  return roots.map(root => {
    const white = roots.length === 1 ? opts.bookTitle : `${opts.bookTitle} – ${tree.movetext(root, tree.depth[root]) || '…'}`;
    const heads = [
      header('Event', opts.bookTitle),
      header('Site', 'RookHub'),
      header('Date', '????.??.??'),
      header('Round', '-'),
      header('White', white.slice(0, 250)),
      header('Black', opts.name),
      header('Result', '*'),
      header('Annotator', 'RookHub book tree'),
      header('ChessableColor', opts.color === 'w' ? 'white' : 'black'),
    ];
    return `${heads.join('\n')}\n\n${tree.movetext(root)} *\n`;
  });
}

/** Repertoire-PGN aus dem Baum: die Partien aus {@link treeToPgnGames}, durch eine Leerzeile getrennt. */
export function treeToPgn(
  tree: EbookOpeningTree, from: number, opts: { bookTitle: string; name: string; color: 'w' | 'b'; gameNodes?: number },
): string {
  return treeToPgnGames(tree, from, opts).join('\n');
}

/** Höchstens so viele Züge unter der gewählten Stellung gehen ans Analysebrett (angemeldet wird jede Stellung im Hintergrund
 *  bewertet — der ganze Baum eines großen Buchs, ~30 000 Knoten, wäre dafür zu viel). */
export const TREE_ANALYSIS_MAX_NODES = 300;

/**
 * PGN fürs Analysebrett aus dem Brett-Modus „Baum“ (Wunsch 2026-12-04): der Weg von der Grundstellung bis `from` als
 * Hauptlinie, darunter der Teilbaum wie im Baum (Hauptfortsetzung = meiste Linien, die übrigen als Varianten), auf
 * {@link TREE_ANALYSIS_MAX_NODES} Züge in ganzen Ebenen gekürzt. Ohne Namen — den Kopf des Analysebretts liefert der
 * mitgegebene Titel (Buch · Seite · Diagramm). `ply` = Halbzug der gewählten Stellung auf der Hauptlinie (dort landet man).
 */
export function treeAnalysisPgn(tree: EbookOpeningTree, from: number, bookTitle: string, maxNodes = TREE_ANALYSIS_MAX_NODES): { pgn: string; ply: number } {
  const heads = [header('Event', bookTitle.trim() || '?'), header('Result', '*')];
  return { pgn: `${heads.join('\n')}\n\n${tree.movetext(from, tree.depthLimit(from, maxNodes))} *\n`, ply: tree.depth[from] };
}
