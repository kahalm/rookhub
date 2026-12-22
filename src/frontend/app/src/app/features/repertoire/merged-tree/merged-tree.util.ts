import { Chess } from 'chess.js';
import type { MergedTreeRepertoire, RepertoireScope } from '../../../core/repertoire.service';
import { TrainColor } from '../../../shared/repertoire/repertoire-color.util';
import { canonSan } from '../repertoire-tree-arrows.util';

/** Ein gespielter Zug des Zugpfads; `fen` = Stellung danach, `san` ohne Schach- und Mattzeichen (so steht er in der Adresse). */
export interface TreeStep { san: string; from: string; to: string; fen: string; }

/** Mehr Halbzüge nimmt die Adresse nicht an. Sie ist fremde Eingabe, und jeder Zug wird nachgespielt. */
export const MAX_STEPS = 300;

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

/** Schlüssel einer Anfrage: Stellung (mit e.p.-Feld, daraus entstehen Züge) plus Farbe und Auswahl. */
export function requestKey(fen: string, scope: RepertoireScope): string {
  const ids = (list: readonly number[]) => [...list].sort((a, b) => a - b).join(',');
  return `${fen.split(' ').slice(0, 4).join(' ')}|${scope.color}|${ids(scope.include)}|${ids(scope.exclude)}`;
}
