import { Chess } from 'chess.js';
import type { MergedTreeMove, MergedTreeRepertoire, MergedTreeResult, RepertoireScope } from '../../../core/repertoire.service';
import type { RepertoireWriteTarget } from '../../../core/models';
import { TrainColor } from '../../../shared/repertoire/repertoire-color.util';
import { localStore, readRaw, writeRaw } from '../../../core/local-json-store';
import type { ExplorerPosition } from '../repertoire-explorer.service';
import { canonSan } from '../repertoire-tree-arrows.util';
import type { TreeMove } from '../repertoire-tree.component';
import { normalizeFen } from '../position-filter.util';
import { START_FEN } from '../../../shared/pgn-viewer/pgn-parser';

/** Ein gespielter Zug des Zugpfads; `fen` = Stellung danach, `san` ohne Schach- und Mattzeichen (so steht er in der Adresse). */
export interface TreeStep { san: string; from: string; to: string; fen: string; }

/** Mehr Halbzüge nimmt die Adresse nicht an. Sie ist fremde Eingabe, und jeder Zug wird nachgespielt. */
export const MAX_STEPS = 300;
/** So viele Repertoires nimmt `?only=` an, wie der Server je Liste. */
const MAX_ONLY = 2000;

/** Zugpfad aus der Adresse (`?moves=e4,c5`) ab der Grundstellung nachspielen. Beim ersten ungültigen Zug ist Schluss, die
 *  gültigen davor bleiben. */
export function replayMoves(raw: string | null): TreeStep[] {
  const chess = new Chess();
  const steps: TreeStep[] = [];
  for (const part of (raw ?? '').split(',', MAX_STEPS)) {
    const san = canonSan(part);
    if (!san || san === '--') break;   // chess.js nimmt „--“ als Nullzug an
    try {
      const m = chess.move(san);
      steps.push({ san: canonSan(m.san), from: m.from, to: m.to, fen: chess.fen() });
    } catch {
      break;
    }
  }
  return steps;
}

export function movesParam(sans: readonly string[]): string { return sans.map(canonSan).join(','); }

export const DEFAULT_SCOPE: RepertoireScope = { color: 'w', include: [], exclude: [] };

/** Vorauswahl aus der Adresse (`?only=12,34`): zuerst das Repertoire, dessen Baum es ist, dahinter die dazugenommenen. */
export function parseOnly(raw: string | null): readonly number[] | undefined {
  const ids = (raw ?? '').split(',', MAX_ONLY).map(Number).filter(n => Number.isInteger(n) && n > 0);
  return ids.length > 0 ? [...new Set(ids)] : undefined;
}

export function parseColor(v: unknown): TrainColor | null { return v === 'w' || v === 'b' ? v : null; }

/** Gespeicherter Stand vom Server. Unbrauchbares fällt je Feld auf die Vorgabe zurück. */
export function parseScope(v: unknown): RepertoireScope {
  const s = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const ids = (x: unknown) => (Array.isArray(x) ? x.filter((n): n is number => Number.isInteger(n)) : []);
  return { color: parseColor(s['color']) ?? DEFAULT_SCOPE.color, include: ids(s['include']), exclude: ids(s['exclude']) };
}

type Selectable = Pick<MergedTreeRepertoire, 'id' | 'shared' | 'prep'>;

/** Von selbst dabei: eigene Repertoires ohne Gegner-Vorbereitungen (Spiegel von `RepertoireSelection`, C#). */
function selectedByDefault(r: Selectable): boolean { return !r.shared && !r.prep; }

export function isSelected(r: Selectable, scope: RepertoireScope): boolean {
  if (scope.only) return scope.only.includes(r.id);
  return selectedByDefault(r) ? !scope.exclude.includes(r.id) : scope.include.includes(r.id);
}

/** Aus der angehakten Liste die Abweichungen von der Vorgabe — so ist ein neues Repertoire von selbst dabei. */
export function scopeForSelection(all: readonly Selectable[], selected: ReadonlySet<number>, color: TrainColor): RepertoireScope {
  return {
    color,
    include: all.filter(r => !selectedByDefault(r) && selected.has(r.id)).map(r => r.id),
    exclude: all.filter(r => selectedByDefault(r) && !selected.has(r.id)).map(r => r.id),
  };
}

/** Ids gelöschter oder nicht mehr geteilter Repertoires herausnehmen. */
export function pruneScope(scope: RepertoireScope, all: readonly Selectable[]): RepertoireScope {
  const known = new Set(all.map(r => r.id));
  return { ...scope, include: scope.include.filter(id => known.has(id)), exclude: scope.exclude.filter(id => known.has(id)) };
}

/** Reihenfolge der Zugliste: Linien der Auswahl, gespielte Partien oder Engine-Bewertung. */
export type TreeSort = 'lines' | 'popularity' | 'evaluation';

/** Gerät merkt sich die Reihenfolge, wie „Pfeile im Baum“. */
const TREE_SORT_KEY = 'rh.repertoire.treeSort';
export function readTreeSort(): TreeSort {
  const saved = readRaw(localStore(), TREE_SORT_KEY);
  return saved === 'popularity' || saved === 'evaluation' ? saved : 'lines';
}
export function writeTreeSort(sort: TreeSort): void { writeRaw(localStore(), TREE_SORT_KEY, sort); }

/** Häufig gespielte Züge zuerst. Der Server liefert nach Linien sortiert: das gilt bei Gleichstand, für Züge ohne Partien
 *  (am Ende) und ganz ohne Statistik. */
export function sortByPopularity<T extends { san: string }>(moves: readonly T[], popularity: ExplorerPosition | null): readonly T[] {
  if (!popularity) return moves;
  const games = new Map(popularity.moves.map(m => [canonSan(m.san), m.games]));
  const of = (m: T) => games.get(canonSan(m.san)) ?? 0;
  return [...moves].sort((a, b) => of(b) - of(a));
}

/** Der beste Zug für die Seite am Zug zuerst; die Werte gelten aus Sicht von Weiß. Züge ohne Wert stehen am Ende, in alter Reihenfolge. */
export function sortByEvaluation<T extends { san: string }>(
  moves: readonly T[], evaluations: ReadonlyMap<string, { cp?: number | null; mate?: number | null } | null> | null, white: boolean,
): readonly T[] {
  if (!evaluations) return moves;
  const of = (m: T) => {
    if (m.san.endsWith('#')) return Infinity;   // setzt matt: dafür wird nichts gerechnet, besser geht es nicht
    const e = evaluations.get(canonSan(m.san));
    if (!e || (e.mate == null && e.cp == null)) return -Infinity;
    const value = e.mate != null ? Math.sign(e.mate) * (1e6 - Math.abs(e.mate)) : e.cp!;   // Matt vor jedem Vorteil, das schnellere zuerst
    return white ? value : -value;
  };
  const values = new Map(moves.map(m => [m, of(m)]));
  return [...moves].sort((a, b) => { const x = values.get(a)!, y = values.get(b)!; return x === y ? 0 : y > x ? 1 : -1; });
}

/** Gerät merkt sich „Datenbankzüge“ (an/aus). */
const DATABASE_MOVES_KEY = 'rh.repertoire.treeDatabaseMoves';
export function readDatabaseMovesOn(): boolean { return readRaw(localStore(), DATABASE_MOVES_KEY) === '1'; }
export function writeDatabaseMovesOn(on: boolean): void { writeRaw(localStore(), DATABASE_MOVES_KEY, on ? '1' : '0'); }

/** Gerät merkt sich „Siege und Remis“ (Vorgabe an). */
const RESULTS_KEY = 'rh.repertoire.treeResults';
export function readResultsOn(): boolean { return readRaw(localStore(), RESULTS_KEY) !== '0'; }
export function writeResultsOn(on: boolean): void { writeRaw(localStore(), RESULTS_KEY, on ? '1' : '0'); }

const TREND_KEY = 'rh.repertoire.treeTrend';
/** Trend je Zug, je Gerät gemerkt; Vorgabe an. */
export function readTrendOn(): boolean { return readRaw(localStore(), TREND_KEY) !== '0'; }
export function writeTrendOn(on: boolean): void { writeRaw(localStore(), TREND_KEY, on ? '1' : '0'); }

const EVALUATION_KEY = 'rh.repertoire.treeEvaluation';
/** Engine-Bewertung je Zug, je Gerät gemerkt; Vorgabe aus, denn sie rechnet auf diesem Gerät. */
export function readEvaluationOn(): boolean { return readRaw(localStore(), EVALUATION_KEY) === '1'; }
export function writeEvaluationOn(on: boolean): void { writeRaw(localStore(), EVALUATION_KEY, on ? '1' : '0'); }

const COMMENT_PLACES_KEY = 'rh.repertoire.treeCommentPlaces';
/** Unter einem Kommentar die Linien aufzählen, aus denen er stammt, je Gerät gemerkt; Vorgabe aus. */
export function readCommentPlacesOn(): boolean { return readRaw(localStore(), COMMENT_PLACES_KEY) === '1'; }
export function writeCommentPlacesOn(on: boolean): void { writeRaw(localStore(), COMMENT_PLACES_KEY, on ? '1' : '0'); }

const COMMENTS_KEY = 'rh.repertoire.treeComments';
/** Kommentarkasten neben dem Brett, je Gerät gemerkt; Vorgabe an. */
export function readCommentsOn(): boolean { return readRaw(localStore(), COMMENTS_KEY) !== '0'; }
export function writeCommentsOn(on: boolean): void { writeRaw(localStore(), COMMENTS_KEY, on ? '1' : '0'); }

/** Die Arten „Ab hier trainieren“: Stellungen quer durch den Baum oder die Linien eines Repertoires. */
export type TrainMode = 'positions' | 'lines';

/** Gerät merkt sich die zuletzt benutzte Art; sie steht im Menü vorn. */
const TRAIN_MODE_KEY = 'rh.repertoire.treeTrainMode';
export function readTrainMode(): TrainMode { return readRaw(localStore(), TRAIN_MODE_KEY) === 'lines' ? 'lines' : 'positions'; }
export function writeTrainMode(mode: TrainMode): void { writeRaw(localStore(), TRAIN_MODE_KEY, mode); }

/** Gespielte Züge, die `known` nicht enthält: ab `thresholdPercent` Anteil an der Stellung, die häufigsten zuerst. */
export function missingDatabaseMoves(known: readonly { san: string }[], popularity: ExplorerPosition | null, thresholdPercent: number): string[] {
  if (!popularity || popularity.total <= 0) return [];
  const own = new Set(known.map(m => canonSan(m.san)));
  return popularity.moves
    .filter(m => !own.has(canonSan(m.san)) && m.games / popularity.total * 100 >= thresholdPercent)
    .sort((a, b) => b.games - a.games)
    .map(m => m.san);
}

/** Schlüssel einer Anfrage: Stellung (mit e.p.-Feld, daraus entstehen Züge) plus Farbe und Auswahl. */
export function requestKey(fen: string, scope: RepertoireScope): string {
  const ids = (list: readonly number[]) => [...list].sort((a, b) => a - b).join(',');
  return `${fen.split(' ').slice(0, 4).join(' ')}|${scope.color}|${ids(scope.include)}|${ids(scope.exclude)}|${scope.only ? ids(scope.only) : '-'}`;
}

/** Ist das Repertoire mit diesem Wert Schreibziel der Farbe? */
export function writesColor(target: RepertoireWriteTarget | undefined, color: TrainColor): boolean {
  return target === color || target === 'both';
}

/** Die Alternativen der Stellung: ist die eigene Farbe am Zug und gibt es einen Zug mit `own`, sind das alle ohne `own`.
 *  Gegnerzüge nie. Baum und „Stellungen üben“ nutzen beide diese Regel. */
export function displacedMoves<T extends { own: boolean }>(moves: readonly T[], color: TrainColor, fen: string): readonly T[] {
  if (fen.split(' ')[1] !== color || !moves.some(m => m.own)) return [];
  return moves.filter(m => !m.own);
}

/** Neuer Wert, wenn das Repertoire zusätzlich Schreibziel dieser Farbe wird. */
export function addWriteColor(current: RepertoireWriteTarget | undefined, color: TrainColor): RepertoireWriteTarget {
  return writesColor(current, color === 'w' ? 'b' : 'w') ? 'both' : color;
}

/** Neuer Wert, wenn das Repertoire diese Farbe abgibt: die andere bleibt. */
export function removeWriteColor(current: RepertoireWriteTarget | undefined, color: TrainColor): RepertoireWriteTarget {
  const other = color === 'w' ? 'b' : 'w';
  return writesColor(current, other) ? other : 'none';
}

export function findMove(result: MergedTreeResult, san: string): MergedTreeMove | undefined {
  return result.moves.find(m => canonSan(m.san) === canonSan(san));
}

export function isPending(result: MergedTreeResult, id: number): boolean { return result.repertoires.some(r => r.id === id && r.pending); }

/** Verdrängte Züge ans Ende, die Reihenfolge innerhalb beider Gruppen bleibt. */
export function displacedLast(moves: readonly TreeMove[]): readonly TreeMove[] {
  return [...moves.filter(m => !m.displaced), ...moves.filter(m => m.displaced)];
}

export function isStart(fen: string): boolean { return normalizeFen(fen) === normalizeFen(START_FEN); }
