/**
 * Wochenzahl der Aktivitäts-Raster (/stats, Ziele-Tracker) je Fensterbreite — geteilt seit Design-Check d12
 * (vorher nur in stats.component).
 *
 * UI-Sweep 2026-10-11 (d2-rk-stats-heatmap): ab Laptop-Breite ein ganzes Jahr (53 Wochen; der Server liefert bis
 * 53 Wochen), darunter so viele Wochen, wie in die Karte passen — am Handy scrollt das Raster ohnehin nach rechts.
 */
export function heatmapWeeksFor(viewportWidth: number): number {
  if (viewportWidth >= 1024) return 53;
  // d3-rk-stats-aktivitaet-raster-halbleer: am Tablet (600–1023 px) so viele Wochen, wie in die Karte passen
  // (12-px-Zelle + 3 px Lücke = 15 px je Woche; 72 px = Seiten- und Kartenpolster) — 820 px → 49 statt fest 27.
  if (viewportWidth >= 600) return Math.min(53, Math.floor((viewportWidth - 72) / 15));
  return 27;
}
