import type { ExplorerPosition } from './repertoire-explorer.service';

/** i18n-Schlüssel der Quelle einer Zugstatistik. */
export function popularitySourceKey(p: ExplorerPosition | null): string {
  return p?.source === 'local' ? 'repertoire.holes.sourceLocal' : 'repertoire.holes.sourceOnline';
}

export function popularityDatabaseKey(p: ExplorerPosition | null): string {
  return p?.database === 'masters' ? 'repertoire.holes.masters' : 'repertoire.tree.lichess';
}

/** 924, 9.876, 12,3 Tsd. */
export function compactCount(n: number): string {
  return n.toLocaleString(undefined, n >= 10_000 ? { notation: 'compact', maximumFractionDigits: 1 } : {});
}
