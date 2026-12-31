/** Wertungsänderung als Text: „+12“, „−8“ (echtes Minuszeichen), „±0“ — überall gleich (Löser, Statistik, Endlos-Verlauf). */
export function eloDeltaText(n: number): string {
  return (n < 0 ? '−' : n > 0 ? '+' : '±') + Math.abs(n);
}
