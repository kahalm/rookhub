import { PlanChapter, PlanColor, PlanEvent, PlanRule, PlanSpot, START_PLACEMENT } from './plans.models';

/** Figurenstellung (erstes FEN-Feld) als FEN fürs Brett; wer am Zug ist, spielt für die Anzeige keine Rolle. */
export function boardFen(placement: string): string {
  return placement + ' w - - 0 1';
}

/** Stellung nach dem Halbzug `ply` der Linie (−1 = Grundstellung). */
export function fenAt(chapter: PlanChapter, line: number, ply: number): string {
  return boardFen(ply < 0 ? START_PLACEMENT : chapter.lines[line]?.moves[ply]?.fen ?? START_PLACEMENT);
}

export function lastMoveAt(chapter: PlanChapter, line: number, ply: number): [string, string] | undefined {
  const m = ply < 0 ? undefined : chapter.lines[line]?.moves[ply];
  return m ? [m.from, m.to] : undefined;
}

/** Zieht Schwarz diesen Halbzug? (Alle Linien beginnen in der Grundstellung.) */
export function blackPly(ply: number): boolean {
  return ply % 2 === 1;
}

/** Ein Stück der Zugfolge unter einem Brett. */
export interface SeqPart { text: string; san: string; black: boolean; ply: number; }

/**
 * Züge `from … to` einer Linie als Teile mit Zugnummer: „5.“ vor jedem weißen Zug, „5…“ vor einem schwarzen am Anfang.
 * Die SAN bleibt englisch (die Anzeige lokalisiert sie).
 */
export function sequence(chapter: PlanChapter, line: number, from: number, to: number): SeqPart[] {
  const moves = chapter.lines[line]?.moves ?? [];
  const out: SeqPart[] = [];
  for (let k = Math.max(0, from); k <= to && k < moves.length; k++) {
    const no = Math.floor(k / 2) + 1;
    out.push({ text: blackPly(k) ? (k === from ? no + '…' : '') : no + '.', san: moves[k].san, black: blackPly(k), ply: k });
  }
  return out;
}

/** Stelle eines Ereignisses: seine erste Linie. */
export function spotOf(e: PlanEvent): PlanSpot {
  return { line: e.lines[0], ply: e.ply, lines: e.lines.length };
}

// ─── Merkmale ───────────────────────────────────────────────────────────

/** Übersetzungsschlüssel und Platzhalter für ein Merkmal als Nebensatz („…, wenn <das>“). `move` ist englische SAN. */
export interface FeatureText { key: string; params: Record<string, string>; move?: string; }

/**
 * Merkmal (`o:O-O`, `m:K`, `o:Pf4`, `z:Nf3`) → Text. `color` = trainierte Seite: daran hängt, wer „Weiß“ ist und auf
 * welchem Feld ein König zu Hause steht.
 */
export function featureText(feature: string, negated: boolean, color: PlanColor): FeatureText {
  const neg = negated ? 'Not' : '';
  if (feature.startsWith('z:')) return { key: 'plans.feature.justPlayed', params: {}, move: feature.slice(2) };
  const mine = feature[0] === 'm';
  const side = mine ? color : color === 'w' ? 'b' : 'w';
  const who = mine ? 'me' : side === 'w' ? 'white' : 'black';
  const what = feature.slice(2);
  if (what === 'O-O') return { key: `plans.feature.${who}.short${neg}`, params: {} };
  if (what === 'O-O-O') return { key: `plans.feature.${who}.long${neg}`, params: {} };
  if (what === 'K') return { key: `plans.feature.${who}.kingHome${neg}`, params: { square: side === 'w' ? 'e1' : 'e8' } };
  return { key: `plans.feature.${who}.${what[0]}${neg}`, params: { square: what.slice(1) } };
}

// ─── Regeln ─────────────────────────────────────────────────────────────

/** Regeln einer Entscheidung (gleiche `group`): die Formulierungen, die bei dieser Reglerstellung gelten. */
export interface RuleGroup { group: string; kind: PlanRule['kind']; origin: string | null; rules: PlanRule[]; }

/** Regeln bis zur Stufe `level`, gebündelt nach Entscheidung, in der Reihenfolge des Servers. */
export function ruleGroups(rules: readonly PlanRule[], level: number): RuleGroup[] {
  const groups = new Map<string, RuleGroup>();
  for (const r of rules) {
    if (r.level > level) continue;
    let g = groups.get(r.group);
    if (!g) groups.set(r.group, g = { group: r.group, kind: r.kind, origin: r.origin ?? null, rules: [] });
    g.rules.push(r);
  }
  return [...groups.values()];
}

// ─── Ansicht „Figur anklicken“ ──────────────────────────────────────────

export interface PieceTarget {
  san: string;
  from: string;
  to: string;
  events: PlanEvent[];
  /** Verschiedene Linien durch diese Stellungen. */
  lines: number;
  /** Früheste und späteste Zugnummer. */
  minMove: number;
  maxMove: number;
}

export interface PieceOverview {
  origin: string;
  piece: string;
  /** Erste Züge der Figur, häufigstes Zielfeld zuerst. */
  first: PieceTarget[];
  /** Spätere Züge derselben Figur. */
  later: PieceTarget[];
  firstCount: number;
  /** Linien, in denen die Figur stehen bleibt. */
  neverLines: number;
}

function targets(chapter: PlanChapter, events: PlanEvent[]): PieceTarget[] {
  const by = new Map<string, PieceTarget>();
  for (const e of events) {
    const m = chapter.lines[e.lines[0]].moves[e.ply];
    const key = m.from + m.to + e.san;
    let t = by.get(key);
    if (!t) by.set(key, t = { san: e.san, from: m.from, to: m.to, events: [], lines: 0, minMove: Infinity, maxMove: 0 });
    t.events.push(e);
    const no = Math.floor(e.ply / 2) + 1;
    t.minMove = Math.min(t.minMove, no);
    t.maxMove = Math.max(t.maxMove, no);
  }
  for (const t of by.values()) {
    t.lines = new Set(t.events.flatMap(e => e.lines)).size;
    t.events.sort((a, b) => b.lines.length - a.lines.length || a.ply - b.ply);
  }
  return [...by.values()].sort((a, b) => b.events.length - a.events.length || a.san.localeCompare(b.san));
}

export function pieceOverview(chapter: PlanChapter, origin: string): PieceOverview {
  const mine = chapter.events.filter(e => e.origin === origin);
  const moved = new Set(mine.flatMap(e => e.lines));
  const firstEvents = mine.filter(e => e.first);
  return {
    origin,
    piece: mine[0]?.piece ?? pieceAtStart(origin),
    first: targets(chapter, firstEvents),
    later: targets(chapter, mine.filter(e => !e.first)),
    firstCount: firstEvents.length,
    neverLines: chapter.lines.length - moved.size,
  };
}

/** Figur auf einem Ausgangsfeld der Grundstellung (`g8` → `N`, `b7` → `P`). */
export function pieceAtStart(origin: string): string {
  if (origin[1] === '2' || origin[1] === '7') return 'P';
  return ({ a: 'R', b: 'N', c: 'B', d: 'Q', e: 'K', f: 'B', g: 'N', h: 'R' } as Record<string, string>)[origin[0]] ?? '?';
}

/** Ausgangsfelder der trainierten Seite: Figuren von a bis h, dann die Bauern. */
export function ownOrigins(color: PlanColor): string[] {
  const files = [...'abcdefgh'];
  return [...files.map(f => f + (color === 'w' ? '1' : '8')), ...files.map(f => f + (color === 'w' ? '2' : '7'))];
}

/** Warum ein Zielfeld keine eigene Regel hat (Reihenfolge wie im Server: `RepertoirePlanAnalysis.WhereRules`). */
export type TargetNote = 'only' | 'usual' | 'capture' | 'single' | 'none';

export function targetNote(overview: PieceOverview, target: PieceTarget): TargetNote {
  if (overview.first.length === 1) return 'only';
  if (target.events.length >= 0.8 * overview.firstCount) return 'usual';
  if (target.san.includes('x')) return 'capture';
  return target.events.length < 2 ? 'single' : 'none';
}

// ─── Angepinnte Bretter ─────────────────────────────────────────────────

function squaresOf(placement: string): Map<string, string> {
  const out = new Map<string, string>();
  placement.split(' ')[0].split('/').forEach((row, r) => {
    let file = 0;
    for (const ch of row) {
      if (ch >= '1' && ch <= '8') file += Number(ch);
      else out.set('abcdefgh'[file++] + (8 - r), ch);
    }
  });
  return out;
}

/** Felder, auf denen zwei Stellungen (FEN oder nur die Figurenstellung) verschieden besetzt sind, a1 … h8. */
export function diffSquares(a: string, b: string): string[] {
  const x = squaresOf(a);
  const y = squaresOf(b);
  const out: string[] = [];
  for (const rank of '12345678') for (const file of 'abcdefgh') {
    const sq = file + rank;
    if (x.get(sq) !== y.get(sq)) out.push(sq);
  }
  return out;
}
