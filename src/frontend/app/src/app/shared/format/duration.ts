export interface DurationText { key: 'common.durationHourMin' | 'common.durationMinSec' | 'common.durationSec'; h?: number; m: number; s: number; }

/**
 * Dauer in Sekunden als Übersetzungsschlüssel + Werte (DESIGN 5.13): „58 s“, ab einer Minute „1 min 29 s“, ab einer Stunde
 * „1 h 5 min“ (ohne Sekunden). 0 ergibt „0 s“ — ob 0 „keine Angabe“ heißt, entscheidet der Aufrufer.
 */
export function durationText(seconds: number): DurationText {
  const total = Math.floor(seconds / 60), s = seconds % 60;
  if (total >= 60) return { key: 'common.durationHourMin', h: Math.floor(total / 60), m: total % 60, s };
  return { key: total > 0 ? 'common.durationMinSec' : 'common.durationSec', m: total, s };
}
