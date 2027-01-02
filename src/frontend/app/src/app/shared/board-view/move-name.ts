/** „3.Bc4“ bzw. „3…Nf6“ zum Zug, der zu `fenAfter` geführt hat; leer ohne Zug. */
export function moveName(fenAfter: string, san: string | null | undefined): string {
  if (!san) return '';
  const [, turn, , , , full] = fenAfter.split(' '), n = Number(full) || 1;
  return turn === 'b' ? `${n}.${san}` : `${n - 1}…${san}`;
}
