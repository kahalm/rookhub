import { pct } from './league-format';
import type { StandingForecast } from './league.models';

/** Eine Nachkommastelle mit Komma: 10.24 → „10,2“. */
export const dec1 = (x: number): string => x.toFixed(1).replace('.', ',');

/** Spalte „Prognose“: Bereich (80 % der Durchläufe) + Ø — „9.–11. · Ø 10,2“, bei sicherem Platz „3. · Ø 3,0“.
 *  Geschützte Leerzeichen, damit „· Ø 10,2“ nicht allein umbricht. */
export function forecastLabel(fc: StandingForecast): string {
  const range = fc.lo === fc.hi ? `${fc.lo}.` : `${fc.lo}.–${fc.hi}.`;
  return `${range} · Ø ${dec1(fc.exp)}`;
}

/** Tooltip/Vorlesetext: die Plätze mit mindestens 1 %, z. B. „1.: 62 % · 2.: 30 % · 3.: 8 %“. */
export function distTitle(fc: StandingForecast): string {
  return fc.dist.map((p, i) => ({ p, i })).filter(x => x.p >= 0.01).map(x => `${x.i + 1}.: ${pct(x.p)}`).join(' · ');
}

/** Balkenhöhe in Prozent relativ zum größten Wert (der wahrscheinlichste Platz füllt die Höhe). */
export function barHeights(dist: readonly number[]): number[] {
  const max = Math.max(...dist, 0);
  return dist.map(p => (max > 0 ? Math.round((p / max) * 100) : 0));
}

/** Hat irgendeine Zeile eine Prognose? Nach der letzten Runde nicht mehr — dann fällt die Spalte weg. */
export const hasForecast = (rows: readonly { fc?: StandingForecast | null }[]): boolean => rows.some(r => !!r.fc);
