/** Halbzug einer Stellung aus ihrer FEN (Zugnummer + Zugrecht) — für `?ply=` auf der Partieseite (1.137.0).
 *  Eigene Datei, damit das Analysebrett nicht die ganze Partieseite in sein Paket zieht. */
export function plyOfFen(fen: string): number {
  const parts = fen.trim().split(/\s+/);
  const full = Number(parts[5]);
  if (!Number.isInteger(full) || full < 1) return 0;
  return (full - 1) * 2 + (parts[1] === 'b' ? 1 : 0);
}
